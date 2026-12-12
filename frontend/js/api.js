/**
 * BPBD Kota Surakarta WebGIS — Core API, Auth, Theme & Helpers
 */
window.BPBD = window.BPBD || {};

(function (BPBD) {
    "use strict";

    const TOKEN_KEY = "bpbd_solo_token";
    const THEME_KEY = "bpbd_solo_theme";

    BPBD.state = {
        pov: "warga", // "warga" | "admin"
        theme: localStorage.getItem(THEME_KEY) || "dark",
        token: sessionStorage.getItem(TOKEN_KEY) || null,
        officer: null,
        summary: null,
        sensors: [],
        poskos: [],
        zonas: [],
        awasRoutes: [],
        activeWarnings: [],
        allWarnings: [],
        sempadanVisible: false,
        awasLinesVisible: true,
    };

    // =========================================================================
    // AUTH TOKEN HELPERS
    // =========================================================================
    BPBD.setAuth = function (token, officer) {
        BPBD.state.token = token;
        BPBD.state.officer = officer;
        if (token) {
            sessionStorage.setItem(TOKEN_KEY, token);
        } else {
            sessionStorage.removeItem(TOKEN_KEY);
        }
    };

    BPBD.clearAuth = function () {
        BPBD.state.token = null;
        BPBD.state.officer = null;
        sessionStorage.removeItem(TOKEN_KEY);
    };

    // =========================================================================
    // FETCH WRAPPER
    // =========================================================================
    BPBD.apiFetch = async function (url, options = {}) {
        const headers = Object.assign({}, options.headers || {});
        if (BPBD.state.token) {
            headers["Authorization"] = `Bearer ${BPBD.state.token}`;
        }
        if (options.body && !(options.body instanceof FormData) && !headers["Content-Type"]) {
            headers["Content-Type"] = "application/json";
        }

        const res = await fetch(url, Object.assign({}, options, { headers }));
        if (!res.ok) {
            let detail = `HTTP ${res.status}`;
            try {
                const body = await res.json();
                detail = body.detail || detail;
            } catch (_) {}
            if (res.status === 401 && BPBD.state.pov === "admin") {
                BPBD.clearAuth();
                BPBD.showToast("Sesi petugas berakhir. Silakan login kembali.", "warning");
                if (typeof BPBD.enterWargaPOV === "function") {
                    BPBD.enterWargaPOV();
                }
            }
            throw new Error(detail);
        }
        return res.json();
    };

    // =========================================================================
    // FORMATTERS & UTILITIES
    // =========================================================================
    BPBD.escapeHtml = function (str) {
        if (str === null || str === undefined) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    };

    BPBD.formatNumber = function (num, decimals = 0) {
        return Number(num || 0).toLocaleString("id-ID", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        });
    };

    BPBD.formatDistance = function (meters) {
        const m = Number(meters || 0);
        if (m >= 1000) {
            return `${BPBD.formatNumber(m / 1000, 2)} km`;
        }
        return `${BPBD.formatNumber(m, 0)} m`;
    };

    BPBD.formatTimeAgo = function (isoStr) {
        if (!isoStr) return "Baru saja";
        const dt = new Date(isoStr);
        if (Number.isNaN(dt.getTime())) return "";
        const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
        if (diffSec < 60) return "Baru saja";
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)} menit lalu`;
        if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} jam lalu`;
        return dt.toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    };

    // =========================================================================
    // TOAST NOTIFICATION
    // =========================================================================
    BPBD.showToast = function (message, type = "info") {
        const container = document.getElementById("toast-container");
        if (!container) return;

        const styles = {
            info: "background: #1E2433; color: #F4F6FA; border-color: rgba(255,255,255,0.16);",
            success: "background: #065F46; color: #FFFFFF; border-color: #10B981;",
            warning: "background: #E87A24; color: #12151C; border-color: #FFFFFF;",
            danger: "background: #D92B2B; color: #FFFFFF; border-color: #FCA5A5;",
        };

        const el = document.createElement("div");
        el.className = "pointer-events-auto px-4 py-2.5 rounded-2xl border shadow-2xl text-xs font-bold flex items-center gap-2 transition-all duration-300";
        el.setAttribute("style", styles[type] || styles.info);
        el.textContent = message;
        container.appendChild(el);

        setTimeout(() => {
            el.style.opacity = "0";
            el.style.transform = "translateY(-8px)";
            setTimeout(() => el.remove(), 300);
        }, 3800);
    };

    // =========================================================================
    // THEME MANAGER (DARK MODE <-> LIGHT MODE + BASEMAP SYNC)
    // =========================================================================
    BPBD.applyTheme = function (theme) {
        const normalized = theme === "light" ? "light" : "dark";
        BPBD.state.theme = normalized;
        document.documentElement.setAttribute("data-theme", normalized);
        localStorage.setItem(THEME_KEY, normalized);

        // Toggle sun/moon icons everywhere
        document.querySelectorAll(".theme-icon-sun").forEach((el) => {
            el.classList.toggle("hidden", normalized !== "dark");
        });
        document.querySelectorAll(".theme-icon-moon").forEach((el) => {
            el.classList.toggle("hidden", normalized !== "light");
        });

        if (BPBD.MapEngine && typeof BPBD.MapEngine.setBasemapByTheme === "function") {
            BPBD.MapEngine.setBasemapByTheme(normalized);
        }
        if (BPBD.Admin && typeof BPBD.Admin.refreshChartsTheme === "function") {
            BPBD.Admin.refreshChartsTheme();
        }
    };

    BPBD.toggleTheme = function () {
        const next = BPBD.state.theme === "dark" ? "light" : "dark";
        BPBD.applyTheme(next);
        BPBD.showToast(
            next === "dark" ? "Tema Dark Tactical BPBD aktif (OpenStreetMap Dark)." : "Tema High-Contrast Light aktif (OpenStreetMap).",
            "info"
        );
    };
})(window.BPBD);
