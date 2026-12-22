/* ============================================================
   E4_AssetPipeline.js  (ES module)  —  E4-1 正式 3D 資產管線
   模組：
     - AssetManifest   讀取 / 驗證 E4_assets/manifest.json
     - AssetValidator  檢查 GLB 檔頭、bbox、材質、貼圖、動畫、授權欄位
     - MaterialManager 材質與貼圖檢查、準備（colorSpace/anisotropy）、釋放
     - ModelRegistry   rigType → modelId 對照與代理回退
     - AssetManager    載入、快取、校正、實例化、釋放、進度／失敗回報
   規則：
     - 測試代理（official:false）不可標記為正式模型
     - 來源與授權必須記錄在 manifest（license / attribution / source）
   ============================================================ */
import * as THREE from './E4_libs/three.module.min.js';
import { GLTFLoader } from './E4_libs/loaders/GLTFLoader.js';
import { clone as skeletonClone } from './E4_libs/utils/SkeletonUtils.js';

export const MANIFEST_REQUIRED = [
  'modelId', 'rigType', 'file', 'license', 'attribution',
  'scale', 'rotationOffset', 'groundOffset',
  'animationClips', 'textureInfo', 'lodLevels', 'verified'
];

/* ============================================================
   AssetManifest
   ============================================================ */
export class AssetManifest {
  constructor(data, baseUrl) {
    this.raw = data || {};
    this.version = data.version || 0;
    this.baseUrl = baseUrl || './E4_assets/';
    this.models = [];
    this.proxies = [];
    this.errors = [];
    const push = (arr, item, kind) => {
      if (!item || typeof item !== 'object') { this.errors.push(kind + ': not an object'); return; }
      const missing = MANIFEST_REQUIRED.filter(function (k) { return item[k] === undefined || item[k] === null; });
      if (missing.length) {
        this.errors.push(kind + ' ' + (item.modelId || '?') + ': missing ' + missing.join(','));
      }
      /* 代理不可標記為正式 */
      if (!item.official && item.verified === true) {
        this.errors.push(kind + ' ' + (item.modelId || '?') + ': 代理不可標記 verified=true');
        item.verified = false;
      }
      if (item.official === true && !item.license) {
        this.errors.push(kind + ' ' + (item.modelId || '?') + ': 正式資產缺 license');
      }
      arr.push(item);
    };
    (data.models || []).forEach((m) => { m.official = true; push(this.models, m, 'model'); });
    (data.proxies || []).forEach((m) => { m.official = false; push(this.proxies, m, 'proxy'); });
  }

  static async load(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('manifest 載入失敗 HTTP ' + res.status);
    const data = await res.json();
    const base = url.substring(0, url.lastIndexOf('/') + 1);
    return new AssetManifest(data, base);
  }

  get(id) {
    return this.models.find((m) => m.modelId === id) || this.proxies.find((m) => m.modelId === id) || null;
  }
  byRig(rigType) {
    return this.models.find((m) => m.rigType === rigType) || null;
  }
  all() { return this.models.concat(this.proxies); }
  urlOf(entry) { return this.baseUrl + entry.file; }
  licenseUrlOf(entry) { return entry.licenseFile ? this.baseUrl + entry.licenseFile : null; }
}

/* ============================================================
   AssetValidator
   ============================================================ */
export class AssetValidator {
  /* 檢查 GLB 二進位檔頭 + JSON chunk 基本結構 */
  static async checkFile(url) {
    const res = await fetch(url);
    if (!res.ok) return { ok: false, reason: 'HTTP ' + res.status, url };
    const buf = await res.arrayBuffer();
    const dv = new DataView(buf);
    if (buf.byteLength < 20) return { ok: false, reason: '檔案太小', bytes: buf.byteLength };
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    const version = dv.getUint32(4, true);
    const jsonLen = dv.getUint32(12, true);
    if (magic !== 'glTF') return { ok: false, reason: '非 GLB（magic=' + magic + '）', bytes: buf.byteLength };
    if (version !== 2) return { ok: false, reason: 'glTF 版本不是 2（' + version + '）', bytes: buf.byteLength };
    let gj = null;
    try {
      const txt = new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen));
      gj = JSON.parse(txt);
    } catch (e) { return { ok: false, reason: 'JSON chunk 解析失敗: ' + e, bytes: buf.byteLength }; }
    return {
      ok: true, bytes: buf.byteLength, glbVersion: version,
      generator: gj.asset && gj.asset.generator,
      counts: {
        nodes: (gj.nodes || []).length, meshes: (gj.meshes || []).length,
        materials: (gj.materials || []).length, textures: (gj.textures || []).length,
        images: (gj.images || []).length, animations: (gj.animations || []).length,
        skins: (gj.skins || []).length
      },
      animationNames: (gj.animations || []).map((a) => a.name || '')
    };
  }

  /* 檢查 manifest 欄位 */
  static checkEntry(entry) {
    const missing = MANIFEST_REQUIRED.filter((k) => entry[k] === undefined || entry[k] === null);
    const warn = [];
    if (entry.official && !entry.source) warn.push('缺 source（來源網址）');
    if (entry.official && !entry.licenseFile) warn.push('缺 licenseFile');
    return { ok: missing.length === 0, missing, warn };
  }

  /* 檢查載入後的模型：bbox、材質、貼圖、動畫 */
  static inspectLoaded(entry, gltf) {
    const src = gltf.scene;
    src.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(src);
    const size = new THREE.Vector3(); box.getSize(size);
    const center = new THREE.Vector3(); box.getCenter(center);
    let tris = 0, meshes = 0, skinned = 0, bones = 0;
    const mats = [];
    src.traverse((o) => {
      if (o.isMesh) {
        meshes++;
        if (o.isSkinnedMesh) { skinned++; bones = Math.max(bones, o.skeleton ? o.skeleton.bones.length : 0); }
        const g = o.geometry;
        if (g) {
          const n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
          tris += Math.floor(n / 3);
        }
        const list = Array.isArray(o.material) ? o.material : [o.material];
        list.forEach((m) => { if (m && mats.indexOf(m) < 0) mats.push(m); });
      }
    });
    const matInfo = mats.map((m) => MaterialManager.describe(m));
    const clips = (gltf.animations || []).map((c) => ({ name: c.name, duration: +c.duration.toFixed(3) }));
    return {
      modelId: entry.modelId,
      bbox: { min: box.min.toArray().map((v) => +v.toFixed(3)), max: box.max.toArray().map((v) => +v.toFixed(3)) },
      size: size.toArray().map((v) => +v.toFixed(3)),
      center: center.toArray().map((v) => +v.toFixed(3)),
      minY: +box.min.y.toFixed(3),
      meshes, skinned, bones, triangles: tris,
      materials: matInfo,
      clips,
      hasPBR: matInfo.length > 0 && matInfo.every((m) => m.isPBR),
      textureCount: matInfo.reduce((a, m) => a + m.mapCount, 0)
    };
  }

  /* 授權檔檢查 */
  static async checkLicense(manifest, entry) {
    if (!entry.licenseFile) return { ok: false, reason: 'manifest 未列 licenseFile' };
    const url = manifest.baseUrl + entry.licenseFile;
    try {
      const r = await fetch(url);
      if (!r.ok) return { ok: false, reason: 'HTTP ' + r.status, url };
      const txt = await r.text();
      const spdx = (entry.license || '').toUpperCase();
      const found = txt.toUpperCase().indexOf(spdx.replace('CC-BY-4.0', 'CC-BY-4.0')) >= 0 ||
        txt.toUpperCase().indexOf('CC-BY-4.0') >= 0 || txt.toUpperCase().indexOf('CC0') >= 0;
      return { ok: found, url, bytes: txt.length, excerpt: txt.slice(0, 160).replace(/\s+/g, ' ') };
    } catch (e) { return { ok: false, reason: String(e), url }; }
  }
}

/* ============================================================
   MaterialManager
   ============================================================ */
export class MaterialManager {
  static describe(m) {
    const maps = [];
    const keys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'];
    keys.forEach((k) => { if (m[k]) maps.push(k); });
    return {
      name: m.name || '(unnamed)',
      type: m.type,
      isPBR: !!(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial),
      color: m.color ? '#' + m.color.getHexString() : null,
      roughness: m.roughness !== undefined ? +Number(m.roughness).toFixed(3) : null,
      metalness: m.metalness !== undefined ? +Number(m.metalness).toFixed(3) : null,
      transparent: !!m.transparent,
      maps,
      mapCount: maps.length,
      mapSize: m.map && m.map.image ? [m.map.image.width || 0, m.map.image.height || 0] : null
    };
  }

  /* 設定貼圖色彩空間與各向異性，並把材質登記到共用快取（同 uuid 共用） */
  static prepare(root, opts) {
    opts = opts || {};
    const maxAniso = opts.maxAnisotropy || 4;
    const shared = MaterialManager._shared || (MaterialManager._shared = new Map());
    let touched = 0;
    root.traverse((o) => {
      if (!o.isMesh) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      list.forEach((m) => {
        if (!m) return;
        if (shared.has(m.uuid)) { o.material = shared.get(m.uuid); return; }
        ['map', 'emissiveMap'].forEach((k) => {
          if (m[k]) { m[k].colorSpace = THREE.SRGBColorSpace; m[k].anisotropy = maxAniso; m[k].needsUpdate = true; }
        });
        ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'].forEach((k) => {
          if (m[k]) { m[k].anisotropy = maxAniso; m[k].needsUpdate = true; }
        });
        m.envMapIntensity = opts.envMapIntensity !== undefined ? opts.envMapIntensity : 1.0;
        shared.set(m.uuid, m);
        touched++;
      });
    });
    return { materials: shared.size, touched };
  }

  static dispose(root) {
    const seen = new Set();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      list.forEach((m) => {
        if (!m || seen.has(m)) return;
        seen.add(m);
        ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'].forEach((k) => { if (m[k] && m[k].dispose) m[k].dispose(); });
        if (m.dispose) m.dispose();
      });
      if (o.geometry && o.geometry.dispose) o.geometry.dispose();
    });
    return seen.size;
  }

  static clearCache() {
    if (MaterialManager._shared) MaterialManager._shared.clear();
  }
  static cacheSize() { return MaterialManager._shared ? MaterialManager._shared.size : 0; }
}

/* ============================================================
   ModelRegistry
   ============================================================ */
export class ModelRegistry {
  constructor(manifest) {
    this.manifest = manifest;
    this.map = new Map();
    manifest.models.forEach((m) => { this.map.set(m.rigType, m); });
    this.proxyMap = new Map();
    manifest.proxies.forEach((m) => { this.proxyMap.set(m.rigType, m); });
  }
  /* 正式模型 → 沒有就回傳 null（呼叫端決定是否退回代理） */
  officialFor(rigType) { return this.map.get(rigType) || null; }
  proxyFor(rigType) { return this.proxyMap.get(rigType) || null; }
  resolve(rigType) {
    const o = this.officialFor(rigType);
    if (o) return { entry: o, isProxy: false };
    const p = this.proxyFor(rigType);
    if (p) return { entry: p, isProxy: true };
    return null;
  }
  list() {
    return this.manifest.all().map((m) => ({ modelId: m.modelId, rigType: m.rigType, official: !!m.official, verified: !!m.verified }));
  }
}

/* ============================================================
   AssetManager
   ============================================================ */
export class AssetManager {
  constructor(manifest, registry) {
    this.manifest = manifest;
    this.registry = registry;
    this.cache = new Map();        /* modelId -> record */
    this.instances = new Set();
    this.loader = new GLTFLoader();
    this.stats = { hits: 0, misses: 0, loads: 0, failures: 0, bytes: 0, loadMs: 0 };
    this.errors = [];
  }

  _record(modelId) { return this.cache.get(modelId) || null; }

  cached(modelId) { return this.cache.has(modelId); }

  /* 載入模型（含快取）。onProgress({modelId, loaded, total}) */
  async load(modelId, onProgress) {
    if (this.cache.has(modelId)) {
      this.stats.hits++;
      const rec = this.cache.get(modelId);
      rec.refs++;
      return rec;
    }
    const entry = this.manifest.get(modelId);
    if (!entry) throw new Error('manifest 沒有 modelId=' + modelId);
    this.stats.misses++;
    const url = this.manifest.urlOf(entry);
    const t0 = performance.now();
    const gltf = await new Promise((res, rej) => {
      this.loader.load(url, res,
        (ev) => { if (onProgress) onProgress({ modelId, loaded: ev.loaded || 0, total: ev.total || 0, phase: 'download' }); },
        (err) => { rej(new Error('GLB 載入失敗 ' + url + '：' + (err && err.message ? err.message : err))); });
    });
    const info = AssetValidator.inspectLoaded(entry, gltf);
    MaterialManager.prepare(gltf.scene, { anisotropy: 4 });
    const rec = {
      modelId, entry, gltf, src: gltf.scene, info,
      refs: 1, hits: 0, loadedAt: Date.now(), loadMs: Math.round(performance.now() - t0),
      fallback: false, proxyOf: null
    };
    this.cache.set(modelId, rec);
    this.stats.loads++;
    this.stats.loadMs += rec.loadMs;
    if (onProgress) onProgress({ modelId, loaded: 1, total: 1, phase: 'done', ms: rec.loadMs });
    return rec;
  }

  /* 載入指定 rigType 的模型：正式優先，失敗／不存在時退回代理（回傳 fallback 標記） */
  async loadForRig(rigType, opts) {
    opts = opts || {};
    const resolved = this.registry.resolve(rigType);
    if (!resolved) throw new Error('沒有 rigType=' + rigType + ' 的模型或代理');
    const entry = resolved.entry;
    try {
      const rec = await this.load(entry.modelId, opts.onProgress);
      rec.fallback = false; rec.proxyOf = null;
      return rec;
    } catch (e) {
      this.errors.push(String(e));
      this.stats.failures++;
      if (opts.allowProxy !== false) {
        const proxy = this.registry.proxyFor(rigType);
        if (proxy && proxy.modelId !== entry.modelId) {
          const rec = await this.load(proxy.modelId, opts.onProgress);
          rec.fallback = true; rec.proxyOf = entry.modelId;
          return rec;
        }
      }
      throw e;
    }
  }

  /* 建立一個實例：套用 scale / rotationOffset / groundOffset（腳底貼地、正面軸校正） */
  instantiate(modelId, opts) {
    opts = opts || {};
    const rec = this.cache.get(modelId);
    if (!rec) throw new Error('模型尚未載入：' + modelId);
    const e = rec.entry;
    const root = new THREE.Group();
    root.name = 'e4inst_' + modelId;
    let inner;
    try { inner = skeletonClone(rec.src); } catch (err) { inner = rec.src.clone(true); }
    /* 校正：先水平置中、腳底貼地、再旋轉正面軸、最後縮放 */
    inner.position.x -= rec.info.center[0];
    inner.position.z -= rec.info.center[2];
    inner.position.y -= rec.info.minY;
    inner.rotation.y += (e.rotationOffset && e.rotationOffset[1]) || 0;
    if (e.rotationOffset) {
      inner.rotation.x += e.rotationOffset[0] || 0;
      inner.rotation.z += e.rotationOffset[2] || 0;
    }
    const s = (e.scale || 1) * (opts.scaleMultiplier || 1);
    inner.scale.setScalar(s);
    root.add(inner);
    const inst = { root, inner, modelId, entry: e, info: rec.info, fallback: rec.fallback, proxyOf: rec.proxyOf, isProxy: !e.official, scaleApplied: s };
    this.instances.add(inst);
    rec.refs++;
    return inst;
  }

  /* 釋放實例（只移除實例，快取本體保留；unload 才釋放本體） */
  release(inst) {
    if (!inst) return;
    this.instances.delete(inst);
    if (inst.root && inst.root.parent) inst.root.parent.remove(inst.root);
    const rec = this.cache.get(inst.modelId);
    if (rec) rec.refs = Math.max(0, rec.refs - 1);
  }

  /* 徹底釋放模型本體（幾何／材質／貼圖）並從快取移除 */
  unload(modelId) {
    const rec = this.cache.get(modelId);
    if (!rec) return false;
    MaterialManager.dispose(rec.src);
    this.cache.delete(modelId);
    return true;
  }

  /* 快取資訊 */
  cacheInfo() {
    const out = [];
    this.cache.forEach((rec, id) => {
      out.push({ modelId: id, refs: rec.refs, loadMs: rec.loadMs, tris: rec.info.triangles, meshes: rec.info.meshes, fallback: rec.fallback });
    });
    return out;
  }
}

export default { AssetManifest, AssetValidator, MaterialManager, ModelRegistry, AssetManager, MANIFEST_REQUIRED };
