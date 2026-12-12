require('dotenv').config();

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const express = require('express');
const axios = require('axios');
const sharp = require('sharp');
const { Telegraf } = require('telegraf');
const { GoogleGenAI } = require('@google/genai');

const {
  db,
  OWNER_ID,
  getWibParts,
  formatWib,
  getUser,
  addCoin,
  useLimit,
  incrementPostingan,
  setUserAfk,
  clearUserAfk,
  setUserWm,
  getGroup,
  updateGroupField,
  trackGroupMember,
  getGroupMembers,
  getAllUsers,
  getAllGroups,
  getTopUsers,
  getTopGroups,
  getStats
} = require('./db');

const {
  WELCOME_TEXT,
  getMainMenu,
  MENU_DOWNLOAD,
  MENU_GAME,
  MENU_GRUP,
  MENU_FUN,
  MENU_STIKER,
  MENU_ANONYMOUS,
  MENU_AI,
  MENU_OWNER
} = require('./menus');

const {
  OTHER_GAME_COMMANDS,
  getActiveGame,
  startGameSession,
  clearGameSession,
  isCorrectAnswer,
  getTruthOrDare
} = require('./games');

const { downloadMedia } = require('./downloader');

const DEFAULT_WM = 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot';
const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = (process.env.BOT_TOKEN || '').trim();
const START_TIME = Date.now();

let botOnline = false;
let botUsername = '@spideriz_bot';

// Global error handlers for 24/7 stability
process.on('uncaughtException', (err) => {
  console.error(`[${formatWib()}] Uncaught Exception:`, err && err.stack ? err.stack : err);
});

process.on('unhandledRejection', (reason) => {
  console.error(`[${formatWib()}] Unhandled Rejection:`, reason);
});

function isOwner(ctx) {
  return Boolean(ctx && ctx.from && String(ctx.from.id) === String(OWNER_ID));
}

function isGroupChat(ctx) {
  return Boolean(ctx && ctx.chat && (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup'));
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function displayNameWithOwner(user) {
  if (!user) return 'Pengguna';
  const uid = String(user.id || user.user_id || '');
  if (uid === OWNER_ID || user.is_owner === 1) {
    return 'Faiz 👑 [OWNER]';
  }
  return user.name || [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Pengguna';
}

function getGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

// Build WebP EXIF metadata chunk so sticker watermark is embedded in file
function buildStickerExif(packName, authorName) {
  const json = JSON.stringify({
    'sticker-pack-id': 'com.spideriz.bot.telegram',
    'sticker-pack-name': packName || DEFAULT_WM,
    'sticker-pack-publisher': authorName || 'faiz @istamina',
    emojis: ['🕷️']
  });
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);
  const jsonBuf = Buffer.from(json, 'utf8');
  exifAttr.writeUInt32LE(jsonBuf.length, 14);
  return Buffer.concat([exifAttr, jsonBuf]);
}

async function applyStickerWatermark(webpBuffer, packName = DEFAULT_WM, authorName = 'faiz @istamina') {
  try {
    const exifData = buildStickerExif(packName, authorName);
    const img = sharp(webpBuffer, { animated: true });
    // Attach EXIF metadata via sharp when supported, or inject RIFF EXIF chunk cleanly
    const out = await img.webp({ quality: 85 }).withMetadata({ exif: { IFD0: { ImageDescription: packName, Artist: authorName } } }).toBuffer();
    // Also append proper WhatsApp/Telegram RIFF EXIF chunk
    return injectWebpExifChunk(out, exifData);
  } catch (_) {
    return webpBuffer;
  }
}

function injectWebpExifChunk(webpBuf, exifPayload) {
  try {
    if (webpBuf.slice(0, 4).toString('ascii') !== 'RIFF' || webpBuf.slice(8, 12).toString('ascii') !== 'WEBP') {
      return webpBuf;
    }
    const chunkTag = Buffer.from('EXIF', 'ascii');
    const pad = exifPayload.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(exifPayload.length, 0);
    const exifChunk = Buffer.concat([chunkTag, lenBuf, exifPayload, pad]);
    const combined = Buffer.concat([webpBuf, exifChunk]);
    combined.writeUInt32LE(combined.length - 8, 4);
    return combined;
  } catch (_) {
    return webpBuf;
  }
}

function wrapTextLines(text, maxChars = 18) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length <= maxChars) {
      current = (current + ' ' + w).trim();
    } else {
      if (current) lines.push(current);
      current = w.slice(0, maxChars);
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 6);
}

async function createBratSticker(text, user, isGreen = false) {
  const lines = wrapTextLines(text, 14);
  const fontSize = lines.length <= 2 ? 78 : (lines.length <= 4 ? 58 : 44);
  const lineHeight = fontSize * 1.2;
  const startY = 256 - ((lines.length - 1) * lineHeight) / 2;
  const bg = isGreen ? '#8ace00' : '#ffffff';

  const tspans = lines
    .map((line, i) => `<text x="256" y="${startY + i * lineHeight}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${fontSize}" fill="#0a0a0a" filter="url(#blur)">${escapeXml(line.toLowerCase())}</text>`)
    .join('');

  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="blur"><feGaussianBlur stdDeviation="0.9"/></filter>
    </defs>
    <rect width="512" height="512" rx="28" fill="${bg}"/>
    ${tspans}
    <text x="256" y="492" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="rgba(0,0,0,0.45)">SPIDERIZ BOT @spideriz_bot</text>
  </svg>`;

  const rawWebp = await sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

async function createBratVidSticker(text, user) {
  const words = String(text || '').trim().split(/\s+/).slice(0, 8);
  const frameBuffers = [];
  for (let i = 1; i <= words.length; i++) {
    const partial = words.slice(0, i).join(' ');
    const lines = wrapTextLines(partial, 14);
    const fontSize = lines.length <= 2 ? 72 : 52;
    const lineHeight = fontSize * 1.2;
    const startY = 256 - ((lines.length - 1) * lineHeight) / 2;
    const tspans = lines
      .map((line, idx) => `<text x="256" y="${startY + idx * lineHeight}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${fontSize}" fill="#0a0a0a">${escapeXml(line.toLowerCase())}</text>`)
      .join('');
    const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
      <rect width="512" height="512" fill="${i % 2 === 0 ? '#8ace00' : '#ffffff'}"/>
      ${tspans}
    </svg>`;
    frameBuffers.push(await sharp(Buffer.from(svg)).raw().ensureAlpha().toBuffer());
  }

  try {
    const heightTotal = 512 * frameBuffers.length;
    const stacked = Buffer.concat(frameBuffers);
    const animatedWebp = await sharp(stacked, {
      raw: { width: 512, height: heightTotal, channels: 4 }
    })
      .webp({
        pageHeight: 512,
        loop: 0,
        delay: frameBuffers.map(() => 380),
        quality: 80
      })
      .toBuffer();
    return applyStickerWatermark(animatedWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
  } catch (_) {
    return createBratSticker(text, user, true);
  }
}

async function createTtpSticker(text, user, animated = false) {
  const lines = wrapTextLines(text, 16);
  const fontSize = lines.length <= 2 ? 64 : 46;
  const lineHeight = fontSize * 1.22;
  const startY = 256 - ((lines.length - 1) * lineHeight) / 2;
  const palette = ['#38bdf8', '#f472b6', '#34d399', '#fbbf24', '#a78bfa'];

  if (animated) {
    try {
      const frames = [];
      for (const color of palette) {
        const tspans = lines
          .map((line, idx) => `<text x="256" y="${startY + idx * lineHeight}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${fontSize}" stroke="#000000" stroke-width="5" paint-order="stroke" fill="${color}">${escapeXml(line)}</text>`)
          .join('');
        const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${tspans}</svg>`;
        frames.push(await sharp(Buffer.from(svg)).raw().ensureAlpha().toBuffer());
      }
      const stacked = Buffer.concat(frames);
      const animWebp = await sharp(stacked, {
        raw: { width: 512, height: 512 * frames.length, channels: 4 }
      })
        .webp({
          pageHeight: 512,
          loop: 0,
          delay: frames.map(() => 180),
          quality: 85
        })
        .toBuffer();
      return applyStickerWatermark(animWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
    } catch (_) {}
  }

  const tspans = lines
    .map((line, idx) => `<text x="256" y="${startY + idx * lineHeight}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${fontSize}" stroke="#000000" stroke-width="6" paint-order="stroke" fill="#ffffff">${escapeXml(line)}</text>`)
    .join('');
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${tspans}</svg>`;
  const rawWebp = await sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

async function createQcSticker(text, senderName, isLight, user) {
  const lines = wrapTextLines(text, 24);
  const wib = getWibParts();
  const timeText = `${wib.hour}:${wib.minute} WIB`;
  const initial = (senderName || 'U').trim().charAt(0).toUpperCase() || 'U';
  const bubbleBg = isLight ? '#f8fafc' : '#1b2433';
  const nameColor = isLight ? '#0284c7' : '#38bdf8';
  const textColor = isLight ? '#0f172a' : '#f1f5f9';
  const timeColor = isLight ? '#64748b' : '#94a3b8';

  const boxHeight = Math.max(150, 96 + lines.length * 36);
  const boxY = Math.max(40, Math.floor((512 - boxHeight) / 2));

  const textTags = lines
    .map((line, i) => `<text x="128" y="${boxY + 86 + i * 34}" font-family="Arial, Helvetica, sans-serif" font-size="25" fill="${textColor}">${escapeXml(line)}</text>`)
    .join('');

  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <circle cx="56" cy="${boxY + 42}" r="32" fill="#0ea5e9"/>
    <text x="56" y="${boxY + 51}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="28" fill="#ffffff">${escapeXml(initial)}</text>
    <rect x="104" y="${boxY}" width="380" height="${boxHeight}" rx="22" fill="${bubbleBg}" stroke="rgba(148,163,184,0.22)" stroke-width="2"/>
    <text x="128" y="${boxY + 42}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="22" fill="${nameColor}">${escapeXml(senderName.slice(0, 24))}</text>
    ${textTags}
    <text x="462" y="${boxY + boxHeight - 18}" text-anchor="end" font-family="Arial, Helvetica, sans-serif" font-size="16" fill="${timeColor}">${escapeXml(timeText)}</text>
  </svg>`;

  const rawWebp = await sharp(Buffer.from(svg)).webp({ quality: 92 }).toBuffer();
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

function toCodePointHex(emoji) {
  return [...emoji].map(c => c.codePointAt(0).toString(16)).filter(h => h !== 'fe0f').join('-');
}

async function createEmojiMixSticker(e1, e2, user) {
  const c1 = toCodePointHex(e1);
  const c2 = toCodePointHex(e2);
  const dates = ['20201001', '20210218', '20210831', '20220823', '20230418', '20231113'];
  const urls = [];
  for (const d of dates) {
    urls.push(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/u${c1}/u${c1}_u${c2}.png`);
    urls.push(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/u${c2}/u${c2}_u${c1}.png`);
  }

  for (const url of urls) {
    try {
      const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 7000 });
      if (res.status === 200 && res.data) {
        const webp = await sharp(Buffer.from(res.data))
          .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .webp({ quality: 90 })
          .toBuffer();
        return applyStickerWatermark(webp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
      }
    } catch (_) {}
  }

  // Fallback blend sticker if pair not in Google Emoji Kitchen
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <rect width="512" height="512" rx="64" fill="rgba(15,23,42,0.85)"/>
    <text x="195" y="275" text-anchor="middle" dominant-baseline="middle" font-size="185">${escapeXml(e1)}</text>
    <text x="325" y="275" text-anchor="middle" dominant-baseline="middle" font-size="185">${escapeXml(e2)}</text>
  </svg>`;
  const fallbackWebp = await sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
  return applyStickerWatermark(fallbackWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

// Express App & Web Dashboard
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'web')));

app.get('/api/status', (req, res) => {
  const stats = getStats();
  const ownerRow = getUser(OWNER_ID);
  res.json({
    botOnline,
    tokenConfigured: Boolean(BOT_TOKEN),
    botName: 'SPIDERIZ BOT',
    botUsername,
    owner: {
      id: OWNER_ID,
      name: ownerRow.name || 'Faiz',
      username: '@istamina',
      coin: ownerRow.coin,
      level: ownerRow.level
    },
    stats,
    wibTime: formatWib(),
    wibParts: getWibParts(),
    uptimeSeconds: Math.floor((Date.now() - START_TIME) / 1000)
  });
});

app.get('/api/leaderboard', (req, res) => {
  const users = getTopUsers(50).map((u, idx) => ({
    rank: idx + 1,
    id: u.id,
    name: String(u.id) === OWNER_ID ? 'Faiz' : (u.name || 'Pengguna'),
    username: String(u.id) === OWNER_ID ? 'istamina' : (u.push_name || ''),
    coin: Number(u.coin || 0),
    level: Number(u.level || 1),
    totalPostingan: Number(u.total_postingan || 0),
    totalGift: Number(u.total_gift || 0),
    isOwner: String(u.id) === OWNER_ID || u.is_owner === 1
  }));

  const groups = getTopGroups(50).map((g, idx) => ({
    rank: idx + 1,
    id: g.id,
    name: g.name || 'Grup Telegram',
    link: g.link || '',
    memberCount: Number(g.member_count || 0)
  }));

  res.json({
    users,
    groups,
    wibTime: formatWib()
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'web', 'index.html'));
});

// Telegram Bot Setup
const bot = BOT_TOKEN ? new Telegraf(BOT_TOKEN) : null;

async function isGroupAdmin(ctx, userId = null) {
  if (!isGroupChat(ctx)) return false;
  const targetId = userId ? String(userId) : String(ctx.from.id);
  if (targetId === OWNER_ID) return true;
  try {
    const member = await ctx.telegram.getChatMember(ctx.chat.id, Number(targetId));
    return member && (member.status === 'administrator' || member.status === 'creator');
  } catch (_) {
    return false;
  }
}

async function syncGroupMetadata(ctx) {
  if (!isGroupChat(ctx)) return null;
  const chatId = String(ctx.chat.id);
  let link = null;
  let memberCount = null;
  try {
    memberCount = await ctx.telegram.getChatMembersCount(ctx.chat.id);
  } catch (_) {}

  const existing = getGroup(chatId, ctx.chat.title || 'Grup Telegram', null, memberCount);
  if (ctx.chat.username) {
    link = `https://t.me/${ctx.chat.username}`;
  } else if (!existing.link) {
    try {
      link = await ctx.telegram.exportChatInviteLink(ctx.chat.id);
    } catch (_) {}
  }
  return getGroup(chatId, ctx.chat.title || existing.name, link, memberCount);
}

async function findGroupTargetUser(ctx, argText = '') {
  if (ctx.message && ctx.message.reply_to_message && ctx.message.reply_to_message.from) {
    const u = ctx.message.reply_to_message.from;
    return getUser(u.id, u);
  }
  const entities = ctx.message && ctx.message.entities ? ctx.message.entities : [];
  for (const ent of entities) {
    if (ent.type === 'text_mention' && ent.user) {
      return getUser(ent.user.id, ent.user);
    }
    if (ent.type === 'mention') {
      const uname = ctx.message.text.slice(ent.offset + 1, ent.offset + ent.length).toLowerCase();
      const row = db.prepare('SELECT * FROM users WHERE LOWER(push_name) = ?').get(uname);
      if (row) return row;
    }
  }
  const clean = argText.replace('@', '').trim().toLowerCase();
  if (clean) {
    const byId = db.prepare('SELECT * FROM users WHERE id = ?').get(clean);
    if (byId) return byId;
    const byUsername = db.prepare('SELECT * FROM users WHERE LOWER(push_name) = ?').get(clean);
    if (byUsername) return byUsername;
  }
  return null;
}

function getAnonymousSession(userId) {
  return db.prepare('SELECT * FROM anonymous_sessions WHERE user_id = ?').get(String(userId));
}

async function handleAnonymousStart(ctx) {
  if (isGroupChat(ctx)) {
    return ctx.reply('Fitur anonymous hanya bisa dipakai di chat pribadi dengan bot!');
  }
  const uid = String(ctx.from.id);
  const current = getAnonymousSession(uid);
  if (current && current.status === 'paired' && current.partner_id) {
    return ctx.reply('Kamu masih terhubung dengan pasangan anonymous. Ketik .next untuk cari baru atau .stop untuk berhenti.');
  }

  // Look for waiting partner
  const waiting = db.prepare("SELECT * FROM anonymous_sessions WHERE status = 'waiting' AND user_id != ? ORDER BY created_at ASC LIMIT 1").get(uid);
  const now = Date.now();
  if (waiting) {
    db.prepare(`
      INSERT INTO anonymous_sessions (user_id, partner_id, status, created_at)
      VALUES (?, ?, 'paired', ?)
      ON CONFLICT(user_id) DO UPDATE SET partner_id = excluded.partner_id, status = 'paired', created_at = excluded.created_at
    `).run(uid, waiting.user_id, now);
    db.prepare(`
      UPDATE anonymous_sessions SET partner_id = ?, status = 'paired', created_at = ? WHERE user_id = ?
    `).run(uid, now, waiting.user_id);

    await ctx.reply('Pasangan anonymous ditemukan! Sekarang kalian bisa mengobrol tanpa nama. Ketik .next untuk ganti atau .stop untuk berhenti.');
    try {
      await ctx.telegram.sendMessage(waiting.user_id, 'Pasangan anonymous ditemukan! Sekarang kalian bisa mengobrol tanpa nama. Ketik .next untuk ganti atau .stop untuk berhenti.');
    } catch (_) {}
    return;
  }

  db.prepare(`
    INSERT INTO anonymous_sessions (user_id, partner_id, status, created_at)
    VALUES (?, NULL, 'waiting', ?)
    ON CONFLICT(user_id) DO UPDATE SET partner_id = NULL, status = 'waiting', created_at = excluded.created_at
  `).run(uid, now);
  return ctx.reply('Sedang mencari pasangan anonymous... Tunggu sebentar ya! Ketik .stop untuk batal.');
}

async function handleAnonymousStop(ctx, silent = false) {
  if (isGroupChat(ctx)) {
    if (!silent) return ctx.reply('Fitur anonymous hanya bisa dipakai di chat pribadi dengan bot!');
    return;
  }
  const uid = String(ctx.from.id);
  const session = getAnonymousSession(uid);
  if (!session) {
    if (!silent) return ctx.reply('Kamu sedang tidak berada di sesi anonymous.');
    return;
  }
  if (session.partner_id) {
    db.prepare('DELETE FROM anonymous_sessions WHERE user_id = ?').run(session.partner_id);
    try {
      await ctx.telegram.sendMessage(session.partner_id, 'Pasanganmu telah mengakhiri obrolan anonymous. Ketik .start untuk mencari lagi.');
    } catch (_) {}
  }
  db.prepare('DELETE FROM anonymous_sessions WHERE user_id = ?').run(uid);
  if (!silent) {
    return ctx.reply('Obrolan anonymous dihentikan. Ketik .start kapan saja untuk mencari pasangan baru.');
  }
}

if (bot) {
  bot.catch((err, ctx) => {
    console.error(`[${formatWib()}] Telegraf Error (${ctx && ctx.updateType}):`, err && err.message ? err.message : err);
  });

  // Global middleware: track users, groups, logging in WIB
  bot.use(async (ctx, next) => {
    try {
      if (ctx.from) {
        getUser(ctx.from.id, ctx.from);
        if (ctx.message) {
          incrementPostingan(ctx.from.id, ctx.from);
          const chatLabel = isGroupChat(ctx) ? `GRUP:${ctx.chat.title || ctx.chat.id}` : 'PRIBADI';
          console.log(`[${formatWib()}] [${chatLabel}] ${displayNameWithOwner(ctx.from)} (${ctx.from.id}): ${ctx.message.text || ctx.message.caption || ctx.updateType}`);
        }
      }
      if (isGroupChat(ctx) && ctx.from) {
        trackGroupMember(ctx.chat.id, ctx.from);
        await syncGroupMetadata(ctx);
      }
    } catch (e) {
      console.error(`[${formatWib()}] Middleware error:`, e.message);
    }
    return next();
  });

  // Welcome /start
  bot.start(async (ctx) => {
    return ctx.reply(WELCOME_TEXT);
  });

  // Group Join / Left events
  bot.on('new_chat_members', async (ctx) => {
    if (!isGroupChat(ctx)) return;
    const group = await syncGroupMetadata(ctx);
    for (const member of ctx.message.new_chat_members) {
      if (member.is_bot) continue;
      getUser(member.id, member);
      trackGroupMember(ctx.chat.id, member);
      if (group && group.welcome_on) {
        const nameTag = member.id && String(member.id) === OWNER_ID ? 'Faiz 👑 [OWNER]' : (member.first_name || 'Member Baru');
        const msg = (group.welcome_text || 'Selamat datang {nama} di grup {grup}!').replace(/\{nama\}/gi, nameTag).replace(/\{grup\}/gi, ctx.chat.title || 'Grup');
        await ctx.reply(msg);
      }
    }
  });

  bot.on('left_chat_member', async (ctx) => {
    if (!isGroupChat(ctx)) return;
    const group = await syncGroupMetadata(ctx);
    const member = ctx.message.left_chat_member;
    if (member && !member.is_bot && group && group.welcome_on && group.left_text) {
      const msg = group.left_text.replace(/\{nama\}/gi, member.first_name || 'Member').replace(/\{grup\}/gi, ctx.chat.title || 'Grup');
      await ctx.reply(msg);
    }
  });

  // Photo with .stiker caption
  bot.on('photo', async (ctx) => {
    if (isGroupChat(ctx)) {
      const group = getGroup(ctx.chat.id);
      if (group.antifoto && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
        try {
          await ctx.deleteMessage();
          await ctx.reply('⚠️ Antifoto aktif! Foto dihapus otomatis.');
        } catch (_) {}
        return;
      }
    }

    const caption = (ctx.message.caption || '').trim().toLowerCase();
    if (caption === '.stiker' || caption === '.sticker') {
      const user = getUser(ctx.from.id, ctx.from);
      addCoin(ctx.from.id, 1);
      const photos = ctx.message.photo;
      const largest = photos[photos.length - 1];
      const fileLink = await ctx.telegram.getFileLink(largest.file_id);
      const imgRes = await axios.get(fileLink.href, { responseType: 'arraybuffer' });
      const webp = await sharp(Buffer.from(imgRes.data))
        .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 90 })
        .toBuffer();
      const wmWebp = await applyStickerWatermark(webp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
      return ctx.replyWithSticker({ source: wmWebp });
    }

    // Forward photo in anonymous chat
    if (!isGroupChat(ctx)) {
      const anon = getAnonymousSession(ctx.from.id);
      if (anon && anon.status === 'paired' && anon.partner_id) {
        const largest = ctx.message.photo[ctx.message.photo.length - 1];
        return ctx.telegram.sendPhoto(anon.partner_id, largest.file_id, { caption: ctx.message.caption || '' });
      }
      return ctx.reply(WELCOME_TEXT);
    }
  });

  // Sticker handler (antistiker & anonymous forward)
  bot.on('sticker', async (ctx) => {
    if (isGroupChat(ctx)) {
      const group = getGroup(ctx.chat.id);
      if (group.antistiker && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
        try {
          await ctx.deleteMessage();
          await ctx.reply('⚠️ Antistiker aktif! Stiker dihapus otomatis.');
        } catch (_) {}
        return;
      }
    } else {
      const anon = getAnonymousSession(ctx.from.id);
      if (anon && anon.status === 'paired' && anon.partner_id) {
        return ctx.telegram.sendSticker(anon.partner_id, ctx.message.sticker.file_id);
      }
      return ctx.reply(WELCOME_TEXT);
    }
  });

  // Video handler (antivideo & anonymous forward)
  bot.on('video', async (ctx) => {
    if (isGroupChat(ctx)) {
      const group = getGroup(ctx.chat.id);
      if (group.antivideo && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
        try {
          await ctx.deleteMessage();
          await ctx.reply('⚠️ Antivideo aktif! Video dihapus otomatis.');
        } catch (_) {}
        return;
      }
    } else {
      const anon = getAnonymousSession(ctx.from.id);
      if (anon && anon.status === 'paired' && anon.partner_id) {
        return ctx.telegram.sendVideo(anon.partner_id, ctx.message.video.file_id, { caption: ctx.message.caption || '' });
      }
      return ctx.reply(WELCOME_TEXT);
    }
  });

  // Main Text Handler
  bot.on('text', async (ctx) => {
    const text = (ctx.message.text || '').trim();
    if (!text) return;

    // 1. PRIORITY HANDLER: "bot" (Group & Private, checks OWNER_ID first)
    if (text.toLowerCase().trim() === 'bot') {
      if (isOwner(ctx)) {
        return ctx.reply('halo owner spideriz bot yang ganteng, aku hadirrr');
      } else {
        return ctx.reply('bat bot bat bot, lu bot');
      }
    }

    const user = getUser(ctx.from.id, ctx.from);

    // 2. Group Protection Checks (Never delete owner or admin messages)
    if (isGroupChat(ctx)) {
      const group = getGroup(ctx.chat.id);
      const adminOrOwner = isOwner(ctx) || (await isGroupAdmin(ctx));

      if (!adminOrOwner) {
        if (group.antitagsw && (ctx.message.story || /status\s*wa|tag\s*sw/i.test(text))) {
          try { await ctx.deleteMessage(); } catch (_) {}
          return;
        }
        if (group.antilink && /(https?:\/\/|t\.me\/|wa\.me\/|chat\.whatsapp\.com\/)/i.test(text)) {
          try {
            await ctx.deleteMessage();
            await ctx.reply(`⚠️ Link terdeteksi! Pesan ${displayNameWithOwner(ctx.from)} dihapus karena Antilink aktif.`);
          } catch (_) {}
          return;
        }
        if (group.antibadword) {
          let badwords = [];
          try { badwords = JSON.parse(group.badwords || '[]'); } catch (_) {}
          const lower = text.toLowerCase();
          if (badwords.some(w => w && lower.includes(w.toLowerCase()))) {
            try {
              await ctx.deleteMessage();
              await ctx.reply(`⚠️ Kata terlarang terdeteksi! Pesan dihapus.`);
            } catch (_) {}
            return;
          }
        }
      }

      // AFK Clear if returning user sends non-.afk message
      if (user.afk_reason && !text.toLowerCase().startsWith('.afk')) {
        clearUserAfk(ctx.from.id);
        await ctx.reply(`👋 Selamat datang kembali, ${displayNameWithOwner(user)}! Status AFK kamu telah dicabut.`);
      }

      // Check AFK & Owner Tag mentions
      const mentionedOwner = text.toLowerCase().includes('@istamina') ||
        (ctx.message.entities || []).some(e => e.type === 'text_mention' && e.user && String(e.user.id) === OWNER_ID) ||
        (ctx.message.reply_to_message && ctx.message.reply_to_message.from && String(ctx.message.reply_to_message.from.id) === OWNER_ID);

      if (mentionedOwner && !text.startsWith('.')) {
        return ctx.reply('👑 Kamu baru saja tag Faiz (@istamina) — OWNER SPIDERIZ BOT!');
      }

      // Check AFK on replied/mentioned users
      if (ctx.message.reply_to_message && ctx.message.reply_to_message.from) {
        const target = getUser(ctx.message.reply_to_message.from.id, ctx.message.reply_to_message.from);
        if (target.afk_reason && String(target.id) !== String(ctx.from.id)) {
          await ctx.reply(`💤 ${displayNameWithOwner(target)} sedang AFK: ${target.afk_reason}`);
        }
      }
      for (const ent of (ctx.message.entities || [])) {
        if (ent.type === 'mention') {
          const uname = text.slice(ent.offset + 1, ent.offset + ent.length).toLowerCase();
          const target = db.prepare('SELECT * FROM users WHERE LOWER(push_name) = ?').get(uname);
          if (target && target.afk_reason && String(target.id) !== String(ctx.from.id)) {
            await ctx.reply(`💤 ${displayNameWithOwner(target)} sedang AFK: ${target.afk_reason}`);
          }
        }
      }
    }

    // 3. Slash /start if somehow passed as text
    if (text.toLowerCase() === '/start' || text.toLowerCase().startsWith('/start ')) {
      return ctx.reply(WELCOME_TEXT);
    }

    // 4. Dot Commands
    if (text.startsWith('.')) {
      const rawBody = text.slice(1).trim();
      if (!rawBody) return;

      const spaceIdx = rawBody.search(/\s/);
      const cmd = (spaceIdx === -1 ? rawBody : rawBody.slice(0, spaceIdx)).toLowerCase();
      const argsText = spaceIdx === -1 ? '' : rawBody.slice(spaceIdx + 1).trim();
      const args = argsText ? argsText.split(/\s+/) : [];

      // Check unlimited free usage
      useLimit();

      // Add +1 coin on command use (except .nyerah which handles +1 itself)
      if (cmd !== 'nyerah') {
        addCoin(ctx.from.id, 1);
      }

      const freshUser = getUser(ctx.from.id, ctx.from);

      // --- MENUS ---
      if (cmd === 'menu') {
        const sub = (args[0] || '').toLowerCase();
        if (!sub) return ctx.reply(getMainMenu(freshUser.coin));
        if (sub === 'download') return ctx.reply(MENU_DOWNLOAD);
        if (sub === 'game') return ctx.reply(MENU_GAME);
        if (sub === 'grup') return ctx.reply(MENU_GRUP);
        if (sub === 'fun') return ctx.reply(MENU_FUN);
        if (sub === 'stiker') return ctx.reply(MENU_STIKER);
        if (sub === 'anonymous' || sub === 'anon') return ctx.reply(MENU_ANONYMOUS);
        if (sub === 'ai') return ctx.reply(MENU_AI);
        if (sub === 'owner') return ctx.reply(MENU_OWNER);
        return ctx.reply(getMainMenu(freshUser.coin));
      }
      if (cmd === 'menudownload') return ctx.reply(MENU_DOWNLOAD);
      if (cmd === 'menugame') return ctx.reply(MENU_GAME);
      if (cmd === 'menugrup') return ctx.reply(MENU_GRUP);
      if (cmd === 'menufun') return ctx.reply(MENU_FUN);
      if (cmd === 'menustiker') return ctx.reply(MENU_STIKER);
      if (cmd === 'menuanonymous' || cmd === 'menuanon') return ctx.reply(MENU_ANONYMOUS);
      if (cmd === 'menuai') return ctx.reply(MENU_AI);
      if (cmd === 'menuowner') return ctx.reply(MENU_OWNER);

      // --- .start (Main Menu in group, Anonymous Search in private) ---
      if (cmd === 'start') {
        if (isGroupChat(ctx)) {
          return ctx.reply(getMainMenu(freshUser.coin));
        }
        return handleAnonymousStart(ctx);
      }

      // --- ANONYMOUS COMMANDS ---
      if (cmd === 'leave' || cmd === 'stop') {
        return handleAnonymousStop(ctx, false);
      }
      if (cmd === 'next') {
        if (isGroupChat(ctx)) {
          return ctx.reply('Fitur anonymous hanya bisa dipakai di chat pribadi dengan bot!');
        }
        await handleAnonymousStop(ctx, true);
        return handleAnonymousStart(ctx);
      }

      // --- .me ---
      if (cmd === 'me') {
        const usernameDisplay = isOwner(ctx)
          ? '@istamina'
          : (freshUser.push_name ? `@${freshUser.push_name}` : '-');
        const lines = [];
        if (isOwner(ctx)) {
          lines.push('OWNER SPIDERIZ BOT');
        }
        lines.push(`Nama: ${isOwner(ctx) ? 'Faiz' : freshUser.name}`);
        lines.push(`Username: ${usernameDisplay}`);
        lines.push(`Total Postingan: ${freshUser.total_postingan || 0}`);
        lines.push(`Total Gift: ${freshUser.total_gift || 0}`);
        lines.push(`Coin: ${freshUser.coin || 0}`);
        const caption = lines.join('\n');

        try {
          const photos = await ctx.telegram.getUserProfilePhotos(ctx.from.id, 0, 1);
          if (photos && photos.total_count > 0 && photos.photos[0] && photos.photos[0].length > 0) {
            const bestPhoto = photos.photos[0][photos.photos[0].length - 1];
            return await ctx.replyWithPhoto(bestPhoto.file_id, { caption });
          }
        } catch (_) {}
        return ctx.reply(caption);
      }

      // --- OWNER COMMANDS ---
      if (['broadcastbot', 'broadcastgrup', 'leaderboarduser', 'leaderboardgrup'].includes(cmd)) {
        if (!isOwner(ctx)) {
          return ctx.reply('Khusus owner!');
        }

        if (cmd === 'broadcastbot') {
          if (!argsText) return ctx.reply('Contoh: .broadcastbot Halo semua user SPIDERIZ BOT!');
          const users = getAllUsers();
          let ok = 0;
          let fail = 0;
          await ctx.reply(`Mengirim broadcast ke ${users.length} user...`);
          for (const u of users) {
            try {
              await ctx.telegram.sendMessage(u.id, `📢 PENGUMUMAN SPIDERIZ BOT\n\n${argsText}`);
              ok++;
            } catch (_) {
              fail++;
            }
            await new Promise(r => setTimeout(r, 40));
          }
          return ctx.reply(`Broadcast user selesai.\nBerhasil: ${ok}\nGagal: ${fail}`);
        }

        if (cmd === 'broadcastgrup') {
          if (!argsText) return ctx.reply('Contoh: .broadcastgrup Halo semua grup!');
          const groups = getAllGroups();
          let ok = 0;
          let fail = 0;
          await ctx.reply(`Mengirim broadcast ke ${groups.length} grup...`);
          for (const g of groups) {
            try {
              await ctx.telegram.sendMessage(g.id, `📢 PENGUMUMAN SPIDERIZ BOT\n\n${argsText}`);
              ok++;
            } catch (_) {
              fail++;
            }
            await new Promise(r => setTimeout(r, 50));
          }
          return ctx.reply(`Broadcast grup selesai.\nBerhasil: ${ok}\nGagal: ${fail}`);
        }

        if (cmd === 'leaderboarduser') {
          const top = getTopUsers(20);
          if (top.length === 0) return ctx.reply('Belum ada data user.');
          const rows = top.map((u, idx) => {
            const isOwn = String(u.id) === OWNER_ID || u.is_owner === 1;
            const label = isOwn ? 'Faiz 👑 [OWNER]' : (u.name || 'Pengguna');
            return `${idx + 1}. ${label} - ${u.coin} COIN - Lv ${u.level}`;
          });
          return ctx.reply(`LEADERBOARD USER SPIDERIZ BOT\n\n${rows.join('\n')}`);
        }

        if (cmd === 'leaderboardgrup') {
          const top = getTopGroups(20);
          if (top.length === 0) return ctx.reply('Belum ada data grup.');
          const blocks = [];
          for (let i = 0; i < top.length; i++) {
            const g = top[i];
            let link = g.link;
            let memberCount = g.member_count || 0;
            try {
              const chatInfo = await ctx.telegram.getChat(g.id);
              if (chatInfo.username) {
                link = `https://t.me/${chatInfo.username}`;
              } else if (!link) {
                link = await ctx.telegram.exportChatInviteLink(g.id);
              }
              memberCount = await ctx.telegram.getChatMembersCount(g.id);
              getGroup(g.id, chatInfo.title || g.name, link, memberCount);
            } catch (_) {}
            blocks.push(`${i + 1}. ${g.name || 'Grup Telegram'}\n   ${link || '(Link privat / bot belum admin)'}\n   ${memberCount} Member`);
          }
          return ctx.reply(`LEADERBOARD GRUP SPIDERIZ BOT\n\n${blocks.join('\n\n')}`, { link_preview_options: { is_disabled: true } });
        }
      }

      // --- DOWNLOADER COMMANDS ---
      const downloaderMap = {
        instagram: 'instagram',
        ig: 'instagram',
        tiktok: 'tiktok',
        tt: 'tiktok',
        spotify: 'spotify',
        youtube: 'youtube',
        yt: 'youtube',
        facebook: 'facebook',
        fb: 'facebook',
        threads: 'threads',
        x: 'x',
        twitter: 'x',
        capcut: 'capcut',
        am: 'am',
        pinterest: 'pinterest',
        pin: 'pinterest'
      };

      if (downloaderMap[cmd]) {
        const url = args[0];
        if (!url) return ctx.reply(`Contoh pemakaian: .${cmd} https://...`);
        await ctx.reply('⏳ Sedang mengunduh tanpa watermark...');
        const result = await downloadMedia(downloaderMap[cmd], url);
        if (!result || !result.success) {
          return ctx.reply('Gagal download');
        }
        try {
          if (result.type === 'photos' && Array.isArray(result.urls)) {
            for (const photoUrl of result.urls) {
              await ctx.replyWithPhoto(photoUrl);
            }
            return;
          }
          if (result.type === 'photo') {
            return await ctx.replyWithPhoto(result.url, { caption: result.title || '' });
          }
          if (result.type === 'audio') {
            return await ctx.replyWithAudio(result.url, { title: result.title || 'SPIDERIZ Audio' });
          }
          return await ctx.replyWithVideo(result.url, { caption: `${result.title || ''}\n\nSPIDERIZ BOT`.trim() });
        } catch (_) {
          return ctx.reply('Gagal download');
        }
      }

      if (cmd === 'toaudio') {
        const reply = ctx.message.reply_to_message;
        const media = reply && (reply.video || reply.document || reply.video_note || reply.audio);
        if (!media) {
          return ctx.reply('Reply video dengan perintah .toaudio');
        }
        try {
          const link = await ctx.telegram.getFileLink(media.file_id);
          const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 30000 });
          const tmpIn = path.join(os.tmpdir(), `sp_in_${Date.now()}.mp4`);
          const tmpOut = path.join(os.tmpdir(), `sp_out_${Date.now()}.mp3`);
          fs.writeFileSync(tmpIn, Buffer.from(res.data));

          await new Promise((resolve, reject) => {
            execFile('ffmpeg', ['-y', '-i', tmpIn, '-vn', '-ab', '192k', tmpOut], (err) => {
              if (err) reject(err);
              else resolve();
            });
          }).then(async () => {
            await ctx.replyWithAudio({ source: tmpOut }, { title: 'SPIDERIZ Audio' });
          }).catch(async () => {
            // Fallback if ffmpeg binary is not installed in container
            await ctx.replyWithAudio({ source: Buffer.from(res.data), filename: 'audio.mp3' }, { title: 'SPIDERIZ Audio' });
          }).finally(() => {
            try { fs.unlinkSync(tmpIn); } catch (_) {}
            try { fs.unlinkSync(tmpOut); } catch (_) {}
          });
          return;
        } catch (_) {
          return ctx.reply('Gagal download');
        }
      }

      // --- GAME COMMANDS ---
      const playableGames = ['tebakhewan', 'tebakkota', 'tebakbendera', 'caklontong', 'kuisrandom', 'kuismatematika', 'kuisislami'];
      if (playableGames.includes(cmd)) {
        const res = startGameSession(ctx.chat.id, cmd, ctx.from.id);
        if (res.conflict) {
          return ctx.reply('Game ini lagi jalan di grup ini!');
        }
        return ctx.reply(
          `🎮 GAME: ${cmd.toUpperCase()}\n\n${res.session.question}\n\nPetunjuk: ${res.session.hint || '-'}\nHadiah: +50 COIN\nKetik jawaban langsung di chat atau .nyerah untuk menyerah.`
        );
      }

      if (cmd === 'truthordare') {
        const td = getTruthOrDare(args[0] || '');
        return ctx.reply(`🎲 TRUTH OR DARE (${td.mode})\n\n${td.text}`);
      }

      if (OTHER_GAME_COMMANDS.has(cmd)) {
        return ctx.reply('Game ini lagi jalan di grup ini!');
      }

      if (cmd === 'nyerah') {
        const session = getActiveGame(ctx.chat.id);
        if (!session) {
          return ctx.reply('Tidak ada game yang sedang berjalan di chat ini.');
        }
        clearGameSession(ctx.chat.id);
        const rewardRes = addCoin(ctx.from.id, 1);
        const levelMsg = rewardRes.leveledUp ? `\n🎉 Level naik ke Lv ${rewardRes.level}!` : '';
        return ctx.reply(`🏳️ ${displayNameWithOwner(freshUser)} menyerah!\nJawaban yang benar: ${session.answer.toUpperCase()}\n+1 COIN${levelMsg}`);
      }

      // --- STICKER COMMANDS ---
      if (cmd === 'wm') {
        if (!argsText) {
          return ctx.reply(
            `WM Stiker kamu saat ini:\nPack: ${freshUser.wm_pack || DEFAULT_WM}\nAuthor: ${freshUser.wm_author || 'faiz @istamina'}\n\nUbah dengan: .wm NamaPack|Author\nReset default: .wm reset`
          );
        }
        if (argsText.toLowerCase() === 'reset') {
          setUserWm(ctx.from.id, DEFAULT_WM, 'faiz @istamina');
          return ctx.reply(`WM stiker direset ke default: ${DEFAULT_WM}`);
        }
        const [pack, author] = argsText.split('|').map(s => s.trim());
        setUserWm(ctx.from.id, pack || DEFAULT_WM, author || 'faiz @istamina');
        return ctx.reply(`✅ WM Stiker diperbarui!\nPack: ${pack || DEFAULT_WM}\nAuthor: ${author || 'faiz @istamina'}`);
      }

      if (cmd === 'stiker' || cmd === 'sticker') {
        const reply = ctx.message.reply_to_message;
        const photo = reply && reply.photo ? reply.photo[reply.photo.length - 1] : null;
        const sticker = reply && reply.sticker ? reply.sticker : null;
        if (!photo && !sticker) {
          return ctx.reply('Reply foto atau stiker dengan .stiker (atau kirim foto dengan caption .stiker)');
        }
        try {
          const fileId = photo ? photo.file_id : sticker.file_id;
          const fileLink = await ctx.telegram.getFileLink(fileId);
          const res = await axios.get(fileLink.href, { responseType: 'arraybuffer' });
          const webp = await sharp(Buffer.from(res.data))
            .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 90 })
            .toBuffer();
          const wmWebp = await applyStickerWatermark(webp, freshUser.wm_pack || DEFAULT_WM, freshUser.wm_author || 'faiz @istamina');
          return ctx.replyWithSticker({ source: wmWebp });
        } catch (_) {
          return ctx.reply('Gagal membuat stiker.');
        }
      }

      if (cmd === 'toimage') {
        const reply = ctx.message.reply_to_message;
        if (!reply || !reply.sticker) {
          return ctx.reply('Reply stiker dengan perintah .toimage');
        }
        try {
          const fileLink = await ctx.telegram.getFileLink(reply.sticker.file_id);
          const res = await axios.get(fileLink.href, { responseType: 'arraybuffer' });
          const png = await sharp(Buffer.from(res.data)).png().toBuffer();
          return ctx.replyWithPhoto({ source: png }, { caption: 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot' });
        } catch (_) {
          return ctx.reply('Gagal mengubah stiker ke gambar.');
        }
      }

      if (cmd === 'brat') {
        if (!argsText) return ctx.reply('Contoh: .brat aku ganteng');
        const webp = await createBratSticker(argsText, freshUser, false);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'bratvid') {
        if (!argsText) return ctx.reply('Contoh: .bratvid spideriz bot keren');
        const webp = await createBratVidSticker(argsText, freshUser);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'ttp') {
        if (!argsText) return ctx.reply('Contoh: .ttp halo dunia');
        const webp = await createTtpSticker(argsText, freshUser, false);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'attp') {
        if (!argsText) return ctx.reply('Contoh: .attp spideriz bot');
        const webp = await createTtpSticker(argsText, freshUser, true);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'qc') {
        let isLight = false;
        let quoteText = argsText;
        if (args[0] === '1') {
          isLight = true;
          quoteText = args.slice(1).join(' ').trim();
        }
        if (!quoteText && ctx.message.reply_to_message && ctx.message.reply_to_message.text) {
          quoteText = ctx.message.reply_to_message.text;
        }
        if (!quoteText) return ctx.reply('Contoh: .qc halo semua atau .qc 1 halo semua');
        const sender = ctx.message.reply_to_message && ctx.message.reply_to_message.from
          ? displayNameWithOwner(getUser(ctx.message.reply_to_message.from.id, ctx.message.reply_to_message.from))
          : displayNameWithOwner(freshUser);
        const webp = await createQcSticker(quoteText, sender, isLight, freshUser);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'emojimix') {
        const parts = argsText.split('+').map(s => s.trim()).filter(Boolean);
        if (parts.length < 2) return ctx.reply('Contoh: .emojimix 😭+😂');
        const webp = await createEmojiMixSticker(parts[0], parts[1], freshUser);
        return ctx.replyWithSticker({ source: webp });
      }

      // --- AI COMMANDS (GEMINI SERVER-SIDE) ---
      if (cmd === 'ngobrolai') {
        if (!argsText) return ctx.reply('Contoh: .ngobrolai jelaskan kenapa langit berwarna biru');
        const ai = getGeminiClient();
        if (!ai) {
          return ctx.reply('GEMINI_API_KEY belum diisi oleh owner di .env server.');
        }
        try {
          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: argsText,
            config: {
              systemInstruction: 'Kamu adalah SPIDERIZ BOT, bot Telegram grup iseng buatan Faiz (@istamina). Jawab dengan bahasa Indonesia yang asik, santai, ramah, dan informatif.'
            }
          });
          return ctx.reply(response.text || 'AI tidak mengembalikan jawaban.');
        } catch (err) {
          console.error(`[${formatWib()}] Gemini .ngobrolai error:`, err.message);
          return ctx.reply('Maaf, layanan AI sedang sibuk atau API key tidak valid.');
        }
      }

      if (cmd === 'buatlagu') {
        if (!argsText) return ctx.reply('Contoh: .buatlagu lagu galau anak kos hujan malam');
        const ai = getGeminiClient();
        if (!ai) {
          return ctx.reply('GEMINI_API_KEY belum diisi oleh owner di .env server.');
        }
        try {
          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `Buatkan lirik lagu lengkap (Judul, Chord saran, Verse 1, Chorus, Verse 2, Bridge, Outro) dengan tema: ${argsText}`,
            config: {
              systemInstruction: 'Kamu adalah penulis lagu profesional. Buat lirik berbahasa Indonesia yang puitis, mudah dinyanyikan, dan berstruktur rapi.'
            }
          });
          return ctx.reply(response.text || 'Gagal membuat lirik lagu.');
        } catch (err) {
          console.error(`[${formatWib()}] Gemini .buatlagu error:`, err.message);
          return ctx.reply('Maaf, layanan AI pembuat lagu sedang sibuk.');
        }
      }

      // --- GIFT ---
      if (cmd === 'gift') {
        const target = await findGroupTargetUser(ctx, argsText);
        if (!target) {
          return ctx.reply('Reply pesan user atau tag @username yang mau dikasih gift. Contoh: .gift @user');
        }
        if (String(target.id) === String(ctx.from.id)) {
          return ctx.reply('Tidak bisa mengirim gift ke diri sendiri.');
        }
        db.prepare(`
          INSERT INTO gifts (sender_id, sender_name, receiver_id, receiver_name, amount, message, created_at)
          VALUES (?, ?, ?, ?, 1, ?, ?)
        `).run(String(ctx.from.id), freshUser.name, String(target.id), target.name, argsText || 'Gift', Date.now());
        db.prepare('UPDATE users SET total_gift = COALESCE(total_gift, 0) + 1 WHERE id = ?').run(String(target.id));
        return ctx.reply(`🎁 ${displayNameWithOwner(freshUser)} mengirim 1 Gift kepada ${displayNameWithOwner(target)}!`);
      }

      // --- GROUP COMMANDS ---
      if (cmd === 'afk') {
        const reason = argsText || 'Tanpa alasan';
        setUserAfk(ctx.from.id, reason);
        return ctx.reply(`💤 ${displayNameWithOwner(freshUser)} sekarang AFK.\nAlasan: ${reason}\nWaktu: ${formatWib()}`);
      }

      if (cmd === 'tagme') {
        const label = displayNameWithOwner(freshUser);
        return ctx.reply(`<a href="tg://user?id=${ctx.from.id}">${escapeHtml(label)}</a>`, { parse_mode: 'HTML' });
      }

      if (cmd === 'daftarhbd') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        if (!/^\d{2}-\d{2}-\d{4}$/.test(args[0] || '')) {
          return ctx.reply('Format salah! Gunakan: .daftarhbd DD-MM-YYYY\nContoh: .daftarhbd 17-08-2004');
        }
        const [dd, mm, yyyy] = args[0].split('-').map(Number);
        if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || yyyy < 1940 || yyyy > 2025) {
          return ctx.reply('Tanggal lahir tidak valid!');
        }
        db.prepare(`
          INSERT INTO hbd (group_id, user_id, username, name, birth_date, last_wished_year, created_at)
          VALUES (?, ?, ?, ?, ?, 0, ?)
          ON CONFLICT(group_id, user_id) DO UPDATE SET
            username = excluded.username,
            name = excluded.name,
            birth_date = excluded.birth_date
        `).run(String(ctx.chat.id), String(ctx.from.id), ctx.from.username || '', freshUser.name, args[0], Date.now());
        return ctx.reply(`🎂 Berhasil daftar HBD untuk ${displayNameWithOwner(freshUser)} (${args[0]}). Bot akan mengucapkan tepat jam 00:00 WIB!`);
      }

      if (cmd === 'listdaftarhbd') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const list = db.prepare('SELECT * FROM hbd WHERE group_id = ? ORDER BY birth_date ASC').all(String(ctx.chat.id));
        if (list.length === 0) return ctx.reply('Belum ada yang daftar HBD di grup ini. Ketik .daftarhbd DD-MM-YYYY');
        const lines = list.map((r, i) => {
          const isOwn = String(r.user_id) === OWNER_ID;
          const nm = isOwn ? 'Faiz 👑 [OWNER]' : r.name;
          return `${i + 1}. ${nm} — ${r.birth_date}`;
        });
        return ctx.reply(`🎂 DAFTAR HBD GRUP\n\n${lines.join('\n')}`);
      }

      if (cmd === 'cekabsen' || cmd === 'absen') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const session = db.prepare('SELECT * FROM absen_sessions WHERE group_id = ?').get(String(ctx.chat.id));
        if (!session) return ctx.reply('Belum ada sesi absen aktif. Admin bisa ketik .mulaiabsen');
        if (cmd === 'absen') {
          db.prepare(`
            INSERT INTO absen (group_id, user_id, user_name, is_owner, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(group_id, user_id) DO UPDATE SET note = excluded.note, created_at = excluded.created_at
          `).run(String(ctx.chat.id), String(ctx.from.id), freshUser.name, isOwner(ctx) ? 1 : 0, argsText || 'Hadir', Date.now());
        }
        const rows = db.prepare('SELECT * FROM absen WHERE group_id = ? ORDER BY created_at ASC').all(String(ctx.chat.id));
        const listText = rows.length === 0
          ? 'Belum ada yang absen.'
          : rows.map((r, i) => `${i + 1}. ${String(r.user_id) === OWNER_ID || r.is_owner ? 'Faiz 👑 [OWNER]' : r.user_name} (${r.note || 'Hadir'})`).join('\n');
        return ctx.reply(`📋 ABSEN GRUP: ${session.title}\nTanggal: ${formatWib()}\n\n${listText}\n\nKetik .absen untuk ikut absen!`);
      }

      if (cmd === 'totalmember') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        try {
          const count = await ctx.telegram.getChatMembersCount(ctx.chat.id);
          updateGroupField(ctx.chat.id, 'member_count', count);
          return ctx.reply(`👥 Total member di ${ctx.chat.title}: ${count} Member`);
        } catch (_) {
          return ctx.reply('Gagal mengambil jumlah member grup.');
        }
      }

      if (cmd === 'listadmin') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        try {
          const admins = await ctx.telegram.getChatAdministrators(ctx.chat.id);
          const lines = admins.map((a, i) => {
            const isOwn = String(a.user.id) === OWNER_ID;
            const role = a.status === 'creator' ? 'Pemilik Grup' : 'Admin';
            const name = isOwn ? 'Faiz 👑 [OWNER]' : ([a.user.first_name, a.user.last_name].filter(Boolean).join(' ') || a.user.username);
            return `${i + 1}. ${name} (${role})`;
          });
          return ctx.reply(`🛡️ LIST ADMIN GRUP\n\n${lines.join('\n')}`);
        } catch (_) {
          return ctx.reply('Gagal mengambil daftar admin.');
        }
      }

      if (cmd === 'linkgrup') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        try {
          let link = ctx.chat.username ? `https://t.me/${ctx.chat.username}` : await ctx.telegram.exportChatInviteLink(ctx.chat.id);
          updateGroupField(ctx.chat.id, 'link', link);
          return ctx.reply(`🔗 Link Grup ${ctx.chat.title}:\n${link}`);
        } catch (_) {
          return ctx.reply('Bot harus jadi admin untuk mengambil link invite grup.');
        }
      }

      if (cmd === 'sider') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const members = getGroupMembers(ctx.chat.id);
        if (members.length === 0) return ctx.reply('Belum ada aktivitas member yang tercatat di grup ini.');
        const inactive = [...members].sort((a, b) => a.last_seen - b.last_seen).slice(0, 15);
        const lines = inactive.map((m, i) => {
          const nm = String(m.user_id) === OWNER_ID ? 'Faiz 👑 [OWNER]' : (m.name || 'User');
          const seen = new Date(m.last_seen).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';
          return `${i + 1}. ${nm} — terakhir aktif ${seen}`;
        });
        return ctx.reply(`👀 DETEKSI SIDER GRUP\n\n${lines.join('\n')}`);
      }

      // Admin-only group commands
      const adminCommands = [
        'open', 'close', 'mulaiabsen', 'hidetag', 'pinchat', 'unpinchat',
        'add', 'acc', 'antilink', 'antibadword', 'addbadword',
        'antifoto', 'antistiker', 'antivideo', 'antitagsw', 'welcome'
      ];
      if (adminCommands.includes(cmd)) {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        if (!(await isGroupAdmin(ctx))) {
          return ctx.reply('Khusus admin grup!');
        }

        if (cmd === 'open') {
          try {
            await ctx.telegram.setChatPermissions(ctx.chat.id, {
              can_send_messages: true,
              can_send_audios: true,
              can_send_documents: true,
              can_send_photos: true,
              can_send_videos: true,
              can_send_video_notes: true,
              can_send_voice_notes: true,
              can_send_polls: true,
              can_send_other_messages: true,
              can_add_web_page_previews: true
            });
            updateGroupField(ctx.chat.id, 'open_on', 1);
            updateGroupField(ctx.chat.id, 'close_on', 0);
            return ctx.reply(`🔓 Grup dibuka oleh ${displayNameWithOwner(freshUser)} pada ${formatWib()}`);
          } catch (_) {
            return ctx.reply('Bot harus jadi admin dengan izin kelola grup untuk membuka grup.');
          }
        }

        if (cmd === 'close') {
          try {
            await ctx.telegram.setChatPermissions(ctx.chat.id, {
              can_send_messages: false
            });
            updateGroupField(ctx.chat.id, 'close_on', 1);
            updateGroupField(ctx.chat.id, 'open_on', 0);
            return ctx.reply(`🔒 Grup ditutup oleh ${displayNameWithOwner(freshUser)} pada ${formatWib()}`);
          } catch (_) {
            return ctx.reply('Bot harus jadi admin dengan izin kelola grup untuk menutup grup.');
          }
        }

        if (cmd === 'mulaiabsen') {
          const title = argsText || `Absen ${getWibParts().ddmmyyyy}`;
          db.prepare('DELETE FROM absen WHERE group_id = ?').run(String(ctx.chat.id));
          db.prepare(`
            INSERT INTO absen_sessions (group_id, title, created_by, is_open, created_at)
            VALUES (?, ?, ?, 1, ?)
            ON CONFLICT(group_id) DO UPDATE SET title = excluded.title, created_by = excluded.created_by, is_open = 1, created_at = excluded.created_at
          `).run(String(ctx.chat.id), title, String(ctx.from.id), Date.now());
          return ctx.reply(`📋 Sesi absen "${title}" dimulai!\nKetik .absen untuk mengisi daftar hadir, atau .cekabsen untuk melihat daftar.`);
        }

        if (cmd === 'hidetag') {
          const msg = argsText || 'Perhatian semuanya!';
          const members = getGroupMembers(ctx.chat.id);
          const tags = members.slice(0, 60).map(m => `<a href="tg://user?id=${m.user_id}">\u200B</a>`).join('');
          return ctx.reply(`${escapeHtml(msg)}${tags}`, { parse_mode: 'HTML' });
        }

        if (cmd === 'pinchat') {
          const reply = ctx.message.reply_to_message;
          if (!reply) return ctx.reply('Reply pesan yang mau di-pin dengan .pinchat');
          try {
            await ctx.telegram.pinChatMessage(ctx.chat.id, reply.message_id);
            return ctx.reply('📌 Pesan berhasil di-pin!');
          } catch (_) {
            return ctx.reply('Bot butuh izin pin pesan untuk melakukan ini.');
          }
        }

        if (cmd === 'unpinchat') {
          try {
            if (ctx.message.reply_to_message) {
              await ctx.telegram.unpinChatMessage(ctx.chat.id, ctx.message.reply_to_message.message_id);
            } else {
              await ctx.telegram.unpinChatMessage(ctx.chat.id);
            }
            return ctx.reply('📌 Pin pesan dilepas!');
          } catch (_) {
            return ctx.reply('Bot butuh izin pin pesan untuk melakukan ini.');
          }
        }

        if (cmd === 'add') {
          try {
            const link = ctx.chat.username ? `https://t.me/${ctx.chat.username}` : await ctx.telegram.exportChatInviteLink(ctx.chat.id);
            return ctx.reply(`Telegram membatasi add paksa lewat bot. Bagikan link undangan ini ke user ${argsText || ''}:\n${link}`);
          } catch (_) {
            return ctx.reply('Bot harus jadi admin untuk membuat link undangan grup.');
          }
        }

        if (cmd === 'acc') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target) return ctx.reply('Masukkan user ID atau reply pesan user yang mau di-ACC.');
          try {
            await ctx.telegram.approveChatJoinRequest(ctx.chat.id, Number(target.id));
            return ctx.reply(`✅ Permintaan gabung ${displayNameWithOwner(target)} disetujui!`);
          } catch (_) {
            return ctx.reply('Tidak ada join request tertunda untuk user tersebut atau bot belum punya izin.');
          }
        }

        if (['antilink', 'antibadword', 'antifoto', 'antistiker', 'antivideo', 'antitagsw', 'welcome'].includes(cmd)) {
          const val = (args[0] || '').toLowerCase();
          if (val !== 'on' && val !== 'off') {
            return ctx.reply(`Contoh: .${cmd} on atau .${cmd} off`);
          }
          const field = cmd === 'welcome' ? 'welcome_on' : cmd;
          updateGroupField(ctx.chat.id, field, val === 'on' ? 1 : 0);
          return ctx.reply(`✅ Fitur ${cmd} sekarang ${val.toUpperCase()}.`);
        }

        if (cmd === 'addbadword') {
          if (!argsText) return ctx.reply('Contoh: .addbadword katakasar');
          const g = getGroup(ctx.chat.id);
          let list = [];
          try { list = JSON.parse(g.badwords || '[]'); } catch (_) {}
          if (!list.includes(argsText.toLowerCase())) list.push(argsText.toLowerCase());
          updateGroupField(ctx.chat.id, 'badwords', JSON.stringify(list));
          return ctx.reply(`✅ Kata "${argsText.toLowerCase()}" ditambahkan ke daftar antibadword.`);
        }
      }

      // --- FUN COMMANDS ---
      if (cmd === 'jadian' || cmd === 'pasangantoday') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const members = getGroupMembers(ctx.chat.id);
        if (members.length < 2) return ctx.reply('Minimal harus ada 2 member aktif di grup ini untuk dijodohkan!');
        const idx1 = Math.floor(Math.random() * members.length);
        let idx2 = Math.floor(Math.random() * members.length);
        while (idx2 === idx1) idx2 = Math.floor(Math.random() * members.length);
        const m1 = members[idx1];
        const m2 = members[idx2];
        const wibDate = getWibParts().ddmmyyyy;
        const n1 = String(m1.user_id) === OWNER_ID ? 'Faiz 👑 [OWNER]' : m1.name;
        const n2 = String(m2.user_id) === OWNER_ID ? 'Faiz 👑 [OWNER]' : m2.name;

        db.prepare(`
          INSERT OR REPLACE INTO couples (group_id, user1_id, user1_name, user2_id, user2_name, date_wib, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(String(ctx.chat.id), m1.user_id, n1, m2.user_id, n2, wibDate, Date.now());

        const pct = Math.floor(Math.random() * 41) + 60;
        return ctx.reply(
          `💘 ${cmd === 'jadian' ? 'CIYEEE JADIAN!' : 'PASANGAN HARI INI'}\n\n<a href="tg://user?id=${m1.user_id}">${escapeHtml(n1)}</a> ❤️ <a href="tg://user?id=${m2.user_id}">${escapeHtml(n2)}</a>\nKecocokan: ${pct}%\nTanggal: ${wibDate} WIB`,
          { parse_mode: 'HTML' }
        );
      }

      if (cmd === 'couplegc') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const target = await findGroupTargetUser(ctx, argsText);
        if (!target) return ctx.reply('Reply pesan pasanganmu atau tag @username untuk daftar couple grup!');
        if (String(target.id) === String(ctx.from.id)) return ctx.reply('Tidak bisa couple sama diri sendiri!');
        const wibDate = getWibParts().ddmmyyyy;
        db.prepare(`
          INSERT OR REPLACE INTO couples (group_id, user1_id, user1_name, user2_id, user2_name, date_wib, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(String(ctx.chat.id), String(ctx.from.id), displayNameWithOwner(freshUser), String(target.id), displayNameWithOwner(target), wibDate, Date.now());
        return ctx.reply(`💑 Resmi! ${displayNameWithOwner(freshUser)} ❤️ ${displayNameWithOwner(target)} tercatat sebagai couple grup hari ini (${wibDate} WIB)!`);
      }

      if (cmd === 'listcouplegc') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const list = db.prepare('SELECT * FROM couples WHERE group_id = ? ORDER BY created_at DESC LIMIT 15').all(String(ctx.chat.id));
        if (list.length === 0) return ctx.reply('Belum ada daftar couple di grup ini.');
        const lines = list.map((c, i) => `${i + 1}. ${c.user1_name} ❤️ ${c.user2_name} (${c.date_wib})`);
        return ctx.reply(`💑 LIST COUPLE GRUP\n\n${lines.join('\n')}`);
      }

      if (cmd === 'cekkhodam') {
        const nama = argsText || displayNameWithOwner(freshUser);
        const khodams = [
          'Macan Putih Salto', 'Tuyul S3 Manajemen', 'Naga Indosiar', 'Kucing Oren Pemalas',
          'Pocong Naik Skuter', 'Kulkas 2 Pintu', 'Rawa Rontek Santuy', 'Garuda Keseleo',
          'Kura-kura Ninja', 'Babi Ngepet Crypto', 'Bakso Urat Terbang', 'Sapu Lidi Sakti'
        ];
        const chosen = khodams[Math.floor(Math.random() * khodams.length)];
        return ctx.reply(`🔮 CEK KHODAM\nNama: ${nama}\nKhodam: ${chosen}`);
      }

      if (cmd === 'santet') {
        const target = argsText || 'Si Dia';
        const effects = [
          'sinyal WiFi hilang pas lagi war game',
          'saldo e-wallet kepotong beli gorengan gaib',
          'baterai HP drop dari 80% langsung 2%',
          'tidur ngoroknya bunyi knalpot brong',
          'ketipu link typo pas lagi buru-buru'
        ];
        return ctx.reply(`🕯️ SANTET ONLINE\nTarget: ${target}\nEfek: ${effects[Math.floor(Math.random() * effects.length)]} (canda ya!)`);
      }

      if (cmd === 'siapakahaku') {
        const roles = [
          'Orang paling random tapi bikin grup hidup',
          'Admin bayangan yang suka muncul tengah malam',
          'Kang stiker andalan grup ini',
          'Pencari koin sejati di SPIDERIZ BOT',
          'Si paling kalem tapi diam-diam menghanyutkan'
        ];
        return ctx.reply(`🪞 SIAPAKAH AKU?\n${displayNameWithOwner(freshUser)} adalah: ${roles[Math.floor(Math.random() * roles.length)]}`);
      }

      if (cmd === 'alay') {
        if (!argsText) return ctx.reply('Contoh: .alay aku keren banget');
        const map = { a: '4', e: '3', i: '1', o: '0', s: '5', g: '9' };
        const converted = argsText
          .split('')
          .map((ch, idx) => {
            const low = ch.toLowerCase();
            if (map[low] && idx % 2 === 1) return map[low];
            return idx % 2 === 0 ? ch.toUpperCase() : ch.toLowerCase();
          })
          .join('');
        return ctx.reply(converted);
      }

      if (cmd === 'tarot') {
        const cards = [
          'The Fool — Awal baru penuh keberuntungan menantimu minggu ini.',
          'The Magician — Skill tersembunyimu bakal bikin orang terkesan.',
          'The Empress — Rezeki dan kebahagiaan lagi mengalir lancar.',
          'Wheel of Fortune — Roda nasib berputar ke arah positif, tetap gas!',
          'The Sun — Hari ini penuh energi cerah dan kabar baik.',
          'The Star — Harapan lama yang kamu tunggu perlahan terwujud.'
        ];
        return ctx.reply(`🃏 KARTU TAROT HARI INI\n${cards[Math.floor(Math.random() * cards.length)]}`);
      }

      if (cmd === 'artinama') {
        const nama = argsText || freshUser.name;
        const traits = [
          'Pribadi yang cerdas, kreatif, dan selalu membawa suasana hangat di tongkrongan.',
          'Sosok pekerja keras yang setia kawan dan gampang bikin orang lain nyaman.',
          'Pemikir strategis yang punya insting tajam dan humoris.',
          'Berjiwa pemimpin, penyabar, dan sering jadi tempat curhat teman.'
        ];
        const idx = nama.split('').reduce((a, c) => a + c.charCodeAt(0), 0) % traits.length;
        return ctx.reply(`📖 ARTI NAMA: ${nama}\n${traits[idx]}`);
      }

      if (cmd === 'ramalancinta' || cmd === 'ramalanjodoh') {
        if (!argsText) return ctx.reply(`Contoh: .${cmd} Budi & Ani`);
        const pct = Math.floor(Math.random() * 45) + 55;
        const notes = [
          'Cocok banget! Tinggal komunikasi dijaga biar makin langgeng.',
          'Lumayan serasi, kadang beda pendapat tapi tetap saling kangen.',
          'Chemistry kuat! Ada peluang serius kalau sama-sama jujur.'
        ];
        return ctx.reply(`💞 ${cmd === 'ramalancinta' ? 'RAMALAN CINTA' : 'RAMALAN JODOH'}\nPasangan: ${argsText}\nSkor Kecocokan: ${pct}%\nPrediksi: ${notes[pct % notes.length]}`);
      }

      if (cmd === 'zodiak') {
        const z = (args[0] || '').toLowerCase();
        const ramalan = {
          aries: 'Energi tinggi hari ini, cocok buat eksekusi rencana tertunda.',
          taurus: 'Fokus ke keuangan, ada rezeki kecil yang nggak disangka.',
          gemini: 'Komunikasi lancar, obrolan santai bisa buka peluang baru.',
          cancer: 'Saatnya istirahat sejenak dan manjakan diri sendiri.',
          leo: 'Karisma lagi naik, orang sekitar gampang terinspirasi sama kamu.',
          virgo: 'Detail kecil yang kamu perhatikan hari ini membuahkan hasil besar.',
          libra: 'Keseimbangan emosi bikin hari ini terasa damai dan produktif.',
          scorpio: 'Intuisi tajam, ikuti kata hati dalam mengambil keputusan.',
          sagittarius: 'Jiwa petualang memanggil, coba hal baru biar nggak bosan.',
          capricorn: 'Konsistensi kerja kerasmu mulai kelihatan hasilnya.',
          aquarius: 'Ide unikmu bakal diapresiasi banyak orang hari ini.',
          pisces: 'Kreativitas mengalir deras, cocok buat bikin karya atau nulis.'
        };
        if (!z || !ramalan[z]) {
          return ctx.reply('Contoh: .zodiak leo\nDaftar: aries, taurus, gemini, cancer, leo, virgo, libra, scorpio, sagittarius, capricorn, aquarius, pisces');
        }
        return ctx.reply(`♈ RAMALAN ZODIAK ${z.toUpperCase()}\n${ramalan[z]}`);
      }

      return;
    }

    // 5. Non-command text: Check active Game Session first
    const activeGame = getActiveGame(ctx.chat.id);
    if (activeGame) {
      if (isCorrectAnswer(text, activeGame.answer)) {
        clearGameSession(ctx.chat.id);
        const rewardRes = addCoin(ctx.from.id, 50);
        const levelMsg = rewardRes.leveledUp ? `\n🎉 Selamat! Level kamu naik menjadi Lv ${rewardRes.level}!` : '';
        return ctx.reply(
          `✅ JAWABAN BENAR!\nPemenang: ${displayNameWithOwner(freshUser)}\nJawaban: ${activeGame.answer.toUpperCase()}\nHadiah: +50 COIN (Total Coin: ${rewardRes.coin})${levelMsg}`
        );
      }
      // Do NOT send welcome message when a game is running
      return;
    }

    // 6. Non-command text in Private: Check Anonymous Paired Chat
    if (!isGroupChat(ctx)) {
      const anon = getAnonymousSession(ctx.from.id);
      if (anon && anon.status === 'paired' && anon.partner_id) {
        try {
          await ctx.telegram.sendMessage(anon.partner_id, text);
        } catch (_) {
          await ctx.reply('Gagal mengirim pesan ke pasangan. Ketik .next untuk cari pasangan lain.');
        }
        return;
      }
    }

    // 7. Non-command text fallback: Exact Welcome Message
    return ctx.reply(WELCOME_TEXT);
  });

  // HBD WIB Scheduler: checks every 30s, fires at 00:00 WIB
  setInterval(async () => {
    try {
      const wib = getWibParts();
      if (wib.hour !== '00' || wib.minute !== '00') return;

      const allHbd = db.prepare('SELECT * FROM hbd WHERE last_wished_year < ?').all(wib.year);
      for (const row of allHbd) {
        if (row.birth_date && row.birth_date.startsWith(wib.ddmm)) {
          const tagLabel = row.username ? `@${row.username}` : (row.name || 'Sahabat');
          const msg = `WAH ADA YANG HBD NI, HAPPY BIRTHDAY YA <a href="tg://user?id=${row.user_id}">${escapeHtml(tagLabel)}</a>, AYO SEMUANYA UCAPIN HBD`;
          try {
            await bot.telegram.sendMessage(row.group_id, msg, { parse_mode: 'HTML' });
            db.prepare('UPDATE hbd SET last_wished_year = ? WHERE id = ?').run(wib.year, row.id);
          } catch (err) {
            console.error(`[${formatWib()}] HBD send error for group ${row.group_id}:`, err.message);
          }
        }
      }
    } catch (e) {
      console.error(`[${formatWib()}] HBD scheduler error:`, e.message);
    }
  }, 30000);
}

// Start Express Server + Telegram Polling
app.listen(PORT, '0.0.0.0', async () => {
  console.log(`[${formatWib()}] SPIDERIZ BOT Web Dashboard aktif di http://0.0.0.0:${PORT}`);

  if (!BOT_TOKEN) {
    console.log(`[${formatWib()}] BOT_TOKEN belum diisi di .env. Dashboard tetap aktif, Telegram polling menunggu BOT_TOKEN.`);
    return;
  }

  try {
    const me = await bot.telegram.getMe();
    if (me && me.username) {
      botUsername = `@${me.username}`;
    }
    await bot.launch({ dropPendingUpdates: true });
    botOnline = true;
    console.log(`[${formatWib()}] SPIDERIZ BOT Telegram (${botUsername}) ONLINE 24 JAM!`);
  } catch (err) {
    botOnline = false;
    console.error(`[${formatWib()}] Gagal start Telegram bot:`, err.message);
  }
});

const shutdown = () => {
  if (bot && botOnline) {
    try { bot.stop('SIGTERM'); } catch (_) {}
  }
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
