/* ==========================================================================
   VOLTRON 3D — Panel MASTER
   Total beban kos + rincian per kamar + grafik log beban tiap kamar.
   Grafik: small multiples (satu panel per kamar, skala-y sama), sampel 1 detik,
   garis putus-putus = batas arus, area merah = periode TRIP, crosshair + tooltip.
   ========================================================================== */

import { VOLT_NOMINAL, WARN_RATIO } from "./config.js";

const HISTORY_SEC = 900;           // simpan 15 menit
const C = {
  text: "#e2e8f0", muted: "#94a3b8", grid: "rgba(148,163,184,0.14)", axis: "rgba(148,163,184,0.35)",
  line: "#338ced", area: "rgba(51,140,237,0.16)", trip: "rgba(239,68,68,0.16)", tripText: "#fca5a5",
  surface: "#0f1626"
};
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (ms) => new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export class MasterPanel {
  /** @param {{rooms:Array, state:object, connText:()=>string}} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.history = [];            // { t, amp:[], watt:[], trip:[], live:[] }  (null = tidak ada data)
    this.lastSample = 0;
    this.metric = "amp";
    this.range = 300;
    this.hoverX = null;
    this.el = $("#masterPanel");
    this.canvas = $("#mCanvas");
    this.tip = $("#mTip");
    this._buildRooms();
    this._bind();
  }

  get isOpen() { return !this.el.hidden; }
  open() { this.el.hidden = false; this.render(); }
  close() { this.el.hidden = true; }
  toggle() { if (this.isOpen) this.close(); else this.open(); }

  /* ---------------------------------------------------------- perekaman */
  tick(nowMs) {
    if (nowMs - this.lastSample < 1000) return;
    this.lastSample = nowMs;
    const rooms = this.ctx.rooms;
    this.history.push({
      t: nowMs,
      amp: rooms.map((r) => (r.status === "MENUNGGU DATA" ? null : r.amp)),
      watt: rooms.map((r) => (r.status === "MENUNGGU DATA" ? null : r.watt)),
      trip: rooms.map((r) => r.tripped),
      status: rooms.map((r) => r.status)
    });
    const cut = nowMs - HISTORY_SEC * 1000;
    while (this.history.length && this.history[0].t < cut) this.history.shift();
  }

  /* --------------------------------------------------------------- UI */
  _buildRooms() {
    $("#mRooms").innerHTML = this.ctx.rooms.map((r) => `
      <div class="m-room" data-id="${r.id}">
        <span class="m-name">Kamar ${r.id}</span>
        <span class="m-share"><i></i></span>
        <span class="m-val m-a">–</span>
        <span class="m-val m-w">–</span>
        <span class="badge">–</span>
      </div>`).join("");
  }

  _bind() {
    $("#mClose").addEventListener("click", () => this.close());
    for (const b of this.el.querySelectorAll("#mMetric button")) b.addEventListener("click", () => {
      this.metric = b.dataset.m;
      for (const x of this.el.querySelectorAll("#mMetric button")) x.setAttribute("aria-pressed", String(x === b));
      this.render();
    });
    for (const b of this.el.querySelectorAll("#mRange button")) b.addEventListener("click", () => {
      this.range = Number(b.dataset.r);
      for (const x of this.el.querySelectorAll("#mRange button")) x.setAttribute("aria-pressed", String(x === b));
      this.render();
    });
    $("#mCsv").addEventListener("click", () => this.downloadCsv());
    this.canvas.addEventListener("pointermove", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.hoverX = e.clientX - rect.left;
      this.drawChart();
    });
    this.canvas.addEventListener("pointerleave", () => { this.hoverX = null; this.tip.hidden = true; this.drawChart(); });
    window.addEventListener("resize", () => this.isOpen && this.drawChart());
  }

  render() {
    if (!this.isOpen) return;
    const { rooms, state } = this.ctx;
    let totA = 0, totW = 0, totKwh = 0, trips = 0;
    for (const r of rooms) {
      if (!r.tripped) { totA += r.amp; totW += r.watt; }
      totKwh += r.kwh;
      if (r.tripped) trips++;
    }
    // puncak total daya dalam rentang terpilih
    const from = Date.now() - this.range * 1000;
    let peak = 0;
    for (const h of this.history) if (h.t >= from) peak = Math.max(peak, h.watt.reduce((s, w) => s + (w || 0), 0));

    $("#mAmp").textContent = totA.toFixed(2) + " A";
    $("#mWatt").textContent = Math.round(totW) + " W";
    $("#mKwh").textContent = (totKwh * 1000).toFixed(2) + " Wh";
    $("#mPeak").textContent = Math.round(peak) + " W";
    $("#mTrip").textContent = trips ? `${trips} kamar TRIP` : "Tidak ada TRIP";
    $("#mTrip").dataset.bad = trips ? "1" : "0";
    $("#mConn").textContent = `${this.ctx.connText()} · mode ${state.mode === "live" ? "Live" : "Simulasi"} · batas ${state.limit.toFixed(1)} A/kamar`;

    for (const r of rooms) {
      const row = this.el.querySelector(`.m-room[data-id="${r.id}"]`);
      const waiting = r.status === "MENUNGGU DATA";
      row.dataset.status = r.status;
      row.querySelector(".m-a").textContent = waiting ? "–" : r.amp.toFixed(2) + " A";
      row.querySelector(".m-w").textContent = waiting ? "–" : Math.round(r.watt) + " W";
      row.querySelector(".badge").textContent = r.tripped ? "TRIP" : waiting ? "MENUNGGU" : r.status;
      const share = totW > 0 && !r.tripped ? (r.watt / totW) * 100 : 0;
      row.querySelector(".m-share i").style.width = share + "%";
      row.querySelector(".m-share").title = `${share.toFixed(0)}% dari total daya`;
    }
    this.drawChart();
  }

  /* ------------------------------------------------------------- grafik */
  drawChart() {
    const cv = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const { rooms, state } = this.ctx;
    const key = this.metric;
    const unit = key === "amp" ? "A" : "W";
    const limitVal = key === "amp" ? state.limit : state.limit * VOLT_NOMINAL;
    const now = Date.now();
    const t0 = now - this.range * 1000;
    const pts = this.history.filter((h) => h.t >= t0 - 1000);

    // skala-y sama untuk semua kamar
    let vmax = limitVal * 1.1;
    for (const h of pts) for (const v of h[key]) if (v !== null) vmax = Math.max(vmax, v * 1.05);
    vmax = niceMax(vmax);

    const L = 46, R = 64, TOP = 4, AXIS = 22, TITLE = 18, GAP = 12;
    const n = rooms.length;
    const ph = (H - TOP - AXIS - GAP * (n - 1)) / n;     // tinggi tiap panel (termasuk judul)
    const plotH = ph - TITLE;
    const x = (t) => L + ((t - t0) / (now - t0)) * (W - L - R);
    const font = (px, w = 400) => `${w} ${px}px "Segoe UI", system-ui, sans-serif`;

    let hoverIdx = -1;
    if (this.hoverX !== null && pts.length) {
      const tH = t0 + ((this.hoverX - L) / (W - L - R)) * (now - t0);
      let best = Infinity;
      pts.forEach((h, i) => { const d = Math.abs(h.t - tH); if (d < best) { best = d; hoverIdx = i; } });
      if (this.hoverX < L || this.hoverX > W - R + 4) hoverIdx = -1;
    }

    rooms.forEach((r, i) => {
      const top = TOP + i * (ph + GAP);
      const py0 = top + TITLE, py1 = py0 + plotH;
      const y = (v) => py1 - (v / vmax) * plotH;

      // judul panel
      g.fillStyle = C.text; g.font = font(12, 600); g.textBaseline = "alphabetic"; g.textAlign = "left";
      g.fillText(`Kamar ${r.id}`, L, top + 12);
      g.fillStyle = C.muted; g.font = font(11);
      g.fillText(i === 0 ? `(${key === "amp" ? "arus, A" : "daya, W"})` : "", L + 58, top + 12);

      // grid + tick y (0, tengah, atas)
      g.font = font(10.5); g.textAlign = "right"; g.textBaseline = "middle";
      for (const f of [0, 0.5, 1]) {
        const yy = Math.round(y(vmax * f)) + 0.5;
        g.strokeStyle = f === 0 ? C.axis : C.grid; g.lineWidth = 1;
        g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke();
        g.fillStyle = C.muted;
        g.fillText(key === "amp" ? (vmax * f).toFixed(vmax < 5 ? 1 : 0) : Math.round(vmax * f), L - 6, yy);
      }

      // periode TRIP
      g.fillStyle = C.trip;
      let start = null;
      const flush = (endT) => {
        if (start === null) return;
        const xa = Math.max(L, x(start)), xb = Math.min(W - R, x(endT));
        if (xb > xa) {
          g.fillStyle = C.trip; g.fillRect(xa, py0, xb - xa, plotH);
          if (xb - xa > 28) { g.fillStyle = C.tripText; g.font = font(10, 700); g.textAlign = "left"; g.textBaseline = "top"; g.fillText("TRIP", xa + 4, py0 + 3); }
        }
        start = null;
      };
      for (const h of pts) { if (h.trip[i] && start === null) start = h.t; if (!h.trip[i]) flush(h.t); }
      flush(now);

      // garis batas (putus-putus) + ambang 85% (titik-titik)
      const drawRef = (v, dash, label) => {
        if (v > vmax) return;
        const yy = Math.round(y(v)) + 0.5;
        g.save(); g.setLineDash(dash); g.strokeStyle = C.muted; g.lineWidth = 1;
        g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke(); g.restore();
        if (label) { g.fillStyle = C.muted; g.font = font(10); g.textAlign = "left"; g.textBaseline = "middle"; g.fillText(label, W - R + 6, yy); }
      };
      drawRef(limitVal, [5, 4], i === 0 ? "batas" : "");
      drawRef(limitVal * WARN_RATIO, [1, 3], "");

      // area + garis
      const segs = [];
      let cur = [];
      for (const h of pts) { const v = h[key][i]; if (v === null) { if (cur.length) segs.push(cur); cur = []; } else cur.push([x(h.t), y(Math.min(v, vmax))]); }
      if (cur.length) segs.push(cur);
      g.save(); g.beginPath(); g.rect(L, py0 - 2, W - L - R, plotH + 4); g.clip();
      for (const s of segs) {
        g.beginPath(); g.moveTo(s[0][0], py1);
        for (const [px, pyv] of s) g.lineTo(px, pyv);
        g.lineTo(s[s.length - 1][0], py1); g.closePath();
        g.fillStyle = C.area; g.fill();
        g.beginPath();
        s.forEach(([px, pyv], k) => (k ? g.lineTo(px, pyv) : g.moveTo(px, pyv)));
        g.strokeStyle = C.line; g.lineWidth = 2; g.lineJoin = "round"; g.lineCap = "round"; g.stroke();
      }
      g.restore();

      // label nilai terakhir (selektif: hanya ujung kanan)
      const last = [...pts].reverse().find((h) => h[key][i] !== null);
      if (last) {
        const v = last[key][i];
        g.fillStyle = C.text; g.font = font(11, 600); g.textAlign = "left"; g.textBaseline = "middle";
        g.fillText(key === "amp" ? v.toFixed(2) + " A" : Math.round(v) + " W", W - R + 6, Math.max(py0 + 6, Math.min(py1 - 6, y(Math.min(v, vmax)))));
      } else {
        g.fillStyle = C.muted; g.font = font(11); g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("belum ada data", (L + W - R) / 2, (py0 + py1) / 2);
      }

      // penanda hover
      if (hoverIdx >= 0) {
        const h = pts[hoverIdx], v = h[key][i];
        if (v !== null) {
          const hx = x(h.t), hy = y(Math.min(v, vmax));
          g.beginPath(); g.arc(hx, hy, 5, 0, Math.PI * 2); g.fillStyle = C.surface; g.fill();
          g.beginPath(); g.arc(hx, hy, 4, 0, Math.PI * 2); g.fillStyle = C.line; g.fill();
        }
      }
    });

    // sumbu waktu
    g.fillStyle = C.muted; g.font = font(10.5); g.textBaseline = "top";
    const yAxis = H - AXIS + 6;
    g.textAlign = "left"; g.fillText(clock(t0), L, yAxis);
    g.textAlign = "center"; g.fillText(clock(t0 + (now - t0) / 2), (L + W - R) / 2, yAxis);
    g.textAlign = "right"; g.fillText("sekarang", W - R, yAxis);

    // crosshair + tooltip
    if (hoverIdx >= 0) {
      const h = pts[hoverIdx];
      const hx = Math.round(x(h.t)) + 0.5;
      g.strokeStyle = "rgba(226,232,240,0.45)"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(hx, TOP); g.lineTo(hx, H - AXIS); g.stroke();
      const rowsHtml = rooms.map((r, i) => {
        const v = h[key][i];
        const val = v === null ? "–" : key === "amp" ? v.toFixed(2) + " A" : Math.round(v) + " W";
        const st = h.trip[i] ? "TRIP" : h.status[i] === "MENUNGGU DATA" ? "menunggu" : h.status[i];
        return `<tr><td>Kamar ${r.id}</td><td>${val}</td><td class="st" data-status="${esc(h.status[i])}">${esc(st)}</td></tr>`;
      }).join("");
      const tot = h[key].reduce((s, v) => s + (v || 0), 0);
      this.tip.innerHTML = `<b>${clock(h.t)}</b><table>${rowsHtml}<tr class="tot"><td>Total</td><td>${key === "amp" ? tot.toFixed(2) + " A" : Math.round(tot) + " W"}</td><td></td></tr></table>`;
      this.tip.hidden = false;
      const tw = this.tip.offsetWidth;
      this.tip.style.left = (hx + 12 + tw > W ? hx - tw - 12 : hx + 12) + "px";
      this.tip.style.top = "8px";
    } else this.tip.hidden = true;

    // ringkasan teks untuk pembaca layar
    cv.setAttribute("aria-label", `Grafik ${key === "amp" ? "arus" : "daya"} ${this.range / 60} menit terakhir. ` +
      rooms.map((r) => `Kamar ${r.id}: ${r.status === "MENUNGGU DATA" ? "tidak ada data" : (key === "amp" ? r.amp.toFixed(2) + " ampere" : Math.round(r.watt) + " watt")}`).join(", ") + ".");
  }

  /* ---------------------------------------------------------------- CSV */
  downloadCsv() {
    const head = ["waktu"];
    for (const r of this.ctx.rooms) head.push(`kamar${r.id}_arus_A`, `kamar${r.id}_daya_W`, `kamar${r.id}_status`);
    const lines = [head.join(",")];
    for (const h of this.history) {
      const row = [new Date(h.t).toISOString()];
      h.amp.forEach((a, i) => row.push(a === null ? "" : a.toFixed(3), h.watt[i] === null ? "" : h.watt[i].toFixed(1), h.trip[i] ? "TRIP" : h.status[i]));
      lines.push(row.join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `voltron_log_beban_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}
