/* ============================================================
   E4_4b_FxLayer.js  (ES module)  —  E4-4b 投射物／爆炸／煙霧／技能範圍／地形區域視覺
   - 3D 視覺層：只讀原版 game 的資料陣列，不寫入、不計算命中／傷害／範圍／技能結果
   - 本層逐幀對照原版物件（同一物件參考）建立／更新／釋放視覺，原版移除即釋放，不留孤立特效
   - 只讀欄位（行號依 E4_3D整合版.html 的原版程式）：
       game.projectiles（Projectile 6507–6552；updateProjectiles 8709–8958）
       game.dangerZones（DangerZone 8230–8249；simulate 9020–9033；addDangerZone 8627）
       game.smokeZones（SmokeZone 8254–8271；simulate 9034–9060；addSmokeZone 8631）
       game.traps（Trap 8276–8283；simulate 9061–9074；addTrap 8635）
       game.debris（spawnDebris 8622；updateDebris 9155–9172）
       game.particles.list（ParticleSystem 5479–5565）
       game.terrain.list（Terrain 8182；TerrainManager 8183–8225；TERRAIN_DEFS 5289）
       game.units.list（u.casting、u.skills、u.alive、u.x/y/angle）
       game.selectedUnit、game.state、game.speed、game.hitStopTimer
   - 只用程序化幾何與 CanvasTexture（不載入任何外部貼圖或模型）
   ============================================================ */
import * as THREE from './E4_libs/three.module.min.js';

const MAX_PARTICLES = 2048;
const MAX_DEBRIS = 420;

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }
function colOf(c, fb) {
  try { const col = new THREE.Color(c || fb || '#888888'); return col; }
  catch (e) { return new THREE.Color(fb || '#888888'); }
}
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rng(seed) { let s = seed >>> 0; return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

function makeSmokeTexture() {
  const c = makeCanvas(128, 128), ctx = c.getContext('2d');
  const rnd = rng(20260404);
  for (let i = 0; i < 30; i++) {
    const x = 16 + rnd() * 96, y = 16 + rnd() * 96, r = 10 + rnd() * 26;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,' + (0.22 + rnd() * 0.25).toFixed(3) + ')');
    g.addColorStop(0.55, 'rgba(255,255,255,0.10)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
function makeFlowTexture() {
  const c = makeCanvas(128, 64), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 64);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const x = 12 + i * 44;
    ctx.beginPath();
    ctx.moveTo(x, 10); ctx.lineTo(x + 16, 32); ctx.lineTo(x, 54);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export class FxLayer {
  constructor(opts) {
    opts = opts || {};
    this.scene = opts.scene || null;
    this.mapScale = opts.mapScale || 0.15;
    this.worldW = opts.worldW || 4200;
    this.worldH = opts.worldH || 3200;
    this.heightAt = typeof opts.heightAt === 'function' ? opts.heightAt : function () { return 0; };
    this.pixelRatio = Math.min(2, opts.pixelRatio || (window.devicePixelRatio || 1));
    this.viewH = opts.viewH || window.innerHeight || 800;
    this.fov = opts.fov || 50;
    this.tex = { smoke: makeSmokeTexture(), flow: makeFlowTexture() };
    this.group = new THREE.Group(); this.group.name = 'e4_fx_layer';
    this.terrainGroup = new THREE.Group(); this.terrainGroup.name = 'e4_terrain_zones';
    this.zoneGroup = new THREE.Group(); this.zoneGroup.name = 'e4_zones';
    this.fxGroup = new THREE.Group(); this.fxGroup.name = 'e4_fx_objects';
    this.group.add(this.terrainGroup); this.group.add(this.zoneGroup); this.group.add(this.fxGroup);
    if (this.scene) this.scene.add(this.group);
    this.terrain = new Map();
    this.danger = new Map();
    this.smoke = new Map();
    this.trap = new Map();
    this.proj = new Map();
    this.casting = new Map();
    this.transients = [];
    this.showTerrain = true;
    this.clock = 0;
    this.adt = 0;
    this.game = null;
    this.lastState = '';
    this.errors = [];
    /* 粒子（原版 game.particles.list）：單一 Points + 程序化 ShaderMaterial */
    this._initParticles();
    /* 碎片（原版 game.debris）：InstancedMesh */
    this._initDebris();
    /* 技能範圍指示（驗證頁選定原版 selectedUnit 的技能） */
    this.skillFocus = null;
    this.skillGroup = new THREE.Group(); this.skillGroup.name = 'e4_skill_range';
    this.fxGroup.add(this.skillGroup);
    this.skillVis = null;
    /* 統計 */
    this.counts = {
      terrainCreated: 0, terrainDisposed: 0, dangerCreated: 0, dangerDisposed: 0,
      smokeCreated: 0, smokeDisposed: 0, trapCreated: 0, trapDisposed: 0,
      projCreated: 0, projDisposed: 0, debrisNow: 0, particlesNow: 0,
      explosionsSpawned: 0, explosionsDisposed: 0, explosionsNow: 0,
      castingNow: 0, skillFocus: 0, maxProjectiles: 0, maxSmoke: 0, maxDanger: 0,
      maxTrap: 0, maxParticles: 0, maxExplosions: 0
    };
    this.skillFocusRadius = 0;
    this.skillFocusInfo = null;
  }

  _err(msg) {
    const s = String(msg).slice(0, 220);
    if (this.errors.length < 20) this.errors.push(s);
    try { console.warn('[E4-4b fx]', s); } catch (e) {}
  }
  _world(x, y) {
    return {
      x: (num(x, this.worldW * 0.5) - this.worldW * 0.5) * this.mapScale,
      z: (num(y, this.worldH * 0.5) - this.worldH * 0.5) * this.mapScale
    };
  }
  _disposeObject(obj) {
    if (!obj) return;
    try {
      obj.traverse((o) => {
        if (o.geometry && !o.userData.sharedGeo) { try { o.geometry.dispose(); } catch (e) {} }
        if (o.material) {
          const list = Array.isArray(o.material) ? o.material : [o.material];
          list.forEach((m) => {
            if (!m) return;
            if (m.map && m.map.__shared !== true) { try { m.map.dispose(); } catch (e) {} }
            try { m.dispose(); } catch (e) {}
          });
        }
      });
    } catch (e) { this._err('dispose: ' + e); }
    try { if (obj.parent) obj.parent.remove(obj); } catch (e) {}
  }

  /* ---------- 粒子（原版 particles.list） ---------- */
  _initParticles() {
    const geo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pCol = new Float32Array(MAX_PARTICLES * 3);
    this.pSize = new Float32Array(MAX_PARTICLES);
    this.pAlpha = new Float32Array(MAX_PARTICLES);
    this.pRect = new Float32Array(MAX_PARTICLES);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1));
    geo.setAttribute('aRect', new THREE.BufferAttribute(this.pRect, 1));
    geo.setDrawRange(0, 0);
    const uK = (this.viewH * this.pixelRatio) / (2 * Math.tan(this.fov * Math.PI / 360));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uK: { value: uK } },
      vertexShader: [
        'attribute vec3 aColor;',
        'attribute float aSize;',
        'attribute float aAlpha;',
        'attribute float aRect;',
        'uniform float uK;',
        'varying vec3 vColor;',
        'varying float vAlpha;',
        'varying float vRect;',
        'void main(){',
        '  vColor = aColor; vAlpha = aAlpha; vRect = aRect;',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  gl_PointSize = clamp(aSize * uK / max(1.0, -mv.z), 1.0, 72.0);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vColor;',
        'varying float vAlpha;',
        'varying float vRect;',
        'void main(){',
        '  vec2 pc = gl_PointCoord - vec2(0.5);',
        '  float d = vRect > 0.5 ? max(abs(pc.x), abs(pc.y)) : length(pc);',
        '  if (d > 0.5) discard;',
        '  float a = smoothstep(0.5, 0.08, d) * vAlpha;',
        '  if (a <= 0.003) discard;',
        '  gl_FragColor = vec4(vColor, a);',
        '}'
      ].join('\n'),
      transparent: true, depthWrite: false, depthTest: true
    });
    this.pMat = mat;
    this.pPoints = new THREE.Points(geo, mat);
    this.pPoints.frustumCulled = false;
    this.pPoints.renderOrder = 6;
    this.pPoints.name = 'e4_fx_particles';
    this.fxGroup.add(this.pPoints);
  }
  _syncParticles(game) {
    const list = (game && game.particles && Array.isArray(game.particles.list)) ? game.particles.list : [];
    const n = Math.min(list.length, MAX_PARTICLES);
    const pos = this.pPos, col = this.pCol, sz = this.pSize, al = this.pAlpha, rc = this.pRect;
    for (let i = 0; i < n; i++) {
      const p = list[i];
      const w = this._world(p.x, p.y);
      const gy = num(this.heightAt(w.x, w.z), 0);
      const lift = num(p.z, 0) * this.mapScale;
      pos[i * 3] = w.x;
      pos[i * 3 + 1] = gy + 0.06 + lift;
      pos[i * 3 + 2] = w.z;
      const c = colOf(p.color, '#ffdd88');
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      const lifeK = clamp(num(p.life, 0) / Math.max(0.001, num(p.maxLife, 1)), 0, 1);
      sz[i] = clamp(num(p.size, 3) * this.mapScale * 0.85, 0.10, 1.1);
      al[i] = lifeK * 0.85;
      rc[i] = (p.shape === 'rect') ? 1 : 0;
    }
    this.pPoints.geometry.setDrawRange(0, n);
    const at = this.pPoints.geometry.attributes;
    at.position.needsUpdate = true; at.aColor.needsUpdate = true;
    at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true; at.aRect.needsUpdate = true;
    this.counts.particlesNow = n;
    if (n > this.counts.maxParticles) this.counts.maxParticles = n;
  }

  /* ---------- 碎片（原版 debris） ---------- */
  _initDebris() {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    geo.userData = { sharedGeo: true };
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.04, vertexColors: false });
    const mesh = new THREE.InstancedMesh(geo, mat, MAX_DEBRIS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.name = 'e4_fx_debris';
    this.debrisMat = mat;
    this.debrisMesh = mesh;
    this._dm = new THREE.Matrix4();
    this._dq = new THREE.Quaternion();
    this._de = new THREE.Euler();
    this._dp = new THREE.Vector3();
    this._ds = new THREE.Vector3();
    this._dc = new THREE.Color();
    this.fxGroup.add(mesh);
  }
  _syncDebris(game) {
    const list = (game && Array.isArray(game.debris)) ? game.debris : [];
    const n = Math.min(list.length, MAX_DEBRIS);
    const mesh = this.debrisMesh;
    for (let i = 0; i < n; i++) {
      const d = list[i];
      const w = this._world(d.x, d.y);
      const rw = Math.max(0.12, num(d.r, 6) * this.mapScale * 0.85);
      const gy = num(this.heightAt(w.x, w.z), 0);
      const y = gy + rw * 0.65 + Math.max(0, num(d.z, 0) * this.mapScale);
      const fade = clamp(num(d.life, 1) / 2, 0, 1);
      const s = rw * Math.max(0.001, fade);
      this._de.set(num(d.angle, 0), num(d.angle, 0) * 1.3, num(d.spin, 0) * 0.15);
      this._dq.setFromEuler(this._de);
      this._dp.set(w.x, y, w.z);
      this._ds.set(s, s * 0.72, s);
      this._dm.compose(this._dp, this._dq, this._ds);
      mesh.setMatrixAt(i, this._dm);
      mesh.setColorAt(i, colOf(d.color, '#999999'));
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.counts.debrisNow = n;
  }

  /* ---------- 地形區域（原版 game.terrain.list） ---------- */
  _makeTerrainVisual(t) {
    const def = t.def || {};
    const g = new THREE.Group();
    const w = this._world(t.x, t.y);
    const gy = num(this.heightAt(w.x, w.z), 0);
    g.position.set(w.x, gy + 0.02, w.z);
    const R = Math.max(0.6, num(t.radius, def.r || 100) * this.mapScale);
    const color = colOf(def.color, '#888888');
    const vis = { group: g, type: t.type, kind: def.solid ? 'solid' : 'area', mats: [], disc: null, ring: null, flow: null, R: R };
    if (def.solid) {
      const h = Math.min(6, Math.max(1.4, R * 0.5));
      const geo = new THREE.ConeGeometry(R * 0.92, h, 7, 2);
      const mat = new THREE.MeshStandardMaterial({ color: color, roughness: 0.95, metalness: 0.02, flatShading: true });
      const m = new THREE.Mesh(geo, mat); m.position.y = h * 0.5; g.add(m);
      vis.mats.push(mat);
      const baseMat = new THREE.MeshBasicMaterial({ color: color, map: this.tex.smoke, transparent: true, opacity: 0.5, depthWrite: false });
      const base = new THREE.Mesh(new THREE.CircleGeometry(R, 32), baseMat);
      base.rotation.x = -Math.PI / 2; base.position.y = 0.01; base.renderOrder = 1; g.add(base);
      vis.mats.push(baseMat);
    } else {
      const discMat = new THREE.MeshBasicMaterial({ color: color, map: this.tex.smoke, transparent: true, opacity: (t.type === 'fire_ground' ? 0.62 : 0.50), depthWrite: false });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(R, 40), discMat);
      disc.rotation.x = -Math.PI / 2; disc.position.y = 0.03; disc.renderOrder = 2; g.add(disc);
      const ringMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(R * 0.96, R, 56), ringMat);
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04; ring.renderOrder = 2; g.add(ring);
      vis.disc = disc; vis.discMat = discMat; vis.ring = ring; vis.ringMat = ringMat;
      vis.mats.push(discMat, ringMat);
      if (t.type === 'river') {
        const flow = def.flow || { x: 1, y: 0, target: 150 };
        const fx = num(flow.x, 1), fy = num(flow.y, 0);
        const mag = Math.hypot(fx, fy) || 1;
        const ft = this.tex.flow.clone(); ft.needsUpdate = true;
        ft.wrapS = ft.wrapT = THREE.RepeatWrapping;
        ft.repeat.set(Math.max(1.5, R * 0.22), 1);
        ft.__shared = false;
        const fMat = new THREE.MeshBasicMaterial({ color: color, map: ft, transparent: true, opacity: 0.8, depthWrite: false });
        const fGeo = new THREE.PlaneGeometry(R * 1.9, R * 0.9);
        fGeo.rotateZ(-Math.atan2(fy, fx));
        fGeo.rotateX(-Math.PI / 2);
        const fMesh = new THREE.Mesh(fGeo, fMat);
        fMesh.position.y = 0.05; fMesh.renderOrder = 3; g.add(fMesh);
        vis.flow = { mesh: fMesh, mat: fMat, tex: ft, fx: fx / mag, fy: fy / mag };
        vis.mats.push(fMat);
      }
    }
    g.name = 'e4_terrain_' + t.type;
    this.terrainGroup.add(g);
    this.counts.terrainCreated++;
    return vis;
  }
  _syncTerrain(game) {
    const list = (game && game.terrain && Array.isArray(game.terrain.list)) ? game.terrain.list : [];
    const live = new Set(list);
    for (const [t, vis] of Array.from(this.terrain.entries())) {
      if (!live.has(t)) { this._disposeObject(vis.group); this.terrain.delete(t); this.counts.terrainDisposed++; }
    }
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (this.terrain.has(t)) continue;
      try { this.terrain.set(t, this._makeTerrainVisual(t)); }
      catch (e) { this._err('terrain: ' + e); }
    }
    /* 程序化動態：火焰閃動、河流流動；其餘靜態 */
    const tm = this.clock;
    this.terrain.forEach((vis, t) => {
      const def = t.def || {};
      if (t.type === 'fire_ground') {
        const a = 0.42 + 0.20 * Math.sin(tm * 9 + num(t.x, 0) * 0.01);
        if (vis.discMat) vis.discMat.opacity = a;
        if (vis.ringMat) vis.ringMat.opacity = 0.55 + 0.25 * Math.sin(tm * 7 + num(t.y, 0) * 0.01);
      } else if (t.type === 'river' && vis.flow) {
        const fx = vis.flow.fx, fy = vis.flow.fy;
        const spd = 0.55;
        vis.flow.tex.offset.x -= (this.adt * spd) * Math.abs(fx);
        vis.flow.tex.offset.y -= (this.adt * spd) * Math.abs(fy);
        vis.flow.mat.color.copy(colOf(def.color, '#3b7dd8'));
      }
    });
  }
  setShowTerrain(v) { this.showTerrain = v !== false; this.terrainGroup.visible = this.showTerrain; }

  /* ---------- DangerZone（原版 game.dangerZones） ---------- */
  _makeDangerVisual(z) {
    const g = new THREE.Group();
    const a = num(z.angle, 0), len = num(z.length, 60), wid = num(z.width, 60);
    const L = Math.max(0.4, len * this.mapScale), W = Math.max(0.4, wid * this.mapScale);
    const cx2 = num(z.x, 0) + Math.cos(a) * len * 0.5, cy2 = num(z.y, 0) + Math.sin(a) * len * 0.5;
    const w = this._world(cx2, cy2);
    const gy = num(this.heightAt(w.x, w.z), 0);
    g.position.set(w.x, gy + 0.06, w.z);
    g.rotation.y = -a;
    const planeMat = new THREE.MeshBasicMaterial({ color: 0x4a2410, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false });
    const planeGeo = new THREE.PlaneGeometry(L, W); planeGeo.rotateX(-Math.PI / 2);
    const plane = new THREE.Mesh(planeGeo, planeMat); plane.position.y = 0.005; plane.renderOrder = 3; g.add(plane);
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xb07a3a, transparent: true, opacity: 0.85 });
    const edgeGeo0 = new THREE.PlaneGeometry(L, W); edgeGeo0.rotateX(-Math.PI / 2);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(edgeGeo0), edgeMat);
    try { edgeGeo0.dispose(); } catch (e) {}
    edge.position.y = 0.012; edge.renderOrder = 4; g.add(edge);
    const spikeMat = new THREE.MeshStandardMaterial({ color: 0x7a5a34, roughness: 0.85, metalness: 0.05, flatShading: true });
    const spikes = Array.isArray(z.spikes) ? z.spikes : [];
    for (let i = 0; i < spikes.length; i++) {
      const sp = spikes[i];
      const r = Math.max(0.08, num(sp.r, 5) * this.mapScale);
      const h = r * 2.4;
      const sGeo = new THREE.ConeGeometry(r, h, 5, 1);
      const sm = new THREE.Mesh(sGeo, spikeMat);
      sm.position.set((num(sp.x, 0) - len * 0.5) * this.mapScale, h * 0.5, num(sp.y, 0) * this.mapScale);
      g.add(sm);
    }
    g.name = 'e4_danger_zone';
    this.zoneGroup.add(g);
    this.counts.dangerCreated++;
    return { group: g, planeMat: planeMat, edgeMat: edgeMat, spikeMat: spikeMat, z: z, idx: this.counts.dangerCreated, L: L, W: W };
  }
  _syncDanger(game) {
    const list = (game && Array.isArray(game.dangerZones)) ? game.dangerZones : [];
    const live = new Set(list);
    for (const [z, v] of Array.from(this.danger.entries())) {
      if (!live.has(z)) { this._disposeObject(v.group); this.danger.delete(z); this.counts.dangerDisposed++; }
    }
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (this.danger.has(z)) continue;
      try { this.danger.set(z, this._makeDangerVisual(z)); }
      catch (e) { this._err('danger: ' + e); }
    }
    this.danger.forEach((v, z) => {
      const fade = clamp(num(z.life, 1) / 1.5, 0, 1);
      const pulse = 0.78 + 0.22 * Math.sin(this.clock * 6 + v.idx);
      v.planeMat.opacity = 0.58 * fade * pulse;
      v.edgeMat.opacity = 0.85 * fade * (0.6 + 0.4 * pulse);
    });
    this.counts.maxDanger = Math.max(this.counts.maxDanger, this.danger.size);
  }

  /* ---------- SmokeZone（原版 game.smokeZones） ---------- */
  _makeSmokeVisual(s) {
    const g = new THREE.Group();
    const w = this._world(s.x, s.y);
    const gy = num(this.heightAt(w.x, w.z), 0);
    g.position.set(w.x, gy + 0.055, w.z);
    const R = Math.max(0.6, num(s.radius, 100) * this.mapScale);
    const color = colOf(s.color, '#888888');
    const opts = s.opts || {};
    const wall = !!(opts.length && opts.angle !== undefined);
    const L = wall ? Math.max(0.6, num(opts.length, 0) * this.mapScale) : 0;
    const W = R * 2;
    let mat, mesh;
    if (wall) {
      mat = new THREE.MeshBasicMaterial({ color: color, map: this.tex.smoke, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
      const geo = new THREE.PlaneGeometry(L, W); geo.rotateX(-Math.PI / 2);
      mesh = new THREE.Mesh(geo, mat); mesh.position.y = 0.005; mesh.renderOrder = 4;
      g.rotation.y = -num(opts.angle, 0);
    } else {
      mat = new THREE.MeshBasicMaterial({ color: color, map: this.tex.smoke, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
      const geo = new THREE.CircleGeometry(R, 36); geo.rotateX(-Math.PI / 2);
      mesh = new THREE.Mesh(geo, mat); mesh.position.y = 0.005; mesh.renderOrder = 4;
    }
    g.add(mesh);
    let edge, edgeMat;
    if (wall) {
      edgeMat = new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: 0.55 });
      const peg = new THREE.PlaneGeometry(L, W); peg.rotateX(-Math.PI / 2);
      edge = new THREE.LineSegments(new THREE.EdgesGeometry(peg), edgeMat);
      try { peg.dispose(); } catch (e) {}
      edge.position.y = 0.012; edge.renderOrder = 5; g.add(edge);
    } else {
      edgeMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
      const eg = new THREE.RingGeometry(Math.max(0.01, 1 - 0.06 / Math.max(1, R)), 1, 48, 1);
      eg.rotateX(-Math.PI / 2);
      edge = new THREE.Mesh(eg, edgeMat);
      edge.scale.setScalar(R);
      edge.position.y = 0.012; edge.renderOrder = 5; g.add(edge);
    }
    /* 程序化煙團：低多邊形球體，依原版 zone 範圍分布（不使用外部貼圖） */
    const puffs = [];
    const puffMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.12, depthWrite: false });
    const puffGeo = new THREE.SphereGeometry(1, 8, 6);
    const rnd = rng((Math.abs(Math.floor(num(s.x, 0) * 31 + num(s.y, 0) * 17)) % 2147483647) + 1);
    const nPuff = wall ? Math.max(2, Math.min(6, Math.round(L / Math.max(0.8, R * 0.9)))) : 3;
    for (let i = 0; i < nPuff; i++) {
      const t = wall ? (nPuff <= 1 ? 0.5 : i / (nPuff - 1)) : rnd();
      const px = wall ? (t - 0.5) * L : (rnd() - 0.5) * R * 1.1;
      const pz = wall ? (rnd() - 0.5) * R * 1.0 : (rnd() - 0.5) * R * 1.1;
      const pr = R * (0.34 + rnd() * 0.22);
      const pm = new THREE.Mesh(puffGeo, puffMat);
      pm.position.set(px, pr * 0.28, pz);
      pm.scale.set(pr, pr * 0.6, pr);
      pm.userData = { bx: px, bz: pz, by: pr * 0.28, ph: rnd() * 6.28, sp: 0.6 + rnd() * 0.8, sx: pr, sy: pr * 0.6, sz: pr };
      pm.renderOrder = 5;
      g.add(pm); puffs.push(pm);
    }
    g.name = 'e4_smoke_zone';
    this.zoneGroup.add(g);
    this.counts.smokeCreated++;
    return { group: g, mat: mat, edgeMat: edgeMat, puffMat: puffMat, puffs: puffs, maxR: R, L: L, W: W, wall: wall, s: s };
  }
  _syncSmoke(game) {
    const list = (game && Array.isArray(game.smokeZones)) ? game.smokeZones : [];
    const live = new Set(list);
    for (const [s, v] of Array.from(this.smoke.entries())) {
      if (!live.has(s)) { this._disposeObject(v.group); this.smoke.delete(s); this.counts.smokeDisposed++; }
    }
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (this.smoke.has(s)) continue;
      try { this.smoke.set(s, this._makeSmokeVisual(s)); }
      catch (e) { this._err('smoke: ' + e); }
    }
    this.smoke.forEach((v, s) => {
      const fade = clamp(num(s.life, 1) / Math.max(1, num(s.maxLife, 1)), 0, 1);
      const tm = this.clock;
      const a = (v.wall ? 0.5 : 0.46) * (0.35 + 0.65 * fade) * (0.9 + 0.1 * Math.sin(tm * 3 + num(s.x, 0) * 0.02));
      v.mat.opacity = a;
      v.edgeMat.opacity = 0.45 * (0.3 + 0.7 * fade);
      v.puffMat.opacity = 0.13 * (0.3 + 0.7 * fade);
      for (let i = 0; i < v.puffs.length; i++) {
        const pm = v.puffs[i], u = pm.userData;
        const k = Math.sin(tm * u.sp + u.ph);
        pm.position.set(u.bx + Math.sin(tm * u.sp * 0.6 + u.ph) * v.maxR * 0.08, u.by + (0.5 + 0.5 * k) * v.maxR * 0.12, u.bz + Math.cos(tm * u.sp * 0.5 + u.ph) * v.maxR * 0.08);
        const sc = 1 + 0.08 * k;
        pm.scale.set(u.sx * sc, u.sy * sc, u.sz * sc);
        pm.rotation.y += this.adt * 0.25 * (i % 2 ? 1 : -1);
      }
    });
    this.counts.maxSmoke = Math.max(this.counts.maxSmoke, this.smoke.size);
  }

  /* ---------- Trap（原版 game.traps） ---------- */
  _makeTrapVisual(t) {
    const g = new THREE.Group();
    const w = this._world(t.x, t.y);
    const gy = num(this.heightAt(w.x, w.z), 0);
    g.position.set(w.x, gy + 0.06, w.z);
    const R = Math.max(0.6, num(t.radius, 100) * this.mapScale);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffee44, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(R * 0.90, R, 40), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; ring.renderOrder = 4; g.add(ring);
    const discMat = new THREE.MeshBasicMaterial({ color: 0xffee44, map: this.tex.smoke, transparent: true, opacity: 0.16, depthWrite: false });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(R * 0.9, 32), discMat);
    disc.rotation.x = -Math.PI / 2; disc.position.y = 0.005; disc.renderOrder = 3; g.add(disc);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xffee44, emissive: 0xeeaa00, emissiveIntensity: 0.9, roughness: 0.35, metalness: 0.5 });
    const postGeo = new THREE.CylinderGeometry(0.05, 0.08, R * 0.42, 6);
    const nPost = 6;
    const posts = [];
    for (let i = 0; i < nPost; i++) {
      const a = (i / nPost) * Math.PI * 2;
      const m = new THREE.Mesh(postGeo, postMat);
      m.position.set(Math.cos(a) * R * 0.93, R * 0.21, Math.sin(a) * R * 0.93);
      g.add(m); posts.push(m);
    }
    const arcMat = new THREE.LineBasicMaterial({ color: 0xffee88, transparent: true, opacity: 0.6 });
    const arcs = [];
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      const ln = new THREE.Line(geo, arcMat);
      ln.renderOrder = 5;
      g.add(ln); arcs.push(ln);
    }
    g.name = 'e4_trap';
    this.zoneGroup.add(g);
    this.counts.trapCreated++;
    return { group: g, ringMat: ringMat, discMat: discMat, arcMat: arcMat, arcs: arcs, R: R, posts: posts, seed: num(t.x, 0) * 0.013 + num(t.y, 0) * 0.007 };
  }
  _syncTraps(game) {
    const list = (game && Array.isArray(game.traps)) ? game.traps : [];
    const live = new Set(list);
    for (const [t, v] of Array.from(this.trap.entries())) {
      if (!live.has(t)) { this._disposeObject(v.group); this.trap.delete(t); this.counts.trapDisposed++; }
    }
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (this.trap.has(t)) continue;
      try { this.trap.set(t, this._makeTrapVisual(t)); }
      catch (e) { this._err('trap: ' + e); }
    }
    const tm = this.clock;
    this.trap.forEach((v, t) => {
      const hpK = clamp(num(t.hp, 1) / Math.max(1, num(t.maxHp, 1)), 0, 1);
      const pulse = 0.75 + 0.25 * Math.sin(tm * 7 + v.seed * 40);
      v.ringMat.opacity = (0.45 + 0.4 * hpK) * pulse;
      v.discMat.opacity = (0.08 + 0.14 * hpK) * pulse;
      v.arcMat.opacity = (0.25 + 0.55 * (0.5 + 0.5 * Math.sin(tm * 13 + v.seed * 17))) * (0.4 + 0.6 * hpK);
      const step = Math.floor(tm * 9 + v.seed * 7);
      for (let i = 0; i < v.arcs.length; i++) {
        const ln = v.arcs[i], attr = ln.geometry.attributes.position;
        const rnd = rng((step * 2654435761 + i * 40503 + Math.floor(v.seed * 1000) + 7) >>> 0);
        const a0 = rnd() * Math.PI * 2, a1 = rnd() * Math.PI * 2;
        const r0 = v.R * (0.8 + rnd() * 0.15), r1 = v.R * (0.8 + rnd() * 0.15);
        const mx = v.R * (rnd() - 0.5) * 0.9, mz = v.R * (rnd() - 0.5) * 0.9;
        const h = v.R * (0.25 + rnd() * 0.45);
        attr.setXYZ(0, Math.cos(a0) * r0, 0.02, Math.sin(a0) * r0);
        attr.setXYZ(1, mx, h, mz);
        attr.setXYZ(2, Math.cos(a1) * r1, 0.02, Math.sin(a1) * r1);
        attr.needsUpdate = true;
      }
    });
    this.counts.maxTrap = Math.max(this.counts.maxTrap, this.trap.size);
  }

  /* ---------- 投射物（原版 game.projectiles）＋ 爆炸一次性視覺 ---------- */
  _makeProjVisual(p) {
    const g = new THREE.Group();
    const el = String(p.element || 'physical');
    const c = colOf(p.color, '#ffe9a0');
    const rw = clamp(num(p.r, 4) * this.mapScale * 1.35, 0.22, 2.0);
    const len = clamp(rw * (p.isAPFSDS ? 6 : 3.4), 1.2, 6.0);
    const mat = new THREE.MeshStandardMaterial({
      color: c, emissive: c, emissiveIntensity: el === 'physical' || el === 'pierce' ? 0.55 : 1.25,
      roughness: 0.32, metalness: el === 'physical' ? 0.55 : 0.15, flatShading: false
    });
    let mesh;
    if (el === 'physical' || el === 'pierce' || el === 'blunt' || el === 'slash') {
      const geo = new THREE.ConeGeometry(rw * 0.75, len, 6, 1);
      geo.rotateX(Math.PI / 2);
      mesh = new THREE.Mesh(geo, mat);
    } else if (el === 'explosion' || p.isFireBall || p.isGastrolith) {
      const geo = new THREE.SphereGeometry(rw * 1.25, 12, 8);
      mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(1, 1, 1.5);
      mesh.position.z = -len * 0.15;
    } else if (el === 'magic' || el === 'electric') {
      const geo = new THREE.OctahedronGeometry(rw * 1.05, 0);
      mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(1, 1, 2.2);
    } else {
      const geo = new THREE.ConeGeometry(rw * 0.85, len, 6, 1);
      geo.rotateX(Math.PI / 2);
      mesh = new THREE.Mesh(geo, mat);
    }
    mesh.renderOrder = 6;
    g.add(mesh);
    const glowMat = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
    const glow = new THREE.Mesh(new THREE.SphereGeometry(rw * 1.7, 10, 8), glowMat);
    glow.position.z = -len * 0.1; glow.renderOrder = 5; g.add(glow);
    const trailMat = new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.65 });
    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const trail = new THREE.Line(tGeo, trailMat); trail.frustumCulled = false; trail.renderOrder = 4; g.add(trail);
    g.name = 'e4_proj_' + el;
    this.fxGroup.add(g);
    this.counts.projCreated++;
    return { group: g, mesh: mesh, mat: mat, glow: glow, glowMat: glowMat, trail: trail, trailMat: trailMat, len: len, p: p, lastW: null, lastLife: num(p.life, 0) };
  }
  _updateProj(vis, p, dt) {
    const w = this._world(p.x, p.y);
    const gy = num(this.heightAt(w.x, w.z), 0);
    const y = gy + 0.5 + Math.max(0, num(p.z, 0) * this.mapScale);
    const g = vis.group;
    g.position.set(w.x, y, w.z);
    const vx = num(p.vx, 0), vy = num(p.vy, 0);
    const vlen = Math.hypot(vx, vy);
    g.rotation.y = vlen > 0.001 ? Math.atan2(vx, vy) : 0;
    /* 尾跡：沿本地 -Z（速度反方向）拉出長度（視覺） */
    const tLen = clamp(vis.len * (p.isAPFSDS ? 3.8 : 2.6), 1.6, 14);
    const pa = vis.trail.geometry.attributes.position;
    pa.setXYZ(0, 0, 0, 0);
    pa.setXYZ(1, 0, 0, -tLen);
    pa.needsUpdate = true;
    const lifeK = clamp(num(p.life, 0) / 0.25, 0, 1);
    vis.mat.opacity = 1; vis.mat.transparent = false;
    vis.glowMat.opacity = 0.32 * lifeK;
    vis.trailMat.opacity = 0.62 * lifeK;
    vis.mesh.visible = true;
    vis.lastW = { x: w.x, z: w.z };
    vis.lastLife = num(p.life, 0);
  }
  _syncProjectiles(game) {
    const list = (game && Array.isArray(game.projectiles)) ? game.projectiles : [];
    const live = new Set(list);
    for (const [p, vis] of Array.from(this.proj.entries())) {
      if (!live.has(p)) {
        /* 爆炸：原版火球／投石在命中時移除投射物（原版 updateProjectiles 8938–8954） */
        const explosive = (p.isFireBall || p.isGastrolith) && !p.noExplosion && num(p.explodeRadius, 0) > 0;
        const expired = vis.lastLife <= 0.05;
        if (explosive && !expired && game.state !== 'build' && this.lastState !== 'build' && vis.lastW) {
          this._spawnExplosion(vis.lastW.x, vis.lastW.z, Math.max(0.8, num(p.explodeRadius, 60) * this.mapScale), colOf(p.color, '#ff8844'), p.element === 'fire' || p.isFireBall);
        }
        this._disposeObject(vis.group);
        this.proj.delete(p);
        this.counts.projDisposed++;
      }
    }
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      let vis = this.proj.get(p);
      if (!vis) {
        try { vis = this._makeProjVisual(p); this.proj.set(p, vis); }
        catch (e) { this._err('projectile: ' + e); continue; }
      }
      this._updateProj(vis, p, this.adt);
    }
    this.counts.maxProjectiles = Math.max(this.counts.maxProjectiles, this.proj.size);
  }

  /* ---------- 一次性爆炸閃光（由原版投射物消失事件觸發） ---------- */
  _spawnExplosion(wx, wz, R, color, isFire) {
    try {
      const g = new THREE.Group();
      const gy = num(this.heightAt(wx, wz), 0);
      g.position.set(wx, gy + 0.08, wz);
      const ringMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
      const ringGeo = new THREE.RingGeometry(0.84, 1.0, 36); ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(ringGeo, ringMat); ring.renderOrder = 8; g.add(ring);
      const ballMat = new THREE.MeshBasicMaterial({ color: isFire ? 0xffb060 : color, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending });
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.6, 14, 10), ballMat);
      ball.renderOrder = 7; g.add(ball);
      this.fxGroup.add(g);
      this.transients.push({ g: g, ring: ring, ringMat: ringMat, ball: ball, ballMat: ballMat, t: 0, dur: 0.55, r: Math.max(R, 0.8) });
      this.counts.explosionsSpawned++;
      this.counts.explosionsNow++;
      this.counts.maxExplosions = Math.max(this.counts.maxExplosions, this.counts.explosionsNow);
    } catch (e) { this._err('explosion: ' + e); }
  }
  _disposeTransient(tr) {
    try { this._disposeObject(tr.g); } catch (e) {}
    this.counts.explosionsDisposed++;
    this.counts.explosionsNow = Math.max(0, this.counts.explosionsNow - 1);
  }
  _clearTransients() {
    for (let i = this.transients.length - 1; i >= 0; i--) {
      this._disposeTransient(this.transients[i]);
      this.transients.splice(i, 1);
    }
  }
  _syncTransients() {
    const adt = this.adt;
    for (let i = this.transients.length - 1; i >= 0; i--) {
      const tr = this.transients[i];
      tr.t += adt;
      const k = clamp(tr.t / tr.dur, 0, 1);
      const inv = 1 - k;
      tr.ring.scale.setScalar(tr.r * (0.16 + 0.84 * k));
      tr.ringMat.opacity = inv * inv * 0.95;
      tr.ball.scale.setScalar(tr.r * (0.22 + 0.55 * k));
      tr.ball.position.y = tr.r * (0.10 + 0.10 * k);
      tr.ballMat.opacity = inv * inv * 0.72;
      if (k >= 1) {
        this._disposeTransient(tr);
        this.transients.splice(i, 1);
      }
    }
  }

  /* ---------- 技能範圍指示（原版 selectedUnit.skills；驗證頁選定） ---------- */
  setSkillFocus(unit, skillIndex) {
    if (!unit || !unit.skills || !unit.skills[skillIndex]) { this.skillFocus = null; this.skillFocusInfo = null; this.skillFocusRadius = 0; return false; }
    this.skillFocus = { unit: unit, idx: skillIndex };
    this._buildSkillFocus();
    return !!this.skillVis;
  }
  clearSkillFocus() {
    this.skillFocus = null;
    this.skillFocusInfo = null; this.skillFocusRadius = 0;
    if (this.skillVis) { this._disposeObject(this.skillVis.group); this.skillVis = null; }
  }
  _buildSkillFocus() {
    if (this.skillVis) { this._disposeObject(this.skillVis.group); this.skillVis = null; }
    this.skillFocusInfo = null; this.skillFocusRadius = 0;
    const sf = this.skillFocus; if (!sf) return;
    const u = sf.unit, inst = u.skills[sf.idx]; if (!inst) return;
    const def = inst.def || {}, p = inst.params || {};
    const range2d = (p.range !== undefined) ? num(p.range, 0) : num(def.range, 0);
    const radius2d = num(p.radius, 0);
    const len2d = num(p.length, 0), wid2d = num(p.width, 0);
    const color = colOf(p.color, '#ffd24a');
    const R = range2d > 0 ? range2d * this.mapScale : 0;
    const A = radius2d > 0 ? radius2d * this.mapScale : 0;
    const g = new THREE.Group(); g.name = 'e4_skill_range';
    const mats = [];
    const addRing = (rad, base) => {
      const rm = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: base, side: THREE.DoubleSide, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.01, rad * 0.985), rad, 72), rm);
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; ring.renderOrder = 7; g.add(ring);
      mats.push({ m: rm, base: base, pulse: 0.15 });
    };
    const addDisc = (rad, base) => {
      const dm = new THREE.MeshBasicMaterial({ color: color, map: this.tex.smoke, transparent: true, opacity: base, depthWrite: false, side: THREE.DoubleSide });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(rad, 44), dm);
      disc.rotation.x = -Math.PI / 2; disc.position.y = 0.045; disc.renderOrder = 6; g.add(disc);
      mats.push({ m: dm, base: base, pulse: 0.22 });
    };
    if (R > 0) { addRing(R, 0.85); addDisc(R, 0.07); }
    if (A > 0 && Math.abs(A - R) > 0.01) { addRing(A, 0.55); addDisc(A, 0.20); }
    let line = false, L = 0, W = 0;
    if (len2d > 0 && wid2d > 0) {
      /* 長條技能（例如地刺）：沿單位面向的範圍腳印（原版實際方向由目標決定，只作指示） */
      line = true;
      L = Math.max(0.5, len2d * this.mapScale); W = Math.max(0.5, wid2d * this.mapScale);
      const fm = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
      const fg = new THREE.PlaneGeometry(L, W); fg.rotateX(-Math.PI / 2);
      const fp = new THREE.Mesh(fg, fm); fp.position.set(L * 0.5, 0.056, 0); fp.renderOrder = 7; g.add(fp);
      const lm = new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: 0.85 });
      const leg = new THREE.PlaneGeometry(L, W); leg.rotateX(-Math.PI / 2);
      const fpEdge = new THREE.LineSegments(new THREE.EdgesGeometry(leg), lm);
      try { leg.dispose(); } catch (e) {}
      fpEdge.position.set(L * 0.5, 0.058, 0); fpEdge.renderOrder = 8; g.add(fpEdge);
      mats.push({ m: fm, base: 0.16, pulse: 0.25 }, { m: lm, base: 0.85, pulse: 0.15 });
    }
    this.skillGroup.add(g);
    this.skillVis = { group: g, mats: mats, R: R, A: A, L: L, W: W, line: line };
    this.skillFocusRadius = R;
    this.skillFocusInfo = {
      unit: String(u.name || u.tplKey || '?'), skillId: String(inst.id || '?'), skillName: String(inst.name || def.name || '?'),
      range2d: range2d, radius2d: radius2d, length2d: len2d, width2d: wid2d,
      rangeWorld: +R.toFixed(3), radiusWorld: +A.toFixed(3),
      tag: (def.tags || []).join('、'), category: def.category || ''
    };
  }
  _syncSkillFocus(game) {
    if (!this.skillFocus) { this.counts.skillFocus = 0; return; }
    const u = this.skillFocus.unit;
    const list = (game && game.units && Array.isArray(game.units.list)) ? game.units.list : [];
    if (!u || list.indexOf(u) < 0) {
      /* 單位從原版清單移除（刪除／清場／重播）→ 釋放技能範圍，不留孤立物件 */
      this.clearSkillFocus();
      this.counts.skillFocus = 0;
      return;
    }
    if (u.alive === false) {
      if (this.skillVis) this.skillVis.group.visible = false;
      this.counts.skillFocus = 0;
      return;
    }
    const inst = u.skills && u.skills[this.skillFocus.idx];
    if (!inst) { this.counts.skillFocus = 0; return; }
    if (this.skillVis) {
      const w = this._world(u.x, u.y);
      const gy = num(this.heightAt(w.x, w.z), 0);
      this.skillVis.group.position.set(w.x, gy + 0.05, w.z);
      this.skillVis.group.rotation.y = this.skillVis.line ? -num(u.angle, 0) : 0;
      this.skillVis.group.visible = true;
      const pulse = 0.5 + 0.5 * Math.sin(this.clock * 5);
      for (let i = 0; i < this.skillVis.mats.length; i++) {
        const e = this.skillVis.mats[i];
        e.m.opacity = e.base * (1 - e.pulse + e.pulse * pulse);
      }
      this.counts.skillFocus = 1;
    }
  }

  /* ---------- 施放中的技能範圍（原版 unit.casting：例如地刺蓄力） ---------- */
  _makeCastingVisual(u) {
    const cast = u.casting || {};
    const p = cast.params || {};
    const def = cast.def || {};
    const angle = num(cast.angle, num(u.angle, 0));
    const g = new THREE.Group();
    const color = colOf(p.color, '#ffd24a');
    const mats = [];
    const len2d = num(p.length, 0), wid2d = num(p.width, 0), rad2d = num(p.radius, 0);
    let kind = 'range';
    let L = 0, W = 0, R = 0;
    if (len2d > 0 && wid2d > 0) {
      kind = 'line';
      L = Math.max(0.4, len2d * this.mapScale); W = Math.max(0.4, wid2d * this.mapScale);
      const pm = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
      const pg = new THREE.PlaneGeometry(L, W); pg.rotateX(-Math.PI / 2);
      const plane = new THREE.Mesh(pg, pm); plane.position.set(L * 0.5, 0.01, 0); plane.renderOrder = 6; g.add(plane);
      const em = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
      const eg = new THREE.RingGeometry(0.49, 0.5, 4, 1); eg.rotateX(-Math.PI / 2);
      const edge = new THREE.Mesh(eg, em); edge.scale.set(L, 1, W); edge.position.set(L * 0.5, 0.02, 0); edge.renderOrder = 7; g.add(edge);
      mats.push({ m: pm, base: 0.32 }, { m: em, base: 0.8 });
      g.rotation.y = -angle;
      const w = this._world(u.x, u.y); const gy = num(this.heightAt(w.x, w.z), 0);
      g.position.set(w.x, gy + 0.06, w.z);
    } else if (rad2d > 0) {
      kind = 'radius'; R = Math.max(0.5, rad2d * this.mapScale);
      const dm = new THREE.MeshBasicMaterial({ color: color, map: this.tex.smoke, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(R, 40), dm); disc.rotation.x = -Math.PI / 2; disc.renderOrder = 6; g.add(disc);
      const rm = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(R * 0.97, R, 56), rm); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; ring.renderOrder = 7; g.add(ring);
      mats.push({ m: dm, base: 0.28 }, { m: rm, base: 0.85 });
      const w = this._world(u.x, u.y); const gy = num(this.heightAt(w.x, w.z), 0);
      g.position.set(w.x, gy + 0.06, w.z);
    } else {
      const r2d = num(def.range, 0);
      if (r2d <= 0) return null;
      kind = 'range'; R = r2d * this.mapScale;
      const rm = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.01, R * 0.985), R, 72), rm); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 7; g.add(ring);
      mats.push({ m: rm, base: 0.8 });
      const w = this._world(u.x, u.y); const gy = num(this.heightAt(w.x, w.z), 0);
      g.position.set(w.x, gy + 0.06, w.z);
    }
    g.name = 'e4_casting_range';
    this.zoneGroup.add(g);
    return { group: g, mats: mats, kind: kind, L: L, W: W, R: R, u: u };
  }
  _syncCasting(game) {
    const list = (game && game.units && Array.isArray(game.units.list)) ? game.units.list : [];
    const live = new Set();
    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      if (u && u.alive && u.casting && num(u.casting.timer, 0) > 0) live.add(u);
    }
    for (const [u, v] of Array.from(this.casting.entries())) {
      if (!live.has(u)) { this._disposeObject(v.group); this.casting.delete(u); }
    }
    for (const u of live) {
      if (!this.casting.has(u)) {
        try { const v = this._makeCastingVisual(u); if (v) this.casting.set(u, v); }
        catch (e) { this._err('casting: ' + e); }
      }
    }
    this.casting.forEach((v, u) => {
      const c = u.casting || {};
      const p = c.params || {};
      const maxT = Math.max(0.001, num(c.maxTime, 0.001));
      const k = clamp(1 - num(c.timer, 0) / maxT, 0, 1);
      const pulse = 0.7 + 0.3 * Math.sin(this.clock * 11);
      for (let i = 0; i < v.mats.length; i++) {
        const e = v.mats[i];
        e.m.opacity = e.base * (0.40 + 0.60 * k) * (0.75 + 0.25 * pulse);
      }
      if (v.kind === 'line') {
        /* 蓄力條：依原版 casting.timer / maxTime 縮放能量條（視覺，不改原版） */
        v.group.rotation.y = -num(c.angle, num(u.angle, 0));
        const w = this._world(u.x, u.y); const gy = num(this.heightAt(w.x, w.z), 0);
        v.group.position.set(w.x, gy + 0.06, w.z);
      } else {
        const w = this._world(u.x, u.y); const gy = num(this.heightAt(w.x, w.z), 0);
        v.group.position.set(w.x, gy + 0.06, w.z);
      }
    });
    this.counts.castingNow = this.casting.size;
  }

  /* ---------- 每幀同步（只讀原版；不寫入） ---------- */
  sync(game, realDt) {
    try {
      this.game = game;
      if (!game) return;
      const paused = game.state === 'paused';
      const sp = clamp(num(game.speed, 1), 0.05, 4);
      let adt = paused ? 0 : num(realDt, 0.016) * sp;
      if (num(game.hitStopTimer, 0) > 0) adt *= 0.10;
      this.adt = adt;
      this.clock += adt;
      /* 1) 地形區域（原版 terrain.list） */
      this._syncTerrain(game);
      /* 2) 危險區／煙霧／陷阱（原版陣列；暫停時仍同步存在與否，時間凍結） */
      this._syncDanger(game);
      this._syncSmoke(game);
      this._syncTraps(game);
      /* 3) 投射物＋爆炸（原版 projectiles；清場時不生成爆炸） */
      this._syncProjectiles(game);
      if (game.state === 'build') this._clearTransients();
      this._syncTransients();
      /* 4) 碎片與粒子（原版 debris、particles.list） */
      this._syncDebris(game);
      this._syncParticles(game);
      /* 5) 技能範圍指示與施放中範圍（原版 skills／casting） */
      this._syncSkillFocus(game);
      this._syncCasting(game);
      /* 同步點快照：原版陣列在這一幀與圖層的對照（原版若在下一幀才增減，屬幀序差，不算孤立） */
      const nPar = (game.particles && Array.isArray(game.particles.list)) ? game.particles.list.length : 0;
      const nCast = (game.units && Array.isArray(game.units.list)) ? game.units.list.filter((u) => u && u.casting && num(u.casting.timer, 0) > 0).length : 0;
      this.syncOrig = {
        projectiles: Array.isArray(game.projectiles) ? game.projectiles.length : 0,
        dangerZones: Array.isArray(game.dangerZones) ? game.dangerZones.length : 0,
        smokeZones: Array.isArray(game.smokeZones) ? game.smokeZones.length : 0,
        traps: Array.isArray(game.traps) ? game.traps.length : 0,
        debris: Array.isArray(game.debris) ? game.debris.length : 0,
        particles: nPar,
        terrain: (game.terrain && Array.isArray(game.terrain.list)) ? game.terrain.list.length : 0,
        casting: nCast
      };
      this.syncMismatch = {
        projectiles: this.proj.size !== this.syncOrig.projectiles,
        dangerZones: this.danger.size !== this.syncOrig.dangerZones,
        smokeZones: this.smoke.size !== this.syncOrig.smokeZones,
        traps: this.trap.size !== this.syncOrig.traps,
        debris: this.debrisMesh.count !== Math.min(this.syncOrig.debris, MAX_DEBRIS),
        particles: this.counts.particlesNow !== Math.min(this.syncOrig.particles, MAX_PARTICLES),
        terrain: this.terrain.size !== this.syncOrig.terrain,
        casting: this.casting.size !== this.syncOrig.casting
      };
      this.lastState = game.state;
    } catch (e) { this._err('sync: ' + e); }
  }

  detail() {
    const out = { terrain: [], danger: [], smoke: [], trap: [], proj: [], casting: [], explosions: [], transients: this.transients.length, skill: this.skillFocusInfo, skillRadius: +this.skillFocusRadius.toFixed(3) };
    for (let i = 0; i < this.transients.length; i++) {
      const tr = this.transients[i];
      out.explosions.push({ R: +tr.r.toFixed(3), t: +tr.t.toFixed(3), dur: tr.dur });
    }
    this.terrain.forEach((v, t) => out.terrain.push({ type: t.type, x: +v.group.position.x.toFixed(3), z: +v.group.position.z.toFixed(3), R: +(v.R || 0).toFixed(3), solid: v.kind === 'solid' }));
    this.danger.forEach((v, z) => out.danger.push({ x: +v.group.position.x.toFixed(3), z: +v.group.position.z.toFixed(3), L: +(v.L || 0).toFixed(3), W: +(v.W || 0).toFixed(3), spikes: (z.spikes || []).length }));
    this.smoke.forEach((v, s) => out.smoke.push({ x: +v.group.position.x.toFixed(3), z: +v.group.position.z.toFixed(3), R: +v.maxR.toFixed(3), wall: v.wall, L: +(v.L || 0).toFixed(3), W: +(v.W || 0).toFixed(3), puffs: v.puffs.length }));
    this.trap.forEach((v, t) => out.trap.push({ x: +v.group.position.x.toFixed(3), z: +v.group.position.z.toFixed(3), R: +v.R.toFixed(3), posts: v.posts.length }));
    this.proj.forEach((v, p) => out.proj.push({ x: +(v.lastW ? v.lastW.x : 0).toFixed(3), z: +(v.lastW ? v.lastW.z : 0).toFixed(3), el: String(p.element || 'physical'), len: +(v.len || 0).toFixed(3) }));
    this.casting.forEach((v, u) => out.casting.push({ unit: String(u.name || '?'), kind: v.kind, L: +(v.L || 0).toFixed(3), W: +(v.W || 0).toFixed(3), R: +(v.R || 0).toFixed(3) }));
    return out;
  }

  stats(game) {
    const g = game || this.game;
    const listOf = (arr) => (g && Array.isArray(arr)) ? arr.length : 0;
    const nProj = listOf(g && g.projectiles), nDanger = listOf(g && g.dangerZones), nSmoke = listOf(g && g.smokeZones), nTrap = listOf(g && g.traps);
    const nDeb = listOf(g && g.debris), nPar = (g && g.particles && Array.isArray(g.particles.list)) ? g.particles.list.length : 0;
    const nTerr = (g && g.terrain && Array.isArray(g.terrain.list)) ? g.terrain.list.length : 0;
    const nCast = (g && g.units && Array.isArray(g.units.list)) ? g.units.list.filter((u) => u && u.casting && num(u.casting.timer, 0) > 0).length : 0;
    const origLive = { projectiles: nProj, dangerZones: nDanger, smokeZones: nSmoke, traps: nTrap, debris: nDeb, particles: nPar, terrain: nTerr, casting: nCast };
    const orig = this.syncOrig || origLive;
    const mismatch = this.syncMismatch || {
      projectiles: this.proj.size !== orig.projectiles, dangerZones: this.danger.size !== orig.dangerZones, smokeZones: this.smoke.size !== orig.smokeZones,
      traps: this.trap.size !== orig.traps, debris: this.debrisMesh.count !== Math.min(orig.debris, MAX_DEBRIS),
      particles: this.counts.particlesNow !== Math.min(orig.particles, MAX_PARTICLES), terrain: this.terrain.size !== orig.terrain, casting: this.casting.size !== orig.casting
    };
    return {
      gameState: g ? g.state : null,
      clock: +this.clock.toFixed(3),
      adt: +this.adt.toFixed(4),
      original: orig,
      originalLive: origLive,
      layer: { projectiles: this.proj.size, dangerZones: this.danger.size, smokeZones: this.smoke.size, traps: this.trap.size, debris: this.debrisMesh.count, particles: this.counts.particlesNow, terrain: this.terrain.size, casting: this.casting.size, explosions: this.transients.length, skillFocus: this.counts.skillFocus },
      mismatch: mismatch,
      created: { terrain: this.counts.terrainCreated, danger: this.counts.dangerCreated, smoke: this.counts.smokeCreated, trap: this.counts.trapCreated, projectile: this.counts.projCreated, explosions: this.counts.explosionsSpawned },
      disposed: { terrain: this.counts.terrainDisposed, danger: this.counts.dangerDisposed, smoke: this.counts.smokeDisposed, trap: this.counts.trapDisposed, projectile: this.counts.projDisposed, explosions: this.counts.explosionsDisposed },
      peaks: { projectiles: this.counts.maxProjectiles, smoke: this.counts.maxSmoke, danger: this.counts.maxDanger, traps: this.counts.maxTrap, particles: this.counts.maxParticles, explosions: this.counts.maxExplosions },
      skillFocus: this.skillFocusInfo, skillFocusRadius: +this.skillFocusRadius.toFixed(3),
      group: { children: this.group.children.length, terrain: this.terrainGroup.children.length, zones: this.zoneGroup.children.length, fx: this.fxGroup.children.length },
      showTerrain: this.showTerrain,
      errors: this.errors.slice(0, 5)
    };
  }

  clear() {
    for (const [, v] of Array.from(this.terrain.entries())) { this._disposeObject(v.group); this.counts.terrainDisposed++; }
    this.terrain.clear();
    for (const [, v] of Array.from(this.danger.entries())) { this._disposeObject(v.group); this.counts.dangerDisposed++; }
    this.danger.clear();
    for (const [, v] of Array.from(this.smoke.entries())) { this._disposeObject(v.group); this.counts.smokeDisposed++; }
    this.smoke.clear();
    for (const [, v] of Array.from(this.trap.entries())) { this._disposeObject(v.group); this.counts.trapDisposed++; }
    this.trap.clear();
    for (const [p, v] of Array.from(this.proj.entries())) { this._disposeObject(v.group); this.proj.delete(p); this.counts.projDisposed++; }
    for (const [, v] of Array.from(this.casting.entries())) this._disposeObject(v.group);
    this.casting.clear();
    this.clearSkillFocus();
    this._clearTransients();
    try { this.pPoints.geometry.setDrawRange(0, 0); } catch (e) {}
    this.counts.particlesNow = 0;
    try { this.debrisMesh.count = 0; } catch (e) {}
    this.counts.debrisNow = 0;
  }

  dispose() {
    this.clear();
    try { this.pPoints.geometry.dispose(); this.pMat.dispose(); } catch (e) {}
    try { this.debrisMesh.geometry.dispose(); this.debrisMat.dispose(); } catch (e) {}
    try { this.tex.smoke.dispose(); this.tex.flow.dispose(); } catch (e) {}
    try { if (this.group.parent) this.group.parent.remove(this.group); } catch (e) {}
  }
}

export default { FxLayer };
