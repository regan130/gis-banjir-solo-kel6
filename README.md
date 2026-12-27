# SIAGA Banjir Solo Raya

WebGIS peringatan dan evakuasi banjir Bengawan Solo untuk tugas kuliah Basis Data, Kelompok 6. Warga memakainya untuk mencari posko evakuasi terdekat. Petugas memakainya untuk mengelola data sensor, posko, dan zona rawan, memantau prakiraan hujan, mengirim peringatan, serta mencetak surat pengantar.

Aplikasi ini prototipe akademik dengan data simulasi, bukan layanan resmi BPBD Kota Surakarta. Prakiraan hujan adalah data asli dari BMKG (Badan Meteorologi, Klimatologi, dan Geofisika).

Dibangun dengan PostgreSQL 16 + PostGIS 3.4, FastAPI, Leaflet + Leaflet-Geoman, Chart.js, dan ReportLab. Desain tiap layar ada di folder [`ui/`](ui/README.md).

## Menjalankan aplikasi

Nyalakan Docker Desktop, lalu jalankan:

```bash
docker compose up --build -d
```

| Halaman | Alamat |
| :--- | :--- |
| Peta warga | http://localhost:8000 |
| Command Center petugas | http://localhost:8000/petugas |
| Dokumentasi API (Swagger) | http://localhost:8000/docs |
| Cek koneksi database | http://localhost:8000/api/health |

Akun demo petugas: `admin` dengan kata sandi `bpbdsolo2026`.

Database dari versi sebelumnya tetap bisa dipakai. Aplikasi menambahkan tabel `surat_pengantar`, `wilayah_prakiraan`, dan `prakiraan_hujan` sendiri saat mulai.

Untuk mengulang database dari `init.sql` dan `seed.sql`, jalankan perintah berikut. Semua data yang sudah kamu ubah, termasuk arsip surat, ikut terhapus.

```bash
docker compose down -v
docker compose up --build -d
```

## Halaman warga

Halaman ini terbuka pertama kali dan berisi peta satu layar penuh.

* Warga menentukan lokasi lewat **Lokasi Saya** (GPS) atau **Pilih di Peta**. Kalau izin GPS ditolak, aplikasi meminta warga memilih titik di peta.
* Slider radius 500 m sampai 10 km menampilkan posko di sekitar titik itu.
* **Evakuasi Sekarang** memilih satu posko dan tiga alternatif dalam jarak 10 km. Urutannya: posko di sisi Bengawan Solo yang sama, posko yang terisi di bawah 85%, lalu jarak terpendek. Posko penuh selalu di urutan akhir. Untuk posko di seberang sungai, garis rute dibelokkan lewat jembatan.
* Posko yang terisi 85% atau lebih dianggap hampir penuh. Warga dialihkan ke posko lain di sisi sungai yang sama, dan panel menyebutkan posko asal serta alasannya. Warga baru diarahkan menyeberang kalau semua posko di sisinya penuh.
* Hasilnya memuat jarak, sisa tempat, peringatan bila warga berada di zona rawan, dan tombol **Buka Rute di Google Maps**.
* Banner peringatan dari petugas muncul tanpa memuat ulang halaman, paling lama 30 detik setelah dikirim. Kalau ada beberapa, yang paling berbahaya tampil lebih dulu.
* Panel utama menampilkan prakiraan hujan terberat dalam 24 jam ke depan dari BMKG.
* Tombol di kanan peta mengatur lapisan, sempadan sungai 200 m, dan tema terang atau gelap.

## Halaman petugas

Klik **Masuk Petugas** di kanan atas peta warga. Menu di sisi kiri berisi lima bagian.

### Dasbor

Peta, sensor paling kritis, jumlah warga mengungsi, jumlah sensor awas dan siaga, serta grafik tinggi air Bengawan Solo dari hulu ke hilir. Ikon penggaris di peta menampilkan sempadan 200 m. Ikon rute membuka daftar sensor AWAS beserta posko terdekatnya. Kalau posko itu hampir penuh, posko pengalihannya ikut ditampilkan. Tombol **Analisis Zona** membuka tabel sensor di dalam zona rawan dan luas tiap zona. Kartu **Prakiraan hujan 24 jam** menampilkan kategori hujan per 3 jam.

### Kelola Data

Tab Zona, Posko, dan Sensor untuk menambah, mengubah, dan menghapus data.

* Zona digambar sebagai poligon di peta. Petugas memilih tingkat bahaya (`RENDAH`, `SEDANG`, `TINGGI`, `KRITIS`) dan transparansinya. Warna zona mengikuti tingkat itu.
* Data posko mencakup kapasitas dan jumlah pengungsi. Statusnya `Tersedia` di bawah 85%, `Hampir penuh` mulai 85%, dan `Penuh` saat kapasitas tercapai.
* Data sensor mencakup status dan tinggi air. **Reset demo** mengembalikan semua sensor bawaan ke nilai awal.

### Statistik

* Tinggi air semua sensor, dengan garis batas Waspada (150 cm), Siaga (200 cm), dan Awas (250 cm).
* Tren tiga sensor tertinggi dari 24 catatan terakhir di `riwayat_sensor`.
* Keterisian tiap posko.

### Peringatan

Petugas menulis judul, pesan, tingkat, dan wilayah, melihat pratinjau banner, lalu menekan **Kirim Peringatan**. Peringatan lama bisa dimatikan, ditayangkan lagi, atau dihapus.

Kartu **Prakiraan hujan 24 jam** menyiapkan draf peringatan sebelum banjir terjadi. **Pakai sebagai Draf** mengisi formulir, lalu petugas memeriksa dan mengirimnya. Sistem tidak pernah mengirim peringatan sendiri.

| Hujan terberat dalam 24 jam | Tingkat draf |
| :--- | :--- |
| Tidak hujan atau ringan | Tidak ada draf |
| Sedang | `WASPADA` |
| Lebat atau petir | `SIAGA` |

* Aturan ini asumsi kelompok, bukan ambang resmi BMKG atau BPBD. Tingkat `AWAS` hanya berasal dari sensor tinggi air.
* Kalau hujan diprakirakan turun di hulu, draf mencakup semua kelurahan di koridor zona rawan.
* **Simulasi hujan lebat** membuat data contoh untuk demo. Data itu diberi label simulasi dan tidak mengubah data BMKG.

### Laporan

Menu ini membuat surat pengantar dengan lampiran laporan situasi banjir.

* Isiannya nomor surat, tujuan, penandatangan, jumlah salinan, dan pilihan isi laporan. Nomor terisi otomatis dengan pola `360/{urut}/{bulan}/{tahun}`.
* **Cetak Surat** membuka dialog cetak browser dengan semua salinan sekaligus. **Unduh PDF** mengambil berkas PDF dari server.
* Surat yang dicetak atau diunduh tersimpan di arsip beserta datanya. Pilih surat lama di kolom **Data per** untuk mencetaknya lagi dengan isi yang sama.
* Nama dan NIP penandatangan ditulis tangan di garis titik-titik karena aplikasi tidak menyimpan data pejabat.

## Prakiraan hujan BMKG

Server mengambil prakiraan delapan kelurahan sekali per jam dari `api.bmkg.go.id`: dua di hulu (Sendang di Wonogiri dan Tanjungrejo di Sukoharjo) dan enam di koridor zona rawan. BMKG sendiri memperbarui prakiraannya dua kali sehari. Petugas bisa mengambil data terbaru dengan tombol **Perbarui** di menu Peringatan. Data BMKG berisi kategori cuaca per 3 jam, bukan curah hujan dalam milimeter dan bukan hasil pengukuran.

Kalau BMKG tidak bisa dihubungi, aplikasi tetap berjalan dengan data terakhir dan mencoba lagi tiap 10 menit. Data yang berumur lebih dari 24 jam tidak dipakai. Daftar wilayahnya ada di tabel `wilayah_prakiraan`.

## Database

Skemanya ada di `db/init.sql`. Semua kolom spasial bertipe `GEOGRAPHY(..., 4326)`, sehingga jarak keluar dalam meter dan luas dalam meter persegi. Tiap kolom spasial punya indeks `GIST`.

| Tabel | Kolom utama | Kolom spasial atau indeks |
| :--- | :--- | :--- |
| `sensor` | `id_sensor`, `nama_sensor`, `status`, `ketinggian_air_cm`, `waktu_update` | `lokasi` (Point) |
| `riwayat_sensor` | `id_riwayat`, `id_sensor` (FK), `ketinggian_air_cm`, `status`, `recorded_at` | indeks `(id_sensor, recorded_at DESC)` |
| `posko` | `id_posko`, `nama_posko`, `kapasitas`, `terisi` | `lokasi` (Point) |
| `sungai` | `id_sungai`, `nama_sungai`, `jenis_sungai` | `alur` (LineString) |
| `jembatan` | `id_jembatan`, `nama_jembatan`, `jenis_jalan`, `osm_way` | `lokasi` (Point) |
| `zona_rawan` | `id_zona`, `nama_zona`, `tingkat`, `warna_hex`, `opasitas` | `area` (Polygon) |
| `peringatan_dini` | `id_peringatan`, `judul`, `pesan`, `tingkat_bahaya`, `wilayah_terdampak`, `is_active`, `created_at` | indeks `(is_active, created_at DESC)` |
| `wilayah_prakiraan` | `adm4`, `nama`, `kecamatan`, `kabupaten`, `bagian` | `lokasi` (Point) |
| `prakiraan_hujan` | `id_prakiraan`, `adm4` (FK), `waktu`, `cuaca`, `kategori`, `sumber`, `diambil_pada` | unik `(adm4, waktu, sumber)`, indeks `(sumber, waktu)` |
| `surat_pengantar` | `id_surat`, `nomor_surat` (unik), `tujuan`, `tujuan_tempat`, `penandatangan`, `jumlah_salinan`, `isi_laporan`, `data_per`, `data_laporan` (JSONB), `dibuat_oleh`, `dibuat_pada` | indeks `(dibuat_pada DESC)` |

Garis sungai, anak sungai, dan titik jembatan berasal dari OpenStreetMap (lisensi ODbL).

## Lima query spasial wajib

| No | Query | Fungsi PostGIS | Endpoint |
| :---: | :--- | :--- | :--- |
| 1 | Sensor di dalam zona rawan | `ST_Intersects(sensor.lokasi, zona_rawan.area)` | `GET /api/analisis/sensor-dalam-zona` |
| 2 | Posko dalam radius titik klik | `ST_DWithin` + `ST_Distance` | `GET /api/analisis/posko-radius?lat=...&lon=...&radius=...` |
| 3 | Posko terdekat dari sensor AWAS | `ORDER BY posko.lokasi <-> sensor.lokasi LIMIT 1` + `ST_Distance` + `ST_MakeLine` | `GET /api/analisis/posko-terdekat-awas` |
| 4 | Sempadan sungai 200 m | `ST_Buffer(sungai.alur, 200)` + `ST_AsGeoJSON` | `GET /api/analisis/sempadan-sungai?jarak=200` |
| 5 | Luas tiap zona rawan (hektare) | `ROUND((ST_Area(area) / 10000.0)::numeric, 2)` | `GET /api/analisis/luas-zona-rawan` |

Tombol evakuasi warga memakai turunan Query 3 di `GET /api/analisis/evakuasi-warga?lat=...&lon=...`. Query itu menambahkan `ST_Intersects` untuk mengecek apakah garis ke posko memotong sungai, lalu mencari jembatan dengan total jarak terpendek. `ROW_NUMBER()` membandingkan urutan dengan dan tanpa keterisian untuk mengetahui apakah warga sedang dialihkan.

Hasil Query 3 tetap posko terdekat. Kalau posko itu terisi 85% atau lebih, `posko_alternatif` memuat posko terdekat lain yang masih di bawah batas, dengan mendahulukan sisi sungai yang sama. Batasnya diatur di `AMBANG_HUNIAN_PERSEN` (`backend/main.py`) dan `S.AMBANG_HUNIAN` (`frontend/js/core.js`); ubah keduanya bersamaan.

## Endpoint lain

Endpoint yang memerlukan token dipanggil dengan header `Authorization: Bearer ...` dari hasil login petugas.

| Kelompok | Tanpa token | Dengan token petugas |
| :--- | :--- | :--- |
| Sistem | `GET /api/health`<br>`GET /api/summary` | |
| Login | `POST /api/auth/login`<br>`POST /api/auth/logout` | `GET /api/auth/me` |
| Lapisan peta | `GET /api/layers/sungai`<br>`GET /api/layers/zona-rawan`<br>`GET /api/layers/sensor`<br>`GET /api/layers/posko` | |
| Peringatan | `GET /api/peringatan` | `POST /api/peringatan`<br>`PATCH /api/peringatan/{id}`<br>`DELETE /api/peringatan/{id}` |
| Prakiraan hujan | `GET /api/prakiraan-hujan` | `POST /api/prakiraan-hujan/perbarui`<br>`POST /api/prakiraan-hujan/simulasi`<br>`DELETE /api/prakiraan-hujan/simulasi` |
| Statistik | `GET /api/statistik/sensor-tren`<br>`GET /api/statistik/evakuasi-posko` | |
| Zona rawan | | `POST /api/admin/zona-rawan`<br>`PUT /api/admin/zona-rawan/{id}`<br>`DELETE /api/admin/zona-rawan/{id}` |
| Posko | | `POST /api/admin/posko`<br>`PUT /api/admin/posko/{id}`<br>`DELETE /api/admin/posko/{id}` |
| Sensor | | `POST /api/admin/sensor`<br>`PUT /api/admin/sensor/{id}`<br>`DELETE /api/admin/sensor/{id}`<br>`PATCH /api/sensor/{id}/status`<br>`POST /api/sensor/reset-demo` |
| Surat pengantar | | `GET /api/surat-pengantar/draf`<br>`POST /api/surat-pengantar/pratinjau`<br>`GET /api/surat-pengantar`<br>`POST /api/surat-pengantar`<br>`GET /api/surat-pengantar/{id}`<br>`GET /api/surat-pengantar/{id}/pdf` |

`POST /api/admin/zona-rawan` juga menerima titik dan radius (`buffer_lat`, `buffer_lon`, `buffer_radius_m`). Server mengubahnya menjadi lingkaran dengan `ST_Buffer`.

## Panduan demo presentasi

1. Buka http://localhost:8000. Tunjukkan banner peringatan yang sedang aktif, lalu ganti tema supaya panel dan peta ikut berubah.
2. Klik **Pilih di Peta** dan pilih titik di sekitar Semanggi atau Jurug. Geser slider radius untuk menunjukkan `ST_DWithin`.
3. Klik **Evakuasi ke Posko Terdekat**. Tunjukkan garis rute dari `ST_MakeLine`, sisa tempat, dan tombol **Buka Rute di Google Maps**.
4. Klik **Masuk Petugas** dan masuk dengan akun demo. Di Dasbor, klik ikon penggaris untuk Query 4, ikon rute untuk Query 3, dan **Analisis Zona** untuk Query 1 dan 5.
5. Buka **Kelola Data**, tab Zona, lalu **Tambah Zona**. Gambar poligon, pilih tingkat `KRITIS`, dan simpan. Luasnya dihitung PostGIS dengan `ST_Area`.
6. Pindah ke tab Sensor dan ubah satu sensor menjadi `AWAS`. Halaman sensor awas terbuka sendiri dengan garis ke posko terdekat.
7. Untuk menunjukkan pengalihan, buka **Kelola Data**, tab Posko, lalu ubah **Terisi** Balai Kel. Joyotakan dari 62 menjadi 64 (85% dari 75). Di peta warga, pilih titik di dekat posko itu dan klik **Evakuasi ke Posko Terdekat**. Warga dialihkan ke Balai Desa Madegondo.
8. Buka **Statistik** untuk menunjukkan grafik tinggi air, tren, dan keterisian posko.
9. Buka **Peringatan**, isi formulir, lalu klik **Kirim Peringatan**. Buka peta warga di tab lain dan tunggu banner muncul, paling lama 30 detik.
10. Masih di **Peringatan**, klik **Simulasi hujan lebat**, lalu **Pakai sebagai Draf** dan **Kirim Peringatan**. Setelah selesai, klik **Hentikan simulasi** untuk kembali ke data BMKG.
11. Buka **Laporan** dan klik **Cetak Surat**. Angka di surat berasal dari Query 1, 3, dan 5. Setelah itu ubah tinggi air satu sensor di **Kelola Data**, kembali ke **Laporan**, dan pilih surat tadi di kolom **Data per**. Isinya tetap seperti saat surat terbit.
