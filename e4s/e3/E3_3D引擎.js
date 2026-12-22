/* ============================================================
   E3_3D引擎.js  (ES module)
   E3：three.js + Babylon.js 雙渲染引擎、GLB 模型、PBR 材質、程序化地形
   - 不改原版：外掛在 3D戰爭測試.html 的複製版（E3_3D整合版.html）尾端
   - 保留原版 Game.update / AI / 技能 / 傷害 / 資料 / DOM UI；
     原版 #cv 隱藏、game.render 停用；3D 只讀 game 狀態顯示
   - 3D 點擊直接呼叫原版 input.placeUnit / placeTool / pickUnit / pickObject
     與 ui.showInfo / deleteUnit / deleteObject（不重寫原版 InputController）
   - 地形：程序化高度場（4 層 value noise）→ 3D 網格 + 水面；
     兩個引擎共用同一份高度函式與頂點資料
   - 模型：GLB（RobotExpressive→humanoid、Horse→quadruped、Flamingo→bird）
     PBR：three MeshStandardMaterial + PMREM 環境；Babylon PBRMaterial
   - 本階段只到「引擎/模型/材質/地形」骨架，還沒有 25 種正式模型
   ============================================================ */
'use strict';

const W = window, D = document;

/* ---------- 比例與參數（沿用 E2） ---------- */
const MAP_SCALE = 0.15;
const WORLD_W = 4200, WORLD_H = 3200;
const HALF_W = WORLD_W * MAP_SCALE * 0.5;   /* 315 */
const HALF_H = WORLD_H * MAP_SCALE * 0.5;   /* 240 */
const MODEL_BASE_RADIUS = 15;
const MODEL_SCALE = 0.12;
const BASE_H = 2.7 * MODEL_BASE_RADIUS * MAP_SCALE;   /* 6.075：radius 15 的基準高度 */
const FOV = 55 * Math.PI / 180, NEAR = 1, FAR = 2400;
const FOG_NEAR = 900, FOG_FAR = 1600;

/* 程序化地形 */
const TERRAIN_AMP = 14, TERRAIN_EXAG = 0.55;
const TERRAIN_SIZE_X = 660, TERRAIN_SIZE_Z = 510;
const SEG_X = 132, SEG_Z = 102;
const WATER_Y = -2.2;

const MODEL_FILES = {
  humanoid: 'RobotExpressive.glb',
  quadruped: 'Horse.glb',
  bird: 'Flamingo.glb'
};

/* ---------- 小工具 ---------- */
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function worldFrom2D(x, y) { return { x: (x - WORLD_W * 0.5) * MAP_SCALE, z: (y - WORLD_H * 0.5) * MAP_SCALE }; }
function twoDFromWorld(x, z) { return { x: x / MAP_SCALE + WORLD_W * 0.5, y: z / MAP_SCALE + WORLD_H * 0.5 }; }

function pushError(e) {
  const s = (e && e.stack) ? String(e.stack).slice(0, 400) : String(e);
  if (State.errors.length < 20) State.errors.push(s);
  try { if (W.console) console.warn('[E3]', s); } catch (x) {}
}

/* ---------- 程序化地形：hash / value noise / 高度 ---------- */
function hash2(x, z) {
  let n = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967296;
}
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  const ab = a + (b - a) * u, cd = c + (d - c) * u;
  return ab + (cd - ab) * v;
}
/* 原版地形區（game.terrain.list）→ 3D 高度／顏色修飾 */
const REGION_STYLE = {
  mountain:  { h: 15,   r0: 0.45, r1: 1.15, col: [0.30, 0.30, 0.33] },
  river:     { h: -2.8, r0: 0.55, r1: 1.12, col: [0.10, 0.28, 0.50] },
  ice:       { h: 0.6,  r0: 0.60, r1: 1.15, col: [0.62, 0.85, 0.94] },
  quicksand: { h: -1.4, r0: 0.55, r1: 1.15, col: [0.66, 0.57, 0.35] }
};
function smooth01(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
function regionAt(x, z) {
  const g = State.game;
  if (!g || !g.terrain || !g.terrain.list) return null;
  const list = g.terrain.list;
  let best = null;
  for (let i = 0; i < list.length; i++) {
    const t = list[i], st = REGION_STYLE[t.type];
    if (!st) continue;
    const p = worldFrom2D(t.x, t.y);
    const r = Math.max(4, (t.radius || 100) * MAP_SCALE);
    const d = Math.hypot(x - p.x, z - p.z) / r;
    if (d >= st.r1) continue;
    const k = 1 - smooth01((d - st.r0) / (st.r1 - st.r0));
    if (!best || k > best.k) best = { type: t.type, k: k, h: st.h, col: st.col };
  }
  return best;
}
function regionSignature() {
  const g = State.game;
  if (!g || !g.terrain || !g.terrain.list) return '';
  let s = '';
  const list = g.terrain.list;
  for (let i = 0; i < list.length; i++) { const t = list[i]; s += t.type + ',' + Math.round(t.x) + ',' + Math.round(t.y) + ',' + Math.round(t.radius) + ';'; }
  return s;
}
function terrainHeight(x, z) {
  let h = 0, amp = TERRAIN_AMP, f = 0.018;
  for (let o = 0; o < 4; o++) {
    h += (vnoise(x * f + o * 53.7, z * f - o * 29.3) - 0.5) * amp;
    amp *= 0.5; f *= 2.07;
  }
  h *= TERRAIN_EXAG;
  /* 深谷軟壓平：避免水線（WATER_Y）外散出大量零星水窪；河川區仍低於水線 */
  if (h < -1.6) h = -1.6 + (h + 1.6) * 0.15;
  const rg = regionAt(x, z);
  if (rg) h += (rg.h - h) * rg.k;
  return h;
}
function terrainColor(x, z, h) {
  const n = hash2(Math.floor(x * 0.35), Math.floor(z * 0.35));
  let c;
  if (h < WATER_Y + 0.7) {
    c = [0.43, 0.40, 0.30];                       /* 水邊沙地 */
  } else {
    const t = clamp((h + 6) / 12, 0, 1);
    if (t < 0.55) { const k = t / 0.55; c = [0.15 + 0.13 * k, 0.25 + 0.08 * k, 0.13 + 0.06 * k]; }
    else { const k = (t - 0.55) / 0.45; c = [0.28 + 0.14 * k, 0.33 + 0.07 * k, 0.19 + 0.16 * k]; }
  }
  const rg = regionAt(x, z);
  if (rg && rg.k > 0) {
    const k = rg.k * 0.88;
    c = [c[0] + (rg.col[0] - c[0]) * k, c[1] + (rg.col[1] - c[1]) * k, c[2] + (rg.col[2] - c[2]) * k];
  }
  const v = (n - 0.5) * 0.05;
  return [clamp(c[0] + v, 0, 1), clamp(c[1] + v, 0, 1), clamp(c[2] + v, 0, 1)];
}
function buildTerrainData() {
  const nx = SEG_X + 1, nz = SEG_Z + 1;
  const td = {
    positions: new Float32Array(nx * nz * 3),
    colors: new Float32Array(nx * nz * 3),
    indices: new Uint16Array(SEG_X * SEG_Z * 6),
    count: nx * nz, nx: nx, nz: nz
  };
  recomputeTerrain(td);
  let ii = 0;
  for (let j = 0; j < SEG_Z; j++) {
    for (let i = 0; i < SEG_X; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      td.indices[ii++] = a; td.indices[ii++] = c; td.indices[ii++] = b;
      td.indices[ii++] = b; td.indices[ii++] = c; td.indices[ii++] = d;
    }
  }
  return td;
}
/* 依 game.terrain.list 重算頂點高度與顏色（地形區被刪／改時重建用） */
function recomputeTerrain(td) {
  const nx = td.nx, nz = td.nz;
  let pi = 0, ci = 0;
  for (let j = 0; j < nz; j++) {
    const z = -TERRAIN_SIZE_Z * 0.5 + TERRAIN_SIZE_Z * j / SEG_Z;
    for (let i = 0; i < nx; i++) {
      const x = -TERRAIN_SIZE_X * 0.5 + TERRAIN_SIZE_X * i / SEG_X;
      const h = terrainHeight(x, z);
      td.positions[pi++] = x; td.positions[pi++] = h; td.positions[pi++] = z;
      const col = terrainColor(x, z, h);
      td.colors[ci++] = col[0]; td.colors[ci++] = col[1]; td.colors[ci++] = col[2];
    }
  }
  return td;
}

/* ---------- 共用狀態 ---------- */
const State = {
  ready: false,
  engineName: 'three',
  engine: null,
  engines: {},
  game: null,
  errors: [],
  modelsMeta: {},
  frames: 0, fps: 0, lastFpsT: 0,
  wrap: null, hud: null, hudEls: {},
  cam: { target: [0, 0, 0], yaw: 0.65, pitch: 0.62, dist: 270, vw: 390, vh: 844, eye: [0, 0, 0] }
};

/* ---------- 相機 ---------- */
function camEye() {
  const c = State.cam, cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  return [c.target[0] + c.dist * cp * Math.sin(c.yaw), c.target[1] + c.dist * sp, c.target[2] + c.dist * cp * Math.cos(c.yaw)];
}
function updateCam() {
  const c = State.cam;
  c.target[0] = clamp(c.target[0], -HALF_W, HALF_W);
  c.target[2] = clamp(c.target[2], -HALF_H, HALF_H);
  c.target[1] = terrainHeight(c.target[0], c.target[2]);
  c.pitch = clamp(c.pitch, 0.14, 1.35);
  c.dist = clamp(c.dist, 60, 1500);
  c.eye = camEye();
}
function resetCamera() {
  const g = State.game;
  if (!g || !g.units || !g.units.list.length) { State.cam.target = [0, terrainHeight(0, 0), 0]; State.cam.yaw = 0.65; State.cam.pitch = 0.62; State.cam.dist = 270; return; }
  const su = g.selectedUnit;
  if (su && su.alive && typeof su.x === 'number') { focusOnUnit(su); return; }
  const list = g.units.list, team = g.currentTeamId, mine = [];
  for (let i = 0; i < list.length; i++) { const u = list[i]; if (u.alive && u.teamId === team) mine.push(u); }
  fitToUnits(mine.length ? mine : list);
}
function focusOnUnit(u) {
  const p = worldFrom2D(u.x, u.y), c = State.cam;
  c.target[0] = clamp(p.x, -HALF_W, HALF_W);
  c.target[1] = terrainHeight(c.target[0], p.z);
  c.target[2] = clamp(p.z, -HALF_H, HALF_H);
  c.yaw = 0.65; c.pitch = 0.62;
  const r = Math.max(10, u.radius || 15);
  const h = r * 2.7 * MAP_SCALE;
  c.dist = clamp(h / (2 * 0.09 * Math.tan(FOV * 0.5)), 60, 400);
}
function fitToUnits(list) {
  const g = State.game, c = State.cam;
  const src = list || (g && g.units ? g.units.list : null);
  if (!src || !src.length) { c.target[0] = 0; c.target[2] = 0; c.target[1] = terrainHeight(0, 0); c.yaw = 0.65; c.pitch = 0.62; c.dist = 270; return; }
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, n = 0;
  for (let i = 0; i < src.length; i++) {
    const u = src[i]; if (!u.alive) continue;
    const p = worldFrom2D(u.x, u.y);
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    n++;
  }
  if (!n) { c.target[0] = 0; c.target[2] = 0; c.target[1] = terrainHeight(0, 0); c.dist = 270; return; }
  c.target[0] = clamp((minX + maxX) * 0.5, -HALF_W, HALF_W);
  c.target[2] = clamp((minZ + maxZ) * 0.5, -HALF_H, HALF_H);
  c.target[1] = terrainHeight(c.target[0], c.target[2]);
  const spanX = Math.max(90, maxX - minX + 40), spanZ = Math.max(90, maxZ - minZ + 40);
  const aspect = c.vw / c.vh, tan = Math.tan(FOV * 0.5);
  const dx = spanX / (2 * tan * aspect), dz = spanZ / (2 * tan);
  c.dist = clamp(Math.max(dx, dz) * 1.08, 90, 1500);
  c.yaw = 0.65; c.pitch = 0.62;
}
function topView() {
  const c = State.cam;
  c.yaw = 0.65; c.pitch = 1.25;
  c.dist = clamp(630 / (2 * Math.tan(FOV * 0.5) * Math.min(1, c.vw / c.vh)), 300, 1600);
}
function panByPixels(dx, dy) {
  const c = State.cam;
  let fx = c.target[0] - c.eye[0], fy = c.target[1] - c.eye[1], fz = c.target[2] - c.eye[2];
  let fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, rz = fx, rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
  let fgx = fx, fgz = fz, fgl = Math.hypot(fgx, fgz) || 1; fgx /= fgl; fgz /= fgl;
  const scale = 2 * c.dist * Math.tan(FOV * 0.5) / c.vh;
  c.target[0] += (-rx * dx + fgx * dy) * scale;
  c.target[2] += (-rz * dx + fgz * dy) * scale;
  c.target[0] = clamp(c.target[0], -HALF_W, HALF_W);
  c.target[2] = clamp(c.target[2], -HALF_H, HALF_H);
}
function screenRay(sx, sy) {
  const c = State.cam, eye = c.eye;
  let fx = c.target[0] - eye[0], fy = c.target[1] - eye[1], fz = c.target[2] - eye[2];
  let fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, rz = fx, rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
  let ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
  const ndcX = (sx / c.vw) * 2 - 1, ndcY = 1 - (sy / c.vh) * 2;
  const tan = Math.tan(FOV * 0.5), aspect = c.vw / c.vh;
  let dx = fx + rx * ndcX * aspect * tan + ux * ndcY * tan;
  let dy = fy + uy * ndcY * tan;
  let dz = fz + rz * ndcX * aspect * tan + uz * ndcY * tan;
  const dl = Math.hypot(dx, dy, dz) || 1;
  return { o: [eye[0], eye[1], eye[2]], d: [dx / dl, dy / dl, dz / dl] };
}
function screenToMap(sx, sy) {
  updateCam();
  const ray = screenRay(sx, sy);
  const ox = ray.o[0], oy = ray.o[1], oz = ray.o[2];
  const dx = ray.d[0], dy = ray.d[1], dz = ray.d[2];
  if (oy - terrainHeight(ox, oz) <= 0) return null;
  const maxT = 1900, step = 6;
  let prevT = 0;
  for (let t = step; t <= maxT; t += step) {
    const gap = (oy + dy * t) - terrainHeight(ox + dx * t, oz + dz * t);
    if (gap <= 0) {
      let a = prevT, b = t;
      for (let i = 0; i < 14; i++) {
        const m = (a + b) * 0.5;
        const g = (oy + dy * m) - terrainHeight(ox + dx * m, oz + dz * m);
        if (g > 0) a = m; else b = m;
      }
      const tt = (a + b) * 0.5;
      const wx = ox + dx * tt, wz = oz + dz * tt;
      const p2 = twoDFromWorld(wx, wz);
      if (p2.x < -200 || p2.x > WORLD_W + 200 || p2.y < -200 || p2.y > WORLD_H + 200) return null;
      return { x: wx, z: wz, h: terrainHeight(wx, wz), x2d: p2.x, y2d: p2.y };
    }
    prevT = t;
  }
  return null;
}

/* ---------- 矩陣（worldToScreen 用） ---------- */
const _P = new Float32Array(16), _V = new Float32Array(16), _VP = new Float32Array(16);
function m4mul(o, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
}
function m4persp(o, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  o[0] = f / aspect; o[1] = 0; o[2] = 0; o[3] = 0; o[4] = 0; o[5] = f; o[6] = 0; o[7] = 0;
  o[8] = 0; o[9] = 0; o[10] = (far + near) * nf; o[11] = -1; o[12] = 0; o[13] = 0; o[14] = 2 * far * near * nf; o[15] = 0;
}
function m4lookAt(o, eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz) || 1; xx /= xl; xy /= xl; xz /= xl;
  let yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0; o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
  o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
  o[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  o[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  o[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]); o[15] = 1;
}
function worldToScreen(x, y, z) {
  const c = State.cam;
  m4persp(_P, FOV, c.vw / c.vh, NEAR, FAR);
  m4lookAt(_V, c.eye, c.target, [0, 1, 0]);
  m4mul(_VP, _P, _V);
  const m = _VP;
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= 0.0001) return null;
  return { x: (cx / cw * 0.5 + 0.5) * c.vw, y: (0.5 - cy / cw * 0.5) * c.vh, z: cz / cw };
}

/* ---------- 單位分類 / 隊伍色 ---------- */
function rigProxy(u) {
  try {
    const rt = W.__SKEL__ && W.__SKEL__.rigType ? W.__SKEL__.rigType(u) : null;
    if (rt === 'bird' || rt === 'birdGround' || rt === 'blob') return 'bird';
    if (rt && /^(quad|blockQuad|critter)/.test(rt)) return 'quadruped';
    if (rt) return 'humanoid';
  } catch (e) {}
  if (u && u.tpl && u.tpl.fly) return 'bird';
  return 'humanoid';
}
function teamRGB(u) {
  try {
    const t = State.game && State.game.teams && State.game.teams.get ? State.game.teams.get(u.teamId) : null;
    if (t && t.color) {
      const s = String(t.color).replace('#', '');
      if (s.length === 6) return [parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255];
    }
  } catch (e) {}
  return [0.56, 0.72, 0.88];
}
function unitStateIsMove(u) {
  const st = String(u && u.state !== undefined ? u.state : '').toUpperCase();
  return st !== '' && !/IDLE|WAIT|STANDBY|SIT|HOLD/.test(st);
}

/* ---------- 畫布容器 / HUD ---------- */
function ensureWrap() {
  if (State.wrap) return State.wrap;
  const w = D.createElement('div'); w.id = 'e3wrap';
  w.style.cssText = 'position:absolute;inset:0;z-index:1;overflow:hidden;touch-action:none;background:#0a1018';
  D.body.appendChild(w);
  State.wrap = w;
  return w;
}
function freshCanvas() {
  const w = ensureWrap();
  while (w.firstChild) w.removeChild(w.firstChild);
  const c = D.createElement('canvas'); c.id = 'e3cv';
  c.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;outline:none';
  w.appendChild(c);
  return c;
}
function hbtn(id, label) {
  return '<button id="' + id + '" style="font:9px sans-serif;padding:2px 5px;margin-top:2px;border-radius:4px;border:1px solid rgba(90,140,220,.5);background:#1a2434;color:#cfe2ff">' + label + '</button> ';
}
function makeHud() {
  if (State.hud) return;
  const d = D.createElement('div'); d.id = 'e3hud';
  d.style.cssText = 'position:absolute;left:8px;bottom:calc(300px + env(safe-area-inset-bottom));z-index:6;padding:5px 7px;border:1px solid rgba(90,140,220,.55);border-radius:8px;background:rgba(8,12,20,.78);color:#cfe2ff;font:9px/1.5 -apple-system,sans-serif;pointer-events:auto;max-width:74vw';
  d.innerHTML = '<div id="e3hudHead" style="cursor:pointer"><b style="color:#7fc4ff">E3 3D 引擎</b> <span id="e3engine">載入中…</span> <span id="e3state"></span> <span id="e3fold" style="color:#8fb4e8">▾</span></div>' +
    '<div id="e3hudBody">' +
    '<span id="e3perf">--</span><br>' +
    '<span id="e3scale"></span><br>' +
    hbtn('e3switch', '切換引擎') + hbtn('e3reset', '重置相機') + hbtn('e3all', '全場') + hbtn('e3top', '俯瞰') +
    '</div>';
  D.body.appendChild(d);
  State.hud = d;
  State.hudEls = {
    engine: d.querySelector('#e3engine'), state: d.querySelector('#e3state'),
    perf: d.querySelector('#e3perf'), scale: d.querySelector('#e3scale'), sw: d.querySelector('#e3switch'),
    body: d.querySelector('#e3hudBody'), fold: d.querySelector('#e3fold'), head: d.querySelector('#e3hudHead')
  };
  State.hudEls.sw.onclick = function () { switchEngine(State.engineName === 'three' ? 'babylon' : 'three'); };
  D.getElementById('e3reset').onclick = function () { resetCamera(); };
  D.getElementById('e3all').onclick = function () { fitToUnits(); };
  D.getElementById('e3top').onclick = function () { topView(); };
  /* 點標題列收合／展開（收合後只留一行，減少遮住戰場） */
  State.hudEls.head.onclick = function () {
    const b = State.hudEls.body, f = State.hudEls.fold;
    const hide = b.style.display !== 'none';
    b.style.display = hide ? 'none' : ''; f.textContent = hide ? '▸' : '▾';
  };
}
function setHudInfo(txt) { if (State.hudEls.scale) State.hudEls.scale.textContent = txt; }

/* ---------- 3D 輸入（旋轉／縮放／平移／tap） ---------- */
function tapAction(sx, sy) {
  const g = State.game; if (!g) return;
  const p = screenToMap(sx, sy); if (!p) return;
  if (g.deleteMode && g.state === 'build') {
    const du = g.input.pickUnit(p.x2d, p.y2d); if (du) { g.deleteUnit(du); return; }
    if (g.input.pickObject && typeof g.deleteObject === 'function') {
      const dobj = g.input.pickObject(p.x2d, p.y2d); if (dobj) { g.deleteObject(dobj); return; }
    }
    return;
  }
  if (g.state !== 'battle' && g.selectedTemplate) { g.input.placeUnit(p.x2d, p.y2d); return; }
  if (g.state !== 'battle' && g.selectedTool) { g.input.placeTool(p.x2d, p.y2d); return; }
  const u = g.input.pickUnit(p.x2d, p.y2d);
  if (u) { g.selectedUnit = u; if (g.ui && g.ui.showInfo) g.ui.showInfo(u); }
  else { g.selectedUnit = null; if (g.ui && g.ui.hideInfo) g.ui.hideInfo(); }
}
function bindInput() {
  const wrap = ensureWrap();
  const pointers = new Map();
  let drag = null, pinch = null;
  function dist2() { const p = Array.from(pointers.values()); return p.length < 2 ? 0 : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); }
  function mid2() { const p = Array.from(pointers.values()); return p.length < 2 ? { x: 0, y: 0 } : { x: (p[0].x + p[1].x) * 0.5, y: (p[0].y + p[1].y) * 0.5 }; }
  wrap.addEventListener('pointerdown', function (e) {
    if (pointers.size >= 2) { return; }               /* 第三指忽略（同原版） */
    try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { drag = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false, t: performance.now() }; pinch = null; }
    else if (pointers.size === 2) { drag = null; pinch = { d: dist2(), mid: mid2(), dist: State.cam.dist }; }
  });
  wrap.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const d = dist2(); if (d > 0) State.cam.dist = clamp(pinch.dist * pinch.d / d, 60, 1500);
      const m = mid2(), dx = m.x - pinch.mid.x, dy = m.y - pinch.mid.y;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) { panByPixels(dx, dy); pinch.mid = m; }
    } else if (pointers.size === 1 && drag) {
      const dx2 = e.clientX - drag.x, dy2 = e.clientY - drag.y;
      const dd = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (!drag.moved && dd > 6) drag.moved = true;
      if (drag.moved) { State.cam.yaw -= dx2 * 0.008; State.cam.pitch = clamp(State.cam.pitch + dy2 * 0.006, 0.14, 1.35); drag.x = e.clientX; drag.y = e.clientY; }
    }
  });
  function end(e, cancel) {
    const wasTap = cancel !== true && drag && !drag.moved && pointers.size === 1 && performance.now() - drag.t < 400;
    pointers.delete(e.pointerId);
    if (wasTap) tapAction(e.clientX, e.clientY);
    if (pointers.size === 2) { drag = null; pinch = { d: dist2(), mid: mid2(), dist: State.cam.dist }; }
    else if (pointers.size === 1) { const p = pointers.values().next().value; drag = { x: p.x, y: p.y, startX: p.x, startY: p.y, moved: true, t: performance.now() }; pinch = null; }
    else { drag = null; pinch = null; }
  }
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', function (e) { end(e, true); });
  wrap.addEventListener('wheel', function (e) { e.preventDefault(); State.cam.dist = clamp(State.cam.dist * (e.deltaY > 0 ? 1.12 : 0.89), 60, 1500); }, { passive: false });
}

/* ============================================================
   three.js 引擎
   ============================================================ */
async function createThree(onStatus) {
  const THREE = await import('./E3_libs/three.module.min.js');
  const GLTF = await import('./E3_libs/loaders/GLTFLoader.js');
  const SKU = await import('./E3_libs/utils/SkeletonUtils.js');
  const GLTFLoader = GLTF.GLTFLoader, cloneSkinned = SKU.clone;
  onStatus('three.js 已載入，建立場景…');

  const canvas = freshCanvas();
  const renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(W.devicePixelRatio || 1, 2));
  renderer.setSize(State.cam.vw, State.cam.vh, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1018);
  scene.fog = new THREE.Fog(0x0a1018, FOG_NEAR, FOG_FAR);

  const camera = new THREE.PerspectiveCamera(55, State.cam.vw / State.cam.vh, NEAR, FAR);

  const hemi = new THREE.HemisphereLight(0x9fc4ff, 0x2a2618, 0.9); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dd, 2.1); sun.position.set(220, 320, 140); scene.add(sun);

  /* PBR 環境：程序化 equirect → PMREM */
  try {
    const ec = D.createElement('canvas'); ec.width = 256; ec.height = 128;
    const cx = ec.getContext('2d');
    const gr = cx.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, '#0b1424'); gr.addColorStop(0.42, '#2c4460'); gr.addColorStop(0.5, '#7d7361'); gr.addColorStop(0.56, '#2a251d'); gr.addColorStop(1, '#0b0e0b');
    cx.fillStyle = gr; cx.fillRect(0, 0, 256, 128);
    const tex = new THREE.CanvasTexture(ec);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose(); tex.dispose();
  } catch (e) { pushError('three env: ' + e); }

  /* 地形 + 水面（程序化） */
  const td = buildTerrainData();
  const tGeo = new THREE.BufferGeometry();
  tGeo.setAttribute('position', new THREE.BufferAttribute(td.positions, 3));
  tGeo.setAttribute('color', new THREE.BufferAttribute(td.colors, 3));
  tGeo.setIndex(new THREE.BufferAttribute(td.indices, 1));
  tGeo.computeVertexNormals();
  const tMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0.02 });
  const terrainMesh = new THREE.Mesh(tGeo, tMat); terrainMesh.name = 'e3terrain'; scene.add(terrainMesh);
  function rebuildTerrain() {
    recomputeTerrain(td);
    tGeo.attributes.position.needsUpdate = true;
    tGeo.attributes.color.needsUpdate = true;
    tGeo.computeVertexNormals();
    tGeo.attributes.normal.needsUpdate = true;
    tGeo.computeBoundingSphere();
  }

  const wGeo = new THREE.PlaneGeometry(TERRAIN_SIZE_X, TERRAIN_SIZE_Z, 1, 1); wGeo.rotateX(-Math.PI / 2);
  const wMat = new THREE.MeshStandardMaterial({ color: 0x14344f, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.72 });
  const water = new THREE.Mesh(wGeo, wMat); water.position.y = WATER_Y; scene.add(water);

  /* GLB 模型 */
  const loader = new GLTFLoader();
  const models = {};
  for (const key in MODEL_FILES) {
    onStatus('three GLB：' + MODEL_FILES[key] + '…');
    try {
      const gltf = await new Promise(function (res, rej) {
        loader.load('E3_models/' + MODEL_FILES[key], res, undefined, function () { rej(new Error('GLB 載入失敗 ' + MODEL_FILES[key])); });
      });
      const src = gltf.scene; src.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(src);
      const size = new THREE.Vector3(); box.getSize(size);
      const center = new THREE.Vector3(); box.getCenter(center);
      const clips = gltf.animations || [];
      const pick = function (re) { return clips.find(function (c) { return re.test(c.name); }) || null; };
      const idle = pick(/idle|stand|breath|wait/i) || clips[0] || null;
      let move = pick(/run|walk|gallop|fly|flap|swim/i);
      if (move === idle) move = null;
      models[key] = {
        src: src, clips: clips, idle: idle, move: move,
        height: Math.max(0.001, size.y), minY: box.min.y, cx: center.x, cz: center.z,
        norm: BASE_H / Math.max(0.001, size.y)
      };
    } catch (e) { models[key] = null; pushError('three model ' + key + ': ' + e); }
  }
  State.modelsMeta.three = Object.keys(MODEL_FILES).map(function (k) {
    const m = models[k];
    return { key: k, file: MODEL_FILES[k], ok: !!m, height: m ? +m.height.toFixed(2) : 0, clips: m ? m.clips.map(function (c) { return c.name; }) : [] };
  });

  const ringGeo = new THREE.RingGeometry(0.8, 1.0, 22); ringGeo.rotateX(-Math.PI / 2);
  const fbGeo = new THREE.CapsuleGeometry(0.9, 1.6, 4, 8);
  const fbMat = new THREE.MeshStandardMaterial({ color: 0x9aa7b8, roughness: 0.6, metalness: 0.12 });
  const objMap = new Map();
  const stats = { draws: 0, tris: 0 };

  function disposeObj(eo) {
    try { if (eo.mixer) eo.mixer.stopAllAction(); } catch (e) {}
    try { if (eo.ring) { eo.ring.geometry = eo.ring.geometry; if (eo.ring.material && eo.ring.material.dispose) eo.ring.material.dispose(); } } catch (e) {}
    try { scene.remove(eo.root); } catch (e) {}
  }
  function makeObj(u) {
    const type = rigProxy(u);
    const m = models[type] || models.humanoid || models.quadruped || models.bird || null;
    const root = new THREE.Group();
    let mixer = null, actions = {};
    if (m) {
      try {
        const inner = cloneSkinned(m.src);
        inner.position.set(-m.cx, -m.minY, -m.cz);
        const wrap = new THREE.Group(); wrap.add(inner);
        wrap.scale.setScalar(m.norm * ((u.radius || 15) / MODEL_BASE_RADIUS));
        root.add(wrap);
        if (m.clips.length) {
          mixer = new THREE.AnimationMixer(inner);
          if (m.idle) { actions.idle = mixer.clipAction(m.idle); actions.idle.play(); }
          if (m.move) { actions.move = mixer.clipAction(m.move); }
        }
      } catch (e) { pushError('three unit rig: ' + e); mixer = null; actions = {}; }
    }
    if (!m || !root.children.length) {
      const mesh = new THREE.Mesh(fbGeo, fbMat); mesh.position.y = 1.7;
      root.add(mesh);
    }
    try {
      const rgb = teamRGB(u);
      const rm = new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]), transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(ringGeo, rm);
      ring.scale.setScalar(Math.max(1.4, (u.radius || 15) * MAP_SCALE * 1.9));
      ring.position.y = 0.08;
      root.add(ring);
    } catch (e) {}
    scene.add(root);
    return { type: type, root: root, mixer: mixer, actions: actions, cur: 'idle' };
  }
  function updateUnits(g, dt) {
    const seen = new Set();
    const list = g.units.list;
    for (let i = 0; i < list.length; i++) {
      const u = list[i]; if (!u.alive) continue;
      let eo = objMap.get(u);
      const type = rigProxy(u);
      if (!eo || eo.type !== type) { if (eo) disposeObj(eo); eo = makeObj(u); objMap.set(u, eo); }
      seen.add(u);
      const p = worldFrom2D(u.x, u.y);
      const gy = terrainHeight(p.x, p.z);
      eo.root.position.set(p.x, gy, p.z);
      eo.root.rotation.y = Math.PI / 2 - (u.angle || 0);
      if (eo.mixer) {
        const want = (unitStateIsMove(u) && eo.actions.move) ? 'move' : 'idle';
        if (eo.cur !== want) {
          const from = eo.actions[eo.cur], to = eo.actions[want];
          try {
            if (from && from !== to) from.fadeOut(0.18);
            if (to) to.reset().fadeIn(0.18).play();
          } catch (e) {}
          eo.cur = want;
        }
        try { eo.mixer.update(dt); } catch (e) {}
      }
    }
    objMap.forEach(function (eo, u) {
      if (!seen.has(u)) { disposeObj(eo); objMap.delete(u); }
    });
  }

  const engine = {
    name: 'three', ready: false, canvas: canvas, stats: stats, rebuildTerrain: rebuildTerrain,
    update: function (g, dt) {
      const c = State.cam, eye = c.eye;
      camera.position.set(eye[0], eye[1], eye[2]);
      camera.lookAt(c.target[0], c.target[1], c.target[2]);
      camera.aspect = c.vw / c.vh; camera.updateProjectionMatrix();
      updateUnits(g, dt);
      renderer.render(scene, camera);
      stats.draws = renderer.info.render.calls;
      stats.tris = renderer.info.render.triangles;
    },
    resize: function () { renderer.setSize(State.cam.vw, State.cam.vh, false); },
    dispose: function () {
      objMap.forEach(function (eo) { disposeObj(eo); }); objMap.clear();
      try { scene.traverse(function (o) { if (o.geometry && o.geometry.dispose) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); }); } catch (e) {}
      try { renderer.dispose(); } catch (e) {}
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
    info: function () { return '模型 ' + State.modelsMeta.three.filter(function (m) { return m.ok; }).length + '/3'; }
  };
  engine.ready = true;
  return engine;
}

/* ============================================================
   Babylon.js 引擎
   ============================================================ */
function ensureBabylon() {
  return new Promise(function (res, rej) {
    if (W.BABYLON) { res(W.BABYLON); return; }
    const s = D.createElement('script');
    s.src = 'E3_libs/babylon.js';
    s.onload = function () { W.BABYLON ? res(W.BABYLON) : rej(new Error('BABYLON 全域不存在')); };
    s.onerror = function () { rej(new Error('babylon.js 載入失敗')); };
    D.head.appendChild(s);
  });
}
function makeEnvFace(kind) {
  const c = D.createElement('canvas'); c.width = 64; c.height = 64;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 64);
  if (kind === 'py') { g.addColorStop(0, '#16263d'); g.addColorStop(1, '#3a5573'); }
  else if (kind === 'ny') { g.addColorStop(0, '#1b1a14'); g.addColorStop(1, '#0a0b08'); }
  else { g.addColorStop(0, '#3a5573'); g.addColorStop(0.48, '#6c6455'); g.addColorStop(0.55, '#2a251d'); g.addColorStop(1, '#0c0e0b'); }
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return c.toDataURL('image/png');
}
async function createBabylon(onStatus) {
  onStatus('Babylon.js 載入中…');
  const B = await ensureBabylon();
  onStatus('Babylon.js 已載入，建立場景…');
  /* GLB 載入器（glTF2）需要另外載 babylonjs.loaders；核心 babylon.js 沒有 GLTF 解析器 */
  if (!B.GLTF2) {
    onStatus('Babylon.js GLB 載入器載入中…');
    await new Promise(function (res, rej) {
      const s = D.createElement('script');
      s.src = 'E3_libs/babylon.loaders.js';
      s.onload = function () { res(); };
      s.onerror = function () { rej(new Error('babylon.loaders.js 載入失敗')); };
      D.head.appendChild(s);
    });
  }

  const canvas = freshCanvas();
  const engine = new B.Engine(canvas, true, { stencil: false, antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  engine.setHardwareScalingLevel(1 / Math.min(W.devicePixelRatio || 1, 2));
  const scene = new B.Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new B.Color4(0.039, 0.063, 0.094, 1);
  scene.fogMode = B.Scene.FOGMODE_LINEAR;
  scene.fogStart = FOG_NEAR; scene.fogEnd = FOG_FAR;
  scene.fogColor = new B.Color3(0.039, 0.063, 0.094);

  const camera = new B.FreeCamera('e3cam', new B.Vector3(0, 100, 200), scene);
  camera.inertia = 0; camera.fov = FOV; camera.minZ = NEAR; camera.maxZ = FAR;

  const hemi = new B.HemisphericLight('e3hemi', new B.Vector3(0, 1, 0), scene);
  hemi.intensity = 0.85; hemi.groundColor = new B.Color3(0.12, 0.12, 0.1);
  const dir = new B.DirectionalLight('e3sun', new B.Vector3(-0.45, -1, -0.55), scene);
  dir.intensity = 2.2;

  /* PBR 環境：程序化立方體的 6 面 data URL */
  try {
    const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map(makeEnvFace);
    const cube = B.CubeTexture.CreateFromImages(faces, scene, false);
    scene.environmentTexture = cube;
    try { scene.environmentIntensity = 0.85; } catch (e) {}
  } catch (e) { pushError('babylon env: ' + e); }

  /* 地形 + 水面 */
  const td = buildTerrainData();
  const tMesh = new B.Mesh('e3terrain', scene);
  const vd = new B.VertexData();
  vd.positions = td.positions;
  vd.indices = td.indices;
  const normals = [];
  B.VertexData.ComputeNormals(td.positions, td.indices, normals);
  vd.normals = normals;
  const cols = new Array(td.count * 4);
  for (let i = 0; i < td.count; i++) { cols[i * 4] = td.colors[i * 3]; cols[i * 4 + 1] = td.colors[i * 3 + 1]; cols[i * 4 + 2] = td.colors[i * 3 + 2]; cols[i * 4 + 3] = 1; }
  vd.colors = cols;
  vd.applyToMesh(tMesh);
  const tMat = new B.PBRMaterial('e3tmat', scene);
  tMat.albedoColor = new B.Color3(1, 1, 1); tMat.metallic = 0.02; tMat.roughness = 0.92; tMat.backFaceCulling = false;
  tMesh.material = tMat; tMesh.useVertexColors = true; tMesh.isPickable = false;
  function rebuildTerrain() {
    recomputeTerrain(td);
    tMesh.updateVerticesData(B.VertexBuffer.PositionKind, td.positions);
    const nn = [];
    B.VertexData.ComputeNormals(td.positions, td.indices, nn);
    tMesh.updateVerticesData(B.VertexBuffer.NormalKind, nn);
    const cc = new Array(td.count * 4);
    for (let i = 0; i < td.count; i++) { cc[i * 4] = td.colors[i * 3]; cc[i * 4 + 1] = td.colors[i * 3 + 1]; cc[i * 4 + 2] = td.colors[i * 3 + 2]; cc[i * 4 + 3] = 1; }
    tMesh.updateVerticesData(B.VertexBuffer.ColorKind, cc);
    tMesh.refreshBoundingInfo();
  }

  const water = B.MeshBuilder.CreateGround('e3water', { width: TERRAIN_SIZE_X, height: TERRAIN_SIZE_Z, subdivisions: 1 }, scene);
  water.position.y = WATER_Y; water.isPickable = false;
  const wMat = new B.PBRMaterial('e3wmat', scene);
  wMat.albedoColor = new B.Color3(0.08, 0.2, 0.31); wMat.metallic = 0.1; wMat.roughness = 0.1;
  wMat.alpha = 0.72; wMat.transparencyMode = B.PBRMaterial.PBRMATERIAL_ALPHABLEND; wMat.backFaceCulling = false;
  water.material = wMat;

  /* GLB 模型：AssetContainer → 每隻單位 instantiateModelsToScene */
  const models = {};
  for (const key in MODEL_FILES) {
    onStatus('Babylon GLB：' + MODEL_FILES[key] + '…');
    try {
      const container = await B.SceneLoader.LoadAssetContainerAsync('E3_models/', MODEL_FILES[key], scene);
      const roots = container.rootNodes || [];
      let min = new B.Vector3(Infinity, Infinity, Infinity), max = new B.Vector3(-Infinity, -Infinity, -Infinity);
      for (let i = 0; i < roots.length; i++) {
        const r = roots[i];
        if (r && r.getHierarchyBoundingVectors) {
          const bb = r.getHierarchyBoundingVectors(true);
          if (bb && bb.min && bb.max) {
            min.x = Math.min(min.x, bb.min.x); min.y = Math.min(min.y, bb.min.y); min.z = Math.min(min.z, bb.min.z);
            max.x = Math.max(max.x, bb.max.x); max.y = Math.max(max.y, bb.max.y); max.z = Math.max(max.z, bb.max.z);
          }
        }
      }
      if (!isFinite(min.y)) { min = new B.Vector3(-0.5, 0, -0.5); max = new B.Vector3(0.5, 2, 0.5); }
      const height = Math.max(0.001, max.y - min.y);
      const groups = container.animationGroups || [];
      const pick = function (re) { return groups.find(function (gr) { return re.test(gr.name); }) || null; };
      const idle = pick(/idle|stand|breath|wait/i) || groups[0] || null;
      let move = pick(/run|walk|gallop|fly|flap|swim/i);
      if (move === idle) move = null;
      models[key] = {
        container: container, height: height, minY: min.y,
        cx: (min.x + max.x) * 0.5, cz: (min.z + max.z) * 0.5,
        norm: BASE_H / height,
        idleIdx: idle ? groups.indexOf(idle) : -1,
        moveIdx: move ? groups.indexOf(move) : -1,
        names: groups.map(function (gr) { return gr.name; })
      };
    } catch (e) { models[key] = null; pushError('babylon model ' + key + ': ' + e); }
  }
  State.modelsMeta.babylon = Object.keys(MODEL_FILES).map(function (k) {
    const m = models[k];
    return { key: k, file: MODEL_FILES[k], ok: !!m, height: m ? +m.height.toFixed(2) : 0, clips: m ? m.names : [] };
  });

  const objMap = new Map();
  const stats = { draws: 0, tris: 0 };
  let seq = 0;

  function disposeObj(eo) {
    try { for (const k in eo.ags) { const ag = eo.ags[k]; if (ag && ag.stop) ag.stop(); } } catch (e) {}
    try {
      if (eo.nodes) eo.nodes.forEach(function (n) { try { if (n.dispose) n.dispose(); } catch (x) {} });
      if (eo.pivot && eo.pivot.dispose) eo.pivot.dispose();
    } catch (e) {}
  }
  function makeObj(u) {
    const type = rigProxy(u);
    const m = models[type] || models.humanoid || models.quadruped || models.bird || null;
    const id = (++seq);
    const pivot = new B.TransformNode('e3u' + id, scene);
    const eo = { type: type, pivot: pivot, ags: {}, cur: 'idle', nodes: [] };
    let ok = false;
    if (m) {
      try {
        const inst = m.container.instantiateModelsToScene(function (n) { return String(n) + '_' + id; }, false);
        const inner = new B.TransformNode('e3in' + id, scene); inner.parent = pivot;
        const s = m.norm * ((u.radius || 15) / MODEL_BASE_RADIUS);
        inner.scaling.setAll(s);
        inner.position.set(-m.cx * s, -m.minY * s, -m.cz * s);
        const roots = inst.rootNodes || [];
        roots.forEach(function (r) { if (r) { r.parent = inner; eo.nodes.push(r); } });
        eo.inner = inner;
        const ags = inst.animationGroups || [];
        if (m.idleIdx >= 0 && ags[m.idleIdx]) { eo.ags.idle = ags[m.idleIdx]; eo.ags.idle.start(true, 1.0); }
        if (m.moveIdx >= 0 && ags[m.moveIdx]) eo.ags.move = ags[m.moveIdx];
        ok = true;
      } catch (e) { pushError('babylon unit rig: ' + e); ok = false; }
    }
    if (!ok) {
      try {
        const body = B.MeshBuilder.CreateCapsule('e3cap' + id, { radius: 0.9, height: 3.4, tessellation: 8 }, scene);
        body.parent = pivot; body.position.y = 1.7; body.isPickable = false;
        const mat = new B.PBRMaterial('e3cm' + id, scene);
        mat.albedoColor = new B.Color3(0.55, 0.62, 0.72); mat.metallic = 0.05; mat.roughness = 0.7;
        body.material = mat; eo.nodes.push(body);
      } catch (e) { pushError('babylon fallback: ' + e); }
    }
    try {
      const ring = B.MeshBuilder.CreateTorus('e3r' + id, { diameter: 2, thickness: 0.12, tessellation: 20 }, scene);
      ring.parent = pivot; ring.position.y = 0.08; ring.scaling.setAll(Math.max(1.4, (u.radius || 15) * MAP_SCALE * 1.9));
      const rgb = teamRGB(u);
      const rm = new B.PBRMaterial('e3rm' + id, scene);
      rm.albedoColor = new B.Color3(rgb[0], rgb[1], rgb[2]); rm.metallic = 0.0; rm.roughness = 0.6;
      rm.emissiveColor = new B.Color3(rgb[0] * 0.35, rgb[1] * 0.35, rgb[2] * 0.35);
      ring.material = rm; ring.isPickable = false; eo.nodes.push(ring);
    } catch (e) {}
    return eo;
  }
  function updateUnits(g, dt) {
    const seen = new Set();
    const list = g.units.list;
    for (let i = 0; i < list.length; i++) {
      const u = list[i]; if (!u.alive) continue;
      let eo = objMap.get(u);
      const type = rigProxy(u);
      if (!eo || eo.type !== type) { if (eo) disposeObj(eo); eo = makeObj(u); objMap.set(u, eo); }
      seen.add(u);
      const p = worldFrom2D(u.x, u.y);
      const gy = terrainHeight(p.x, p.z);
      if (eo.pivot) { eo.pivot.position.set(p.x, gy, p.z); eo.pivot.rotation.y = Math.PI / 2 - (u.angle || 0); }
      const want = (unitStateIsMove(u) && eo.ags.move) ? 'move' : 'idle';
      if (eo.cur !== want) {
        try {
          const from = eo.ags[eo.cur], to = eo.ags[want];
          if (from && from !== to) from.stop();
          if (to) to.start(true, 1.0);
        } catch (e) {}
        eo.cur = want;
      }
    }
    objMap.forEach(function (eo, u) {
      if (!seen.has(u)) { disposeObj(eo); objMap.delete(u); }
    });
  }

  const eng = {
    name: 'babylon', ready: false, canvas: canvas, stats: stats, rebuildTerrain: rebuildTerrain,
    update: function (g, dt) {
      const c = State.cam, eye = c.eye;
      camera.position.set(eye[0], eye[1], eye[2]);
      camera.setTarget(new B.Vector3(c.target[0], c.target[1], c.target[2]));
      updateUnits(g, dt);
      scene.render();
      try {
        const am = scene.getActiveMeshes();
        const d = am && am.data ? am.data : null;
        stats.draws = d ? d.length : 0;
        let tris = 0;
        if (d) for (let i = 0; i < d.length; i++) { const me = d[i]; if (me && me.getTotalIndices) tris += me.getTotalIndices() / 3; }
        stats.tris = Math.round(tris);
      } catch (e) {}
    },
    resize: function () { try { engine.resize(); } catch (e) {} },
    dispose: function () {
      objMap.forEach(function (eo) { disposeObj(eo); }); objMap.clear();
      try { scene.dispose(); } catch (e) {}
      try { engine.dispose(); } catch (e) {}
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
    info: function () { return '模型 ' + (State.modelsMeta.babylon || []).filter(function (m) { return m.ok; }).length + '/3'; }
  };
  eng.ready = true;
  return eng;
}

/* ---------- 引擎切換 ---------- */
async function switchEngine(name, force) {
  if (!name) name = (State.engineName === 'three' ? 'babylon' : 'three');
  if (name !== 'three' && name !== 'babylon') name = 'three';
  if (!force && State.engine && State.engineName === name && State.engine.ready) return false;
  State.engineName = name;
  if (State.hudEls.engine) State.hudEls.engine.textContent = name + ' 載入中…';
  if (State.engine) { try { State.engine.dispose(); } catch (e) {} State.engine = null; }
  try {
    const eng = (name === 'three') ? await createThree(setHudInfo) : await createBabylon(setHudInfo);
    if (State.engineName !== name) { try { eng.dispose(); } catch (e) {} return false; }
    State.engine = eng; State.engines[name] = eng;
    resetCamera();
    updateCam();
    return true;
  } catch (e) {
    pushError('engine ' + name + ': ' + e);
    if (name !== 'three') {
      setHudInfo('Babylon.js 啟動失敗（' + e + '），切回 three.js');
      return await switchEngine('three', true);
    }
    setHudInfo('three.js 啟動失敗（' + e + '）');
    return false;
  }
}

/* ---------- 原版橋接 ---------- */
function waitGame() {
  return new Promise(function (res) {
    let tries = 0;
    (function poll() {
      const g = W.__GAME__ && W.__GAME__ ? W.__GAME__() : null;
      if (g && W.__TEMPLATES__ && W.__SKEL__ && W.__APP__) { State.game = g; res(true); return; }
      if (tries++ < 200) setTimeout(poll, 100); else res(false);
    })();
  });
}
function initBridge() {
  const g = State.game; if (!g) return;
  const cv = D.getElementById('cv');
  if (cv) { cv.style.visibility = 'hidden'; cv.style.pointerEvents = 'none'; }
  try { g.render = function () {}; } catch (e) {}
  /* 原版 document 的刪除地形監聽器（3D戰爭測試.html 第 27841 行）會用
     game.camera.screenToWorld；E3 期間改成 3D 射線＋地形映射，避免用舊 2D 相機刪錯地形 */
  try {
    const cam = g.camera;
    if (cam && typeof cam.screenToWorld === 'function') {
      cam.__e3sw = cam.screenToWorld;
      cam.screenToWorld = function (x, y) {
        const p = screenToMap(x, y);
        if (p) return { x: p.x2d, y: p.y2d };
        return cam.__e3sw.call(cam, x, y);
      };
    }
  } catch (e) { pushError('screenToWorld patch: ' + e); }
}

/* ---------- 每幀 ---------- */
let lastNow = 0;
let lastTerrainSig = null;
function renderFrame(now) {
  if (!now) now = performance.now();
  const dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 0.016;
  lastNow = now;
  /* 地形區（game.terrain.list）有增刪就重算程序化地形高度與顏色 */
  const sig = regionSignature();
  if (lastTerrainSig !== null && sig !== lastTerrainSig && State.engine && State.engine.rebuildTerrain) {
    try { State.engine.rebuildTerrain(); } catch (e) { pushError('rebuildTerrain: ' + e); }
  }
  lastTerrainSig = sig;
  updateCam();
  const g = State.game;
  if (g && State.engine && State.engine.ready) {
    try { State.engine.update(g, dt); } catch (e) { pushError(e); }
  }
  updateHud();
}
function updateHud() {
  const els = State.hudEls;
  if (!els || !els.perf) return;
  State.frames++;
  const now = performance.now();
  if (!State.lastFpsT) State.lastFpsT = now;
  if (now - State.lastFpsT >= 500) {
    State.fps = State.frames * 1000 / (now - State.lastFpsT);
    State.frames = 0; State.lastFpsT = now;
  }
  const g = State.game, eng = State.engine;
  if (els.engine) els.engine.textContent = State.engineName + (eng && eng.ready ? '' : ' 載入中…');
  if (els.state) els.state.textContent = g ? ((g.state === 'battle' ? '戰鬥' : (g.state === 'paused' ? '暫停' : '建置')) + ' · 原版UI') : '';
  if (eng && eng.ready) {
    const n = g && g.units ? g.units.list.length : 0;
    els.perf.textContent = 'FPS ' + (State.fps ? State.fps.toFixed(1) : '--') + ' · draw ' + eng.stats.draws + ' · tri ' + eng.stats.tris + ' · ' + n + ' 隻';
    els.scale.textContent = 'scale 0.15 · 模型 0.12R · 地形 ±' + Math.round(TERRAIN_AMP * TERRAIN_EXAG) + ' · 區 ' + (g && g.terrain && g.terrain.list ? g.terrain.list.length : 0) + ' · 相機 ' + Math.round(State.cam.dist) + ' · ' + (eng.info ? eng.info() : '');
  }
  if (els.sw) els.sw.textContent = State.engineName === 'three' ? '切換：Babylon.js' : '切換：three.js';
}
function loop(now) {
  try { renderFrame(now); } catch (e) { pushError(e); }
  W.requestAnimationFrame(loop);
}

/* ---------- 啟動 ---------- */
async function main() {
  State.cam.vw = W.innerWidth || 390; State.cam.vh = W.innerHeight || 844;
  makeHud();
  bindInput();
  W.addEventListener('resize', function () {
    State.cam.vw = W.innerWidth || 390; State.cam.vh = W.innerHeight || 844;
    if (State.engine && State.engine.resize) State.engine.resize();
  });
  W.addEventListener('orientationchange', function () {
    setTimeout(function () {
      State.cam.vw = W.innerWidth || 390; State.cam.vh = W.innerHeight || 844;
      if (State.engine && State.engine.resize) State.engine.resize();
    }, 250);
  });
  await waitGame();
  if (State.game) initBridge();
  W.requestAnimationFrame(loop);
  await switchEngine('three', true);
  State.ready = true;
  try { if (State.game && State.game.ui && State.game.ui.toast) State.game.ui.toast('E3：three.js / Babylon.js + GLB + PBR + 程序化地形', 1800); } catch (e) {}
}

/* ---------- 對外除錯入口 ---------- */
W.__E3__ = {
  version: 'E3.0',
  state: State,
  camera: State.cam,
  terrainHeight: terrainHeight,
  screenToMap: screenToMap,
  worldToScreen: worldToScreen,
  rigProxy: rigProxy,
  modelsMeta: function () { return State.modelsMeta; },
  engineInfo: function () {
    const e = State.engine;
    return { name: State.engineName, ready: !!(e && e.ready), stats: e ? { draws: e.stats.draws, tris: e.stats.tris } : null, models: State.modelsMeta[State.engineName] || [], info: e && e.info ? e.info() : null };
  },
  switchEngine: function (name) { return switchEngine(name || null); },
  render: function () { renderFrame(performance.now()); },
  resetCamera: resetCamera, fitToUnits: fitToUnits, topView: topView, focusOnUnit: focusOnUnit,
  regionAt: regionAt,
  rebuildTerrain: function () { if (State.engine && State.engine.rebuildTerrain) State.engine.rebuildTerrain(); },
  /* 效能測試：回傳目前畫面統計＋動畫狀態 */
  unitsInfo: function () {
    const g = State.game; if (!g) return null;
    const byType = {};
    for (let i = 0; i < g.units.list.length; i++) {
      const u = g.units.list[i]; if (!u.alive) continue;
      const t = rigProxy(u); byType[t] = (byType[t] || 0) + 1;
    }
    return { n: g.units.list.length, alive: g.units.list.filter(function (u) { return u.alive; }).length, byType: byType, fps: State.fps, stats: State.engine ? State.engine.stats : null, errors: State.errors.length };
  },
  get game() { return State.game; },
  errors: State.errors
};

main().catch(function (e) { pushError('main: ' + e); });
