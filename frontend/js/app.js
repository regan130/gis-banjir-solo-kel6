/**
 * BPBD Kota Surakarta WebGIS — Application Entry Point & POV Controller
 * Mengatur perpindahan bersih antara:
 *   - POV 1: Halaman Publik / Warga (Default 100vw x 100vh)
 *   - POV 2: Command Center BPBD Kota Surakarta (Bento Grid setelah Login)
 */
(function (BPBD) {
    "use strict";

    function enterWargaPOV() {
        BPBD.state.pov = "warga";
        document.body.classList.remove("pov-admin");
        BPBD.Admin.onLeave();

        document.getElementById("view-admin").classList.add("hidden");
        document.getElementById("view-warga").classList.remove("hidden");

        // Full-bleed spatial canvas di POV Warga
        const mapFrame = document.getElementById("map-frame");
        mapFrame.className = "absolute inset-0 transition-all duration-300";

        BPBD.MapEngine.updateAwasLayerVisibility();
        BPBD.MapEngine.loadSensors().catch(() => {});
        BPBD.MapEngine.invalidateSize();
        BPBD.Warga.onEnter();
    }

    function enterAdminPOV() {
        BPBD.state.pov = "admin";
        document.body.classList.add("pov-admin");
        BPBD.Warga.onLeave();

        document.getElementById("view-warga").classList.add("hidden");
        document.getElementById("view-admin").classList.remove("hidden");

        // Framed rounded Bento map canvas ala Udp.
        const mapFrame = document.getElementById("map-frame");
        mapFrame.className = "absolute inset-3 rounded-[24px] overflow-hidden border transition-all duration-300";
        mapFrame.style.borderColor = "var(--border-hairline)";

        BPBD.MapEngine.invalidateSize();
        BPBD.Admin.onEnter();
    }

    BPBD.enterWargaPOV = enterWargaPOV;
    BPBD.enterAdminPOV = enterAdminPOV;

    function bindGlobalUI() {
        // Theme Toggle Buttons (both POV Warga & POV Admin)
        document.getElementById("warga-btn-theme").addEventListener("click", BPBD.toggleTheme);
        document.getElementById("admin-btn-theme").addEventListener("click", BPBD.toggleTheme);

        // Login Modal Open/Close
        const loginModal = document.getElementById("login-modal");
        const loginErr = document.getElementById("login-error-box");

        document.getElementById("btn-open-login").addEventListener("click", async () => {
            // Jika sudah memiliki token sesi aktif yang masih valid, langsung masuk Command Center
            if (BPBD.state.token) {
                try {
                    const me = await BPBD.apiFetch("/api/auth/me");
                    BPBD.state.officer = me;
                    enterAdminPOV();
                    return;
                } catch (_) {
                    BPBD.clearAuth();
                }
            }
            loginErr.classList.add("hidden");
            loginModal.classList.remove("hidden");
        });

        document.getElementById("btn-close-login").addEventListener("click", () => {
            loginModal.classList.add("hidden");
        });
        loginModal.addEventListener("click", (e) => {
            if (e.target === loginModal) loginModal.classList.add("hidden");
        });

        // Submit Login BPBD
        document.getElementById("form-login-bpbd").addEventListener("submit", async (e) => {
            e.preventDefault();
            loginErr.classList.add("hidden");
            const username = document.getElementById("login-username").value.trim();
            const password = document.getElementById("login-password").value;

            try {
                const res = await BPBD.apiFetch("/api/auth/login", {
                    method: "POST",
                    body: JSON.stringify({ username, password }),
                });
                BPBD.setAuth(res.access_token, res);
                loginModal.classList.add("hidden");
                BPBD.showToast(`Selamat datang, ${res.nama}!`, "success");
                enterAdminPOV();
            } catch (err) {
                loginErr.textContent = err.message;
                loginErr.classList.remove("hidden");
            }
        });

        // Logout BPBD -> kembali ke POV Warga
        document.getElementById("admin-btn-logout").addEventListener("click", async () => {
            try {
                await BPBD.apiFetch("/api/auth/logout", { method: "POST" });
            } catch (_) {}
            BPBD.clearAuth();
            BPBD.showToast("Anda telah keluar dari Command Center. Kembali ke tampilan POV Warga.", "info");
            enterWargaPOV();
        });

        // Modal 5 Query Spasial PostGIS
        const sqlModal = document.getElementById("sql-modal");
        document.getElementById("admin-btn-sql").addEventListener("click", () => {
            sqlModal.classList.remove("hidden");
        });
        document.getElementById("btn-close-sql").addEventListener("click", () => {
            sqlModal.classList.add("hidden");
        });
        sqlModal.addEventListener("click", (e) => {
            if (e.target === sqlModal) sqlModal.classList.add("hidden");
        });
    }

    async function bootstrap() {
        BPBD.applyTheme(BPBD.state.theme);
        BPBD.MapEngine.init();
        BPBD.Warga.init();
        BPBD.Admin.init();
        bindGlobalUI();

        try {
            const health = await BPBD.apiFetch("/api/health");
            const pgVer = (health.postgis_version || "3.4").split(" ")[0];
            document.getElementById("admin-postgis-tag").textContent = `PostGIS ${pgVer} • SRID 4326`;

            await BPBD.MapEngine.refreshAllLayers();
        } catch (err) {
            BPBD.showToast(`Gagal memuat data spasial PostGIS: ${err.message}`, "danger");
        }

        // Default selalu buka POV 1: Halaman Utama Publik / Warga
        enterWargaPOV();
    }

    document.addEventListener("DOMContentLoaded", bootstrap);
})(window.BPBD);
