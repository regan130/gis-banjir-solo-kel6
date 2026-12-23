"""
Menu Laporan di Command Center: surat pengantar dengan lampiran laporan situasi banjir.

Alur: petugas mengisi data surat -> pratinjau -> surat terbit dan masuk arsip -> dicetak atau
diunduh sebagai PDF. Isi laporan dibekukan di kolom data_laporan (JSONB) saat surat terbit,
sehingga cetak ulang selalu sama walaupun data sensor dan posko sudah berubah.

Fungsi susun_dokumen() adalah satu-satunya sumber kalimat dan tabel surat. Pratinjau, hasil
cetak, dan PDF hanya menggambar hasilnya.
"""
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.auth import require_bpbd_admin
from backend.database import get_db
from backend.schemas import SuratPengantarRequest
from backend.surat_pdf import buat_pdf

router = APIRouter(prefix="/api/surat-pengantar", tags=["Surat Pengantar BPBD"])

WIB = timezone(timedelta(hours=7))
BULAN = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
]
BULAN_ROMAWI = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]
KODE_SURAT = "360"  # kode klasifikasi kebencanaan yang dipakai di nomor surat

TUJUAN = [
    {"tujuan": "Wali Kota Surakarta", "tempat": "Surakarta"},
    {"tujuan": "Gubernur Jawa Tengah", "tempat": "Semarang"},
    {"tujuan": "Kepala Pelaksana BPBD Provinsi Jawa Tengah", "tempat": "Semarang"},
    {"tujuan": "Kepala BNPB", "tempat": "Jakarta"},
]
PENANDATANGAN = [
    "Kepala Pelaksana BPBD",
    "Sekretaris BPBD",
    "Kepala Bidang Kedaruratan dan Logistik",
]
# Urutan ini juga menjadi urutan bagian A, B, C, ... di lampiran.
BAGIAN = {
    "sensor": "tinggi air sensor",
    "posko_terdekat": "posko terdekat",
    "zona": "zona rawan",
    "keterisian": "keterisian posko",
    "peringatan": "peringatan aktif",
}


# ============================================================================
# FORMAT TEKS
# ============================================================================
def _angka(nilai: float, desimal: int = 0) -> str:
    return f"{nilai:,.{desimal}f}".translate(str.maketrans(",.", ".,"))


def _tanggal(waktu: datetime) -> str:
    w = waktu.astimezone(WIB)
    return f"{w.day} {BULAN[w.month - 1]} {w.year}"


def _tanggal_jam(waktu: datetime) -> str:
    return f"{_tanggal(waktu)} pukul {waktu.astimezone(WIB):%H.%M} WIB"


def _daftar(kata: List[str]) -> str:
    if len(kata) < 3:
        return " dan ".join(kata)
    return ", ".join(kata[:-1]) + f", dan {kata[-1]}"


def _nama_sensor(nama: str) -> str:
    return re.sub(r"^Sensor\s+", "", nama, flags=re.I)


def _nama_posko(nama: str) -> str:
    return re.sub(r"^Posko\s+", "", nama, flags=re.I)


def _nama_zona(nama: str) -> str:
    """'Zona Selatan — Koridor Grogol & Jembatan Bacem (Sukoharjo)' -> 'Grogol & Jembatan Bacem'."""
    pendek = nama.split("—", 1)[-1]
    pendek = re.sub(r"^\s*Koridor\s+", "", pendek, flags=re.I)
    return re.sub(r"\s*\(.*\)\s*$", "", pendek).strip() or nama


# ============================================================================
# DATA LAPORAN (POSTGIS)
# ============================================================================
def ambil_laporan(db: Session) -> Dict[str, Any]:
    """Potret keadaan saat ini. Dipanggil di dalam satu transaksi REPEATABLE READ."""
    waktu = db.execute(text("SELECT NOW()")).scalar_one()

    jumlah = db.execute(
        text(
            """
            SELECT
                COUNT(*) AS total,
                COUNT(*) FILTER (WHERE status = 'AWAS') AS awas,
                COUNT(*) FILTER (WHERE status = 'SIAGA') AS siaga,
                COUNT(*) FILTER (WHERE status = 'WASPADA') AS waspada,
                COUNT(*) FILTER (WHERE status = 'NORMAL') AS normal
            FROM sensor;
            """
        )
    ).mappings().one()

    # ST_Intersects: zona dengan tingkat tertinggi yang memuat sensor
    sensor = db.execute(
        text(
            """
            SELECT s.nama_sensor, s.status, s.ketinggian_air_cm, zona.tingkat
            FROM sensor s
            LEFT JOIN LATERAL (
                SELECT z.tingkat
                FROM zona_rawan z
                WHERE ST_Intersects(s.lokasi, z.area)
                ORDER BY CASE z.tingkat
                    WHEN 'KRITIS' THEN 1 WHEN 'TINGGI' THEN 2 WHEN 'SEDANG' THEN 3 ELSE 4 END
                LIMIT 1
            ) zona ON TRUE
            WHERE s.status IN ('AWAS', 'SIAGA')
            ORDER BY (s.status = 'AWAS') DESC, s.ketinggian_air_cm DESC, s.id_sensor;
            """
        )
    ).mappings().all()

    # KNN <-> dan ST_Distance: posko terdekat dari tiap sensor AWAS
    terdekat = db.execute(
        text(
            """
            SELECT s.nama_sensor, p.nama_posko,
                   GREATEST(0, p.kapasitas - p.terisi) AS sisa_kapasitas,
                   ST_Distance(s.lokasi, p.lokasi) AS jarak_meter
            FROM sensor s
            CROSS JOIN LATERAL (
                SELECT nama_posko, kapasitas, terisi, lokasi
                FROM posko
                ORDER BY lokasi <-> s.lokasi
                LIMIT 1
            ) p
            WHERE s.status = 'AWAS'
            ORDER BY s.ketinggian_air_cm DESC, s.id_sensor;
            """
        )
    ).mappings().all()

    # ST_Area: luas zona rawan dalam hektare
    zona = db.execute(
        text(
            """
            SELECT nama_zona, tingkat, ROUND((ST_Area(area) / 10000.0)::numeric, 2) AS luas_ha
            FROM zona_rawan
            ORDER BY id_zona;
            """
        )
    ).mappings().all()

    posko = db.execute(
        text("SELECT COUNT(*) AS total, COALESCE(SUM(terisi), 0) AS terisi, COALESCE(SUM(kapasitas), 0) AS kapasitas FROM posko")
    ).mappings().one()
    posko_penuh = db.execute(
        text(
            """
            SELECT nama_posko, terisi, kapasitas
            FROM posko
            ORDER BY terisi::numeric / kapasitas DESC, id_posko
            LIMIT 3;
            """
        )
    ).mappings().all()

    peringatan = db.execute(
        text("SELECT tingkat_bahaya, judul FROM peringatan_dini WHERE is_active ORDER BY created_at DESC, id_peringatan DESC")
    ).mappings().all()

    return {
        "data_per": waktu.isoformat(),
        "sensor": {
            **{k: int(v) for k, v in jumlah.items()},
            "items": [
                {
                    "nama": _nama_sensor(s["nama_sensor"]),
                    "status": s["status"],
                    "ketinggian_air_cm": int(s["ketinggian_air_cm"]),
                    "tingkat_zona": s["tingkat"],
                }
                for s in sensor
            ],
        },
        "posko_terdekat": [
            {
                "sensor": _nama_sensor(t["nama_sensor"]),
                "posko": _nama_posko(t["nama_posko"]),
                "jarak_meter": round(float(t["jarak_meter"]), 2),
                "sisa_kapasitas": int(t["sisa_kapasitas"]),
            }
            for t in terdekat
        ],
        "zona": [
            {"nama": _nama_zona(z["nama_zona"]), "tingkat": z["tingkat"], "luas_ha": float(z["luas_ha"])}
            for z in zona
        ],
        "keterisian": {
            **{k: int(v) for k, v in posko.items()},
            "items": [
                {"nama": _nama_posko(p["nama_posko"]), "terisi": int(p["terisi"]), "kapasitas": int(p["kapasitas"])}
                for p in posko_penuh
            ],
        },
        "peringatan": [{"tingkat": p["tingkat_bahaya"], "judul": p["judul"]} for p in peringatan],
    }


def ringkas_isi(laporan: Dict[str, Any]) -> Dict[str, str]:
    """Keterangan singkat di samping tiap pilihan isi laporan."""
    s, k = laporan["sensor"], laporan["keterisian"]
    return {
        "sensor": f"{s['awas']} AWAS, {s['siaga']} SIAGA",
        "posko_terdekat": f"{len(laporan['posko_terdekat'])} sensor AWAS",
        "zona": f"{len(laporan['zona'])} zona",
        "keterisian": f"{k['total']} posko",
        "peringatan": f"{len(laporan['peringatan'])} tayang",
    }


# ============================================================================
# SUSUNAN DOKUMEN
# ============================================================================
def _kolom(teks: str, lebar: float, rata: str = "kiri", jenis: Optional[str] = None) -> Dict[str, Any]:
    """lebar dalam persen lebar tabel; jenis 'status' diberi warna sesuai status."""
    return {"teks": teks, "lebar": lebar, "rata": rata, "jenis": jenis}


def _persen(terisi: int, kapasitas: int) -> str:
    return f"{_angka(terisi / kapasitas * 100)}%" if kapasitas else "0%"


def _bagian_sensor(lap: Dict[str, Any]) -> Dict[str, Any]:
    s = lap["sensor"]
    lain = s["waspada"] + s["normal"]
    if not s["items"]:
        return {"judul": "Tinggi air sensor", "catatan": f"Tidak ada sensor berstatus AWAS atau SIAGA dari {s['total']} sensor."}
    return {
        "judul": "Tinggi air sensor",
        "kolom": [
            _kolom("No", 6.5, "tengah"), _kolom("Sensor", 40), _kolom("Zona", 22.5),
            _kolom("Tinggi air", 16, "kanan"), _kolom("Status", 15, jenis="status"),
        ],
        "baris": [
            [str(i), x["nama"], (x["tingkat_zona"] or "Di luar zona").capitalize(), f"{_angka(x['ketinggian_air_cm'])} cm", x["status"]]
            for i, x in enumerate(s["items"], 1)
        ],
        "catatan": f"{lain} sensor lain berstatus WASPADA ({s['waspada']}) dan NORMAL ({s['normal']})." if lain else None,
    }


def _bagian_terdekat(lap: Dict[str, Any]) -> Dict[str, Any]:
    if not lap["posko_terdekat"]:
        return {"judul": "Posko terdekat dari sensor AWAS", "catatan": "Tidak ada sensor berstatus AWAS."}
    return {
        "judul": "Posko terdekat dari sensor AWAS",
        "kolom": [_kolom("Sensor", 28.5), _kolom("Posko", 40), _kolom("Jarak", 14.5, "kanan"), _kolom("Sisa tempat", 17, "kanan")],
        "baris": [
            [x["sensor"], x["posko"], f"{_angka(x['jarak_meter'])} m", f"{_angka(x['sisa_kapasitas'])} orang"]
            for x in lap["posko_terdekat"]
        ],
    }


def _bagian_zona(lap: Dict[str, Any]) -> Dict[str, Any]:
    if not lap["zona"]:
        return {"judul": "Zona rawan", "catatan": "Belum ada zona rawan yang tercatat."}
    return {
        "judul": "Zona rawan",
        "kolom": [_kolom("Koridor", 55), _kolom("Tingkat", 22.5), _kolom("Luas", 22.5, "kanan")],
        "baris": [[x["nama"], x["tingkat"].capitalize(), f"{_angka(x['luas_ha'], 1)} ha"] for x in lap["zona"]],
        "total": ["Total", f"{len(lap['zona'])} zona", f"{_angka(sum(x['luas_ha'] for x in lap['zona']), 1)} ha"],
    }


def _bagian_keterisian(lap: Dict[str, Any]) -> Dict[str, Any]:
    k = lap["keterisian"]
    if not k["items"]:
        return {"judul": "Keterisian posko", "catatan": "Belum ada posko yang tercatat."}
    return {
        "judul": "Keterisian posko",
        "kolom": [
            _kolom("Posko dengan keterisian tertinggi", 51), _kolom("Terisi", 16, "kanan"),
            _kolom("Kapasitas", 16.5, "kanan"), _kolom("Persentase", 16.5, "kanan"),
        ],
        "baris": [[x["nama"], _angka(x["terisi"]), _angka(x["kapasitas"]), _persen(x["terisi"], x["kapasitas"])] for x in k["items"]],
        "total": [f"Seluruh {k['total']} posko", _angka(k["terisi"]), _angka(k["kapasitas"]), _persen(k["terisi"], k["kapasitas"])],
    }


def _bagian_peringatan(lap: Dict[str, Any]) -> Dict[str, Any]:
    if not lap["peringatan"]:
        return {"judul": "Peringatan aktif", "catatan": "Tidak ada peringatan yang sedang tayang."}
    return {
        "judul": "Peringatan aktif",
        "kolom": [_kolom("Tingkat", 15, jenis="status"), _kolom("Judul peringatan", 85)],
        "baris": [[x["tingkat"], x["judul"]] for x in lap["peringatan"]],
    }


PENYUSUN_BAGIAN = {
    "sensor": _bagian_sensor,
    "posko_terdekat": _bagian_terdekat,
    "zona": _bagian_zona,
    "keterisian": _bagian_keterisian,
    "peringatan": _bagian_peringatan,
}


def _baris_ringkasan(lap: Dict[str, Any], isi: List[str]) -> List[List[str]]:
    s, k, baris = lap["sensor"], lap["keterisian"], []
    if "sensor" in isi:
        awas = [x for x in s["items"] if x["status"] == "AWAS"]
        rinci = ", ".join(f"{x['nama']} {_angka(x['ketinggian_air_cm'])} cm" for x in awas[:3])
        lebih = f", dan {len(awas) - 3} lainnya" if len(awas) > 3 else ""
        baris.append(["Sensor AWAS", f"{s['awas']} dari {s['total']} sensor" + (f": {rinci}{lebih}" if awas else "")])
        baris.append(["Sensor SIAGA", f"{s['siaga']} dari {s['total']} sensor"])
    if "keterisian" in isi:
        baris.append([
            "Warga mengungsi",
            f"{_angka(k['terisi'])} orang di {k['total']} posko, {_persen(k['terisi'], k['kapasitas'])} dari kapasitas {_angka(k['kapasitas'])} orang",
        ])
    if "zona" in isi:
        baris.append(["Zona rawan", f"{len(lap['zona'])} zona, luas total {_angka(sum(x['luas_ha'] for x in lap['zona']), 1)} ha"])
    if "peringatan" in isi:
        n = len(lap["peringatan"])
        baris.append(["Peringatan aktif", f"{n} peringatan tayang di peta warga" if n else "Tidak ada"])
    if not baris:  # hanya posko terdekat yang dipilih
        baris.append(["Posko terdekat", f"Tercantum untuk {len(lap['posko_terdekat'])} sensor berstatus AWAS"])
    return baris


def susun_dokumen(surat: Dict[str, Any], laporan: Dict[str, Any]) -> Dict[str, Any]:
    data_per = datetime.fromisoformat(laporan["data_per"])
    isi = [b for b in BAGIAN if b in surat["isi_laporan"]]
    bagian = []
    for huruf, kunci in zip("ABCDE", isi):
        b = PENYUSUN_BAGIAN[kunci](laporan)
        bagian.append({"kolom": [], "baris": [], "total": None, "catatan": None, **b, "judul": f"{huruf}. {b['judul']}"})

    return {
        "kop": {
            "instansi": "PEMERINTAH KOTA SURAKARTA",
            "nama": "BADAN PENANGGULANGAN BENCANA DAERAH",
            "unit": "Pusat Pengendalian Operasi (Pusdalops)",
        },
        "tujuan": ["Kepada Yth.", surat["tujuan"], f"di {surat['tujuan_tempat']}"],
        "tempat_tanggal": f"Surakarta, {_tanggal(surat['dibuat_pada'])}",
        "judul": "SURAT PENGANTAR",
        "nomor": f"Nomor: {surat['nomor_surat']}",
        "naskah": {
            "kolom": [_kolom("No", 6, "tengah"), _kolom("Naskah yang dikirim", 50.5), _kolom("Banyaknya", 14.5, "tengah"), _kolom("Keterangan", 29)],
            "baris": [[
                "1",
                f"Laporan Situasi Banjir Solo Raya, data per {_tanggal_jam(data_per)}. Memuat {_daftar([BAGIAN[b] for b in isi])}.",
                f"{surat['jumlah_salinan']} rangkap",
                "Disampaikan dengan hormat sebagai bahan laporan dan tindak lanjut.",
            ]],
        },
        "ringkasan": {
            "judul": "Ringkasan laporan",
            "kolom": [_kolom("Pokok", 30.5), _kolom("Keadaan", 69.5)],
            "baris": _baris_ringkasan(laporan, isi),
        },
        "penutup": "Rincian data tercantum pada halaman lampiran.",
        "penerima": ["Diterima tanggal .............................", "Penerima,"],
        "penandatangan": [surat["penandatangan"], "Kota Surakarta,"],
        "lampiran": {
            "keterangan": f"Lampiran Surat Pengantar Nomor {surat['nomor_surat']}",
            "judul": "LAPORAN SITUASI BANJIR SOLO RAYA",
            "waktu": f"Data per {_tanggal_jam(data_per)}",
            "bagian": bagian,
        },
        "kaki": "Dicetak dari SIAGA Banjir Solo Raya, prototipe akademik dengan data simulasi",
    }


# ============================================================================
# ENDPOINT
# ============================================================================
def _mulai_potret(db: Session) -> None:
    """Semua query laporan membaca keadaan database yang sama."""
    db.connection(execution_options={"isolation_level": "REPEATABLE READ"})


def _nomor_berikutnya(db: Session, waktu: datetime) -> str:
    w = waktu.astimezone(WIB)
    terakhir = db.execute(
        text("SELECT MAX(SUBSTRING(nomor_surat FROM :pola)::int) FROM surat_pengantar"),
        {"pola": rf"^{KODE_SURAT}/(\d{{1,6}})/[IVX]+/{w.year}$"},
    ).scalar()
    return f"{KODE_SURAT}/{(terakhir or 0) + 1:03d}/{BULAN_ROMAWI[w.month - 1]}/{w.year}"


def _isian(payload: SuratPengantarRequest, dibuat_pada: datetime) -> Dict[str, Any]:
    pilihan = {b.value for b in payload.isi_laporan}
    return {
        **payload.model_dump(exclude={"isi_laporan"}),
        "isi_laporan": [b for b in BAGIAN if b in pilihan],
        "dibuat_pada": dibuat_pada,
    }


def _ambil_surat(db: Session, id_surat: int) -> Dict[str, Any]:
    baris = db.execute(text("SELECT * FROM surat_pengantar WHERE id_surat = :id"), {"id": id_surat}).mappings().first()
    if not baris:
        raise HTTPException(status_code=404, detail="Surat pengantar tidak ditemukan.")
    return dict(baris)


def _respons(surat: Dict[str, Any]) -> Dict[str, Any]:
    laporan = surat["data_laporan"]
    return {
        **{k: v for k, v in surat.items() if k != "data_laporan"},
        "ringkasan_isi": ringkas_isi(laporan),
        "dokumen": susun_dokumen(surat, laporan),
    }


@router.get("/draf")
def draf_surat(officer: Dict = Depends(require_bpbd_admin), db: Session = Depends(get_db)):
    """Isian awal formulir: nomor berikutnya, pilihan tujuan, dan ringkasan data saat ini."""
    _mulai_potret(db)
    laporan = ambil_laporan(db)
    waktu = datetime.fromisoformat(laporan["data_per"])
    return {
        "nomor_surat": _nomor_berikutnya(db, waktu),
        "data_per": waktu,
        "pilihan_tujuan": TUJUAN,
        "pilihan_penandatangan": PENANDATANGAN,
        "ringkasan_isi": ringkas_isi(laporan),
    }


@router.post("/pratinjau")
def pratinjau_surat(
    payload: SuratPengantarRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    """Susunan surat dengan data terkini, tanpa menyimpan ke arsip."""
    _mulai_potret(db)
    laporan = ambil_laporan(db)
    waktu = datetime.fromisoformat(laporan["data_per"])
    return {"data_per": waktu, "ringkasan_isi": ringkas_isi(laporan), "dokumen": susun_dokumen(_isian(payload, waktu), laporan)}


@router.get("")
def daftar_surat(officer: Dict = Depends(require_bpbd_admin), db: Session = Depends(get_db)):
    """Arsip 50 surat terakhir."""
    baris = db.execute(
        text(
            """
            SELECT id_surat, nomor_surat, tujuan, jumlah_salinan, data_per, dibuat_oleh, dibuat_pada
            FROM surat_pengantar
            ORDER BY dibuat_pada DESC, id_surat DESC
            LIMIT 50;
            """
        )
    ).mappings().all()
    return {"total": len(baris), "items": [dict(b) for b in baris]}


@router.post("", status_code=201)
def terbitkan_surat(
    payload: SuratPengantarRequest,
    officer: Dict = Depends(require_bpbd_admin),
    db: Session = Depends(get_db),
):
    """Menerbitkan surat dan membekukan data laporannya ke arsip."""
    _mulai_potret(db)
    laporan = ambil_laporan(db)
    waktu = datetime.fromisoformat(laporan["data_per"])
    try:
        surat = db.execute(
            text(
                """
                INSERT INTO surat_pengantar (
                    nomor_surat, tujuan, tujuan_tempat, penandatangan, jumlah_salinan,
                    isi_laporan, data_per, data_laporan, dibuat_oleh, dibuat_pada
                ) VALUES (
                    :nomor_surat, :tujuan, :tujuan_tempat, :penandatangan, :jumlah_salinan,
                    :isi_laporan, :data_per, CAST(:data_laporan AS jsonb), :dibuat_oleh, :dibuat_pada
                )
                RETURNING *;
                """
            ),
            {
                **_isian(payload, waktu),
                "data_per": waktu,
                "data_laporan": json.dumps(laporan, ensure_ascii=False),
                "dibuat_oleh": officer["sub"],
            },
        ).mappings().one()
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if getattr(exc.orig, "pgcode", None) != "23505":
            raise
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Nomor surat {payload.nomor_surat} sudah dipakai. Ganti nomornya.",
        ) from exc
    return _respons(dict(surat))


@router.get("/{id_surat}")
def detail_surat(id_surat: int, officer: Dict = Depends(require_bpbd_admin), db: Session = Depends(get_db)):
    return _respons(_ambil_surat(db, id_surat))


@router.get("/{id_surat}/pdf")
def unduh_pdf_surat(id_surat: int, officer: Dict = Depends(require_bpbd_admin), db: Session = Depends(get_db)):
    surat = _ambil_surat(db, id_surat)
    nama = re.sub(r"[^A-Za-z0-9]+", "-", surat["nomor_surat"]).strip("-") or str(id_surat)
    return Response(
        content=buat_pdf(susun_dokumen(surat, surat["data_laporan"])),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="surat-pengantar-{nama}.pdf"'},
    )
