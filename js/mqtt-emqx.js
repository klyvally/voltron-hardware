/* ==========================================================================
   VOLTRON 3D — Koneksi MQTT ke broker EMQX (MQTT over WebSocket)
   Memakai mqtt.js (global `mqtt`, dimuat dari CDN di index.html / simulator.html).
   ========================================================================== */

import { TOPICS } from "./config.js";

export class EmqxClient {
  /**
   * @param {object} handlers
   *   onStatus(state, text)   state: "online" | "connecting" | "offline"
   *   onMessage(topic, text)
   */
  constructor(handlers = {}) {
    this.h = handlers;
    this.client = null;
    this.subscriptions = [];
  }

  get connected() { return !!(this.client && this.client.connected); }

  connect({ url, username, password }, subscriptions = [], clientPrefix = "voltron3d") {
    this.disconnect();
    this.subscriptions = subscriptions;

    if (typeof window.mqtt === "undefined") {
      this._status("offline", "Library MQTT gagal dimuat");
      return;
    }

    this._status("connecting", "Menghubungkan ke EMQX…");
    let c;
    try {
      c = window.mqtt.connect(url, {
        clientId: `${clientPrefix}_${Math.random().toString(16).slice(2, 8)}`,
        username: username || undefined,
        password: password || undefined,
        clean: true,
        connectTimeout: 6000,
        reconnectPeriod: 3000,
        keepalive: 30
      });
    } catch (e) {
      this._status("offline", "URL broker tidak valid");
      return;
    }
    this.client = c;

    c.on("connect", () => {
      this._status("online", "Terhubung ke EMQX");
      if (this.subscriptions.length) c.subscribe(this.subscriptions, { qos: 0 });
    });
    c.on("reconnect", () => this._status("connecting", "Menyambung ulang…"));
    c.on("offline", () => this._status("offline", "Offline"));
    c.on("close", () => { if (this.client === c) this._status("offline", "Terputus"); });
    c.on("error", (err) => this._status("offline", "Gagal: " + (err && err.message ? err.message : "error")));
    c.on("message", (topic, payload) => {
      if (this.h.onMessage) this.h.onMessage(topic, payload.toString());
    });
  }

  disconnect() {
    if (this.client) {
      const c = this.client;
      this.client = null;
      try { c.end(true); } catch { /* abaikan */ }
      this._status("offline", "Tidak terhubung");
    }
  }

  publish(topic, text, opts = {}) {
    if (!this.connected) return false;
    this.client.publish(topic, text, { qos: 0, ...opts });
    return true;
  }

  /* Perintah ke master hardware (teks polos di koswatt/cmd, lihat config.js). */
  sendCommand(cmd) { return this.publish(TOPICS.cmd, cmd); }

  syncLimit(amp) {
    const v = Number(amp).toFixed(2);
    const a = this.publish(TOPICS.cmd, `LIMIT,${v}`);
    const b = this.publish(TOPICS.limit, v, { retain: true });
    return a && b;
  }

  _status(state, text) { if (this.h.onStatus) this.h.onStatus(state, text); }
}

/* Parser payload hardware: "S1,ADC,ARUS,STATUS,RELAY[,VOLT]". */
export function parseSlaveLine(line) {
  const p = String(line).split(",").map((s) => s.trim());
  if (p.length < 3 || !/^S\d+$/i.test(p[0])) return null;
  const id = parseInt(p[0].slice(1), 10);
  const amp = parseFloat(p[2]);
  if (isNaN(amp)) return null;
  const voltRaw = p.length >= 6 ? parseFloat(p[5]) : NaN;
  return {
    id,
    adc: parseInt(p[1], 10) || 0,
    amp,
    status: (p[3] || "").toUpperCase(),
    relay: (p[4] || "OFF").toUpperCase(),
    volt: isNaN(voltRaw) ? null : voltRaw
  };
}

/* Parser semua baris yang diteruskan ESP8266 ke koswatt/data (lihat config.js).
   Mengembalikan { kind, ... } dengan kind:
   "data" | "commMaster" | "commOk" | "log" | "logEnd" | "logCleared" | "ack" | "other" */
export function parseHwLine(line) {
  const s = String(line).trim();
  if (!s) return null;
  let m;
  if ((m = /^COMM_MASTER:(.*)$/i.exec(s))) {
    const kv = Object.fromEntries(m[1].split(",").map((x) => x.split("=").map((y) => y.trim().toUpperCase())));
    return { kind: "commMaster", raw: s, slaves: kv["3SLAVE"] || "", eeprom: kv.EEPROM || "" };
  }
  if ((m = /^COMM_OK:\s*S(\d+)\s*,(.*)$/i.exec(s))) {
    const kv = Object.fromEntries(m[2].split(",").map((x) => x.split("=").map((y) => y.trim())));
    return {
      kind: "commOk", raw: s, id: parseInt(m[1], 10),
      volt: parseFloat(kv.V), amp: parseFloat(kv.I), act: (kv.ACT || "").toUpperCase()
    };
  }
  if ((m = /^LOG_END:\s*(.*)$/i.exec(s))) {
    if (/EEPROM_CLEARED/i.test(m[1])) return { kind: "logCleared", raw: s };
    const n = /\((\d+)\s*data\)/i.exec(m[1]);
    return { kind: "logEnd", raw: s, target: m[1].split(" ")[0], count: n ? parseInt(n[1], 10) : null };
  }
  if ((m = /^LOG:(.*)$/i.exec(s))) {
    // LOG:S1,<no>,<dd/mm/yyyy hh:mm:ss>,<arus>,<daya>,BAHAYA,ON,<volt>
    const p = m[1].split(",").map((x) => x.trim());
    if (!/^S\d+$/i.test(p[0] || "")) return { kind: "other", raw: s };
    return {
      kind: "log", raw: s, id: parseInt(p[0].slice(1), 10), no: parseInt(p[1], 10) || 0, time: p[2] || "",
      amp: parseFloat(p[3]), watt: parseFloat(p[4]), status: (p[5] || "").toUpperCase(),
      relay: (p[6] || "").toUpperCase(), volt: parseFloat(p[7])
    };
  }
  if (/^ACK:/i.test(s)) return { kind: "ack", raw: s };
  const d = parseSlaveLine(s);
  if (d) return { kind: "data", raw: s, ...d };
  return { kind: "other", raw: s };
}
