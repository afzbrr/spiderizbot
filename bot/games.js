const { db } = require('./db');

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
    { q: 'Serangga penghasil madu yang hidup berkoloni?', a: 'lebah', hint: 'L _ _ _ H' }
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
    { q: 'Kota di Jawa Barat yang dijuluki Kota Hujan?', a: 'bogor', hint: 'B _ _ _ R' }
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
    { q: '🇦🇺 Bendera negara mana ini? (Negeri Kanguru)', a: 'australia', hint: 'A _ _ _ _ _ _ _ A' }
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
    { q: 'Pintu apa yang kalau didorong sepuluh orang tetap nggak kebuka?', a: 'pintu yang ada tulisan tarik', hint: 'Ada tulisannya!' }
  ],
  kuisrandom: [
    { q: 'Siapakah penemu bola lampu pijar yang paling terkenal?', a: 'thomas alva edison', hint: 'T _ _ _ _ S  E _ _ _ _ N' },
    { q: 'Planet terbesar di tata surya kita adalah?', a: 'jupiter', hint: 'J _ _ _ _ _ R' },
    { q: 'Lagu kebangsaan Indonesia berjudul?', a: 'indonesia raya', hint: 'I _ _ _ _ _ _ _ A  R _ _ A' },
    { q: 'Unsur kimia dengan simbol O adalah?', a: 'oksigen', hint: 'O _ _ _ _ _ N' },
    { q: 'Samudra terbesar di dunia adalah?', a: 'samudra pasifik', hint: 'P _ _ _ _ _ K' },
    { q: 'Alat musik tradisional Jawa Barat yang terbuat dari bambu dan digoyangkan?', a: 'angklung', hint: 'A _ _ _ _ _ _ G' },
    { q: 'Ibu kota negara Jepang adalah?', a: 'tokyo', hint: 'T _ _ _ O' }
  ],
  kuisislami: [
    { q: 'Berapa jumlah rakaat sholat wajib dalam sehari semalam?', a: '17', hint: '2 + 4 + 4 + 3 + 4' },
    { q: 'Surat pertama dalam Al-Quran adalah?', a: 'al fatihah', hint: 'A _  F _ _ _ _ _ H' },
    { q: 'Nabi terakhir yang diutus Allah SWT adalah Nabi?', a: 'muhammad', hint: 'M _ _ _ _ _ _ D' },
    { q: 'Bulan di mana umat Islam wajib berpuasa adalah bulan?', a: 'ramadhan', hint: 'R _ _ _ _ _ _ N' },
    { q: 'Malaikat yang bertugas menyampaikan wahyu adalah?', a: 'jibril', hint: 'J _ _ _ _ L' },
    { q: 'Kota suci tempat Ka\'bah berada adalah?', a: 'mekah', hint: 'M _ _ _ H' },
    { q: 'Rukun Islam yang pertama adalah mengucapkan?', a: 'syahadat', hint: 'S _ _ _ _ _ _ T' },
    { q: 'Hari raya umat Islam setelah bulan Ramadhan adalah?', a: 'idul fitri', hint: 'I _ _ L  F _ _ _ I' }
  ],
  family100: [
    { q: 'Sebutkan benda yang sering tertinggal di kamar mandi! (jawab 1 jawaban populer)', a: 'sabun|handuk|sikat gigi|shampoo|hp', hint: 'Dipakai mandi / dilap badan' },
    { q: 'Apa yang biasanya dilakukan orang saat mati lampu?', a: 'nyalain lilin|main hp|tidur|keluar rumah|nyalain senter', hint: 'Cari penerangan / rebahan' },
    { q: 'Makanan apa yang paling sering dibeli anak kos di tanggal tua?', a: 'mie instan|indomie|telur|nasi goreng|gorengan|warteg', hint: 'Murah meriah dan cepat saji' },
    { q: 'Sebutkan hewan yang sering masuk ke dalam rumah!', a: 'cicak|semut|nyamuk|kecoa|tikus|kucing', hint: 'Nempel di dinding atau beterbangan' }
  ],
  susunkata: [
    { q: 'Susun huruf ini menjadi kata benda: K - U - P - M - O - T - E - R', a: 'komputer', hint: 'Alat elektronik untuk mengetik dan kerja' },
    { q: 'Susun huruf ini menjadi kata tempat: P - A - R - T - E - M - A - S - U - K - E', a: 'supermarket', hint: 'Tempat belanja besar' },
    { q: 'Susun huruf ini menjadi nama buah: S - A - N - A - N', a: 'nanas', hint: 'Buah kuning bermahkota daun berduri' },
    { q: 'Susun huruf ini menjadi profesi: G - R - O - P - R - A - M - M - E', a: 'programmer', hint: 'Orang yang membuat kode aplikasi' },
    { q: 'Susun huruf ini menjadi nama alat musik: T - A - R - I - G', a: 'gitar', hint: 'Alat musik petik bersenar 6' },
    { q: 'Susun huruf ini menjadi nama hewan: G - U - N - C - I - K', a: 'kucing', hint: 'Hewan peliharaan yang suka mengeong' }
  ],
  akinator: [
    { q: 'Aku seorang bajak laut bertopi jerami dari anime populer yang tubuhnya bisa melar seperti karet. Siapakah aku?', a: 'luffy|monkey d luffy', hint: 'One Piece' },
    { q: 'Aku superhero laba-laba dari Marvel yang tinggal di New York, nama asliku Peter Parker. Siapakah aku?', a: 'spiderman|spider-man', hint: 'Bisa menembakkan jaring' },
    { q: 'Aku proklamator dan Presiden pertama Republik Indonesia. Siapakah aku?', a: 'soekarno|ir soekarno|bung karno', hint: 'Bapak Proklamator' },
    { q: 'Aku robot kucing biru dari abad ke-22 yang punya kantong ajaib di perutku. Siapakah aku?', a: 'doraemon', hint: 'Takut sama tikus, suka dorayaki' },
    { q: 'Aku ninja berambut kuning dari Konoha yang bercita-cita menjadi Hokage. Siapakah aku?', a: 'naruto|naruto uzumaki', hint: 'Jurus Rasengan & Kagebunshin' }
  ],
  mejikuhibiniu: [
    { q: 'Sebutkan urutan 7 warna pelangi yang disingkat MEJIKUHIBINIU! Apa warna huruf "U" di akhir?', a: 'ungu', hint: 'Setelah nila' },
    { q: 'Jika warna Merah dicampur dengan warna Kuning, akan menghasilkan warna apa?', a: 'oranye|jingga|oren', hint: 'Warna buah jeruk' },
    { q: 'Jika warna Biru dicampur dengan warna Kuning, akan menghasilkan warna apa?', a: 'hijau', hint: 'Warna daun' },
    { q: 'Warna apa yang huruf pertamanya "J" dalam singkatan MEJIKUHIBINIU?', a: 'jingga', hint: 'Merah, ..., Kuning' },
    { q: 'Jika warna Merah dicampur dengan warna Biru, akan menghasilkan warna apa?', a: 'ungu', hint: 'Warna terong' }
  ],
  tebakkpop: [
    { q: 'Boy group Korea beranggotakan 7 orang dengan lagu hits "Dynamite" dan "Butter"?', a: 'bts', hint: 'Army' },
    { q: 'Girl group beranggotakan Jisoo, Jennie, Rosé, dan Lisa?', a: 'blackpink', hint: 'Blink' },
    { q: 'Girl group dengan lagu hits "Super Shy" dan "Hype Boy"?', a: 'newjeans', hint: 'NJ' },
    { q: 'Boy group dengan member 13 orang dan lagu hits "Very Nice" serta "Super"?', a: 'seventeen', hint: 'Carat' },
    { q: 'Girl group besutan SM Entertainment dengan konsep metaverse dan lagu "Next Level"?', a: 'aespa', hint: 'Karina, Winter, Giselle, Ningning' }
  ],
  tebaklagukpop: [
    { q: 'Lirik: "Cause I-I-I\'m in the stars tonight, so watch me bring the fire and set the night alight..." Lagu BTS apa ini?', a: 'dynamite', hint: 'D _ _ _ _ _ _ E' },
    { q: 'Lirik: "Hit you with that ddu-du ddu-du du..." Lagu BLACKPINK apa ini?', a: 'ddu-du ddu-du|ddu du ddu du', hint: 'Judulnya sama dengan liriknya' },
    { q: 'Lirik: "I\'m super shy, super shy, but wait a minute while I make you mine..." Lagu NewJeans apa ini?', a: 'super shy', hint: 'S _ _ _ R  S _ Y' },
    { q: 'Lirik: "Sorry sorry sorry sorry naega naega naega meonjeo..." Lagu legendaris Super Junior ini berjudul?', a: 'sorry sorry', hint: 'S _ _ _ Y  S _ _ _ Y' }
  ],
  tebaklagu: [
    { q: 'Lirik: "Ku menangis membayangkan betapa kejamnya dirimu atas diriku..." Lagu Rossa berjudul?', a: 'hati yang kau sakiti', hint: 'OST sinetron legendaris' },
    { q: 'Lirik: "Bintang di surga... dan semua yang terjadi..." Lagu band Peterpan/NOAH ini berjudul?', a: 'bintang di surga', hint: 'Judulnya ada di baris pertama' },
    { q: 'Lirik: "Andai engkau tahu betapa ku mencintaimu, selalu menunggumu..." atau "Komang" — siapa penyanyi lagu "Komang"?', a: 'raim laode', hint: 'R _ _ M  L _ _ _ E' },
    { q: 'Lirik: "Separuh nafasku terbang bersama dirimu..." Lagu Dewa 19 berjudul?', a: 'separuh nafas', hint: 'S _ _ _ _ _ H  N _ _ _ S' },
    { q: 'Lirik: "Jangan pernah berubah, tetaplah seperti yang dulu..." atau "Berpisah itu mudah, namun melupakanmu itu yang sulit" — lagu Rizky Febian & Mahalini berjudul?', a: 'bermuara', hint: 'B _ _ _ _ _ A' }
  ],
  tebaknegara: [
    { q: 'Negara yang terkenal dengan Menara Pisa, pizza, dan pasta?', a: 'italia', hint: 'I _ _ _ _ A' },
    { q: 'Negara dengan ibu kota Bangkok dan dijuluki Negeri Gajah Putih?', a: 'thailand', hint: 'T _ _ _ _ _ _ D' },
    { q: 'Negara yang terkenal dengan Piramida Giza dan Sungai Nil?', a: 'mesir', hint: 'M _ _ _ R' },
    { q: 'Negara tetangga Indonesia dengan ikon Menara Kembar Petronas?', a: 'malaysia', hint: 'M _ _ _ _ _ _ A' },
    { q: 'Negara yang terkenal dengan kincir angin dan bunga tulip?', a: 'belanda', hint: 'B _ _ _ _ _ A' }
  ],
  tebakanime: [
    { q: 'Anime tentang anak SMA bernama Light Yagami yang menemukan buku catatan kematian?', a: 'death note', hint: 'D _ _ _ H  N _ _ E' },
    { q: 'Anime tentang Tanjiro Kamado yang berjuang menyembuhkan adiknya Nezuko yang berubah jadi iblis?', a: 'demon slayer|kimetsu no yaiba', hint: 'K _ _ _ _ _ U  N _  Y _ _ _ A' },
    { q: 'Anime tentang Eren Yeager yang bertarung melawan para raksasa pemakan manusia di balik tembok?', a: 'attack on titan|shingeki no kyojin', hint: 'A _ _ _ _ K  O _  T _ _ _ N' },
    { q: 'Anime tentang Yuji Itadori dan penyihir kutukan Gojo Satoru?', a: 'jujutsu kaisen', hint: 'J _ _ _ _ _ U  K _ _ _ _ N' },
    { q: 'Anime tentang keluarga mata-mata Loid Forger, Yor, dan Anya yang bisa membaca pikiran?', a: 'spy x family', hint: 'S _ Y  X  F _ _ _ _ Y' }
  ],
  tebakgambar: [
    { q: '🧩 Tebak Gambar Emoji: 🏠 + 🔥 = ?', a: 'kebakaran', hint: 'Rumah terbakar' },
    { q: '🧩 Tebak Gambar Emoji: 👁️ + 🐄 = ?', a: 'mata sapi', hint: 'Telur ceplok sering disebut telur...' },
    { q: '🧩 Tebak Gambar Emoji: 🦶 + 🖐️ = ?', a: 'kaki tangan', hint: 'Anak buah / kaki...' },
    { q: '🧩 Tebak Gambar Emoji: 🌙 + 🍯 = ?', a: 'bulan madu', hint: 'Liburan pengantin baru' },
    { q: '🧩 Tebak Gambar Emoji: 🍎 + 📱 = ?', a: 'iphone|apple', hint: 'HP merek buah apel' },
    { q: '🧩 Tebak Gambar Emoji: 🌧️ + 🪨 = ?', a: 'hujan batu', hint: 'Pepatah: lebih baik hujan batu di negeri sendiri' }
  ],
  tebakaktorindo: [
    { q: 'Aktor Indonesia yang memerankan tokoh Habibie dalam film "Habibie & Ainun" dan Dilan di beberapa proyek, terkenal serba bisa?', a: 'reza rahadian', hint: 'R _ _ A  R _ _ _ _ _ _ N' },
    { q: 'Aktor Indonesia pemeran Dilan di film "Dilan 1990" dan mantan personil Coboy Junior?', a: 'iqbaal ramadhan', hint: 'I _ _ _ _ L  R _ _ _ _ _ _ N' },
    { q: 'Aktor laga Indonesia yang terkenal mendunia lewat film "The Raid" dan "Star Wars"?', a: 'iko uwais', hint: 'I _ O  U _ _ _ S' },
    { q: 'Aktris Indonesia pemeran Cinta dalam film legendaris "Ada Apa Dengan Cinta?"?', a: 'dian sastrowardoyo|dian sastro', hint: 'D _ _ N  S _ _ _ _ O' }
  ],
  ww: [
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nMalam tiba! Warga menemukan jejak cakar di dekat lumbung dan bulu serigala di jaket Pak RT. Siapakah Werewolf-nya? (Jawab: pak rt / tukang kebun / kepala desa)', a: 'pak rt', hint: 'Lihat di jaket siapa bulu serigala ditemukan' },
    { q: '🐺 WEREWOLF DESA SPIDERIZ\nSeorang warga mengaku melihat seseorang keluar dari hutan tepat pukul 00:00 WIB dengan mata menyala merah sambil membawa daging mentah. Dia selalu memakai jubah hitam. Siapakah dia? (Jawab: dukun / penjaga malam / petani)', a: 'penjaga malam', hint: 'Siapa yang bertugas berjaga di tengah malam?' }
  ]
};

const SAMBUNG_WORDS = [
  'kopi', 'mata', 'bintang', 'malam', 'hujan', 'kertas', 'kursi', 'lampu', 'pintu', 'rumah'
];

const ABC_LETTERS = ['A', 'B', 'C', 'D', 'G', 'H', 'J', 'K', 'L', 'M', 'P', 'R', 'S', 'T'];
const ABC_CATEGORIES = ['Nama Hewan', 'Nama Buah', 'Nama Kota', 'Nama Negara', 'Nama Benda'];

const TRUTHS = [
  'Siapa orang yang paling sering kamu kepoin profilnya?',
  'Pernah bohong ke orang tua soal nilai atau uang jajan? Ceritain!',
  'Hal paling memalukan apa yang pernah terjadi di depan gebetanmu?',
  'Kalau disuruh hapus 1 aplikasi selamanya dari HP, aplikasi apa?',
  'Siapa mantan atau crush yang paling susah kamu lupain?',
  'Pernah ketahuan ngomongin orang di belakang? Gimana ceritanya?'
];

const DARES = [
  'Kirim voice note nyanyi reff lagu favoritmu ke chat ini!',
  'Bilang "aku kangen kamu" ke orang terakhir yang nge-chat kamu!',
  'Ganti foto profil Telegram kamu jadi gambar kocak selama 1 jam!',
  'Ketik "aku sayang SPIDERIZ BOT" 3 kali tanpa typo!',
  'Kirim foto benda terdekat di sebelahmu sekarang!',
  'Tulis 1 pantun gombal paling receh sekarang juga!'
];

const ALL_PLAYABLE_GAMES = new Set([
  'ww', 'family100', 'susunkata', 'sambungkata', 'truthordare',
  'akinator', 'caklontong', 'abclimadasar', 'mejikuhibiniu',
  'tebakkpop', 'tebaklagukpop', 'tebaklagu', 'tebaknegara',
  'tebakkota', 'tebakanime', 'tebakbom', 'tebakbendera',
  'tebakgambar', 'tebakhewan', 'tebakaktorindo',
  'kuisrandom', 'kuismatematika', 'kuisislami'
]);

function generateMathQuestion() {
  const mode = Math.floor(Math.random() * 4);
  if (mode === 0) {
    const a = Math.floor(Math.random() * 80) + 15;
    const b = Math.floor(Math.random() * 70) + 10;
    return { q: `Berapa hasil dari ${a} + ${b}?`, a: String(a + b), hint: 'Penjumlahan dasar!' };
  }
  if (mode === 1) {
    const a = Math.floor(Math.random() * 90) + 30;
    const b = Math.floor(Math.random() * 29) + 1;
    return { q: `Berapa hasil dari ${a} - ${b}?`, a: String(a - b), hint: 'Pengurangan dasar!' };
  }
  if (mode === 2) {
    const a = Math.floor(Math.random() * 14) + 3;
    const b = Math.floor(Math.random() * 12) + 2;
    return { q: `Berapa hasil dari ${a} x ${b}?`, a: String(a * b), hint: 'Perkalian!' };
  }
  const b = Math.floor(Math.random() * 9) + 2;
  const ans = Math.floor(Math.random() * 15) + 3;
  const a = b * ans;
  return { q: `Berapa hasil dari ${a} : ${b} + 5?`, a: String(ans + 5), hint: 'Bagi dulu baru tambah 5!' };
}

function generateDynamicGame(gameType) {
  if (gameType === 'kuismatematika') {
    return { ...generateMathQuestion(), data: {} };
  }
  if (gameType === 'sambungkata') {
    const word = SAMBUNG_WORDS[Math.floor(Math.random() * SAMBUNG_WORDS.length)];
    const lastChar = word.slice(-1);
    return {
      q: `Sambung Kata! Kata awal: "${word.toUpperCase()}". Ketik 1 kata bahasa Indonesia (minimal 3 huruf) yang berawalan huruf "${lastChar.toUpperCase()}"!`,
      a: `prefix:${lastChar}`,
      hint: `Mulai dengan huruf ${lastChar.toUpperCase()}`,
      data: { prefix: lastChar, baseWord: word }
    };
  }
  if (gameType === 'abclimadasar') {
    const letter = ABC_LETTERS[Math.floor(Math.random() * ABC_LETTERS.length)];
    const cat = ABC_CATEGORIES[Math.floor(Math.random() * ABC_CATEGORIES.length)];
    return {
      q: `ABC 5 Dasar!\nHuruf: "${letter}"\nKategori: ${cat}\n\nSebutkan 1 ${cat} yang berawalan huruf "${letter}"!`,
      a: `prefix:${letter.toLowerCase()}`,
      hint: `Awali jawabanmu dengan huruf ${letter}`,
      data: { prefix: letter.toLowerCase(), category: cat }
    };
  }
  if (gameType === 'tebakbom') {
    const bomb = Math.floor(Math.random() * 9) + 1;
    return {
      q: `💣 TEBAK BOM\nAda 9 kotak angka (1 sampai 9), dan 1 di antaranya berisi BOM!\n\n1️⃣ 2️⃣ 3️⃣\n4️⃣ 5️⃣ 6️⃣\n7️⃣ 8️⃣ 9️⃣\n\nPilih 3 angka aman berturut-turut untuk menang +50 COIN!\nKetik angka (1-9):`,
      a: String(bomb),
      hint: 'Ketik angka 1 sampai 9!',
      data: { bomb, picked: [] }
    };
  }
  const list = GAME_QUESTIONS[gameType];
  if (!list || list.length === 0) return null;
  const item = list[Math.floor(Math.random() * list.length)];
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
  const item = generateDynamicGame(gameType);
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
  'ramadhan': ['ramadan'],
  '5': ['lima'],
  '17': ['tujuh belas', '17 rakaat', 'tujuhbelas'],
  'gawat': ['barat', 'sebelah barat', 'di barat'],
  'di peta': ['peta', 'bali', 'pulau bali'],
  'mata sapi': ['telur mata sapi', 'ceplok', 'telur ceplok'],
  'kebakaran': ['rumah kebakaran', 'rumah terbakar'],
  'kaki tangan': ['anak buah'],
  'ddu-du ddu-du': ['ddu du ddu du', 'ddudu ddudu', 'ddu-du'],
  'pintu yang ada tulisan tarik': ['tarik', 'pintu bertuliskan tarik', 'pintu tulisannya tarik', 'pintu tarik']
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

function getTruthOrDare(choice) {
  const c = normalizeText(choice);
  if (c === 'truth') {
    return { mode: 'TRUTH', text: TRUTHS[Math.floor(Math.random() * TRUTHS.length)] };
  }
  if (c === 'dare') {
    return { mode: 'DARE', text: DARES[Math.floor(Math.random() * DARES.length)] };
  }
  const pickTruth = Math.random() < 0.5;
  return pickTruth
    ? { mode: 'TRUTH', text: TRUTHS[Math.floor(Math.random() * TRUTHS.length)] }
    : { mode: 'DARE', text: DARES[Math.floor(Math.random() * DARES.length)] };
}

module.exports = {
  ALL_PLAYABLE_GAMES,
  getActiveGame,
  startGameSession,
  clearGameSession,
  evaluateGameInput,
  getTruthOrDare
};
