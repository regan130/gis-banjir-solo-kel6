/**
 * BPBD Kota Surakarta WebGIS — POV 2: Command Center & Bento Dashboard Admin
 * 4 Modul:
 *   1. Overview & Peta Taktis (Bento Grid ala Udp.)
 *   2. Manajemen Spasial (Zona Rawan Leaflet.draw + Color Picker, Posko, Sensor)
 *   3. Statistik & Grafik Sensor / Evakuasi (Chart.js + Tabel Q1 & Q5)
 *   4. Broadcast Early Warning System (peringatan_dini)
 */
window.BPBD = window.BPBD || {};

(function (BPBD) {
    "use strict";

    let currentModule = "overview";
    let currentMgmtTab = "zona";
    let zonaGeomMode = "draw"; // "draw" | "buffer"
    let pendingDrawnPolygon = null;

    // Chart.js instances
    let chartAllSensors = null;
    let chartSensorTrend = null;
    let chartPoskoEvac = null;

    // Custom Chart.js Plugin: Garis Batas Ambang Waspada (150), Siaga (200), Awas (250)
    const thresholdLinesPlugin = {
        id: "bpbdThresholdLines",
        afterDatasetsDraw(chart) {
            const { ctx, chartArea, scales } = chart;
            if (!chartArea || !scales.y) return;
            const lines = [
                { val: 150, label: "Waspada 150cm", color: "#FACC15" },
                { val: 200, label: "Siaga 200cm", color: "#E87A24" },
                { val: 250, label: "Awas 250cm", color: "#D92B2B" },
            ];
            ctx.save();
            lines.forEach((ln) => {
                const y = scales.y.getPixelForValue(ln.val);
                if (y >= chartArea.top && y <= chartArea.bottom) {
                    ctx.beginPath();
                    ctx.setLineDash([5, 4]);
                    ctx.lineWidth = 1.4;
                    ctx.strokeStyle = ln.color;
                    ctx.moveTo(chartArea.left, y);
                    ctx.lineTo(chartArea.right, y);
                    ctx.stroke();

                    ctx.fillStyle = ln.color;
                    ctx.font = "700 10px 'JetBrains Mono', monospace";
                    ctx.fillText(ln.label, chartArea.right - 92, y - 4);
                }
            });
            ctx.restore();
        },
    };

    // =========================================================================
    // SWITCH 4 MODUL VIA SLIM LEFT ICON RAIL
    // =========================================================================
    function switchModule(moduleName) {
        currentModule = moduleName;

        document.querySelectorAll("[data-admin-module]").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.adminModule === moduleName);
        });

        document.querySelectorAll(".admin-module").forEach((sec) => {
            sec.classList.toggle("hidden", sec.id !== `admin-mod-${moduleName}`);
        });

        // Tampilkan Leaflet.draw toolbar hanya saat di Modul Manajemen Zona
        const drawActive = moduleName === "manajemen" && currentMgmtTab === "zona";
        document.body.classList.toggle("admin-draw-active", drawActive);

        // Hentikan mode klik peta sementara saat pindah modul
        BPBD.MapEngine.setMapPickMode(null, null);
        BPBD.MapEngine.clearTempPickPin();

        if (moduleName === "overview") {
            refreshOverview();
            BPBD.MapEngine.invalidateSize();
        } else if (moduleName === "manajemen") {
            renderMgmtLists();
            BPBD.MapEngine.invalidateSize();
        } else if (moduleName === "statistik") {
            loadStatistikModule();
        } else if (moduleName === "broadcast") {
            loadBroadcastModule();
        }
    }

    // =========================================================================
    // MODUL 1: OVERVIEW & PETA TAKTIS (HERO + CRITICAL NOTCH + 4 BENTO STATS)
    // =========================================================================
    async function refreshOverview() {
        try {
            const [sum, warnRes] = await Promise.all([
                BPBD.apiFetch("/api/summary"),
                BPBD.apiFetch("/api/peringatan?active_only=true"),
            ]);
            BPBD.state.summary = sum;
            BPBD.state.activeWarnings = warnRes.items || [];

            // Badge peringatan di rail
            const railBadge = document.getElementById("rail-warning-badge");
            if (sum.active_warnings_count > 0) {
                railBadge.textContent = sum.active_warnings_count;
                railBadge.classList.remove("hidden");
            } else {
                railBadge.classList.add("hidden");
            }

            // Hero status & counts
            const stEl = document.getElementById("admin-highest-status");
            stEl.className = `pill-status pill-${sum.status_siaga_tertinggi}`;
            stEl.textContent = sum.status_siaga_tertinggi;

            document.getElementById("ov-cnt-awas").textContent = sum.sensor_awas;
            document.getElementById("ov-cnt-siaga").textContent = sum.sensor_siaga;
            document.getElementById("ov-cnt-waspada").textContent = sum.sensor_waspada;
            document.getElementById("ov-cnt-normal").textContent = sum.sensor_normal;
            document.getElementById("ov-sensor-in-zone").textContent = `${sum.sensor_dalam_zona} / ${sum.total_sensor} titik`;

            // Active Warning Mini-Card
            if (BPBD.state.activeWarnings.length > 0) {
                const w = BPBD.state.activeWarnings[0];
                document.getElementById("ov-warning-title").textContent = `[${w.tingkat_bahaya}] ${w.judul}`;
                document.getElementById("ov-warning-wilayah").textContent = w.wilayah_terdampak;
            } else {
                document.getElementById("ov-warning-title").textContent = "Belum ada siaran peringatan aktif.";
                document.getElementById("ov-warning-wilayah").textContent = "Gunakan Modul Broadcast EWS untuk mengirim peringatan ke warga.";
            }

            // Bottom-Left Critical Highlight Card (Narukami Island tribute!)
            const top = sum.sensor_tertinggi;
            if (top) {
                document.getElementById("ov-critical-name").textContent = top.nama_sensor;
                document.getElementById("ov-critical-meta").textContent = `TMA ${top.ketinggian_air_cm} cm • Status ${top.status} • ${BPBD.formatTimeAgo(top.waktu_update)}`;
                document.getElementById("ov-critical-posko").textContent = top.nearest_posko_nama
                    ? `Posko terdekat: ${top.nearest_posko_nama} (${BPBD.formatDistance(top.nearest_jarak_meter)})`
                    : "Posko terdekat: —";
                document.getElementById("btn-focus-critical").dataset.sensorId = top.id_sensor;
            }

            // Bottom-Right 2x2 Bento Stat Cards (Exact Udp. 4-Card Grid!)
            document.getElementById("stat-tma-max").textContent = top ? `${top.ketinggian_air_cm} cm` : "—";
            document.getElementById("stat-tma-sensor").textContent = top ? top.nama_sensor : "—";

            document.getElementById("stat-evac-total").textContent = BPBD.formatNumber(sum.total_terevakuasi);
            document.getElementById("stat-evac-sub").textContent = `dari ${BPBD.formatNumber(sum.total_kapasitas_posko)} jiwa (${sum.persen_okupansi}%)`;

            document.getElementById("stat-kritis-total").textContent = `${sum.sensor_kritis_count} Titik`;
            document.getElementById("stat-kritis-sub").textContent = `${sum.sensor_awas} AWAS • ${sum.sensor_siaga} SIAGA`;

            document.getElementById("stat-luas-ha").textContent = `${BPBD.formatNumber(sum.total_luas_zona_ha, 0)} Ha`;
            document.getElementById("stat-luas-sub").textContent = `${sum.total_zona_rawan} Zona • ST_Area`;
        } catch (err) {
            BPBD.showToast(`Gagal memuat ringkasan BPBD: ${err.message}`, "danger");
        }
    }

    // =========================================================================
    // MODUL 2: MANAJEMEN SPASIAL (ZONA RAWAN, POSKO, SENSOR)
    // =========================================================================
    function switchMgmtTab(tabName) {
        currentMgmtTab = tabName;
        document.querySelectorAll("[data-mgmt-tab]").forEach((btn) => {
            const active = btn.dataset.mgmtTab === tabName;
            btn.style.background = active ? "var(--bpbd-orange)" : "transparent";
            btn.style.color = active ? "#12151C" : "var(--text-secondary)";
        });
        document.querySelectorAll(".mgmt-pane").forEach((p) => {
            p.classList.toggle("hidden", p.id !== `mgmt-pane-${tabName}`);
        });
        document.body.classList.toggle("admin-draw-active", currentModule === "manajemen" && tabName === "zona");
        BPBD.MapEngine.setMapPickMode(null, null);
        BPBD.MapEngine.clearTempPickPin();
        renderMgmtLists();
    }

    function setZonaGeomMode(mode) {
        zonaGeomMode = mode;
        const drawBox = document.getElementById("zona-mode-draw-box");
        const bufBox = document.getElementById("zona-mode-buffer-box");
        const btnDraw = document.getElementById("btn-geom-mode-draw");
        const btnBuf = document.getElementById("btn-geom-mode-buffer");

        drawBox.classList.toggle("hidden", mode !== "draw");
        bufBox.classList.toggle("hidden", mode !== "buffer");

        btnDraw.style.background = mode === "draw" ? "var(--bpbd-orange)" : "var(--bg-card-elevated)";
        btnDraw.style.color = mode === "draw" ? "#12151C" : "var(--text-secondary)";
        btnBuf.style.background = mode === "buffer" ? "var(--bpbd-orange)" : "var(--bg-card-elevated)";
        btnBuf.style.color = mode === "buffer" ? "#12151C" : "var(--text-secondary)";
    }

    function resetZonaForm() {
        document.getElementById("zona-edit-id").value = "";
        document.getElementById("form-zona-heading").textContent = "Tambah Zona Rawan Baru";
        document.getElementById("btn-submit-zona").textContent = "Simpan Zona Rawan ke PostGIS";
        document.getElementById("btn-zona-cancel-edit").classList.add("hidden");
        document.getElementById("zona-geom-section").classList.remove("hidden");
        document.getElementById("zona-nama").value = "";
        document.getElementById("zona-tingkat").value = "SEDANG";
        document.getElementById("zona-warna").value = "#E87A24";
        document.getElementById("zona-warna-hex").textContent = "#E87A24";
        document.getElementById("zona-opasitas").value = "0.35";
        document.getElementById("zona-opasitas-val").textContent = "0.35";
        pendingDrawnPolygon = null;
        document.getElementById("zona-draw-status").textContent =
            "Belum ada poligon digambar. Klik tombol di atas lalu klik titik-titik sudut di peta.";
        BPBD.MapEngine.clearDrawnPolygons();
        BPBD.MapEngine.clearTempPickPin();
    }

    function renderMgmtLists() {
        // 1. Daftar Zona Rawan
        const zonas = BPBD.state.zonas || [];
        document.getElementById("mgmt-zona-count").textContent = `${zonas.length} Zona`;
        const zList = document.getElementById("mgmt-zona-list");
        zList.innerHTML = zonas
            .map((f) => {
                const p = f.properties;
                return `
                <div class="rounded-2xl p-3 border space-y-2" style="background: var(--bg-card-elevated); border-color: var(--border-hairline);">
                    <div class="flex items-start justify-between gap-2">
                        <div class="flex items-start gap-2 min-w-0">
                            <span class="w-4 h-4 rounded-md shrink-0 mt-0.5 border border-white/30" style="background:${BPBD.escapeHtml(p.warna_hex)};"></span>
                            <div class="min-w-0">
                                <div class="text-xs font-bold leading-snug cursor-pointer hover:underline" data-focus-zona="${p.id_zona}">${BPBD.escapeHtml(p.nama_zona)}</div>
                                <div class="flex items-center gap-2 mt-1">
                                    <span class="pill-status pill-${BPBD.escapeHtml(p.tingkat)} !text-[9px] !py-0.5">${BPBD.escapeHtml(p.tingkat)}</span>
                                    <span class="font-mono-code text-[10.5px]" style="color: var(--text-secondary);">${BPBD.formatNumber(p.luas_ha, 2)} Ha</span>
                                </div>
                            </div>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                            <button type="button" data-edit-zona="${p.id_zona}" class="tactical-btn-ghost px-2 py-1 text-[10px]">Edit</button>
                            <button type="button" data-del-zona="${p.id_zona}" class="tactical-btn-ghost px-2 py-1 text-[10px] hover:!text-red-400">Hapus</button>
                        </div>
                    </div>
                </div>`;
            })
            .join("");

        zList.querySelectorAll("[data-focus-zona]").forEach((el) => {
            el.addEventListener("click", () => BPBD.MapEngine.focusZona(Number(el.dataset.focusZona)));
        });
        zList.querySelectorAll("[data-edit-zona]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const id = Number(btn.dataset.editZona);
                const found = zonas.find((z) => z.properties.id_zona === id);
                if (!found) return;
                const p = found.properties;
                document.getElementById("zona-edit-id").value = p.id_zona;
                document.getElementById("form-zona-heading").textContent = `Edit Zona #${p.id_zona} (Warna & Tingkat)`;
                document.getElementById("btn-submit-zona").textContent = "Perbarui Zona Rawan";
                document.getElementById("btn-zona-cancel-edit").classList.remove("hidden");
                document.getElementById("zona-geom-section").classList.add("hidden");
                document.getElementById("zona-nama").value = p.nama_zona;
                document.getElementById("zona-tingkat").value = p.tingkat;
                document.getElementById("zona-warna").value = p.warna_hex;
                document.getElementById("zona-warna-hex").textContent = p.warna_hex.toUpperCase();
                document.getElementById("zona-opasitas").value = p.opasitas;
                document.getElementById("zona-opasitas-val").textContent = Number(p.opasitas).toFixed(2);
                BPBD.MapEngine.focusZona(id);
            });
        });
        zList.querySelectorAll("[data-del-zona]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const id = Number(btn.dataset.delZona);
                if (!confirm(`Hapus Zona Rawan #${id} dari PostGIS?`)) return;
                try {
                    await BPBD.apiFetch(`/api/admin/zona-rawan/${id}`, { method: "DELETE" });
                    await Promise.all([BPBD.MapEngine.loadZonaRawan(), BPBD.MapEngine.loadSensors(), refreshOverview()]);
                    renderMgmtLists();
                    BPBD.showToast("Zona rawan berhasil dihapus.", "success");
                } catch (err) {
                    BPBD.showToast(`Gagal menghapus zona: ${err.message}`, "danger");
                }
            });
        });

        // 2. Daftar Posko Evakuasi
        const poskos = BPBD.state.poskos || [];
        document.getElementById("mgmt-posko-count").textContent = `${poskos.length} Posko`;
        const pList = document.getElementById("mgmt-posko-list");
        pList.innerHTML = poskos
            .map((f) => {
                const p = f.properties;
                const pct = Math.min(100, Math.round(p.persen_terisi || 0));
                return `
                <div class="rounded-2xl p-3 border space-y-2" style="background: var(--bg-card-elevated); border-color: var(--border-hairline);">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <div class="text-xs font-bold truncate cursor-pointer hover:underline" data-focus-posko="${p.id_posko}">${BPBD.escapeHtml(p.nama_posko)}</div>
                            <div class="text-[10.5px] font-mono-code mt-0.5" style="color: var(--text-secondary);">Terisi ${p.terisi}/${p.kapasitas} jiwa (${pct}%)</div>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                            <button type="button" data-edit-posko="${p.id_posko}" class="tactical-btn-ghost px-2 py-1 text-[10px]">Edit</button>
                            <button type="button" data-del-posko="${p.id_posko}" class="tactical-btn-ghost px-2 py-1 text-[10px] hover:!text-red-400">Hapus</button>
                        </div>
                    </div>
                    <div class="w-full h-1.5 rounded-full overflow-hidden" style="background: var(--bg-inset);">
                        <div class="h-full rounded-full" style="width:${pct}%; background:${pct >= 90 ? "#D92B2B" : "#E87A24"};"></div>
                    </div>
                </div>`;
            })
            .join("");

        pList.querySelectorAll("[data-focus-posko]").forEach((el) => {
            el.addEventListener("click", () => BPBD.MapEngine.focusPosko(Number(el.dataset.focusPosko)));
        });
        pList.querySelectorAll("[data-edit-posko]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const id = Number(btn.dataset.editPosko);
                const found = poskos.find((x) => x.properties.id_posko === id);
                if (!found) return;
                const p = found.properties;
                document.getElementById("posko-edit-id").value = p.id_posko;
                document.getElementById("form-posko-heading").textContent = `Edit Posko #${p.id_posko}`;
                document.getElementById("btn-submit-posko").textContent = "Perbarui Data Posko";
                document.getElementById("btn-posko-cancel-edit").classList.remove("hidden");
                document.getElementById("posko-nama").value = p.nama_posko;
                document.getElementById("posko-kapasitas").value = p.kapasitas;
                document.getElementById("posko-terisi").value = p.terisi;
                document.getElementById("posko-lat").value = p.lat.toFixed(6);
                document.getElementById("posko-lon").value = p.lon.toFixed(6);
                BPBD.MapEngine.focusPosko(id);
            });
        });
        pList.querySelectorAll("[data-del-posko]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const id = Number(btn.dataset.delPosko);
                if (!confirm(`Hapus Posko #${id}?`)) return;
                try {
                    await BPBD.apiFetch(`/api/admin/posko/${id}`, { method: "DELETE" });
                    await Promise.all([BPBD.MapEngine.loadPoskos(), BPBD.MapEngine.loadAwasRoutes(), refreshOverview()]);
                    renderMgmtLists();
                    BPBD.showToast("Posko evakuasi dihapus.", "success");
                } catch (err) {
                    BPBD.showToast(`Gagal menghapus posko: ${err.message}`, "danger");
                }
            });
        });

        // 3. Daftar Sensor TMA
        const sensors = BPBD.state.sensors || [];
        document.getElementById("mgmt-sensor-count").textContent = `${sensors.length} Sensor`;
        const sList = document.getElementById("mgmt-sensor-list");
        sList.innerHTML = sensors
            .map((f) => {
                const p = f.properties;
                return `
                <div class="rounded-2xl p-3 border space-y-2" style="background: var(--bg-card-elevated); border-color: var(--border-hairline);">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <div class="text-xs font-bold truncate cursor-pointer hover:underline" data-focus-sensor="${p.id_sensor}">${BPBD.escapeHtml(p.nama_sensor)}</div>
                            <div class="flex items-center gap-2 mt-1">
                                <span class="pill-status pill-${BPBD.escapeHtml(p.status)} !text-[9px] !py-0.5">${BPBD.escapeHtml(p.status)}</span>
                                <span class="font-mono-code text-[11px] font-bold" style="color: var(--bpbd-orange);">${p.ketinggian_air_cm} cm</span>
                                ${p.dalam_zona_rawan ? `<span class="text-[9.5px]" style="color: var(--text-muted);">• Di Zona</span>` : ""}
                            </div>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                            <button type="button" data-edit-sensor="${p.id_sensor}" class="tactical-btn-ghost px-2 py-1 text-[10px]">Edit</button>
                            <button type="button" data-del-sensor="${p.id_sensor}" class="tactical-btn-ghost px-2 py-1 text-[10px] hover:!text-red-400">Hapus</button>
                        </div>
                    </div>
                </div>`;
            })
            .join("");

        sList.querySelectorAll("[data-focus-sensor]").forEach((el) => {
            el.addEventListener("click", () => BPBD.MapEngine.focusSensor(Number(el.dataset.focusSensor)));
        });
        sList.querySelectorAll("[data-edit-sensor]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const id = Number(btn.dataset.editSensor);
                const found = sensors.find((x) => x.properties.id_sensor === id);
                if (!found) return;
                const p = found.properties;
                document.getElementById("sensor-edit-id").value = p.id_sensor;
                document.getElementById("form-sensor-heading").textContent = `Edit Sensor #${p.id_sensor}`;
                document.getElementById("btn-submit-sensor").textContent = "Perbarui Sensor TMA";
                document.getElementById("btn-sensor-cancel-edit").classList.remove("hidden");
                document.getElementById("sensor-nama").value = p.nama_sensor;
                document.getElementById("sensor-status").value = p.status;
                document.getElementById("sensor-tma").value = p.ketinggian_air_cm;
                document.getElementById("sensor-lat").value = p.lat.toFixed(6);
                document.getElementById("sensor-lon").value = p.lon.toFixed(6);
                BPBD.MapEngine.focusSensor(id);
            });
        });
        sList.querySelectorAll("[data-del-sensor]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const id = Number(btn.dataset.delSensor);
                if (!confirm(`Hapus Sensor #${id}?`)) return;
                try {
                    await BPBD.apiFetch(`/api/admin/sensor/${id}`, { method: "DELETE" });
                    await Promise.all([BPBD.MapEngine.loadSensors(), BPBD.MapEngine.loadAwasRoutes(), refreshOverview()]);
                    renderMgmtLists();
                    BPBD.showToast("Sensor TMA dihapus.", "success");
                } catch (err) {
                    BPBD.showToast(`Gagal menghapus sensor: ${err.message}`, "danger");
                }
            });
        });
    }

    async function quickUpdateSensorPopup(idSensor) {
        const statusEl = document.getElementById(`pop-s-status-${idSensor}`);
        const tmaEl = document.getElementById(`pop-s-tma-${idSensor}`);
        if (!statusEl || !tmaEl) return;

        try {
            const res = await BPBD.apiFetch(`/api/sensor/${idSensor}/status`, {
                method: "PATCH",
                body: JSON.stringify({
                    status: statusEl.value,
                    ketinggian_air_cm: Number(tmaEl.value),
                }),
            });
            await Promise.all([BPBD.MapEngine.loadSensors(), BPBD.MapEngine.loadAwasRoutes(), refreshOverview()]);
            if (currentModule === "manajemen") renderMgmtLists();
            if (res.status_baru === "AWAS" && res.posko_terdekat) {
                BPBD.showToast(
                    `${res.nama_sensor} -> AWAS (${res.ketinggian_air_cm} cm)! Posko terdekat: ${res.posko_terdekat.nama_posko} (${BPBD.formatDistance(res.posko_terdekat.jarak_meter)})`,
                    "danger"
                );
            } else {
                BPBD.showToast(`Sensor ${res.nama_sensor} diperbarui ke ${res.status_baru} (${res.ketinggian_air_cm} cm).`, "success");
            }
        } catch (err) {
            BPBD.showToast(`Gagal memperbarui sensor: ${err.message}`, "danger");
        }
    }

    // =========================================================================
    // MODUL 3: STATISTIK & GRAFIK CHART.JS + TABEL Q1 & Q5
    // =========================================================================
    function getChartColors() {
        const dark = BPBD.state.theme === "dark";
        return {
            text: dark ? "#CBD5E1" : "#1E2433",
            grid: dark ? "rgba(255,255,255,0.07)" : "rgba(30,36,51,0.09)",
            remainingBar: dark ? "rgba(148, 163, 184, 0.25)" : "rgba(30, 36, 51, 0.16)",
        };
    }

    async function loadStatistikModule(selectedSensorId = null) {
        try {
            const urlTren = selectedSensorId
                ? `/api/statistik/sensor-tren?id_sensor=${selectedSensorId}`
                : "/api/statistik/sensor-tren";

            const [trenData, evacData, q1Data, q5Data] = await Promise.all([
                BPBD.apiFetch(urlTren),
                BPBD.apiFetch("/api/statistik/evakuasi-posko"),
                BPBD.apiFetch("/api/analisis/sensor-dalam-zona"),
                BPBD.apiFetch("/api/analisis/luas-zona-rawan"),
            ]);

            renderSensorCharts(trenData);
            renderPoskoEvacChart(evacData);
            renderSpatialTables(q1Data, q5Data);
        } catch (err) {
            BPBD.showToast(`Gagal memuat statistik BPBD: ${err.message}`, "danger");
        }
    }

    function renderSensorCharts(data) {
        const c = getChartColors();
        const sensors = data.sensors || [];

        // Populate selector untuk tren historis
        const sel = document.getElementById("chart-sensor-select");
        sel.innerHTML = sensors
            .map(
                (s) =>
                    `<option value="${s.id_sensor}" ${s.id_sensor === data.selected_sensor_id ? "selected" : ""}>${BPBD.escapeHtml(s.nama_sensor)} (${s.ketinggian_air_cm} cm)</option>`
            )
            .join("");

        // Chart 1: Semua Sensor TMA (Bar)
        const ctxAll = document.getElementById("chart-sensor-all").getContext("2d");
        if (chartAllSensors) chartAllSensors.destroy();

        const barColors = sensors.map((s) => {
            if (s.status === "AWAS") return "#D92B2B";
            if (s.status === "SIAGA") return "#E87A24";
            if (s.status === "WASPADA") return "#FACC15";
            return "#10B981";
        });

        chartAllSensors = new Chart(ctxAll, {
            type: "bar",
            plugins: [thresholdLinesPlugin],
            data: {
                labels: sensors.map((s) => s.nama_sensor.replace(/^Sensor\s+/i, "")),
                datasets: [
                    {
                        label: "Tinggi Muka Air (cm)",
                        data: sensors.map((s) => s.ketinggian_air_cm),
                        backgroundColor: barColors,
                        borderRadius: 6,
                        maxBarThickness: 22,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                },
                scales: {
                    x: {
                        ticks: { color: c.text, font: { size: 10 }, maxRotation: 48, minRotation: 30 },
                        grid: { display: false },
                    },
                    y: {
                        beginAtZero: true,
                        suggestedMax: 300,
                        ticks: { color: c.text, font: { family: "JetBrains Mono", size: 10 } },
                        grid: { color: c.grid },
                    },
                },
            },
        });

        // Chart 2: Tren Historis Sensor Terpilih (Line)
        const ctxTrend = document.getElementById("chart-sensor-trend").getContext("2d");
        if (chartSensorTrend) chartSensorTrend.destroy();

        const hist = data.riwayat || [];
        chartSensorTrend = new Chart(ctxTrend, {
            type: "line",
            plugins: [thresholdLinesPlugin],
            data: {
                labels: hist.map((h) => {
                    const d = new Date(h.recorded_at);
                    return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
                }),
                datasets: [
                    {
                        label: "Tinggi Air (cm)",
                        data: hist.map((h) => h.ketinggian_air_cm),
                        borderColor: "#E87A24",
                        backgroundColor: "rgba(232, 122, 36, 0.18)",
                        borderWidth: 3,
                        pointRadius: 4.5,
                        pointBackgroundColor: "#D92B2B",
                        pointBorderColor: "#FFFFFF",
                        pointBorderWidth: 1.5,
                        tension: 0.32,
                        fill: true,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: {
                        ticks: { color: c.text, font: { family: "JetBrains Mono", size: 10 } },
                        grid: { display: false },
                    },
                    y: {
                        beginAtZero: true,
                        suggestedMax: 300,
                        ticks: { color: c.text, font: { family: "JetBrains Mono", size: 10 } },
                        grid: { color: c.grid },
                    },
                },
            },
        });
    }

    function renderPoskoEvacChart(data) {
        const c = getChartColors();
        const items = data.items || [];

        document.getElementById("chart-evac-summary").textContent =
            `${BPBD.formatNumber(data.total_terevakuasi)} / ${BPBD.formatNumber(data.total_kapasitas)} Jiwa (${data.persen_okupansi}%)`;

        // Populate quick update dropdown
        const sel = document.getElementById("quick-evac-posko");
        const prev = sel.value;
        sel.innerHTML = items
            .map((p) => `<option value="${p.id_posko}" data-terisi="${p.terisi}" data-kap="${p.kapasitas}">${BPBD.escapeHtml(p.nama_posko)} (${p.terisi}/${p.kapasitas})</option>`)
            .join("");
        if (prev && items.some((p) => String(p.id_posko) === prev)) {
            sel.value = prev;
        }
        syncQuickEvacInputs();

        const ctx = document.getElementById("chart-posko-evac").getContext("2d");
        if (chartPoskoEvac) chartPoskoEvac.destroy();

        chartPoskoEvac = new Chart(ctx, {
            type: "bar",
            data: {
                labels: items.map((p) => p.nama_posko.replace(/^Posko\s+/i, "")),
                datasets: [
                    {
                        label: "Warga Terevakuasi (Terisi)",
                        data: items.map((p) => p.terisi),
                        backgroundColor: "#E87A24",
                        borderRadius: 5,
                    },
                    {
                        label: "Sisa Kapasitas Tersedia",
                        data: items.map((p) => p.sisa_kapasitas),
                        backgroundColor: c.remainingBar,
                        borderRadius: 5,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        labels: { color: c.text, font: { size: 11, weight: "600" } },
                    },
                },
                scales: {
                    x: {
                        stacked: true,
                        ticks: { color: c.text, font: { size: 10 }, maxRotation: 45, minRotation: 28 },
                        grid: { display: false },
                    },
                    y: {
                        stacked: true,
                        beginAtZero: true,
                        ticks: { color: c.text, font: { family: "JetBrains Mono", size: 10 } },
                        grid: { color: c.grid },
                    },
                },
            },
        });
    }

    function syncQuickEvacInputs() {
        const sel = document.getElementById("quick-evac-posko");
        const opt = sel.options[sel.selectedIndex];
        if (!opt) return;
        document.getElementById("quick-evac-terisi").value = opt.dataset.terisi || 0;
        document.getElementById("quick-evac-kapasitas").value = opt.dataset.kap || 150;
    }

    function renderSpatialTables(q1, q5) {
        document.getElementById("stat-tbl-q1-badge").textContent = `${q1.total_sensor_dalam_zona} / ${q1.total_semua_sensor} Sensor`;
        document.getElementById("stat-tbody-q1").innerHTML = (q1.items || [])
            .map(
                (i) => `
                <tr>
                    <td class="py-2 pr-2 font-semibold">${BPBD.escapeHtml(i.nama_sensor)}</td>
                    <td class="py-2 px-2 font-mono-code font-bold">${i.ketinggian_air_cm} cm</td>
                    <td class="py-2 px-2"><span class="pill-status pill-${BPBD.escapeHtml(i.status)} !text-[9px]">${BPBD.escapeHtml(i.status)}</span></td>
                    <td class="py-2 pl-2"><span class="pill-status pill-${BPBD.escapeHtml(i.tingkat)} !text-[9px]">${BPBD.escapeHtml(i.tingkat)}</span></td>
                </tr>`
            )
            .join("");

        document.getElementById("stat-tbl-q5-badge").textContent = `${BPBD.formatNumber(q5.total_luas_ha, 2)} Ha`;
        document.getElementById("stat-tbody-q5").innerHTML = (q5.items || [])
            .map(
                (z) => `
                <tr>
                    <td class="py-2 pr-2 font-semibold flex items-center gap-2">
                        <span class="w-3 h-3 rounded-sm shrink-0" style="background:${BPBD.escapeHtml(z.warna_hex)};"></span>
                        <span>${BPBD.escapeHtml(z.nama_zona)}</span>
                    </td>
                    <td class="py-2 px-2"><span class="pill-status pill-${BPBD.escapeHtml(z.tingkat)} !text-[9px]">${BPBD.escapeHtml(z.tingkat)}</span></td>
                    <td class="py-2 pl-2 text-right font-mono-code font-bold">${BPBD.formatNumber(z.luas_ha, 2)} Ha</td>
                </tr>`
            )
            .join("");
    }

    function refreshChartsTheme() {
        if (BPBD.state.pov === "admin" && currentModule === "statistik") {
            loadStatistikModule();
        }
    }

    // =========================================================================
    // MODUL 4: BROADCAST EARLY WARNING SYSTEM (PERINGATAN_DINI)
    // =========================================================================
    async function loadBroadcastModule() {
        try {
            const res = await BPBD.apiFetch("/api/peringatan");
            BPBD.state.allWarnings = res.items || [];
            document.getElementById("bc-list-count").textContent = `${BPBD.state.allWarnings.length} Siaran`;

            const container = document.getElementById("bc-list-container");
            if (BPBD.state.allWarnings.length === 0) {
                container.innerHTML = `<div class="bento-card p-6 text-center text-xs" style="color: var(--text-muted);">Belum ada catatan peringatan dini.</div>`;
                return;
            }

            container.innerHTML = BPBD.state.allWarnings
                .map(
                    (w) => `
                    <div class="bento-card p-4 space-y-2.5 ${w.is_active ? "ring-1 ring-red-500/60" : "opacity-75"}">
                        <div class="flex items-start justify-between gap-2 flex-wrap">
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="pill-status pill-${BPBD.escapeHtml(w.tingkat_bahaya)}">${BPBD.escapeHtml(w.tingkat_bahaya)}</span>
                                <span class="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full ${w.is_active ? "bg-emerald-500/20 text-emerald-400" : "bg-slate-500/20 text-slate-400"}">
                                    ${w.is_active ? "SIARAN AKTIF DI POV WARGA" : "NONAKTIF / ARSIP"}
                                </span>
                                <span class="font-mono-code text-[10px]" style="color: var(--text-muted);">${BPBD.formatTimeAgo(w.created_at)}</span>
                            </div>
                            <div class="flex items-center gap-1.5">
                                <button type="button" data-toggle-bc="${w.id_peringatan}" data-next-active="${!w.is_active}" class="tactical-btn-ghost px-2.5 py-1 text-[11px]">
                                    ${w.is_active ? "Nonaktifkan" : "Aktifkan"}
                                </button>
                                <button type="button" data-del-bc="${w.id_peringatan}" class="tactical-btn-ghost px-2.5 py-1 text-[11px] hover:!text-red-400">
                                    Hapus
                                </button>
                            </div>
                        </div>
                        <h4 class="font-display text-base font-bold leading-snug">${BPBD.escapeHtml(w.judul)}</h4>
                        <p class="text-xs leading-relaxed" style="color: var(--text-secondary);">${BPBD.escapeHtml(w.pesan)}</p>
                        <p class="text-[11px] font-semibold" style="color: var(--bpbd-orange);">Wilayah Terdampak: ${BPBD.escapeHtml(w.wilayah_terdampak)}</p>
                    </div>`
                )
                .join("");

            container.querySelectorAll("[data-toggle-bc]").forEach((btn) => {
                btn.addEventListener("click", async () => {
                    const id = Number(btn.dataset.toggleBc);
                    const nextActive = btn.dataset.nextActive === "true";
                    try {
                        await BPBD.apiFetch(`/api/peringatan/${id}`, {
                            method: "PATCH",
                            body: JSON.stringify({ is_active: nextActive }),
                        });
                        await Promise.all([loadBroadcastModule(), refreshOverview()]);
                        BPBD.showToast(
                            nextActive ? "Peringatan dini diaktifkan pada POV Warga." : "Peringatan dini dinonaktifkan.",
                            "success"
                        );
                    } catch (err) {
                        BPBD.showToast(`Gagal mengubah status siaran: ${err.message}`, "danger");
                    }
                });
            });

            container.querySelectorAll("[data-del-bc]").forEach((btn) => {
                btn.addEventListener("click", async () => {
                    const id = Number(btn.dataset.delBc);
                    if (!confirm("Hapus catatan peringatan dini ini?")) return;
                    try {
                        await BPBD.apiFetch(`/api/peringatan/${id}`, { method: "DELETE" });
                        await Promise.all([loadBroadcastModule(), refreshOverview()]);
                        BPBD.showToast("Catatan peringatan dini dihapus.", "info");
                    } catch (err) {
                        BPBD.showToast(`Gagal menghapus siaran: ${err.message}`, "danger");
                    }
                });
            });
        } catch (err) {
            BPBD.showToast(`Gagal memuat daftar peringatan dini: ${err.message}`, "danger");
        }
    }

    // =========================================================================
    // BIND ALL ADMIN UI EVENTS
    // =========================================================================
    function init() {
        // Slim Rail Navigation
        document.querySelectorAll("[data-admin-module]").forEach((btn) => {
            btn.addEventListener("click", () => switchModule(btn.dataset.adminModule));
        });
        document.getElementById("rail-logo-home").addEventListener("click", () => switchModule("overview"));
        document.querySelectorAll("[data-jump-module]").forEach((btn) => {
            btn.addEventListener("click", () => switchModule(btn.dataset.jumpModule));
        });

        // Overview Critical Focus Button
        document.getElementById("btn-focus-critical").addEventListener("click", (e) => {
            const id = Number(e.currentTarget.dataset.sensorId);
            if (id) BPBD.MapEngine.focusSensor(id);
        });

        // Top Dock Controls
        document.getElementById("admin-toggle-sempadan").addEventListener("click", () => BPBD.MapEngine.toggleSempadan());
        document.getElementById("admin-toggle-awas-lines").addEventListener("click", () => BPBD.MapEngine.toggleAwasLines());
        document.getElementById("admin-btn-reset-demo").addEventListener("click", async () => {
            try {
                await BPBD.apiFetch("/api/sensor/reset-demo", { method: "POST" });
                await Promise.all([BPBD.MapEngine.loadSensors(), BPBD.MapEngine.loadAwasRoutes(), refreshOverview()]);
                if (currentModule === "manajemen") renderMgmtLists();
                if (currentModule === "statistik") loadStatistikModule();
                BPBD.showToast("Status & ketinggian air seluruh sensor direset ke kondisi awal.", "info");
            } catch (err) {
                BPBD.showToast(`Gagal reset demo: ${err.message}`, "danger");
            }
        });

        // Manajemen Sub-tabs
        document.querySelectorAll("[data-mgmt-tab]").forEach((btn) => {
            btn.addEventListener("click", () => switchMgmtTab(btn.dataset.mgmtTab));
        });

        // Zona Rawan Color Presets & Inputs
        document.querySelectorAll("[data-zona-preset]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const [tingkat, hex, op] = btn.dataset.zonaPreset.split("|");
                document.getElementById("zona-tingkat").value = tingkat;
                document.getElementById("zona-warna").value = hex;
                document.getElementById("zona-warna-hex").textContent = hex;
                document.getElementById("zona-opasitas").value = op;
                document.getElementById("zona-opasitas-val").textContent = op;
                document.querySelectorAll(".zona-preset-btn").forEach((b) => {
                    b.style.borderColor = b === btn ? hex : "var(--border-strong)";
                });
            });
        });

        document.getElementById("zona-warna").addEventListener("input", (e) => {
            document.getElementById("zona-warna-hex").textContent = e.target.value.toUpperCase();
        });
        document.getElementById("zona-opasitas").addEventListener("input", (e) => {
            document.getElementById("zona-opasitas-val").textContent = Number(e.target.value).toFixed(2);
        });

        document.getElementById("btn-geom-mode-draw").addEventListener("click", () => setZonaGeomMode("draw"));
        document.getElementById("btn-geom-mode-buffer").addEventListener("click", () => setZonaGeomMode("buffer"));

        document.getElementById("btn-start-draw-polygon").addEventListener("click", () => {
            const hex = document.getElementById("zona-warna").value;
            const op = Number(document.getElementById("zona-opasitas").value);
            BPBD.showToast("Klik beberapa titik sudut di peta untuk membentuk poligon. Klik titik awal untuk selesai.", "info");
            BPBD.MapEngine.startPolygonDraw(hex, op, (geojson) => {
                pendingDrawnPolygon = geojson;
                const pts = geojson.coordinates && geojson.coordinates[0] ? geojson.coordinates[0].length - 1 : 0;
                document.getElementById("zona-draw-status").textContent = `Poligon siap disimpan (${pts} titik sudut). Klik "Simpan Zona Rawan".`;
                BPBD.showToast("Poligon zona rawan selesai digambar! Klik Simpan untuk menyimpan ke PostGIS.", "success");
            });
        });

        document.getElementById("btn-clear-drawn-polygon").addEventListener("click", () => {
            pendingDrawnPolygon = null;
            BPBD.MapEngine.clearDrawnPolygons();
            document.getElementById("zona-draw-status").textContent = "Draft poligon dibersihkan.";
        });

        document.getElementById("btn-pick-zona-buffer").addEventListener("click", () => {
            BPBD.showToast("Klik titik pusat buffer zona rawan di peta.", "info");
            BPBD.MapEngine.setMapPickMode("admin-zona-buffer", (latlng) => {
                document.getElementById("zona-buf-lat").value = latlng.lat.toFixed(6);
                document.getElementById("zona-buf-lon").value = latlng.lng.toFixed(6);
                BPBD.MapEngine.showTempPickPin(latlng.lat, latlng.lng, "Pusat Buffer Zona");
                BPBD.MapEngine.setMapPickMode(null, null);
            });
        });

        document.getElementById("btn-zona-cancel-edit").addEventListener("click", resetZonaForm);

        // Submit Form Zona Rawan
        document.getElementById("form-zona").addEventListener("submit", async (e) => {
            e.preventDefault();
            const editId = document.getElementById("zona-edit-id").value;
            const payload = {
                nama_zona: document.getElementById("zona-nama").value.trim(),
                tingkat: document.getElementById("zona-tingkat").value,
                warna_hex: document.getElementById("zona-warna").value.toUpperCase(),
                opasitas: Number(document.getElementById("zona-opasitas").value),
            };

            try {
                if (editId) {
                    await BPBD.apiFetch(`/api/admin/zona-rawan/${editId}`, {
                        method: "PUT",
                        body: JSON.stringify(payload),
                    });
                    BPBD.showToast("Warna & atribut zona rawan diperbarui di PostGIS (langsung sinkron ke POV Warga).", "success");
                } else {
                    if (zonaGeomMode === "draw") {
                        if (!pendingDrawnPolygon) {
                            BPBD.showToast("Gambar poligon di peta terlebih dahulu atau pindah ke mode ST_Buffer.", "warning");
                            return;
                        }
                        payload.geometry = pendingDrawnPolygon;
                    } else {
                        const lat = Number(document.getElementById("zona-buf-lat").value);
                        const lon = Number(document.getElementById("zona-buf-lon").value);
                        const rad = Number(document.getElementById("zona-buf-rad").value);
                        if (!lat || !lon || !rad) {
                            BPBD.showToast("Pilih titik pusat buffer di peta dan masukkan radius (meter).", "warning");
                            return;
                        }
                        payload.buffer_lat = lat;
                        payload.buffer_lon = lon;
                        payload.buffer_radius_m = rad;
                    }

                    const created = await BPBD.apiFetch("/api/admin/zona-rawan", {
                        method: "POST",
                        body: JSON.stringify(payload),
                    });
                    BPBD.showToast(`Zona rawan baru disimpan (${BPBD.formatNumber(created.luas_ha, 2)} Ha).`, "success");
                }

                resetZonaForm();
                await Promise.all([BPBD.MapEngine.loadZonaRawan(), BPBD.MapEngine.loadSensors(), refreshOverview()]);
                renderMgmtLists();
            } catch (err) {
                BPBD.showToast(`Gagal menyimpan zona rawan: ${err.message}`, "danger");
            }
        });

        // Pick & Submit Posko Evakuasi
        document.getElementById("btn-pick-posko-map").addEventListener("click", () => {
            BPBD.showToast("Klik lokasi posko evakuasi di peta.", "info");
            BPBD.MapEngine.setMapPickMode("admin-posko", (latlng) => {
                document.getElementById("posko-lat").value = latlng.lat.toFixed(6);
                document.getElementById("posko-lon").value = latlng.lng.toFixed(6);
                BPBD.MapEngine.showTempPickPin(latlng.lat, latlng.lng, "Lokasi Posko Baru");
                BPBD.MapEngine.setMapPickMode(null, null);
            });
        });

        document.getElementById("btn-posko-cancel-edit").addEventListener("click", () => {
            document.getElementById("posko-edit-id").value = "";
            document.getElementById("form-posko-heading").textContent = "Tambah Posko Evakuasi Baru";
            document.getElementById("btn-submit-posko").textContent = "Simpan Posko Evakuasi";
            document.getElementById("btn-posko-cancel-edit").classList.add("hidden");
            document.getElementById("form-posko").reset();
            BPBD.MapEngine.clearTempPickPin();
        });

        document.getElementById("form-posko").addEventListener("submit", async (e) => {
            e.preventDefault();
            const editId = document.getElementById("posko-edit-id").value;
            const payload = {
                nama_posko: document.getElementById("posko-nama").value.trim(),
                kapasitas: Number(document.getElementById("posko-kapasitas").value),
                terisi: Number(document.getElementById("posko-terisi").value),
                lat: Number(document.getElementById("posko-lat").value),
                lon: Number(document.getElementById("posko-lon").value),
            };

            try {
                if (editId) {
                    await BPBD.apiFetch(`/api/admin/posko/${editId}`, { method: "PUT", body: JSON.stringify(payload) });
                    BPBD.showToast("Data Posko Evakuasi diperbarui.", "success");
                } else {
                    await BPBD.apiFetch("/api/admin/posko", { method: "POST", body: JSON.stringify(payload) });
                    BPBD.showToast("Posko Evakuasi baru berhasil ditambahkan.", "success");
                }
                document.getElementById("btn-posko-cancel-edit").click();
                await Promise.all([BPBD.MapEngine.loadPoskos(), BPBD.MapEngine.loadAwasRoutes(), refreshOverview()]);
                renderMgmtLists();
            } catch (err) {
                BPBD.showToast(`Gagal menyimpan posko: ${err.message}`, "danger");
            }
        });

        // Pick & Submit Sensor TMA
        document.getElementById("btn-pick-sensor-map").addEventListener("click", () => {
            BPBD.showToast("Klik lokasi titik sensor TMA di peta.", "info");
            BPBD.MapEngine.setMapPickMode("admin-sensor", (latlng) => {
                document.getElementById("sensor-lat").value = latlng.lat.toFixed(6);
                document.getElementById("sensor-lon").value = latlng.lng.toFixed(6);
                BPBD.MapEngine.showTempPickPin(latlng.lat, latlng.lng, "Lokasi Sensor Baru");
                BPBD.MapEngine.setMapPickMode(null, null);
            });
        });

        document.getElementById("btn-sensor-cancel-edit").addEventListener("click", () => {
            document.getElementById("sensor-edit-id").value = "";
            document.getElementById("form-sensor-heading").textContent = "Tambah Sensor TMA Baru";
            document.getElementById("btn-submit-sensor").textContent = "Simpan Sensor TMA";
            document.getElementById("btn-sensor-cancel-edit").classList.add("hidden");
            document.getElementById("form-sensor").reset();
            BPBD.MapEngine.clearTempPickPin();
        });

        document.getElementById("form-sensor").addEventListener("submit", async (e) => {
            e.preventDefault();
            const editId = document.getElementById("sensor-edit-id").value;
            const payload = {
                nama_sensor: document.getElementById("sensor-nama").value.trim(),
                status: document.getElementById("sensor-status").value,
                ketinggian_air_cm: Number(document.getElementById("sensor-tma").value),
                lat: Number(document.getElementById("sensor-lat").value),
                lon: Number(document.getElementById("sensor-lon").value),
            };

            try {
                if (editId) {
                    await BPBD.apiFetch(`/api/admin/sensor/${editId}`, { method: "PUT", body: JSON.stringify(payload) });
                    BPBD.showToast("Sensor TMA berhasil diperbarui & dicatat ke riwayat.", "success");
                } else {
                    await BPBD.apiFetch("/api/admin/sensor", { method: "POST", body: JSON.stringify(payload) });
                    BPBD.showToast("Sensor TMA baru ditambahkan ke PostGIS.", "success");
                }
                document.getElementById("btn-sensor-cancel-edit").click();
                await Promise.all([BPBD.MapEngine.loadSensors(), BPBD.MapEngine.loadAwasRoutes(), refreshOverview()]);
                renderMgmtLists();
            } catch (err) {
                BPBD.showToast(`Gagal menyimpan sensor: ${err.message}`, "danger");
            }
        });

        // Modul 3: Statistik & Quick Evac Update
        document.getElementById("btn-refresh-charts").addEventListener("click", () => loadStatistikModule());
        document.getElementById("chart-sensor-select").addEventListener("change", (e) => {
            loadStatistikModule(Number(e.target.value));
        });
        document.getElementById("quick-evac-posko").addEventListener("change", syncQuickEvacInputs);

        document.getElementById("form-quick-evac").addEventListener("submit", async (e) => {
            e.preventDefault();
            const idPosko = Number(document.getElementById("quick-evac-posko").value);
            const terisi = Number(document.getElementById("quick-evac-terisi").value);
            const kapasitas = Number(document.getElementById("quick-evac-kapasitas").value);
            try {
                await BPBD.apiFetch(`/api/admin/posko/${idPosko}`, {
                    method: "PUT",
                    body: JSON.stringify({ terisi, kapasitas }),
                });
                await Promise.all([loadStatistikModule(), BPBD.MapEngine.loadPoskos(), refreshOverview()]);
                BPBD.showToast("Jumlah warga terevakuasi diperbarui & grafik disegarkan.", "success");
            } catch (err) {
                BPBD.showToast(`Gagal update okupansi posko: ${err.message}`, "danger");
            }
        });

        // Modul 4: Broadcast Early Warning Form
        document.getElementById("form-broadcast").addEventListener("submit", async (e) => {
            e.preventDefault();
            const payload = {
                judul: document.getElementById("bc-judul").value.trim(),
                tingkat_bahaya: document.getElementById("bc-tingkat").value,
                wilayah_terdampak: document.getElementById("bc-wilayah").value.trim(),
                pesan: document.getElementById("bc-pesan").value.trim(),
                is_active: document.getElementById("bc-active").value === "true",
            };
            try {
                await BPBD.apiFetch("/api/peringatan", {
                    method: "POST",
                    body: JSON.stringify(payload),
                });
                document.getElementById("form-broadcast").reset();
                await Promise.all([loadBroadcastModule(), refreshOverview()]);
                BPBD.showToast("Siaran Early Warning berhasil disimpan & dikirim ke layar POV Warga!", "danger");
            } catch (err) {
                BPBD.showToast(`Gagal mengirim broadcast: ${err.message}`, "danger");
            }
        });
    }

    async function onEnter() {
        await BPBD.MapEngine.refreshAllLayers();
        BPBD.MapEngine.updateAwasLayerVisibility();
        switchModule("overview");
    }

    function onLeave() {
        document.body.classList.remove("admin-draw-active");
        BPBD.MapEngine.clearDrawnPolygons();
        BPBD.MapEngine.clearTempPickPin();
        BPBD.MapEngine.setMapPickMode(null, null);
    }

    BPBD.Admin = {
        init,
        onEnter,
        onLeave,
        switchModule,
        refreshOverview,
        refreshChartsTheme,
        quickUpdateSensorPopup,
    };
})(window.BPBD);
