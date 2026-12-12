-- ============================================================================
-- BPBD KOTA SURAKARTA — Sistem Peringatan & Evakuasi Banjir Solo Raya
-- Kelompok 6 - Tugas Kuliah Basis Data (PostgreSQL 16 + PostGIS 3.4)
-- File: db/seed.sql
-- Deskripsi: Data awal realistis wilayah Solo Raya (~ -7.57, 110.82):
--   - 1 garis Sungai Bengawan Solo (~14,9 km)
--   - 4 poligon Zona Rawan Banjir (ST_Buffer + warna bertingkat kustom)
--   - 20 titik Sensor TMA (12 di dalam zona rawan, 8 di luar) + ketinggian cm
--   - Riwayat ketinggian air 6 jam terakhir untuk grafik tren Chart.js
--   - 15 titik Posko Evakuasi di lokasi aman + kapasitas & jumlah terisi
--   - 2 catatan Peringatan Dini BPBD (1 aktif untuk POV Warga, 1 arsip)
-- ============================================================================

DO $$
DECLARE
    rec RECORD;
BEGIN
    -- Jalankan seeding hanya jika tabel sungai masih kosong (idempoten)
    IF NOT EXISTS (SELECT 1 FROM sungai) THEN

        -- --------------------------------------------------------------------
        -- 1. SUNGAI BENGAWAN SOLO (1 LineString realistis melintasi Solo Raya)
        -- --------------------------------------------------------------------
        INSERT INTO sungai (nama_sungai, alur)
        VALUES (
            'Sungai Bengawan Solo',
            ST_GeogFromText(
                'SRID=4326;LINESTRING(
                    110.8125 -7.6195,
                    110.8168 -7.6128,
                    110.8208 -7.6062,
                    110.8275 -7.5992,
                    110.8342 -7.5922,
                    110.8405 -7.5848,
                    110.8458 -7.5772,
                    110.8515 -7.5705,
                    110.8575 -7.5648,
                    110.8628 -7.5592,
                    110.8685 -7.5515,
                    110.8745 -7.5425,
                    110.8810 -7.5335,
                    110.8880 -7.5238,
                    110.8955 -7.5140
                )'
            )
        );

        -- --------------------------------------------------------------------
        -- 2. ZONA RAWAN BANJIR (4 Poligon ST_Buffer + Warna Bertingkat BPBD)
        -- --------------------------------------------------------------------
        WITH segmen AS (
            SELECT
                ST_Buffer(ST_LineSubstring(alur::geometry, 0.00, 0.25)::geography, 550)::geometry AS g1_sedang,
                ST_Buffer(ST_LineSubstring(alur::geometry, 0.25, 0.45)::geography, 380)::geometry AS g2_kritis,
                ST_Buffer(ST_LineSubstring(alur::geometry, 0.45, 0.73)::geography, 350)::geometry AS g3_tinggi,
                ST_Buffer(ST_LineSubstring(alur::geometry, 0.73, 1.00)::geography, 600)::geometry AS g4_rendah
            FROM sungai
            WHERE nama_sungai = 'Sungai Bengawan Solo'
            LIMIT 1
        )
        INSERT INTO zona_rawan (nama_zona, tingkat, warna_hex, opasitas, area)
        SELECT
            'Zona Selatan — Koridor Grogol & Jembatan Bacem (Sukoharjo)',
            'SEDANG',
            '#E87A24',
            0.30,
            ST_GeometryN(ST_Multi(ST_Difference(g1_sedang, g2_kritis)), 1)::geography
        FROM segmen
        UNION ALL
        SELECT
            'Zona Tengah-Selatan — Koridor Semanggi, Mojo & Kampung Sewu (Surakarta)',
            'KRITIS',
            '#7F1D1D',
            0.42,
            g2_kritis::geography
        FROM segmen
        UNION ALL
        SELECT
            'Zona Tengah-Utara — Koridor Pucangsawit, Jurug & Palur (Surakarta-Karanganyar)',
            'TINGGI',
            '#D92B2B',
            0.36,
            ST_GeometryN(ST_Multi(ST_Difference(g3_tinggi, g2_kritis)), 1)::geography
        FROM segmen
        UNION ALL
        SELECT
            'Zona Utara — Koridor Kebakkramat & Gondangrejo (Karanganyar-Sragen)',
            'RENDAH',
            '#FACC15',
            0.24,
            ST_GeometryN(ST_Multi(ST_Difference(g4_rendah, g3_tinggi)), 1)::geography
        FROM segmen;

        -- --------------------------------------------------------------------
        -- 3. SENSOR TINGGI MUKA AIR (20 Titik: 12 di dalam zona rawan, 8 di luar)
        --    Ambang referensi: NORMAL <150cm, WASPADA 150-199cm,
        --                      SIAGA 200-249cm, AWAS >=250cm
        -- --------------------------------------------------------------------
        INSERT INTO sensor (nama_sensor, status, ketinggian_air_cm, waktu_update, lokasi) VALUES
            -- 12 Sensor di DALAM poligon zona_rawan (bantaran Bengawan Solo)
            ('Sensor Tanggul Telukan',         'NORMAL',  118, NOW() - INTERVAL '14 minutes', ST_SetSRID(ST_MakePoint(110.8148, -7.6162), 4326)::geography),
            ('Sensor Jembatan Bacem',          'WASPADA', 176, NOW() - INTERVAL '9 minutes',  ST_SetSRID(ST_MakePoint(110.8206, -7.6065), 4326)::geography),
            ('Sensor Pintu Air Langenharjo',   'SIAGA',   218, NOW() - INTERVAL '6 minutes',  ST_SetSRID(ST_MakePoint(110.8268, -7.5998), 4326)::geography),
            ('Sensor Bendung Semanggi',        'AWAS',    278, NOW() - INTERVAL '2 minutes',  ST_SetSRID(ST_MakePoint(110.8398, -7.5854), 4326)::geography),
            ('Sensor Pintu Air Mojo',          'SIAGA',   236, NOW() - INTERVAL '4 minutes',  ST_SetSRID(ST_MakePoint(110.8428, -7.5812), 4326)::geography),
            ('Sensor Tanggul Kampung Sewu',    'WASPADA', 188, NOW() - INTERVAL '7 minutes',  ST_SetSRID(ST_MakePoint(110.8460, -7.5770), 4326)::geography),
            ('Sensor Pucangsawit',             'SIAGA',   229, NOW() - INTERVAL '5 minutes',  ST_SetSRID(ST_MakePoint(110.8545, -7.5676), 4326)::geography),
            ('Sensor Jembatan Jurug',          'AWAS',    262, NOW() - INTERVAL '3 minutes',  ST_SetSRID(ST_MakePoint(110.8625, -7.5594), 4326)::geography),
            ('Sensor Bantaran Palur',          'WASPADA', 164, NOW() - INTERVAL '11 minutes', ST_SetSRID(ST_MakePoint(110.8692, -7.5508), 4326)::geography),
            ('Sensor Tanggul Ngringo Utara',   'NORMAL',  128, NOW() - INTERVAL '15 minutes', ST_SetSRID(ST_MakePoint(110.8788, -7.5365), 4326)::geography),
            ('Sensor Bendung Kebakkramat',     'WASPADA', 158, NOW() - INTERVAL '12 minutes', ST_SetSRID(ST_MakePoint(110.8855, -7.5270), 4326)::geography),
            ('Sensor Jembatan Kemiri',         'NORMAL',  112, NOW() - INTERVAL '18 minutes', ST_SetSRID(ST_MakePoint(110.8935, -7.5165), 4326)::geography),

            -- 8 Sensor di LUAR poligon zona_rawan (anak sungai & drainase kota)
            ('Sensor Kali Pepe Tirtonadi',     'WASPADA', 168, NOW() - INTERVAL '8 minutes',  ST_SetSRID(ST_MakePoint(110.8185, -7.5515), 4326)::geography),
            ('Sensor Kali Anyar Nusukan',      'NORMAL',  114, NOW() - INTERVAL '16 minutes', ST_SetSRID(ST_MakePoint(110.8245, -7.5415), 4326)::geography),
            ('Sensor Kali Premulung Laweyan',  'NORMAL',  105, NOW() - INTERVAL '17 minutes', ST_SetSRID(ST_MakePoint(110.7965, -7.5715), 4326)::geography),
            ('Sensor Kali Wingko Serengan',    'SIAGA',   209, NOW() - INTERVAL '6 minutes',  ST_SetSRID(ST_MakePoint(110.8215, -7.5885), 4326)::geography),
            ('Sensor Drainase Pasar Kliwon',   'WASPADA', 172, NOW() - INTERVAL '10 minutes', ST_SetSRID(ST_MakePoint(110.8315, -7.5775), 4326)::geography),
            ('Sensor Bendung Karet Mojosongo', 'NORMAL',  122, NOW() - INTERVAL '19 minutes', ST_SetSRID(ST_MakePoint(110.8445, -7.5475), 4326)::geography),
            ('Sensor Kali Jenes Kartasura',    'NORMAL',   96, NOW() - INTERVAL '20 minutes', ST_SetSRID(ST_MakePoint(110.7790, -7.5620), 4326)::geography),
            ('Sensor Tributari Jaten',         'NORMAL',  108, NOW() - INTERVAL '15 minutes', ST_SetSRID(ST_MakePoint(110.8840, -7.5645), 4326)::geography);

        -- --------------------------------------------------------------------
        -- 4. RIWAYAT SENSOR (Tren 6 Jam Terakhir untuk Grafik BPBD Chart.js)
        -- --------------------------------------------------------------------
        FOR rec IN SELECT id_sensor, ketinggian_air_cm, status FROM sensor LOOP
            INSERT INTO riwayat_sensor (id_sensor, ketinggian_air_cm, status, recorded_at) VALUES
                (rec.id_sensor, GREATEST(55, rec.ketinggian_air_cm - 54), 'NORMAL',  NOW() - INTERVAL '5 hours'),
                (rec.id_sensor, GREATEST(65, rec.ketinggian_air_cm - 41), 'NORMAL',  NOW() - INTERVAL '4 hours'),
                (rec.id_sensor, GREATEST(75, rec.ketinggian_air_cm - 29),
                    CASE WHEN rec.ketinggian_air_cm - 29 >= 200 THEN 'SIAGA'
                         WHEN rec.ketinggian_air_cm - 29 >= 150 THEN 'WASPADA'
                         ELSE 'NORMAL' END,
                    NOW() - INTERVAL '3 hours'),
                (rec.id_sensor, GREATEST(80, rec.ketinggian_air_cm - 18),
                    CASE WHEN rec.ketinggian_air_cm - 18 >= 250 THEN 'AWAS'
                         WHEN rec.ketinggian_air_cm - 18 >= 200 THEN 'SIAGA'
                         WHEN rec.ketinggian_air_cm - 18 >= 150 THEN 'WASPADA'
                         ELSE 'NORMAL' END,
                    NOW() - INTERVAL '2 hours'),
                (rec.id_sensor, GREATEST(85, rec.ketinggian_air_cm - 8),
                    CASE WHEN rec.ketinggian_air_cm - 8 >= 250 THEN 'AWAS'
                         WHEN rec.ketinggian_air_cm - 8 >= 200 THEN 'SIAGA'
                         WHEN rec.ketinggian_air_cm - 8 >= 150 THEN 'WASPADA'
                         ELSE 'NORMAL' END,
                    NOW() - INTERVAL '1 hour'),
                (rec.id_sensor, rec.ketinggian_air_cm, rec.status, NOW() - INTERVAL '3 minutes');
        END LOOP;

        -- --------------------------------------------------------------------
        -- 5. POSKO EVAKUASI (15 Titik di lokasi aman + kapasitas & jumlah terisi)
        -- --------------------------------------------------------------------
        INSERT INTO posko (nama_posko, kapasitas, terisi, lokasi) VALUES
            ('Posko GOR Manahan',                  300, 145, ST_SetSRID(ST_MakePoint(110.8065, -7.5561), 4326)::geography),
            ('Posko Balai Kota Surakarta',         250, 130, ST_SetSRID(ST_MakePoint(110.8295, -7.5695), 4326)::geography),
            ('Posko Pendopo Kec. Pasar Kliwon',    160, 128, ST_SetSRID(ST_MakePoint(110.8318, -7.5818), 4326)::geography),
            ('Posko Pendopo Kec. Jebres',          180, 112, ST_SetSRID(ST_MakePoint(110.8432, -7.5632), 4326)::geography),
            ('Posko Kampus UNS Kentingan',         280, 165, ST_SetSRID(ST_MakePoint(110.8548, -7.5582), 4326)::geography),
            ('Posko GOR Sritex Arena',             220,  94, ST_SetSRID(ST_MakePoint(110.8180, -7.5640), 4326)::geography),
            ('Posko Balai Kel. Joyotakan',          75,  62, ST_SetSRID(ST_MakePoint(110.8170, -7.5935), 4326)::geography),
            ('Posko SMPN 1 Surakarta',             150,  58, ST_SetSRID(ST_MakePoint(110.8135, -7.5715), 4326)::geography),
            ('Posko Stadion Sriwedari',            240, 110, ST_SetSRID(ST_MakePoint(110.8122, -7.5685), 4326)::geography),
            ('Posko Balai Kec. Grogol',            150,  86, ST_SetSRID(ST_MakePoint(110.8055, -7.6068), 4326)::geography),
            ('Posko Balai Desa Madegondo',         130,  72, ST_SetSRID(ST_MakePoint(110.8112, -7.6005), 4326)::geography),
            ('Posko Balai Kec. Mojolaban',         140,  64, ST_SetSRID(ST_MakePoint(110.8610, -7.5890), 4326)::geography),
            ('Posko Balai Desa Palur',             110,  52, ST_SetSRID(ST_MakePoint(110.8765, -7.5625), 4326)::geography),
            ('Posko SMAN 1 Kebakkramat',           170,  48, ST_SetSRID(ST_MakePoint(110.8965, -7.5370), 4326)::geography),
            ('Posko Balai Kel. Mojosongo',          85,  36, ST_SetSRID(ST_MakePoint(110.8435, -7.5435), 4326)::geography);

        -- --------------------------------------------------------------------
        -- 6. PERINGATAN DINI / EARLY WARNING BPBD KOTA SURAKARTA
        -- --------------------------------------------------------------------
        INSERT INTO peringatan_dini (judul, pesan, tingkat_bahaya, wilayah_terdampak, is_active, created_at) VALUES
            (
                'AWAS Luapan Bengawan Solo — Evakuasi Mandiri Bantaran Sungai',
                'Tinggi muka air di Bendung Semanggi mencapai 278 cm dan Jembatan Jurug 262 cm (Status AWAS). Warga di radius 350 m bantaran sungai diimbau segera menuju Posko Evakuasi terdekat dengan membawa dokumen penting.',
                'AWAS',
                'Kel. Semanggi, Mojo, Sangkrah, Kampung Sewu, Pucangsawit, & Jurug',
                TRUE,
                NOW() - INTERVAL '12 minutes'
            ),
            (
                'Peningkatan Debit Anak Sungai Kali Wingko & Kali Pepe',
                'Curah hujan intensitas tinggi di hulu Wonogiri–Boyolali berpotensi meningkatkan genangan di kawasan Serengan dan Banjarsari. Pantau tinggi muka air secara berkala.',
                'SIAGA',
                'Kec. Serengan, Kec. Pasar Kliwon, & Kec. Banjarsari',
                FALSE,
                NOW() - INTERVAL '3 hours'
            );

    END IF;
END $$;
