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

  return `╭━━〔 🕸 PROFIL BOT 〕━━
│ 👤 Nama     : ${name}
│ 🏷 Username : ${uname}
│ 🆔 ID       : ${uid}
│ 🔥 Limit    : ${limitDisplay}
│ 🪙 Coin     : ${coinDisplay}
│ 👑 Status   : ${roleVal}
╰━━━━━━━━━━━━━━━━━`;
}

function getMainMenu(user, isOwnerFlag) {
  const profile = formatMeText(user, isOwnerFlag);

  return `${profile}

╭━━〔 📋 DAFTAR MENU 〕━━
│ ▸ .menu download
│ ▸ .menu game
│ ▸ .menugamegcch
│ ▸ .menu grup
│ ▸ .menu fun
│ ▸ .menu stiker
│ ▸ .menu anonymous
│ ▸ .menu random
│ ▸ .menu ai
│ ▸ .menu owner
╰━━━━━━━━━━━━━━━━━━

bot dibuat oleh faiz @istamina`;
}

const MENU_DOWNLOAD = `╭━━〔 📥 MENU DOWNLOAD 〕━━
│ ▸ .tiktok (link)
│ ▸ .instagram (link)
│ ▸ .pinterest (link)
│ ▸ .spotify (link)
│ ▸ .facebook (link)
│ ▸ .threads (link)
│ ▸ .capcut (link)
│ ▸ .am (link)
│ ▸ .x (link)
│ ▸ .lagu (judul) (penyanyi)
╰━━━━━━━━━━━━━━━━━━━`;

const MENU_GAME = `╭━━〔 🎮 MENU GAME 〕━━
│ ▸ .ww (khusus grup)
│ ▸ .family100
│ ▸ .susunkata
│ ▸ .sambungkata
│ ▸ .truthordare
│ ▸ .akinator
│ ▸ .caklontong
│ ▸ .abclimadasar
│ ▸ .mejikuhibiniu
│ ▸ .tebakkpop
│ ▸ .tebaklagukpop
│ ▸ .tebaklagu
│ ▸ .tebaknegara
│ ▸ .tebakkota
│ ▸ .tebakanime
│ ▸ .tebakbom
│ ▸ .tebakbendera
│ ▸ .tebakgambar
│ ▸ .tebakhewan
│ ▸ .tebakaktorindo
╰━━━━━━━━━━━━━━━━━━

• Menang : +10 coin
• Salah / Kalah : -5 coin
• Jawab langsung di chat
• Ketik .nyerah untuk menyerah`;

const MENU_GAME_GC_CH = `╭━━〔 🎯 MENU GAME GC CH 〕━━
│ ▸ .quiz
│ ▸ .tapemoji
│ ▸ .dadu
╰━━━━━━━━━━━━━━━━━━━━━

• .quiz — buat quiz sendiri untuk channel/grup
• .tapemoji — rebutan tap emoji (ketik @spideriz_bot di channel/grup)
• .dadu — main dadu di channel/grup (rebutan lempar dadu)`;

const MENU_GRUP = `╭━━〔 👥 MENU GRUP 〕━━
│ ▸ .afk
│ ▸ .add
│ ▸ .acc
│ ▸ .kick
│ ▸ .warn
│ ▸ .ban
│ ▸ .unban
│ ▸ .mute
│ ▸ .unmute
│ ▸ .open
│ ▸ .close
│ ▸ .mulaiabsen
│ ▸ .absen
│ ▸ .cekabsen
│ ▸ .hapusabsen
│ ▸ .linkgrup
│ ▸ .listadmin
│ ▸ .admin (username)
│ ▸ .tagme
│ ▸ .me
│ ▸ .totalmember
│ ▸ .sider
│ ▸ .daftarhbd
│ ▸ .listdaftarhbd
│ ▸ .hapushbd
│ ▸ .hidetag
│ ▸ .pinchat
│ ▸ .unpinchat
╰━━━━━━━━━━━━━━━━━━`;

const MENU_FUN = `╭━━〔 ✨ MENU FUN 〕━━
│ ▸ .jadian
│ ▸ .pasangantoday
│ ▸ .cekkhodam
│ ▸ .cekganteng
│ ▸ .cekcantik
│ ▸ .cekimut
│ ▸ .pantun
│ ▸ .puisi
│ ▸ .faktaunik
│ ▸ .katabijak
│ ▸ .artimimpi
│ ▸ .cekjin
│ ▸ .kuisrandom
│ ▸ .kuismatematika
│ ▸ .kuisislami
│ ▸ .santet
│ ▸ .siapakahaku
│ ▸ .alay
│ ▸ .alaykata
│ ▸ .couplegc
│ ▸ .listcouplegc
│ ▸ .tarot
│ ▸ .artinama
│ ▸ .ramalancinta
│ ▸ .ramalanjodoh
│ ▸ .zodiak
╰━━━━━━━━━━━━━━━━━`;

const MENU_STIKER = `╭━━〔 🖼 MENU STIKER 〕━━
│ ▸ .brat
│ ▸ .bratvid
│ ▸ .qc
│ ▸ .stikerteksip
│ ▸ .emojimix
│ ▸ .stiker
│ ▸ .toimage
│ ▸ .attp
│ ▸ .ttp
╰━━━━━━━━━━━━━━━━━━`;

const MENU_ANONYMOUS = `╭━━〔 🎭 MENU ANONYMOUS 〕━━
│ ▸ .start
│ ▸ .leave
│ ▸ .stop
│ ▸ .next
╰━━━━━━━━━━━━━━━━━━━━

Sistemnya kaya bot anonymous di Telegram.
Khusus chat pribadi bot aja.
• .start untuk cari pasangan
• .leave / .stop untuk berhenti
• .next untuk ganti pasangan`;

const MENU_RANDOM = `╭━━〔 🧩 MENU RANDOM 〕━━
│ ▸ .menfess
│ ▸ .buatdaget
│ ▸ .buatdagetch
│ ▸ .buatgiveaway
│ ▸ .translate
│ ▸ .kalkulator
│ ▸ .liriklagu (judul)
│ ▸ .fototeksip (kata kata)
│ ▸ .laporan
│ ▸ .saran
│ ▸ .reqfitur
│ ▸ .buylimit
│ ▸ .buycoin
╰━━━━━━━━━━━━━━━━━━

Harga Limit / Coin (QRIS Otomatis):
• 200  = Rp200
• 500  = Rp500
• 1000 = Rp1.000 (Max 1000)

Cara pakai:
• .buylimit 200 / .buycoin 500 lalu kirim bukti bayar QRIS
• /buatgiveaway di chat pribadi bot untuk giveaway real-time
• /buatdaget <link> <slot> untuk lindungi link DANA Kaget
• /buatdagetch <link> <slot> <@channel/link> untuk khusus subs
• .laporan / .saran / .reqfitur <pesan> ke owner faiz`;

const MENU_AI = `╭━━〔 🤖 MENU AI 〕━━
│ ▸ .ngobrolai
│ ▸ .buatlagu
╰━━━━━━━━━━━━━━━━━`;

const MENU_OWNER = `╭━━〔 👑 MENU OWNER 〕━━
│ ▸ .broadcastbot
│ ▸ .broadcastgrup
│ ▸ .event
│ ▸ .eventon
│ ▸ .eventoff
│ ▸ .eventbc
│ ▸ .eventend
│ ▸ .deleteevent
│ ▸ .leaderboarduser
│ ▸ .leaderboardgc
│ ▸ .leaderboardgrup
│ ▸ .leaderboardch
│ ▸ .outgc
│ ▸ .outch
│ ▸ .leaderboardinvite
│ ▸ .leaderboardlimit
│ ▸ .leaderboardcoin
│ ▸ .pengaduan
│ ▸ .bandaget
│ ▸ .unbandaget
│ ▸ .tflimit
│ ▸ .tfcoin
│ ▸ .delete
│ ▸ .pribadibot
│ ▸ .publicbot
╰━━━━━━━━━━━━━━━━━━`;

module.exports = {
  WELCOME_TEXT,
  LIMIT_EXHAUSTED_TEXT,
  formatMeText,
  getMainMenu,
  MENU_DOWNLOAD,
  MENU_GAME,
  MENU_GAME_GC_CH,
  MENU_GRUP,
  MENU_FUN,
  MENU_STIKER,
  MENU_ANONYMOUS,
  MENU_RANDOM,
  MENU_AI,
  MENU_OWNER
};
