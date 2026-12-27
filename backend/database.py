import logging
import os
import time
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.orm import declarative_base, sessionmaker

logger = logging.getLogger("gis_banjir_solo")

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg2://admin:password123@db:5432/gis_solo",
)

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_size=10,
    max_overflow=20,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DB_DIR = PROJECT_ROOT / "db"


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def wait_for_db(max_retries: int = 30, delay_seconds: float = 1.5) -> None:
    """Menunggu sampai PostgreSQL + PostGIS siap menerima koneksi."""
    for attempt in range(1, max_retries + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            logger.info("Koneksi ke database PostgreSQL berhasil.")
            return
        except Exception as exc:
            logger.warning(
                "Menunggu database (%d/%d): %s", attempt, max_retries, exc
            )
            time.sleep(delay_seconds)
    raise RuntimeError("Database PostgreSQL tidak merespons setelah batas waktu tunggu.")


def ensure_schema_and_seed() -> None:
    """
    Memastikan ekstensi PostGIS, seluruh tabel v2 (termasuk riwayat_sensor dan
    peringatan_dini serta kolom tambahan BPBD), dan data awal tersedia.
    Jika mendeteksi volume pgdata lama (skema v1 tanpa peringatan_dini / kolom v2),
    otomatis meningkatkan skema secara bersih agar startup tanpa error.
    """
    wait_for_db()

    init_sql_path = DB_DIR / "init.sql"
    seed_sql_path = DB_DIR / "seed.sql"

    raw_conn = engine.raw_connection()
    try:
        with raw_conn.cursor() as cur:
            cur.execute("SELECT to_regclass('public.sensor');")
            sensor_table = cur.fetchone()[0]

            cur.execute("SELECT to_regclass('public.peringatan_dini');")
            peringatan_table = cur.fetchone()[0]

            cur.execute(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'sensor'
                  AND column_name = 'ketinggian_air_cm';
                """
            )
            has_v2_columns = cur.fetchone() is not None

            # Jika skema v1 lama terdeteksi di volume pgdata, upgrade bersih ke skema v2
            if sensor_table is not None and (peringatan_table is None or not has_v2_columns):
                logger.info("Mendeteksi skema v1 lama pada pgdata. Melakukan upgrade ke skema v2 BPBD...")
                cur.execute(
                    """
                    DROP TABLE IF EXISTS riwayat_sensor CASCADE;
                    DROP TABLE IF EXISTS peringatan_dini CASCADE;
                    DROP TABLE IF EXISTS sensor CASCADE;
                    DROP TABLE IF EXISTS posko CASCADE;
                    DROP TABLE IF EXISTS zona_rawan CASCADE;
                    DROP TABLE IF EXISTS sungai CASCADE;
                    """
                )
                raw_conn.commit()
                sensor_table = None

            if sensor_table is None and init_sql_path.exists():
                logger.info("Menjalankan db/init.sql...")
                cur.execute(init_sql_path.read_text(encoding="utf-8"))
                raw_conn.commit()
                logger.info("Eksekusi db/init.sql berhasil di-commit.")

            # Volume pgdata lama belum punya tabel arsip surat atau tabel prakiraan hujan.
            # init.sql hanya memakai IF NOT EXISTS dan ON CONFLICT DO NOTHING, jadi data yang ada tidak berubah.
            cur.execute("SELECT to_regclass('public.surat_pengantar'), to_regclass('public.prakiraan_hujan');")
            if None in cur.fetchone() and init_sql_path.exists():
                logger.info("Menambahkan tabel baru ke database yang sudah ada...")
                cur.execute(init_sql_path.read_text(encoding="utf-8"))
                raw_conn.commit()

            cur.execute("SELECT COUNT(*) FROM sungai;")
            sungai_count = cur.fetchone()[0]

            if sungai_count == 0 and seed_sql_path.exists():
                logger.info("Data awal kosong. Menjalankan db/seed.sql...")
                cur.execute(seed_sql_path.read_text(encoding="utf-8"))
                raw_conn.commit()
                logger.info("Seeding data spasial Solo Raya v2 BPBD berhasil di-commit.")
    except Exception:
        raw_conn.rollback()
        raise
    finally:
        raw_conn.close()
