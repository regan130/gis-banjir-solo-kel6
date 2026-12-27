/* =========================================================================
   Halaman warga — cari posko evakuasi terdekat
   Layar: W01 peta utama · W02 izin lokasi · W03 posko dalam radius ·
          W04 hasil evakuasi · W06 tidak ada posko · W07 detail peringatan ·
          W08 sempadan & info sensor · W09 lokasi tidak terdeteksi ·
          W10 status normal · W11 memuat data (+ versi mobile M01–M08)
   ========================================================================= */
(function () {
  "use strict";
  const S = window.SIAGA;
  const $ = (sel, root = document) => root.querySelector(sel);
  const isMobile = () => window.matchMedia("(max-width: 760px)").matches;

  const st = {
    data: null, summary: null, hujan: null, warnings: [], warnIdx: 0,
    loc: null, radius: 1500, view: "memuat", prevView: "cari",
    radiusRes: null, evak: null, items: [], sel: 0,
    kosong: null, sempadanOn: false, sempadanGeo: null, picking: false, busy: false,
  };

  const peta = new S.PetaSiaga("map", { scale: true });
  const panel = $("#panel");
  const body = $("#panel-body");

  /* ------------------------------------------------------------------ */
  /* Komponen kecil                                                      */
  /* ------------------------------------------------------------------ */
  const TICKS = [500, 2000, 4000, 6000, 8000, 10000];
  function radiusBlock(label = "Radius pencarian") {
    const ticks = TICKS.map((v) => {
      const pct = ((v - S.RADIUS_MIN) / (S.RADIUS_MAX - S.RADIUS_MIN)) * 100;
      return `<span style="position:absolute;left:${pct}%;transform:translateX(-50%)">${v === 500 ? "0.5k" : `${v / 1000}k`}</span>`;
    }).join("");
    return `
      <div class="radius-block">
        <div class="range-head"><label class="field-label" for="radius" style="margin:0">${label}</label><span class="range-value num" id="radius-val">${S.fmt.meter(st.radius)}</span></div>
        <input type="range" class="range" id="radius" min="${S.RADIUS_MIN}" max="${S.RADIUS_MAX}" step="100" value="${st.radius}" aria-valuetext="${S.fmt.meter(st.radius)}">
        <div class="range-ticks" style="position:relative;height:22px;display:block">${ticks}</div>
      </div>`;
  }
  function locCard() {
    if (!st.loc) return "";
    const label = st.loc.source === "gps" ? "Lokasi Anda (GPS)" : "Titik dipilih di peta";
    return `<div class="loc-card">${S.icon("locate")}<div><div class="loc-card__label">${label}</div><div class="loc-card__value num">${S.fmt.coord(st.loc.lat, st.loc.lon)}</div></div></div>`;
  }
  function statusChip(status) {
    const s = String(status || "NORMAL").toUpperCase();
    const cls = s === "AWAS" ? "chip--awas" : s === "SIAGA" ? "chip--solid-siaga" : s === "WASPADA" ? "chip--solid-waspada" : "chip--solid-normal";
    return `<span class="chip ${cls}">${s}</span>`;
  }
  const HUNIAN_CLS = { PENUH: "is-full", HAMPIR_PENUH: "is-hampir", TERSEDIA: "" };
  function sisaText(p) {
    const h = S.hunian(p);
    if (h.kode === "PENUH") return "Penuh";
    return `Sisa ${S.fmt.num(p.sisa_kapasitas)} tempat${h.kode === "HAMPIR_PENUH" ? " · hampir penuh" : ""}`;
  }
  /** Alasan posko ini yang ditampilkan: dialihkan, hampir penuh, atau penuh. */
  function hunianAlerts(p) {
    const h = S.hunian(p);
    const asal = st.sel === 0 && st.evak ? st.evak.pengalihan : null;
    let html = "";
    if (asal) {
      const a = S.hunian(asal);
      const alasan = a.kode === "PENUH" ? "sudah penuh" : `sudah terisi ${a.pct}%`;
      html += `<div class="alert alert--info">${S.icon("route")}<span>Dialihkan dari <b>${S.esc(S.fmt.poskoName(asal.nama_posko))}</b> (${S.fmt.meter(asal.jarak_meter).replace(" ", "&nbsp;")}) karena ${alasan}.</span></div>`;
    }
    if (h.kode === "PENUH") {
      // Posko penuh selalu di urutan akhir, jadi bila urutan pertama penuh berarti semuanya penuh
      const semua = S.hunian(st.items[0]).kode === "PENUH";
      html += `<div class="alert alert--danger">${S.icon("alert")}<span>${semua ? "Semua posko di sekitar Anda penuh." : "Posko ini penuh. Pilih posko lain."}</span></div>`;
    } else if (h.kode === "HAMPIR_PENUH") {
      html += `<div class="alert alert--warning">${S.icon("alert")}<span>Posko ini hampir penuh, terisi ${h.pct}%. Siapkan posko cadangan.</span></div>`;
    }
    return html;
  }
  function hujanRow() {
    const p = st.hujan;
    if (!p || !p.tersedia) return "";
    return `<div class="hujan-row ${p.tingkat === "NORMAL" ? "" : "is-waspada"}"><div class="hujan-row__isi"><span>Hujan 24 jam ke depan</span><b>${S.esc(S.hujanPuncak(p))}</b></div><div class="hujan-row__sumber">${S.esc(S.hujanSumber(p))}</div></div>`;
  }
  const btnArrow = (label) => `<span>${label}</span>${S.icon("arrow-right")}`;

  /* ------------------------------------------------------------------ */
  /* Tampilan panel                                                      */
  /* ------------------------------------------------------------------ */
  const VIEWS = {
    memuat() {
      return `<div class="sk-panel" aria-label="Memuat data">
        <div class="sk" style="height:10px;width:30%"></div>
        <div class="sk" style="height:26px;width:78%"></div>
        <div class="sk" style="height:26px;width:60%"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div class="sk" style="height:50px"></div><div class="sk" style="height:50px"></div></div>
        <div class="sk" style="height:6px"></div>
        <div class="sk" style="height:56px;border-radius:999px"></div></div>`;
    },
    gagalMuat() {
      return `<div class="panel__center">
        <div class="empty-ico empty-ico--red">${S.icon("alert")}</div>
        <h1 class="title-md">Data peta belum bisa dimuat</h1>
        <p class="panel__lead">${S.esc(st.loadError || "Server tidak merespons.")}</p></div>
        <button class="btn btn--primary btn--lg btn--block" data-act="reload">Muat ulang</button>`;
    },
    cari() {
      const noWarn = st.warnings.length === 0;
      const src = st.loc ? st.loc.source : "gps";
      return `
        <span class="eyebrow">Evakuasi</span>
        <h1 class="title-xl panel__title">Cari Posko Evakuasi Terdekat</h1>
        ${noWarn ? '<p class="panel__lead">Belum ada peringatan aktif.</p>' : ""}
        ${locCard()}
        <div class="loc-buttons">
          <button type="button" class="loc-btn ${src === "gps" ? "is-active" : ""}" data-act="gps">${S.icon("locate")}<span>Lokasi Saya</span></button>
          <button type="button" class="loc-btn ${src === "map" ? "is-active" : ""}" data-act="pick">${S.icon("pin")}<span>Pilih di Peta</span></button>
        </div>
        ${radiusBlock()}
        <div class="status-row"><span>Status Solo Raya</span>${statusChip(st.summary && st.summary.status_siaga_tertinggi)}</div>
        ${hujanRow()}
        <button type="button" class="btn btn--primary btn--lg btn--block" data-act="evakuasi">${btnArrow("Evakuasi Sekarang")}</button>`;
    },
    radius() {
      const r = st.radiusRes;
      const items = r ? r.items : [];
      const list = items.map((p, i) => `
        <li class="posko-item ${HUNIAN_CLS[S.hunian(p).kode]}" data-act="radius-posko" data-id="${p.id_posko}" tabindex="0">
          <span class="posko-item__no">${String(i + 1).padStart(2, "0")}</span>
          <span><span class="posko-item__name">${S.esc(S.fmt.poskoName(p.nama_posko))}</span><br><span class="posko-item__sub">${sisaText(p)}</span></span>
          <span class="posko-item__dist num">${S.fmt.meter(p.jarak_meter)}</span>
        </li>`).join("");
      return `
        <span class="eyebrow">Posko dalam radius</span>
        ${locCard()}
        ${radiusBlock()}
        <div class="count-row"><strong class="num">${r ? r.total_ditemukan : "…"}</strong><span>Posko Ditemukan</span></div>
        <ul class="posko-list">${list}</ul>
        <button type="button" class="btn btn--primary btn--lg btn--block" data-act="evakuasi">${btnArrow("Evakuasi ke Posko Terdekat")}</button>
        <button type="button" class="btn btn--ghost btn--block" data-act="pick">Pilih Lokasi Lain</button>`;
    },
    hasil() {
      const p = st.items[st.sel];
      if (!p) return VIEWS.cari();
      const pct = Math.min(100, (p.terisi / Math.max(1, p.kapasitas)) * 100);
      const zona = st.evak && st.evak.dalam_zona_rawan ? zonaWargaText(st.evak.zona_warga) : "";
      return `
        <span class="eyebrow eyebrow--accent">${st.sel !== 0 ? "Posko alternatif" : st.evak && st.evak.pengalihan ? "Posko pengalihan" : "Posko terdekat"}</span>
        <h1 class="title-lg panel__title">${S.esc(S.fmt.poskoName(p.nama_posko))}</h1>
        <div class="stat-pair">
          <div class="stat-box"><div class="stat-box__label">${p.menyeberang_sungai ? "Jarak via jembatan" : "Jarak lurus"}</div><div class="stat-box__value num">${S.fmt.meter(p.jarak_meter)}</div></div>
          <div class="stat-box"><div class="stat-box__label">Sisa tempat</div><div class="stat-box__value num">${S.fmt.num(p.sisa_kapasitas)} jiwa</div></div>
        </div>
        <div><div class="terisi-row"><span>Terisi</span><b class="num">${S.fmt.num(p.terisi)} / ${S.fmt.num(p.kapasitas)}</b></div><div class="bar"><span style="width:${pct}%"></span></div></div>
        ${zona ? `<div class="alert alert--danger">${S.icon("alert")}<span>Anda di zona rawan ${S.esc(zona)}</span></div>` : ""}
        ${p.menyeberang_sungai && p.nama_jembatan ? `<div class="alert alert--info">${S.icon("info")}<span>Posko di seberang Bengawan Solo. Seberangi lewat <b>${S.esc(p.nama_jembatan)}</b>.</span></div>` : ""}
        ${hunianAlerts(p)}
        <p class="walk-note">± ${S.fmt.walkMin(p.jarak_meter)} menit jalan kaki · perkiraan dari jarak garis peta, rute jalan bisa lebih jauh.</p>
        <a class="btn btn--primary btn--lg btn--block" href="${S.esc(p.google_maps_url)}" target="_blank" rel="noopener">${btnArrow("Buka Rute di Google Maps")}</a>
        <button type="button" class="btn btn--ghost btn--block" data-act="lain">Lihat Posko Lain</button>`;
    },
    lain() {
      const list = st.items.map((p, i) => `
        <li class="posko-item ${HUNIAN_CLS[S.hunian(p).kode]}" data-act="pilih" data-i="${i}" tabindex="0">
          <span class="posko-item__no">${String(i + 1).padStart(2, "0")}</span>
          <span><span class="posko-item__name">${S.esc(S.fmt.poskoName(p.nama_posko))}</span><br><span class="posko-item__sub">${sisaText(p)}${p.menyeberang_sungai ? " · lewat jembatan" : ""}</span></span>
          <span class="posko-item__dist num">${S.fmt.meter(p.jarak_meter)}</span>
        </li>`).join("");
      return `
        <span class="eyebrow">Posko lain</span>
        <h1 class="title-lg panel__title">Pilih posko evakuasi</h1>
        <p class="panel__lead">Diurutkan dari sisi sungai yang sama, keterisian di bawah ${S.AMBANG_HUNIAN}%, lalu jarak. Posko penuh di urutan akhir.</p>
        <ul class="posko-list">${list}</ul>
        <button type="button" class="btn btn--soft btn--block" data-act="kembali-hasil">${S.icon("chevron-left")}<span>Kembali</span></button>`;
    },
    kosong() {
      const k = st.kosong || { type: "radius" };
      if (k.type === "jauh") {
        return `<div class="panel__center">
            <div class="empty-ico">${S.icon("search")}</div>
            <h1 class="title-md">Tidak ada posko dalam ${S.fmt.radius(S.RADIUS_MAX)}</h1>
            <p class="panel__lead">${S.esc(k.message || "Lokasi ini di luar jangkauan layanan posko.")}</p>
          </div>
          <button type="button" class="btn btn--primary btn--lg btn--block" data-act="pick">Pilih Lokasi Lain</button>`;
      }
      return `<div class="panel__center">
          <div class="empty-ico">${S.icon("search")}</div>
          <h1 class="title-md">Tidak ada posko dalam ${S.fmt.meter(st.radius)}</h1>
          <p class="panel__lead">Geser radius lebih jauh.</p>
        </div>
        ${radiusBlock("Radius posko")}
        <button type="button" class="btn btn--primary btn--lg btn--block" data-act="perbesar" ${st.radius >= S.RADIUS_MAX ? "disabled" : ""}>Perbesar Radius</button>
        <button type="button" class="btn btn--ghost btn--block" data-act="pick">Pilih Lokasi Lain</button>`;
    },
    gagalLokasi() {
      return `
        <div class="empty-ico empty-ico--red">${S.icon("target")}</div>
        <h1 class="title-xl">Lokasi Tidak Terdeteksi</h1>
        <p class="panel__lead">${S.esc(st.gpsError || "Izinkan akses lokasi, atau pilih titik secara manual.")}</p>
        <button type="button" class="btn btn--primary btn--lg btn--block" data-act="pick">Pilih di Peta</button>
        <button type="button" class="btn btn--outline btn--block" data-act="gps">Coba Lagi</button>`;
    },
    sempadan() {
      const luas = st.sempadanGeo?.metadata?.total_luas_sempadan_ha;
      const main = (st.data?.sungai?.features || []).find((f) => f.properties.jenis_sungai === "UTAMA");
      return `
        <button type="button" class="icon-btn icon-btn--flat icon-btn--sm panel-close" data-act="tutup-sempadan" aria-label="Tutup">${S.icon("x")}</button>
        <span class="eyebrow">Sempadan sungai</span>
        <h1 class="title-xl panel__title">Area 200 m dari Sungai</h1>
        <p class="panel__lead">Hindari area bergaris biru saat status Siaga atau Awas.</p>
        <div class="stat-pair">
          <div><div class="stat-plain__label">Luas</div><div class="stat-plain__value num">${luas !== undefined ? `${S.fmt.num(luas)} ha` : "…"}</div></div>
          <div><div class="stat-plain__label">Panjang sungai</div><div class="stat-plain__value num">${main ? `${S.fmt.num(main.properties.panjang_km, 1)} km` : "…"}</div></div>
        </div>
        <div class="toggle-row" data-act="sempadan-switch"><span>Tampilkan sempadan</span><button type="button" class="toggle toggle--ink" role="switch" aria-checked="${st.sempadanOn}" aria-label="Tampilkan sempadan"></button></div>`;
    },
  };

  function zonaWargaText(z) {
    if (!z) return "";
    if (typeof z === "string") return z;
    return String(z.tingkat || z.nama_zona || "").toUpperCase();
  }

  function setView(view, { keepPrev = false } = {}) {
    if (!keepPrev && view !== "sempadan") st.prevView = view;
    st.view = view;
    body.innerHTML = (VIEWS[view] || VIEWS.cari)();
    S.hydrateIcons(body);
    const r = $("#radius", body);
    if (r) S.setRangeFill(r);
    panel.classList.remove("is-collapsed");
    body.scrollTop = 0;
  }

  /* ------------------------------------------------------------------ */
  /* Banner & detail peringatan                                          */
  /* ------------------------------------------------------------------ */
  // Banjir yang sedang terjadi (AWAS) tidak boleh tertutup peringatan potensi hujan yang lebih baru
  const BAHAYA = ["WASPADA", "SIAGA", "AWAS", "KRITIS"];
  const urutBahaya = (items) => (items || []).slice().sort((a, b) => BAHAYA.indexOf(b.tingkat_bahaya) - BAHAYA.indexOf(a.tingkat_bahaya));
  function renderBanner() {
    const slot = $("#banner-slot");
    const n = st.warnings.length;
    if (n) {
      const w = st.warnings[st.warnIdx % n];
      const t = String(w.tingkat_bahaya || "AWAS").toUpperCase();
      slot.innerHTML = `
        <div class="banner banner--${t.toLowerCase()}" role="alert">
          <div class="banner__icon">${S.icon("radio", "ico--lg")}<span>${t}</span></div>
          <div class="banner__body" data-act="buka-peringatan" tabindex="0" role="button" aria-label="Lihat detail peringatan">
            <div class="banner__title">${S.esc(w.judul)}</div>
            <div class="banner__sub">Simulasi · ${S.esc(w.wilayah_terdampak)} · ${S.esc(S.fmt.timeAgo(w.created_at))}</div>
          </div>
          <button type="button" class="banner__nav" data-act="peringatan-berikut" aria-label="Peringatan berikutnya" ${n < 2 ? "disabled style='opacity:1;cursor:default'" : ""}>
            ${n > 1 ? `<span class="num">${(st.warnIdx % n) + 1}/${n}</span>` : ""}${S.icon("chevron-right")}
          </button>
        </div>`;
    } else {
      const s = String(st.summary?.status_siaga_tertinggi || "NORMAL").toUpperCase();
      const cnt = { AWAS: st.summary?.sensor_awas, SIAGA: st.summary?.sensor_siaga, WASPADA: st.summary?.sensor_waspada }[s];
      const title = s === "NORMAL" ? "Status NORMAL: kondisi aman" : `Status ${s}: belum ada peringatan resmi`;
      const sub = s === "NORMAL" ? "Semua sensor normal · simulasi" : `${cnt || 0} sensor ${S.fmt.title(s)} · pantau perkembangan`;
      slot.innerHTML = `
        <div class="banner banner--${s.toLowerCase()}">
          <div class="banner__icon">${s === "NORMAL" ? `<span>${s}</span>` : `${S.icon("radio", "ico--lg")}<span>${s}</span>`}</div>
          <div class="banner__body"><div class="banner__title">${title}</div><div class="banner__sub">${sub}</div></div>
          <span class="banner__nav">${S.icon("chevron-right")}</span>
        </div>`;
    }
  }

  function wilayahChips(text) {
    return String(text || "").split(/,|&|\bdan\b/i).map((x) => x.replace(/^\s*(kel\.|kelurahan|desa)\s*/i, "").trim()).filter(Boolean);
  }

  function openWarning(w) {
    const t = String(w.tingkat_bahaya || "AWAS").toUpperCase();
    const m = S.modal({
      className: "modal--wide",
      html: `
        <div class="warn-modal">
          <button type="button" class="icon-btn icon-btn--flat icon-btn--sm modal__close" data-act="x" aria-label="Tutup">${S.icon("x")}</button>
          <div class="warn-modal__meta"><span class="chip chip--${t.toLowerCase()}">${t}</span><span>${S.esc(S.fmt.timeAgo(w.created_at))}</span></div>
          <h2>${S.esc(w.judul)}</h2>
          <p>${S.esc(w.pesan)}</p>
          <div class="warn-modal__label">Wilayah terdampak</div>
          <div class="area-chips">${wilayahChips(w.wilayah_terdampak).map((a) => `<span class="area-chip">${S.icon("pin")}${S.esc(a)}</span>`).join("")}</div>
          <button type="button" class="btn btn--primary btn--lg btn--block" data-act="go">${btnArrow("Evakuasi Sekarang")}</button>
          <p class="warn-modal__note">Peringatan simulasi untuk tugas kuliah, bukan peringatan resmi BPBD.</p>
        </div>`,
    });
    m.el.querySelector('[data-act="x"]').addEventListener("click", () => m.close());
    m.el.querySelector('[data-act="go"]').addEventListener("click", () => { m.close(); evakuasi(); });
  }

  /* ------------------------------------------------------------------ */
  /* Lokasi                                                              */
  /* ------------------------------------------------------------------ */
  function askLocation() {
    const m = S.modal({
      html: `
        <div class="panel__center">
          <div class="empty-ico" style="margin:0 auto 16px">${S.icon("pin")}</div>
          <h2 class="modal__title" style="font-size:18px">Pakai lokasi Anda?</h2>
          <p class="modal__text">Untuk mencari posko terdekat.</p>
        </div>
        <button type="button" class="btn btn--primary btn--lg btn--block" data-act="gps">Gunakan GPS Saya</button>
        <button type="button" class="btn btn--ghost btn--block" data-act="pick" style="margin-top:8px">Pilih di Peta</button>`,
    });
    m.el.querySelector('[data-act="gps"]').addEventListener("click", () => { m.close(); requestGPS(true); });
    m.el.querySelector('[data-act="pick"]').addEventListener("click", () => { m.close(); startPick(); });
  }

  function requestGPS(thenEvakuasi = false) {
    if (!navigator.geolocation) { st.gpsError = "Peramban ini tidak mendukung GPS. Pilih titik secara manual."; setView("gagalLokasi"); return; }
    if (!window.isSecureContext) { st.gpsError = "GPS hanya bisa dipakai lewat HTTPS. Pilih titik secara manual."; setView("gagalLokasi"); return; }
    S.toast("Mencari lokasi Anda…", "info", 2500);
    navigator.geolocation.getCurrentPosition(
      (pos) => setLocation(pos.coords.latitude, pos.coords.longitude, "gps", thenEvakuasi),
      (err) => {
        st.gpsError = err.code === 1 ? "Izin lokasi ditolak. Izinkan akses lokasi, atau pilih titik secara manual." : "Izinkan akses lokasi, atau pilih titik secara manual.";
        setView("gagalLokasi");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  }

  function startPick() {
    st.picking = true;
    $("#map").classList.add("is-picking");
    $("#pick-hint").hidden = false;
    if (isMobile()) panel.classList.add("is-collapsed");
  }
  function stopPick() {
    st.picking = false;
    $("#map").classList.remove("is-picking");
    $("#pick-hint").hidden = true;
    panel.classList.remove("is-collapsed");
  }

  async function setLocation(lat, lon, source, thenEvakuasi = false) {
    st.loc = { lat, lon, source };
    st.evak = null; st.items = [];
    peta.clearRoute();
    peta.setActivePosko(null);
    peta.setUser([lat, lon], { pin: true, label: "Lokasi Anda" });
    drawRadius();
    if (thenEvakuasi) return evakuasi();
    await loadRadius(true);
  }

  function drawRadius() {
    if (!st.loc) return;
    const ll = [st.loc.lat, st.loc.lon];
    peta.drawRadius(ll, st.radius);
    const east = [st.loc.lat, st.loc.lon + st.radius / (111320 * Math.cos((st.loc.lat * Math.PI) / 180))];
    peta.addLabel(east, S.fmt.meter(st.radius), { cls: "map-label--orange", direction: "center", offset: [0, 0], group: "radius" });
  }

  let radiusAbort = null;
  async function loadRadius(fit = false) {
    if (!st.loc) return;
    if (radiusAbort) radiusAbort.abort();
    radiusAbort = new AbortController();
    try {
      const r = await S.api(`/api/analisis/posko-radius?lat=${st.loc.lat}&lon=${st.loc.lon}&radius=${st.radius}`, { signal: radiusAbort.signal });
      st.radiusRes = r;
      if (r.total_ditemukan === 0) {
        // Cek radius maksimal: jika tetap kosong, lokasi berada di luar jangkauan layanan posko
        let diluarJangkauan = st.radius >= S.RADIUS_MAX;
        if (!diluarJangkauan) {
          const rMax = await S.api(`/api/analisis/posko-radius?lat=${st.loc.lat}&lon=${st.loc.lon}&radius=${S.RADIUS_MAX}`, { signal: radiusAbort.signal });
          diluarJangkauan = rMax.total_ditemukan === 0;
        }
        st.kosong = diluarJangkauan
          ? { type: "jauh", message: `Lokasi ini di luar jangkauan layanan: tidak ada posko evakuasi dalam radius ${S.fmt.radius(S.RADIUS_MAX)}. Pilih titik yang lebih dekat ke area layanan posko.` }
          : { type: "radius" };
        setView("kosong");
      }
      else setView("radius");
      if (fit) fitCircle();
    } catch (e) {
      if (e.name !== "AbortError") S.toast(e.message, "danger");
    }
  }

  function fitCircle() {
    if (!st.loc) return;
    const g = peta.groups.radius.getLayers().find((l) => l.getBounds);
    if (g) peta.map.fitBounds(g.getBounds(), fitPadding());
  }

  function fitPadding() {
    if (isMobile()) return { paddingTopLeft: [24, 160], paddingBottomRight: [64, Math.round(window.innerHeight * 0.62) + 16], maxZoom: 16 };
    return { paddingTopLeft: [430, 110], paddingBottomRight: [90, 40], maxZoom: 16 };
  }

  /* ------------------------------------------------------------------ */
  /* Evakuasi (Query 3 versi warga)                                      */
  /* ------------------------------------------------------------------ */
  async function evakuasi() {
    if (!st.loc) { askLocation(); return; }
    if (st.busy) return;
    st.busy = true;
    const btn = body.querySelector('[data-act="evakuasi"]');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span><span>Mencari posko…</span>'; }
    try {
      const r = await S.api(`/api/analisis/evakuasi-warga?lat=${st.loc.lat}&lon=${st.loc.lon}`);
      st.evak = r;
      st.items = [r.posko_terdekat].concat(r.alternatif || []).filter(Boolean);
      st.sel = 0;
      showHasil();
    } catch (e) {
      if (e.status === 404) { st.kosong = { type: "jauh", message: e.message }; peta.clearRoute(); setView("kosong"); }
      else { S.toast(e.message, "danger"); setView(st.view); }
    } finally { st.busy = false; }
  }

  function showHasil() {
    const p = st.items[st.sel];
    if (!p) return;
    peta.clearRoute();
    peta.clearRadius();
    peta.setActivePosko(p.id_posko);
    peta.setUser([st.loc.lat, st.loc.lon], { pin: false, label: "" });
    const coords = (p.garis_geojson?.coordinates || [[st.loc.lon, st.loc.lat], [p.posko_lon, p.posko_lat]]).map((c) => [c[1], c[0]]);
    peta.drawRoute(coords, { color: "#E87A24", weight: 3, dash: "7 7" });
    peta.addLabel([p.posko_lat, p.posko_lon], S.fmt.poskoName(p.nama_posko), { cls: "map-label--light", direction: "right", offset: [14, 0] });
    if (p.menyeberang_sungai && p.jembatan_lat) peta.addLabel([p.jembatan_lat, p.jembatan_lon], p.nama_jembatan || "Jembatan", { cls: "", direction: "left", offset: [-10, 0] });
    peta.fitPoints(coords, fitPadding());
    setView("hasil");
  }

  /* ------------------------------------------------------------------ */
  /* Sempadan (Query 4)                                                  */
  /* ------------------------------------------------------------------ */
  async function setSempadan(on, { openPanel = false } = {}) {
    st.sempadanOn = on;
    $("#btn-sempadan").classList.toggle("is-active", on);
    $("#btn-sempadan").setAttribute("aria-pressed", String(on));
    const t = document.querySelector('[data-layer="sempadan"]');
    if (t) t.setAttribute("aria-checked", String(on));
    if (on) {
      try {
        if (!st.sempadanGeo) st.sempadanGeo = await S.api("/api/analisis/sempadan-sungai?jarak=200");
        peta.showSempadan(st.sempadanGeo);
      } catch (e) { S.toast(e.message, "danger"); }
    } else peta.hideSempadan();
    renderLegend();
    if (openPanel) setView("sempadan", { keepPrev: true });
    else if (st.view === "sempadan") setView("sempadan", { keepPrev: true });
  }

  /* ------------------------------------------------------------------ */
  /* Legenda & lapisan                                                   */
  /* ------------------------------------------------------------------ */
  function legendHtml() {
    const zones = [["Rendah", "#E3B21C"], ["Sedang", "#E87A24"], ["Tinggi", "#D92B2B"], ["Kritis", "#7F1D1D"]];
    return `
      <p class="legend__title">Legenda</p>
      <div class="legend__row">
        <span class="legend__item"><span class="legend__diamond"></span>Sensor sungai utama</span>
        <span class="legend__item"><span class="legend__square"></span>Sensor anak sungai</span>
        <span class="legend__item"><span class="legend__river"></span>Bengawan Solo</span>
        <span class="legend__item"><span class="legend__river legend__river--anak"></span>Anak sungai</span>
        <span class="legend__item"><span class="legend__posko">${S.POSKO_SVG}</span>Posko evakuasi</span>
      </div>
      <div class="legend__scale"><span style="background:#2E9B6A"></span><span style="background:#E3B21C"></span><span style="background:#E87A24"></span><span style="background:#D92B2B"></span></div>
      <div class="legend__scale-labels"><span>Normal</span><span>Waspada</span><span>Siaga</span><span>Awas</span></div>
      <div class="legend__zones">
        ${zones.map(([n, c]) => `<span class="legend__item"><span class="legend__hatch" style="--c:${c}"></span>${n}</span>`).join("")}
        ${st.sempadanOn ? '<span class="legend__item" style="grid-column:1/-1"><span class="legend__sempadan"></span>Sempadan 200 m</span>' : ""}
      </div>`;
  }
  function renderLegend() {
    $("#legend").innerHTML = legendHtml();
    $("#legend-mobile").innerHTML = legendHtml();
  }

  function toggleLayersPop(force) {
    const pop = $("#layers-pop");
    const open = force !== undefined ? force : pop.hidden;
    pop.hidden = !open;
    $("#btn-layers").setAttribute("aria-expanded", String(open));
    $("#btn-layers").classList.toggle("is-active", open);
  }

  function renderThemeButton() {
    const dark = S.theme.current() === "dark";
    $("#btn-theme").innerHTML = S.icon(dark ? "sun" : "moon");
    $("#btn-theme").setAttribute("aria-label", dark ? "Ganti ke tema terang" : "Ganti ke tema gelap");
    $("#btn-theme-m").innerHTML = `${S.icon(dark ? "sun" : "moon")}<span>${dark ? "Tema terang" : "Tema gelap"}</span>`;
  }

  /* ------------------------------------------------------------------ */
  /* Interaksi peta                                                      */
  /* ------------------------------------------------------------------ */
  peta.on("map", (e) => {
    if (st.picking) { stopPick(); setLocation(e.latlng.lat, e.latlng.lng, "map"); return; }
    toggleLayersPop(false);
  });
  peta.on("sensor", (p, marker) => {
    if (st.picking) return;
    L.popup({ className: "siaga-popup", closeButton: false, maxWidth: 260, minWidth: 220, offset: [0, -6], autoPanPaddingTopLeft: isMobile() ? [10, 150] : [420, 110] })
      .setLatLng(marker.getLatLng()).setContent(S.sensorPopupHtml(p)).openOn(peta.map);
  });
  peta.on("posko", (p, marker) => {
    if (st.picking) return;
    const pct = Math.min(100, Number(p.persen_terisi || 0));
    const gmaps = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
    L.popup({ className: "siaga-popup", maxWidth: 260, minWidth: 220, offset: [0, -8], autoPanPaddingTopLeft: isMobile() ? [10, 150] : [420, 110] })
      .setLatLng(marker.getLatLng())
      .setContent(`
        <h3 class="posko-pop__name">${S.esc(p.nama_posko)}</h3>
        <div class="posko-pop__row"><span>Terisi</span><b class="num">${S.fmt.num(p.terisi)} / ${S.fmt.num(p.kapasitas)} orang</b></div>
        <div class="bar"><span style="width:${pct}%"></span></div>
        <div class="posko-pop__row"><span>Sisa tempat</span><b class="num">${p.sisa_kapasitas > 0 ? `${S.fmt.num(p.sisa_kapasitas)} jiwa${S.hunian(p).kode === "HAMPIR_PENUH" ? " · hampir penuh" : ""}` : "Penuh"}</b></div>
        <a class="btn btn--primary btn--sm btn--block" style="margin-top:10px" href="${gmaps}" target="_blank" rel="noopener">${S.icon("nav")}<span>Petunjuk arah</span></a>`)
      .openOn(peta.map);
  });
  peta.on("zona", (p, e) => {
    if (st.picking) { stopPick(); setLocation(e.latlng.lat, e.latlng.lng, "map"); return; }
    L.popup({ className: "siaga-popup", maxWidth: 260, autoPanPaddingTopLeft: isMobile() ? [10, 150] : [420, 110] })
      .setLatLng(e.latlng)
      .setContent(`<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><span class="chip chip--${String(p.tingkat).toLowerCase()}">${S.esc(p.tingkat)}</span><span class="text-muted text-sm num">${S.fmt.ha(p.luas_ha)}</span></div><b>${S.esc(p.nama_zona)}</b>`)
      .openOn(peta.map);
  });

  /* ------------------------------------------------------------------ */
  /* Delegasi klik di panel                                              */
  /* ------------------------------------------------------------------ */
  body.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    if (act === "gps") requestGPS(false);
    else if (act === "pick") startPick();
    else if (act === "evakuasi") evakuasi();
    else if (act === "lain") setView("lain");
    else if (act === "kembali-hasil") setView("hasil");
    else if (act === "pilih") { st.sel = Number(el.dataset.i); showHasil(); }
    else if (act === "radius-posko") {
      const id = Number(el.dataset.id);
      const p = (st.radiusRes?.items || []).find((x) => x.id_posko === id);
      if (p) { peta.map.flyTo([p.lat, p.lon], Math.max(peta.map.getZoom(), 15), { duration: 0.6 }); const m = peta.poskoMarkers.get(id); if (m) setTimeout(() => m.fire("click"), 650); }
    }
    else if (act === "perbesar") {
      st.radius = Math.min(S.RADIUS_MAX, st.radius < 1000 ? 1000 : st.radius < 2000 ? 2000 : st.radius < 5000 ? 5000 : S.RADIUS_MAX);
      drawRadius(); loadRadius(true);
    }
    else if (act === "tutup-sempadan") setView(st.prevView || "cari");
    else if (act === "sempadan-switch") setSempadan(!st.sempadanOn);
    else if (act === "reload") location.reload();
  });
  body.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("li[data-act]")) { e.preventDefault(); e.target.click(); }
  });
  const reloadRadius = S.debounce(() => loadRadius(false), 300);
  body.addEventListener("input", (e) => {
    if (e.target.id !== "radius") return;
    st.radius = Number(e.target.value);
    S.setRangeFill(e.target);
    $("#radius-val").textContent = S.fmt.meter(st.radius);
    e.target.setAttribute("aria-valuetext", S.fmt.meter(st.radius));
    if (st.loc && (st.view === "radius" || st.view === "kosong")) { drawRadius(); reloadRadius(); }
  });

  $("#banner-slot").addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    if (el.dataset.act === "buka-peringatan" && st.warnings.length) openWarning(st.warnings[st.warnIdx % st.warnings.length]);
    if (el.dataset.act === "peringatan-berikut" && st.warnings.length > 1) { st.warnIdx = (st.warnIdx + 1) % st.warnings.length; renderBanner(); }
  });
  $("#banner-slot").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset.act === "buka-peringatan") e.target.click(); });

  /* Kontrol peta */
  $("#btn-zoom-in").addEventListener("click", () => peta.map.zoomIn());
  $("#btn-zoom-out").addEventListener("click", () => peta.map.zoomOut());
  $("#btn-locate").addEventListener("click", () => requestGPS(false));
  $("#btn-theme").addEventListener("click", () => S.theme.toggle());
  $("#btn-theme-m").addEventListener("click", () => S.theme.toggle());
  $("#btn-sempadan").addEventListener("click", () => {
    if (st.view === "sempadan") { setSempadan(false); setView(st.prevView || "cari"); }
    else setSempadan(true, { openPanel: true });
  });
  $("#btn-sempadan-m").addEventListener("click", () => { toggleLayersPop(false); setSempadan(true, { openPanel: true }); });
  $("#btn-layers").addEventListener("click", (e) => { e.stopPropagation(); toggleLayersPop(); });
  $("#btn-layers-close").addEventListener("click", () => toggleLayersPop(false));
  $("#layers-pop").addEventListener("click", (e) => {
    const t = e.target.closest(".layer-toggle");
    if (t) {
      e.preventDefault();
      const sw = t.querySelector(".toggle");
      const kind = sw.dataset.layer;
      const on = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(on));
      if (kind === "sempadan") setSempadan(on);
      else peta.setVisible(kind, on);
      return;
    }
    const b = e.target.closest("[data-basemap]");
    if (b) {
      document.querySelectorAll("[data-basemap]").forEach((x) => x.classList.toggle("is-active", x === b));
      peta.setBasemap(b.dataset.basemap);
    }
  });
  $("#btn-pick-cancel").addEventListener("click", stopPick);
  $("#panel-handle").addEventListener("click", () => panel.classList.toggle("is-collapsed"));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (st.picking) stopPick(); toggleLayersPop(false); } });
  document.addEventListener("siaga:theme", renderThemeButton);

  /* ------------------------------------------------------------------ */
  /* Muat data & polling                                                 */
  /* ------------------------------------------------------------------ */
  async function refreshWarnings() {
    try {
      const [w, sum, hujan] = await Promise.all([S.api("/api/peringatan?active_only=true"), S.api("/api/summary"), S.api("/api/prakiraan-hujan").catch(() => st.hujan)]);
      st.hujan = hujan;
      const prevIds = st.warnings.map((x) => x.id_peringatan).join(",");
      st.warnings = urutBahaya(w.items);
      st.summary = sum;
      if (st.warnIdx >= st.warnings.length) st.warnIdx = 0;
      const newIds = st.warnings.map((x) => x.id_peringatan).join(",");
      renderBanner();
      if (prevIds && newIds !== prevIds && st.warnings.length) S.toast("Peringatan terbaru diterima.", "warning");
      if (st.view === "cari") setView("cari");
    } catch (_) { /* diam: dicoba lagi pada siklus berikutnya */ }
  }
  async function refreshLayers() {
    try {
      const [sensor, posko] = await Promise.all([S.api("/api/layers/sensor"), S.api("/api/layers/posko")]);
      peta.setData({ sensor, posko });
      if (peta.activePosko) peta.setActivePosko(peta.activePosko);
    } catch (_) {}
  }

  async function init() {
    renderThemeButton();
    renderLegend();
    S.hydrateIcons();
    setView("memuat");
    try {
      const [layers, sum, warn, hujan] = await Promise.all([S.PetaSiaga.fetchLayers(), S.api("/api/summary"), S.api("/api/peringatan?active_only=true"), S.api("/api/prakiraan-hujan").catch(() => null)]);
      st.data = layers; st.hujan = hujan; st.summary = sum; st.warnings = urutBahaya(warn.items);
      peta.setData(layers);
      const b = peta.studyBounds();
      if (b) peta.map.fitBounds(b, isMobile() ? { paddingTopLeft: [10, 150], paddingBottomRight: [10, Math.round(window.innerHeight * 0.45)] } : { paddingTopLeft: [420, 100], paddingBottomRight: [80, 30] });
      renderBanner();
      setView("cari");
    } catch (e) {
      st.loadError = e.message;
      setView("gagalMuat");
    } finally {
      $("#loading-pill").classList.add("is-done");
    }
    setInterval(() => { if (!document.hidden) refreshWarnings(); }, 30000);
    setInterval(() => { if (!document.hidden) refreshLayers(); }, 60000);
    setInterval(() => { if (!document.hidden && st.warnings.length > 1) { st.warnIdx = (st.warnIdx + 1) % st.warnings.length; renderBanner(); } }, 9000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { refreshWarnings(); refreshLayers(); } });
  }

  window.addEventListener("resize", S.debounce(() => peta.invalidate(), 200));
  init();
})();
