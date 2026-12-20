const WELCOME_TEXT = `HALO SPIDERIZ BOT DISINI, ketik .menu untuk melihat semua menu
tapi sebelum itu wajib masuk ke channel info bot dulu:
https://t.me/spiderizbotinfo
kalo ga masuk bot gabakal bisa di gunakan, sekian dan terimakasi, enjoyyy`;

const LIMIT_EXHAUSTED_TEXT = 'maaf limit kamu sudah habis, tunggu 24 jam untuk riset limit atau beli limit ke owner faiz @istamina';

function formatMeText(user, isOwnerFlag) {
  const uid = String(user.id || '');
  const name = user.name || (isOwnerFlag ? 'faiz' : 'Pengguna');
  const uname = user.push_name
    ? `@${user.push_name}`
    : (isOwnerFlag ? '@istamina' : '-');
  const limitDisplay = isOwnerFlag ? 'Unlimited' : `${Number(user.limit_count ?? 100)} limit`;
  const coinDisplay = isOwnerFlag ? 'Unlimited' : `${Number(user.coin ?? 0)} coin`;
  const roleVal = isOwnerFlag ? 'OWNER' : 'MEMBER';

  return `🕸️ PROFIL BOT

👤 nama: ${name}
🕸 username: ${uname}
⚡ ID: ${uid}
🔥 limit: ${limitDisplay}
🪙 coin: ${coinDisplay}
👑 ${roleVal}`;
}

function getMainMenu(user, isOwnerFlag) {
  const uid = String(user.id || '');
  const name = user.name || (isOwnerFlag ? 'faiz' : 'Pengguna');
  const uname = user.push_name
    ? `@${user.push_name}`
    : (isOwnerFlag ? '@istamina' : '-');
  const limitDisplay = isOwnerFlag ? 'Unlimited' : `${Number(user.limit_count ?? 100)} limit`;
  const coinDisplay = isOwnerFlag ? 'Unlimited' : `${Number(user.coin ?? 0)} coin`;
  const roleVal = isOwnerFlag ? 'OWNER' : 'MEMBER';

  return `🕸️ PROFIL BOT

👤 nama: ${name}
🕸 username: ${uname}
⚡ ID: ${uid}
🔥 limit: ${limitDisplay}
🪙 coin: ${coinDisplay}
👑 ${roleVal}

DAFTAR MENU SPIDERIZ BOT:
.menu download
.menu game
.menu grup
.menu fun
.menu stiker
.menu anonymous
.menu random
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
.lagu (judul)

Cara pakai: .tiktok <link> atau .lagu <judul>
Bisa foto, video, reels, sesuai link yang dikirim, atau download audio lagu full.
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
.absen
.cekabsen
.hapusabsen
.linkgrup
.listadmin
.tagme
.me
.totalmember
.sider
.daftarhbd
.listdaftarhbd
.hapushbd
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
.alaykata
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
.qc (warna) (teks)
.stikerteksip (teks / reply chat)
.stikerteksip2 (teks / reply chat)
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

const MENU_RANDOM = `MENU RANDOM
.buylimit
.buycoin
/buatgiveaway
.buatdaget
.buatdagetch
.laporan
.saran
.reqfitur

Harga Limit / Coin (QRIS Otomatis):
200 = 200
500 = 500
1000 = 1.000 (Max 1000)

Cara pakai:
• Ketik .buylimit 200 atau .buycoin 500 -> kirim bukti bayar QRIS untuk dicek otomatis!
• Ketik /buatgiveaway di chat pribadi bot untuk bikin giveaway real-time!
• Ketik /buatdaget <link daget> <jumlah slot> untuk lindungi link Dana Kaget!
• Ketik /buatdagetch <link daget> <jumlah slot> <@channel/link> untuk DANA Kaget khusus subs channel!
• Ketik .laporan <pesan>, .saran <pesan>, atau .reqfitur <pesan> untuk kirim langsung ke owner faiz!`;

const MENU_AI = `MENU AI
.ngobrolai
.buatlagu`;

const MENU_OWNER = `MENU OWNER
.broadcastbot
.broadcastgrup
.event
.eventon
.eventoff
.eventbc
.eventend
.deleteevent
.leaderboarduser
.leaderboardgc
.leaderboardgrup
.leaderboardinvite
.leaderboardlimit
.leaderboardcoin
.pengaduan
.bandaget
.unbandaget
.tflimit
.tfcoin
.delete
.pribadibot
.publicbot`;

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
  MENU_RANDOM,
  MENU_AI,
  MENU_OWNER
};
