/* ==========================================================================
   VOLTRON 3D — Logika dashboard: state kamar, mode Simulasi / Live (EMQX),
   proteksi arus, kartu melayang, laci kontrol, dock, log, interaksi 3D.
   ========================================================================== */

import {
  VOLT_NOMINAL, WARN_RATIO, LIVE_TIMEOUT_MS, DEFAULT_LIMIT, HW_DEFAULT_LIMIT, HW_TRIP_DELAY_S, APPLIANCES, DEFAULT_ON, ROOM_INFO,
  TOPICS, BROKER_PRESETS, store, loadBrokerSettings, saveBrokerSettings
} from "./config.js";
import { EmqxClient, parseHwLine } from "./mqtt-emqx.js";
import { KosScene, STATUS_HEX } from "./scene.js";
import { MasterPanel } from "./master-panel.js";
import { SoundScape } from "./audio.js";
import { TenantView } from "./tenant-view.js";

const $ = (s, el = document) => el.querySelector(s);
const APP = Object.fromEntries(APPLIANCES.map((a) => [a.key, a]));
const EMPTY = new Set();
const SEVERITY = { "AMAN": 0, "MENUNGGU DATA": 1, "PERINGATAN": 2, "BAHAYA": 3 };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ------------------------------------------------------------- halaman demo */
/* <body data-app="hardware"> = Demo Hardware (dikunci mode Live, untuk dosen)
   <body data-app="simulasi"> = Demo Simulasi (dikunci mode Simulasi, TIDAK terhubung ke broker,
                                jadi aman dicoba teman kelas tanpa mengirim perintah ke alat)
   tanpa data-app           = dashboard gabungan dengan pemilih mode. */
const DEMO = document.body.dataset.app || "";
const FIXED_MODE = DEMO === "hardware" ? "live" : DEMO === "simulasi" ? "sim" : null;
const USE_BROKER = DEMO !== "simulasi";
const LIMIT_KEY = DEMO ? `v3d_limit_a_${DEMO}` : "v3d_limit_a";   // batas tiap halaman disimpan terpisah
const START_LIMIT = DEMO === "hardware" ? HW_DEFAULT_LIMIT : DEFAULT_LIMIT;
/* Demo Hardware hanya untuk akun pemilik kos (login.html); kredensial broker ikut dari akun. */
/* Modul login hanya dimuat di Demo Hardware; Demo Simulasi (pameran publik) tetap tanpa login. */
const AUTH = DEMO === "hardware" ? await import("./auth.js") : null;
const SESSION = AUTH ? AUTH.requireRole("pemilik") : null;

/* ------------------------------------------------------------------ state */
const state = {
  mode: FIXED_MODE || store.get("v3d_mode", "sim"),   // "sim" | "live"
  limit: parseFloat(store.get(LIMIT_KEY, START_LIMIT)) || START_LIMIT,
  night: store.get("v3d_night", "1") === "1",
  cards: store.get("v3d_cards", "1") === "1",
  labels: store.get("v3d_labels", "1") === "1",
  peds: store.get("v3d_peds", "0") === "1",
  sound: store.get("v3d_sound", "0") === "1",
  roof: false,
  selected: null,
  broker: SESSION ? AUTH.brokerForSession(SESSION) : loadBrokerSettings(),
  lastData: 0
};

/* Di halaman https (mis. GitHub Pages) broker ws:// (EMQX lokal) diblokir browser, jadi pakai profil cloud. */
const HTTPS = location.protocol === "https:";
const usablePreset = (p) => p && p.url && !(HTTPS && p.url.startsWith("ws://"));
if (HTTPS && state.broker.url.startsWith("ws://")) {
  state.broker = { ...state.broker, preset: "cloud", url: BROKER_PRESETS.cloud.url };
}
/* Versi online tidak menyimpan password broker di kode: pengguna mengisinya sendiri (⚙ Broker),
   lalu tersimpan di browser perangkat itu saja. */
const needsLogin = () => USE_BROKER && !state.broker.url.startsWith("ws://") && (!state.broker.username || !state.broker.password);

const rooms = [1, 2, 3].map((id) => ({
  id,
  on: new Set(DEFAULT_ON[id]),
  extraAmp: 0,
  amp: 0, volt: VOLT_NOMINAL, watt: 0, extraWatt: 0, kwh: 0,
  tripped: false,
  status: "AMAN",
  visOn: EMPTY,
  live: { t: 0, amp: 0, volt: null, relay: "OFF", status: "", adc: 0 },
  ui: null
}));

/* ------------------------------------------------------------------ log */
const logs = [];
let tenantView = null;   // Demo Simulasi: panel kamar bergaya dashboard penghuni (dibuat setelah panel master)
function log(roomId, level, msg) {
  logs.unshift({ time: new Date().toLocaleTimeString("id-ID"), roomId, level, msg });
  if (tenantView && roomId) tenantView.addEvent(roomId, level, msg);
  if (logs.length > 80) logs.pop();
  renderLog();
}
function renderLog() {
  $("#logList").innerHTML = logs.map((l) =>
    `<li class="lv-${esc(l.level)}"><time>${esc(l.time)}</time><span class="tag">${l.roomId ? "K" + l.roomId : "SYS"}</span>${esc(l.msg)}</li>`
  ).join("");
}

function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._h);
  toast._h = setTimeout(() => t.classList.remove("show"), ms);
}

/* --------------------------------------------------------- status helper */
function transition(r, next) {
  if (r.status === next) return;
  const prev = r.status;
  r.status = next;
  if (next === "PERINGATAN") {
    if (state.mode === "live") log(r.id, "PERINGATAN", `Hardware: PERINGATAN, arus ${r.amp.toFixed(2)} A (≥ 85% batas slave; relay trip bila ≥ batas selama ${HW_TRIP_DELAY_S} dtk)`);
    else log(r.id, "PERINGATAN", `Pemakaian ≥ 85% batas (${r.amp.toFixed(2)} A dari ${state.limit.toFixed(2)} A)`);
  }
  else if (next === "AMAN" && prev !== "MENUNGGU DATA") log(r.id, "AMAN", "Beban kembali aman");
  else if (next === "MENUNGGU DATA") log(r.id, "INFO", "Tidak ada data dari hardware");
}

/* ------------------------------------------------------- mode SIMULASI */
function demandAmp(r) {
  let w = 0;
  r.on.forEach((k) => { w += APP[k].watt; });
  return w / VOLT_NOMINAL + r.extraAmp;
}

function updateSim(dt, t) {
  for (const r of rooms) {
    const demand = demandAmp(r);
    if (!r.tripped && demand >= state.limit) {
      r.tripped = true;
      log(r.id, "BAHAYA", `Beban ${demand.toFixed(2)} A ≥ batas ${state.limit.toFixed(2)} A — relay memutus listrik (0 V)`);
    }
    if (r.tripped) {
      r.amp = 0; r.volt = 0; r.watt = 0; r.extraWatt = 0;
      r.status = "BAHAYA";
      r.visOn = EMPTY;
    } else {
      r.volt = VOLT_NOMINAL + Math.sin(t * 0.7 + r.id * 2) * 1.5;
      r.amp = demand;
      r.watt = demand * r.volt;
      r.extraWatt = r.extraAmp * r.volt;
      transition(r, demand >= WARN_RATIO * state.limit ? "PERINGATAN" : "AMAN");
      r.visOn = r.on;
    }
    r.kwh += (r.watt * dt) / 3.6e6;
  }
  state.lastData = Date.now();
}

/* ------------------------------------------------------- mode LIVE (EMQX) */
/* Tebak peralatan yang menyala dari daya terukur (hanya untuk visual). */
const BY_WATT_DESC = APPLIANCES.filter((a) => a.key !== "lampu").sort((a, b) => b.watt - a.watt);
function inferAppliances(watt) {
  const s = new Set();
  if (watt < 3) return { set: s, rest: 0 };
  s.add("lampu");
  let rest = watt - APP.lampu.watt;
  for (const a of BY_WATT_DESC) if (rest >= a.watt * 0.85) { s.add(a.key); rest -= a.watt; }
  return { set: s, rest: Math.max(0, rest) };
}

function ingestData(d) {
  const r = rooms[d.id - 1];
  if (!r) return false;
  r.live = { t: performance.now(), amp: d.amp, volt: d.volt, relay: d.relay, status: d.status, adc: d.adc };
  state.lastData = Date.now();
  return true;
}

/* ------------------------------------------ hardware: komisioning & log EEPROM */
const hw = {
  master: null,                       // { slaves, eeprom, t } dari COMM_MASTER
  comm: { 1: null, 2: null, 3: null },// null | "pending" | "timeout" | { volt, amp, act, t }
  testTimer: 0,
  logs: [],                           // riwayat TRIP dari EEPROM master (LOG:...)
  pulling: false,
  pullTimer: 0,
  logInfo: "belum ditarik"
};

/* Satu baris dari koswatt/data. Data sensor hanya dipakai di mode Live
   (atau bila dipaksa lewat voltron.ingest); COMM/LOG selalu diproses. */
function handleHwLine(line, acceptData = state.mode === "live") {
  const d = parseHwLine(line);
  if (!d) return false;
  switch (d.kind) {
    case "data":
      return acceptData ? ingestData(d) : false;
    case "commMaster":
      hw.master = { slaves: d.slaves, eeprom: d.eeprom, t: Date.now() };
      log(0, d.eeprom === "OK" ? "INFO" : "PERINGATAN", `Komisioning master: jalur 3 slave ${d.slaves || "?"}, EEPROM ${d.eeprom || "?"}`);
      break;
    case "commOk": {
      if (!rooms[d.id - 1]) return false;
      hw.comm[d.id] = { volt: d.volt, amp: d.amp, act: d.act, t: Date.now() };
      const ok = d.act === "OK";
      log(d.id, ok ? "AMAN" : "PERINGATAN",
        `Uji komisioning slave: V=${isNaN(d.volt) ? "?" : d.volt.toFixed(1)} V, I=${isNaN(d.amp) ? "?" : d.amp.toFixed(2)} A, LED/buzzer/relay ${d.act || "?"}`);
      break;
    }
    case "log":
      if (!hw.pulling) { hw.logs = []; hw.pulling = true; }   // tarikan dari dashboard lain
      hw.logs.push(d);
      hw.logInfo = `menerima… ${hw.logs.length} data`;
      break;
    case "logEnd":
      clearTimeout(hw.pullTimer);
      hw.pulling = false;
      hw.logInfo = `${hw.logs.length} kejadian TRIP · ditarik ${new Date().toLocaleTimeString("id-ID")}`;
      log(0, "INFO", `Log EEPROM master diterima: ${d.count ?? hw.logs.length} kejadian TRIP (${d.target || "ALL"})`);
      if (hw.logs.length) $("#hwLogBox").open = true;
      break;
    case "logCleared":
      clearTimeout(hw.pullTimer);
      hw.logs = []; hw.pulling = false;
      hw.logInfo = "EEPROM master dikosongkan";
      log(0, "INFO", "Log TRIP di EEPROM master sudah dihapus");
      break;
    case "ack":
      log(0, "INFO", "Hardware: " + d.raw);
      return true;
    default:
      return false;
  }
  renderHw();
  return true;
}

function renderHw() {
  const cell = (title, v) => `<div><small>${title}</small><b data-st="${v.st}">${esc(v.text)}</b><small>${esc(v.sub || " ")}</small></div>`;
  const num = (x, d, u) => (isNaN(x) ? "?" : x.toFixed(d)) + " " + u;
  const m = hw.master;
  const anyPending = [1, 2, 3].some((id) => hw.comm[id] === "pending");
  const cells = [cell("Master", !m ? { st: anyPending ? "wait" : "none", text: anyPending ? "menguji…" : "–" }
    : { st: m.slaves === "OK" && m.eeprom === "OK" ? "ok" : "bad", text: `Serial ${m.slaves || "?"}`, sub: `EEPROM ${m.eeprom || "?"}` })];
  for (const id of [1, 2, 3]) {
    const c = hw.comm[id];
    let v = { st: "none", text: "–" };
    if (c === "pending") v = { st: "wait", text: "menguji…" };
    else if (c === "timeout") v = { st: "bad", text: "tak merespons" };
    else if (c) v = { st: c.act === "OK" ? "ok" : "bad", text: `Aktuator ${c.act || "?"}`, sub: `${num(c.volt, 0, "V")} · ${num(c.amp, 2, "A")}` };
    cells.push(cell(`Slave ${id}`, v));
  }
  $("#hwComm").innerHTML = cells.join("");
  $("#hwLogInfo").textContent = hw.logInfo;
  $("#hwLogBody").innerHTML = hw.logs.length
    ? hw.logs.map((l) => `<tr><td>${l.no}</td><td>K${l.id}</td><td>${esc(l.time)}</td><td>${isNaN(l.amp) ? "–" : l.amp.toFixed(2) + " A"}</td>` +
        `<td>${isNaN(l.watt) ? "–" : Math.round(l.watt) + " W"}</td><td>${isNaN(l.volt) ? "–" : l.volt.toFixed(1) + " V"}</td></tr>`).join("")
    : `<tr><td colspan="6" class="empty">${hw.pulling ? "menunggu data dari master…" : "Belum ada data. Klik “Tarik log TRIP”."}</td></tr>`;
}

function testHardware(target = "ALL") {
  if (!sendCmd(`TEST,${target}`)) return;
  const ids = target === "ALL" ? [1, 2, 3] : [parseInt(target.slice(1), 10)];
  if (target === "ALL") hw.master = null;
  for (const id of ids) hw.comm[id] = "pending";
  clearTimeout(hw.testTimer);
  hw.testTimer = setTimeout(() => {
    for (const id of [1, 2, 3]) if (hw.comm[id] === "pending") {
      hw.comm[id] = "timeout";
      log(id, "PERINGATAN", "Uji komisioning: slave tidak merespons (cek kabel serial ke master)");
    }
    renderHw();
  }, 12000);
  toast(`Uji komisioning ${target === "ALL" ? "semua slave" : "Kamar " + ids[0]}: LED, buzzer & relay diuji, hasil ±6 detik`);
  renderHw();
}

function pullHwLog(target = "ALL") {
  if (!sendCmd(`PULL,${target}`)) return;
  hw.logs = []; hw.pulling = true; hw.logInfo = "menarik log…";
  clearTimeout(hw.pullTimer);
  hw.pullTimer = setTimeout(() => {
    if (!hw.pulling) return;
    hw.pulling = false;
    hw.logInfo = hw.logs.length ? `${hw.logs.length} data (LOG_END tidak diterima)` : "tidak ada balasan dari master";
    renderHw();
  }, 10000);
  $("#hwLogBox").open = true;
  renderHw();
}

function clearHwLog() {
  if (!confirm("Hapus semua riwayat TRIP di EEPROM master (CLEARLOG)? Data yang terhapus tidak bisa dikembalikan.")) return;
  sendCmd("CLEARLOG");
}

function allRooms(cmd) {
  if (cmd === "TRIP" && !confirm("Putus listrik SEMUA kamar (TRIP,ALL)?")) return;
  sendCmd(`${cmd},ALL`);
}

/* Debug: voltron.ingest("S2,512,3.40,PERINGATAN,OFF,221.0") — data selalu diterima. */
function ingestLine(line) {
  let ok = false;
  for (const l of String(line).split(/\r?\n/)) ok = handleHwLine(l, true) || ok;
  return ok;
}

function updateLive(dt) {
  const now = performance.now();
  for (const r of rooms) {
    const L = r.live;
    if (!L.t || now - L.t > LIVE_TIMEOUT_MS) {
      r.amp = 0; r.volt = 0; r.watt = 0; r.extraWatt = 0; r.tripped = false; r.visOn = EMPTY;
      transition(r, "MENUNGGU DATA");
      continue;
    }
    // Firmware slave: RELAY "ON" = relay memutus beban (TRIP), status BAHAYA hanya saat sudah trip.
    const tripped = L.relay === "ON" || /TRIP|BAHAYA|PUTUS/.test(L.status);
    if (tripped && !r.tripped) log(r.id, "BAHAYA", "Hardware: relay TRIP, listrik kamar diputus (0 V)");
    if (!tripped && r.tripped) log(r.id, "AMAN", "Hardware: relay dipulihkan");
    r.tripped = tripped;
    if (tripped) {
      r.amp = 0; r.volt = 0; r.watt = 0; r.extraWatt = 0; r.visOn = EMPTY;
      r.status = "BAHAYA";
    } else {
      r.amp = Math.max(0, L.amp);
      r.volt = L.volt !== null && L.volt >= 0 ? L.volt : VOLT_NOMINAL;
      r.watt = r.amp * r.volt;
      const inf = inferAppliances(r.watt);
      r.visOn = inf.set; r.extraWatt = inf.rest;
      // Status mengikuti keputusan slave (batas di EEPROM slave + jeda trip 4 dtk);
      // hitung sendiri hanya bila slave tidak mengirim status yang dikenal.
      const hwStatus = L.status === "AMAN" || L.status === "PERINGATAN" ? L.status
        : r.amp >= WARN_RATIO * state.limit ? "PERINGATAN" : "AMAN";
      transition(r, hwStatus);
    }
    r.kwh += (r.watt * dt) / 3.6e6;
  }
}

/* -------------------------------------------------------------- MQTT */
const mq = new EmqxClient({
  onStatus(st, text) {
    $("#conn").dataset.state = st;
    $("#connText").textContent = text;
    if (st === "offline" && /not authori[sz]ed|bad user ?name|password/i.test(text)) {
      mq.disconnect();                                   // berhenti mencoba ulang dengan password salah
      $("#connText").textContent = "Login broker ditolak";
      promptLogin(SESSION && state.broker.preset === "cloud"
        ? "Kredensial broker di akun ini ditolak EMQX. Perbarui akun.json lalu jalankan buat_akun.bat, atau isi manual di sini."
        : "Username/password ditolak broker EMQX. Periksa lagi lalu simpan.");
    }
  },
  onMessage(topic, text) {
    const s = text.trim();
    if (topic === TOPICS.limit) {
      const v = parseFloat(s.replace(",", "."));
      if (!isNaN(v) && v >= 0.05 && Math.abs(v - state.limit) > 0.001) {
        setLimit(v, false);
        log(0, "INFO", `Batas arus disinkronkan dari broker: ${v.toFixed(2)} A`);
      }
      return;
    }
    if (topic === TOPICS.log && !/^(LOG|COMM)/i.test(s)) { log(0, "INFO", "Hardware: " + s); return; }
    // ESP meneruskan tiap baris serial master apa adanya; satu pesan bisa berisi >1 baris
    for (const line of s.split(/\r?\n/)) handleHwLine(line);
  }
});

function connectBroker() {
  if (!USE_BROKER) return;   // Demo Simulasi tidak pernah terhubung ke hardware
  if (needsLogin()) {
    $("#conn").dataset.state = "offline";
    $("#connText").textContent = "Perlu login broker";
    promptLogin("Masukkan username & password EMQX untuk menyambung ke hardware. Disimpan di browser ini saja.");
    return;
  }
  mq.connect(state.broker, [TOPICS.data, TOPICS.limit, TOPICS.log], "voltron3d");
}

function sendCmd(cmd) {
  if (mq.sendCommand(cmd)) { log(0, "INFO", `Perintah ke hardware → ${cmd}`); return true; }
  toast("Belum terhubung ke broker EMQX");
  return false;
}

/* ----------------------------------------------------------- actions */
function toggleAppliance(id, key) {
  if (state.mode !== "sim") { toast("Mode Live: beban diatur dari hardware (potensiometer / alat asli)"); return; }
  const r = rooms[id - 1];
  if (r.on.has(key)) r.on.delete(key); else r.on.add(key);
  log(id, "INFO", `${APP[key].name} ${r.on.has(key) ? "dinyalakan" : "dimatikan"} (${APP[key].watt} W)`);
  sound.click(id, r.on.has(key));
  renderUI();
}

function resetRoom(id) {
  const r = rooms[id - 1];
  if (state.mode === "live") { sendCmd(`RESET,S${id}`); return; }
  if (!r.tripped) { toast(`Kamar ${id} tidak sedang TRIP`); return; }
  r.tripped = false;
  r.status = "AMAN";
  log(id, "AMAN", "Listrik dipulihkan (RESET)");
  if (demandAmp(r) >= state.limit) toast(`Beban kamar ${id} masih di atas batas — matikan alat dulu, relay akan trip lagi`);
}

function tripRoom(id) {
  const r = rooms[id - 1];
  if (state.mode === "live") { sendCmd(`TRIP,S${id}`); return; }
  if (r.tripped) return;
  r.tripped = true;
  log(id, "BAHAYA", "Listrik diputus manual oleh pemilik kos");
}

function setLimit(v, publish) {
  state.limit = Math.max(0.1, Math.min(20, v));
  store.set(LIMIT_KEY, String(state.limit));
  $("#limit").value = state.limit;
  $("#limitOut").textContent = state.limit.toFixed(2) + " A";
  $("#limitW").textContent = "≈ " + Math.round(state.limit * VOLT_NOMINAL) + " W";
  $("#limitChip").textContent = state.limit.toFixed(1) + " A";
  if (publish && state.mode === "live") {
    if (mq.syncLimit(state.limit)) log(0, "INFO", `Batas arus dikirim ke hardware: ${state.limit.toFixed(2)} A`);
    else toast("Belum terhubung ke broker EMQX");
  }
}

function setMode(mode) {
  if (FIXED_MODE) mode = FIXED_MODE;
  state.mode = mode;
  if (!FIXED_MODE) store.set("v3d_mode", mode);
  document.body.dataset.mode = mode;
  for (const b of document.querySelectorAll("#modeSwitch button")) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  if (mode === "live") {
    for (const r of rooms) { r.tripped = false; r.status = "MENUNGGU DATA"; r.live.t = 0; }
    if (USE_BROKER && !mq.connected) connectBroker();
    log(0, "INFO", "Mode LIVE: animasi mengikuti data hardware dari EMQX");
    log(0, "INFO", `Status AMAN/PERINGATAN/TRIP diambil dari slave. Slave memakai batas di EEPROM-nya (bawaan ${HW_DEFAULT_LIMIT} A); geser slider Batas untuk mengirim LIMIT.`);
  } else {
    for (const r of rooms) { r.tripped = false; r.status = "AMAN"; }
    log(0, "INFO", "Mode SIMULASI: atur beban langsung dari dashboard");
  }
  renderUI();
}

function selectRoom(id, fly = true) {
  state.selected = id;
  scene.setSelected(id);
  for (const r of rooms) r.ui.card.classList.toggle("selected", r.id === id);
  const d = $("#drawer");
  if (id) {
    closeMaster();
    const r = rooms[id - 1];
    $("#dTitle").textContent = `Kamar ${id}`;
    $("#dSensor").textContent = ROOM_INFO[id].sensor;
    $("#dVar").value = r.extraAmp;
    $("#dVarOut").textContent = r.extraAmp.toFixed(2) + " A";
    if (tenantView && d.dataset.room !== String(id)) { d.scrollTop = 0; tenantView.lastEventsKey = ""; }
    d.dataset.room = id;
    d.hidden = false;
    if (fly) scene.flyToRoom(id);
  } else {
    d.hidden = true;
    if (fly) scene.flyHome();
  }
  applyInset();
  renderUI();
}

/* Panel penghuni lebar di kanan: geser bingkai 3D supaya kamar yang di-zoom tidak tertutup. */
function applyInset() {
  const d = $("#drawer");
  const wide = tenantView && state.selected && !d.hidden && innerWidth > 760;
  // pusatkan kamar di celah antara kartu status (kiri) dan panel (kanan)
  const cards = state.cards ? $("#roomCards").offsetWidth + 12 : 0;
  scene.setInset(wide ? Math.max(0, d.offsetWidth + 12 - cards) : 0);
}
addEventListener("resize", () => applyInset());

/* ------------------------------------------------- kartu kamar + laci */
const dChips = new Map();

function buildUI() {
  const wrap = $("#roomCards");
  for (const r of rooms) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "card rc";
    card.title = "Klik untuk fokus & mengatur kamar ini";
    card.innerHTML = `
      <div class="rc-head"><b>KAMAR ${r.id}</b><span class="badge">–</span></div>
      <small class="rc-sensor">${esc(ROOM_INFO[r.id].sensor)}</small>
      <div class="rc-vals">
        <div><small>Arus</small><b class="v-amp">–</b></div>
        <div><small>Daya</small><b class="v-watt">–</b></div>
      </div>
      <div class="bar"><i></i><span class="mark"></span></div>`;
    card.addEventListener("click", () => selectRoom(state.selected === r.id ? null : r.id));
    wrap.appendChild(card);
    r.ui = { card, badge: $(".badge", card), amp: $(".v-amp", card), watt: $(".v-watt", card), bar: $(".bar i", card) };
  }

  for (const a of APPLIANCES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.innerHTML = `${esc(a.name)}<small>${a.watt} W</small>`;
    b.addEventListener("click", () => state.selected && toggleAppliance(state.selected, a.key));
    $("#dApps").appendChild(b);
    dChips.set(a.key, b);
  }
  $("#dVar").addEventListener("input", (e) => {
    if (!state.selected) return;
    const r = rooms[state.selected - 1];
    r.extraAmp = parseFloat(e.target.value) || 0;
    $("#dVarOut").textContent = r.extraAmp.toFixed(2) + " A";
  });
  $("#dReset").addEventListener("click", () => state.selected && resetRoom(state.selected));
  $("#dTrip").addEventListener("click", () => state.selected && tripRoom(state.selected));
  $("#dTest").addEventListener("click", () => state.selected && testHardware(`S${state.selected}`));
  $("#hwTest").addEventListener("click", () => testHardware("ALL"));
  $("#hwPull").addEventListener("click", () => pullHwLog("ALL"));
  $("#hwClear").addEventListener("click", clearHwLog);
  buildRoomControls();
  $("#hwResetAll").addEventListener("click", () => allRooms("RESET"));
  $("#hwTripAll").addEventListener("click", () => allRooms("TRIP"));
  renderHw();
  $("#dClose").addEventListener("click", () => selectRoom(null));
}

/* Panel master: putus / pulihkan listrik tiap kamar (pemilik kos). */
function buildRoomControls() {
  const wrap = $("#mCtl");
  if (!wrap) return;
  wrap.innerHTML = rooms.map((r) => `
    <div class="ctl-row" data-id="${r.id}">
      <b>Kamar ${r.id}</b><span class="badge">–</span>
      <button type="button" class="btn ok" data-act="reset" title="RESET,S${r.id}: sambungkan lagi relay kamar ${r.id}">↺ Pulihkan</button>
      <button type="button" class="btn bad" data-act="trip" title="TRIP,S${r.id}: putus listrik kamar ${r.id}">⏻ Putus</button>
      ${SESSION ? `<a class="ctl-view" href="kamar.html?k=${r.id}" target="_blank" rel="noopener" title="Buka tampilan penghuni kamar ${r.id} (tab baru)">Lihat ↗</a>` : ""}
    </div>`).join("");
  wrap.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const id = Number(b.closest(".ctl-row").dataset.id);
    if (b.dataset.act === "trip") {
      tripRoom(id);
      toast(state.mode === "live" ? `TRIP dikirim ke Kamar ${id}` : `Listrik Kamar ${id} diputus`);
    } else {
      const wasTripped = rooms[id - 1].tripped;
      resetRoom(id);
      if (state.mode === "live" || wasTripped) toast(state.mode === "live" ? `RESET dikirim ke Kamar ${id}` : `Listrik Kamar ${id} dipulihkan`);
    }
    renderUI();
  });
}

function renderRoomControls() {
  for (const r of rooms) {
    const row = document.querySelector(`.ctl-row[data-id="${r.id}"]`);
    if (!row) continue;
    const known = r.status !== "MENUNGGU DATA";
    row.dataset.status = r.status;
    row.querySelector(".badge").textContent = r.tripped ? "TRIP · 0 V" : known ? r.status : "MENUNGGU";
    row.querySelector('[data-act="reset"]').disabled = known && !r.tripped;
    row.querySelector('[data-act="trip"]').disabled = r.tripped;
  }
}

const fmtVal = (v, unit, digits) => `${v.toFixed(digits)}<i>${unit}</i>`;

function renderUI() {
  const live = state.mode === "live";
  let worst = "AMAN";
  for (const r of rooms) {
    const u = r.ui;
    const waiting = r.status === "MENUNGGU DATA";
    const pct = state.limit > 0 && !r.tripped ? (r.amp / state.limit) * 100 : 0;
    u.card.dataset.status = r.status;
    u.badge.textContent = r.tripped ? "TRIP · 0 V" : r.status === "MENUNGGU DATA" ? "MENUNGGU" : r.status;
    u.amp.innerHTML = waiting ? "–" : fmtVal(r.amp, "A", 2);
    u.watt.innerHTML = waiting ? "–" : fmtVal(r.watt, "W", 0);
    u.bar.style.width = Math.min(100, pct) + "%";
    if (SEVERITY[r.status] > SEVERITY[worst]) worst = r.status;

    const valText = waiting ? "menunggu data" : `${r.amp.toFixed(2)} A · ${Math.round(r.watt)} W`;
    scene.setLabel(r.id, valText, r.tripped ? "TRIP · LISTRIK PUTUS" : r.status, r.status);
    scene.setMasterLed(r.id, STATUS_HEX[r.status] ?? STATUS_HEX["MENUNGGU DATA"]);
  }

  // laci kamar terpilih
  if (state.selected && tenantView) {
    $("#drawer").dataset.status = rooms[state.selected - 1].status;
    tenantView.render();
    const shown = live ? rooms[state.selected - 1].visOn : rooms[state.selected - 1].on;
    for (const [k, b] of dChips) { b.classList.toggle("on", shown.has(k)); b.disabled = live; }
  } else if (state.selected) {
    const r = rooms[state.selected - 1];
    const waiting = r.status === "MENUNGGU DATA";
    $("#drawer").dataset.status = r.status;
    $("#dAmp").textContent = waiting ? "–" : r.amp.toFixed(2) + " A";
    $("#dWatt").textContent = waiting ? "–" : Math.round(r.watt) + " W";
    $("#dVolt").textContent = waiting ? "–" : r.volt.toFixed(0) + " V";
    $("#dKwh").textContent = (r.kwh * 1000).toFixed(2) + " Wh";
    const shown = live ? r.visOn : r.on;
    for (const [k, b] of dChips) { b.classList.toggle("on", shown.has(k)); b.disabled = live; }
  }

  renderRoomControls();

  // status global
  document.body.dataset.worst = worst;
  const w = $("#worst");
  w.dataset.status = worst;
  w.textContent = worst;
  $("#updated").textContent = state.lastData
    ? "Update: " + new Date(state.lastData).toLocaleTimeString("id-ID") + (live ? " · Live" : " · Simulasi")
    : "Update: menunggu data";
}

/* ---------------------------------------------------------- settings */
let pendingLogin = "";
/* Tampilkan dialog broker dengan pesan; ditunda sampai intro selesai. */
function promptLogin(msg) {
  if (scene.introActive) { pendingLogin = msg; return; }
  openSettings(msg);
}
function openSettings(note = "") {
  if ($("#settings").open) $("#settings").close();
  $("#setNote").textContent = note;
  $("#setNote").hidden = !note;
  $("#setPreset").value = state.broker.preset in BROKER_PRESETS || state.broker.preset === "custom" ? state.broker.preset : "custom";
  $("#setUrl").value = state.broker.url;
  $("#setUser").value = state.broker.username;
  $("#setPass").value = state.broker.password;
  $("#settings").showModal();
}
function bindSettings() {
  const sel = $("#setPreset");
  sel.innerHTML = Object.entries(BROKER_PRESETS).filter(([, p]) => usablePreset(p)).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("") +
    `<option value="custom">Kustom</option>`;
  sel.addEventListener("change", () => {
    const p = BROKER_PRESETS[sel.value];
    if (!p) return;
    $("#setUrl").value = p.url;
    // jangan menimpa kredensial yang sudah diketik bila profil tidak punya kredensial bawaan
    if (p.username || p.password) { $("#setUser").value = p.username; $("#setPass").value = p.password; }
  });
  $("#settingsForm").addEventListener("submit", (e) => {
    if (e.submitter && e.submitter.value === "cancel") return;
    state.broker = { preset: sel.value, url: $("#setUrl").value.trim(), username: $("#setUser").value.trim(), password: $("#setPass").value };
    saveBrokerSettings(state.broker);
    log(0, "INFO", `Broker diatur ke ${state.broker.url}`);
    connectBroker();
  });
}

/* ------------------------------------------------------------- scene */
const scene = new KosScene($("#stage"));
/* suasana suara (disintesis, tanpa file); baru berbunyi setelah ada interaksi pengguna */
const sound = new SoundScape(scene);

/* ------------------------------------------------------- panel MASTER */
const connText = () => (USE_BROKER ? $("#connText").textContent : "simulasi, tanpa broker");
const master = new MasterPanel({ rooms, state, connText });
if (DEMO === "simulasi" && $("#tnSvg")) tenantView = new TenantView({ rooms, state, master });
function openMaster() {
  if (state.selected) selectRoom(null, false);
  master.open();
  $("#btnMaster").setAttribute("aria-pressed", "true");
}
function closeMaster() {
  master.close();
  $("#btnMaster").setAttribute("aria-pressed", "false");
}

function bindScene() {
  const el = scene.renderer.domElement;
  const tip = $("#tip");
  let down = null;
  el.addEventListener("pointermove", (e) => {
    if (scene.introActive) return;
    if (e.buttons) { tip.hidden = true; return; }
    const hit = scene.pick(e.clientX, e.clientY);
    if (!hit || hit.key === "floor") { tip.hidden = true; el.style.cursor = hit ? "pointer" : "grab"; return; }
    el.style.cursor = "pointer";
    const r = hit.room ? rooms[hit.room - 1] : null;
    let text = `<b>${esc(hit.name)}</b>${r ? ` <small>· Kamar ${r.id}</small>` : ""}`;
    if (APP[hit.key]) {
      const on = (state.mode === "live" ? r.visOn : r.on).has(hit.key);
      text += `<br>${APP[hit.key].watt} W · ${on ? "ON" : "OFF"}`;
      text += state.mode === "sim" ? "<br><small>klik untuk ON/OFF</small>" : "<br><small>estimasi dari daya terukur</small>";
    } else if (hit.key === "teras") {
      text += `<br>${state.night ? "menyala" : "mati (siang)"}<br><small>dekorasi, tidak dihitung ke daya kamar</small>`;
    } else if (hit.key === "lemari") {
      text += "<br><small>furnitur, tidak memakai listrik</small>";
    } else if (hit.key === "slave") {
      text += `<br>${r.amp.toFixed(2)} A · ${r.volt.toFixed(0)} V · relay ${r.tripped ? "TRIP" : "normal"}`;
    } else if (hit.key === "master") {
      text += `<br>EMQX: ${esc(connText())}<br><small>klik untuk lihat total beban &amp; grafik</small>`;
    }
    tip.innerHTML = text;
    tip.hidden = false;
    tip.style.left = Math.min(e.clientX + 14, innerWidth - 250) + "px";
    tip.style.top = e.clientY + 14 + "px";
  });
  el.addEventListener("pointerleave", () => { tip.hidden = true; });
  el.addEventListener("pointerdown", (e) => {
    if (scene.introActive) { skipIntro(); down = null; return; }   // klik pertama hanya melewati intro
    down = { x: e.clientX, y: e.clientY };
  });
  el.addEventListener("wheel", () => { if (scene.introActive) skipIntro(); }, { passive: true });
  el.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
    down = null;
    const hit = scene.pick(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.key === "master") { openMaster(); return; }
    if (!hit.room) return;
    if (state.selected !== hit.room) selectRoom(hit.room, hit.key === "floor");
    if (APP[hit.key]) toggleAppliance(hit.room, hit.key);
  });
  el.addEventListener("dblclick", () => selectRoom(null));
}

/* -------------------------------------------------------------- suara */
function soundButtonUI() {
  const b = $("#btnSound");
  b.setAttribute("aria-pressed", String(state.sound));
  b.firstChild.textContent = state.sound ? "🔊 " : "🔇 ";
}
function setSound(on, note = true) {
  state.sound = on;
  store.set("v3d_sound", on ? "1" : "0");
  soundButtonUI();
  if (on) sound.enable().catch(() => {});
  else { sound.introEnd(true); sound.disable(); }
  if (note) toast(on ? "Suara aktif: lalu lintas, burung/jangkrik, kipas, relay & buzzer slave" : "Suara dimatikan");
}
/* Musik pengantar intro. Browser baru mengizinkan suara setelah ada interaksi; bila ditahan
   (mis. halaman baru dibuka), tampilkan tombol "🔊 Putar suara" di pojok tanpa melewati intro. */
function introAudio() {
  const btn = $("#introSound");
  btn.hidden = true;
  if (!state.sound) { btn.hidden = false; return; }
  sound.enable().catch(() => {});
  setTimeout(() => {
    if (!scene.introActive) return;
    if (sound.ctx && sound.ctx.state === "running" && sound.enabled) sound.introStart(scene.intro.t);
    else btn.hidden = false;
  }, 300);
}
function bindIntroSound() {
  $("#introSound").addEventListener("click", async () => {
    $("#introSound").hidden = true;
    if (!state.sound) setSound(true, false);
    try { await sound.enable(); } catch { return; }
    if (scene.introActive) sound.introStart(scene.intro.t);
  });
}

/* --------------------------------------------------------------- dock */
let toggleCards = () => {}, toggleLabels = () => {}, togglePeds = () => {}, toggleSound = () => {};
function bindDock() {
  for (const b of document.querySelectorAll("#modeSwitch button")) b.addEventListener("click", () => setMode(b.dataset.mode));
  const togglePress = (btn, on) => btn.setAttribute("aria-pressed", String(on));
  $("#btnNight").addEventListener("click", () => {
    state.night = !state.night;
    store.set("v3d_night", state.night ? "1" : "0");
    scene.setNight(state.night);
    togglePress($("#btnNight"), state.night);
  });
  $("#btnRoof").addEventListener("click", () => {
    state.roof = !state.roof;
    scene.setRoof(state.roof, true);
    togglePress($("#btnRoof"), state.roof);
  });
  const applyCards = () => {
    document.body.classList.toggle("cards-off", !state.cards);
    togglePress($("#btnCards"), state.cards);
    applyInset();
  };
  const applyLabels = () => {
    scene.setLabelsVisible(state.labels);
    togglePress($("#btnLabels"), state.labels);
  };
  toggleCards = () => { state.cards = !state.cards; store.set("v3d_cards", state.cards ? "1" : "0"); applyCards(); };
  toggleLabels = () => { state.labels = !state.labels; store.set("v3d_labels", state.labels ? "1" : "0"); applyLabels(); };
  const applyPeds = () => {
    scene.setPedestrians(state.peds);
    togglePress($("#btnPeds"), state.peds);
  };
  togglePeds = () => {
    state.peds = !state.peds; store.set("v3d_peds", state.peds ? "1" : "0"); applyPeds();
    toast(state.peds ? "Pejalan kaki aktif — menyeberang di zebra cross saat lampu merah" : "Pejalan kaki dimatikan");
  };
  $("#btnPeds").addEventListener("click", togglePeds);
  applyPeds();
  // 🔊 suara: browser hanya mengizinkan audio setelah interaksi, jadi bila tersimpan "aktif"
  // suara dinyalakan pada klik / tombol pertama.
  toggleSound = () => setSound(!state.sound);
  $("#btnSound").addEventListener("click", toggleSound);
  soundButtonUI();
  if (state.sound) {
    const first = () => { removeEventListener("pointerdown", first, true); removeEventListener("keydown", first, true); if (state.sound) sound.enable().catch(() => {}); };
    addEventListener("pointerdown", first, true); addEventListener("keydown", first, true);
  }
  document.addEventListener("visibilitychange", () => sound.pause(document.hidden));
  $("#btnCards").addEventListener("click", toggleCards);
  $("#btnLabels").addEventListener("click", toggleLabels);
  applyCards(); applyLabels();
  $("#btnLog").addEventListener("click", () => {
    const box = $("#logBox");
    box.hidden = !box.hidden;
    togglePress($("#btnLog"), !box.hidden);
    if (!box.hidden) { $("#limitPop").hidden = true; $("#btnLimit").setAttribute("aria-expanded", "false"); }
  });
  $("#btnLimit").addEventListener("click", () => {
    const p = $("#limitPop");
    p.hidden = !p.hidden;
    $("#btnLimit").setAttribute("aria-expanded", String(!p.hidden));
    if (!p.hidden) { $("#logBox").hidden = true; togglePress($("#btnLog"), false); }
  });
  $("#btnHome").addEventListener("click", () => selectRoom(null));
  $("#btnIntro").addEventListener("click", startIntro);
  $("#introSkip").addEventListener("click", skipIntro);
  $("#btnMaster").addEventListener("click", () => (master.isOpen ? closeMaster() : openMaster()));
  $("#mClose").addEventListener("click", closeMaster);
  $("#btnSettings").addEventListener("click", () => openSettings());
  if (SESSION && $("#btnLogout")) {
    $("#whoName").textContent = SESSION.nama || "Pemilik";
    $("#btnLogout").addEventListener("click", () => { mq.disconnect(); AUTH.logout(); });
  }
  $("#conn").addEventListener("click", () => { if (!mq.connected) connectBroker(); });
  $("#limit").addEventListener("input", (e) => setLimit(parseFloat(e.target.value), false));
  $("#limit").addEventListener("change", (e) => setLimit(parseFloat(e.target.value), true));
  $("#btnClearLog").addEventListener("click", () => { logs.length = 0; renderLog(); });
  document.addEventListener("keydown", (e) => {
    if (scene.introActive) { if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) skipIntro(); return; }
    if (e.key === "Escape") { $("#limitPop").hidden = true; $("#btnLimit").setAttribute("aria-expanded", "false"); }
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === "s" || e.key === "S") toggleCards();
    if (e.key === "l" || e.key === "L") toggleLabels();
    if (e.key === "p" || e.key === "P") togglePeds();
    if (e.key === "m" || e.key === "M") toggleSound();
  });
}

/* ------------------------------------------------------------- boot */
/* --------------------------------------------------------------- intro */
// selama intro hanya tampil judul VOLTRON + keterangannya
let capTimer = 0;
function showIntroCaption(on) {
  const cap = $("#introCap");
  clearTimeout(capTimer);
  if (!on) { cap.classList.remove("show"); return; }
  $("#introTitle").textContent = "VOLTRON";
  $("#introSub").textContent = "Sistem Monitoring Daya & Proteksi Listrik Kamar Kos";
  capTimer = setTimeout(() => cap.classList.add("show"), 400);
}
function startIntro() {
  if (scene.introActive) return;
  if (state.selected) selectRoom(null, false);
  if (master.isOpen) closeMaster();
  $("#limitPop").hidden = true; $("#btnLimit").setAttribute("aria-expanded", "false");
  $("#tip").hidden = true;
  document.body.classList.add("intro");
  scene.setLabelsVisible(false);
  showIntroCaption(true);
  scene.setRoof(true);                      // intro memperlihatkan rumah kos beratap
  scene.playIntro({ onDone: endIntro });
  introAudio();
}
function endIntro(skipped = false) {
  sound.introEnd(skipped);
  $("#introSound").hidden = true;
  showIntroCaption(false);
  document.body.classList.remove("intro");
  scene.setLabelsVisible(state.labels);
  scene.setRoof(state.roof, true);          // lalu atap dibuka (bila tombol Atap mati) agar isi kamar terlihat
  if (pendingLogin) { const m = pendingLogin; pendingLogin = ""; openSettings(m); }
  // petunjuk sekali untuk layar sentuh (legend kontrol disembunyikan di layar kecil)
  if (scene.lite && !endIntro.hinted) {
    endIntro.hinted = true;
    toast(state.mode === "sim"
      ? "Ketuk alat di kamar untuk ON/OFF · 1 jari putar · 2 jari zoom"
      : "Ketuk kamar untuk detail · 1 jari putar · 2 jari zoom", 5000);
  }
}
function skipIntro() { scene.skipIntro(); }

buildUI();
bindSettings();
bindScene();
bindDock();
bindIntroSound();
// animasi pembuka setiap dashboard dibuka (dilewati bila pengguna memilih kurangi gerakan)
if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) startIntro();
scene.setNight(state.night);
$("#btnNight").setAttribute("aria-pressed", String(state.night));
setLimit(state.limit, false);
setMode(state.mode);
if (USE_BROKER && state.mode !== "live") connectBroker();   // tetap terhubung agar limit tersinkron & siap pindah mode
log(0, "INFO", DEMO === "hardware" ? "Demo Hardware siap. Data kamar mengikuti master + 3 slave lewat EMQX Cloud."
  : DEMO === "simulasi" ? "Demo Simulasi siap (tanpa hardware). Klik alat di dalam kamar untuk menyalakan/mematikan, geser beban variabel untuk menaikkan arus."
  : "VOLTRON 3D siap. Klik alat di dalam kamar untuk menyalakan/mematikan.");

let last = performance.now();
let uiAcc = 0;
let simT = 0;
const sceneRoom = {};
scene.renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  simT += dt;
  if (state.mode === "sim") updateSim(dt, simT); else updateLive(dt);
  for (const r of rooms) scene.updateRoom(r.id, Object.assign(sceneRoom, r, { limit: state.limit }), dt);
  scene.render(dt);
  sound.update(dt, rooms, state.limit);
  uiAcc += dt;
  master.tick(Date.now());
  if (uiAcc > 0.2) { uiAcc = 0; renderUI(); master.render(); }
});

/* Hook debug di console, mis.: voltron.ingest("S2,512,3.4,AMAN,OFF,221")
   atau voltron.ingest("COMM_OK:S1,V=220.1V,I=0.12A,ACT=OK") */
window.voltron = { state, rooms, hw, ingest: ingestLine, mq, scene, sound, selectRoom, master, openMaster, startIntro, skipIntro };
