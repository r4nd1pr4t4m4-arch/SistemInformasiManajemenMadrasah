-- ============================================================================
-- MIGRATION 0002: SEED BANK INSTRUMEN BAKU SURVEI EVALUASI 360° (99 BUTIR)
-- Idempotent: aman dijalankan ulang (ON CONFLICT DO UPDATE).
-- ============================================================================

INSERT INTO public.survey_question_bank (
  code, respondent_group, module_code, dimension, sub_group,
  question_type, prompt, is_required, min_chars, guru_only, exclude_for_headmaster, sort_order
) VALUES
-- ============================================================================
-- 1. RESPONDEN SISWA - MODUL 1: EVALUASI UMUM SATUAN PENDIDIKAN (20 BUTIR)
-- ============================================================================
('S-U01', 'SISWA', 'SISWA_UMUM', 'Pelayanan Akademik & Non-Akademik', NULL, 'LIKERT_4', 'Petugas Tata Usaha (TU) melayani keperluan siswa dengan ramah dan cepat.', TRUE, 0, FALSE, FALSE, 1),
('S-U02', 'SISWA', 'SISWA_UMUM', 'Pelayanan Akademik & Non-Akademik', NULL, 'LIKERT_4', 'Informasi terkait jadwal pelajaran, ujian, dan kegiatan sekolah selalu disampaikan dengan jelas.', TRUE, 0, FALSE, FALSE, 2),
('S-U03', 'SISWA', 'SISWA_UMUM', 'Pelayanan Akademik & Non-Akademik', NULL, 'LIKERT_4', 'Layanan perpustakaan mudah diakses dan buku/referensinya membantu kegiatan belajar saya.', TRUE, 0, FALSE, FALSE, 3),
('S-U04', 'SISWA', 'SISWA_UMUM', 'Pelayanan Akademik & Non-Akademik', NULL, 'LIKERT_4', 'Layanan UKS (Unit Kesehatan Sekolah) siap membantu dan menyediakan perlengkapan saat siswa sakit.', TRUE, 0, FALSE, FALSE, 4),
('S-U05', 'SISWA', 'SISWA_UMUM', 'Pelayanan Akademik & Non-Akademik', NULL, 'LIKERT_4', 'Wali kelas dan guru BK mudah ditemui serta mau mendengarkan ketika saya memiliki masalah belajar atau pribadi.', TRUE, 0, FALSE, FALSE, 5),

('S-U06', 'SISWA', 'SISWA_UMUM', 'Sarana & Prasarana', NULL, 'LIKERT_4', 'Ruang kelas bersih, rapi, memiliki pencahayaan baik, dan nyaman untuk belajar.', TRUE, 0, FALSE, FALSE, 6),
('S-U07', 'SISWA', 'SISWA_UMUM', 'Sarana & Prasarana', NULL, 'LIKERT_4', 'Meja, kursi, papan tulis, serta perangkat pendukung (seperti proyektor/kipas) di kelas berfungsi dengan baik.', TRUE, 0, FALSE, FALSE, 7),
('S-U08', 'SISWA', 'SISWA_UMUM', 'Sarana & Prasarana', NULL, 'LIKERT_4', 'Toilet siswa dalam kondisi bersih, terawat, dan selalu tersedia air bersih.', TRUE, 0, FALSE, FALSE, 8),
('S-U09', 'SISWA', 'SISWA_UMUM', 'Sarana & Prasarana', NULL, 'LIKERT_4', 'Ruang ibadah (masjid/musala) bersih, nyaman, dan fasilitas wudunya memadai.', TRUE, 0, FALSE, FALSE, 9),
('S-U10', 'SISWA', 'SISWA_UMUM', 'Sarana & Prasarana', NULL, 'LIKERT_4', 'Fasilitas praktik (laboratorium komputer/IPA) dan sarana olahraga memadai untuk kegiatan belajar.', TRUE, 0, FALSE, FALSE, 10),
('S-U11', 'SISWA', 'SISWA_UMUM', 'Sarana & Prasarana', NULL, 'LIKERT_4', 'Kantin sekolah menyediakan jajanan yang bersih, sehat, dan tertib.', TRUE, 0, FALSE, FALSE, 11),

('S-U12', 'SISWA', 'SISWA_UMUM', 'Iklim Sekolah & Keamanan', NULL, 'LIKERT_4', 'Saya merasa aman dan nyaman berada di lingkungan madrasah/sekolah setiap hari.', TRUE, 0, FALSE, FALSE, 12),
('S-U13', 'SISWA', 'SISWA_UMUM', 'Iklim Sekolah & Keamanan', NULL, 'LIKERT_4', 'Lingkungan sekolah bebas dari perundungan (bullying), ejekan, maupun kekerasan antarsiswa.', TRUE, 0, FALSE, FALSE, 13),
('S-U14', 'SISWA', 'SISWA_UMUM', 'Iklim Sekolah & Keamanan', NULL, 'LIKERT_4', 'Jika terjadi perselisihan atau perundungan, pihak sekolah bertindak cepat dan adil dalam menanganinya.', TRUE, 0, FALSE, FALSE, 14),
('S-U15', 'SISWA', 'SISWA_UMUM', 'Iklim Sekolah & Keamanan', NULL, 'LIKERT_4', 'Tata tertib sekolah diterapkan secara adil kepada semua siswa tanpa pilih kasih.', TRUE, 0, FALSE, FALSE, 15),
('S-U16', 'SISWA', 'SISWA_UMUM', 'Iklim Sekolah & Keamanan', NULL, 'LIKERT_4', 'Guru dan staf sekolah memberi contoh yang baik dalam hal kedisiplinan, kesopanan, dan ibadah/karakter.', TRUE, 0, FALSE, FALSE, 16),

('S-U17', 'SISWA', 'SISWA_UMUM', 'Ekstrakurikuler & Pengembangan Diri', NULL, 'LIKERT_4', 'Kegiatan ekstrakurikuler yang tersedia sesuai dengan minat dan bakat saya.', TRUE, 0, FALSE, FALSE, 17),
('S-U18', 'SISWA', 'SISWA_UMUM', 'Ekstrakurikuler & Pengembangan Diri', NULL, 'LIKERT_4', 'Pembina ekstrakurikuler rutin hadir dan membimbing kegiatan dengan terarah.', TRUE, 0, FALSE, FALSE, 18),
('S-U19', 'SISWA', 'SISWA_UMUM', 'Ekstrakurikuler & Pengembangan Diri', NULL, 'LIKERT_4', 'Program pembiasaan harian (seperti 5S/senyum-sapa-salam, tadarus/doa sebelum belajar, literasi, atau salat berjamaah harian) berjalan dengan tertib.', TRUE, 0, FALSE, FALSE, 19),
('S-U20', 'SISWA', 'SISWA_UMUM', 'Ekstrakurikuler & Pengembangan Diri', NULL, 'LIKERT_4', 'Sekolah memberikan dukungan dan apresiasi bagi siswa yang mengikuti lomba atau berprestasi.', TRUE, 0, FALSE, FALSE, 20),

-- ============================================================================
-- 2. RESPONDEN SISWA - MODUL 2: EVALUASI MATA PELAJARAN ROMBEL (6 LIKERT + 1 TEKS)
-- ============================================================================
('S-M01', 'SISWA', 'SISWA_MAPEL', 'Penguasaan & Penyampaian Materi', NULL, 'LIKERT_4', 'Guru menjelaskan materi pelajaran dengan jelas sehingga mudah saya pahami.', TRUE, 0, FALSE, FALSE, 1),
('S-M02', 'SISWA', 'SISWA_MAPEL', 'Kedisiplinan Mengajar', NULL, 'LIKERT_4', 'Guru hadir tepat waktu di kelas dan memanfaatkan jam pelajaran dengan optimal.', TRUE, 0, FALSE, FALSE, 2),
('S-M03', 'SISWA', 'SISWA_MAPEL', 'Variasi Metode & Media', NULL, 'LIKERT_4', 'Cara mengajar guru menarik, tidak membosankan, dan menggunakan media/contoh yang membantu pemahaman.', TRUE, 0, FALSE, FALSE, 3),
('S-M04', 'SISWA', 'SISWA_MAPEL', 'Kejelasan Tugas & Penilaian', NULL, 'LIKERT_4', 'Tugas dan ujian sesuai dengan materi yang diajarkan, serta guru menilai secara adil dan transparan.', TRUE, 0, FALSE, FALSE, 4),
('S-M05', 'SISWA', 'SISWA_MAPEL', 'Sikap & Pendampingan', NULL, 'LIKERT_4', 'Guru bersikap ramah, sabar, dan bersedia membantu ketika saya belum memahami materi.', TRUE, 0, FALSE, FALSE, 5),
('S-M06', 'SISWA', 'SISWA_MAPEL', 'Manajemen Kelas', NULL, 'LIKERT_4', 'Guru mampu menjaga suasana kelas tetap tertib, kondusif, dan menghargai pendapat siswa.', TRUE, 0, FALSE, FALSE, 6),
('S-M07', 'SISWA', 'SISWA_MAPEL', 'Masukan Singkat', NULL, 'TEXT', 'Pesan, kesan, atau saran khusus untuk pembelajaran mata pelajaran ini.', TRUE, 10, FALSE, FALSE, 7),

-- ============================================================================
-- 3. RESPONDEN SISWA - MODUL 3: KEGIATAN RUTIN MINGGUAN (12 LIKERT + 1 TEKS)
-- ============================================================================
('S-K01', 'SISWA', 'SISWA_RUTIN', 'Upacara Bendera Hari Senin', 'UPACARA_SENIN', 'LIKERT_4', 'Upacara bendera hari Senin dimulai tepat waktu, berjalan tertib, dan selesai sesuai jadwal tanpa terlalu lama mengganggu jam pelajaran pertama.', TRUE, 0, FALSE, FALSE, 1),
('S-K02', 'SISWA', 'SISWA_RUTIN', 'Upacara Bendera Hari Senin', 'UPACARA_SENIN', 'LIKERT_4', 'Petugas upacara menjalankan tugas dengan terlatih, serta sarana pendukung (pengeras suara/sound system dan perlengkapan upacara) berfungsi dengan jelas.', TRUE, 0, FALSE, FALSE, 2),
('S-K03', 'SISWA', 'SISWA_RUTIN', 'Upacara Bendera Hari Senin', 'UPACARA_SENIN', 'LIKERT_4', 'Amanat pembina upacara disampaikan dengan jelas, mudah dipahami, memotivasi, dan durasinya pas (tidak berlarut-larut).', TRUE, 0, FALSE, FALSE, 3),
('S-K04', 'SISWA', 'SISWA_RUTIN', 'Upacara Bendera Hari Senin', 'UPACARA_SENIN', 'LIKERT_4', 'Pelaksanaan upacara bendera membuat saya lebih disiplin serta menumbuhkan rasa hormat dan cinta tanah air.', TRUE, 0, FALSE, FALSE, 4),

('S-K05', 'SISWA', 'SISWA_RUTIN', 'Rohis Hari Jumat', 'ROHIS_JUMAT', 'LIKERT_4', 'Kegiatan Rohis hari Jumat dilaksanakan secara rutin, tertib, dan seluruh siswa serta guru ikut serta dengan khidmat.', TRUE, 0, FALSE, FALSE, 5),
('S-K06', 'SISWA', 'SISWA_RUTIN', 'Rohis Hari Jumat', 'ROHIS_JUMAT', 'LIKERT_4', 'Isi kegiatan Rohis (pembacaan surah/doa, kultum, atau tausiah) menarik, mudah dipahami, dan relevan dengan kehidupan siswa sehari-hari.', TRUE, 0, FALSE, FALSE, 6),
('S-K07', 'SISWA', 'SISWA_RUTIN', 'Rohis Hari Jumat', 'ROHIS_JUMAT', 'LIKERT_4', 'Guru membimbing kegiatan dengan baik dan memberi kesempatan bagi siswa untuk tampil/berperan aktif sebagai petugas Rohis.', TRUE, 0, FALSE, FALSE, 7),
('S-K08', 'SISWA', 'SISWA_RUTIN', 'Rohis Hari Jumat', 'ROHIS_JUMAT', 'LIKERT_4', 'Kegiatan Rohis hari Jumat memberikan manfaat nyata dalam meningkatkan semangat ibadah dan memperbaiki akhlak saya.', TRUE, 0, FALSE, FALSE, 8),

('S-K09', 'SISWA', 'SISWA_RUTIN', 'Senam Pagi Bersama Hari Sabtu', 'SENAM_SABTU', 'LIKERT_4', 'Senam pagi hari Sabtu berjalan rutin, tepat waktu, serta barisan siswa dan guru tertata rapi di lapangan.', TRUE, 0, FALSE, FALSE, 9),
('S-K10', 'SISWA', 'SISWA_RUTIN', 'Senam Pagi Bersama Hari Sabtu', 'SENAM_SABTU', 'LIKERT_4', 'Gerakan instruktur/pemimpin senam terlihat jelas dari barisan saya, dan volume musik/pengeras suara terdengar jelas serta bersemangat.', TRUE, 0, FALSE, FALSE, 10),
('S-K11', 'SISWA', 'SISWA_RUTIN', 'Senam Pagi Bersama Hari Sabtu', 'SENAM_SABTU', 'LIKERT_4', 'Pilihan lagu dan gerakan senam mudah diikuti, menyenangkan, serta memiliki variasi agar tidak membosankan.', TRUE, 0, FALSE, FALSE, 11),
('S-K12', 'SISWA', 'SISWA_RUTIN', 'Senam Pagi Bersama Hari Sabtu', 'SENAM_SABTU', 'LIKERT_4', 'Senam pagi bersama membuat tubuh saya terasa lebih segar, sehat, dan menambah semangat mengikuti pelajaran di hari Sabtu.', TRUE, 0, FALSE, FALSE, 12),

('S-K13', 'SISWA', 'SISWA_RUTIN', 'Masukan Khusus Kegiatan Mingguan', NULL, 'TEXT', 'Tuliskan saran singkat jika ada hal yang perlu diperbaiki pada pelaksanaan Upacara Senin, Rohis Jumat, atau Senam Sabtu (misalnya: sound system, variasi musik senam, durasi kegiatan, atau pembagian petugas).', TRUE, 10, FALSE, FALSE, 13),

-- ============================================================================
-- 4. RESPONDEN SISWA - MODUL 4: REFLEKSI DIRI & HARAPAN SISWA (1 LIKERT + 4 TEKS)
-- ============================================================================
('S-R01', 'SISWA', 'SISWA_REFLEKSI', 'Refleksi Diri', NULL, 'LIKERT_4', 'Secara keseluruhan, saya sudah berusaha belajar dengan sungguh-sungguh dan disiplin selama semester ini.', TRUE, 0, FALSE, FALSE, 1),
('S-R02', 'SISWA', 'SISWA_REFLEKSI', 'Refleksi Diri', NULL, 'TEXT', 'Apa satu pencapaian atau kebiasaan baik dalam belajar yang berhasil kamu lakukan semester ini dan ingin kamu pertahankan?', TRUE, 20, FALSE, FALSE, 2),
('S-R03', 'SISWA', 'SISWA_REFLEKSI', 'Refleksi Diri', NULL, 'TEXT', 'Apa kendala terbesar yang membuatmu kesulitan belajar semester ini, dan satu kebiasaan apa yang ingin kamu perbaiki di semester depan?', TRUE, 20, FALSE, FALSE, 3),
('S-R04', 'SISWA', 'SISWA_REFLEKSI', 'Harapan untuk Dewan Guru', NULL, 'TEXT', 'Secara umum, apa masukan dan harapanmu terhadap kinerja, cara mengajar, atau sikap Bapak/Ibu guru di semester depan?', TRUE, 20, FALSE, FALSE, 4),
('S-R05', 'SISWA', 'SISWA_REFLEKSI', 'Harapan untuk Satuan Pendidikan', NULL, 'TEXT', 'Perubahan, fasilitas, atau kegiatan apa yang paling kamu harapkan segera terwujud di madrasah/sekolah ini ke depannya?', TRUE, 20, FALSE, FALSE, 5),

-- ============================================================================
-- 5. RESPONDEN GTK - MODUL 1: EVALUASI UMUM SATUAN PENDIDIKAN (25 BUTIR)
--    G-U02..G-U04: guru_only = TRUE
--    G-U21..G-U25: exclude_for_headmaster = TRUE (Opsi A Kepala Lembaga)
-- ============================================================================
('G-U01', 'GTK', 'GTK_UMUM', 'Pembelajaran & Kurikulum', NULL, 'LIKERT_4', 'Panduan kurikulum, kalender pendidikan, dan target pembelajaran semester ini disosialisasikan dengan jelas sejak awal.', TRUE, 0, FALSE, FALSE, 1),
('G-U02', 'GTK', 'GTK_UMUM', 'Pembelajaran & Kurikulum', NULL, 'LIKERT_4', 'Pembagian jadwal mengajar dan beban jam pelajaran disusun secara proporsional serta efektif.', TRUE, 0, TRUE, FALSE, 2),
('G-U03', 'GTK', 'GTK_UMUM', 'Pembelajaran & Kurikulum', NULL, 'LIKERT_4', 'Sekolah memberi ruang dan dukungan bagi guru untuk berinovasi dalam metode pembelajaran maupun asesmen.', TRUE, 0, TRUE, FALSE, 3),
('G-U04', 'GTK', 'GTK_UMUM', 'Pembelajaran & Kurikulum', NULL, 'LIKERT_4', 'Pelaksanaan supervisi akademik berjalan konstruktif dan membantu saya meningkatkan kualitas mengajar.', TRUE, 0, TRUE, FALSE, 4),
('G-U05', 'GTK', 'GTK_UMUM', 'Pembelajaran & Kurikulum', NULL, 'LIKERT_4', 'Penanganan siswa bermasalah (kedisiplinan/akademik) didukung oleh koordinasi yang jelas antara guru mapel, wali kelas, BK, dan kesiswaan.', TRUE, 0, FALSE, FALSE, 5),

('G-U06', 'GTK', 'GTK_UMUM', 'Pelayanan & Sistem Administrasi', NULL, 'LIKERT_4', 'Alur administrasi sekolah (surat-menyurat, perizinan, pengajuan kegiatan) jelas dan tidak berbelit-belit.', TRUE, 0, FALSE, FALSE, 6),
('G-U07', 'GTK', 'GTK_UMUM', 'Pelayanan & Sistem Administrasi', NULL, 'LIKERT_4', 'Sistem digital sekolah (aplikasi rapor, absensi, CBT, atau sistem informasi) berfungsi stabil dan mempermudah pekerjaan saya.', TRUE, 0, FALSE, FALSE, 7),
('G-U08', 'GTK', 'GTK_UMUM', 'Pelayanan & Sistem Administrasi', NULL, 'LIKERT_4', 'Layanan bagian Tata Usaha dan operator sekolah responsif dalam membantu kebutuhan data/administrasi GTK.', TRUE, 0, FALSE, FALSE, 8),
('G-U09', 'GTK', 'GTK_UMUM', 'Pelayanan & Sistem Administrasi', NULL, 'LIKERT_4', 'Beban tugas administrasi dan pelaporan tidak sampai mengganggu fokus utama pelaksanaan tugas pokok saya.', TRUE, 0, FALSE, FALSE, 9),
('G-U10', 'GTK', 'GTK_UMUM', 'Pelayanan & Sistem Administrasi', NULL, 'LIKERT_4', 'Jadwal rapat, tenggat pengumpulan perangkat ajar, dan pengolahan nilai diinformasikan jauh hari sebelum batas waktu.', TRUE, 0, FALSE, FALSE, 10),

('G-U11', 'GTK', 'GTK_UMUM', 'Sarana & Prasarana Kerja', NULL, 'LIKERT_4', 'Ruang guru dan ruang kerja staf dalam kondisi nyaman, bersih, dan mendukung produktivitas.', TRUE, 0, FALSE, FALSE, 11),
('G-U12', 'GTK', 'GTK_UMUM', 'Sarana & Prasarana Kerja', NULL, 'LIKERT_4', 'Ketersediaan perangkat kerja utama (printer, proyektor, komputer, dan ATK) mencukupi kebutuhan operasional harian.', TRUE, 0, FALSE, FALSE, 12),
('G-U13', 'GTK', 'GTK_UMUM', 'Sarana & Prasarana Kerja', NULL, 'LIKERT_4', 'Jaringan internet/Wi-Fi di lingkungan sekolah stabil dan mendukung pelaksanaan tugas maupun pembelajaran digital.', TRUE, 0, FALSE, FALSE, 13),
('G-U14', 'GTK', 'GTK_UMUM', 'Sarana & Prasarana Kerja', NULL, 'LIKERT_4', 'Proses pengajuan perbaikan fasilitas atau pengadaan sarana belajar/kerja ditindaklanjuti dengan cepat.', TRUE, 0, FALSE, FALSE, 14),
('G-U15', 'GTK', 'GTK_UMUM', 'Sarana & Prasarana Kerja', NULL, 'LIKERT_4', 'Lingkungan fisik madrasah/sekolah (sanitasi, keamanan, parkir, ruang ibadah) terjaga dengan baik.', TRUE, 0, FALSE, FALSE, 15),

('G-U16', 'GTK', 'GTK_UMUM', 'Iklim & Budaya Kerja', NULL, 'LIKERT_4', 'Suasana kerja antar-GTK terasa harmonis, saling menghargai, dan jauh dari konflik yang tidak sehat.', TRUE, 0, FALSE, FALSE, 16),
('G-U17', 'GTK', 'GTK_UMUM', 'Iklim & Budaya Kerja', NULL, 'LIKERT_4', 'Koordinasi dan kolaborasi lintas unit (guru, TU, waka, BK, pembina ekskul) berjalan lancar saat menjalankan program sekolah.', TRUE, 0, FALSE, FALSE, 17),
('G-U18', 'GTK', 'GTK_UMUM', 'Iklim & Budaya Kerja', NULL, 'LIKERT_4', 'Setiap masukan, ide, atau keluhan kerja yang saya sampaikan didengarkan dan dihargai dalam forum rapat.', TRUE, 0, FALSE, FALSE, 18),
('G-U19', 'GTK', 'GTK_UMUM', 'Iklim & Budaya Kerja', NULL, 'LIKERT_4', 'Budaya saling mengingatkan dalam hal kedisiplinan dan tanggung jawab berjalan secara positif dan kekeluargaan.', TRUE, 0, FALSE, FALSE, 19),
('G-U20', 'GTK', 'GTK_UMUM', 'Iklim & Budaya Kerja', NULL, 'LIKERT_4', 'Saya merasa bangga, nyaman, dan termotivasi bekerja sebagai bagian dari keluarga besar satuan pendidikan ini.', TRUE, 0, FALSE, FALSE, 20),

('G-U21', 'GTK', 'GTK_UMUM', 'Manajemen & Kepemimpinan', NULL, 'LIKERT_4', 'Kepala madrasah/sekolah memberikan arahan visi, misi, dan target kerja semesteran secara jelas dan terukur.', TRUE, 0, FALSE, TRUE, 21),
('G-U22', 'GTK', 'GTK_UMUM', 'Manajemen & Kepemimpinan', NULL, 'LIKERT_4', 'Pembagian tugas pokok, tugas tambahan, dan kepanitiaan dilakukan secara adil serta sesuai kompetensi masing-masing GTK.', TRUE, 0, FALSE, TRUE, 22),
('G-U23', 'GTK', 'GTK_UMUM', 'Manajemen & Kepemimpinan', NULL, 'LIKERT_4', 'Pimpinan terbuka terhadap kritik/saran dan melibatkan GTK dalam pengambilan keputusan penting.', TRUE, 0, FALSE, TRUE, 23),
('G-U24', 'GTK', 'GTK_UMUM', 'Manajemen & Kepemimpinan', NULL, 'LIKERT_4', 'Manajemen sekolah transparan dalam menyampaikan informasi kebijakan penting dan dukungan operasional kegiatan.', TRUE, 0, FALSE, TRUE, 24),
('G-U25', 'GTK', 'GTK_UMUM', 'Manajemen & Kepemimpinan', NULL, 'LIKERT_4', 'Kepala madrasah/sekolah mendorong dan memfasilitasi pengembangan kompetensi GTK (pelatihan, MGMP/KKG, workshop) serta memberikan apresiasi atas kinerja baik.', TRUE, 0, FALSE, TRUE, 25),

-- ============================================================================
-- 6. RESPONDEN GTK - MODUL 2: PENILAIAN REKAN SEJAWAT GURU (5 LIKERT + 1 TEKS)
-- ============================================================================
('G-P01', 'GTK', 'GTK_SEJAWAT', 'Kedisiplinan & Tanggung Jawab', NULL, 'LIKERT_4', 'Rekan ini hadir tepat waktu dan menyelesaikan tugas pokok maupun tugas tambahannya dengan penuh tanggung jawab.', TRUE, 0, FALSE, FALSE, 1),
('G-P02', 'GTK', 'GTK_SEJAWAT', 'Kerja Sama Tim', NULL, 'LIKERT_4', 'Rekan ini mudah diajak bekerja sama, proaktif membantu tim, dan berkontribusi baik dalam kegiatan sekolah.', TRUE, 0, FALSE, FALSE, 2),
('G-P03', 'GTK', 'GTK_SEJAWAT', 'Komunikasi & Etika Profesi', NULL, 'LIKERT_4', 'Rekan ini berkomunikasi dengan sopan, menjaga etika kerja, serta terbuka menerima saran atau perbedaan pendapat.', TRUE, 0, FALSE, FALSE, 3),
('G-P04', 'GTK', 'GTK_SEJAWAT', 'Inisiatif & Solutif', NULL, 'LIKERT_4', 'Rekan ini menunjukkan inisiatif positif dan ikut mencari solusi ketika muncul kendala di sekolah.', TRUE, 0, FALSE, FALSE, 4),
('G-P05', 'GTK', 'GTK_SEJAWAT', 'Keteladanan & Integritas', NULL, 'LIKERT_4', 'Rekan ini menjaga nama baik madrasah/sekolah dan menjadi teladan sikap bagi siswa maupun rekan sejawat.', TRUE, 0, FALSE, FALSE, 5),
('G-P06', 'GTK', 'GTK_SEJAWAT', 'Apresiasi / Saran', NULL, 'TEXT', 'Satu hal baik yang patut diapresiasi atau saran singkat untuk rekan ini.', TRUE, 10, FALSE, FALSE, 6),

-- ============================================================================
-- 7. RESPONDEN GTK - MODUL 3: REFLEKSI DIRI & HARAPAN GTK (4 TEKS)
--    G-R03: exclude_for_headmaster = TRUE (Opsi A Kepala Lembaga)
-- ============================================================================
('G-R01', 'GTK', 'GTK_REFLEKSI', 'Pencapaian Diri', NULL, 'TEXT', 'Apa satu pencapaian atau kontribusi terbaik yang berhasil Anda lakukan dalam tugas mengajar/administrasi pada semester ini?', TRUE, 20, FALSE, FALSE, 1),
('G-R02', 'GTK', 'GTK_REFLEKSI', 'Evaluasi & Rencana Diri', NULL, 'TEXT', 'Apa kendala terbesar yang Anda hadapi dalam menjalankan tugas semester ini, dan satu hal konkret apa yang ingin Anda perbaiki dari diri Anda sendiri pada semester depan?', TRUE, 20, FALSE, FALSE, 2),
('G-R03', 'GTK', 'GTK_REFLEKSI', 'Harapan untuk Kepala Madrasah/Sekolah', NULL, 'TEXT', 'Apa masukan, dukungan, atau harapan spesifik Anda terhadap kepemimpinan dan kebijakan Kepala Madrasah/Sekolah ke depannya?', TRUE, 20, FALSE, TRUE, 3),
('G-R04', 'GTK', 'GTK_REFLEKSI', 'Harapan untuk Satuan Pendidikan', NULL, 'TEXT', 'Program, pembenahan fasilitas, sistem kerja, atau budaya positif apa yang paling Anda harapkan segera terwujud di satuan pendidikan ini?', TRUE, 20, FALSE, FALSE, 4),

-- ============================================================================
-- 8. RESPONDEN ORANG TUA - MODUL 1: EVALUASI LAYANAN & PERKEMBANGAN ANAK (16 BUTIR)
-- ============================================================================
('OT-U01', 'ORANG_TUA', 'ORTU_UMUM', 'Komunikasi & Transparansi', NULL, 'LIKERT_4', 'Sekolah menyampaikan informasi kegiatan, jadwal ujian, libur, dan agenda penting secara cepat dan jelas.', TRUE, 0, FALSE, FALSE, 1),
('OT-U02', 'ORANG_TUA', 'ORTU_UMUM', 'Komunikasi & Transparansi', NULL, 'LIKERT_4', 'Wali kelas responsif, ramah, dan mudah dihubungi ketika saya menanyakan perkembangan anak saya.', TRUE, 0, FALSE, FALSE, 2),
('OT-U03', 'ORANG_TUA', 'ORTU_UMUM', 'Komunikasi & Transparansi', NULL, 'LIKERT_4', 'Informasi terkait aturan sekolah, kehadiran siswa, serta ketentuan administrasi/keuangan (jika ada) disampaikan secara transparan.', TRUE, 0, FALSE, FALSE, 3),
('OT-U04', 'ORANG_TUA', 'ORTU_UMUM', 'Komunikasi & Transparansi', NULL, 'LIKERT_4', 'Sekolah membuka ruang komunikasi yang baik bagi orang tua untuk menyampaikan masukan atau keluhan.', TRUE, 0, FALSE, FALSE, 4),

('OT-U05', 'ORANG_TUA', 'ORTU_UMUM', 'Pelayanan Administrasi & TU', NULL, 'LIKERT_4', 'Pelayanan staf Tata Usaha dan petugas sekolah saat saya berkunjung atau mengurus administrasi berjalan ramah dan membantu.', TRUE, 0, FALSE, FALSE, 5),
('OT-U06', 'ORANG_TUA', 'ORTU_UMUM', 'Pelayanan Administrasi & TU', NULL, 'LIKERT_4', 'Proses pengambilan rapor, pengurusan surat keterangan, atau administrasi kesiswaan tertata rapi dan tidak membingungkan.', TRUE, 0, FALSE, FALSE, 6),
('OT-U07', 'ORANG_TUA', 'ORTU_UMUM', 'Pelayanan Administrasi & TU', NULL, 'LIKERT_4', 'Sistem informasi digital atau grup komunikasi resmi sekolah memudahkan saya memantau aktivitas sekolah.', TRUE, 0, FALSE, FALSE, 7),
('OT-U08', 'ORANG_TUA', 'ORTU_UMUM', 'Pelayanan Administrasi & TU', NULL, 'LIKERT_4', 'Keluhan atau pertanyaan yang pernah saya sampaikan kepada pihak sekolah ditanggapi dengan baik.', TRUE, 0, FALSE, FALSE, 8),

('OT-U09', 'ORANG_TUA', 'ORTU_UMUM', 'Perkembangan Akademik & Karakter', NULL, 'LIKERT_4', 'Selama semester ini, saya melihat peningkatan semangat belajar dan pemahaman pelajaran pada anak saya.', TRUE, 0, FALSE, FALSE, 9),
('OT-U10', 'ORANG_TUA', 'ORTU_UMUM', 'Perkembangan Akademik & Karakter', NULL, 'LIKERT_4', 'Beban tugas/pekerjaan rumah yang diberikan guru kepada anak saya terasa wajar dan terarah.', TRUE, 0, FALSE, FALSE, 10),
('OT-U11', 'ORANG_TUA', 'ORTU_UMUM', 'Perkembangan Akademik & Karakter', NULL, 'LIKERT_4', 'Saya melihat perkembangan positif pada akhlak, kedisiplinan, sopan santun, dan kebiasaan ibadah anak saya di rumah.', TRUE, 0, FALSE, FALSE, 11),
('OT-U12', 'ORANG_TUA', 'ORTU_UMUM', 'Perkembangan Akademik & Karakter', NULL, 'LIKERT_4', 'Kegiatan ekstrakurikuler dan pembiasaan sekolah membantu mengembangkan bakat serta kepercayaan diri anak saya.', TRUE, 0, FALSE, FALSE, 12),

('OT-U13', 'ORANG_TUA', 'ORTU_UMUM', 'Keamanan & Lingkungan Belajar', NULL, 'LIKERT_4', 'Saya merasa tenang dan yakin bahwa anak saya berada di lingkungan yang aman selama jam sekolah.', TRUE, 0, FALSE, FALSE, 13),
('OT-U14', 'ORANG_TUA', 'ORTU_UMUM', 'Keamanan & Lingkungan Belajar', NULL, 'LIKERT_4', 'Lingkungan madrasah/sekolah terlihat bersih, tertib, dan terawat setiap kali saya berkunjung.', TRUE, 0, FALSE, FALSE, 14),
('OT-U15', 'ORANG_TUA', 'ORTU_UMUM', 'Keamanan & Lingkungan Belajar', NULL, 'LIKERT_4', 'Pengawasan guru terhadap pergaulan dan kedisiplinan siswa di lingkungan sekolah berjalan dengan baik.', TRUE, 0, FALSE, FALSE, 15),

('OT-U16', 'ORANG_TUA', 'ORTU_UMUM', 'Kepuasan Umum', NULL, 'LIKERT_4', 'Secara keseluruhan, saya puas dengan layanan pendidikan di madrasah/sekolah ini dan bersedia merekomendasikannya kepada orang lain.', TRUE, 0, FALSE, FALSE, 16),

-- ============================================================================
-- 9. RESPONDEN ORANG TUA - MODUL 2: APRESIASI, MASUKAN & HARAPAN (3 TEKS)
-- ============================================================================
('OT-R01', 'ORANG_TUA', 'ORTU_REFLEKSI', 'Apresiasi', NULL, 'TEXT', 'Hal apa yang paling Bapak/Ibu sukai atau apresiasi dari madrasah/sekolah ini selama semester ini?', TRUE, 10, FALSE, FALSE, 1),
('OT-R02', 'ORANG_TUA', 'ORTU_REFLEKSI', 'Masukan Perbaikan', NULL, 'TEXT', 'Hal apa yang menurut Bapak/Ibu masih kurang dan perlu segera diperbaiki pada semester depan?', TRUE, 15, FALSE, FALSE, 2),
('OT-R03', 'ORANG_TUA', 'ORTU_REFLEKSI', 'Harapan', NULL, 'TEXT', 'Apa harapan Bapak/Ibu terhadap kemajuan madrasah/sekolah ini serta pembinaan anak-anak kita ke depannya?', TRUE, 10, FALSE, FALSE, 3)

ON CONFLICT (code) DO UPDATE SET
  respondent_group = EXCLUDED.respondent_group,
  module_code = EXCLUDED.module_code,
  dimension = EXCLUDED.dimension,
  sub_group = EXCLUDED.sub_group,
  question_type = EXCLUDED.question_type,
  prompt = EXCLUDED.prompt,
  is_required = EXCLUDED.is_required,
  min_chars = EXCLUDED.min_chars,
  guru_only = EXCLUDED.guru_only,
  exclude_for_headmaster = EXCLUDED.exclude_for_headmaster,
  sort_order = EXCLUDED.sort_order,
  is_active = TRUE;
