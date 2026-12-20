const crypto = require('crypto');
const { db, getSetting, setSetting } = require('./db');

const SUSUNKATA_WORDS = [
  // User-requested words (148 unique)
  { word: 'SPIDERMAN', cat: 'superhero', hint: 'Superhero manusia laba-laba dari Marvel' },
  { word: 'FAIZ', cat: 'nama', hint: 'Nama pemilik / pembuat SPIDERIZ BOT' },
  { word: 'SEAFOOD', cat: 'makanan', hint: 'Olahan hidangan laut seperti udang, kepiting, dan cumi' },
  { word: 'DIMSUM', cat: 'makanan', hint: 'Makanan kukus khas Tiongkok yang sering dicocol saus cabai' },
  { word: 'KEBAB', cat: 'makanan', hint: 'Makanan gulung tortilla berisi daging panggang dan sayuran' },
  { word: 'SUSHI', cat: 'makanan', hint: 'Nasi gulung khas Jepang dengan rumput laut dan ikan segar' },
  { word: 'DORAEMON', cat: 'karakter', hint: 'Robot kucing biru dari masa depan yang punya kantong ajaib' },
  { word: 'MANGGIS', cat: 'buah', hint: 'Buah berkulit ungu tua dengan daging putih manis dan bersegmen' },
  { word: 'PEPAYA', cat: 'buah', hint: 'Buah berwarna oranye berbiji hitam kecil yang bagus untuk pencernaan' },
  { word: 'DURIAN', cat: 'buah', hint: 'Raja buah berduri tajam dengan aroma sangat kuat' },
  { word: 'SEBLAK', cat: 'makanan', hint: 'Makanan pedas khas Bandung berbahan kerupuk basah dan kencur' },
  { word: 'PELANGI', cat: 'alam', hint: 'Lengkungan tujuh warna indah di langit setelah hujan' },
  { word: 'HANDUK', cat: 'benda', hint: 'Kain lembut untuk mengeringkan badan setelah mandi' },
  { word: 'MAHKOTA', cat: 'benda', hint: 'Hiasan kepala kebesaran yang dipakai raja atau ratu' },
  { word: 'SUPERHERO', cat: 'tokoh', hint: 'Pahlawan super pembela kebenaran dengan kekuatan luar biasa' },
  { word: 'SPIDERIZ', cat: 'bot', hint: 'Nama bot Telegram keren buatan Owner Faiz' },
  { word: 'TEMBOK', cat: 'benda', hint: 'Dinding bangunan kokoh dari batu bata atau semen' },
  { word: 'RUBIK', cat: 'mainan', hint: 'Kubus teka-teki warna-warni yang diputar agar tiap sisi seragam' },
  { word: 'LEMARI', cat: 'benda', hint: 'Perabot rumah bertutup untuk menyimpan baju atau barang' },
  { word: 'KIPAS', cat: 'benda', hint: 'Alat penghasil angin untuk menyejukkan ruangan' },
  { word: 'PINTU', cat: 'benda', hint: 'Akses keluar masuk ruangan yang bisa dibuka dan ditutup' },
  { word: 'SOFA', cat: 'benda', hint: 'Kursi panjang empuk di ruang tamu untuk bersantai' },
  { word: 'TELEVISI', cat: 'elektronik', hint: 'Alat elektronik layar lebar untuk menonton siaran dan film' },
  { word: 'SANDAL', cat: 'benda', hint: 'Alas kaki terbuka yang praktis dipakai sehari-hari' },
  { word: 'SEPATU', cat: 'benda', hint: 'Alas kaki tertutup yang biasa dipakai ke sekolah atau bekerja' },
  { word: 'TELEGRAM', cat: 'aplikasi', hint: 'Aplikasi chatting berikon pesawat kertas biru tempat bot ini aktif' },
  { word: 'INSTAGRAM', cat: 'aplikasi', hint: 'Media sosial populer untuk berbagi foto, reels, dan story' },
  { word: 'TIKTOK', cat: 'aplikasi', hint: 'Platform video pendek populer dengan FYP dan suara viral' },
  { word: 'INDONESIA', cat: 'negara', hint: 'Negara kepulauan tercinta berbendera Merah Putih' },
  { word: 'KARAWANG', cat: 'kota', hint: 'Kota industri dan lumbung padi di Jawa Barat' },
  { word: 'JAKARTA', cat: 'kota', hint: 'Kota metropolitan dengan ikon Monas' },
  { word: 'BANDUNG', cat: 'kota', hint: 'Kota Kembang di Jawa Barat yang terkenal sejuk dan kulinernya' },
  { word: 'KOREA', cat: 'negara', hint: 'Negeri asal K-Pop, drakor, kimchi, dan ginseng' },
  { word: 'JEPANG', cat: 'negara', hint: 'Negeri Sakura asal anime, sushi, dan Gunung Fuji' },
  { word: 'SWISS', cat: 'negara', hint: 'Negara di Eropa dengan Pegunungan Alpen, jam tangan, dan cokelat' },
  { word: 'GELANG', cat: 'aksesoris', hint: 'Perhiasan atau aksesoris yang melingkar di pergelangan tangan' },
  { word: 'BANTAL', cat: 'benda', hint: 'Alas kepala empuk di kasur saat tidur' },
  { word: 'SELIMUT', cat: 'benda', hint: 'Kain tebal penutup tubuh agar hangat saat tidur' },
  { word: 'PANDA', cat: 'hewan', hint: 'Beruang lucu hitam putih pemakan bambu dari Tiongkok' },
  { word: 'KOALA', cat: 'hewan', hint: 'Hewan berkantung abu-abu dari Australia yang suka tidur di pohon' },
  { word: 'JERAPAH', cat: 'hewan', hint: 'Hewan darat tertinggi dengan leher super panjang' },
  { word: 'ZEBRA', cat: 'hewan', hint: 'Hewan mirip kuda dengan motif garis belang hitam putih' },
  { word: 'KANGGURU', cat: 'hewan', hint: 'Hewan Australia berkantung yang berjalan dengan melompat' },
  { word: 'PENGUIN', cat: 'hewan', hint: 'Burung yang tidak bisa terbang tapi jago berenang di kutub es' },
  { word: 'BELALANG', cat: 'hewan', hint: 'Serangga pemakan daun yang pandai melompat tinggi' },
  { word: 'KELELAWAR', cat: 'hewan', hint: 'Mamalia bersayap yang aktif terbang pada malam hari' },
  { word: 'BUNGLON', cat: 'hewan', hint: 'Reptil yang bisa mengubah warna kulit untuk berkamuflase' },
  { word: 'BUAYA', cat: 'hewan', hint: 'Reptil besar bergigi tajam yang hidup di sungai dan rawa' },
  { word: 'KEPITING', cat: 'hewan', hint: 'Hewan laut bercangkang keras dengan dua capit dan berjalan menyamping' },
  { word: 'CUMI', cat: 'hewan', hint: 'Hewan laut bertentakel yang mengeluarkan tinta hitam' },
  { word: 'GURITA', cat: 'hewan', hint: 'Hewan laut cerdas dengan delapan lengan pengisap' },
  { word: 'ELANG', cat: 'hewan', hint: 'Burung pemangsa bermata tajam yang terbang tinggi di angkasa' },
  { word: 'MERPATI', cat: 'hewan', hint: 'Burung jinak simbol perdamaian yang dulu dipakai mengantar surat' },
  { word: 'HAMSTER', cat: 'hewan', hint: 'Hewan pengerat mungil lucu yang suka lari di roda putar' },
  { word: 'PERPUSTAKAAN', cat: 'tempat', hint: 'Tempat penuh rak buku untuk membaca dan meminjam buku' },
  { word: 'KEMERDEKAAN', cat: 'kata benda', hint: 'Kebebasan suatu bangsa dari penjajahan (17 Agustus)' },
  { word: 'PENDIDIKAN', cat: 'kata benda', hint: 'Proses belajar mengajar untuk mencerdaskan kehidupan' },
  { word: 'PERUSAHAAN', cat: 'tempat', hint: 'Organisasi atau badan usaha tempat banyak karyawan bekerja' },
  { word: 'MASYARAKAT', cat: 'kata benda', hint: 'Sekelompok manusia yang hidup bersama dalam suatu wilayah' },
  { word: 'KEBUDAYAAN', cat: 'kata benda', hint: 'Hasil cipta, rasa, tradisi, dan adat istiadat suatu daerah' },
  { word: 'TRANSPORTASI', cat: 'kata benda', hint: 'Sarana perpindahan orang atau barang dari satu tempat ke tempat lain' },
  { word: 'KOMUNIKASI', cat: 'kata benda', hint: 'Proses bertukar pesan atau berbicara antar manusia' },
  { word: 'INFORMASI', cat: 'kata benda', hint: 'Data, berita, atau keterangan yang berguna untuk diketahui' },
  { word: 'TEKNOLOGI', cat: 'kata benda', hint: 'Ilmu dan alat canggih seperti komputer dan internet' },
  { word: 'KEAMANAN', cat: 'kata benda', hint: 'Kondisi terjaga, terlindungi, dan bebas dari bahaya' },
  { word: 'KEBERSIHAN', cat: 'kata benda', hint: 'Keadaan bebas dari kotoran yang merupakan pangkal kesehatan' },
  { word: 'KEADILAN', cat: 'kata benda', hint: 'Sikap tidak berat sebelah dan menempatkan sesuatu pada tempatnya' },
  { word: 'KEMENANGAN', cat: 'kata benda', hint: 'Hasil menjadi juara setelah mengalahkan lawan atau tantangan' },
  { word: 'KEJUJURAN', cat: 'kata benda', hint: 'Sifat berkata apa adanya tanpa berbohong' },
  { word: 'HANDPHONE', cat: 'elektronik', hint: 'Gawai pintar di genggaman tangan untuk chat, telpon, dan main bot' },
  { word: 'EARPHONE', cat: 'elektronik', hint: 'Alat kecil yang dipasang di telinga untuk mendengarkan musik' },
  { word: 'KESEHATAN', cat: 'kata benda', hint: 'Kondisi tubuh bugar dan bebas dari penyakit' },
  { word: 'PESAWAT', cat: 'kendaraan', hint: 'Transportasi udara bersayap untuk terbang antar kota atau negara' },
  { word: 'KERETA', cat: 'kendaraan', hint: 'Transportasi darat panjang yang berjalan di atas rel besi' },
  { word: 'MOBIL', cat: 'kendaraan', hint: 'Kendaraan darat beroda empat bermesin' },
  { word: 'MOTOR', cat: 'kendaraan', hint: 'Kendaraan darat beroda dua bermesin yang lincah di jalanan' },
  { word: 'SEPEDA', cat: 'kendaraan', hint: 'Kendaraan beroda dua yang dijalankan dengan cara dikayuh' },
  { word: 'SEKOLAH', cat: 'tempat', hint: 'Tempat siswa menuntut ilmu dari guru setiap hari' },
  { word: 'KAMPUS', cat: 'tempat', hint: 'Lingkungan gedung tempat mahasiswa berkuliah' },
  { word: 'KULIAH', cat: 'aktivitas', hint: 'Jenjang pendidikan tinggi setelah lulus SMA/SMK' },
  { word: 'KERJA', cat: 'aktivitas', hint: 'Kegiatan mencari nafkah atau menyelesaikan tugas pekerjaan' },
  { word: 'DOKTER', cat: 'profesi', hint: 'Tenaga medis yang memeriksa dan mengobati orang sakit' },
  { word: 'POLISI', cat: 'profesi', hint: 'Aparat penegak hukum yang menjaga ketertiban dan lalu lintas' },
  { word: 'TENTARA', cat: 'profesi', hint: 'Prajurit berseragam loreng yang menjaga pertahanan negara' },
  { word: 'PETANI', cat: 'profesi', hint: 'Pekerja yang menanam padi dan sayuran di sawah atau kebun' },
  { word: 'CERMIN', cat: 'benda', hint: 'Kaca bening pemantul bayangan diri saat berdandan' },
  { word: 'SABUN', cat: 'benda', hint: 'Bahan pembersih tubuh atau tangan yang berbusa saat kena air' },
  { word: 'MATA', cat: 'anggota tubuh', hint: 'Indra penglihatan pada wajah manusia' },
  { word: 'HIDUNG', cat: 'anggota tubuh', hint: 'Indra penciuman dan saluran napas di tengah wajah' },
  { word: 'TELINGA', cat: 'anggota tubuh', hint: 'Indra pendengaran di kanan dan kiri kepala' },
  { word: 'MULUT', cat: 'anggota tubuh', hint: 'Bagian wajah untuk berbicara, makan, dan tersenyum' },
  { word: 'KAKI', cat: 'anggota tubuh', hint: 'Anggota tubuh bagian bawah untuk berjalan dan berlari' },
  { word: 'BERNAPAS', cat: 'aktivitas', hint: 'Menghirup oksigen dan menghembuskan karbon dioksida' },
  { word: 'BUKU', cat: 'benda', hint: 'Kumpulan kertas berisi bacaan atau catatan' },
  { word: 'MEJA', cat: 'benda', hint: 'Perabot datar berkaki empat tempat menaruh barang atau belajar' },
  { word: 'KURSI', cat: 'benda', hint: 'Perabot tempat duduk yang biasanya menemani meja' },
  { word: 'TOPI', cat: 'benda', hint: 'Penutup kepala pelindung dari panas matahari atau bergaya' },
  { word: 'LANGIT', cat: 'alam', hint: 'Hamparan biru luas di atas bumi tempat awan dan bintang' },
  { word: 'BUMI', cat: 'alam', hint: 'Planet ketiga dari matahari tempat kita semua tinggal' },
  { word: 'MATAHARI', cat: 'alam', hint: 'Bintang terang sumber cahaya dan panas di siang hari' },
  { word: 'BULAN', cat: 'alam', hint: 'Satelit alami bumi yang bersinar terang di malam hari' },
  { word: 'BINTANG', cat: 'alam', hint: 'Benda langit berkelip indah saat malam cerah' },
  { word: 'AWAN', cat: 'alam', hint: 'Gumpalan putih atau kelabu yang melayang di langit' },
  { word: 'HUJAN', cat: 'alam', hint: 'Titik-titik air yang turun membasahi bumi dari langit' },
  { word: 'LAUT', cat: 'alam', hint: 'Perairan asin luas berisi ikan, karang, dan ombak' },
  { word: 'PANTAI', cat: 'alam', hint: 'Kawasan berpasir di tepi laut tempat liburan menikmati ombak' },
  { word: 'GUNUNG', cat: 'alam', hint: 'Daratan tinggi menjulang yang sering didaki para pendaki' },
  { word: 'SUNGAI', cat: 'alam', hint: 'Aliran air tawar panjang dari hulu menuju muara laut' },
  { word: 'DANAU', cat: 'alam', hint: 'Cekungan luas berisi air tawar yang dikelilingi daratan' },
  { word: 'POHON', cat: 'alam', hint: 'Tumbuhan besar berbatang kayu kokoh dengan dahan dan daun' },
  { word: 'BUNGA', cat: 'alam', hint: 'Bagian tumbuhan berwarna cantik dan harum yang sering dijadikan hadiah' },
  { word: 'DAUN', cat: 'alam', hint: 'Bagian tumbuhan berwarna hijau tempat berfotosintesis' },
  { word: 'BUAH', cat: 'makanan', hint: 'Hasil tumbuhan berbiji yang segar dimakan, kaya vitamin' },
  { word: 'SAYUR', cat: 'makanan', hint: 'Bahan pangan hijau dan bergizi pendamping lauk makan' },
  { word: 'NASI', cat: 'makanan', hint: 'Makanan pokok orang Indonesia yang berasal dari beras' },
  { word: 'ROTI', cat: 'makanan', hint: 'Makanan panggang empuk dari tepung terigu untuk sarapan' },
  { word: 'SUSU', cat: 'minuman', hint: 'Minuman putih bergizi tinggi kalsium baik untuk tulang' },
  { word: 'KOPI', cat: 'minuman', hint: 'Minuman hitam pahit beraroma khas penahan ngantuk' },
  { word: 'GULA', cat: 'bahan', hint: 'Kristal putih pemanis alami untuk teh, kopi, dan kue' },
  { word: 'GARAM', cat: 'bahan', hint: 'Bumbu dapur putih pemberi rasa asin pada masakan' },
  { word: 'GYOZA', cat: 'makanan', hint: 'Pangsit panggang-kukus khas Jepang berisi daging dan sayuran' },
  { word: 'RAMEN', cat: 'makanan', hint: 'Mi kuah gurih khas Jepang dengan topping telur dan nori' },
  { word: 'CORNDOG', cat: 'makanan', hint: 'Sosis tusuk berlapis adonan jagung goreng renyah ala Korea' },
  { word: 'MOZZARELLA', cat: 'makanan', hint: 'Keju lembut yang meleleh dan mulur panjang saat dipanaskan' },
  { word: 'TOPPOKI', cat: 'makanan', hint: 'Kue beras kenyal khas Korea dimasak dengan saus pedas merah' },
  { word: 'ODENG', cat: 'makanan', hint: 'Kue ikan tusuk hangat khas jajanan jalanan Korea berkuah kaldu' },
  { word: 'KIMBAP', cat: 'makanan', hint: 'Nasi gulung rumput laut khas Korea berisi sayur dan daging' },
  { word: 'SAMYANG', cat: 'makanan', hint: 'Mi instan goreng super pedas populer asal Korea' },
  { word: 'GACOAN', cat: 'makanan', hint: 'Restoran mi pedas viral favorit anak muda dengan level cabai' },
  { word: 'MATCHA', cat: 'minuman', hint: 'Bubuk teh hijau khas Jepang untuk minuman latte dan dessert' },
  { word: 'AMERICANO', cat: 'minuman', hint: 'Minuman kopi espresso hitam yang dicampur air tanpa susu' },
  { word: 'CAPPUCINO', cat: 'minuman', hint: 'Minuman kopi klasik dengan susu panas dan busa lembut di atasnya' },
  { word: 'MILKSHAKE', cat: 'minuman', hint: 'Minuman kocok dingin berbahan susu dan es krim kental' },
  { word: 'SMOOTHIES', cat: 'minuman', hint: 'Minuman kental sehat dari buah segar yang diblender halus' },
  { word: 'YOGURT', cat: 'minuman', hint: 'Susu fermentasi berasa asam segar baik untuk pencernaan' },
  { word: 'YAKULT', cat: 'minuman', hint: 'Minuman probiotik botol kecil legendaris penyehat usus' },
  { word: 'BROWNIES', cat: 'makanan', hint: 'Kue cokelat panggang padat nan lembut yang manis legit' },
  { word: 'CROISSANT', cat: 'makanan', hint: 'Kue pastry renyah berlapis mentega berbentuk bulan sabit' },
  { word: 'CROFFLE', cat: 'makanan', hint: 'Adonan croissant yang dipanggang di cetakan waffle' },
  { word: 'DONAT', cat: 'makanan', hint: 'Kue goreng manis berbentuk cincin berlubang di tengahnya' },
  { word: 'PANCAKE', cat: 'makanan', hint: 'Kue dadar tebal lembut disiram sirup mapel atau madu' },
  { word: 'WAFFLE', cat: 'makanan', hint: 'Kue panggang renyah dengan motif kotak-kotak di permukaannya' },
  { word: 'PUDDING', cat: 'makanan', hint: 'Makanan penutup bertekstur lembut kenyal seperti agar-agar' },
  { word: 'YUPI', cat: 'makanan', hint: 'Permen jeli kenyal warna-warni kesukaan anak-anak' },
  { word: 'OREO', cat: 'makanan', hint: 'Biskuit hitam legendaris berisi krim manis yang diputar-jilat-celup' },
  { word: 'MAKARONI', cat: 'makanan', hint: 'Pasta pendek berbentuk pipa melengkung yang enak digoreng atau dipanggang' },
  { word: 'BEAUTIFULL', cat: 'kata sifat', hint: 'Kata bahasa Inggris yang berarti cantik atau indah' },
  { word: 'HANDSOME', cat: 'kata sifat', hint: 'Kata bahasa Inggris yang berarti tampan atau gagah' },
  // Kata tambahan bawaan agar semakin bervariasi
  { word: 'KOMPUTER', cat: 'elektronik', hint: 'Alat elektronik untuk mengetik, kerja, dan coding' },
  { word: 'SUPERMARKET', cat: 'tempat', hint: 'Toko serba ada besar tempat belanja kebutuhan harian' },
  { word: 'PROGRAMMER', cat: 'profesi', hint: 'Orang yang membuat kode aplikasi dan sistem bot' },
  { word: 'GITAR', cat: 'alat musik', hint: 'Alat musik petik bersenar enam' },
  { word: 'KUCING', cat: 'hewan', hint: 'Hewan peliharaan imut yang suka mengeong' },
  { word: 'NANAS', cat: 'buah', hint: 'Buah kuning manis asam bermahkota daun berduri' }
];

const GAME_QUESTIONS = {
  tebakhewan: [
    { q: 'Hewan apa yang bisa tidur sambil berdiri dan punya leher sangat panjang?', a: 'jerapah', hint: 'J _ _ _ _ _ H' },
    { q: 'Hewan laut cerdas yang punya 3 jantung dan darah berwarna biru?', a: 'gurita', hint: 'G _ _ _ _ A' },
    { q: 'Mamalia yang tidak bisa melompat dan punya belalai panjang?', a: 'gajah', hint: 'G _ _ _ H' },
    { q: 'Burung yang tidak bisa terbang tapi bisa berlari sangat cepat?', a: 'burung unta', hint: 'B _ _ _ _ G  U _ _ A' },
    { q: 'Hewan malam yang menggunakan ekolokasi untuk terbang dan mencari makan?', a: 'kelelawar', hint: 'K _ _ _ _ _ _ _ R' },
    { q: 'Hewan asli Indonesia yang merupakan kadal terbesar di dunia?', a: 'komodo', hint: 'K _ _ _ _ O' },
    { q: 'Hewan yang dikenal bisa mengubah warna kulitnya sesuai lingkungan?', a: 'bunglon', hint: 'B _ _ _ _ _ N' },
    { q: 'Hewan air yang bernapas dengan paru-paru dan sering melompat di laut?', a: 'lumba-lumba', hint: 'L _ _ _ A - L _ _ _ A' },
    { q: 'Hewan berkantung dari Australia yang berjalan dengan cara melompat?', a: 'kanguru', hint: 'K _ _ _ _ _ U' },
    { q: 'Serangga penghasil madu yang hidup berkoloni?', a: 'lebah', hint: 'L _ _ _ H' },
    { q: 'Mamalia terbesar di bumi yang hidup di samudra dan bernapas lewat lubang di atas kepala?', a: 'paus biru|paus', hint: 'P _ _ S' },
    { q: 'Hewan darat tercepat di dunia yang mampu berlari lebih dari 100 km/jam?', a: 'cheetah|citah', hint: 'C _ _ _ _ _ H' },
    { q: 'Burung nokturnal yang bisa memutar kepalanya hampir 270 derajat?', a: 'burung hantu', hint: 'B _ _ _ _ G  H _ _ _ U' },
    { q: 'Hewan hitam putih pemakan bambu yang berasal dari Tiongkok?', a: 'panda', hint: 'P _ _ _ A' },
    { q: 'Hewan pemakan semut yang punya lidah panjang lengket dan moncong runcing?', a: 'trenggiling', hint: 'T _ _ _ _ _ _ _ _ _ G' },
    { q: 'Hewan berkulit berduri yang menggulung diri saat merasa terancam?', a: 'landak', hint: 'L _ _ _ _ K' },
    { q: 'Burung khas Papua berbulu indah yang dijuluki burung surga?', a: 'cendrawasih', hint: 'C _ _ _ _ _ _ _ _ _ H' },
    { q: 'Hewan laut berkulit keras yang berjalan menyamping dengan dua capit?', a: 'kepiting', hint: 'K _ _ _ _ _ _ G' },
    { q: 'Hewan amfibi yang mengalami metamorfosis dari berudu menjadi dewasa?', a: 'katak|kodok', hint: 'K _ _ _ K' },
    { q: 'Hewan padang pasir yang mampu bertahan berhari-hari tanpa minum karena menyimpan cadangan lemak di punuk?', a: 'unta', hint: 'U _ _ A' },
    { q: 'Kucing besar berbulu belang oranye hitam yang merupakan predator puncak di hutan?', a: 'harimau', hint: 'H _ _ _ _ _ U' },
    { q: 'Hewan bertubuh sangat lambat yang menghabiskan sebagian besar hidupnya bergelantungan di pohon?', a: 'kungkang|sloth', hint: 'K _ _ _ _ _ _ G' }
  ],
  tebakkota: [
    { q: 'Kota di Indonesia yang dijuluki Kota Pahlawan?', a: 'surabaya', hint: 'S _ _ _ _ _ _ A' },
    { q: 'Kota di Jawa Barat yang dijuluki Paris van Java?', a: 'bandung', hint: 'B _ _ _ _ _ G' },
    { q: 'Kota di Jawa Tengah yang terkenal dengan lumpia dan Lawang Sewu?', a: 'semarang', hint: 'S _ _ _ _ _ _ G' },
    { q: 'Kota di Indonesia yang dijuluki Kota Gudeg?', a: 'yogyakarta', hint: 'Y _ _ _ _ _ _ _ _ A' },
    { q: 'Kota di Sumatera Barat yang terkenal dengan Jam Gadang?', a: 'bukittinggi', hint: 'B _ _ _ _ _ _ _ _ _ I' },
    { q: 'Kota di Jawa Timur yang dijuluki Kota Apel?', a: 'malang', hint: 'M _ _ _ _ G' },
    { q: 'Kota di Kalimantan Barat yang dilalui garis Khatulistiwa?', a: 'pontianak', hint: 'P _ _ _ _ _ _ _ K' },
    { q: 'Kota di Sumatera Selatan yang terkenal dengan Jembatan Ampera dan pempek?', a: 'palembang', hint: 'P _ _ _ _ _ _ _ G' },
    { q: 'Kota di Sulawesi Selatan yang terkenal dengan Pantai Losari?', a: 'makassar', hint: 'M _ _ _ _ _ _ R' },
    { q: 'Kota di Jawa Barat yang dijuluki Kota Hujan?', a: 'bogor', hint: 'B _ _ _ R' },
    { q: 'Kota di Jawa Tengah yang dijuluki Kota Batik dan tempat kelahiran batik pesisir?', a: 'pekalongan', hint: 'P _ _ _ _ _ _ _ _ N' },
    { q: 'Kota di Jawa Barat yang dijuluki Kota Udang dan Wali?', a: 'cirebon', hint: 'C _ _ _ _ _ N' },
    { q: 'Kota di Jawa Barat yang terkenal sebagai kawasan industri sekaligus lumbung padi?', a: 'karawang', hint: 'K _ _ _ _ _ _ G' },
    { q: 'Kota di Sumatera Utara yang terkenal dengan Bika Ambon dan Istana Maimun?', a: 'medan', hint: 'M _ _ _ N' },
    { q: 'Kota di Kalimantan Selatan yang terkenal dengan Pasar Terapung?', a: 'banjarmasin', hint: 'B _ _ _ _ _ _ _ _ _ N' },
    { q: 'Kota di Jawa Tengah yang terkenal dengan Keraton Kasunanan dan serabi Notosuman?', a: 'solo|surakarta', hint: 'S _ _ O / S _ _ _ _ _ _ _ A' },
    { q: 'Ibu kota Provinsi Bali yang menjadi pusat pemerintahan Pulau Dewata?', a: 'denpasar', hint: 'D _ _ _ _ _ _ R' },
    { q: 'Kota di Jawa Timur yang terkenal dengan wisata Gunung Bromo dan pantai selatan?', a: 'probolinggo', hint: 'P _ _ _ _ _ _ _ _ _ O' },
    { q: 'Kota di Sumatera Barat yang terkenal dengan nasi padang dan Pantai Air Manis?', a: 'padang', hint: 'P _ _ _ _ G' },
    { q: 'Kota di ujung barat Pulau Sumatera dengan Masjid Raya Baiturrahman?', a: 'banda aceh', hint: 'B _ _ _ A  A _ _ H' }
  ],
  tebakbendera: [
    { q: '🇯🇵 Bendera negara mana ini? (Matahari Terbit)', a: 'jepang', hint: 'J _ _ _ _ G' },
    { q: '🇰🇷 Bendera negara mana ini? (Negeri Ginseng)', a: 'korea selatan', hint: 'K _ _ _ A  S _ _ _ _ _ N' },
    { q: '🇧🇷 Bendera negara mana ini? (Negeri Samba)', a: 'brasil', hint: 'B _ _ _ _ L' },
    { q: '🇬🇧 Bendera negara mana ini? (Union Jack)', a: 'inggris', hint: 'I _ _ _ _ _ S' },
    { q: '🇩🇪 Bendera negara mana ini? (Hitam Merah Kuning)', a: 'jerman', hint: 'J _ _ _ _ N' },
    { q: '🇫🇷 Bendera negara mana ini? (Menara Eiffel)', a: 'prancis', hint: 'P _ _ _ _ _ S' },
    { q: '🇹🇷 Bendera negara mana ini? (Bulan Sabit dan Bintang putih di dasar merah)', a: 'turki', hint: 'T _ _ _ I' },
    { q: '🇸🇦 Bendera negara mana ini? (Hijau dengan tulisan syahadat dan pedang)', a: 'arab saudi', hint: 'A _ _ B  S _ _ _ I' },
    { q: '🇨🇦 Bendera negara mana ini? (Daun Maple merah)', a: 'kanada', hint: 'K _ _ _ _ A' },
    { q: '🇦🇺 Bendera negara mana ini? (Negeri Kanguru)', a: 'australia', hint: 'A _ _ _ _ _ _ _ A' },
    { q: '🇮🇩 Bendera negara mana ini? (Merah Putih kebanggaan kita)', a: 'indonesia', hint: 'I _ _ _ _ _ _ _ A' },
    { q: '🇸🇬 Bendera negara mana ini? (Merah putih dengan bulan sabit dan lima bintang)', a: 'singapura', hint: 'S _ _ _ _ _ _ _ A' },
    { q: '🇲🇾 Bendera negara mana ini? (Jalur Gemilang biru bintang 14)', a: 'malaysia', hint: 'M _ _ _ _ _ _ A' },
    { q: '🇮🇹 Bendera negara mana ini? (Hijau Putih Merah asal Pizza)', a: 'italia', hint: 'I _ _ _ _ A' },
    { q: '🇨🇭 Bendera negara mana ini? (Persegi merah dengan tanda tambah putih di tengah)', a: 'swiss', hint: 'S _ _ _ S' },
    { q: '🇦🇷 Bendera negara mana ini? (Biru muda putih dengan matahari di tengah, negara Messi)', a: 'argentina', hint: 'A _ _ _ _ _ _ _ A' },
    { q: '🇵🇹 Bendera negara mana ini? (Hijau merah dengan lambang perisai, negara Cristiano Ronaldo)', a: 'portugal', hint: 'P _ _ _ _ _ _ L' },
    { q: '🇺🇸 Bendera negara mana ini? (50 bintang dan 13 garis merah putih)', a: 'amerika serikat|amerika', hint: 'A _ _ _ _ _ A  S _ _ _ _ _ T' },
    { q: '🇮🇳 Bendera negara mana ini? (Oranye Putih Hijau dengan roda biru Ashoka Chakra)', a: 'india', hint: 'I _ _ _ A' },
    { q: '🇵🇸 Bendera negara mana ini? (Segitiga merah dengan garis hitam putih hijau)', a: 'palestina', hint: 'P _ _ _ _ _ _ _ A' }
  ],
  caklontong: [
    { q: 'Matahari tenggelam di sebelah...?', a: 'gawat', hint: 'Kalau tenggelam beneran kan _____!' },
    { q: 'Orang yang biasanya memotong rambut orang lain tapi tidak botak disebut...?', a: 'tukang cukur', hint: 'T _ _ _ _ G  C _ _ _ R' },
    { q: 'Nasi apa yang paling enak dimakan pas lapar?', a: 'nasi goreng', hint: 'N _ _ I  G _ _ _ _ G' },
    { q: 'Di mana letak pulau Bali?', a: 'di peta', hint: 'D _  P _ _ A' },
    { q: 'Bulan apa yang punya 28 hari?', a: 'semua bulan', hint: 'Semua bulan juga punya minimal 28 hari!' },
    { q: 'Kenapa ayam kalau berkokok matanya merem?', a: 'sudah hafal', hint: 'S _ _ _ H  H _ _ _ L liriknya' },
    { q: 'Ada berapa huruf di dalam kata "abjad"?', a: '5', hint: 'Hitung A-B-J-A-D!' },
    { q: 'Binatang apa yang paling banyak di kebun binatang?', a: 'semut', hint: 'Kecil-kecil bergerombol di tanah!' },
    { q: 'Pintu apa yang kalau didorong sepuluh orang tetap nggak kebuka?', a: 'pintu yang ada tulisan tarik', hint: 'Ada tulisannya!' },
    { q: 'Kera apa yang sering diinjak-injak orang?', a: 'keramik', hint: 'Lantai di rumah!' },
    { q: 'Sapi, sapi apa yang larinya cepet banget di jalan raya?', a: 'sapida motor', hint: 'Plesetan sepeda motor!' },
    { q: 'Kota apa yang rasanya pahit kalau digigit?', a: 'kotawaringin|brotowali', hint: 'Bercanda! Coba tebak: K _ _ A _ _ _ _ _ _ N / B _ _ _ _ _ _ I' },
    { q: 'Gajah kalau naik motor kelihatan apanya?', a: 'bohongnya', hint: 'Mana ada gajah naik motor!' },
    { q: 'Rambut putih namanya uban, rambut merah namanya pirang, kalau rambut hijau namanya?', a: 'rambutan belum matang', hint: 'Buah yang masih muda!' },
    { q: 'Kenapa ban sepeda bentuknya bulat?', a: 'kalau kotak gak jalan', hint: 'K _ _ _ U  K _ _ _ K  G _ K  J _ _ _ N' },
    { q: 'Bebek goreng enaknya dimakan sebelah mana?', a: 'di warung|di piring', hint: 'Tempat makannya bukan bagian bebeknya!' },
    { q: 'Ikan apa yang matanya paling banyak?', a: 'ikan teri sekilo', hint: 'Karena jumlahnya ratusan!' },
    { q: 'Benda apa yang kalau dipotong malah semakin tinggi?', a: 'celana', hint: 'Dipendekin potongannya malah naik ke atas lutut!' },
    { q: 'Kenapa air laut rasanya asin?', a: 'karena ikannya keringetan', hint: 'Jawaban khas Cak Lontong soal ikan!' },
    { q: 'Huruf apa yang paling kedinginan di kulkas?', a: 'huruf b', hint: 'Soalnya berada di tengah-tengah AC (A - B - C)!' }
  ],
  kuisrandom: [
    { q: 'Siapakah penemu bola lampu pijar yang paling terkenal?', a: 'thomas alva edison', hint: 'T _ _ _ _ S  E _ _ _ _ N' },
    { q: 'Planet terbesar di tata surya kita adalah?', a: 'jupiter', hint: 'J _ _ _ _ _ R' },
    { q: 'Lagu kebangsaan Indonesia berjudul?', a: 'indonesia raya', hint: 'I _ _ _ _ _ _ _ A  R _ _ A' },
    { q: 'Unsur kimia dengan simbol O adalah?', a: 'oksigen', hint: 'O _ _ _ _ _ N' },
    { q: 'Samudra terbesar di dunia adalah?', a: 'samudra pasifik', hint: 'P _ _ _ _ _ K' },
    { q: 'Alat musik tradisional Jawa Barat yang terbuat dari bambu dan digoyangkan?', a: 'angklung', hint: 'A _ _ _ _ _ _ G' },
    { q: 'Ibu kota negara Jepang adalah?', a: 'tokyo', hint: 'T _ _ _ O' },
    { q: 'Gunung tertinggi di dunia yang terletak di Pegunungan Himalaya adalah?', a: 'everest|gunung everest', hint: 'E _ _ _ _ _ T' },
    { q: 'Benua terluas di permukaan bumi adalah benua?', a: 'asia', hint: 'A _ _ A' },
    { q: 'Bahasa pemrograman yang logonya bergambar ular adalah?', a: 'python', hint: 'P _ _ _ _ N' },
    { q: 'Logam yang berbentuk cair pada suhu ruangan dan dipakai di termometer lama adalah?', a: 'raksa|merkuri', hint: 'R _ _ _ A' },
    { q: 'Bapak Pendidikan Nasional Indonesia yang terkenal dengan semboyan Tut Wuri Handayani adalah?', a: 'ki hajar dewantara', hint: 'K _  H _ _ _ R  D _ _ _ _ _ _ _ A' },
    { q: 'Planet yang dijuluki Planet Merah di tata surya kita adalah?', a: 'mars', hint: 'M _ _ S' },
    { q: 'Senjata tradisional khas Jawa yang berbentuk bilah berkelok-kelok disebut?', a: 'keris', hint: 'K _ _ _ S' },
    { q: 'Organ tubuh manusia yang berfungsi memompa darah ke seluruh tubuh adalah?', a: 'jantung', hint: 'J _ _ _ _ _ G' },
    { q: 'Satuan hitung untuk daya listrik adalah?', a: 'watt', hint: 'W _ _ T' },
    { q: 'Sungai terpanjang di Pulau Kalimantan adalah Sungai?', a: 'kapuas', hint: 'K _ _ _ _ S' },
    { q: 'Vitamin yang banyak terdapat pada jeruk dan berfungsi menjaga daya tahan tubuh adalah vitamin?', a: 'c|vitamin c', hint: 'Huruf ke-3 alfabet' },
    { q: 'Mata uang resmi negara Jepang adalah?', a: 'yen', hint: 'Y _ N' },
    { q: 'Candi Buddha terbesar di Indonesia dan dunia yang berada di Magelang adalah?', a: 'borobudur|candi borobudur', hint: 'B _ _ _ _ _ _ _ R' }
  ],
  kuisislami: [
    { q: 'Berapa jumlah rakaat sholat wajib dalam sehari semalam?', a: '17', hint: '2 + 4 + 4 + 3 + 4' },
    { q: 'Surat pertama dalam Al-Quran adalah?', a: 'al fatihah', hint: 'A _  F _ _ _ _ _ H' },
    { q: 'Nabi terakhir yang diutus Allah SWT adalah Nabi?', a: 'muhammad', hint: 'M _ _ _ _ _ _ D' },
    { q: 'Bulan di mana umat Islam wajib berpuasa adalah bulan?', a: 'ramadhan', hint: 'R _ _ _ _ _ _ N' },
    { q: 'Malaikat yang bertugas menyampaikan wahyu adalah?', a: 'jibril', hint: 'J _ _ _ _ L' },
    { q: 'Kota suci tempat Ka\'bah berada adalah?', a: 'mekah', hint: 'M _ _ _ H' },
    { q: 'Rukun Islam yang pertama adalah mengucapkan?', a: 'syahadat', hint: 'S _ _ _ _ _ _ T' },
    { q: 'Hari raya umat Islam setelah bulan Ramadhan adalah?', a: 'idul fitri', hint: 'I _ _ L  F _ _ _ I' },
    { q: 'Jumlah rukun iman dalam agama Islam ada berapa?', a: '6|enam', hint: 'Antara 5 dan 7' },
    { q: 'Kitab suci yang diturunkan Allah SWT kepada Nabi Musa AS adalah?', a: 'taurat', hint: 'T _ _ _ _ T' },
    { q: 'Kitab suci yang diturunkan kepada Nabi Daud AS adalah?', a: 'zabur', hint: 'Z _ _ _ R' },
    { q: 'Sholat sunnah yang dikerjakan pada malam hari di bulan Ramadhan disebut?', a: 'tarawih', hint: 'T _ _ _ _ _ H' },
    { q: 'Malam yang lebih baik dari seribu bulan di sepuluh hari terakhir Ramadhan disebut?', a: 'lailatul qadar', hint: 'L _ _ _ _ _ _ L  Q _ _ _ R' },
    { q: 'Nabi yang diberi mukjizat mampu membelah Laut Merah dengan tongkatnya adalah Nabi?', a: 'musa', hint: 'M _ _ A' },
    { q: 'Nabi yang pernah ditelan ikan paus besar dan berdoa dalam perutnya adalah Nabi?', a: 'yunus', hint: 'Y _ _ _ S' },
    { q: 'Ibadah yang wajib ditunaikan bagi yang mampu ke Tanah Suci pada bulan Dzulhijjah adalah?', a: 'haji', hint: 'H _ _ I' },
    { q: 'Zakat yang wajib dikeluarkan menjelang Hari Raya Idul Fitri disebut?', a: 'zakat fitrah', hint: 'Z _ _ _ T  F _ _ _ _ H' },
    { q: 'Malaikat yang bertugas meniup sangkakala pada hari kiamat adalah?', a: 'israfil', hint: 'I _ _ _ _ _ L' },
    { q: 'Surat terpanjang dalam Al-Quran dengan 286 ayat adalah?', a: 'al baqarah', hint: 'A _  B _ _ _ _ _ H' },
    { q: 'Hari raya kurban yang diperingati setiap 10 Dzulhijjah adalah?', a: 'idul adha', hint: 'I _ _ L  A _ _ A' }
  ],
  family100: [
    { q: 'Sebutkan benda yang sering tertinggal di kamar mandi! (jawab 1 jawaban populer)', a: 'sabun|handuk|sikat gigi|shampoo|sampo|hp|kacamata', hint: 'Dipakai mandi / dilap badan' },
    { q: 'Apa yang biasanya dilakukan orang saat mati lampu?', a: 'nyalain lilin|lilin|main hp|hp|tidur|keluar rumah|nyalain senter|senter', hint: 'Cari penerangan / rebahan' },
    { q: 'Makanan apa yang paling sering dibeli anak kos di tanggal tua?', a: 'mie instan|indomie|mie|telur|nasi goreng|gorengan|warteg|promag', hint: 'Murah meriah dan cepat saji' },
    { q: 'Sebutkan hewan yang sering masuk ke dalam rumah!', a: 'cicak|semut|nyamuk|kecoa|tikus|kucing|lalat', hint: 'Nempel di dinding atau beterbangan' },
    { q: 'Apa alasan klasik orang Indonesia saat datang terlambat?', a: 'macet|ban bocor|ketiduran|hujan|banjir|lupa', hint: 'Kondisi di jalan atau baru bangun' },
    { q: 'Sebutkan benda yang selalu dibawa di dalam tas!', a: 'hp|dompet|kunci|charger|powerbank|tisu|parfum|uang', hint: 'Barang wajib sehari-hari' },
    { q: 'Minuman apa yang paling sering dipesan di kafe atau kedai kopi?', a: 'es kopi|kopi|matcha|coklat|teh|thai tea|americano|latte|boba', hint: 'Berkafein atau manis segar' },
    { q: 'Apa yang langsung dilakukan seseorang begitu bangun tidur di pagi hari?', a: 'cek hp|main hp|minum air|cuci muka|mandi|matikan alarm|lihat jam', hint: 'Biasanya pegang layar atau ke kamar mandi' },
    { q: 'Sebutkan jajanan kaki lima paling populer di Indonesia!', a: 'bakso|siomay|batagor|cilok|martabak|seblak|gorengan|sate|nasgor', hint: 'Gurih, berkuah, atau digoreng' },
    { q: 'Apa yang paling bikin orang kesal saat lagi main game online?', a: 'lag|sinyal jelek|afk|kalah|lose streak|baterai habis|mati lampu|cheater', hint: 'Gangguan jaringan atau tim' },
    { q: 'Sebutkan barang yang sering dipinjam teman tapi susah balik!', a: 'pulpen|korek|charger|uang|duit|jaket|helm|payung', hint: 'Alat tulis, api, atau kabel' },
    { q: 'Buah apa yang sering dijadikan jus di warung makan?', a: 'alpukat|mangga|jeruk|jambu|melon|semangka|apel|stroberi', hint: 'Manis segar berwarna hijau, oranye, atau merah' },
    { q: 'Sebutkan hal yang bikin orang betah nongkrong di warkop atau kafe!', a: 'wifi|kopi|teman|ngobrol|makanan|murah|musik|colokan', hint: 'Koneksi gratis atau suasana' },
    { q: 'Kegiatan apa yang sering dilakukan saat akhir pekan atau hari Minggu?', a: 'tidur|rebahan|jalan-jalan|olahraga|nonton|nonton film|bersih-bersih|belanja', hint: 'Istirahat di rumah atau keluar rumah' },
    { q: 'Sebutkan rasa es krim yang paling digemari banyak orang!', a: 'coklat|cokelat|vanila|vanilla|stroberi|strawberry|matcha|durian|oreo', hint: 'Manis klasik favorit semua umur' }
  ],
  susunkata: [], // Generated dynamically from SUSUNKATA_WORDS in generateDynamicGame
  akinator: [
    { q: 'Aku seorang bajak laut bertopi jerami dari anime populer yang tubuhnya bisa melar seperti karet. Siapakah aku?', a: 'luffy|monkey d luffy', hint: 'One Piece' },
    { q: 'Aku superhero laba-laba dari Marvel yang tinggal di New York, nama asliku Peter Parker. Siapakah aku?', a: 'spiderman|spider-man', hint: 'Bisa menembakkan jaring' },
    { q: 'Aku proklamator dan Presiden pertama Republik Indonesia. Siapakah aku?', a: 'soekarno|ir soekarno|bung karno', hint: 'Bapak Proklamator' },
    { q: 'Aku robot kucing biru dari abad ke-22 yang punya kantong ajaib di perutku. Siapakah aku?', a: 'doraemon', hint: 'Takut sama tikus, suka dorayaki' },
    { q: 'Aku ninja berambut kuning dari Konoha yang bercita-cita menjadi Hokage. Siapakah aku?', a: 'naruto|naruto uzumaki', hint: 'Jurus Rasengan & Kagebunshin' },
    { q: 'Aku detektif SMA cerdas yang tubuhku mengecil menjadi anak SD akibat racun organisasi hitam. Siapakah aku?', a: 'conan|detektif conan|shinichi kudo', hint: 'Dasinya pengubah suara' },
    { q: 'Aku jenius kaya raya dari Marvel yang bertarung memakai baju zirah besi berteknologi tinggi merah emas. Siapakah aku?', a: 'iron man|tony stark|ironman', hint: 'I am ...' },
    { q: 'Aku superhero DC tanpa kekuatan super dari Kota Gotham yang berkostum kelelawar hitam. Siapakah aku?', a: 'batman|bruce wayne', hint: 'Dark Knight' },
    { q: 'Aku bangsawan alien dari Planet Saiya yang suka makan banyak dan bisa berubah rambut pirang Super Saiyan. Siapakah aku?', a: 'goku|son goku', hint: 'Dragon Ball / Kamehameha' },
    { q: 'Aku karakter game tukang ledeng berkumis tebal bertopi merah yang sering menyelamatkan Putri Peach. Siapakah aku?', a: 'mario|super mario', hint: 'Makan jamur biar membesar' },
    { q: 'Aku monster listrik kuning menggemaskan bertelinga runcing yang jadi maskot franchise Pokémon. Siapakah aku?', a: 'pikachu', hint: 'Pika... Pika...!' },
    { q: 'Aku tokoh pewayangan Indonesia bertubuh besar berotot kawat tulang besi dan bisa terbang. Siapakah aku?', a: 'gatotkaca', hint: 'Bintang di dada, bisa terbang tanpa sayap' },
    { q: 'Aku ilmuwan berambut putih acak-acakan penemu teori relativitas E=mc². Siapakah aku?', a: 'einstein|albert einstein', hint: 'Fisikawan jenius abad ke-20' },
    { q: 'Aku pembawa pesan cinta sekaligus pahlawan keadilan berambut cepak botak yang bisa mengalahkan musuh dalam satu pukulan. Siapakah aku?', a: 'saitama', hint: 'One Punch Man' },
    { q: 'Aku dewa petir dari Asgard di Marvel yang memegang palu sakti Mjolnir. Siapakah aku?', a: 'thor', hint: 'Anak Odin' },
    { q: 'Aku pesepakbola bintang Argentina pemilik rekor Ballon d\'Or terbanyak yang menjuarai Piala Dunia 2022. Siapakah aku?', a: 'messi|lionel messi', hint: 'La Pulga / nomor 10' },
    { q: 'Aku presiden ke-3 Indonesia yang jenius merancang pesawat terbang dan dijuluki Bapak Teknologi Indonesia. Siapakah aku?', a: 'habibie|bj habibie', hint: 'Pesawat N250' },
    { q: 'Aku tokoh animasi anak laki-laki kembar berkepala plontos dari Malaysia yang tinggal bersama Kak Ros dan Opah. Siapakah aku?', a: 'upin ipin|upin|ipin', hint: 'Betul, betul, betul!' },
    { q: 'Aku penyihir muda berkacamata bulat dengan bekas luka petir di dahi dari sekolah sihir Hogwarts. Siapakah aku?', a: 'harry potter', hint: 'Musuhnya Voldemort' },
    { q: 'Aku tokoh kartun spons kuning berbentuk kotak yang tinggal di buah nanas di dasar laut Bikini Bottom. Siapakah aku?', a: 'spongebob|spongebob squarepants', hint: 'Kerja di Krusty Krab' }
  ],
  mejikuhibiniu: [
    { q: 'Sebutkan urutan 7 warna pelangi yang disingkat MEJIKUHIBINIU! Apa warna huruf "U" di akhir?', a: 'ungu', hint: 'Setelah nila' },
    { q: 'Jika warna Merah dicampur dengan warna Kuning, akan menghasilkan warna apa?', a: 'oranye|jingga|oren', hint: 'Warna buah jeruk' },
    { q: 'Jika warna Biru dicampur dengan warna Kuning, akan menghasilkan warna apa?', a: 'hijau', hint: 'Warna daun' },
    { q: 'Warna apa yang huruf pertamanya "J" dalam singkatan MEJIKUHIBINIU?', a: 'jingga', hint: 'Merah, ..., Kuning' },
    { q: 'Jika warna Merah dicampur dengan warna Biru, akan menghasilkan warna apa?', a: 'ungu', hint: 'Warna terong' },
    { q: 'Warna apa yang diwakili huruf "NI" sebelum "U" dalam MEJIKUHIBINIU?', a: 'nila', hint: 'Biru tua keunguan' },
    { q: 'Jika warna Hitam dan Putih dicampur rata, menghasilkan warna apa?', a: 'abu-abu|abu abu|abu', hint: 'Warna awan mendung' },
    { q: 'Jika warna Merah dicampur dengan warna Putih, menghasilkan warna apa?', a: 'merah muda|pink', hint: 'Warna bunga mawar lembut' },
    { q: 'Apa warna ketiga dalam urutan pelangi MEJIKUHIBINIU?', a: 'kuning', hint: 'Warna matahari / pisang matang' },
    { q: 'Warna apa yang berada tepat di tengah (urutan ke-4) dalam 7 warna pelangi MEJIKUHIBINIU?', a: 'hijau', hint: 'Antara Kuning dan Biru' },
    { q: 'Lampu lalu lintas terdiri dari 3 warna: Merah, Kuning, dan...?', a: 'hijau', hint: 'Artinya jalan terus' },
    { q: 'Warna apa yang melambangkan keberanian pada bendera negara Indonesia?', a: 'merah', hint: 'Bagian atas bendera Indonesia' },
    { q: 'Warna apa yang identik dengan minuman teh hijau khas Jepang (Matcha)?', a: 'hijau', hint: 'Sama seperti warna daun segar' },
    { q: 'Jika semua warna cahaya pelangi digabungkan menjadi satu, cahaya apa yang terbentuk?', a: 'putih', hint: 'Kebalikan dari hitam' },
    { q: 'Warna langit cerah di siang hari tanpa awan mendung biasanya berwarna?', a: 'biru', hint: 'Urutan ke-5 MEJIKUHIBINIU' },
    { q: 'Warna emas, matahari, dan buah lemon matang berada dalam kelompok warna apa?', a: 'kuning', hint: 'KU dalam MEJIKUHIBINIU' },
    { q: 'Warna buah jeruk dan wortel termasuk dalam warna ke-2 pelangi yaitu?', a: 'jingga|oranye|oren', hint: 'JI dalam MEJIKUHIBINIU' },
    { q: 'Benda angkasa yang menyerap seluruh cahaya dan tidak memantulkan warna disebut berwarna?', a: 'hitam', hint: 'Warna malam gelap gulita' }
  ],
  tebakkpop: [
    { q: 'Boy group Korea beranggotakan 7 orang dengan lagu hits "Dynamite" dan "Butter"?', a: 'bts', hint: 'Army' },
    { q: 'Girl group beranggotakan Jisoo, Jennie, Rosé, dan Lisa?', a: 'blackpink', hint: 'Blink' },
    { q: 'Girl group dengan lagu hits "Super Shy" dan "Hype Boy"?', a: 'newjeans', hint: 'NJ' },
    { q: 'Boy group dengan member 13 orang dan lagu hits "Very Nice" serta "Super"?', a: 'seventeen', hint: 'Carat' },
    { q: 'Girl group besutan SM Entertainment dengan konsep metaverse dan lagu "Next Level"?', a: 'aespa', hint: 'Karina, Winter, Giselle, Ningning' },
    { q: 'Girl group beranggotakan 9 orang besutan JYP dengan lagu hits "TT", "Fancy", dan "What Is Love"?', a: 'twice', hint: 'Once' },
    { q: 'Boy group beranggotakan 8 orang dengan lagu "God\'s Menu", "Maniac", dan "LALALALA"?', a: 'stray kids', hint: 'Stay' },
    { q: 'Girl group beranggotakan Wonyoung, Yujin, Rei, Liz, Leeseo, dan Gaeul dengan hits "Love Dive"?', a: 'ive', hint: 'Dive' },
    { q: 'Boy group SM Entertainment dengan berbagai unit seperti 127, Dream, dan WayV?', a: 'nct', hint: 'NCTzen' },
    { q: 'Boy group dengan lagu ikonik "Growl", "Love Shot", dan "Ko Ko Bop"?', a: 'exo', hint: 'EXO-L' },
    { q: 'Boy group beranggotakan Yeonjun, Soobin, Beomgyu, Taehyun, dan Huening Kai?', a: 'txt|tomorrow x together', hint: 'MOA' },
    { q: 'Boy group jebolan I-LAND dengan lagu "Bite Me" dan "Drunk-Dazed"?', a: 'enhypen', hint: 'Engene' },
    { q: 'Girl group beranggotakan Sakura, Chaewon, Yunjin, Kazuha, dan Eunchae dengan lagu "ANTIFRAGILE"?', a: 'le sserafim|lesserafim', hint: 'Fearnot' },
    { q: 'Girl group dengan lagu hits "TOMBOY", "Nxde", dan "Queencard"?', a: 'gidle|(g)i-dle|g idle', hint: 'Neverland' },
    { q: 'Solois wanita Korea yang dijuluki Nation\'s Little Sister dengan lagu hits "Blueming" dan "Celebrity"?', a: 'iu', hint: 'Nama panggung dua huruf' },
    { q: 'Boy group YG Entertainment dengan lagu hits "JIKJIN", "DARARI", dan "BONA BONA"?', a: 'treasure', hint: 'Teume' },
    { q: 'Girl group JYP beranggotakan 5 orang yang debut dengan "DALLA DALLA" dan "WANNABE"?', a: 'itzy', hint: 'Midzy' },
    { q: 'Band pop rock Korea asal JYP Entertainment dengan hits "You Were Beautiful" dan "Time of Our Life"?', a: 'day6', hint: 'My Day' }
  ],
  tebaklagukpop: [
    { q: 'Lirik: "Cause I-I-I\'m in the stars tonight, so watch me bring the fire and set the night alight..." Lagu BTS apa ini?', a: 'dynamite', hint: 'D _ _ _ _ _ _ E' },
    { q: 'Lirik: "Hit you with that ddu-du ddu-du du..." Lagu BLACKPINK apa ini?', a: 'ddu-du ddu-du|ddu du ddu du', hint: 'Judulnya sama dengan liriknya' },
    { q: 'Lirik: "I\'m super shy, super shy, but wait a minute while I make you mine..." Lagu NewJeans apa ini?', a: 'super shy', hint: 'S _ _ _ R  S _ Y' },
    { q: 'Lirik: "Sorry sorry sorry sorry naega naega naega meonjeo..." Lagu legendaris Super Junior ini berjudul?', a: 'sorry sorry', hint: 'S _ _ _ Y  S _ _ _ Y' },
    { q: 'Lirik: "Smooth like butter, like a criminal undercover..." Lagu berbahasa Inggris BTS ini berjudul?', a: 'butter', hint: 'B _ _ _ _ R' },
    { q: 'Lirik: "Blackpink in your area... Look at you, now look at me, how you like that..." Judul lagu ini?', a: 'how you like that', hint: 'H _ W  Y _ U  L _ _ E  T _ _ T' },
    { q: 'Lirik: "Aju nice!" dan terompet khas di lagu ceria SEVENTEEN berjudul?', a: 'very nice|aju nice', hint: 'V _ _ Y  N _ _ E' },
    { q: 'Lirik: "I\'m on the next level... Jeo neomeoui muneul yeoreo..." Lagu aespa ini berjudul?', a: 'next level', hint: 'N _ _ T  L _ _ _ L' },
    { q: 'Lirik: "Cause I know what you like boy, you\'re my chemical hype boy..." Lagu NewJeans berjudul?', a: 'hype boy', hint: 'H _ _ E  B _ Y' },
    { q: 'Lirik: "It\'s the love shot... Na na na na na..." Lagu populer EXO ini berjudul?', a: 'love shot', hint: 'L _ _ E  S _ _ T' },
    { q: 'Lirik: "Narcissistic, my god I love it, seororeul bichun bam..." Lagu viral IVE ini berjudul?', a: 'love dive', hint: 'L _ _ E  D _ _ E' },
    { q: 'Lirik: "Anti-ti-ti-ti fragile fragile..." Lagu populer LE SSERAFIM ini berjudul?', a: 'antifragile', hint: 'A _ _ _ _ _ _ _ _ _ E' },
    { q: 'Lirik: "Darari-rari-ra... Neoman bomyeon nae maeumi..." Lagu viral TREASURE ini berjudul?', a: 'darari', hint: 'D _ _ _ _ I' },
    { q: 'Lirik: "Ooh-ah, I want you to know, feel special..." Lagu ikonik TWICE ini berjudul?', a: 'feel special', hint: 'F _ _ L  S _ _ _ _ _ L' },
    { q: 'Lirik: "Look so cool, look so sexy like Kim Kardashian... I\'m a queencard!" Lagu (G)I-DLE berjudul?', a: 'queencard', hint: 'Q _ _ _ _ _ _ _ D' },
    { q: 'Lirik: "Neoui modeun geosi gunggeumhae... Tell me what is love?" Lagu TWICE berjudul?', a: 'what is love', hint: 'W _ _ T  I _  L _ _ E' }
  ],
  tebaklagu: [
    { q: 'Lirik: "Ku menangis membayangkan betapa kejamnya dirimu atas diriku..." Lagu Rossa berjudul?', a: 'hati yang kau sakiti', hint: 'OST sinetron legendaris' },
    { q: 'Lirik: "Bintang di surga... dan semua yang terjadi..." Lagu band Peterpan/NOAH ini berjudul?', a: 'bintang di surga', hint: 'Judulnya ada di baris pertama' },
    { q: 'Lirik: "Sebab kau terlalu indah dari sekedar kata..." — siapa penyanyi lagu "Komang"?', a: 'raim laode', hint: 'R _ _ M  L _ _ _ E' },
    { q: 'Lirik: "Separuh nafasku terbang bersama dirimu..." Lagu Dewa 19 berjudul?', a: 'separuh nafas', hint: 'S _ _ _ _ _ H  N _ _ _ S' },
    { q: 'Lirik: "Berpisah itu mudah, namun melupakanmu itu yang sulit" — lagu duet Rizky Febian & Mahalini berjudul?', a: 'bermuara', hint: 'B _ _ _ _ _ A' },
    { q: 'Lirik: "Tak ingin usai... Usailah sudah semua cerita yang tlah kita ukir..." Lagu Keisya Levronka berjudul?', a: 'tak ingin usai', hint: 'T _ K  I _ _ _ N  U _ _ I' },
    { q: 'Lirik: "Berjalan di tepi pantai, tertiup angin berhembus..." / "Sialnya ku masih menunggu... Bagaimana dengan aku terlanjur mencintaimu?" Lagu Mahalini ini berjudul?', a: 'sial', hint: 'S _ _ L (4 huruf)' },
    { q: 'Lirik: "Dan bila esok datang kembali, seperti sedia kala di mana kau bisa bercanda..." Lagu Sheila on 7 ini berjudul?', a: 'dan', hint: 'Judulnya cuma 1 kata (3 huruf)' },
    { q: 'Lirik: "Kau hancurkan aku dengan sikapmu, tak sadarkah kau telah menyakitiku..." Lagu D\'Masiv berjudul?', a: 'cinta ini membunuhku', hint: 'C _ _ _ A  I _ I  M _ _ _ _ _ _ _ U' },
    { q: 'Lirik: "Kau adalah darahku, kau adalah jantungku, kau adalah hidupku..." Lagu Maliq & D\'Essentials atau Naff berjudul? (Naff)', a: 'akhirnya ku menemukanmu', hint: 'A _ _ _ _ _ _ A  K _  M _ _ _ _ _ _ _ _ U' },
    { q: 'Lirik: "Mungkin nanti... semua akan terhapus oleh waktu..." Lagu Peterpan ini berjudul?', a: 'mungkin nanti', hint: 'M _ _ _ _ _ N  N _ _ _ I' },
    { q: 'Lirik: "Ku tak bisa jauh dari dirimu, selalu merindu..." / "Hati-hati di jalan" dinyanyikan oleh penyanyi solo pria Indonesia siapa?', a: 'tulus', hint: 'T _ _ _ S' },
    { q: 'Lirik: "Sempurna... Kau begitu sempurna, di mataku kau begitu indah..." Lagu Andra and the Backbone ini berjudul?', a: 'sempurna', hint: 'S _ _ _ _ _ _ A' },
    { q: 'Lirik: "Laskar Pelangi takkan terikat waktu..." Lagu band Nidji ini berjudul?', a: 'laskar pelangi', hint: 'L _ _ _ _ R  P _ _ _ _ _ I' },
    { q: 'Lirik: "Pupus sudah semua harapan, cinta yang dulu tlah sirna..." / "Aku mencintaimu tanpa syarat, aku rela menunggu sangat..." Lagu Dewa 19 berjudul?', a: 'pupus', hint: 'P _ _ _ S' },
    { q: 'Lirik: "Menunggu kamu... Ku selalu menunggumu..." Lagu Anji berjudul?', a: 'menunggu kamu', hint: 'M _ _ _ _ _ _ U  K _ _ U' },
    { q: 'Lirik: "Kau terlalu berharga untuk disakiti..." Lagu viral Bernya/Bernadya "Satu Bulan" — siapa nama penyanyinya?', a: 'bernadya', hint: 'B _ _ _ _ _ _ A' },
    { q: 'Lirik: "Mengapa kita dipertemukan kalau akhirnya dipisahkan..." / "Bawa dia kembali" — siapa penyanyi lagu "Mesin Waktu"?', a: 'budi doremi', hint: 'B _ _ I  D _ _ _ _ I' }
  ],
  tebaknegara: [
    { q: 'Negara yang terkenal dengan Menara Pisa, pizza, dan pasta?', a: 'italia', hint: 'I _ _ _ _ A' },
    { q: 'Negara dengan ibu kota Bangkok dan dijuluki Negeri Gajah Putih?', a: 'thailand', hint: 'T _ _ _ _ _ _ D' },
    { q: 'Negara yang terkenal dengan Piramida Giza dan Sungai Nil?', a: 'mesir', hint: 'M _ _ _ R' },
    { q: 'Negara tetangga Indonesia dengan ikon Menara Kembar Petronas?', a: 'malaysia', hint: 'M _ _ _ _ _ _ A' },
    { q: 'Negara yang terkenal dengan kincir angin dan bunga tulip?', a: 'belanda', hint: 'B _ _ _ _ _ A' },
    { q: 'Negara di Asia Timur yang memiliki Tembok Besar sepanjang ribuan kilometer?', a: 'china|tiongkok|cina', hint: 'T _ _ _ _ _ _ K / C _ _ _ A' },
    { q: 'Negara di Eropa yang dijuluki Negeri Matador dan berasalnya klub Real Madrid & Barcelona?', a: 'spanyol', hint: 'S _ _ _ _ _ L' },
    { q: 'Negara di Eropa yang terkenal sebagai Negara Seribu Danau dan rumah asli Nokia?', a: 'finlandia', hint: 'F _ _ _ _ _ _ _ A' },
    { q: 'Negara kepulauan kecil namun maju di ujung selatan Semenanjung Malaya dengan ikon Patung Merlion?', a: 'singapura', hint: 'S _ _ _ _ _ _ _ A' },
    { q: 'Negara tempat asal bunga sakura, manga, dan kereta cepat Shinkansen?', a: 'jepang', hint: 'J _ _ _ _ G' },
    { q: 'Negara di Timur Tengah dengan gedung tertinggi dunia Burj Khalifa di Dubai?', a: 'uni emirat arab|uea', hint: 'U _ I  E _ _ _ _ T  A _ _ B' },
    { q: 'Negara tempat berdirinya bangunan ikonik Taj Mahal?', a: 'india', hint: 'I _ _ _ A' },
    { q: 'Negara yang terkenal dengan Pegunungan Alpen, netral di perang, dan jam tangan mewah?', a: 'swiss', hint: 'S _ _ _ S' },
    { q: 'Negara terbesar di dunia berdasarkan luas wilayahnya yang membentang di Eropa dan Asia?', a: 'rusia', hint: 'R _ _ _ A' },
    { q: 'Negara tempat kelahiran peradaban kuno Athena, filsafat Socrates, dan Olimpiade pertama?', a: 'yunani', hint: 'Y _ _ _ _ I' },
    { q: 'Negara asal tarian Tango yang menjuarai Piala Dunia FIFA 2022?', a: 'argentina', hint: 'A _ _ _ _ _ _ _ A' },
    { q: 'Negara di Asia Tenggara dengan ikon wisata Teluk Ha Long dan makanan Pho?', a: 'vietnam', hint: 'V _ _ _ _ _ M' },
    { q: 'Negara yang dikenal sebagai Negeri Kiwi di sebelah tenggara Australia?', a: 'selandia baru|new zealand', hint: 'S _ _ _ _ _ _ A  B _ _ U' }
  ],
  tebakanime: [
    { q: 'Anime tentang anak SMA bernama Light Yagami yang menemukan buku catatan kematian?', a: 'death note', hint: 'D _ _ _ H  N _ _ E' },
    { q: 'Anime tentang Tanjiro Kamado yang berjuang menyembuhkan adiknya Nezuko yang berubah jadi iblis?', a: 'demon slayer|kimetsu no yaiba', hint: 'K _ _ _ _ _ U  N _  Y _ _ _ A' },
    { q: 'Anime tentang Eren Yeager yang bertarung melawan para raksasa pemakan manusia di balik tembok?', a: 'attack on titan|shingeki no kyojin', hint: 'A _ _ _ _ K  O _  T _ _ _ N' },
    { q: 'Anime tentang Yuji Itadori dan penyihir kutukan Gojo Satoru?', a: 'jujutsu kaisen', hint: 'J _ _ _ _ _ U  K _ _ _ _ N' },
    { q: 'Anime tentang keluarga mata-mata Loid Forger, Yor, dan Anya yang bisa membaca pikiran?', a: 'spy x family', hint: 'S _ Y  X  F _ _ _ _ Y' },
    { q: 'Anime tentang petualangan bajak laut Monkey D. Luffy mencari harta karun legendaris?', a: 'one piece', hint: 'O _ E  P _ _ _ E' },
    { q: 'Anime tentang dunia ninja di mana anak yatim bernama Uzumaki bercita-cita menjadi Hokage?', a: 'naruto', hint: 'N _ _ _ _ O' },
    { q: 'Anime olahraga bola voli tentang SMA Karasuno dengan duet Hinata Shoyo dan Kageyama?', a: 'haikyuu|haikyu', hint: 'H _ _ _ _ _ U' },
    { q: 'Anime sepak bola proyek pencarian striker egois terbaik untuk timnas Jepang bersama Isagi Yoichi?', a: 'blue lock', hint: 'B _ _ E  L _ _ K' },
    { q: 'Anime tentang Denji pemuda miskin yang bersatu dengan iblis gergaji mesin Pochita?', a: 'chainsaw man', hint: 'C _ _ _ _ _ _ W  M _ N' },
    { q: 'Anime tentang Izuku Midoriya alias Deku yang mewarisi kekuatan One For All di dunia pahlawan?', a: 'my hero academia|boku no hero academia', hint: 'M _  H _ _ O  A _ _ _ _ _ _ A' },
    { q: 'Anime tentang Sung Jinwoo yang awalnya hunter terlemah lalu mendapatkan Sistem untuk naik level?', a: 'solo leveling', hint: 'S _ _ O  L _ _ _ _ _ _ G' },
    { q: 'Anime tentang perjalanan penyihir elf berumur panjang bernama Frieren setelah mengalahkan Raja Iblis?', a: 'frieren|sousou no frieren', hint: 'F _ _ _ _ _ N' },
    { q: 'Anime isekai komedi tentang pria yang bereinkarnasi menjadi slime biru bernama Rimuru Tempest?', a: 'tensura|that time i got reincarnated as a slime', hint: 'T _ _ _ _ _ A' },
    { q: 'Anime klasik tentang remaja Tokyo bernama Takemichi yang kembali ke masa lalu menyelamatkan pacarnya?', a: 'tokyo revengers', hint: 'T _ _ _ O  R _ _ _ _ _ _ _ S' },
    { q: 'Anime tentang pemain game terjebak di dunia VR mematikan Aincrad bersama Kirito dan Asuna?', a: 'sword art online|sao', hint: 'S _ _ _ D  A _ T  O _ _ _ _ E' },
    { q: 'Anime bersejarah tentang Ichigo Kurosaki yang menjadi Shinigami pengganti pembasmi Hollow?', a: 'bleach', hint: 'B _ _ _ _ H' },
    { q: 'Anime tentang tim Tokyo Manji? Bukan, ini tentang Asta anak tanpa sihir yang memegang pedang anti-sihir?', a: 'black clover', hint: 'B _ _ _ K  C _ _ _ _ R' }
  ],
  tebakgambar: [
    { q: '🧩 Tebak Gambar Emoji: 🏠 + 🔥 = ?', a: 'kebakaran', hint: 'Rumah terbakar' },
    { q: '🧩 Tebak Gambar Emoji: 👁️ + 🐄 = ?', a: 'mata sapi', hint: 'Telur ceplok sering disebut telur...' },
    { q: '🧩 Tebak Gambar Emoji: 🦶 + 🖐️ = ?', a: 'kaki tangan', hint: 'Anak buah / kaki...' },
    { q: '🧩 Tebak Gambar Emoji: 🌙 + 🍯 = ?', a: 'bulan madu', hint: 'Liburan pengantin baru' },
    { q: '🧩 Tebak Gambar Emoji: 🍎 + 📱 = ?', a: 'iphone|apple', hint: 'HP merek buah apel' },
    { q: '🧩 Tebak Gambar Emoji: 🌧️ + 🪨 = ?', a: 'hujan batu', hint: 'Pepatah: lebih baik hujan batu di negeri sendiri' },
    { q: '🧩 Tebak Gambar Emoji: ❤️ + 🪨 = ?', a: 'keras hati|hati batu', hint: 'Sifat orang yang sulit dinasihati atau teguh pendirian' },
    { q: '🧩 Tebak Gambar Emoji: 💰 + 🧼 = ?', a: 'cuci uang', hint: 'Tindak kejahatan finansial' },
    { q: '🧩 Tebak Gambar Emoji: 🧊 + ☕ = ?', a: 'es kopi', hint: 'Minuman kafe favorit banyak orang' },
    { q: '🧩 Tebak Gambar Emoji: 🐭 + 💻 = ?', a: 'mouse komputer|mouse', hint: 'Alat pengendali kursor di PC' },
    { q: '🧩 Tebak Gambar Emoji: ☀️ + 🕶️ = ?', a: 'kacamata hitam', hint: 'Dipakai saat terik matahari' },
    { q: '🧩 Tebak Gambar Emoji: 🌧️ + 💸 = ?', a: 'hujan uang', hint: 'Mendapat rezeki berlimpah seperti hujan' },
    { q: '🧩 Tebak Gambar Emoji: 👄 + 🍬 = ?', a: 'mulut manis', hint: 'Pandai merayu dengan kata-kata' },
    { q: '🧩 Tebak Gambar Emoji: 🧠 + 🧽 = ?', a: 'cuci otak', hint: 'Memengaruhi pikiran seseorang' },
    { q: '🧩 Tebak Gambar Emoji: 🐘 + 🐜 = ?', a: 'semut dan gajah', hint: 'Hewan terbesar vs terkecil' },
    { q: '🧩 Tebak Gambar Emoji: ⏰ + 💣 = ?', a: 'bom waktu', hint: 'Masalah yang siap meledak kapan saja' },
    { q: '🧩 Tebak Gambar Emoji: 🐟 + 🐈 = ?', a: 'kucing garong|ikan asin', hint: 'Coba tebak makanan kucing atau julukan: M _ _ _ N  I _ _ N / I _ _ N  A _ _ N' },
    { q: '🧩 Tebak Gambar Emoji: 🌾 + 🍚 = ?', a: 'beras jadi nasi|nasi', hint: 'Hasil olahan padi siap dimakan' },
    { q: '🧩 Tebak Gambar Emoji: 🕷️ + 🤖 = ?', a: 'spideriz|spideriz bot', hint: 'Bot Telegram favorit kita!' },
    { q: '🧩 Tebak Gambar Emoji: 🧀 + 🔥 = ?', a: 'keju leleh|mozzarella', hint: 'Keju yang meleleh saat dipanaskan' }
  ],
  tebakaktorindo: [
    { q: 'Aktor Indonesia yang memerankan tokoh Habibie dalam film "Habibie & Ainun" dan terkenal serba bisa?', a: 'reza rahadian', hint: 'R _ _ A  R _ _ _ _ _ _ N' },
    { q: 'Aktor Indonesia pemeran Dilan di film "Dilan 1990" dan mantan personil Coboy Junior?', a: 'iqbaal ramadhan', hint: 'I _ _ _ _ L  R _ _ _ _ _ _ N' },
    { q: 'Aktor laga Indonesia yang terkenal mendunia lewat film "The Raid" dan "Star Wars"?', a: 'iko uwais', hint: 'I _ O  U _ _ _ S' },
    { q: 'Aktris Indonesia pemeran Cinta dalam film legendaris "Ada Apa Dengan Cinta?"?', a: 'dian sastrowardoyo|dian sastro', hint: 'D _ _ N  S _ _ _ _ O' },
    { q: 'Aktor Indonesia pemeran Rangga dalam film "Ada Apa Dengan Cinta?"?', a: 'nicholas saputra', hint: 'N _ _ _ _ _ _ S  S _ _ _ _ _ A' },
    { q: 'Aktor dan sutradara Indonesia pemeran Gundala serta tokoh di "Imperfect" dan "5 cm"?', a: 'abimana aryastya|abimana', hint: 'A _ _ _ _ _ A' },
    { q: 'Aktor senior Indonesia pemeran Dono dalam Warkop DKI Reborn dan tokoh di "Miracle in Cell No. 7"?', a: 'vino g bastian|vino bastian', hint: 'V _ _ O  G  B _ _ _ _ _ N' },
    { q: 'Aktor Indonesia pemeran Minke dalam "Bumi Manusia" dan Dilan di film terbarunya? (Bukan, pemeran "Gundala"? Bukan—pemeran "Mencuri Raden Saleh" sebagai Piko)', a: 'iqbaal|iqbaal ramadhan', hint: 'I _ _ _ _ L' },
    { q: 'Aktor laga Indonesia asal Palembang yang bermain di "Fast & Furious 6" dan "Mortal Kombat" sebagai Sub-Zero?', a: 'joe taslim', hint: 'J _ E  T _ _ _ _ M' },
    { q: 'Aktris Indonesia pemeran Milea dalam film "Dilan 1990"?', a: 'vanesha prescilla', hint: 'V _ _ _ _ _ A  P _ _ _ _ _ _ _ A' },
    { q: 'Aktor komedi & pemain film "Ngeri-Ngeri Sedap" serta pembawa acara "Tonight Show" bernama Vincent?', a: 'vincent rompies', hint: 'V _ _ _ _ _ T  R _ _ _ _ _ S' },
    { q: 'Aktor Indonesia pemeran Zafran di film "5 cm" dan anggota klub motor The Prediksi?', a: 'herjunot ali', hint: 'H _ _ _ _ _ _ T  A _ I' },
    { q: 'Aktris berbakat Indonesia pemeran Sri Asih dan Siti Nurbaya sekaligus penyanyi keturunan Jerman-Indonesia?', a: 'pevita pearce', hint: 'P _ _ _ _ A  P _ _ _ _ E' },
    { q: 'Aktor Indonesia pemeran Wiro Sableng 212 di film tahun 2018?', a: 'vino g bastian|vino bastian', hint: 'V _ _ O  B _ _ _ _ _ N' },
    { q: 'Aktor muda Indonesia pemeran Nathan di "Dear Nathan" dan Galaksi?', a: 'jefri nichol', hint: 'J _ _ _ I  N _ _ _ _ L' },
    { q: 'Aktris Indonesia pemeran Pengabdi Setan sebagai Rini sekaligus penyanyi lagu-lagu puitis?', a: 'tara basro', hint: 'T _ _ A  B _ _ _ O' },
    { q: 'Aktris Indonesia yang membintangi film "Mariposa", "Dua Garis Biru", dan "Siksa Kubur"?', a: 'adhisty zara|zara', hint: 'Z _ _ A' },
    { q: 'Aktor senior Indonesia yang dijuluki pemeran Mad Dog di film "The Raid" dengan slogan "Biar Greget"?', a: 'yayan ruhian', hint: 'Y _ _ _ N  R _ _ _ _ _ N' }
  ],
  ww: [
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nMalam tiba! Warga menemukan jejak cakar di dekat lumbung dan bulu serigala di jaket Pak RT. Siapakah Werewolf-nya? (Jawab: pak rt / tukang kebun / kepala desa)', a: 'pak rt', hint: 'Lihat di jaket siapa bulu serigala ditemukan' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nSeorang warga mengaku melihat seseorang keluar dari hutan tepat pukul 00:00 WIB dengan mata menyala merah sambil membawa daging mentah. Dia selalu memakai jubah hitam. Siapakah dia? (Jawab: dukun / penjaga malam / petani)', a: 'penjaga malam', hint: 'Siapa yang bertugas berjaga di tengah malam?' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nDi ruang rapat desa, pintu terkunci dari dalam dan hanya satu orang yang punya kunci cadangan serta terlihat mencuci noda merah di tangannya di sumur belakang. Siapakah dia? (Jawab: sekdes / bidan / guru)', a: 'sekdes', hint: 'Pemegang kunci ruang rapat desa' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nPagi hari ditemukan cakaran di pagar pos ronda. Saksi melihat bayangan tinggi berbulu kabur ke toko roti sambil meninggalkan tepung berdarah di celemeknya. Siapakah Werewolf-nya? (Jawab: tukang roti / nelayan / pandai besi)', a: 'tukang roti', hint: 'Perhatikan celemek bertepung!' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nBulan purnama penuh! Semua warga berkumpul di balai desa kecuali satu orang yang beralasan sakit flu padahal tetangganya mendengar lolongan keras dari gudang kayunya. Siapakah dia? (Jawab: tukang kayu / pedagang / lurah)', a: 'tukang kayu', hint: 'Lolongan terdengar dari gudang kayu!' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nTernak ayam milik warga hilang 10 ekor semalam. Jejak kaki besar menuju ke menara lonceng desa dan di sana tertinggal topi usang milik pengurus menara. Siapakah Werewolf-nya? (Jawab: penjaga menara / tabib / kusir)', a: 'penjaga menara', hint: 'Pemilik topi usang di menara lonceng!' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nSaat hujan deras malam tadi, listrik desa padam. Ada satu orang yang bersikeras punya senter, namun ia terlihat berlari empat kaki melewati kebun teh milik Pak Tani. Hanya pelukis desa yang sepatunya penuh lumpur teh. Siapakah dia? (Jawab: pelukis / dokter / kasir)', a: 'pelukis', hint: 'Sepatu siapa yang penuh lumpur kebun teh?' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nWarga menemukan kalung taring serigala tersangkut di pagar kandang domba, dan kalung itu persis milik pemburu yang mengaku selalu di rumah semalaman. Siapakah Werewolf-nya? (Jawab: pemburu / koki / tukang pos)', a: 'pemburu', hint: 'Milik siapa kalung taring serigala itu?' }
  ]
};

const SAMBUNG_WORDS = [
  'kopi', 'mata', 'bintang', 'malam', 'hujan', 'kertas', 'kursi', 'lampu', 'pintu', 'rumah',
  'angin', 'bunga', 'awan', 'cahaya', 'daun', 'emas', 'foto', 'gelas', 'harapan', 'ikan',
  'jalan', 'kaca', 'laut', 'meja', 'nanas', 'ombak', 'pasir', 'roti', 'senyum', 'tanah',
  'udara', 'warna', 'waktu', 'buah', 'sabun'
];

const ABC_LETTERS = ['A', 'B', 'C', 'D', 'G', 'H', 'J', 'K', 'L', 'M', 'P', 'R', 'S', 'T'];
const ABC_CATEGORIES = ['Nama Hewan', 'Nama Buah', 'Nama Kota', 'Nama Negara', 'Nama Benda', 'Nama Makanan'];

const TRUTHS = [
  'Siapa orang yang paling sering kamu kepoin profilnya?',
  'Pernah bohong ke orang tua soal nilai atau uang jajan? Ceritain!',
  'Hal paling memalukan apa yang pernah terjadi di depan gebetanmu?',
  'Kalau disuruh hapus 1 aplikasi selamanya dari HP, aplikasi apa?',
  'Siapa mantan atau crush yang paling susah kamu lupain?',
  'Pernah ketahuan ngomongin orang di belakang? Gimana ceritanya?',
  'Berapa lama durasi screentime HP kamu sehari dan aplikasi apa paling sering dibuka?',
  'Pernah pura-pura sibuk biar gak ikut kumpul atau bales chat seseorang?',
  'Apa kebiasaan aneh yang sering kamu lakukan pas sendirian di kamar?',
  'Pernah suka sama temen dekat sendiri atau pacar temen sendiri?',
  'Siapa orang terakhir yang bikin kamu senyum-senyum sendiri pas baca chatnya?',
  'Pernah nangis gara-gara hal sepele? Apa penyebabnya?',
  'Kalau dikasih kesempatan ngulang 1 keputusan di masa lalu, apa yang mau diubah?',
  'Apa ketakutan terbesar kamu yang jarang orang lain tahu?',
  'Pernah kirim pesan salah kirim (typo/salah chat) ke grup atau orang yang salah? Ceritain!',
  'Siapa di grup/chat ini yang menurutmu paling kocak atau paling ngeselin?',
  'Apa benda paling random yang pernah kamu beli tapi gak pernah dipakai?',
  'Pernah stalking akun mantan sampai kepencet like? Gimana reaksinya?'
];

const DARES = [
  'Kirim voice note nyanyi reff lagu favoritmu ke chat ini!',
  'Bilang "aku kangen kamu" ke orang terakhir yang nge-chat kamu!',
  'Ganti foto profil Telegram kamu jadi gambar kocak selama 1 jam!',
  'Ketik "aku sayang SPIDERIZ BOT" 3 kali tanpa typo!',
  'Kirim foto benda terdekat di sebelahmu sekarang!',
  'Tulis 1 pantun gombal paling receh sekarang juga!',
  'Kirim 3 stiker paling random yang ada di koleksimu sekarang!',
  'Ucapin selamat malam atau selamat pagi ke grup dengan huruf kapital semua!',
  'Buat puisi 4 baris tentang makanan kesukaanmu dalam waktu 30 detik!',
  'Jujur ketik saldo e-wallet kamu saat ini (atau perkiraan recehnya)!',
  'Ganti bio Telegram kamu jadi "Member Setia SPIDERIZ BOT" selama 30 menit!',
  'Kirim pesan suara ngomong "Miau miau aku kucing imut" atau ketik kalimat itu di chat!',
  'Sebutkan 3 hal positif dari member/orang terakhir yang chat sebelum kamu!',
  'Tulis 1 kata yang paling sering kamu ucapkan kalau lagi kaget!',
  'Coba main .susunkata atau .caklontong sekarang dan wajib menang tanpa .nyerah!',
  'Ketik kalimat terpanjang tentang hari ini hanya pakai 1 huruf vokal saja!',
  'Kirim emoji paling menggambarkan mood kamu saat ini sebanyak 10 kali!',
  'Ceritakan mimpi paling aneh yang pernah kamu alami dalam 2 kalimat!'
];

const ALL_PLAYABLE_GAMES = new Set([
  'ww', 'family100', 'susunkata', 'sambungkata', 'truthordare',
  'akinator', 'caklontong', 'abclimadasar', 'mejikuhibiniu',
  'tebakkpop', 'tebaklagukpop', 'tebaklagu', 'tebaknegara',
  'tebakkota', 'tebakanime', 'tebakbom', 'tebakbendera',
  'tebakgambar', 'tebakhewan', 'tebakaktorindo',
  'kuisrandom', 'kuismatematika', 'kuisislami'
]);

const RECENT_HISTORY_SETTING_KEY = 'game_recent_history_v1';
const recentGameHistoryCache = new Map();
let historyLoadedFromDb = false;

function loadRecentHistoryFromDb() {
  if (historyLoadedFromDb) return;
  historyLoadedFromDb = true;
  try {
    const raw = getSetting(RECENT_HISTORY_SETTING_KEY, '');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && Array.isArray(v.used)) {
            recentGameHistoryCache.set(k, {
              used: v.used,
              last: typeof v.last === 'number' ? v.last : -1
            });
          }
        }
      }
    }
  } catch (_) {}
}

function persistRecentHistoryToDb() {
  try {
    if (recentGameHistoryCache.size > 400) {
      const keys = [...recentGameHistoryCache.keys()];
      for (const k of keys.slice(0, keys.length - 300)) {
        recentGameHistoryCache.delete(k);
      }
    }
    const obj = {};
    for (const [k, v] of recentGameHistoryCache.entries()) {
      obj[k] = v;
    }
    setSetting(RECENT_HISTORY_SETTING_KEY, JSON.stringify(obj));
  } catch (_) {}
}

function secureRandInt(maxExclusive) {
  if (!Number.isFinite(maxExclusive) || maxExclusive <= 1) return 0;
  return crypto.randomInt(0, maxExclusive);
}

function pickNonRepeatingIndex(chatId, key, poolLength) {
  if (poolLength <= 1) return 0;
  loadRecentHistoryFromDb();
  const scopeKey = `${String(chatId || 'global')}:${String(key)}`;
  let entry = recentGameHistoryCache.get(scopeKey);
  if (!entry || !Array.isArray(entry.used)) {
    entry = { used: [], last: -1 };
  }

  // Filter out invalid indices (in case pool shrunk) and prevent consecutive duplicate
  const usedSet = new Set(entry.used.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < poolLength));
  let available = [];
  for (let i = 0; i < poolLength; i++) {
    if (!usedSet.has(i)) available.push(i);
  }

  if (available.length === 0) {
    usedSet.clear();
    for (let i = 0; i < poolLength; i++) {
      if (i !== entry.last) available.push(i);
    }
    if (available.length === 0) available = [0];
  } else if (available.length > 1 && entry.last >= 0) {
    const filtered = available.filter((i) => i !== entry.last);
    if (filtered.length > 0) available = filtered;
  }

  const chosenIdx = available[secureRandInt(available.length)];
  usedSet.add(chosenIdx);
  recentGameHistoryCache.set(scopeKey, {
    used: [...usedSet],
    last: chosenIdx
  });
  persistRecentHistoryToDb();
  return chosenIdx;
}

function scrambleWordLetters(word) {
  const clean = String(word || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length <= 1) return clean;
  const chars = clean.split('');
  let shuffled = [...chars];
  for (let attempt = 0; attempt < 25; attempt++) {
    shuffled = [...chars];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = secureRandInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (shuffled.join('') !== clean) break;
  }
  if (shuffled.join('') === clean) {
    shuffled.push(shuffled.shift());
  }
  return shuffled.join(' - ');
}

function generateMathQuestion() {
  const mode = secureRandInt(4);
  if (mode === 0) {
    const a = secureRandInt(80) + 15;
    const b = secureRandInt(70) + 10;
    return { q: `Berapa hasil dari ${a} + ${b}?`, a: String(a + b), hint: 'Penjumlahan dasar!' };
  }
  if (mode === 1) {
    const a = secureRandInt(90) + 30;
    const b = secureRandInt(29) + 1;
    return { q: `Berapa hasil dari ${a} - ${b}?`, a: String(a - b), hint: 'Pengurangan dasar!' };
  }
  if (mode === 2) {
    const a = secureRandInt(14) + 3;
    const b = secureRandInt(12) + 2;
    return { q: `Berapa hasil dari ${a} x ${b}?`, a: String(a * b), hint: 'Perkalian!' };
  }
  const b = secureRandInt(9) + 2;
  const ans = secureRandInt(15) + 3;
  const a = b * ans;
  return { q: `Berapa hasil dari ${a} : ${b} + 5?`, a: String(ans + 5), hint: 'Bagi dulu baru tambah 5!' };
}

function generateDynamicGame(gameType, chatId = 'global') {
  if (gameType === 'kuismatematika') {
    return { ...generateMathQuestion(), data: {} };
  }
  if (gameType === 'susunkata') {
    const idx = pickNonRepeatingIndex(chatId, 'susunkata', SUSUNKATA_WORDS.length);
    const entry = SUSUNKATA_WORDS[idx];
    const scrambled = scrambleWordLetters(entry.word);
    return {
      q: `Susun huruf ini menjadi ${entry.cat}:\n${scrambled}`,
      a: entry.word.toLowerCase(),
      hint: entry.hint,
      data: { word: entry.word, scrambled }
    };
  }
  if (gameType === 'sambungkata') {
    const idx = pickNonRepeatingIndex(chatId, 'sambungkata', SAMBUNG_WORDS.length);
    const word = SAMBUNG_WORDS[idx];
    const lastChar = word.slice(-1);
    return {
      q: `Sambung Kata! Kata awal: "${word.toUpperCase()}". Ketik 1 kata bahasa Indonesia (minimal 3 huruf) yang berawalan huruf "${lastChar.toUpperCase()}"!`,
      a: `prefix:${lastChar}`,
      hint: `Mulai dengan huruf ${lastChar.toUpperCase()}`,
      data: { prefix: lastChar, baseWord: word }
    };
  }
  if (gameType === 'abclimadasar') {
    const lIdx = pickNonRepeatingIndex(chatId, 'abclimadasar_l', ABC_LETTERS.length);
    const cIdx = pickNonRepeatingIndex(chatId, 'abclimadasar_c', ABC_CATEGORIES.length);
    const letter = ABC_LETTERS[lIdx];
    const cat = ABC_CATEGORIES[cIdx];
    return {
      q: `ABC 5 Dasar!\nHuruf: "${letter}"\nKategori: ${cat}\n\nSebutkan 1 ${cat} yang berawalan huruf "${letter}"!`,
      a: `prefix:${letter.toLowerCase()}`,
      hint: `Awali jawabanmu dengan huruf ${letter}`,
      data: { prefix: letter.toLowerCase(), category: cat }
    };
  }
  if (gameType === 'tebakbom') {
    const bomb = secureRandInt(9) + 1;
    return {
      q: `💣 TEBAK BOM\nAda 9 kotak angka (1 sampai 9), dan 1 di antaranya berisi BOM!\n\n1️⃣ 2️⃣ 3️⃣\n4️⃣ 5️⃣ 6️⃣\n7️⃣ 8️⃣ 9️⃣\n\nPilih 3 angka aman berturut-turut untuk menang +10 COIN!\n(Salah / kena bom: -5 COIN)\nKetik angka (1-9):`,
      a: String(bomb),
      hint: 'Ketik angka 1 sampai 9!',
      data: { bomb, picked: [] }
    };
  }
  const list = GAME_QUESTIONS[gameType];
  if (!list || list.length === 0) return null;
  const idx = pickNonRepeatingIndex(chatId, gameType, list.length);
  const item = list[idx];
  return { ...item, data: {} };
}

const GAME_SESSION_TTL_MS = 15 * 60 * 1000;

function getActiveGame(chatId) {
  const row = db.prepare('SELECT * FROM game_sessions WHERE chat_id = ?').get(String(chatId));
  if (!row) return null;
  if (Date.now() - Number(row.created_at || 0) > GAME_SESSION_TTL_MS) {
    clearGameSession(chatId);
    return null;
  }
  return row;
}

function startGameSession(chatId, gameType, startedBy, isGroup = true) {
  if (gameType === 'ww' && !isGroup) {
    return { groupOnly: true };
  }
  const existing = getActiveGame(chatId);
  if (existing) {
    return { conflict: true, existing };
  }
  const item = generateDynamicGame(gameType, chatId);
  if (!item) return { conflict: false, unsupported: true };

  db.prepare(`
    INSERT OR REPLACE INTO game_sessions (chat_id, game_type, question, answer, hint, reward, started_by, data, created_at)
    VALUES (?, ?, ?, ?, ?, 50, ?, ?, ?)
  `).run(
    String(chatId),
    gameType,
    item.q,
    String(item.a).toLowerCase(),
    item.hint || '',
    String(startedBy),
    JSON.stringify(item.data || {}),
    Date.now()
  );

  return { conflict: false, session: getActiveGame(chatId) };
}

function clearGameSession(chatId) {
  db.prepare('DELETE FROM game_sessions WHERE chat_id = ?').run(String(chatId));
}

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[?!.,:;"'()\[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GAME_ANSWER_ALIASES = {
  'thomas alva edison': ['edison', 'thomas edison'],
  'al fatihah': ['alfatihah', 'al-fatihah', 'fatihah', 'surat al fatihah'],
  'al baqarah': ['albaqarah', 'al-baqarah', 'baqarah', 'surat al baqarah'],
  'lumba-lumba': ['lumba lumba', 'lumbalumba'],
  'korea selatan': ['korea', 'south korea', 'korsel'],
  'arab saudi': ['arab', 'saudi', 'saudi arabia'],
  'prancis': ['perancis', 'france'],
  'brasil': ['brazil'],
  'jepang': ['japan'],
  'inggris': ['england', 'uk', 'britania raya'],
  'jerman': ['germany'],
  'italia': ['italy'],
  'mesir': ['egypt'],
  'belanda': ['netherlands', 'holland'],
  'soekarno': ['sukarno', 'ir soekarno', 'bung karno'],
  'burung unta': ['onta', 'unta'],
  'idul fitri': ['idulfitri', 'lebaran'],
  'idul adha': ['iduladha', 'lebaran haji'],
  'ramadhan': ['ramadan'],
  '5': ['lima'],
  '17': ['tujuh belas', '17 rakaat', 'tujuhbelas'],
  'gawat': ['barat', 'sebelah barat', 'di barat'],
  'di peta': ['peta', 'bali', 'pulau bali'],
  'mata sapi': ['telur mata sapi', 'ceplok', 'telur ceplok'],
  'kebakaran': ['rumah kebakaran', 'rumah terbakar'],
  'kaki tangan': ['anak buah'],
  'ddu-du ddu-du': ['ddu du ddu du', 'ddudu ddudu', 'ddu-du'],
  'pintu yang ada tulisan tarik': ['tarik', 'pintu bertuliskan tarik', 'pintu tulisannya tarik', 'pintu tarik'],
  'beautifull': ['beautiful'],
  'cappucino': ['cappuccino'],
  'toppoki': ['topokki', 'tteokbokki'],
  'kangguru': ['kanguru'],
  'spiderman': ['spider-man', 'spider man'],
  'doraemon': ['dora emon'],
  'ki hajar dewantara': ['ki hadjar dewantara'],
  'lailatul qadar': ['lailatul qodar', 'malam lailatul qadar'],
  'zakat fitrah': ['fitrah']
};

function evaluateGameInput(session, userText) {
  const rawInput = normalizeText(userText);
  if (!rawInput) return { status: 'ignore' };

  const input = rawInput.replace(/^(?:jawabannya|jawab|itu|adalah|isi)\s+/i, '').trim() || rawInput;

  // Keep active session alive on interaction
  try {
    db.prepare('UPDATE game_sessions SET created_at = ? WHERE chat_id = ?').run(Date.now(), session.chat_id);
  } catch (_) {}

  // Special interactive logic for tebakbom
  if (session.game_type === 'tebakbom') {
    const cleanBombInput = input.replace(/^(?:angka|nomor|no|kotak|pilih)\s+/i, '').trim();
    const num = Number(cleanBombInput);
    if (!Number.isInteger(num) || num < 1 || num > 9) {
      if (/^\d+$/.test(cleanBombInput) || /^(?:angka|nomor|no|kotak|pilih)\b/i.test(input)) {
        return { status: 'hint', message: '⚠️ Pilih angka 1 sampai 9 ya! Ketik .nyerah kalau mau berhenti.' };
      }
      return { status: 'ignore' };
    }
    let data = { bomb: Number(session.answer), picked: [] };
    try { data = JSON.parse(session.data || '{}'); } catch (_) {}
    if (!Array.isArray(data.picked)) data.picked = [];
    if (num === Number(data.bomb)) {
      return { status: 'lose', message: `💥 DUARRR! Angka ${num} adalah BOM!` };
    }
    if (data.picked.includes(num)) {
      return { status: 'continue', message: `Angka ${num} sudah dibuka dan aman (${data.picked.length}/3). Pilih angka lain!` };
    }
    data.picked.push(num);
    if (data.picked.length >= 3) {
      return { status: 'win', answerText: `Angka aman (${data.picked.join(', ')}) — Bom ada di ${data.bomb}` };
    }
    db.prepare('UPDATE game_sessions SET data = ?, created_at = ? WHERE chat_id = ?').run(JSON.stringify(data), Date.now(), session.chat_id);
    return {
      status: 'continue',
      message: `✅ Angka ${num} AMAN! (${data.picked.length}/3 kotak aman dibuka). Pilih ${3 - data.picked.length} angka lagi!`
    };
  }

  // Dynamic prefix games (sambungkata, abclimadasar)
  if (session.answer.startsWith('prefix:')) {
    const prefix = session.answer.slice('prefix:'.length);
    const cleanWord = input.replace(/[^a-z\s]/g, '').trim();
    let data = {};
    try { data = JSON.parse(session.data || '{}'); } catch (_) {}
    if (cleanWord.length >= 3 && cleanWord.startsWith(prefix) && cleanWord !== data.baseWord) {
      return { status: 'win', answerText: cleanWord.toUpperCase() };
    }
    if (cleanWord === data.baseWord) {
      return { status: 'wrong', message: `❌ Jangan pakai kata soal "${data.baseWord}"! Sebutkan kata lain berawalan huruf "${prefix.toUpperCase()}".` };
    }
    return {
      status: 'wrong',
      message: `❌ Belum tepat! Ketik kata berawalan huruf "${prefix.toUpperCase()}" (minimal 3 huruf), atau ketik .nyerah.`
    };
  }

  // Standard or multi-answer (pipe separated) + alias matching
  const rawAnswers = session.answer.split('|').map(a => normalizeText(a)).filter(Boolean);
  const expanded = new Set(rawAnswers);
  for (const ans of rawAnswers) {
    const extra = GAME_ANSWER_ALIASES[ans];
    if (extra) {
      for (const alias of extra) expanded.add(normalizeText(alias));
    }
  }
  if (expanded.has(input) || expanded.has(rawInput)) {
    return { status: 'win', answerText: input.toUpperCase() };
  }

  return {
    status: 'wrong',
    message: `❌ Jawaban belum tepat! Coba lagi ya.\n💡 Petunjuk: ${session.hint || '-'}\n(Ketik .nyerah jika menyerah)`
  };
}

function getTruthOrDare(choice, chatId = 'global') {
  const c = normalizeText(choice);
  if (c === 'truth') {
    const idx = pickNonRepeatingIndex(chatId, 'tod_truth', TRUTHS.length);
    return { mode: 'TRUTH', text: TRUTHS[idx] };
  }
  if (c === 'dare') {
    const idx = pickNonRepeatingIndex(chatId, 'tod_dare', DARES.length);
    return { mode: 'DARE', text: DARES[idx] };
  }
  const pickTruth = secureRandInt(2) === 0;
  if (pickTruth) {
    const idx = pickNonRepeatingIndex(chatId, 'tod_truth', TRUTHS.length);
    return { mode: 'TRUTH', text: TRUTHS[idx] };
  }
  const idx = pickNonRepeatingIndex(chatId, 'tod_dare', DARES.length);
  return { mode: 'DARE', text: DARES[idx] };
}

module.exports = {
  ALL_PLAYABLE_GAMES,
  SUSUNKATA_WORDS,
  GAME_QUESTIONS,
  SAMBUNG_WORDS,
  TRUTHS,
  DARES,
  scrambleWordLetters,
  pickNonRepeatingIndex,
  getActiveGame,
  startGameSession,
  clearGameSession,
  evaluateGameInput,
  getTruthOrDare
};
