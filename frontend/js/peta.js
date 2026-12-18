/* =========================================================================
   SIAGA Banjir Solo Raya — modul peta Leaflet bersama (warga & petugas)
   ========================================================================= */
(function () {
  "use strict";
  const S = window.SIAGA;
  const L = window.L;

  /* ---------- Basemap ---------- */
  const ATTR_OSM = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
  // Tile OpenStreetMap tidak butuh API key. Mode "theme" diberi filter CSS agar senada
  // dengan desain (krem untuk tema terang, gelap untuk tema gelap); "osm" tampil apa adanya.
  const OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  const BASEMAPS = {
    theme: {
      light: { url: OSM_URL, attr: ATTR_OSM, cls: "tiles-theme" },
      dark: { url: OSM_URL, attr: ATTR_OSM, cls: "tiles-theme" },
    },
    osm: {
      light: { url: OSM_URL, attr: ATTR_OSM, cls: "tiles-osm" },
      dark: { url: OSM_URL, attr: ATTR_OSM, cls: "tiles-osm" },
    },
  };

  /* ---------- Pola arsir zona (SVG <pattern> global) ---------- */
  let defsSvg = null;
  const patternCache = new Set();
  function hatchUrl(hex, theme) {
    const color = (hex || "#E87A24").toUpperCase();
    const id = `hatch-${theme}-${color.slice(1)}`;
    if (!defsSvg) {
      defsSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      defsSvg.setAttribute("width", "0");
      defsSvg.setAttribute("height", "0");
      defsSvg.setAttribute("aria-hidden", "true");
      defsSvg.style.position = "absolute";
      defsSvg.innerHTML = "<defs></defs>";
      document.body.appendChild(defsSvg);
    }
    if (!patternCache.has(id)) {
      const bgA = theme === "dark" ? 0.2 : 0.16;
      const lnA = theme === "dark" ? 0.75 : 0.6;
      defsSvg.firstChild.insertAdjacentHTML(
        "beforeend",
        `<pattern id="${id}" patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(45)">
           <rect width="7" height="7" fill="${color}" fill-opacity="${bgA}"/>
           <line x1="0" y1="0" x2="0" y2="7" stroke="${color}" stroke-opacity="${lnA}" stroke-width="1.6"/>
         </pattern>`
      );
      patternCache.add(id);
    }
    return `url(#${id})`;
  }

  /* ---------- Ikon penanda ---------- */
  const POSKO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"><path d="M12 4 21 20H3Z"/></svg>';
  /* Sensor Bengawan Solo = belah ketupat; sensor anak sungai = kotak */
  function sensorIcon(status, selected, jenis) {
    const st = String(status || "NORMAL").toUpperCase();
    const anak = String(jenis || "").toUpperCase() === "ANAK_SUNGAI";
    return L.divIcon({
      className: "mk",
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      html: `<div class="mk-sensor mk-sensor--${st.toLowerCase()}${anak ? " mk-sensor--anak" : ""} ${selected ? "is-selected" : ""}" style="--c:${S.STATUS_COLOR[st] || S.STATUS_COLOR.NORMAL}"><div class="mk-sensor__shape"></div></div>`,
    });
  }
  function poskoIcon(p, active) {
    const penuh = Number(p.sisa_kapasitas) <= 0;
    return L.divIcon({
      className: "mk",
      iconSize: [22, 22],
      iconAnchor: [11, 11],
      html: `<div class="mk-posko ${active ? "mk-posko--active" : ""} ${penuh ? "mk-posko--penuh" : ""}">${POSKO_SVG}</div>`,
    });
  }
  const userIcon = () => L.divIcon({ className: "mk", iconSize: [28, 28], iconAnchor: [14, 14], html: '<div class="mk-user"></div>' });
  const pinIcon = () => L.divIcon({
    className: "mk", iconSize: [26, 34], iconAnchor: [13, 33],
    html: '<div class="mk-pin"><svg viewBox="0 0 26 34"><path class="pin-body" d="M13 0C5.8 0 0 5.6 0 12.6 0 22 13 34 13 34s13-12 13-21.4C26 5.6 20.2 0 13 0Z"/><circle class="pin-dot" cx="13" cy="12.5" r="4.6"/></svg></div>',
  });

  /* ---------- Popup sensor (layar W08) ---------- */
  function gaugeHtml(cm) {
    const v = Number(cm || 0);
    const level = v >= S.AMBANG.AWAS ? 3 : v >= S.AMBANG.SIAGA ? 2 : v >= S.AMBANG.WASPADA ? 1 : 0;
    const segs = ["g-normal", "g-waspada", "g-siaga", "g-awas"].map((c, i) => `<span class="${c} ${i === level ? "on" : ""}" style="${i !== level ? `background:${["#2E9B6A", "#E3B21C", "#E87A24", "#D92B2B"][i]}33` : ""}"></span>`).join("");
    return `<div class="gauge-bar">${segs}</div><div class="gauge-labels"><span>Normal</span><span>Waspada</span><span>Siaga</span><span>Awas</span></div>`;
  }
  S.sensorPopupHtml = function (p) {
    const st = String(p.status || "NORMAL").toUpperCase();
    const valColor = st === "AWAS" ? "var(--red)" : st === "SIAGA" ? "var(--orange-ink)" : st === "WASPADA" ? "var(--yellow-ink)" : "var(--green-ink)";
    return `
      <div class="sensor-pop">
        <div class="sensor-pop__head"><span class="chip chip--${st.toLowerCase()}">${st}</span><span class="sensor-pop__time">${S.esc(S.fmt.timeAgo(p.waktu_update))}</span></div>
        <h3 class="sensor-pop__name">${S.esc(p.nama_sensor)}</h3>
        <div class="sensor-pop__value"><strong style="color:${valColor}">${S.fmt.num(p.ketinggian_air_cm)}</strong><span>cm tinggi air</span></div>
        ${gaugeHtml(p.ketinggian_air_cm)}
        <div class="sensor-pop__meta">${p.jenis_sungai === "ANAK_SUNGAI" ? "Sensor anak sungai" : "Sensor sungai utama"}${p.nama_sungai ? ` · ${S.esc(p.nama_sungai)}` : ""}${p.dalam_zona_rawan && p.tingkat_zona ? ` · zona rawan ${S.esc(S.fmt.title(p.tingkat_zona))}` : ""}</div>
      </div>`;
  };
  S.gaugeHtml = gaugeHtml;

  /* =====================================================================
     Kelas PetaSiaga
     ===================================================================== */
  class PetaSiaga {
    constructor(el, opts = {}) {
      this.opts = Object.assign({ interactive: true, attribution: true, scale: false, minZoom: 10, maxZoom: 18 }, opts);
      this.theme = S.theme.current();
      this.basemapKind = "theme";
      this.data = { sungai: null, zona: null, sensor: null, posko: null };
      this.visible = { sensor: true, posko: true, zona: true, sungai: true };
      this.handlers = { sensor: null, posko: null, zona: null, map: null };
      this.sensorMarkers = new Map();
      this.poskoMarkers = new Map();
      this.zonaLayers = new Map();

      const it = this.opts.interactive;
      this.map = L.map(el, {
        zoomControl: false,
        attributionControl: this.opts.attribution,
        minZoom: this.opts.minZoom,
        maxZoom: this.opts.maxZoom,
        dragging: it, scrollWheelZoom: it, doubleClickZoom: it, touchZoom: it, boxZoom: it, keyboard: it,
        zoomSnap: 0.25,
        preferCanvas: false,
      }).setView([-7.575, 110.835], 13);
      if (this.opts.attribution) this.map.attributionControl.setPrefix(false);
      if (this.opts.scale) L.control.scale({ metric: true, imperial: false, position: "bottomleft" }).addTo(this.map);

      const mk = (name, z) => { const p = this.map.createPane(name); p.style.zIndex = z; return p; };
      mk("zona", 380); mk("sempadan", 390); mk("sungai", 400); mk("rute", 420); mk("radius", 410);

      this.groups = {
        zona: L.layerGroup().addTo(this.map),
        sempadan: L.layerGroup().addTo(this.map),
        sungai: L.layerGroup().addTo(this.map),
        radius: L.layerGroup().addTo(this.map),
        rute: L.layerGroup().addTo(this.map),
        posko: L.layerGroup().addTo(this.map),
        sensor: L.layerGroup().addTo(this.map),
        overlay: L.layerGroup().addTo(this.map),
      };
      this.setBasemap("theme");
      this.map.on("click", (e) => this.handlers.map && this.handlers.map(e));
      this._onTheme = (e) => { this.theme = e.detail; this.setBasemap(this.basemapKind); this.restyle(); };
      document.addEventListener("siaga:theme", this._onTheme);
    }

    on(kind, fn) { this.handlers[kind] = fn; return this; }

    setBasemap(kind) {
      this.basemapKind = kind in BASEMAPS ? kind : "theme";
      const cfg = BASEMAPS[this.basemapKind][this.theme];
      if (this.tiles) this.map.removeLayer(this.tiles);
      this.tiles = L.tileLayer(cfg.url, { attribution: cfg.attr, className: cfg.cls, maxZoom: 19 }).addTo(this.map);
    }

    /* ---------- Data ---------- */
    static async fetchLayers() {
      const [sungai, zona, sensor, posko] = await Promise.all([
        S.api("/api/layers/sungai"), S.api("/api/layers/zona-rawan"), S.api("/api/layers/sensor"), S.api("/api/layers/posko"),
      ]);
      return { sungai, zona, sensor, posko };
    }

    setData(data) {
      Object.assign(this.data, data);
      if (data.sungai) this.renderSungai();
      if (data.zona) this.renderZona();
      if (data.posko) this.renderPosko();
      if (data.sensor) this.renderSensor();
    }

    riverColors() {
      return this.theme === "dark"
        ? { casing: "#1D3A55", main: "#3F8FD0", anak: "#5A8FC2" }
        : { casing: "#A8C9DF", main: "#3D7FB0", anak: "#7FA9C9" };
    }

    renderSungai() {
      const g = this.groups.sungai; g.clearLayers();
      if (!this.data.sungai) return;
      const c = this.riverColors();
      const feats = this.data.sungai.features || [];
      feats.filter((f) => f.properties.jenis_sungai !== "UTAMA").forEach((f) => {
        L.geoJSON(f, { pane: "sungai", interactive: false, style: { color: c.anak, weight: 2.4, opacity: 0.95, dashArray: "6 4", lineCap: "round" } }).addTo(g);
      });
      feats.filter((f) => f.properties.jenis_sungai === "UTAMA").forEach((f) => {
        L.geoJSON(f, { pane: "sungai", interactive: false, style: { color: c.casing, weight: 9, opacity: 0.9, lineCap: "round" } }).addTo(g);
        L.geoJSON(f, { pane: "sungai", interactive: false, style: { color: c.main, weight: 3.5, opacity: 1, lineCap: "round" } }).addTo(g);
      });
      if (!this.visible.sungai) this.map.removeLayer(g);
    }

    zonaStyle(p, highlight) {
      const color = p.warna_hex || S.TINGKAT_COLOR[p.tingkat] || "#E87A24";
      return {
        pane: "zona", color, weight: highlight ? 2.5 : 1.4, opacity: 0.9,
        fillColor: hatchUrl(color, this.theme), fillOpacity: Math.min(1, Math.max(0.25, Number(p.opasitas || 0.35) * 2.6)),
        className: "zona-path",
      };
    }

    renderZona() {
      const g = this.groups.zona; g.clearLayers(); this.zonaLayers.clear();
      if (!this.data.zona) return;
      (this.data.zona.features || []).forEach((f) => {
        const lyr = L.geoJSON(f, { style: () => this.zonaStyle(f.properties) });
        lyr.on("click", (e) => { if (this.handlers.zona) { L.DomEvent.stopPropagation(e); this.handlers.zona(f.properties, e); } });
        lyr.addTo(g);
        this.zonaLayers.set(f.properties.id_zona, lyr);
      });
    }

    highlightZona(id) {
      this.zonaLayers.forEach((lyr, zid) => {
        const f = this.data.zona.features.find((x) => x.properties.id_zona === zid);
        lyr.setStyle(this.zonaStyle(f.properties, zid === id));
      });
    }

    renderSensor() {
      const g = this.groups.sensor; g.clearLayers(); this.sensorMarkers.clear();
      if (!this.data.sensor) return;
      (this.data.sensor.features || []).forEach((f) => {
        const p = f.properties;
        const m = L.marker([p.lat, p.lon], { icon: sensorIcon(p.status, false, p.jenis_sungai), keyboard: true, title: p.nama_sensor, zIndexOffset: S.statusRank(p.status) * 100 + 500 });
        m.on("click", (e) => { if (this.handlers.sensor) this.handlers.sensor(p, m, e); });
        m.addTo(g);
        this.sensorMarkers.set(p.id_sensor, m);
      });
    }

    renderPosko(activeId) {
      const g = this.groups.posko; g.clearLayers(); this.poskoMarkers.clear();
      if (!this.data.posko) return;
      (this.data.posko.features || []).forEach((f) => {
        const p = f.properties;
        const m = L.marker([p.lat, p.lon], { icon: poskoIcon(p, p.id_posko === activeId), keyboard: true, title: p.nama_posko, zIndexOffset: p.id_posko === activeId ? 900 : 0 });
        m.on("click", (e) => { if (this.handlers.posko) this.handlers.posko(p, m, e); });
        m.addTo(g);
        this.poskoMarkers.set(p.id_posko, m);
      });
    }

    setActivePosko(id) { this.activePosko = id; this.renderPosko(id); }

    restyle() {
      this.renderSungai();
      this.renderZona();
      if (this._sempadanGeo) this.showSempadan(this._sempadanGeo);
    }

    setVisible(kind, on) {
      this.visible[kind] = on;
      const g = this.groups[kind];
      if (!g) return;
      if (on && !this.map.hasLayer(g)) g.addTo(this.map);
      if (!on && this.map.hasLayer(g)) this.map.removeLayer(g);
    }

    /* ---------- Sempadan (Query 4) ---------- */
    showSempadan(geojson) {
      this._sempadanGeo = geojson;
      const g = this.groups.sempadan; g.clearLayers();
      const blue = this.theme === "dark" ? "#7FA9C9" : "#3D7FB0";
      L.geoJSON(geojson, { pane: "sempadan", interactive: false, style: { color: blue, weight: 1.6, dashArray: "5 5", fillColor: blue, fillOpacity: 0.13 } }).addTo(g);
    }
    hideSempadan() { this._sempadanGeo = null; this.groups.sempadan.clearLayers(); }

    /* ---------- Rute, radius, lokasi ---------- */
    clearRoute() { this.groups.rute.clearLayers(); }
    drawRoute(latlngs, { color = "#E87A24", weight = 3, dash = "7 7", label, labelClass = "map-label--orange", labelAt = 0.5 } = {}) {
      const line = L.polyline(latlngs, { pane: "rute", color, weight, dashArray: dash, lineCap: "round", interactive: false }).addTo(this.groups.rute);
      if (label) {
        const i = Math.min(latlngs.length - 1, Math.max(0, Math.floor((latlngs.length - 1) * labelAt)));
        const a = latlngs[i], b = latlngs[Math.min(latlngs.length - 1, i + 1)];
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        L.tooltip({ permanent: true, direction: "center", className: `map-label ${labelClass}`, interactive: false }).setLatLng(mid).setContent(S.esc(label)).addTo(this.groups.rute);
      }
      return line;
    }
    addLabel(latlng, text, { cls = "", offset = [0, -14], direction = "top", group = "rute" } = {}) {
      return L.tooltip({ permanent: true, direction, offset, className: `map-label ${cls}`, interactive: false }).setLatLng(latlng).setContent(S.esc(text)).addTo(this.groups[group]);
    }

    drawRadius(latlng, meters) {
      const g = this.groups.radius; g.clearLayers();
      L.circle(latlng, { pane: "radius", radius: meters, color: "#E87A24", weight: 1.6, dashArray: "6 6", fillColor: "#E87A24", fillOpacity: 0.08, interactive: false }).addTo(g);
      return g;
    }
    clearRadius() { this.groups.radius.clearLayers(); }

    setUser(latlng, { pin = false, label = "Lokasi Anda" } = {}) {
      const g = this.groups.overlay; g.clearLayers();
      if (!latlng) return;
      const m = L.marker(latlng, { icon: pin ? pinIcon() : userIcon(), interactive: false, zIndexOffset: 1200 }).addTo(g);
      if (label) L.tooltip({ permanent: true, direction: "top", offset: pin ? [0, -36] : [0, -16], className: "map-label map-label--caps", interactive: false }).setLatLng(latlng).setContent(S.esc(label)).addTo(g);
      return m;
    }

    /* ---------- Kamera ---------- */
    studyBounds() {
      const b = L.latLngBounds([]);
      const add = (fc) => fc && (fc.features || []).forEach((f) => { try { b.extend(L.geoJSON(f).getBounds()); } catch (_) {} });
      add(this.data.zona);
      if (this.data.sensor) this.data.sensor.features.forEach((f) => b.extend([f.properties.lat, f.properties.lon]));
      if (this.data.posko) this.data.posko.features.forEach((f) => b.extend([f.properties.lat, f.properties.lon]));
      return b.isValid() ? b : null;
    }
    fitStudy(padding = [40, 40], opts = {}) {
      const b = this.studyBounds();
      if (b) this.map.fitBounds(b, Object.assign({ padding }, opts));
    }
    fitPoints(latlngs, opts = {}) {
      const b = L.latLngBounds(latlngs);
      if (b.isValid()) this.map.fitBounds(b, Object.assign({ padding: [60, 60], maxZoom: 16 }, opts));
    }
    invalidate() { setTimeout(() => this.map.invalidateSize(), 30); }

    sensorById(id) { return (this.data.sensor?.features || []).map((f) => f.properties).find((p) => p.id_sensor === id); }
    poskoById(id) { return (this.data.posko?.features || []).map((f) => f.properties).find((p) => p.id_posko === id); }
  }

  S.PetaSiaga = PetaSiaga;
  S.sensorIcon = sensorIcon;
  S.poskoIcon = poskoIcon;
  S.POSKO_SVG = POSKO_SVG;

  /* ---------- Posisi sensor sepanjang sungai utama (KM hulu → hilir) ---------- */
  S.chainage = function (sungaiFC, sensors) {
    const main = (sungaiFC?.features || []).find((f) => f.properties.jenis_sungai === "UTAMA");
    if (!main) return [];
    let lines = main.geometry.type === "MultiLineString" ? main.geometry.coordinates : [main.geometry.coordinates];
    let coords = lines.reduce((a, b) => (b.length > a.length ? b : a), []); // [lon, lat]
    // Bengawan Solo di wilayah studi mengalir dari selatan (Sukoharjo) ke utara (Karanganyar): hulu = lintang paling selatan
    if (coords[0][1] > coords[coords.length - 1][1]) coords = coords.slice().reverse();
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + S.haversine([coords[i - 1][1], coords[i - 1][0]], [coords[i][1], coords[i][0]]));
    const kx = Math.cos((coords[0][1] * Math.PI) / 180);
    return sensors.map((s) => {
      let best = { d: Infinity, ch: 0 };
      for (let i = 1; i < coords.length; i++) {
        const ax = coords[i - 1][0] * kx, ay = coords[i - 1][1], bx = coords[i][0] * kx, by = coords[i][1];
        const px = s.lon * kx, py = s.lat;
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1e-12;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        const qx = ax + t * dx, qy = ay + t * dy;
        const d = (px - qx) ** 2 + (py - qy) ** 2;
        if (d < best.d) best = { d, ch: cum[i - 1] + t * (cum[i] - cum[i - 1]) };
      }
      return Object.assign({}, s, { km: best.ch / 1000 });
    }).sort((a, b) => a.km - b.km);
  };
})();
