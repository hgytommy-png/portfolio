/* ============================================================
   E4_5a_PerfLayer.js  (ES module)  —  E4-5a 效能最佳化圖層
   - 建在 E4-4a UnitAnimLayer 之上（子類，不改 E4-4a／E4-4b／E4-1 檔）
   - LOD：high（真實模型、每幀動畫）／mid（真實模型、midEvery 幀更新一次）
          ／far（InstancedMesh 低多邊形代理）／culled（視野或距離外不更新）
   - Frustum Culling：用 camera 的 projectionMatrix × matrixWorldInverse
   - 距離裁切：cullDist 之外不更新、不渲染（存在與否仍由原版 game.units.list 同步）
   - 動畫更新最佳化：mid 每 midEvery 幀更新一次；far／culled 不更新 mixer
   - 動態陰影限制：只有最近 shadowCasters 個 high 單位投射陰影；mid／far 不投影
   - InstancedMesh：遠距代理（生物用 Capsule、載具用 Box，各一個 InstancedMesh）
   - 材質共用：沿用 E4-1 MaterialManager 的共用快取（只讀取用量，不修改）
   - 貼圖壓縮：capModelTextures() 在模型首次載入後把貼圖重新取樣到 maxSize 以下
   - 模型快取：沿用 E4-1 AssetManager 的模型快取（hits／loads／misses 讀取）
   - 資源釋放：clear()／dispose() 釋放代理 buffer、圖層實例；unload 由呼叫端做
   - 原版仍是唯一戰鬥判定來源；本圖層只讀原版狀態，不寫入、不算命中／傷害
   ============================================================ */
import * as THREE from './E4_libs/three.module.min.js';
import { UnitAnimLayer } from './E4_4_UnitAnimLayer.js';
import { MaterialManager } from './E4_AssetPipeline.js';

const CAPPED = new WeakSet();

function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

const PROXY_COLORS = {
  humanoid: '#7b8fa8',
  bird: '#b9a36b',
  quad: '#a78a5c',
  bipedDino: '#8a9a5b',
  quadHeavy: '#7d7a5f',
  tank: '#6f7b6a',
  ship: '#8a8da8',
  insect: '#a28c5d',
  vehicle: '#8c8c8c'
};

function proxyKindOfRig(rigType) {
  const r = String(rigType || '');
  if (r === 'tank' || r === 'ship' || r === 'vehicle') return 'veh';
  return 'body';
}

function proxySizeOf(rigType, h) {
  const v = Math.max(0.5, num(h, 2));
  const r = String(rigType || '');
  if (r === 'humanoid') return [v * 0.32, v, v * 0.32];
  if (r === 'bird') return [v * 0.50, v, v * 0.62];
  if (r === 'quad') return [v * 0.50, v, v * 0.80];
  if (r === 'bipedDino') return [v * 0.46, v, v * 0.78];
  if (r === 'quadHeavy') return [v * 0.74, v, v * 0.90];
  if (r === 'tank') return [v * 0.70, v, v * 0.90];
  if (r === 'ship') return [v * 0.58, v, v * 0.92];
  if (r === 'insect') return [v * 0.42, v, v * 0.42];
  if (r === 'vehicle') return [v * 0.55, v, v * 0.92];
  return [v * 0.46, v, v * 0.46];
}

/* ============================================================
   貼圖壓縮（重新取樣；不改原始 GLB）
   - 遍歷 rec.src 的材質，對所有 isTexture 的貼圖，若最大邊 > maxSize，
     以 Canvas 2D drawImage 縮到 maxSize，換成共用 CanvasTexture。
   - 保留 colorSpace／flipY／wrap／repeat／offset／center／rotation／channel；
     anisotropy 上限 maxAnisotropy（預設 2）。原貼圖最後 dispose。
   - 同一張舊貼圖在材質間共用；縮圖後也共用。
   ============================================================ */
export function capModelTextures(rec, opts) {
  opts = opts || {};
  const out = { ok: false, modelId: rec && rec.modelId ? rec.modelId : '?', textures: 0, materials: 0, skipped: 0, failed: 0, beforePixels: 0, afterPixels: 0, beforeMax: 0, afterMax: 0, detail: [] };
  if (!rec || !rec.src || CAPPED.has(rec)) return out;
  if (typeof document === 'undefined') return out;
  const maxSize = Math.max(64, num(opts.maxSize, 512));
  const maxAniso = Math.max(1, num(opts.maxAnisotropy, 2));
  const oldToNew = new Map();
  const oldSet = new Set();
  const seenMat = new Set();
  const seenNew = new Set();
  let changedMats = 0;
  const imgSize = (img) => {
    if (!img) return null;
    const w = num(img.width || img.naturalWidth || img.videoWidth, 0);
    const h = num(img.height || img.naturalHeight || img.videoHeight, 0);
    return (w > 0 && h > 0) ? [w, h] : null;
  };
  try {
    rec.src.traverse((o) => {
      if (!o.isMesh) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      list.forEach((m) => {
        if (!m || seenMat.has(m)) return;
        seenMat.add(m);
        let matChanged = false;
        Object.keys(m).forEach((k) => {
          const v = m[k];
          if (!v || !v.isTexture) return;
          if (v.isCompressedTexture) { out.skipped++; return; }
          const old = v;
          const img = old.image;
          const sz = imgSize(img);
          if (!sz) { out.skipped++; return; }
          const beforeW = sz[0], beforeH = sz[1];
          const beforeMax = Math.max(beforeW, beforeH);
          if (beforeMax <= maxSize) { out.skipped++; return; }
          let nt = oldToNew.get(old.uuid) || null;
          if (!nt) {
            const sc = maxSize / beforeMax;
            const cw = Math.max(1, Math.round(beforeW * sc));
            const ch = Math.max(1, Math.round(beforeH * sc));
            const cv = document.createElement('canvas');
            cv.width = cw; cv.height = ch;
            const ctx = cv.getContext('2d');
            if (!ctx) { out.failed++; return; }
            try { ctx.drawImage(img, 0, 0, cw, ch); }
            catch (e) { out.failed++; return; }
            nt = new THREE.CanvasTexture(cv);
            nt.name = old.name || ('e4_5a_cap_' + cw + 'x' + ch);
            nt.flipY = old.flipY;
            nt.colorSpace = old.colorSpace;
            nt.wrapS = old.wrapS; nt.wrapT = old.wrapT;
            nt.repeat.copy(old.repeat); nt.offset.copy(old.offset);
            nt.center.copy(old.center); nt.rotation = old.rotation;
            nt.channel = old.channel;
            nt.anisotropy = Math.min(old.anisotropy || 1, maxAniso);
            nt.minFilter = old.minFilter; nt.magFilter = old.magFilter;
            nt.generateMipmaps = old.generateMipmaps;
            nt.needsUpdate = true;
            oldToNew.set(old.uuid, nt);
            oldSet.add(old);
            out.textures++;
            out.beforePixels += beforeW * beforeH;
            out.afterPixels += cw * ch;
            out.beforeMax = Math.max(out.beforeMax, beforeMax);
            out.afterMax = Math.max(out.afterMax, Math.max(cw, ch));
            out.detail.push({ key: k, from: beforeW + 'x' + beforeH, to: cw + 'x' + ch });
            if (out.detail.length > 24) out.detail.shift();
          }
          m[k] = nt;
          matChanged = true;
          if (seenNew.has(nt.uuid)) { /* 共用 */ } else seenNew.add(nt.uuid);
        });
        if (matChanged) changedMats++;
      });
    });
    out.materials = changedMats;
    /* 舊貼圖已不在任何材質上，釋放 GPU 資源（保留 new 的 CanvasTexture） */
    oldSet.forEach((t) => { try { t.dispose(); } catch (e) {} });
  } catch (e) {
    out.failed++;
    out.error = String(e && e.message ? e.message : e);
  }
  CAPPED.add(rec);
  out.ok = true;
  return out;
}

/* ============================================================
   UnitPerfLayer
   ============================================================ */
export class UnitPerfLayer extends UnitAnimLayer {
  constructor(opts) {
    super(opts || {});
    opts = opts || {};
    this.camera = opts.camera || null;
    this.highDist = Math.max(1, num(opts.highDist, 70));
    this.midDist = Math.max(this.highDist + 1, num(opts.midDist, 120));
    this.cullDist = Math.max(this.midDist + 1, num(opts.cullDist, 145));
    this.midEvery = Math.max(1, Math.round(num(opts.midEvery, 2)));
    this.shadowCasters = Math.max(0, Math.round(num(opts.shadowCasters, 8)));
    this.useLod = opts.useLod !== false;
    this.useFrustum = opts.useFrustum !== false;
    this.useDistance = opts.useDistance !== false;
    this.proxyMax = Math.max(16, Math.round(num(opts.maxProxies, 160)));
    this.proxyPeak = 0;
    this.perfFrames = 0;
    this.perfCounts = this._blankCounts();
    this.perfPeaks = this._blankCounts();
    this.perfTotals = { updated: 0, skipped: 0, frames: 0, midFrames: 0, highFrames: 0 };
    this.perfErrors = [];
    this._frustum = new THREE.Frustum();
    this._projScreen = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
    this._pm = new THREE.Matrix4();
    this._pq = new THREE.Quaternion();
    this._pe = new THREE.Euler();
    this._pv = new THREE.Vector3();
    this._ps = new THREE.Vector3();
    this._pc = new THREE.Color();
    this._proxyColors = new Map();
    Object.keys(PROXY_COLORS).forEach((k) => this._proxyColors.set(k, new THREE.Color(PROXY_COLORS[k])));
    this._defaultProxyColor = new THREE.Color('#8c8c8c');
    this._proxyGroup = new THREE.Group();
    this._proxyGroup.name = 'e4_5a_unit_proxies';
    const bodyGeo = (THREE.CapsuleGeometry)
      ? new THREE.CapsuleGeometry(0.36, 0.55, 2, 5)
      : new THREE.CylinderGeometry(0.36, 0.36, 1.27, 6, 1);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.02, flatShading: true });
    this.proxyBody = new THREE.InstancedMesh(bodyGeo, bodyMat, this.proxyMax);
    this.proxyBody.name = 'e4_5a_proxy_body';
    this.proxyBody.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.proxyBody.frustumCulled = false;
    this.proxyBody.castShadow = false;
    this.proxyBody.receiveShadow = false;
    this.proxyBody.count = 0;
    const vehGeo = new THREE.BoxGeometry(1, 1, 1);
    const vehMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.02, flatShading: true });
    this.proxyVeh = new THREE.InstancedMesh(vehGeo, vehMat, this.proxyMax);
    this.proxyVeh.name = 'e4_5a_proxy_veh';
    this.proxyVeh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.proxyVeh.frustumCulled = false;
    this.proxyVeh.castShadow = false;
    this.proxyVeh.receiveShadow = false;
    this.proxyVeh.count = 0;
    this._proxyGroup.add(this.proxyBody);
    this._proxyGroup.add(this.proxyVeh);
    if (this.scene) this.scene.add(this._proxyGroup);
  }

  _blankCounts() {
    return {
      high: 0, mid: 0, far: 0, culled: 0, frustumCulled: 0, distanceCulled: 0,
      activeModels: 0, activeDistinct: 0, proxyInstances: 0, proxyBody: 0, proxyVeh: 0,
      shadowCasters: 0, shadowMeshes: 0, updated: 0, skipped: 0
    };
  }

  _perfErr(msg) {
    const s = String(msg).slice(0, 200);
    if (this.perfErrors.length < 12) this.perfErrors.push(s);
    try { console.warn('[E4-5a perf]', s); } catch (e) {}
  }

  _proxyKindFor(rigType) { return proxyKindOfRig(rigType); }
  _proxyColorFor(rigType) {
    return this._proxyColors.get(String(rigType || '')) || this._defaultProxyColor;
  }
  _proxySizeFor(rigType, h) { return proxySizeOf(rigType, h); }

  async _create(u) {
    const e = await super._create(u);
    if (e) {
      e.perfDt = 0; e.perfReal = 0; e.perfSkip = 0; e.perfLod = 'high'; e.perfDist = 0;
      e.shadowOn = false; e.meshList = [];
      e.proxyKind = this._proxyKindFor(e.rigType);
      e.proxyColor = this._proxyColorFor(e.rigType);
      e.proxySize = this._proxySizeFor(e.rigType, e.height);
      try {
        e.inst.inner.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = false;
            o.receiveShadow = false;
            e.meshList.push(o);
          }
        });
      } catch (err) { this._perfErr('meshList: ' + err); }
    }
    return e;
  }

  _setCastShadow(e, on) {
    if (!e || e.shadowOn === on) return;
    e.shadowOn = on;
    const list = e.meshList || [];
    for (let i = 0; i < list.length; i++) {
      try { list[i].castShadow = on; } catch (err) {}
    }
  }

  _syncRoot(e, u) {
    const ang = num(u.angle, 0);
    const p = this._world(u.x, u.y);
    const lift = Math.max(0, num(u.z, 0)) * this.mapScale;
    const gy = num(this.heightAt(p.x, p.z), 0);
    e.inst.root.position.set(p.x, gy + lift, p.z);
    e.inst.root.rotation.y = Math.PI / 2 - ang;
  }

  _commitProxies(body, veh, counts) {
    const mb = this.proxyBody, mv = this.proxyVeh;
    const nB = Math.min(body.length, this.proxyMax);
    const nV = Math.min(veh.length, this.proxyMax);
    mb.count = nB; mv.count = nV;
    const write = (mesh, list, n, isBody) => {
      for (let i = 0; i < n; i++) {
        const q = list[i];
        this._pe.set(0, q.rot, 0);
        this._pq.setFromEuler(this._pe);
        if (isBody) {
          /* Capsule 基礎高 1.27、直徑 0.72 */
          this._ps.set(q.sx / 0.72, q.sy / 1.27, q.sz / 0.72);
        } else {
          this._ps.set(q.sx, q.sy, q.sz);
        }
        this._pv.set(q.x, q.y, q.z);
        this._pm.compose(this._pv, this._pq, this._ps);
        mesh.setMatrixAt(i, this._pm);
        this._pc.copy(q.color);
        try { mesh.setColorAt(i, this._pc); } catch (err) { this._perfErr('setColorAt: ' + err); }
      }
      if (n > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    };
    try {
      write(mb, body, nB, true);
      write(mv, veh, nV, false);
    } catch (e) { this._perfErr('commitProxies: ' + e); }
    counts.proxyBody = nB; counts.proxyVeh = nV;
    counts.proxyInstances = nB + nV;
    if (counts.proxyInstances > this.proxyPeak) this.proxyPeak = counts.proxyInstances;
  }

  /* 這是 UnitAnimLayer.sync 每幀呼叫的更新；子類覆寫為 LOD／culling 版本 */
  _updateAll(game, units, adt, realDt) {
    this.perfFrames++;
    const c = this._blankCounts();
    const ents = this.entities;
    if (!ents.size) {
      this._commitProxies([], [], c);
      this.perfCounts = c;
      return;
    }
    const cam = this.camera;
    let frustumReady = false, camX = 0, camY = 0, camZ = 0;
    if (cam) {
      try {
        cam.updateMatrixWorld();
        if (this.useFrustum) {
          this._projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
          this._frustum.setFromProjectionMatrix(this._projScreen);
          frustumReady = true;
        }
        camX = cam.position.x; camY = cam.position.y; camZ = cam.position.z;
      } catch (e) { this._perfErr('frustum: ' + e); }
    }
    const bodyProxies = [];
    const vehProxies = [];
    const highList = [];
    const activeIds = new Set();
    ents.forEach((e) => {
      try {
        const u = e.u;
        if (!u) return;
        const w = this._world(u.x, u.y);
        const gy = num(this.heightAt(w.x, w.z), 0);
        const h = e.height;
        const cy = gy + h * 0.5;
        let dist = 0, inView = true;
        if (cam) {
          const dx = w.x - camX, dy = cy - camY, dz = w.z - camZ;
          dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (frustumReady) {
            this._sphere.center.set(w.x, cy, w.z);
            this._sphere.radius = Math.max(1.0, h * 0.72);
            inView = this._frustum.intersectsSphere(this._sphere);
          }
        }
        let lod = 'high';
        if (!inView) { lod = 'culled'; c.frustumCulled++; }
        else if (this.useDistance && dist > this.cullDist) { lod = 'culled'; c.distanceCulled++; }
        else if (this.useLod && dist > this.midDist) lod = 'far';
        else if (this.useLod && dist > this.highDist) lod = 'mid';
        e.perfLod = lod;
        e.perfDist = dist;

        if (lod === 'culled') {
          if (e.inst.root.visible) e.inst.root.visible = false;
          e.perfDt = 0; e.perfReal = 0; e.perfSkip = 0;
          c.culled++;
          this._setCastShadow(e, false);
          return;
        }
        if (lod === 'far') {
          if (e.inst.root.visible) e.inst.root.visible = false;
          e.perfDt = 0; e.perfReal = 0; e.perfSkip = 0;
          c.far++;
          this._setCastShadow(e, false);
          const size = e.proxySize || this._proxySizeFor(e.rigType, h);
          const q = {
            x: w.x, y: gy + h * 0.5, z: w.z, rot: Math.PI / 2 - num(u.angle, 0),
            sx: size[0], sy: size[1], sz: size[2],
            color: e.proxyColor || this._proxyColorFor(e.rigType)
          };
          if (e.proxyKind === 'veh') vehProxies.push(q); else bodyProxies.push(q);
          return;
        }
        if (!e.inst.root.visible) e.inst.root.visible = true;
        if (lod === 'high') {
          c.high++;
          activeIds.add(e.modelId);
          this._updateEntity(e, adt, realDt, game);
          c.updated++;
          e.perfDt = 0; e.perfReal = 0; e.perfSkip = 0;
          highList.push(e);
        } else {
          c.mid++;
          activeIds.add(e.modelId);
          e.perfDt += adt; e.perfReal += realDt; e.perfSkip++;
          if (e.perfSkip >= this.midEvery) {
            const dAcc = e.perfDt, rAcc = e.perfReal;
            e.perfDt = 0; e.perfReal = 0; e.perfSkip = 0;
            this._updateEntity(e, dAcc, rAcc, game);
            c.updated++;
          } else {
            /* 未更新 mixer 的幀：只更新原版座標對應的 root transform（純讀取） */
            this._syncRoot(e, u);
            c.skipped++;
          }
          this._setCastShadow(e, false);
        }
      } catch (err) { this._perfErr('entity: ' + err); }
    });
    /* 限制動態陰影：只有最近的 shadowCasters 個 high 單位投影；其餘不投影 */
    if (highList.length) {
      if (this.shadowCasters > 0) {
        highList.sort((a, b) => a.perfDist - b.perfDist);
        for (let i = 0; i < highList.length; i++) {
          const e = highList[i];
          const on = i < this.shadowCasters;
          this._setCastShadow(e, on);
          if (on) { c.shadowCasters++; c.shadowMeshes += (e.meshList ? e.meshList.length : 0); }
        }
      } else {
        for (let i = 0; i < highList.length; i++) this._setCastShadow(highList[i], false);
      }
    }
    c.activeModels = c.high + c.mid;
    c.activeDistinct = activeIds.size;
    this._commitProxies(bodyProxies, vehProxies, c);
    this.perfCounts = c;
    if (c.activeModels > this.perfPeaks.activeModels) this.perfPeaks.activeModels = c.activeModels;
    if (c.high > this.perfPeaks.high) this.perfPeaks.high = c.high;
    if (c.mid > this.perfPeaks.mid) this.perfPeaks.mid = c.mid;
    if (c.far > this.perfPeaks.far) this.perfPeaks.far = c.far;
    if (c.culled > this.perfPeaks.culled) this.perfPeaks.culled = c.culled;
    if (c.frustumCulled > this.perfPeaks.frustumCulled) this.perfPeaks.frustumCulled = c.frustumCulled;
    if (c.distanceCulled > this.perfPeaks.distanceCulled) this.perfPeaks.distanceCulled = c.distanceCulled;
    if (c.proxyInstances > this.perfPeaks.proxyInstances) this.perfPeaks.proxyInstances = c.proxyInstances;
    if (c.activeDistinct > this.perfPeaks.activeDistinct) this.perfPeaks.activeDistinct = c.activeDistinct;
    if (c.shadowCasters > this.perfPeaks.shadowCasters) this.perfPeaks.shadowCasters = c.shadowCasters;
    if (c.shadowMeshes > this.perfPeaks.shadowMeshes) this.perfPeaks.shadowMeshes = c.shadowMeshes;
  }

  perfReset() {
    this.perfPeaks = this._blankCounts();
    this.perfTotals = { updated: 0, skipped: 0, frames: 0, midFrames: 0, highFrames: 0 };
    this.proxyPeak = 0;
  }

  perf() {
    const c = this.perfCounts;
    const ms = this.mapper && typeof this.mapper.stats === 'function' ? this.mapper.stats() : null;
    let cache = [], hits = 0, loads = 0, misses = 0, failures = 0;
    if (ms) {
      cache = ms.cache || [];
      hits = ms.hits || 0; loads = ms.loads || 0; misses = ms.misses || 0; failures = ms.failures || 0;
    }
    return {
      frames: this.perfFrames,
      high: c.high, mid: c.mid, far: c.far, culled: c.culled,
      frustumCulled: c.frustumCulled, distanceCulled: c.distanceCulled,
      activeModels: c.activeModels, activeDistinct: c.activeDistinct,
      proxyInstances: c.proxyInstances, proxyBody: c.proxyBody, proxyVeh: c.proxyVeh,
      proxyPeak: this.proxyPeak,
      shadowCasters: c.shadowCasters, shadowMeshes: c.shadowMeshes,
      updated: c.updated, skipped: c.skipped,
      peaks: Object.assign({}, this.perfPeaks),
      limits: { highDist: this.highDist, midDist: this.midDist, cullDist: this.cullDist, midEvery: this.midEvery, shadowCasters: this.shadowCasters, maxProxies: this.proxyMax },
      cache: { models: cache.length, hits: hits, loads: loads, misses: misses, failures: failures, detail: cache },
      sharedMaterials: MaterialManager.cacheSize(),
      errors: this.errors.length, perfErrors: this.perfErrors.slice(0),
      entities: this.entities.size, pending: this.pending.size, missing: this.missing.size
    };
  }

  clear() {
    super.clear();
    const c = this._blankCounts();
    try { this.proxyBody.count = 0; this.proxyVeh.count = 0; } catch (e) {}
    this._commitProxies([], [], c);
    this.perfCounts = c;
    this.perfReset();
  }

  dispose() {
    try { UnitAnimLayer.prototype.dispose.call(this); } catch (e) {}
    try {
      this.proxyBody.geometry.dispose(); this.proxyBody.material.dispose();
      this.proxyVeh.geometry.dispose(); this.proxyVeh.material.dispose();
      if (this.proxyBody.dispose) this.proxyBody.dispose();
      if (this.proxyVeh.dispose) this.proxyVeh.dispose();
    } catch (e) {}
    try { if (this._proxyGroup.parent) this._proxyGroup.parent.remove(this._proxyGroup); } catch (e) {}
  }
}

export default { UnitPerfLayer, capModelTextures };
