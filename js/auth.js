/* ==========================================================================
   VOLTRON — Login pemilik / penghuni (tanpa server)
   Akun ada di js/akun.js (dibuat buat_akun.mjs dari akun.json). Password akun membuka
   "amplop" AES-GCM berisi peran, nomor kamar, dan kredensial broker EMQX.
   Sesi disimpan di sessionStorage (atau localStorage bila "Ingat saya").
   ========================================================================== */

import { BROKER_PRESETS, loadBrokerSettings } from "./config.js";

const KEY = "voltron_sesi";
export const LOGIN_PAGE = "login.html";

export function getSession() {
  for (const st of [sessionStorage, localStorage]) {
    try {
      const s = JSON.parse(st.getItem(KEY) || "null");
      if (s && s.peran) return s;
    } catch { /* abaikan */ }
  }
  return null;
}

export function logout() {
  for (const st of [sessionStorage, localStorage]) { try { st.removeItem(KEY); } catch { /* abaikan */ } }
  location.replace(LOGIN_PAGE);
}

/** Halaman tujuan setelah login untuk sesi ini. */
export function homeFor(s) {
  return s.peran === "pemilik" ? "hardware.html" : `kamar.html`;
}

/** Hentikan halaman bila peran tidak cocok (dipanggil di awal modul halaman). */
export function requireRole(...roles) {
  const s = getSession();
  if (!s || !roles.includes(s.peran)) {
    location.replace(LOGIN_PAGE);
    throw new Error("Perlu login sebagai " + roles.join("/"));
  }
  return s;
}

const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function sha256hex(text) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Coba login; mengembalikan sesi atau melempar Error dengan pesan untuk pengguna. */
export async function login(user, pass, remember = false) {
  if (!window.crypto || !crypto.subtle) {
    throw new Error("Browser memblokir enkripsi di alamat http biasa. Buka lewat link https (online) atau localhost.");
  }
  const { AKUN } = await import("./akun.js");
  const u = String(user).trim().toLowerCase();
  const e = AKUN.list[await sha256hex("voltron:" + u)];
  const salah = new Error("Username atau password salah");
  if (!e || !pass) throw salah;
  let isi;
  try {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: fromB64(e.s), iterations: AKUN.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(e.n) }, key, fromB64(e.c));
    isi = JSON.parse(new TextDecoder().decode(pt));
  } catch { throw salah; }
  const sesi = { ...isi, t: Date.now() };
  for (const st of [sessionStorage, localStorage]) { try { st.removeItem(KEY); } catch { /* abaikan */ } }
  try { (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(sesi)); } catch { /* mode privat */ }
  return sesi;
}

/** Pengaturan broker untuk sesi: profil cloud memakai kredensial dari akun yang login.
    Profil lokal/kustom yang disimpan sendiri lewat ⚙ Broker tetap dihormati (untuk uji dengan simulator). */
export function brokerForSession(s) {
  const b = loadBrokerSettings();
  const https = location.protocol === "https:";
  if (s && s.broker && (b.preset === "cloud" || https)) {
    return { preset: "cloud", url: s.broker.url || BROKER_PRESETS.cloud.url, username: s.broker.username, password: s.broker.password };
  }
  return b;
}
