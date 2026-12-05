/* ==========================================================================
   VOLTRON — Dashboard penghuni: pemantauan satu kamar (tanpa kontrol).
   Hanya subscribe koswatt/data & koswatt/limit; halaman ini tidak pernah publish.
   ========================================================================== */

import { TOPICS, VOLT_NOMINAL, WARN_RATIO, LIVE_TIMEOUT_MS, HW_DEFAULT_LIMIT, ROOM_INFO } from "./config.js";
import { EmqxClient, parseHwLine } from "./mqtt-emqx.js";
import { requireRole, brokerForSession, logout } from "./auth.js";

const SESSION = requireRole("penghuni", "pemilik");
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (t) => new Date(t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/* Penghuni selalu kamarnya sendiri; pemilik boleh memilih lewat ?k=2 (pratinjau). */
const OWNER = SESSION.peran === "pemilik";
const qk = parseInt(new URLSearchParams(location.search).get("k"), 10);
const ROOM = OWNER ? ([1, 2, 3].includes(qk) ? qk : 1) : SESSION.kamar;
const HISTORY_MS = 15 * 60 * 1000;

const st = {
  limit: HW_DEFAULT_LIMIT, limitFromBroker: false,
  last: null,            // pembacaan terakhir { t, amp, volt, watt, status, tripped }
  samples: [],           // riwayat untuk grafik
  wh: 0,
  status: "MENUNGGU DATA",
  range: 300,
  hoverX: null,
  events: []
};

/* ------------------------------------------------------------- header */
document.title = `VOLTRON · Kamar ${ROOM}`;
$("#roomTitle").textContent = `Kamar ${ROOM}`;
$("#who").textContent = (OWNER ? "Pratinjau oleh " + SESSION.nama : SESSION.nama) + " · " + ROOM_INFO[ROOM].sensor.split("·")[0].trim();
$("#btnLogout").addEventListener("click", () => { mq.disconnect(); logout(); });
if (OWNER) {
  $("#ownerNote").hidden = false;
  $("#ownerRooms").innerHTML = [1, 2, 3].filter((i) => i !== ROOM).map((i) => `<a href="kamar.html?k=${i}">Kamar ${i}</a>`).join("") +
    `<a href="hardware.html">Dashboard 3D</a>`;
}

/* --------------------------------------------------------------- MQTT */
const mq = new EmqxClient({
  onStatus(state, text) {
    $("#conn").dataset.state = state;
    $("#connText").textContent = /not authori[sz]ed|bad user ?name|password/i.test(text) ? "Akun broker ditolak" : text;
    if (/not authori[sz]ed|bad user ?name|password/i.test(text)) mq.disconnect();
  },
  onMessage(topic, text) {
    const s = text.trim();
    if (topic === TOPICS.limit) {
      const v = parseFloat(s.replace(",", "."));
      if (!isNaN(v) && v >= 0.05) { st.limit = v; st.limitFromBroker = true; render(); }
      return;
    }
    for (const line of s.split(/\r?\n/)) {
      const d = parseHwLine(line);
      if (d && d.kind === "data" && d.id === ROOM) ingest(d);   // baris kamar lain diabaikan
    }
  }
});
mq.connect(brokerForSession(SESSION), [TOPICS.data, TOPICS.limit], "voltron_kamar" + ROOM);

/* -------------------------------------------------------------- data */
const LABEL = { "AMAN": "AMAN", "PERINGATAN": "PERINGATAN", "BAHAYA": "TRIP", "MENUNGGU DATA": "MENUNGGU DATA" };

function ingest(d) {
  const now = Date.now();
  const tripped = d.relay === "ON" || /TRIP|BAHAYA|PUTUS/.test(d.status);
  const amp = tripped ? 0 : Math.max(0, d.amp);
  const volt = tripped ? 0 : (d.volt !== null && d.volt >= 0 ? d.volt : VOLT_NOMINAL);
  const status = tripped ? "BAHAYA"
    : d.status === "AMAN" || d.status === "PERINGATAN" ? d.status
    : amp >= WARN_RATIO * st.limit ? "PERINGATAN" : "AMAN";
  const prev = st.last;
  if (prev && now - prev.t < 5000) st.wh += (prev.watt * (now - prev.t)) / 3.6e6;
  st.last = { t: now, amp, volt, watt: amp * volt, status, tripped };
  st.samples.push(st.last);
  while (st.samples.length && st.samples[0].t < now - HISTORY_MS) st.samples.shift();
  setStatus(status);
  render();
}

function setStatus(next) {
  if (next === st.status) return;
  const prev = st.status;
  st.status = next;
  const msg = {
    "BAHAYA": "Listrik kamar diputus (TRIP)",
    "PERINGATAN": `Pemakaian mendekati batas (${st.last ? st.last.amp.toFixed(2) : "?"} A)`,
    "AMAN": prev === "BAHAYA" ? "Listrik dipulihkan pemilik kos" : prev === "MENUNGGU DATA" ? "Data kamar diterima" : "Pemakaian kembali aman",
    "MENUNGGU DATA": "Data dari hardware terhenti"
  }[next];
  if (prev === "MENUNGGU DATA" && next === "AMAN" && !st.events.length) return;   // awal sambungan, tidak perlu dicatat
  st.events.unshift({ t: Date.now(), status: next, msg });
  if (st.events.length > 50) st.events.pop();
  $("#events").innerHTML = st.events.map((e) =>
    `<li data-status="${e.status}"><time>${clock(e.t)}</time><span class="badge">${LABEL[e.status]}</span><span>${esc(e.msg)}</span></li>`).join("");
}

setInterval(() => {
  if (st.last && Date.now() - st.last.t > LIVE_TIMEOUT_MS && st.status !== "MENUNGGU DATA") setStatus("MENUNGGU DATA");
  render();
}, 1000);

/* -------------------------------------------------------------- tampilan */
const HERO = {
  "AMAN": ["✓", "Pemakaian listrik aman."],
  "PERINGATAN": ["!", "Pemakaian mendekati batas. Matikan alat berdaya besar agar listrik tidak diputus otomatis."],
  "BAHAYA": ["⏻", "Listrik kamar diputus karena beban berlebih. Cabut alat berdaya besar, lalu hubungi pemilik kos untuk pemulihan."],
  "MENUNGGU DATA": ["…", "Menunggu data dari hardware kamar ini."]
};

function render() {
  const s = st.status, L = st.last;
  const waiting = s === "MENUNGGU DATA";
  const hero = $("#hero");
  hero.dataset.status = s;
  $("#brand").dataset.status = s;
  document.body.dataset.worst = s;
  $("#heroIco").textContent = HERO[s][0];
  $("#heroTitle").textContent = s === "BAHAYA" ? "TRIP · LISTRIK DIPUTUS" : LABEL[s];
  $("#heroText").textContent = HERO[s][1] + (L ? ` Data terakhir ${clock(L.t)}.` : "");

  const v = (x, u, d) => `${x.toFixed(d)}<i>${u}</i>`;
  $("#tAmp").innerHTML = waiting || !L ? "–" : v(L.amp, "A", 2);
  $("#tWatt").innerHTML = waiting || !L ? "–" : v(L.watt, "W", 0);
  $("#tVolt").innerHTML = waiting || !L ? "–" : v(L.volt, "V", 0);
  $("#tLimit").innerHTML = v(st.limit, "A", 1);
  $("#tLimitSub").textContent = `≈ ${Math.round(st.limit * VOLT_NOMINAL)} W · ${st.limitFromBroker ? "dari pemilik" : "bawaan alat"}`;
  const pct = L && !waiting ? Math.min(100, (L.amp / st.limit) * 100) : 0;
  $("#tAmpBox").dataset.status = s;
  $("#tMeter").style.width = pct + "%";
  $("#tPct").textContent = waiting || !L ? "– dari batas" : L.tripped ? "listrik diputus" : `${pct.toFixed(0)}% dari batas`;
  $("#tWattSub").textContent = L && !waiting && !L.tripped ? `≈ ${(L.watt / 1000).toFixed(2)} kW` : " ";
  $("#energy").textContent = `Energi sejak dibuka: ${st.wh.toFixed(2)} Wh`;
  drawChart();
  renderTable();
}

function renderTable() {
  const rows = st.samples.slice(-20).reverse();
  $("#tbl").innerHTML = rows.length ? rows.map((r) =>
    `<tr><td>${clock(r.t)}</td><td>${r.amp.toFixed(2)} A</td><td>${r.volt.toFixed(0)} V</td><td>${Math.round(r.watt)} W</td>` +
    `<td class="st" data-status="${r.status}">${LABEL[r.status]}</td></tr>`).join("")
    : `<tr><td colspan="5" class="empty">Belum ada data.</td></tr>`;
}

/* ------------------------------------------------------------- grafik SVG */
const svg = $("#svg"), tip = $("#tip");
const NS = "http://www.w3.org/2000/svg";

function drawChart() {
  const W = svg.clientWidth || 600, H = svg.clientHeight || 230;
  const m = { l: 40, r: 12, t: 12, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const now = Date.now(), from = now - st.range * 1000;
  const pts = st.samples.filter((p) => p.t >= from - 2000);
  const maxA = Math.max(st.limit * 1.15, ...pts.map((p) => p.amp * 1.1), 0.5);
  const x = (t) => m.l + ((t - from) / (st.range * 1000)) * iw;
  const y = (a) => m.t + ih - (a / maxA) * ih;

  let g = `<defs><linearGradient id="kFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#38bdf8" stop-opacity=".22"/><stop offset="1" stop-color="#38bdf8" stop-opacity="0"/></linearGradient></defs>`;
  // grid & sumbu Y
  const step = niceStep(maxA / 4);
  g += `<g class="grid axis">`;
  for (let a = 0; a <= maxA + 1e-9; a += step) {
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(a)}" y2="${y(a)}"/><text x="${m.l - 6}" y="${y(a) + 4}" text-anchor="end">${fmtA(a, step)}</text>`;
  }
  g += `</g>`;
  // sumbu X: 3 label waktu
  g += `<g class="axis">` + [0, 0.5, 1].map((f) => {
    const t = from + f * st.range * 1000;
    return `<text x="${m.l + f * iw}" y="${H - 6}" text-anchor="${f === 0 ? "start" : f === 1 ? "end" : "middle"}">${f === 1 ? "sekarang" : clock(t).slice(0, 5)}</text>`;
  }).join("") + `</g>`;

  // area TRIP
  let tripStart = null;
  for (let i = 0; i <= pts.length; i++) {
    const p = pts[i];
    if (p && p.tripped && tripStart === null) tripStart = p.t;
    if ((!p || !p.tripped) && tripStart !== null) {
      const end = p ? p.t : now;
      g += `<rect class="trip" x="${Math.max(m.l, x(tripStart))}" y="${m.t}" width="${Math.max(2, x(end) - Math.max(m.l, x(tripStart)))}" height="${ih}"/>`;
      tripStart = null;
    }
  }
  // garis batas & 85%
  g += `<line class="ref" x1="${m.l}" x2="${W - m.r}" y1="${y(st.limit)}" y2="${y(st.limit)}"/>`;
  g += `<text class="ref-label" x="${W - m.r - 4}" y="${y(st.limit) - 5}" text-anchor="end">batas ${st.limit.toFixed(1)} A</text>`;
  g += `<line class="ref-warn" stroke-dasharray="5 4" x1="${m.l}" x2="${W - m.r}" y1="${y(st.limit * WARN_RATIO)}" y2="${y(st.limit * WARN_RATIO)}"/>`;

  // garis arus (putus bila ada jeda data > 5 dtk)
  if (pts.length) {
    const segs = [];
    let cur = [];
    pts.forEach((p, i) => {
      if (i && p.t - pts[i - 1].t > 5000) { segs.push(cur); cur = []; }
      cur.push(p);
    });
    segs.push(cur);
    for (const sgm of segs) {
      const d = sgm.map((p, i) => `${i ? "L" : "M"}${Math.max(m.l, x(p.t)).toFixed(1)},${y(p.amp).toFixed(1)}`).join("");
      if (sgm.length > 1) {
        g += `<path class="area" d="${d}L${x(sgm[sgm.length - 1].t).toFixed(1)},${y(0)}L${Math.max(m.l, x(sgm[0].t)).toFixed(1)},${y(0)}Z"/>`;
      }
      g += `<path class="line" d="${d}"/>`;
    }
  } else {
    g += `<text class="empty" x="${m.l + iw / 2}" y="${m.t + ih / 2}" text-anchor="middle">Menunggu data kamar…</text>`;
  }

  // crosshair + tooltip
  tip.hidden = true;
  if (st.hoverX !== null && pts.length) {
    const t = from + ((st.hoverX - m.l) / iw) * st.range * 1000;
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    const hx = x(best.t), hy = y(best.amp);
    g += `<line class="cross" x1="${hx}" x2="${hx}" y1="${m.t}" y2="${m.t + ih}"/><circle class="dot" cx="${hx}" cy="${hy}" r="5"/>`;
    tip.innerHTML = `<b>${clock(best.t)}</b>${best.amp.toFixed(2)} A · ${best.volt.toFixed(0)} V · ${Math.round(best.watt)} W<br>` +
      `<span class="st" data-status="${best.status}">${LABEL[best.status]}</span>`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = (hx + 12 + tw > W ? hx - tw - 12 : hx + 12) + "px";
    tip.style.top = Math.max(0, hy - 46) + "px";
  }
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = g;
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
const fmtA = (a, step) => (step < 1 ? a.toFixed(1) : a.toFixed(0)) + " A";

svg.addEventListener("pointermove", (e) => { st.hoverX = e.clientX - svg.getBoundingClientRect().left; drawChart(); });
svg.addEventListener("pointerleave", () => { st.hoverX = null; drawChart(); });
for (const b of document.querySelectorAll("#range button")) b.addEventListener("click", () => {
  st.range = Number(b.dataset.r);
  for (const x of document.querySelectorAll("#range button")) x.setAttribute("aria-pressed", String(x === b));
  $("#chartRange").textContent = "· " + b.textContent.replace("mnt", "menit") + " terakhir";
  drawChart();
});
window.addEventListener("resize", drawChart);
render();

/* Debug: voltronKamar.ingest("S1,512,3.40,PERINGATAN,OFF,221.0") */
window.voltronKamar = { st, ingest: (line) => { const d = parseHwLine(line); if (d && d.kind === "data" && d.id === ROOM) ingest(d); } };
