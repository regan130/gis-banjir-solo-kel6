# BPBD Kota Surakarta — WebGIS Peringatan & Evakuasi Banjir Solo Raya.

Aplikasi Full-Stack WebGIS operasional dua peran (**POV Warga** & **POV Command Center BPBD Kota Surakarta**) untuk tugas kuliah **Basis Data — Kelompok 6**, dibangun menggunakan **PostgreSQL 16 + PostGIS 3.4**, **FastAPI**, **Leaflet.js + Leaflet.draw**, dan **Chart.js**.

---

## 1. Identitas Visual & Arsitektur 2 Peran (POV)

### Sistem Desain BPBD Kota Surakarta (Bento Grid & Floating Spatial Canvas)
* **Palet Resmi BPBD Kota Surakarta** (diekstrak langsung dari `LogoBPBDSolo.png`):
  * **Primary Accent (BPBD Orange):** `#E87A24`
  * **Emergency / Alert Red:** `#D92B2B` (dan `#7F1D1D` untuk zona kritis)
  * **Tactical Navy / Dark Surfaces:** `#12151C` & `#1E2433`
  * **High-Contrast Light Surfaces:** `#F4F5F7` & `#FFFFFF`
* **Toggle Dark Mode & Light Mode:** Tersedia di kedua POV dan secara bersamaan mengganti tema UI serta tampilan *basemap* OpenStreetMap (filter gelap taktis pada `.leaflet-tile-pane` untuk Dark Mode dan OpenStreetMap standar untuk Light Mode, tanpa API Key).

### A. POV 1 — Halaman Utama Publik / Warga (Default saat dibuka)
* Kanvas peta interaktif layar penuh (`100vw × 100vh`) tanpa kompleksitas statistik admin, berfokus pada keselamatan warga.
* **Header Mengambang:** Logo resmi BPBD Kota Surakarta (`LogoBPBDSolo.png`), status siaga terkini Solo Raya, toggle Sempadan 200 m, toggle Dark/Light Mode, dan tombol **Login Petugas BPBD**.
* **Early Warning Banner Real-Time:** Melakukan *polling* otomatis ke tabel `peringatan_dini` PostgreSQL sehingga peringatan yang disiarkan petugas BPBD langsung tampil tanpa refresh halaman.
* **Panel Aksi Cepat Warga:**
  * Penentuan lokasi via **GPS Browser** (`navigator.geolocation.getCurrentPosition()` dengan *fallback* koordinat Semanggi, Surakarta jika izin ditolak/HTTP) atau **Klik / Geser Pin di Peta**.
  * Tombol utama **EVAKUASI SEKARANG:** Mencari posko evakuasi terdekat yang masih memiliki sisa kapasitas (`ORDER BY posko.lokasi <-> titik_warga LIMIT 1`), menggambar jalur `ST_MakeLine`, menampilkan sisa kapasitas, dan tombol **Buka Rute di Google Maps** (`https://www.google.com/maps/dir/?api=1&origin=...&destination=...&travelmode=driving`).
  * **Slider Radius Posko (500 m – 5.000 m):** Mengeksekusi `ST_DWithin` secara *real-time* untuk melihat alternatif posko sekitar.

### B. POV 2 — Command Center BPBD Kota Surakarta (Setelah Login)
* **Kredensial Login Demo BPBD:**
  * **Username:** `admin`
  * **Password:** `bpbdsolo2026`
* Navigasi melalui **Slim Left Icon Rail** dengan 5 modul operasional:
  1. **Overview & Peta Taktis:** Layout Bento Grid dengan panel Hero *Monitoring Banjir Solo Raya*, kartu sorotan sensor paling kritis (*top-notch contrast card*), dan 4 Bento Stat Cards besar (*Tinggi Muka Air Maks*, *Warga Terevakuasi*, *Sensor AWAS/SIAGA*, *Total Luas Zona Rawan Ha*).
  2. **Manajemen Spasial (Zona Rawan, Posko & Sensor):**
     * Tambah poligon zona rawan baru langsung di peta via **Leaflet.draw** atau generator **ST_Buffer**, lengkap dengan **Tingkat Bahaya Bertingkat** (`RENDAH`, `SEDANG`, `TINGGI`, `KRITIS`), **Color Picker kustom**, dan **Slider Opasitas** yang langsung sinkron ke peta warga.
     * Tambah, edit, dan hapus **Posko Evakuasi** (termasuk kapasitas & jumlah pengungsi terisi) serta **Sensor TMA** (status & ketinggian air cm).
  3. **Statistik Detail (Chart.js):**
     * Grafik batang **Ketinggian Muka Air seluruh sensor (cm)** dengan garis ambang batas *Waspada (150 cm)*, *Siaga (200 cm)*, dan *Awas (250 cm)*.
     * Grafik garis **Tren Riwayat 6 Jam (`riwayat_sensor`)** per sensor.
     * Grafik batang bertumpuk **Warga Terevakuasi vs Sisa Kapasitas per Posko** + form update cepat pengungsi.
     * Tabel langsung hasil Query 1 (`ST_Intersects`) dan Query 5 (`ST_Area`).
  4. **Broadcast Early Warning System:** Membuat, mengaktifkan/menonaktifkan, dan menghapus peringatan dini (`peringatan_dini`) yang langsung tampil di layar POV Warga.
  5. **Laporan (Cetak Surat Pengantar):** Menyusun surat pengantar dengan lampiran laporan situasi banjir.
     * Isian surat: nomor (terisi otomatis dengan pola `360/{urut}/{bulan}/{tahun}`), tujuan, penandatangan, jumlah salinan, dan pilihan isi laporan.
     * Pratinjau halaman A4 mengikuti isian. **Cetak Surat** membuka dialog cetak browser sebanyak jumlah salinan, **Unduh PDF** menghasilkan berkas PDF dari server.
     * Surat yang dicetak atau diunduh masuk arsip `surat_pengantar` beserta potret datanya. Pilih surat lama di kolom **Data per** untuk mencetak ulang dengan isi yang sama.
     * Nama dan NIP penandatangan ditulis tangan pada garis titik-titik karena aplikasi tidak menyimpan data pejabat.

---

## 2. Cara Menjalankan

### Prasyarat
* Docker Desktop aktif dengan dukungan `docker compose`.

### Jalankan dengan 1 Perintah
```bash
docker compose up --build -d
```

Database yang sudah ada dari versi sebelumnya tidak perlu direset. Tabel `surat_pengantar` ditambahkan otomatis saat aplikasi mulai.

Untuk mereset total database dari skrip `init.sql` & `seed.sql`:
```bash
docker compose down -v
docker compose up --build -d
```

### Akses Layanan
* **WebGIS (Default POV Warga):** http://localhost:8000
* **Swagger API Documentation:** http://localhost:8000/docs
* **Health Check Database & PostGIS:** http://localhost:8000/api/health

---

## 3. Skema Database PostGIS (`db/init.sql`)

Seluruh tabel spasial menggunakan tipe **`GEOGRAPHY(..., 4326)`** (satuan meter & meter persegi otomatis) dengan indeks spasial **`GIST`**:

| Tabel | Kolom Utama | Kolom Spasial & Indeks |
| :--- | :--- | :--- |
| **`sensor`** | `id_sensor`, `nama_sensor`, `status`, `ketinggian_air_cm`, `waktu_update` | `lokasi GEOGRAPHY(Point, 4326)` (`GIST`) |
| **`riwayat_sensor`** | `id_riwayat`, `id_sensor (FK)`, `ketinggian_air_cm`, `status`, `recorded_at` | Indeks `(id_sensor, recorded_at DESC)` |
| **`posko`** | `id_posko`, `nama_posko`, `kapasitas`, `terisi` | `lokasi GEOGRAPHY(Point, 4326)` (`GIST`) |
| **`sungai`** | `id_sungai`, `nama_sungai` | `alur GEOGRAPHY(LineString, 4326)` (`GIST`) |
| **`zona_rawan`** | `id_zona`, `nama_zona`, `tingkat`, `warna_hex`, `opasitas` | `area GEOGRAPHY(Polygon, 4326)` (`GIST`) |
| **`peringatan_dini`** | `id_peringatan`, `judul`, `pesan`, `tingkat_bahaya`, `wilayah_terdampak`, `is_active`, `created_at` | Indeks `(is_active, created_at DESC)` |
| **`surat_pengantar`** | `id_surat`, `nomor_surat (UNIQUE)`, `tujuan`, `penandatangan`, `jumlah_salinan`, `isi_laporan`, `data_per`, `data_laporan (JSONB)`, `dibuat_oleh`, `dibuat_pada` | Indeks `(dibuat_pada DESC)` |

---

## 4. Daftar Endpoint REST API & 5 Query Spasial PostGIS Wajib

### 5 Query Spasial PostGIS Wajib (Penilaian Kuliah)
| No | Query Spasial | Fungsi PostGIS | Endpoint |
| :---: | :--- | :--- | :--- |
| **1** | Sensor di Dalam Zona Rawan | `ST_Intersects(sensor.lokasi, zona_rawan.area)` | `GET /api/analisis/sensor-dalam-zona` |
| **2** | Posko dalam Radius Titik Klik | `ST_DWithin(...)` + `ST_Distance(...)` | `GET /api/analisis/posko-radius?lat=...&lon=...&radius=...` |
| **3** | Posko Terdekat (Sensor AWAS & Warga) | `ORDER BY posko.lokasi <-> ... LIMIT 1` + `ST_Distance` + `ST_MakeLine` | `GET /api/analisis/posko-terdekat-awas` & `GET /api/analisis/evakuasi-warga` |
| **4** | Sempadan Sungai 200 Meter | `ST_Buffer(sungai.alur, 200)` + `ST_AsGeoJSON` | `GET /api/analisis/sempadan-sungai?jarak=200` |
| **5** | Luas Tiap Zona Rawan (Hektare) | `ROUND((ST_Area(area) / 10000.0)::numeric, 2)` | `GET /api/analisis/luas-zona-rawan` |

### Endpoint Operasional BPBD & Publik
* **Auth:** `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
* **Layer GeoJSON:** `GET /api/layers/sungai`, `GET /api/layers/zona-rawan`, `GET /api/layers/sensor`, `GET /api/layers/posko`
* **Early Warning System:** `GET /api/peringatan`, `POST /api/peringatan`, `PATCH /api/peringatan/{id}`, `DELETE /api/peringatan/{id}`
* **Statistik Chart.js:** `GET /api/statistik/sensor-tren`, `GET /api/statistik/evakuasi-posko`
* **Surat Pengantar (Bearer Token):** `GET /api/surat-pengantar/draf`, `POST /api/surat-pengantar/pratinjau`, `POST /api/surat-pengantar`, `GET /api/surat-pengantar`, `GET /api/surat-pengantar/{id}`, `GET /api/surat-pengantar/{id}/pdf`
* **CRUD Spasial BPBD (Bearer Token):**
  * Zona Rawan: `POST /api/admin/zona-rawan`, `PUT /api/admin/zona-rawan/{id}`, `DELETE /api/admin/zona-rawan/{id}`
  * Posko: `POST /api/admin/posko`, `PUT /api/admin/posko/{id}`, `DELETE /api/admin/posko/{id}`
  * Sensor: `POST /api/admin/sensor`, `PUT /api/admin/sensor/{id}`, `PATCH /api/sensor/{id}/status`, `DELETE /api/admin/sensor/{id}`, `POST /api/sensor/reset-demo`

---

## 5. Panduan Demo Presentasi (POV Warga → POV Admin BPBD)

1. **Mulai di POV Warga (`http://localhost:8000`):**
   * Tunjukkan tampilan layar penuh yang bersih dengan logo BPBD Kota Surakarta di kiri atas, banner **Early Warning** merah yang sedang aktif, dan coba tombol **Dark / Light Mode** untuk memperlihatkan perubahan tema UI + *basemap* peta secara simultan.
   * Klik **Gunakan GPS Saya** (atau klik **Klik di Peta** lalu pilih titik di sekitar Semanggi/Jurug), kemudian klik **EVAKUASI SEKARANG**.
   * Perlihatkan jalur putus-putus `ST_MakeLine` ke posko terdekat yang tersedia, sisa kapasitasnya, tombol **Buka Rute di Google Maps**, serta geser **Slider Radius (500–5.000 m)** untuk mendemokan `ST_DWithin`.
2. **Masuk ke POV Command Center BPBD:**
   * Klik **Login Petugas BPBD** di kanan atas, masukkan `admin` / `bpbdsolo2026`.
   * Di **Modul 1 (Overview & Peta Taktis)**, tunjukkan arsitektur Bento Grid, kartu sorotan titik paling kritis, 4 kartu KPI besar, serta tombol **Sempadan 200 m** (`ST_Buffer`) dan **Rute AWAS** (`<->` + `ST_MakeLine`).
3. **Demo CRUD Spasial & Warna Zona Bertingkat (Modul 2):**
   * Klik ikon pensil di rail kiri (**Manajemen Spasial**).
   * Klik **Gambar Poligon di Peta** (Leaflet.draw), gambar area baru di peta, pilih tingkat `KRITIS` atau atur warna kustom lewat **Color Picker** & slider opasitas, lalu simpan. Poligon dan luas hektare (`ST_Area`) langsung tersimpan ke PostGIS.
   * Buka sub-tab **Sensor TMA**, ubah salah satu sensor ke `AWAS` dan naikkan TMA (cm) — garis rute evakuasi otomatis muncul.
4. **Demo Grafik Hidrologi & Okupansi Evakuasi (Modul 3):**
   * Klik ikon grafik di rail kiri untuk menampilkan grafik **Chart.js** tinggi muka air 20 sensor (dengan garis ambang Waspada/Siaga/Awas), tren historis 6 jam, dan okupansi 15 posko. Coba perbarui jumlah pengungsi pada form kanan dan amati grafik berubah secara *real-time*.
5. **Demo Broadcast Early Warning → Real-Time di POV Warga (Modul 4):**
   * Klik ikon megafon di rail kiri, buat siaran **Early Warning** baru dan klik **Siarkan Peringatan Sekarang**.
   * Klik **Logout** di pojok kiri bawah rail untuk kembali ke **POV Warga** — peringatan baru dan zona rawan yang baru digambar langsung muncul pada peta warga.
6. **Demo Cetak Surat Pengantar (Modul 5):**
   * Dari Command Center, klik ikon dokumen di rail kiri. Angka di surat berasal dari Query 1 (`ST_Intersects`), Query 3 (`<->` + `ST_Distance`), dan Query 5 (`ST_Area`).
   * Klik **Cetak Surat**, lalu ubah tinggi air salah satu sensor di **Kelola Data**. Kembali ke **Laporan** dan pilih surat tadi di kolom **Data per**: isinya tetap seperti saat surat terbit.
7. **Inspektor 5 Query PostGIS:**
   * Klik ikon `</>` di kiri bawah rail Admin untuk menampilkan kelima query SQL asli selama sesi tanya jawab dosen.
