/**
 * BPBD Kota Surakarta WebGIS — POV 1: Halaman Publik / Warga
 * Fokus keselamatan warga: Peringatan Dini Real-Time (polling), Lokasi GPS/Klik Peta,
 * Tombol EVAKUASI SEKARANG (Posko Terdekat + Google Maps), dan Slider Radius ST_DWithin.
 */
window.BPBD = window.BPBD || {};

(function (BPBD) {
    "use strict";

    // Koordinat fallback realistis di kawasan rawan Semanggi, Kota Surakarta
    const FALLBACK_SOLO_POINT = { lat: -7.5846, lon: 110.8386 };

    let citizenPoint = null; // { lat, lon }
    let radiusMeters = 2000;
    let pickModeActive = false;
    let warningIndex = 0;
    let warningDismissedId = null;
    let pollInterval = null;
    let sliderTimer = null;

    function getCitizenPoint() {
        return citizenPoint;
    }

    // =========================================================================
    // EARLY WARNING SYSTEM POLLING (TANPA REFRESH MANUAL)
    // =========================================================================
    async function pollEarlyWarnings() {
        try {
            const [warnRes, sumRes] = await Promise.all([
                BPBD.apiFetch("/api/peringatan?active_only=true"),
                BPBD.apiFetch("/api/summary"),
            ]);
            BPBD.state.activeWarnings = warnRes.items || [];
            BPBD.state.summary = sumRes;

            updateWargaStatusBadge(sumRes);
            renderEarlyWarningBanner();
        } catch (_) {
            // Abaikan error sementara saat polling background
        }
    }

    function updateWargaStatusBadge(summary) {
        const badge = document.getElementById("warga-status-badge");
        if (!badge || !summary) return;
        const st = summary.status_siaga_tertinggi || "NORMAL";
        badge.className = `pill-status pill-${st} text-[9.5px]`;
        badge.innerHTML =
            st === "AWAS" || st === "SIAGA"
                ? `<span class="w-1.5 h-1.5 rounded-full bg-current animate-ping"></span> STATUS ${st}`
                : `<span class="w-1.5 h-1.5 rounded-full bg-current"></span> STATUS ${st}`;
    }

    function renderEarlyWarningBanner() {
        const container = document.getElementById("warga-ews-container");
        if (!container || BPBD.state.pov !== "warga") return;

        const warnings = BPBD.state.activeWarnings || [];
        if (warnings.length === 0) {
            // Fallback otomatis jika ada sensor AWAS meski belum ada broadcast manual
            const awasCount = BPBD.state.summary ? BPBD.state.summary.sensor_awas : 0;
            if (awasCount > 0 && warningDismissedId !== "auto-awas") {
                const top = BPBD.state.summary.sensor_tertinggi;
                container.classList.remove("hidden");
                document.getElementById("warga-ews-level").textContent = `PERINGATAN OTOMATIS • ${awasCount} SENSOR AWAS`;
                document.getElementById("warga-ews-time").textContent = "Real-time";
                document.getElementById("warga-ews-title").textContent = top
                    ? `Tinggi Muka Air ${top.nama_sensor} Mencapai ${top.ketinggian_air_cm} cm (AWAS)`
                    : "Sensor Tinggi Muka Air Berstatus AWAS";
                document.getElementById("warga-ews-msg").textContent =
                    "Warga di bantaran Sungai Bengawan Solo diminta waspada dan segera klik EVAKUASI SEKARANG untuk menemukan posko terdekat.";
                document.getElementById("warga-ews-wilayah").textContent = "Wilayah: Koridor Sungai Bengawan Solo — Solo Raya";
                document.getElementById("warga-ews-counter").classList.add("hidden");
                document.getElementById("warga-ews-next").classList.add("hidden");
                return;
            }
            container.classList.add("hidden");
            return;
        }

        if (warningIndex >= warnings.length) warningIndex = 0;
        const active = warnings[warningIndex];
        if (warningDismissedId === active.id_peringatan) {
            container.classList.add("hidden");
            return;
        }

        const card = document.getElementById("warga-ews-card");
        card.style.background =
            active.tingkat_bahaya === "KRITIS"
                ? "#7F1D1D"
                : active.tingkat_bahaya === "AWAS"
                ? "#D92B2B"
                : "#E87A24";
        card.style.color = active.tingkat_bahaya === "SIAGA" || active.tingkat_bahaya === "WASPADA" ? "#12151C" : "#FFFFFF";

        document.getElementById("warga-ews-level").textContent = `EARLY WARNING BPBD • ${active.tingkat_bahaya}`;
        document.getElementById("warga-ews-time").textContent = BPBD.formatTimeAgo(active.created_at);
        document.getElementById("warga-ews-title").textContent = active.judul;
        document.getElementById("warga-ews-msg").textContent = active.pesan;
        document.getElementById("warga-ews-wilayah").textContent = `Wilayah Terdampak: ${active.wilayah_terdampak}`;

        const counterEl = document.getElementById("warga-ews-counter");
        const nextBtn = document.getElementById("warga-ews-next");
        if (warnings.length > 1) {
            counterEl.textContent = `${warningIndex + 1} / ${warnings.length}`;
            counterEl.classList.remove("hidden");
            nextBtn.classList.remove("hidden");
        } else {
            counterEl.classList.add("hidden");
            nextBtn.classList.add("hidden");
        }

        container.classList.remove("hidden");
    }

    function startPolling() {
        stopPolling();
        pollEarlyWarnings();
        pollInterval = setInterval(() => {
            if (BPBD.state.pov === "warga") {
                pollEarlyWarnings();
                // Sinkronkan juga warna zona & data sensor/posko jika diubah BPBD
                BPBD.MapEngine.loadZonaRawan().catch(() => {});
                BPBD.MapEngine.loadPoskos().catch(() => {});
            }
        }, 8000);
    }

    function stopPolling() {
        if (pollInterval) {
            clearInterval(pollInterval);
            pollInterval = null;
        }
    }

    // =========================================================================
    // PENENTUAN LOKASI WARGA (GPS / KLIK PETA / DRAG PIN) & EVAKUASI SEKARANG
    // =========================================================================
    async function setCitizenLocation(lat, lon, runEvacuationNow = true) {
        citizenPoint = { lat, lon };
        document.getElementById("warga-coords-display").textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

        if (runEvacuationNow) {
            await executeEvacuationAndRadius();
        } else {
            BPBD.MapEngine.renderCitizenLocationAndRoute(lat, lon, null, (nLat, nLon) => {
                setCitizenLocation(nLat, nLon, true);
            });
        }
    }

    async function executeEvacuationAndRadius() {
        if (!citizenPoint) {
            BPBD.showToast("Menentukan lokasi Anda terlebih dahulu...", "info");
            requestBrowserGPS(true);
            return;
        }

        const { lat, lon } = citizenPoint;
        try {
            const [evacRes, radRes] = await Promise.all([
                BPBD.apiFetch(`/api/analisis/evakuasi-warga?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
                BPBD.apiFetch(`/api/analisis/posko-radius?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&radius=${encodeURIComponent(radiusMeters)}`),
            ]);

            // Peringatan jika lokasi warga berada di dalam zona rawan banjir
            const zonaAlert = document.getElementById("warga-zona-alert");
            if (evacRes.dalam_zona_rawan && evacRes.zona_warga) {
                zonaAlert.textContent = `PERHATIAN: Titik Anda berada di dalam zona rawan tingkat ${evacRes.zona_warga.tingkat} (${evacRes.zona_warga.nama_zona}).`;
                zonaAlert.classList.remove("hidden");
            } else {
                zonaAlert.classList.add("hidden");
            }

            const nearest = evacRes.posko_terdekat;
            BPBD.MapEngine.renderCitizenLocationAndRoute(lat, lon, nearest, (nLat, nLon) => {
                setCitizenLocation(nLat, nLon, true);
            });

            // Tampilkan kartu rekomendasi posko terdekat + tombol Google Maps
            const resBox = document.getElementById("warga-nearest-result");
            resBox.classList.remove("hidden");
            document.getElementById("warga-posko-nama").textContent = nearest.nama_posko;
            document.getElementById("warga-posko-jarak").textContent = BPBD.formatDistance(nearest.jarak_meter);
            document.getElementById("warga-posko-sisa").textContent = `Sisa kapasitas: ${BPBD.formatNumber(nearest.sisa_kapasitas)} jiwa`;
            document.getElementById("warga-posko-okupansi").textContent = `${nearest.terisi}/${nearest.kapasitas}`;

            const pct = nearest.kapasitas > 0 ? Math.min(100, Math.round((nearest.terisi / nearest.kapasitas) * 100)) : 0;
            const bar = document.getElementById("warga-posko-bar");
            bar.style.width = `${pct}%`;
            bar.style.background = pct >= 90 ? "#D92B2B" : "#E87A24";

            const gmapsEl = document.getElementById("warga-gmaps-link");
            gmapsEl.href = nearest.google_maps_url;

            renderRadiusResults(radRes);

            BPBD.showToast(
                `Rute evakuasi ditemukan: ${nearest.nama_posko} (${BPBD.formatDistance(nearest.jarak_meter)})`,
                "success"
            );
            if (nearest.menyeberang_sungai) {
                const via = nearest.nama_jembatan
                    ? `Rute diarahkan lewat ${nearest.nama_jembatan}.`
                    : "Gunakan jembatan terdekat yang aman.";
                BPBD.showToast(
                    `Tidak ada posko di sisi sungai yang sama dalam jangkauan. Posko ini berada di seberang Bengawan Solo. ${via}`,
                    "warning"
                );
            }
        } catch (err) {
            const resBox = document.getElementById("warga-nearest-result");
            if (resBox) resBox.classList.add("hidden");
            BPBD.showToast(`Gagal mencari posko terdekat: ${err.message}`, "danger");
        }
    }

    async function refreshRadiusOnly() {
        if (!citizenPoint) return;
        const { lat, lon } = citizenPoint;
        try {
            const radRes = await BPBD.apiFetch(
                `/api/analisis/posko-radius?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&radius=${encodeURIComponent(radiusMeters)}`
            );
            renderRadiusResults(radRes);
        } catch (err) {
            BPBD.showToast(`Gagal query ST_DWithin: ${err.message}`, "danger");
        }
    }

    function renderRadiusResults(radRes) {
        const matchedIds = (radRes.items || []).map((i) => i.id_posko);
        BPBD.MapEngine.renderRadiusCircle(citizenPoint.lat, citizenPoint.lon, radiusMeters, matchedIds);

        const listEl = document.getElementById("warga-radius-list");
        if (!radRes.items || radRes.items.length === 0) {
            listEl.innerHTML = `<p class="text-[11px] text-center py-2 text-amber-400 font-semibold">Tidak ada posko dalam radius ${BPBD.formatNumber(radiusMeters)} m. Geser slider ke kanan.</p>`;
            return;
        }

        listEl.innerHTML = radRes.items
            .map(
                (p) => `
                <div class="rounded-xl px-2.5 py-2 border flex items-center justify-between gap-2 transition hover:border-[#E87A24] cursor-pointer" style="background: var(--bg-card); border-color: var(--border-hairline);" data-warga-posko="${p.id_posko}">
                    <div class="min-w-0">
                        <div class="text-[11.5px] font-bold truncate">${BPBD.escapeHtml(p.nama_posko)}</div>
                        <div class="text-[10px]" style="color: var(--text-secondary);">Sisa <strong>${p.sisa_kapasitas}</strong>/${p.kapasitas} jiwa • <a href="${p.google_maps_url}" target="_blank" rel="noopener noreferrer" class="underline font-bold" style="color: var(--bpbd-orange);" onclick="event.stopPropagation()">Google Maps</a></div>
                    </div>
                    <span class="font-mono-code text-[11px] font-bold shrink-0 px-2 py-0.5 rounded-lg" style="background: var(--bpbd-orange-soft); color: var(--bpbd-orange);">${BPBD.formatDistance(p.jarak_meter)}</span>
                </div>`
            )
            .join("");

        listEl.querySelectorAll("[data-warga-posko]").forEach((row) => {
            row.addEventListener("click", () => {
                BPBD.MapEngine.focusPosko(Number(row.dataset.wargaPosko));
            });
        });
    }

    function requestBrowserGPS(autoEvac = true) {
        if (!navigator.geolocation) {
            BPBD.showToast("GPS browser tidak tersedia. Menggunakan koordinat simulasi Semanggi, Surakarta.", "warning");
            setCitizenLocation(FALLBACK_SOLO_POINT.lat, FALLBACK_SOLO_POINT.lon, autoEvac);
            return;
        }

        BPBD.showToast("Meminta lokasi GPS perangkat Anda...", "info");
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                const { latitude, longitude } = pos.coords;
                // Jika user di luar area Solo Raya (jarak > 80 km dari -7.57, 110.82), tetap terima namun beri info
                setCitizenLocation(latitude, longitude, autoEvac);
            },
            () => {
                BPBD.showToast(
                    "Izin GPS tidak diberikan / koneksi HTTP. Menggunakan lokasi simulasi Semanggi, Kota Surakarta (geser pin di peta untuk mengubah).",
                    "warning"
                );
                setCitizenLocation(FALLBACK_SOLO_POINT.lat, FALLBACK_SOLO_POINT.lon, autoEvac);
            },
            { enableHighAccuracy: true, timeout: 6000, maximumAge: 10000 }
        );
    }

    function setPickMode(active) {
        pickModeActive = active;
        const btn = document.getElementById("btn-warga-pick-map");
        const lbl = document.getElementById("warga-pick-label");
        if (active) {
            btn.style.borderColor = "#E87A24";
            btn.style.color = "#E87A24";
            lbl.textContent = "Klik Peta (Aktif)";
            BPBD.MapEngine.setMapPickMode("warga-pick", (latlng) => {
                setPickMode(false);
                setCitizenLocation(latlng.lat, latlng.lng, true);
            });
            BPBD.showToast("Klik titik mana saja di peta untuk meletakkan lokasi Anda.", "info");
        } else {
            btn.style.borderColor = "";
            btn.style.color = "";
            lbl.textContent = "Klik di Peta";
            BPBD.MapEngine.setMapPickMode(null, null);
        }
    }

    // =========================================================================
    // BIND EVENTS
    // =========================================================================
    function init() {
        document.getElementById("btn-warga-gps").addEventListener("click", () => {
            setPickMode(false);
            requestBrowserGPS(true);
        });

        document.getElementById("btn-warga-pick-map").addEventListener("click", () => {
            setPickMode(!pickModeActive);
        });

        document.getElementById("btn-evakuasi-sekarang").addEventListener("click", () => {
            setPickMode(false);
            executeEvacuationAndRadius();
        });

        const slider = document.getElementById("warga-radius-slider");
        slider.addEventListener("input", () => {
            radiusMeters = Number(slider.value);
            document.getElementById("warga-radius-val").textContent = `${BPBD.formatNumber(radiusMeters)} m`;
            if (citizenPoint) {
                BPBD.MapEngine.renderRadiusCircle(citizenPoint.lat, citizenPoint.lon, radiusMeters, []);
                clearTimeout(sliderTimer);
                sliderTimer = setTimeout(refreshRadiusOnly, 120);
            }
        });

        document.getElementById("warga-btn-sempadan").addEventListener("click", () => {
            BPBD.MapEngine.toggleSempadan();
        });

        document.getElementById("warga-toggle-card").addEventListener("click", () => {
            const body = document.getElementById("warga-card-body");
            const hidden = body.classList.toggle("hidden");
            document.getElementById("warga-toggle-card").textContent = hidden ? "Buka" : "Ringkas";
        });

        document.getElementById("warga-ews-next").addEventListener("click", () => {
            warningIndex = (warningIndex + 1) % Math.max(1, BPBD.state.activeWarnings.length);
            warningDismissedId = null;
            renderEarlyWarningBanner();
        });

        document.getElementById("warga-ews-close").addEventListener("click", () => {
            const warnings = BPBD.state.activeWarnings || [];
            warningDismissedId = warnings.length > 0 ? warnings[warningIndex].id_peringatan : "auto-awas";
            document.getElementById("warga-ews-container").classList.add("hidden");
        });
    }

    function onEnter() {
        warningDismissedId = null;
        startPolling();
        if (citizenPoint) {
            executeEvacuationAndRadius();
        }
    }

    function onLeave() {
        setPickMode(false);
        stopPolling();
        BPBD.MapEngine.clearCitizenOverlays();
    }

    BPBD.Warga = {
        init,
        onEnter,
        onLeave,
        getCitizenPoint,
        pollEarlyWarnings,
    };
})(window.BPBD);
