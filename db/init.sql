-- ============================================================================
-- BPBD KOTA SURAKARTA — Sistem Peringatan & Evakuasi Banjir Solo Raya
-- Kelompok 6 - Tugas Kuliah Basis Data (PostgreSQL 16 + PostGIS 3.4)
-- File: db/init.sql
-- Deskripsi: Aktivasi ekstensi PostGIS, 4 tabel spasial GEOGRAPHY(..., 4326)
--            dengan Spatial Index GIST, tabel riwayat_sensor untuk grafik tren,
--            dan tabel peringatan_dini untuk sistem Early Warning BPBD.
-- ============================================================================

-- 1. Aktifkan ekstensi PostGIS
CREATE EXTENSION IF NOT EXISTS postgis;

-- 2. Tabel Sensor Tinggi Muka Air (Geometri Titik / Point)
CREATE TABLE IF NOT EXISTS sensor (
    id_sensor          SERIAL PRIMARY KEY,
    nama_sensor        VARCHAR(120) NOT NULL,
    status             VARCHAR(20)  NOT NULL DEFAULT 'NORMAL'
                       CHECK (status IN ('NORMAL', 'WASPADA', 'SIAGA', 'AWAS')),
    ketinggian_air_cm  INT          NOT NULL DEFAULT 100
                       CHECK (ketinggian_air_cm >= 0),
    waktu_update       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    lokasi             GEOGRAPHY(Point, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sensor_lokasi
    ON sensor USING GIST (lokasi);

-- 3. Tabel Riwayat Ketinggian Air Sensor (untuk Grafik Tren BPBD)
CREATE TABLE IF NOT EXISTS riwayat_sensor (
    id_riwayat         SERIAL PRIMARY KEY,
    id_sensor          INT NOT NULL REFERENCES sensor(id_sensor) ON DELETE CASCADE,
    ketinggian_air_cm  INT NOT NULL CHECK (ketinggian_air_cm >= 0),
    status             VARCHAR(20) NOT NULL
                       CHECK (status IN ('NORMAL', 'WASPADA', 'SIAGA', 'AWAS')),
    recorded_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_riwayat_sensor_lookup
    ON riwayat_sensor (id_sensor, recorded_at DESC);

-- 4. Tabel Posko Evakuasi (Geometri Titik / Point)
CREATE TABLE IF NOT EXISTS posko (
    id_posko           SERIAL PRIMARY KEY,
    nama_posko         VARCHAR(120) NOT NULL,
    kapasitas          INT NOT NULL CHECK (kapasitas > 0),
    terisi             INT NOT NULL DEFAULT 0 CHECK (terisi >= 0),
    lokasi             GEOGRAPHY(Point, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posko_lokasi
    ON posko USING GIST (lokasi);

-- 5. Tabel Sungai (Geometri Garis / LineString)
--    jenis_sungai: UTAMA (Bengawan Solo) atau ANAK_SUNGAI (Kali Pepe, Kali Anyar, dst.)
CREATE TABLE IF NOT EXISTS sungai (
    id_sungai          SERIAL PRIMARY KEY,
    nama_sungai        VARCHAR(120) NOT NULL,
    jenis_sungai       VARCHAR(20)  NOT NULL DEFAULT 'UTAMA'
                       CHECK (jenis_sungai IN ('UTAMA', 'ANAK_SUNGAI')),
    alur               GEOGRAPHY(LineString, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sungai_alur
    ON sungai USING GIST (alur);

-- 6. Tabel Zona Rawan Banjir (Geometri Poligon / Polygon + Warna Bertingkat)
CREATE TABLE IF NOT EXISTS zona_rawan (
    id_zona            SERIAL PRIMARY KEY,
    nama_zona          VARCHAR(150) NOT NULL,
    tingkat            VARCHAR(20)  NOT NULL
                       CHECK (tingkat IN ('RENDAH', 'SEDANG', 'TINGGI', 'KRITIS')),
    warna_hex          VARCHAR(16)  NOT NULL DEFAULT '#E87A24',
    opasitas           NUMERIC(3,2) NOT NULL DEFAULT 0.35
                       CHECK (opasitas >= 0.05 AND opasitas <= 0.95),
    area               GEOGRAPHY(Polygon, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_zona_rawan_area
    ON zona_rawan USING GIST (area);

-- 7. Tabel Peringatan Dini / Early Warning System (Broadcast BPBD -> Warga)
CREATE TABLE IF NOT EXISTS peringatan_dini (
    id_peringatan      SERIAL PRIMARY KEY,
    judul              VARCHAR(180) NOT NULL,
    pesan              TEXT         NOT NULL,
    tingkat_bahaya     VARCHAR(20)  NOT NULL DEFAULT 'SIAGA'
                       CHECK (tingkat_bahaya IN ('WASPADA', 'SIAGA', 'AWAS', 'KRITIS')),
    wilayah_terdampak  VARCHAR(220) NOT NULL,
    is_active          BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_peringatan_active
    ON peringatan_dini (is_active, created_at DESC);

-- 8. Tabel Jembatan Penyeberangan Bengawan Solo (Geometri Titik / Point)
--    Sumber: OpenStreetMap (bridge=yes yang memotong garis sungai utama). Hanya jembatan jalan umum
--    yang bisa dilalui kendaraan; jembatan tol (motorway) dan motor_vehicle=no dikecualikan.
--    Dipakai untuk membentuk rute evakuasi warga -> jembatan -> posko jika posko di seberang sungai.
CREATE TABLE IF NOT EXISTS jembatan (
    id_jembatan        SERIAL PRIMARY KEY,
    nama_jembatan      VARCHAR(120) NOT NULL,
    jenis_jalan        VARCHAR(30)  NOT NULL,
    osm_way            VARCHAR(120) NOT NULL,
    lokasi             GEOGRAPHY(Point, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jembatan_lokasi
    ON jembatan USING GIST (lokasi);

-- 9. Tabel Surat Pengantar (arsip menu Laporan di Command Center)
--    data_laporan menyimpan potret laporan saat surat terbit, sehingga cetak ulang tidak
--    berubah walaupun data sensor, posko, zona, dan peringatan sudah diperbarui.
CREATE TABLE IF NOT EXISTS surat_pengantar (
    id_surat           SERIAL PRIMARY KEY,
    nomor_surat        VARCHAR(60)  NOT NULL UNIQUE,
    tujuan             VARCHAR(120) NOT NULL,
    tujuan_tempat      VARCHAR(60)  NOT NULL DEFAULT 'Tempat',
    penandatangan      VARCHAR(80)  NOT NULL,
    jumlah_salinan     INT          NOT NULL DEFAULT 1
                       CONSTRAINT surat_salinan_check CHECK (jumlah_salinan BETWEEN 1 AND 20),
    isi_laporan        TEXT[]       NOT NULL
                       CONSTRAINT surat_isi_check CHECK (
                           CARDINALITY(isi_laporan) > 0 AND isi_laporan <@
                           ARRAY['sensor', 'posko_terdekat', 'zona', 'keterisian', 'peringatan']
                       ),
    data_per           TIMESTAMP WITH TIME ZONE NOT NULL,
    data_laporan       JSONB        NOT NULL,
    dibuat_oleh        VARCHAR(80)  NOT NULL,
    dibuat_pada        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_surat_dibuat
    ON surat_pengantar (dibuat_pada DESC);
