"""
Ambil garis Sungai Bengawan Solo di sekitar Solo Raya dari OpenStreetMap
(lewat Overpass API), lalu buat potongan SQL pengganti INSERT sungai di seed.sql.

Cara pakai (dari folder root repo):
    python db/ambil_sungai_osm.py

Hasil:
    db/sungai_bengawan_solo_osm.geojson  -> data mentah dari OSM (bukti sumber data)
    db/sungai_osm_insert.sql             -> SQL yang ditempel ke seed.sql bagian 1

Sumber data: (c) OpenStreetMap contributors, lisensi ODbL.
Hanya memakai library bawaan Python.
"""
import json
import urllib.parse
import urllib.request
from pathlib import Path

# Batas wilayah (bounding box): selatan, barat, utara, timur
# Mencakup ruas Bengawan Solo dari Sukoharjo (selatan) sampai Kebakkramat (utara)
SELATAN, BARAT, UTARA, TIMUR = -7.63, 110.78, -7.50, 110.93

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
# Tiga potongan (way) OSM yang membentuk ruas Bengawan Solo di wilayah studi:
#   way/32737042  : ruas selatan Grogol -> Pucangsawit (TIDAK bernama di OSM; dipilih karena
#                   tersambung/berbagi node dengan way bernama "Bengawan Solo" di Pucangsawit)
#   way/603142997 : "Bengawan Solo", Pucangsawit -> Jurug/Palur
#   way/695654435 : "Bengawan Solo", Palur -> Kebakkramat dan ke utara
OSM_WAY_IDS = [32737042, 603142997, 695654435]
QUERY = f"""
[out:json][timeout:60];
way(id:{",".join(str(i) for i in OSM_WAY_IDS)});
out geom;
"""

DB_DIR = Path(__file__).resolve().parent


def ambil_dari_overpass() -> dict:
    data = urllib.parse.urlencode({"data": QUERY}).encode("utf-8")
    req = urllib.request.Request(
        OVERPASS_URL, data=data, headers={"User-Agent": "tugas-basis-data-kel6"}
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        return json.load(resp)


def ke_geojson(osm: dict) -> dict:
    # Setiap "way" OSM jadi satu garis; semuanya disimpan sebagai MultiLineString.
    # Penggabungan jadi satu garis dilakukan di PostGIS (ST_LineMerge).
    garis = []
    for el in osm.get("elements", []):
        if el.get("type") == "way" and "geometry" in el:
            garis.append([[p["lon"], p["lat"]] for p in el["geometry"]])
    if not garis:
        raise SystemExit("Tidak ada data sungai yang ditemukan. Cek bounding box atau nama sungai.")
    return {
        "type": "Feature",
        "properties": {
            "nama": "Sungai Bengawan Solo",
            "sumber": "OpenStreetMap contributors (ODbL), diambil via Overpass API",
            "jumlah_way": len(garis),
        },
        "geometry": {"type": "MultiLineString", "coordinates": garis},
    }


def buat_sql(feature: dict) -> str:
    geom_json = json.dumps(feature["geometry"], separators=(",", ":"))
    return f"""        -- 1. SUNGAI BENGAWAN SOLO (dari OpenStreetMap, (c) OpenStreetMap contributors, ODbL)
        --    Potongan way OSM digabung (ST_LineMerge), dipotong ke wilayah studi
        --    (ST_Intersection dengan bounding box), lalu diambil ruas terpanjang.
        WITH potongan AS (
            SELECT (ST_Dump(
                ST_LineMerge(
                    ST_Intersection(
                        ST_SetSRID(ST_GeomFromGeoJSON('{geom_json}'), 4326),
                        ST_MakeEnvelope({BARAT}, {SELATAN}, {TIMUR}, {UTARA}, 4326)
                    )
                )
            )).geom AS geom
        )
        INSERT INTO sungai (nama_sungai, alur)
        SELECT 'Sungai Bengawan Solo', geom::geography
        FROM potongan
        WHERE ST_GeometryType(geom) = 'ST_LineString'
        ORDER BY ST_Length(geom::geography) DESC
        LIMIT 1;
"""


def main():
    print("Mengambil data dari Overpass API ...")
    feature = ke_geojson(ambil_dari_overpass())
    print(f"Ditemukan {feature['properties']['jumlah_way']} potongan (way) sungai.")

    geojson_path = DB_DIR / "sungai_bengawan_solo_osm.geojson"
    geojson_path.write_text(json.dumps(feature, indent=2), encoding="utf-8")

    sql_path = DB_DIR / "sungai_osm_insert.sql"
    sql_path.write_text(buat_sql(feature), encoding="utf-8")

    print(f"Tersimpan: {geojson_path.name} dan {sql_path.name}")
    print("Langkah berikutnya: ganti bagian '1. SUNGAI BENGAWAN SOLO' di seed.sql dengan isi sungai_osm_insert.sql")


if __name__ == "__main__":
    main()
