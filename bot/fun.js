const crypto = require('crypto');

const FUN_EXTRA_COMMANDS = new Set([
  'cekganteng',
  'cekcantik',
  'cekimut',
  'pantun',
  'puisi',
  'faktaunik',
  'katabijak',
  'artimimpi',
  'cekjin'
]);

// Non-repeating shuffle bag per category so answers never repeat until pool exhausts
const _bags = new Map();
function pickNoRepeat(key, list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  let bag = _bags.get(key);
  if (!bag || bag.length === 0) {
    bag = list.map((_, i) => i);
    for (let i = bag.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    _bags.set(key, bag);
  }
  return list[bag.pop()];
}

function resolveTargetName(ctx, argsText, fallbackName) {
  const cleanArg = String(argsText || '').trim();
  const reply = ctx.message && ctx.message.reply_to_message;
  if (reply && reply.from) {
    const u = reply.from;
    const full = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
    return full || (u.username ? `@${u.username}` : fallbackName);
  }
  if (cleanArg) return cleanArg;
  return fallbackName;
}

const GANTENG_VERDICTS = [
  '100% Ganteng maksimal! Kaca di rumah aja sampe salting pas dia lewat.',
  '97% Spek bintang sinetron jam prime time, tinggal kurang rajin bales chat aja.',
  '92% Ganteng banget, ibu-ibu kompleks udah rebutan mau jadiin mantu.',
  '88% Auranya bikin WiFi tetangga ikut nyambung otomatis.',
  '85% Manisnya kelewatan, semut di meja langsung antre minta tanda tangan.',
  '81% Ganteng rapi, tipe cowok yang foto KTP-nya aja tetap cakep.',
  '77% Lumayan bikin gebetan susah tidur (antara baper atau mikirin saldo).',
  '73% Ganteng standar nasional, naik tipis kalau habis mandi & potong kuku.',
  '69% Cakep dari samping, cakep dari belakang, dari depan tunggu update patch.',
  '64% Vibes-nya cool banget kayak AC masjid pas salat Jumat.',
  '58% Antara ganteng banget atau belum tidur 3 hari, tipis bedanya.',
  '52% Ganteng di pencahayaan minim, makin terang makin butuh filter.',
  '47% Gantengnya lagi mode hemat daya, cas dulu pake tidur 8 jam.',
  '43% Mirip artis... artis yang cuma lewat 2 detik di iklan obat batuk.',
  '39% Kata cermin tadi: "Bang, sabar ya, fokus cari duit aja dulu."',
  '34% Gantengnya ketutup aura hutang di warung sebelah.',
  '28% Bukan jelek, cuma mukanya emang ramah buat jadi bahan meme grup.',
  '22% Skala gantengnya mirip sinyal di lift, kadang ada kadang hilang.',
  '17% Udah ganteng dari hati kok, masalah luarnya ya anggap bonus misteri.',
  '12% Pake masker masih oke, pas buka masker kucing oren langsung kabur.',
  '8% Gantengnya ke-delay kayak notif chat pas kuota habis.',
  '5% Disarankan pake helm full-face bahkan pas lagi makan bakso.',
  '99% Ganteng tak terbantahkan, kamera HP aja sampe minta izin dulu.',
  '90% Tipe yang kalau senyum bikin alarm pagi orang langsung berhenti bunyi.',
  '79% Ganteng kalem, bikin mantan nyesel sambil scroll foto lama.',
  '66% Ganteng sih, tapi kalau ngomong kadang bikin orang mikir dua kali.',
  '55% Cukup ganteng buat diajak kondangan, kurang dikit buat jadi model billboard.',
  '49% Mukanya tuh kayak plot twist film, susah ditebak tapi tetep ditonton.',
  '31% Coba senyum tipis aja, jangan lebar-lebar nanti layar HP retak.',
  '15% Tenang bro, dompet tebal bisa naikin skor ganteng jadi 98% instan!',
  '95% Aura maskulinnya nembus layar, hati-hati banyak yang diem-diem naksir.',
  '75% Gantengnya pas, gak berlebihan, cocok jadi pemeran utama hidup sendiri.',
  '61% Ada potensi ganteng banget kalau udah berhenti begadang jam 3 pagi.'
];

const CANTIK_VERDICTS = [
  '100% Cantik paripurna! Matahari aja minder takut kalah bersinar.',
  '98% Spek bidadari turun ke bumi tapi nyasar ke grup Telegram ini.',
  '94% Cantik natural, kamera kentang aja tetep keliatan kayak iklan skincare.',
  '91% Senyumnya bikin suasana grup yang tadinya ribut jadi adem ayem.',
  '87% Aura anggunnya berkelas, mantan pasti langsung stalking tiap malem.',
  '84% Cantik maksimal, filter TikTok aja bingung mau ngedit apa lagi.',
  '80% Tipe cewek yang kalau lewat bikin orang lupa tujuan awalnya jalan.',
  '76% Manis banget kayak es teh jumbo pas cuaca lagi panas-panasnya.',
  '72% Cantiknya lembut, bikin nyaman buat diajak ngobrol sampe subuh.',
  '68% Cantik di dunia nyata, cuma kadang suka males dandan doang.',
  '63% Cantiknya lagi mode santai, pas mandi & dandan langsung naik ke 96%!',
  '59% Vibes-nya unik banget, antara princess atau preman pasar kalo laper.',
  '54% Cantik sih, apalagi pas dapet notif transferan masuk.',
  '49% Skor cantiknya nanggung, coba minum air putih & tidur cepet ya.',
  '44% Mukanya manis, tapi kalau ngomel tetangga 3 rumah ikut merinding.',
  '38% Cantiknya masih dalam proses loading, koneksi hati agak lemot.',
  '33% Jangan sedih, kecantikan sejati itu muncul pas lagi bagi-bagi gorengan.',
  '27% Kata kaca: "Coba benerin poni dikit sama jangan pasang muka ngantuk."',
  '21% Cantiknya ke-hide, password-nya cuma bisa kebuka kalau udah makan seblak.',
  '15% Lucu kok, cuma vibes-nya lebih mirip karakter komik daripada putri Disney.',
  '96% Cantiknya bikin semua notif chat kalah menarik dibanding kamu.',
  '89% Bening banget, kaca spion aja betah ngeliat lama-lama.',
  '82% Aura cantiknya bikin orang random pengen beliin kopi gratis.',
  '74% Cantik elegan, cocok banget jadi tokoh utama novel romantis.',
  '65% Cantik aslinya kok, cuma HP-nya aja kadang nggak jujur pas selfie.',
  '51% Cantik tipe misterius, makin lama dilihat makin bikin penasaran.',
  '41% Cantik pas lagi baik hati, agak serem pas lagi kehabisan baterai HP.',
  '93% Cantik menawan, pas masuk ruangan langsung ada backsound biola.',
  '78% Manis dan estetik, foto blur aja tetep kelihatan cakep.',
  '60% Cantiknya standar tinggi, tapi kelakuannya kadang kayak bocah SD.',
  '36% Coba senyum dikit dong, kalau cemberut terus nanti dikira satpam hati.',
  '18% Tenang, aura baik hati & dompet lancar bikin skor naik jadi 100%!'
];

const IMUT_VERDICTS = [
  '100% Imut overload! Kucing oren aja kalah gemes sama kamu.',
  '97% Gemesin banget, pengen tak masukin kantong biar aman di mana-mana.',
  '93% Sekali senyum langsung bikin semua beban tugas ilang sementara.',
  '89% Aura imutnya kelewatan, cocok jadi maskot resmi grup ini.',
  '85% Lucu natural tanpa usaha, bahkan pas lagi bengong aja tetep gemes.',
  '81% Imut kayak boneka baru keluar dari toko, tapi doyan makan mie instan.',
  '77% Tingkahnya menggemaskan, kadang bikin pengen ketawa kadang pengen nyubit.',
  '73% Vibes-nya kayak anak kucing baru dikasih ikan asin.',
  '68% Imut sih, tapi kalau udah ngambek bisa ngalahin bos mafia.',
  '64% Imut di chat, aslinya random setengah mati.',
  '59% Gemes pas lagi diem, agak meresahkan pas udah mulai ngomong.',
  '54% Imut tipe "jangan dipercaya", muka polos tapi isi kepalanya chaos.',
  '48% Antara imut banget atau lagi ngelawak tanpa sadar.',
  '43% Kadang imut kayak hamster, kadang garang kayak singa kelaparan.',
  '37% Kata bantal guling: "Udah gede, tapi masih suka meluk gue."',
  '31% Imutnya ketutup aura ngantuk berat dan rambut berantakan.',
  '25% Lucunya muncul pas salah kirim stiker ke grup keluarga.',
  '19% Skala imutnya rendah karena terlalu sering sok cool padahal aslinya panik.',
  '13% Jangan sok imut ya, nanti malah dikira iklan pop-up nyasar.',
  '7% Ini bukan imut, ini lebih ke serem tapi menghibur.',
  '95% Super gemes, suara notif HP aja kalah lucu dibanding ketawa kamu.',
  '91% Imut level maksimal, orang yang liat otomatis bilang "ih lucu banget".',
  '83% Pipinya kayak bakpao hangat, cocok banget buat dijadikan stiker.',
  '76% Imut santai, bawaannya bikin orang senyum-senyum sendiri.',
  '62% Lumayan imut kalau belum laper; kalau udah laper langsung berubah mode.',
  '52% Imutnya musiman, cuma muncul pas lagi ada maunya doang!',
  '45% Lucu banget kok, kayak karakter chibi yang nyasar ke dunia nyata.',
  '34% Imut sih... imut kayak cicilan yang tiba-tiba muncul tiap tanggal 1.',
  '99% Gemes banget sampe radar bot langsung bunyi peringatan gula darah naik!',
  '88% Manis dan menggemaskan, cocok jadi alasan orang rajin buka Telegram.',
  '70% Imut kalem, tipe yang kalau salah tetap susah buat dimarahin.',
  '22% Imutnya masih di gudang, lupa belum diambil pas pagi tadi.'
];

const PANTUN_LIST = [
  'Beli bakso di pasar lama,\nJangan lupa pakai sambal terasi.\nJangan cuma lihat dari nama,\nSiapa tahu jodohmu ada di grup ini.',
  'Jalan-jalan ke kota Tua,\nPulangnya beli gorengan hangat.\nBuat kamu yang lagi berdua,\nSemoga dompetnya tetap kuat.',
  'Makan mangga di tepi kali,\nBuahnya manis jatuh ke tanah.\nKatanya sih udah lupa sekali,\nPas lihat fotonya malah gelisah.',
  'Naik sepeda ke rumah Ani,\nDi jalan ketemu kucing belang.\nUdah niat tidur jam sembilan ini,\nMalah scroll HP sampe terang.',
  'Beli es teh di warung Mbak Yanti,\nTambahin es biar makin dingin.\nWalau chatku jarang diganti,\nAku tetap santuy dan nggak bikin bising.',
  'Ada burung terbang ke awan,\nHinggap sebentar di pohon jati.\nPunya teman kadang nyebelin,\nTapi kalau nggak ada sepi di hati.',
  'Ke minimarket beli roti tawar,\nNemu promo malah kalap semua.\nNiat hati cuma mau keluar,\nPulang-pulang kantong bolong dua.',
  'Pagi-pagi minum kopi hitam,\nDitemani pisang goreng satu.\nBuat kamu yang lagi diam,\nCoba senyum dikit buat aku.',
  'Ikan lele berenang di kolam,\nDisambar bebek di pinggir batu.\nUcapan manis di tengah malam,\nKadang cuma kode pengen sesuatu.',
  'Beli kerupuk di warung Pak Jono,\nDimakan bareng nasi goreng.\nJangan kebanyakan gaya kayak pro,\nPas main game malah sering ngelag bareng.',
  'Pergi ke pantai melihat ombak,\nBawa tikar duduk berempat.\nChat udah panjang kayak ceramah,\nEh dibalesnya cuma "oke" singkat.',
  'Tanam mawar di halaman rumah,\nDisiram pagi biar berbunga.\nKalau hidupmu lagi terasa susah,\nIngat masih ada mie instan di dapur sana.',
  'Beli tahu bulat lima ratusan,\nDigoreng dadakan bikin ngiler.\nJodoh itu nggak usah dikejar-kejar,\nYang penting mandi dulu biar makin keren.',
  'Minum jus alpukat pakai cokelat,\nSambil nonton film sampai larut.\nCinta itu bukan soal cepat lambat,\nTapi siapa yang stay pas kita lagi kalut.',
  'Ke pasar Minggu beli semangka,\nDipotong rapi merah warnanya.\nNiat hati cuma mau menyapa,\nTaunya malah kebawa perasaan juga.',
  'Naik ojek lewat jalan tikus,\nTiba-tiba hujan turun deras.\nMau nembak takut ditolak halus,\nUdah jadi teman tapi rasanya panas.',
  'Bawa payung warna biru,\nKetemu teman di simpang tiga.\nKalau kamu merasa rindu,\nBilang aja jangan cuma dipendam aja.',
  'Pagi cerah burung bernyanyi,\nUdara sejuk bikin senang.\nJangan suka begadang tiap hari,\nNanti mata panda susah hilang.',
  'Masak sayur bayam campur jagung,\nDimakan hangat bareng tempe.\nJangan suka jadi orang yang bingung,\nHidup dijalani aja biar nggak capek.',
  'Beli pisang di depan toko,\nDimasak jadi kolak manis.\nDulu bilang cuma teman bro,\nSekarang malah manggil sayang terus.',
  'Pergi ke Bandung naik kereta,\nLihat pemandangan indah sekali.\nTak usah sedih soal cinta,\nMakan enak dulu nanti bahagia lagi.',
  'Ada katak melompat tinggi,\nJatuh ke kolam bikin cipratan.\nGajian masih lama sekali,\nTapi keinginan udah bikin antrean.',
  'Beli sepatu warna putih,\nDipakai jalan langsung kotor.\nJangan terlalu lama sedih,\nMending ngakak bareng di grup ini, bro!',
  'Duduk santai di bawah pohon,\nDengerin lagu sambil melamun.\nKalau lagi banyak pikiran,\nIstirahat dulu jangan terlalu tegang.',
  'Beli martabak rasa keju,\nDimakan bareng pas malam minggu.\nWalaupun jarak kita begitu jauh,\nSemoga doa selalu menyatu.',
  'Main layangan putus benangnya,\nNyangkut di pohon tinggi sekali.\nKalau dia sudah ada yang punya,\nMundur pelan aja cari yang asli.',
  'Makan rendang pakai nasi hangat,\nNambah dua piring belum kenyang.\nSemangat terus jangan patah semangat,\nMasa depan cerah udah menunggu di depan.',
  'Ke sekolah lupa bawa pena,\nPinjam teman eh nggak dibalikin.\nKatanya sih hatinya baik semua,\nTapi kalau ditagih utang langsung ngilang.',
  'Beli durian di pinggir jalan,\nBaunya harum sampe ke rumah.\nJangan suka nyimpan penyesalan,\nAmbil hikmahnya biar hati lega.',
  'Naik perahu dayung pelan,\nMelihat ikan di air jernih.\nKalau aku punya kesalahan,\nMaafin ya jangan disimpan lebih.',
  'Beli cendol di dekat taman,\nRasanya segar bikin melek.\nJangan cuma jadi pengamat di chat,\nIkut nimbrung biar suasana makin asik.',
  'Berlari pagi keliling lapangan,\nNapas ngos-ngosan keringat deras.\nTetaplah jadi diri sendiri di depan,\nKarena versi aslimu jauh lebih berkelas.'
];

const PUISI_LIST = [
  'Di antara riuhnya dunia yang tak berhenti berlari,\nAku belajar diam dan menikmati jeda.\nTak semua hal harus segera dimengerti,\nBeberapa cukup dijalani dengan rasa percaya.',
  'Malam selalu punya cara sendiri untuk bercerita,\nLewat sunyi yang pelan-pelan menyapa dada.\nAda nama yang tak lagi kuucap di doa,\nNamun diam-diam tetap kuberi ruang di sana.',
  'Hujan turun tanpa meminta izin pada langit,\nSeperti rindu yang datang tanpa mengetuk pintu.\nBasah memang, dingin memang,\nTapi anehnya selalu bikin tenang.',
  'Kita semua adalah pengelana yang sedang belajar,\nJatuh berkali-kali bukan berarti gagal total.\nSetiap luka cuma cara semesta mengajar,\nBahwa hatimu jauh lebih kuat dari yang kau kenal.',
  'Kopi di meja sudah mulai dingin,\nSeperti obrolan kita yang tak lagi sehangat dulu.\nTak apa, beberapa pertemuan memang ditakdirkan singkat,\nHanya untuk jadi pelajaran yang tak terlupakan.',
  'Langit senja hari ini berwarna jingga,\nMengingatkanku bahwa akhir juga bisa indah.\nTak perlu takut menutup satu bab lama,\nSebab halaman baru selalu siap kau tulis lagi.',
  'Ada senyum yang lahir dari lelah yang disimpan,\nAda tawa yang menutupi badai di dalam pikiran.\nJika hari ini terasa terlalu berat,\nBerhentilah sebentar — kau tetap manusia hebat.',
  'Angin malam berbisik pelan di sela jendela,\nMembawa pulang semua lelah dari perjalanan jauh.\nTutup matamu, biarkan esok tetap menjadi rahasia,\nMalam ini cukup syukuri bahwa kau masih utuh.',
  'Waktu berjalan tanpa pernah menoleh ke belakang,\nMeninggalkan jejak tawa di sudut-sudut ingatan.\nJangan habiskan hari hanya untuk menyesali yang hilang,\nPeluk yang ada sebelum ia ikut jadi kenangan.',
  'Di balik jendela kaca yang berembun,\nKutulis namamu lalu kuhapus lagi.\nBukan karena aku tak lagi peduli,\nHanya saja aku mulai belajar ikhlas sendiri.',
  'Aku tak mencari yang paling sempurna di dunia ini,\nCukup seseorang yang tak pergi saat hari sedang sunyi.\nYang mau tertawa di hal-hal sederhana,\nDan menggenggam erat saat dunia terasa gila.',
  'Pagi datang dengan cahaya tipis yang hangat,\nSeolah berkata: "Ayo coba sekali lagi hari ini."\nTak harus langsung hebat dan cepat,\nMelangkah pelan pun tetap sampai ke tujuan nanti.',
  'Sebuah puisi singkat buat yang lagi baca:\nHidup memang kadang kayak WiFi tetangga,\nKelihatan dekat tapi susah dijangkau.\nYang penting tetap tersenyum dan jangan lupa makan!',
  'Lautan mengajarkan kita soal ketenangan,\nBahwa meski di dalam penuh gelombang,\nPermukaannya tetap bisa memantulkan cahaya bulan.\nBegitulah hati yang sudah belajar berdamai.',
  'Tak ada bintang yang bersinar tanpa gelap,\nTak ada pelangi yang hadir tanpa hujan.\nMaka biarkan badai ini lewat perlahan,\nKelak kau akan tersenyum mengingat ketabahanmu.',
  'Kadang kita bukan butuh jawaban yang panjang,\nBukan juga nasihat dari ratusan buku.\nKita hanya butuh seseorang yang duduk di samping,\nDan berkata pelan: "Aku dengerin kok, ceritain aja."',
  'Jejak kaki di pasir mudah terhapus ombak,\nNamun kenangan baik selalu menetap di hati.\nJadilah alasan seseorang tersenyum hari ini,\nSekecil apa pun kebaikan yang kau beri.',
  'Bunga tidak pernah memaksa dirinya mekar lebih cepat,\nIa hanya setia menyerap air dan cahaya matahari.\nKau pun tak perlu terburu-buru mengejar semua orang,\nWaktumu akan tiba dengan cara yang paling indah.',
  'Di sudut kota yang lampu-lampunya mulai padam,\nAku berterima kasih pada diri sendiri.\nKarena sudah bertahan sejauh ini tanpa menyerah,\nMeski berkali-kali hampir lelah dan ingin berhenti.',
  'Kita bertemu sebagai dua orang asing,\nTertawa seolah sudah saling mengenal sejak lama.\nJika suatu hari langkah kita harus terpisah,\nTerima kasih sudah pernah jadi bagian terbaik cerita.'
];

const FAKTA_UNIK_LIST = [
  'Madu asli tidak pernah basi. Para arkeolog pernah menemukan pot madu berusia 3.000 tahun di makam Mesir kuno dan masih aman dimakan.',
  'Gurita punya tiga jantung dan darahnya berwarna biru karena mengandung tembaga, bukan zat besi seperti manusia.',
  'Secara botani, pisang sebenarnya termasuk buah berry, sedangkan stroberi justru bukan!',
  'Satu hari di planet Venus lebih lama daripada satu tahunnya karena rotasi Venus sangat lambat.',
  'Hiu sudah ada di bumi lebih lama dari pohon — sekitar 400 juta tahun yang lalu!',
  'Jantung udang terletak di bagian kepalanya.',
  'Awan rata-rata yang terlihat ringan di langit ternyata bisa punya berat lebih dari 500 ton.',
  'Kucing tidak bisa merasakan rasa manis karena tidak memiliki reseptor rasa manis di lidahnya.',
  'Menara Eiffel bisa bertambah tinggi hingga sekitar 15 cm saat musim panas karena pemuaian besi.',
  'Sidik jari koala sangat mirip dengan sidik jari manusia, bahkan bisa membingungkan pemeriksaan di bawah mikroskop.',
  'Otak manusia menggunakan sekitar 20% dari total energi tubuh meski beratnya cuma sekitar 2% dari berat badan.',
  'Cahaya matahari membutuhkan waktu sekitar 8 menit 20 detik untuk sampai ke bumi.',
  'Kuda laut adalah satu-satunya spesies di mana pejantannya yang mengandung dan melahirkan anak.',
  'Semut tidak pernah tidur seperti manusia — mereka cuma istirahat singkat sekitar 1 menit ratusan kali sehari.',
  'Dalam satu hari, jantung manusia berdetak sekitar 100.000 kali.',
  'Pinguin punya kelenjar khusus di dekat mata yang bisa menyaring garam dari air laut.',
  'Hujan di planet Saturnus dan Jupiter diperkirakan mengandung kristal berlian!',
  'Suara bebek yang "kwek-kwek" tetap bisa bergema — anggapan bahwa tidak bergema cuma mitos.',
  'Cokelat dulu pernah digunakan sebagai mata uang oleh bangsa Aztec dan Maya kuno.',
  'Air panas bisa membeku lebih cepat daripada air dingin dalam kondisi tertentu, fenomena ini disebut efek Mpemba.',
  'Kupu-kupu merasakan makanan menggunakan kakinya.',
  'Jumlah bintang di alam semesta yang teramati jauh lebih banyak daripada seluruh butiran pasir di semua pantai di bumi.',
  'Gajah adalah salah satu dari sedikit hewan yang tidak bisa melompat.',
  'Tulang terkuat di tubuh manusia adalah tulang paha (femur).',
  'Mimpi biasanya terlupakan 90% dalam 10 menit pertama setelah bangun tidur.',
  'Kelelawar adalah satu-satunya mamalia yang bisa terbang secara sejati.',
  'Siput bisa tidur terus-menerus hingga 3 tahun jika cuaca terlalu kering.',
  'Indonesia adalah negara kepulauan terbesar di dunia dengan lebih dari 17.000 pulau.',
  'Burung kolibri adalah satu-satunya burung yang bisa terbang mundur.',
  'Warna asli kotak hitam (black box) di pesawat sebenarnya oranye terang agar mudah ditemukan.',
  'Rasa lapar membuat otak lebih mudah marah karena kadar gula darah turun (istilah populernya "hangry").',
  'Lidah manusia memiliki cetakan unik seperti sidik jari — tidak ada dua orang yang identik.',
  'Jerapah punya lidah berwarna biru-hitam sepanjang hampir 50 cm untuk melindunginya dari terik matahari.',
  'Satu sendok teh bintang neutron memiliki berat sekitar 6 miliar ton!',
  'Lumba-lumba tidur dengan hanya separuh otaknya yang istirahat supaya tetap bisa bernapas.',
  'Sebagian besar debu di rumah ternyata berasal dari sel kulit mati manusia yang terkelupas.',
  'Pohon tertinggi di dunia (Hyperion) tingginya mencapai lebih dari 115 meter.',
  'Hewan yang paling banyak membunuh manusia di dunia setiap tahun bukan hiu atau singa, tapi nyamuk.',
  'Kata "robot" berasal dari bahasa Ceko "robota" yang berarti kerja paksa.',
  'Kura-kura bisa bernapas sebagian melalui bagian belakang tubuhnya saat hibernasi di bawah air.'
];

const KATA_BIJAK_LIST = [
  'Jangan membandingkan halaman pertama hidupmu dengan halaman seratus milik orang lain.',
  'Orang yang tenang saat badai adalah orang yang sudah belajar mengendalikan pikirannya sendiri.',
  'Tidak apa-apa berjalan pelan, asal jangan pernah berhenti melangkah.',
  'Kadang kita harus kehilangan sesuatu yang kita inginkan agar bisa menerima sesuatu yang jauh lebih baik.',
  'Waktu tidak bisa dibeli kembali, jadi habiskan untuk hal dan orang yang benar-benar berarti.',
  'Disiplin sering terasa membosankan, tapi penyesalan jauh lebih menyakitkan.',
  'Jangan menjelaskan dirimu kepada orang yang sejak awal sudah berniat salah paham.',
  'Istirahat bukan tanda menyerah; itu cara tubuhmu mengisi tenaga untuk ronde berikutnya.',
  'Ketenangan pikiran adalah bentuk kekayaan yang paling mahal.',
  'Berbuat baiklah tanpa mengharap pujian, karena kebaikan selalu menemukan jalan pulang.',
  'Tidak semua peluang harus diambil, dan tidak semua pertengkaran harus dimenangkan.',
  'Lebih baik jujur meski pahit daripada manis tapi penuh kebohongan.',
  'Versi terbaik dirimu sedang dibangun dari kebiasaan kecil yang kau lakukan setiap hari.',
  'Jangan terlalu keras pada dirimu sendiri — kau juga baru pertama kali menjalani hidup ini.',
  'Orang hebat bukan yang tak pernah jatuh, tapi yang selalu bangkit setiap kali tersungkur.',
  'Mulailah sebelum kau merasa siap, karena kesiapan sejati datang sambil berjalan.',
  'Fokus pada apa yang bisa kau kendalikan, lepaskan sisanya agar hatimu ringan.',
  'Uang memang bukan segalanya, tapi punya tabungan bikin tidur jauh lebih nyenyak.',
  'Jangan mengorbankan kesehatan demi pekerjaan, karena kesehatan adalah modal utamamu.',
  'Hargai orang yang tetap ada di sisimu saat kau tidak punya apa-apa.',
  'Sabar bukan berarti pasrah, melainkan tetap tenang sambil terus berikhtiar.',
  'Memaafkan orang lain bukan untuk mereka, tapi untuk membebaskan hatimu sendiri.',
  'Kegagalan hanya benar-benar terjadi ketika kau memutuskan berhenti mencoba.',
  'Jaga lisanmu saat marah, karena kata-kata lebih lama membekas daripada luka fisik.',
  'Terkadang jawaban terbaik untuk drama adalah diam dan melangkah pergi.',
  'Sukses tidak datang dalam semalam, tapi dari ketekunan yang sering tak terlihat orang lain.',
  'Belajarlah bersyukur atas hal kecil, karena dari sanalah bahagia besar bermula.',
  'Pilih lingkaran pertemanan yang mendukungmu tumbuh, bukan yang menjatuhkanmu.',
  'Tidak perlu disukai semua orang, cukup disukai orang yang tulus dan dirimu sendiri.',
  'Masa lalu adalah pelajaran, bukan tempat tinggal.',
  'Rasa takut biasanya jauh lebih besar di dalam pikiran daripada di kenyataan.',
  'Bekerja keras itu penting, tapi bekerja cerdas dan menjaga mental jauh lebih penting.',
  'Jatuh cinta dengan proses akan membuat hasil datang sebagai bonus.',
  'Jangan menunggu mood bagus untuk bertindak; mulailah dulu, mood akan mengikuti.',
  'Kebahagiaan bukan ketika semua masalah hilang, tapi ketika kau tetap mampu tersenyum di tengahnya.',
  'Tindakan kecil hari ini jauh lebih bernilai daripada rencana besar yang terus ditunda.',
  'Kualitas hidupmu sangat ditentukan oleh kualitas pikiran yang kau beri makan setiap hari.',
  'Beri ruang bagi dirimu untuk berubah menjadi lebih baik tanpa merasa bersalah pada masa lalu.',
  'Keberanian sejati adalah tetap melangkah meski tanganmu sedikit gemetar.',
  'Setiap hari adalah kesempatan baru untuk menjadi versi dirimu yang lebih bijak dari kemarin.'
];

const ARTI_MIMPI_LIST = [
  'Mimpi dikejar anjing: tandanya kamu lagi menghindari tanggung jawab atau ada teman yang nagih janji lama (canda, bisa juga sinyal cemas).',
  'Mimpi gigi copot: katanya mau ada perubahan besar atau cuma tanda semalam tidurmu kegigit bantal terlalu keras.',
  'Mimpi ketemu mantan: bukan berarti dia kangen, otakmu cuma lagi nge-archive file lama biar RAM nggak penuh.',
  'Mimpi jatuh dari tempat tinggi: tubuhmu lagi kaget pas masuk fase tidur dalam, biasanya karena kecapekan atau stres ringan.',
  'Mimpi dapat uang banyak: pertanda semangat cari rezeki lagi tinggi — tapi pas bangun jangan lupa tetep kerja ya!',
  'Mimpi terbang bebas di langit: menandakan kamu lagi ingin bebas dari tekanan dan beban pikiran belakangan ini.',
  'Mimpi ujian padahal udah lulus: otakmu lagi ngingetin ada hal penting yang merasa belum kamu persiapkan maksimal.',
  'Mimpi melihat air jernih: pertanda baik! Hati dan pikiranmu lagi menuju fase yang lebih tenang dan jernih.',
  'Mimpi makan enak sepuasnya: kemungkinan besar kamu tidur dalam keadaan laper, bangun-bangun langsung cari mie instan.',
  'Mimpi digigit ular: menurut primbon ada seseorang yang diam-diam memperhatikanmu; bisa rezeki, bisa juga gebetan!',
  'Mimpi tersesat di jalan asing: kamu lagi bingung menentukan pilihan penting, coba tenang dulu sebelum ambil keputusan.',
  'Mimpi tertawa terbahak-bahak: hati-hati, kadang mimpi kebalikannya — jadi siapin tisu sekaligus humor biar tetap santuy.',
  'Mimpi rumah kebanjiran: bisa melambangkan emosi yang meluap-luap atau pertanda rezeki deras masuk (asal bukan tagihan).',
  'Mimpi telat datang ke acara penting: kamu lagi takut mengecewakan orang terdekat atau terlalu perfeksionis akhir-akhir ini.',
  'Mimpi nemu kucing lucu: pertanda bakal ada kejutan kecil yang bikin harimu lebih hangat dan menyenangkan.',
  'Mimpi menangis di tengah keramaian: tandanya ada perasaan terpendam yang butuh kamu ceritakan ke orang yang dipercaya.',
  'Mimpi ketemu artis idola: kreativitas & rasa percaya dirimu lagi naik! Manfaatkan buat berkarya.',
  'Mimpi HP hilang: simbol kamu terlalu bergantung pada komunikasi atau takut ketinggalan kabar penting.',
  'Mimpi naik gunung sampai puncak: sebentar lagi usaha panjangmu akan membuahkan hasil manis yang membanggakan.',
  'Mimpi berenang di laut luas: melambangkan keberanianmu menghadapi tantangan baru yang lebih besar.',
  'Mimpi potong rambut: tandanya kamu siap melepas masa lalu dan membuka lembaran hidup yang baru.',
  'Mimpi hujan deras di malam hari: simbol pembersihan hati — masalah yang bikin sesak perlahan bakal mereda.',
  'Mimpi lupa pakai baju di tempat umum: klasik! Tanda lagi merasa rentan atau takut dinilai orang lain.',
  'Mimpi melihat pelangi: kabar baik! Harapan yang sempat redup akan segera menemukan jalannya.',
  'Mimpi jalan kaki jauh banget: menandakan proses panjang yang sedang kamu jalani, sabar sedikit lagi sampai tujuan.',
  'Mimpi dikasih bunga: pertanda ada apresiasi atau rasa sayang dari orang di sekitarmu yang mungkin tak terucap.',
  'Mimpi dikejar hantu tapi nggak bisa lari: biasanya stres menumpuk; coba atur jam tidur dan kurangi begadang.',
  'Mimpi naik pesawat: cita-cita besar sedang tumbuh di pikiranmu — saatnya bikin langkah nyata pertama!',
  'Mimpi kura-kura atau hewan lambat: semesta berbisik "nggak perlu buru-buru, konsisten aja pasti nyampe."',
  'Mimpi nonton konser ramai: kamu lagi kangen hiburan dan butuh waktu quality time bareng teman-teman.'
];

const CEK_JIN_LIST = [
  'Jin Tomang Cabang WiFi — hobinya nyolong sinyal tetangga pas jam 12 malem.',
  'Jin Sultan Gabut — kerjanya cuma scroll e-commerce tapi nggak pernah checkout.',
  'Jin Rebahan Abadi — paling alergi sama kalimat "ayo mandi & produktif".',
  'Jin Kopi Susu Gula Aren — nggak bisa ngapa-ngapain sebelum kena es kopi.',
  'Jin Penunggu Kulkas — tiap tengah malam ngecek kulkas padahal isinya tetep air putih.',
  'Jin Overthinking 5G — masalah sekecil kerupuk melempem dipikirin sampe 3 hari.',
  'Jin Tukang Ghosting — muncul 2 detik, ilang 2 minggu, balik cuma bilang "eh maaf ketiduran".',
  'Jin Stiker Receh — koleksinya lebih banyak daripada chat penting di HP.',
  'Jin Salah Kirim — spesialis kirim stiker kocak ke grup keluarga besar.',
  'Jin Diskon Tanggal Kembar — matanya langsung merah tiap jam 00:00 promo mulai.',
  'Jin Mie Instan Jam 2 Pagi — kalau udah lapar imannya goyah seketika.',
  'Jin Pengamat Grup (CCTV) — selalu baca semua chat tapi nggak pernah nimbrung.',
  'Jin Tukang Bilang "OTW" — padahal baru bangun tidur dan handuk aja belum disentuh.',
  'Jin Alarm 15 Kali — pasang alarm dari jam 5 pagi, bangunnya tetep jam 8.',
  'Jin Penunggu Charger — panik luar biasa begitu baterai HP turun ke 29%.',
  'Jin Baperan Santuy — bilangnya "nggak apa-apa", tapi hatinya lagi konser lagu galau.',
  'Jin Pembawa Hoki — ke mana-mana selalu dapet parkiran kosong dan gorengan paling gede.',
  'Jin Pengkoleksi Tab Browser — buka 47 tab Chrome dan semua katanya "penting banget".',
  'Jin Karaoke Kamar Mandi — suaranya merdu di kamar mandi, fals di dunia nyata.',
  'Jin Raja Promo Ongkir — rela beli barang tambahan Rp15.000 demi hemat ongkir Rp5.000.',
  'Jin Anti-Spill — mukanya polos tapi tahu semua gosip terbaru di seantero grup.',
  'Jin Penjaga Dompet — teriak keras setiap kali majikannya hampir beli barang nggak penting.',
  'Jin Mode Pesawat — kalau udah capek sosial langsung ngilang tanpa pamit.',
  'Jin Tukang Ngemil — mulut nggak bisa diem padahal baru makan nasi 20 menit lalu.',
  'Jin Nostalgia — tiba-tiba kangen masa sekolah padahal dulu paling sering ngeluh PR.',
  'Jin Paling Sabar — tetep kalem walau sinyal ilang pas lagi di titik paling seru game.',
  'Jin Penunggu Kasur — memiliki gravitasi 10x lipat di hari Senin pagi.',
  'Jin Pembisik "Check Out Aja" — dalang utama di balik saldo e-wallet yang sering kritis.',
  'Jin Sok Sibuk — buka tutup aplikasi yang sama 12 kali padahal nggak ada notif.',
  'Jin Berwibawa — auranya keren banget, bikin orang sungkan kalau mau ngutang.',
  'Jin Detektif Stalking — bisa nemu akun asli cuma dari bayangan gelas di foto story.',
  'Jin Penyebar Tawa — keberadaannya selalu bikin suasana chat yang garing jadi pecah!'
];

function handleFunExtraCommand(ctx, rawCmd, argsText, userDisplayName) {
  const cmd = String(rawCmd || '').toLowerCase();
  if (!FUN_EXTRA_COMMANDS.has(cmd)) return null;

  if (cmd === 'cekganteng') {
    const target = resolveTargetName(ctx, argsText, userDisplayName);
    const verdict = pickNoRepeat('cekganteng', GANTENG_VERDICTS);
    return ctx.reply(`😎 CEK GANTENG\n\nNama: ${target}\nHasil: ${verdict}`);
  }
  if (cmd === 'cekcantik') {
    const target = resolveTargetName(ctx, argsText, userDisplayName);
    const verdict = pickNoRepeat('cekcantik', CANTIK_VERDICTS);
    return ctx.reply(`💅 CEK CANTIK\n\nNama: ${target}\nHasil: ${verdict}`);
  }
  if (cmd === 'cekimut') {
    const target = resolveTargetName(ctx, argsText, userDisplayName);
    const verdict = pickNoRepeat('cekimut', IMUT_VERDICTS);
    return ctx.reply(`🥺 CEK IMUT\n\nNama: ${target}\nHasil: ${verdict}`);
  }
  if (cmd === 'cekjin') {
    const target = resolveTargetName(ctx, argsText, userDisplayName);
    const jin = pickNoRepeat('cekjin', CEK_JIN_LIST);
    return ctx.reply(`🧞 CEK JIN PENDAMPING\n\nNama: ${target}\nJin: ${jin}`);
  }
  if (cmd === 'artimimpi') {
    const topic = String(argsText || '').trim();
    if (!topic) {
      const meaning = pickNoRepeat('artimimpi', ARTI_MIMPI_LIST);
      return ctx.reply(`🌙 ARTI MIMPI HARI INI\n\n${meaning}`);
    }
    const words = topic
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !['mimpi', 'yang', 'dan', 'atau', 'dengan', 'di', 'ke', 'dari', 'naik', 'lihat', 'melihat', 'dapat', 'ada', 'jadi', 'masuk', 'keluar', 'bisa', 'pakai', 'buat', 'lagi', 'sama', 'mau', 'akan'].includes(w));
    const matched = words.length
      ? ARTI_MIMPI_LIST.filter((entry) => {
          const head = entry.split(':')[0].toLowerCase();
          return words.some((w) => head.includes(w));
        })
      : [];
    const generalFallbacks = [
      'Menurut tafsir mimpi modern, mimpi ini menggambarkan ada emosi atau harapan terpendam yang sedang kamu proses belakangan ini.',
      'Pertanda kamu lagi butuh istirahat cukup dan jeda sebentar dari rutinitas biar pikiran kembali segar!',
      'Simbol perubahan suasana hati: ada hal baru yang pelan-pelan mendekat, jadi tetap tenang dan siap-siap ya.',
      'Bisa jadi otakmu cuma merangkum potongan aktivitas & pikiran acak kemarin, atau sinyal agar kamu lebih peka sama orang sekitar.',
      'Kalau suasananya terasa bikin tegang di mimpi, biasanya justru kebalikannya di dunia nyata: masalah yang ada bakal segera menemukan jalan keluar.'
    ];
    const meaning = matched.length
      ? pickNoRepeat('artimimpi_match', matched)
      : pickNoRepeat('artimimpi_gen', generalFallbacks);
    return ctx.reply(`🌙 ARTI MIMPI: ${topic}\n\n${meaning}`);
  }
  if (cmd === 'pantun') {
    const p = pickNoRepeat('pantun', PANTUN_LIST);
    return ctx.reply(`🎭 PANTUN SPIDERIZ\n\n${p}`);
  }
  if (cmd === 'puisi') {
    const p = pickNoRepeat('puisi', PUISI_LIST);
    return ctx.reply(`🌙 PUISI SINGKAT\n\n${p}`);
  }
  if (cmd === 'faktaunik') {
    const f = pickNoRepeat('faktaunik', FAKTA_UNIK_LIST);
    return ctx.reply(`🧠 FAKTA UNIK\n\n${f}`);
  }
  if (cmd === 'katabijak') {
    const k = pickNoRepeat('katabijak', KATA_BIJAK_LIST);
    return ctx.reply(`📜 KATA BIJAK\n\n"${k}"`);
  }
  return null;
}

module.exports = {
  FUN_EXTRA_COMMANDS,
  handleFunExtraCommand
};
