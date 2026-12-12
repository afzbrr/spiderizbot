# SPIDERIZ BOT

Bot Telegram Grup Iseng **100% Gratis** yang dibangun dengan Node.js, Telegraf, Express, dan SQLite lokal (`better-sqlite3`), lengkap dengan Web Dashboard Dark Mode di port yang sama.

- **Nama Bot**: SPIDERIZ BOT (`@spideriz_bot`)
- **Owner Bot**: Faiz (`@istamina` / ID Telegram `6189849073`)
- **Database**: SQLite lokal (`spideriz.db`) — **otomatis dibuat** saat bot pertama kali dijalankan. Tidak perlu setup Supabase, Firebase, Railway, atau Vercel.
- **Timezone**: Semua tanggal, jam, dan jadwal HBD menggunakan **WIB (`Asia/Jakarta`)**.

---

## Cara Install & Menjalankan

1. **Clone repository ini**
   ```bash
   git clone https://github.com/username/spideriz-bot.git
   cd spideriz-bot
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Buat bot di `@BotFather` & copy `BOT_TOKEN` ke `.env`**
   Salin file `.env.example` menjadi `.env`:
   ```bash
   cp .env.example .env
   ```
   Lalu isi `BOT_TOKEN` dari `@BotFather` ke dalam file `.env`.

4. **Isi `OWNER_ID=6189849073`**
   Pastikan di file `.env` berisi:
   ```env
   BOT_TOKEN=1234567890:ABCdefGHIjklMNOpqrsTUVwxyz
   OWNER_ID=6189849073
   GEMINI_API_KEY=
   DOWNLOADER_API_KEY=
   PORT=3000
   ```
   > Catatan: Database `spideriz.db` akan **otomatis terbuat** saat pertama kali bot dijalankan. Tidak perlu akun atau API key database eksternal (Supabase/Firebase) dan tidak perlu Railway/Vercel.

5. **Jalankan bot + web dashboard**
   ```bash
   node bot/index.js
   ```
   Web dashboard langsung aktif di `http://localhost:3000` (port yang sama dengan bot).

6. **Agar Bot ON 24 Jam di VPS (PM2) atau Panel / Replit / Koyeb**
   - **Di VPS dengan PM2**:
     ```bash
     npm install -g pm2
     pm2 start ecosystem.config.js
     pm2 save
     pm2 startup
     ```
   - **Di Panel Pterodactyl / Replit / Koyeb**:
     Upload semua file project ini, set start command ke `node bot/index.js`, dan isi environment variable `BOT_TOKEN` (serta `OWNER_ID=6189849073`, `GEMINI_API_KEY` opsional) di menu Environment/Secrets panel.

7. **Push ke GitHub**
   ```bash
   git init
   git add .
   git commit -m "Initial commit SPIDERIZ BOT"
   git branch -M main
   git remote add origin https://github.com/username/spideriz-bot.git
   git push -u origin main
   ```

---

## Fitur Utama

- **100% Gratis**: Tanpa VIP, Prem, Sewa, Limit, atau Balance. Semua fitur memakai **COIN** (`+1 COIN` per command, `+50 COIN` menang game, `+1 COIN` kalah/nyerah; naik level otomatis saat `coin >= level * 100`).
- **Sistem Owner Eksklusif (`6189849073`)**: Pengenalan owner di `.me`, `.leaderboarduser` (`Faiz 👑 [OWNER]`), respon kata `"bot"`, dan command khusus owner (`.broadcastbot`, `.broadcastgrup`, `.leaderboarduser`, `.leaderboardgrup`).
- **Stiker & WM Otomatis**: `.stiker`, `.brat`, `.bratvid`, `.qc`, `.qc 1`, `.emojimix`, `.ttp`, `.attp`, `.toimage`, `.wm` dengan watermark default `SPIDERIZ BOT ON TELEGRAM @spideriz_bot`.
- **Game Interaktif**: `.tebakhewan`, `.tebakkota`, `.tebakbendera`, `.caklontong`, `.kuisrandom`, `.kuismatematika`, `.kuisislami`, `.truthordare`.
- **Downloader Tanpa Watermark**: `.tiktok`, `.instagram`, `.youtube`, `.spotify`, `.facebook`, `.threads`, `.x`, `.capcut`, `.am`, `.pinterest`, `.toaudio`.
- **Manajemen Grup & HBD WIB**: `.afk`, `.open`, `.close`, `.mulaiabsen`, `.cekabsen`, `.hidetag`, `.pinchat`, `.unpinchat`, `.sider`, `.daftarhbd`, `.listdaftarhbd`, proteksi grup (`antilink`, `antibadword`, `antifoto`, `antistiker`, `antivideo`, `antitagsw`), dan ucapan HBD otomatis pukul `00:00 WIB`.
- **Anonymous Chat (Private)** & **AI Gemini** (`.ngobrolai`, `.buatlagu`).
