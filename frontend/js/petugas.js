/* =========================================================================
   Command Center petugas
   P01 masuk · P02 gagal masuk · P03 dasbor · P04 sensor AWAS & posko terdekat ·
   P05 analisis zona · P06 konfirmasi keluar · P07–P09 kelola sensor/posko/zona ·
   P10 tambah zona · P11 hapus zona · P12 statistik · P13–P15 peringatan dini ·
   P16–P18 laporan (surat pengantar)
   ========================================================================= */
(function () {
  "use strict";
  const S = window.SIAGA;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const st = {
    view: null, layers: null, summary: null, awas: null, hujan: null, q1: null, q5: null, warnings: [],
    tab: "sensor", search: "", editing: null, openZona: null, lastChanged: null,
    sempadanOn: false, sempadanGeo: null, pick: null, draw: null, charts: {}, form: {},
  };
  let peta = null;
  const mapEl = $("#cc-map");

  /* ------------------------------------------------------------------ */
  /* Utilitas                                                            */
  /* ------------------------------------------------------------------ */
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const sensors = () => (st.layers?.sensor?.features || []).map((f) => f.properties);
  const poskos = () => (st.layers?.posko?.features || []).map((f) => f.properties);
  const zonas = () => (st.layers?.zona?.features || []).map((f) => f.properties);
  const code = (p, id) => `${p}-${String(id).padStart(2, "0")}`;
  const zonaShort = (n) => {
    let s = String(n || "");
    if (s.includes("—")) s = s.split("—")[1];
    return s.replace(/^\s*Koridor\s+/i, "").replace(/\s*\(.*\)\s*$/, "").trim() || n;
  };
  const kecamatan = (n) => { const m = /Kec\.\s*([^,]+)/i.exec(n || ""); return m ? m[1].trim() : ""; };
  function poskoStatus(p) {
    const h = S.hunian(p);
    const [cls, warna] = { PENUH: ["chip--penuh", "--red"], HAMPIR_PENUH: ["chip--hampir", "--orange"], TERSEDIA: ["chip--tersedia", "--green"] }[h.kode];
    return { cls, label: h.label, color: css(warna) };
  }
  const chip = (s) => `<span class="chip chip--${String(s).toLowerCase()}">${S.esc(String(s).toUpperCase())}</span>`;
  const btnBusy = (btn, label) => { if (!btn) return () => {}; const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spinner"></span><span>${label}</span>`; return () => { btn.disabled = false; btn.innerHTML = html; }; };

  /* ------------------------------------------------------------------ */
  /* Masuk / keluar                                                      */
  /* ------------------------------------------------------------------ */
  let loginPeta = null;
  async function showLogin() {
    $("#app").hidden = true;
    $("#login-screen").hidden = false;
    S.hydrateIcons($("#login-screen"));
    if (!loginPeta) {
      loginPeta = new S.PetaSiaga("login-map", { interactive: false, attribution: false });
      try { const d = await S.PetaSiaga.fetchLayers(); loginPeta.setData(d); loginPeta.fitStudy([60, 60]); } catch (_) {}
    }
    setTimeout(() => $("#username").focus(), 50);
  }

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const u = $("#username"), p = $("#password"), err = $("#login-error");
    err.hidden = true; u.classList.remove("is-error"); p.classList.remove("is-error");
    if (!u.value.trim() || !p.value) { err.textContent = "Isi nama pengguna dan kata sandi."; err.hidden = false; return; }
    const done = btnBusy(e.submitter || $(".login-card__submit"), "Memeriksa…");
    try {
      const r = await S.api("/api/auth/login", { method: "POST", body: { username: u.value.trim(), password: p.value } });
      S.token.set(r.access_token);
      p.value = "";
      enterApp(r.nama || r.username);
    } catch (ex) {
      err.textContent = ex.status === 401 ? "Nama pengguna atau kata sandi salah." : ex.message;
      err.hidden = false; u.classList.add("is-error"); p.classList.add("is-error");
    } finally { done(); }
  });

  document.addEventListener("siaga:unauthorized", () => {
    if ($("#app").hidden) return;
    S.token.set(null);
    S.toast("Sesi petugas berakhir. Silakan masuk lagi.", "warning");
    leaveView();
    showLogin();
  });

  async function logout() {
    const ok = await S.confirm({ icon: "logout", title: "Keluar dari Command Center?", text: "Anda perlu masuk lagi untuk mengelola data.", ok: "Keluar" });
    if (!ok) return;
    try { await S.api("/api/auth/logout", { method: "POST", auth: true }); } catch (_) {}
    S.token.set(null);
    leaveView();
    location.hash = "";
    showLogin();
  }

  async function enterApp() {
    $("#login-screen").hidden = true;
    $("#app").hidden = false;
    S.hydrateIcons($("#app"));
    if (window.innerWidth < 900 && !sessionStorage.getItem("siaga_narrow_ok")) $("#narrow-note").hidden = false;
    await refreshCore();
    navigate(viewFromHash() || "dasbor", { replace: true });
  }

  /* ------------------------------------------------------------------ */
  /* Data                                                                */
  /* ------------------------------------------------------------------ */
  async function refreshCore() {
    const [layers, summary, awas, hujan] = await Promise.all([S.PetaSiaga.fetchLayers(), S.api("/api/summary"), S.api("/api/analisis/posko-terdekat-awas"), S.api("/api/prakiraan-hujan").catch(() => st.hujan)]);
    st.layers = layers; st.summary = summary; st.awas = awas; st.hujan = hujan;
    if (peta) peta.setData(layers);
  }
  async function muatHujan() { st.hujan = await S.api("/api/prakiraan-hujan").catch(() => st.hujan); }
  setInterval(async () => {
    if (document.hidden || $("#app").hidden) return;
    await muatHujan();
    if (st.view === "dasbor") renderHujan();
  }, 300000);
  async function refreshQ() {
    const [q1, q5] = await Promise.all([S.api("/api/analisis/sensor-dalam-zona"), S.api("/api/analisis/luas-zona-rawan")]);
    st.q1 = q1; st.q5 = q5;
  }

  /* ------------------------------------------------------------------ */
  /* Peta tunggal                                                        */
  /* ------------------------------------------------------------------ */
  function mountMap(slot) {
    slot.appendChild(mapEl);
    if (!peta) {
      peta = new S.PetaSiaga(mapEl, { scale: true });
      peta.on("sensor", (p, m) => onSensorClick(p, m));
      peta.on("posko", (p, m) => onPoskoClick(p, m));
      peta.on("zona", (p, e) => onZonaClick(p, e));
      peta.on("map", (e) => onMapClick(e));
      if (st.layers) peta.setData(st.layers);
    } else {
      peta.invalidate();
    }
  }
  function parkMap() { $("#map-park").appendChild(mapEl); }
  function clearOverlays() {
    if (!peta) return;
    peta.map.closePopup();
    peta.clearRoute(); peta.clearRadius(); peta.groups.overlay.clearLayers();
    if (!st.sempadanOn) peta.hideSempadan();
    peta.setActivePosko(null);
  }
  const popup = (latlng, html, opts = {}) => L.popup(Object.assign({ className: "siaga-popup", maxWidth: 260, minWidth: 210, closeButton: false, offset: [0, -6] }, opts)).setLatLng(latlng).setContent(html).openOn(peta.map);

  function onSensorClick(p, m) {
    if (st.pick || st.draw) return;
    popup(m.getLatLng(), S.sensorPopupHtml(p) + `<button type="button" class="btn btn--soft btn--sm btn--block" style="margin-top:10px" data-edit-sensor="${p.id_sensor}">${S.icon("pencil")}<span>Ubah status</span></button>`);
  }
  function onPoskoClick(p, m) {
    if (st.pick || st.draw) return;
    const pct = Math.min(100, Number(p.persen_terisi || 0));
    popup(m.getLatLng(), `<h3 class="posko-pop__name">${S.esc(p.nama_posko)}</h3>
      <div class="posko-pop__row"><span>Terisi</span><b class="num">${S.fmt.num(p.terisi)} / ${S.fmt.num(p.kapasitas)}</b></div>
      <div class="bar"><span style="width:${pct}%;background:${poskoStatus(p).color}"></span></div>
      <button type="button" class="btn btn--soft btn--sm btn--block" style="margin-top:10px" data-edit-posko="${p.id_posko}">${S.icon("pencil")}<span>Ubah data posko</span></button>`, { offset: [0, -8] });
  }
  function onZonaClick(p, e) {
    if (st.pick) { onMapClick(e); return; }
    if (st.draw) return;
    popup(e.latlng, `<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">${chip(p.tingkat)}<span class="text-muted text-sm num">${S.fmt.ha(p.luas_ha)}</span></div><b>${S.esc(p.nama_zona)}</b>`);
  }
  document.addEventListener("click", (e) => {
    const s = e.target.closest("[data-edit-sensor]");
    const p = e.target.closest("[data-edit-posko]");
    if (s) { st.tab = "sensor"; st.editing = `sensor:${s.dataset.editSensor}`; navigate("kelola"); }
    if (p) { st.tab = "posko"; st.editing = `posko:${p.dataset.editPosko}`; navigate("kelola"); }
  });
  function onMapClick(e) { if (st.pick) st.pick(e.latlng); }

  /* ------------------------------------------------------------------ */
  /* Navigasi                                                            */
  /* ------------------------------------------------------------------ */
  const RAIL_OF = { dasbor: "dasbor", awas: "dasbor", zona: "dasbor", kelola: "kelola", "tambah-zona": "kelola", "ubah-zona": "kelola", "tambah-posko": "kelola", "tambah-sensor": "kelola", statistik: "statistik", peringatan: "peringatan", laporan: "laporan" };
  const viewFromHash = () => { const h = location.hash.replace("#", ""); return RAIL_OF[h] && !h.startsWith("ubah") ? h : null; };

  function leaveView() {
    stopPick();
    stopDraw();
    Object.values(st.charts).forEach((c) => c && c.destroy());
    st.charts = {};
    clearOverlays();
    parkMap();
  }

  function setHead(eyebrow, title, actions = "") {
    $("#head-eyebrow").textContent = eyebrow;
    $("#head-title").textContent = title;
    $("#head-actions").innerHTML = actions;
    S.hydrateIcons($("#head-actions"));
  }

  async function navigate(view, { replace = false, arg } = {}) {
    leaveView();
    st.view = view;
    $$(".rail__item").forEach((b) => b.classList.toggle("is-active", b.dataset.nav === RAIL_OF[view]));
    if (!view.startsWith("ubah") && location.hash !== `#${view}`) {
      if (replace) history.replaceState(null, "", `#${view}`); else history.pushState(null, "", `#${view}`);
    }
    const v = $("#view");
    v.innerHTML = "";
    try { await VIEWS[view](v, arg); }
    catch (e) { v.innerHTML = `<div class="cc-card empty-note">${S.esc(e.message)}</div>`; }
    S.hydrateIcons(v);
  }
  window.addEventListener("popstate", () => { const v = viewFromHash(); if (v && v !== st.view && !$("#app").hidden) navigate(v, { replace: true }); });

  $$(".rail__item").forEach((b) => b.addEventListener("click", () => { st.editing = null; navigate(b.dataset.nav); }));
  $("#btn-logout").addEventListener("click", logout);
  $("#btn-theme").addEventListener("click", () => S.theme.toggle());
  $("#btn-narrow-ok").addEventListener("click", () => { $("#narrow-note").hidden = true; sessionStorage.setItem("siaga_narrow_ok", "1"); });
  function renderThemeBtn() { const d = S.theme.current() === "dark"; $("#btn-theme").innerHTML = S.icon(d ? "sun" : "moon"); $("#btn-theme").title = d ? "Tema terang" : "Tema gelap"; }
  document.addEventListener("siaga:theme", () => { renderThemeBtn(); if (["dasbor", "statistik"].includes(st.view)) navigate(st.view, { replace: true }); });

  /* ------------------------------------------------------------------ */
  /* Grafik                                                              */
  /* ------------------------------------------------------------------ */
  function chartBase() {
    Chart.defaults.font.family = css("--font") || "Poppins";
    Chart.defaults.font.size = 9.5;
    Chart.defaults.color = css("--muted");
    return { grid: css("--line-soft"), muted: css("--muted"), ink: css("--ink") };
  }
  const thresholdPlugin = {
    id: "ambang",
    afterDatasetsDraw(chart, _a, opts) {
      if (!opts || !opts.lines) return;
      const { ctx, chartArea: ca, scales: { y } } = chart;
      ctx.save();
      opts.lines.forEach((l) => {
        const py = y.getPixelForValue(l.y);
        ctx.strokeStyle = l.color; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(ca.left, py); ctx.lineTo(ca.right, py); ctx.stroke();
        ctx.setLineDash([]); ctx.fillStyle = l.color; ctx.font = `700 8.5px ${Chart.defaults.font.family}`; ctx.textAlign = "right";
        ctx.fillText(l.label, ca.right, py - 4);
      });
      ctx.restore();
    },
  };
  const dropPlugin = {
    id: "tiang",
    beforeDatasetsDraw(chart, _a, opts) {
      if (!opts || !opts.enabled) return;
      const meta = chart.getDatasetMeta(0), ds = chart.data.datasets[0], { ctx, chartArea: ca } = chart;
      ctx.save(); ctx.lineWidth = 1.5;
      meta.data.forEach((pt, i) => { ctx.strokeStyle = ds.pointBackgroundColor[i]; ctx.beginPath(); ctx.moveTo(pt.x, pt.y); ctx.lineTo(pt.x, ca.bottom); ctx.stroke(); });
      ctx.restore();
    },
    afterDatasetsDraw(chart, _a, opts) {
      if (!opts || !opts.enabled) return;
      const meta = chart.getDatasetMeta(0), ds = chart.data.datasets[0], { ctx, chartArea: ca } = chart;
      ctx.save();
      ctx.font = `700 8.5px ${Chart.defaults.font.family}`; ctx.fillStyle = opts.ink; ctx.textAlign = "center";
      meta.data.forEach((pt, i) => ctx.fillText(String(ds.data[i].y), pt.x, pt.y - 9));
      ctx.font = `500 8.5px ${Chart.defaults.font.family}`; ctx.fillStyle = opts.muted; ctx.textAlign = "left";
      meta.data.forEach((pt, i) => { ctx.save(); ctx.translate(pt.x - 4, ca.bottom + 22); ctx.rotate(0.55); ctx.fillText(opts.names[i], 0, 0); ctx.restore(); });
      ctx.restore();
    },
  };
  const AMBANG_LINES = (short) => [
    { y: 250, color: "#D92B2B", label: short ? "AWAS" : "AWAS 250" },
    { y: 200, color: "#E87A24", label: short ? "SIAGA" : "SIAGA 200" },
    { y: 150, color: "#D9A916", label: short ? "WASPADA" : "WASPADA 150" },
  ];

  /* ------------------------------------------------------------------ */
  /* Alat ukur (papan duga) untuk kartu sensor paling kritis             */
  /* ------------------------------------------------------------------ */
  function gaugeSvg(cm) {
    const H = 176, top = 8, bottom = H - 6, max = 300;
    const y = (v) => bottom - (Math.min(max, v) / max) * (bottom - top);
    let ticks = "";
    for (let v = 0; v < max; v += 10) ticks += `<rect x="12" y="${y(v + 5)}" width="${v % 50 === 0 ? 16 : 11}" height="${y(v) - y(v + 5)}" fill="#15171C"/>`;
    const nums = [50, 100, 150, 200, 250].map((v) => `<text x="44" y="${y(v) + 3}" font-size="8" font-weight="700" text-anchor="end" fill="#15171C">${v}</text>`).join("");
    const th = AMBANG_LINES(false).map((l) => `<line x1="50" x2="62" y1="${y(l.y)}" y2="${y(l.y)}" stroke="${l.color}" stroke-width="1.5"/><text x="65" y="${y(l.y) + 3}" font-size="7" font-weight="700" fill="${l.color}">${l.label}</text>`).join("");
    return `<svg class="gauge-svg" viewBox="0 0 124 ${H}" width="124" height="${H}" role="img" aria-label="Papan duga ${cm} cm">
      <rect x="8" y="${top}" width="42" height="${bottom - top}" rx="3" fill="#F4F1EA" stroke="${css("--line")}"/>
      <rect x="8" y="${y(cm)}" width="42" height="${bottom - y(cm)}" fill="#3D7FB0" fill-opacity=".55"/>
      ${ticks}${nums}
      <line x1="4" x2="54" y1="${y(cm)}" y2="${y(cm)}" stroke="#D92B2B" stroke-width="2"/>
      ${th}</svg>`;
  }

  /* ------------------------------------------------------------------ */
  /* Tampilan                                                            */
  /* ------------------------------------------------------------------ */
  const VIEWS = {};

  /* ---------- P03 Dasbor ---------- */
  VIEWS.dasbor = async (v) => {
    setHead("Command Center BPBD", "Pemantauan Banjir Solo Raya", `<button type="button" class="btn btn--soft btn--sm" data-go="zona"><span>Analisis Zona</span>${S.icon("layers")}</button>`);
    v.innerHTML = `
      <div class="grid grid--dasbor">
        <div class="slot-map" id="slot">
          <div class="map-tools">
            <button type="button" class="icon-btn ${st.sempadanOn ? "is-active" : ""}" id="tool-sempadan" title="Sempadan sungai 200 m (Query 4)" aria-label="Sempadan sungai 200 m">${S.icon("ruler")}</button>
            <button type="button" class="icon-btn is-active" data-go="awas" title="Sensor AWAS & posko terdekat (Query 3)" aria-label="Sensor AWAS dan posko terdekat">${S.icon("route")}</button>
          </div>
        </div>
        <div class="cc-card kritis-card" id="kritis"></div>
        <div class="cc-card" id="hujan"></div>
        <div class="stat-cards" id="stats"></div>
        <div class="cc-card chart-card"><div class="cc-card__title">Tinggi air sepanjang Bengawan Solo · hulu ke hilir</div><div class="chart-box"><canvas id="ch-river" aria-label="Grafik tinggi air sepanjang Bengawan Solo"></canvas></div></div>
      </div>`;
    mountMap($("#slot", v));
    peta.setData(st.layers);
    peta.fitStudy([30, 30]);
    if (st.sempadanOn && st.sempadanGeo) peta.showSempadan(st.sempadanGeo);
    (st.awas?.items || []).forEach((it) => peta.addLabel([it.sensor_lat, it.sensor_lon], S.fmt.meter(it.jarak_meter), { cls: "map-label--red", direction: "left", offset: [-10, 0] }));
    renderKritis(); renderHujan(); renderStats(); renderRiverChart();
    $("#tool-sempadan", v).addEventListener("click", toggleSempadan);
  };

  async function toggleSempadan() {
    st.sempadanOn = !st.sempadanOn;
    $("#tool-sempadan")?.classList.toggle("is-active", st.sempadanOn);
    if (st.sempadanOn) {
      try { if (!st.sempadanGeo) st.sempadanGeo = await S.api("/api/analisis/sempadan-sungai?jarak=200"); peta.showSempadan(st.sempadanGeo); S.toast(`Sempadan 200 m: ${S.fmt.num(st.sempadanGeo.metadata.total_luas_sempadan_ha)} ha (ST_Buffer)`); }
      catch (e) { S.toast(e.message, "danger"); st.sempadanOn = false; }
    } else peta.hideSempadan();
  }

  /** Posko terdekat sudah mencapai ambang hunian: sebutkan posko pengalihannya. */
  const alihText = (it) => `Terisi ${S.hunian(it).pct}%, alihkan ke <b>${S.esc(S.fmt.poskoName(it.posko_alternatif.nama_posko))}</b> <span class="num">(${S.fmt.meter(it.posko_alternatif.jarak_meter)}${it.posko_alternatif.menyeberang_sungai ? ", seberang sungai" : ""})</span>`;

  function renderKritis() {
    const k = st.summary?.sensor_tertinggi;
    const el = $("#kritis");
    if (!k) { el.innerHTML = '<div class="empty-note">Belum ada data sensor.</div>'; return; }
    const alih = (st.awas?.items || []).find((x) => x.id_sensor === k.id_sensor && x.posko_alternatif);
    const cm = Number(k.ketinggian_air_cm);
    const col = cm >= 250 ? css("--red") : cm >= 200 ? css("--orange-ink") : cm >= 150 ? css("--yellow-ink") : css("--green-ink");
    const delta = cm >= 250 ? `${cm - 250} cm di atas batas Awas` : cm >= 200 ? `${250 - cm} cm di bawah batas Awas` : cm >= 150 ? `${200 - cm} cm di bawah batas Siaga` : `${150 - cm} cm di bawah batas Waspada`;
    el.innerHTML = `
      <div class="cc-card__title"><span>Sensor paling kritis</span>${chip(k.status)}</div>
      <div>${gaugeSvg(cm)}</div>
      <div>
        <div class="kritis-card__name">${S.esc(S.fmt.sensorName(k.nama_sensor))}</div>
        <div class="kritis-card__value"><strong class="num" style="color:${col}">${S.fmt.num(cm)}</strong><span>cm</span></div>
        <div class="kritis-card__delta" style="color:${col}">${delta}</div>
        <div class="kritis-card__sub">
          <span class="eyebrow">Posko terdekat</span>
          <div class="kritis-card__posko">${S.esc(S.fmt.poskoName(k.nearest_posko_nama || "Belum ada posko"))}</div>
          <div class="text-sm num">${k.nearest_jarak_meter ? S.fmt.meter(k.nearest_jarak_meter) : ""}</div>
          ${alih ? `<div class="kritis-card__alih">${alihText(alih)}</div>` : ""}
        </div>
      </div>`;
  }

  const hujanKosong = (p) => `<div class="empty-note">Prakiraan hujan belum tersedia. ${S.esc((p && p.galat) || "")}</div>`;
  function renderHujan() {
    const p = st.hujan, el = $("#hujan");
    if (!p || !p.tersedia) { el.innerHTML = `<div class="cc-card__title" style="margin:0">Prakiraan hujan 24 jam</div>${hujanKosong(p)}`; return; }
    const d = p.draf_peringatan;
    el.innerHTML = `
      <div class="cc-card__title"><span>Prakiraan hujan 24 jam</span>${chip(p.tingkat)}</div>
      ${S.hujanStrip(p)}
      <div class="hujan-kaki"><span><b>${S.esc(S.hujanPuncak(p))}</b><br>${S.esc(S.hujanSumber(p))}</span>
        ${d && !d.sudah_tayang ? `<button type="button" class="btn btn--primary btn--sm" data-go="peringatan">Tinjau Draf</button>` : ""}</div>`;
  }

  function renderStats() {
    const s = st.summary || {};
    $("#stats").innerHTML = `
      <div class="cc-card"><div class="stat-card__label">Warga mengungsi</div>
        <div class="stat-card__value"><strong class="num">${S.fmt.num(s.total_terevakuasi)}</strong><span>orang</span></div>
        <div class="stat-card__note">${S.fmt.num(s.persen_okupansi, 0)}% dari kapasitas ${S.fmt.num(s.total_kapasitas_posko)} orang</div></div>
      <div class="cc-card"><div class="stat-card__label">Sensor awas / siaga</div>
        <div class="stat-card__value"><strong class="num" style="color:var(--red)">${s.sensor_awas ?? 0} / ${s.sensor_siaga ?? 0}</strong></div>
        <div class="stat-card__note">dari ${s.total_sensor ?? 0} sensor · ${s.sensor_dalam_zona ?? 0} di zona rawan</div></div>`;
  }

  function renderRiverChart() {
    const c = chartBase();
    const utama = sensors().filter((p) => p.jenis_sungai === "UTAMA");
    const pts = S.chainage(st.layers.sungai, utama);
    if (!pts.length) return;
    const colors = pts.map((p) => S.STATUS_COLOR[p.status] || S.STATUS_COLOR.NORMAL);
    const maxKm = Math.ceil(pts[pts.length - 1].km / 2) * 2;
    st.charts.river = new Chart($("#ch-river"), {
      type: "line",
      data: { datasets: [{ data: pts.map((p) => ({ x: +p.km.toFixed(2), y: p.ketinggian_air_cm })), borderColor: "#3D7FB0", borderWidth: 1.6, tension: 0, fill: "origin", backgroundColor: "rgba(61,127,176,.16)", pointStyle: "rectRot", pointRadius: 5, pointHoverRadius: 7, pointBackgroundColor: colors, pointBorderColor: S.theme.current() === "dark" ? "#0F1218" : "#fff", pointBorderWidth: 1.5 }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        layout: { padding: { top: 14, bottom: 58, right: 6 } },
        scales: {
          x: { type: "linear", min: 0, max: maxKm, ticks: { stepSize: 2, callback: (val) => `KM ${val}`, font: { size: 8.5 } }, grid: { display: false }, border: { color: c.grid } },
          y: { min: 0, max: 300, ticks: { stepSize: 100, font: { size: 8.5 } }, grid: { color: c.grid }, border: { display: false } },
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { title: (it) => S.fmt.sensorName(pts[it[0].dataIndex].nama_sensor), label: (it) => `${it.parsed.y} cm · KM ${it.parsed.x.toFixed(1)} · ${pts[it.dataIndex].status}` } },
          ambang: { lines: AMBANG_LINES(false) },
          tiang: { enabled: true, names: pts.map((p) => S.fmt.sensorName(p.nama_sensor)), ink: c.ink, muted: c.muted },
        },
        onClick: (_e, els) => { if (els[0]) { const p = pts[els[0].index]; peta.map.flyTo([p.lat, p.lon], 15, { duration: 0.6 }); } },
      },
      plugins: [thresholdPlugin, dropPlugin],
    });
  }

  /* ---------- P04 Sensor AWAS & posko terdekat ---------- */
  VIEWS.awas = async (v) => {
    setHead("Dasbor", "Sensor Awas & Posko Terdekat", `<button type="button" class="btn btn--soft btn--sm" data-go="dasbor">${S.icon("chevron-left")}<span>Dasbor</span></button>`);
    st.awas = await S.api("/api/analisis/posko-terdekat-awas");
    const items = st.awas.items || [];
    const changed = items.find((x) => x.id_sensor === st.lastChanged);
    v.innerHTML = `
      <div class="grid grid--awas">
        <div class="slot-map" id="slot">${changed ? `<div class="map-toast">${S.icon("check")}<span>Status ${S.esc(S.fmt.sensorName(changed.nama_sensor))} diubah menjadi AWAS</span></div>` : ""}</div>
        <div class="awas-list">
          <div class="cc-card" style="padding:12px 16px"><div class="cc-card__title" style="margin:0">Sensor awas & posko terdekat <span class="text-muted num">${items.length}</span></div></div>
          ${items.length ? items.map((it) => `
            <div class="awas-item" data-awas="${it.id_sensor}" tabindex="0">
              <div class="awas-item__top">${chip("AWAS")}${it.id_sensor === st.lastChanged ? '<span class="chip chip--baru">Baru</span>' : `<span class="num">${S.fmt.num(it.ketinggian_air_cm)} cm</span>`}</div>
              <div class="awas-item__name">${S.esc(S.fmt.sensorName(it.nama_sensor))}</div>
              <div class="awas-item__route">${S.icon("arrow-right")}<span>${S.esc(S.fmt.poskoName(it.nama_posko))}</span><span class="num">${S.fmt.meter(it.jarak_meter)}</span></div>
              ${it.posko_alternatif ? `<div class="awas-item__alih">${alihText(it)}</div>` : ""}
            </div>`).join("") : '<div class="cc-card empty-note">Tidak ada sensor berstatus AWAS saat ini. Ubah status sensor di menu Kelola Data untuk mendemokan Query 3.</div>'}
        </div>
      </div>`;
    mountMap($("#slot", v));
    peta.setData(st.layers);
    const all = [];
    items.forEach((it) => {
      const ll = it.garis_geojson.coordinates.map((c) => [c[1], c[0]]);
      all.push(...ll);
      const alt = it.posko_alternatif;
      if (alt) {
        all.push([alt.lat, alt.lon]);
        peta.drawRoute([[it.sensor_lat, it.sensor_lon], [alt.lat, alt.lon]], { color: "#E87A24", weight: 2, dash: "3 6", label: S.fmt.meter(alt.jarak_meter), labelClass: "map-label--orange" });
        peta.addLabel([alt.lat, alt.lon], S.fmt.poskoName(alt.nama_posko), { direction: "top", offset: [0, -14] });
      }
      peta.drawRoute(ll, { color: "#D92B2B", weight: 2.5, dash: "6 6", label: S.fmt.meter(it.jarak_meter), labelClass: "map-label--red" });
      peta.addLabel([it.posko_lat, it.posko_lon], S.fmt.poskoName(it.nama_posko), { direction: "top", offset: [0, -14] });
    });
    if (items.length) { peta.setActivePosko(items[0].id_posko); peta.fitPoints(all, { padding: [70, 70], maxZoom: 15 }); } else peta.fitStudy([30, 30]);
    v.querySelectorAll("[data-awas]").forEach((el) => el.addEventListener("click", () => {
      const it = items.find((x) => x.id_sensor === Number(el.dataset.awas));
      v.querySelectorAll(".awas-item").forEach((x) => x.classList.toggle("is-active", x === el));
      peta.setActivePosko(it.id_posko);
      const alt = it.posko_alternatif;
      peta.fitPoints([[it.sensor_lat, it.sensor_lon], [it.posko_lat, it.posko_lon], ...(alt ? [[alt.lat, alt.lon]] : [])], { padding: [90, 90], maxZoom: 16 });
    }));
    if (changed) setTimeout(() => { st.lastChanged = null; }, 15000);
  };

  /* ---------- P05 Analisis zona ---------- */
  VIEWS.zona = async (v) => {
    setHead("Dasbor", "Analisis Zona Rawan", `<button type="button" class="btn btn--soft btn--sm" data-go="dasbor">${S.icon("chevron-left")}<span>Dasbor</span></button>`);
    await refreshQ();
    const q1 = st.q1.items || [], q5 = st.q5.items || [];
    v.innerHTML = `
      <div class="grid grid--zona">
        <div class="slot-map" id="slot"></div>
        <div class="cc-card cc-card--scroll" style="max-height:100%">
          <div class="cc-card__title"><span>Sensor di dalam zona rawan</span><span class="text-muted num">${st.q1.total_sensor_dalam_zona} / ${st.q1.total_semua_sensor}</span></div>
          <table class="tbl"><thead><tr><th>Sensor</th><th>Zona</th><th>Status</th></tr></thead><tbody>
            ${q1.map((r) => `<tr data-sensor="${r.id_sensor}"><td>${S.esc(S.fmt.sensorName(r.nama_sensor))}</td><td>${S.esc(S.fmt.title(r.tingkat))}</td><td>${chip(r.status)}</td></tr>`).join("")}
          </tbody></table>
          <p class="text-xs text-muted" style="margin:10px 2px 0">Query 1 · ST_Intersects(sensor.lokasi, zona_rawan.area)</p>
        </div>
        <div class="cc-card">
          <div class="cc-card__title">Luas zona rawan</div>
          <table class="tbl"><thead><tr><th>Koridor</th><th>Tingkat</th><th class="r">Luas</th></tr></thead><tbody>
            ${q5.map((r) => `<tr data-zona="${r.id_zona}"><td>${S.esc(zonaShort(r.nama_zona))}</td><td>${S.esc(S.fmt.title(r.tingkat))}</td><td class="r num">${S.fmt.ha(r.luas_ha)}</td></tr>`).join("")}
          </tbody><tfoot><tr><td colspan="2">Total</td><td class="r num num-total">${S.fmt.ha(st.q5.total_luas_ha)}</td></tr></tfoot></table>
          <p class="text-xs text-muted" style="margin:10px 2px 0">Query 5 · ST_Area(area) / 10 000 · total dapat beririsan bila zona tumpang tindih</p>
        </div>
      </div>`;
    mountMap($("#slot", v));
    peta.setData(st.layers);
    peta.fitStudy([20, 20]);
    v.querySelectorAll("[data-sensor]").forEach((tr) => tr.addEventListener("click", () => {
      const p = peta.sensorById(Number(tr.dataset.sensor));
      if (!p) return;
      peta.map.flyTo([p.lat, p.lon], 15, { duration: 0.5 });
      setTimeout(() => onSensorClick(p, peta.sensorMarkers.get(p.id_sensor)), 550);
    }));
    v.querySelectorAll("[data-zona]").forEach((tr) => tr.addEventListener("click", () => {
      const id = Number(tr.dataset.zona);
      peta.highlightZona(id);
      const lyr = peta.zonaLayers.get(id);
      if (lyr) peta.map.flyToBounds(lyr.getBounds(), { padding: [20, 20], duration: 0.5 });
    }));
  };

  /* ---------- P07–P09 Kelola data ---------- */
  VIEWS.kelola = async (v) => {
    const label = { sensor: "Sensor", posko: "Posko", zona: "Zona" }[st.tab];
    setHead("Kelola data", "Sensor, Posko, & Zona", `
      ${st.tab === "sensor" ? `<button type="button" class="btn btn--soft btn--sm" data-act="reset-demo">${S.icon("reset")}<span>Reset demo</span></button>` : ""}
      <button type="button" class="btn btn--primary btn--sm" data-go="tambah-${st.tab}"><span>Tambah ${label}</span>${S.icon("plus")}</button>`);
    if (st.tab === "zona" && !st.q1) await refreshQ();
    v.innerHTML = `
      <div class="grid grid--kelola">
        <div class="cc-card kelola-card">
          <div class="seg" role="tablist">
            ${["zona", "posko", "sensor"].map((t) => `<button type="button" role="tab" class="seg__btn ${st.tab === t ? "is-active" : ""}" data-tab="${t}">${S.fmt.title(t)}</button>`).join("")}
          </div>
          <div class="kelola-search input-wrap">${S.icon("search")}<input class="input" id="search" placeholder="${st.tab === "zona" ? "Cari nama zona atau koridor" : st.tab === "posko" ? "Cari nama posko atau kecamatan" : "Cari nama sensor"}" value="${S.esc(st.search)}" aria-label="Cari"></div>
          <div id="kelola-body" class="kelola-list"></div>
        </div>
        <div class="slot-map" id="slot"></div>
      </div>`;
    mountMap($("#slot", v));
    peta.setData(st.layers);
    peta.fitStudy([24, 24]);
    renderKelolaList();
    $("#search", v).addEventListener("input", S.debounce((e) => { st.search = e.target.value; renderKelolaList(); }, 150));
    v.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { st.tab = b.dataset.tab; st.search = ""; st.editing = null; st.openZona = null; navigate("kelola", { replace: true }); }));
    if (st.editing) {
      const [kind, id] = st.editing.split(":");
      const p = kind === "sensor" ? peta.sensorById(Number(id)) : peta.poskoById(Number(id));
      if (p) peta.map.flyTo([p.lat, p.lon], 15, { duration: 0.5 });
      setTimeout(() => $(".editor")?.scrollIntoView({ block: "center", behavior: "smooth" }), 100);
    }
  };

  function renderKelolaList() {
    const box = $("#kelola-body");
    if (!box) return;
    const q = st.search.trim().toLowerCase();
    if (st.tab === "sensor") {
      const list = sensors().slice().sort((a, b) => a.id_sensor - b.id_sensor).filter((p) => !q || p.nama_sensor.toLowerCase().includes(q));
      box.innerHTML = list.map((p) => st.editing === `sensor:${p.id_sensor}` ? sensorEditor(p) : `
        <div class="row-sensor" data-row-sensor="${p.id_sensor}">
          <span class="row-sensor__code">${code("S", p.id_sensor)}</span>
          <span class="row-sensor__name" title="${S.esc(p.nama_sensor)}">${S.esc(S.fmt.sensorName(p.nama_sensor))}</span>
          <span class="row-sensor__cm num">${S.fmt.num(p.ketinggian_air_cm)} cm</span>
          <span>${chip(p.status)}</span>
          <button type="button" class="row-edit-btn" data-edit="sensor:${p.id_sensor}" aria-label="Ubah ${S.esc(p.nama_sensor)}">${S.icon("pencil")}</button>
        </div>`).join("") || '<div class="empty-note">Tidak ada sensor yang cocok.</div>';
    } else if (st.tab === "posko") {
      const all = poskos();
      const list = all.slice().sort((a, b) => a.id_posko - b.id_posko).filter((p) => !q || p.nama_posko.toLowerCase().includes(q));
      const tot = all.reduce((a, p) => [a[0] + p.terisi, a[1] + p.kapasitas], [0, 0]);
      box.innerHTML = `
        <div class="kelola-meta"><b>${all.length} posko aktif</b><span class="text-muted num">${S.fmt.num(tot[0])} / ${S.fmt.num(tot[1])} orang terisi</span></div>
        <div class="list-head list-head--posko"><span>Posko</span><span>Kapasitas</span><span>Status</span><span></span></div>
        ${list.map((p) => {
          if (st.editing === `posko:${p.id_posko}`) return poskoEditor(p);
          const ps = poskoStatus(p), pct = Math.min(100, (p.terisi / Math.max(1, p.kapasitas)) * 100), kec = kecamatan(p.nama_posko);
          return `<div class="row-posko" data-row-posko="${p.id_posko}">
            <div><div class="row-posko__name">${S.esc(S.fmt.poskoName(p.nama_posko))}</div><div class="row-posko__sub">${code("P", p.id_posko)}${kec ? ` · ${S.esc(kec)}` : ""}</div></div>
            <div><div class="bar"><span style="width:${pct}%;background:${ps.color}"></span></div><div class="row-posko__cap num">${S.fmt.num(p.terisi)} / ${S.fmt.num(p.kapasitas)} orang</div></div>
            <div><span class="chip chip--plain ${ps.cls}">${ps.label}</span></div>
            <button type="button" class="row-edit-btn" data-edit="posko:${p.id_posko}" aria-label="Ubah ${S.esc(p.nama_posko)}">${S.icon("pencil")}</button>
          </div>`;
        }).join("") || '<div class="empty-note">Tidak ada posko yang cocok.</div>'}`;
    } else {
      const all = zonas();
      const list = all.filter((z) => !q || z.nama_zona.toLowerCase().includes(q));
      const total = all.reduce((a, z) => a + Number(z.luas_ha || 0), 0);
      const cnt = {};
      (st.q1?.items || []).forEach((r) => { cnt[r.id_zona] = (cnt[r.id_zona] || 0) + 1; });
      box.innerHTML = `
        <div class="kelola-meta"><b>${all.length} zona rawan</b><span class="text-muted num">Total ${S.fmt.ha(total)}</span></div>
        ${list.map((z) => `
          <div class="row-zona ${st.openZona === z.id_zona ? "is-open" : ""}">
            <div class="row-zona__main" data-zona-toggle="${z.id_zona}" tabindex="0">
              <span class="row-zona__bar" style="background:${S.esc(z.warna_hex || S.TINGKAT_COLOR[z.tingkat])}"></span>
              <span style="min-width:0"><div class="row-zona__name">${S.esc(zonaShort(z.nama_zona))}</div><div class="row-zona__sub">${S.esc(z.nama_zona.replace(/\s*—\s*/, ": "))}</div></span>
              ${chip(z.tingkat)}
              <span class="row-zona__ha num">${S.fmt.ha(z.luas_ha)}</span>
              <span class="row-zona__chev">${S.icon("chevron-right")}</span>
            </div>
            ${st.openZona === z.id_zona ? `
              <div class="row-zona__detail">
                <div class="row-zona__stats">
                  <div><div class="field-label">Luas</div><b class="num">${S.fmt.ha(z.luas_ha)}</b></div>
                  <div><div class="field-label">Sensor di zona</div><b class="num">${cnt[z.id_zona] || 0}</b></div>
                  <div><div class="field-label">Opasitas</div><b class="num">${S.fmt.num(z.opasitas, 2)}</b></div>
                </div>
                <div class="editor__actions" style="margin-top:0">
                  <button type="button" class="btn btn--ghost btn--sm" data-ubah-zona="${z.id_zona}">${S.icon("polygon")}<span>Ubah Batas di Peta</span></button>
                  <span class="spacer"></span>
                  <button type="button" class="btn btn--danger btn--sm" data-hapus-zona="${z.id_zona}">Hapus Zona</button>
                </div>
              </div>` : ""}
          </div>`).join("") || '<div class="empty-note">Tidak ada zona yang cocok.</div>'}`;
    }
    S.hydrateIcons(box);
  }

  function sensorEditor(p) {
    return `
      <div class="editor" data-editor="sensor" data-id="${p.id_sensor}">
        <div class="editor__head"><span class="row-sensor__code">${code("S", p.id_sensor)}</span><span>${S.esc(S.fmt.sensorName(p.nama_sensor))}</span><button type="button" class="row-edit-btn" data-act="tutup-editor" aria-label="Tutup">${S.icon("chevron-down")}</button></div>
        <div class="editor__grid">
          <div><div class="field-label">Status</div>
            <div class="seg seg--status" data-field="status">${S.STATUS.map((s) => `<button type="button" class="seg__btn ${p.status === s ? "is-active" : ""}" data-v="${s}">${s}</button>`).join("")}</div></div>
          <div><label class="field-label" for="ed-cm">Tinggi air (cm)</label><input class="input" id="ed-cm" type="number" min="0" max="1000" value="${p.ketinggian_air_cm}"></div>
        </div>
        <div class="editor__actions">
          <button type="button" class="link-btn" data-act="pindah-sensor">${S.icon("move")}<span>Pindahkan titik</span></button>
          <button type="button" class="link-btn link-btn--danger" data-act="hapus-sensor">${S.icon("trash")}<span>Hapus</span></button>
          <span class="spacer"></span>
          <button type="button" class="btn btn--soft btn--sm" data-act="tutup-editor" style="background:var(--surface)">Batal</button>
          <button type="button" class="btn btn--primary btn--sm" data-act="simpan-sensor"><span>Simpan</span>${S.icon("check")}</button>
        </div>
      </div>`;
  }
  function poskoEditor(p) {
    return `
      <div class="editor" data-editor="posko" data-id="${p.id_posko}">
        <div class="editor__head" style="grid-template-columns:1fr 28px"><span>${S.esc(p.nama_posko)}</span><button type="button" class="row-edit-btn" data-act="tutup-editor" aria-label="Tutup">${S.icon("chevron-down")}</button></div>
        <div class="editor__grid editor__grid--3">
          <div><label class="field-label" for="ed-nama">Nama posko</label><input class="input" id="ed-nama" value="${S.esc(p.nama_posko)}" maxlength="120"></div>
          <div><label class="field-label" for="ed-kap">Kapasitas</label><input class="input" id="ed-kap" type="number" min="1" max="10000" value="${p.kapasitas}"></div>
          <div><label class="field-label" for="ed-isi">Terisi</label><input class="input" id="ed-isi" type="number" min="0" max="10000" value="${p.terisi}"></div>
        </div>
        <div class="editor__actions">
          <button type="button" class="link-btn" data-act="pindah-posko">${S.icon("move")}<span>Pindahkan titik</span></button>
          <button type="button" class="link-btn link-btn--danger" data-act="hapus-posko">${S.icon("trash")}<span>Hapus</span></button>
          <span class="spacer"></span>
          <button type="button" class="btn btn--soft btn--sm" data-act="tutup-editor" style="background:var(--surface)">Batal</button>
          <button type="button" class="btn btn--primary btn--sm" data-act="simpan-posko"><span>Simpan</span>${S.icon("check")}</button>
        </div>
      </div>`;
  }

  const DEFAULT_CM = { NORMAL: 115, WASPADA: 170, SIAGA: 220, AWAS: 270 };
  const bandOf = (cm) => (cm >= 250 ? "AWAS" : cm >= 200 ? "SIAGA" : cm >= 150 ? "WASPADA" : "NORMAL");

  async function afterDataChange({ q = false } = {}) {
    await refreshCore();
    if (q || st.q1) await refreshQ();
  }

  /* Delegasi klik di area tampilan & header */
  document.addEventListener("click", async (e) => {
    if ($("#app").hidden) return;
    const go = e.target.closest("[data-go]");
    if (go) { st.editing = null; navigate(go.dataset.go); return; }

    const edit = e.target.closest("[data-edit]");
    if (edit) { st.editing = edit.dataset.edit; renderKelolaList(); const [k, id] = st.editing.split(":"); const p = k === "sensor" ? peta.sensorById(+id) : peta.poskoById(+id); if (p) peta.map.flyTo([p.lat, p.lon], 15, { duration: 0.5 }); return; }

    const rowS = e.target.closest("[data-row-sensor]");
    if (rowS) { const p = peta.sensorById(+rowS.dataset.rowSensor); if (p) { peta.map.flyTo([p.lat, p.lon], 15, { duration: 0.5 }); setTimeout(() => onSensorClick(p, peta.sensorMarkers.get(p.id_sensor)), 550); } return; }
    const rowP = e.target.closest("[data-row-posko]");
    if (rowP) { const p = peta.poskoById(+rowP.dataset.rowPosko); if (p) { peta.map.flyTo([p.lat, p.lon], 15, { duration: 0.5 }); peta.setActivePosko(p.id_posko); } return; }

    const zt = e.target.closest("[data-zona-toggle]");
    if (zt) {
      const id = +zt.dataset.zonaToggle;
      st.openZona = st.openZona === id ? null : id;
      renderKelolaList();
      peta.highlightZona(st.openZona);
      const lyr = peta.zonaLayers.get(id);
      if (lyr && st.openZona) peta.map.flyToBounds(lyr.getBounds(), { padding: [24, 24], duration: 0.5 });
      return;
    }
    const uz = e.target.closest("[data-ubah-zona]");
    if (uz) { navigate("ubah-zona", { arg: +uz.dataset.ubahZona }); return; }
    const hz = e.target.closest("[data-hapus-zona]");
    if (hz) {
      const z = zonas().find((x) => x.id_zona === +hz.dataset.hapusZona);
      const ok = await S.confirm({ icon: "trash", title: `Hapus zona ${zonaShort(z.nama_zona)}?`, text: "Zona ini hilang dari peta warga.", ok: "Hapus" });
      if (!ok) return;
      try { await S.api(`/api/admin/zona-rawan/${z.id_zona}`, { method: "DELETE", auth: true }); S.toast("Zona dihapus.", "success"); st.openZona = null; await afterDataChange({ q: true }); navigate("kelola", { replace: true }); }
      catch (ex) { S.toast(ex.message, "danger"); }
      return;
    }

    const seg = e.target.closest('.seg[data-field="status"] .seg__btn');
    if (seg) {
      const box = seg.closest(".seg");
      box.querySelectorAll(".seg__btn").forEach((b) => b.classList.toggle("is-active", b === seg));
      const cmInput = $("#ed-cm") || $("#f-cm");
      if (cmInput && bandOf(Number(cmInput.value)) !== seg.dataset.v) { cmInput.value = DEFAULT_CM[seg.dataset.v]; S.toast(`Tinggi air disesuaikan ke ${DEFAULT_CM[seg.dataset.v]} cm agar sesuai status ${seg.dataset.v}.`, "info", 2600); }
      return;
    }

    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    const act = actEl.dataset.act;
    const ed = actEl.closest("[data-editor]");
    const id = ed ? Number(ed.dataset.id) : null;

    if (act === "tutup-editor") { st.editing = null; stopPick(); renderKelolaList(); }
    else if (act === "simpan-sensor") {
      const status = ed.querySelector(".seg__btn.is-active")?.dataset.v;
      const cm = Number($("#ed-cm").value);
      if (!Number.isFinite(cm) || cm < 0 || cm > 1000) { S.toast("Tinggi air harus 0 sampai 1.000 cm.", "danger"); return; }
      const before = peta.sensorById(id);
      const done = btnBusy(actEl, "Menyimpan…");
      try {
        await S.api(`/api/sensor/${id}/status`, { method: "PATCH", auth: true, body: { status, ketinggian_air_cm: cm } });
        await afterDataChange();
        st.editing = null;
        if (status === "AWAS" && before && before.status !== "AWAS") { st.lastChanged = id; navigate("awas"); }
        else { S.toast("Sensor diperbarui.", "success"); renderKelolaList(); }
      } catch (ex) { S.toast(ex.message, "danger"); done(); }
    }
    else if (act === "simpan-posko") {
      const body = { nama_posko: $("#ed-nama").value.trim(), kapasitas: Number($("#ed-kap").value), terisi: Number($("#ed-isi").value) };
      if (body.nama_posko.length < 2) { S.toast("Nama posko minimal 2 huruf.", "danger"); return; }
      if (!(body.kapasitas > 0)) { S.toast("Kapasitas harus lebih dari 0.", "danger"); return; }
      if (body.terisi < 0) { S.toast("Jumlah terisi tidak boleh negatif.", "danger"); return; }
      if (body.terisi > body.kapasitas) { S.toast("Jumlah terisi melebihi kapasitas.", "danger"); return; }
      const done = btnBusy(actEl, "Menyimpan…");
      try { await S.api(`/api/admin/posko/${id}`, { method: "PUT", auth: true, body }); await afterDataChange(); st.editing = null; S.toast("Posko diperbarui.", "success"); renderKelolaList(); }
      catch (ex) { S.toast(ex.message, "danger"); done(); }
    }
    else if (act === "hapus-sensor" || act === "hapus-posko") {
      const kind = act === "hapus-sensor" ? "sensor" : "posko";
      const p = kind === "sensor" ? peta.sensorById(id) : peta.poskoById(id);
      const ok = await S.confirm({ icon: "trash", title: `Hapus ${kind} ${kind === "sensor" ? S.fmt.sensorName(p.nama_sensor) : S.fmt.poskoName(p.nama_posko)}?`, text: kind === "sensor" ? "Riwayat tinggi air sensor ini ikut terhapus." : "Posko ini hilang dari peta warga.", ok: "Hapus" });
      if (!ok) return;
      try { await S.api(`/api/admin/${kind}/${id}`, { method: "DELETE", auth: true }); st.editing = null; await afterDataChange(); S.toast(`${S.fmt.title(kind)} dihapus.`, "success"); renderKelolaList(); }
      catch (ex) { S.toast(ex.message, "danger"); }
    }
    else if (act === "pindah-sensor" || act === "pindah-posko") {
      const kind = act === "pindah-sensor" ? "sensor" : "posko";
      S.toast("Klik peta untuk posisi baru.", "info", 2600);
      startPick(async (ll) => {
        stopPick();
        try {
          await S.api(`/api/admin/${kind}/${id}`, { method: "PUT", auth: true, body: { lat: +ll.lat.toFixed(6), lon: +ll.lng.toFixed(6) } });
          await afterDataChange(); S.toast("Titik dipindahkan.", "success"); renderKelolaList();
        } catch (ex) { S.toast(ex.message, "danger"); }
      }, "Klik peta untuk posisi baru");
    }
    else if (act === "reset-demo") {
      const ok = await S.confirm({ icon: "reset", tone: "accent", title: "Kembalikan data demo?", text: "Status dan tinggi air semua sensor bawaan kembali ke kondisi awal.", ok: "Reset" });
      if (!ok) return;
      try { await S.api("/api/sensor/reset-demo", { method: "POST", auth: true }); await afterDataChange(); S.toast("Data sensor dikembalikan ke kondisi awal.", "success"); renderKelolaList(); }
      catch (ex) { S.toast(ex.message, "danger"); }
    }
  });

  /* Mode pilih titik di peta */
  function startPick(fn, hint) {
    st.pick = fn;
    mapEl.style.cursor = "crosshair";
    const slot = mapEl.parentElement;
    if (slot && hint && !slot.querySelector(".map-hint--pick")) slot.insertAdjacentHTML("beforeend", `<div class="map-hint map-hint--pick" style="left:12px">${S.esc(hint)}</div>`);
  }
  function stopPick() {
    st.pick = null;
    mapEl.style.cursor = "";
    document.querySelectorAll(".map-hint--pick").forEach((x) => x.remove());
  }

  /* ---------- P10 Tambah / ubah zona (Geoman) ---------- */
  VIEWS["tambah-zona"] = (v) => zonaForm(v, null);
  VIEWS["ubah-zona"] = (v, id) => zonaForm(v, zonas().find((z) => z.id_zona === id));

  function zonaForm(v, zona) {
    const editMode = Boolean(zona);
    setHead("Kelola data", editMode ? "Ubah Batas Zona" : "Tambah Zona Rawan", `<button type="button" class="btn btn--soft btn--sm" data-act="batal-form">Batal</button>`);
    st.form = { tingkat: zona ? zona.tingkat : "SEDANG", opasitas: zona ? Number(zona.opasitas) : 0.35, nama: zona ? zona.nama_zona : "" };
    v.innerHTML = `
      <div class="grid grid--form">
        <div class="slot-map" id="slot">
          <div class="map-tools">
            <button type="button" class="icon-btn is-active" id="draw-start" title="Gambar ulang" aria-label="Mulai menggambar">${S.icon("polygon")}</button>
            <button type="button" class="icon-btn" id="draw-clear" title="Hapus gambar" aria-label="Hapus gambar">${S.icon("x")}</button>
          </div>
          <div class="map-hint" id="draw-hint">${editMode ? "Geser titik untuk mengubah batas" : "Klik peta untuk menandai batas area"}</div>
        </div>
        <form class="cc-card form-card" id="zona-form" novalidate>
          <div class="cc-card__title" style="margin:0">${editMode ? "Zona rawan" : "Zona rawan baru"}</div>
          <div><label class="field-label" for="f-nama">Nama zona</label><input class="input" id="f-nama" maxlength="150" value="${S.esc(st.form.nama)}" placeholder="mis. Joyotakan, Kali Wingko" required></div>
          <div><div class="field-label">Tingkat bahaya</div>
            <div class="tingkat-grid">${S.TINGKAT.map((t) => `<button type="button" class="tingkat-opt ${st.form.tingkat === t ? "is-active" : ""}" data-tingkat="${t}"><span class="tingkat-opt__dot" style="background:${S.TINGKAT_COLOR[t]}"></span>${t}</button>`).join("")}</div></div>
          <div><div class="range-head" style="margin-bottom:4px"><label class="field-label" for="f-opa" style="margin:0">Transparansi</label><span class="range-value num" id="f-opa-val" style="font-size:12px">${Math.round(st.form.opasitas * 100)}%</span></div>
            <input type="range" class="range" id="f-opa" min="5" max="95" step="1" value="${Math.round(st.form.opasitas * 100)}">
            <div class="range-ticks"><span>5%</span><span>25%</span><span>50%</span><span>75%</span><span>95%</span></div></div>
          <div class="area-box"><div><div class="field-label">Luas area</div><b class="num" id="f-luas">0 ha</b></div><div><div class="field-label">Titik batas</div><b class="num" id="f-titik">0</b></div></div>
          <button type="submit" class="btn btn--primary btn--block" id="f-simpan" disabled><span>Simpan Zona</span>${S.icon("check")}</button>
          <p class="text-xs text-muted" style="margin:0">Luas final dihitung PostGIS (ST_Area) setelah disimpan.</p>
        </form>
      </div>`;
    mountMap($("#slot", v));
    peta.setData(st.layers);
    S.setRangeFill($("#f-opa"));

    const style = () => ({ color: S.TINGKAT_COLOR[st.form.tingkat], weight: 2, fillColor: S.TINGKAT_COLOR[st.form.tingkat], fillOpacity: st.form.opasitas, dashArray: null });
    const ring = () => {
      const lyr = st.draw?.layer;
      if (!lyr) return st.draw?.working ? st.draw.working.getLatLngs().map((p) => [p.lat, p.lng]) : [];
      const lls = lyr.getLatLngs()[0] || [];
      return lls.map((p) => [p.lat, p.lng]);
    };
    const updateStats = () => {
      const r = ring();
      $("#f-titik").textContent = r.length;
      $("#f-luas").textContent = S.fmt.ha(S.polygonArea(r) / 10000);
      $("#f-simpan").disabled = !(st.draw?.layer && r.length >= 3 && $("#f-nama").value.trim().length >= 2);
    };
    st.draw = { layer: null, working: null, update: updateStats };

    const map = peta.map;
    map.pm.setGlobalOptions({ snappable: false, allowSelfIntersection: false, templineStyle: { color: "#E87A24", weight: 2 }, hintlineStyle: { color: "#E87A24", dashArray: [5, 5], weight: 2 }, pathOptions: style() });
    const onDrawStart = (e) => { st.draw.working = e.workingLayer; e.workingLayer.on("pm:vertexadded", updateStats); };
    const onCreate = (e) => {
      st.draw.layer = e.layer; e.layer.setStyle(style());
      e.layer.pm.enable({ allowSelfIntersection: false });
      e.layer.on("pm:edit pm:markerdragend pm:vertexremoved pm:vertexadded", updateStats);
      $("#draw-hint").textContent = "Geser titik untuk merapikan batas";
      updateStats();
    };
    map.on("pm:drawstart", onDrawStart);
    map.on("pm:create", onCreate);
    st.draw.cleanup = () => { map.off("pm:drawstart", onDrawStart); map.off("pm:create", onCreate); };

    const begin = () => {
      if (st.draw.layer) { st.draw.layer.pm.disable(); map.removeLayer(st.draw.layer); st.draw.layer = null; }
      map.pm.enableDraw("Polygon", { pathOptions: style() });
      $("#draw-hint").textContent = "Klik peta untuk menandai batas area · klik titik pertama untuk menutup";
      updateStats();
    };

    if (editMode) {
      const f = st.layers.zona.features.find((x) => x.properties.id_zona === zona.id_zona);
      const geom = f.geometry.type === "MultiPolygon" ? { type: "Polygon", coordinates: f.geometry.coordinates.reduce((a, b) => (b[0].length > a[0].length ? b : a)) } : f.geometry;
      const outer = geom.coordinates[0].slice(0, -1).map((c) => [c[1], c[0]]);
      const zl = peta.zonaLayers.get(zona.id_zona);
      if (zl) peta.groups.zona.removeLayer(zl);
      const lyr = L.polygon(outer, style()).addTo(map);
      onCreate({ layer: lyr });
      map.fitBounds(lyr.getBounds(), { padding: [40, 40] });
      if (outer.length > 150) S.toast(`Zona ini punya ${outer.length} titik batas; geser seperlunya atau gambar ulang dengan tombol poligon.`, "info", 5000);
    } else {
      peta.fitStudy([30, 30]);
      begin();
    }

    $("#draw-start").addEventListener("click", begin);
    $("#draw-clear").addEventListener("click", () => {
      map.pm.disableDraw();
      if (st.draw.layer) { st.draw.layer.pm.disable(); map.removeLayer(st.draw.layer); st.draw.layer = null; }
      st.draw.working = null; $("#draw-hint").textContent = "Gambar dihapus · tekan tombol poligon untuk mulai lagi"; updateStats();
    });
    $("#f-nama").addEventListener("input", updateStats);
    v.querySelectorAll("[data-tingkat]").forEach((b) => b.addEventListener("click", () => {
      st.form.tingkat = b.dataset.tingkat;
      v.querySelectorAll("[data-tingkat]").forEach((x) => x.classList.toggle("is-active", x === b));
      if (st.draw.layer) st.draw.layer.setStyle(style());
      map.pm.setGlobalOptions({ pathOptions: style() });
    }));
    $("#f-opa").addEventListener("input", (e) => {
      st.form.opasitas = Number(e.target.value) / 100; S.setRangeFill(e.target);
      $("#f-opa-val").textContent = `${e.target.value}%`;
      if (st.draw.layer) st.draw.layer.setStyle(style());
    });
    $("#zona-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const nama = $("#f-nama").value.trim();
      if (nama.length < 2) { S.toast("Nama zona minimal 2 huruf.", "danger"); return; }
      if (!st.draw.layer) { S.toast("Gambar poligon zona dulu di peta.", "danger"); return; }
      const geometry = st.draw.layer.toGeoJSON().geometry;
      const body = { nama_zona: nama, tingkat: st.form.tingkat, warna_hex: S.TINGKAT_COLOR[st.form.tingkat], opasitas: Math.min(0.95, Math.max(0.05, st.form.opasitas)), geometry };
      const done = btnBusy($("#f-simpan"), "Menyimpan…");
      try {
        const r = editMode
          ? await S.api(`/api/admin/zona-rawan/${zona.id_zona}`, { method: "PUT", auth: true, body })
          : await S.api("/api/admin/zona-rawan", { method: "POST", auth: true, body });
        S.toast(`Zona ${editMode ? "diperbarui" : "tersimpan"}${r && r.luas_ha !== undefined ? ` · ${S.fmt.ha(r.luas_ha)}` : ""}.`, "success");
        await afterDataChange({ q: true });
        st.tab = "zona"; st.openZona = editMode ? zona.id_zona : (r && r.id_zona) || null;
        navigate("kelola");
      } catch (ex) { S.toast(ex.message, "danger"); done(); }
    });
  }

  function stopDraw() {
    if (!st.draw || !peta) { st.draw = null; return; }
    const map = peta.map;
    try { map.pm.disableDraw(); } catch (_) {}
    if (st.draw.layer) { try { st.draw.layer.pm.disable(); } catch (_) {} map.removeLayer(st.draw.layer); }
    if (st.draw.marker) map.removeLayer(st.draw.marker);
    if (st.draw.cleanup) st.draw.cleanup();
    st.draw = null;
    if (st.layers) peta.renderZona();
  }

  /* ---------- Tambah posko / sensor ---------- */
  VIEWS["tambah-posko"] = (v) => pointForm(v, "posko");
  VIEWS["tambah-sensor"] = (v) => pointForm(v, "sensor");

  function pointForm(v, kind) {
    const isPosko = kind === "posko";
    setHead("Kelola data", isPosko ? "Tambah Posko Evakuasi" : "Tambah Sensor Air", `<button type="button" class="btn btn--soft btn--sm" data-act="batal-form">Batal</button>`);
    v.innerHTML = `
      <div class="grid grid--form">
        <div class="slot-map" id="slot"><div class="map-hint" style="left:12px" id="pt-hint">Klik peta untuk menaruh ${isPosko ? "posko" : "sensor"}</div></div>
        <form class="cc-card form-card" id="pt-form" novalidate>
          <div class="cc-card__title" style="margin:0">${isPosko ? "Posko baru" : "Sensor baru"}</div>
          <div><label class="field-label" for="f-nama">${isPosko ? "Nama posko" : "Nama sensor"}</label><input class="input" id="f-nama" maxlength="120" placeholder="${isPosko ? "mis. Posko Balai Kel. Sewu" : "mis. Sensor Pintu Air Demangan"}" required></div>
          ${isPosko ? `
            <div class="form-grid-2">
              <div><label class="field-label" for="f-kap">Kapasitas</label><input class="input" id="f-kap" type="number" min="1" max="10000" value="150"></div>
              <div><label class="field-label" for="f-isi">Terisi</label><input class="input" id="f-isi" type="number" min="0" max="10000" value="0"></div>
            </div>` : `
            <div><div class="field-label">Status</div><div class="seg seg--status" data-field="status">${S.STATUS.map((s) => `<button type="button" class="seg__btn ${s === "NORMAL" ? "is-active" : ""}" data-v="${s}">${s}</button>`).join("")}</div></div>
            <div><label class="field-label" for="f-cm">Tinggi air (cm)</label><input class="input" id="f-cm" type="number" min="0" max="1000" value="115"></div>`}
          <div><div class="field-label">Koordinat</div><div class="coord-box num" id="f-coord">Belum dipilih</div></div>
          <button type="submit" class="btn btn--primary btn--block" id="f-simpan" disabled><span>Simpan ${isPosko ? "Posko" : "Sensor"}</span>${S.icon("check")}</button>
        </form>
      </div>`;
    mountMap($("#slot", v));
    peta.setData(st.layers);
    peta.fitStudy([30, 30]);
    st.draw = { marker: null };
    const setPoint = (ll) => {
      if (st.draw.marker) st.draw.marker.setLatLng(ll);
      else {
        st.draw.marker = L.marker(ll, { draggable: true, icon: isPosko ? S.poskoIcon({ sisa_kapasitas: 1 }, true) : S.sensorIcon($(".seg__btn.is-active", v)?.dataset.v || "NORMAL", true), zIndexOffset: 2000 }).addTo(peta.map);
        st.draw.marker.on("dragend", () => setPoint(st.draw.marker.getLatLng()));
      }
      st.draw.ll = ll;
      $("#f-coord").textContent = S.fmt.coord(ll.lat, ll.lng);
      $("#pt-hint").textContent = "Seret penanda untuk merapikan posisi";
      $("#f-simpan").disabled = false;
    };
    startPick((ll) => setPoint(ll));
    $("#pt-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const nama = $("#f-nama").value.trim();
      if (nama.length < 2) { S.toast("Nama minimal 2 huruf.", "danger"); return; }
      if (!st.draw.ll) { S.toast("Klik peta untuk menaruh titik.", "danger"); return; }
      const lat = +st.draw.ll.lat.toFixed(6), lon = +st.draw.ll.lng.toFixed(6);
      let body;
      if (isPosko) {
        body = { nama_posko: nama, kapasitas: Number($("#f-kap").value), terisi: Number($("#f-isi").value), lat, lon };
        if (!(body.kapasitas > 0) || body.terisi < 0 || body.terisi > body.kapasitas) { S.toast("Periksa kapasitas dan jumlah terisi.", "danger"); return; }
      } else {
        body = { nama_sensor: nama, status: $(".seg__btn.is-active", v).dataset.v, ketinggian_air_cm: Number($("#f-cm").value), lat, lon };
      }
      const done = btnBusy($("#f-simpan"), "Menyimpan…");
      try {
        await S.api(`/api/admin/${kind}`, { method: "POST", auth: true, body });
        S.toast(`${isPosko ? "Posko" : "Sensor"} tersimpan.`, "success");
        await afterDataChange();
        st.tab = kind;
        navigate("kelola");
      } catch (ex) { S.toast(ex.message, "danger"); done(); }
    });
  }
  document.addEventListener("click", (e) => { if (e.target.closest('[data-act="batal-form"]')) { st.editing = null; navigate("kelola"); } });

  /* ---------- P12 Statistik ---------- */
  VIEWS.statistik = async (v) => {
    setHead("Statistik", "Tinggi Air & Pengungsian");
    const tren = await S.api("/api/statistik/sensor-tren");
    const evak = await S.api("/api/statistik/evakuasi-posko");
    const top = (tren.sensors || []).slice(0, 3);
    const trends = await Promise.all(top.map((s) => S.api(`/api/statistik/sensor-tren?id_sensor=${s.id_sensor}`).then((r) => ({ s, riwayat: r.riwayat || [] }))));
    const COLORS = ["#D92B2B", "#E0604F", "#E87A24"];
    const occ = (evak.items || []).slice().sort((a, b) => b.persen_terisi - a.persen_terisi);
    v.innerHTML = `
      <div class="grid grid--stat">
        <div class="cc-card chart-card chart-card--wide"><div class="cc-card__title">Tinggi air ${tren.sensors.length} sensor (cm)</div><div class="chart-box"><canvas id="ch-bar"></canvas></div></div>
        <div class="cc-card chart-card"><div class="cc-card__title">Tren 6 jam terakhir</div>
          <div class="legend-inline">${trends.map((t, i) => `<span><i style="background:${COLORS[i]}"></i>${S.esc(S.fmt.sensorName(t.s.nama_sensor))}</span>`).join("")}</div>
          <div class="chart-box"><canvas id="ch-tren"></canvas></div></div>
        <div class="cc-card" style="display:flex;flex-direction:column;min-height:0"><div class="cc-card__title"><span>Keterisian posko</span><span class="num" style="text-transform:none;letter-spacing:0">${S.fmt.num(evak.total_terevakuasi)} / ${S.fmt.num(evak.total_kapasitas)} orang</span></div>
          <div class="occ-list">${occ.map((p) => `<div class="occ-row"><span class="occ-row__name" title="${S.esc(p.nama_posko)}">${S.esc(S.fmt.poskoName(p.nama_posko))}</span><div class="bar"><span style="width:${Math.min(100, p.persen_terisi)}%;background:${poskoStatus(p).color}"></span></div><span class="occ-row__pct num">${Math.round(p.persen_terisi)}%</span></div>`).join("")}</div></div>
      </div>`;
    const c = chartBase();
    const ss = tren.sensors;
    st.charts.bar = new Chart($("#ch-bar"), {
      type: "bar",
      data: { labels: ss.map((s) => S.fmt.sensorName(s.nama_sensor)), datasets: [{ data: ss.map((s) => s.ketinggian_air_cm), backgroundColor: ss.map((s) => S.STATUS_COLOR[s.status]), borderRadius: 3, barPercentage: 0.92, categoryPercentage: 0.94 }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        scales: { x: { ticks: { maxRotation: 50, minRotation: 50, autoSkip: false, font: { size: 8.5 } }, grid: { display: false } }, y: { min: 0, max: 300, ticks: { stepSize: 100 }, grid: { color: c.grid }, border: { display: false } } },
        plugins: { legend: { display: false }, ambang: { lines: AMBANG_LINES(true) }, tooltip: { callbacks: { label: (it) => `${it.parsed.y} cm · ${ss[it.dataIndex].status}` } } },
      },
      plugins: [thresholdPlugin],
    });
    // Satu sumbu waktu untuk semua sensor: jumlah catatan tiap sensor bisa berbeda setelah datanya diubah
    const waktu = [...new Set(trends.flatMap((t) => t.riwayat.map((r) => r.recorded_at)))].sort((a, b) => new Date(a) - new Date(b));
    const labels = waktu.map((w) => S.fmt.jam(w));
    const seri = (t) => { const cm = new Map(t.riwayat.map((r) => [r.recorded_at, r.ketinggian_air_cm])); return waktu.map((w) => cm.get(w) ?? null); };
    st.charts.tren = new Chart($("#ch-tren"), {
      type: "line",
      data: { labels, datasets: trends.map((t, i) => ({ label: S.fmt.sensorName(t.s.nama_sensor), data: seri(t), spanGaps: true, borderColor: COLORS[i], backgroundColor: COLORS[i], borderWidth: 1.8, tension: 0, pointRadius: 3, pointBackgroundColor: css("--card"), pointBorderColor: COLORS[i], pointBorderWidth: 1.5 })) },
      options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false }, scales: { x: { grid: { display: false } }, y: { grid: { color: c.grid }, border: { display: false } } }, plugins: { legend: { display: false } } },
    });
  };

  /* ---------- P13–P15 Peringatan dini ---------- */
  VIEWS.peringatan = async (v) => {
    setHead("Peringatan dini", "Kirim Peringatan ke Warga");
    const [res, hujan] = await Promise.all([S.api("/api/peringatan"), S.api("/api/prakiraan-hujan").catch(() => st.hujan)]);
    st.warnings = res.items || []; st.hujan = hujan;
    st.form = st.form.pw || { judul: "", pesan: "", tingkat: "AWAS", wilayah: "" };
    v.innerHTML = `
      <div class="grid grid--peringatan">
        <form class="cc-card pw-card" id="pw-form" novalidate>
          <div class="cc-card__title" style="margin:0">Peringatan baru</div>
          <div><label class="field-label" for="pw-judul">Judul</label><input class="input" id="pw-judul" maxlength="180" placeholder="Status AWAS: Bengawan Solo meluap"></div>
          <div><label class="field-label" for="pw-pesan">Pesan</label><textarea class="input" id="pw-pesan" maxlength="2000" placeholder="Warga bantaran sungai segera menuju posko terdekat"></textarea></div>
          <div><div class="field-label">Tingkat</div><div class="seg seg--status" id="pw-tingkat">${["WASPADA", "SIAGA", "AWAS"].map((t) => `<button type="button" class="seg__btn ${t === "AWAS" ? "is-active" : ""}" data-v="${t}">${t}</button>`).join("")}</div></div>
          <div><label class="field-label" for="pw-wilayah">Wilayah</label><div class="input-wrap">${S.icon("pin")}<input class="input" id="pw-wilayah" maxlength="220" placeholder="Semanggi, Mojo, Sangkrah, Jurug"></div></div>
          <p class="field-error" id="pw-error" hidden></p>
          <button type="submit" class="btn btn--danger btn--block"><span>Kirim Peringatan</span>${S.icon("radio")}</button>
        </form>
        <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
          <div class="cc-card" id="pw-hujan"></div>
          <div class="cc-card"><div class="cc-card__title">Tampilan di layar warga</div><div class="preview-box" id="pw-preview"></div></div>
          <div class="cc-card"><div class="cc-card__title"><span>Sedang tayang</span><span style="color:var(--green-ink);text-transform:none;letter-spacing:0" id="pw-count"></span></div><div class="live-list" id="pw-list"></div></div>
        </div>
      </div>`;
    const tingkat = () => $("#pw-tingkat .is-active").dataset.v;
    const preview = () => {
      const t = tingkat();
      const j = $("#pw-judul").value.trim() || "Judul peringatan";
      const w = $("#pw-wilayah").value.trim() || "wilayah terdampak";
      $("#pw-preview").innerHTML = `<div class="preview-banner preview-banner--${t.toLowerCase()}"><div class="preview-banner__icon">${S.icon("radio")}<span>${t}</span></div><div class="preview-banner__body"><div class="preview-banner__title">${S.esc(j)}</div><div class="preview-banner__sub">Simulasi · ${S.esc(w)} · baru saja</div></div><div class="preview-banner__nav">${S.icon("chevron-right")}</div></div>`;
    };
    const renderList = () => {
      const active = st.warnings.filter((w) => w.is_active).length;
      $("#pw-count").textContent = `${active} aktif`;
      $("#pw-list").innerHTML = st.warnings.map((w) => `
        <div class="live-row ${w.is_active ? "" : "is-off"}">
          <span>${chip(w.tingkat_bahaya)}</span>
          <div style="min-width:0"><div class="live-row__title">${S.esc(w.judul)}</div><div class="live-row__time">${S.esc(S.fmt.timeAgo(w.created_at))} · ${S.esc(w.wilayah_terdampak)}</div></div>
          <button type="button" class="toggle" role="switch" aria-checked="${w.is_active}" aria-label="Tayangkan peringatan" data-toggle-w="${w.id_peringatan}"></button>
          <button type="button" class="row-edit-btn" aria-label="Hapus peringatan" data-del-w="${w.id_peringatan}">${S.icon("trash")}</button>
        </div>`).join("") || '<div class="empty-note">Belum ada peringatan.</div>';
    };
    const pilihTingkat = (t) => $$("#pw-tingkat .seg__btn").forEach((x) => x.classList.toggle("is-active", x.dataset.v === t));
    // Prakiraan hanya menyiapkan draf. Petugas tetap memeriksa dan menekan Kirim Peringatan.
    const renderSaran = () => {
      const p = st.hujan, simulasi = p?.sumber === "SIMULASI", d = p?.draf_peringatan;
      const isi = !p || !p.tersedia ? hujanKosong(p) : `
        ${S.hujanStrip(p)}
        ${d ? `<div class="saran"><div class="saran__judul">${S.esc(d.judul)}</div><p class="saran__pesan">${S.esc(d.pesan)}</p>
          ${d.sudah_tayang ? "<b class=\"text-sm\">Peringatan ini sedang tayang.</b>" : '<button type="button" class="btn btn--primary btn--sm" data-hujan="draf">Pakai sebagai Draf</button>'}</div>`
          : '<p class="saran-kosong">Tidak ada hujan sedang atau lebat dalam 24 jam ke depan, jadi belum perlu peringatan.</p>'}
        <div class="hujan-wilayah">${p.wilayah.map((w) => `<div><span>${S.esc(w.nama)} <small>${S.esc(w.kabupaten)}${w.bagian === "HULU" ? " · hulu" : ""}</small></span><span class="num">${S.esc(S.hujanPuncak({ puncak: w }))}</span></div>`).join("")}</div>`;
      $("#pw-hujan").innerHTML = `
        <div class="cc-card__title"><span>Prakiraan hujan 24 jam</span>${p?.tingkat ? chip(p.tingkat) : ""}</div>${isi}
        <div class="hujan-kaki"><span>${p ? S.esc(S.hujanSumber(p)) : ""}</span><span style="display:flex;gap:16px">
          ${simulasi ? "" : `<button type="button" class="link-btn" data-hujan="perbarui">${S.icon("reset")}<span>Perbarui</span></button>`}
          <button type="button" class="link-btn" data-hujan="${simulasi ? "henti" : "simulasi"}">${S.icon("water")}<span>${simulasi ? "Hentikan simulasi" : "Simulasi hujan lebat"}</span></button></span></div>`;
    };
    const muatSaran = async () => { await muatHujan(); if (st.view === "peringatan") renderSaran(); };
    $("#pw-hujan").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-hujan]"); if (!b) return;
      const act = b.dataset.hujan;
      if (act === "draf") {
        const d = st.hujan.draf_peringatan, terisi = $("#pw-judul").value.trim() || $("#pw-pesan").value.trim();
        if (terisi && terisi !== d.judul && !(await S.confirm({ icon: "pencil", title: "Ganti isi formulir?", text: "Tulisan di formulir akan diganti dengan draf dari prakiraan hujan.", ok: "Ganti" }))) return;
        $("#pw-judul").value = d.judul; $("#pw-pesan").value = d.pesan; $("#pw-wilayah").value = d.wilayah_terdampak;
        pilihTingkat(d.tingkat_bahaya); preview(); $("#pw-judul").focus();
        S.toast("Draf terisi. Periksa dulu, lalu kirim.");
        return;
      }
      const [path, method, label] = { perbarui: ["/perbarui", "POST", "Mengambil…"], simulasi: ["/simulasi", "POST", "Menyiapkan…"], henti: ["/simulasi", "DELETE", "Menghentikan…"] }[act];
      const done = btnBusy(b, label);
      try {
        st.hujan = await S.api(`/api/prakiraan-hujan${path}`, { method, auth: true });
        renderSaran();
        if (act === "perbarui") S.toast(st.hujan.galat || "Prakiraan hujan diperbarui.", st.hujan.galat ? "danger" : "success");
      } catch (ex) { S.toast(ex.message, "danger"); done(); }
    });
    preview(); renderList(); renderSaran();
    ["#pw-judul", "#pw-wilayah"].forEach((s) => $(s).addEventListener("input", preview));
    $("#pw-tingkat").addEventListener("click", (e) => {
      const b = e.target.closest(".seg__btn"); if (!b) return;
      pilihTingkat(b.dataset.v);
      preview();
    });
    $("#pw-list").addEventListener("click", async (e) => {
      const tg = e.target.closest("[data-toggle-w]"), del = e.target.closest("[data-del-w]");
      try {
        if (tg) {
          const id = +tg.dataset.toggleW, w = st.warnings.find((x) => x.id_peringatan === id);
          await S.api(`/api/peringatan/${id}`, { method: "PATCH", auth: true, body: { is_active: !w.is_active } });
          w.is_active = !w.is_active; renderList(); S.toast(w.is_active ? "Peringatan ditayangkan ke warga." : "Peringatan dihentikan.", "success"); await muatSaran();
        }
        if (del) {
          const id = +del.dataset.delW, w = st.warnings.find((x) => x.id_peringatan === id);
          if (!(await S.confirm({ icon: "trash", title: "Hapus peringatan?", text: w.judul, ok: "Hapus" }))) return;
          await S.api(`/api/peringatan/${id}`, { method: "DELETE", auth: true });
          st.warnings = st.warnings.filter((x) => x.id_peringatan !== id); renderList(); S.toast("Peringatan dihapus.", "success"); await muatSaran();
        }
      } catch (ex) { S.toast(ex.message, "danger"); }
    });
    $("#pw-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = { judul: $("#pw-judul").value.trim(), pesan: $("#pw-pesan").value.trim(), tingkat_bahaya: tingkat(), wilayah_terdampak: $("#pw-wilayah").value.trim(), is_active: true };
      const errs = [];
      if (body.judul.length < 3) errs.push("judul minimal 3 huruf");
      if (body.pesan.length < 5) errs.push("pesan minimal 5 huruf");
      if (body.wilayah_terdampak.length < 2) errs.push("wilayah wajib diisi");
      const errEl = $("#pw-error");
      if (errs.length) { errEl.textContent = `Lengkapi: ${errs.join(", ")}.`; errEl.hidden = false; return; }
      errEl.hidden = true;
      const ok = await S.confirm({
        icon: "radio", title: `Siarkan peringatan ${body.tingkat_bahaya}?`, text: "Banner ini langsung tampil di peta warga.", ok: "Siarkan",
        body: `<div class="stat-box" style="margin:-6px 0 18px"><div style="font-weight:600;font-size:13px">${S.esc(body.judul)}</div><div class="text-sm text-muted">${S.esc(body.wilayah_terdampak)}</div></div>`,
      });
      if (!ok) return;
      const done = btnBusy(e.submitter, "Menyiarkan…");
      try {
        const created = await S.api("/api/peringatan", { method: "POST", auth: true, body });
        S.toast("Siaran terkirim. Banner tampil di peta warga.", "success", 4200);
        $("#pw-form").reset();
        pilihTingkat("AWAS");
        preview();
        const res2 = await S.api("/api/peringatan");
        await muatSaran();
        st.warnings = res2.items || (created ? [created].concat(st.warnings) : st.warnings);
        renderList();
      } catch (ex) { S.toast(ex.message, "danger"); }
      finally { done(); }
    });
  };

  /* ---------- P16–P18 Laporan: surat pengantar ---------- */
  const ISI_LAPORAN = [["sensor", "Tinggi air sensor"], ["posko_terdekat", "Posko terdekat"], ["zona", "Zona rawan"], ["keterisian", "Keterisian posko"], ["peringatan", "Peringatan aktif"]];
  const SALINAN_MAKS = 20;

  VIEWS.laporan = async (v) => {
    setHead("Laporan", "Cetak Surat Pengantar");
    const [draf, arsip] = await Promise.all([S.api("/api/surat-pengantar/draf", { auth: true }), S.api("/api/surat-pengantar", { auth: true })]);
    if (st.view !== "laporan") return;
    const pilihan = (nilai, teks) => `<option value="${S.esc(nilai)}">${S.esc(teks)}</option>`;
    v.innerHTML = `
      <div class="grid grid--laporan">
        <form class="cc-card srt-form" id="srt-form" novalidate>
          <div class="cc-card__title" style="margin:0">Data surat</div>
          <fieldset class="srt-form__isi" id="srt-isian">
            <div><label class="field-label" for="srt-nomor">Nomor surat</label><div class="input-wrap">${S.icon("file")}<input class="input input--field" id="srt-nomor" maxlength="60" autocomplete="off"></div></div>
            <div><label class="field-label" for="srt-tujuan">Tujuan</label><div class="input-wrap input-wrap--pilih">${S.icon("mail")}<select class="input input--field" id="srt-tujuan">${draf.pilihan_tujuan.map((t, i) => pilihan(i, t.tujuan)).join("")}<option value="lain">Tujuan lain</option></select>${S.icon("chevron-down")}</div>
              <div class="form-grid-2 srt-lain" id="srt-lain" hidden><input class="input input--field" id="srt-tujuan-lain" maxlength="120" placeholder="Nama jabatan atau instansi" aria-label="Tujuan lain"><input class="input input--field" id="srt-tempat-lain" maxlength="60" placeholder="Kota" aria-label="Kota tujuan"></div></div>
          </fieldset>
          <div><label class="field-label" for="srt-data">Data per</label><div class="input-wrap input-wrap--pilih">${S.icon("clock")}<select class="input input--field" id="srt-data"></select>${S.icon("chevron-down")}</div></div>
          <fieldset class="srt-form__isi" id="srt-isian-2">
            <div><label class="field-label" for="srt-ttd">Penandatangan</label><div class="input-wrap input-wrap--pilih">${S.icon("user")}<select class="input input--field" id="srt-ttd">${draf.pilihan_penandatangan.map((p) => pilihan(p, p)).join("")}</select>${S.icon("chevron-down")}</div></div>
            <div><div class="field-label" id="srt-salinan-label">Jumlah salinan</div><div class="srt-stepper" role="group" aria-labelledby="srt-salinan-label"><output class="num" id="srt-salinan" aria-live="polite"></output><button type="button" data-langkah="-1" aria-label="Kurangi salinan">${S.icon("minus")}</button><button type="button" data-langkah="1" aria-label="Tambah salinan">${S.icon("plus")}</button></div></div>
            <div><div class="field-label">Isi laporan</div><div class="srt-centang">${ISI_LAPORAN.map(([k, t]) => `<label><input type="checkbox" value="${k}"><span class="srt-kotak">${S.icon("check")}</span><span>${t}</span><span class="srt-centang__ket num" data-ket="${k}"></span></label>`).join("")}</div></div>
          </fieldset>
          <p class="field-error" id="srt-error" role="alert" style="margin:0" hidden></p>
          <div class="srt-aksi"><button type="button" class="btn btn--soft" id="srt-unduh"><span>Unduh PDF</span>${S.icon("download")}</button><button type="submit" class="btn btn--primary"><span>Cetak Surat</span>${S.icon("printer")}</button></div>
        </form>
        <div class="cc-card srt-pratinjau">
          <div class="cc-card__title"><span>Pratinjau cetak</span><span class="srt-pratinjau__ket num" id="srt-ket"></span></div>
          <div class="srt-meja"><div class="srt-daftar" id="srt-daftar"></div><div class="srt-panggung" id="srt-panggung"></div></div>
        </div>
      </div>`;

    const form = $("#srt-form"), panggung = $("#srt-panggung");
    let terbit = null;      // surat yang sudah masuk arsip; isiannya terkunci
    let kertas = [];        // elemen halaman A4 dari dokumen terakhir
    let aktif = 0, salinan = 2, permintaan = null;

    const lain = () => $("#srt-tujuan").value === "lain";
    const isian = () => {
      const t = lain() ? { tujuan: $("#srt-tujuan-lain").value.trim(), tempat: $("#srt-tempat-lain").value.trim() || "Tempat" } : draf.pilihan_tujuan[+$("#srt-tujuan").value];
      return { nomor_surat: $("#srt-nomor").value.trim(), tujuan: t.tujuan, tujuan_tempat: t.tempat, penandatangan: $("#srt-ttd").value, jumlah_salinan: salinan, isi_laporan: $$(".srt-centang input:checked", v).map((x) => x.value) };
    };
    const kurang = (b) => [b.nomor_surat.length < 3 && "nomor surat", b.tujuan.length < 3 && "tujuan", b.tujuan_tempat.length < 2 && "kota tujuan", !b.isi_laporan.length && "minimal satu isi laporan"].filter(Boolean);
    const galat = (teks) => { $("#srt-error").textContent = teks || ""; $("#srt-error").hidden = !teks; };
    const labelWaktu = (iso) => `${new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" })}, ${S.fmt.jam(iso).replace(":", ".")} WIB`;

    function isiPilihanData() {
      $("#srt-data").innerHTML = `<option value="kini">${terbit ? "Data terkini (surat baru)" : S.esc(labelWaktu(draf.data_per))}</option>
        ${arsip.items.length ? `<optgroup label="Arsip surat">${arsip.items.map((a) => pilihan(a.id_surat, `${labelWaktu(a.data_per)} · ${a.nomor_surat}`)).join("")}</optgroup>` : ""}`;
      $("#srt-data").value = terbit ? String(terbit.id_surat) : "kini";
    }
    function gambarSalinan() {
      $("#srt-salinan").textContent = `${salinan} rangkap`;
      $$("[data-langkah]", v).forEach((b) => { const n = salinan + +b.dataset.langkah; b.disabled = n < 1 || n > SALINAN_MAKS; });
    }
    function tampilHalaman(i) {
      aktif = Math.min(i, kertas.length - 1);
      panggung.replaceChildren(kertas[aktif]);
      $("#srt-ket").textContent = `Halaman ${aktif + 1} dari ${kertas.length}, kertas A4`;
      $$("#srt-daftar button").forEach((b, n) => { b.classList.toggle("is-active", n === aktif); if (n === aktif) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    }
    /* Satu lembar A4 (794 × 1123 px) selalu utuh di dalam panggung. */
    new ResizeObserver(() => panggung.style.setProperty("--skala", Math.max(0.2, Math.min(panggung.clientWidth / 794, panggung.clientHeight / 1123)).toFixed(4))).observe(panggung);
    function tampilDokumen({ dokumen, ringkasan_isi }) {
      kertas = S.surat.halaman(dokumen);
      $("#srt-daftar").replaceChildren(...kertas.map((h, i) => {
        const b = document.createElement("button");
        b.type = "button"; b.dataset.hal = i;
        b.innerHTML = `<span class="srt-mini" aria-hidden="true"></span><span>${i === 0 ? "Surat pengantar" : kertas.length > 2 ? `Laporan situasi ${i}` : "Laporan situasi"}</span>`;
        b.firstElementChild.appendChild(h.cloneNode(true));
        return b;
      }));
      Object.entries(ringkasan_isi).forEach(([k, t]) => { $(`[data-ket="${k}"]`, v).textContent = t; });
      tampilHalaman(aktif);
    }
    async function pratinjau() {
      const b = isian();
      if (terbit || kurang(b).length) return;
      if (permintaan) permintaan.abort();
      permintaan = new AbortController();
      try { tampilDokumen(await S.api("/api/surat-pengantar/pratinjau", { method: "POST", auth: true, body: b, signal: permintaan.signal })); }
      catch (e) { if (e.name !== "AbortError" && form.isConnected) galat(e.message); }
    }
    const pratinjauNanti = S.debounce(() => { if (form.isConnected) pratinjau(); }, 250);

    function kepala() {
      setHead("Laporan", "Cetak Surat Pengantar", terbit ? `<button type="button" class="btn btn--soft btn--sm" data-go="laporan"><span>Surat Baru</span>${S.icon("plus")}</button>` : "");
    }
    /** Tampilkan surat dari arsip: isian terkunci sesuai saat surat terbit. */
    function bukaArsip(surat) {
      if (permintaan) permintaan.abort();
      terbit = surat;
      const i = draf.pilihan_tujuan.findIndex((t) => t.tujuan === surat.tujuan && t.tempat === surat.tujuan_tempat);
      $("#srt-nomor").value = surat.nomor_surat;
      $("#srt-tujuan").value = i < 0 ? "lain" : String(i);
      $("#srt-lain").hidden = i >= 0;
      $("#srt-tujuan-lain").value = surat.tujuan; $("#srt-tempat-lain").value = surat.tujuan_tempat;
      if (!draf.pilihan_penandatangan.includes(surat.penandatangan)) $("#srt-ttd").insertAdjacentHTML("beforeend", pilihan(surat.penandatangan, surat.penandatangan));
      $("#srt-ttd").value = surat.penandatangan;
      salinan = surat.jumlah_salinan;
      $$(".srt-centang input", v).forEach((x) => { x.checked = surat.isi_laporan.includes(x.value); });
      gambarSalinan();
      ["#srt-isian", "#srt-isian-2"].forEach((s) => { $(s).disabled = true; });
      galat(""); isiPilihanData(); kepala(); tampilDokumen(surat);
    }
    /** Simpan ke arsip sekali saja; tombol berikutnya memakai surat yang sama. */
    async function terbitkan() {
      if (terbit) return true;
      const b = isian(), k = kurang(b);
      if (k.length) { galat(`Lengkapi: ${k.join(", ")}.`); return false; }
      const surat = await S.api("/api/surat-pengantar", { method: "POST", auth: true, body: b });
      if (!form.isConnected) return false;
      arsip.items.unshift(surat);
      bukaArsip(surat);
      return true;
    }
    async function jalankan(tombol, label, aksi) {
      const semua = $$(".srt-aksi .btn", v), selesai = btnBusy(tombol, label);
      semua.forEach((x) => { x.disabled = true; });
      try { if (await terbitkan()) await aksi(); }
      catch (e) { if (form.isConnected) galat(e.message); else S.toast(e.message, "danger"); }
      finally { selesai(); semua.forEach((x) => { x.disabled = false; }); }
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      jalankan($("[type=submit]", form), "Menyiapkan…", async () => {
        await S.surat.cetak(kertas, salinan);
        S.toast(`Surat tersimpan di arsip. ${salinan} rangkap, ${salinan * kertas.length} halaman.`, "success", 4200);
      });
    });
    $("#srt-unduh").addEventListener("click", (e) => jalankan(e.currentTarget, "Menyiapkan…", async () => {
      const nama = await S.unduh(`/api/surat-pengantar/${terbit.id_surat}/pdf`);
      S.toast(`Surat tersimpan di arsip dan diunduh sebagai ${nama}.`, "success", 4200);
    }));
    form.addEventListener("input", (e) => {
      if (e.target.id === "srt-data") return;
      if (e.target.id === "srt-tujuan") { $("#srt-lain").hidden = !lain(); if (lain()) $("#srt-tujuan-lain").focus(); }
      const k = kurang(isian());
      if (!k.length || !$("#srt-error").hidden || e.target.type === "checkbox") galat(k.length ? `Lengkapi: ${k.join(", ")}.` : "");
      pratinjauNanti();
    });
    $("#srt-data").addEventListener("change", async (e) => {
      if (e.target.value === "kini") { navigate("laporan", { replace: true }); return; }
      try { const surat = await S.api(`/api/surat-pengantar/${e.target.value}`, { auth: true }); if (form.isConnected) bukaArsip(surat); }
      catch (ex) { if (form.isConnected) { galat(ex.message); isiPilihanData(); } }
    });
    v.querySelector(".srt-stepper").addEventListener("click", (e) => {
      const b = e.target.closest("[data-langkah]"); if (!b) return;
      salinan += +b.dataset.langkah; gambarSalinan(); pratinjauNanti();
    });
    $("#srt-daftar").addEventListener("click", (e) => { const b = e.target.closest("[data-hal]"); if (b) tampilHalaman(+b.dataset.hal); });

    $("#srt-nomor").value = draf.nomor_surat;
    $$(".srt-centang input", v).forEach((x) => { x.checked = true; });
    kepala(); isiPilihanData(); gambarSalinan();
    await pratinjau();
  };

  /* ------------------------------------------------------------------ */
  /* Mulai                                                               */
  /* ------------------------------------------------------------------ */
  function tickClock() { $("#clock").textContent = S.fmt.clock(); }
  async function boot() {
    renderThemeBtn();
    tickClock(); setInterval(tickClock, 15000);
    S.hydrateIcons();
    if (S.token.get()) {
      try { await S.api("/api/auth/me", { auth: true }); await enterApp(); return; }
      catch (_) { S.token.set(null); }
    }
    showLogin();
  }
  setInterval(async () => {
    if (document.hidden || $("#app").hidden || st.editing || st.draw || st.pick) return;
    if (!["dasbor", "awas", "zona"].includes(st.view)) return;
    try { await refreshCore(); if (st.view === "dasbor") { renderKritis(); renderStats(); } } catch (_) {}
  }, 30000);
  window.addEventListener("resize", S.debounce(() => peta && peta.invalidate(), 200));
  boot();
})();
