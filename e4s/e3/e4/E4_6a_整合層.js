/* ============================================================
   E4_6a_整合層.js  (ES module)  —  E4-6a 接回原版遊戲核心
   - 把 E4 的 3D 視覺層（E4-5a UnitPerfLayer／E4-4b FxLayer）接回原版遊戲核心
   - 原版仍是唯一戰鬥、經濟、編輯、AI 判定來源：
     本層的所有操作都呼叫原版既有方法（input.placeUnit／input.placeTool／
     deleteUnit／undoStack.undo／pauseBattle／startBattle／ui.showInfo …），
     不另外實作命中、傷害、金錢、戰值、Undo 或地形的第二套邏輯
   - 只讀原版狀態：game.units.list、game.terrain.list、game.projectiles、
     game.economy、game.camera、game.selectedUnit 等
   - 座標換算沿用 E4-0／E4-4a：
     3D x = (2D x − worldW/2) × mapScale、3D z = (2D y − worldH/2) × mapScale
   - 相機：把原版 CameraController（x／y／zoom／targetZoom）換算成 three.js 相機，
     原版相機是唯一相機狀態；3D 視角只是它的呈現
   ============================================================ */

const DEFAULT_WORLD = { w: 4200, h: 3200 };
const DEFAULT_SCALE = 0.15;

function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

/* ============================================================
   IntegrationLayer：原版核心 ⇄ E4 3D 圖層的整合介面
   - opts.game：原版 game（必填）
   - opts.unitLayer：E4-5a UnitPerfLayer
   - opts.fx：E4-4b FxLayer
   - opts.camera：three.js PerspectiveCamera
   - opts.fov／opts.pitchDeg：3D 視角參數
   ============================================================ */
export class IntegrationLayer {
  constructor(opts) {
    opts = opts || {};
    this.game = opts.game || null;
    this.unitLayer = opts.unitLayer || null;
    this.fx = opts.fx || null;
    this.camera = opts.camera || null;
    this.mapScale = num(opts.mapScale, DEFAULT_SCALE);
    this.worldW = num(opts.worldW, DEFAULT_WORLD.w);
    this.worldH = num(opts.worldH, DEFAULT_WORLD.h);
    this.fov = num(opts.fov, 50);
    this.pitchDeg = num(opts.pitchDeg, 52);
    this.minZoom = num(opts.minZoom, 0.16);
    this.maxZoom = num(opts.maxZoom, 1.6);
    this.errors = [];
    this.log = [];
    this.actions = { place: 0, select: 0, delete: 0, terrain: 0, undo: 0, redo: 0, camera: 0 };
    this.lastPlaceAt = null;
    this._camState = { distance: 0, tx: 0, ty: 0, tz: 0, pitch: 0 };
  }

  _err(msg) {
    const s = String(msg).slice(0, 400);
    if (this.errors.length < 24) this.errors.push(s);
    try { console.warn('[E4-6a]', s); } catch (e) {}
  }

  _note(msg) {
    const s = String(msg).slice(0, 200);
    this.log.push({ t: Date.now(), msg: s });
    if (this.log.length > 80) this.log.shift();
  }

  /* ---------- 座標換算 ---------- */
  worldTo2d(wx, wz) {
    return {
      x: (num(wx, 0) / this.mapScale) + this.worldW * 0.5,
      y: (num(wz, 0) / this.mapScale) + this.worldH * 0.5
    };
  }

  to3d(x2, y2) {
    return {
      x: (num(x2, this.worldW * 0.5) - this.worldW * 0.5) * this.mapScale,
      z: (num(y2, this.worldH * 0.5) - this.worldH * 0.5) * this.mapScale
    };
  }

  /* ---------- 相機：原版 → three.js ----------
     原版 CameraController 的可視世界高度 = vh / zoom（2D px），換成 3D world 要 × mapScale。
     以 fov 反推相機距離，讓 3D 視野的垂直跨度和原版一致：
       halfSpan = (vh / zoom × mapScale) / 2、distance = halfSpan / tan(fov/2)
     相機位置 = 目標點 + (0, sin(pitch), cos(pitch)) × distance，看向目標點。 */
  cameraSpan() {
    const g = this.game;
    const cam = g && g.camera ? g.camera : null;
    const vh = cam ? num(cam.vh, 844) : 844;
    const zoom = cam ? clamp(num(cam.zoom, 0.45), this.minZoom, this.maxZoom) : 0.45;
    const spanWorld = (vh / zoom) * this.mapScale;
    return { vh: vh, zoom: zoom, spanWorld: spanWorld };
  }

  syncCamera() {
    const g = this.game, cam3 = this.camera;
    if (!g || !cam3 || !g.camera) return null;
    const c = this.cameraSpan();
    const p = this.to3d(g.camera.x, g.camera.y);
    const half = c.spanWorld / 2;
    const dist = half / Math.tan((this.fov * Math.PI / 180) / 2);
    const pitch = this.pitchDeg * Math.PI / 180;
    /* 視角有一半被地面擋住，實際需要更遠一點才裝得下同樣跨度：
       以「地面垂直跨度」反推 → 距離乘上 pitch 補償 */
    const d = dist * (1 / Math.max(0.45, Math.sin(pitch)));
    const y = Math.sin(pitch) * d;
    const back = Math.cos(pitch) * d;
    cam3.position.set(p.x, y, p.z + back);
    cam3.lookAt(p.x, 0, p.z);
    cam3.fov = this.fov;
    cam3.near = Math.max(0.1, d * 0.02);
    cam3.far = Math.max(400, d * 3.2);
    cam3.updateProjectionMatrix();
    this._camState = { distance: +d.toFixed(2), tx: p.x, ty: 0, tz: p.z, pitch: this.pitchDeg, zoom: c.zoom, spanWorld: +c.spanWorld.toFixed(2) };
    return this._camState;
  }

  cameraState() { return Object.assign({}, this._camState); }

  /* 原版相機操作（與原版鍵盤 W/A/S/D、Q/E 同一批欄位；不另寫一套相機模型） */
  panOriginal(dx, dy) {
    const g = this.game; if (!g || !g.camera) return false;
    g.camera.x += num(dx, 0);
    g.camera.y += num(dy, 0);
    this.actions.camera++;
    return true;
  }

  zoomOriginal(factor) {
    const g = this.game; if (!g || !g.camera) return false;
    const cam = g.camera;
    const z = clamp(num(cam.targetZoom, cam.zoom) * num(factor, 1), cam.minZoom || 0.12, cam.maxZoom || 2.5);
    cam.targetZoom = z;
    this.actions.camera++;
    return true;
  }

  /* ---------- 編輯操作（全部走原版既有方法） ---------- */
  setTemplate(tplKey) {
    const g = this.game; if (!g) return false;
    if (tplKey && g.state === 'battle') { g.toast('戰鬥中無法放置單位'); return false; }
    g.selectedTemplate = tplKey || null;
    if (tplKey) { g.selectedTool = null; g.deleteMode = false; }
    try { if (g.ui && g.ui.syncDeleteButton) g.ui.syncDeleteButton(); } catch (e) {}
    return g.selectedTemplate === tplKey;
  }

  setTerrainTool(type) {
    const g = this.game; if (!g) return false;
    if (type && g.state === 'battle') { g.toast('戰鬥中無法放置地形'); return false; }
    g.selectedTool = type ? { kind: 'terrain', type: type } : null;
    if (type) { g.selectedTemplate = null; g.deleteMode = false; }
    try { if (g.ui && g.ui.syncDeleteButton) g.ui.syncDeleteButton(); } catch (e) {}
    return !!(g.selectedTool && g.selectedTool.type === type);
  }

  setDeleteMode(on) {
    const g = this.game; if (!g) return false;
    if (on && g.state !== 'build') { g.toast('只能在建造模式使用刪除模式'); return false; }
    g.deleteMode = !!on;
    if (on) { g.selectedTemplate = null; g.selectedTool = null; }
    try { if (g.ui && g.ui.syncDeleteButton) g.ui.syncDeleteButton(); } catch (e) {}
    return g.deleteMode === !!on;
  }

  /* 點擊地面（2D 世界座標）＝ 原版 InputController 的同一條路徑：
     deleteMode → placeTemplate → placeTool → 選取單位 → 取消選取 */
  tapWorld(x2, y2) {
    const g = this.game; if (!g || !g.input) return { ok: false, reason: 'no input' };
    const before = {
      units: g.units.list.length,
      terrain: g.terrain.list.length,
      money: g.economy.get(g.currentTeamId),
      selected: g.selectedUnit
    };
    try {
      if (g.deleteMode && g.state === 'build') {
        const du = g.input.pickUnit(x2, y2);
        if (du) {
          const ok = g.deleteUnit(du);
          this.actions.delete++;
          this._note('delete unit ' + (du.tplKey || du.name) + ' → ' + ok);
          return { ok: ok, kind: 'deleteUnit', before: before, after: this.snapshot() };
        }
        const dobj = g.input.pickObject ? g.input.pickObject(x2, y2) : null;
        if (dobj) {
          const ok2 = g.deleteObject(dobj);
          this.actions.delete++;
          return { ok: ok2, kind: 'deleteObject', before: before, after: this.snapshot() };
        }
        return { ok: false, kind: 'deleteMiss', before: before, after: this.snapshot() };
      }
      if (g.selectedTemplate && g.state !== 'battle') {
        g.input.placeUnit(x2, y2);
        this.actions.place++;
        const after = this.snapshot();
        this.lastPlaceAt = after.units > before.units ? { x: x2, y: y2, tpl: g.selectedTemplate } : null;
        return { ok: after.units > before.units, kind: 'placeUnit', before: before, after: after };
      }
      if (g.selectedTool && g.state !== 'battle') {
        g.input.placeTool(x2, y2);
        this.actions.terrain++;
        const after = this.snapshot();
        return { ok: after.terrain > before.terrain, kind: 'placeTool', before: before, after: after };
      }
      const u = g.input.pickUnit(x2, y2);
      if (u) {
        g.selectedUnit = u;
        if (g.ui && g.ui.showInfo) g.ui.showInfo(u);
        this.actions.select++;
        this._note('select ' + (u.tplKey || u.name));
        return { ok: true, kind: 'select', unit: u, before: before, after: this.snapshot() };
      }
      g.selectedUnit = null;
      if (g.ui && g.ui.hideInfo) g.ui.hideInfo();
      return { ok: true, kind: 'deselect', before: before, after: this.snapshot() };
    } catch (e) {
      this._err('tapWorld: ' + e);
      return { ok: false, reason: String(e && e.message ? e.message : e) };
    }
  }

  /* 3D 畫面點擊 → 地面射線 → 2D 世界座標 → 原版同一條路徑
     raycaster／plane／target 由呼叫端提供（target 必須是 THREE.Vector3，會被寫入） */
  tapAtScreen(ndcX, ndcY, raycaster, plane, target) {
    if (!raycaster || !plane || !target || !this.camera) return { ok: false, reason: 'no ray' };
    try {
      raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
      const hit = raycaster.ray.intersectPlane(plane, target);
      if (!hit) return { ok: false, reason: 'ray miss' };
      const p2 = this.worldTo2d(hit.x, hit.z);
      return this.tapWorld(p2.x, p2.y);
    } catch (e) {
      this._err('tapAtScreen: ' + e);
      return { ok: false, reason: String(e && e.message ? e.message : e) };
    }
  }

  undo() {
    const g = this.game; if (!g) return false;
    if (g.state !== 'build') { g.toast('只能在建造模式使用上一步'); return false; }
    if (!g.undoStack.canUndo()) return false;
    const label = g.undoStack.peekUndoLabel();
    const ok = g.undoStack.undo(g);
    this.actions.undo++;
    this._note('undo ' + label + ' → ' + ok);
    return ok;
  }

  redo() {
    const g = this.game; if (!g) return false;
    if (g.state !== 'build') { g.toast('只能在建造模式使用下一步'); return false; }
    if (!g.undoStack.canRedo()) return false;
    const label = g.undoStack.peekRedoLabel();
    const ok = g.undoStack.redo(g);
    this.actions.redo++;
    this._note('redo ' + label + ' → ' + ok);
    return ok;
  }

  undoLabel() { try { return this.game.undoStack.peekUndoLabel(); } catch (e) { return null; } }
  canUndo() { try { return this.game.undoStack.canUndo(); } catch (e) { return false; } }
  canRedo() { try { return this.game.undoStack.canRedo(); } catch (e) { return false; } }

  startBattle() {
    const g = this.game; if (!g) return false;
    if (g.state === 'build') { g.startBattle(); return g.state === 'battle'; }
    return g.state === 'battle';
  }

  pauseBattle() {
    const g = this.game; if (!g) return false;
    if (g.state === 'battle' || g.state === 'paused') { g.pauseBattle(); return true; }
    return false;
  }

  clearField() {
    const g = this.game; if (!g) return false;
    if (g.state === 'paused') g.pauseBattle();
    g.clearField();
    this.lastPlaceAt = null;
    return true;
  }

  setMoney(teamId, v) {
    const g = this.game; if (!g || !g.economy) return false;
    g.economy.teamMoney[teamId] = Math.max(0, num(v, 0));
    return true;
  }

  setTeam(tid) {
    const g = this.game; if (!g) return false;
    g.currentTeamId = tid;
    try { if (g.ui && g.ui.syncButtons) g.ui.syncButtons(); } catch (e) {}
    return g.currentTeamId === tid;
  }

  setCap(enabled, value) {
    const g = this.game; if (!g || !g.economy) return false;
    g.economy.capEnabled = !!enabled;
    if (value !== undefined) g.economy.teamValueCap = Math.max(0, num(value, 0));
    try { if (g.ui && g.ui.syncButtons) g.ui.syncButtons(); } catch (e) {}
    return g.economy.capEnabled === !!enabled;
  }

  /* 資訊面板資料（只讀原版欄位；原版自己的 #infoPanel 由 ui.showInfo 更新） */
  infoOf(u) {
    if (!u) return null;
    let teamName = '';
    try { const t = this.game.teams.get(u.teamId); teamName = t ? t.name : ''; } catch (e) {}
    const tpl = u.tpl || {};
    const skills = (u.skills || []).map((s) => s.name || s.id).filter(Boolean);
    return {
      name: u.name || u.tplKey || '?',
      tplKey: u.tplKey || null,
      teamId: u.teamId,
      teamName: teamName,
      hp: Math.max(0, Math.round(num(u.hp, 0))),
      maxHp: Math.round(num(u.maxHp, 0)),
      atk: +(num(tpl.damage, 0) * (typeof u.getDamageMul === 'function' ? num(u.getDamageMul(), 1) : 1)).toFixed(1),
      reach: num(tpl.reach, 0),
      speed: +num(u.speed, 0).toFixed(2),
      mass: num(tpl.mass, 0),
      state: (u.ai && u.ai.state) ? u.ai.state : (u.state || (u.alive ? 'alive' : 'dead')),
      alive: u.alive !== false,
      kills: num(u.kills, 0),
      damageDone: Math.round(num(u.damageDealt, 0)),
      casting: !!u.casting,
      skills: skills,
      x: +num(u.x, 0).toFixed(1),
      y: +num(u.y, 0).toFixed(1)
    };
  }

  /* 原版 UI 狀態（用來確認資訊面板是原版自己在更新，不是本層畫的） */
  originalUI() {
    const out = { infoPanel: null, infoText: '', shown: false };
    try {
      const g = this.game;
      const el = g && g.ui && g.ui.el ? g.ui.el.infoPanel : null;
      if (el) {
        out.infoPanel = true;
        out.shown = el.style.display !== 'none';
        out.infoText = String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240);
        out.openFor = (g.ui._infoOpenFor && g.ui._infoOpenFor.tplKey) || null;
      }
    } catch (e) {}
    return out;
  }

  /* 目前狀態快照（只讀；給驗證與 HUD 用） */
  snapshot() {
    const g = this.game;
    if (!g) return { ready: false };
    const ul = this.unitLayer;
    const us = ul ? ul.stats(g) : null;
    let fxs = null;
    try { fxs = this.fx ? this.fx.stats(g) : null; } catch (e) { fxs = null; }
    return {
      ready: true,
      state: g.state,
      speed: num(g.speed, 1),
      units: (g.units && g.units.list) ? g.units.list.length : 0,
      alive: (g.units && g.units.list) ? g.units.list.filter((u) => u && u.alive).length : 0,
      money1: +num(g.economy.get(1), 0),
      money2: +num(g.economy.get(2), 0),
      currentTeam: g.currentTeamId,
      teamValue1: +num(g.economy.getTeamValue(1), 0),
      teamValue2: +num(g.economy.getTeamValue(2), 0),
      fieldValue: +num(g.economy.fieldValue, 0),
      capEnabled: !!g.economy.capEnabled,
      teamValueCap: +num(g.economy.teamValueCap, 0),
      terrain: (g.terrain && g.terrain.list) ? g.terrain.list.length : 0,
      projectiles: (g.projectiles || []).length,
      dangerZones: (g.dangerZones || []).length,
      smokeZones: (g.smokeZones || []).length,
      traps: (g.traps || []).length,
      debris: (g.debris || []).length,
      particles: (g.particles && g.particles.list) ? g.particles.list.length : 0,
      selected: g.selectedUnit ? (g.selectedUnit.tplKey || g.selectedUnit.name) : null,
      deleteMode: !!g.deleteMode,
      selectedTemplate: g.selectedTemplate || null,
      selectedTool: g.selectedTool ? g.selectedTool.type : null,
      undoLabel: this.undoLabel(),
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      camera: { x: +num(g.camera.x, 0).toFixed(1), y: +num(g.camera.y, 0).toFixed(1), zoom: +num(g.camera.zoom, 0).toFixed(3), targetZoom: +num(g.camera.targetZoom, 0).toFixed(3) },
      battleTime: +(g.battle && g.battle.time ? g.battle.time : 0).toFixed(2),
      entities: us ? us.entities : 0,
      missing: us ? us.missing : 0,
      pending: us ? us.pending : 0,
      animClock: us ? us.clock : 0,
      fxOriginal: fxs ? fxs.original : null,
      fxLayer: fxs ? fxs.layer : null,
      fxErrors: fxs ? fxs.errors.length : 0
    };
  }
}

export default { IntegrationLayer };
