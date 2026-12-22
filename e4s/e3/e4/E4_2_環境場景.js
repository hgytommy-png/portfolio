/* ============================================================
   E4_2_環境場景.js  (ES module)  —  E4-2 寫實環境展示
   獨立展示頁：不接入完整戰鬥系統、不改原版、不改 E3。
   - 渲染引擎：three.js r160（E4_libs，沿用 E4-0 版本，未升級）
   - 材質系統：PBR Metallic-Roughness（MeshStandardMaterial）
   - 模型／貼圖：本頁程序化生成（BufferGeometry + CanvasTexture）
   - 世界基礎：程序化地形（山丘、河川下切、道路整平、木橋）
   測試入口：window.__E42__
   ============================================================ */
import * as THREE from './E4_libs/three.module.min.js';
import { mergeGeometries } from './E4_libs/utils/BufferGeometryUtils.js';

const W = window, D = document;
const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
const lerp = (a, b, t) => a + (b - a) * t;
function smooth01(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function hash2(x, z) {
  let n = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263)) | 0;
  n = Math.imul(n ^ n >>> 13, 1274126177);
  n = (n ^ n >>> 16) >>> 0;
  return n / 4294967296;
}
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  const ab = a + (b - a) * u, cd = c + (d - c) * u;
  return ab + (cd - ab) * v;
}
function pnoise(x, z, px, pz) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
  const z0 = ((zi % pz) + pz) % pz, z1 = (z0 + 1) % pz;
  const a = hash2(x0, z0), b = hash2(x1, z0), c = hash2(x0, z1), d = hash2(x1, z1);
  const ab = a + (b - a) * u, cd = c + (d - c) * u;
  return ab + (cd - ab) * v;
}
function pfbm(x, z, oct, px, pz) {
  let sum = 0, norm = 0, amp = 1, fx = 1, fz = 1;
  for (let o = 0; o < oct; o++) {
    sum += pnoise(x * fx, z * fz, px * fx, pz * fz) * amp;
    norm += amp; amp *= 0.5; fx *= 2; fz *= 2;
  }
  return sum / norm;
}
function vfbm(x, z, oct) {
  let sum = 0, norm = 0, amp = 1, f = 1;
  for (let o = 0; o < oct; o++) {
    sum += (vnoise(x * f + o * 37.1, z * f - o * 53.7) - 0.5) * amp;
    norm += amp; amp *= 0.5; f *= 2.07;
  }
  return sum / norm;
}
function srgbToLin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function linRGB(r, g, b) { return [srgbToLin(r), srgbToLin(g), srgbToLin(b)]; }
function mix3(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }

/* ---------- 世界常數 ---------- */
const TERRAIN_HX = 110, TERRAIN_HZ = 100;
const SEG_X = 128, SEG_Z = 118;
const WATER_Y = -1.15;
const SUN_DIR = new THREE.Vector3(-0.46, 0.40, -0.79).normalize();
const ROAD_FLAT = 1.9, ROAD_BLEND = 4.8, ROAD_HALF = 1.85;
const ROAD_CTRL = [[-106, 80], [-84, 68], [-60, 55], [-38, 42], [-18, 32], [0, 25], [18, 21], [36, 20], [54, 17], [78, 9], [104, -2]];

/* ---------- 共用狀態 ---------- */
const state = {
  ready: false, errors: [], quality: 'balanced', view: 'default',
  autoRotate: true, dragging: false, loaded: false,
  fps: 0, frameMs: 0, lastFpsT: 0, frames: 0, lastHudT: 0,
  loadMs: 0, listOpen: false,
  cam: { target: [20, 0, 20], yaw: 0.62, pitch: 0.24, dist: 46, vw: 390, vh: 844 },
  targetY: 0,
  grassCenter: { x: 20, z: 20 }, lastGrassRebuild: 0,
  stats: { grassNear: 0, grassFar: 0, rocks: 0, trees: 0, canopy: 0, bushes: 0 },
  render: { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 },
  viewName: { def: '預設視角', bank: '河岸低角', bridge: '道路橋', ridge: '高地岩石', over: '高空全覽' },
  qualityName: { low: '低', balanced: '平衡', high: '高' }
};
function pushErr(e) {
  const msg = e && (e.name || e.message) ? ((e.name || 'Error') + ': ' + (e.message || '') + ' @ ' + String((e.stack || '')).split('\n').slice(0, 3).join(' | ')) : String(e);
  const s = msg.slice(0, 400);
  if (state.errors.length < 20) state.errors.push(s);
  try { if (W.console) console.warn('[E4-2]', s); } catch (x) {}
}

/* ---------- 程序化地形函式 ---------- */
function baseHeight(x, z) {
  let h = 3.4 + vfbm(x * 0.016, z * 0.016, 5) * 13.5;
  h += 11.0 * Math.exp(-(((x + 58) * (x + 58) + (z + 48) * (z + 48)) / (2 * 38 * 38)));
  h += 7.0 * Math.exp(-(((x - 60) * (x - 60) + (z + 68) * (z + 68)) / (2 * 30 * 30)));
  h += 3.6 * Math.exp(-(((x - 44) * (x - 44) + (z - 30) * (z - 30)) / (2 * 26 * 26)));
  h += vfbm(x * 0.075 + 4.3, z * 0.075 - 8.1, 3) * 2.2;
  return Math.max(h, WATER_Y + 0.9);
}
function riverX(z) { return 9 + 14 * Math.sin(z * 0.030 + 0.35) + 2.4 * Math.sin(z * 0.085 + 1.7); }
function riverHalf(z) { return 5.2 + 1.3 * Math.sin(z * 0.05 + 0.8) + 0.5 * Math.sin(z * 0.13 + 2.1); }
function riverInfo(x, z) {
  const rx = riverX(z), w = riverHalf(z), d = Math.abs(x - rx);
  const inner = w * 1.1, outer = w * 3.0;
  if (d >= outer) return { d: d, w: w, k: 0, bed: 0 };
  const k = 1 - smooth01((d - inner) / (outer - inner));
  const bed = WATER_Y - 1.35 + (vnoise(x * 0.22 + 31.7, z * 0.11 - 4.9) - 0.5) * 0.7;
  return { d: d, w: w, k: k, bed: bed };
}

let ROAD = null;
function buildRoad() {
  const pts = ROAD_CTRL.map((p) => new THREE.Vector3(p[0], 0, p[1]));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
  const N = 130;
  const sp = curve.getSpacedPoints(N);
  const s = [];
  for (let i = 0; i < sp.length; i++) {
    const x = sp[i].x, z = sp[i].z;
    const ri = riverInfo(x, z);
    s.push({ x: x, z: z, y: baseHeight(x, z), k: ri.k, d: ri.d, w: ri.w, bridge: false, len: 0 });
  }
  let b0 = -1, b1 = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i].k > 0.45) { if (b0 < 0) b0 = i; b1 = i; }
  }
  if (b0 < 0) { b0 = Math.floor(s.length * 0.45); b1 = b0 + 3; }
  b0 = Math.max(2, b0 - 1); b1 = Math.min(s.length - 3, b1 + 1);
  /* 路徑高度平滑（避免高低跳動） */
  let y = s.map((q) => q.y);
  for (let pass = 0; pass < 2; pass++) {
    const ny = y.slice();
    for (let i = 1; i < y.length - 1; i++) ny[i] = (y[i - 1] + y[i] * 2 + y[i + 1]) * 0.25;
    y = ny;
  }
  /* 橋段：兩端線性內插 */
  const ya = y[b0], yb = y[b1];
  for (let i = b0; i <= b1; i++) y[i] = ya + (yb - ya) * (i - b0) / Math.max(1, b1 - b0);
  let acc = 0;
  for (let i = 0; i < s.length; i++) {
    if (i > 0) acc += Math.hypot(s[i].x - s[i - 1].x, s[i].z - s[i - 1].z);
    s[i].y = y[i]; s[i].len = acc; s[i].bridge = (i >= b0 && i <= b1);
  }
  return { samples: s, bridge: { a: b0, b: b1 }, totalLen: acc };
}
function roadInfo(x, z) {
  const s = ROAD.samples, n = s.length;
  let bi = 0, bd = 1e18;
  for (let i = 0; i < n; i += 7) {
    const dx = x - s[i].x, dz = z - s[i].z, d2 = dx * dx + dz * dz;
    if (d2 < bd) { bd = d2; bi = i; }
  }
  const i0 = Math.max(0, bi - 8), i1 = Math.min(n - 2, bi + 8);
  let best = 1e9, bestY = 0, bestLen = 0;
  for (let i = i0; i <= i1; i++) {
    const a = s[i], b = s[i + 1];
    const vx = b.x - a.x, vz = b.z - a.z;
    const l2 = vx * vx + vz * vz || 1;
    let t = ((x - a.x) * vx + (z - a.z) * vz) / l2;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const px = a.x + vx * t, pz = a.z + vz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) { best = d; bestY = a.y + (b.y - a.y) * t; bestLen = a.len + (b.len - a.len) * t; }
  }
  return { d: best, y: bestY, len: bestLen };
}
function sampleTerrain(x, z, out) {
  const ri = riverInfo(x, z), rd = roadInfo(x, z);
  let h = baseHeight(x, z);
  if (ri.k > 0) h += (ri.bed - h) * ri.k;
  if (rd.d < ROAD_BLEND) {
    const k = (1 - smooth01((rd.d - ROAD_FLAT) / (ROAD_BLEND - ROAD_FLAT))) *
      (1 - smooth01((ri.k - 0.42) / 0.35));
    if (k > 0) h += (rd.y - h) * k;
  }
  if (out) { out.ri = ri; out.rd = rd; }
  return h;
}
function terrainHeight(x, z) { return sampleTerrain(x, z, null); }
function terrainSlope(x, z) {
  const e = 0.85;
  const dx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const dz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return Math.hypot(dx, dz);
}

/* ---------- 程序化貼圖（皆為本頁 CanvasTexture） ---------- */
let maxAniso = 4;
function finishTex(canvas, srgb, wrapRepeat) {
  const t = new THREE.CanvasTexture(canvas);
  if (wrapRepeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  else { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; }
  t.anisotropy = maxAniso;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}
function dataCanvas(w, h, data) {
  const c = D.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  return c;
}
function normalBytes(hgt, w, h, strength) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const il = y * w + ((x + w - 1) % w), ir = y * w + ((x + 1) % w);
      const it = ((y + h - 1) % h) * w + x, ib = ((y + 1) % h) * w + x;
      let nx = -(hgt[ir] - hgt[il]) * strength, ny = -(hgt[ib] - hgt[it]) * strength, nz = 1;
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      const o = (y * w + x) * 4;
      out[o] = Math.round(255 * (nx * 0.5 + 0.5));
      out[o + 1] = Math.round(255 * (ny * 0.5 + 0.5));
      out[o + 2] = Math.round(255 * (nz * 0.5 + 0.5));
      out[o + 3] = 255;
    }
  }
  return out;
}

function makeTerrainTextures(size) {
  const n = size * size, hgt = new Float32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      hgt[y * size + x] = pfbm(u * 10, v * 10, 4, 10, 10) * 0.7 + pfbm(u * 40, v * 40, 2, 40, 40) * 0.3;
    }
  }
  const aD = new Uint8ClampedArray(n * 4), rD = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, o = i * 4, h = hgt[i];
      const sp = hash2(x * 3 + 11, y * 5 + 7) - 0.5;
      const val = clamp(0.86 + (h - 0.5) * 0.4 + sp * 0.1, 0.6, 1.0);
      aD[o] = Math.round(255 * val); aD[o + 1] = Math.round(255 * val * 0.985);
      aD[o + 2] = Math.round(255 * val * 0.94); aD[o + 3] = 255;
      const rv = Math.round(255 * clamp(0.90 + (h - 0.5) * 0.2, 0.74, 0.99));
      rD[o] = rD[o + 1] = rD[o + 2] = rv; rD[o + 3] = 255;
    }
  }
  return {
    map: finishTex(dataCanvas(size, size, aD), true, true),
    normalMap: finishTex(dataCanvas(size, size, normalBytes(hgt, size, size, 2.6)), false, true),
    roughnessMap: finishTex(dataCanvas(size, size, rD), false, true)
  };
}
function makeRockTextures(size) {
  const n = size * size, hgt = new Float32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const r1 = pfbm(u * 6, v * 6, 4, 6, 6);
      const crack = 1 - smooth01(Math.abs(r1 - 0.5) / 0.055);
      hgt[y * size + x] = r1 * 0.75 + pfbm(u * 24, v * 24, 2, 24, 24) * 0.25 - crack * 0.22;
    }
  }
  const aD = new Uint8ClampedArray(n * 4), rD = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, o = i * 4, h = hgt[i];
      const sp = hash2(x * 7 + 3, y * 5 + 17) - 0.5;
      const val = clamp(0.52 + (h - 0.5) * 0.5 + sp * 0.2, 0.24, 0.86);
      aD[o] = Math.round(255 * val * 1.00); aD[o + 1] = Math.round(255 * val * 0.985);
      aD[o + 2] = Math.round(255 * val * 0.95); aD[o + 3] = 255;
      const rv = Math.round(255 * clamp(0.90 + (h - 0.5) * 0.18, 0.72, 0.99));
      rD[o] = rD[o + 1] = rD[o + 2] = rv; rD[o + 3] = 255;
    }
  }
  return {
    map: finishTex(dataCanvas(size, size, aD), true, true),
    normalMap: finishTex(dataCanvas(size, size, normalBytes(hgt, size, size, 5.5)), false, true),
    roughnessMap: finishTex(dataCanvas(size, size, rD), false, true)
  };
}
function makeWoodTextures(size) {
  const n = size * size, hgt = new Float32Array(n), boards = 6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const fv = (v * boards) % 1;
      const gap = smooth01(Math.min(fv, 1 - fv) / 0.055);
      const grain = pfbm(u * 3, v * 28, 3, 3, 28);
      const fine = pfbm(u * 16, v * 64, 2, 16, 64);
      hgt[y * size + x] = grain * 0.62 + fine * 0.18 + gap * 0.35;
    }
  }
  const aD = new Uint8ClampedArray(n * 4), rD = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, o = i * 4, h = hgt[i];
      const u = x / size, v = y / size;
      const bv = v * boards, bi = Math.floor(bv), fv = bv - bi;
      const gap = smooth01(Math.min(fv, 1 - fv) / 0.055);
      const bw = hash2(bi * 7 + 3, 11);
      const grain = pfbm(u * 3, v * 28, 3, 3, 28);
      let val = clamp(0.56 + grain * 0.42 + (bw - 0.5) * 0.34, 0.18, 1.0) * (0.30 + 0.70 * gap);
      aD[o] = Math.round(255 * val * 0.68); aD[o + 1] = Math.round(255 * val * 0.58);
      aD[o + 2] = Math.round(255 * val * 0.46); aD[o + 3] = 255;
      const rv = Math.round(255 * clamp(0.84 + (0.5 - gap) * 0.2 + (grain - 0.5) * 0.12, 0.6, 0.99));
      rD[o] = rD[o + 1] = rD[o + 2] = rv; rD[o + 3] = 255;
    }
  }
  return {
    map: finishTex(dataCanvas(size, size, aD), true, true),
    normalMap: finishTex(dataCanvas(size, size, normalBytes(hgt, size, size, 3.2)), false, true),
    roughnessMap: finishTex(dataCanvas(size, size, rD), false, true)
  };
}
function makeRoadTextures(size) {
  const n = size * size, hgt = new Float32Array(n), ruts = new Float32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const ru = (u - 0.30) / 0.045, rv2 = (u - 0.70) / 0.045;
      const rut = Math.exp(-ru * ru * 0.5) + Math.exp(-rv2 * rv2 * 0.5);
      ruts[y * size + x] = rut;
      hgt[y * size + x] = pfbm(u * 8, v * 8, 4, 8, 8) * 0.72 + pfbm(u * 32, v * 32, 2, 32, 32) * 0.28 - rut * 0.28;
    }
  }
  const aD = new Uint8ClampedArray(n * 4), rD = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, o = i * 4, h = hgt[i];
      const sp = hash2(x * 5 + 13, y * 3 + 29) - 0.5;
      const rut = ruts[i];
      let val = clamp(0.80 + (h - 0.5) * 0.55 + sp * 0.22, 0.35, 1.0) * (1 - rut * 0.22);
      aD[o] = Math.round(255 * val * 0.88); aD[o + 1] = Math.round(255 * val * 0.82);
      aD[o + 2] = Math.round(255 * val * 0.71); aD[o + 3] = 255;
      const rv = Math.round(255 * clamp(0.92 + (h - 0.5) * 0.14, 0.78, 0.99));
      rD[o] = rD[o + 1] = rD[o + 2] = rv; rD[o + 3] = 255;
    }
  }
  return {
    map: finishTex(dataCanvas(size, size, aD), true, true),
    normalMap: finishTex(dataCanvas(size, size, normalBytes(hgt, size, size, 4.2)), false, true),
    roughnessMap: finishTex(dataCanvas(size, size, rD), false, true)
  };
}
function makeWaterNormalTexture(size) {
  const n = size * size, hgt = new Float32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const w1 = Math.sin((u * 4 + v * 3) * Math.PI * 2) * 0.50;
      const w2 = Math.sin((u * 7 - v * 5) * Math.PI * 2 + 1.7) * 0.26;
      const w3 = Math.sin((u * 13 + v * 9) * Math.PI * 2 + 0.6) * 0.12;
      const nz = pfbm(u * 8, v * 8, 3, 8, 8) - 0.5;
      hgt[y * size + x] = w1 + w2 + w3 + nz * 0.8;
    }
  }
  return finishTex(dataCanvas(size, size, normalBytes(hgt, size, size, 1.15)), false, true);
}
function makeBarkTextures(size) {
  const n = size * size, hgt = new Float32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      hgt[y * size + x] = pfbm(u * 8, v * 2, 3, 8, 2) * 0.78 + pfbm(u * 24, v * 6, 2, 24, 6) * 0.22;
    }
  }
  const aD = new Uint8ClampedArray(n * 4), rD = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, o = i * 4, h = hgt[i];
      const val = clamp(0.62 + (h - 0.5) * 0.55, 0.25, 1.0);
      aD[o] = Math.round(255 * val * 0.74); aD[o + 1] = Math.round(255 * val * 0.64);
      aD[o + 2] = Math.round(255 * val * 0.52); aD[o + 3] = 255;
      const rv = Math.round(255 * clamp(0.9 + (h - 0.5) * 0.12, 0.78, 0.99));
      rD[o] = rD[o + 1] = rD[o + 2] = rv; rD[o + 3] = 255;
    }
  }
  return {
    map: finishTex(dataCanvas(size, size, aD), true, true),
    normalMap: finishTex(dataCanvas(size, size, normalBytes(hgt, size, size, 4.5)), false, true),
    roughnessMap: finishTex(dataCanvas(size, size, rD), false, true)
  };
}
function makeGrassCardTexture(size) {
  const c = D.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  const rng = mulberry32(4242);
  const blades = 24;
  for (let i = 0; i < blades; i++) {
    const bx = size * (0.08 + 0.84 * rng());
    const bh = size * (0.36 + 0.58 * rng());
    const lean = (rng() - 0.5) * size * 0.26;
    const w0 = size * (0.026 + 0.034 * rng());
    const tipX = clamp(bx + lean, size * 0.04, size * 0.96), tipY = size - bh;
    const dry = rng() < 0.16;
    const grad = g.createLinearGradient(0, size, 0, tipY);
    if (dry) {
      grad.addColorStop(0, 'rgba(136,128,78,1)');
      grad.addColorStop(0.55, 'rgba(172,160,96,1)');
      grad.addColorStop(1, 'rgba(206,194,130,1)');
    } else {
      grad.addColorStop(0, 'rgba(78,112,44,1)');
      grad.addColorStop(0.5, 'rgba(122,154,64,1)');
      grad.addColorStop(1, 'rgba(180,196,112,1)');
    }
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(bx - w0, size);
    g.quadraticCurveTo(bx - w0 * 0.35 + lean * 0.4, size - bh * 0.55, tipX, tipY);
    g.quadraticCurveTo(bx + w0 * 0.45 + lean * 0.4, size - bh * 0.55, bx + w0, size);
    g.closePath();
    g.fill();
  }
  return finishTex(c, true, false);
}
function leafBlob(size, seed, clusters, perCluster, leafScale) {
  const c = D.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  const rng = mulberry32(seed);
  const cx0 = size * 0.5, cy0 = size * 0.5;
  for (let cl = 0; cl < clusters; cl++) {
    const a = rng() * Math.PI * 2, rad = Math.pow(rng(), 0.55) * size * 0.31;
    const cx = cx0 + Math.cos(a) * rad, cy = cy0 + Math.sin(a) * rad * 0.92;
    for (let i = 0; i < perCluster; i++) {
      const lx = cx + (rng() - 0.5) * size * 0.14, ly = cy + (rng() - 0.5) * size * 0.14;
      const ang = rng() * Math.PI * 2;
      const lw = size * leafScale * (0.65 + 0.7 * rng()), lh = lw * (0.42 + 0.25 * rng());
      const hue = 78 + Math.floor(rng() * 42);
      const sat = 40 + Math.floor(rng() * 26);
      const lig = 26 + Math.floor(rng() * 24);
      g.save();
      g.translate(lx, ly); g.rotate(ang);
      const gr = g.createLinearGradient(-lw, 0, lw, 0);
      gr.addColorStop(0, 'hsl(' + hue + ',' + sat + '%,' + Math.max(10, lig - 8) + '%)');
      gr.addColorStop(0.55, 'hsl(' + (hue + 8) + ',' + sat + '%,' + (lig + 8) + '%)');
      gr.addColorStop(1, 'hsl(' + (hue + 16) + ',' + (sat + 6) + '%,' + (lig + 16) + '%)');
      g.fillStyle = gr;
      g.beginPath();
      g.ellipse(0, 0, lw, lh, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  }
  return c;
}
function makeLeafCardTexture(size) {
  return finishTex(leafBlob(size, 2025, 64, 8, 0.045), true, false);
}
function makeLeafNormalTexture(canvas, size) {
  const src = canvas.getContext('2d').getImageData(0, 0, size, size).data;
  const hgt = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      hgt[i] = (src[i * 4 + 3] / 255) * (0.75 + 0.25 * pfbm(x / size * 12, y / size * 12, 2, 12, 12));
    }
  }
  return finishTex(dataCanvas(size, size, normalBytes(hgt, size, size, 1.8)), false, false);
}
function makeSkyTexture(w, h) {
  const c = D.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h), d = img.data;
  const hz = [0.78, 0.78, 0.74], zen = [0.16, 0.35, 0.66];
  const ga = [0.52, 0.48, 0.40], gb = [0.22, 0.22, 0.18];
  for (let y = 0; y < h; y++) {
    const el = 1 - (y / h) * 2;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      let r, g, b;
      if (el >= 0) {
        const t = Math.pow(el, 0.42);
        r = lerp(hz[0], zen[0], t); g = lerp(hz[1], zen[1], t); b = lerp(hz[2], zen[2], t);
        if (el > 0.01) {
          const u = x / w;
          const cl = pfbm(u * 7, (1 - el) * 6, 3, 7, 6);
          const cover = smooth01((cl - 0.55) / 0.22) * smooth01((el - 0.01) / 0.10);
          const k = cover * 0.82;
          r += (0.95 - r) * k; g += (0.93 - g) * k; b += (0.88 - b) * k;
        }
      } else {
        const t = smooth01(-el / 0.3);
        r = lerp(ga[0], gb[0], t); g = lerp(ga[1], gb[1], t); b = lerp(ga[2], gb[2], t);
      }
      d[o] = Math.min(255, Math.round(r * 255)); d[o + 1] = Math.min(255, Math.round(g * 255));
      d[o + 2] = Math.min(255, Math.round(b * 255)); d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  /* 太陽（方向對齊 DirectionalLight） */
  const sunU = Math.atan2(SUN_DIR.z, SUN_DIR.x) / (Math.PI * 2) + 0.5;
  const sunV = Math.asin(clamp(SUN_DIR.y, -1, 1)) / Math.PI + 0.5;
  const sx = sunU * w, sy = (1 - sunV) * h;
  ctx.globalCompositeOperation = 'lighter';
  let gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, 76);
  gr.addColorStop(0, 'rgba(255,238,205,0.60)'); gr.addColorStop(0.2, 'rgba(255,222,170,0.32)');
  gr.addColorStop(0.5, 'rgba(255,206,150,0.12)'); gr.addColorStop(1, 'rgba(255,196,140,0)');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(sx, sy, 76, 0, Math.PI * 2); ctx.fill();
  gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, 13);
  gr.addColorStop(0, 'rgba(255,252,240,1)'); gr.addColorStop(0.55, 'rgba(255,240,205,0.92)');
  gr.addColorStop(1, 'rgba(255,228,176,0)');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(sx, sy, 13, 0, Math.PI * 2); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping;
  t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true;
  return t;
}

/* ---------- 幾何：地形／水面／道路／橋 ---------- */
function groundColor(x, z, h, slope, rdD) {
  const n1 = vnoise(x * 0.05 + 3.1, z * 0.05 - 7.2);
  const n2 = vnoise(x * 0.16 - 2.4, z * 0.16 + 5.6);
  const n3 = vnoise(x * 0.62 + 9.3, z * 0.62 + 1.8);
  let c = mix3([0.17, 0.29, 0.10], [0.32, 0.40, 0.16], clamp(n1 * 1.4 - 0.1, 0, 1));
  c = mix3(c, [0.44, 0.42, 0.24], smooth01((n2 - 0.58) / 0.3) * 0.45);
  const soil = smooth01((vnoise(x * 0.043 + 7.7, z * 0.043 - 3.3) - 0.58) / 0.16);
  c = mix3(c, [0.27, 0.22, 0.15], soil * 0.72);
  const rockK = clamp(Math.max(smooth01((slope - 0.52) / 0.5), smooth01((h - 11.5) / 6.5)), 0, 1) * 0.9;
  c = mix3(c, mix3([0.23, 0.22, 0.21], [0.37, 0.36, 0.34], n3), rockK);
  const rk = 1 - smooth01((rdD - 1.8) / (ROAD_BLEND - 1.8));
  c = mix3(c, [0.36, 0.31, 0.24], rk * 0.66 * (1 - rockK * 0.5));
  if (h < WATER_Y + 1.5) {
    const shore = clamp(1 - smooth01((h - WATER_Y) / 1.5), 0, 1);
    c = mix3(c, [0.52, 0.46, 0.35], shore * 0.82);
  }
  if (h < WATER_Y) c = mix3(c, [0.15, 0.18, 0.16], smooth01((WATER_Y - h) / 0.9) * 0.9);
  return c;
}
function buildTerrainMesh(terrainMat) {
  const nx = SEG_X + 1, nz = SEG_Z + 1, n = nx * nz;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const idx = new Uint16Array(SEG_X * SEG_Z * 6);
  const hs = new Float32Array(n), rdA = new Float32Array(n);
  const dx = TERRAIN_HX * 2 / SEG_X, dz = TERRAIN_HZ * 2 / SEG_Z;
  const out = {};
  let p = 0, u2 = 0;
  for (let j = 0; j < nz; j++) {
    const z = -TERRAIN_HZ + dz * j;
    for (let i = 0; i < nx; i++) {
      const x = -TERRAIN_HX + dx * i;
      const h = sampleTerrain(x, z, out);
      hs[j * nx + i] = h; rdA[j * nx + i] = out.rd.d;
      pos[p++] = x; pos[p++] = h; pos[p++] = z;
      uv[u2++] = x / 7.0; uv[u2++] = z / 7.0;
    }
  }
  let ii = 0;
  for (let j = 0; j < SEG_Z; j++) {
    for (let i = 0; i < SEG_X; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx[ii++] = a; idx[ii++] = c; idx[ii++] = b; idx[ii++] = b; idx[ii++] = c; idx[ii++] = d;
    }
  }
  let ci = 0;
  for (let j = 0; j < nz; j++) {
    const z = -TERRAIN_HZ + dz * j;
    const jm = Math.max(0, j - 1) * nx, jp = Math.min(nz - 1, j + 1) * nx;
    for (let i = 0; i < nx; i++) {
      const x = -TERRAIN_HX + dx * i, k = j * nx + i, h = hs[k];
      const hl = hs[j * nx + Math.max(0, i - 1)], hr = hs[j * nx + Math.min(nx - 1, i + 1)];
      const ht = hs[jm + i], hb = hs[jp + i];
      const slope = Math.hypot((hr - hl) / (2 * dx), (hb - ht) / (2 * dz));
      const gc = groundColor(x, z, h, slope, rdA[k]);
      col[ci++] = srgbToLin(gc[0]); col[ci++] = srgbToLin(gc[1]); col[ci++] = srgbToLin(gc[2]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, terrainMat);
  mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
  return mesh;
}
function buildWaterMesh(waterMat) {
  const rows = [];
  for (let z = -TERRAIN_HZ; z <= TERRAIN_HZ + 0.001; z += 2) {
    const rx = riverX(z), w = riverHalf(z);
    const findEdge = function (dir) {
      let lo = 0, hi = w * 4.2;
      for (let it = 0; it < 15; it++) {
        const mid = (lo + hi) * 0.5;
        if (terrainHeight(rx + dir * mid, z) < WATER_Y) lo = mid; else hi = mid;
      }
      return rx + dir * (lo + hi) * 0.5;
    };
    rows.push({ z: z, xL: findEdge(-1), xR: findEdge(1) });
  }
  const n = rows.length;
  const pos = new Float32Array(n * 2 * 3), nrm = new Float32Array(n * 2 * 3), uv = new Float32Array(n * 2 * 2);
  const idx = new Uint16Array((n - 1) * 6);
  let p = 0, u = 0, ii = 0;
  for (let r = 0; r < n; r++) {
    const row = rows[r];
    for (let s = 0; s < 2; s++) {
      pos[p++] = s === 0 ? row.xL : row.xR; pos[p++] = WATER_Y + 0.015; pos[p++] = row.z;
      nrm[p - 3] = 0; nrm[p - 2] = 1; nrm[p - 1] = 0;
      uv[u++] = s; uv[u++] = row.z / 4.0;
    }
    if (r > 0) {
      const a = (r - 1) * 2, b = a + 1, c = r * 2, d = c + 1;
      idx[ii++] = a; idx[ii++] = c; idx[ii++] = b; idx[ii++] = b; idx[ii++] = c; idx[ii++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, waterMat);
  mesh.renderOrder = 2; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
  return mesh;
}
function ribbonGeo(s, a, b) {
  const n = b - a + 1;
  const pos = new Float32Array(n * 2 * 3), uv = new Float32Array(n * 2 * 2), idx = new Uint16Array((n - 1) * 6);
  let p = 0, u = 0, ii = 0;
  for (let k = 0; k < n; k++) {
    const i = a + k;
    const pv = s[Math.max(a, i - 1)], nx2 = s[Math.min(b, i + 1)];
    let tx = nx2.x - pv.x, tz = nx2.z - pv.z, tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const nxv = -tz, nzv = tx;
    for (let side = 0; side < 2; side++) {
      const sg = side === 0 ? -1 : 1;
      const px = s[i].x + nxv * sg * ROAD_HALF, pz = s[i].z + nzv * sg * ROAD_HALF;
      pos[p++] = px; pos[p++] = terrainHeight(px, pz) + 0.05; pos[p++] = pz;
      uv[u++] = side; uv[u++] = s[i].len / 3.4;
    }
    if (k > 0) {
      const pa = (k - 1) * 2, pb = pa + 1, ca = k * 2, cb = ca + 1;
      idx[ii++] = pa; idx[ii++] = pb; idx[ii++] = ca; idx[ii++] = pb; idx[ii++] = cb; idx[ii++] = ca;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}
function buildRoadMesh(roadMat) {
  const s = ROAD.samples, geos = [];
  let start = -1;
  for (let i = 0; i <= s.length; i++) {
    const ok = i < s.length && !s[i].bridge;
    if (ok) { if (start < 0) start = i; }
    else if (start >= 0) {
      if (i - 1 > start) geos.push(ribbonGeo(s, start, i - 1));
      start = -1;
    }
  }
  const merged = mergeGeometries(geos, false);
  merged.computeBoundingSphere();
  const mesh = new THREE.Mesh(merged, roadMat);
  mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
  return mesh;
}
function buildBridge(woodMat, metalMat) {
  const s = ROAD.samples, a = ROAD.bridge.a, b = ROAD.bridge.b;
  const pA = s[a], pB = s[b];
  const dx = pB.x - pA.x, dz = pB.z - pA.z, dy = pB.y - pA.y;
  const L = Math.hypot(dx, dz) || 1;
  const yaw = Math.atan2(-dz, dx), tilt = Math.atan2(dy, L);
  const group = new THREE.Group();
  group.position.set((pA.x + pB.x) * 0.5, (pA.y + pB.y) * 0.5, (pA.z + pB.z) * 0.5);
  group.rotation.order = 'YXZ';
  group.rotation.set(0, yaw, tilt);
  const wood = [], metal = [];
  const deckLen = L + 2.2, deckW = ROAD_HALF * 2 + 0.7;
  const addBox = function (arr, w, h, d, x, y, z) {
    const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); arr.push(g);
  };
  const deck = new THREE.BoxGeometry(deckLen, 0.24, deckW);
  deck.translate(0, -0.06, 0); wood.push(deck);
  for (const sg of [-1, 1]) {
    addBox(wood, deckLen, 0.34, 0.24, 0, -0.34, sg * (deckW * 0.5 - 0.32));
  }
  const nPost = Math.max(2, Math.floor(deckLen / 2.7));
  for (const sg of [-1, 1]) {
    for (let i = 0; i <= nPost; i++) {
      const px = -deckLen * 0.5 + 0.35 + (deckLen - 0.7) * i / nPost;
      addBox(wood, 0.2, 1.18, 0.2, px, 0.68, sg * (deckW * 0.5 - 0.1));
    }
    addBox(wood, deckLen, 0.17, 0.17, 0, 1.25, sg * (deckW * 0.5 - 0.1));
    addBox(wood, deckLen, 0.13, 0.12, 0, 0.79, sg * (deckW * 0.5 - 0.1));
  }
  for (const se of [-1, 1]) {
    addBox(wood, 0.9, 0.7, deckW + 0.5, se * (deckLen * 0.5 - 0.5), -0.42, 0);
  }
  const woodMesh = new THREE.Mesh(mergeGeometries(wood, false), woodMat);
  woodMesh.castShadow = true; woodMesh.receiveShadow = true; group.add(woodMesh);

  for (const se of [-1, 1]) {
    for (const sg of [-1, 1]) {
      addBox(metal, 0.42, 0.52, 0.3, se * (deckLen * 0.5 - 0.62), 0.3, sg * (deckW * 0.5 + 0.06));
      addBox(metal, 0.3, 0.42, 0.28, 0, 1.02, sg * (deckW * 0.5 - 0.1));
      for (let k = 0; k < 2; k++) {
        const bolt = new THREE.CylinderGeometry(0.055, 0.055, 0.1, 8);
        bolt.rotateX(Math.PI / 2);
        bolt.translate(se * (deckLen * 0.5 - 0.62), 0.12 + k * 0.24, sg * (deckW * 0.5 + 0.22));
        metal.push(bolt);
      }
    }
  }
  const metalMesh = new THREE.Mesh(mergeGeometries(metal, false), metalMat);
  metalMesh.castShadow = true; metalMesh.receiveShadow = true; group.add(metalMesh);
  return group;
}

/* ---------- 幾何：草／灌木／岩石／樹 ---------- */
function makeCrossCardGeo() {
  const w = 0.5;
  const pos = new Float32Array([
    -w, 0, 0, w, 0, 0, w, 1, 0, -w, 1, 0,
    0, 0, -w, 0, 0, w, 0, 1, w, 0, 1, -w
  ]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
  const nrm = new Float32Array([
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]), 1));
  return g;
}
function makeFoliageQuadGeo() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0
  ]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0
  ]), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  return g;
}
function makeRockGeo() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = vnoise(x * 1.7 + 13.1, z * 1.7 - 5.3) * 0.5 +
      vnoise(y * 2.3 + 4.7, x * 2.3 + 9.1) * 0.32 +
      vnoise(z * 2.9 - 2.2, y * 2.9 + 6.4) * 0.22;
    const s = 0.74 + n * 0.52;
    p.setXYZ(i, x * s, y * s * (0.82 + 0.26 * vnoise(x * 1.1 + 2.4, z * 1.1 - 7.3)), z * s);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
function makeTrunkGeo() {
  const g = new THREE.CylinderGeometry(0.3, 0.45, 1, 6, 1, true);
  g.translate(0, 0.5, 0);
  return g;
}

/* ---------- 植被密度與削減 ---------- */
function grassAccept(px, pz, sm, h) {
  if (h < WATER_Y + 0.4) return 0;
  if (sm.ri.d < sm.ri.w + 1.0) return 0;
  if (sm.rd.d < 2.5) return 0;
  const slope = terrainSlope(px, pz);
  if (slope > 0.9) return 0;
  const cl = vnoise(px * 0.085 + 1.3, pz * 0.085 - 4.1);
  const clump = 0.28 + 0.72 * smooth01((cl - 0.30) / 0.38);
  const rock = clamp(smooth01((slope - 0.5) / 0.45) * 0.85 + smooth01((h - 11.5) / 6) * 0.7, 0, 1);
  return clamp(1 - rock, 0.04, 1) * clump;
}
function fillGrassLayer(mesh, cx, cz, rMin, rMax, cell, density, scaleBase) {
  const cap = mesh.instanceMatrix.count;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3();
  const sv = new THREE.Vector3(), ev = new THREE.Euler(), col = new THREE.Color();
  const i0 = Math.floor((cx - rMax) / cell), i1 = Math.ceil((cx + rMax) / cell);
  const j0 = Math.floor((cz - rMax) / cell), j1 = Math.ceil((cz + rMax) / cell);
  let cnt = 0;
  for (let j = j0; j <= j1 && cnt < cap; j++) {
    for (let i = i0; i <= i1 && cnt < cap; i++) {
      const h1 = hash2(i * 2 + 11, j * 3 + 7), h2 = hash2(i * 5 - 3, j * 7 + 1), h3 = hash2(i * 11 + 5, j * 2 - 9);
      const px = (i + 0.12 + 0.76 * h1) * cell, pz = (j + 0.12 + 0.76 * h2) * cell;
      const d = Math.hypot(px - cx, pz - cz);
      if (d < rMin || d > rMax) continue;
      const sm = {};
      const h = sampleTerrain(px, pz, sm);
      const w = grassAccept(px, pz, sm, h);
      if (w <= 0.02) continue;
      if (hash2(i * 13 + 7, j * 17 + 3) > w * density) continue;
      const s = scaleBase * (0.72 + 0.6 * h3) * (1 + (d / rMax) * 0.3);
      pv.set(px, h - 0.04, pz);
      ev.set(0, h1 * Math.PI * 2, 0); q.setFromEuler(ev);
      sv.set(s * (0.95 + 0.5 * h2), s * (0.85 + 0.45 * h3), s);
      m4.compose(pv, q, sv);
      mesh.setMatrixAt(cnt, m4);
      const tint = 0.82 + 0.26 * h3;
      col.setRGB(tint * (0.88 + 0.14 * h1), tint, tint * (0.78 + 0.14 * h2));
      mesh.setColorAt(cnt, col);
      cnt++;
    }
  }
  mesh.count = cnt;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return cnt;
}
function buildGrass(cx, cz, densityScale) {
  const nN = fillGrassLayer(state.grassNear, cx, cz, 0, 28, 0.75, 0.95 * densityScale, 0.78);
  const nF = fillGrassLayer(state.grassFar, cx, cz, 28, 92, 2.05, 0.85 * densityScale, 1.55);
  state.stats.grassNear = nN; state.stats.grassFar = nF;
  state.grassCenter.x = cx; state.grassCenter.z = cz; state.lastGrassRebuild = performance.now();
}
function buildRocks() {
  const rng = mulberry32(77001);
  const mesh = state.rocks, cap = mesh.instanceMatrix.count;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3();
  const sv = new THREE.Vector3(), ev = new THREE.Euler(), col = new THREE.Color();
  let cnt = 0;
  for (let t = 0; t < 7000 && cnt < cap; t++) {
    const x = (rng() * 2 - 1) * (TERRAIN_HX - 3), z = (rng() * 2 - 1) * (TERRAIN_HZ - 3);
    const sm = {}; const h = sampleTerrain(x, z, sm);
    if (sm.ri.d < sm.ri.w * 0.6) continue;
    if (sm.rd.d < 3.4) continue;
    const slope = terrainSlope(x, z);
    const bank = sm.ri.d < sm.ri.w * 3.6 ? 1 : 0;
    const high = smooth01((h - 9.5) / 5);
    const steep = smooth01((slope - 0.55) / 0.5);
    if (rng() > 0.015 + bank * 0.5 + high * 0.35 + steep * 0.55) continue;
    const s = 0.32 + Math.pow(rng(), 2.4) * 1.5 + bank * 0.18;
    const sy = s * (0.55 + 0.5 * rng());
    pv.set(x, h + sy * 0.2, z);
    ev.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.5); q.setFromEuler(ev);
    sv.set(s * (0.8 + 0.5 * rng()), sy, s * (0.8 + 0.5 * rng()));
    m4.compose(pv, q, sv); mesh.setMatrixAt(cnt, m4);
    const tint = 0.72 + 0.3 * rng();
    col.setRGB(tint, tint * (0.96 + 0.04 * rng()), tint * (0.9 + 0.07 * rng()));
    mesh.setColorAt(cnt, col);
    cnt++;
  }
  mesh.count = cnt; mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  state.stats.rocks = cnt;
}
function buildBushes() {
  const rng = mulberry32(27182);
  const mesh = state.bushes, cap = mesh.instanceMatrix.count;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3();
  const sv = new THREE.Vector3(), ev = new THREE.Euler(), col = new THREE.Color();
  let cnt = 0;
  for (let t = 0; t < 5200 && cnt < cap; t++) {
    const x = 10 + (rng() * 2 - 1) * 86, z = 6 + (rng() * 2 - 1) * 78;
    if (x < -TERRAIN_HX + 4 || x > TERRAIN_HX - 4 || z < -TERRAIN_HZ + 4 || z > TERRAIN_HZ - 4) continue;
    const sm = {}; const h = sampleTerrain(x, z, sm);
    if (h < WATER_Y + 0.7 || h > 14) continue;
    if (sm.ri.d < sm.ri.w + 1.6) continue;
    if (sm.rd.d < 3.6) continue;
    const slope = terrainSlope(x, z);
    if (slope > 0.9) continue;
    const forest = vnoise(x * 0.022 + 5.5, z * 0.022 - 8.2);
    if (rng() > (forest > 0.46 ? 0.5 : 0.05) + (sm.ri.d < sm.ri.w * 5 ? 0.05 : 0)) continue;
    const s = 0.55 + rng() * 1.0;
    pv.set(x, h - 0.06, z);
    ev.set(0, rng() * Math.PI * 2, 0); q.setFromEuler(ev);
    sv.set(1.7 * s, 1.0 * s, 1.7 * s);
    m4.compose(pv, q, sv); mesh.setMatrixAt(cnt, m4);
    const g2 = 0.74 + 0.3 * rng();
    col.setRGB(g2 * 0.9, g2, g2 * 0.78);
    mesh.setColorAt(cnt, col);
    cnt++;
  }
  mesh.count = cnt; mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  state.stats.bushes = cnt;
}
function buildTrees() {
  const rng = mulberry32(31415);
  const tm = state.trunks, cm = state.canopy;
  const capT = tm.instanceMatrix.count, capC = cm.instanceMatrix.count;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3();
  const sv = new THREE.Vector3(), ev = new THREE.Euler(), col = new THREE.Color();
  let tN = 0, cN = 0;
  for (let t = 0; t < 6000 && tN < capT && cN + 3 <= capC; t++) {
    const x = 10 + (rng() * 2 - 1) * 92, z = 6 + (rng() * 2 - 1) * 84;
    if (x < -TERRAIN_HX + 4 || x > TERRAIN_HX - 4 || z < -TERRAIN_HZ + 4 || z > TERRAIN_HZ - 4) continue;
    const sm = {}; const h = sampleTerrain(x, z, sm);
    if (h < WATER_Y + 1.1 || h > 14.5) continue;
    if (sm.ri.d < sm.ri.w * 3.0) continue;
    if (sm.rd.d < 6.5) continue;
    const slope = terrainSlope(x, z);
    if (slope > 0.78) continue;
    const forest = vnoise(x * 0.022 + 5.5, z * 0.022 - 8.2) + vnoise(x * 0.065 - 2.1, z * 0.065 + 4.3) * 0.22;
    const p = smooth01((forest - 0.56) / 0.22) * 0.95 + (sm.ri.d < sm.ri.w * 6.0 ? 0.05 : 0);
    if (rng() > p) continue;
    const s = 0.72 + rng() * 0.95;
    const trunkH = (2.2 + rng() * 1.4) * s;
    ev.set(0, rng() * Math.PI * 2, 0); q.setFromEuler(ev);
    pv.set(x, h - 0.08, z); sv.set(0.55 * s, trunkH, 0.55 * s);
    m4.compose(pv, q, sv); tm.setMatrixAt(tN, m4);
    const tr = 0.72 + 0.26 * rng();
    col.setRGB(tr, tr * 0.94, tr * 0.86); tm.setColorAt(tN, col); tN++;
    const canH = (2.0 + rng() * 1.0) * s;
    const cy = h + trunkH * 0.9 + canH * 0.16;
    const baseRot = rng() * Math.PI;
    for (let k = 0; k < 3; k++) {
      ev.set((rng() - 0.5) * 0.22, baseRot + k * Math.PI / 3, (rng() - 0.5) * 0.22); q.setFromEuler(ev);
      pv.set(x + (rng() - 0.5) * 0.5 * s, cy, z + (rng() - 0.5) * 0.5 * s);
      sv.set(canH * (1.15 + 0.25 * rng()), canH, canH);
      m4.compose(pv, q, sv); cm.setMatrixAt(cN, m4);
      const g2 = 0.84 + 0.22 * rng();
      col.setRGB(g2 * (0.9 + 0.12 * rng()), g2, g2 * (0.78 + 0.12 * rng()));
      cm.setColorAt(cN, col); cN++;
    }
  }
  tm.count = tN; cm.count = cN;
  tm.instanceMatrix.needsUpdate = true; cm.instanceMatrix.needsUpdate = true;
  if (tm.instanceColor) tm.instanceColor.needsUpdate = true;
  if (cm.instanceColor) cm.instanceColor.needsUpdate = true;
  state.stats.trees = tN; state.stats.canopy = cN;
}
function makeInstanced(geo, mat, cap, cast, receive, alphaTex) {
  const m = new THREE.InstancedMesh(geo, mat, cap);
  m.count = 0; m.frustumCulled = false;
  m.castShadow = !!cast; m.receiveShadow = !!receive;
  if (alphaTex) m.customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking, map: alphaTex, alphaTest: 0.45
  });
  return m;
}

/* ---------- 材質清單／貼圖清單／資產授權清單 ---------- */
const MAT_LIST = [
  { id: 'terrain', type: 'MeshStandardMaterial（PBR Metallic-Roughness）', maps: 'albedo 512²＋normal 512²＋roughness 512²', metal: '0.0', rough: 'roughnessMap 0.55–0.99', uv: '世界座標 ÷ 7，RepeatWrapping，vertex color 混合草／土／岩／沙／河床', source: '本頁程序化生成（原創）' },
  { id: 'rock', type: 'MeshStandardMaterial（PBR）', maps: 'albedo 256²＋normal 256²＋roughness 256²', metal: '0.0', rough: 'roughnessMap 0.72–0.99', uv: '球面 UV，RepeatWrapping，instanceColor 明暗變化', source: '本頁程序化生成（原創）' },
  { id: 'road', type: 'MeshStandardMaterial（PBR）', maps: 'albedo 256²＋normal 256²＋roughness 256²', metal: '0.0', rough: 'roughnessMap 0.78–0.99', uv: 'U 跨路寬、V＝路徑長 ÷ 3.4，RepeatWrapping', source: '本頁程序化生成（原創）' },
  { id: 'water', type: 'MeshStandardMaterial（PBR，transparent）', maps: 'normal 256²（漣漪，repeat 3×1）', metal: '0.0', rough: '0.09（env reflection）', uv: 'U 跨河寬、V＝z ÷ 4，opacity 0.86、depthWrite false', source: '本頁程序化生成（原創）' },
  { id: 'wood', type: 'MeshStandardMaterial（PBR）', maps: 'albedo 512²＋normal 512²＋roughness 512²', metal: '0.0', rough: 'roughnessMap 0.6–0.99', uv: 'Box UV，RepeatWrapping（木板 6 條），無接縫平鋪', source: '本頁程序化生成（原創）' },
  { id: 'metal', type: 'MeshStandardMaterial（PBR，metallic）', maps: '無貼圖（欄位支援 map／normalMap）', metal: '0.88', rough: '0.38', uv: '—', source: '本頁程序化生成（橋樑鐵件；展示 Metallic 通道）' },
  { id: 'bark', type: 'MeshStandardMaterial（PBR）', maps: 'albedo 128²＋normal 128²＋roughness 128²', metal: '0.0', rough: 'roughnessMap 0.78–0.99', uv: 'Cylinder UV，RepeatWrapping', source: '本頁程序化生成（原創）' },
  { id: 'grass', type: 'MeshStandardMaterial（alphaTest 0.42，DoubleSide）', maps: '草葉卡 256²（alpha）', metal: '0.0', rough: '0.92', uv: '卡片 UV，風擺頂點著色器 onBeforeCompile', source: '本頁程序化生成（原創）' },
  { id: 'foliage', type: 'MeshStandardMaterial（alphaTest 0.45，DoubleSide）', maps: '葉叢卡 512²＋normal 512²（由 alpha 推導）', metal: '0.0', rough: '0.86', uv: '卡片 UV，風擺＋雙面同法線', source: '本頁程序化生成（原創）' },
  { id: 'sky', type: 'equirect 背景＋PMREM 環境（scene.environment）', maps: 'sky 1024×512 sRGB（程序化雲／太陽）', metal: '—', rough: '—', uv: 'equirect，u 可平鋪', source: '本頁程序化生成（原創）' }
];
const TEX_LIST = [
  { id: 'terrain-detail', res: '512×512 ×3', cs: 'albedo sRGB／normal、roughness linear', use: '地形細節（可無接縫平鋪）' },
  { id: 'rock', res: '256×256 ×3', cs: 'albedo sRGB／normal、roughness linear', use: '岩石' },
  { id: 'road', res: '256×256 ×3', cs: 'albedo sRGB／normal、roughness linear', use: '道路（車轍）' },
  { id: 'water-normal', res: '256×256', cs: 'normal linear', use: '水面漣漪（可平鋪）' },
  { id: 'wood', res: '512×512 ×3', cs: 'albedo sRGB／normal、roughness linear', use: '木橋' },
  { id: 'bark', res: '128×128 ×3', cs: 'albedo sRGB／normal、roughness linear', use: '樹幹' },
  { id: 'grass-card', res: '256×256', cs: 'albedo sRGB（alpha）', use: '草地卡（17 葉片）' },
  { id: 'leaf-card', res: '512×512', cs: 'albedo sRGB（alpha）', use: '樹冠／灌木葉叢卡' },
  { id: 'leaf-normal', res: '512×512', cs: 'normal linear', use: '葉叢卡 normal（由 alpha 推導）' },
  { id: 'sky', res: '1024×512', cs: 'sRGB equirect', use: '天空背景＋PMREM 環境光' }
];
const ASSET_LIST = [
  { name: '程序化地形網格 128×118', license: '本專案原創（程式生成，無外部資產）', source: 'E4_2_環境場景.js buildTerrainMesh()' },
  { name: '程序化水面／道路／木橋', license: '本專案原創', source: 'buildWaterMesh()／buildRoadMesh()／buildBridge()' },
  { name: '程序化草卡／葉叢卡／岩石／樹', license: '本專案原創', source: 'CanvasTexture＋InstancedMesh' },
  { name: 'E4-1 正式 GLB（本頁未載入）', license: 'CesiumMan CC-BY-4.0；CesiumMilkTruck CC-BY-4.0；Fox CC0-1.0／CC-BY-4.0', source: 'Khronos glTF-Sample-Assets，見 E4_assets/manifest.json' }
];

/* ---------- 相機 ---------- */
function updateCamera(dt) {
  const c = state.cam;
  c.target[0] = clamp(c.target[0], -TERRAIN_HX + 8, TERRAIN_HX - 8);
  c.target[2] = clamp(c.target[2], -TERRAIN_HZ + 8, TERRAIN_HZ - 8);
  c.pitch = clamp(c.pitch, 0.05, 1.45);
  c.dist = clamp(c.dist, 7, 135);
  const k = Math.min(1, dt * 4.5);
  c.target[1] += (state.targetY - c.target[1]) * k;
  const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  let ex = c.target[0] + c.dist * cp * Math.sin(c.yaw);
  let ey = c.target[1] + c.dist * sp;
  let ez = c.target[2] + c.dist * cp * Math.cos(c.yaw);
  const gh = terrainHeight(ex, ez) + 0.35;
  if (ey < gh) ey = gh;
  c.eye = [ex, ey, ez];
  return c.eye;
}
function panTarget(dxPx, dyPx) {
  const c = state.cam;
  const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
  const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
  const scale = 2 * c.dist * Math.tan(THREE.MathUtils.degToRad(50 * 0.5)) / Math.max(1, W.innerHeight);
  c.target[0] += (-rx * dxPx + fx * dyPx) * scale;
  c.target[2] += (-rz * dxPx + fz * dyPx) * scale;
  c.target[0] = clamp(c.target[0], -TERRAIN_HX + 8, TERRAIN_HX - 8);
  c.target[2] = clamp(c.target[2], -TERRAIN_HZ + 8, TERRAIN_HZ - 8);
  state.targetY = terrainHeight(c.target[0], c.target[2]) + 0.9;
}
function targetYForView(name, tx, tz) {
  if (name === 'bank') return WATER_Y + 0.05;
  if (name === 'bridge') { const rd = roadInfo(tx, tz); return rd.y + 0.4; }
  if (name === 'ridge') return terrainHeight(tx, tz) + 1.2;
  if (name === 'def') { const rd = roadInfo(tx, tz); return rd.y + 0.8; }
  return terrainHeight(tx, tz) + 1.0;
}
function setView(name) {
  const c = state.cam, nm = state.viewName[name] || state.viewName.def;
  state.view = state.viewName[name] ? name : 'def';
  if (state.view === 'bank') { c.target[0] = 18; c.target[2] = 22; c.yaw = 0.92; c.pitch = 0.10; c.dist = 13; }
  else if (state.view === 'bridge') { c.target[0] = 20; c.target[2] = 20; c.yaw = 0.42; c.pitch = 0.16; c.dist = 24; }
  else if (state.view === 'ridge') { c.target[0] = -50; c.target[2] = -40; c.yaw = 0.5; c.pitch = 0.26; c.dist = 34; }
  else if (state.view === 'over') { c.target[0] = 12; c.target[2] = 10; c.yaw = 0.65; c.pitch = 0.58; c.dist = 84; }
  else { c.target[0] = 20; c.target[2] = 20; c.yaw = 0.62; c.pitch = 0.24; c.dist = 46; }
  state.targetY = targetYForView(state.view, c.target[0], c.target[2]);
  c.target[1] = state.targetY;
  state.autoRotate = false;
  if (state.ui && state.ui.bAuto) state.ui.bAuto.textContent = '自動環繞：關';
  if (state.ready) buildGrass(c.target[0], c.target[2], state.densityScale || 0.8);
  state.viewLabel = nm;
}

/* ---------- HUD ---------- */
function listHtml() {
  let h = '<h3>材質清單（PBR）</h3><table><tr><th>ID</th><th>材質</th><th>貼圖</th><th>Metalness／Roughness</th><th>UV／來源</th></tr>';
  MAT_LIST.forEach(function (m) {
    h += '<tr><td>' + m.id + '</td><td>' + m.type + '</td><td>' + m.maps + '</td><td>' + m.metal + '／' + m.rough + '</td><td>' + m.uv + '；' + m.source + '</td></tr>';
  });
  h += '</table><h3>貼圖清單（全部為本頁程序化 CanvasTexture）</h3><table><tr><th>ID</th><th>尺寸</th><th>色彩空間</th><th>用途</th></tr>';
  TEX_LIST.forEach(function (t) { h += '<tr><td>' + t.id + '</td><td>' + t.res + '</td><td>' + t.cs + '</td><td>' + t.use + '</td></tr>'; });
  h += '</table><h3>資產與授權清單</h3><table><tr><th>資產</th><th>授權</th><th>來源</th></tr>';
  ASSET_LIST.forEach(function (a) { h += '<tr><td>' + a.name + '</td><td>' + a.license + '</td><td>' + a.source + '</td></tr>'; });
  h += '</table><h3>注意</h3><div>本頁沒有載入任何未授權外部 3D 資產；所有貼圖／幾何皆由程式生成，屬本專案原創。E4-1 的三個 glTF 範例模型只在 E4-1 驗證頁使用。</div>';
  return h;
}
function updateHud(force) {
  const now = performance.now();
  if (!force && now - state.lastHudT < 250) return;
  state.lastHudT = now;
  const el = state.ui && state.ui.hud; if (!el) return;
  const r = state.render;
  const heap = (performance && performance.memory) ?
    (performance.memory.usedJSHeapSize / 1048576).toFixed(1) + ' MB' : 'n/a（WebKit 無 performance.memory）';
  const lines = [
    '<b>E4-2 寫實環境展示</b> ' + (state.ready ? '<span class="ok">就緒</span>' : '<span class="warn">載入中…</span>'),
    '視角：' + (state.viewLabel || '—') + '｜畫質：' + state.qualityName[state.quality] + '｜自動環繞：' + (state.autoRotate ? '開' : '關') + '｜載入 ' + Math.round(state.loadMs) + ' ms',
    'FPS ' + (state.fps ? state.fps.toFixed(1) : '--') + '（frame ' + (state.frameMs ? state.frameMs.toFixed(1) : '--') + ' ms）· draw ' + r.calls + ' · tri ' + r.triangles,
    'mesh ' + r.geometries + ' · tex ' + r.textures + ' · prog ' + r.programs + ' · DPR ' + (state.ui.dpr ? '?' : '') + (state.dprShown || '—'),
    '植被：草 ' + (state.stats.grassNear + state.stats.grassFar) + '（近 ' + state.stats.grassNear + '／遠 ' + state.stats.grassFar + '）· 灌木 ' + state.stats.bushes + ' · 樹 ' + state.stats.trees + '（葉卡 ' + state.stats.canopy + '）· 岩石 ' + state.stats.rocks,
    '相機：dist ' + state.cam.dist.toFixed(1) + ' · target (' + state.cam.target[0].toFixed(1) + ', ' + state.cam.target[2].toFixed(1) + ') · yaw ' + state.cam.yaw.toFixed(2) + ' · pitch ' + state.cam.pitch.toFixed(2),
    'JS heap：' + heap
  ];
  if (state.errors.length) lines.push('<span class="bad">errors=' + state.errors.length + '：' + state.errors[0].slice(0, 180) + '</span>');
  el.innerHTML = lines.join('<br>');
}

/* ---------- 主程式 ---------- */
async function main() {
  const t0 = performance.now();
  const box = D.getElementById('cvbox');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(W.devicePixelRatio || 1, 1.5));
  renderer.setSize(W.innerWidth, W.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  box.appendChild(renderer.domElement);
  maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy() || 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, W.innerWidth / Math.max(1, W.innerHeight), 0.15, 520);
  state.cam.vw = W.innerWidth; state.cam.vh = W.innerHeight;

  ROAD = buildRoad();

  /* 天空／環境光（程序化 equirect → PMREM） */
  const skyTex = makeSkyTexture(1024, 512);
  scene.background = skyTex;
  try {
    const pm = new THREE.PMREMGenerator(renderer);
    const envRT = pm.fromEquirectangular(skyTex);
    scene.environment = envRT.texture;
    pm.dispose();
  } catch (e) { pushErr('PMREM: ' + e); }
  const fogLin = linRGB(0.80, 0.78, 0.71);
  scene.fog = new THREE.Fog(new THREE.Color().setRGB(fogLin[0], fogLin[1], fogLin[2]), 60, 145);

  /* 燈光 */
  const hemi = new THREE.HemisphereLight(0xb8d0ff, 0x4a3c2a, 1.7);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe9c8, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -55; sun.shadow.camera.right = 55;
  sun.shadow.camera.top = 55; sun.shadow.camera.bottom = -55;
  sun.shadow.camera.near = 18; sun.shadow.camera.far = 205;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.035;
  scene.add(sun); scene.add(sun.target);

  /* 程序化貼圖 */
  const texT = makeTerrainTextures(512);
  const texRock = makeRockTextures(256);
  const texRoad = makeRoadTextures(256);
  const texWood = makeWoodTextures(512);
  const texBark = makeBarkTextures(128);
  const texWaterN = makeWaterNormalTexture(256);
  texWaterN.repeat.set(3, 1);
  const grassTex = makeGrassCardTexture(256);
  const leafCanvas = leafBlob(512, 2025, 64, 8, 0.045);
  const leafTex = finishTex(leafCanvas, true, false);
  const leafNrm = makeLeafNormalTexture(leafCanvas, 512);

  /* PBR 材質 */
  const terrainMat = new THREE.MeshStandardMaterial({
    map: texT.map, normalMap: texT.normalMap, normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: texT.roughnessMap, roughness: 1.0, metalness: 0.0,
    vertexColors: true, envMapIntensity: 0.5
  });
  const rockMat = new THREE.MeshStandardMaterial({
    map: texRock.map, normalMap: texRock.normalMap, normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: texRock.roughnessMap, roughness: 1.0, metalness: 0.0, envMapIntensity: 0.75
  });
  const roadMat = new THREE.MeshStandardMaterial({
    map: texRoad.map, normalMap: texRoad.normalMap, normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: texRoad.roughnessMap, roughness: 1.0, metalness: 0.0, envMapIntensity: 0.7
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: texWood.map, normalMap: texWood.normalMap, normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: texWood.roughnessMap, roughness: 1.0, metalness: 0.0, envMapIntensity: 0.65
  });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x6b6f75, metalness: 0.88, roughness: 0.38, envMapIntensity: 1.35 });
  const barkMat = new THREE.MeshStandardMaterial({
    map: texBark.map, normalMap: texBark.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: texBark.roughnessMap, roughness: 1.0, metalness: 0.0, envMapIntensity: 0.6
  });
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x1d3a44, roughness: 0.22, metalness: 0.0,
    normalMap: texWaterN, normalScale: new THREE.Vector2(0.12, 0.12),
    transparent: true, opacity: 0.88, depthWrite: false, envMapIntensity: 1.0, side: THREE.DoubleSide
  });
  const grassMat = new THREE.MeshStandardMaterial({
    map: grassTex, alphaTest: 0.42, side: THREE.DoubleSide,
    roughness: 0.92, metalness: 0.0, envMapIntensity: 0.55
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    map: leafTex, normalMap: leafNrm, normalScale: new THREE.Vector2(0.6, 0.6),
    alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.86, metalness: 0.0, envMapIntensity: 0.6
  });

  /* 風擺＋雙面同法線（葉片） */
  const windU = { value: 0 };
  function addWind(mat, amp, freq) {
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uWindT = windU;
      shader.vertexShader = 'uniform float uWindT;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        '#ifdef USE_INSTANCING',
        'vec4 e42wp = instanceMatrix * vec4(transformed, 1.0);',
        'float e42sw = sin(uWindT * ' + freq.toFixed(2) + ' + e42wp.x * 0.37 + e42wp.z * 0.29) * ' + amp.toFixed(3) + ' * transformed.y * transformed.y;',
        'transformed.x += e42sw;',
        'transformed.z += e42sw * 0.6;',
        '#endif'
      ].join('\n'));
      shader.fragmentShader = shader.fragmentShader.replace('normal *= faceDirection;', '/* E4-2：葉片雙面同法線 */');
    };
    mat.customProgramCacheKey = function () { return 'e42foliage-' + amp + '-' + freq; };
  }
  addWind(grassMat, 0.16, 1.7);
  addWind(foliageMat, 0.055, 0.9);

  /* 場景幾何 */
  const terrain = buildTerrainMesh(terrainMat); scene.add(terrain);
  const water = buildWaterMesh(waterMat); scene.add(water);
  const road = buildRoadMesh(roadMat); scene.add(road);
  const bridge = buildBridge(woodMat, metalMat); scene.add(bridge);
  /* 遠景底板（避免地形邊緣見底） */
  const farGround = new THREE.Mesh(new THREE.CircleGeometry(520, 48),
    new THREE.MeshStandardMaterial({ color: 0x27301f, roughness: 1.0, metalness: 0.0, envMapIntensity: 0.5 }));
  farGround.rotation.x = -Math.PI / 2; farGround.position.y = -3.4; scene.add(farGround);

  /* 植被／岩石 instanced */
  const crossGeo = makeCrossCardGeo();
  const quadGeo = makeFoliageQuadGeo();
  const rockGeo = makeRockGeo();
  const trunkGeo = makeTrunkGeo();
  state.grassNear = makeInstanced(crossGeo, grassMat, 4200, false, true, null); scene.add(state.grassNear);
  state.grassFar = makeInstanced(crossGeo, grassMat, 3200, false, true, null); scene.add(state.grassFar);
  state.bushes = makeInstanced(crossGeo, foliageMat, 260, true, true, leafTex); scene.add(state.bushes);
  state.trunks = makeInstanced(trunkGeo, barkMat, 64, true, true, null); scene.add(state.trunks);
  state.canopy = makeInstanced(quadGeo, foliageMat, 192, true, true, leafTex); scene.add(state.canopy);
  state.rocks = makeInstanced(rockGeo, rockMat, 160, true, true, null); scene.add(state.rocks);

  state.densityScale = 0.8;
  buildGrass(20, 20, state.densityScale);
  buildRocks();
  buildBushes();
  buildTrees();

  /* 相機初始 */
  setView('default');
  state.autoRotate = true;
  state.targetY = targetYForView('default', 20, 20);
  state.cam.target[1] = state.targetY;
  state.viewLabel = '預設視角';

  /* HUD／按鈕 */
  state.ui = {
    hud: D.getElementById('hud'), list: D.getElementById('list'),
    bDef: D.getElementById('bDef'), bBank: D.getElementById('bBank'), bBridge: D.getElementById('bBridge'),
    bRidge: D.getElementById('bRidge'), bOver: D.getElementById('bOver'),
    bAuto: D.getElementById('bAuto'), bQual: D.getElementById('bQual'), bList: D.getElementById('bList')
  };
  state.ui.bDef.onclick = function () { setView('def'); updateHud(true); };
  state.ui.bBank.onclick = function () { setView('bank'); updateHud(true); };
  state.ui.bBridge.onclick = function () { setView('bridge'); updateHud(true); };
  state.ui.bRidge.onclick = function () { setView('ridge'); updateHud(true); };
  state.ui.bOver.onclick = function () { setView('over'); updateHud(true); };
  state.ui.bAuto.onclick = function () {
    state.autoRotate = !state.autoRotate;
    state.ui.bAuto.textContent = '自動環繞：' + (state.autoRotate ? '開' : '關');
    updateHud(true);
  };
  state.ui.bQual.onclick = function () {
    const order = ['low', 'balanced', 'high'];
    setQuality(order[(order.indexOf(state.quality) + 1) % order.length]);
  };
  state.ui.bList.onclick = function () {
    state.listOpen = !state.listOpen;
    state.ui.list.style.display = state.listOpen ? 'block' : 'none';
  };
  state.ui.list.innerHTML = listHtml();

  function setQuality(q) {
    state.quality = q;
    const dprMax = q === 'low' ? 1.0 : (q === 'high' ? 2.0 : 1.5);
    const dpr = Math.min(W.devicePixelRatio || 1, dprMax);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W.innerWidth, W.innerHeight, false);
    camera.aspect = W.innerWidth / Math.max(1, W.innerHeight);
    camera.updateProjectionMatrix();
    state.cam.vw = W.innerWidth; state.cam.vh = W.innerHeight;
    state.dprShown = dpr.toFixed(2);
    const ms = q === 'low' ? 512 : (q === 'high' ? 2048 : 1024);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    sun.shadow.mapSize.set(ms, ms);
    state.densityScale = q === 'low' ? 0.5 : (q === 'high' ? 1.0 : 0.8);
    buildGrass(state.grassCenter.x, state.grassCenter.z, state.densityScale);
    scene.fog.near = q === 'low' ? 45 : 60;
    scene.fog.far = q === 'low' ? 115 : (q === 'high' ? 165 : 145);
    if (state.ui && state.ui.bQual) state.ui.bQual.textContent = '畫質：' + state.qualityName[q];
    updateHud(true);
  }
  state.setQuality = setQuality;
  state.dprShown = renderer.getPixelRatio().toFixed(2);

  /* 入力：單指旋轉、雙指縮放＋平移、滾輪縮放 */
  const dom = renderer.domElement;
  const ptrs = new Map();
  let drag = null, pinch = null;
  function pDist() { const a = Array.from(ptrs.values()); return a.length < 2 ? 0 : Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }
  function pMid() { const a = Array.from(ptrs.values()); return a.length < 2 ? { x: 0, y: 0 } : { x: (a[0].x + a[1].x) * 0.5, y: (a[0].y + a[1].y) * 0.5 }; }
  dom.addEventListener('pointerdown', function (e) {
    try { dom.setPointerCapture(e.pointerId); } catch (x) {}
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) { drag = { x: e.clientX, y: e.clientY }; pinch = null; state.dragging = true; }
    else if (ptrs.size === 2) { drag = null; pinch = { d: pDist(), mid: pMid(), dist: state.cam.dist }; }
  });
  dom.addEventListener('pointermove', function (e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const c = state.cam;
    if (ptrs.size === 2 && pinch) {
      const d = pDist();
      if (d > 0) c.dist = clamp(pinch.dist * pinch.d / d, 7, 135);
      const m = pMid(), dx = m.x - pinch.mid.x, dy = m.y - pinch.mid.y;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) {
        panTarget(dx, dy);
        pinch.mid = m;
        if (Math.hypot(c.target[0] - state.grassCenter.x, c.target[2] - state.grassCenter.z) > 7 &&
            performance.now() - state.lastGrassRebuild > 350) {
          buildGrass(c.target[0], c.target[2], state.densityScale);
        }
      }
    } else if (ptrs.size === 1 && drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      c.yaw -= dx * 0.006;
      c.pitch = clamp(c.pitch + dy * 0.0045, 0.05, 1.45);
      drag.x = e.clientX; drag.y = e.clientY;
    }
  });
  function endPtr(e) {
    ptrs.delete(e.pointerId);
    if (ptrs.size === 1) {
      const p = ptrs.values().next().value;
      drag = { x: p.x, y: p.y }; pinch = null;
    } else if (ptrs.size === 0) { drag = null; pinch = null; state.dragging = false; }
    else if (ptrs.size === 2) { pinch = { d: pDist(), mid: pMid(), dist: state.cam.dist }; }
  }
  dom.addEventListener('pointerup', endPtr);
  dom.addEventListener('pointercancel', endPtr);
  dom.addEventListener('wheel', function (e) {
    e.preventDefault();
    state.cam.dist = clamp(state.cam.dist * (e.deltaY > 0 ? 1.12 : 0.89), 7, 135);
  }, { passive: false });

  function onResize() {
    renderer.setSize(W.innerWidth, W.innerHeight, false);
    camera.aspect = W.innerWidth / Math.max(1, W.innerHeight);
    camera.updateProjectionMatrix();
    state.cam.vw = W.innerWidth; state.cam.vh = W.innerHeight;
  }
  W.addEventListener('resize', onResize);

  /* 主循環 */
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
    if (!state.dragging && state.autoRotate) state.cam.yaw += dt * 0.035;
    windU.value += dt;
    texWaterN.offset.x = (texWaterN.offset.x + dt * 0.006) % 1;
    texWaterN.offset.y = (texWaterN.offset.y + dt * 0.022) % 1;
    const eye = updateCamera(dt);
    camera.position.set(eye[0], eye[1], eye[2]);
    camera.lookAt(state.cam.target[0], state.cam.target[1], state.cam.target[2]);
    /* 陰影視錐跟隨注視點（受控範圍 ±55） */
    sun.target.position.set(state.cam.target[0], state.cam.target[1], state.cam.target[2]);
    sun.target.updateMatrixWorld();
    sun.position.set(
      state.cam.target[0] + SUN_DIR.x * 95,
      state.cam.target[1] + SUN_DIR.y * 95,
      state.cam.target[2] + SUN_DIR.z * 95
    );
    renderer.render(scene, camera);
    state.frames++;
    const dtF = now - state.lastFpsT;
    if (dtF >= 500) {
      state.fps = state.frames * 1000 / dtF;
      state.frameMs = dtF / Math.max(1, state.frames);
      state.frames = 0; state.lastFpsT = now;
    }
    state.render.calls = renderer.info.render.calls;
    state.render.triangles = renderer.info.render.triangles;
    state.render.geometries = renderer.info.memory.geometries;
    state.render.textures = renderer.info.memory.textures;
    state.render.programs = renderer.info.programs ? renderer.info.programs.length : 0;
    if (now - state.lastHudT >= 250) updateHud(true);
    W.requestAnimationFrame(frame);
  }

  function forceFrame() {
    const now = performance.now();
    const eye = updateCamera(0.016);
    camera.position.set(eye[0], eye[1], eye[2]);
    camera.lookAt(state.cam.target[0], state.cam.target[1], state.cam.target[2]);
    sun.target.position.set(state.cam.target[0], state.cam.target[1], state.cam.target[2]);
    sun.target.updateMatrixWorld();
    sun.position.set(state.cam.target[0] + SUN_DIR.x * 95, state.cam.target[1] + SUN_DIR.y * 95, state.cam.target[2] + SUN_DIR.z * 95);
    renderer.render(scene, camera);
    state.render.calls = renderer.info.render.calls;
    state.render.triangles = renderer.info.render.triangles;
    state.render.geometries = renderer.info.memory.geometries;
    state.render.textures = renderer.info.memory.textures;
    state.render.programs = renderer.info.programs ? renderer.info.programs.length : 0;
    updateHud(true);
    return { calls: state.render.calls, triangles: state.render.triangles };
  }

  state.ready = true; state.loaded = true;
  state.loadMs = performance.now() - t0;
  state.lastFpsT = performance.now(); state.lastHudT = 0;
  updateHud(true);
  W.__E42__ = {
    THREE: THREE, state: state, renderer: renderer, scene: scene, camera: camera, sun: sun,
    materials: { terrain: terrainMat, rock: rockMat, road: roadMat, water: waterMat, wood: woodMat, metal: metalMat, bark: barkMat, grass: grassMat, foliage: foliageMat },
    textures: { terrain: texT, rock: texRock, road: texRoad, waterNormal: texWaterN, wood: texWood, bark: texBark, grass: grassTex, leaf: leafTex, leafNormal: leafNrm, sky: skyTex },
    objects: { terrain: terrain, water: water, road: road, bridge: bridge, farGround: farGround, grassNear: state.grassNear, grassFar: state.grassFar, rocks: state.rocks, bushes: state.bushes, trunks: state.trunks, canopy: state.canopy },
    setView: setView, setQuality: setQuality, forceFrame: forceFrame,
    terrainHeight: terrainHeight, roadInfo: roadInfo, riverInfo: riverInfo, road: ROAD
  };
  W.requestAnimationFrame(frame);
}
main().catch(function (e) {
  try { W.__E42_ERR__ = { msg: String(e), stack: (e && e.stack) ? String(e.stack) : '' }; } catch (x) {}
  pushErr(e);
  try { updateHud(true); } catch (x) {}
});
