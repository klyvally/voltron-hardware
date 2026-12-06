/* ==========================================================================
   VOLTRON 3D — Suasana suara (Web Audio, semua disintesis di browser; tanpa file audio).

   Suara 3D (makin dekat kamera makin keras, kiri/kanan mengikuti posisi):
     - mesin mobil & motor yang lewat (nada naik-turun mengikuti kecepatan, idle saat lampu merah)
     - klakson sesekali, meong kucing sesekali
     - kipas angin tiap kamar (mengikuti putaran kipas)
     - dengung listrik di panel master (makin keras saat total arus besar)
     - relay "klak" + buzzer slave saat TRIP, bip dobel saat PERINGATAN, klik saklar saat alat ON/OFF
   Suara latar: dengung lalu lintas kota, angin (makin terasa saat kamera tinggi),
     kicau burung (siang) dan jangkrik (malam).

   Browser hanya mengizinkan suara setelah ada interaksi pengguna, jadi suara baru menyala
   setelah tombol 🔊 Suara ditekan (atau klik pertama, bila sebelumnya sudah diaktifkan).
   Musik pengantar mengiringi animasi intro (introStart / introEnd).
   ========================================================================== */

import * as THREE from "three";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

export class SoundScape {
  /** @param {import("./scene.js").KosScene} scene */
  constructor(scene) {
    this.scene = scene;
    this.enabled = false;
    this.volume = 1.0;
    this.ctx = null;
    this.prev = {};             // status kamar sebelumnya, untuk mendeteksi TRIP / pulih / peringatan
    this._acc = 0;
    this.duck = 1;              // < 1 saat musik intro: suara latar & kendaraan dipelankan
  }

  /* ------------------------------------------------------------ on / off */
  async enable() {
    if (!this.ctx) this._init();
    if (this.ctx.state !== "running") await this.ctx.resume();
    this.enabled = true;
    this.listener.gain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.4);
  }

  disable() {
    this.enabled = false;
    if (!this.ctx) return;
    this.listener.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    setTimeout(() => { if (!this.enabled && this.ctx.state === "running") this.ctx.suspend(); }, 400);
  }

  /** dipanggil saat tab disembunyikan / ditampilkan lagi */
  pause(hidden) {
    if (!this.ctx || !this.enabled) return;
    if (hidden) this.ctx.suspend(); else this.ctx.resume();
  }

  /* ------------------------------------------------------------- setup */
  _init() {
    const S = this.scene;
    this.listener = new THREE.AudioListener();
    this.listener.gain.gain.value = 0;
    S.camera.add(this.listener);
    const ctx = (this.ctx = this.listener.context);
    this.out = this.listener.getInput();
    // limiter di ujung rantai supaya tidak pernah pecah (clipping), apa pun yang berbunyi bersamaan
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.15;
    this.listener.gain.disconnect(); this.listener.gain.connect(lim).connect(ctx.destination);
    this.limiter = lim;

    // bus latar
    const bus = (v) => { const g = ctx.createGain(); g.gain.value = v; g.connect(this.out); return g; };
    this.bus = { city: bus(0), wind: bus(0), birds: bus(0), night: bus(0), fx: bus(1) };

    // buffer dasar
    this.noise = this._noiseBuffer(3, "white");
    this.brown = this._noiseBuffer(4, "brown");
    this.pink = this._noiseBuffer(4, "pink");

    // ---- dengung lalu lintas kota (brown noise, lowpass)
    this._loop(this.brown, [this._biquad("lowpass", 260, 0.5)], this.bus.city);
    // ---- angin: pink noise bandpass yang "bernafas" pelan
    const windGain = ctx.createGain(); windGain.gain.value = 0.6;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.09;
    const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 0.4;
    lfo.connect(lfoAmt).connect(windGain.gain); lfo.start();
    this._loop(this.pink, [this._biquad("bandpass", 520, 0.6), windGain], this.bus.wind);
    // ---- jangkrik: 3 ekor, nada tinggi dipotong-potong (AM cepat × gerbang lambat)
    for (let k = 0; k < 3; k++) {
      const osc = ctx.createOscillator(); osc.frequency.value = 4300 + k * 280;
      const am = ctx.createGain(); am.gain.value = 0.5;
      const amLfo = ctx.createOscillator(); amLfo.type = "square"; amLfo.frequency.value = 26 + k * 4;
      const amAmt = ctx.createGain(); amAmt.gain.value = 0.5; amLfo.connect(amAmt).connect(am.gain);
      const gate = ctx.createGain(); gate.gain.value = 0.5;
      const gLfo = ctx.createOscillator(); gLfo.type = "square"; gLfo.frequency.value = 1.4 + k * 0.55;
      const gAmt = ctx.createGain(); gAmt.gain.value = 0.5; gLfo.connect(gAmt).connect(gate.gain);
      const pan = ctx.createStereoPanner(); pan.pan.value = [-0.7, 0.15, 0.75][k];
      const lvl = ctx.createGain(); lvl.gain.value = 0.16;
      osc.connect(am).connect(gate).connect(lvl).connect(pan).connect(this.bus.night);
      for (const o of [osc, amLfo, gLfo]) o.start(ctx.currentTime + k * 0.37);
    }
    this.nextBird = 0; this.nextHorn = ctx.currentTime + rand(12, 25); this.nextMeow = ctx.currentTime + rand(15, 30);

    // ---- mesin kendaraan (PositionalAudio menempel di tiap kendaraan)
    this.engineCar = this._engineBuffer(38, false);
    this.engineMoto = this._engineBuffer(52, true);
    this.vehicles = [];
    S.cars.forEach((c, i) => {
      if (S.lite && i % 2) return;                         // HP: separuh kendaraan saja
      const a = this._positional(c.g, c.moto ? this.engineMoto : this.engineCar, {
        ref: c.moto ? 3 : 4.5, rolloff: 1.3, volume: c.moto ? 0.32 : 0.38,
        filter: this._biquad("lowpass", c.moto ? 1800 : 1000, 0.7)
      });
      this.vehicles.push({ c, a, base: rand(0.9, 1.1) });
    });

    // ---- kipas angin tiap kamar + dengung listrik master
    this.fans = {};
    for (const id of [1, 2, 3]) {
      const v = S.rooms[id];
      if (!v || !v.blades) continue;
      this.fans[id] = this._positional(v.blades, this.noise, {
        ref: 1.4, rolloff: 1.2, volume: 0, filter: this._biquad("bandpass", 420, 0.9)
      });
    }
    if (S.masterObj) {
      const hum = ctx.createGain(); hum.gain.value = 1;
      [[100, 0.5], [150, 0.25], [200, 0.3], [300, 0.12]].forEach(([f, v]) => {
        const o = ctx.createOscillator(); o.frequency.value = f;
        const g = ctx.createGain(); g.gain.value = v; o.connect(g).connect(hum); o.start();
      });
      this.hum = new THREE.PositionalAudio(this.listener);
      this._panner(this.hum, 1.2, 1.4);
      this.hum.setNodeSource(hum); this.hum.setVolume(0);
      S.masterObj.add(this.hum);
    }
  }

  /* --------------------------------------------------- pembangkit buffer */
  _noiseBuffer(sec, color) {
    const ctx = this.ctx, sr = ctx.sampleRate, n = Math.floor(sec * sr), fade = Math.floor(sr * 0.15);
    const tmp = new Float32Array(n + fade);
    let b = 0, p0 = 0, p1 = 0, p2 = 0;
    for (let i = 0; i < tmp.length; i++) {
      const w = Math.random() * 2 - 1;
      if (color === "brown") { b = (b + 0.02 * w) / 1.02; tmp[i] = b * 3.5; }
      else if (color === "pink") { p0 = 0.997 * p0 + 0.029591 * w; p1 = 0.985 * p1 + 0.032534 * w; p2 = 0.95 * p2 + 0.048056 * w; tmp[i] = (p0 + p1 + p2 + 0.05 * w) * 1.6; }
      else tmp[i] = w * 0.5;
    }
    // ujung dicampur ke awal supaya loop tidak "klik"
    const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
    d.set(tmp.subarray(0, n));
    for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = d[i] * k + tmp[n + i] * (1 - k); }
    return buf;
  }

  /** Buffer mesin 1 detik yang tersambung mulus (frekuensi bilangan bulat). moto = satu silinder, lebih "brebet". */
  _engineBuffer(f0, moto) {
    const ctx = this.ctx, sr = ctx.sampleRate, n = sr;
    const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
    const table = Float32Array.from({ length: 256 }, () => Math.random() * 2 - 1);
    const harm = Array.from({ length: 10 }, (_, h) => ({ a: 1 / (h + 1) ** (moto ? 0.8 : 1.1), ph: Math.random() * 6.283 }));
    const fire = moto ? f0 : f0 * 2;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let s = 0;
      harm.forEach((h, k) => { s += h.a * Math.sin(6.283 * f0 * (k + 1) * t + h.ph); });
      const ph = (t * fire) % 1;
      const pulse = Math.exp(-ph * (moto ? 9 : 6));
      s = s * (0.55 + 0.45 * pulse) + table[Math.floor(ph * 256)] * pulse * (moto ? 0.9 : 0.5);
      d[i] = s; peak = Math.max(peak, Math.abs(s));
    }
    for (let i = 0; i < n; i++) d[i] /= peak;
    return buf;
  }

  /* ------------------------------------------------------------ helper */
  _biquad(type, f, q) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }

  _loop(buffer, chain, dest) {
    const src = this.ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
    let node = src;
    for (const c of chain) node = node.connect(c);
    node.connect(dest);
    src.start(this.ctx.currentTime, Math.random() * buffer.duration);
    return src;
  }

  _panner(a, ref, rolloff) {
    a.panner.panningModel = "equalpower";
    a.setDistanceModel("inverse"); a.setRefDistance(ref); a.setRolloffFactor(rolloff); a.setMaxDistance(200);
  }

  _positional(obj, buffer, { ref, rolloff, volume, filter }) {
    const a = new THREE.PositionalAudio(this.listener);
    this._panner(a, ref, rolloff);
    a.setBuffer(buffer); a.setLoop(true); a.setVolume(volume);
    if (filter) a.setFilter(filter);
    a.offset = Math.random() * buffer.duration * 0.9;
    obj.add(a); a.play();
    return a;
  }

  /** Simpul masukan untuk suara sekali-bunyi di titik dunia (x, y, z). */
  _at(pos, ref = 2, rolloff = 1.3) {
    const p = this.ctx.createPanner();
    p.panningModel = "equalpower"; p.distanceModel = "inverse"; p.refDistance = ref; p.rolloffFactor = rolloff;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    p.connect(this.bus.fx);
    return p;
  }

  _worldPos(obj) { return obj.getWorldPosition(new THREE.Vector3()); }

  _env(g, t, peak, a, hold, r) {
    g.gain.value = 0;                       // senyap juga SEBELUM t (bawaan GainNode = 1)
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + r);
  }

  _tone(dest, type, f, t, dur, peak) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f;
    const g = this.ctx.createGain(); this._env(g, t, peak, 0.004, dur, 0.03);
    o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.08);
    return o;
  }

  _burst(dest, t, dur, peak, filter) {
    const s = this.ctx.createBufferSource(); s.buffer = this.noise;
    const g = this.ctx.createGain(); this._env(g, t, peak, 0.001, 0, dur);
    s.connect(filter).connect(g).connect(dest); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  /* --------------------------------------------------------- efek sesaat */
  /** relay mengunci / melepas: klak logam + dentum pendek */
  relay(id) {
    const v = this.scene.rooms[id]; if (!this._ok() || !v?.slaveObj) return;
    const dest = this._at(this._worldPos(v.slaveObj), 6, 0.7), t = this.ctx.currentTime + 0.01;
    this._burst(dest, t, 0.03, 0.9, this._biquad("bandpass", 2600, 1.2));
    const o = this.ctx.createOscillator(); o.frequency.setValueAtTime(170, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.08);
    const g = this.ctx.createGain(); this._env(g, t, 0.7, 0.002, 0, 0.09);
    o.connect(g).connect(dest); o.start(t); o.stop(t + 0.15);
  }

  /** buzzer slave: kind "trip" (5 bip panjang), "warn" (bip dobel), "reset" (1 bip pendek naik) */
  buzzer(id, kind) {
    const v = this.scene.rooms[id]; if (!this._ok() || !v?.slaveObj) return;
    const dest = this._at(this._worldPos(v.slaveObj), 8, 0.7), t0 = this.ctx.currentTime + 0.05;   // alarm: tetap terdengar dari jauh
    const lp = this._biquad("lowpass", 5000, 0.7); lp.connect(dest);
    if (kind === "trip") for (let i = 0; i < 5; i++) this._tone(lp, "square", 2650, t0 + 0.12 + i * 0.32, 0.18, 0.22);
    else if (kind === "warn") for (let i = 0; i < 2; i++) this._tone(lp, "square", 2400, t0 + i * 0.15, 0.07, 0.16);
    else { const o = this._tone(lp, "square", 1700, t0 + 0.12, 0.09, 0.15); o.frequency.linearRampToValueAtTime(2300, t0 + 0.21); }
  }

  /** klik saklar saat alat dinyalakan/dimatikan */
  click(id, on) {
    const v = this.scene.rooms[id]; if (!this._ok() || !v) return;
    const pos = this._worldPos(v.slaveObj || v.blades);
    const dest = this._at(pos, 5, 0.8), t = this.ctx.currentTime + 0.005;
    this._burst(dest, t, 0.012, 0.6, this._biquad("highpass", 2500, 0.7));
    this._tone(dest, "triangle", on ? 1300 : 950, t, 0.01, 0.12);
  }

  _ok() { return this.ctx && this.enabled; }

  _horn() {
    const S = this.scene, cam = S.camera.position;
    const near = S.cars.filter((c) => c.g.position.distanceTo(cam) < 45 && c.speed > 0.5);
    if (!near.length) return;
    const c = near[Math.floor(Math.random() * near.length)];
    const dest = this._at(c.g.position, c.moto ? 3 : 5), t = this.ctx.currentTime + 0.02;
    const lp = this._biquad("lowpass", 2200, 0.8); lp.connect(dest);
    const fs = c.moto ? [620, 780] : [415, 520];
    const beeps = Math.random() < 0.5 ? 2 : 1;
    for (let b = 0; b < beeps; b++) for (const f of fs) this._tone(lp, "square", f, t + b * 0.22, beeps > 1 ? 0.1 : 0.32, 0.09);
  }

  _meow() {
    const cats = this.scene.cats || [];
    if (!cats.length) return;
    const c = cats[Math.floor(Math.random() * cats.length)];
    const dest = this._at(this._worldPos(c.head || c.root), 1.5), t = this.ctx.currentTime + 0.02, dur = rand(0.45, 0.7);
    const o = this.ctx.createOscillator(); o.type = "sawtooth";
    const f = rand(480, 620);
    o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * 1.45, t + dur * 0.35); o.frequency.linearRampToValueAtTime(f * 0.8, t + dur);
    const bp = this._biquad("bandpass", 900, 2.2);
    bp.frequency.setValueAtTime(700, t); bp.frequency.linearRampToValueAtTime(1500, t + dur * 0.35); bp.frequency.linearRampToValueAtTime(800, t + dur);
    const g = this.ctx.createGain(); this._env(g, t, 0.35, 0.05, dur * 0.6, dur * 0.35);
    o.connect(bp).connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.1);
  }

  _bird() {
    const ctx = this.ctx, t0 = ctx.currentTime + 0.02;
    const pan = ctx.createStereoPanner(); pan.pan.value = rand(-0.85, 0.85); pan.connect(this.bus.birds);
    const notes = 2 + Math.floor(Math.random() * 4), base = rand(2600, 4200), step = rand(0.08, 0.14);
    const o = ctx.createOscillator();
    const g = ctx.createGain(); g.gain.value = 0;
    for (let i = 0; i < notes; i++) {
      const ts = t0 + i * step, f = base * rand(0.92, 1.1);
      o.frequency.setValueAtTime(f, ts); o.frequency.exponentialRampToValueAtTime(f * rand(1.2, 1.5), ts + step * 0.6);
      g.gain.setValueAtTime(0, ts); g.gain.linearRampToValueAtTime(0.5, ts + 0.01); g.gain.linearRampToValueAtTime(0, ts + step * 0.65);
    }
    o.connect(g).connect(pan); o.start(t0); o.stop(t0 + notes * step + 0.1);
  }

  /* ---------------------------------------------------------- musik intro */
  /*
   * Musik pengantar ±20.5 dtk, mengikuti animasi kamera (scene.playIntro):
   *   0 – 9 dtk   pad hangat C mayor yang perlahan "terbuka" + desir naik; bunyi "power-up" + arpeggio saat judul VOLTRON muncul
   *   2 dtk ~     denyut bas 120 BPM (seperti detak listrik); hi-hat masuk saat kamera mendekati kos (5.4 dtk)
   *   9.2 dtk     whoosh saat kamera menukik ke orbit; 10.1 dtk akor F → Am → G + arpeggio bergema selama orbit 360°
   *   akhir       introEnd(): akor C + dentum + kilau & percik "listrik menyala" saat kamera tiba di tampilan awal
   * offset: detik intro yang sudah lewat (suara dinyalakan di tengah intro).
   */
  introStart(offset = 0) {
    if (!this._ok()) return;
    this._introFade(0.05);
    const ctx = this.ctx, now = ctx.currentTime, t0 = now + 0.05 - offset;
    // (tanpa compressor: DynamicsCompressor Web Audio menambah "makeup gain" otomatis → bisa pecah)
    const bus = ctx.createGain(); bus.gain.value = 0; bus.gain.setTargetAtTime(1.3, now, 0.35);
    bus.connect(this.out);
    const echo = ctx.createDelay(1); echo.delayTime.value = 0.375;
    const fb = ctx.createGain(); fb.gain.value = 0.38;
    const echoLp = this._biquad("lowpass", 2800, 0.5);
    echo.connect(echoLp).connect(fb).connect(echo); echoLp.connect(bus);
    this.introBus = bus; this.duck = 0.3;
    const T = (s) => t0 + s;
    const ahead = (s) => T(s) >= now - 0.01;

    // ---- pad akor (2 saw sedikit fals per nada → hangat & lebar)
    const CHORDS = [
      [0, 10.4, [130.81, 196.0, 246.94, 329.63], true],    // Cmaj7, filter membuka
      [10.1, 14.3, [174.61, 220.0, 261.63, 329.63]],        // Fmaj7
      [14.0, 17.3, [110.0, 220.0, 261.63, 329.63]],         // Am7
      [17.0, 27, [98.0, 196.0, 246.94, 293.66]],            // G (bertahan sampai akhir intro)
    ];
    for (const [a, b, notes, open] of CHORDS) {
      if (!ahead(b)) continue;
      const s = Math.max(T(a), now), e = T(b);
      const lp = this._biquad("lowpass", open ? 320 : 1700, 0.7);
      if (open) { lp.frequency.setValueAtTime(320, T(0)); lp.frequency.exponentialRampToValueAtTime(2200, T(9)); }
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, s);
      const lvl = open ? 0.05 : 0.038;
      g.gain.linearRampToValueAtTime(lvl, s + (open ? 2.5 : 0.6));
      g.gain.setValueAtTime(lvl, Math.max(s + 0.7, e - 0.5));
      g.gain.linearRampToValueAtTime(0, e);
      lp.connect(g).connect(bus);
      for (const f of notes) for (const det of [-7, 7]) {
        const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.detune.value = det;
        o.connect(lp); o.start(s); o.stop(e + 0.05);
      }
    }

    // ---- desir naik di awal & whoosh saat menukik ke orbit
    const sweep = (a, dur, f0, f1, peak) => {
      if (!ahead(a + dur)) return;
      const src = ctx.createBufferSource(); src.buffer = this.pink;
      const bp = this._biquad("bandpass", f0, 1.1);
      bp.frequency.setValueAtTime(f0, T(a)); bp.frequency.exponentialRampToValueAtTime(f1, T(a + dur));
      const g = ctx.createGain(); g.gain.setValueAtTime(0, T(a));
      g.gain.linearRampToValueAtTime(peak, T(a + dur * 0.7)); g.gain.linearRampToValueAtTime(0, T(a + dur));
      src.connect(bp).connect(g).connect(bus); src.start(Math.max(T(a), now), Math.random()); src.stop(T(a + dur) + 0.05);
    };
    sweep(0, 3.2, 250, 3200, 0.35);
    sweep(8.4, 1.9, 500, 4200, 0.45);

    // ---- "power-up" + arpeggio saat judul muncul
    if (ahead(0.4)) {
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(180, T(0.4)); o.frequency.exponentialRampToValueAtTime(1400, T(1.1));
      const g = ctx.createGain(); this._env(g, T(0.4), 0.07, 0.05, 0.4, 0.35);
      o.connect(g).connect(bus); g.connect(echo); o.start(T(0.4)); o.stop(T(1.3));
    }
    const pluck = (s, f, peak, dur = 0.45) => {
      if (!ahead(s)) return;
      const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = f;
      const g = ctx.createGain(); this._env(g, T(s), peak, 0.004, 0.02, dur);
      o.connect(g); g.connect(bus); g.connect(echo); o.start(T(s)); o.stop(T(s) + dur + 0.1);
    };
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => pluck(1.0 + i * 0.1, f, 0.07, 0.6));

    // ---- denyut bas 120 BPM (akar akor), makin tegas setelah 4 ketukan
    const ROOT = (s) => (s < 10.1 ? 65.41 : s < 14 ? 87.31 : s < 17 ? 55.0 : 49.0);
    for (let s = 2; s < 20.3; s += 0.5) {
      if (!ahead(s)) continue;
      const f = ROOT(s), o = ctx.createOscillator();
      o.frequency.setValueAtTime(f * 2.2, T(s)); o.frequency.exponentialRampToValueAtTime(f, T(s) + 0.06);
      const g = ctx.createGain(); this._env(g, T(s), s < 4 ? 0.12 : 0.22, 0.005, 0.05, 0.3);
      o.connect(g).connect(bus); o.start(T(s)); o.stop(T(s) + 0.45);
    }
    // ---- hi-hat (seperdelapan, aksen di ketukan lemah) mulai kamera mendekati kos
    for (let s = 5.5; s < 20.3; s += 0.25) {
      if (!ahead(s)) continue;
      const off = Math.round((s - 5.5) / 0.25) % 2 === 1;
      this._burst(bus, T(s), off ? 0.06 : 0.035, off ? 0.07 : 0.04, this._biquad("highpass", 7500, 0.7));
    }
    // ---- arpeggio bergema selama orbit
    const ARP = (s) => (s < 14 ? [349.23, 440, 523.25, 659.25] : s < 17 ? [440, 523.25, 659.25, 880] : [392, 493.88, 587.33, 783.99]);
    const PAT = [0, 1, 2, 3, 2, 1, 2, 3];
    let k = 0;
    for (let s = 10.1; s < 20.2; s += 0.25, k++) pluck(s, ARP(s)[PAT[k % PAT.length]], 0.035, 0.35);

    // cadangan: bila introEnd tidak terpanggil, tutup sendiri
    clearTimeout(this._introTimer);
    this._introTimer = setTimeout(() => this.introEnd(true), (T(24) - now) * 1000);
  }

  /** skipped: intro dilewati (musik memudar cepat) atau selesai (akor penutup "listrik menyala") */
  introEnd(skipped) {
    clearTimeout(this._introTimer);
    if (!this.introBus) { this.duck = 1; return; }
    this._introFade(skipped ? 0.5 : 0.35);
    this.duck = 1;
    if (skipped || !this._ok()) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.02;
    const bus = ctx.createGain(); bus.gain.value = 1.0; bus.connect(this.out);
    const echo = ctx.createDelay(1); echo.delayTime.value = 0.3;
    const fb = ctx.createGain(); fb.gain.value = 0.4;
    echo.connect(fb).connect(echo); echo.connect(bus);
    // akor C lebar, meluruh 4.5 dtk
    const lp = this._biquad("lowpass", 3200, 0.6);
    lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(700, t + 4.5);
    const g = ctx.createGain(); this._env(g, t, 0.028, 0.02, 0.4, 4);
    lp.connect(g).connect(bus);
    for (const f of [65.41, 130.81, 196.0, 261.63, 329.63, 392.0, 523.25]) for (const det of [-6, 6]) {
      const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.detune.value = det;
      o.connect(lp); o.start(t); o.stop(t + 4.6);
    }
    // dentum bawah
    const boom = ctx.createOscillator(); boom.frequency.setValueAtTime(95, t); boom.frequency.exponentialRampToValueAtTime(38, t + 1.2);
    const bg = ctx.createGain(); this._env(bg, t, 0.3, 0.005, 0.05, 1.3);
    boom.connect(bg).connect(bus); boom.start(t); boom.stop(t + 1.5);
    // kilau nada tinggi + percik listrik
    [1046.5, 1567.98, 2093.0].forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = f;
      const gg = ctx.createGain(); this._env(gg, t + 0.05 + i * 0.08, 0.04, 0.004, 0.05, 1.2);
      o.connect(gg); gg.connect(bus); gg.connect(echo); o.start(t); o.stop(t + 2);
    });
    for (let i = 0; i < 7; i++) this._burst(bus, t + 0.03 + Math.random() * 0.45, 0.02, 0.12 * Math.random() + 0.05, this._biquad("bandpass", 2500 + Math.random() * 3000, 3));
    setTimeout(() => bus.disconnect(), 6500);
  }

  _introFade(sec) {
    const b = this.introBus;
    if (!b) return;
    this.introBus = null;
    if (b.gain.cancelAndHoldAtTime) b.gain.cancelAndHoldAtTime(this.ctx.currentTime); else b.gain.cancelScheduledValues(this.ctx.currentTime);
    b.gain.setTargetAtTime(0, this.ctx.currentTime, sec / 3);
    setTimeout(() => b.disconnect(), sec * 1000 + 300);
  }

  /* ------------------------------------------------------------ per frame */
  /** rooms: state kamar dari main.js (status, tripped, amp, limit) */
  update(dt, rooms, limit) {
    // deteksi kejadian selalu jalan (supaya tidak "menyusul" saat suara baru dinyalakan)
    for (const r of rooms) {
      const p = this.prev[r.id];
      if (p) {
        if (r.tripped && !p.tripped) { this.relay(r.id); this.buzzer(r.id, "trip"); }
        else if (!r.tripped && p.tripped) { this.relay(r.id); this.buzzer(r.id, "reset"); }
        else if (r.status === "PERINGATAN" && p.status === "AMAN") this.buzzer(r.id, "warn");
      }
      this.prev[r.id] = { tripped: r.tripped, status: r.status };
    }
    if (!this._ok()) return;
    this._acc += dt;
    if (this._acc < 0.1) return;                    // kontrol suara cukup 10× per detik
    this._acc = 0;

    const S = this.scene, ctx = this.ctx, now = ctx.currentTime, cam = S.camera.position;
    const night = !!S.night;
    // jarak kamera ke jalan terdekat (jalan depan z = 10.2, jalan samping x = -14)
    const dRoad = Math.min(Math.abs(cam.z - 10.2), Math.abs(cam.x + 14));
    const high = clamp((cam.y - 8) / 45, 0, 1);
    const set = (g, v) => g.gain.setTargetAtTime(v, now, 0.5);
    const D = this.duck;
    set(this.bus.city, D * (0.018 + 0.035 * clamp(14 / (dRoad + 8), 0, 1) + 0.015 * high));   // dengung kota: pelan, latar saja
    set(this.bus.wind, D * (0.012 + 0.05 * high));
    set(this.bus.birds, night ? 0 : D * 0.05 * (1 - high * 0.6));
    set(this.bus.night, night ? D * 0.05 * (1 - high * 0.5) : 0);

    // mesin: nada & volume mengikuti kecepatan (idle saat berhenti)
    for (const v of this.vehicles) {
      const k = clamp(v.c.speed / v.c.vmax, 0, 1);
      v.a.setPlaybackRate(v.base * (0.62 + 0.6 * k));
      v.a.gain.gain.setTargetAtTime(D * (v.c.moto ? 0.32 : 0.38) * (0.45 + 0.55 * k), now, 0.15);
    }
    // kipas mengikuti putaran
    for (const [id, a] of Object.entries(this.fans)) {
      const sp = clamp((S.rooms[id].fanSpeed || 0) / 16, 0, 1);
      a.gain.gain.setTargetAtTime(0.55 * sp, now, 0.2);
      a.setPlaybackRate(0.55 + 0.45 * sp);
    }
    // dengung panel master ~ total arus terhadap batas
    if (this.hum) {
      const total = rooms.reduce((s, r) => s + (r.tripped ? 0 : r.amp), 0);
      this.hum.gain.gain.setTargetAtTime(0.012 + 0.07 * clamp(total / Math.max(0.5, limit * 3), 0, 1), now, 0.3);
    }

    // suara acak
    if (!night && now > this.nextBird) { this._bird(); this.nextBird = now + rand(0.6, 3.5); }
    if (now > this.nextHorn) { this._horn(); this.nextHorn = now + rand(18, 50); }
    if (now > this.nextMeow) { this._meow(); this.nextMeow = now + rand(25, 60); }
  }
}
