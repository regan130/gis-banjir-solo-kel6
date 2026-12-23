# UI SIAGA Banjir Solo Raya

Desain antarmuka WebGIS peringatan dan evakuasi banjir BPBD Kota Surakarta, diekspor dari Figma sebagai SVG.

## Isi folder

| File | Isi |
|---|---|
| `dark/desktop-warga.svg` | Layar warga desktop W01–W11 (1440 × 900) |
| `dark/desktop-petugas.svg` | Layar petugas desktop P01–P18 (1440 × 900) |
| `dark/mobile-warga.svg` | Layar warga mobile M01–M08 (390 × 844) |
| `light/…` | Tiga file yang sama dalam tema terang |
| `komponen-siaga.svg` | Komponen: ikon, tombol, label status, banner, legenda, item posko, input, peringatan zona rawan, surat pengantar |

## Daftar layar

**Warga (desktop)**

| Kode | Layar |
|---|---|
| W01 | Peta Utama |
| W02 | Izin Lokasi |
| W03 | Pilih Lokasi & Radius |
| W04 | Hasil Evakuasi |
| W05 | Rute ke Posko |
| W06 | Tidak Ada Posko |
| W07 | Detail Peringatan |
| W08 | Sempadan & Info Sensor |
| W09 | Lokasi Tidak Terdeteksi |
| W10 | Status Normal |
| W11 | Memuat Data |

**Petugas (desktop)**

| Kode | Layar |
|---|---|
| P01–P02 | Masuk Petugas, Gagal Masuk |
| P03–P05 | Dasbor, Sensor AWAS, Analisis Zona |
| P06 | Konfirmasi Keluar |
| P07–P11 | Kelola Data: Sensor, Posko, Zona, Tambah Zona, Hapus Zona |
| P12 | Statistik |
| P13–P15 | Peringatan Dini, Konfirmasi Siaran, Siaran Terkirim |
| P16–P18 | Laporan: Surat Pengantar, Lampiran Laporan, Surat Tercetak |

**Warga (mobile)**

| Kode | Layar |
|---|---|
| M01 | Peta Utama |
| M02 | Izin Lokasi |
| M03 | Hasil Evakuasi |
| M04 | Posko dalam Radius |
| M05 | Tidak Ada Posko |
| M06 | Detail Peringatan |
| M07 | Status Normal |
| M08 | Info Sensor |

Halaman petugas hanya tersedia untuk desktop karena Command Center dipakai di meja Pusdalops.

## Catatan

- Font: Poppins. Pasang Poppins sebelum membuka SVG di Figma atau Illustrator.
- Kertas surat di P16–P18 memakai Arimo (setara Arial) dan tetap putih di kedua tema.
- Warna: oranye BPBD `#E87A24`, merah peringatan `#D92B2B`, latar gelap `#12151C`.
- Data peta di desain mengikuti `db/seed.sql`.
