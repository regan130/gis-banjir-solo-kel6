/* =========================================================================
   SIAGA Banjir Solo Raya — inti bersama (API, tema, format, ikon, UI kecil)
   ========================================================================= */
(function () {
  "use strict";

  const TOKEN_KEY = "siaga_token";
  const THEME_KEY = "siaga_theme";

  const S = (window.SIAGA = window.SIAGA || {});

  /* ---------------- Konstanta domain ---------------- */
  S.STATUS = ["NORMAL", "WASPADA", "SIAGA", "AWAS"];
  S.STATUS_COLOR = { NORMAL: "#2E9B6A", WASPADA: "#E3B21C", SIAGA: "#E87A24", AWAS: "#D92B2B" };
  S.TINGKAT = ["RENDAH", "SEDANG", "TINGGI", "KRITIS"];
  S.TINGKAT_COLOR = { RENDAH: "#E3B21C", SEDANG: "#E87A24", TINGGI: "#D92B2B", KRITIS: "#7F1D1D" };
  S.AMBANG = { WASPADA: 150, SIAGA: 200, AWAS: 250 };
  S.AMBANG_HUNIAN = 85; // persen; sama dengan AMBANG_HUNIAN_PERSEN di backend/main.py
  /** Keterisian posko. Mulai dari ambang hunian, warga dialihkan ke posko lain. */
  S.hunian = ({ terisi, kapasitas }) => {
    const isi = Number(terisi || 0), kap = Math.max(1, Number(kapasitas || 0));
    const pct = Math.floor((isi * 100) / kap);
    if (isi >= kap) return { kode: "PENUH", label: "Penuh", pct };
    if (isi * 100 >= kap * S.AMBANG_HUNIAN) return { kode: "HAMPIR_PENUH", label: "Hampir penuh", pct };
    return { kode: "TERSEDIA", label: "Tersedia", pct };
  };
  S.RADIUS_MIN = 500;
  S.RADIUS_MAX = 10000;
  S.WALK_M_PER_MIN = 80; // ±4,8 km/jam — perkiraan jalan kaki
  S.statusRank = (s) => Math.max(0, S.STATUS.indexOf(String(s || "").toUpperCase()));

  /* ---------------- Token sesi petugas ---------------- */
  S.token = {
    get: () => { try { return sessionStorage.getItem(TOKEN_KEY); } catch (_) { return null; } },
    set: (t) => { try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (_) {} },
  };

  /* ---------------- Klien API ---------------- */
  class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }
  S.ApiError = ApiError;

  function detailToMessage(detail, status) {
    if (!detail) return `Permintaan gagal (HTTP ${status}).`;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail.map((d) => {
        const field = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : "";
        return field ? `${field}: ${d.msg}` : d.msg;
      }).join("; ");
    }
    return JSON.stringify(detail);
  }

  S.api = async function (path, { method = "GET", body, auth = false, signal, file = false } = {}) {
    const headers = { Accept: "application/json" };
    const tok = S.token.get();
    if (tok && (auth || method !== "GET")) headers.Authorization = `Bearer ${tok}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal });
    } catch (err) {
      if (err.name === "AbortError") throw err;
      throw new ApiError("Tidak dapat terhubung ke server. Periksa koneksi internet.", 0);
    }
    if (file && res.ok) {
      const nama = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      return { blob: await res.blob(), nama: nama ? nama[1] : "unduhan" };
    }
    let data = null;
    const text = await res.text();
    if (text) { try { data = JSON.parse(text); } catch (_) { data = null; } }
    if (!res.ok) {
      const err = new ApiError(detailToMessage(data && data.detail, res.status), res.status);
      if (res.status === 401) document.dispatchEvent(new CustomEvent("siaga:unauthorized"));
      throw err;
    }
    return data;
  };

  /** Unduh berkas dari endpoint yang memerlukan token petugas. */
  S.unduh = async function (path) {
    const { blob, nama } = await S.api(path, { auth: true, file: true });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nama;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return nama;
  };

  /* ---------------- Tema terang / gelap ---------------- */
  S.theme = {
    get() {
      try {
        const saved = localStorage.getItem(THEME_KEY);
        if (saved === "light" || saved === "dark") return saved;
      } catch (_) {}
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    },
    apply(theme) {
      const t = theme === "dark" ? "dark" : "light";
      document.documentElement.setAttribute("data-theme", t);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", t === "dark" ? "#0F1218" : "#F3EEE3");
      document.dispatchEvent(new CustomEvent("siaga:theme", { detail: t }));
      return t;
    },
    set(theme) { try { localStorage.setItem(THEME_KEY, theme); } catch (_) {} return S.theme.apply(theme); },
    toggle() { return S.theme.set(S.theme.current() === "dark" ? "light" : "dark"); },
    current() { return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"; },
  };
  S.theme.apply(S.theme.get());

  /* ---------------- Format ---------------- */
  const nf = (d) => new Intl.NumberFormat("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
  S.fmt = {
    num: (n, d = 0) => nf(d).format(Number(n || 0)),
    meter: (m) => `${nf(0).format(Math.round(Number(m || 0)))} m`,
    jarak: (m) => {
      const v = Number(m || 0);
      return v < 1000 ? `${nf(0).format(Math.round(v))} m` : `${nf(1).format(v / 1000)} km`;
    },
    radius: (m) => (m % 1000 === 0 ? `${m / 1000} km` : `${nf(0).format(m)} m`),
    ha: (h) => `${nf(1).format(Number(h || 0))} ha`,
    coord: (lat, lon) => `${Number(lat).toFixed(4)}, ${Number(lon).toFixed(4)}`,
    walkMin: (m) => Math.max(1, Math.round(Number(m || 0) / S.WALK_M_PER_MIN)),
    timeAgo(iso) {
      if (!iso) return "baru saja";
      const t = new Date(iso);
      if (Number.isNaN(t.getTime())) return "";
      const sec = Math.max(0, (Date.now() - t.getTime()) / 1000);
      if (sec < 60) return "baru saja";
      if (sec < 3600) return `${Math.floor(sec / 60)} menit lalu`;
      if (sec < 86400) return `${Math.floor(sec / 3600)} jam lalu`;
      const jam = t.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
      if (sec < 172800) return `kemarin ${jam}`;
      return t.toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" }) + " " + jam;
    },
    clock(d = new Date()) {
      const parts = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).formatToParts(d);
      const g = (k) => (parts.find((p) => p.type === k) || {}).value || "";
      return `${g("day")} ${g("month").replace(".", "").toUpperCase()} ${g("year")} · ${g("hour")}:${g("minute")} WIB`;
    },
    jam: (iso) => new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).replace(".", ":"),
    title: (s) => String(s || "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()),
    sensorName: (n) => String(n || "").replace(/^Sensor\s+/i, ""),
    poskoName: (n) => String(n || "").replace(/^Posko\s+/i, ""),
  };

  S.esc = (v) => String(v === null || v === undefined ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  /* ---------------- Prakiraan hujan (kategori per 3 jam, tanpa milimeter) ---------------- */
  S.HUJAN = {
    TIDAK_HUJAN: { label: "Tidak hujan", tinggi: 8, warna: "var(--line)" },
    RINGAN: { label: "Hujan ringan", tinggi: 38, warna: "var(--blue)" },
    SEDANG: { label: "Hujan sedang", tinggi: 70, warna: "#E3B21C" },
    LEBAT: { label: "Hujan lebat", tinggi: 100, warna: "#E87A24" },
  };
  /** BMKG wajib dicantumkan sebagai sumber; data simulasi tidak boleh mengatasnamakan BMKG. */
  S.hujanSumber = (p) => {
    if (p.sumber === "SIMULASI") return "Data simulasi, bukan prakiraan BMKG";
    const waktu = p.diperbarui_pada ? ` · diambil ${S.fmt.timeAgo(p.diperbarui_pada)}` : "";
    return `Sumber: BMKG${waktu}${p.galat ? ` · ${p.galat}` : ""}`;
  };
  S.hujanPuncak = (p) => (p.puncak.kategori === "TIDAK_HUJAN" ? "Tidak hujan" : `${p.puncak.cuaca}, ${S.fmt.jam(p.puncak.waktu)}`);
  S.hujanStrip = (p) => `<div class="hujan-strip">${p.slot.map((s) => {
    const h = S.HUJAN[s.kategori], jam = S.fmt.jam(s.waktu);
    const ket = `${jam}: ${h.label}${s.wilayah_hujan ? ` (${s.wilayah_hujan} wilayah hujan)` : ""}`;
    return `<div class="hujan-strip__slot" role="img" title="${ket}" aria-label="${ket}"><div class="hujan-strip__kolom"><span style="height:${h.tinggi}%;background:${h.warna}"></span></div><span class="hujan-strip__jam num">${jam.slice(0, 2)}</span></div>`;
  }).join("")}</div>`;

  /* ---------------- Ikon (gaya Lucide, lisensi ISC) ---------------- */
  const P = {
    "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    "chevron-right": '<path d="m9 18 6-6-6-6"/>',
    "chevron-left": '<path d="m15 18-6-6 6-6"/>',
    "chevron-down": '<path d="m6 9 6 6 6-6"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
    ruler: '<rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 7v3"/><path d="M10 7v4"/><path d="M14 7v3"/><path d="M18 7v4"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    minus: '<path d="M5 12h14"/>',
    locate: '<path d="M2 12h3"/><path d="M19 12h3"/><path d="M12 2v3"/><path d="M12 19v3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>',
    pin: '<path d="M20 10c0 4.99-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 14.99 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
    radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
    tent: '<path d="M3.5 21 12 4l8.5 17"/><path d="M12 13 8 21"/><path d="m12 13 4 8"/><path d="M2 21h20"/>',
    grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    polygon: '<path d="M3.5 8.7c-.7.5-1 1.4-.7 2.2l2.8 8.7c.3.8 1 1.4 1.9 1.4h9.1c.9 0 1.6-.6 1.9-1.4l2.8-8.7c.3-.8 0-1.7-.7-2.2l-7.4-5.3a2.1 2.1 0 0 0-2.4 0Z"/>',
    nav: '<path d="M3 11 22 2l-9 19-2-8Z"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    water: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .71-1.53l7-6a2 2 0 0 1 2.58 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    printer: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect width="12" height="8" x="6" y="14" rx="1"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    move: '<path d="M12 2v20"/><path d="m15 19-3 3-3-3"/><path d="m19 9 3 3-3 3"/><path d="M2 12h20"/><path d="m5 9-3 3 3 3"/><path d="m9 5 3-3 3 3"/>',
  };
  S.icon = function (name, cls = "") {
    return `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || ""}</svg>`;
  };
  /** Isi semua elemen [data-icon] di dalam root. */
  S.hydrateIcons = function (root = document) {
    root.querySelectorAll("[data-icon]").forEach((el) => {
      if (el.dataset.iconDone) return;
      el.insertAdjacentHTML("afterbegin", S.icon(el.dataset.icon, el.dataset.iconClass || ""));
      el.dataset.iconDone = "1";
    });
  };

  /* ---------------- Toast ---------------- */
  S.toast = function (message, type = "info", ms = 3600) {
    let stack = document.querySelector(".toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.className = "toast-stack";
      stack.setAttribute("role", "status");
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    const el = document.createElement("div");
    el.className = `toast toast--${type}`;
    el.innerHTML = (type === "success" ? S.icon("check") : type === "danger" ? S.icon("alert") : "") + `<span>${S.esc(message)}</span>`;
    stack.appendChild(el);
    setTimeout(() => { el.classList.add("is-leaving"); setTimeout(() => el.remove(), 260); }, ms);
  };

  /* ---------------- Modal ---------------- */
  S.modal = function ({ html, className = "", onClose, dismissable = true } = {}) {
    const back = document.createElement("div");
    back.className = "modal-backdrop";
    back.innerHTML = `<div class="modal ${className}" role="dialog" aria-modal="true">${html}</div>`;
    const prevFocus = document.activeElement;
    const close = (val) => {
      document.removeEventListener("keydown", onKey);
      back.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      if (onClose) onClose(val);
    };
    const onKey = (e) => { if (e.key === "Escape" && dismissable) close(undefined); };
    back.addEventListener("click", (e) => { if (e.target === back && dismissable) close(undefined); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(back);
    S.hydrateIcons(back);
    const focusable = back.querySelector("[autofocus], button, input, textarea");
    if (focusable) setTimeout(() => focusable.focus(), 30);
    return { el: back.firstElementChild, close };
  };

  /** Modal konfirmasi; mengembalikan Promise<boolean>. */
  S.confirm = function ({ icon = "alert", tone = "danger", title, text = "", ok = "Ya", cancel = "Batal", body = "" }) {
    return new Promise((resolve) => {
      const m = S.modal({
        className: "modal--wide",
        onClose: (v) => resolve(Boolean(v)),
        html: `
          <div class="modal__icon ${tone === "accent" ? "modal__icon--accent" : ""}">${S.icon(icon)}</div>
          <h2 class="modal__title">${S.esc(title)}</h2>
          ${text ? `<p class="modal__text">${S.esc(text)}</p>` : ""}
          ${body}
          <div class="modal__actions">
            <button type="button" class="btn btn--soft" data-act="no">${S.esc(cancel)}</button>
            <button type="button" class="btn ${tone === "accent" ? "btn--primary" : "btn--danger"}" data-act="yes">${S.esc(ok)}</button>
          </div>`,
      });
      m.el.querySelector('[data-act="no"]').addEventListener("click", () => m.close(false));
      m.el.querySelector('[data-act="yes"]').addEventListener("click", () => m.close(true));
    });
  };

  /* ---------------- Utilitas ---------------- */
  S.debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  S.setRangeFill = (input) => {
    const min = Number(input.min), max = Number(input.max), v = Number(input.value);
    input.style.setProperty("--fill", `${((v - min) / (max - min)) * 100}%`);
  };
  S.statusLabel = (s) => S.fmt.title(s);

  /** Jarak geodesik (meter) antara dua titik [lat, lon]. */
  S.haversine = (a, b) => {
    const R = 6371008.8, toR = Math.PI / 180;
    const dLat = (b[0] - a[0]) * toR, dLon = (b[1] - a[1]) * toR;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };

  /** Luas poligon geodesik (m²) dari cincin [lat, lon] — rumus luas bola. */
  S.polygonArea = (ring) => {
    if (!ring || ring.length < 3) return 0;
    const R = 6378137, toR = Math.PI / 180;
    let sum = 0;
    for (let i = 0; i < ring.length; i++) {
      const [lat1, lon1] = ring[i], [lat2, lon2] = ring[(i + 1) % ring.length];
      sum += (lon2 - lon1) * toR * (2 + Math.sin(lat1 * toR) + Math.sin(lat2 * toR));
    }
    return Math.abs((sum * R * R) / 2);
  };
})();
