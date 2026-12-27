import asyncio
from contextlib import asynccontextmanager
import json
import logging
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.auth import (
    create_access_token,
    require_bpbd_admin,
    verify_credentials,
)
from backend.database import ensure_schema_and_seed, get_db
from backend.prakiraan import jadwal_pembaruan, router as prakiraan_router
from backend.schemas import (
    LoginRequest,
    LoginResponse,
    LuasZonaItem,
    LuasZonaResponse,
    PeringatanCreateRequest,
    PeringatanUpdateRequest,
    PoskoAlternatifItem,
    PoskoCreateRequest,
    PoskoEditRequest,
    PoskoRadiusItem,
    PoskoRadiusResponse,
    PoskoTerdekatAwasItem,
    PoskoTerdekatAwasResponse,
    SensorCreateRequest,
    SensorEditRequest,
    SensorInZonaItem,
    SensorInZonaResponse,
    SensorStatusUpdate,
    SensorUpdateResponse,
    ZonaRawanCreateRequest,
    ZonaRawanEditRequest,
)
from backend.surat import router as surat_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("gis_banjir_solo")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIR = PROJECT_ROOT / "frontend"

# Batas jangkauan layanan posko evakuasi (meter). Disamakan dengan batas maksimal slider radius.
MAX_JARAK_EVAKUASI_M = 10000

# Posko yang terisi sebanyak ini (persen) dianggap hampir penuh dan warga dialihkan ke posko lain.
# Nilai yang sama dipakai antarmuka: S.AMBANG_HUNIAN di frontend/js/core.js.
AMBANG_HUNIAN_PERSEN = 85

DEFAULT_TMA_BY_STATUS = {
    "NORMAL": 115,
    "WASPADA": 170,
    "SIAGA": 220,
    "AWAS": 270,
}


def build_google_maps_dir_url(
    origin_lat: float, origin_lon: float, dest_lat: float, dest_lon: float
) -> str:
    return (
        "https://www.google.com/maps/dir/?api=1"
        f"&origin={origin_lat:.6f},{origin_lon:.6f}"
        f"&destination={dest_lat:.6f},{dest_lon:.6f}"
        "&travelmode=driving"
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_schema_and_seed()
    tugas_prakiraan = asyncio.create_task(jadwal_pembaruan())
    yield
    tugas_prakiraan.cancel()


app = FastAPI(
    title="SIAGA Banjir Solo Raya: WebGIS Peringatan & Evakuasi Banjir",
    description=(
        "API untuk halaman warga dan Command Center petugas. Prototipe akademik dengan data simulasi, "
        "bukan layanan resmi BPBD. FastAPI, PostgreSQL 16, PostGIS 3.4 (GEOGRAPHY SRID 4326)."
    ),
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(surat_router)
app.include_router(prakiraan_router)


# ============================================================================
# AUTENTIKASI PETUGAS BPBD KOTA SURAKARTA
# ============================================================================
@app.post("/api/auth/login", response_model=LoginResponse, tags=["Autentikasi BPBD"])
def login_bpbd(payload: LoginRequest):
    if not verify_credentials(payload.username, payload.password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Username atau password Petugas BPBD salah.",
        )
    token = create_access_token(payload.username.strip())
    return LoginResponse(
        access_token=token,
        username=payload.username.strip(),
        role="BPBD_ADMIN",
        nama="Petugas Pusdalops BPBD Kota Surakarta",
    )


@app.get("/api/auth/me", tags=["Autentikasi BPBD"])
def get_current_officer(officer: Dict = Depends(require_bpbd_admin)):
    return {
        "authenticated": True,
        "username": officer["sub"],
        "role": officer["role"],
        "nama": officer["nama"],
    }


@app.post("/api/auth/logout", tags=["Autentikasi BPBD"])
def logout_bpbd():
    return {"status": "ok", "message": "Berhasil keluar dari Command Center BPBD."}


# ============================================================================
# HEALTH & RINGKASAN COMMAND CENTER / PUBLIK
# ============================================================================
@app.get("/api/health", tags=["Sistem"])
def health_check(db: Session = Depends(get_db)):
    row = db.execute(
        text(
            """
            SELECT
                current_database() AS db_name,
                PostGIS_Version() AS postgis_version,
                (SELECT COUNT(*) FROM sungai) AS total_sungai,
                (SELECT COUNT(*) FROM zona_rawan) AS total_zona_rawan,
                (SELECT COUNT(*) FROM sensor) AS total_sensor,
                (SELECT COUNT(*) FROM posko) AS total_posko,
                (SELECT COUNT(*) FROM peringatan_dini WHERE is_active = TRUE) AS active_warnings
            """
        )
    ).mappings().first()
    return {"status": "ok", **dict(row)}


@app.get("/api/summary", tags=["Sistem"])
def get_dashboard_summary(db: Session = Depends(get_db)):
    row = db.execute(
        text(
            """
            SELECT
                (SELECT COUNT(*) FROM sensor) AS total_sensor,
                (SELECT COUNT(*) FROM sensor WHERE status = 'NORMAL') AS sensor_normal,
                (SELECT COUNT(*) FROM sensor WHERE status = 'WASPADA') AS sensor_waspada,
                (SELECT COUNT(*) FROM sensor WHERE status = 'SIAGA') AS sensor_siaga,
                (SELECT COUNT(*) FROM sensor WHERE status = 'AWAS') AS sensor_awas,
                (SELECT COUNT(DISTINCT s.id_sensor)
                 FROM sensor s
                 JOIN zona_rawan z ON ST_Intersects(s.lokasi, z.area)) AS sensor_dalam_zona,
                (SELECT COUNT(*) FROM posko) AS total_posko,
                (SELECT COALESCE(SUM(kapasitas), 0) FROM posko) AS total_kapasitas_posko,
                (SELECT COALESCE(SUM(terisi), 0) FROM posko) AS total_terevakuasi,
                (SELECT COUNT(*) FROM zona_rawan) AS total_zona_rawan,
                (SELECT ROUND(COALESCE(SUM(ST_Area(area)) / 10000.0, 0)::numeric, 2)
                 FROM zona_rawan) AS total_luas_zona_ha,
                (SELECT COUNT(*) FROM peringatan_dini WHERE is_active = TRUE) AS active_warnings_count
            """
        )
    ).mappings().first()

    top_sensor = db.execute(
        text(
            """
            SELECT
                s.id_sensor,
                s.nama_sensor,
                s.status,
                s.ketinggian_air_cm,
                s.waktu_update,
                ST_Y(s.lokasi::geometry) AS lat,
                ST_X(s.lokasi::geometry) AS lon,
                nearest.id_posko AS nearest_posko_id,
                nearest.nama_posko AS nearest_posko_nama,
                ROUND(ST_Distance(s.lokasi, nearest.lokasi)::numeric, 1) AS nearest_jarak_meter
            FROM sensor s
            LEFT JOIN LATERAL (
                SELECT id_posko, nama_posko, lokasi
                FROM posko
                ORDER BY lokasi <-> s.lokasi
                LIMIT 1
            ) nearest ON TRUE
            ORDER BY
                CASE s.status WHEN 'AWAS' THEN 1 WHEN 'SIAGA' THEN 2 WHEN 'WASPADA' THEN 3 ELSE 4 END,
                s.ketinggian_air_cm DESC
            LIMIT 1;
            """
        )
    ).mappings().first()

    result = dict(row)
    total_kap = int(result["total_kapasitas_posko"])
    total_terisi = int(result["total_terevakuasi"])
    result["total_luas_zona_ha"] = float(result["total_luas_zona_ha"])
    result["sisa_kapasitas_posko"] = max(0, total_kap - total_terisi)
    result["persen_okupansi"] = round((total_terisi / total_kap * 100.0), 1) if total_kap > 0 else 0.0
    result["sensor_kritis_count"] = int(result["sensor_awas"]) + int(result["sensor_siaga"])

    if result["sensor_awas"] > 0:
        result["status_siaga_tertinggi"] = "AWAS"
    elif result["sensor_siaga"] > 0:
        result["status_siaga_tertinggi"] = "SIAGA"
    elif result["sensor_waspada"] > 0:
        result["status_siaga_tertinggi"] = "WASPADA"
    else:
        result["status_siaga_tertinggi"] = "NORMAL"

    if top_sensor:
        result["sensor_tertinggi"] = {
            "id_sensor": top_sensor["id_sensor"],
            "nama_sensor": top_sensor["nama_sensor"],
            "status": top_sensor["status"],
            "ketinggian_air_cm": int(top_sensor["ketinggian_air_cm"]),
            "waktu_update": top_sensor["waktu_update"].isoformat() if top_sensor["waktu_update"] else None,
            "lat": float(top_sensor["lat"]),
            "lon": float(top_sensor["lon"]),
            "nearest_posko_id": top_sensor["nearest_posko_id"],
            "nearest_posko_nama": top_sensor["nearest_posko_nama"],
            "nearest_jarak_meter": float(top_sensor["nearest_jarak_meter"]) if top_sensor["nearest_jarak_meter"] is not None else None,
        }
    else:
        result["sensor_tertinggi"] = None

    return result


# ============================================================================
# LAYER GEOJSON ENDPOINTS (UNTUK VISUALISASI PETA LEAFLET WARGA & BPBD)
# ============================================================================
@app.get("/api/layers/sungai", tags=["Layer GeoJSON"])
def get_layer_sungai(db: Session = Depends(get_db)):
    rows = db.execute(
        text(
            """
            SELECT
                id_sungai,
                nama_sungai,
                jenis_sungai,
                ROUND(ST_Length(alur)::numeric, 2) AS panjang_meter,
                ROUND((ST_Length(alur) / 1000.0)::numeric, 2) AS panjang_km,
                ST_AsGeoJSON(alur::geometry)::json AS geometry
            FROM sungai
            ORDER BY CASE jenis_sungai WHEN 'UTAMA' THEN 2 ELSE 1 END, id_sungai;
            """
        )
    ).mappings().all()

    features = [
        {
            "type": "Feature",
            "id": r["id_sungai"],
            "geometry": r["geometry"],
            "properties": {
                "id_sungai": r["id_sungai"],
                "nama_sungai": r["nama_sungai"],
                "jenis_sungai": r["jenis_sungai"],
                "panjang_meter": float(r["panjang_meter"]),
                "panjang_km": float(r["panjang_km"]),
            },
        }
        for r in rows
    ]
    return {"type": "FeatureCollection", "features": features}


@app.get("/api/layers/zona-rawan", tags=["Layer GeoJSON"])
def get_layer_zona_rawan(db: Session = Depends(get_db)):
    rows = db.execute(
        text(
            """
            SELECT
                id_zona,
                nama_zona,
                tingkat,
                warna_hex,
                opasitas,
                ROUND(ST_Area(area)::numeric, 2) AS luas_m2,
                ROUND((ST_Area(area) / 10000.0)::numeric, 2) AS luas_ha,
                ST_Y(ST_Centroid(area::geometry)) AS centroid_lat,
                ST_X(ST_Centroid(area::geometry)) AS centroid_lon,
                ST_AsGeoJSON(area::geometry)::json AS geometry
            FROM zona_rawan
            ORDER BY id_zona;
            """
        )
    ).mappings().all()

    features = [
        {
            "type": "Feature",
            "id": r["id_zona"],
            "geometry": r["geometry"],
            "properties": {
                "id_zona": r["id_zona"],
                "nama_zona": r["nama_zona"],
                "tingkat": r["tingkat"],
                "warna_hex": r["warna_hex"],
                "opasitas": float(r["opasitas"]),
                "luas_m2": float(r["luas_m2"]),
                "luas_ha": float(r["luas_ha"]),
                "centroid_lat": float(r["centroid_lat"]),
                "centroid_lon": float(r["centroid_lon"]),
            },
        }
        for r in rows
    ]
    return {"type": "FeatureCollection", "features": features}


@app.get("/api/layers/sensor", tags=["Layer GeoJSON"])
def get_layer_sensor(db: Session = Depends(get_db)):
    rows = db.execute(
        text(
            """
            SELECT DISTINCT ON (s.id_sensor)
                s.id_sensor,
                s.nama_sensor,
                s.status,
                s.ketinggian_air_cm,
                s.waktu_update,
                ST_Y(s.lokasi::geometry) AS lat,
                ST_X(s.lokasi::geometry) AS lon,
                ST_AsGeoJSON(s.lokasi::geometry)::json AS geometry,
                (z.id_zona IS NOT NULL) AS dalam_zona_rawan,
                z.nama_zona,
                z.tingkat AS tingkat_zona,
                sg.nama_sungai,
                sg.jenis_sungai
            FROM sensor s
            LEFT JOIN zona_rawan z
                ON ST_Intersects(s.lokasi, z.area)
            -- Sungai terdekat dari sensor (KNN <->): menentukan sensor sungai utama / anak sungai
            LEFT JOIN LATERAL (
                SELECT r.nama_sungai, r.jenis_sungai
                FROM sungai r
                ORDER BY r.alur <-> s.lokasi
                LIMIT 1
            ) sg ON TRUE
            ORDER BY
                s.id_sensor,
                CASE z.tingkat WHEN 'KRITIS' THEN 1 WHEN 'TINGGI' THEN 2 WHEN 'SEDANG' THEN 3 ELSE 4 END;
            """
        )
    ).mappings().all()

    features = [
        {
            "type": "Feature",
            "id": r["id_sensor"],
            "geometry": r["geometry"],
            "properties": {
                "id_sensor": r["id_sensor"],
                "nama_sensor": r["nama_sensor"],
                "status": r["status"],
                "ketinggian_air_cm": int(r["ketinggian_air_cm"]),
                "waktu_update": r["waktu_update"].isoformat() if r["waktu_update"] else None,
                "lat": float(r["lat"]),
                "lon": float(r["lon"]),
                "dalam_zona_rawan": bool(r["dalam_zona_rawan"]),
                "nama_zona": r["nama_zona"],
                "tingkat_zona": r["tingkat_zona"],
                "nama_sungai": r["nama_sungai"],
                "jenis_sungai": r["jenis_sungai"],
            },
        }
        for r in rows
    ]
    return {"type": "FeatureCollection", "features": features}


@app.get("/api/layers/posko", tags=["Layer GeoJSON"])
def get_layer_posko(db: Session = Depends(get_db)):
    rows = db.execute(
        text(
            """
            SELECT
                id_posko,
                nama_posko,
                kapasitas,
                terisi,
                GREATEST(0, kapasitas - terisi) AS sisa_kapasitas,
                ST_Y(lokasi::geometry) AS lat,
                ST_X(lokasi::geometry) AS lon,
                ST_AsGeoJSON(lokasi::geometry)::json AS geometry
            FROM posko
            ORDER BY id_posko;
            """
        )
    ).mappings().all()

    features = []
    for r in rows:
        kap = int(r["kapasitas"])
        terisi = int(r["terisi"])
        features.append(
            {
                "type": "Feature",
                "id": r["id_posko"],
                "geometry": r["geometry"],
                "properties": {
                    "id_posko": r["id_posko"],
                    "nama_posko": r["nama_posko"],
                    "kapasitas": kap,
                    "terisi": terisi,
                    "sisa_kapasitas": int(r["sisa_kapasitas"]),
                    "persen_terisi": round((terisi / kap * 100.0), 1) if kap > 0 else 0.0,
                    "lat": float(r["lat"]),
                    "lon": float(r["lon"]),
                },
            }
        )
    return {"type": "FeatureCollection", "features": features}


# ============================================================================
# 5 QUERY SPASIAL POSTGIS WAJIB + EVAKUASI WARGA TERDEKAT
# ============================================================================

# 1. Sensor di dalam Zona Rawan (ST_Intersects)
@app.get(
    "/api/analisis/sensor-dalam-zona",
    response_model=SensorInZonaResponse,
    tags=["5 Query Spasial PostGIS"],
)
def query_sensor_dalam_zona(db: Session = Depends(get_db)):
    total_sensor = db.execute(text("SELECT COUNT(*) FROM sensor")).scalar() or 0

    rows = db.execute(
        text(
            """
            SELECT
                s.id_sensor,
                s.nama_sensor,
                s.status,
                s.ketinggian_air_cm,
                ST_Y(s.lokasi::geometry) AS lat,
                ST_X(s.lokasi::geometry) AS lon,
                z.id_zona,
                z.nama_zona,
                z.tingkat,
                z.warna_hex
            FROM sensor s
            JOIN zona_rawan z
                ON ST_Intersects(s.lokasi, z.area)
            ORDER BY
                CASE z.tingkat WHEN 'KRITIS' THEN 1 WHEN 'TINGGI' THEN 2 WHEN 'SEDANG' THEN 3 ELSE 4 END,
                CASE s.status WHEN 'AWAS' THEN 1 WHEN 'SIAGA' THEN 2 WHEN 'WASPADA' THEN 3 ELSE 4 END,
                s.ketinggian_air_cm DESC;
            """
        )
    ).mappings().all()

    items = [
        SensorInZonaItem(
            id_sensor=r["id_sensor"],
            nama_sensor=r["nama_sensor"],
            status=r["status"],
            ketinggian_air_cm=int(r["ketinggian_air_cm"]),
            lat=float(r["lat"]),
            lon=float(r["lon"]),
            id_zona=r["id_zona"],
            nama_zona=r["nama_zona"],
            tingkat=r["tingkat"],
            warna_hex=r["warna_hex"],
        )
        for r in rows
    ]

    return SensorInZonaResponse(
        query_name="Sensor di Dalam Zona Rawan Banjir",
        postgis_function="ST_Intersects(sensor.lokasi, zona_rawan.area)",
        total_sensor_dalam_zona=len(items),
        total_semua_sensor=int(total_sensor),
        items=items,
    )


# 2. Posko dalam Radius dari Titik Klik / Lokasi Warga (ST_DWithin + ST_Distance)
@app.get(
    "/api/analisis/posko-radius",
    response_model=PoskoRadiusResponse,
    tags=["5 Query Spasial PostGIS"],
)
def query_posko_dalam_radius(
    lat: float = Query(..., ge=-90, le=90, description="Lintang (Latitude) titik lokasi"),
    lon: float = Query(..., ge=-180, le=180, description="Bujur (Longitude) titik lokasi"),
    radius: float = Query(
        2000,
        ge=500,
        le=MAX_JARAK_EVAKUASI_M,
        description="Radius pencarian dalam meter (500 - 10000 m)",
    ),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        text(
            """
            SELECT
                p.id_posko,
                p.nama_posko,
                p.kapasitas,
                p.terisi,
                GREATEST(0, p.kapasitas - p.terisi) AS sisa_kapasitas,
                ST_Y(p.lokasi::geometry) AS lat,
                ST_X(p.lokasi::geometry) AS lon,
                ROUND(
                    ST_Distance(
                        p.lokasi,
                        ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
                    )::numeric,
                    2
                ) AS jarak_meter
            FROM posko p
            WHERE ST_DWithin(
                p.lokasi,
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                :radius
            )
            ORDER BY jarak_meter ASC;
            """
        ),
        {"lat": lat, "lon": lon, "radius": radius},
    ).mappings().all()

    items = [
        PoskoRadiusItem(
            id_posko=r["id_posko"],
            nama_posko=r["nama_posko"],
            kapasitas=int(r["kapasitas"]),
            terisi=int(r["terisi"]),
            sisa_kapasitas=int(r["sisa_kapasitas"]),
            lat=float(r["lat"]),
            lon=float(r["lon"]),
            jarak_meter=float(r["jarak_meter"]),
            google_maps_url=build_google_maps_dir_url(
                lat, lon, float(r["lat"]), float(r["lon"])
            ),
        )
        for r in rows
    ]

    return PoskoRadiusResponse(
        query_name="Posko Evakuasi dalam Radius",
        postgis_function="ST_DWithin(posko.lokasi, titik_warga, radius) + ST_Distance",
        titik_cari={"lat": lat, "lon": lon},
        radius_meter=radius,
        total_ditemukan=len(items),
        total_kapasitas=sum(item.kapasitas for item in items),
        total_sisa_kapasitas=sum(item.sisa_kapasitas for item in items),
        items=items,
    )


# 3a. Posko Terdekat dari Sensor Berstatus AWAS (KNN <-> + ST_Distance + ST_MakeLine)
def ambil_posko_terdekat_awas(db: Session, id_sensor: Optional[int] = None) -> List[PoskoTerdekatAwasItem]:
    """
    Posko terdekat dari tiap sensor AWAS. Jika posko itu sudah mencapai AMBANG_HUNIAN_PERSEN,
    posko_alternatif berisi posko terdekat lain yang keterisiannya masih di bawah ambang. Posko
    di sisi Bengawan Solo yang sama dengan posko terdekat didahulukan.
    """
    sql = """
        SELECT
            s.id_sensor,
            s.nama_sensor,
            s.status,
            s.ketinggian_air_cm,
            ST_Y(s.lokasi::geometry) AS sensor_lat,
            ST_X(s.lokasi::geometry) AS sensor_lon,
            nearest.id_posko,
            nearest.nama_posko,
            nearest.kapasitas,
            nearest.terisi,
            GREATEST(0, nearest.kapasitas - nearest.terisi) AS sisa_kapasitas,
            ST_Y(nearest.lokasi::geometry) AS posko_lat,
            ST_X(nearest.lokasi::geometry) AS posko_lon,
            ROUND(ST_Distance(s.lokasi, nearest.lokasi)::numeric, 2) AS jarak_meter,
            ST_AsGeoJSON(
                ST_MakeLine(s.lokasi::geometry, nearest.lokasi::geometry)
            )::json AS garis_geojson,
            alt.id_posko AS alt_id_posko,
            alt.nama_posko AS alt_nama_posko,
            alt.kapasitas AS alt_kapasitas,
            alt.terisi AS alt_terisi,
            ST_Y(alt.lokasi::geometry) AS alt_lat,
            ST_X(alt.lokasi::geometry) AS alt_lon,
            ROUND(ST_Distance(s.lokasi, alt.lokasi)::numeric, 2) AS alt_jarak_meter,
            alt.menyeberang_sungai AS alt_menyeberang_sungai
        FROM sensor s
        CROSS JOIN LATERAL (
            SELECT p.id_posko, p.nama_posko, p.kapasitas, p.terisi, p.lokasi
            FROM posko p
            ORDER BY p.lokasi <-> s.lokasi
            LIMIT 1
        ) AS nearest
        LEFT JOIN LATERAL (
            SELECT
                p.id_posko, p.nama_posko, p.kapasitas, p.terisi, p.lokasi,
                EXISTS (
                    SELECT 1 FROM sungai sg
                    WHERE sg.jenis_sungai = 'UTAMA'
                      AND ST_Intersects(
                          ST_MakeLine(nearest.lokasi::geometry, p.lokasi::geometry)::geography,
                          sg.alur
                      )
                ) AS menyeberang_sungai
            FROM posko p
            WHERE nearest.terisi * 100 >= nearest.kapasitas * :ambang
              AND p.terisi * 100 < p.kapasitas * :ambang
            ORDER BY menyeberang_sungai ASC, ST_Distance(p.lokasi, s.lokasi) ASC
            LIMIT 1
        ) AS alt ON TRUE
        WHERE s.status = 'AWAS'
    """
    params = {"ambang": AMBANG_HUNIAN_PERSEN}
    if id_sensor is not None:
        sql += " AND s.id_sensor = :id_sensor"
        params["id_sensor"] = id_sensor
    sql += " ORDER BY s.ketinggian_air_cm DESC, s.id_sensor;"

    rows = db.execute(text(sql), params).mappings().all()

    return [
        PoskoTerdekatAwasItem(
            id_sensor=r["id_sensor"],
            nama_sensor=r["nama_sensor"],
            status=r["status"],
            ketinggian_air_cm=int(r["ketinggian_air_cm"]),
            sensor_lat=float(r["sensor_lat"]),
            sensor_lon=float(r["sensor_lon"]),
            id_posko=r["id_posko"],
            nama_posko=r["nama_posko"],
            kapasitas=int(r["kapasitas"]),
            terisi=int(r["terisi"]),
            sisa_kapasitas=int(r["sisa_kapasitas"]),
            posko_lat=float(r["posko_lat"]),
            posko_lon=float(r["posko_lon"]),
            jarak_meter=float(r["jarak_meter"]),
            garis_geojson=r["garis_geojson"],
            posko_alternatif=PoskoAlternatifItem(
                id_posko=r["alt_id_posko"],
                nama_posko=r["alt_nama_posko"],
                kapasitas=int(r["alt_kapasitas"]),
                terisi=int(r["alt_terisi"]),
                sisa_kapasitas=int(r["alt_kapasitas"]) - int(r["alt_terisi"]),
                lat=float(r["alt_lat"]),
                lon=float(r["alt_lon"]),
                jarak_meter=float(r["alt_jarak_meter"]),
                menyeberang_sungai=bool(r["alt_menyeberang_sungai"]),
            )
            if r["alt_id_posko"] is not None
            else None,
        )
        for r in rows
    ]


@app.get(
    "/api/analisis/posko-terdekat-awas",
    response_model=PoskoTerdekatAwasResponse,
    tags=["5 Query Spasial PostGIS"],
)
def query_posko_terdekat_awas(
    id_sensor: Optional[int] = Query(
        None,
        description="Opsional: filter hanya untuk 1 id_sensor berstatus AWAS tertentu",
    ),
    db: Session = Depends(get_db),
):
    items = ambil_posko_terdekat_awas(db, id_sensor)
    return PoskoTerdekatAwasResponse(
        query_name="Posko Terdekat dari Sensor Berstatus AWAS",
        postgis_function="ORDER BY posko.lokasi <-> sensor.lokasi LIMIT 1 + ST_Distance + ST_MakeLine",
        total_sensor_awas=len(items),
        items=items,
    )


# 3b. Evakuasi Warga Terdekat (KNN <-> ke Posko dengan Sisa Kapasitas + Google Maps URL)
@app.get("/api/analisis/evakuasi-warga", tags=["5 Query Spasial PostGIS"])
def query_evakuasi_warga(
    lat: float = Query(..., ge=-90, le=90, description="Latitude lokasi warga"),
    lon: float = Query(..., ge=-180, le=180, description="Longitude lokasi warga"),
    db: Session = Depends(get_db),
):
    # Cari 4 posko terbaik dalam jangkauan layanan:
    #   1. posko penuh selalu di urutan akhir
    #   2. utamakan posko di SISI SUNGAI UTAMA YANG SAMA (garis warga->posko tidak memotong Bengawan Solo)
    #   3. utamakan posko dengan keterisian di bawah AMBANG_HUNIAN_PERSEN
    #   4. urutkan berdasarkan jarak rute
    # Akibatnya warga hanya diarahkan menyeberang sungai jika semua posko di sisinya sudah penuh.
    #
    # urutan_tanpa_hunian adalah urutan jika keterisian diabaikan. Jika posko nomor 1 di urutan itu
    # berbeda dari posko terpilih, warga sedang dialihkan dan alasannya dikirim di "pengalihan".
    # Jika posko di seberang sungai, rute dibelokkan lewat jembatan dengan total jarak terpendek:
    #   warga -> jembatan -> posko
    rows = db.execute(
        text(
            """
            WITH titik_warga AS (
                SELECT ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography AS geog
            ),
            kandidat AS (
                SELECT
                    p.id_posko, p.nama_posko, p.kapasitas, p.terisi, p.lokasi,
                    tw.geog AS warga,
                    EXISTS (
                        SELECT 1 FROM sungai s
                        WHERE s.jenis_sungai = 'UTAMA'
                          AND ST_Intersects(
                              ST_MakeLine(tw.geog::geometry, p.lokasi::geometry)::geography,
                              s.alur
                          )
                    ) AS menyeberang_sungai
                FROM posko p, titik_warga tw
                WHERE ST_DWithin(p.lokasi, tw.geog, :maks)
            ),
            rute AS (
                SELECT
                    k.*,
                    j.nama_jembatan,
                    j.lokasi AS jembatan_lokasi,
                    CASE
                        WHEN k.menyeberang_sungai AND j.lokasi IS NOT NULL
                            THEN ST_Distance(k.warga, j.lokasi) + ST_Distance(j.lokasi, k.lokasi)
                        ELSE ST_Distance(k.warga, k.lokasi)
                    END AS jarak_rute
                FROM kandidat k
                LEFT JOIN LATERAL (
                    SELECT jb.nama_jembatan, jb.lokasi
                    FROM jembatan jb
                    WHERE k.menyeberang_sungai
                    ORDER BY ST_Distance(k.warga, jb.lokasi) + ST_Distance(jb.lokasi, k.lokasi)
                    LIMIT 1
                ) j ON TRUE
            ),
            peringkat AS (
                SELECT
                    r.*,
                    ROW_NUMBER() OVER (
                        ORDER BY
                            (terisi >= kapasitas) ASC,
                            menyeberang_sungai ASC,
                            (terisi * 100 >= kapasitas * :ambang) ASC,
                            jarak_rute ASC,
                            id_posko ASC
                    ) AS urutan,
                    ROW_NUMBER() OVER (
                        ORDER BY menyeberang_sungai ASC, jarak_rute ASC, id_posko ASC
                    ) AS urutan_tanpa_hunian
                FROM rute r
            )
            SELECT
                urutan,
                urutan_tanpa_hunian,
                id_posko,
                nama_posko,
                kapasitas,
                terisi,
                GREATEST(0, kapasitas - terisi) AS sisa_kapasitas,
                (kapasitas > terisi) AS tersedia,
                ST_Y(lokasi::geometry) AS posko_lat,
                ST_X(lokasi::geometry) AS posko_lon,
                ROUND(jarak_rute::numeric, 2) AS jarak_meter,
                ROUND(ST_Distance(warga, lokasi)::numeric, 2) AS jarak_lurus_meter,
                menyeberang_sungai,
                nama_jembatan,
                ST_Y(jembatan_lokasi::geometry) AS jembatan_lat,
                ST_X(jembatan_lokasi::geometry) AS jembatan_lon,
                ST_AsGeoJSON(
                    CASE
                        WHEN jembatan_lokasi IS NOT NULL
                            THEN ST_MakeLine(ARRAY[warga::geometry, jembatan_lokasi::geometry, lokasi::geometry])
                        ELSE ST_MakeLine(warga::geometry, lokasi::geometry)
                    END
                )::json AS garis_geojson
            FROM peringkat
            WHERE urutan <= 4 OR urutan_tanpa_hunian = 1
            ORDER BY urutan;
            """
        ),
        {"lat": lat, "lon": lon, "maks": MAX_JARAK_EVAKUASI_M, "ambang": AMBANG_HUNIAN_PERSEN},
    ).mappings().all()

    if not rows:
        raise HTTPException(
            status_code=404,
            detail=(
                f"Lokasi di luar jangkauan layanan: tidak ada posko evakuasi dalam radius "
                f"{MAX_JARAK_EVAKUASI_M // 1000} km dari titik ini. Pilih titik yang lebih dekat ke area layanan posko."
            ),
        )

    # Cek apakah titik warga berada di dalam zona rawan banjir saat ini
    zona_warga = db.execute(
        text(
            """
            SELECT id_zona, nama_zona, tingkat, warna_hex
            FROM zona_rawan
            WHERE ST_Intersects(
                area,
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
            )
            ORDER BY CASE tingkat WHEN 'KRITIS' THEN 1 WHEN 'TINGGI' THEN 2 WHEN 'SEDANG' THEN 3 ELSE 4 END
            LIMIT 1;
            """
        ),
        {"lat": lat, "lon": lon},
    ).mappings().first()

    def serialize_posko(r):
        p_lat = float(r["posko_lat"])
        p_lon = float(r["posko_lon"])
        return {
            "id_posko": r["id_posko"],
            "nama_posko": r["nama_posko"],
            "kapasitas": int(r["kapasitas"]),
            "terisi": int(r["terisi"]),
            "sisa_kapasitas": int(r["sisa_kapasitas"]),
            "tersedia": bool(r["tersedia"]),
            "posko_lat": p_lat,
            "posko_lon": p_lon,
            "jarak_meter": float(r["jarak_meter"]),
            "jarak_lurus_meter": float(r["jarak_lurus_meter"]),
            "garis_geojson": r["garis_geojson"],
            "menyeberang_sungai": bool(r["menyeberang_sungai"]),
            "nama_jembatan": r["nama_jembatan"],
            "jembatan_lat": float(r["jembatan_lat"]) if r["jembatan_lat"] is not None else None,
            "jembatan_lon": float(r["jembatan_lon"]) if r["jembatan_lon"] is not None else None,
            "google_maps_url": build_google_maps_dir_url(lat, lon, p_lat, p_lon),
        }

    formatted = [serialize_posko(r) for r in rows if r["urutan"] <= 4]

    semula = next(r for r in rows if r["urutan_tanpa_hunian"] == 1)
    pengalihan = None
    if semula["urutan"] != 1:
        pengalihan = {
            "id_posko": semula["id_posko"],
            "nama_posko": semula["nama_posko"],
            "kapasitas": int(semula["kapasitas"]),
            "terisi": int(semula["terisi"]),
            "jarak_meter": float(semula["jarak_meter"]),
        }

    return {
        "query_name": "Rute Evakuasi Posko Terdekat untuk Warga",
        "postgis_function": "ST_DWithin + ST_Intersects(garis, sungai utama) + jembatan terdekat (ST_Distance) + ST_MakeLine",
        "titik_warga": {"lat": lat, "lon": lon},
        "dalam_zona_rawan": zona_warga is not None,
        "zona_warga": dict(zona_warga) if zona_warga else None,
        "ambang_hunian_persen": AMBANG_HUNIAN_PERSEN,
        "pengalihan": pengalihan,
        "posko_terdekat": formatted[0],
        "alternatif": formatted[1:],
    }


# 4. Sempadan Sungai 200 Meter (ST_Buffer + ST_AsGeoJSON)
@app.get("/api/analisis/sempadan-sungai", tags=["5 Query Spasial PostGIS"])
def query_sempadan_sungai(
    jarak: float = Query(
        200,
        ge=50,
        le=1000,
        description="Lebar sempadan (buffer) sungai dalam meter (default: 200 m)",
    ),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        text(
            """
            SELECT
                id_sungai,
                nama_sungai,
                ROUND((ST_Area(ST_Buffer(alur, :jarak)) / 10000.0)::numeric, 2) AS luas_sempadan_ha,
                ST_AsGeoJSON(ST_Buffer(alur, :jarak)::geometry)::json AS geometry
            FROM sungai
            WHERE jenis_sungai = 'UTAMA'
            ORDER BY id_sungai;
            """
        ),
        {"jarak": jarak},
    ).mappings().all()

    features = [
        {
            "type": "Feature",
            "id": r["id_sungai"],
            "geometry": r["geometry"],
            "properties": {
                "id_sungai": r["id_sungai"],
                "nama_sungai": r["nama_sungai"],
                "jarak_buffer_m": float(jarak),
                "luas_sempadan_ha": float(r["luas_sempadan_ha"]),
            },
        }
        for r in rows
    ]

    return {
        "type": "FeatureCollection",
        "metadata": {
            "query_name": f"Sempadan Sungai {int(jarak)} Meter",
            "postgis_function": f"ST_Buffer(sungai.alur, {int(jarak)}) + ST_AsGeoJSON",
            "jarak_buffer_m": float(jarak),
            "total_luas_sempadan_ha": round(
                sum(f["properties"]["luas_sempadan_ha"] for f in features), 2
            ),
        },
        "features": features,
    }


# 5. Luas Tiap Zona Rawan dalam Hektare (ST_Area / 10000.0)
@app.get(
    "/api/analisis/luas-zona-rawan",
    response_model=LuasZonaResponse,
    tags=["5 Query Spasial PostGIS"],
)
def query_luas_zona_rawan(db: Session = Depends(get_db)):
    rows = db.execute(
        text(
            """
            SELECT
                id_zona,
                nama_zona,
                tingkat,
                warna_hex,
                opasitas,
                ROUND(ST_Area(area)::numeric, 2) AS luas_m2,
                ROUND((ST_Area(area) / 10000.0)::numeric, 2) AS luas_ha,
                ST_Y(ST_Centroid(area::geometry)) AS centroid_lat,
                ST_X(ST_Centroid(area::geometry)) AS centroid_lon
            FROM zona_rawan
            ORDER BY luas_ha DESC;
            """
        )
    ).mappings().all()

    items = [
        LuasZonaItem(
            id_zona=r["id_zona"],
            nama_zona=r["nama_zona"],
            tingkat=r["tingkat"],
            warna_hex=r["warna_hex"],
            opasitas=float(r["opasitas"]),
            luas_m2=float(r["luas_m2"]),
            luas_ha=float(r["luas_ha"]),
            centroid_lat=float(r["centroid_lat"]),
            centroid_lon=float(r["centroid_lon"]),
        )
        for r in rows
    ]

    return LuasZonaResponse(
        query_name="Luas Tiap Zona Rawan Banjir (Hektare)",
        postgis_function="ROUND((ST_Area(area) / 10000.0)::numeric, 2)",
        total_zona=len(items),
        total_luas_ha=round(sum(item.luas_ha for item in items), 2),
        items=items,
    )


# ============================================================================
# EARLY WARNING SYSTEM (BROADCAST BPBD -> POV WARGA)
# ============================================================================
@app.get("/api/peringatan", tags=["Early Warning System"])
def list_peringatan(
    active_only: bool = Query(False, description="Tampilkan hanya peringatan aktif"),
    db: Session = Depends(get_db),
):
    sql = """
        SELECT
            id_peringatan,
            judul,
            pesan,
            tingkat_bahaya,
            wilayah_terdampak,
            is_active,
            created_at
        FROM peringatan_dini
    """
    if active_only:
        sql += " WHERE is_active = TRUE"
    sql += " ORDER BY is_active DESC, created_at DESC;"

    rows = db.execute(text(sql)).mappings().all()
    items = [
        {
            "id_peringatan": r["id_peringatan"],
            "judul": r["judul"],
            "pesan": r["pesan"],
            "tingkat_bahaya": r["tingkat_bahaya"],
            "wilayah_terdampak": r["wilayah_terdampak"],
            "is_active": bool(r["is_active"]),
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
        }
        for r in rows
    ]
    return {"total": len(items), "items": items}


@app.post("/api/peringatan", status_code=201, tags=["Early Warning System"])
def create_peringatan(
    payload: PeringatanCreateRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    row = db.execute(
        text(
            """
            INSERT INTO peringatan_dini (judul, pesan, tingkat_bahaya, wilayah_terdampak, is_active)
            VALUES (:judul, :pesan, :tingkat_bahaya, :wilayah_terdampak, :is_active)
            RETURNING id_peringatan, judul, pesan, tingkat_bahaya, wilayah_terdampak, is_active, created_at;
            """
        ),
        {
            "judul": payload.judul.strip(),
            "pesan": payload.pesan.strip(),
            "tingkat_bahaya": payload.tingkat_bahaya.value,
            "wilayah_terdampak": payload.wilayah_terdampak.strip(),
            "is_active": payload.is_active,
        },
    ).mappings().first()
    db.commit()
    return {
        "id_peringatan": row["id_peringatan"],
        "judul": row["judul"],
        "pesan": row["pesan"],
        "tingkat_bahaya": row["tingkat_bahaya"],
        "wilayah_terdampak": row["wilayah_terdampak"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"].isoformat() if row["created_at"] else None,
    }


@app.patch("/api/peringatan/{id_peringatan}", tags=["Early Warning System"])
def update_peringatan(
    id_peringatan: int,
    payload: PeringatanUpdateRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    existing = db.execute(
        text("SELECT * FROM peringatan_dini WHERE id_peringatan = :id"),
        {"id": id_peringatan},
    ).mappings().first()
    if not existing:
        raise HTTPException(status_code=404, detail="Peringatan dini tidak ditemukan.")

    row = db.execute(
        text(
            """
            UPDATE peringatan_dini
            SET
                judul = COALESCE(:judul, judul),
                pesan = COALESCE(:pesan, pesan),
                tingkat_bahaya = COALESCE(:tingkat_bahaya, tingkat_bahaya),
                wilayah_terdampak = COALESCE(:wilayah_terdampak, wilayah_terdampak),
                is_active = COALESCE(:is_active, is_active)
            WHERE id_peringatan = :id
            RETURNING id_peringatan, judul, pesan, tingkat_bahaya, wilayah_terdampak, is_active, created_at;
            """
        ),
        {
            "id": id_peringatan,
            "judul": payload.judul.strip() if payload.judul is not None else None,
            "pesan": payload.pesan.strip() if payload.pesan is not None else None,
            "tingkat_bahaya": payload.tingkat_bahaya.value if payload.tingkat_bahaya is not None else None,
            "wilayah_terdampak": payload.wilayah_terdampak.strip() if payload.wilayah_terdampak is not None else None,
            "is_active": payload.is_active,
        },
    ).mappings().first()
    db.commit()
    return {
        "id_peringatan": row["id_peringatan"],
        "judul": row["judul"],
        "pesan": row["pesan"],
        "tingkat_bahaya": row["tingkat_bahaya"],
        "wilayah_terdampak": row["wilayah_terdampak"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"].isoformat() if row["created_at"] else None,
    }


@app.delete("/api/peringatan/{id_peringatan}", tags=["Early Warning System"])
def delete_peringatan(
    id_peringatan: int,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    deleted = db.execute(
        text("DELETE FROM peringatan_dini WHERE id_peringatan = :id RETURNING id_peringatan"),
        {"id": id_peringatan},
    ).first()
    if not deleted:
        raise HTTPException(status_code=404, detail="Peringatan dini tidak ditemukan.")
    db.commit()
    return {"status": "ok", "deleted_id": id_peringatan}


# ============================================================================
# STATISTIK & TELEMETRI (CHART.JS BPBD COMMAND CENTER)
# ============================================================================
@app.get("/api/statistik/sensor-tren", tags=["Statistik BPBD"])
def get_sensor_trend_stats(
    id_sensor: Optional[int] = Query(None, description="ID sensor untuk detail tren riwayat"),
    db: Session = Depends(get_db),
):
    sensors = db.execute(
        text(
            """
            SELECT
                id_sensor,
                nama_sensor,
                status,
                ketinggian_air_cm,
                waktu_update
            FROM sensor
            ORDER BY ketinggian_air_cm DESC, id_sensor ASC;
            """
        )
    ).mappings().all()

    sensor_list = [
        {
            "id_sensor": s["id_sensor"],
            "nama_sensor": s["nama_sensor"],
            "status": s["status"],
            "ketinggian_air_cm": int(s["ketinggian_air_cm"]),
            "waktu_update": s["waktu_update"].isoformat() if s["waktu_update"] else None,
        }
        for s in sensors
    ]

    selected_id = id_sensor or (sensor_list[0]["id_sensor"] if sensor_list else None)
    riwayat = []
    if selected_id is not None:
        hist_rows = db.execute(
            text(
                """
                SELECT ketinggian_air_cm, status, recorded_at
                FROM (
                    SELECT id_riwayat, ketinggian_air_cm, status, recorded_at
                    FROM riwayat_sensor
                    WHERE id_sensor = :id_sensor
                    ORDER BY recorded_at DESC, id_riwayat DESC
                    LIMIT 24
                ) AS terbaru
                ORDER BY recorded_at ASC, id_riwayat ASC;
                """
            ),
            {"id_sensor": selected_id},
        ).mappings().all()
        riwayat = [
            {
                "ketinggian_air_cm": int(h["ketinggian_air_cm"]),
                "status": h["status"],
                "recorded_at": h["recorded_at"].isoformat() if h["recorded_at"] else None,
            }
            for h in hist_rows
        ]

    return {
        "ambang_batas_cm": {"WASPADA": 150, "SIAGA": 200, "AWAS": 250},
        "sensors": sensor_list,
        "selected_sensor_id": selected_id,
        "riwayat": riwayat,
    }


@app.get("/api/statistik/evakuasi-posko", tags=["Statistik BPBD"])
def get_posko_evacuation_stats(db: Session = Depends(get_db)):
    rows = db.execute(
        text(
            """
            SELECT
                id_posko,
                nama_posko,
                kapasitas,
                terisi,
                GREATEST(0, kapasitas - terisi) AS sisa_kapasitas
            FROM posko
            ORDER BY terisi DESC, kapasitas DESC;
            """
        )
    ).mappings().all()

    items = []
    total_kap = 0
    total_terisi = 0
    for r in rows:
        kap = int(r["kapasitas"])
        ter = int(r["terisi"])
        total_kap += kap
        total_terisi += ter
        items.append(
            {
                "id_posko": r["id_posko"],
                "nama_posko": r["nama_posko"],
                "kapasitas": kap,
                "terisi": ter,
                "sisa_kapasitas": int(r["sisa_kapasitas"]),
                "persen_terisi": round((ter / kap * 100.0), 1) if kap > 0 else 0.0,
            }
        )

    return {
        "total_posko": len(items),
        "total_kapasitas": total_kap,
        "total_terevakuasi": total_terisi,
        "total_sisa_kapasitas": max(0, total_kap - total_terisi),
        "persen_okupansi": round((total_terisi / total_kap * 100.0), 1) if total_kap > 0 else 0.0,
        "items": items,
    }


# ============================================================================
# BPBD ADMIN CRUD: ZONA RAWAN BANJIR (POLIGON LEAFLET.DRAW / BUFFER + WARNA)
# ============================================================================
@app.post("/api/admin/zona-rawan", status_code=201, tags=["Admin BPBD (Spasial)"])
def create_zona_rawan(
    payload: ZonaRawanCreateRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    if payload.geometry is not None:
        geom_json = json.dumps(payload.geometry)
        try:
            row = db.execute(
                text(
                    """
                    WITH geom_valid AS (
                        SELECT ST_GeometryN(
                            ST_Multi(
                                ST_CollectionExtract(
                                    ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(:geom_json), 4326)),
                                    3
                                )
                            ),
                            1
                        ) AS poly
                    )
                    INSERT INTO zona_rawan (nama_zona, tingkat, warna_hex, opasitas, area)
                    SELECT :nama_zona, :tingkat, :warna_hex, :opasitas, poly::geography
                    FROM geom_valid
                    WHERE poly IS NOT NULL AND NOT ST_IsEmpty(poly)
                    RETURNING
                        id_zona,
                        nama_zona,
                        tingkat,
                        warna_hex,
                        opasitas,
                        ROUND((ST_Area(area) / 10000.0)::numeric, 2) AS luas_ha;
                    """
                ),
                {
                    "geom_json": geom_json,
                    "nama_zona": payload.nama_zona.strip(),
                    "tingkat": payload.tingkat.value,
                    "warna_hex": payload.warna_hex,
                    "opasitas": payload.opasitas,
                },
            ).mappings().first()
        except Exception as exc:
            db.rollback()
            raise HTTPException(
                status_code=400, detail=f"Geometri poligon tidak valid: {exc}"
            ) from exc
    elif (
        payload.buffer_lat is not None
        and payload.buffer_lon is not None
        and payload.buffer_radius_m is not None
    ):
        row = db.execute(
            text(
                """
                INSERT INTO zona_rawan (nama_zona, tingkat, warna_hex, opasitas, area)
                VALUES (
                    :nama_zona,
                    :tingkat,
                    :warna_hex,
                    :opasitas,
                    ST_Buffer(
                        ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                        :radius
                    )
                )
                RETURNING
                    id_zona,
                    nama_zona,
                    tingkat,
                    warna_hex,
                    opasitas,
                    ROUND((ST_Area(area) / 10000.0)::numeric, 2) AS luas_ha;
                """
            ),
            {
                "nama_zona": payload.nama_zona.strip(),
                "tingkat": payload.tingkat.value,
                "warna_hex": payload.warna_hex,
                "opasitas": payload.opasitas,
                "lat": payload.buffer_lat,
                "lon": payload.buffer_lon,
                "radius": payload.buffer_radius_m,
            },
        ).mappings().first()
    else:
        raise HTTPException(
            status_code=400,
            detail="Sertakan geometri poligon atau koordinat buffer (buffer_lat, buffer_lon, buffer_radius_m).",
        )

    if not row:
        db.rollback()
        raise HTTPException(status_code=400, detail="Poligon kosong atau tidak dapat diproses.")

    db.commit()
    return {
        "id_zona": row["id_zona"],
        "nama_zona": row["nama_zona"],
        "tingkat": row["tingkat"],
        "warna_hex": row["warna_hex"],
        "opasitas": float(row["opasitas"]),
        "luas_ha": float(row["luas_ha"]),
    }


@app.put("/api/admin/zona-rawan/{id_zona}", tags=["Admin BPBD (Spasial)"])
def update_zona_rawan(
    id_zona: int,
    payload: ZonaRawanEditRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    existing = db.execute(
        text("SELECT id_zona FROM zona_rawan WHERE id_zona = :id"),
        {"id": id_zona},
    ).first()
    if not existing:
        raise HTTPException(status_code=404, detail="Zona rawan tidak ditemukan.")

    if payload.geometry is not None:
        geom_json = json.dumps(payload.geometry)
        row = db.execute(
            text(
                """
                UPDATE zona_rawan
                SET
                    nama_zona = COALESCE(:nama_zona, nama_zona),
                    tingkat = COALESCE(:tingkat, tingkat),
                    warna_hex = COALESCE(:warna_hex, warna_hex),
                    opasitas = COALESCE(:opasitas, opasitas),
                    area = ST_GeometryN(
                        ST_Multi(
                            ST_CollectionExtract(
                                ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(:geom_json), 4326)),
                                3
                            )
                        ),
                        1
                    )::geography
                WHERE id_zona = :id
                RETURNING
                    id_zona, nama_zona, tingkat, warna_hex, opasitas,
                    ROUND((ST_Area(area) / 10000.0)::numeric, 2) AS luas_ha;
                """
            ),
            {
                "id": id_zona,
                "nama_zona": payload.nama_zona.strip() if payload.nama_zona else None,
                "tingkat": payload.tingkat.value if payload.tingkat else None,
                "warna_hex": payload.warna_hex,
                "opasitas": payload.opasitas,
                "geom_json": geom_json,
            },
        ).mappings().first()
    else:
        row = db.execute(
            text(
                """
                UPDATE zona_rawan
                SET
                    nama_zona = COALESCE(:nama_zona, nama_zona),
                    tingkat = COALESCE(:tingkat, tingkat),
                    warna_hex = COALESCE(:warna_hex, warna_hex),
                    opasitas = COALESCE(:opasitas, opasitas)
                WHERE id_zona = :id
                RETURNING
                    id_zona, nama_zona, tingkat, warna_hex, opasitas,
                    ROUND((ST_Area(area) / 10000.0)::numeric, 2) AS luas_ha;
                """
            ),
            {
                "id": id_zona,
                "nama_zona": payload.nama_zona.strip() if payload.nama_zona else None,
                "tingkat": payload.tingkat.value if payload.tingkat else None,
                "warna_hex": payload.warna_hex,
                "opasitas": payload.opasitas,
            },
        ).mappings().first()

    db.commit()
    return {
        "id_zona": row["id_zona"],
        "nama_zona": row["nama_zona"],
        "tingkat": row["tingkat"],
        "warna_hex": row["warna_hex"],
        "opasitas": float(row["opasitas"]),
        "luas_ha": float(row["luas_ha"]),
    }


@app.delete("/api/admin/zona-rawan/{id_zona}", tags=["Admin BPBD (Spasial)"])
def delete_zona_rawan(
    id_zona: int,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    deleted = db.execute(
        text("DELETE FROM zona_rawan WHERE id_zona = :id RETURNING id_zona"),
        {"id": id_zona},
    ).first()
    if not deleted:
        raise HTTPException(status_code=404, detail="Zona rawan tidak ditemukan.")
    db.commit()
    return {"status": "ok", "deleted_id": id_zona}


# ============================================================================
# BPBD ADMIN CRUD: POSKO EVAKUASI
# ============================================================================
@app.post("/api/admin/posko", status_code=201, tags=["Admin BPBD (Spasial)"])
def create_posko(
    payload: PoskoCreateRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    row = db.execute(
        text(
            """
            INSERT INTO posko (nama_posko, kapasitas, terisi, lokasi)
            VALUES (
                :nama_posko,
                :kapasitas,
                :terisi,
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
            )
            RETURNING
                id_posko, nama_posko, kapasitas, terisi,
                ST_Y(lokasi::geometry) AS lat,
                ST_X(lokasi::geometry) AS lon;
            """
        ),
        {
            "nama_posko": payload.nama_posko.strip(),
            "kapasitas": payload.kapasitas,
            "terisi": min(payload.terisi, payload.kapasitas),
            "lat": payload.lat,
            "lon": payload.lon,
        },
    ).mappings().first()
    db.commit()
    return {
        "id_posko": row["id_posko"],
        "nama_posko": row["nama_posko"],
        "kapasitas": int(row["kapasitas"]),
        "terisi": int(row["terisi"]),
        "lat": float(row["lat"]),
        "lon": float(row["lon"]),
    }


@app.put("/api/admin/posko/{id_posko}", tags=["Admin BPBD (Spasial)"])
def update_posko(
    id_posko: int,
    payload: PoskoEditRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    existing = db.execute(
        text("SELECT id_posko, kapasitas, terisi FROM posko WHERE id_posko = :id"),
        {"id": id_posko},
    ).mappings().first()
    if not existing:
        raise HTTPException(status_code=404, detail="Posko evakuasi tidak ditemukan.")

    new_kap = payload.kapasitas if payload.kapasitas is not None else int(existing["kapasitas"])
    new_terisi = payload.terisi if payload.terisi is not None else int(existing["terisi"])

    if payload.lat is not None and payload.lon is not None:
        row = db.execute(
            text(
                """
                UPDATE posko
                SET
                    nama_posko = COALESCE(:nama_posko, nama_posko),
                    kapasitas = :kapasitas,
                    terisi = :terisi,
                    lokasi = ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
                WHERE id_posko = :id
                RETURNING id_posko, nama_posko, kapasitas, terisi,
                          ST_Y(lokasi::geometry) AS lat, ST_X(lokasi::geometry) AS lon;
                """
            ),
            {
                "id": id_posko,
                "nama_posko": payload.nama_posko.strip() if payload.nama_posko else None,
                "kapasitas": new_kap,
                "terisi": new_terisi,
                "lat": payload.lat,
                "lon": payload.lon,
            },
        ).mappings().first()
    else:
        row = db.execute(
            text(
                """
                UPDATE posko
                SET
                    nama_posko = COALESCE(:nama_posko, nama_posko),
                    kapasitas = :kapasitas,
                    terisi = :terisi
                WHERE id_posko = :id
                RETURNING id_posko, nama_posko, kapasitas, terisi,
                          ST_Y(lokasi::geometry) AS lat, ST_X(lokasi::geometry) AS lon;
                """
            ),
            {
                "id": id_posko,
                "nama_posko": payload.nama_posko.strip() if payload.nama_posko else None,
                "kapasitas": new_kap,
                "terisi": new_terisi,
            },
        ).mappings().first()

    db.commit()
    return {
        "id_posko": row["id_posko"],
        "nama_posko": row["nama_posko"],
        "kapasitas": int(row["kapasitas"]),
        "terisi": int(row["terisi"]),
        "sisa_kapasitas": max(0, int(row["kapasitas"]) - int(row["terisi"])),
        "lat": float(row["lat"]),
        "lon": float(row["lon"]),
    }


@app.delete("/api/admin/posko/{id_posko}", tags=["Admin BPBD (Spasial)"])
def delete_posko(
    id_posko: int,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    deleted = db.execute(
        text("DELETE FROM posko WHERE id_posko = :id RETURNING id_posko"),
        {"id": id_posko},
    ).first()
    if not deleted:
        raise HTTPException(status_code=404, detail="Posko evakuasi tidak ditemukan.")
    db.commit()
    return {"status": "ok", "deleted_id": id_posko}


# ============================================================================
# BPBD ADMIN CRUD: SENSOR TINGGI MUKA AIR (TMA)
# ============================================================================
@app.post("/api/admin/sensor", status_code=201, tags=["Admin BPBD (Spasial)"])
def create_sensor(
    payload: SensorCreateRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    row = db.execute(
        text(
            """
            INSERT INTO sensor (nama_sensor, status, ketinggian_air_cm, waktu_update, lokasi)
            VALUES (
                :nama_sensor,
                :status,
                :ketinggian_air_cm,
                NOW(),
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
            )
            RETURNING
                id_sensor, nama_sensor, status, ketinggian_air_cm, waktu_update,
                ST_Y(lokasi::geometry) AS lat,
                ST_X(lokasi::geometry) AS lon;
            """
        ),
        {
            "nama_sensor": payload.nama_sensor.strip(),
            "status": payload.status.value,
            "ketinggian_air_cm": payload.ketinggian_air_cm,
            "lat": payload.lat,
            "lon": payload.lon,
        },
    ).mappings().first()

    # Catat titik awal di riwayat_sensor untuk Chart.js
    db.execute(
        text(
            """
            INSERT INTO riwayat_sensor (id_sensor, ketinggian_air_cm, status, recorded_at)
            VALUES (:id_sensor, :tma, :status, NOW());
            """
        ),
        {
            "id_sensor": row["id_sensor"],
            "tma": payload.ketinggian_air_cm,
            "status": payload.status.value,
        },
    )
    db.commit()

    return {
        "id_sensor": row["id_sensor"],
        "nama_sensor": row["nama_sensor"],
        "status": row["status"],
        "ketinggian_air_cm": int(row["ketinggian_air_cm"]),
        "waktu_update": row["waktu_update"].isoformat() if row["waktu_update"] else None,
        "lat": float(row["lat"]),
        "lon": float(row["lon"]),
    }


def _update_sensor_status_handler(
    id_sensor: int, payload: SensorStatusUpdate, db: Session
) -> SensorUpdateResponse:
    existing = db.execute(
        text(
            """
            SELECT id_sensor, nama_sensor, status, ketinggian_air_cm
            FROM sensor
            WHERE id_sensor = :id_sensor
            """
        ),
        {"id_sensor": id_sensor},
    ).mappings().first()

    if not existing:
        raise HTTPException(
            status_code=404, detail=f"Sensor dengan id {id_sensor} tidak ditemukan."
        )

    status_lama = existing["status"]
    new_tma = (
        payload.ketinggian_air_cm
        if payload.ketinggian_air_cm is not None
        else DEFAULT_TMA_BY_STATUS.get(payload.status.value, int(existing["ketinggian_air_cm"]))
    )

    updated = db.execute(
        text(
            """
            UPDATE sensor
            SET
                status = :status,
                ketinggian_air_cm = :ketinggian_air_cm,
                waktu_update = NOW()
            WHERE id_sensor = :id_sensor
            RETURNING
                id_sensor,
                nama_sensor,
                status,
                ketinggian_air_cm,
                ST_Y(lokasi::geometry) AS lat,
                ST_X(lokasi::geometry) AS lon
            """
        ),
        {
            "status": payload.status.value,
            "ketinggian_air_cm": new_tma,
            "id_sensor": id_sensor,
        },
    ).mappings().first()

    # Simpan riwayat perubahan ke tabel riwayat_sensor untuk grafik tren
    db.execute(
        text(
            """
            INSERT INTO riwayat_sensor (id_sensor, ketinggian_air_cm, status, recorded_at)
            VALUES (:id_sensor, :tma, :status, NOW());
            """
        ),
        {
            "id_sensor": id_sensor,
            "tma": new_tma,
            "status": payload.status.value,
        },
    )
    db.commit()

    posko_terdekat = None
    if payload.status.value == "AWAS":
        posko_terdekat = next(iter(ambil_posko_terdekat_awas(db, id_sensor)), None)

    return SensorUpdateResponse(
        id_sensor=updated["id_sensor"],
        nama_sensor=updated["nama_sensor"],
        status_lama=status_lama,
        status_baru=updated["status"],
        ketinggian_air_cm=int(updated["ketinggian_air_cm"]),
        lat=float(updated["lat"]),
        lon=float(updated["lon"]),
        posko_terdekat=posko_terdekat,
    )


@app.patch(
    "/api/sensor/{id_sensor}/status",
    response_model=SensorUpdateResponse,
    tags=["Admin BPBD (Spasial)"],
)
def patch_sensor_status(
    id_sensor: int,
    payload: SensorStatusUpdate,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    return _update_sensor_status_handler(id_sensor, payload, db)


@app.put(
    "/api/sensor/{id_sensor}/status",
    response_model=SensorUpdateResponse,
    tags=["Admin BPBD (Spasial)"],
)
def put_sensor_status(
    id_sensor: int,
    payload: SensorStatusUpdate,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    return _update_sensor_status_handler(id_sensor, payload, db)


@app.put("/api/admin/sensor/{id_sensor}", tags=["Admin BPBD (Spasial)"])
def edit_sensor_full(
    id_sensor: int,
    payload: SensorEditRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    existing = db.execute(
        text("SELECT id_sensor, status, ketinggian_air_cm FROM sensor WHERE id_sensor = :id"),
        {"id": id_sensor},
    ).mappings().first()
    if not existing:
        raise HTTPException(status_code=404, detail="Sensor tidak ditemukan.")

    new_status = payload.status.value if payload.status is not None else existing["status"]
    new_tma = (
        payload.ketinggian_air_cm
        if payload.ketinggian_air_cm is not None
        else int(existing["ketinggian_air_cm"])
    )

    if payload.lat is not None and payload.lon is not None:
        row = db.execute(
            text(
                """
                UPDATE sensor
                SET
                    nama_sensor = COALESCE(:nama_sensor, nama_sensor),
                    status = :status,
                    ketinggian_air_cm = :tma,
                    waktu_update = NOW(),
                    lokasi = ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
                WHERE id_sensor = :id
                RETURNING id_sensor, nama_sensor, status, ketinggian_air_cm,
                          ST_Y(lokasi::geometry) AS lat, ST_X(lokasi::geometry) AS lon;
                """
            ),
            {
                "id": id_sensor,
                "nama_sensor": payload.nama_sensor.strip() if payload.nama_sensor else None,
                "status": new_status,
                "tma": new_tma,
                "lat": payload.lat,
                "lon": payload.lon,
            },
        ).mappings().first()
    else:
        row = db.execute(
            text(
                """
                UPDATE sensor
                SET
                    nama_sensor = COALESCE(:nama_sensor, nama_sensor),
                    status = :status,
                    ketinggian_air_cm = :tma,
                    waktu_update = NOW()
                WHERE id_sensor = :id
                RETURNING id_sensor, nama_sensor, status, ketinggian_air_cm,
                          ST_Y(lokasi::geometry) AS lat, ST_X(lokasi::geometry) AS lon;
                """
            ),
            {
                "id": id_sensor,
                "nama_sensor": payload.nama_sensor.strip() if payload.nama_sensor else None,
                "status": new_status,
                "tma": new_tma,
            },
        ).mappings().first()

    db.execute(
        text(
            """
            INSERT INTO riwayat_sensor (id_sensor, ketinggian_air_cm, status, recorded_at)
            VALUES (:id_sensor, :tma, :status, NOW());
            """
        ),
        {"id_sensor": id_sensor, "tma": new_tma, "status": new_status},
    )
    db.commit()
    return {
        "id_sensor": row["id_sensor"],
        "nama_sensor": row["nama_sensor"],
        "status": row["status"],
        "ketinggian_air_cm": int(row["ketinggian_air_cm"]),
        "lat": float(row["lat"]),
        "lon": float(row["lon"]),
    }


@app.delete("/api/admin/sensor/{id_sensor}", tags=["Admin BPBD (Spasial)"])
def delete_sensor(
    id_sensor: int,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    deleted = db.execute(
        text("DELETE FROM sensor WHERE id_sensor = :id RETURNING id_sensor"),
        {"id": id_sensor},
    ).first()
    if not deleted:
        raise HTTPException(status_code=404, detail="Sensor tidak ditemukan.")
    db.commit()
    return {"status": "ok", "deleted_id": id_sensor}


@app.post("/api/sensor/reset-demo", tags=["Admin BPBD (Spasial)"])
def reset_demo_sensor_status(
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    """Mengembalikan status dan ketinggian air seluruh sensor bawaan ke kondisi awal demo."""
    defaults = {
        "Sensor Tanggul Telukan": ("NORMAL", 118),
        "Sensor Jembatan Bacem": ("WASPADA", 176),
        "Sensor Pintu Air Langenharjo": ("SIAGA", 218),
        "Sensor Bendung Semanggi": ("AWAS", 278),
        "Sensor Pintu Air Mojo": ("SIAGA", 236),
        "Sensor Tanggul Kampung Sewu": ("WASPADA", 188),
        "Sensor Pucangsawit": ("SIAGA", 229),
        "Sensor Jembatan Jurug": ("AWAS", 262),
        "Sensor Bantaran Palur": ("WASPADA", 164),
        "Sensor Tanggul Ngringo Utara": ("NORMAL", 128),
        "Sensor Bendung Kebakkramat": ("WASPADA", 158),
        "Sensor Jembatan Kemiri": ("NORMAL", 112),
        "Sensor Kali Pepe Tengah": ("WASPADA", 168),
        "Sensor Kali Anyar Hulu": ("NORMAL", 114),
        "Sensor Kali Gajah": ("NORMAL", 105),
        "Sensor Kali Samin Hilir": ("SIAGA", 209),
        "Sensor Kali Pepe Hilir": ("WASPADA", 172),
        "Sensor Kali Anyar Hilir": ("NORMAL", 122),
        "Sensor Kali Pepe Hulu": ("NORMAL", 96),
        "Sensor Kali Samin Hulu": ("NORMAL", 108),
    }
    for nama, (st, tma) in defaults.items():
        # Catat di riwayat hanya bila nilainya berubah, agar grafik tren berakhir di tinggi air saat ini
        db.execute(
            text(
                """
                INSERT INTO riwayat_sensor (id_sensor, ketinggian_air_cm, status, recorded_at)
                SELECT id_sensor, :tma, :status, NOW()
                FROM sensor
                WHERE nama_sensor = :nama AND (ketinggian_air_cm, status) IS DISTINCT FROM (:tma, :status)
                """
            ),
            {"status": st, "tma": tma, "nama": nama},
        )
        db.execute(
            text(
                """
                UPDATE sensor
                SET status = :status, ketinggian_air_cm = :tma, waktu_update = NOW()
                WHERE nama_sensor = :nama
                """
            ),
            {"status": st, "tma": tma, "nama": nama},
        )
    db.commit()
    return {"status": "ok", "message": "Seluruh status & TMA sensor dikembalikan ke kondisi awal."}


# ============================================================================
# STATIC FRONTEND SERVING + LOGO ASSET
# ============================================================================
if FRONTEND_DIR.exists():
    app.mount(
        "/static",
        StaticFiles(directory=str(FRONTEND_DIR)),
        name="static",
    )


@app.get("/LogoBPBDSolo.png", include_in_schema=False)
def serve_logo_alias():
    logo_static = FRONTEND_DIR / "images" / "LogoBPBDSolo.png"
    logo_root = PROJECT_ROOT / "LogoBPBDSolo.png"
    target = logo_static if logo_static.exists() else logo_root
    if not target.exists():
        raise HTTPException(status_code=404, detail="Logo BPBD tidak ditemukan.")
    return FileResponse(str(target), media_type="image/png")


@app.get("/", include_in_schema=False)
def serve_index():
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend belum tersedia.")
    return FileResponse(str(index_path))

@app.get("/petugas", include_in_schema=False)
def serve_petugas():
    return FileResponse(str(FRONTEND_DIR / "petugas.html"))
