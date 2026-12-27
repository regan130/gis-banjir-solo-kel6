from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class SensorStatus(str, Enum):
    NORMAL = "NORMAL"
    WASPADA = "WASPADA"
    SIAGA = "SIAGA"
    AWAS = "AWAS"


class ZonaTingkat(str, Enum):
    RENDAH = "RENDAH"
    SEDANG = "SEDANG"
    TINGGI = "TINGGI"
    KRITIS = "KRITIS"


class PeringatanTingkat(str, Enum):
    WASPADA = "WASPADA"
    SIAGA = "SIAGA"
    AWAS = "AWAS"
    KRITIS = "KRITIS"


# ============================================================================
# AUTH SCHEMAS
# ============================================================================
class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    username: str
    role: str
    nama: str


# ============================================================================
# SENSOR CRUD SCHEMAS
# ============================================================================
class SensorStatusUpdate(BaseModel):
    status: SensorStatus
    ketinggian_air_cm: Optional[int] = Field(None, ge=0, le=1000)


class SensorCreateRequest(BaseModel):
    nama_sensor: str = Field(..., min_length=2, max_length=120)
    status: SensorStatus = SensorStatus.NORMAL
    ketinggian_air_cm: int = Field(110, ge=0, le=1000)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)


class SensorEditRequest(BaseModel):
    nama_sensor: Optional[str] = Field(None, min_length=2, max_length=120)
    status: Optional[SensorStatus] = None
    ketinggian_air_cm: Optional[int] = Field(None, ge=0, le=1000)
    lat: Optional[float] = Field(None, ge=-90, le=90)
    lon: Optional[float] = Field(None, ge=-180, le=180)


# ============================================================================
# POSKO CRUD SCHEMAS
# ============================================================================
class PoskoCreateRequest(BaseModel):
    nama_posko: str = Field(..., min_length=2, max_length=120)
    kapasitas: int = Field(..., gt=0, le=10000)
    terisi: int = Field(0, ge=0, le=10000)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)


class PoskoEditRequest(BaseModel):
    nama_posko: Optional[str] = Field(None, min_length=2, max_length=120)
    kapasitas: Optional[int] = Field(None, gt=0, le=10000)
    terisi: Optional[int] = Field(None, ge=0, le=10000)
    lat: Optional[float] = Field(None, ge=-90, le=90)
    lon: Optional[float] = Field(None, ge=-180, le=180)


# ============================================================================
# ZONA RAWAN CRUD SCHEMAS
# ============================================================================
class ZonaRawanCreateRequest(BaseModel):
    nama_zona: str = Field(..., min_length=2, max_length=150)
    tingkat: ZonaTingkat = ZonaTingkat.SEDANG
    warna_hex: str = Field("#E87A24", pattern=r"^#[0-9A-Fa-f]{6}$")
    opasitas: float = Field(0.35, ge=0.05, le=0.95)
    # Mode 1: GeoJSON Polygon dari peta (Leaflet-Geoman)
    geometry: Optional[Dict[str, Any]] = None
    # Mode 2: Buffer titik (ST_Buffer)
    buffer_lat: Optional[float] = Field(None, ge=-90, le=90)
    buffer_lon: Optional[float] = Field(None, ge=-180, le=180)
    buffer_radius_m: Optional[float] = Field(None, ge=50, le=5000)


class ZonaRawanEditRequest(BaseModel):
    nama_zona: Optional[str] = Field(None, min_length=2, max_length=150)
    tingkat: Optional[ZonaTingkat] = None
    warna_hex: Optional[str] = Field(None, pattern=r"^#[0-9A-Fa-f]{6}$")
    opasitas: Optional[float] = Field(None, ge=0.05, le=0.95)
    geometry: Optional[Dict[str, Any]] = None


# ============================================================================
# PERINGATAN DINI (EARLY WARNING) SCHEMAS
# ============================================================================
class PeringatanCreateRequest(BaseModel):
    judul: str = Field(..., min_length=3, max_length=180)
    pesan: str = Field(..., min_length=5, max_length=2000)
    tingkat_bahaya: PeringatanTingkat = PeringatanTingkat.AWAS
    wilayah_terdampak: str = Field(..., min_length=2, max_length=220)
    is_active: bool = True


class PeringatanUpdateRequest(BaseModel):
    judul: Optional[str] = Field(None, min_length=3, max_length=180)
    pesan: Optional[str] = Field(None, min_length=5, max_length=2000)
    tingkat_bahaya: Optional[PeringatanTingkat] = None
    wilayah_terdampak: Optional[str] = Field(None, min_length=2, max_length=220)
    is_active: Optional[bool] = None


# ============================================================================
# SURAT PENGANTAR (MENU LAPORAN) SCHEMAS
# ============================================================================
class BagianLaporan(str, Enum):
    SENSOR = "sensor"
    POSKO_TERDEKAT = "posko_terdekat"
    ZONA = "zona"
    KETERISIAN = "keterisian"
    PERINGATAN = "peringatan"


class SuratPengantarRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    nomor_surat: str = Field(..., min_length=3, max_length=60)
    tujuan: str = Field(..., min_length=3, max_length=120)
    tujuan_tempat: str = Field("Tempat", min_length=2, max_length=60)
    penandatangan: str = Field(..., min_length=3, max_length=80)
    jumlah_salinan: int = Field(1, ge=1, le=20)
    isi_laporan: List[BagianLaporan] = Field(..., min_length=1)


# ============================================================================
# SPATIAL QUERY RESPONSE SCHEMAS
# ============================================================================
class SensorInZonaItem(BaseModel):
    id_sensor: int
    nama_sensor: str
    status: str
    ketinggian_air_cm: int
    lat: float
    lon: float
    id_zona: int
    nama_zona: str
    tingkat: str
    warna_hex: str


class SensorInZonaResponse(BaseModel):
    query_name: str
    postgis_function: str
    total_sensor_dalam_zona: int
    total_semua_sensor: int
    items: List[SensorInZonaItem]


class PoskoRadiusItem(BaseModel):
    id_posko: int
    nama_posko: str
    kapasitas: int
    terisi: int
    sisa_kapasitas: int
    lat: float
    lon: float
    jarak_meter: float
    google_maps_url: str


class PoskoRadiusResponse(BaseModel):
    query_name: str
    postgis_function: str
    titik_cari: Dict[str, float]
    radius_meter: float
    total_ditemukan: int
    total_kapasitas: int
    total_sisa_kapasitas: int
    items: List[PoskoRadiusItem]


class PoskoAlternatifItem(BaseModel):
    id_posko: int
    nama_posko: str
    kapasitas: int
    terisi: int
    sisa_kapasitas: int
    lat: float
    lon: float
    jarak_meter: float
    menyeberang_sungai: bool


class PoskoTerdekatAwasItem(BaseModel):
    id_sensor: int
    nama_sensor: str
    status: str
    ketinggian_air_cm: int
    sensor_lat: float
    sensor_lon: float
    id_posko: int
    nama_posko: str
    kapasitas: int
    terisi: int
    sisa_kapasitas: int
    posko_lat: float
    posko_lon: float
    jarak_meter: float
    garis_geojson: Dict[str, Any]
    posko_alternatif: Optional[PoskoAlternatifItem] = None  # terisi jika posko terdekat hampir penuh


class PoskoTerdekatAwasResponse(BaseModel):
    query_name: str
    postgis_function: str
    total_sensor_awas: int
    items: List[PoskoTerdekatAwasItem]


class LuasZonaItem(BaseModel):
    id_zona: int
    nama_zona: str
    tingkat: str
    warna_hex: str
    opasitas: float
    luas_m2: float
    luas_ha: float
    centroid_lat: float
    centroid_lon: float


class LuasZonaResponse(BaseModel):
    query_name: str
    postgis_function: str
    total_zona: int
    total_luas_ha: float
    items: List[LuasZonaItem]


class SensorUpdateResponse(BaseModel):
    id_sensor: int
    nama_sensor: str
    status_lama: str
    status_baru: str
    ketinggian_air_cm: int
    lat: float
    lon: float
    posko_terdekat: Optional[PoskoTerdekatAwasItem] = None
