from geoalchemy2 import Geography
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB

from backend.database import Base


class Sensor(Base):
    __tablename__ = "sensor"
    __table_args__ = (
        CheckConstraint(
            "status IN ('NORMAL', 'WASPADA', 'SIAGA', 'AWAS')",
            name="sensor_status_check",
        ),
        CheckConstraint("ketinggian_air_cm >= 0", name="sensor_tma_check"),
    )

    id_sensor = Column(Integer, primary_key=True, index=True)
    nama_sensor = Column(String(120), nullable=False)
    status = Column(String(20), nullable=False, default="NORMAL")
    ketinggian_air_cm = Column(Integer, nullable=False, default=100)
    waktu_update = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    lokasi = Column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=True),
        nullable=False,
    )


class RiwayatSensor(Base):
    __tablename__ = "riwayat_sensor"

    id_riwayat = Column(Integer, primary_key=True, index=True)
    id_sensor = Column(
        Integer, ForeignKey("sensor.id_sensor", ondelete="CASCADE"), nullable=False, index=True
    )
    ketinggian_air_cm = Column(Integer, nullable=False)
    status = Column(String(20), nullable=False)
    recorded_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Posko(Base):
    __tablename__ = "posko"
    __table_args__ = (
        CheckConstraint("kapasitas > 0", name="posko_kapasitas_check"),
        CheckConstraint("terisi >= 0", name="posko_terisi_check"),
    )

    id_posko = Column(Integer, primary_key=True, index=True)
    nama_posko = Column(String(120), nullable=False)
    kapasitas = Column(Integer, nullable=False)
    terisi = Column(Integer, nullable=False, default=0)
    lokasi = Column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=True),
        nullable=False,
    )


class Sungai(Base):
    __tablename__ = "sungai"

    id_sungai = Column(Integer, primary_key=True, index=True)
    nama_sungai = Column(String(120), nullable=False)
    jenis_sungai = Column(String(20), nullable=False, default="UTAMA")  # UTAMA / ANAK_SUNGAI
    alur = Column(
        Geography(geometry_type="LINESTRING", srid=4326, spatial_index=True),
        nullable=False,
    )


class ZonaRawan(Base):
    __tablename__ = "zona_rawan"
    __table_args__ = (
        CheckConstraint(
            "tingkat IN ('RENDAH', 'SEDANG', 'TINGGI', 'KRITIS')",
            name="zona_rawan_tingkat_check",
        ),
    )

    id_zona = Column(Integer, primary_key=True, index=True)
    nama_zona = Column(String(150), nullable=False)
    tingkat = Column(String(20), nullable=False)
    warna_hex = Column(String(16), nullable=False, default="#E87A24")
    opasitas = Column(Numeric(3, 2), nullable=False, default=0.35)
    area = Column(
        Geography(geometry_type="POLYGON", srid=4326, spatial_index=True),
        nullable=False,
    )


class PeringatanDini(Base):
    __tablename__ = "peringatan_dini"
    __table_args__ = (
        CheckConstraint(
            "tingkat_bahaya IN ('WASPADA', 'SIAGA', 'AWAS', 'KRITIS')",
            name="peringatan_tingkat_check",
        ),
    )

    id_peringatan = Column(Integer, primary_key=True, index=True)
    judul = Column(String(180), nullable=False)
    pesan = Column(Text, nullable=False)
    tingkat_bahaya = Column(String(20), nullable=False, default="SIAGA")
    wilayah_terdampak = Column(String(220), nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class SuratPengantar(Base):
    __tablename__ = "surat_pengantar"
    __table_args__ = (
        CheckConstraint("jumlah_salinan BETWEEN 1 AND 20", name="surat_salinan_check"),
        CheckConstraint(
            "CARDINALITY(isi_laporan) > 0 AND isi_laporan <@ "
            "ARRAY['sensor', 'posko_terdekat', 'zona', 'keterisian', 'peringatan']",
            name="surat_isi_check",
        ),
    )

    id_surat = Column(Integer, primary_key=True, index=True)
    nomor_surat = Column(String(60), nullable=False, unique=True)
    tujuan = Column(String(120), nullable=False)
    tujuan_tempat = Column(String(60), nullable=False, default="Tempat")
    penandatangan = Column(String(80), nullable=False)
    jumlah_salinan = Column(Integer, nullable=False, default=1)
    isi_laporan = Column(ARRAY(Text), nullable=False)
    data_per = Column(DateTime(timezone=True), nullable=False)
    data_laporan = Column(JSONB, nullable=False)  # potret laporan saat surat terbit
    dibuat_oleh = Column(String(80), nullable=False)
    dibuat_pada = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class WilayahPrakiraan(Base):
    __tablename__ = "wilayah_prakiraan"
    __table_args__ = (
        CheckConstraint("bagian IN ('HULU', 'KORIDOR')", name="wilayah_prakiraan_bagian_check"),
    )

    adm4 = Column(String(13), primary_key=True)  # kode wilayah tingkat IV
    nama = Column(String(80), nullable=False)
    kecamatan = Column(String(80), nullable=False)
    kabupaten = Column(String(80), nullable=False)
    bagian = Column(String(10), nullable=False)  # HULU / KORIDOR
    lokasi = Column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=True),
        nullable=False,
    )


class PrakiraanHujan(Base):
    __tablename__ = "prakiraan_hujan"
    __table_args__ = (
        UniqueConstraint("adm4", "waktu", "sumber"),
        CheckConstraint(
            "kategori IN ('TIDAK_HUJAN', 'RINGAN', 'SEDANG', 'LEBAT')",
            name="prakiraan_hujan_kategori_check",
        ),
        CheckConstraint("sumber IN ('BMKG', 'SIMULASI')", name="prakiraan_hujan_sumber_check"),
    )

    id_prakiraan = Column(Integer, primary_key=True, index=True)
    adm4 = Column(
        String(13), ForeignKey("wilayah_prakiraan.adm4", ondelete="CASCADE"), nullable=False
    )
    waktu = Column(DateTime(timezone=True), nullable=False)
    cuaca = Column(String(60), nullable=False)
    kategori = Column(String(12), nullable=False)
    sumber = Column(String(10), nullable=False, default="BMKG")
    diambil_pada = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Jembatan(Base):
    __tablename__ = "jembatan"

    id_jembatan = Column(Integer, primary_key=True, index=True)
    nama_jembatan = Column(String(120), nullable=False)
    jenis_jalan = Column(String(30), nullable=False)
    osm_way = Column(String(120), nullable=False)
    lokasi = Column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=True),
        nullable=False,
    )
