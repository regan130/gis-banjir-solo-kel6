"""
Prakiraan hujan BMKG sebagai peringatan dini sebelum banjir.

Alur: aplikasi mengambil prakiraan tiap wilayah di tabel wilayah_prakiraan -> disimpan di
prakiraan_hujan -> hujan sedang atau lebat dalam 24 jam ke depan menghasilkan draf peringatan ->
petugas memeriksa dan mengirimnya. Sistem tidak pernah mengirim peringatan sendiri.

Data BMKG berisi kategori cuaca per 3 jam, bukan curah hujan dalam milimeter. Aturan tingkat di
TINGKAT_HUJAN adalah asumsi kelompok, bukan ambang resmi BMKG atau BPBD. Tingkat AWAS tidak pernah
dihasilkan dari prakiraan karena hanya sensor tinggi air yang bisa memastikannya.

Jika BMKG tidak bisa dihubungi, data terakhir di database tetap dipakai sampai BATAS_DATA_JAM.
"""
import asyncio
import json
import logging
import os
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.auth import require_bpbd_admin
from backend.database import SessionLocal, get_db
from backend.surat import BULAN, WIB, _daftar

logger = logging.getLogger("gis_banjir_solo")
router = APIRouter(prefix="/api/prakiraan-hujan", tags=["Prakiraan Hujan BMKG"])

BMKG_URL = os.getenv("BMKG_URL", "https://api.bmkg.go.id/publik/prakiraan-cuaca")
BATAS_WAKTU_S = 10
JEDA_AMBIL_S = 60 * 60       # BMKG meminta respons disimpan 1 jam (Cache-Control: max-age=3600)
JEDA_GAGAL_S = 10 * 60
JEDA_MANUAL_S = 60           # jarak minimal antar-klik tombol Perbarui
JENDELA_JAM = 24
BATAS_DATA_JAM = 24          # data yang diambil lebih lama dari ini tidak dipakai lagi

HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]
URUTAN_HUJAN = ["TIDAK_HUJAN", "RINGAN", "SEDANG", "LEBAT"]
TINGKAT_HUJAN = {"TIDAK_HUJAN": "NORMAL", "RINGAN": "NORMAL", "SEDANG": "WASPADA", "LEBAT": "SIAGA"}
RANK_SQL = "array_position(ARRAY['TIDAK_HUJAN','RINGAN','SEDANG','LEBAT'], p.kategori::text)"

_kunci = threading.Lock()
_status: Dict[str, Any] = {"dicoba": 0.0, "galat": None}


# ============================================================================
# PENGAMBILAN DATA BMKG
# ============================================================================
def kategori_hujan(cuaca: str) -> str:
    """'Hujan Petir' disamakan dengan hujan lebat karena BMKG tidak menyebut intensitasnya."""
    c = cuaca.lower()
    if "petir" in c or "lebat" in c:
        return "LEBAT"
    if "hujan" not in c:
        return "TIDAK_HUJAN"
    return "SEDANG" if "sedang" in c else "RINGAN"


def _unduh(adm4: str) -> List[Dict[str, Any]]:
    permintaan = urllib.request.Request(
        f"{BMKG_URL}?adm4={adm4}",
        headers={"Accept": "application/json", "User-Agent": "weather-client/1.0"},
    )
    with urllib.request.urlopen(permintaan, timeout=BATAS_WAKTU_S) as respons:
        isi = json.load(respons)

    baris = []
    for hari in isi["data"][0]["cuaca"]:
        for x in hari:
            baris.append(
                {
                    "adm4": adm4,
                    "waktu": datetime.strptime(x["utc_datetime"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc),
                    "cuaca": str(x["weather_desc"])[:60],
                    "kategori": kategori_hujan(str(x["weather_desc"])),
                }
            )
    if not baris:
        raise ValueError("respons BMKG tidak berisi prakiraan")
    return baris


def _simpan(db: Session, baris: List[Dict[str, Any]], sumber: str) -> None:
    db.execute(
        text(
            """
            INSERT INTO prakiraan_hujan (adm4, waktu, cuaca, kategori, sumber, diambil_pada)
            VALUES (:adm4, :waktu, :cuaca, :kategori, :sumber, NOW())
            ON CONFLICT (adm4, waktu, sumber) DO UPDATE
            SET cuaca = EXCLUDED.cuaca, kategori = EXCLUDED.kategori, diambil_pada = EXCLUDED.diambil_pada;
            """
        ),
        [{**b, "sumber": sumber} for b in baris],
    )


def perbarui_dari_bmkg() -> bool:
    """Ambil prakiraan semua wilayah. Wilayah yang gagal tetap memakai data lamanya."""
    with _kunci:
        _status["dicoba"] = time.monotonic()
        with SessionLocal() as db:
            daftar = list(db.execute(text("SELECT adm4 FROM wilayah_prakiraan ORDER BY adm4")).scalars())

        def ambil(adm4: str) -> Optional[List[Dict[str, Any]]]:
            try:
                return _unduh(adm4)
            except Exception as exc:  # jaringan putus, HTTP 429, atau bentuk respons berubah
                logger.warning("Prakiraan BMKG untuk %s gagal diambil: %s", adm4, exc)
                return None

        with ThreadPoolExecutor(max_workers=4) as pekerja:
            hasil = [h for h in pekerja.map(ambil, daftar) if h]

        if hasil:
            with SessionLocal() as db:
                # Jam slot suatu wilayah bisa bergeser antar-pembaruan (14.00 menjadi 15.00), jadi slot lama
                # yang tumpang tindih dihapus. Slot yang sedang berjalan dipertahankan jika BMKG tidak
                # mengirimnya lagi.
                db.execute(
                    text(
                        "DELETE FROM prakiraan_hujan WHERE sumber = 'BMKG' AND adm4 = :adm4 "
                        "AND waktu > CAST(:awal AS timestamptz) - INTERVAL '3 hours'"
                    ),
                    [{"adm4": h[0]["adm4"], "awal": min(b["waktu"] for b in h)} for h in hasil],
                )
                _simpan(db, [b for h in hasil for b in h], "BMKG")
                db.execute(text("DELETE FROM prakiraan_hujan WHERE waktu < NOW() - INTERVAL '2 days'"))
                db.commit()

        gagal = len(daftar) - len(hasil)
        if not hasil:
            _status["galat"] = "BMKG belum bisa dihubungi."
        elif gagal:
            _status["galat"] = f"{gagal} dari {len(daftar)} wilayah belum diperbarui."
        else:
            _status["galat"] = None
            logger.info("Prakiraan hujan BMKG diperbarui untuk %d wilayah.", len(hasil))
        return gagal == 0


def _detik_sampai_basi() -> float:
    """Sisa waktu sebelum data perlu diambil lagi, supaya mulai ulang server tidak memanggil BMKG."""
    with SessionLocal() as db:
        umur = db.execute(
            text(
                """
                SELECT EXTRACT(EPOCH FROM NOW() - MIN(terakhir))
                FROM (
                    SELECT COALESCE(MAX(p.diambil_pada), 'epoch'::timestamptz) AS terakhir
                    FROM wilayah_prakiraan w
                    LEFT JOIN prakiraan_hujan p ON p.adm4 = w.adm4 AND p.sumber = 'BMKG'
                    GROUP BY w.adm4
                ) t;
                """
            )
        ).scalar()
    return max(0.0, JEDA_AMBIL_S - float(umur)) if umur is not None else JEDA_AMBIL_S


async def jadwal_pembaruan() -> None:
    """Dijalankan sepanjang aplikasi hidup. Kegagalan tidak pernah menghentikan aplikasi."""
    while True:
        try:
            jeda = await asyncio.to_thread(_detik_sampai_basi)
            if jeda <= 0:
                jeda = JEDA_AMBIL_S if await asyncio.to_thread(perbarui_dari_bmkg) else JEDA_GAGAL_S
        except Exception:
            logger.exception("Pembaruan prakiraan hujan gagal.")
            jeda = JEDA_GAGAL_S
        await asyncio.sleep(jeda + 1)


# ============================================================================
# RINGKASAN 24 JAM DAN DRAF PERINGATAN
# ============================================================================
def _pukul(waktu: datetime) -> str:
    w = waktu.astimezone(WIB)
    return f"{HARI[w.weekday()]} {w.day} {BULAN[w.month - 1]} pukul {w:%H.%M} WIB"


def _susun_draf(db: Session, sumber: str, tingkat: str, wilayah: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if tingkat == "NORMAL":
        return None
    pemicu = [w for w in wilayah if TINGKAT_HUJAN[w["kategori"]] == tingkat]
    hujan = _daftar(sorted({w["cuaca"].lower() for w in pemicu}))
    mulai = min(w["waktu"] for w in pemicu)
    di_hulu = any(w["bagian"] == "HULU" for w in pemicu)

    # Hujan di hulu menaikkan air di seluruh koridor, jadi semua kelurahan koridor ikut diperingatkan
    terdampak = [w["nama"] for w in wilayah if w["bagian"] == "KORIDOR" and (di_hulu or w in pemicu)]
    w = mulai.astimezone(WIB)
    judul = f"Potensi {hujan} {'di hulu Bengawan Solo' if di_hulu else 'di Solo Raya'}, {w.day} {BULAN[w.month - 1]}"
    asal = "BMKG memprakirakan" if sumber == "BMKG" else "Data simulasi:"
    lokasi = _daftar([f"{x['nama']} ({x['kabupaten']})" for x in pemicu])
    return {
        "judul": judul[:180],
        "pesan": (
            f"{asal} {hujan} di {lokasi} mulai {_pukul(mulai)}. Tinggi air Bengawan Solo dan anak sungainya "
            "bisa naik. Siapkan dokumen penting, pantau status sensor, dan ikuti arahan petugas."
        ),
        "tingkat_bahaya": tingkat,
        "wilayah_terdampak": ", ".join(terdampak)[:220],
        "sudah_tayang": db.execute(
            text("SELECT EXISTS (SELECT 1 FROM peringatan_dini WHERE is_active AND judul = :judul)"),
            {"judul": judul[:180]},
        ).scalar_one(),
    }


def ringkas_prakiraan(db: Session) -> Dict[str, Any]:
    berlaku = f"""
        p.waktu > NOW() - INTERVAL '3 hours' AND p.waktu <= NOW() + INTERVAL '{JENDELA_JAM} hours'
        AND p.diambil_pada > NOW() - INTERVAL '{BATAS_DATA_JAM} hours'
    """
    simulasi = db.execute(
        text(f"SELECT EXISTS (SELECT 1 FROM prakiraan_hujan p WHERE p.sumber = 'SIMULASI' AND {berlaku})")
    ).scalar_one()
    sumber = "SIMULASI" if simulasi else "BMKG"

    # DISTINCT ON: satu baris per wilayah, yaitu hujan terberat yang datang paling awal
    wilayah = [
        dict(r)
        for r in db.execute(
            text(
                f"""
                SELECT * FROM (
                    SELECT DISTINCT ON (w.adm4)
                        w.adm4, w.nama, w.kecamatan, w.kabupaten, w.bagian,
                        ST_Y(w.lokasi::geometry) AS lat, ST_X(w.lokasi::geometry) AS lon,
                        p.kategori, p.cuaca, p.waktu
                    FROM wilayah_prakiraan w
                    JOIN prakiraan_hujan p ON p.adm4 = w.adm4
                    WHERE p.sumber = :sumber AND {berlaku}
                    ORDER BY w.adm4, {RANK_SQL} DESC, p.waktu ASC
                ) t
                ORDER BY bagian = 'KORIDOR', lat ASC;
                """
            ),
            {"sumber": sumber},
        ).mappings()
    ]
    # Slot BMKG tidak selalu serempak: sebagian wilayah mulai 14.00, sebagian 15.00. date_bin menyatukannya
    # ke kelompok 3 jam yang dihitung dari slot paling awal.
    slot = db.execute(
        text(
            f"""
            WITH berlaku AS (
                SELECT p.adm4, p.waktu, p.kategori FROM prakiraan_hujan p
                WHERE p.sumber = :sumber AND {berlaku}
            )
            SELECT date_bin('3 hours', p.waktu, (SELECT MIN(waktu) FROM berlaku)) AS waktu,
                   MAX({RANK_SQL}) AS peringkat,
                   COUNT(DISTINCT p.adm4) FILTER (WHERE p.kategori <> 'TIDAK_HUJAN') AS wilayah_hujan
            FROM berlaku p
            GROUP BY 1
            ORDER BY 1;
            """
        ),
        {"sumber": sumber},
    ).mappings().all()
    diperbarui = db.execute(
        text("SELECT MAX(diambil_pada) FROM prakiraan_hujan WHERE sumber = :sumber"), {"sumber": sumber}
    ).scalar()

    tingkat = puncak = None
    if wilayah:
        terberat = max(wilayah, key=lambda w: (URUTAN_HUJAN.index(w["kategori"]), -w["waktu"].timestamp()))
        tingkat = TINGKAT_HUJAN[terberat["kategori"]]
        puncak = {"kategori": terberat["kategori"], "cuaca": terberat["cuaca"], "waktu": terberat["waktu"]}

    return {
        "sumber": sumber,
        "tersedia": bool(wilayah),
        "diperbarui_pada": diperbarui,
        "galat": _status["galat"] if sumber == "BMKG" else None,
        "jendela_jam": JENDELA_JAM,
        "tingkat": tingkat,
        "puncak": puncak,
        "slot": [
            {"waktu": s["waktu"], "kategori": URUTAN_HUJAN[s["peringkat"] - 1], "wilayah_hujan": s["wilayah_hujan"]}
            for s in slot
        ],
        "wilayah": wilayah,
        "draf_peringatan": _susun_draf(db, sumber, tingkat, wilayah) if wilayah else None,
    }


# ============================================================================
# ENDPOINT
# ============================================================================
@router.get("")
def get_prakiraan_hujan(db: Session = Depends(get_db)):
    return ringkas_prakiraan(db)


@router.post("/perbarui")
def perbarui_prakiraan(officer: Dict = Depends(require_bpbd_admin), db: Session = Depends(get_db)):
    if _status["dicoba"] and time.monotonic() - _status["dicoba"] < JEDA_MANUAL_S:
        raise HTTPException(status_code=429, detail="Prakiraan baru saja diambil. Coba lagi satu menit lagi.")
    perbarui_dari_bmkg()
    return ringkas_prakiraan(db)


@router.post("/simulasi", status_code=201)
def mulai_simulasi(officer: Dict = Depends(require_bpbd_admin), db: Session = Depends(get_db)):
    """Skenario demo: hujan lebat di hulu, disusul hujan sedang di koridor. Data BMKG tidak diubah."""
    kini = datetime.now(timezone.utc)
    awal = kini.replace(hour=kini.hour - kini.hour % 3, minute=0, second=0, microsecond=0)
    pola = {
        "HULU": ["Berawan", "Hujan Ringan", "Hujan Lebat", "Hujan Lebat", "Hujan Sedang", "Hujan Ringan", "Berawan", "Berawan"],
        "KORIDOR": ["Berawan", "Berawan", "Hujan Ringan", "Hujan Sedang", "Hujan Sedang", "Hujan Ringan", "Berawan", "Berawan"],
    }
    daftar = db.execute(text("SELECT adm4, bagian FROM wilayah_prakiraan")).mappings().all()
    db.execute(text("DELETE FROM prakiraan_hujan WHERE sumber = 'SIMULASI'"))
    _simpan(
        db,
        [
            {"adm4": w["adm4"], "waktu": awal + timedelta(hours=3 * i), "cuaca": c, "kategori": kategori_hujan(c)}
            for w in daftar
            for i, c in enumerate(pola[w["bagian"]])
        ],
        "SIMULASI",
    )
    db.commit()
    return ringkas_prakiraan(db)


@router.delete("/simulasi")
def hentikan_simulasi(officer: Dict = Depends(require_bpbd_admin), db: Session = Depends(get_db)):
    db.execute(text("DELETE FROM prakiraan_hujan WHERE sumber = 'SIMULASI'"))
    db.commit()
    return ringkas_prakiraan(db)
