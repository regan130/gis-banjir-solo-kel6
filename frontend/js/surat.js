/* =========================================================================
   Kertas surat pengantar (menu Laporan)
   Menggambar dokumen dari /api/surat-pengantar menjadi halaman A4 untuk pratinjau
   dan cetak. Kalimat dan tabelnya disusun server (backend/surat.py), sama dengan PDF.
   ========================================================================= */
(function () {
  "use strict";
  const S = window.SIAGA;
  const esc = S.esc;
  const TITIK = { nama: "(.............................................)", nip: "NIP ......................................" };

  function el(tag, cls, html = "") {
    const e = document.createElement(tag);
    e.className = cls;
    e.innerHTML = html;
    return e;
  }

  const kelas = (k, teks) => `rata-${k.rata}${k.jenis === "status" ? ` status-${esc(String(teks).toLowerCase())}` : ""}`;
  const barisHtml = (kolom, sel) => `<tr>${sel.map((t, i) => `<td class="${kelas(kolom[i], t)}">${esc(t)}</td>`).join("")}</tr>`;

  function tabel({ kolom, baris = [], total }, cls = "") {
    return `<table class="srt-tbl ${cls}"><colgroup>${kolom.map((k) => `<col style="width:${Number(k.lebar)}%">`).join("")}</colgroup>
      <thead><tr>${kolom.map((k) => `<th class="rata-${k.rata}">${esc(k.teks)}</th>`).join("")}</tr></thead>
      <tbody>${baris.map((b) => barisHtml(kolom, b)).join("")}</tbody>${total ? `<tfoot>${barisHtml(kolom, total)}</tfoot>` : ""}</table>`;
  }

  function halamanKosong(kaki) {
    const h = el("section", "srt-hal", `<div class="srt-isi"></div><footer class="srt-kaki"><span>${esc(kaki)}</span><span class="srt-no"></span></footer>`);
    return { h, isi: h.firstElementChild };
  }

  function halamanSurat(d) {
    const { h, isi } = halamanKosong(d.kaki);
    isi.innerHTML = `
      <header class="srt-kop"><img src="/static/images/LogoBPBDSolo.png" alt="">
        <div><p>${esc(d.kop.instansi)}</p><p class="srt-kop__nama">${esc(d.kop.nama)}</p><p class="srt-kop__unit">${esc(d.kop.unit)}</p></div></header>
      <div class="srt-alamat"><div>${d.tujuan.map((t) => `<p>${esc(t)}</p>`).join("")}</div><p>${esc(d.tempat_tanggal)}</p></div>
      <h2 class="srt-judul">${esc(d.judul)}</h2><p class="srt-tengah">${esc(d.nomor)}</p>
      ${tabel(d.naskah, "srt-tbl--lega srt-naskah")}
      <h3 class="srt-sub">${esc(d.ringkasan.judul)}</h3>${tabel(d.ringkasan, "srt-tbl--lega")}
      <p class="srt-penutup">${esc(d.penutup)}</p>
      <div class="srt-ttd">${[d.penerima, d.penandatangan].map((b) => `<div>${b.map((t) => `<p>${esc(t)}</p>`).join("")}<p class="srt-ttd__nama">${TITIK.nama}</p><p>${TITIK.nip}</p></div>`).join("")}</div>`;
    return h;
  }

  /** Lampiran dibagi ke beberapa halaman bila isinya melebihi satu kertas. */
  function halamanLampiran(d, bengkel) {
    const semua = [];
    let isi;
    const baru = () => { const x = halamanKosong(d.kaki); bengkel.appendChild(x.h); semua.push(x.h); isi = x.isi; };
    const penuh = () => isi.scrollHeight > isi.clientHeight + 1;
    baru();
    const l = d.lampiran;
    isi.innerHTML = `<p class="srt-ket">${esc(l.keterangan)}</p><h2 class="srt-judul">${esc(l.judul)}</h2><p class="srt-tengah">${esc(l.waktu)}</p>`;

    l.bagian.forEach((b) => {
      const judul = el("h3", "srt-sub", esc(b.judul));
      isi.appendChild(judul);
      if (b.baris.length) {
        const kerangka = () => el("div", "", tabel({ kolom: b.kolom })).firstElementChild;
        const semuaBaris = Array.from(el("div", "", tabel(b)).querySelectorAll("tbody tr, tfoot tr"));
        let t = kerangka();
        isi.appendChild(t);
        semuaBaris.forEach((tr, i) => {
          const tujuan = tr.parentElement.tagName === "TFOOT" ? "tfoot" : "tbody";
          const wadah = () => t.querySelector(tujuan) || t.appendChild(document.createElement(tujuan));
          wadah().appendChild(tr);
          if (!penuh()) return;
          tr.remove();
          if (i === 0) { t.remove(); judul.remove(); baru(); isi.appendChild(judul); isi.appendChild(t); }
          else { baru(); t = kerangka(); isi.appendChild(t); }
          wadah().appendChild(tr);
        });
      }
      if (b.catatan) {
        const c = el("p", "srt-catatan", esc(b.catatan));
        isi.appendChild(c);
        if (penuh()) { c.remove(); if (!b.baris.length) judul.remove(); baru(); if (!b.baris.length) isi.appendChild(judul); isi.appendChild(c); }
      }
    });
    return semua;
  }

  /** Ubah dokumen menjadi daftar elemen halaman A4. */
  function halaman(dokumen) {
    const bengkel = el("div", "srt-bengkel");
    document.body.appendChild(bengkel);
    const surat = halamanSurat(dokumen);
    bengkel.appendChild(surat);
    const semua = [surat, ...halamanLampiran(dokumen, bengkel)];
    semua.forEach((h, i) => { h.querySelector(".srt-no").textContent = `Halaman ${i + 1} dari ${semua.length}`; h.remove(); });
    bengkel.remove();
    return semua;
  }

  /** Buka dialog cetak berisi seluruh rangkap, tersusun per rangkap. */
  async function cetak(semua, rangkap) {
    const wadah = el("div", "srt-cetak");
    for (let i = 0; i < rangkap; i++) semua.forEach((h) => wadah.appendChild(h.cloneNode(true)));
    document.body.appendChild(wadah);
    await Promise.all(Array.from(wadah.querySelectorAll("img")).map((g) => g.decode().catch(() => {})));
    const judul = document.title;
    const selesai = () => { document.body.classList.remove("is-cetak"); document.title = judul; wadah.remove(); };
    document.body.classList.add("is-cetak");
    document.title = semua[0].querySelector(".srt-tengah").textContent.replace(/^Nomor:\s*/, "Surat Pengantar ").replace(/\//g, "-");
    window.addEventListener("afterprint", selesai, { once: true });
    window.print();
  }

  S.surat = { halaman, cetak };
})();
