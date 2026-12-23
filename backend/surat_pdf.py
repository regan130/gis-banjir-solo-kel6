"""Menggambar dokumen dari backend.surat.susun_dokumen() menjadi PDF A4."""
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, List
from xml.sax.saxutils import escape

from reportlab.lib.colors import HexColor, black
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import (
    BaseDocTemplate,
    CondPageBreak,
    Frame,
    Image,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

LOGO = Path(__file__).resolve().parent.parent / "LogoBPBDSolo.png"
TEPI = 50
LEBAR = A4[0] - 2 * TEPI
ABU = HexColor("#555555")
LATAR_KEPALA = HexColor("#F3EEE3")
WARNA_STATUS = {"KRITIS": "#7F1D1D", "AWAS": "#B42222", "SIAGA": "#B4570F", "WASPADA": "#8A6A00"}

ISI = ParagraphStyle("isi", fontName="Helvetica", fontSize=9, leading=12.5, textColor=black)
ISI_TENGAH = ParagraphStyle("isi_tengah", parent=ISI, alignment=TA_CENTER)
ISI_KANAN = ParagraphStyle("isi_kanan", parent=ISI, alignment=TA_RIGHT)
SUBJUDUL = ParagraphStyle("subjudul", parent=ISI, fontName="Helvetica-Bold", fontSize=9.5, spaceBefore=11, spaceAfter=5)
JUDUL = ParagraphStyle("judul", parent=ISI_TENGAH, fontName="Helvetica-Bold", fontSize=13, leading=17)
CATATAN = ParagraphStyle("catatan", parent=ISI, fontSize=8, leading=11, textColor=ABU, spaceBefore=3)
RATA = {"kiri": ISI, "tengah": ISI_TENGAH, "kanan": ISI_KANAN}


class KanvasBernomor(Canvas):
    """Menulis 'Halaman x dari y' setelah jumlah halaman diketahui."""

    def __init__(self, *args, kaki: str = "", **kwargs):
        super().__init__(*args, **kwargs)
        self._kaki = kaki
        self._halaman: List[Dict[str, Any]] = []

    def showPage(self):
        self._halaman.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        for keadaan in self._halaman:
            self.__dict__.update(keadaan)
            self.setStrokeColor(HexColor("#999999"))
            self.setLineWidth(0.5)
            self.line(TEPI, 46, A4[0] - TEPI, 46)
            self.setFillColor(ABU)
            self.setFont("Helvetica", 7)
            self.drawString(TEPI, 34, self._kaki)
            self.drawRightString(A4[0] - TEPI, 34, f"Halaman {self._pageNumber} dari {len(self._halaman)}")
            super().showPage()
        super().save()


def _p(teks: str, gaya: ParagraphStyle = ISI, tebal: bool = False) -> Paragraph:
    aman = escape(teks)
    return Paragraph(f"<b>{aman}</b>" if tebal else aman, gaya)


def _sel(teks: str, kolom: Dict[str, Any], tebal: bool = False) -> Paragraph:
    if kolom["jenis"] == "status" and teks in WARNA_STATUS:
        return Paragraph(f'<font color="{WARNA_STATUS[teks]}"><b>{escape(teks)}</b></font>', RATA[kolom["rata"]])
    return _p(teks, RATA[kolom["rata"]], tebal)


def _tabel(blok: Dict[str, Any], rapat: float = 4) -> Table:
    kolom = blok["kolom"]
    isi = [[_p(k["teks"], RATA[k["rata"]], True) for k in kolom]]
    isi += [[_sel(t, k) for t, k in zip(baris, kolom)] for baris in blok["baris"]]
    if blok.get("total"):
        isi.append([_sel(t, k, True) for t, k in zip(blok["total"], kolom)])
    tabel = Table(isi, colWidths=[LEBAR * k["lebar"] / 100 for k in kolom], repeatRows=1)
    tabel.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.6, black),
                ("BACKGROUND", (0, 0), (-1, 0), LATAR_KEPALA),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), rapat - 1),
                ("BOTTOMPADDING", (0, 0), (-1, -1), rapat),
            ]
        )
    )
    return tabel


def _polos(isi: List[List[Any]], lebar: List[float], gaya: List[tuple] = ()) -> Table:
    dasar = [
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]
    return Table(isi, colWidths=lebar, style=TableStyle([*dasar, *gaya]))


def _halaman_surat(d: Dict[str, Any]) -> List[Any]:
    kop = d["kop"]
    logo = Image(str(LOGO), 60, 60) if LOGO.exists() else ""
    kepala = _polos(
        [[logo, [
            _p(kop["instansi"], ParagraphStyle("k1", parent=ISI_TENGAH, fontSize=12, leading=16)),
            _p(kop["nama"], ParagraphStyle("k2", parent=ISI_TENGAH, fontName="Helvetica-Bold", fontSize=13.5, leading=18)),
            _p(kop["unit"], ParagraphStyle("k3", parent=ISI_TENGAH, fontSize=9.5, leading=13)),
        ], ""]],
        [66, LEBAR - 132, 66],
        [("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("BOTTOMPADDING", (0, 0), (-1, -1), 8), ("LINEBELOW", (0, 0), (-1, -1), 1.8, black)],
    )
    garis = _polos([[""]], [LEBAR], [("LINEBELOW", (0, 0), (-1, -1), 0.6, black), ("FONTSIZE", (0, 0), (-1, -1), 1), ("LEADING", (0, 0), (-1, -1), 2)])
    tanda_tangan = [
        [[_p(t) for t in d["penerima"]], [_p(t) for t in d["penandatangan"]]],
        [Spacer(1, 52), ""],
        *[[_p(baris), _p(baris)] for baris in ("(.............................................)", "NIP ......................................")],
    ]
    return [
        kepala,
        garis,
        Spacer(1, 18),
        _polos([[[_p(t) for t in d["tujuan"]], _p(d["tempat_tanggal"], ISI_KANAN)]], [LEBAR * 0.55, LEBAR * 0.45]),
        Spacer(1, 22),
        _p(d["judul"], JUDUL),
        _p(d["nomor"], ISI_TENGAH),
        Spacer(1, 12),
        _tabel(d["naskah"], 6),
        Spacer(1, 6),
        _p(d["ringkasan"]["judul"], SUBJUDUL),
        _tabel(d["ringkasan"], 6),
        Spacer(1, 14),
        _p(d["penutup"]),
        Spacer(1, 30),
        _polos(tanda_tangan, [LEBAR * 0.54, LEBAR * 0.46]),
    ]


def _halaman_lampiran(d: Dict[str, Any]) -> List[Any]:
    lampiran = d["lampiran"]
    isi: List[Any] = [
        _p(lampiran["keterangan"], ParagraphStyle("ket", parent=CATATAN, spaceBefore=0)),
        Spacer(1, 8),
        _p(lampiran["judul"], JUDUL),
        _p(lampiran["waktu"], ISI_TENGAH),
        Spacer(1, 4),
    ]
    for bagian in lampiran["bagian"]:
        isi.append(CondPageBreak(70))  # judul bagian tidak berdiri sendiri di dasar halaman
        isi.append(_p(bagian["judul"], SUBJUDUL))
        if bagian["baris"]:
            isi.append(_tabel(bagian))
        if bagian["catatan"]:
            isi.append(_p(bagian["catatan"], CATATAN))
    return isi


def buat_pdf(dokumen: Dict[str, Any]) -> bytes:
    keluaran = BytesIO()
    pdf = BaseDocTemplate(
        keluaran,
        pagesize=A4,
        title=f"Surat Pengantar {dokumen['nomor'].removeprefix('Nomor: ')}",
        author="SIAGA Banjir Solo Raya",
    )
    bingkai = Frame(TEPI, 54, LEBAR, A4[1] - 54 - 40, leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    pdf.addPageTemplates(PageTemplate(id="a4", frames=[bingkai]))
    pdf.build(
        [*_halaman_surat(dokumen), PageBreak(), *_halaman_lampiran(dokumen)],
        canvasmaker=lambda *a, **k: KanvasBernomor(*a, kaki=dokumen["kaki"], **k),
    )
    return keluaran.getvalue()
