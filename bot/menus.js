const WELCOME_TEXT = `halo selamat datang di SPIDERIZ BOT, ketik ".menu" untuk melihat semua menu
bot dibuat oleh faiz @istamina`;

const LIMIT_EXHAUSTED_TEXT = 'maaf limit kamu sudah habis, tunggu 24 jam untuk riset limit atau beli limit ke owner faiz @istamina';

function formatMeText(user, isOwnerFlag) {
  const name = isOwnerFlag ? 'Faiz' : (user.name || 'Pengguna');
  const uname = isOwnerFlag
    ? '@istamina'
    : (user.push_name ? `@${user.push_name}` : '-');
  const limitVal = Number(user.limit_count ?? 100);
  const coinVal = Number(user.coin ?? 0);
  const postinganVal = Number(user.total_postingan ?? 0);
  const giftVal = Number(user.total_gift ?? 0);
  const roleVal = isOwnerFlag ? 'OWNER' : 'MEMBER';

  return `👤 ${name}
🕸 ${uname}
🔥 ${limitVal} limit
🪙 ${coinVal} coin
💥 ${postinganVal}
🎁 ${giftVal}
👑 ${roleVal}`;
}

function getMainMenu(user, isOwnerFlag) {
  const name = isOwnerFlag ? 'Faiz' : (user.name || 'Pengguna');
  const uname = isOwnerFlag
    ? '@istamina'
    : (user.push_name ? `@${user.push_name}` : '-');
  const limitVal = Number(user.limit_count ?? 100);
  const coinVal = Number(user.coin ?? 0);
  const roleVal = isOwnerFlag ? 'OWNER' : 'MEMBER';

  return `🕸️ PROFIL BOT

👤 ${name}
🕸 ${uname}
🔥 ${limitVal} limit
🪙 ${coinVal} coin
👑 ${roleVal}

DAFTAR MENU SPIDERIZ BOT:
.menu download
.menu game
.menu grup
.menu fun
.menu stiker
.menu anonymous
.menu ai
.menu owner

bot dibuat oleh faiz @istamina`;
}

const MENU_DOWNLOAD = `MENU DOWNLOAD
.instagram (link)
.tiktok (link)
.spotify (link)
.youtube (link)
.facebook (link)
.threads (link)
.x (link)
.capcut (link)
.am (link)
.pinterest (link)

Cara pakai: .tiktok <link>
Bisa foto, video, reels, sesuai link yang dikirim.
Tanpa watermark semua.
Untuk video, reply video dengan .toaudio untuk download audionya.`;

const MENU_GAME = `MENU GAME
.ww (khusus grup)
.family100
.susunkata
.sambungkata
.truthordare
.akinator
.caklontong
.abclimadasar
.mejikuhibiniu
.tebakkpop
.tebaklagukpop
.tebaklagu
.tebaknegara
.tebakkota
.tebakanime
.tebakbom
.tebakbendera
.tebakgambar
.tebakhewan
.tebakaktorindo

Menang game = +50 coin
Kalah = +1 coin
Jawab langsung di chat, ketik .nyerah kalau menyerah.`;

const MENU_GRUP = `MENU GRUP
.afk
.add
.acc
.open
.close
.mulaiabsen
.cekabsen
.linkgrup
.listadmin
.tagme
.me
.totalmember
.sider
.daftarhbd
.listdaftarhbd
.hidetag
.pinchat
.unpinchat`;

const MENU_FUN = `MENU FUN
.jadian
.pasangantoday
.cekkhodam
.kuisrandom
.kuismatematika
.kuisislami
.santet
.siapakahaku
.alay
.couplegc
.listcouplegc
.tarot
.artinama
.ramalancinta
.ramalanjodoh
.zodiak`;

const MENU_STIKER = `MENU STIKER
.brat
.bratvid
.qc (teks) (warna)
.stikerteksip (teks / reply chat)
.emojimix
.stiker
.wm
.toimage
.attp
.ttp

WM Stiker: SPIDERIZ BOT ON TELEGRAM @spideriz_bot`;

const MENU_ANONYMOUS = `MENU ANONYMOUS
.start
.leave
.stop
.next

Sistemnya kaya bot anonymous di Telegram.
Khusus chat pribadi bot aja.
Ketik .start untuk cari pasangan, chat kamu diteruskan tanpa nama.
Ketik .leave / .stop untuk berhenti, .next untuk ganti pasangan.`;

const MENU_AI = `MENU AI
.ngobrolai
.buatlagu`;

const MENU_OWNER = `MENU OWNER
.broadcastbot
.broadcastgrup
.leaderboarduser
.leaderboardgrup
.tflimit`;

module.exports = {
  WELCOME_TEXT,
  LIMIT_EXHAUSTED_TEXT,
  formatMeText,
  getMainMenu,
  MENU_DOWNLOAD,
  MENU_GAME,
  MENU_GRUP,
  MENU_FUN,
  MENU_STIKER,
  MENU_ANONYMOUS,
  MENU_AI,
  MENU_OWNER
};
