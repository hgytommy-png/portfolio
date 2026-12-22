/* ============================================================
   E4_3_RigMapper.js  (ES module)  —  E4-3a rig → 正式模型對照與實例化
   - 讀 E4_3_rig_model_manifest.json 的 rigs / models
   - 載入與實例化沿用 E4-1 的 AssetManager（唯讀 import，不改 E4-1）
   - 缺少資產的 rig 明確回傳 missing，不偷偷套代理或人形模型
   ============================================================ */
import * as THREE from './E4_libs/three.module.min.js';
import { AssetManifest, AssetValidator, MaterialManager, ModelRegistry, AssetManager } from './E4_AssetPipeline.js';

export class RigMapper {
  constructor(manifestData, baseUrl) {
    this.data = manifestData || {};
    this.baseUrl = baseUrl || './';
    this.assetManifest = new AssetManifest(this.data, this.baseUrl);
    this.registry = new ModelRegistry(this.assetManifest);
    this.manager = new AssetManager(this.assetManifest, this.registry);
    this.byRig = new Map();
    (this.data.rigs || []).forEach((r) => { this.byRig.set(r.rig, r); });
    this.byModel = new Map();
    (this.data.models || []).forEach((m) => { this.byModel.set(m.modelId, m); });
  }

  static async load(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('E4-3 manifest 載入失敗 HTTP ' + res.status);
    const data = await res.json();
    const base = url.substring(0, url.lastIndexOf('/') + 1);
    return new RigMapper(data, base);
  }

  rigList() { return Array.from(this.byRig.values()); }
  modelList() { return (this.data.models || []).slice(); }

  /* rig → 對照結果：{ rig, known, modelId, model, status } */
  modelForRig(rigType) {
    const r = this.byRig.get(rigType);
    if (!r) return { rig: rigType, known: false, modelId: null, model: null, status: 'unknown_rig' };
    if (!r.modelId) return { rig: rigType, known: true, modelId: null, model: null, status: r.status || 'missing_asset' };
    const m = this.byModel.get(r.modelId) || null;
    if (!m) return { rig: rigType, known: true, modelId: r.modelId, model: null, status: 'manifest_model_missing' };
    return { rig: rigType, known: true, modelId: r.modelId, model: m, status: 'formal' };
  }

  /* 檢查 rig 表的內部一致性：25 種、總樣本 193、不重複 */
  validateRigTable(expectedTemplates) {
    const rigs = this.data.rigs || [];
    const seen = new Set(), templates = new Set();
    let dupRigs = 0, dupTemplates = 0, sum = 0;
    rigs.forEach((r) => {
      if (seen.has(r.rig)) dupRigs++;
      seen.add(r.rig);
      const list = r.templates || [];
      if (typeof r.templateCount === 'number' && r.templateCount !== list.length) dupTemplates++;
      sum += list.length;
      list.forEach((k) => { if (templates.has(k)) dupTemplates++; templates.add(k); });
    });
    const formal = rigs.filter((r) => r.status === 'formal' && r.modelId).map((r) => r.rig);
    const missing = rigs.filter((r) => !r.modelId).map((r) => r.rig);
    return {
      rigCount: rigs.length,
      templateSum: sum,
      templatesUnique: templates.size,
      dupRigs, dupTemplates,
      formalRigs: formal,
      missingRigCount: missing.length,
      missingRigs: missing,
      ok: rigs.length === 25 && sum === (expectedTemplates || 193) && templates.size === sum && dupRigs === 0 && dupTemplates === 0
    };
  }

  async ensureModel(modelId) {
    return this.manager.load(modelId);
  }

  /* 建立 rig 的正式模型實例；沒有正式模型的 rig 回傳 missing（不套代理） */
  async instantiateForRig(rigType, opts) {
    opts = opts || {};
    const res = this.modelForRig(rigType);
    if (!res.model) {
      return { missing: true, rig: rigType, status: res.status, modelId: null, known: res.known };
    }
    const rec = await this.ensureModel(res.model.modelId);
    const inst = this.manager.instantiate(res.model.modelId, { scaleMultiplier: opts.scaleMultiplier || 1 });
    inst.rigType = rigType;
    inst.formal = true;
    inst.modelId = res.model.modelId;
    inst.entry = res.model;
    /* 模型宣告 fitHeight 時：依實測高度縮放到 targetHeight（不靠事前猜模型高度） */
    const m = res.model;
    if (m.fitHeight && m.targetHeight > 0 && rec.info && rec.info.size && rec.info.size[1] > 0) {
      const s = (m.targetHeight / rec.info.size[1]) * (opts.scaleMultiplier || 1);
      inst.inner.scale.setScalar(s);
      inst.scaleApplied = s;
    }
    this.ground(inst);
    return inst;
  }

  /* 縮放後重新置中 x/z、腳底貼地 y=0（AssetManager.instantiate 是先減再縮，scale≠1 時會偏） */
  ground(inst) {
    const inner = inst.inner, root = inst.root;
    for (let it = 0; it < 4; it++) {
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const c = new THREE.Vector3(); box.getCenter(c);
      if (Math.abs(c.x) < 1e-4 && Math.abs(c.z) < 1e-4 && Math.abs(box.min.y) < 1e-4) break;
      inner.position.x -= c.x;
      inner.position.z -= c.z;
      inner.position.y -= box.min.y;
    }
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    inst.groundBox = {
      minY: +box.min.y.toFixed(4), maxY: +box.max.y.toFixed(4),
      height: +(box.max.y - box.min.y).toFixed(4),
      cx: +((box.min.x + box.max.x) * 0.5).toFixed(4),
      cz: +((box.min.z + box.max.z) * 0.5).toFixed(4)
    };
    return inst.groundBox;
  }

  release(inst) { if (inst && !inst.missing) this.manager.release(inst); }
  unload(modelId) { return this.manager.unload(modelId); }
  stats() {
    return {
      cache: this.manager.cacheInfo(),
      hits: this.manager.stats.hits, loads: this.manager.stats.loads,
      misses: this.manager.stats.misses, failures: this.manager.stats.failures,
      errors: this.manager.errors.slice(0)
    };
  }
}

export default { RigMapper, AssetValidator, MaterialManager };
