/**
 * BPBD Kota Surakarta WebGIS — Shared Full-Viewport Leaflet Spatial Engine
 * Mendukung Dark/Light Basemap, 4 Layer Geometri, Rute Evakuasi, Radius ST_DWithin,
 * Sempadan ST_Buffer(200), dan Leaflet.draw Polygon Editor untuk Petugas BPBD.
 */
window.BPBD = window.BPBD || {};

(function (BPBD) {
    "use strict";

    const SOLO_CENTER = [-7.568, 110.842];
    const SOLO_ZOOM = 13;

    let map = null;
    let osmBasemap = null;

    // Layer groups
    let zonaGroup = null;
    let sempadanGroup = null;
    let sungaiGroup = null;
    let awasRouteGroup = null;
    let citizenRouteGroup = null;
    let radiusGroup = null;
    let poskoGroup = null;
    let sensorGroup = null;
    let drawnItems = null;
    let drawControl = null;
    let activeDrawHandler = null;
    let tempPickMarker = null;

    const sensorMarkers = new Map();
    const poskoMarkers = new Map();
    const zonaLayers = new Map();

    const highlightState = {
        evacPoskoIds: new Set(),
        radiusPoskoIds: new Set(),
        citizenTargetPoskoId: null,
        mapClickMode: null, // null | "warga-pick" | "admin-posko" | "admin-sensor" | "admin-zona-buffer"
        onMapPickCallback: null,
        onPolygonDrawnCallback: null,
    };

    // =========================================================================
    // INIT MAP (OpenStreetMap Standar — Tanpa API Key; Dark Mode via CSS Filter)
    // =========================================================================
    function init() {
        osmBasemap = L.tileLayer(
            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
            {
                maxZoom: 19,
                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors | BPBD Kota Surakarta',
            }
        );

        map = L.map("map", {
            center: SOLO_CENTER,
            zoom: SOLO_ZOOM,
            layers: [osmBasemap],
            zoomControl: false,
        });

        L.control.zoom({ position: "bottomright" }).addTo(map);

        zonaGroup = L.layerGroup().addTo(map);
        sempadanGroup = L.layerGroup();
        sungaiGroup = L.layerGroup().addTo(map);
        radiusGroup = L.layerGroup().addTo(map);
        awasRouteGroup = L.layerGroup().addTo(map);
        citizenRouteGroup = L.layerGroup().addTo(map);
        poskoGroup = L.layerGroup().addTo(map);
        sensorGroup = L.layerGroup().addTo(map);

        // Leaflet.draw FeatureGroup & Control (tampil hanya saat Admin di Modul Manajemen Zona)
        drawnItems = new L.FeatureGroup();
        map.addLayer(drawnItems);

        drawControl = new L.Control.Draw({
            position: "topright",
            edit: {
                featureGroup: drawnItems,
                remove: true,
            },
            draw: {
                polygon: {
                    allowIntersection: false,
                    showArea: true,
                    shapeOptions: {
                        color: "#E87A24",
                        fillColor: "#E87A24",
                        fillOpacity: 0.35,
                        weight: 2.5,
                    },
                },
                polyline: false,
                rectangle: false,
                circle: false,
                marker: false,
                circlemarker: false,
            },
        });
        map.addControl(drawControl);

        map.on(L.Draw.Event.CREATED, (e) => {
            drawnItems.clearLayers();
            drawnItems.addLayer(e.layer);
            const geojson = e.layer.toGeoJSON().geometry;
            if (typeof highlightState.onPolygonDrawnCallback === "function") {
                highlightState.onPolygonDrawnCallback(geojson);
            }
        });

        // Unified Map Click Handler (for Citizen pick & Admin point pick)
        map.on("click", (e) => {
            if (highlightState.mapClickMode && typeof highlightState.onMapPickCallback === "function") {
                highlightState.onMapPickCallback(e.latlng, highlightState.mapClickMode);
            }
        });

        setBasemapByTheme(BPBD.state.theme);
    }

    // =========================================================================
    // THEME BASEMAP SWITCH (Dikendalikan otomatis oleh CSS [data-theme] pada .leaflet-tile-pane)
    // =========================================================================
    function setBasemapByTheme(theme) {
        if (!map) return;
        const pane = map.getPane("tilePane");
        if (pane) {
            pane.style.filter =
                theme === "dark"
                    ? "invert(100%) hue-rotate(180deg) brightness(92%) contrast(90%)"
                    : "none";
        }
    }

    // =========================================================================
    // CUSTOM MARKER ICONS
    // =========================================================================
    function makeSensorIcon(status, jenisSungai) {
        const isAwas = status === "AWAS";
        // Sensor anak sungai berbentuk kotak; sensor sungai utama tetap lingkaran
        const bentuk = jenisSungai === "ANAK_SUNGAI" ? " shape-kotak" : "";
        const html = isAwas
            ? `<div class="sensor-pin-wrap">
                   <span class="sensor-pulse-2"></span>
                   <span class="sensor-pulse-1"></span>
                   <span class="sensor-pin-core st-AWAS${bentuk}"></span>
               </div>`
            : `<div class="sensor-pin-wrap">
                   <span class="sensor-pin-core st-${BPBD.escapeHtml(status)}${bentuk}"></span>
               </div>`;

        return L.divIcon({
            className: "",
            html,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
            popupAnchor: [0, -14],
        });
    }

    function makePoskoIcon(idPosko) {
        const isTarget =
            highlightState.citizenTargetPoskoId === idPosko ||
            (BPBD.state.pov === "admin" && highlightState.evacPoskoIds.has(idPosko));
        const isInRadius = highlightState.radiusPoskoIds.has(idPosko);

        let cls = "posko-pin-box";
        let ring = "";
        if (isTarget) {
            cls += " is-evac-target";
            ring = `<span class="posko-target-ring"></span>`;
        } else if (isInRadius) {
            cls += " is-in-radius";
        }

        const svg = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 10.5L12 3l9 7.5"></path>
                <path d="M5 9.5V20h14V9.5"></path>
                <path d="M12 11v6"></path>
                <path d="M9 14h6"></path>
            </svg>`;

        return L.divIcon({
            className: "",
            html: `<div class="posko-pin-wrap">${ring}<div class="${cls}">${svg}</div></div>`,
            iconSize: [32, 32],
            iconAnchor: [16, 16],
            popupAnchor: [0, -16],
        });
    }

    function makeCitizenIcon() {
        return L.divIcon({
            className: "",
            html: `<div class="citizen-pin-wrap"><span class="citizen-pin-halo"></span><span class="citizen-pin-core"></span></div>`,
            iconSize: [38, 38],
            iconAnchor: [19, 19],
            popupAnchor: [0, -18],
        });
    }

    // =========================================================================
    // LAYER LOADERS
    // =========================================================================
    async function loadSungai() {
        const geojson = await BPBD.apiFetch("/api/layers/sungai");
        sungaiGroup.clearLayers();

        const isAnak = (f) => f.properties.jenis_sungai === "ANAK_SUNGAI";

        // Bayangan lebar hanya untuk sungai utama (Bengawan Solo)
        L.geoJSON(geojson, {
            filter: (f) => !isAnak(f),
            style: { color: "#38BDF8", weight: 8, opacity: 0.28, lineCap: "round" },
            interactive: false,
        }).addTo(sungaiGroup);

        L.geoJSON(geojson, {
            // Sungai utama: biru tebal. Anak sungai: biru muda, tipis, putus-putus halus
            style: (f) =>
                isAnak(f)
                    ? { color: "#7DD3FC", weight: 2.2, opacity: 0.9, dashArray: "6, 4", lineCap: "round" }
                    : { color: "#0EA5E9", weight: 3.8, opacity: 0.95, lineCap: "round" },
            onEachFeature: (feature, layer) => {
                const p = feature.properties;
                layer.on("click", (e) => {
                    if (highlightState.mapClickMode && highlightState.onMapPickCallback) {
                        L.DomEvent.stopPropagation(e);
                        highlightState.onMapPickCallback(e.latlng, highlightState.mapClickMode);
                    }
                });
                layer.bindPopup(`
                    <div class="p-3.5">
                        <div class="text-[10px] font-extrabold uppercase tracking-wider" style="color: #38BDF8;">${p.jenis_sungai === "ANAK_SUNGAI" ? "Anak Sungai" : "Sungai Utama"} (LineString)</div>
                        <h4 class="font-display font-bold text-sm mt-0.5">${BPBD.escapeHtml(p.nama_sungai)}</h4>
                        <div class="mt-2 pt-2 border-t text-xs flex justify-between" style="border-color: var(--border-hairline);">
                            <span style="color: var(--text-secondary);">Panjang Ruas</span>
                            <strong class="font-mono-code">${BPBD.formatNumber(p.panjang_km, 2)} km</strong>
                        </div>
                    </div>
                `);
            },
        }).addTo(sungaiGroup);
    }

    async function loadZonaRawan() {
        const geojson = await BPBD.apiFetch("/api/layers/zona-rawan");
        BPBD.state.zonas = geojson.features;
        zonaGroup.clearLayers();
        zonaLayers.clear();

        L.geoJSON(geojson, {
            style: (feature) => {
                const p = feature.properties;
                const hex = p.warna_hex || "#E87A24";
                const op = Number(p.opasitas || 0.35);
                return {
                    color: hex,
                    weight: 2,
                    fillColor: hex,
                    fillOpacity: op,
                };
            },
            onEachFeature: (feature, layer) => {
                const p = feature.properties;
                zonaLayers.set(p.id_zona, layer);

                layer.on("mouseover", () => {
                    if (!highlightState.mapClickMode) {
                        layer.setStyle({ weight: 3, fillOpacity: Math.min(0.75, Number(p.opasitas || 0.35) + 0.16) });
                    }
                });
                layer.on("mouseout", () => {
                    layer.setStyle({ weight: 2, fillOpacity: Number(p.opasitas || 0.35) });
                });
                layer.on("click", (e) => {
                    if (highlightState.mapClickMode && highlightState.onMapPickCallback) {
                        L.DomEvent.stopPropagation(e);
                        layer.closePopup();
                        highlightState.onMapPickCallback(e.latlng, highlightState.mapClickMode);
                    }
                });

                layer.bindPopup(`
                    <div class="p-3.5 w-[250px]">
                        <div class="flex items-center justify-between gap-2 mb-1">
                            <span class="text-[10px] font-extrabold uppercase tracking-wider" style="color: var(--text-muted);">Zona Rawan Banjir</span>
                            <span class="pill-status pill-${BPBD.escapeHtml(p.tingkat)}">${BPBD.escapeHtml(p.tingkat)}</span>
                        </div>
                        <h4 class="font-display font-bold text-xs leading-snug">${BPBD.escapeHtml(p.nama_zona)}</h4>
                        <div class="mt-2.5 pt-2 border-t text-xs space-y-1" style="border-color: var(--border-hairline);">
                            <div class="flex justify-between">
                                <span style="color: var(--text-secondary);">Luas (ST_Area)</span>
                                <strong class="font-mono-code">${BPBD.formatNumber(p.luas_ha, 2)} Ha</strong>
                            </div>
                            <div class="flex justify-between items-center">
                                <span style="color: var(--text-secondary);">Warna Peta</span>
                                <span class="inline-flex items-center gap-1.5 font-mono-code text-[11px]">
                                    <span class="w-3 h-3 rounded-full inline-block" style="background:${BPBD.escapeHtml(p.warna_hex)};"></span>
                                    ${BPBD.escapeHtml(p.warna_hex)}
                                </span>
                            </div>
                        </div>
                    </div>
                `);
            },
        }).addTo(zonaGroup);
    }

    function buildSensorPopup(p) {
        const isAdmin = BPBD.state.pov === "admin";
        const zonaTag = p.dalam_zona_rawan
            ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full" style="background: var(--bpbd-orange-soft); color: var(--bpbd-orange);">Dalam Zona ${BPBD.escapeHtml(p.tingkat_zona)}</span>`
            : `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full" style="background: var(--bg-inset); color: var(--text-secondary);">Di Luar Zona Rawan</span>`;

        const adminControls = isAdmin
            ? `<div class="mt-3 pt-2.5 border-t space-y-2" style="border-color: var(--border-hairline);">
                   <div class="text-[10px] font-extrabold uppercase tracking-wider" style="color: var(--bpbd-orange);">Kontrol Cepat BPBD</div>
                   <div class="grid grid-cols-2 gap-1.5">
                       <select id="pop-s-status-${p.id_sensor}" class="tactical-input !py-1.5 text-xs">
                           <option value="NORMAL"  ${p.status === "NORMAL" ? "selected" : ""}>NORMAL</option>
                           <option value="WASPADA" ${p.status === "WASPADA" ? "selected" : ""}>WASPADA</option>
                           <option value="SIAGA"   ${p.status === "SIAGA" ? "selected" : ""}>SIAGA</option>
                           <option value="AWAS"    ${p.status === "AWAS" ? "selected" : ""}>AWAS</option>
                       </select>
                       <input id="pop-s-tma-${p.id_sensor}" type="number" min="0" max="1000" value="${p.ketinggian_air_cm}" class="tactical-input !py-1.5 font-mono-code text-xs" placeholder="cm" />
                   </div>
                   <button type="button" onclick="window.BPBD.Admin.quickUpdateSensorPopup(${p.id_sensor})" class="w-full tactical-btn-primary py-1.5 text-[11px]">
                       Update Status &amp; TMA
                   </button>
               </div>`
            : "";

        return `
            <div class="p-3.5 w-[260px]">
                <div class="flex items-center justify-between gap-2 mb-1">
                    <span class="font-mono-code text-[10px]" style="color: var(--text-muted);">SENSOR #${p.id_sensor}</span>
                    <span class="pill-status pill-${BPBD.escapeHtml(p.status)}">${BPBD.escapeHtml(p.status)}</span>
                </div>
                <h4 class="font-display font-bold text-sm leading-snug">${BPBD.escapeHtml(p.nama_sensor)}</h4>
                <div class="text-[10.5px] mt-0.5" style="color: var(--text-secondary);">${p.jenis_sungai === "ANAK_SUNGAI" ? "Sensor anak sungai" : "Sensor sungai utama"}${p.nama_sungai ? " &middot; " + BPBD.escapeHtml(p.nama_sungai) : ""}</div>
                <div class="mt-2 flex items-baseline justify-between rounded-xl px-3 py-2" style="background: var(--bg-inset);">
                    <span class="text-[11px]" style="color: var(--text-secondary);">Tinggi Muka Air</span>
                    <span class="font-display text-xl font-bold" style="color: ${p.status === "AWAS" ? "#F87171" : "var(--bpbd-orange)"};">${p.ketinggian_air_cm} <small class="text-xs font-normal">cm</small></span>
                </div>
                <div class="mt-2 flex items-center justify-between gap-2">
                    ${zonaTag}
                    <span class="text-[10px]" style="color: var(--text-muted);">${BPBD.formatTimeAgo(p.waktu_update)}</span>
                </div>
                ${adminControls}
            </div>
        `;
    }

    async function loadSensors() {
        const geojson = await BPBD.apiFetch("/api/layers/sensor");
        BPBD.state.sensors = geojson.features;
        sensorGroup.clearLayers();
        sensorMarkers.clear();

        geojson.features.forEach((f) => {
            const p = f.properties;
            const marker = L.marker([p.lat, p.lon], {
                icon: makeSensorIcon(p.status, p.jenis_sungai),
                zIndexOffset: p.status === "AWAS" ? 900 : 400,
            });
            marker.bindPopup(() => buildSensorPopup(p), { maxWidth: 300 });
            marker.addTo(sensorGroup);
            sensorMarkers.set(p.id_sensor, marker);
        });
    }

    function buildPoskoPopup(p) {
        const pct = Math.min(100, Math.round(p.persen_terisi || 0));
        const origin = BPBD.Warga && BPBD.Warga.getCitizenPoint ? BPBD.Warga.getCitizenPoint() : null;
        const gmapsUrl = origin
            ? `https://www.google.com/maps/dir/?api=1&origin=${origin.lat.toFixed(6)},${origin.lon.toFixed(6)}&destination=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&travelmode=driving`
            : `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&travelmode=driving`;

        return `
            <div class="p-3.5 w-[250px]">
                <div class="flex items-center justify-between gap-2 mb-1">
                    <span class="text-[10px] font-extrabold uppercase tracking-wider" style="color: var(--bpbd-orange);">Posko Evakuasi #${p.id_posko}</span>
                    <span class="font-mono-code text-[10.5px] font-bold">${p.sisa_kapasitas} sisa</span>
                </div>
                <h4 class="font-display font-bold text-sm leading-snug">${BPBD.escapeHtml(p.nama_posko)}</h4>
                <div class="mt-2.5 space-y-1">
                    <div class="flex justify-between text-[11px]">
                        <span style="color: var(--text-secondary);">Terisi / Kapasitas</span>
                        <strong class="font-mono-code">${p.terisi} / ${p.kapasitas} jiwa (${pct}%)</strong>
                    </div>
                    <div class="w-full h-2 rounded-full overflow-hidden" style="background: var(--bg-inset);">
                        <div class="h-full rounded-full" style="width:${pct}%; background:${pct >= 90 ? "#D92B2B" : "#E87A24"};"></div>
                    </div>
                </div>
                <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" class="mt-3 w-full py-2 px-3 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5" style="background: var(--bpbd-orange); color: #12151C;">
                    Buka Rute di Google Maps →
                </a>
            </div>
        `;
    }

    async function loadPoskos() {
        const geojson = await BPBD.apiFetch("/api/layers/posko");
        BPBD.state.poskos = geojson.features;
        renderPoskoMarkers();
    }

    function renderPoskoMarkers() {
        poskoGroup.clearLayers();
        poskoMarkers.clear();

        BPBD.state.poskos.forEach((f) => {
            const p = f.properties;
            const isTarget =
                highlightState.citizenTargetPoskoId === p.id_posko ||
                (BPBD.state.pov === "admin" && highlightState.evacPoskoIds.has(p.id_posko));
            const isInRadius = highlightState.radiusPoskoIds.has(p.id_posko);

            const marker = L.marker([p.lat, p.lon], {
                icon: makePoskoIcon(p.id_posko),
                zIndexOffset: isTarget ? 880 : isInRadius ? 600 : 320,
            });
            marker.bindPopup(() => buildPoskoPopup(p), { maxWidth: 290 });

            if (isTarget) {
                marker.bindTooltip(`POSKO TUJUAN: ${p.nama_posko}`, {
                    permanent: true,
                    direction: "top",
                    offset: [0, -18],
                    className: "posko-tooltip-evac",
                });
            }

            marker.addTo(poskoGroup);
            poskoMarkers.set(p.id_posko, marker);
        });
    }

    // =========================================================================
    // SEMPADAN SUNGAI 200 M (QUERY 4: ST_Buffer)
    // =========================================================================
    async function toggleSempadan(forceState = null) {
        const next = forceState !== null ? forceState : !BPBD.state.sempadanVisible;
        BPBD.state.sempadanVisible = next;

        if (next) {
            const data = await BPBD.apiFetch("/api/analisis/sempadan-sungai?jarak=200");
            sempadanGroup.clearLayers();
            L.geoJSON(data, {
                style: {
                    color: "#06B6D4",
                    weight: 2,
                    dashArray: "6, 6",
                    fillColor: "#06B6D4",
                    fillOpacity: 0.2,
                },
                onEachFeature: (feature, layer) => {
                    const p = feature.properties;
                    layer.on("click", (e) => {
                        if (highlightState.mapClickMode && highlightState.onMapPickCallback) {
                            L.DomEvent.stopPropagation(e);
                            layer.closePopup();
                            highlightState.onMapPickCallback(e.latlng, highlightState.mapClickMode);
                        }
                    });
                    layer.bindPopup(`
                        <div class="p-3">
                            <div class="text-[10px] font-extrabold uppercase tracking-wider text-cyan-400">Query 4 • ST_Buffer(alur, 200)</div>
                            <h4 class="font-display font-bold text-sm mt-0.5">Sempadan ${BPBD.escapeHtml(p.nama_sungai)}</h4>
                            <p class="text-xs mt-1.5">Luas sempadan 200 m: <strong class="font-mono-code">${BPBD.formatNumber(p.luas_sempadan_ha, 2)} Ha</strong></p>
                        </div>
                    `);
                },
            }).addTo(sempadanGroup);
            if (!map.hasLayer(sempadanGroup)) map.addLayer(sempadanGroup);
            BPBD.showToast(`Sempadan Sungai 200 m ditampilkan (${BPBD.formatNumber(data.metadata.total_luas_sempadan_ha, 2)} Ha).`, "info");
        } else {
            if (map.hasLayer(sempadanGroup)) map.removeLayer(sempadanGroup);
        }

        // Sync toggle buttons in both POVs
        ["warga-btn-sempadan", "admin-toggle-sempadan"].forEach((id) => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.style.borderColor = next ? "#06B6D4" : "";
                btn.style.color = next ? "#22D3EE" : "";
            }
        });
    }

    // =========================================================================
    // RUTE EVAKUASI SENSOR AWAS (QUERY 3: KNN <-> + ST_MakeLine)
    // =========================================================================
    async function loadAwasRoutes() {
        const data = await BPBD.apiFetch("/api/analisis/posko-terdekat-awas");
        BPBD.state.awasRoutes = data.items;
        highlightState.evacPoskoIds.clear();
        awasRouteGroup.clearLayers();

        data.items.forEach((r) => {
            highlightState.evacPoskoIds.add(r.id_posko);

            const line = L.geoJSON(r.garis_geojson, {
                style: {
                    color: "#D92B2B",
                    weight: 3,
                    opacity: 0.9,
                    dashArray: "7, 7",
                    className: "evac-line-dash",
                },
            });
            line.bindPopup(`
                <div class="p-3">
                    <div class="text-[10px] font-extrabold uppercase text-red-400">Rute Evakuasi Sensor AWAS (ST_MakeLine)</div>
                    <div class="text-xs mt-1 space-y-1">
                        <div>Sensor: <strong>${BPBD.escapeHtml(r.nama_sensor)} (${r.ketinggian_air_cm} cm)</strong></div>
                        <div>Posko Terdekat: <strong class="text-emerald-400">${BPBD.escapeHtml(r.nama_posko)}</strong></div>
                        <div>Jarak Lurus: <strong class="font-mono-code">${BPBD.formatDistance(r.jarak_meter)}</strong></div>
                    </div>
                </div>
            `);
            line.addTo(awasRouteGroup);

            const midLat = (r.sensor_lat + r.posko_lat) / 2;
            const midLon = (r.sensor_lon + r.posko_lon) / 2;
            L.marker([midLat, midLon], {
                interactive: false,
                zIndexOffset: 920,
                icon: L.divIcon({
                    className: "",
                    html: `<div class="route-pill-awas">${BPBD.formatNumber(r.jarak_meter, 0)} m</div>`,
                    iconSize: [74, 24],
                    iconAnchor: [37, 12],
                }),
            }).addTo(awasRouteGroup);
        });

        updateAwasLayerVisibility();
        renderPoskoMarkers();
    }

    function updateAwasLayerVisibility() {
        if (!map) return;
        const shouldShow = BPBD.state.pov === "admin" && BPBD.state.awasLinesVisible;
        if (shouldShow) {
            if (!map.hasLayer(awasRouteGroup)) map.addLayer(awasRouteGroup);
        } else {
            if (map.hasLayer(awasRouteGroup)) map.removeLayer(awasRouteGroup);
        }

        const btn = document.getElementById("admin-toggle-awas-lines");
        if (btn) {
            btn.style.borderColor = BPBD.state.awasLinesVisible ? "#D92B2B" : "";
            btn.style.color = BPBD.state.awasLinesVisible ? "#F87171" : "";
        }
    }

    function toggleAwasLines() {
        BPBD.state.awasLinesVisible = !BPBD.state.awasLinesVisible;
        updateAwasLayerVisibility();
    }

    // =========================================================================
    // CITIZEN EVACUATION VISUALIZATION (DRAGGABLE PIN + ROUTE + RADIUS)
    // =========================================================================
    function renderCitizenLocationAndRoute(lat, lon, nearestData, onDragEnd) {
        citizenRouteGroup.clearLayers();

        const marker = L.marker([lat, lon], {
            icon: makeCitizenIcon(),
            draggable: true,
            zIndexOffset: 960,
        });
        marker.bindTooltip("Lokasi Anda (geser untuk ubah)", { direction: "top", offset: [0, -18] });
        marker.on("dragend", () => {
            const pos = marker.getLatLng();
            if (typeof onDragEnd === "function") onDragEnd(pos.lat, pos.lng);
        });
        marker.addTo(citizenRouteGroup);

        if (nearestData && nearestData.garis_geojson) {
            highlightState.citizenTargetPoskoId = nearestData.id_posko;

            L.geoJSON(nearestData.garis_geojson, {
                style: {
                    color: "#E87A24",
                    weight: 4.5,
                    opacity: 0.96,
                    dashArray: "9, 7",
                    className: "evac-line-dash",
                },
            }).addTo(citizenRouteGroup);

            const lewatJembatan = nearestData.jembatan_lat !== null && nearestData.jembatan_lat !== undefined;
            if (lewatJembatan) {
                // Tandai jembatan yang dipakai untuk menyeberang Bengawan Solo
                L.circleMarker([nearestData.jembatan_lat, nearestData.jembatan_lon], {
                    radius: 8, color: "#FFFFFF", weight: 2.5, fillColor: "#E87A24", fillOpacity: 1,
                })
                    .bindTooltip(`Menyeberang lewat ${nearestData.nama_jembatan}`, { direction: "top", permanent: true, offset: [0, -8] })
                    .addTo(citizenRouteGroup);
            }

            const midLat = lewatJembatan ? nearestData.jembatan_lat : (lat + nearestData.posko_lat) / 2;
            const midLon = lewatJembatan ? nearestData.jembatan_lon : (lon + nearestData.posko_lon) / 2;
            L.marker([midLat, midLon], {
                interactive: false,
                zIndexOffset: 980,
                icon: L.divIcon({
                    className: "",
                    html: `<div class="route-pill-warga">EVAKUASI • ${BPBD.formatDistance(nearestData.jarak_meter)}</div>`,
                    iconSize: [148, 26],
                    iconAnchor: [74, 13],
                }),
            }).addTo(citizenRouteGroup);

            const bounds = L.latLngBounds([lat, lon], [nearestData.posko_lat, nearestData.posko_lon]);
            if (lewatJembatan) bounds.extend([nearestData.jembatan_lat, nearestData.jembatan_lon]);
            map.fitBounds(bounds, { paddingTopLeft: [420, 120], paddingBottomRight: [80, 90], maxZoom: 15 });
        } else {
            highlightState.citizenTargetPoskoId = null;
        }

        renderPoskoMarkers();
    }

    function renderRadiusCircle(lat, lon, radiusMeters, matchedPoskoIds = []) {
        radiusGroup.clearLayers();
        highlightState.radiusPoskoIds.clear();
        matchedPoskoIds.forEach((id) => highlightState.radiusPoskoIds.add(id));

        if (lat !== null && lon !== null) {
            L.circle([lat, lon], {
                radius: radiusMeters,
                color: "#E87A24",
                weight: 2,
                dashArray: "6, 5",
                fillColor: "#E87A24",
                fillOpacity: 0.12,
                interactive: false,
            }).addTo(radiusGroup);
        }
        renderPoskoMarkers();
    }

    function clearCitizenOverlays() {
        citizenRouteGroup.clearLayers();
        radiusGroup.clearLayers();
        highlightState.citizenTargetPoskoId = null;
        highlightState.radiusPoskoIds.clear();
        renderPoskoMarkers();
    }

    // =========================================================================
    // INTERACTIVE MAP PICKING & LEAFLET.DRAW HELPERS (ADMIN & WARGA)
    // =========================================================================
    function setMapPickMode(mode, callback) {
        highlightState.mapClickMode = mode;
        highlightState.onMapPickCallback = callback || null;
        const mapEl = document.getElementById("map");
        if (mapEl) {
            mapEl.classList.toggle("map-pick-cursor", Boolean(mode));
        }
    }

    function showTempPickPin(lat, lon, label = "Titik dipilih") {
        if (tempPickMarker) {
            map.removeLayer(tempPickMarker);
        }
        tempPickMarker = L.circleMarker([lat, lon], {
            radius: 9,
            color: "#FFFFFF",
            weight: 3,
            fillColor: "#E87A24",
            fillOpacity: 1,
        })
            .bindTooltip(label, { permanent: true, direction: "top" })
            .addTo(map);
    }

    function clearTempPickPin() {
        if (tempPickMarker) {
            map.removeLayer(tempPickMarker);
            tempPickMarker = null;
        }
    }

    function startPolygonDraw(colorHex, opacity, onDrawn) {
        highlightState.onPolygonDrawnCallback = onDrawn;
        if (activeDrawHandler) {
            try {
                activeDrawHandler.disable();
            } catch (_) {}
        }
        activeDrawHandler = new L.Draw.Polygon(map, {
            allowIntersection: false,
            showArea: true,
            shapeOptions: {
                color: colorHex || "#E87A24",
                fillColor: colorHex || "#E87A24",
                fillOpacity: Number(opacity || 0.35),
                weight: 2.5,
            },
        });
        activeDrawHandler.enable();
    }

    function clearDrawnPolygons() {
        if (drawnItems) drawnItems.clearLayers();
        if (activeDrawHandler) {
            try {
                activeDrawHandler.disable();
            } catch (_) {}
            activeDrawHandler = null;
        }
    }

    function flyToPoint(lat, lon, zoom = 15) {
        if (map) map.flyTo([lat, lon], zoom, { duration: 0.65 });
    }

    function focusSensor(idSensor) {
        const m = sensorMarkers.get(idSensor);
        if (m) {
            map.flyTo(m.getLatLng(), 15, { duration: 0.65 });
            setTimeout(() => m.openPopup(), 450);
        }
    }

    function focusPosko(idPosko) {
        const m = poskoMarkers.get(idPosko);
        if (m) {
            map.flyTo(m.getLatLng(), 15, { duration: 0.65 });
            setTimeout(() => m.openPopup(), 450);
        }
    }

    function focusZona(idZona) {
        const l = zonaLayers.get(idZona);
        if (l) {
            map.fitBounds(l.getBounds(), { padding: [80, 80], maxZoom: 14 });
            setTimeout(() => l.openPopup(), 400);
        }
    }

    function invalidateSize() {
        if (map) setTimeout(() => map.invalidateSize(), 120);
    }

    async function refreshAllLayers() {
        await Promise.all([loadSungai(), loadZonaRawan(), loadPoskos(), loadSensors()]);
        await loadAwasRoutes();
    }

    BPBD.MapEngine = {
        init,
        setBasemapByTheme,
        refreshAllLayers,
        loadZonaRawan,
        loadSensors,
        loadPoskos,
        loadAwasRoutes,
        toggleSempadan,
        toggleAwasLines,
        updateAwasLayerVisibility,
        renderCitizenLocationAndRoute,
        renderRadiusCircle,
        clearCitizenOverlays,
        setMapPickMode,
        showTempPickPin,
        clearTempPickPin,
        startPolygonDraw,
        clearDrawnPolygons,
        flyToPoint,
        focusSensor,
        focusPosko,
        focusZona,
        invalidateSize,
    };
})(window.BPBD);
