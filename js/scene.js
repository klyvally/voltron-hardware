/* ==========================================================================
   VOLTRON 3D — Scene Three.js
   Rumah kos 3 kamar di lingkungan perkotaan. Tiap kamar: kasur, lemari,
   meja belajar + lampu meja, rak buku, kipas angin, rice cooker, laptop,
   setrika, lampu ruangan. Kabel dari master ke slave menampilkan aliran arus.
   Indikasi status dibuat tenang: TRIP = listrik kamar padam + indikator merah.
   ========================================================================== */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { ROOM_INFO } from "./config.js";

const H = 2.8;     // tinggi dinding
const T = 0.15;    // tebal dinding
const FLOOR_Y = 0.2;

export const STATUS_HEX = {
  "AMAN": 0x22c55e,
  "PERINGATAN": 0xf59e0b,
  "BAHAYA": 0xef4444,
  "MENUNGGU DATA": 0x64748b
};

const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...o });
const glowMat = (color) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0, roughness: 0.4 });

function shadowed(mesh) { mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }
function box(w, h, d, mat, x, y, z, parent) {
  const m = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat));
  m.position.set(x, y, z); parent.add(m); return m;
}
function cyl(rt, rb, h, mat, x, y, z, parent, seg = 20) {
  const m = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat));
  m.position.set(x, y, z); parent.add(m); return m;
}
function sphere(r, mat, x, y, z, parent, seg = 16) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, seg), mat);
  m.position.set(x, y, z); parent.add(m); return m;
}
function plane(w, d, mat, x, y, z, parent) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true; parent.add(m); return m;
}
function polyPath(points) {
  const p = new THREE.CurvePath();
  for (let i = 0; i < points.length - 1; i++) p.add(new THREE.LineCurve3(points[i], points[i + 1]));
  return p;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function rng(seed) { return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

/* Tekstur fasad gedung: 2x2 jendela per ubin (ubin = 4 m x 6 m). */
function makeFacadeTextures() {
  const S = 256, cell = 128;
  const facade = document.createElement("canvas"); facade.width = facade.height = S;
  const glow = document.createElement("canvas"); glow.width = glow.height = S;
  const f = facade.getContext("2d"), g = glow.getContext("2d");
  f.fillStyle = "#ffffff"; f.fillRect(0, 0, S, S);
  g.fillStyle = "#000000"; g.fillRect(0, 0, S, S);
  const rand = rng(11);
  for (let cx = 0; cx < 2; cx++) for (let cy = 0; cy < 2; cy++) {
    const x = cx * cell + 26, y = cy * cell + 30, w = cell - 52, h = cell - 52;
    f.fillStyle = "#3b4a5e"; f.fillRect(x, y, w, h);
    f.fillStyle = "#cfd6df"; f.fillRect(x - 4, y + h, w + 8, 6);
    if (rand() < 0.55) { g.fillStyle = rand() < 0.7 ? "#ffd38a" : "#bfe1ff"; g.fillRect(x, y, w, h); }
  }
  const mk = (c) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; };
  return { map: mk(facade), glow: mk(glow) };
}

/* Atap perisai (hip roof): alas w x d di y = 0, bubungan di y = h sejajar sisi terpanjang. */
function hipRoofGeometry(w, d, h) {
  const swap = d > w, W = swap ? d : w, D = swap ? w : d, r = (W - D) / 2;
  const A = [-W / 2, 0, -D / 2], B = [W / 2, 0, -D / 2], C = [W / 2, 0, D / 2], E = [-W / 2, 0, D / 2];
  const R1 = [-r, h, 0], R2 = [r, h, 0];
  const tris = [A, R1, R2, A, R2, B, E, C, R2, E, R2, R1, A, E, R1, B, R2, C];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(tris.flat(), 3));
  if (swap) geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/* Motor skuter diam (parkir), panjang ±1.9 m, moncong ke +x. */
let MOTO_MATS = null;
function parkedMoto(parent, x, z, rotY, color, stand = true) {
  const m = MOTO_MATS = MOTO_MATS || { tyre: M(0x111111), dark: M(0x1f2937), chrome: M(0xcbd5e1, { metalness: 0.8, roughness: 0.3 }), head: M(0xfff7d6) };
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; parent.add(g);
  const body = M(color, { metalness: 0.3, roughness: 0.45 });
  for (const wx of [0.66, -0.62]) { const w = cyl(0.27, 0.27, 0.09, m.tyre, wx, 0.27, 0, g, 14); w.rotation.x = Math.PI / 2; }
  box(0.75, 0.1, 0.26, m.dark, 0.05, 0.36, 0, g);                         // pijakan kaki
  box(0.6, 0.32, 0.28, body, -0.32, 0.56, 0, g);                          // bodi belakang
  box(0.6, 0.1, 0.27, m.dark, -0.28, 0.77, 0, g);                         // jok
  const shield = box(0.1, 0.62, 0.3, body, 0.5, 0.68, 0, g); shield.rotation.z = 0.3;
  box(0.05, 0.05, 0.62, m.chrome, 0.46, 1.02, 0, g);                      // setang
  box(0.07, 0.1, 0.16, m.head, 0.62, 0.93, 0, g);                         // lampu depan
  if (stand) box(0.03, 0.2, 0.03, m.dark, -0.1, 0.1, -0.12, g).rotation.x = 0.5;   // standar samping (motor parkir)
  return g;
}

/*
 * Atap perisai bergenteng dengan UV per bidang: u sepanjang lisplang, v naik searah kemiringan,
 * jadi baris genteng selalu sejajar tepi atap di keempat bidang. Alas w x d di y = 0 (w ≥ d).
 */
function tiledHipRoofGeometry(w, d, h) {
  const r = (w - d) / 2;
  const A = new THREE.Vector3(-w / 2, 0, -d / 2), B = new THREE.Vector3(w / 2, 0, -d / 2);
  const C = new THREE.Vector3(w / 2, 0, d / 2), E = new THREE.Vector3(-w / 2, 0, d / 2);
  const R1 = new THREE.Vector3(-r, h, 0), R2 = new THREE.Vector3(r, h, 0);
  // tiap bidang: titik tepi lisplang p0→p1 lalu titik bubungan; segitiga searah jarum jam dari luar
  const faces = [[E, C, R2, R1], [B, A, R1, R2], [A, E, R1], [C, B, R2]];
  const pos = [], uv = [];
  for (const f of faces) {
    const p0 = f[0], dir = f[1].clone().sub(p0).normalize();
    const UV = (p) => { const q = p.clone().sub(p0), u = q.dot(dir); return [u, q.sub(dir.clone().multiplyScalar(u)).length()]; };
    const tris = f.length === 4 ? [f[0], f[1], f[2], f[0], f[2], f[3]] : [f[0], f[1], f[2]];
    for (const p of tris) { pos.push(p.x, p.y, p.z); uv.push(...UV(p)); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

/* Tekstur genteng tanah liat: baris-baris lengkung dengan bayangan, warna sedikit bervariasi. */
function rooftileTexture() {
  const c = document.createElement("canvas"); c.width = 256; c.height = 256;
  const g = c.getContext("2d"), rnd = rng(11);
  g.fillStyle = "#9a3f1f"; g.fillRect(0, 0, 256, 256);
  const rows = 8, cols = 8, th = 256 / rows, tw = 256 / cols;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      const x = k * tw + (r % 2 ? tw / 2 : 0), y = 256 - (r + 1) * th;
      const l = 40 + rnd() * 10;
      const grd = g.createLinearGradient(x, 0, x + tw, 0);
      grd.addColorStop(0, `hsl(16, 62%, ${l - 10}%)`); grd.addColorStop(0.5, `hsl(18, 66%, ${l + 6}%)`); grd.addColorStop(1, `hsl(16, 62%, ${l - 12}%)`);
      g.fillStyle = grd;
      for (const dx of [0, -256]) g.fillRect(x + dx + 1, y, tw - 2, th);
    }
    g.fillStyle = "rgba(40,12,4,0.55)"; g.fillRect(0, 256 - r * th - 5, 256, 5);   // bayangan tepi bawah baris
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

/* Mobil diam (parkir), ukuran sama dengan mobil di jalan: 4.0 x 1.75 x 1.55 m, moncong ke +x. */
function parkedCar(parent, x, z, rotY, color) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; parent.add(g);
  const body = M(color, { metalness: 0.3, roughness: 0.4 });
  box(4.0, 0.62, 1.75, body, 0, 0.62, 0, g);
  box(2.2, 0.56, 1.58, M(0x1e293b, { metalness: 0.2, roughness: 0.15 }), -0.25, 1.21, 0, g);
  box(2.0, 0.07, 1.62, body, -0.3, 1.52, 0, g);
  for (const [wx, wz] of [[1.3, 0.78], [-1.3, 0.78], [1.3, -0.78], [-1.3, -0.78]]) {
    const w = cyl(0.33, 0.33, 0.24, M(0x111111), wx, 0.33, wz, g, 12); w.rotation.x = Math.PI / 2;
  }
  return g;
}

/* Interpolasi kubik monoton (Fritsch–Carlson) melalui (xs[i], ys[i]); turunan 0 di kedua ujung. */
function monotoneCubic(xs, ys) {
  const n = xs.length, d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] > 0 ? (d[i - 1] + d[i]) / 2 : 0;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const tau = 3 / Math.sqrt(h); m[i] = tau * a * d[i]; m[i + 1] = tau * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const hh = xs[i + 1] - xs[i], t = (x - xs[i]) / hh, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * hh * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * hh * m[i + 1];
  };
}

export class KosScene {
  constructor(container) {
    this.container = container;
    this.pickables = [];
    this.rooms = {};
    this.time = 0;
    this.userMoved = false;
    this.windowMats = [];
    this.streetBulbs = [];
    this.cars = [];

    // HP/tablet (layar sentuh atau layar kecil): resolusi & bayangan diringankan supaya tetap lancar
    this.lite = window.matchMedia("(pointer: coarse)").matches || Math.min(screen.width, screen.height) < 700;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(window.devicePixelRatio, this.lite ? 1.5 : 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = this.lite ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(r.domElement);

    this.labels = new CSS2DRenderer();
    Object.assign(this.labels.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    container.appendChild(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 250);

    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 55;
    this.controls.addEventListener("start", () => { this.tween = null; this.userMoved = true; });

    this._lights();
    this._city();
    this._house();
    this._cats();
    for (const id of [1, 2, 3]) this._room(id);
    this._master();
    this.resize();
    const home = this._homeView();
    this.camera.position.copy(home.pos);
    this.controls.target.copy(home.target);
    window.addEventListener("resize", () => this.resize());
  }

  /* ---------------------------------------------------------------- lights */
  _lights() {
    this.hemi = new THREE.HemisphereLight(0xbcd4ff, 0x3a3a3a, 1);
    this.scene.add(this.hemi);
    const d = this.sun = new THREE.DirectionalLight(0xffffff, 1.5);
    d.position.set(-12, 20, 12);
    d.castShadow = true;
    d.shadow.mapSize.set(this.lite ? 1024 : 2048, this.lite ? 1024 : 2048);
    Object.assign(d.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 70 });
    d.shadow.bias = -0.0005;
    this.scene.add(d);
  }

  /* ------------------------------------------------- lampu jalan menyala */
  /*
   * Efek cahaya tiap lampu jalan: halo di kepala lampu, kerucut cahaya tipis ke bawah, dan
   * genangan cahaya di tanah (semua blending aditif, tanpa bayangan → murah).
   * Saat malam tiba lampu menyala satu per satu: berkedip sebentar lalu terang perlahan
   * (seperti lampu jalan sungguhan); saat siang padam.
   */
  _lampTextures() {
    if (this._lampTex) return this._lampTex;
    const radial = (stops) => {
      const c = document.createElement("canvas"); c.width = c.height = 128;
      const x = c.getContext("2d"), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      for (const [o, col] of stops) gr.addColorStop(o, col);
      x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    };
    return (this._lampTex = {
      halo: radial([[0, "rgba(255,240,205,1)"], [0.18, "rgba(255,214,140,.75)"], [0.45, "rgba(255,190,110,.18)"], [1, "rgba(255,180,100,0)"]]),
      pool: radial([[0, "rgba(255,220,160,1)"], [0.35, "rgba(255,205,135,.6)"], [0.7, "rgba(255,190,120,.2)"], [1, "rgba(255,190,120,0)"]]),
    });
  }
  _lampGlow(g, bulbMat, dir) {
    const T = this._lampTextures();
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false };
    const head = new THREE.Vector3(0, 4.0, dir * 1.0);
    // halo di kepala lampu
    const haloM = new THREE.SpriteMaterial({ map: T.halo, opacity: 0, ...add });
    const halo = new THREE.Sprite(haloM); halo.scale.setScalar(1.7); halo.position.copy(head); halo.renderOrder = 3; g.add(halo);
    // kerucut cahaya: terang di atas, memudar ke tanah, pinggirnya lembut (fresnel)
    const coneM = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 }, uColor: { value: new THREE.Color(0xffd9a0) } },
      vertexShader: `varying vec2 vUv; varying float vEdge;
        void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal); vEdge = abs(dot(n, normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uOpacity; uniform vec3 uColor; varying vec2 vUv; varying float vEdge;
        void main() { float a = (0.25 + 0.75 * pow(vUv.y, 1.3)) * pow(vEdge, 1.3) * uOpacity; gl_FragColor = vec4(uColor * a, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const CH = 3.85;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.7, CH, 20, 1, true), coneM);
    cone.position.set(head.x, head.y - CH / 2, head.z); cone.renderOrder = 2; g.add(cone);
    // genangan cahaya di tanah/aspal (sedikit di atas trotoar supaya tidak tertutup)
    const poolM = new THREE.MeshBasicMaterial({ map: T.pool, opacity: 0, ...add });
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 6.4), poolM);
    pool.rotation.x = -Math.PI / 2; pool.position.set(head.x, 0.025, head.z); pool.renderOrder = 1; g.add(pool);
    halo.visible = cone.visible = pool.visible = false;
    (this.lamps = this.lamps || []).push({ bulbMat, haloM, coneM, poolM, parts: [halo, cone, pool], k: 0, t: 0, delay: 0, on: false, seed: Math.random() * 100 });
  }
  /** Mulai urutan menyala (malam) / padam (siang). instant = tanpa animasi. */
  _lampsSwitch(night, instant = false) {
    const list = this.lamps || [];
    list.forEach((L, i) => {
      L.on = night; L.t = 0;
      // menyala bergelombang dari lampu dekat rumah kos ke ujung jalan, plus sedikit acak
      L.delay = instant ? 0 : night ? 0.25 + Math.abs(L.parts[0].parent.position.x) * 0.035 + Math.random() * 0.5 : Math.random() * 0.3;
      if (instant) L.k = night ? 1 : 0;
    });
  }
  _updateLamps(dt) {
    for (const L of this.lamps || []) {
      L.t += dt;
      const t = L.t - L.delay;
      let k = L.k;
      if (L.on) {
        if (t < 0) k = L.k;
        else if (t < 0.7) {                       // berkedip sebelum stabil
          const f = Math.sin((t + L.seed) * 47) + Math.sin((t + L.seed) * 23.3);
          k = f > 0.6 ? 0.55 : f > -0.2 ? 0.12 : 0.02;
        } else k = Math.min(1, 0.35 + (t - 0.7) / 1.1);   // pemanasan: terang perlahan
      } else if (t >= 0) k = Math.max(0, L.k - dt / 0.35);
      L.k = k;
      L.bulbMat.emissiveIntensity = 0.1 + 2.3 * k;
      L.haloM.opacity = 0.95 * k;
      L.coneM.uniforms.uOpacity.value = 0.42 * k;
      L.poolM.opacity = 1.0 * k;
      const vis = k > 0.005;
      if (L.parts[0].visible !== vis) for (const p of L.parts) p.visible = vis;
    }
  }

  setNight(night) {
    const changed = this.night !== night;
    this.night = night;
    this._lampsSwitch(night, !changed);
    if (night) {
      this.scene.background = new THREE.Color(0x0d1324);
      this.scene.fog = new THREE.Fog(0x0d1324, 40, 95);
      this.hemi.intensity = 0.65; this.hemi.color.set(0x7c8fc4);
      this.sun.intensity = 0.4; this.sun.color.set(0x9db4ff);
      this.renderer.toneMappingExposure = 1.1;
    } else {
      this.scene.background = new THREE.Color(0xa9cbe8);
      this.scene.fog = new THREE.Fog(0xa9cbe8, 50, 110);
      this.hemi.intensity = 1.1; this.hemi.color.set(0xdbe8ff);
      this.sun.intensity = 1.8; this.sun.color.set(0xfff4e0);
      this.renderer.toneMappingExposure = 1.0;
    }
    for (const m of this.windowMats) m.emissiveIntensity = night ? 0.9 : 0;
    for (const m of this.signMats || []) m.emissiveIntensity = night ? 0.9 : 0.35;
    for (const m of this.streetBulbs) m.emissiveIntensity = night ? 2.2 : 0.1;
    for (const l of this.porchLights || []) l.intensity = night ? 4 : 0;
    for (const c of this.cars) c.lightMat.emissiveIntensity = night ? 2 : 0.2;
  }

  /* ------------------------------------------------------------------ kota */
  /*
   * Jalan depan  : sepanjang sumbu x, pusat z = 10.2, lebar 6  (z 7.2 .. 13.2)
   * Jalan samping: sepanjang sumbu z, pusat x = -14,  lebar 6  (x -17 .. -11)
   * Persimpangan : x -17..-11, z 7.2..13.2. Lalu lintas lajur kiri (Indonesia).
   */
  _city() {
    const s = this.scene;
    const asphalt = M(0x2f333a), walk = M(0x9ca3af), lot = M(0x8d9096), white = M(0xe5e7eb);
    const RZ = 10.2, SX = -14;
    plane(160, 160, M(0x4b5059), 0, 0, 0, s);

    // tapak kos (berhenti sebelum trotoar) + halaman depan kecil
    plane(17.5, 13, lot, 0, 0.004, -1.0, s);
    plane(5.8, 1.0, M(0x4d7a45), 3.6, 0.008, 4.85, s);
    plane(1.8, 1.1, M(0xb8ad9c), -5.6, 0.008, 4.95, s);

    // aspal
    plane(160, 6, asphalt, 0, 0.01, RZ, s);
    plane(6, 160, asphalt, SX, 0.011, 0, s);

    // marka tengah putus-putus (tidak masuk persimpangan / zebra cross)
    for (let x = -78; x <= 78; x += 3.2) if (Math.abs(x - SX) > 6.5) plane(1.5, 0.14, white, x, 0.015, RZ, s);
    for (let z = -78; z <= 78; z += 3.2) if (Math.abs(z - RZ) > 6.5) plane(0.14, 1.5, white, SX, 0.016, z, s);

    // zebra cross di keempat sisi persimpangan (garis sejajar arah kendaraan)
    for (let z = 7.55; z <= 12.9; z += 0.9) {
      plane(2.2, 0.45, white, -17.8, 0.017, z, s);    // sisi barat (menyeberangi jalan depan)
      plane(2.2, 0.45, white, -10.2, 0.017, z, s);    // sisi timur
    }
    for (let x = -16.65; x <= -11.3; x += 0.9) {
      plane(0.45, 2.2, white, x, 0.017, 6.4, s);      // sisi utara (menyeberangi jalan samping)
      plane(0.45, 2.2, white, x, 0.017, 14.0, s);     // sisi selatan
    }
    // garis henti (hanya di lajur yang mendekat)
    plane(0.3, 3, white, -19.3, 0.017, 8.7, s);       // dari barat, menuju +x
    plane(0.3, 3, white, -8.7, 0.017, 11.7, s);       // dari timur, menuju -x
    plane(3, 0.3, white, -12.5, 0.017, 4.9, s);       // dari utara, menuju +z
    plane(3, 0.3, white, -15.5, 0.017, 15.5, s);      // dari selatan, menuju -z

    // trotoar: tidak memotong jalan
    const walkSeg = (x0, x1, z0, z1) => box(x1 - x0, 0.12, z1 - z0, walk, (x0 + x1) / 2, 0.06, (z0 + z1) / 2, s);
    walkSeg(-80, -17, 5.6, 7.2);  walkSeg(-11, 80, 5.6, 7.2);       // trotoar utara jalan depan
    walkSeg(-80, -17, 13.2, 14.8); walkSeg(-11, 80, 13.2, 14.8);    // trotoar selatan jalan depan
    walkSeg(-11, -9.4, -80, 5.6);  walkSeg(-11, -9.4, 14.8, 80);    // trotoar timur jalan samping
    walkSeg(-18.6, -17, -80, 5.6); walkSeg(-18.6, -17, 14.8, 80);   // trotoar barat jalan samping

    // pagar depan kos (di dalam tapak, tidak di trotoar) + gerbang terbuka
    const fence = M(0x334155, { metalness: 0.4, roughness: 0.5 }), fenceWall = M(0xd6d3cd);
    const FZ = 5.45, capMat = M(0x9c9488);
    const pillar = (x) => {
      box(0.32, 1.4, 0.32, fenceWall, x, 0.7, FZ, s);
      box(0.4, 0.08, 0.4, capMat, x, 1.44, FZ, s);
    };
    // satu bentang pagar: dinding rendah + jeruji + 2 rel, selalu di antara dua pilar
    const fenceSpan = (x0, x1) => {
      const a = x0 + 0.16, b = x1 - 0.16, w = b - a, mid = (a + b) / 2;
      box(w, 0.5, 0.18, fenceWall, mid, 0.25, FZ, s);
      box(w, 0.04, 0.22, capMat, mid, 0.52, FZ, s);
      const n = Math.max(1, Math.round(w / 0.16));
      for (let i = 0; i <= n; i++) box(0.035, 0.66, 0.035, fence, a + (w * i) / n, 0.86, FZ, s);
      box(w, 0.05, 0.06, fence, mid, 1.19, FZ, s);
      box(w, 0.04, 0.05, fence, mid, 0.8, FZ, s);
    };
    const fenceRun = (x0, x1) => {
      const spans = Math.max(1, Math.round((x1 - x0) / 2.6));
      for (let i = 0; i <= spans; i++) pillar(x0 + ((x1 - x0) * i) / spans);
      for (let i = 0; i < spans; i++) fenceSpan(x0 + ((x1 - x0) * i) / spans, x0 + ((x1 - x0) * (i + 1)) / spans);
    };
    fenceRun(-8.75, -6.6); fenceRun(-4.6, 8.75);
    // gerbang geser, posisi terbuka: daun gerbang bersembunyi PENUH di balik bentang pagar kiri
    // (ujungnya tertutup pilar gerbang), berjalan di rel lantai yang melintasi bukaan gerbang
    const GZ = FZ - 0.3, GL = 1.8, GX = -6.84 - GL / 2;          // ujung kanan daun di x -6.84 (di balik pilar -6.6)
    const railM = M(0x6b7280, { metalness: 0.6, roughness: 0.35 });
    box(-4.76 - (-8.62), 0.03, 0.06, railM, (-8.62 + -4.76) / 2, 0.015, GZ, s);   // rel lantai
    box(0.06, 0.12, 0.12, railM, -4.8, 0.06, GZ, s);                                // stopper di pilar kanan
    const gate = new THREE.Group(); gate.position.set(GX, 0, GZ); s.add(gate);
    const gateM = M(0x1f2937, { metalness: 0.45, roughness: 0.45 });
    box(GL, 0.06, 0.05, gateM, 0, 1.2, 0, gate); box(GL, 0.06, 0.05, gateM, 0, 0.13, 0, gate);   // rangka atas & bawah
    box(GL, 0.04, 0.04, gateM, 0, 0.8, 0, gate);                                                // rel tengah
    for (const x of [-GL / 2 + 0.03, GL / 2 - 0.03]) box(0.06, 1.13, 0.05, gateM, x, 0.665, 0, gate);   // tiang ujung
    const nb = 11;
    for (let i = 1; i < nb; i++) box(0.03, 1.04, 0.03, gateM, -GL / 2 + (GL * i) / nb, 0.665, 0, gate);
    for (const x of [-GL / 2 + 0.2, GL / 2 - 0.2]) cyl(0.05, 0.05, 0.04, M(0x111111), x, 0.08, 0, gate, 10).rotation.x = Math.PI / 2;
    // lampu kecil di atas pilar gerbang
    for (const x of [-6.6, -4.6]) sphere(0.1, new THREE.MeshStandardMaterial({ color: 0xfff1c1, emissive: 0xffd88a, emissiveIntensity: 0.6, toneMapped: false }), x, 1.6, FZ, s, 10);
    // dinding samping & belakang tapak
    // dinding timur tapak berpintu kecil (z 1.4 .. 3.6) dari ujung selasar ke parkiran
    box(0.15, 1.2, 8.85, fenceWall, 8.75, 0.6, -3.025, s);
    box(0.15, 1.2, 1.85, fenceWall, 8.75, 0.6, 4.525, s);
    for (const z of [1.4, 3.6]) { box(0.28, 1.4, 0.28, fenceWall, 8.75, 0.7, z, s); box(0.36, 0.08, 0.36, capMat, 8.75, 1.44, z, s); }
    box(0.15, 1.2, 12.9, fenceWall, -8.75, 0.6, -1.0, s);
    this._parking(fenceRun, pillar, fence, fenceWall, FZ);
    box(17.65, 1.2, 0.15, fenceWall, 0, 0.6, -7.45, s);

    // pohon kota dalam pot
    const trunk = M(0x6b4a2f), crown = M(0x3f8a4e, { flatShading: true }), pot = M(0x9a8f80);
    const cityTree = (x, z, sc = 1) => {
      const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(sc); s.add(g);
      cyl(0.3, 0.3, 0.3, pot, 0, 0.15, 0, g, 10);
      cyl(0.07, 0.09, 1.4, trunk, 0, 0.9, 0, g, 6);
      const c = shadowed(new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 0), crown)); c.position.y = 2.0; g.add(c);
    };
    cityTree(2.0, 4.85, 0.85); cityTree(5.4, 4.85, 0.8);
    for (let x = -58; x <= 62; x += 8) if ((x < -22 || x > -6) && (x < -56 || x > -40) && (x < 0 || x > 7)) cityTree(x, 14.55, 0.85);   // kosongkan depan gerbang PENS & warung

    // lampu jalan (jauh dari persimpangan)
    const pole = M(0x4b5563, { metalness: 0.5, roughness: 0.4 });
    const streetLamp = (x, z, dir) => {
      const g = new THREE.Group(); g.position.set(x, 0.12, z); s.add(g);
      cyl(0.06, 0.08, 4.2, pole, 0, 2.1, 0, g, 8);
      box(0.08, 0.06, 1.1, pole, 0, 4.15, dir * 0.5, g);
      const bm = new THREE.MeshStandardMaterial({ color: 0xfff1c1, emissive: 0xffd88a, emissiveIntensity: 0, toneMapped: false });
      box(0.3, 0.1, 0.45, bm, 0, 4.07, dir * 1.0, g);
      this._lampGlow(g, bm, dir);
    };
    for (const x of [-34, -26, -3, 5, 14, 24, 34]) { streetLamp(x, 6.9, 1); streetLamp(x + 4, 13.4, -1); }
    for (const x of [-3, 5]) {
      const l = new THREE.PointLight(0xffd9a0, 0, 12, 1.6);
      l.position.set(x, 3.9, 7.9); s.add(l);
      (this.streetLights = this.streetLights || []).push(l);
    }

    // lampu lalu lintas di keempat sudut, menghadap kendaraan yang datang
    this.trafficLights = [];
    const housing = M(0x111827);
    const tlight = (x, z, faceX, faceZ, group) => {
      const g = new THREE.Group(); g.position.set(x, 0.12, z); g.rotation.y = Math.atan2(faceX, faceZ); s.add(g);
      cyl(0.07, 0.09, 3.3, pole, 0, 1.65, 0, g, 8);
      box(0.34, 0.95, 0.26, housing, 0, 3.25, 0.05, g);
      box(0.44, 1.05, 0.03, M(0x1f2937), 0, 3.25, -0.09, g);
      const lamp = (hex, y) => {
        const m = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, emissive: hex, emissiveIntensity: 0.06, toneMapped: false });
        sphere(0.1, m, 0, y, 0.19, g, 12);
        box(0.24, 0.025, 0.12, housing, 0, y + 0.12, 0.24, g);
        return m;
      };
      this.trafficLights.push({ group, R: lamp(0xff2d2d, 3.55), Y: lamp(0xffb020, 3.25), G: lamp(0x22e06b, 2.95) });
    };
    tlight(-19.0, 6.95, -1, 0, "EW");    // untuk kendaraan dari barat
    tlight(-9.0, 13.45, 1, 0, "EW");     // untuk kendaraan dari timur
    tlight(-10.75, 4.7, 0, -1, "NS");    // untuk kendaraan dari utara
    tlight(-17.25, 15.7, 0, 1, "NS");    // untuk kendaraan dari selatan
    this.tlTime = 0;
    this.signal = { EW: "G", NS: "R" };

    // gedung-gedung
    const tex = makeFacadeTextures();
    const roofMat = M(0x5b6170);
    const building = (x, z, w, d, h, color) => {
      const mats = [w, d].map((len) => {
        const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, map: tex.map.clone(),
          emissive: 0xffffff, emissiveMap: tex.glow.clone(), emissiveIntensity: 0 });
        m.map.repeat.set(Math.max(1, Math.round(len / 4)), Math.max(1, Math.round(h / 3)) / 2);
        m.emissiveMap.repeat.copy(m.map.repeat);
        m.map.needsUpdate = m.emissiveMap.needsUpdate = true;
        this.windowMats.push(m);
        return m;
      });
      const [zFace, xFace] = mats;
      const b = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [xFace, xFace, roofMat, roofMat, zFace, zFace]));
      b.position.set(x, h / 2, z); s.add(b);
      box(w * 0.3, 0.6, d * 0.25, M(0x9ca3af), x + w * 0.2, h + 0.3, z, s);
      return b;
    };
    const palette = [0xe8dcc8, 0xc9d3dc, 0xd9b9a0, 0xb8c4b0, 0xe2e2dc, 0xc7a98f, 0xaab6c8];
    const rand = rng(3);
    const col = () => palette[Math.floor(rand() * palette.length)];
    building(13.0, -1.0, 3.0, 10, 9, col());   // dipersempit: sisi baratnya (x 8.83 .. 11.4) jadi parkiran motor kos
    building(17.5, -1.5, 5.5, 11, 15, col());
    building(24.0, -0.5, 6, 12, 6, col());
    building(-5.5, -11.5, 7, 7, 12, col());
    building(1.8, -11.5, 6.5, 7, 7, col());
    building(8.8, -11.5, 6.5, 7, 18, col());
    building(15.8, -12, 6.5, 8, 10, col());
    building(-22.5, -1, 6, 9, 11, col());
    building(-22.5, -11.5, 6, 9, 16, col());
    building(-30, -5, 7, 14, 8, col());
    for (let i = 0; i < 9; i++) {
      const x = -34 + i * 7.5;
      if (Math.abs(x - SX) < 8 || x < SX) continue;  // jangan menutup jalan samping; barat = kampus PENS
      const h = 4 + rand() * 3.5, c = col();          // tetap diambil supaya warna gedung lain tidak berubah
      if (x === 3.5) { this._warung(x, 15.9); continue; }   // seberang kos: warung kelontong Madura
      building(x, 18.5, 6.8, 6, h, c);
    }
    this._campus(tex);
    this._spbu();
    this._masjid();

    // mobil: patuh lampu lalu lintas & menjaga jarak
    const carCols = [0xdc2626, 0x2563eb, 0xf5f5f4, 0x16a34a, 0x111827, 0xeab308, 0x7c3aed];
    let ci = 0;
    const car = (axis, dir, lane, pos, vmax) => {
      const g = new THREE.Group(); s.add(g);
      // ukuran mobil kecil sungguhan (1 unit = 1 m): panjang 4.0, lebar 1.75, tinggi ±1.55
      const body = M(carCols[ci++ % carCols.length], { metalness: 0.3, roughness: 0.4 });
      const glass = M(0x1e293b, { metalness: 0.2, roughness: 0.15 }), dark = M(0x1f2937), tyre = M(0x111111);
      box(4.0, 0.62, 1.75, body, 0, 0.62, 0, g);                       // bodi bawah
      box(2.2, 0.56, 1.58, glass, -0.25, 1.21, 0, g);                  // kabin berkaca
      box(2.0, 0.07, 1.62, body, -0.3, 1.52, 0, g);                    // atap
      box(0.12, 0.2, 1.78, dark, 1.98, 0.42, 0, g);                    // bumper depan
      box(0.12, 0.2, 1.78, dark, -1.98, 0.42, 0, g);                   // bumper belakang
      for (const [wx, wz] of [[1.3, 0.78], [-1.3, 0.78], [1.3, -0.78], [-1.3, -0.78]]) {
        const w = cyl(0.33, 0.33, 0.24, tyre, wx, 0.33, wz, g, 14); w.rotation.x = Math.PI / 2;
      }
      const lightMat = new THREE.MeshStandardMaterial({ color: 0xfff7d6, emissive: 0xfff2c0, emissiveIntensity: 0, toneMapped: false });
      for (const z of [0.6, -0.6]) box(0.05, 0.16, 0.36, lightMat, 2.01, 0.75, z, g);
      const brakeMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xff2020, emissiveIntensity: 0.2, toneMapped: false });
      for (const z of [0.62, -0.62]) box(0.05, 0.14, 0.32, brakeMat, -2.01, 0.78, z, g);
      g.rotation.y = axis === "x" ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2);
      // posisi titik tengah mobil saat berhenti tepat sebelum garis henti
      const stop = axis === "x" ? (dir > 0 ? -21.6 : -6.4) : (dir > 0 ? 2.6 : 17.8);
      this.cars.push({ g, axis, dir, lane, pos, speed: vmax, vmax, stop, lightMat, brakeMat, half: 2, group: axis === "x" ? "EW" : "NS" });
    };
    for (const p of [-48, -30, 6, 30]) car("x", 1, RZ - 1.5, p, 6);
    for (const p of [44, 20, -34]) car("x", -1, RZ + 1.5, p, 5.5);
    for (const p of [-44, -18]) car("z", 1, SX + 1.5, p, 5);
    for (const p of [48, 28]) car("z", -1, SX - 1.5, p, 5);

    // motor berpengendara: di sisi kiri lajur (dekat trotoar), patuh lampu, antre di belakang kendaraan depan
    const helmCols = [0xef4444, 0x111827, 0xf5f5f4, 0x2563eb, 0x16a34a, 0xfacc15];
    const shirtCols = [0x1d4ed8, 0x065f46, 0x7c2d12, 0x374151, 0xbe185d, 0x0e7490];
    const motoCols = [0x111827, 0xdc2626, 0xf5f5f4, 0x2563eb, 0x6b7280, 0x0f766e];
    let mi = 0;
    const motor = (axis, dir, pos, vmax) => {
      const g = new THREE.Group(); s.add(g);
      const k = mi++;
      parkedMoto(g, 0, 0, 0, motoCols[k % motoCols.length], false);
      const shirt = M(shirtCols[k % shirtCols.length]), pants = M(0x1f2937), skin = M(0xc68642);
      // pengendara seukuran pejalan kaki dewasa (badan 0.42 m lebar, torso 0.6 m, kepala r 0.15 + helm);
      // duduk di jok (y 0.82), condong ke depan 0.3 rad, tangan di setang, kaki di pijakan
      const torso = box(0.24, 0.6, 0.42, shirt, -0.11, 1.15, 0, g); torso.rotation.z = -0.3;
      sphere(0.075, skin, 0.0, 1.47, 0, g, 10);                                                                   // leher
      sphere(0.165, M(helmCols[k % helmCols.length], { metalness: 0.2, roughness: 0.35 }), 0.02, 1.63, 0, g, 16);  // helm
      box(0.06, 0.11, 0.24, M(0x0f172a, { roughness: 0.2 }), 0.17, 1.61, 0, g);                                    // kaca helm
      for (const sz of [-1, 1]) {
        const arm = box(0.62, 0.1, 0.1, shirt, 0.22, 1.21, sz * 0.25, g); arm.rotation.z = -0.667;                 // lengan ke setang
        sphere(0.055, skin, 0.47, 1.03, sz * 0.28, g, 8);                                                           // tangan
        box(0.42, 0.15, 0.15, pants, -0.01, 0.87, sz * 0.13, g);                                                   // paha
        box(0.14, 0.44, 0.14, pants, 0.19, 0.64, sz * 0.16, g);                                                    // betis
        box(0.25, 0.07, 0.13, M(0x111111), 0.23, 0.44, sz * 0.16, g);                                              // sepatu
      }
      const lightMat = new THREE.MeshStandardMaterial({ color: 0xfff7d6, emissive: 0xfff2c0, emissiveIntensity: 0, toneMapped: false });
      box(0.03, 0.09, 0.15, lightMat, 0.67, 0.93, 0, g);
      const brakeMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xff2020, emissiveIntensity: 0.2, toneMapped: false });
      box(0.03, 0.06, 0.16, brakeMat, -0.63, 0.66, 0, g);
      g.rotation.y = axis === "x" ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2);
      const lane = axis === "x" ? RZ - dir * 2.3 : SX + dir * 2.3;
      const carStop = axis === "x" ? (dir > 0 ? -21.6 : -6.4) : (dir > 0 ? 2.6 : 17.8);
      this.cars.push({ g, axis, dir, lane, pos, speed: vmax, vmax, stop: carStop + dir * 1.05, lightMat, brakeMat, half: 0.95, moto: true, group: axis === "x" ? "EW" : "NS" });
    };
    for (const p of [-56, 18, 44]) motor("x", 1, p, 7);
    for (const p of [58, 32, -10]) motor("x", -1, p, 6.5);
    for (const p of [-60, -30, 30]) motor("z", 1, p, 6.5);
    for (const p of [62, 38, -20]) motor("z", -1, p, 7);
    this._placeCars();
    this._pedestrians();
  }

  /* ---------------------------------------------------------- pejalan kaki */
  // Trotoar: utara jalan depan z=6.4, selatan z=14.0, timur jalan samping x=-10.2, barat x=-17.8.
  // Menyeberang hanya lewat zebra cross, dan hanya saat arus kendaraan yang dipotong sedang merah.
  _pedestrians() {
    const s = this.scene;
    const grp = this.pedGroup = new THREE.Group(); grp.visible = false; s.add(grp);
    this.peds = [];
    const NE = [-10.2, 6.4], NW = [-17.8, 6.4], SE = [-10.2, 14.0], SW = [-17.8, 14.0];
    // titik [x, z, crossing?] — crossing = arus yang dipotong pada ruas berikutnya
    const routes = [
      [[60, 6.4], [...NE, "NS"], NW, [-60, 6.4]],
      [[-60, 6.4], [...NW, "NS"], NE, [-10.2, -60]],
      [[-60, 14.0], [...SW, "NS"], [...SE, "EW"], NE, [60, 6.4]],
      [[-17.8, -60], [...NW, "EW"], SW, [-17.8, 60]],
      [[-10.2, 60], [...SE, "EW"], NE, [-10.2, -60]],
      [[60, 14.0], [...SE, "NS"], [...SW, "EW"], NW, [-60, 6.4]],
      [[-10.2, -60], NE, [60, 6.4]],
      [[-17.8, 60], [...SW, "NS"], SE, [60, 14.0]],
      [[60, 6.4], [-5.6, 6.4], [-5.6, 4.7], [-5.6, 6.4], [60, 6.4]],   // mampir ke gerbang kos
      [[-60, 14.0], [...SW, "EW"], [...NW, "NS"], NE, [60, 6.4]],
    ];
    const shirts = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0xe5e7eb, 0x8b5cf6, 0xec4899, 0x0ea5e9, 0x84cc16, 0xf97316];
    const pants = [0x1f2937, 0x334155, 0x1e3a8a, 0x44403c, 0x0f172a];
    const skins = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524];
    const rand = rng(11);
    [...routes, ...routes].forEach((route, i) => {          // 2 orang per rute, posisi awal acak
      const off = (rand() - 0.5) * 0.16;          // geser sedikit supaya tidak berimpit
      const pts = route.map(([x, z, cross]) => ({ x: x + off, z: z + off, cross }));
      const g = new THREE.Group(); grp.add(g);
      const shirt = M(shirts[(i * 3) % shirts.length]), pant = M(pants[i % pants.length]), skin = M(skins[(i * 7) % skins.length]);
      const hair = M(0x1c1917);
      const leg = (x) => { const p = new THREE.Group(); p.position.set(x, 0.82, 0); g.add(p); box(0.13, 0.8, 0.15, pant, 0, -0.4, 0, p); box(0.14, 0.07, 0.24, M(0x111111), 0, -0.79, 0.04, p); return p; };
      const arm = (x) => { const p = new THREE.Group(); p.position.set(x, 1.42, 0); g.add(p); box(0.1, 0.6, 0.12, shirt, 0, -0.3, 0, p); sphere(0.055, skin, 0, -0.62, 0, p, 8); return p; };
      const L = leg(-0.09), R = leg(0.09), LA = arm(-0.26), RA = arm(0.26);
      box(0.42, 0.62, 0.24, shirt, 0, 1.15, 0, g);
      sphere(0.15, skin, 0, 1.66, 0, g, 12);
      const h = sphere(0.155, hair, 0, 1.71, -0.02, g, 12); h.scale.set(1, 0.7, 1);
      if (i % 3 === 0) box(0.3, 0.36, 0.12, M(0x374151), 0, 1.18, -0.18, g);          // tas punggung
      g.scale.setScalar(0.9 + rand() * 0.1);                 // tinggi ±1.67–1.86 m
      // panjang total untuk menyebar posisi awal
      const seg = [];
      for (let k = 0; k < pts.length - 1; k++) seg.push(Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z));
      let start = rand() * seg.reduce((a, b) => a + b, 0) * 0.9, k = 0;
      while (start > seg[k]) { start -= seg[k]; k++; }
      // jangan mulai di tengah zebra
      if (pts[k].cross) start = 0;
      this.peds.push({ g, L, R, LA, RA, pts, seg, k, d: start, speed: 1.15 + rand() * 0.45, phase: rand() * 6, waiting: false });
    });
    this._placePeds(0);
  }

  // aman menyeberang bila arus yang dipotong merah cukup lama dan tak ada mobil di zebra
  _pedSafe(conflict, p0) {
    const t = this.tlTime;
    // mulai ≥1 dtk setelah merah, dan harus sudah sampai seberang (±7 dtk) sebelum arus itu hijau lagi
    const timeOk = conflict === "EW" ? (t >= 12.5 && t <= 19.5) : (t >= 26 || t <= 6.5);
    if (!timeOk) return false;
    const axis = conflict === "EW" ? "x" : "z", at = conflict === "EW" ? p0.x : p0.z;
    for (const c of this.cars) {
      if (c.axis !== axis) continue;
      const ahead = c.dir * (at - c.pos);              // jarak mobil ke zebra (>0 = belum lewat)
      if (Math.abs(ahead) < 3.4) return false;         // badan mobil (±2 m) masih di atas/dekat zebra
      if (ahead > 0 && ahead < 14 && c.speed > 0.3) return false;   // masih melaju mendekat
    }
    return true;
  }

  _placePeds(dt) {
    for (const p of this.peds) {
      const a = p.pts[p.k], b = p.pts[p.k + 1];
      if (dt > 0) {
        if (p.d === 0 && a.cross && !this._pedSafe(a.cross, a)) p.waiting = true;
        else {
          p.waiting = false;
          p.d += p.speed * dt;
          if (p.d >= p.seg[p.k]) {
            p.d -= p.seg[p.k]; p.k++;
            if (p.k >= p.seg.length) { p.k = 0; p.d = 0; }
            if (p.pts[p.k].cross) p.d = 0;      // berhenti dulu di tepi zebra
          }
        }
      }
      const A = p.pts[p.k], B = p.pts[p.k + 1], f = p.d / p.seg[p.k];
      p.g.position.set(A.x + (B.x - A.x) * f, 0.12, A.z + (B.z - A.z) * f);
      p.g.rotation.y = Math.atan2(B.x - A.x, B.z - A.z);
      if (!p.waiting) p.phase += dt * p.speed * 5.2;
      const sw = p.waiting ? 0 : Math.sin(p.phase) * 0.55;
      p.L.rotation.x = sw; p.R.rotation.x = -sw; p.LA.rotation.x = -sw * 0.8; p.RA.rotation.x = sw * 0.8;
    }
  }

  setPedestrians(on) { if (this.pedGroup) this.pedGroup.visible = on; }

  /* ---------------------------------------------------------- kampus PENS */
  /*
   * Blok barat daya perempatan: x -78 .. -19.6, z 15.6 .. 72 (selatan jalan depan, barat jalan samping).
   * Gaya mengikuti foto kampus: menara utama putih dengan fasad kaca biru, gedung bertingkat beratap biru,
   * kompleks gedung 3 lantai beratap genteng oranye mengelilingi lapangan merah, parkir beratap panel
   * surya, menara telekomunikasi merah-putih, kolam, dan banyak pohon.
   */
  _campus(tex) {
    const s = this.scene;
    const X0 = -78, X1 = -19.6, Z0 = 15.6, Z1 = 72;
    // Tata letak gedung dicerminkan (X) supaya, dilihat dari jalan depan, gerbang + menara ada di KANAN
    // dan kompleks beratap oranye di kiri — sesuai foto kampus.
    const X = (x) => -81.6 - x;
    const white = 0xf1efe9, grass = M(0x4f8a46), paving = M(0xb9b2a6), asphalt = M(0x3a3e45);
    const terracotta = M(0xd4682f, { flatShading: true, side: THREE.DoubleSide });
    const blueRoof = M(0x4f8fd6, { flatShading: true, side: THREE.DoubleSide });
    const metal = M(0x4b5563, { metalness: 0.5, roughness: 0.4 });
    const logoTex = new THREE.TextureLoader().load("assets/logo-pens.png");
    logoTex.colorSpace = THREE.SRGBColorSpace; logoTex.anisotropy = 4;

    plane(X1 - X0, Z1 - Z0, grass, (X0 + X1) / 2, 0.006, (Z0 + Z1) / 2, s);

    // material fasad berjendela (menyala saat malam) — ubin tekstur = 4 m x 6 m (2 lantai)
    const facade = (color, len, h, o = {}) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, map: tex.map.clone(),
        emissive: 0xffffff, emissiveMap: tex.glow.clone(), emissiveIntensity: 0, ...o });
      m.map.repeat.set(Math.max(1, Math.round(len / 4)), Math.max(1, Math.round(h / 3)) / 2);
      m.emissiveMap.repeat.copy(m.map.repeat);
      m.map.needsUpdate = m.emissiveMap.needsUpdate = true;
      this.windowMats.push(m);
      return m;
    };
    const block = (x, z, w, d, h, color = white, roofMat = null) => {
      const fx = facade(color, d, h), fz = facade(color, w, h), top = M(0xc9c4ba);
      const b = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [fx, fx, top, top, fz, fz]));
      b.position.set(X(x), h / 2, z); s.add(b);
      if (roofMat) {
        const r = new THREE.Mesh(hipRoofGeometry(w + 1.0, d + 1.0, Math.min(w, d) * 0.32), roofMat);
        r.position.set(X(x), h, z); r.castShadow = true; s.add(r);
      }
      return b;
    };

    // ---- pagar depan (gerbang di x ≈ -51.6) + pagar timur sepanjang jalan samping
    const wallMat = M(0xd6d3cd), railMat = M(0x1f2937, { metalness: 0.4, roughness: 0.5 });
    const fenceX = (x0, x1, z) => {
      box(x1 - x0, 0.55, 0.25, wallMat, (x0 + x1) / 2, 0.28, z, s);
      box(x1 - x0, 0.06, 0.06, railMat, (x0 + x1) / 2, 1.35, z, s);
      box(x1 - x0, 0.05, 0.05, railMat, (x0 + x1) / 2, 0.95, z, s);
      const n = Math.max(1, Math.round((x1 - x0) / 2.5));
      for (let i = 0; i <= n; i++) box(0.3, 1.5, 0.3, wallMat, x0 + ((x1 - x0) * i) / n, 0.75, z, s);
    };
    const fenceZ = (z0, z1, x) => {
      box(0.25, 0.55, z1 - z0, wallMat, x, 0.28, (z0 + z1) / 2, s);
      box(0.06, 0.06, z1 - z0, railMat, x, 1.35, (z0 + z1) / 2, s);
      box(0.05, 0.05, z1 - z0, railMat, x, 0.95, (z0 + z1) / 2, s);
      const n = Math.max(1, Math.round((z1 - z0) / 2.5));
      for (let i = 0; i <= n; i++) box(0.3, 1.5, 0.3, wallMat, x, 0.75, z0 + ((z1 - z0) * i) / n, s);
    };
    const GX = X(-30), G0 = GX - 3.6, G1 = GX + 3.6;            // gerbang: x -55.2 .. -48
    fenceX(X0, GX - 7.6, Z0); fenceX(GX + 7.6, X1, Z0); fenceZ(Z0, Z1, X1);
    // ---- gapura PENS terbaru: pilar miring (keramik abu, segitiga biru, strip oranye) + kanopi kantilever + logo
    this._campusGate(GX, Z0 + 0.6);
    // palang pintu (lajur masuk) + pembatas jalan oranye-putih di tengah jalan masuk
    box(0.3, 1.1, 0.3, M(0xe5e7eb), G1 - 0.4, 0.55, 18.2, s);
    box(3.4, 0.12, 0.12, M(0xef4444), G1 - 0.4 - 1.75, 1.0, 18.2, s);
    const barrierCols = [M(0xf97316), M(0xf1f5f9)];
    for (let i = 0; i < 5; i++) box(0.5, 0.8, 1.0, barrierCols[i % 2], GX, 0.4, 17.4 + i * 1.05, s);
    block(-35.2, 20.6, 2.4, 2.4, 2.8, 0xe5e7eb, blueRoof);       // pos satpam

    // ---- jalan masuk, plaza depan menara, area parkir
    plane(7.2, 9.4, asphalt, GX, 0.012, 20.3, s);
    plane(14, 4, paving, X(-32), 0.013, 26.5, s);
    plane(6.5, 11, asphalt, X(-23.4), 0.012, 22.5, s);
    for (let i = 0; i <= 4; i++) plane(4.6, 0.08, M(0xe5e7eb), X(-23.4), 0.016, 17.4 + i * 2.5, s);   // marka slot
    const panel = M(0x1e3a5f, { metalness: 0.6, roughness: 0.25 });                                  // atap panel surya
    box(6.2, 0.14, 10.4, panel, X(-23.4), 2.7, 22.5, s);
    for (const [px, pz] of [[-26.3, 17.6], [-26.3, 27.4], [-20.5, 17.6], [-20.5, 27.4], [-26.3, 22.5], [-20.5, 22.5]]) box(0.14, 2.7, 0.14, metal, X(px), 1.35, pz, s);
    [0xf5f5f4, 0x111827, null, 0x9ca3af].forEach((c, i) => {            // slot ke-3 kosong
      if (c !== null) parkedCar(s, X(-23.4), 18.65 + i * 2.5, i % 2 ? Math.PI : 0, c);
    });

    // ---- menara utama (± 9 lantai): dilihat dari jalan, fasad kaca biru di KIRI dan pilar abu-abu
    //      polos di KANAN dengan logo PENS di puncaknya (sesuai foto). Menghadap -z, jadi kanan penonton = -x.
    const TX = X(-33), TZ = 32, TW = 9, TD = 9, TH = 30, FRONT = TZ - TD / 2;
    block(-33, TZ, TW, TD, TH, white);
    const glass = facade(0x4f8fd0, 5, TH, { metalness: 0.35, roughness: 0.25 });
    box(5.2, TH - 1.5, 0.4, glass, TX + 1.3, (TH - 1.5) / 2 + 0.6, FRONT - 0.15, s);
    box(TW + 0.4, 0.5, TD + 0.4, M(0xd6d3cd), TX, TH + 0.25, TZ, s);
    box(5, 2.4, 5, M(0xe5e7eb), TX + 0.5, TH + 1.7, TZ + 0.5, s);
    box(3.3, TH, 0.3, M(0xd9dcdf, { roughness: 0.6 }), TX - 2.9, TH / 2, FRONT - 0.1, s);   // pilar abu-abu kanan
    const logoMat = new THREE.MeshStandardMaterial({ map: logoTex, transparent: true, alphaTest: 0.05,
      emissive: 0xffffff, emissiveMap: logoTex, emissiveIntensity: 0 });
    this.windowMats.push(logoMat);                                              // logo ikut menyala saat malam
    const logo = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), logoMat);
    logo.rotation.y = Math.PI; logo.position.set(TX - 2.9, TH - 2.0, FRONT - 0.27); s.add(logo);
    box(8, 0.25, 3.2, M(0xe5e7eb), TX, 3.6, FRONT - 1.6, s);                  // kanopi lobi
    for (const x of [TX - 3.6, TX + 3.6]) box(0.25, 3.6, 0.25, M(0xd6d3cd), x, 1.8, FRONT - 3.0, s);

    // ---- gedung lain
    block(-38.5, 43, 13, 9, 18, white, blueRoof);              // bertingkat, atap biru
    block(-24.5, 35, 7, 7, 7, white, terracotta);
    block(-24.5, 44.5, 7, 6, 7, white, terracotta);
    block(-51, 20, 20, 5, 10.5, white, terracotta);            // kompleks 3 lantai mengelilingi lapangan
    block(-51, 35, 20, 5, 10.5, white, terracotta);
    block(-58.5, 27.5, 5, 10, 10.5, white, terracotta);
    block(-43.5, 27.5, 5, 10, 10.5, white, terracotta);
    block(-53, 46, 14, 6, 7, white, terracotta);
    plane(10, 7.4, M(0xa8473b), X(-51), 0.012, 27.5, s);       // lapangan merah
    const line = M(0xf1f5f9);
    for (const [w, d, x, z] of [[9.2, 0.08, -51, 24.2], [9.2, 0.08, -51, 30.8], [0.08, 6.6, -55.6, 27.5], [0.08, 6.6, -46.4, 27.5], [0.08, 6.6, -51, 27.5]])
      plane(w, d, line, X(x), 0.016, z, s);
    box(0.06, 1.0, 6.8, M(0x111827), X(-51), 0.5, 27.5, s);    // net

    // ---- kolam & menara telekomunikasi merah-putih
    const pond = new THREE.Mesh(new THREE.CircleGeometry(1, 40), M(0x4b8fb3, { metalness: 0.2, roughness: 0.15 }));
    pond.rotation.x = -Math.PI / 2; pond.scale.set(4.2, 2.6, 1); pond.position.set(X(-27), 0.014, 50.5); s.add(pond);
    const red = M(0xd62d20), wh = M(0xf3f4f6), CTX = X(-21.6);
    for (let i = 0; i < 8; i++) {
      const r0 = 0.75 - i * 0.075, r1 = 0.75 - (i + 1) * 0.075;
      cyl(r1, r0, 3, i % 2 ? wh : red, CTX, 1.5 + i * 3, 50, s, 4).rotation.y = Math.PI / 4;
    }
    cyl(0.04, 0.04, 3, metal, CTX, 25.5, 50, s, 6);
    sphere(0.14, new THREE.MeshStandardMaterial({ color: 0xff3030, emissive: 0xff2020, emissiveIntensity: 2, toneMapped: false }), CTX, 27.1, 50, s, 10);

    // ---- pepohonan rimbun (area terlarang ditulis dalam koordinat sebelum dicerminkan)
    const trunk = M(0x6b4a2f), crowns = [M(0x3f8a4e, { flatShading: true }), M(0x2f7a43, { flatShading: true }), M(0x4a9a52, { flatShading: true })];
    const rand = rng(29);
    const blocked = [[-61, -41, 17.5, 37.5], [-39, -28.5, 24.5, 36.5], [-45, -32, 38.5, 47.5], [-33.6, -19.8, 15.6, 28],
      [-28, -21, 31.5, 47.5], [-60, -46, 43, 49], [-31.5, -20, 47.5, 54], [-43, -33.6, 15.6, 22.5]];
    const free = (x, z) => !blocked.some(([a, b, c, d]) => x > a - 1.2 && x < b + 1.2 && z > c - 1.2 && z < d + 1.2);
    const tree = (x, z, sc) => {
      cyl(0.16 * sc, 0.22 * sc, 2.2 * sc, trunk, x, 1.1 * sc, z, s, 6);
      const c = shadowed(new THREE.Mesh(new THREE.IcosahedronGeometry(1.7 * sc, 1), crowns[Math.floor(rand() * 3)]));
      c.position.set(x, 3.2 * sc, z); c.scale.y = 0.85; s.add(c);
    };
    let placed = 0;
    for (let tries = 0; tries < 3000 && placed < 120; tries++) {
      const x = X0 + 1.5 + rand() * (X1 - X0 - 3), z = Z0 + 1.5 + rand() * (Z1 - Z0 - 3);
      if (!free(X(x), z)) continue;
      tree(x, z, 0.85 + rand() * 0.5); placed++;
    }
  }

  /* ---------------------------------------------------------- Masjid */
  /*
   * Masjid besar di lahan kosong utara jalan depan, seberang kampus PENS (tapak x -76 .. -35.6, z -28 .. 4.7).
   * Ruang salat ±16 x 16 m (skala K = 0.8) berkubah hijau + 4 kubah kecil di sudut, mihrab menonjol di barat (arah kiblat),
   * serambi berpilar di timur, 2 menara ±24 m di sisi timur, gapura bernama di jalan depan, parkir di selatan.
   * Malam: jendela menyala hangat, kubah & dinding tersorot lembut, lampu menara & papan nama menyala.
   */
  _masjid() {
    const s = this.scene;
    const g = new THREE.Group(); s.add(g);
    const HX = -60, HZ = -13, HW = 20, HH = 8;                 // ruang salat: x -70 .. -50, z -23 .. -3
    const wallM = M(0xf4f1ea, { emissive: 0x3a352c, emissiveIntensity: 0 });   // tersorot saat malam
    const domeM = M(0x1f8a5b, { roughness: 0.35, metalness: 0.25, emissive: 0x0d4a30, emissiveIntensity: 0 });
    const greenM = M(0x166c47, { roughness: 0.5 });
    const goldM = M(0xd4a52c, { metalness: 0.8, roughness: 0.3 });
    const trimM = M(0xd9cfbd), floorM = M(0xd8d2c6), paving = M(0xc9c2b4), asphalt = M(0x3a3e45);
    const grass = M(0x4f8a46), woodM = M(0x6b3f22, { roughness: 0.6 });
    const winM = new THREE.MeshStandardMaterial({ color: 0x1d3b33, roughness: 0.2, metalness: 0.3, emissive: 0xffd08a, emissiveIntensity: 0 });
    [wallM, domeM, winM].forEach((m) => this.windowMats.push(m));   // windowMats: emissive 0.9 saat malam

    // ---- tapak: paving, rumput tepi, parkir aspal, jalan masuk memotong trotoar
    plane(40.4, 32.7, paving, -55.8, 0.007, -11.65, g);
    plane(4.6, 31.6, grass, -73.4, 0.009, -12.2, g);
    plane(36, 3.2, grass, -55.8, 0.009, -26.2, g);
    plane(22, 5.6, asphalt, -61, 0.011, 1.6, g);
    for (let x = -71; x <= -51; x += 2.5) plane(0.08, 4.4, M(0xe5e7eb), x, 0.015, 1.6, g);
    plane(8, 1.62, asphalt, -46, 0.125, 6.4, g);

    // ---- pagar keliling (gapura di x -50 .. -42)
    const wallFence = M(0xd6d3cd), rail = M(0x1f2937, { metalness: 0.4, roughness: 0.5 });
    const fence = (x0, z0, x1, z1) => {
      const len = Math.hypot(x1 - x0, z1 - z0), f = new THREE.Group();
      f.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2); f.rotation.y = -Math.atan2(z1 - z0, x1 - x0); g.add(f);
      box(len, 0.55, 0.25, wallFence, 0, 0.28, 0, f);
      box(len, 0.06, 0.06, rail, 0, 1.35, 0, f); box(len, 0.05, 0.05, rail, 0, 0.95, 0, f);
      const n = Math.max(1, Math.round(len / 2.5));
      for (let i = 0; i <= n; i++) box(0.3, 1.5, 0.3, wallFence, -len / 2 + (len * i) / n, 0.75, 0, f);
    };
    fence(-76, 4.7, -50.6, 4.7); fence(-41.4, 4.7, -35.6, 4.7);
    fence(-35.6, 4.7, -35.6, -28); fence(-76, -28, -35.6, -28); fence(-76, -28, -76, 4.7);

    // ---- gapura: 2 pilar berkubah kecil + balok bernama
    const canvasTex = (w, h, draw) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      draw(c.getContext("2d"), w, h);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      return t;
    };
    const halfDome = (r, mat, x, y, z, parent, sy = 1, seg = 24) => {
      const d = shadowed(new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(6, seg / 2), 0, Math.PI * 2, 0, Math.PI / 2), mat));
      d.position.set(x, y, z); d.scale.y = sy; parent.add(d); return d;
    };
    const crescent = (x, y, z, sc, parent) => {
      const c = new THREE.Mesh(new THREE.TorusGeometry(0.42 * sc, 0.07 * sc, 6, 18, Math.PI * 1.45), goldM);
      c.position.set(x, y, z); c.rotation.z = -Math.PI * 1.225; parent.add(c);
      const c2 = c.clone(); c2.rotation.y = Math.PI / 2; parent.add(c2);    // terlihat dari segala arah
    };
    const finial = (x, y, z, sc, parent) => {
      cyl(0.05 * sc, 0.08 * sc, 0.9 * sc, goldM, x, y + 0.45 * sc, z, parent, 8);
      sphere(0.2 * sc, goldM, x, y + 0.75 * sc, z, parent, 12);
      crescent(x, y + 1.45 * sc, z, sc, parent);
    };
    for (const px of [-50.3, -41.7]) {
      box(1.1, 4.6, 1.1, wallM, px, 2.3, 4.7, g);
      box(1.4, 0.3, 1.4, trimM, px, 4.75, 4.7, g);
      halfDome(0.6, domeM, px, 4.9, 4.7, g, 1.2, 16);
      finial(px, 5.6, 4.7, 0.6, g);
    }
    const signTex = canvasTex(1024, 128, (x2, w, h) => {
      x2.fillStyle = "#166c47"; x2.fillRect(0, 0, w, h);
      x2.strokeStyle = "#d4a52c"; x2.lineWidth = 8; x2.strokeRect(8, 8, w - 16, h - 16);
      x2.fillStyle = "#fff6d8"; x2.font = "bold 66px sans-serif"; x2.textAlign = "center"; x2.textBaseline = "middle";
      x2.fillText("MASJID AL-IKHLAS", w / 2, h / 2 + 3);
    });
    const signM = new THREE.MeshStandardMaterial({ map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.35, toneMapped: false });
    this.signMats = [...(this.signMats || []), signM];
    box(7.6, 1.0, 0.5, greenM, -46, 4.0, 4.7, g);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 0.9), signM); sign.position.set(-46, 4.0, 4.96); g.add(sign);

    // bangunan diperkecil (K) terhadap titik tengahnya; tapak, pagar, gapura & kendaraan tetap skala asli
    const K = 0.8;
    const pivot = (x, z) => {
      const p = new THREE.Group(); p.position.set(x, 0, z); p.scale.setScalar(K); g.add(p);
      const q = new THREE.Group(); q.position.set(-x, 0, -z); p.add(q); return q;
    };
    const b = pivot(HX, HZ);

    // ---- ruang salat
    box(HW + 1.2, 0.45, HW + 1.2, floorM, HX, 0.225, HZ, b);                         // lantai bertangga
    box(HW, HH, HW, wallM, HX, HH / 2 + 0.45, HZ, b);
    box(HW + 0.6, 0.35, HW + 0.6, greenM, HX, HH - 0.2, HZ, b);                     // list hijau
    box(HW + 1.0, 0.5, HW + 1.0, trimM, HX, HH + 0.6, HZ, b);                       // lis atap
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(1.1, HH + 0.6, 1.1, trimM, HX + dx * HW / 2, (HH + 0.6) / 2 + 0.45, HZ + dz * HW / 2, b);   // pilar sudut

    // jendela & pintu lengkung per sisi (grup diputar: +z lokal = arah luar dinding)
    const archShape = (w, h) => {
      const sh = new THREE.Shape(), r = w / 2;
      sh.moveTo(-r, 0); sh.lineTo(r, 0); sh.lineTo(r, h - r);
      sh.absarc(0, h - r, r, 0, Math.PI, false); sh.lineTo(-r, 0);
      return new THREE.ShapeGeometry(sh, 12);
    };
    const face = (rotY, nx, nz) => {
      const f = new THREE.Group(); f.rotation.y = rotY;
      f.position.set(HX + nx * (HW / 2 + 0.02), 0.45, HZ + nz * (HW / 2 + 0.02)); b.add(f); return f;
    };
    const winLow = archShape(1.3, 3.0), winHigh = archShape(0.9, 1.6), doorG = archShape(2.0, 3.6);
    const frameLow = archShape(1.6, 3.3), frameDoor = archShape(2.4, 3.9);
    const addArch = (geo, mat, x, y, parent, dz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, dz); parent.add(m); return m; };
    const sides = [[0, 0, 1], [Math.PI, 0, -1], [Math.PI / 2, 1, 0], [-Math.PI / 2, -1, 0]];   // selatan, utara, timur, barat
    for (const [rotY, nx, nz] of sides) {
      const f = face(rotY, nx, nz);
      for (let i = -2; i <= 2; i++) {
        const x = i * 3.4;
        if (nx === -1 && i === 0) continue;                                        // tengah barat = mihrab
        if (nx === 1 && Math.abs(i) <= 1) {                                         // timur: 3 pintu ke serambi
          addArch(frameDoor, trimM, x, 0.0, f, 0.005); addArch(doorG, woodM, x, 0.0, f, 0.012);
        } else {
          addArch(frameLow, trimM, x, 1.0, f, 0.005); addArch(winLow, winM, x, 1.15, f, 0.012);
        }
        addArch(winHigh, winM, x, 5.0, f, 0.012);
      }
    }

    // mihrab menonjol ke barat (kiblat)
    box(3.2, 6.2, 2.6, wallM, HX - HW / 2 - 1.3, 3.55, HZ, b);
    box(3.6, 0.3, 3.0, greenM, HX - HW / 2 - 1.3, 6.8, HZ, b);
    halfDome(1.4, domeM, HX - HW / 2 - 1.3, 6.95, HZ, b, 1.15, 20);
    finial(HX - HW / 2 - 1.3, 8.5, HZ, 0.7, b);

    // kubah utama di atas drum berjendela + 4 kubah kecil di sudut atap
    const roofY = HH + 0.85;
    cyl(6.4, 6.6, 0.4, trimM, HX, roofY + 0.2, HZ, b, 40);
    cyl(6.0, 6.0, 2.2, wallM, HX, roofY + 1.5, HZ, b, 40);
    for (let i = 0; i < 16; i++) {                                                  // jendela drum
      const a = (i / 16) * Math.PI * 2, w = new THREE.Mesh(winHigh, winM);
      w.position.set(HX + Math.sin(a) * 6.02, roofY + 0.75, HZ + Math.cos(a) * 6.02); w.rotation.y = a; b.add(w);
    }
    cyl(6.25, 6.25, 0.35, greenM, HX, roofY + 2.7, HZ, b, 40);
    halfDome(6.0, domeM, HX, roofY + 2.85, HZ, b, 1.15, 40);
    finial(HX, roofY + 2.85 + 6.9, HZ, 1.6, b);
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const cx = HX + dx * 8.3, cz = HZ + dz * 8.3;
      cyl(1.25, 1.25, 1.3, wallM, cx, roofY + 0.65, cz, b, 16);
      cyl(1.4, 1.4, 0.2, greenM, cx, roofY + 1.35, cz, b, 16);
      halfDome(1.25, domeM, cx, roofY + 1.45, cz, b, 1.2, 18);
      finial(cx, roofY + 1.45 + 1.5, cz, 0.6, b);
    }

    // ---- serambi timur: lantai, 6 pilar, atap datar berlis hijau
    const PX0 = HX + HW / 2, PD = 4.6, PXc = PX0 + PD / 2;
    box(PD, 0.45, HW + 0.6, floorM, PXc, 0.225, HZ, b);
    for (let i = 0; i < 6; i++) cyl(0.26, 0.3, 4.6, trimM, PX0 + PD - 0.5, 2.75, HZ - HW / 2 + 0.6 + (i * (HW - 1.2)) / 5, b, 12);
    box(PD + 0.3, 0.45, HW + 0.9, wallM, PXc, 5.28, HZ, b);
    box(0.3, 0.5, HW + 0.9, greenM, PX0 + PD + 0.15, 5.1, HZ, b);
    for (const dz of [-1, 1]) {                                                    // tangga depan serambi
      for (let k = 0; k < 2; k++) box(0.5, 0.15 * (k + 1), 3, floorM, PX0 + PD + 0.25 + (1 - k) * 0.5, 0.075 * (k + 1), HZ + dz * 5, b);
    }

    // ---- 2 menara di sisi timur (dekat gapura & di utara)
    const minaret = (mx, mz) => {
      const m = pivot(mx, mz);
      box(2.8, 5, 2.8, wallM, mx, 2.5, mz, m);
      box(3.1, 0.35, 3.1, greenM, mx, 5.1, mz, m);
      cyl(0.95, 1.15, 17, wallM, mx, 13.75, mz, m, 8);
      // cincin hijau mengikuti jari-jari batang yang mengecil ke atas (1.15 di y 5.25 -> 0.95 di y 22.25) + 0.08,
      // supaya tidak tenggelam di dalam batang (z-fighting)
      for (const y of [11, 17]) { const r = 1.15 - ((y - 5.25) / 17) * 0.2 + 0.08; cyl(r, r, 0.3, greenM, mx, y, mz, m, 8); }
      cyl(1.75, 1.35, 0.45, trimM, mx, 22.4, mz, m, 12);                          // balkon
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        box(0.06, 0.7, 0.06, rail, mx + Math.cos(a) * 1.65, 22.95, mz + Math.sin(a) * 1.65, m);
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.65, 0.05, 6, 24), rail);
      ring.rotation.x = Math.PI / 2; ring.position.set(mx, 23.3, mz); m.add(ring);
      cyl(0.75, 0.85, 3.6, wallM, mx, 24.4, mz, m, 8);
      const lampM = new THREE.MeshStandardMaterial({ color: 0xe6fff2, emissive: 0x7dffc0, emissiveIntensity: 0, toneMapped: false });
      cyl(0.8, 0.8, 0.25, lampM, mx, 25.9, mz, m, 8);
      this.streetBulbs.push(lampM);
      const cone = shadowed(new THREE.Mesh(new THREE.ConeGeometry(1.0, 3.4, 8), domeM));
      cone.position.set(mx, 27.9, mz); m.add(cone);
      finial(mx, 29.5, mz, 0.9, m);
    };
    minaret(-38.6, 1.6); minaret(-38.6, -24.2);

    // ---- pepohonan tepi barat & utara, lampu halaman saat malam
    const trunk = M(0x6b4a2f), crown = M(0x3f8a4e, { flatShading: true });
    const tree = (x, z, sc) => {
      cyl(0.16 * sc, 0.22 * sc, 2.2 * sc, trunk, x, 1.1 * sc, z, g, 6);
      const c = shadowed(new THREE.Mesh(new THREE.IcosahedronGeometry(1.6 * sc, 1), crown));
      c.position.set(x, 3.1 * sc, z); c.scale.y = 0.85; g.add(c);
    };
    for (const z of [-24, -19, -7, -1]) tree(-73.6, z, 0.95);   // sela di depan mihrab
    for (let x = -66; x <= -42; x += 6) tree(x, -26.3, 0.9);
    if (!this.lite) {
      for (const [lx, lz] of [[-43, -8], [-43, -18], [-60, 0]]) {
        const l = new THREE.PointLight(0xffe2b0, 0, 16, 1.5);
        l.position.set(lx, 4.5, lz); g.add(l);
        (this.streetLights = this.streetLights || []).push(l);
      }
    }

    // ---- jamaah parkir: beberapa mobil & motor
    parkedCar(g, -69.75, 1.7, Math.PI / 2, 0xf5f5f4);
    parkedCar(g, -64.75, 1.7, Math.PI / 2, 0x111827);
    parkedCar(g, -57.25, 1.7, -Math.PI / 2, 0x9ca3af);
    [0x111827, 0xdc2626, 0x2563eb, 0xf5f5f4].forEach((c, i) => parkedMoto(g, -53.6 + i * 0.75, 2.2, Math.PI / 2, c));
  }

  /* ---------------------------------------------------------- SPBU Pertamina */
  /*
   * SPBU di lahan kosong timur jalan samping (x -9.4 .. 7.5, z 22.5 .. 37.5), di belakang deretan gedung
   * seberang kos. Menghadap jalan samping (barat): jalan masuk di z ≈ 25.5, keluar di z ≈ 34; tiang nama di
   * sudut barat laut (dekat jalan masuk), terpisah dari kanopi.
   * Gaya SPBU Pertamina terbaru: kanopi merah tebal berstrip lampu putih + plafon berlampu sorot, dispenser
   * merah-putih, papan nomor di tiang, tiang nama putih berpanel harga merah, dan kios minimarket di belakang.
   */
  _spbu() {
    const s = this.scene;
    const g = new THREE.Group(); s.add(g);
    const RED = "#e0161e", BLUE = "#1a7fd4", GREEN = "#8cc63f", ORANGE = "#f05a28";
    const concrete = M(0xc4c7cc), white = M(0xf8fafc), asphalt = M(0x2f333a), red = M(0xd9141b, { roughness: 0.5 }), dark = M(0x1f2937);
    const canvasTex = (w, h, draw) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      draw(c.getContext("2d"), w, h);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      return t;
    };
    const glowMatTex = (tex) => {
      const m = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35, toneMapped: false });
      this.signMats = [...(this.signMats || []), m];
      return m;
    };
    // emblem: belah ketupat merah di kanan atas, jajar genjang biru (kiri) & hijau (kanan) di bawah
    const emblem = (x2, x, y, sz) => {
      const quad = (pts, c) => { x2.fillStyle = c; x2.beginPath(); pts.forEach(([px, py], i) => (i ? x2.lineTo : x2.moveTo).call(x2, x + px * sz, y + py * sz)); x2.closePath(); x2.fill(); };
      quad([[0.62, 0.0], [0.86, 0.0], [0.98, 0.3], [0.74, 0.3]], RED);
      quad([[0.62, 0.0], [0.74, 0.3], [0.6, 0.3], [0.5, 0.06]], RED);
      quad([[0.18, 0.36], [0.52, 0.36], [0.36, 0.78], [0.0, 0.78]], BLUE);
      quad([[0.58, 0.36], [0.98, 0.36], [0.86, 0.66], [0.46, 0.66]], GREEN);
    };

    // lantai beton, jalan masuk/keluar memotong trotoar, panah arah
    plane(16.9, 15, concrete, -0.95, 0.013, 30, g);
    for (const [z0, z1] of [[24.0, 27.2], [32.6, 35.8]]) plane(1.62, z1 - z0, asphalt, -10.2, 0.125, (z0 + z1) / 2, g);
    plane(0.2, 1.6, white, -7.6, 0.02, 25.6, g); plane(0.2, 1.6, white, -7.6, 0.02, 34.2, g);

    // pulau pompa: putih bertepi merah, dispenser merah-putih, tempat sampah biru
    const dispenser = (x, z) => {
      const d = new THREE.Group(); d.position.set(x, 0.18, z); g.add(d);
      box(0.6, 0.55, 1.0, red, 0, 0.275, 0, d);                                       // kaki merah
      box(0.5, 1.15, 0.95, white, 0, 1.12, 0, d);                                     // badan putih
      box(0.54, 0.3, 1.0, red, 0, 1.85, 0, d);                                        // kepala merah
      for (const sx of [-1, 1]) {
        box(0.01, 0.32, 0.5, M(0x0f172a), sx * 0.255, 1.35, 0, d);                    // layar angka
        box(0.01, 0.1, 0.5, M(0xf59e0b), sx * 0.275, 1.85, 0, d);                     // strip oranye
        for (const nz of [-0.3, 0, 0.3]) box(0.07, 0.2, 0.07, dark, sx * 0.29, 0.95, nz, d);   // nozzle
      }
    };
    const numberSign = (n) => glowMatTex(canvasTex(256, 64, (x2, w, h) => {
      x2.fillStyle = RED; x2.fillRect(0, 0, w, h);
      x2.fillStyle = "#fff"; x2.fillRect(0, 0, w * 0.72, h);
      emblem(x2, 10, 10, 44);
      x2.fillStyle = RED; x2.font = "bold 20px sans-serif"; x2.textBaseline = "middle"; x2.fillText("PERTAMINA", 62, h / 2 + 1);
      x2.fillStyle = "#fff"; x2.font = "bold 44px sans-serif"; x2.textAlign = "center"; x2.fillText(String(n), w * 0.86, h / 2 + 2);
    }));
    const CY = 5.2;
    [[-5.2, 1], [-0.8, 3]].forEach(([ix, n]) => {
      box(1.1, 0.18, 6.4, white, ix, 0.09, 30, g);
      for (const z of [26.85, 33.15]) box(1.14, 0.22, 0.14, red, ix, 0.11, z, g);
      dispenser(ix, 28.8); dispenser(ix, 31.2);
      cyl(0.18, 0.16, 0.6, M(0x2563eb), ix + 0.35, 0.48, 33.6, g, 12);
      // tiang kanopi + papan nomor merah-putih (nomor menghadap kedua arah)
      for (const [z, k] of [[27.4, n], [32.6, n + 1]]) {
        box(0.28, CY, 0.28, white, ix, CY / 2, z, g);
        const signM = numberSign(k);
        for (const sx of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.38), signM);
          p.rotation.y = sx * Math.PI / 2; p.position.set(ix + sx * 0.08, 3.1, z); g.add(p);
        }
        box(0.14, 0.4, 1.52, white, ix, 3.1, z, g);
      }
    });

    // kanopi merah tebal + strip lampu putih di tepi bawah + plafon putih berlampu sorot bulat
    const CH = 1.05, CX0 = -8.0, CX1 = 2.0, CZ0 = 25.5, CZ1 = 35.6;   // dimulai 2.5 m dari tiang nama
    const ccx = (CX0 + CX1) / 2, ccz = (CZ0 + CZ1) / 2, cw = CX1 - CX0, cd = CZ1 - CZ0;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(cw, CH, cd), [red, red, M(0xe5e7eb), white, red, red]);
    canopy.position.set(ccx, CY + 0.12 + CH / 2, ccz); canopy.castShadow = true; g.add(canopy);
    const stripM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.6, toneMapped: false });
    this.signMats = [...(this.signMats || []), stripM];
    box(cw + 0.06, 0.14, cd + 0.06, stripM, ccx, CY + 0.07, ccz, g);
    box(0.7, 0.55, 0.7, M(0xf05a28, { roughness: 0.5 }), CX0 + 0.6, CY + 0.12 + CH + 0.27, ccz, g).rotation.y = Math.PI / 4;   // kubus oranye di atas logo
    const downM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff8e7, emissiveIntensity: 0.35, toneMapped: false });
    this.signMats.push(downM);
    const disc = new THREE.CircleGeometry(0.16, 16);
    for (let ix = 0; ix < 5; ix++) for (let iz = 0; iz < 5; iz++) {
      const m = new THREE.Mesh(disc, downM); m.rotation.x = Math.PI / 2;
      m.position.set(CX0 + 1 + ix * (cw - 2) / 4, CY - 0.005, CZ0 + 1 + iz * (cd - 2) / 4); g.add(m);
    }
    // tulisan PERTAMINA putih + emblem di lis merah (sisi jalan, utara, selatan)
    const fasciaTex = canvasTex(1024, 128, (x2, w, h) => {
      x2.fillStyle = "#d9141b"; x2.fillRect(0, 0, w, h);
      emblem(x2, w / 2 - 300, 18, 92);
      x2.fillStyle = "#fff"; x2.font = "bold 76px sans-serif"; x2.textBaseline = "middle"; x2.fillText("PERTAMINA", w / 2 - 190, h / 2 + 4);
    });
    const fasciaM = glowMatTex(fasciaTex);
    const west = new THREE.Mesh(new THREE.PlaneGeometry(cd * 0.82, CH * 0.82), fasciaM);
    west.rotation.y = -Math.PI / 2; west.position.set(CX0 - 0.01, CY + 0.12 + CH / 2, ccz); g.add(west);
    for (const sz of [-1, 1]) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(cw * 0.82, CH * 0.82), fasciaM);
      f.rotation.y = sz < 0 ? Math.PI : 0; f.position.set(ccx, CY + 0.12 + CH / 2, sz < 0 ? CZ0 - 0.01 : CZ1 + 0.01); g.add(f);
    }
    if (!this.lite) {
      const l = new THREE.PointLight(0xfff8ef, 0, 15, 1.3); l.position.set(ccx, CY - 0.7, ccz); g.add(l);
      (this.streetLights = this.streetLights || []).push(l);
    }

    // tiang nama: putih tinggi, emblem + PERTAMINA di atas, panel harga merah di tengah, alas beton
    const pylonTex = canvasTex(256, 1024, (x2, w, h) => {
      x2.fillStyle = "#ffffff"; x2.fillRect(0, 0, w, h);
      emblem(x2, 58, 40, 140);
      x2.fillStyle = "#1f2937"; x2.font = "bold 36px sans-serif"; x2.textAlign = "center"; x2.fillText("PERTAMINA", w / 2, 222);
      x2.fillStyle = "#d9141b"; x2.fillRect(0, 262, w, 452);
      [["PERTAMAX", "TURBO 98"], ["PERTAMAX", "92"], ["PERTALITE", ""], ["PERTAMINA", "DEX"]].forEach(([a, b], i) => {
        const y = 276 + i * 92;
        x2.fillStyle = "#fff"; x2.textAlign = "left"; x2.font = "bold 22px sans-serif";
        x2.fillText(a, 14, y + 32); if (b) x2.fillText(b, 14, y + 60);
        x2.fillStyle = "#1f2937"; x2.fillRect(160, y + 14, 84, 52);
        x2.fillStyle = "rgba(255,255,255,.35)"; x2.fillRect(14, y + 84, w - 28, 2);
      });
      x2.fillStyle = "#1f2937"; x2.fillRect(14, 652, w - 28, 50);
    });
    const pylonM = glowMatTex(pylonTex);
    const PX = -8.15, PZ = 23.05, PH = 8.0, PW = 2.2, PD = 0.6, PB = 1.0;   // sudut barat laut, berdiri terpisah dari kanopi
    box(PW + 0.25, PB, PD + 0.2, M(0xa8a29e), PX, PB / 2, PZ, g);                            // alas beton
    box(PW, PH, PD, white, PX, PB + PH / 2, PZ, g);
    for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(PW - 0.06, PH - 0.06), pylonM);
      p.rotation.y = sz < 0 ? Math.PI : 0; p.position.set(PX, PB + PH / 2, PZ + sz * (PD / 2 + 0.005)); g.add(p);
    }
    for (const sx of [-1, 1]) box(0.01, PH * 0.44, PD - 0.02, red, PX + sx * (PW / 2 + 0.003), PB + PH * 0.53, PZ, g);   // sisi merah panel harga
    box(PW + 0.08, 0.08, PD + 0.08, dark, PX, PB + PH + 0.04, PZ, g);
    sphere(0.1, new THREE.MeshStandardMaterial({ color: 0xff3030, emissive: 0xff2020, emissiveIntensity: 1.5, toneMapped: false }), PX + PW / 2 - 0.15, PB + PH + 0.2, PZ, g, 10);

    // kios minimarket + toilet di belakang
    const KX = 5.6;
    box(3.4, 3.2, 10, M(0xeef0f2), KX, 1.6, 30, g);
    box(0.05, 2.0, 7.0, M(0x93c5fd, { metalness: 0.2, roughness: 0.1 }), KX - 1.72, 1.2, 29, g);   // kaca depan
    box(0.08, 2.2, 0.9, dark, KX - 1.73, 1.1, 34.0, g);                                             // pintu toilet
    box(4.0, 0.15, 10.6, M(0xd1d5db), KX - 0.3, 3.28, 30, g);                                       // atap datar
    const shopM = glowMatTex(canvasTex(1024, 96, (x2, w, h) => {
      x2.fillStyle = "#d9141b"; x2.fillRect(0, 0, w, h);
      x2.fillStyle = "#fff"; x2.font = "bold 54px sans-serif"; x2.textAlign = "center"; x2.textBaseline = "middle";
      x2.fillText("MINIMARKET · TOILET · MUSHOLA", w / 2, h / 2 + 2);
    }));
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 0.6), shopM);
    sign.rotation.y = -Math.PI / 2; sign.position.set(KX - 1.73, 2.75, 30); g.add(sign);
    // bangku kuning-merah
    box(1.2, 0.08, 0.4, M(0xfacc15), KX - 2.4, 0.45, 26.2, g);
    for (const dz of [-0.5, 0.5]) box(0.08, 0.45, 0.4, red, KX - 2.4 + dz, 0.22, 26.2, g);

    // kendaraan sedang mengisi BBM
    parkedCar(g, -3.0, 30.2, Math.PI / 2, 0xf5f5f4);
    parkedMoto(g, -6.5, 29.4, -Math.PI / 2, 0xdc2626);
    g.traverse((o) => { if (o.isMesh && o.geometry.type === "BoxGeometry") { o.castShadow = true; o.receiveShadow = true; } });
  }

  /*
   * Gapura PENS (model terbaru): dua pilar miring yang melebar ke atas di kiri & kanan jalan masuk
   * (simetris), kanopi datar di atasnya, logo PENS horizontal (emblem + "pens") berdiri di atas kanopi.
   * Koordinat lokal: x = kanan penonton (dari jalan), y = atas, z = ke arah jalan. Grup diputar 180°.
   */
  _campusGate(gx, gz) {
    const g = new THREE.Group(); g.position.set(gx, 0, gz); g.rotation.y = Math.PI; this.scene.add(g);
    const tileCanvas = (base, line, px = 256) => {
      const c = document.createElement("canvas"); c.width = c.height = px;
      const x = c.getContext("2d");
      x.fillStyle = base; x.fillRect(0, 0, px, px);
      x.strokeStyle = line; x.lineWidth = 4; x.strokeRect(0, 0, px, px);
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const tileMat = (base, line, rx, ry) => { const t = tileCanvas(base, line); t.repeat.set(rx, ry); return M(0xffffff, { map: t, roughness: 0.55 }); };

    // pilar: trapesium, sisi kanan tegak, sisi kiri miring melebar ke atas
    const PH = 5.0, D = 2.0;
    const shape = new THREE.Shape([new THREE.Vector2(-7.2, 0), new THREE.Vector2(-4.0, 0), new THREE.Vector2(-4.0, PH), new THREE.Vector2(-9.6, PH)]);
    const pg = new THREE.ExtrudeGeometry(shape, { depth: D, bevelEnabled: false }); pg.translate(0, 0, -D / 2);
    const pillar = new THREE.Group(); g.add(pillar);
    pillar.add(shadowed(new THREE.Mesh(pg, tileMat("#c3c7cc", "#9aa0a7", 1.6, 1.6))));
    // muka depan pilar: keramik abu, segitiga biru di kiri bawah, strip oranye di tepi kanan
    const CW = 1024, CH = Math.round((CW * PH) / 5.6);
    const fc = document.createElement("canvas"); fc.width = CW; fc.height = CH;
    const f = fc.getContext("2d");
    const P = (x, y) => [((x + 9.6) / 5.6) * CW, (1 - y / PH) * CH];
    f.fillStyle = "#c9ccd1"; f.fillRect(0, 0, CW, CH);
    f.fillStyle = "#1d3f9e"; f.beginPath(); f.moveTo(...P(-9.6, PH)); f.lineTo(...P(-7.2, 0)); f.lineTo(...P(-4.6, 0)); f.closePath(); f.fill();
    f.fillStyle = "#f5a524"; f.fillRect(P(-4.6, 0)[0], 0, P(-4.0, 0)[0] - P(-4.6, 0)[0], CH);
    f.strokeStyle = "rgba(60,70,90,0.45)"; f.lineWidth = 3;                     // nat keramik 0.6 m
    for (let x = -9.6; x <= -4.0; x += 0.6) { f.beginPath(); f.moveTo(P(x, 0)[0], 0); f.lineTo(P(x, 0)[0], CH); f.stroke(); }
    for (let y = 0; y <= PH; y += 0.6) { f.beginPath(); f.moveTo(0, P(0, y)[1]); f.lineTo(CW, P(0, y)[1]); f.stroke(); }
    const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace; ft.anisotropy = 4;
    const fg = new THREE.ShapeGeometry(shape);
    const pos = fg.attributes.position, uv = fg.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + 9.6) / 5.6, pos.getY(i) / PH);
    const face = new THREE.Mesh(fg, M(0xffffff, { map: ft, roughness: 0.5 })); face.position.z = D / 2 + 0.005; pillar.add(face);
    const back = face.clone(); back.rotation.y = Math.PI; back.position.z = -D / 2 - 0.005; back.scale.x = -1; pillar.add(back);
    // tiang kedua: cerminan tiang pertama di sisi kanan jalan masuk
    const pillar2 = pillar.clone(); pillar2.scale.x = -1; g.add(pillar2);

    // kanopi datar kantilever di atas jalan masuk
    const CX0 = -10.2, CX1 = 10.2, CY = PH, CT = 1.3, CD = 5.0, CL = CX1 - CX0;
    const side = tileMat("#d5d8dc", "#a7adb4", CL / 1.2, CT / 1.2);
    const under = tileMat("#dfe2e5", "#b4b9bf", CL / 1.2, CD / 1.2);
    const top = M(0xb8bcc2), end = tileMat("#d5d8dc", "#a7adb4", CD / 1.2, CT / 1.2);
    const canopy = shadowed(new THREE.Mesh(new THREE.BoxGeometry(CL, CT, CD), [end, end, top, under, side, side]));
    canopy.position.set((CX0 + CX1) / 2, CY + CT / 2, 0.6); g.add(canopy);
    // lampu sorot di bawah kanopi (menyala saat malam)
    for (const x of [-3, 0, 3]) {
      const bm = new THREE.MeshStandardMaterial({ color: 0xfff7e0, emissive: 0xffe2a8, emissiveIntensity: 0, toneMapped: false });
      box(0.9, 0.04, 0.25, bm, x, CY - 0.02, 0.6, g); this.streetBulbs.push(bm);
    }

    // logo PENS horizontal (emblem + "pens" berdekatan) berdiri di atas kanopi, di tepi depan
    const hTex = new THREE.TextureLoader().load("assets/logo-pens-horizontal.png");
    hTex.colorSpace = THREE.SRGBColorSpace; hTex.anisotropy = 8;
    const LW = 10.5, LH = LW * 107 / 320;
    const logo = new THREE.Mesh(new THREE.PlaneGeometry(LW, LH),
      new THREE.MeshBasicMaterial({ map: hTex, transparent: true, alphaTest: 0.08, side: THREE.DoubleSide, toneMapped: false }));
    logo.position.set(0, CY + CT + LH / 2 - 0.05, 2.8); g.add(logo);
  }

  /* --------------------------------------------------- parkiran motor kos */
  // Lahan kecil x 8.83 .. 11.4, z -7.45 .. 5.45 di timur kos, khusus motor. Masuk dari jalan depan;
  // pintu kecil di dinding timur tapak menghubungkan ujung selasar ke parkiran.
  _parking(fenceRun, pillar, fence, fenceWall, FZ) {
    const s = this.scene, X0 = 8.83, X1 = 11.4, Z0 = -7.45, Z1 = FZ;
    const pave = M(0x7d838b), line = M(0xe5e7eb), steel = M(0x64748b, { metalness: 0.5, roughness: 0.4 });
    plane(X1 - X0, Z1 - Z0, pave, (X0 + X1) / 2, 0.006, (Z0 + Z1) / 2, s);
    plane(X1 - X0, 1.6, M(0x6b7280), (X0 + X1) / 2, 0.125, 6.4, s);         // jalur masuk melintasi trotoar
    box(0.15, 1.2, Z1 - Z0, fenceWall, X1, 0.6, (Z0 + Z1) / 2, s);           // dinding timur
    box(X1 - X0, 1.2, 0.15, fenceWall, (X0 + X1) / 2, 0.6, Z0, s);           // dinding belakang
    pillar(X1);

    // ---- carport: tiang, rangka, atap polikarbonat bening
    const CZ0 = -7.3, CZ1 = -0.5, CH = 2.4, PX = [X0 + 0.15, X1 - 0.15];
    for (const x of PX) for (const z of [CZ0 + 0.1, (CZ0 + CZ1) / 2, CZ1]) box(0.09, CH, 0.09, steel, x, CH / 2, z, s);
    for (const x of PX) box(0.08, 0.12, CZ1 - CZ0 + 0.1, steel, x, CH, (CZ0 + CZ1) / 2, s);
    for (const z of [CZ0 + 0.1, (CZ0 + CZ1) / 2, CZ1]) box(X1 - X0, 0.08, 0.08, steel, (X0 + X1) / 2, CH + 0.06, z, s);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(X1 - X0 + 0.3, 0.04, CZ1 - CZ0 + 0.5),
      new THREE.MeshStandardMaterial({ color: 0x9fd8e8, transparent: true, opacity: 0.45, roughness: 0.2, depthWrite: false }));
    roof.position.set((X0 + X1) / 2, CH + 0.14, (CZ0 + CZ1) / 2); roof.rotation.z = 0.05; s.add(roof);
    const lamp = new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xffffff, emissiveIntensity: 0.1, toneMapped: false });
    this.streetBulbs.push(lamp);
    for (const z of [-5.6, -2.2]) box(0.12, 0.04, 1.2, lamp, (X0 + X1) / 2, CH - 0.03, z, s);

    // ---- motor berjajar menghadap dinding timur, lorong di sisi kos
    const moto = (x, z, rotY, color) => parkedMoto(s, x, z, rotY, color);
    const motoCols = [0xdc2626, 0x111827, 0x2563eb, 0xf5f5f4, 0xb91c1c, 0x0f766e, 0x6b7280, 0x1d4ed8];
    for (let i = 0; i < 8; i++) {
      const z = -6.75 + i * 0.8;
      plane(1.9, 0.05, line, X1 - 1.05, 0.012, z - 0.4, s);                // garis petak motor
      if (i !== 5) moto(X1 - 1.02, z, 0, motoCols[i]);                       // satu petak kosong
    }
    plane(1.9, 0.05, line, X1 - 1.05, 0.012, -6.75 + 8 * 0.8 - 0.4, s);

    // ---- rambu P di pintu masuk
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g2 = c.getContext("2d");
    g2.fillStyle = "#1d4ed8"; g2.fillRect(0, 0, 128, 128);
    g2.strokeStyle = "#fff"; g2.lineWidth = 6; g2.strokeRect(8, 8, 112, 112);
    g2.fillStyle = "#fff"; g2.font = "900 92px Segoe UI, Arial, sans-serif"; g2.textAlign = "center"; g2.textBaseline = "middle";
    g2.fillText("P", 64, 70);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    cyl(0.04, 0.04, 2.2, steel, X1 + 0.05, 1.1, FZ + 0.3, s, 8);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }));
    sign.position.set(X1 + 0.05, 2.0, FZ + 0.35); s.add(sign);
    box(0.52, 0.52, 0.02, steel, X1 + 0.05, 2.0, FZ + 0.33, s);
  }

  _placeCars() {
    for (const c of this.cars) {
      if (c.axis === "x") c.g.position.set(c.pos, 0, c.lane); else c.g.position.set(c.lane, 0, c.pos);
    }
  }

  /* ----------------------------------------------------------------- house */
  _house() {
    const g = this.house = new THREE.Group();
    this.scene.add(g);
    const wall = M(0xe9e4da), slab = M(0xb9b4aa), tile = M(0x9aa3a8);
    box(15.6, 0.2, 8.6, slab, 0, 0.1, 0, g);
    box(15.3, H, T, wall, 0, FLOOR_Y + H / 2, -4, g);
    box(T, H, 5.15, wall, -7.5, FLOOR_Y + H / 2, -1.5, g);
    box(T, H, 5.15, wall, 7.5, FLOOR_Y + H / 2, -1.5, g);
    box(T, H, 3.0, wall, -7.5, FLOOR_Y + H / 2, 2.5, g);
    for (const x of [-2.5, 2.5]) box(T, H, 5, wall, x, FLOOR_Y + H / 2, -1.5, g);
    const frame = M(0x7c5a3a);
    for (const cx of [-5, 0, 5]) {
      box(3.45, 1.0, T, wall, cx - 0.775, FLOOR_Y + 0.5, 1, g);
      box(0.65, 1.0, T, wall, cx + 2.175, FLOOR_Y + 0.5, 1, g);
      box(0.08, 2.1, 0.18, frame, cx + 0.95, FLOOR_Y + 1.05, 1, g);
      box(0.08, 2.1, 0.18, frame, cx + 1.85, FLOOR_Y + 1.05, 1, g);
      box(0.98, 0.08, 0.18, frame, cx + 1.4, FLOOR_Y + 2.1, 1, g);
    }
    box(15, 0.02, 3, tile, 0, FLOOR_Y + 0.01, 2.5, g);
    const rail = M(0x475569, { metalness: 0.5, roughness: 0.4 });
    const RZ = 3.95, RH = 0.95;
    const railRun = (x0, x1) => {
      const posts = Math.max(1, Math.round((x1 - x0) / 1.5));
      for (let i = 0; i <= posts; i++) box(0.07, RH, 0.07, rail, x0 + ((x1 - x0) * i) / posts, FLOOR_Y + RH / 2, RZ, g);
      const n = Math.round((x1 - x0) / 0.14);
      for (let i = 1; i < n; i++) box(0.025, RH - 0.12, 0.025, rail, x0 + ((x1 - x0) * i) / n, FLOOR_Y + (RH - 0.12) / 2 + 0.06, RZ, g);
      box(x1 - x0 + 0.07, 0.06, 0.09, rail, (x0 + x1) / 2, FLOOR_Y + RH, RZ, g);       // pegangan
      box(x1 - x0, 0.03, 0.04, rail, (x0 + x1) / 2, FLOOR_Y + 0.06, RZ, g);            // rel bawah
    };
    railRun(-7.42, -6.25);          // celah pintu masuk selasar x -6.25 .. -4.95 (segaris gerbang)
    railRun(-4.95, 7.42);
    box(1.3, 0.1, 0.35, slab, -5.6, 0.05, 4.47, g);   // anak tangga ke selasar
    this._porchLamps(g);
    this._facade(g);
    this._roof(g);
  }

  /*
   * Lampu teras/selasar: dekorasi saja, TIDAK dihitung ke daya kamar mana pun (bukan beban slave).
   * Menempel di ujung dinding sekat depan tiap kamar + satu di dinding barat dekat pintu masuk;
   * menyala saat mode malam.
   */
  _porchLamps(parent) {
    this.porchLights = [];
    const body = M(0x1f2937, { metalness: 0.5, roughness: 0.45 });
    const lamp = (x, z, rotY) => {
      const g = new THREE.Group(); g.position.set(x, FLOOR_Y + 2.15, z); g.rotation.y = rotY; parent.add(g);
      box(0.14, 0.26, 0.04, body, 0, 0, 0.02, g);                              // dudukan di dinding
      box(0.035, 0.035, 0.16, body, 0, 0.07, 0.11, g);                         // lengan
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.09, 4), body);  // tudung lentera
      cap.position.set(0, 0.17, 0.24); cap.rotation.y = Math.PI / 4; g.add(cap);
      const bm = new THREE.MeshStandardMaterial({ color: 0xffe7b0, emissive: 0xffc46b, emissiveIntensity: 0, roughness: 0.3, toneMapped: false });
      box(0.15, 0.2, 0.15, bm, 0, 0.03, 0.24, g);                              // kaca lentera
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(0.015, 0.2, 0.015, body, dx * 0.075, 0.03, 0.24 + dz * 0.075, g);
      box(0.17, 0.025, 0.17, body, 0, -0.08, 0.24, g);                         // alas
      this.streetBulbs.push(bm);
      if (!this.lite) {                                                        // HP: cukup kacanya yang menyala
        const l = new THREE.PointLight(0xffc98a, 0, 6.5, 1.5);
        l.position.set(0, 0, 0.45); g.add(l);
        this.porchLights.push(l);
      }
      g.userData = { room: 0, key: "teras", name: "Lampu teras" };
      this.pickables.push(g);
    };
    for (const x of [-2.5, 2.5, 7.42]) lamp(x, 1.075, 0);   // ujung sekat kamar 1|2, 2|3, dan dinding timur
    lamp(-7.425, 3.45, Math.PI / 2);                         // dinding barat dekat tangga masuk
  }

  /*
   * Dinding depan kamar bagian atas + jendela + daun pintu. Hanya tampil bersama atap (tombol ⌂ Atap):
   * saat atap dibuka, dinding depan tetap terpotong setinggi 1 m supaya isi kamar terlihat.
   */
  _facade(parent) {
    const g = this.facade = new THREE.Group(); parent.add(g);
    const wallM = M(0xe9e4da), frameM = M(0x7c5a3a), doorM = M(0x8b5a2b, { roughness: 0.6 }), panelM = M(0x7a4d24, { roughness: 0.6 });
    const metal = M(0xd4d4d8, { metalness: 0.8, roughness: 0.3 });
    const glassM = new THREE.MeshStandardMaterial({ color: 0xa7d3ee, metalness: 0.1, roughness: 0.08, transparent: true, opacity: 0.32 });
    glassM.userData.baseOpacity = 0.32;
    const Z = 1, Y = FLOOR_Y;
    const wall = (x0, x1, y0, y1) => box(x1 - x0, y1 - y0, T, wallM, (x0 + x1) / 2, Y + (y0 + y1) / 2, Z, g);
    for (const [i, cx] of [-5, 0, 5].entries()) {
      const wx0 = cx - 1.6, wx1 = cx + 0.2, wy0 = 1.0, wy1 = 2.2;       // jendela
      const dx0 = cx + 0.95, dx1 = cx + 1.85;                            // kusen pintu (sudah ada, setinggi 2.1)
      wall(cx - 2.5, wx0, 1.0, H);
      wall(wx1, dx0, 1.0, H);
      wall(wx0, wx1, wy1, H);
      wall(dx0, dx1, 2.1, H);
      wall(dx1, cx + 2.5, 1.0, H);
      // jendela: ambang, kusen, kaca, dan palang tengah (kedua sisi dinding)
      const wcx = (wx0 + wx1) / 2, wcy = Y + (wy0 + wy1) / 2, ww = wx1 - wx0, wh = wy1 - wy0;
      box(ww + 0.12, 0.05, 0.26, frameM, wcx, Y + wy0 + 0.025, Z, g);
      box(ww, 0.06, 0.18, frameM, wcx, Y + wy1 - 0.03, Z, g);
      for (const x of [wx0 + 0.03, wcx, wx1 - 0.03]) box(0.06, wh, 0.18, frameM, x, wcy, Z, g);
      box(ww - 0.06, 0.04, 0.1, frameM, wcx, wcy + 0.12, Z, g);
      box(ww - 0.1, wh - 0.1, 0.02, glassM, wcx, wcy, Z, g);
      // daun pintu tertutup + panel + gagang + nomor kamar
      const dcx = (dx0 + dx1) / 2;
      box(dx1 - dx0 - 0.08, 2.04, 0.045, doorM, dcx, Y + 1.02, Z, g);
      for (const py of [0.55, 1.45]) for (const s of [-1, 1]) box(0.6, 0.62, 0.012, panelM, dcx, Y + py, Z + s * 0.028, g);
      for (const s of [-1, 1]) box(0.03, 0.12, 0.05, metal, dx1 - 0.15, Y + 1.0, Z + s * 0.045, g);
      const c = document.createElement("canvas"); c.width = 64; c.height = 40;
      const x2 = c.getContext("2d");
      x2.fillStyle = "#f8fafc"; x2.fillRect(0, 0, 64, 40);
      x2.fillStyle = "#1f2937"; x2.font = "bold 30px sans-serif"; x2.textAlign = "center"; x2.textBaseline = "middle";
      x2.fillText(String(i + 1), 32, 22);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      box(0.16, 0.1, 0.012, M(0xffffff, { map: tex }), dcx, Y + 1.72, Z + 0.03, g);
    }
  }

  /*
   * Atap rumah kos (tetap 1 lantai): atap perisai genteng tanah liat yang menaungi kamar + selasar,
   * kolom & balok depan selasar, lisplang krem, plafon putih, dan bubungan genteng. Tombol ⌂ Atap
   * memasang/membuka atap dengan animasi naik + memudar supaya isi kamar tetap bisa dilihat.
   */
  _roof(parent) {
    const g = this.roof = new THREE.Group(); parent.add(g);
    const top = FLOOR_Y + H;                                    // puncak dinding (y 3.0)
    const colM = M(0xe9e4da), beamM = M(0xd8d2c6), fasciaM = M(0xf1ece0), ceilM = M(0xf8fafc, { side: THREE.DoubleSide });
    // kolom & balok depan selasar
    for (const x of [-7.45, -2.5, 2.5, 7.45]) box(0.22, H, 0.22, colM, x, FLOOR_Y + H / 2, 4.12, g);
    box(15.12, 0.28, 0.22, beamM, 0, top - 0.14, 4.12, g);
    // atap perisai: overhang ±0.6 m, kemiringan ±30°
    const W = 16.4, D = 9.6, RH = 2.6, ZC = 0.1, Y0 = top + 0.06;
    const tex = rooftileTexture();
    const tileM = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, side: THREE.DoubleSide });
    const geo = tiledHipRoofGeometry(W, D, RH);
    const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2.4, uv.getY(i) / 2.4);   // 1 ulangan = 8 baris genteng ≈ 0.3 m/baris
    const roof = shadowed(new THREE.Mesh(geo, tileM)); roof.position.set(0, Y0, ZC); g.add(roof);
    // plafon di bawah atap (terlihat di teritis)
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilM); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, Y0 - 0.01, ZC); g.add(ceil);
    // lisplang keliling
    box(W + 0.06, 0.22, 0.05, fasciaM, 0, Y0 - 0.06, ZC + D / 2, g);
    box(W + 0.06, 0.22, 0.05, fasciaM, 0, Y0 - 0.06, ZC - D / 2, g);
    for (const sx of [-1, 1]) box(0.05, 0.22, D + 0.06, fasciaM, sx * W / 2, Y0 - 0.06, ZC, g);
    // bubungan: genteng kerpus di punggung atap & keempat jurai
    const capM = M(0x7c2d12, { roughness: 0.7 }), r = (W - D) / 2;
    const capAlong = (a, b) => {
      const len = a.distanceTo(b), m = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, len + 0.1, 10), capM);
      m.position.copy(a).add(b).multiplyScalar(0.5); m.lookAt(b); m.rotateX(Math.PI / 2);
      m.castShadow = true; g.add(m);
    };
    const P = (x, y, z) => new THREE.Vector3(x, Y0 + y, ZC + z);
    capAlong(P(-r, RH, 0), P(r, RH, 0));
    for (const [cx, cz, rx] of [[-W / 2, -D / 2, -r], [W / 2, -D / 2, r], [W / 2, D / 2, r], [-W / 2, D / 2, -r]]) capAlong(P(cx, 0, cz), P(rx, RH, 0));
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    // dinding depan, jendela & pintu ikut memudar bersama atap
    this.roofMats = [...new Set((() => { const out = []; for (const grp of [g, this.facade]) grp.traverse((o) => { if (o.isMesh) out.push(o.material); }); return out; })())];
    this.roofAlpha = this.roofTarget = 0;
    this._applyRoofAlpha();
  }

  _applyRoofAlpha() {
    const a = this.roofAlpha, fading = a < 0.999;
    this.roof.visible = a > 0.001;
    this.roof.position.y = (1 - a) * (1 - a) * 2.5;           // terangkat saat dibuka
    this.facade.visible = a > 0.001;                          // dinding depan tidak terangkat, cukup memudar
    for (const m of this.roofMats) {
      const base = m.userData.baseOpacity ?? 1;               // kaca jendela tetap tembus pandang
      const tr = fading || base < 1;
      if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; }
      m.opacity = a * base; m.depthWrite = !tr;
    }
  }

  /* ------------------------------------------------------- warung madura */
  // Warung kelontong Madura di seberang kos (blok selatan jalan depan), menghadap utara (-z) ke jalan.
  // Bagian depan terbuka: etalase kaca berisi rokok, renceng sachet bergantungan, rak sembako penuh,
  // kulkas minuman, galon, tabung gas 3 kg, dan rak bensin eceran. Papan nama & lampu menyala saat malam.
  _warung(cx, F) {
    const s = this.scene, W = 5.2, D = 4.4, HH = 3.5, X0 = cx - W / 2, X1 = cx + W / 2, ZB = F + D;
    const rand = rng(77);
    const wallM = M(0xf3f1ea), green = M(0x15803d), tileM = M(0xcbd5d1), wood = M(0x8b5a2b), metal = M(0x94a3b8, { metalness: 0.5, roughness: 0.4 });
    const goodsCols = [0xdc2626, 0xfacc15, 0x16a34a, 0x2563eb, 0xf97316, 0xf8fafc, 0x7c3aed, 0xdb2777, 0x0ea5e9, 0x92400e];
    const goodM = goodsCols.map((c) => M(c, { roughness: 0.6 }));
    const pickGood = () => goodM[Math.floor(rand() * goodM.length)];

    // lantai + teras, dinding, atap
    box(W + 0.2, 0.18, D + 1.0, tileM, cx, 0.09, (F - 1.0 + ZB) / 2, s);
    box(W, HH, 0.15, wallM, cx, HH / 2, ZB, s);
    for (const x of [X0, X1]) {
      box(0.15, HH, D, wallM, x, HH / 2, F + D / 2, s);
      box(0.17, 0.6, D, green, x, 0.3, F + D / 2, s);                         // lis hijau bawah
    }
    box(W + 0.3, 0.16, D + 0.3, M(0x6b7280), cx, HH + 0.08, F + D / 2, s);
    box(W, 0.9, 0.15, wallM, cx, HH - 0.45, F, s);                             // dinding atas bukaan depan

    // papan nama
    const c = document.createElement("canvas"); c.width = 1024; c.height = 176;
    const g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, 0, 176);
    grad.addColorStop(0, "#16a34a"); grad.addColorStop(1, "#14532d");
    g.fillStyle = grad; g.fillRect(0, 0, 1024, 176);
    g.strokeStyle = "#facc15"; g.lineWidth = 5; g.strokeRect(12, 12, 1000, 152);   // bingkai kuning tipis
    g.textAlign = "center"; g.textBaseline = "middle";
    // teks dipaskan lebarnya (font dikecilkan sampai muat), dengan jarak huruf rapi
    const fitText = (text, y, weight, size, maxW, spacing, color) => {
      g.letterSpacing = `${spacing}px`;
      do { g.font = `${weight} ${size}px Segoe UI, Arial, sans-serif`; size -= 2; } while (g.measureText(text).width > maxW && size > 12);
      g.fillStyle = color; g.fillText(text, 512, y);
      return g.measureText(text).width;
    };
    g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowOffsetY = 3; g.shadowBlur = 4;
    fitText("TOKO MADURA", 70, 900, 92, 760, 10, "#ffffff");
    g.shadowColor = "transparent";
    const subW = fitText("SEMBAKO  •  GAS  •  BENSIN  •  BUKA 24 JAM", 134, 700, 32, 820, 3, "#facc15");
    g.fillStyle = "#facc15";                                                        // garis hias kiri-kanan subjudul
    for (const sx of [-1, 1]) g.fillRect(512 + sx * (subW / 2 + 18) - (sx < 0 ? 60 : 0), 133, 60, 3);
    g.letterSpacing = "0px";
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const signM = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35, roughness: 0.5 });
    this.windowMats.push(signM);
    this.signMats = [...(this.signMats || []), signM];          // papan nama: tetap terang di siang hari
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.1, (W - 0.1) * 176 / 1024), signM);
    sign.position.set(cx, HH - 0.45, F - 0.09); sign.rotation.y = Math.PI; s.add(sign);

    // kanopi seng depan + tiang
    const can = box(W + 0.4, 0.05, 1.15, metal, cx, 2.5, F - 0.55, s);   // di bawah papan nama can.rotation.x = -0.1;
    for (const x of [X0 + 0.05, X1 - 0.05]) box(0.07, 2.4, 0.07, metal, x, 1.2, F - 1.05, s);

    // lampu plafon (menyala malam) + cahaya toko
    const lampM = new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xffffff, emissiveIntensity: 0.1, toneMapped: false });
    this.streetBulbs.push(lampM);
    for (const z of [F + 1.0, F + 2.8]) box(1.2, 0.04, 0.12, lampM, cx, HH - 0.04, z, s);
    box(1.4, 0.04, 0.1, lampM, cx, 2.44, F - 0.5, s);
    const pl = new THREE.PointLight(0xfff4e0, 0, 8, 1.5); pl.position.set(cx, 2.8, F + 1.2); s.add(pl);
    (this.streetLights = this.streetLights || []).push(pl);

    // rak barang: rangka kayu + barang warna-warni di tiap tingkat
    const shelf = (x, z, w, d, h, levels, alongX) => {
      const gg = new THREE.Group(); gg.position.set(x, 0.18, z); s.add(gg);
      if (!alongX) gg.rotation.y = Math.PI / 2;
      for (const sx of [-w / 2, w / 2]) box(0.05, h, d, wood, sx, h / 2, 0, gg);
      for (let i = 0; i < levels; i++) {
        const y = 0.1 + (i * (h - 0.2)) / (levels - 1);
        box(w, 0.03, d, wood, 0, y, 0, gg);
        if (i === levels - 1) continue;
        let px = -w / 2 + 0.06;
        while (px < w / 2 - 0.12) {
          const bw = 0.08 + rand() * 0.14, bh = 0.12 + rand() * 0.22;
          box(bw, bh, d * (0.6 + rand() * 0.3), pickGood(), px + bw / 2, y + 0.015 + bh / 2, 0, gg);
          px += bw + 0.015;
        }
      }
      return gg;
    };
    shelf(cx, ZB - 0.3, W - 0.5, 0.42, 2.4, 5, true);                            // rak belakang
    shelf(X0 + 0.3, F + 2.7, 2.4, 0.42, 2.1, 4, false);                          // rak sisi kiri
    shelf(X1 - 0.3, F + 3.0, 1.8, 0.42, 2.1, 4, false);                          // rak sisi kanan

    // kulkas minuman (pintu kaca menyala)
    const fridge = M(0xdc2626);
    box(0.7, 1.85, 0.62, fridge, X1 - 0.45, 0.18 + 0.925, F + 1.45, s);
    const fGlass = new THREE.MeshStandardMaterial({ color: 0xbfe3ff, emissive: 0xdff1ff, emissiveIntensity: 0.25, roughness: 0.1, transparent: true, opacity: 0.85 });
    box(0.02, 1.5, 0.5, fGlass, X1 - 0.81, 0.18 + 0.95, F + 1.45, s);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++)
      cyl(0.03, 0.03, 0.2, pickGood(), X1 - 0.68, 0.38 + i * 0.36, F + 1.27 + j * 0.12, s, 8);

    // etalase kaca depan (rokok & jajanan) — penjaga di belakangnya, celah masuk di kanan
    const CX0 = X0 + 0.3, CX1 = cx + 1.0, CZ = F + 0.45, CH = 1.0;
    box(CX1 - CX0, 0.3, 0.55, M(0xe5e7eb), (CX0 + CX1) / 2, 0.18 + 0.15, CZ, s);
    const glassM = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.35, depthWrite: false });
    box(CX1 - CX0, CH - 0.3, 0.55, glassM, (CX0 + CX1) / 2, 0.18 + 0.3 + (CH - 0.3) / 2, CZ, s);
    for (const y of [0.55, 0.85]) {
      box(CX1 - CX0 - 0.06, 0.02, 0.5, M(0xf1f5f9), (CX0 + CX1) / 2, 0.18 + y - 0.07, CZ, s);
      for (let x = CX0 + 0.08; x < CX1 - 0.08; x += 0.09) box(0.06, 0.09, 0.03, pickGood(), x, 0.18 + y - 0.015, CZ - 0.12 + rand() * 0.2, s);
    }
    for (const x of [CX0, CX1]) box(0.03, CH, 0.57, metal, x, 0.18 + CH / 2, CZ, s);

    // renceng sachet bergantungan di bukaan depan
    for (let x = X0 + 0.25; x < X1 - 1.4; x += 0.11) {
      const len = 0.4 + rand() * 0.3;
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.08, len), new THREE.MeshStandardMaterial({ color: goodsCols[Math.floor(rand() * goodsCols.length)], side: THREE.DoubleSide, roughness: 0.6 }));
      strip.position.set(x, 2.4 - len / 2, F + 0.12); s.add(strip);
    }
    box(W - 1.4, 0.03, 0.03, metal, cx - 0.6, 2.4, F + 0.12, s);

    // penjaga warung (berpeci, sarung kotak-kotak) di balik etalase, menghadap jalan
    const keeper = new THREE.Group(); keeper.position.set(cx - 1.0, 0.18, F + 1.1); keeper.rotation.y = Math.PI; s.add(keeper);
    cyl(0.17, 0.2, 0.75, M(0x7f1d1d), 0, 0.375, 0, keeper, 12);                   // sarung
    cyl(0.18, 0.17, 0.55, M(0xf8fafc), 0, 1.02, 0, keeper, 12);                    // baju koko putih
    sphere(0.12, M(0xc68642), 0, 1.42, 0, keeper, 14);                             // kepala
    cyl(0.11, 0.115, 0.09, M(0x111111), 0, 1.53, 0, keeper, 14);                   // peci
    for (const sx of [-0.21, 0.21]) { const arm = cyl(0.045, 0.045, 0.45, M(0xf8fafc), sx, 1.02, 0, keeper, 8); arm.rotation.z = sx > 0 ? 0.12 : -0.12; }

    // teras: tabung gas 3 kg, rak bensin eceran, galon, bangku
    const lpg = M(0x84cc16, { roughness: 0.5 });
    for (const [x, z, y] of [[X0 + 0.35, F - 0.35, 0], [X0 + 0.7, F - 0.35, 0], [X0 + 0.35, F - 0.7, 0], [X0 + 0.7, F - 0.7, 0], [X0 + 0.52, F - 0.52, 0.34]]) {
      cyl(0.15, 0.15, 0.3, lpg, x, 0.18 + y + 0.15, z, s, 14);
      cyl(0.05, 0.05, 0.05, metal, x, 0.18 + y + 0.32, z, s, 8);
    }
    const rackX = X1 - 0.5, rackZ = F - 0.45;
    for (const dx of [-0.32, 0.32]) box(0.04, 1.1, 0.04, wood, rackX + dx, 0.18 + 0.55, rackZ, s);
    const fuel = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.15, transparent: true, opacity: 0.8 });
    for (const y of [0.35, 0.8]) {
      box(0.7, 0.03, 0.28, wood, rackX, 0.18 + y, rackZ, s);
      for (let i = 0; i < 5; i++) {
        cyl(0.045, 0.045, 0.24, fuel, rackX - 0.26 + i * 0.13, 0.18 + y + 0.135, rackZ, s, 10);
        cyl(0.018, 0.018, 0.04, M(0x1d4ed8), rackX - 0.26 + i * 0.13, 0.18 + y + 0.27, rackZ, s, 6);
      }
    }
    const galon = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.1, transparent: true, opacity: 0.7 });
    for (const [x, z] of [[X1 - 0.35, F + 0.35], [X1 - 0.35, F + 0.72]]) cyl(0.14, 0.14, 0.45, galon, x, 0.18 + 0.225, z, s, 14);
    box(1.2, 0.05, 0.32, wood, cx - 0.6, 0.18 + 0.42, F - 0.6, s);
    for (const dx of [-0.5, 0.5]) box(0.05, 0.42, 0.28, wood, cx - 0.6 + dx, 0.18 + 0.21, F - 0.6, s);
  }

  /* ---------------------------------------------------------------- kucing */
  /*
   * Dua kucing yang berkeliaran di teras/selasar kos (x -7 .. 7.2, z 1.4 .. 3.7). Tiap kucing bergantian:
   * berdiri → berjalan ke titik acak (kaki melangkah diagonal, ekor tegak) → duduk atau rebahan beberapa
   * detik (ekor melingkar, kepala menoleh, napas, kedip; kucing rebahan kadang memejam). Pose dibentuk
   * dari bobot berdiri/duduk/rebahan yang berubah halus, jadi peralihannya tidak meloncat.
   */
  _cats() {
    this.cats = [];
    const L = 0.18;                                          // panjang kaki
    const make = (x, z, heading, fur, belly, eyeHex, pose) => {
      const root = new THREE.Group(); root.position.set(x, FLOOR_Y + 0.02, z); root.rotation.y = heading; this.scene.add(root);
      const furM = M(fur, { roughness: 0.95 }), bellyM = M(belly, { roughness: 0.95 }), pink = M(0xf4a6b5);
      const eyeM = new THREE.MeshBasicMaterial({ color: eyeHex });
      const ell = (rx, ry, rz, mat, px, py, pz, parent) => { const m = sphere(1, mat, px, py, pz, parent, 16); m.scale.set(rx, ry, rz); return m; };
      // pinggul = titik putar badan (moncong +x)
      const hip = new THREE.Group(); hip.position.set(-0.13, 0.2, 0); root.add(hip);
      const torso = ell(0.2, 0.085, 0.1, furM, 0.14, 0, 0, hip);
      ell(0.12, 0.05, 0.07, bellyM, 0.2, -0.04, 0, hip);
      const head = new THREE.Group(); head.position.set(0.33, 0.08, 0); hip.add(head);
      ell(0.08, 0.07, 0.085, furM, 0, 0, 0, head);
      ell(0.04, 0.028, 0.045, bellyM, 0.06, -0.022, 0, head);
      sphere(0.011, pink, 0.098, -0.008, 0, head, 6);
      const eyes = [];
      for (const s of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.06, 4), furM);
        ear.position.set(-0.01, 0.065, s * 0.042); ear.rotation.x = s * 0.3; head.add(ear);
        const inner = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.035, 4), pink);
        inner.position.set(0.006, 0.06, s * 0.042); inner.rotation.x = s * 0.3; head.add(inner);
        eyes.push(sphere(0.012, eyeM, 0.066, 0.016, s * 0.032, head, 8));
      }
      const leg = (parent, px, py, pz, thigh) => {
        const g = new THREE.Group(); g.position.set(px, py, pz); parent.add(g);
        if (thigh) ell(0.06, 0.055, 0.035, furM, 0.01, -0.03, 0, g);
        cyl(0.02, 0.018, L, furM, 0, -L / 2, 0, g, 8);
        ell(0.026, 0.014, 0.022, bellyM, 0.008, -L, 0, g);
        return g;
      };
      const front = [leg(hip, 0.27, -0.02, 0.05), leg(hip, 0.27, -0.02, -0.05)];
      const rear = [leg(root, -0.13, 0.2, 0.06, true), leg(root, -0.13, 0.2, -0.06, true)];
      // ekor: ruas bersambung dari pangkal
      const tail = new THREE.Group(); tail.position.set(-0.04, 0.03, 0); hip.add(tail);
      const segs = [];
      let parent = tail;
      for (let i = 0; i < 7; i++) {
        const seg = new THREE.Group(); seg.position.x = i ? -0.05 : 0; parent.add(seg);
        const c = cyl(0.019 - i * 0.0016, 0.021 - i * 0.0016, 0.056, i === 6 ? bellyM : furM, -0.026, 0, 0, seg, 6);
        c.rotation.z = Math.PI / 2;
        segs.push(seg); parent = seg;
      }
      root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      const w = { stand: 0, sit: pose === "sit" ? 1 : 0, lie: pose === "lie" ? 1 : 0 };
      this.cats.push({ root, hip, torso, head, front, rear, tail, segs, eyes, heading, w, pose,
        state: "rest", timer: 3 + Math.random() * 4, target: null, gait: 0, walk: 0,
        phase: x * 1.7, blinkAt: 2 + Math.random() * 3 });
    };
    make(2.45, 2.15, -Math.PI / 2, 0xe08a3c, 0xf7e3c8, 0x9be15d, "sit");      // oranye, duduk dekat pintu kamar 2
    make(-1.6, 3.3, -Math.PI / 2 - 0.6, 0x6b7280, 0xf1f5f9, 0xfacc15, "lie");  // abu-abu, rebahan dekat pagar
  }

  _catTarget(c) {
    for (let k = 0; k < 20; k++) {
      // titik baru tidak jauh (±2.5 m) dari posisi sekarang, tetap di dalam selasar
      const x = Math.min(7.1, Math.max(-6.9, c.root.position.x + (Math.random() - 0.5) * 5)), z = 1.45 + Math.random() * 2.2;
      const far = Math.hypot(x - c.root.position.x, z - c.root.position.z) > 0.8;
      const free = this.cats.every((o) => o === c || (Math.hypot(x - o.root.position.x, z - o.root.position.z) > 0.9 &&
        (!o.target || Math.hypot(x - o.target.x, z - o.target.z) > 0.9)));
      if (far && free) return { x, z };
    }
    return { x: c.root.position.x, z: c.root.position.z };
  }

  _updateCats(dt) {
    const t = this.time, ease = 1 - Math.exp(-dt * 4);
    for (const c of this.cats) {
      // ---- perilaku
      c.timer -= dt;
      if (c.state === "rest" && c.timer <= 0) { c.state = "rise"; c.pose = "stand"; c.timer = 0.7; c.target = this._catTarget(c); }
      else if (c.state === "rise" && c.timer <= 0) c.state = "walk";
      let speed = 0;
      if (c.state === "walk") {
        const dx = c.target.x - c.root.position.x, dz = c.target.z - c.root.position.z, d = Math.hypot(dx, dz);
        if (d < 0.06) {
          if (Math.random() < 0.2) { c.target = this._catTarget(c); }          // kadang lanjut ke titik lain
          else { c.state = "rest"; c.pose = Math.random() < 0.6 ? "sit" : "lie"; c.timer = 6 + Math.random() * 10; c.target = null; }
        } else {
          const want = Math.atan2(-dz, dx);
          let dh = want - c.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
          c.heading += Math.sign(dh) * Math.min(Math.abs(dh), 2.6 * dt);
          speed = 0.34 * Math.max(0, Math.cos(dh)) * Math.min(1, d / 0.25 + 0.3);
          c.root.position.x += Math.cos(c.heading) * speed * dt;
          c.root.position.z -= Math.sin(c.heading) * speed * dt;
          c.root.rotation.y = c.heading;
        }
      }
      // ---- bobot pose (halus)
      for (const k of ["stand", "sit", "lie"]) c.w[k] += ((c.pose === k ? 1 : 0) - c.w[k]) * ease;
      c.walk += ((speed > 0.02 ? 1 : 0) - c.walk) * ease * 2;
      c.gait += speed * dt * 30;
      const { sit, lie } = c.w, sw = Math.sin(c.gait) * 0.5 * c.walk;
      const theta = 0.85 * sit, hipY = 0.2 - 0.13 * sit - 0.1 * lie + Math.abs(Math.sin(c.gait)) * 0.008 * c.walk;
      c.hip.position.y = hipY; c.hip.rotation.z = theta;
      c.torso.scale.y = 0.085 * (1 + 0.03 * Math.sin((t + c.phase) * (lie > 0.5 ? 1.8 : 2.6)));
      // kaki depan: tegak saat duduk (dipanjangkan sampai lantai), ke depan saat rebahan, berayun saat jalan
      const shoulderY = hipY + 0.27 * Math.sin(theta) - 0.02 * Math.cos(theta);
      c.front.forEach((g, i) => {
        g.rotation.z = -theta + lie * 1.45 + (i ? sw : -sw);
        g.scale.y = 1 + sit * (Math.max(0.6, shoulderY / 0.18) - 1) - lie * 0.25;   // 0.18 = panjang kaki
      });
      c.rear.forEach((g, i) => {
        g.position.y = hipY;
        g.rotation.z = (sit * 1.35 + lie * 1.45) + (i ? -sw : sw);
        g.scale.y = 1 - lie * 0.2;
      });
      // ekor: tegak melengkung saat berdiri/jalan, melingkar di lantai saat duduk/rebahan
      const rest = sit + lie;
      c.tail.rotation.z = -theta + (1 - rest) * -0.95 + sit * 0.12 + lie * 0.05;
      const amp = 0.12 + 0.18 * sit + 0.08 * lie + 0.1 * c.walk, sp = 1.2 + 1.2 * sit + 2 * c.walk;
      c.segs.forEach((s, i) => {
        s.rotation.y = (sit * -0.42 + lie * 0.3) + Math.sin((t + c.phase) * sp - i * 0.7) * amp * (i / c.segs.length);
        s.rotation.z = (1 - rest) * (i < 4 ? 0.05 : 0.3);
      });
      // kepala: menoleh saat santai, lurus ke depan saat jalan
      const p = t + c.phase, look = 1 - c.walk;
      c.head.rotation.z = -theta * 0.85 + (c.walk * -0.1) + look * (sit * 0.08 * Math.sin(p * 0.5) + lie * (-0.12 + 0.1 * Math.max(0, Math.sin(p * 0.3))));
      c.head.rotation.y = look * (sit * (0.6 * Math.sin(p * 0.35) + 0.15 * Math.sin(p * 1.3)) + lie * 0.35 * Math.sin(p * 0.22) + c.w.stand * 0.3 * Math.sin(p * 0.8));
      // mata: kedip; rebahan lama → mengantuk
      c.blinkAt -= dt;
      const closed = c.blinkAt < 0 && c.blinkAt > -0.15;
      if (c.blinkAt <= -0.15) c.blinkAt = 2.5 + Math.random() * 4;
      const sleepy = lie > 0.9 && Math.sin(p * 0.15) > 0.2;
      for (const e of c.eyes) e.scale.y = closed || sleepy ? 0.15 : 1;
    }
  }

  /* ------------------------------------------------------------------ room */
  _room(id) {
    const cx = (id - 2) * 5;
    const info = ROOM_INFO[id];
    const g = new THREE.Group();
    g.position.set(cx, FLOOR_Y, -1.5);       // lokal: x -2.5..2.5, z -2.5..2.5 (z +2.5 = sisi selasar)
    this.scene.add(g);
    const v = { id, cx, group: g, fanSpeed: 0, flowPhase: 0, steam: [] };
    const pick = (obj, key, name) => { obj.userData = { room: id, key, name }; this.pickables.push(obj); return obj; };
    const rand = rng(id * 97);

    const floor = new THREE.Mesh(new THREE.BoxGeometry(4.85, 0.02, 4.85), M([0xc89f73, 0xb88a64, 0xd2ab7f][id - 1]));
    floor.position.set(0, 0.01, 0); floor.receiveShadow = true; g.add(floor);
    pick(floor, "floor", `Kamar ${id}`);

    // garis status di tepi lantai
    v.stripMat = new THREE.MeshBasicMaterial({ color: STATUS_HEX.AMAN, transparent: true, opacity: 0.7, toneMapped: false });
    for (const [w, d, x, z] of [[4.6, 0.06, 0, -2.3], [4.6, 0.06, 0, 2.3], [0.06, 4.6, -2.3, 0], [0.06, 4.6, 2.3, 0]]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(w, 0.012, d), v.stripMat);
      s.position.set(x, 0.03, z); g.add(s);
    }
    const wood = M(0x7c5a3a), woodLight = M(0xa47c55), white = M(0xf1f5f9), dark = M(0x334155), accent = M(info.color);

    // ---- kasur (kiri belakang)
    box(1.15, 0.3, 2.0, wood, -1.75, 0.15, -1.45, g);
    box(1.05, 0.16, 1.9, white, -1.75, 0.38, -1.45, g);
    box(1.07, 0.06, 1.15, accent, -1.75, 0.48, -0.95, g);
    box(0.6, 0.1, 0.32, white, -1.75, 0.51, -2.15, g);
    box(1.15, 0.7, 0.08, wood, -1.75, 0.35, -2.42, g);              // sandaran kepala

    // ---- rak buku (dinding belakang, tengah)
    const shelf = new THREE.Group(); shelf.position.set(0.15, 0, -2.27); g.add(shelf);
    for (const sx of [-0.5, 0.5]) box(0.04, 1.6, 0.3, woodLight, sx, 0.8, 0, shelf);
    box(1.04, 1.6, 0.02, woodLight, 0, 0.8, -0.14, shelf);
    for (const sy of [0.02, 0.42, 0.82, 1.22, 1.59]) box(1.0, 0.03, 0.3, woodLight, 0, sy, 0, shelf);
    const bookCols = [0xb91c1c, 0x1d4ed8, 0x15803d, 0xca8a04, 0x7c3aed, 0x0f766e, 0xea580c, 0xf8fafc];
    for (const level of [0.035, 0.435, 0.835]) {
      let x = -0.46;
      while (x < 0.42) {
        const w = 0.045 + rand() * 0.04, h = 0.22 + rand() * 0.12;
        if (rand() < 0.1) { x += 0.06; continue; }
        box(w, h, 0.2, M(bookCols[Math.floor(rand() * bookCols.length)]), x + w / 2, level + h / 2, 0.02, shelf);
        x += w + 0.006;
      }
    }

    // ---- lemari pakaian (dinding kanan, belakang)
    const ward = new THREE.Group(); ward.position.set(2.12, 0, -1.85); g.add(ward);
    box(0.58, 1.95, 1.15, wood, 0, 0.975, 0, ward);
    box(0.01, 1.85, 0.012, M(0x3f2a1a), -0.295, 0.98, 0, ward);
    for (const hz of [-0.07, 0.07]) box(0.03, 0.18, 0.025, M(0xd4d4d8, { metalness: 0.7, roughness: 0.3 }), -0.305, 1.0, hz, ward);
    pick(ward, "lemari", "Lemari pakaian");

    // ---- set meja belajar (dinding kanan, tengah) + kursi
    box(0.7, 0.05, 1.3, woodLight, 2.05, 0.75, -0.25, g);
    for (const [x, z] of [[1.75, -0.85], [2.35, -0.85], [1.75, 0.35], [2.35, 0.35]]) box(0.05, 0.73, 0.05, woodLight, x, 0.365, z, g);
    box(0.62, 0.35, 0.5, woodLight, 2.07, 0.55, 0.05, g);              // laci
    box(0.45, 0.05, 0.45, dark, 1.35, 0.45, -0.3, g);
    box(0.05, 0.5, 0.45, dark, 1.12, 0.72, -0.3, g);
    cyl(0.03, 0.03, 0.43, M(0x1f2937), 1.35, 0.21, -0.3, g, 8);

    // laptop (menghadap kursi / -x)
    const laptop = new THREE.Group(); laptop.position.set(1.98, 0.785, -0.4); laptop.rotation.y = -Math.PI / 2; g.add(laptop);
    box(0.36, 0.02, 0.25, M(0x9ca3af, { metalness: 0.6, roughness: 0.3 }), 0, 0, 0, laptop);
    v.laptopMat = glowMat(0x60a5fa);
    const scr = box(0.36, 0.23, 0.012, v.laptopMat, 0, 0.12, -0.13, laptop); scr.rotation.x = -0.25;
    pick(laptop, "laptop", "Laptop");

    // lampu meja
    const dl = new THREE.Group(); dl.position.set(2.2, 0.775, 0.2); g.add(dl);
    const lampBody = M(0x1f2937, { metalness: 0.4, roughness: 0.5 });
    cyl(0.07, 0.08, 0.03, lampBody, 0, 0.015, 0, dl, 16);
    cyl(0.012, 0.012, 0.36, lampBody, 0, 0.2, 0, dl, 6);
    box(0.26, 0.02, 0.02, lampBody, -0.12, 0.38, 0, dl);
    const dShade = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.11, 16, 1, true), M(0x0ea5e9, { side: THREE.DoubleSide }));
    dShade.position.set(-0.25, 0.35, 0); dl.add(dShade);
    v.deskBulbMat = glowMat(0xfff1c1);
    sphere(0.03, v.deskBulbMat, -0.25, 0.31, 0, dl, 10);
    v.deskLight = new THREE.PointLight(0xfff1c1, 0, 3, 1.6);
    v.deskLight.position.set(-0.25, 0.24, 0); dl.add(v.deskLight);
    pick(dl, "lampumeja", "Lampu meja");

    // ---- kipas angin berdiri
    const fan = new THREE.Group(); fan.position.set(-0.55, 0, 0.35); fan.rotation.y = Math.PI / 2 + 0.6; g.add(fan);
    const fanMat = M(0xe5e7eb);
    cyl(0.18, 0.2, 0.04, fanMat, 0, 0.02, 0, fan);
    cyl(0.022, 0.022, 1.05, fanMat, 0, 0.55, 0, fan, 10);
    const head = new THREE.Group(); head.position.set(0, 1.15, 0); fan.add(head);
    const motor = cyl(0.08, 0.08, 0.16, fanMat, 0, 0, -0.08, head); motor.rotation.x = Math.PI / 2;
    v.blades = new THREE.Group(); head.add(v.blades);
    const bladeMat = M(0x60a5fa, { transparent: true, opacity: 0.85 });
    for (let i = 0; i < 3; i++) {
      const holder = new THREE.Group();
      box(0.07, 0.24, 0.01, bladeMat, 0, 0.13, 0, holder);
      holder.rotation.z = (i * Math.PI * 2) / 3; v.blades.add(holder);
    }
    head.add(new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.008, 6, 32), M(0x9ca3af)));
    pick(fan, "kipas", "Kipas angin");

    // ---- rice cooker di atas kabinet kecil (kanan depan)
    box(0.5, 0.6, 0.55, woodLight, 2.12, 0.3, 1.55, g);
    const rice = new THREE.Group(); rice.position.set(2.1, 0.6, 1.55); g.add(rice);
    cyl(0.15, 0.14, 0.22, white, 0, 0.11, 0, rice);
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), white);
    lid.position.y = 0.22; lid.scale.y = 0.45; rice.add(lid);
    v.riceLedMat = glowMat(0xf97316);
    sphere(0.02, v.riceLedMat, -0.15, 0.1, 0, rice, 8);
    for (let i = 0; i < 5; i++) {
      const s = sphere(0.035, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }), 0, 0.3, 0, rice, 8);
      s.userData.phase = i / 5; v.steam.push(s);
    }
    pick(rice, "rice", "Rice cooker");

    // ---- setrika di meja setrika (kiri depan)
    const iron = new THREE.Group(); iron.position.set(-1.45, 0, 1.55); g.add(iron);
    box(1.1, 0.03, 0.34, M(0x64748b), 0, 0.82, 0, iron);
    for (const sg of [-1, 1]) { const leg = box(0.03, 0.9, 0.03, dark, 0, 0.41, 0, iron); leg.rotation.z = sg * 0.45; }
    const body = new THREE.Group(); body.position.set(0.25, 0.84, 0); iron.add(body);
    v.ironMat = glowMat(0xff6a00);
    box(0.24, 0.015, 0.13, v.ironMat, 0, 0.008, 0, body);
    box(0.22, 0.07, 0.12, M(0x0ea5e9), 0, 0.05, 0, body);
    box(0.14, 0.03, 0.03, M(0x0f172a), 0, 0.11, 0, body);
    v.ironLedMat = glowMat(0xef4444);
    sphere(0.012, v.ironLedMat, 0.06, 0.09, 0.061, body, 6);
    pick(iron, "setrika", "Setrika");

    // ---- lampu ruangan (gantung)
    cyl(0.008, 0.008, 0.3, M(0x111827), 0, 2.55, 0, g, 6);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.18, 24, 1, true), M(0xf8fafc, { side: THREE.DoubleSide }));
    shade.position.set(0, 2.38, 0); g.add(shade);
    v.bulbMat = glowMat(0xffe2b0);
    const bulb = sphere(0.07, v.bulbMat, 0, 2.3, 0, g);
    pick(bulb, "lampu", "Lampu ruangan");
    pick(shade, "lampu", "Lampu ruangan");
    v.light = new THREE.PointLight(0xffd9a0, 0, 9, 1.4);
    v.light.position.set(0, 2.2, 0); g.add(v.light);

    // ---- slave meter (kWh meter + relay), dinding kiri dekat pintu
    const slave = new THREE.Group(); slave.position.set(-2.355, 1.25, 2.1); g.add(slave);
    box(0.12, 0.5, 0.34, M(0xd1d5db), 0, 0, 0, slave);
    v.slaveScreenMat = new THREE.MeshBasicMaterial({ color: STATUS_HEX.AMAN, toneMapped: false });
    box(0.01, 0.16, 0.26, v.slaveScreenMat, 0.065, 0.09, 0, slave);
    v.relayLedMat = new THREE.MeshBasicMaterial({ color: 0x14532d, toneMapped: false });
    sphere(0.025, v.relayLedMat, 0.065, -0.13, 0.1, slave, 8);
    pick(slave, "slave", `Slave ${id} (kWh meter + relay)`);
    v.slaveObj = slave;                                       // titik bunyi relay & buzzer (audio.js)

    // ---- kabel + partikel arus
    const i = id - 1;
    const zRun = 1.35 + i * 0.09;
    const xs = cx - 2.36;
    const feed = polyPath([V(-7.3, 2.05, 2.5), V(-7.3, 2.65 + i * 0.05, 2.5), V(-7.3, 2.65 + i * 0.05, zRun),
      V(xs, 2.65 + i * 0.05, zRun), V(xs, 2.65 + i * 0.05, 0.72), V(xs, 1.7, 0.72)]);
    const roomPath = polyPath([V(xs, 1.7, 0.48), V(xs, 2.74, 0.48), V(xs, 2.74, -1.5), V(cx, 2.74, -1.5), V(cx, 2.42, -1.5)]);
    v.cableMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.5, emissive: STATUS_HEX.AMAN, emissiveIntensity: 0 });
    for (const p of [feed, roomPath]) this.scene.add(new THREE.Mesh(new THREE.TubeGeometry(p, 160, 0.024, 6, false), v.cableMat));
    v.feed = feed; v.roomPath = roomPath;
    v.flowMat = new THREE.MeshBasicMaterial({ color: STATUS_HEX.AMAN, toneMapped: false });
    v.feedDots = this._dots(28, v.flowMat);
    v.roomDots = this._dots(20, v.flowMat);

    // ---- label melayang
    const el = document.createElement("div");
    el.className = "room-label";
    el.dataset.status = "AMAN";
    el.innerHTML = `<b>KAMAR ${id} <span>• Slave ${id}</span></b><span class="rl-val">–</span><em class="rl-st">–</em>`;
    const label = new CSS2DObject(el);
    label.position.set(0, 3.4, 0); g.add(label);
    v.labelEl = el;

    this.rooms[id] = v;
  }

  _dots(n, mat) {
    const m = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 8, 8), mat, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.count = 0;
    this.scene.add(m);
    return m;
  }

  /* ---------------------------------------------------------------- master */
  _master() {
    const g = new THREE.Group(); g.position.set(-7.36, 1.6, 2.5); this.scene.add(g);
    box(0.14, 0.9, 0.7, M(0x4b5563, { metalness: 0.4, roughness: 0.5 }), 0, 0, 0, g);
    box(0.01, 0.22, 0.42, new THREE.MeshBasicMaterial({ color: 0x0f766e }), 0.075, -0.18, 0, g);
    this.masterLeds = [1, 2, 3].map((id, i) => {
      const m = new THREE.MeshBasicMaterial({ color: STATUS_HEX.AMAN, toneMapped: false });
      sphere(0.035, m, 0.08, 0.22, -0.18 + i * 0.18, g, 10);
      return m;
    });
    g.userData = { room: 0, key: "master", name: "Master (Arduino Mega + gateway MQTT)" };
    this.masterObj = g;                                       // titik dengung listrik (audio.js)
    this.pickables.push(g);
    const el = document.createElement("div");
    el.className = "room-label master";
    el.innerHTML = `<b>MASTER</b><span>Arduino Mega · MQTT</span>`;
    const label = new CSS2DObject(el); label.position.set(0.3, 0.85, 0); g.add(label);
  }

  /* ------------------------------------------------------- per-frame update */
  /** r: { status, tripped, amp, limit, visOn:Set } */
  updateRoom(id, r, dt) {
    const v = this.rooms[id];
    const t = this.time;
    const on = r.visOn;
    const waiting = r.status === "MENUNGGU DATA";
    const warn = r.status === "PERINGATAN" && !r.tripped;
    const statusHex = STATUS_HEX[r.status] ?? STATUS_HEX["MENUNGGU DATA"];
    const ratio = r.limit > 0 ? Math.min(1.2, r.amp / r.limit) : 0;
    const softPulse = 0.5 + 0.5 * Math.sin(t * 2.2);      // denyut pelan

    // lampu ruangan & lampu meja
    const lampOn = on.has("lampu");
    v.bulbMat.emissiveIntensity = lampOn ? 2.2 : 0;
    v.light.intensity = lampOn ? (this.night ? 9 : 3.5) : 0;
    const deskOn = on.has("lampumeja");
    v.deskBulbMat.emissiveIntensity = deskOn ? 2.5 : 0;
    v.deskLight.intensity = deskOn ? (this.night ? 2.2 : 1) : 0;

    // kipas (melambat halus saat listrik padam)
    const targetSpeed = on.has("kipas") ? 16 : 0;
    v.fanSpeed += (targetSpeed - v.fanSpeed) * Math.min(1, dt * 1.2);
    v.blades.rotation.z += v.fanSpeed * dt;

    // laptop (layar)
    v.laptopMat.emissiveIntensity = on.has("laptop") ? 1.2 : 0;

    // rice cooker + uap
    const riceOn = on.has("rice");
    v.riceLedMat.emissiveIntensity = riceOn ? 2.5 : 0;
    for (const s of v.steam) {
      const ph = (t * 0.35 + s.userData.phase) % 1;
      s.position.set(Math.sin(ph * 9 + s.userData.phase * 5) * 0.05, 0.28 + ph * 0.6, 0);
      s.scale.setScalar(0.6 + ph * 1.6);
      s.material.opacity = riceOn ? (1 - ph) * 0.3 : 0;
    }

    // setrika
    const ironOn = on.has("setrika");
    v.ironMat.emissiveIntensity = ironOn ? 1.2 : 0;
    v.ironLedMat.emissiveIntensity = ironOn ? 3 : 0;

    // garis status lantai: tetap, berdenyut pelan saat peringatan / trip
    v.stripMat.color.setHex(statusHex);
    v.stripMat.opacity = r.tripped ? 0.45 + softPulse * 0.45 : warn ? 0.5 + softPulse * 0.4 : 0.7;

    // slave: layar mengikuti status, LED relay merah saat trip (kedip pelan 1 Hz)
    v.slaveScreenMat.color.setHex(statusHex);
    v.relayLedMat.color.setHex(r.tripped ? (Math.sin(t * Math.PI * 2) > -0.3 ? 0xef4444 : 0x450a0a) : warn ? 0xf59e0b : 0x14532d);

    // kabel & aliran arus (hanya saat listrik mengalir)
    const flowing = !r.tripped && r.amp > 0.01;
    v.cableMat.emissive.setHex(statusHex);
    v.cableMat.emissiveIntensity = flowing ? 0.15 + ratio * 0.6 : 0;
    v.flowMat.color.setHex(statusHex);
    v.flowPhase = (v.flowPhase + dt * (0.06 + ratio * 0.35)) % 1;
    this._placeDots(v.feedDots, v.feed, flowing ? Math.max(3, Math.round(ratio * 28)) : 0, v.flowPhase);
    this._placeDots(v.roomDots, v.roomPath, flowing ? Math.max(2, Math.round(ratio * 20)) : 0, (v.flowPhase * 1.4) % 1);
  }

  _placeDots(mesh, path, n, phase) {
    n = Math.min(n, mesh.instanceMatrix.count);
    mesh.count = n;
    const m = this._tmpM || (this._tmpM = new THREE.Matrix4());
    for (let k = 0; k < n; k++) {
      const p = path.getPointAt((phase + k / n) % 1);
      m.makeTranslation(p.x, p.y, p.z);
      mesh.setMatrixAt(k, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  _updateCity(dt) {
    // siklus lampu lalu lintas (27 dtk): EW hijau 9, kuning 2.5, semua merah 2, NS hijau 9, kuning 2.5, semua merah 2
    this.tlTime = (this.tlTime + dt) % 27;
    const t = this.tlTime;
    this.signal.EW = t < 9 ? "G" : t < 11.5 ? "Y" : "R";
    this.signal.NS = t < 13.5 ? "R" : t < 22.5 ? "G" : t < 25 ? "Y" : "R";
    for (const tl of this.trafficLights) {
      const st = this.signal[tl.group];
      tl.R.emissiveIntensity = st === "R" ? 3 : 0.06;
      tl.Y.emissiveIntensity = st === "Y" ? 3 : 0.06;
      tl.G.emissiveIntensity = st === "G" ? 3 : 0.06;
    }

    // mobil: berhenti di garis henti saat merah/kuning, jaga jarak dengan mobil di depan
    const ACC = 3, BRAKE = 8, DECEL = 4;   // jarak antre = setengah panjang kedua kendaraan + 0.6 m
    for (const c of this.cars) {
      let desired = c.vmax;
      const dist = c.dir * (c.stop - c.pos);                 // jarak ke titik berhenti (>0 = belum lewat)
      const st = this.signal[c.group];
      const cannotStop = dist < (c.speed * c.speed) / (2 * BRAKE) + 0.3;   // kuning: lanjut hanya jika sudah tak sempat mengerem
      const hold = dist > -0.05 && dist < 14 && st !== "G" && !(st === "Y" && cannotStop);
      if (hold) desired = Math.min(desired, Math.sqrt(2 * DECEL * Math.max(0, dist)));
      for (const o of this.cars) {
        // kendaraan di depan pada arah yang sama (mobil & motor saling antre)
        if (o === c || o.axis !== c.axis || o.dir !== c.dir) continue;
        const need = c.half + o.half + 0.6, gap = c.dir * (o.pos - c.pos) - need;
        if (gap > -need && gap < 12) desired = Math.min(desired, Math.sqrt(2 * DECEL * Math.max(0, gap - 0.4)));
      }
      if (c.speed > desired) c.speed = Math.max(desired, c.speed - BRAKE * dt);
      else c.speed = Math.min(desired, c.speed + ACC * dt);
      c.pos += c.dir * c.speed * dt;
      if (hold && c.dir * (c.stop - c.pos) < 0) { c.pos = c.stop; c.speed = 0; }
      if (c.pos > 72) c.pos -= 144;
      if (c.pos < -72) c.pos += 144;
      c.brakeMat.emissiveIntensity = c.speed < c.vmax * 0.6 ? 2.5 : (this.night ? 0.6 : 0.2);
    }
    this._placeCars();
    if (this.pedGroup && this.pedGroup.visible) this._placePeds(Math.min(dt, 0.1));
    if (this.streetLights) for (const l of this.streetLights) l.intensity = this.night ? 6 : 0;
  }

  setMasterLed(id, hex) { this.masterLeds[id - 1].color.setHex(hex); }

  setLabel(id, valueText, statusText, status) {
    const v = this.rooms[id];
    v.labelEl.querySelector(".rl-val").textContent = valueText;
    v.labelEl.querySelector(".rl-st").textContent = statusText;
    v.labelEl.dataset.status = status;
  }

  setSelected(id) {
    for (const k of Object.keys(this.rooms)) this.rooms[k].labelEl.classList.toggle("selected", Number(k) === id);
  }

  /** Pasang/buka atap kos. animate: atap turun/naik sambil memudar. */
  setRoof(visible, animate = false) {
    this.roofTarget = visible ? 1 : 0;
    if (!animate) { this.roofAlpha = this.roofTarget; this._applyRoofAlpha(); }
  }
  setLabelsVisible(on) { this.labels.domElement.style.display = on ? "" : "none"; }

  /* ---------------------------------------------------------------- camera */
  _fit() {
    const a = this.camera.aspect;
    return a < 0.7 ? 2.2 : a < 1 ? 1.75 : a < 1.35 ? 1.3 : a < 1.7 ? 1.08 : 1;
  }
  _homeView() {
    const f = this._fit();
    const shift = this.camera.aspect > 1.3 ? -1.3 : 0;   // beri ruang untuk kartu kamar di kiri
    return { pos: V(shift + 2, 14.5 * f, 16.5 * f), target: V(shift, 0, 0.8) };
  }
  flyHome() { this.userMoved = false; const h = this._homeView(); this._fly(h.pos, h.target); }
  flyToRoom(id) {
    const cx = this.rooms[id].cx;
    const f = Math.min(1.6, this._fit());
    this._fly(V(cx + 1.2 * f, 6.2 * f, 5.8 * f), V(cx, 0.9, -1.3));
  }
  _fly(pos, target) {
    this.tween = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: pos, t1: target, k: 0 };
  }


  /* ----------------------------------------------------------------- intro */
  /*
   * Animasi pembuka, satu lintasan kamera tanpa berhenti:
   *   serong dari barat (gapura PENS di kanan) → maju menyusuri jalan ke persimpangan → rumah kos →
   *   orbit 360° → tampilan awal.
   * Posisi & titik pandang mengikuti kurva Catmull-Rom (centripetal) yang diparameterkan panjang lintasan;
   * waktu → jarak tempuh memakai interpolasi kubik monoton, jadi kecepatan berubah halus (C1) dan
   * hanya nol di awal & akhir.
   */
  playIntro({ onDone } = {}) {
    const home = this._homeView();
    const hp = home.pos, ht = home.target;
    const R = Math.hypot(hp.x - ht.x, hp.z - ht.z), a0 = Math.atan2(hp.x - ht.x, hp.z - ht.z), H = hp.y;
    // kunci: [waktu (dtk), posisi kamera, titik pandang]
    const keys = [
      // 1) mulai serong dari barat di atas jalan depan: gapura & menara PENS di kanan, jalan menuju persimpangan
      [0.0, V(-96, 34, -6), V(-40, 4, 17)],
      // 2) maju menyusuri jalan, melewati gapura PENS, pandangan ke arah persimpangan
      [5.4, V(-44, 15, 7), V(-14, 2, 11)],
      // 3) di atas mulut persimpangan, pandangan mulai berbelok ke rumah kos
      [7.6, V(-22, 13, 11), V(-6, 1, 6)],
      // 4) menyerong ke depan rumah kos, lalu langsung masuk orbit
      [9.2, V(-8, 15, 19), V(-2, 0.5, 2)],
    ];
    // orbit 360° searah posisi tampilan awal, naik sedikit di sisi belakang agar tidak menembus gedung
    const N = 12, orbitStart = 10.1, step = [0.76, 0.74, 0.72, 0.72, 0.72, 0.72, 0.72, 0.75, 0.85, 1.0, 1.25, 1.7];
    let t = orbitStart;
    for (let j = 0; j <= N; j++) {
      const k = j / N, ang = a0 + Math.PI * 2 * k;
      const lift = Math.sin(Math.PI * k) * 9;
      keys.push([t, V(ht.x + Math.sin(ang) * R, H + lift, ht.z + Math.cos(ang) * R),
        V(ht.x, ht.y + 0.6 * Math.sin(Math.PI * k), ht.z - 1.2 * Math.sin(Math.PI * k))]);
      if (j < N) t += step[j];
    }
    keys[keys.length - 1][1] = hp.clone(); keys[keys.length - 1][2] = ht.clone();
    const times = keys.map((k) => k[0]);
    const track = (pts) => {
      const c = new THREE.CatmullRomCurve3(pts, false, "centripetal");
      c.arcLengthDivisions = 160 * (pts.length - 1);
      const L = c.getLengths(c.arcLengthDivisions);
      const at = pts.map((_, i) => L[Math.round((i * c.arcLengthDivisions) / (pts.length - 1))]);
      return { c, total: L[L.length - 1], map: monotoneCubic(times, at) };
    };
    const fog = this.scene.fog;
    this.intro = {
      t: 0, T: times[times.length - 1], pos: track(keys.map((k) => k[1])), tgt: track(keys.map((k) => k[2])),
      onDone, home, fog: fog ? { near: fog.near, far: fog.far } : null, tv: V(0, 0, 0),
    };
    this.tween = null;
    this.controls.enabled = false;
    this._updateIntro(0);
  }

  get introActive() { return !!this.intro; }

  skipIntro() {
    if (!this.intro) return;
    const done = this.intro.onDone;
    this._endIntro();
    this.flyHome();
    done?.(true);
  }

  _endIntro() {
    const it = this.intro;
    if (it.fog && this.scene.fog) { this.scene.fog.near = it.fog.near; this.scene.fog.far = it.fog.far; }
    this.intro = null;
    this.controls.enabled = true;
  }

  _updateIntro(dt) {
    const it = this.intro;
    it.t += dt;
    if (it.t >= it.T) {
      const { home, onDone } = it;
      this.camera.position.copy(home.pos); this.controls.target.copy(home.target);
      this.camera.lookAt(home.target);
      this.userMoved = false;
      this._endIntro();
      onDone?.(false);
      return;
    }
    const sample = (tr, out) => tr.c.getPointAt(Math.min(1, Math.max(0, tr.map(it.t) / tr.total)), out);
    sample(it.pos, this.camera.position);
    sample(it.tgt, it.tv);
    this.camera.lookAt(it.tv);
    this.controls.target.copy(it.tv);
    // kabut dilonggarkan saat kamera masih jauh, lalu kembali normal
    if (it.fog && this.scene.fog) {
      const k = 1 + 0.9 * Math.max(0, 1 - it.t / 5);
      this.scene.fog.near = it.fog.near * k; this.scene.fog.far = it.fog.far * k;
    }
  }

  /* ---------------------------------------------------------------- picking */
  pick(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this._ray = this._ray || new THREE.Raycaster();
    this._ray.setFromCamera(ndc, this.camera);
    const hits = this._ray.intersectObjects(this.pickables, true);
    for (const h of hits) {
      let o = h.object;
      while (o && !(o.userData && o.userData.key)) o = o.parent;
      if (o) return o.userData;
    }
    return null;
  }

  /* ----------------------------------------------------------------- frame */
  render(dt) {
    this.time += dt;
    this._updateLamps(dt);
    this._updateCity(dt);
    this._updateCats(dt);
    if (this.roofAlpha !== this.roofTarget) {
      const d = this.roofTarget - this.roofAlpha, step = dt / 0.9;
      this.roofAlpha = Math.abs(d) <= step ? this.roofTarget : this.roofAlpha + Math.sign(d) * step;
      this._applyRoofAlpha();
    }
    if (this.insetCur !== this.insetGoal) {
      const d = this.insetGoal - this.insetCur, step = Math.max(1, Math.abs(d)) * Math.min(1, dt * 6);
      this.insetCur = Math.abs(d) < 1 ? this.insetGoal : this.insetCur + Math.sign(d) * step;
      this._applyInset();
    }
    if (this.intro) {
      this._updateIntro(dt);
      this.renderer.render(this.scene, this.camera);
      this.labels.render(this.scene, this.camera);
      return;
    }
    if (this.tween) {
      const tw = this.tween;
      tw.k = Math.min(1, tw.k + dt / 0.9);
      const e = tw.k < 0.5 ? 2 * tw.k * tw.k : 1 - Math.pow(-2 * tw.k + 2, 2) / 2;
      this.camera.position.lerpVectors(tw.p0, tw.p1, e);
      this.controls.target.lerpVectors(tw.t0, tw.t1, e);
      if (tw.k >= 1) this.tween = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  /* Panel lebar di kanan menutupi sebagian layar: geser pusat gambar ke kiri sejauh separuh lebarnya
     (setViewOffset), jadi kamar yang di-zoom tetap di tengah area yang terlihat. 0 = normal. */
  setInset(px) { this.insetGoal = Math.max(0, px || 0); if (this.insetCur === undefined) this.insetCur = 0; }
  _applyInset() {
    const s = this.insetCur || 0;
    if (s < 0.5) { if (this.camera.view && this.camera.view.enabled) this.camera.clearViewOffset(); return; }
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.camera.setViewOffset(w, h, s / 2, 0, w, h);
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._applyInset();
    if (!this.userMoved && !this.tween && !this.intro && this.controls) {
      const home = this._homeView();
      this.camera.position.copy(home.pos);
      this.controls.target.copy(home.target);
    }
  }
}
