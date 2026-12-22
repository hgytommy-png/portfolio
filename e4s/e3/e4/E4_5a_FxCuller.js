/* ============================================================
   E4_5a_FxCuller.js  (ES module) — E4-5a FX 視覺扇出裁切
   - 只讀 FxLayer 的視覺群組（terrainGroup／zoneGroup／skillGroup／fxGroup 子群組）
     與 camera，不寫入原版遊戲資料，不改 E4-4b FxLayer 檔。
   - 依 camera frustum＋距離裁切，把看不到或太遠的 FX 視覺 group.visible=false；
     看得見的才 visible=true。pPoints（原版粒子，單一 draw call）與 debrisMesh
     （InstancedMesh，單一 draw call）不逐個裁切；skillGroup 本身不裁。
   - 只影響呈現：原版 projectiles／dangerZones／smokeZones／traps／terrain 仍在原版，
     FxLayer.stats() 的計數仍包含全部視覺；本模組只降低 draw calls／GPU 填充。
   - 與 UnitPerfLayer 的 LOD／Frustum Culling 分開；兩者都只呈現。
   ============================================================ */
import * as THREE from './E4_libs/three.module.min.js';

function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }

export class FxCuller {
  constructor(opts) {
    opts = opts || {};
    this.camera = opts.camera || null;
    this.dist = Math.max(10, num(opts.dist, 180));
    this.enabled = opts.enabled !== false;
    this.terrainRadius = Math.max(1, num(opts.terrainRadius, 36));
    this.zoneRadius = Math.max(1, num(opts.zoneRadius, 46));
    this.skillRadius = Math.max(1, num(opts.skillRadius, 14));
    this.fxRadius = Math.max(1, num(opts.fxRadius, 12));
    this._frustum = new THREE.Frustum();
    this._proj = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
    this._counts = { frames: 0, groups: 0, visible: 0, culledFrustum: 0, culledDist: 0, hiddenOther: 0 };
    this._peaks = { visible: 0, culledFrustum: 0, culledDist: 0, culled: 0 };
    this._totalPeak = 0;
    this.errors = [];
  }

  _err(msg) {
    const s = String(msg).slice(0, 200);
    if (this.errors.length < 8) this.errors.push(s);
  }

  reset() {
    this._counts = { frames: 0, groups: 0, visible: 0, culledFrustum: 0, culledDist: 0, hiddenOther: 0 };
    this._peaks = { visible: 0, culledFrustum: 0, culledDist: 0, culled: 0 };
    this._totalPeak = 0;
    this.errors.length = 0;
  }

  stats() {
    const c = this._counts;
    return { counts: Object.assign({}, c), peaks: Object.assign({}, this._peaks), totalPeak: this._totalPeak, dist: this.dist, enabled: this.enabled, errors: this.errors.length };
  }

  /* 回傳 true = 可見；false = 已裁切 */
  _test(g, radius, cam, counts) {
    if (!g) return false;
    const p = g.position;
    const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d - radius > this.dist) {
      g.visible = false; counts.culledDist++; return false;
    }
    this._sphere.center.set(p.x, p.y, p.z);
    this._sphere.radius = radius;
    if (!this._frustum.intersectsSphere(this._sphere)) {
      g.visible = false; counts.culledFrustum++; return false;
    }
    g.visible = true; counts.visible++; return true;
  }

  cull(fx, camera) {
    const c = this._counts;
    c.groups = 0; c.visible = 0; c.culledFrustum = 0; c.culledDist = 0; c.hiddenOther = 0;
    if (!this.enabled || !fx || !camera) { c.frames++; return c; }
    try {
      camera.updateMatrixWorld();
      this._proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this._frustum.setFromProjectionMatrix(this._proj);
      const cam = camera.position;
      const testList = (group, radius) => {
        if (!group || !group.children) return;
        for (let i = 0; i < group.children.length; i++) {
          const g = group.children[i];
          if (!g || g.isPoints || g.isInstancedMesh) continue;
          c.groups++;
          this._test(g, radius, cam, c);
        }
      };
      /* 地形／區域（危險區、煙霧區、陷阱、施放中範圍）／技能範圍／投射物與一次性爆炸 */
      testList(fx.terrainGroup, this.terrainRadius);
      testList(fx.zoneGroup, this.zoneRadius);
      testList(fx.skillGroup, this.skillRadius);
      if (fx.fxGroup && fx.fxGroup.children) {
        for (let i = 0; i < fx.fxGroup.children.length; i++) {
          const g = fx.fxGroup.children[i];
          if (!g || g === fx.pPoints || g === fx.debrisMesh || g === fx.skillGroup) continue;
          if (g.isPoints || g.isInstancedMesh) continue;
          c.groups++;
          this._test(g, this.fxRadius, cam, c);
        }
      }
    } catch (e) { this._err('cull: ' + e); }
    c.frames++;
    const cut = c.culledFrustum + c.culledDist;
    if (c.visible > this._peaks.visible) this._peaks.visible = c.visible;
    if (c.culledFrustum > this._peaks.culledFrustum) this._peaks.culledFrustum = c.culledFrustum;
    if (c.culledDist > this._peaks.culledDist) this._peaks.culledDist = c.culledDist;
    if (cut > this._peaks.culled) this._peaks.culled = cut;
    if (cut > this._totalPeak) this._totalPeak = cut;
    return c;
  }
}

export default { FxCuller };
