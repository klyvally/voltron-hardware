/* ==========================================================================
   VOLTRON 3D — Konfigurasi
   Protokol MQTT mengikuti firmware VOLTRON (program.zip: ESP8266 + Arduino Mega
   master + 3 slave). ESP meneruskan SETIAP baris serial dari master ke koswatt/data
   dan meneruskan isi koswatt/cmd ke master.
     koswatt/data  <- hardware :
        "S1,ADC,ARUS,STATUS,RELAY,VOLT"        tiap 1,5 dtk/slave (RELAY "ON" = listrik diputus/TRIP)
        "COMM_MASTER:3SLAVE=OK,EEPROM=OK"      hasil uji komisioning master
        "COMM_OK:S1,V=220.1V,I=0.12A,ACT=OK"   hasil uji komisioning slave
        "LOG:S1,1,06/12/2026 10:00:05,5.20,1144.0,BAHAYA,ON,220.0"  riwayat TRIP di EEPROM master
        "LOG_END:ALL (3 data)" | "LOG_END:EEPROM_CLEARED"
     koswatt/cmd   -> hardware : "RESET,S1|ALL" "TRIP,S1|ALL" "TEST,S1|ALL" "PULL,S1|ALL"
                                 "LIMIT,5.00" "LIMIT,S1,5.00" "CLEARLOG"
     koswatt/limit <-> retained : batas arus terakhir (kompatibel dengan dashboard KOSENSE;
                                 firmware sendiri tidak memakai topik ini)
   ========================================================================== */

export const VOLT_NOMINAL = 220;
export const WARN_RATIO = 0.85;          // >= 85% batas -> PERINGATAN
export const LIVE_TIMEOUT_MS = 10000;    // tanpa data 10 dtk -> MENUNGGU DATA
export const DEFAULT_LIMIT = 3.0;        // A (≈ 660 W; rice cooker + setrika bersamaan akan TRIP)
export const HW_DEFAULT_LIMIT = 10.0;    // A, batas bawaan firmware slave (tersimpan di EEPROM slave)
export const HW_TRIP_DELAY_S = 4;        // slave baru memutus relay setelah overload 4 dtk berturut-turut

const host = (location.hostname && location.hostname !== "") ? location.hostname : "localhost";

/* Profil broker EMQX. "lokal" = container Docker di folder emqx/,
   "cloud" = EMQX Serverless yang dipakai ESP8266 hardware VOLTRON (TLS 8883). */
export const BROKER_PRESETS = {
  lokal: {
    label: "EMQX Lokal (Docker)",
    url: `ws://${host}:8083/mqtt`,
    username: "",
    password: ""
  },
  cloud: {
    label: "EMQX Cloud (Serverless)",
    url: "wss://n61f72d1.ala.asia-southeast1.emqxsl.com:8084/mqtt",
    username: "",
    password: ""
  }
};

export const TOPICS = {
  data: "koswatt/data",
  cmd: "koswatt/cmd",
  limit: "koswatt/limit",
  log: "koswatt/log"
};

/* Peralatan per kamar (beban simulasi). watt dipakai untuk menghitung arus. */
export const APPLIANCES = [
  { key: "lampu",     name: "Lampu ruangan", watt: 15 },
  { key: "lampumeja", name: "Lampu meja",    watt: 8 },
  { key: "kipas",     name: "Kipas angin",   watt: 45 },
  { key: "laptop",    name: "Laptop",        watt: 65 },
  { key: "rice",      name: "Rice cooker",   watt: 350 },
  { key: "setrika",   name: "Setrika",       watt: 400 }
];

export const DEFAULT_ON = {
  1: ["lampu", "lampumeja", "laptop"],
  2: ["lampu", "kipas"],
  3: ["lampu", "kipas", "rice"]
};

export const ROOM_INFO = {
  1: { sensor: "Sensor asli · ZMPT101B (tegangan) + ACS712-5A (arus)", color: 0x3b82f6 },
  2: { sensor: "Potensiometer · simulasi 0–250 V, 0–15 A",           color: 0xa855f7 },
  3: { sensor: "Potensiometer · simulasi 0–250 V, 0–15 A",           color: 0x14b8a6 }
};

/* localStorage aman (bisa diblokir / mode privat). */
export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* abaikan */ } }
};

export function loadBrokerSettings() {
  // Bawaan = EMQX Cloud, broker yang sama dengan firmware ESP8266.
  const preset = store.get("v3d_preset", "cloud");
  const base = BROKER_PRESETS[preset] || BROKER_PRESETS.cloud;
  return {
    preset,
    url: store.get("v3d_url", base.url),
    username: store.get("v3d_user", base.username),
    password: store.get("v3d_pass", base.password)
  };
}

export function saveBrokerSettings(s) {
  store.set("v3d_preset", s.preset);
  store.set("v3d_url", s.url);
  store.set("v3d_user", s.username);
  store.set("v3d_pass", s.password);
}
