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
    { q: 'Nasi apa yang paling enak dimakan pas lapar?', a: 'nasihat', hint: 'Eh bukan, maksudnya ____ tapi bikin kenyang?' },
    { q: 'Di mana letak pulau Bali?', a: 'di peta', hint: 'D _  P _ _ A' },
    { q: 'Bulan apa yang punya 28 hari?', a: 'semua bulan', hint: 'Semua bulan juga punya minimal 28 hari!' },
    { q: 'Kenapa ayam kalau berkokok matanya merem?', a: 'sudah hafal', hint: 'S _ _ _ H  H _ _ _ L liriknya' },
    { q: 'Ada berapa huruf di dalam kata "abjad"?', a: '5', hint: 'Hitung A-B-J-A-D!' },
    { q: 'Kalau lampu merah nyala, kendaraan harus...?', a: 'lihat', hint: 'Kalau nggak dilihat bisa ketilang!' },
    { q: 'Binatang apa yang paling banyak di kebun binatang?', a: 'semut', hint: 'Kecil-kecil bergerombol di tanah!' },
    { q: 'Pintu apa yang kalau didorong sepuluh orang tetap nggak kebuka?', a: 'pintu yang ada tulisan tarik', hint: 'Ada tulisannya!' }
  ],
  kuisrandom: [
    { q: 'Siapakah penemu bola lampu pijar yang paling terkenal?', a: 'thomas alva edison', hint: 'T _ _ _ _ S  E _ _ _ _ N' },
    { q: 'Planet terbesar di tata surya kita adalah?', a: 'jupiter', hint: 'J _ _ _ _ _ R' },
    { q: 'Lagu kebangsaan Indonesia berjudul?', a: 'indonesia raya', hint: 'I _ _ _ _ _ _ _ A  R _ _ A' },
    { q: 'Unsur kimia dengan simbol O adalah?', a: 'oksigen', hint: 'O _ _ _ _ _ N' },
    { q: 'Samudra terbesar di dunia adalah?', a: 'samudra pasifik', hint: 'P _ _ _ _ _ K' },
    { q: 'Tanggal kemerdekaan Republik Indonesia adalah? (contoh: 17 agustus 1945)', a: '17 agustus 1945', hint: '17 A _ _ _ _ _ S 1945' },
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
  ]
};

const TRUTHS = [
  'Siapa orang di grup ini yang paling sering kamu kepoin profilnya?',
  'Pernah bohong ke orang tua soal nilai atau uang jajan? Ceritain!',
  'Hal paling memalukan apa yang pernah terjadi di depan gebetanmu?',
  'Kalau disuruh hapus 1 aplikasi selamanya dari HP, aplikasi apa?',
  'Siapa mantan atau crush yang paling susah kamu lupain?',
  'Pernah ketahuan ngomongin orang di belakang? Gimana ceritanya?'
];

const DARES = [
  'Kirim voice note nyanyi reff lagu favoritmu ke grup ini!',
  'Tag 1 orang random di grup ini lalu bilang "aku kangen kamu"!',
  'Ganti foto profil Telegram kamu jadi gambar kocak selama 1 jam!',
  'Ketik "aku sayang SPIDERIZ BOT" 3 kali tanpa typo di grup!',
  'Kirim selfie atau foto benda terdekat di sebelahmu sekarang!',
  'Puji orang yang komentar tepat di atas kamu dengan kalimat puitis!'
];

const OTHER_GAME_COMMANDS = new Set([
  'ww', 'family100', 'susunkata', 'sambungkata', 'akinator',
  'abclimadasar', 'mejikuhibiniu', 'tebakkpop', 'tebaklagukpop',
  'tebaklagu', 'tebaknegara', 'tebakanime', 'tebakbom',
  'tebakgambar', 'tebakaktorindo'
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

function pickQuestion(gameType) {
  if (gameType === 'kuismatematika') {
    return generateMathQuestion();
  }
  const list = GAME_QUESTIONS[gameType];
  if (!list || list.length === 0) return null;
  return list[Math.floor(Math.random() * list.length)];
}

function getActiveGame(chatId) {
  return db.prepare('SELECT * FROM game_sessions WHERE chat_id = ?').get(String(chatId));
}

function startGameSession(chatId, gameType, startedBy) {
  const existing = getActiveGame(chatId);
  if (existing) {
    return { conflict: true, existing };
  }
  const item = pickQuestion(gameType);
  if (!item) return { conflict: false, unsupported: true };

  db.prepare(`
    INSERT INTO game_sessions (chat_id, game_type, question, answer, hint, reward, started_by, data, created_at)
    VALUES (?, ?, ?, ?, ?, 50, ?, '{}', ?)
  `).run(String(chatId), gameType, item.q, item.a.toLowerCase(), item.hint || '', String(startedBy), Date.now());

  return { conflict: false, session: getActiveGame(chatId) };
}

function clearGameSession(chatId) {
  db.prepare('DELETE FROM game_sessions WHERE chat_id = ?').run(String(chatId));
}

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function isCorrectAnswer(userText, expectedAnswer) {
  const u = normalizeText(userText);
  const e = normalizeText(expectedAnswer);
  if (!u || !e) return false;
  if (u === e) return true;
  if (e === 'al fatihah' && (u === 'alfatihah' || u === 'al-fatihah')) return true;
  if (e === 'lumba-lumba' && (u === 'lumba lumba' || u === 'lumbalumba')) return true;
  if (e === 'thomas alva edison' && u === 'edison') return true;
  return false;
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
  OTHER_GAME_COMMANDS,
  getActiveGame,
  startGameSession,
  clearGameSession,
  isCorrectAnswer,
  getTruthOrDare
};
