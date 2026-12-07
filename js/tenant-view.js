/* ==========================================================================
   VOLTRON 3D — Panel kamar bergaya dashboard penghuni (khusus Demo Simulasi).
   Meniru kamar.html: status besar, 4 ubin pembacaan, grafik arus (SVG) dengan
   garis batas / 85% / area TRIP, riwayat kejadian, arti status.
   Data grafik diambil dari rekaman 1 detik milik panel MASTER (master.history).
   ========================================================================== */

import { VOLT_NOMINAL, WARN_RATIO } from "./config.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (t) => new Date(t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const LABEL = { "AMAN": "AMAN", "PERINGATAN": "PERINGATAN", "BAHAYA": "TRIP", "MENUNGGU DATA": "MENUNGGU DATA" };
const HERO = {
  "AMAN": ["✓", "Pemakaian listrik aman."],
  "PERINGATAN": ["!", "Pemakaian mendekati batas. Matikan alat berdaya besar agar listrik tidak diputus otomatis."],
  "BAHAYA": ["⏻", "Listrik kamar diputus karena beban berlebih. Matikan alat berdaya besar, lalu pemilik kos memulihkan (RESET)."],
  "MENUNGGU DATA": ["…", "Menunggu data kamar ini."]
};
const NS_FILL = `<defs><linearGradient id="tnFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#38bdf8" stop-opacity=".22"/><stop offset="1" stop-color="#38bdf8" stop-opacity="0"/></linearGradient></defs>`;

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

export class TenantView {
  /** @param {{rooms:Array, state:object, master:{history:Array}}} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.range = 300;
    this.hoverX = null;
    this.events = { 1: [], 2: [], 3: [] };
    this.lastEventsKey = "";
    this.svg = $("#tnSvg");
    this.tip = $("#tnTip");
    this.svg.addEventListener("pointermove", (e) => { this.hoverX = e.clientX - this.svg.getBoundingClientRect().left; this.drawChart(); });
    this.svg.addEventListener("pointerleave", () => { this.hoverX = null; this.drawChart(); });
    for (const b of document.querySelectorAll("#tnRangeSeg button")) b.addEventListener("click", () => {
      this.range = Number(b.dataset.r);
      for (const x of document.querySelectorAll("#tnRangeSeg button")) x.setAttribute("aria-pressed", String(x === b));
      $("#tnRange").textContent = "· " + b.textContent.replace("mnt", "menit") + " terakhir";
      this.drawChart();
    });
    window.addEventListener("resize", () => this.drawChart());
  }

  get room() { const id = this.ctx.state.selected; return id ? this.ctx.rooms[id - 1] : null; }

  /** Catat kejadian status (dipanggil dari log() di main.js). */
  addEvent(roomId, level, msg) {
    const status = { "AMAN": "AMAN", "PERINGATAN": "PERINGATAN", "BAHAYA": "BAHAYA" }[level];
    if (!status || !this.events[roomId]) return;
    const list = this.events[roomId];
    list.unshift({ t: Date.now(), status, msg });
    if (list.length > 50) list.pop();
  }

  render() {
    const r = this.room;
    if (!r) return;
    const { state } = this.ctx;
    const s = r.status, waiting = s === "MENUNGGU DATA";
    const hero = $("#tnHero");
    hero.dataset.status = s;
    $("#tnIco").textContent = HERO[s][0];
    $("#tnTitle").textContent = s === "BAHAYA" ? "TRIP · LISTRIK DIPUTUS" : LABEL[s];
    $("#tnText").textContent = HERO[s][1];

    const v = (x, u, d) => `${x.toFixed(d)}<i>${u}</i>`;
    $("#dAmp").innerHTML = waiting ? "–" : v(r.amp, "A", 2);
    $("#dWatt").innerHTML = waiting ? "–" : v(r.watt, "W", 0);
    $("#dVolt").innerHTML = waiting ? "–" : v(r.volt, "V", 0);
    $("#tnLimit").innerHTML = v(state.limit, "A", 1);
    $("#tnLimitSub").textContent = `≈ ${Math.round(state.limit * VOLT_NOMINAL)} W · dari pemilik`;
    const pct = !waiting && !r.tripped ? Math.min(100, (r.amp / state.limit) * 100) : 0;
    $("#tnAmpBox").dataset.status = s;
    $("#tnMeter").style.width = pct + "%";
    $("#tnPct").textContent = waiting ? "– dari batas" : r.tripped ? "listrik diputus" : `${pct.toFixed(0)}% dari batas`;
    $("#tnWattSub").textContent = !waiting && !r.tripped ? `≈ ${(r.watt / 1000).toFixed(2)} kW` : " ";
    $("#dKwh").textContent = (r.kwh * 1000).toFixed(2) + " Wh";

    const list = this.events[r.id];
    const key = r.id + ":" + list.length + ":" + (list[0] ? list[0].t : 0);
    if (key !== this.lastEventsKey) {
      this.lastEventsKey = key;
      $("#tnEvents").innerHTML = list.length ? list.map((e) =>
        `<li data-status="${e.status}"><time>${clock(e.t)}</time><span class="badge">${LABEL[e.status]}</span><span>${esc(e.msg)}</span></li>`).join("")
        : `<li class="empty">Belum ada kejadian.</li>`;
    }
    this.drawChart();
  }

  drawChart() {
    const r = this.room;
    if (!r) return;
    const svg = this.svg, tip = this.tip, i = r.id - 1;
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return;
    const limit = this.ctx.state.limit;
    const m = { l: 38, r: 10, t: 10, b: 22 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const now = Date.now(), from = now - this.range * 1000;
    const pts = [];
    for (const h of this.ctx.master.history) {
      if (h.t < from - 2000 || h.amp[i] === null) continue;
      pts.push({ t: h.t, amp: h.amp[i], watt: h.watt[i], tripped: h.trip[i], status: h.status[i] });
    }
    const maxA = Math.max(limit * 1.15, ...pts.map((p) => p.amp * 1.1), 0.5);
    const x = (t) => m.l + ((t - from) / (this.range * 1000)) * iw;
    const y = (a) => m.t + ih - (Math.min(a, maxA) / maxA) * ih;

    let g = NS_FILL;
    const step = niceStep(maxA / 4);
    g += `<g class="grid axis">`;
    for (let a = 0; a <= maxA + 1e-9; a += step) {
      g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(a)}" y2="${y(a)}"/><text x="${m.l - 6}" y="${y(a) + 4}" text-anchor="end">${step < 1 ? a.toFixed(1) : a.toFixed(0)} A</text>`;
    }
    g += `</g><g class="axis">` + [0, 0.5, 1].map((f) => {
      const t = from + f * this.range * 1000;
      return `<text x="${m.l + f * iw}" y="${H - 5}" text-anchor="${f === 0 ? "start" : f === 1 ? "end" : "middle"}">${f === 1 ? "sekarang" : clock(t).slice(0, 5)}</text>`;
    }).join("") + `</g>`;

    // area TRIP
    let start = null;
    for (let k = 0; k <= pts.length; k++) {
      const p = pts[k];
      if (p && p.tripped && start === null) start = p.t;
      if ((!p || !p.tripped) && start !== null) {
        const xa = Math.max(m.l, x(start)), xb = x(p ? p.t : now);
        g += `<rect class="trip" x="${xa}" y="${m.t}" width="${Math.max(2, xb - xa)}" height="${ih}"/>`;
        start = null;
      }
    }
    // batas & 85%
    g += `<line class="ref" x1="${m.l}" x2="${W - m.r}" y1="${y(limit)}" y2="${y(limit)}"/>`;
    g += `<text class="ref-label" x="${W - m.r - 4}" y="${y(limit) - 5}" text-anchor="end">batas ${limit.toFixed(1)} A</text>`;
    g += `<line class="ref-warn" stroke-dasharray="5 4" x1="${m.l}" x2="${W - m.r}" y1="${y(limit * WARN_RATIO)}" y2="${y(limit * WARN_RATIO)}"/>`;

    if (pts.length) {
      const segs = [];
      let cur = [];
      pts.forEach((p, k) => { if (k && p.t - pts[k - 1].t > 5000) { segs.push(cur); cur = []; } cur.push(p); });
      segs.push(cur);
      for (const sg of segs) {
        const d = sg.map((p, k) => `${k ? "L" : "M"}${Math.max(m.l, x(p.t)).toFixed(1)},${y(p.amp).toFixed(1)}`).join("");
        if (sg.length > 1) g += `<path class="area" d="${d}L${x(sg[sg.length - 1].t).toFixed(1)},${y(0)}L${Math.max(m.l, x(sg[0].t)).toFixed(1)},${y(0)}Z"/>`;
        g += `<path class="line" d="${d}"/>`;
      }
    } else {
      g += `<text class="empty" x="${m.l + iw / 2}" y="${m.t + ih / 2}" text-anchor="middle">Mengumpulkan data kamar…</text>`;
    }

    tip.hidden = true;
    if (this.hoverX !== null && pts.length) {
      const t = from + ((this.hoverX - m.l) / iw) * this.range * 1000;
      let best = pts[0];
      for (const p of pts) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
      const hx = x(best.t), hy = y(best.amp);
      const st = best.tripped ? "BAHAYA" : best.status;
      g += `<line class="cross" x1="${hx}" x2="${hx}" y1="${m.t}" y2="${m.t + ih}"/><circle class="dot" cx="${hx}" cy="${hy}" r="5"/>`;
      tip.innerHTML = `<b>${clock(best.t)}</b>${best.amp.toFixed(2)} A · ${Math.round(best.watt)} W<br><span class="st" data-status="${st}">${LABEL[st] || st}</span>`;
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = (hx + 12 + tw > W ? hx - tw - 12 : hx + 12) + "px";
      tip.style.top = Math.max(0, hy - 46) + "px";
    }
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = g;
  }
}
