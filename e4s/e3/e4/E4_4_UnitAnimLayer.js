/* ============================================================
   E4_4_UnitAnimLayer.js  (ES module)  —  E4-4a 單位狀態 → 3D 動畫狀態機
   - 3D 視覺層：只讀原版 game 與 unit 的狀態欄位，不寫入原版資料，
     不計算命中、傷害或範圍；戰鬥結果完全由原版產生。
   - 狀態來源（與原版 Anim.update 的門檻一致，見 E4_4a 報告）：
       death : u.alive === false
       attack: u._attackAnimTimer > 0（原版攻擊視窗 0.25 s）或 u.casting（技能施放中）
       hurt  : u.hitFlash > 0.07
       move  : 速度 > tpl.speed × 0.06（快 > × 0.55，選 walk／run clip）
       idle  : 其他
   - 有對應 clip 就用 clip（交叉淡入淡出）；沒有時用程序化姿勢。
     程序化只動 pose 群組（root 與 inner 之間），不改模型本體。
   - 模型由 E4-3 RigMapper 的正式模型提供；缺少資產的 rig 不建模型，
     記在 missing，不套代理或人形模型。
   - 單位離開 game.units.list（刪除、清場、重播）立即釋放實例與 mixer。
   ============================================================ */
import * as THREE from './E4_libs/three.module.min.js';

export const UNIT_ANIM_STATES = ['idle', 'move', 'attack', 'hurt', 'death'];

const ATTACK_WINDOW = 0.25;   /* 原版攻擊視窗（秒） */
const HIT_FLASH_MAX = 0.14;   /* 原版受擊閃光上限（秒） */
const HURT_MIN = 0.07;        /* 原版受擊狀態門檻 */
const DEATH_FALL_SEC = 0.75;  /* 程序化倒地時間（視覺） */

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }
function findClip(clips, re) {
  for (let i = 0; i < clips.length; i++) {
    if (re.test(String(clips[i].name || ''))) return clips[i];
  }
  return null;
}

export class UnitAnimLayer {
  constructor(opts) {
    opts = opts || {};
    this.scene = opts.scene || null;
    this.mapper = opts.mapper || null;
    this.mapScale = opts.mapScale || 0.15;
    this.worldW = opts.worldW || 4200;
    this.worldH = opts.worldH || 3200;
    this.heightAt = typeof opts.heightAt === 'function' ? opts.heightAt : function () { return 0; };
    this.rigTypeOf = typeof opts.rigTypeOf === 'function' ? opts.rigTypeOf : function (u) {
      try {
        const S = opts.skel || (typeof window !== 'undefined' ? window.__SKEL__ : null);
        return S && S.rigType ? S.rigType(u) : null;
      } catch (e) { return null; }
    };
    this.group = new THREE.Group();
    this.group.name = 'e4_unit_anim_layer';
    if (this.scene) this.scene.add(this.group);
    this.entities = new Map();
    this.missing = new Map();
    this.pending = new Set();
    this.errors = [];
    this.game = null;
    this.animClock = 0;
    this.lastAnimDt = 0;
    this.transitions = { idle: 0, move: 0, attack: 0, hurt: 0, death: 0 };
    this.transitionsTotal = 0;
    this.recent = [];
    this.seenClip = new Set();
    this.seenProc = new Set();
    this.created = 0;
    this.disposed = 0;
  }

  /* ---------- 原版欄位 → 視覺狀態（純讀取） ---------- */
  static derive(u, game) {
    if (!u) return null;
    const tpl = u.tpl || {};
    const tplSpeed = Math.max(20, num(tpl.speed, 0));
    const spd = Math.hypot(num(u.vx, 0), num(u.vy, 0));
    const casting = !!(u.casting && num(u.casting.timer, 0) > 0);
    const atkTimer = num(u._attackAnimTimer, 0);
    const hitFlash = num(u.hitFlash, 0);
    let state = 'idle';
    if (u.alive === false) state = 'death';
    else if (atkTimer > 0 || casting) state = 'attack';
    else if (hitFlash > HURT_MIN) state = 'hurt';
    else if (spd > tplSpeed * 0.55) state = 'move';
    else if (spd > tplSpeed * 0.06) state = 'move';
    const fast = spd > tplSpeed * 0.55;
    let atkKind = 'none';
    if (casting) atkKind = 'cast';
    else if (u._attackAnimDef !== undefined && u._attackAnimDef !== null) atkKind = String(u._attackAnimDef);
    else if (tpl.attackType !== undefined && tpl.attackType !== null) atkKind = String(tpl.attackType);
    return {
      state: state,
      fast: fast,
      spd: spd,
      tplSpeed: tplSpeed,
      atkKind: atkKind,
      atkT: atkTimer > 0 ? clamp(1 - atkTimer / ATTACK_WINDOW, 0, 1) : 0,
      hitK: clamp(hitFlash / HIT_FLASH_MAX, 0, 1),
      casting: casting
    };
  }

  /* ---------- 依 rig 與模型實際 clip 決定 clip 對照 ---------- */
  static buildClipMap(rigType, clips, modelId) {
    clips = clips || [];
    const map = {
      idle: null, walk: null, run: null, attack: null, hurt: null, death: null,
      forward: null, back: null, turnL: null, turnR: null
    };
    const rt = String(rigType || '');
    let kind = 'clips';
    if (rt === 'tank') {
      map.forward = findClip(clips, /forward/i);
      map.back = findClip(clips, /backward|reverse/i);
      map.turnL = findClip(clips, /turn.*left/i);
      map.turnR = findClip(clips, /turn.*right/i);
      map.idle = map.forward;
      return { map: map, kind: 'tank' };
    }
    map.idle = findClip(clips, /idle|stand|survey|breath|wait/i);
    map.walk = findClip(clips, /walk/i);
    map.run = findClip(clips, /run|gallop|sprint/i);
    map.attack = findClip(clips, /attack|strike|shoot/i);
    map.hurt = findClip(clips, /hurt|hit|pain/i);
    map.death = findClip(clips, /death|die/i);
    if (!map.idle && clips.length) {
      /* 只有單一 clip（或 clips 不對應狀態名稱）：拿第一個 clip 當待機；
         人形／載具再把同一 clip 用作移動（只調播放速度） */
      map.idle = clips[0];
      kind = 'single';
      if (rt === 'vehicle' || rt === 'humanoid' || /milk_truck/i.test(String(modelId || ''))) {
        map.walk = clips[0];
      }
    } else if (!clips.length) {
      kind = 'none';
    }
    return { map: map, kind: kind };
  }

  _world(x, y) {
    return {
      x: (num(x, this.worldW * 0.5) - this.worldW * 0.5) * this.mapScale,
      z: (num(y, this.worldH * 0.5) - this.worldH * 0.5) * this.mapScale
    };
  }

  _err(e) {
    const s = String(e && e.stack ? e.stack : e).slice(0, 240);
    if (this.errors.length < 20) this.errors.push(s);
    try { console.warn('[E4-4a layer]', s); } catch (x) {}
  }

  /* ---------- 每幀同步：建立／更新／清除 ---------- */
  sync(game, realDt) {
    this.game = game;
    const units = (game && game.units && Array.isArray(game.units.list)) ? game.units.list : [];
    /* 1) 清除已不在原版清單的單位（刪除／清場／重播） */
    const alive = new Set(units);
    const drop = [];
    this.entities.forEach((e, u) => { if (!alive.has(u)) drop.push(e); });
    for (let i = 0; i < drop.length; i++) this._disposeEntity(drop[i]);
    this.missing.forEach((rig, u) => { if (!alive.has(u)) this.missing.delete(u); });
    this.pending.forEach((u) => { if (!alive.has(u)) this.pending.delete(u); });
    /* 2) 視覺時鐘：只依原版狀態與速度（暫停凍結、hit stop 減速） */
    let adt = 0;
    if (!(game && game.state === 'paused')) {
      const sp = game && typeof game.speed === 'number' ? clamp(game.speed, 0.05, 4) : 1;
      adt = realDt * sp;
      if (game && num(game.hitStopTimer, 0) > 0) adt *= 0.10;
    }
    this.lastAnimDt = adt;
    this.animClock += adt;
    /* 3) 新單位 → 非同步建立模型實例 */
    const jobs = [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || typeof u !== 'object') continue;
      if (this.entities.has(u) || this.missing.has(u) || this.pending.has(u)) continue;
      this.pending.add(u);
      jobs.push(this._create(u));
    }
    /* 4) 更新既有實體（同步，讓外部逐幀對照狀態） */
    this._updateAll(game, units, adt, realDt);
    if (!jobs.length) return null;
    return Promise.all(jobs).catch((e) => { this._err(e); });
  }

  async _create(u) {
    try {
      let rigType = null;
      try { rigType = this.rigTypeOf(u); } catch (e) { rigType = null; }
      if (!rigType) { this.missing.set(u, 'unknown_rig'); this.pending.delete(u); return null; }
      const mf = this.mapper.modelForRig(rigType);
      if (!mf || !mf.model) { this.missing.set(u, rigType); this.pending.delete(u); return null; }
      const inst = await this.mapper.instantiateForRig(rigType, {});
      if (!inst || inst.missing) { this.missing.set(u, rigType); this.pending.delete(u); return null; }
      /* 建立期間單位已被刪除 → 立刻釋放，不留孤立物件 */
      const g = this.game;
      const units = g && g.units ? g.units.list : [];
      if (units.indexOf(u) < 0) {
        try { this.mapper.release(inst); } catch (e) {}
        this.pending.delete(u);
        this.disposed++;
        return null;
      }
      const inner = inst.inner;
      const pose = new THREE.Group();
      pose.name = 'e4pose';
      try { inst.root.remove(inner); } catch (e) {}
      pose.add(inner);
      inst.root.add(pose);
      const rec = this.mapper.manager.cache.get(mf.model.modelId);
      const gltf = rec && rec.gltf ? rec.gltf : null;
      const clips = gltf && gltf.animations ? gltf.animations : [];
      const cm = UnitAnimLayer.buildClipMap(rigType, clips, mf.model.modelId);
      let mixer = null;
      const actions = {};
      const anyClip = cm.map.idle || cm.map.walk || cm.map.run || cm.map.attack || cm.map.hurt || cm.map.death || cm.map.forward;
      if (clips.length && anyClip) {
        try {
          mixer = new THREE.AnimationMixer(inner);
          Object.keys(cm.map).forEach((k) => {
            const clip = cm.map[k];
            if (!clip) return;
            try { actions[k] = mixer.clipAction(clip); } catch (e) { this._err('clipAction ' + k + ': ' + e); }
          });
        } catch (e) { this._err('mixer: ' + e); mixer = null; }
      }
      const e = {
        u: u, rigType: rigType, modelId: mf.model.modelId,
        inst: inst, inner: inner, pose: pose,
        mixer: mixer, actions: actions, clipMap: cm.map, cmKind: cm.kind,
        height: Math.max(0.5, num(mf.model.targetHeight, 2)),
        cur: null, fast: false, atkKind: 'none', walkK: 0, clipKey: null,
        phase: Math.random() * 6.28, prevAngle: num(u.angle, 0), turnRate: 0,
        deathAtClock: null
      };
      this.entities.set(u, e);
      this.pending.delete(u);
      this.created++;
      this.group.add(inst.root);
      this._updateEntity(e, 0, 0, this.game);
      return e;
    } catch (err) {
      this.pending.delete(u);
      if (!this.missing.has(u)) this.missing.set(u, 'error');
      this._err('create ' + (u && (u.name || u.tplKey) || '?') + ': ' + err);
      return null;
    }
  }

  _disposeEntity(e) {
    if (!e) return;
    try { if (e.mixer) { e.mixer.stopAllAction(); try { e.mixer.uncacheRoot(e.inner); } catch (err) {} } } catch (err) {}
    try { if (e.inst && e.inst.root && e.inst.root.parent) e.inst.root.parent.remove(e.inst.root); } catch (err) {}
    try { if (e.inst) this.mapper.release(e.inst); } catch (err) { this._err(err); }
    try { this.group.remove(e.inst.root); } catch (err) {}
    this.entities.delete(e.u);
    this.disposed++;
  }

  clear() {
    const list = [];
    this.entities.forEach((e) => list.push(e));
    for (let i = 0; i < list.length; i++) this._disposeEntity(list[i]);
    this.entities.clear();
    this.missing.clear();
    this.pending.clear();
  }

  resetStats() {
    this.transitions = { idle: 0, move: 0, attack: 0, hurt: 0, death: 0 };
    this.transitionsTotal = 0;
    this.recent.length = 0;
    this.seenClip.clear();
    this.seenProc.clear();
  }

  _updateAll(game, units, adt, realDt) {
    /* 暫停時 adt = 0：狀態仍跟著原版欄位（不漏掉暫停前最後一幀的切換），
       但動畫時間、程序化姿勢與死亡進度都凍結（animClock 不增加） */
    this.entities.forEach((e) => { this._updateEntity(e, adt, realDt, game); });
  }

  _updateEntity(e, adt, realDt, game) {
    const u = e.u;
    const d = UnitAnimLayer.derive(u, game);
    if (!d) return;
    e.fast = d.fast;
    e.atkKind = d.atkKind;
    e.walkK = clamp(d.spd / Math.max(1, d.tplSpeed * 0.55), 0, 1.4);
    /* 原版 angle 的變化率（只用於坦克轉向 clip 選擇，純視覺） */
    const ang = num(u.angle, 0);
    let da = ang - e.prevAngle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    if (realDt > 0.0005) e.turnRate = da / realDt;
    e.prevAngle = ang;
    /* 狀態切換紀錄 */
    if (e.cur !== d.state) {
      if (this.transitions[d.state] === undefined) this.transitions[d.state] = 0;
      this.transitions[d.state]++;
      this.transitionsTotal++;
      this.recent.push({
        t: +this.animClock.toFixed(2), unit: String(u.name || u.tplKey || '?'),
        rig: e.rigType, from: e.cur, to: d.state, kind: d.atkKind
      });
      if (this.recent.length > 40) this.recent.shift();
      e.cur = d.state;
      if (d.state === 'death' && e.deathAtClock === null) e.deathAtClock = this.animClock;
    }

    /* 選 clip 與播放速度（沒有 clip → 程序化） */
    let key = null, ts = 1;
    const rt = String(e.rigType || '');
    if (d.state === 'idle') {
      key = e.clipMap.idle ? 'idle' : null;
      if (rt === 'tank') ts = 0.12;
      else if (rt === 'vehicle') ts = 0;
      else ts = 1;
    } else if (d.state === 'move') {
      if (rt === 'tank') {
        const fwd = num(u.vx, 0) * Math.cos(ang) + num(u.vy, 0) * Math.sin(ang);
        if (Math.abs(e.turnRate) > 0.4 && Math.abs(fwd) < d.tplSpeed * 0.4) key = e.turnRate > 0 ? 'turnR' : 'turnL';
        else if (fwd < -d.tplSpeed * 0.05) key = 'back';
        else key = 'forward';
        if (!e.clipMap[key]) key = e.clipMap.forward ? 'forward' : null;
        ts = key === 'back' ? 0.9 : (key === 'turnL' || key === 'turnR' ? 0.9 : 0.85 + e.walkK * 0.35);
      } else if (d.fast && e.clipMap.run) {
        key = 'run'; ts = 0.78 + e.walkK * 0.32;
      } else if (e.clipMap.walk) {
        key = 'walk';
        if (rt === 'vehicle') ts = Math.max(0.45, e.walkK * 1.05);
        else if (rt === 'humanoid' && e.cmKind === 'single') ts = 1.15 + e.walkK * 0.45;
        else ts = 0.55 + e.walkK * 0.65;
      } else if (e.clipMap.run) {
        key = 'run'; ts = 0.78 + e.walkK * 0.32;
      } else {
        key = null;
      }
    } else if (d.state === 'attack') {
      key = e.clipMap.attack ? 'attack' : null; ts = 1;
    } else if (d.state === 'hurt') {
      key = e.clipMap.hurt ? 'hurt' : null; ts = 1;
    } else if (d.state === 'death') {
      key = e.clipMap.death ? 'death' : null; ts = 1;
    }

    const tag = String(e.rigType) + '/' + d.state;
    if (key && e.actions[key]) {
      this.seenClip.add(tag);
      this._playClip(e, key, ts);
      e.pose.position.set(0, 0, 0);
      e.pose.rotation.set(0, 0, 0);
    } else {
      this.seenProc.add(tag);
      this._stopClip(e);
      this._applyProcedural(e, d, u, adt);
    }
    if (e.mixer) {
      try { e.mixer.update(adt); } catch (err) { this._err('mixer.update: ' + err); }
    }
    /* 世界座標與朝向（與 E4-0 相同換算：2D → 3D） */
    const p = this._world(u.x, u.y);
    const lift = Math.max(0, num(u.z, 0) * this.mapScale);
    const gy = num(this.heightAt(p.x, p.z), 0);
    e.inst.root.position.set(p.x, gy + lift, p.z);
    e.inst.root.rotation.y = Math.PI / 2 - ang;
  }

  _playClip(e, key, ts) {
    const mixer = e.mixer;
    if (!mixer) return;
    const next = e.actions[key];
    if (!next) return;
    const once = (key === 'attack' || key === 'death' || key === 'hurt');
    if (e.clipKey !== key) {
      const prev = e.clipKey ? e.actions[e.clipKey] : null;
      try {
        if (prev && prev !== next) {
          prev.fadeOut(0.12);
          next.reset();
          next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
          next.clampWhenFinished = once;
          next.enabled = true;
          next.setEffectiveTimeScale(ts);
          next.setEffectiveWeight(1);
          next.fadeIn(0.12).play();
        } else if (prev === next) {
          next.enabled = true;
          if (!next.isRunning()) next.play();
        } else {
          next.reset();
          next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
          next.clampWhenFinished = once;
          next.enabled = true;
          next.setEffectiveTimeScale(ts);
          next.setEffectiveWeight(1);
          next.fadeIn(0.12).play();
        }
      } catch (err) { this._err('playClip ' + key + ': ' + err); }
      e.clipKey = key;
    }
    try { next.setEffectiveTimeScale(ts); } catch (err) {}
  }

  _stopClip(e) {
    if (!e.clipKey) return;
    const act = e.actions[e.clipKey];
    try { if (act) act.fadeOut(0.10); } catch (err) {}
    e.clipKey = null;
  }

  _applyProcedural(e, d, u, adt) {
    const pose = e.pose, h = e.height;
    const tpl = u.tpl || {};
    const isFly = !!tpl.fly;
    const rt = String(e.rigType || '');
    const isVeh = (rt === 'tank' || rt === 'vehicle');
    let px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0;
    if (d.state === 'idle') {
      const t = this.animClock + e.phase;
      py = Math.sin(t * 1.6) * h * (isFly ? 0.012 : 0.004);
      rx = Math.sin(t * 1.1) * 0.008;
    } else if (d.state === 'move') {
      if (adt > 0) e.phase += adt * (2.4 + e.walkK * 8.5);
      const s = Math.sin(e.phase), c = Math.cos(e.phase);
      if (isFly) {
        py = s * h * 0.03; rz = s * 0.10; rx = -0.07 * e.walkK;
      } else if (isVeh) {
        py = Math.abs(s) * h * 0.005; rx = -0.015 * e.walkK; rz = s * 0.015;
      } else {
        py = Math.abs(s) * h * 0.022 * e.walkK;
        rz = s * 0.055 * e.walkK;
        rx = -0.07 * e.walkK + c * 0.008;
      }
    } else if (d.state === 'attack') {
      const k = Math.sin(d.atkT * Math.PI);
      const kind = d.atkKind;
      if (kind === 'ranged' || kind === 'magic' || kind === 'cast') {
        pz = -h * 0.055 * k; rx = 0.10 * k;
      } else if (kind === 'bite' || kind === 'claw') {
        pz = h * 0.135 * k; rx = -0.18 * k; py = h * 0.025 * k;
      } else if (kind === 'pierce' || kind === 'spear' || kind === 'lance') {
        pz = h * 0.15 * k; rx = -0.12 * k;
      } else if (kind === 'slash' || kind === 'halberd') {
        pz = h * 0.10 * k; rx = -0.22 * k;
        rz = Math.sin(d.atkT * Math.PI * 2) * 0.20 * k; ry = -0.22 * k;
      } else {
        pz = h * 0.075 * k; rx = -0.14 * k;
        rz = Math.sin(d.atkT * Math.PI * 2) * 0.08 * k;
      }
    } else if (d.state === 'hurt') {
      const k = d.hitK;
      const t = this.animClock;
      rx = 0.17 * k; pz = -h * 0.05 * k; px = Math.sin(t * 43) * h * 0.006 * k;
    } else if (d.state === 'death') {
      const ref = e.deathAtClock === null ? this.animClock : e.deathAtClock;
      const dp = clamp((this.animClock - ref) / DEATH_FALL_SEC, 0, 1);
      const ez = dp * dp * (3 - 2 * dp);
      if (isFly) { rz = ez * 0.95; rx = ez * 0.45; py = -ez * h * 0.35; }
      else if (isVeh) { rz = ez * 0.32; rx = ez * 0.10; py = -ez * h * 0.08; }
      else { rx = -ez * Math.PI * 0.46; py = ez * h * 0.035; }
    }
    pose.position.set(px, py, pz);
    pose.rotation.set(rx, ry, rz);
  }

  /* ---------- 狀態統計（給驗證頁與報告用） ---------- */
  stats(game) {
    const g = game || this.game;
    const cur = { idle: 0, move: 0, attack: 0, hurt: 0, death: 0 };
    let mixers = 0, clipNow = 0, procNow = 0, dead = 0;
    this.entities.forEach((e) => {
      if (e.mixer) mixers++;
      if (e.clipKey) clipNow++; else procNow++;
      if (e.cur && cur[e.cur] !== undefined) cur[e.cur]++;
      if (e.cur === 'death') dead++;
    });
    const list = g && g.units && Array.isArray(g.units.list) ? g.units.list : [];
    const missingRigs = [];
    this.missing.forEach((rig) => { if (missingRigs.indexOf(rig) < 0) missingRigs.push(rig); });
    return {
      gameState: g ? g.state : null,
      units: list.length,
      entities: this.entities.size,
      pending: this.pending.size,
      missing: this.missing.size,
      missingRigs: missingRigs,
      groupChildren: this.group.children.length,
      sceneChildren: this.scene ? this.scene.children.length : 0,
      mixers: mixers,
      clipNow: clipNow,
      procNow: procNow,
      states: cur,
      dead: dead,
      transitions: Object.assign({}, this.transitions),
      transitionsTotal: this.transitionsTotal,
      created: this.created,
      disposed: this.disposed,
      clock: +this.animClock.toFixed(3),
      lastAnimDt: +this.lastAnimDt.toFixed(4),
      seenClip: Array.from(this.seenClip).sort(),
      seenProc: Array.from(this.seenProc).sort(),
      recent: this.recent.slice(-10),
      errors: this.errors.slice(0, 5)
    };
  }

  dispose() {
    this.clear();
    try { if (this.scene && this.group.parent) this.group.parent.remove(this.group); } catch (e) {}
  }
}

export default { UnitAnimLayer, UNIT_ANIM_STATES };
