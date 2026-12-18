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
        -- 1. SUNGAI BENGAWAN SOLO (dari OpenStreetMap, (c) OpenStreetMap contributors, ODbL)
        --    Potongan way OSM digabung (ST_LineMerge), dipotong ke wilayah studi
        --    (ST_Intersection dengan bounding box), lalu diambil ruas terpanjang.
        WITH potongan AS (
            SELECT (ST_Dump(
                ST_LineMerge(
                    ST_Intersection(
                        ST_SetSRID(ST_GeomFromGeoJSON('{"type":"MultiLineString","coordinates":[[[110.8002232,-7.6344286],[110.8010423,-7.6323385],[110.8013925,-7.6313942],[110.8018914,-7.6300488],[110.8030773,-7.6277583],[110.80631,-7.6243694],[110.8107624,-7.6201769],[110.8146631,-7.6166438],[110.8185084,-7.6142834],[110.8195448,-7.6134429],[110.8229136,-7.6091041],[110.8328563,-7.5973313],[110.8334404,-7.5967387],[110.8371987,-7.5941413],[110.840156,-7.5902317],[110.8408328,-7.5892142],[110.8415986,-7.5846641],[110.8413045,-7.5829964],[110.841282,-7.5825535],[110.8412747,-7.5820795],[110.8414086,-7.581735],[110.8417755,-7.5814501],[110.8425168,-7.5812186],[110.8430082,-7.580977],[110.8433184,-7.5804008],[110.8433356,-7.5789847],[110.8436392,-7.5775782],[110.8440205,-7.5772633],[110.8452134,-7.5770794],[110.8459151,-7.5767828],[110.84615,-7.5765795],[110.8463126,-7.5763348],[110.846437,-7.576049],[110.8465052,-7.5756491],[110.8465422,-7.5744723],[110.8465827,-7.5740763],[110.8466877,-7.5737266],[110.8468156,-7.5734317],[110.8469522,-7.5731462],[110.8472255,-7.5728355],[110.8476454,-7.5725994],[110.8479687,-7.5725002],[110.8482151,-7.5725259],[110.8484702,-7.5726322],[110.8490884,-7.5729477],[110.8510866,-7.5737273],[110.8514897,-7.5738174],[110.8518803,-7.5738825],[110.8522543,-7.573889],[110.8526138,-7.5738959],[110.8529216,-7.5740577],[110.853248,-7.5742786],[110.8538519,-7.5748175],[110.8540348,-7.5748734],[110.8542822,-7.5749062]],[[110.8542822,-7.5749062],[110.854464,-7.5748926],[110.8546439,-7.5748324],[110.8547357,-7.5747045],[110.8548115,-7.5744933],[110.8549342,-7.573968],[110.8550495,-7.5734655],[110.8550494,-7.5732962],[110.8550471,-7.5731668],[110.8549882,-7.5729981],[110.8543026,-7.5715259],[110.8542502,-7.5711071],[110.8542851,-7.5706843],[110.8546337,-7.5700914],[110.8549583,-7.5699505],[110.8553606,-7.5699106],[110.8558193,-7.5700887],[110.8564523,-7.5705195],[110.8567849,-7.5706604],[110.8573401,-7.5707109],[110.8582842,-7.5706524],[110.8594751,-7.5702775],[110.859966,-7.5699851],[110.8602422,-7.5696819],[110.8605453,-7.5686025],[110.8607492,-7.5680733],[110.8612481,-7.5670843],[110.8616209,-7.5663823],[110.8620366,-7.5649386],[110.8621386,-7.5641436],[110.8621573,-7.5630667],[110.8621412,-7.5614102],[110.8621976,-7.5610619],[110.8625087,-7.5603414],[110.8629754,-7.5596952],[110.8637238,-7.5590757],[110.8641207,-7.558855],[110.8644748,-7.5587886],[110.8659554,-7.5590837],[110.8662796,-7.5590624],[110.8664784,-7.5588763],[110.8670819,-7.5573182],[110.8673689,-7.5564886],[110.8673408,-7.5560184],[110.8671677,-7.5543934],[110.8672374,-7.553617],[110.8682619,-7.5486618],[110.868482,-7.548097],[110.8687775,-7.5478009],[110.8691014,-7.5472436]],[[110.8691014,-7.5472436],[110.8708188,-7.5470961],[110.8716816,-7.546628],[110.8724098,-7.5459822],[110.8733959,-7.5445836],[110.873614,-7.5439564],[110.8736902,-7.5433198],[110.8705191,-7.5364399],[110.8706662,-7.5356185],[110.8750082,-7.5331471],[110.8765038,-7.5310459],[110.8770306,-7.5289893],[110.8766991,-7.5281432],[110.8743425,-7.5265377],[110.8734327,-7.5254043],[110.8736446,-7.5244636],[110.8761347,-7.523034],[110.8779753,-7.521401],[110.8793754,-7.5208408],[110.8818333,-7.5205692],[110.8824477,-7.5207109],[110.8838343,-7.52102],[110.8854727,-7.5203634],[110.8858685,-7.5195995],[110.8859017,-7.5179822],[110.8851995,-7.5167723],[110.883992,-7.5160969],[110.8827875,-7.5161804],[110.8822485,-7.5157127],[110.882343,-7.5140046],[110.883676,-7.5124118],[110.8862306,-7.5103174],[110.8872959,-7.5101818],[110.8874612,-7.5109529],[110.8881537,-7.5118342],[110.8888699,-7.5116252],[110.8900929,-7.5103918],[110.8917742,-7.5100897],[110.8930037,-7.5094712],[110.8931061,-7.5073178],[110.8944236,-7.5054872],[110.897005,-7.5038108],[110.8983842,-7.5024509],[110.8986438,-7.5013505],[110.8981343,-7.4996476],[110.8979959,-7.4982619],[110.8988627,-7.4964383],[110.8933194,-7.494264],[110.8919626,-7.4938854],[110.8908832,-7.4928976],[110.8905797,-7.4919593],[110.8910393,-7.4906057],[110.891607,-7.4900595],[110.8925972,-7.4897245],[110.8937157,-7.4895503],[110.8944693,-7.4891784],[110.8948985,-7.4881665],[110.8948681,-7.4872987],[110.8939962,-7.4854726],[110.8929216,-7.4837638],[110.8921579,-7.4829496],[110.8919314,-7.4821254],[110.8920328,-7.4806277],[110.8918301,-7.4799877],[110.8911508,-7.4791501],[110.8909862,-7.478656],[110.8911001,-7.478041],[110.8922179,-7.475658],[110.8933249,-7.4734375],[110.8941838,-7.4704851],[110.894747,-7.4685489],[110.8952409,-7.4661426],[110.8957433,-7.464741],[110.8965182,-7.4637193],[110.8975656,-7.4626639],[110.8994199,-7.4613296],[110.9026943,-7.4594946],[110.9033112,-7.4590319],[110.9034882,-7.4585479],[110.9033595,-7.4577181],[110.9030791,-7.4566262],[110.9026875,-7.4556847],[110.9021242,-7.4549932],[110.9013432,-7.4544925],[110.9002192,-7.4538888],[110.8983671,-7.4526772],[110.8979748,-7.4523155],[110.8977151,-7.4518722],[110.8976981,-7.4513022],[110.8978928,-7.4492145],[110.8979411,-7.4475283],[110.8983655,-7.4463994],[110.8989743,-7.4460701],[110.8996982,-7.4458843],[110.900422,-7.4459688],[110.9008135,-7.4461276],[110.9012862,-7.4463894],[110.9026231,-7.4472],[110.9043688,-7.448209],[110.9047597,-7.4483057],[110.9051301,-7.4482846],[110.9055772,-7.4480102],[110.9059561,-7.4472672],[110.9062414,-7.4453631],[110.906169,-7.4446454],[110.9059348,-7.4434886],[110.9060072,-7.4428807],[110.9063211,-7.4425908],[110.9067171,-7.442443],[110.9080199,-7.4423037],[110.909009,-7.442409],[110.9097221,-7.4426804],[110.9104013,-7.4430792],[110.9109555,-7.4436723],[110.9114898,-7.4449044],[110.9122221,-7.4474713],[110.9124281,-7.4478741],[110.912911,-7.4480533],[110.9134112,-7.4480064],[110.9143547,-7.4476052],[110.9151784,-7.447141],[110.9160768,-7.4463262],[110.9165323,-7.4455958],[110.916844,-7.4447516],[110.9173214,-7.4437515],[110.9176149,-7.4429413],[110.9179482,-7.4413271],[110.918203,-7.4389525],[110.9184798,-7.438277],[110.91888,-7.4378042],[110.9194208,-7.437724],[110.9201045,-7.4379458],[110.9207517,-7.4379357],[110.9217857,-7.4378117],[110.9225124,-7.4375426],[110.9227967,-7.4369256],[110.9225928,-7.4362181],[110.922625,-7.4353457],[110.9228503,-7.4345638],[110.9231737,-7.4327543],[110.9234887,-7.4322055],[110.9240167,-7.4319859],[110.9245915,-7.4320619],[110.9256544,-7.4324306],[110.9280094,-7.4336061],[110.9285568,-7.4337597],[110.9291912,-7.433802],[110.9300513,-7.4337344],[110.9309438,-7.4334082],[110.9316251,-7.4328467],[110.9324766,-7.4319707],[110.9332558,-7.4308729],[110.9341379,-7.4292856],[110.9344061,-7.4285196],[110.9345402,-7.4275408],[110.9348031,-7.4265354],[110.9353662,-7.4258544],[110.9365328,-7.4248833],[110.9377292,-7.423984],[110.9381933,-7.4235069],[110.9384275,-7.423072],[110.9384318,-7.4224387],[110.9382444,-7.4219152],[110.9379804,-7.4215268],[110.937759,-7.4205515],[110.9373886,-7.4196099],[110.9369501,-7.4186346],[110.9368521,-7.4182378],[110.9369288,-7.4178578],[110.9372524,-7.417558],[110.937946,-7.4172088],[110.9395685,-7.4165012],[110.9404437,-7.4162632],[110.9410621,-7.4159851],[110.9419962,-7.4153188],[110.9424997,-7.4146955],[110.9428647,-7.4139348],[110.9430911,-7.4131204],[110.9432195,-7.4116091],[110.9430573,-7.4108785],[110.9428748,-7.4101982],[110.9423872,-7.4073711],[110.9423731,-7.4067587],[110.9425692,-7.4060616],[110.9428382,-7.4055929],[110.9432552,-7.4052842],[110.9439986,-7.4050362],[110.9454146,-7.4040945],[110.9457762,-7.4036052],[110.945902,-7.4031399],[110.9459333,-7.4026295],[110.9457745,-7.401795],[110.945423,-7.4007696],[110.9454974,-7.4001831],[110.9459907,-7.3999552],[110.9474192,-7.3997401],[110.9490708,-7.3995415],[110.9505982,-7.3994913],[110.9520311,-7.3992031],[110.9537536,-7.3984745],[110.9553758,-7.3976807],[110.9568193,-7.396825],[110.958773,-7.3954322],[110.9606326,-7.3947246],[110.9612542,-7.3943699],[110.9614841,-7.394011],[110.961565,-7.3934579],[110.961531,-7.392751],[110.9616076,-7.3913323],[110.9617668,-7.3903675],[110.9619951,-7.3898629],[110.9623612,-7.3895462],[110.9628423,-7.3893646],[110.9643368,-7.3892],[110.9650564,-7.3891957],[110.969104,-7.3901006],[110.9706412,-7.3901523],[110.9713848,-7.3896226],[110.9721823,-7.3888049],[110.9733009,-7.3883793],[110.973818,-7.3883927],[110.9744972,-7.3886139],[110.975119,-7.3884228],[110.9754401,-7.3877894],[110.9753488,-7.3869382],[110.975021,-7.384971],[110.9751325,-7.384361],[110.9754705,-7.3838617],[110.9759722,-7.3834967],[110.9765602,-7.3834028],[110.9771286,-7.3834991],[110.9775324,-7.3841192],[110.977819,-7.3851398],[110.9783271,-7.3859537],[110.9788264,-7.3867304],[110.9798251,-7.3876331],[110.9815577,-7.3886666],[110.9830037,-7.3896097],[110.9845669,-7.3900489],[110.9853486,-7.3893125],[110.9862735,-7.3883566],[110.9877585,-7.3861474],[110.9886834,-7.3859149],[110.9898559,-7.3862766],[110.9907486,-7.3866986],[110.9915704,-7.3864659],[110.9932429,-7.3851914],[110.9948452,-7.384778],[110.9965387,-7.3851656],[110.9976329,-7.3853594],[110.9982843,-7.3850364],[110.9987663,-7.3834732],[110.999131,-7.3816517],[111.0001601,-7.3804502],[111.0013326,-7.379688],[111.0033908,-7.37921],[111.0052622,-7.3789845],[111.0062567,-7.3784994],[111.0067257,-7.3775951],[111.0062437,-7.3763032],[111.0051755,-7.3744558],[111.0046414,-7.3729055],[111.0051494,-7.3717557],[111.0062307,-7.3712518],[111.0077809,-7.3712131],[111.0095395,-7.3713293],[111.0109334,-7.3707092],[111.011715,-7.3697144],[111.0119055,-7.3685402],[111.0111288,-7.3673373],[111.0100475,-7.3663296],[111.009019,-7.3648982],[111.0086046,-7.3639034],[111.0086461,-7.3631658],[111.0090836,-7.3618465],[111.0096922,-7.3606797],[111.0106213,-7.3598277],[111.0150469,-7.3562569],[111.0161311,-7.3550637],[111.0169352,-7.3537883],[111.0187365,-7.3534229],[111.0200392,-7.3528286],[111.0204821,-7.3523247],[111.0200652,-7.3512524],[111.0201453,-7.3498981],[111.0220193,-7.3486167],[111.0229181,-7.3486038],[111.0244292,-7.3489785],[111.0261488,-7.3503092],[111.0271649,-7.3507873],[111.0278032,-7.3503351],[111.0290373,-7.3493618],[111.0298484,-7.3487718],[111.0308398,-7.3486808],[111.0323105,-7.3490818],[111.0336722,-7.3492767],[111.03446,-7.3493273],[111.0349596,-7.3487659],[111.0350983,-7.3477382],[111.0348223,-7.3465782],[111.0335741,-7.3448312],[111.0337044,-7.3443144],[111.0347465,-7.3435909],[111.0364922,-7.3428027],[111.0385895,-7.3419242],[111.0407259,-7.3415107],[111.0412226,-7.3415764],[111.0420937,-7.3416916],[111.0439305,-7.3420792],[111.0460799,-7.342596],[111.0487784,-7.3438286],[111.0521414,-7.3462395],[111.053287,-7.3466639],[111.0539111,-7.3467002],[111.0543184,-7.3463257]]]}'), 4326),
                        ST_MakeEnvelope(110.78, -7.63, 110.93, -7.5, 4326)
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
            ('Sensor Tanggul Ngringo Utara',   'NORMAL',  128, NOW() - INTERVAL '15 minutes', ST_SetSRID(ST_MakePoint(110.8750, -7.5331), 4326)::geography),
            ('Sensor Bendung Kebakkramat',     'WASPADA', 158, NOW() - INTERVAL '12 minutes', ST_SetSRID(ST_MakePoint(110.8838, -7.5210), 4326)::geography),
            ('Sensor Jembatan Kemiri',         'NORMAL',  112, NOW() - INTERVAL '18 minutes', ST_SetSRID(ST_MakePoint(110.8918, -7.5101), 4326)::geography),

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
