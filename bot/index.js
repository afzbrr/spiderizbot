require('dotenv').config();

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const express = require('express');
const axios = require('axios');
const sharp = require('sharp');
const { Telegraf, Markup } = require('telegraf');
const { GoogleGenAI, Type } = require('@google/genai');

const {
  db,
  OWNER_ID,
  getWibParts,
  formatWib,
  getUser,
  getUserByUsername,
  addCoin,
  addCoinDirect,
  useLimit,
  addLimit,
  incrementPostingan,
  setUserAfk,
  clearUserAfk,
  setUserWm,
  getGroup,
  updateGroupField,
  setGroupApproved,
  createGroupRequest,
  updateGroupRequestStatus,
  trackGroupMember,
  getGroupMembers,
  getAllUsers,
  getAllGroups,
  getTopUsers,
  getTopLimitUsers,
  getTopCoinUsers,
  createOrder,
  getOrder,
  getLatestPendingOrder,
  isReceiptDuplicate,
  approveOrderAtomically,
  updateOrderStatus,
  getTopGroups,
  getStats,
  getSetting,
  setSetting
} = require('./db');

const {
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
} = require('./menus');

const {
  ALL_PLAYABLE_GAMES,
  getActiveGame,
  startGameSession,
  clearGameSession,
  evaluateGameInput,
  getTruthOrDare
} = require('./games');

const { downloadMedia } = require('./downloader');

const DEFAULT_WM = 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot';
const GROUP_REJECT_TEXT = 'halo kak maaf permintaan masukin bot ke grup di tolak, silahkan kirim permintaan masukin bot lagi';
const QRIS_IMAGE_PATH = path.join(__dirname, '..', 'public', 'assets', 'aistudio', 'IMG_20260920_210457_246_ab87caf4.png');
const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = (process.env.BOT_TOKEN || '').trim();
const START_TIME = Date.now();

let botOnline = false;
let botUsername = '@spideriz_bot';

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

function isPrivateBotBlocked(ctx) {
  if (isGroupChat(ctx) || isOwner(ctx)) return false;
  return getSetting('private_bot_mode', '0') === '1';
}

const PRIVATE_BOT_BLOCKED_TEXT = '🔒 Bot sedang dalam mode pribadi (.pribadibot). Saat ini hanya Owner Faiz (@istamina) yang bisa memakai bot di chat pribadi.';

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

async function verifyQrisReceiptWithGemini(imageBuffer, mimeType, expectedPrice) {
  const ai = getGeminiClient();
  if (!ai) {
    return { available: false, reason: 'GEMINI_API_KEY belum diisi.' };
  }

  try {
    const prompt =
      `Periksa gambar ini dengan ketat apakah ini adalah bukti pembayaran / screenshot transfer QRIS / e-wallet / m-banking Indonesia yang ASLI dan SUKSES. ` +
      `Nominal yang diharapkan minimal Rp ${expectedPrice}. ` +
      `Ekstrak nominal Rupiah yang dibayar (integer tanpa titik/koma desimal, misal Rp 500 atau Rp 500,00 -> 500), status berhasil/sukses, nama merchant/penerima (misal SPIVER STORE / QRIS jika tertera), dan nomor referensi/ID transaksi jika terlihat.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType || 'image/jpeg',
              data: Buffer.from(imageBuffer).toString('base64')
            }
          },
          { text: prompt }
        ]
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isPaymentReceipt: {
              type: Type.BOOLEAN,
              description: 'True only if the image is clearly a digital payment, QRIS, e-wallet, or bank transfer receipt.'
            },
            isSuccess: {
              type: Type.BOOLEAN,
              description: 'True only if the receipt clearly shows payment succeeded (Berhasil, Sukses, Selesai, Paid) and not pending/failed/canceled.'
            },
            amountPaid: {
              type: Type.INTEGER,
              description: 'Exact Rupiah amount paid as an integer (e.g. 200, 500, 1000).'
            },
            merchantName: {
              type: Type.STRING,
              description: 'Recipient or QRIS merchant name if visible.'
            },
            referenceId: {
              type: Type.STRING,
              description: 'Transaction reference number, RRN, or transaction ID if visible, else empty string.'
            },
            reason: {
              type: Type.STRING,
              description: 'Short Indonesian explanation of the verification result.'
            }
          },
          required: ['isPaymentReceipt', 'isSuccess', 'amountPaid', 'merchantName', 'referenceId', 'reason']
        }
      }
    });

    const parsed = JSON.parse((response.text || '{}').trim());
    return { available: true, ...parsed };
  } catch (err) {
    console.error(`[${formatWib()}] Gemini QRIS verify error:`, err.message);
    return { available: true, error: true, isPaymentReceipt: false, isSuccess: false, amountPaid: 0, merchantName: '', referenceId: '', reason: 'Gagal membaca gambar bukti transfer.' };
  }
}

// WebP EXIF watermark injection ("SPIDERIZ BOT ON TELEGRAM @spideriz_bot")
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

async function applyStickerWatermark(webpBuffer, packName = DEFAULT_WM, authorName = 'faiz @istamina') {
  try {
    const exifData = buildStickerExif(packName, authorName);
    return injectWebpExifChunk(webpBuffer, exifData);
  } catch (_) {
    return webpBuffer;
  }
}

function wrapTextLines(text, maxChars = 18, maxLines = 8) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const w of words) {
    if (w.length > maxChars) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < w.length; i += maxChars) {
        lines.push(w.slice(i, i + maxChars));
      }
      continue;
    }
    if ((current + ' ' + w).trim().length <= maxChars) {
      current = (current + ' ' + w).trim();
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

// WhatsApp-style .brat sticker (white square, tight condensed lowercase left-aligned text + subtle brat blur)
function buildBratLayout(text) {
  const clean = String(text || '').trim().toLowerCase();
  const charLen = clean.length;
  const maxChars = charLen <= 14 ? 10 : (charLen <= 32 ? 12 : (charLen <= 64 ? 15 : 18));
  const lines = wrapTextLines(clean, maxChars, 8);
  const maxLineLen = Math.max(...lines.map(l => l.length), 1);

  let fontSize = Math.floor(
    Math.min(450 / Math.max(maxLineLen * 0.48, 1), 430 / Math.max(lines.length * 1.15, 1))
  );
  fontSize = Math.max(38, Math.min(112, fontSize));
  const lineHeight = Math.round(fontSize * 1.12);
  const startY = 30 + fontSize * 0.85;
  return { lines, fontSize, lineHeight, startY };
}

function buildBratSvg(text, layoutOverride = null, linesOverride = null) {
  const layout = layoutOverride || buildBratLayout(text);
  const lines = linesOverride || layout.lines;

  const tspans = lines
    .map((line, i) => `<text x="28" y="${layout.startY + i * layout.lineHeight}" text-anchor="start" font-family="Liberation Sans Narrow, Arial Narrow, Liberation Sans, Noto Sans, sans-serif" font-weight="600" letter-spacing="-1.2" font-size="${layout.fontSize}" fill="#050505" filter="url(#bratBlur)">${escapeXml(line)}</text>`)
    .join('');

  return `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="bratBlur">
        <feGaussianBlur stdDeviation="0.8"/>
      </filter>
    </defs>
    <rect width="512" height="512" fill="#ffffff"/>
    ${tspans}
  </svg>`;
}

function sliceLinesByWordCount(fullLines, wordLimit) {
  const out = [];
  let count = 0;
  for (const line of fullLines) {
    const words = line.split(/\s+/).filter(Boolean);
    const taken = [];
    for (const w of words) {
      if (count >= wordLimit) break;
      taken.push(w);
      count++;
    }
    if (taken.length > 0) {
      out.push(taken.join(' '));
    }
    if (count >= wordLimit) break;
  }
  return out;
}

async function createBratSticker(text, user) {
  const svg = buildBratSvg(text);
  const rawWebp = await sharp(Buffer.from(svg)).webp({ quality: 92 }).toBuffer();
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

async function encodeFramesToWebmSticker(pngBuffers, inputFps = 4, transparent = false) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp_stk_'));
  const outPath = path.join(tmpDir, 'out.webm');
  try {
    pngBuffers.forEach((buf, idx) => {
      const fname = `frame_${String(idx).padStart(3, '0')}.png`;
      fs.writeFileSync(path.join(tmpDir, fname), buf);
    });

    const args = [
      '-y',
      '-framerate', String(inputFps),
      '-i', path.join(tmpDir, 'frame_%03d.png'),
      '-c:v', 'libvpx-vp9',
      '-pix_fmt', transparent ? 'yuva420p' : 'yuv420p',
      '-vf', 'scale=512:512,fps=15',
      '-b:v', '180k',
      '-crf', '33',
      '-an',
      '-t', '2.8'
    ];
    if (transparent) {
      args.push('-auto-alt-ref', '0');
    }
    args.push(outPath);

    await new Promise((resolve, reject) => {
      execFile('ffmpeg', args, { timeout: 20000 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    const webmBuf = fs.readFileSync(outPath);
    if (webmBuf && webmBuf.length > 0 && webmBuf.length <= 255 * 1024) {
      return webmBuf;
    }
    await new Promise((resolve, reject) => {
      const retryArgs = args.map(a => (a === '180k' ? '95k' : a === '33' ? '40' : a));
      execFile('ffmpeg', retryArgs, { timeout: 20000 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    return fs.readFileSync(outPath);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

// WhatsApp-style .bratvid animated WebM video sticker (fixed final fontSize, word-by-word reveal)
async function createBratVidSticker(text, user) {
  const clean = String(text || '').trim().toLowerCase();
  const fullLayout = buildBratLayout(clean);
  const totalWords = fullLayout.lines.join(' ').split(/\s+/).filter(Boolean).length;
  const frameSvgs = [];

  if (totalWords > 1) {
    for (let k = 1; k <= totalWords; k++) {
      const partialLines = sliceLinesByWordCount(fullLayout.lines, k);
      frameSvgs.push(buildBratSvg(clean, fullLayout, partialLines));
    }
  } else {
    const single = fullLayout.lines[0] || 'brat';
    const maxStep = Math.min(single.length, 8);
    if (single.length <= 2) {
      frameSvgs.push(buildBratSvg(clean, fullLayout, [single[0]]));
      frameSvgs.push(buildBratSvg(clean, fullLayout, [single]));
    } else {
      let prev = '';
      for (let i = 1; i <= maxStep; i++) {
        const idx = Math.ceil((i / maxStep) * single.length);
        const slice = single.slice(0, idx);
        if (slice !== prev) {
          frameSvgs.push(buildBratSvg(clean, fullLayout, [slice]));
          prev = slice;
        }
      }
    }
  }

  // Hold final completed frame cleanly (~1.1s) before looping
  const finalSvg = buildBratSvg(clean, fullLayout, fullLayout.lines);
  frameSvgs.push(finalSvg, finalSvg, finalSvg);

  try {
    const pngFrames = [];
    for (const svg of frameSvgs) {
      pngFrames.push(await sharp(Buffer.from(svg)).png().toBuffer());
    }
    const inputFps = Math.max(2, Math.min(5, Number((pngFrames.length / 2.4).toFixed(2))));
    const webmBuf = await encodeFramesToWebmSticker(pngFrames, inputFps, false);
    return { buffer: webmBuf, filename: 'bratvid.webm' };
  } catch (err) {
    console.error(`[${formatWib()}] createBratVidSticker ffmpeg fallback:`, err.message);
    const webp = await createBratSticker(text, user);
    return { buffer: webp, filename: 'brat.webp' };
  }
}

// WhatsApp-style .ttp & .attp sticker (single centered bold outlined text, transparent WebM rainbow cycle for attp)
async function createTtpSticker(text, user, animated = false) {
  const clean = String(text || '').trim();
  const maxChars = clean.length <= 20 ? 11 : 15;
  const lines = wrapTextLines(clean, maxChars, 6);
  const maxLineLen = Math.max(...lines.map(l => l.length), 1);
  let fontSize = Math.floor(450 / Math.max(maxLineLen * 0.62, lines.length * 1.15));
  fontSize = Math.max(40, Math.min(96, fontSize));
  const lineHeight = fontSize * 1.18;
  const startY = 256 - ((lines.length - 1) * lineHeight) / 2;
  const palette = ['#ff1744', '#ff9100', '#ffea00', '#00e676', '#00e5ff', '#2979ff', '#d500f9'];

  if (animated) {
    try {
      const colorPngs = [];
      for (const color of palette) {
        const tspans = lines
          .map((line, idx) => `<text x="256" y="${startY + idx * lineHeight}" text-anchor="middle" dominant-baseline="middle" font-family="Impact, Arial Black, Helvetica Neue, Arial, sans-serif" font-weight="900" font-size="${fontSize}" stroke="#000000" stroke-width="10" stroke-linejoin="round" paint-order="stroke" fill="${color}">${escapeXml(line)}</text>`)
          .join('');
        const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${tspans}</svg>`;
        colorPngs.push(await sharp(Buffer.from(svg)).png().toBuffer());
      }
      // Two full rainbow cycles at 6 fps = 2.33s smooth animated transparent video sticker
      const frames = [...colorPngs, ...colorPngs];
      const webmBuf = await encodeFramesToWebmSticker(frames, 6, true);
      return { buffer: webmBuf, filename: 'attp.webm' };
    } catch (err) {
      console.error(`[${formatWib()}] createTtpSticker animated fallback:`, err.message);
    }
  }

  const tspans = lines
    .map((line, idx) => `<text x="256" y="${startY + idx * lineHeight}" text-anchor="middle" dominant-baseline="middle" font-family="Impact, Arial Black, Helvetica Neue, Arial, sans-serif" font-weight="900" font-size="${fontSize}" stroke="#000000" stroke-width="10" stroke-linejoin="round" paint-order="stroke" fill="#ffffff">${escapeXml(line)}</text>`)
    .join('');
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${tspans}</svg>`;
  const rawWebp = await sharp(Buffer.from(svg)).webp({ quality: 92 }).toBuffer();
  const wmWebp = await applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
  return { buffer: wmWebp, filename: 'ttp.webp' };
}

// Compact WhatsApp-style .qc bubble with color selector
const QC_COLORS = {
  biru: { bg: '#1d4ed8', name: '#bfdbfe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  blue: { bg: '#1d4ed8', name: '#bfdbfe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  birumuda: { bg: '#0284c7', name: '#e0f2fe', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  merah: { bg: '#dc2626', name: '#fecaca', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  red: { bg: '#dc2626', name: '#fecaca', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  hijau: { bg: '#15803d', name: '#bbf7d0', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  green: { bg: '#15803d', name: '#bbf7d0', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  kuning: { bg: '#facc15', name: '#713f12', text: '#111827', time: 'rgba(17,24,39,0.65)' },
  yellow: { bg: '#facc15', name: '#713f12', text: '#111827', time: 'rgba(17,24,39,0.65)' },
  pink: { bg: '#db2777', name: '#fbcfe8', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  merahmuda: { bg: '#db2777', name: '#fbcfe8', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  ungu: { bg: '#7c3aed', name: '#ddd6fe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  purple: { bg: '#7c3aed', name: '#ddd6fe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  oren: { bg: '#ea580c', name: '#fed7aa', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  orange: { bg: '#ea580c', name: '#fed7aa', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  hitam: { bg: '#18181b', name: '#38bdf8', text: '#f4f4f5', time: 'rgba(244,244,245,0.65)' },
  black: { bg: '#18181b', name: '#38bdf8', text: '#f4f4f5', time: 'rgba(244,244,245,0.65)' },
  putih: { bg: '#ffffff', name: '#0284c7', text: '#111827', time: 'rgba(17,24,39,0.55)' },
  white: { bg: '#ffffff', name: '#0284c7', text: '#111827', time: 'rgba(17,24,39,0.55)' },
  abu: { bg: '#374151', name: '#93c5fd', text: '#f9fafb', time: 'rgba(249,250,251,0.65)' },
  gray: { bg: '#374151', name: '#93c5fd', text: '#f9fafb', time: 'rgba(249,250,251,0.65)' },
  grey: { bg: '#374151', name: '#93c5fd', text: '#f9fafb', time: 'rgba(249,250,251,0.65)' },
  coklat: { bg: '#78350f', name: '#fde68a', text: '#ffffff', time: 'rgba(255,255,255,0.7)' },
  brown: { bg: '#78350f', name: '#fde68a', text: '#ffffff', time: 'rgba(255,255,255,0.7)' },
  tosca: { bg: '#0d9488', name: '#ccfbf1', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  cyan: { bg: '#0d9488', name: '#ccfbf1', text: '#ffffff', time: 'rgba(255,255,255,0.75)' }
};

function parseQcArgs(rawArgs, repliedText = '') {
  let clean = String(rawArgs || '').trim();
  if (clean.startsWith('1 ')) {
    clean = clean.slice(2).trim();
  } else if (clean === '1') {
    clean = '';
  }

  let colorKey = null;

  // Check trailing parenthesized color like: "(halo) (biru)" or "halo (biru)"
  const parenMatch = clean.match(/\(([a-zA-Z]+)\)\s*$/);
  if (parenMatch) {
    const candidate = parenMatch[1].toLowerCase();
    if (QC_COLORS[candidate]) {
      colorKey = candidate;
      clean = clean.slice(0, parenMatch.index).trim();
    }
  }

  // Check trailing plain word color like: "halo biru"
  if (!colorKey && clean) {
    const tokens = clean.split(/\s+/);
    const lastToken = tokens[tokens.length - 1].replace(/[()]/g, '').toLowerCase();
    if (QC_COLORS[lastToken]) {
      colorKey = lastToken;
      clean = tokens.slice(0, -1).join(' ').trim();
    }
  }

  // Strip outer parentheses around text if user literally typed "(teks)"
  if (clean.startsWith('(') && clean.endsWith(')')) {
    clean = clean.slice(1, -1).trim();
  }

  if (!clean && repliedText) {
    clean = repliedText.trim();
  }

  return { text: clean, colorKey };
}

async function createQcSticker(text, senderName, colorKey, user) {
  const palette = QC_COLORS[colorKey] || {
    bg: '#1f2c34',
    name: '#34d399',
    text: '#f8fafc',
    time: 'rgba(248,250,252,0.6)'
  };

  const lines = wrapTextLines(text, 24, 7);
  const cleanSender = String(senderName || 'User').slice(0, 22);
  const wib = getWibParts();
  const timeText = `${wib.hour}.${wib.minute}`;
  const initial = cleanSender.trim().charAt(0).toUpperCase() || 'U';

  const maxLineLen = Math.max(...lines.map(l => l.length), 4);
  const contentWidth = Math.max(cleanSender.length * 10.5 + 48, maxLineLen * 11.2 + 56, 175);
  const boxWidth = Math.min(390, Math.round(contentWidth));
  const boxHeight = Math.max(82, 58 + lines.length * 25 + 16);

  const totalWidth = 54 + boxWidth;
  const startX = Math.max(14, Math.floor((512 - totalWidth) / 2));
  const boxX = startX + 54;
  const boxY = Math.max(36, Math.floor((512 - boxHeight) / 2));

  const textTags = lines
    .map((line, i) => `<text x="${boxX + 16}" y="${boxY + 56 + i * 25}" font-family="Helvetica Neue, Arial, sans-serif" font-size="20" fill="${palette.text}">${escapeXml(line)}</text>`)
    .join('');

  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <circle cx="${startX + 22}" cy="${boxY + 22}" r="22" fill="#0ea5e9"/>
    <text x="${startX + 22}" y="${boxY + 29}" text-anchor="middle" font-family="Helvetica Neue, Arial, sans-serif" font-weight="700" font-size="20" fill="#ffffff">${escapeXml(initial)}</text>
    <polygon points="${boxX - 9},${boxY + 12} ${boxX + 4},${boxY + 12} ${boxX + 4},${boxY + 26}" fill="${palette.bg}"/>
    <rect x="${boxX}" y="${boxY}" width="${boxWidth}" height="${boxHeight}" rx="14" fill="${palette.bg}"/>
    <text x="${boxX + 16}" y="${boxY + 28}" font-family="Helvetica Neue, Arial, sans-serif" font-weight="700" font-size="16" fill="${palette.name}">${escapeXml(cleanSender)}</text>
    ${textTags}
    <text x="${boxX + boxWidth - 14}" y="${boxY + boxHeight - 10}" text-anchor="end" font-family="Helvetica Neue, Arial, sans-serif" font-size="12" fill="${palette.time}">${escapeXml(timeText)}</text>
  </svg>`;

  const rawWebp = await sharp(Buffer.from(svg)).webp({ quality: 92 }).toBuffer();
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

// iPhone iOS Lock Screen / iMessage Notification Sticker (.stikerteksip)
async function createIphoneTextSticker(text, senderName, user) {
  const cleanSender = String(senderName || 'Pengguna').slice(0, 24);
  const lines = wrapTextLines(text, 28, 7);
  const wib = getWibParts();
  const timeText = `${wib.hour}:${wib.minute} WIB`;

  const cardWidth = 444;
  const cardX = 34;
  const cardHeight = Math.max(122, 86 + lines.length * 26);
  const cardY = Math.max(36, Math.floor((512 - cardHeight) / 2));

  const msgLines = lines
    .map((line, i) => `<text x="${cardX + 22}" y="${cardY + 86 + i * 26}" font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, Arial, sans-serif" font-size="20" fill="#1c1c1e">${escapeXml(line)}</text>`)
    .join('');

  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="iosShadow" x="-10%" y="-10%" width="120%" height="120%">
        <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.26"/>
      </filter>
    </defs>
    <rect x="${cardX}" y="${cardY}" width="${cardWidth}" height="${cardHeight}" rx="26" fill="#f2f2f7" fill-opacity="0.97" stroke="rgba(255,255,255,0.85)" stroke-width="1.5" filter="url(#iosShadow)"/>
    <rect x="${cardX + 18}" y="${cardY + 16}" width="24" height="24" rx="6" fill="#34c759"/>
    <path d="M${cardX + 24} ${cardY + 26} a6 5 0 1 1 12 0 a6 5 0 0 1 -6 5 l-4 3 l1 -4 a5 4 0 0 1 -3 -4 z" fill="#ffffff"/>
    <text x="${cardX + 50}" y="${cardY + 33}" font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, Arial, sans-serif" font-size="13" font-weight="600" fill="#636366" letter-spacing="0.4">PESAN</text>
    <text x="${cardX + cardWidth - 20}" y="${cardY + 33}" text-anchor="end" font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, Arial, sans-serif" font-size="13" fill="#8e8e93">${escapeXml(timeText)}</text>
    <text x="${cardX + 22}" y="${cardY + 60}" font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, Arial, sans-serif" font-size="18" font-weight="700" fill="#000000">${escapeXml(cleanSender)}</text>
    ${msgLines}
  </svg>`;

  const rawWebp = await sharp(Buffer.from(svg)).webp({ quality: 94 }).toBuffer();
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

// iPhone Long-Press Chat Quote Screenshot Sticker (.stikerteksip2 - full-bleed portrait WhatsApp iOS screenshot)
async function createIphoneChatQuoteSticker(text, _senderName, user) {
  const width = 300;
  const height = 512;
  const cleanText = String(text || '').trim();
  const lines = wrapTextLines(cleanText, 27, 6);
  const wib = getWibParts();
  const timeText = `${wib.hour}.${wib.minute}`;

  const isSingleShort = lines.length === 1 && lines[0].length <= 23;
  let bubbleW;
  let bubbleH;
  if (isSingleShort) {
    bubbleW = Math.max(114, Math.min(248, Math.round(lines[0].length * 7.1 + 56)));
    bubbleH = 31;
  } else {
    const maxLineLen = Math.max(...lines.map(l => l.length), 10);
    bubbleW = Math.min(252, Math.max(150, Math.round(maxLineLen * 7.2 + 34)));
    bubbleH = 22 + lines.length * 17 + 14;
  }

  const reactionW = 224;
  const reactionH = 35;
  const menuW = 196;
  const rowH = 28;
  const menuRows = [
    {
      label: 'Beri Bintang',
      color: '#f5f5f7',
      iconPath: '<polygon points="12,3 14.7,8.6 21,9.5 16.4,13.9 17.5,20.1 12,17.2 6.5,20.1 7.6,13.9 3,9.5 9.3,8.6" fill="none" stroke="#f5f5f7" stroke-width="1.6" stroke-linejoin="round"/>'
    },
    {
      label: 'Balas',
      color: '#f5f5f7',
      iconPath: '<path d="M9 14L4 9l5-5" fill="none" stroke="#f5f5f7" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 19v-3a6 6 0 0 0-6-6H4" fill="none" stroke="#f5f5f7" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'
    },
    {
      label: 'Teruskan',
      color: '#f5f5f7',
      iconPath: '<path d="M15 14l5-5-5-5" fill="none" stroke="#f5f5f7" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 19v-3a6 6 0 0 1 6-6h10" fill="none" stroke="#f5f5f7" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'
    },
    {
      label: 'Salin',
      color: '#f5f5f7',
      iconPath: '<rect x="8" y="8" width="11" height="12" rx="2" fill="none" stroke="#f5f5f7" stroke-width="1.6"/><path d="M5 16V6a2 2 0 0 1 2-2h8" fill="none" stroke="#f5f5f7" stroke-width="1.6" stroke-linecap="round"/>'
    },
    {
      label: 'Sematkan',
      color: '#f5f5f7',
      iconPath: '<path d="M12 17v5M7 5h10l-1.5 5 2 3H6.5l2-3L7 5z" fill="none" stroke="#f5f5f7" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
    },
    {
      label: 'Laporkan',
      color: '#f5f5f7',
      iconPath: '<path d="M12 4L3 20h18L12 4z" fill="none" stroke="#f5f5f7" stroke-width="1.6" stroke-linejoin="round"/><line x1="12" y1="10" x2="12" y2="14" stroke="#f5f5f7" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="17" r="0.9" fill="#f5f5f7"/>'
    },
    {
      label: 'Hapus',
      color: '#ff453a',
      iconPath: '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6" fill="none" stroke="#ff453a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
    }
  ];
  const menuH = menuRows.length * rowH;

  const totalStackH = reactionH + 7 + bubbleH + 7 + menuH;
  const topY = Math.max(78, Math.min(200, Math.floor((height - totalStackH) * 0.62)));

  const leftEdge = 14;
  const reactionX = leftEdge;
  const reactionY = topY;

  const bubbleX = leftEdge;
  const bubbleY = reactionY + reactionH + 7;

  const menuX = leftEdge;
  const menuY = bubbleY + bubbleH + 7;

  const msgLines = isSingleShort
    ? `<text x="${bubbleX + 12}" y="${bubbleY + 20}" font-family="Noto Sans, Liberation Sans, Arial, sans-serif" font-size="12.5" fill="#f5f5f7">${escapeXml(lines[0])}</text>`
    : lines
        .map((line, i) => `<text x="${bubbleX + 12}" y="${bubbleY + 22 + i * 17}" font-family="Noto Sans, Liberation Sans, Arial, sans-serif" font-size="12.5" fill="#f5f5f7">${escapeXml(line)}</text>`)
        .join('');

  const timeY = isSingleShort ? bubbleY + 21 : bubbleY + bubbleH - 8;

  const menuItemsSvg = menuRows
    .map((r, i) => {
      const y = menuY + i * rowH;
      const divider = i > 0 ? `<line x1="${menuX}" y1="${y}" x2="${menuX + menuW}" y2="${y}" stroke="rgba(255,255,255,0.12)" stroke-width="0.8"/>` : '';
      return `${divider}
        <text x="${menuX + 13}" y="${y + 18}" font-family="Noto Sans, Liberation Sans, Arial, sans-serif" font-size="11.5" font-weight="500" fill="${r.color}">${escapeXml(r.label)}</text>
        <g transform="translate(${menuX + menuW - 26}, ${y + 6}) scale(0.68)">${r.iconPath}</g>`;
    })
    .join('');

  const emojiPngs = [];
  const emojiFiles = ['1f44d.png', '2764-fe0f.png', '1f602.png', '1f62e.png', '1f622.png', '1f64f.png'];
  const emojiDir = path.join(__dirname, 'assets', 'emoji');
  const useAppleEmojiAssets = emojiFiles.every(f => fs.existsSync(path.join(emojiDir, f)));
  if (useAppleEmojiAssets) {
    for (let idx = 0; idx < emojiFiles.length; idx++) {
      const iconBuf = await sharp(path.join(emojiDir, emojiFiles[idx]))
        .resize(20, 20, { fit: 'contain' })
        .png()
        .toBuffer();
      emojiPngs.push({
        input: iconBuf,
        left: Math.round(reactionX + 24 + idx * 29 - 10),
        top: Math.round(reactionY + 17.5 - 10)
      });
    }
  }

  const emojiFallbackSvg = useAppleEmojiAssets
    ? ''
    : ['👍', '❤️', '😂', '😮', '😢', '🙏']
        .map((em, idx) => `<text x="${reactionX + 24 + idx * 29}" y="${reactionY + 23}" text-anchor="middle" font-family="Noto Color Emoji, Noto Sans, sans-serif" font-size="16">${em}</text>`)
        .join('');

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="waBlur" x="-15%" y="-15%" width="130%" height="130%">
        <feGaussianBlur stdDeviation="7.5"/>
      </filter>
      <filter id="iosCardShadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#000000" flood-opacity="0.45"/>
      </filter>
    </defs>

    <!-- Full-bleed dark WhatsApp background -->
    <rect width="${width}" height="${height}" fill="#0a110e"/>

    <!-- Blurred background WhatsApp conversation -->
    <g filter="url(#waBlur)">
      <rect x="0" y="0" width="${width}" height="64" fill="#18221e"/>
      <circle cx="44" cy="42" r="14" fill="#525a57"/>
      <rect x="66" y="34" width="110" height="12" rx="6" fill="#9ca3af" fill-opacity="0.55"/>
      <rect x="242" y="35" width="42" height="10" rx="5" fill="#6b7280" fill-opacity="0.45"/>

      <rect x="14" y="78" width="170" height="32" rx="12" fill="#1e2723"/>
      <rect x="112" y="122" width="174" height="38" rx="12" fill="#0d4b3c"/>
      <rect x="14" y="172" width="150" height="30" rx="12" fill="#1e2723"/>
      <rect x="86" y="216" width="200" height="44" rx="12" fill="#115c49"/>
      <rect x="14" y="274" width="196" height="52" rx="12" fill="#1e2723"/>
      <rect x="98" y="340" width="188" height="42" rx="12" fill="#0f5342"/>
      <rect x="14" y="394" width="140" height="32" rx="12" fill="#1e2723"/>
      <rect x="140" y="434" width="146" height="30" rx="12" fill="#0d4b3c"/>

      <rect x="0" y="472" width="${width}" height="40" fill="#141c19"/>
      <rect x="38" y="480" width="212" height="22" rx="11" fill="#232d29"/>
      <circle cx="272" cy="491" r="11" fill="#10b981" fill-opacity="0.7"/>
    </g>

    <!-- Soft dark frost overlay -->
    <rect width="${width}" height="${height}" fill="#070a09" fill-opacity="0.34"/>

    <!-- iPhone Top Status Bar -->
    <text x="12" y="15" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="8.5" font-weight="600" letter-spacing="0.2" fill="#f2f2f7">INDOSAT</text>
    <rect x="57" y="12.5" width="2" height="3" rx="0.5" fill="#f2f2f7"/>
    <rect x="60.5" y="11" width="2" height="4.5" rx="0.5" fill="#f2f2f7"/>
    <rect x="64" y="9.5" width="2" height="6" rx="0.5" fill="#f2f2f7"/>
    <rect x="67.5" y="8" width="2" height="7.5" rx="0.5" fill="rgba(242,242,247,0.4)"/>
    <text x="${width / 2}" y="15" text-anchor="middle" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="9.5" font-weight="600" fill="#f2f2f7">${escapeXml(timeText)}</text>
    <text x="262" y="15" text-anchor="end" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="8.5" font-weight="600" fill="#f2f2f7">64%</text>
    <rect x="266" y="7.5" width="18" height="9" rx="2.2" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="1"/>
    <rect x="267.5" y="9" width="11.5" height="6" rx="1" fill="#30d158"/>
    <rect x="285" y="10" width="1.6" height="4" rx="0.6" fill="rgba(255,255,255,0.65)"/>

    <!-- Floating iOS Emoji Reaction Bar -->
    <rect x="${reactionX}" y="${reactionY}" width="${reactionW}" height="${reactionH}" rx="17.5" fill="#2c2d30" stroke="rgba(255,255,255,0.08)" stroke-width="0.8" filter="url(#iosCardShadow)"/>
    ${emojiFallbackSvg}
    <circle cx="${reactionX + reactionW - 18}" cy="${reactionY + reactionH / 2}" r="10.5" fill="rgba(255,255,255,0.13)"/>
    <line x1="${reactionX + reactionW - 22.5}" y1="${reactionY + reactionH / 2}" x2="${reactionX + reactionW - 13.5}" y2="${reactionY + reactionH / 2}" stroke="#d1d5db" stroke-width="1.6" stroke-linecap="round"/>
    <line x1="${reactionX + reactionW - 18}" y1="${reactionY + reactionH / 2 - 4.5}" x2="${reactionX + reactionW - 18}" y2="${reactionY + reactionH / 2 + 4.5}" stroke="#d1d5db" stroke-width="1.6" stroke-linecap="round"/>

    <!-- Focused Dark-Grey WhatsApp Bubble (Left-Aligned) -->
    <polygon points="${bubbleX - 4},${bubbleY + 2} ${bubbleX + 8},${bubbleY + 2} ${bubbleX + 2},${bubbleY + 12}" fill="#28292b"/>
    <rect x="${bubbleX}" y="${bubbleY}" width="${bubbleW}" height="${bubbleH}" rx="12" fill="#28292b" filter="url(#iosCardShadow)"/>
    ${msgLines}
    <text x="${bubbleX + bubbleW - 10}" y="${timeY}" text-anchor="end" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="9" fill="#98989f">${escapeXml(timeText)}</text>

    <!-- Floating iOS Context Menu -->
    <rect x="${menuX}" y="${menuY}" width="${menuW}" height="${menuH}" rx="12" fill="#232426" fill-opacity="0.96" stroke="rgba(255,255,255,0.1)" stroke-width="0.8" filter="url(#iosCardShadow)"/>
    ${menuItemsSvg}
  </svg>`;

  const basePng = await sharp(Buffer.from(svg)).png().toBuffer();
  const finalPng = emojiPngs.length > 0
    ? await sharp(basePng).composite(emojiPngs).png().toBuffer()
    : basePng;
  const rawWebp = await sharp(finalPng).webp({ quality: 95 }).toBuffer();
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

  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <rect width="512" height="512" rx="64" fill="rgba(15,23,42,0.85)"/>
    <text x="195" y="275" text-anchor="middle" dominant-baseline="middle" font-size="185">${escapeXml(e1)}</text>
    <text x="325" y="275" text-anchor="middle" dominant-baseline="middle" font-size="185">${escapeXml(e2)}</text>
  </svg>`;
  const fallbackWebp = await sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
  return applyStickerWatermark(fallbackWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

async function convertStickerToFullImage(rawBuffer, isVideo = false) {
  let imageBuf = rawBuffer;
  if (isVideo) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp_toimg_'));
    const inPath = path.join(tmpDir, 'sticker.webm');
    const outPath = path.join(tmpDir, 'frame.png');
    try {
      fs.writeFileSync(inPath, rawBuffer);
      try {
        await new Promise((resolve, reject) => {
          execFile('ffmpeg', ['-y', '-sseof', '-0.3', '-i', inPath, '-frames:v', '1', outPath], { timeout: 15000 }, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      } catch (_) {
        await new Promise((resolve, reject) => {
          execFile('ffmpeg', ['-y', '-i', inPath, '-frames:v', '1', outPath], { timeout: 15000 }, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
      imageBuf = fs.readFileSync(outPath);
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  // Strip only transparent outer padding (never clips opaque white/dark backgrounds like .brat or .stikerteksip2)
  const { data, info } = await sharp(imageBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const alpha = data[(y * w + x) * 4 + 3];
      if (alpha > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  let pipeline = sharp(imageBuf);
  if (maxX >= minX && maxY >= minY && (minX > 0 || minY > 0 || maxX < w - 1 || maxY < h - 1)) {
    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    pipeline = pipeline.extract({ left: minX, top: minY, width: cropW, height: cropH });
    if (Math.max(cropW, cropH) < 720) {
      pipeline = pipeline.resize(720, 720, { fit: 'inside' });
    }
  } else if (Math.max(w, h) < 720) {
    pipeline = pipeline.resize(720, 720, { fit: 'inside' });
  }

  return pipeline.png().toBuffer();
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .trim();
}

async function fetchTelegramProfileData(ctx, rawUsername = '', fallbackFrom = null) {
  let cleanUsername = String(rawUsername || '').trim().replace(/^@+/, '').replace(/^https?:\/\/t\.me\//i, '').split(/[/?#\s]/)[0];
  let userId = fallbackFrom && fallbackFrom.id ? String(fallbackFrom.id) : null;
  let name = fallbackFrom
    ? [fallbackFrom.first_name, fallbackFrom.last_name].filter(Boolean).join(' ').trim() || fallbackFrom.username || 'Telegram User'
    : '';
  if (!cleanUsername && fallbackFrom && fallbackFrom.username) {
    cleanUsername = fallbackFrom.username;
  }

  let bio = '';
  let avatarBuffer = null;
  let channel = null;
  let giftCount = 0;
  const giftThumbs = [];
  let found = false;

  if (cleanUsername) {
    const dbRow = getUserByUsername(cleanUsername);
    if (dbRow) {
      userId = String(dbRow.id);
      if (!name) name = dbRow.name || cleanUsername;
      giftCount = Number(dbRow.total_gift || 0);
      found = true;
    }
  }

  const chatTarget = userId || (cleanUsername ? `@${cleanUsername}` : null);
  if (chatTarget && ctx && ctx.telegram) {
    try {
      const chatInfo = await ctx.telegram.getChat(chatTarget);
      if (chatInfo) {
        found = true;
        userId = String(chatInfo.id || userId || '');
        const full = [chatInfo.first_name, chatInfo.last_name].filter(Boolean).join(' ').trim();
        if (full) name = full;
        if (chatInfo.username) cleanUsername = chatInfo.username;
        if (chatInfo.bio) bio = chatInfo.bio;

        if (chatInfo.photo && chatInfo.photo.big_file_id) {
          try {
            const link = await ctx.telegram.getFileLink(chatInfo.photo.big_file_id);
            const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 7000 });
            avatarBuffer = Buffer.from(res.data);
          } catch (_) {}
        }

        if (chatInfo.personal_chat && chatInfo.personal_chat.title) {
          let chAvatar = null;
          let chMembers = null;
          try {
            const chFull = await ctx.telegram.getChat(chatInfo.personal_chat.id);
            if (chFull && chFull.photo && chFull.photo.big_file_id) {
              const chLink = await ctx.telegram.getFileLink(chFull.photo.big_file_id);
              const chRes = await axios.get(chLink.href, { responseType: 'arraybuffer', timeout: 6000 });
              chAvatar = Buffer.from(chRes.data);
            }
          } catch (_) {}
          try {
            chMembers = await ctx.telegram.getChatMembersCount(chatInfo.personal_chat.id);
          } catch (_) {}
          if (!chAvatar && chatInfo.personal_chat.username) {
            try {
              const chPage = await axios.get(`https://t.me/${encodeURIComponent(chatInfo.personal_chat.username)}`, { timeout: 5000 });
              const chPhotoMatch = String(chPage.data || '').match(/<img class="tgme_page_photo_image"[^>]*src="([^"]+)"/i);
              if (chPhotoMatch && chPhotoMatch[1]) {
                const chImg = await axios.get(chPhotoMatch[1], { responseType: 'arraybuffer', timeout: 5000 });
                if (chImg.data && chImg.data.length > 300) chAvatar = Buffer.from(chImg.data);
              }
            } catch (_) {}
          }
          const subText = typeof chMembers === 'number'
            ? `${chMembers} ${chMembers === 1 ? 'subscriber' : 'subscribers'}`
            : (chatInfo.personal_chat.username ? `@${chatInfo.personal_chat.username}` : '1 subscriber');
          channel = {
            title: chatInfo.personal_chat.title,
            username: chatInfo.personal_chat.username ? `@${chatInfo.personal_chat.username}` : '',
            subscriberText: subText,
            avatarBuffer: chAvatar
          };
        }
      }
    } catch (_) {}

    if (userId) {
      if (!avatarBuffer) {
        try {
          const photos = await ctx.telegram.getUserProfilePhotos(Number(userId), 0, 1);
          if (photos && photos.total_count > 0 && photos.photos[0] && photos.photos[0].length > 0) {
            const fileId = photos.photos[0][photos.photos[0].length - 1].file_id;
            const link = await ctx.telegram.getFileLink(fileId);
            const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 7000 });
            avatarBuffer = Buffer.from(res.data);
          }
        } catch (_) {}
      }
      try {
        const ownedGifts = await ctx.telegram.callApi('getUserGifts', { user_id: Number(userId), limit: 100 });
        if (ownedGifts && typeof ownedGifts.total_count === 'number') {
          giftCount = ownedGifts.total_count;
        } else if (ownedGifts && Array.isArray(ownedGifts.gifts)) {
          giftCount = ownedGifts.gifts.length;
        }
        if (ownedGifts && Array.isArray(ownedGifts.gifts)) {
          const thumbIds = [];
          for (const g of ownedGifts.gifts) {
            if (thumbIds.length >= 5) break;
            const st = (g && g.gift && (g.gift.sticker || (g.gift.model && g.gift.model.sticker))) || (g && g.sticker);
            const tid = st && ((st.thumbnail && st.thumbnail.file_id) || (st.thumb && st.thumb.file_id) || (!st.is_animated && !st.is_video ? st.file_id : null));
            if (tid) thumbIds.push(tid);
          }
          const downloaded = await Promise.all(thumbIds.map(async (fid) => {
            try {
              const link = await ctx.telegram.getFileLink(fid);
              const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 5000 });
              return Buffer.from(res.data);
            } catch (_) {
              return null;
            }
          }));
          for (const buf of downloaded) {
            if (buf) giftThumbs.push(buf);
          }
        }
      } catch (_) {}
    }
  }

  // Fallback / enrichment from public https://t.me/<username> page
  if (cleanUsername) {
    try {
      const pageRes = await axios.get(`https://t.me/${encodeURIComponent(cleanUsername)}`, {
        timeout: 7000,
        headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15' }
      });
      const html = String(pageRes.data || '');
      const titleMatch = html.match(/<div class="tgme_page_title"[^>]*>([\s\S]*?)<\/div>/i);
      const descMatch = html.match(/<div class="tgme_page_description[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
      const photoMatch = html.match(/<img class="tgme_page_photo_image"[^>]*src="([^"]+)"/i);

      if (titleMatch) {
        found = true;
        const pageTitle = decodeHtmlEntities(titleMatch[1]);
        if (pageTitle && (!name || name === cleanUsername)) {
          name = pageTitle;
        }
      }
      if (descMatch && !bio) {
        const pageBio = decodeHtmlEntities(descMatch[1]);
        if (pageBio && !/^You can contact @/i.test(pageBio)) {
          bio = pageBio;
        }
      }
      if (photoMatch && photoMatch[1] && !avatarBuffer) {
        try {
          const imgRes = await axios.get(photoMatch[1], { responseType: 'arraybuffer', timeout: 7000 });
          if (imgRes.data && imgRes.data.length > 500) {
            avatarBuffer = Buffer.from(imgRes.data);
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  if (!found && fallbackFrom) {
    found = true;
  }

  return {
    found,
    id: userId,
    name: name || cleanUsername || 'Telegram User',
    username: cleanUsername ? `@${cleanUsername}` : '',
    bio: bio || '',
    avatarBuffer,
    channel,
    giftCount,
    giftThumbs
  };
}

async function makeCircularAvatar(imageBuffer, size) {
  const circleMask = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#ffffff"/></svg>`
  );
  return sharp(imageBuffer)
    .resize(size, size, { fit: 'cover' })
    .composite([{ input: circleMask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

const SSIP_IOS_FONT = 'Noto Sans Display, Noto Sans, Noto Sans Arabic, Noto Sans Symbols, Noto Sans Symbols2, Noto Sans Linear B, Noto Sans Anatolian Hieroglyphs, Noto Sans Egyptian Hieroglyphs, DejaVu Sans, Liberation Sans, sans-serif';

const SSIP_THEMES = {
  dark: {
    bg: '#000000',
    cardBg17: '#1c1c1e',
    cardBg18: '#18181b',
    cardStroke17: 'none',
    cardStroke18: 'rgba(255,255,255,0.08)',
    btnBg17: '#1c1c1e',
    btnBg18: '#18181b',
    btnIcon: '#ffffff',
    btnLabel: '#ffffff',
    textPrimary: '#ffffff',
    textSecondary: '#8e8e93',
    accentText: '#ffffff',
    dangerText: '#ff453a',
    divider: 'rgba(255,255,255,0.09)',
    statusFill: '#ffffff',
    statusSignalFade: 'rgba(255,255,255,0.34)',
    batteryBg: 'rgba(255,255,255,0.92)',
    batteryText: '#000000',
    backBg: '#1c1c1e',
    backStroke: 'rgba(255,255,255,0.12)',
    backIcon: '#ffffff',
    bottomPillBg: '#18181b',
    bottomPillActive: 'rgba(255,255,255,0.14)',
    bottomPillText: '#ffffff',
    homeBar: 'rgba(255,255,255,0.34)',
    avatarFallbackBg: '#2563eb'
  },
  putih: {
    bg: '#f2f2f7',
    cardBg17: '#ffffff',
    cardBg18: '#ffffff',
    cardStroke17: 'none',
    cardStroke18: 'rgba(0,0,0,0.06)',
    btnBg17: '#ffffff',
    btnBg18: '#ffffff',
    btnIcon: '#007aff',
    btnLabel: '#007aff',
    textPrimary: '#000000',
    textSecondary: '#6e6e73',
    accentText: '#007aff',
    dangerText: '#ff3b30',
    divider: 'rgba(60,60,67,0.12)',
    statusFill: '#000000',
    statusSignalFade: 'rgba(0,0,0,0.24)',
    batteryBg: '#1c1c1e',
    batteryText: '#ffffff',
    backBg: '#ffffff',
    backStroke: 'rgba(0,0,0,0.08)',
    backIcon: '#007aff',
    bottomPillBg: '#ffffff',
    bottomPillActive: 'rgba(0,122,255,0.12)',
    bottomPillText: '#111827',
    homeBar: 'rgba(0,0,0,0.24)',
    avatarFallbackBg: '#007aff'
  },
  pink: {
    bg: '#ffe8f1',
    cardBg17: '#fff7fa',
    cardBg18: '#fff7fa',
    cardStroke17: 'rgba(219,39,119,0.10)',
    cardStroke18: 'rgba(219,39,119,0.16)',
    btnBg17: '#fff7fa',
    btnBg18: '#fff7fa',
    btnIcon: '#db2777',
    btnLabel: '#db2777',
    textPrimary: '#3b0a22',
    textSecondary: '#9d4b71',
    accentText: '#db2777',
    dangerText: '#e11d48',
    divider: 'rgba(219,39,119,0.13)',
    statusFill: '#3b0a22',
    statusSignalFade: 'rgba(59,10,34,0.26)',
    batteryBg: '#db2777',
    batteryText: '#ffffff',
    backBg: '#fff7fa',
    backStroke: 'rgba(219,39,119,0.16)',
    backIcon: '#db2777',
    bottomPillBg: '#fff7fa',
    bottomPillActive: 'rgba(219,39,119,0.14)',
    bottomPillText: '#3b0a22',
    homeBar: 'rgba(219,39,119,0.32)',
    avatarFallbackBg: '#ec4899'
  }
};

function getFallbackAppleGiftBuffers() {
  const names = ['1f396-fe0f.png', '1f5e1-fe0f.png', '1f381.png'];
  const bufs = [];
  for (const n of names) {
    const p = path.join(__dirname, 'assets', 'emoji', n);
    if (fs.existsSync(p)) {
      bufs.push(fs.readFileSync(p));
    }
  }
  return bufs;
}

async function createIphoneProfileScreenshot(profile, options = '18') {
  const opts = typeof options === 'string'
    ? { variant: options, theme: 'dark', zoom: false }
    : (options || {});
  const is18Pro = String(opts.variant || '18') === '18';
  const themeKey = SSIP_THEMES[opts.theme] ? opts.theme : 'dark';
  const th = SSIP_THEMES[themeKey];
  const isZoom = Boolean(opts.zoom);

  const width = 540;
  const height = 1170;
  const wib = getWibParts();
  const timeText = `${wib.hour}.${wib.minute}`;
  const batteryPct = is18Pro ? '94' : '42';
  const statusLabel = is18Pro ? 'last seen recently' : 'online';
  const cardBg = is18Pro ? th.cardBg18 : th.cardBg17;
  const cardStroke = is18Pro ? th.cardStroke18 : th.cardStroke17;
  const cardRadius = is18Pro ? 24 : 18;

  const cleanName = String(profile.name || 'User').slice(0, 26);
  const initial = (cleanName.match(/[A-Za-z0-9]/)?.[0] || 'T').toUpperCase();

  const composites = [];
  let avatarSectionSvg = '';
  const headerH = isZoom ? 560 : 0;

  if (isZoom) {
    if (profile.avatarBuffer) {
      try {
        const zoomedPhoto = await sharp(profile.avatarBuffer)
          .resize(width, headerH, { fit: 'cover', position: 'attention' })
          .png()
          .toBuffer();
        composites.push({ input: zoomedPhoto, left: 0, top: 0 });

        // Soft Gaussian-blurred lower portion blended cleanly just like real iOS Telegram zoom
        const blurBandH = 210;
        const blurMask = Buffer.from(
          `<svg width="${width}" height="${blurBandH}" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="bm" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="0"/>
                <stop offset="45%" stop-color="#ffffff" stop-opacity="0.88"/>
                <stop offset="100%" stop-color="#ffffff" stop-opacity="1"/>
              </linearGradient>
            </defs>
            <rect width="${width}" height="${blurBandH}" fill="url(#bm)"/>
          </svg>`
        );
        const blurredStrip = await sharp(zoomedPhoto)
          .extract({ left: 0, top: headerH - blurBandH, width, height: blurBandH })
          .blur(18)
          .ensureAlpha()
          .composite([{ input: blurMask, blend: 'dest-in' }])
          .png()
          .toBuffer();
        composites.push({ input: blurredStrip, left: 0, top: headerH - blurBandH });
      } catch (_) {
        avatarSectionSvg += `<rect x="0" y="0" width="${width}" height="${headerH}" fill="${th.avatarFallbackBg}"/><text x="${width / 2}" y="275" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="140" font-weight="600" fill="rgba(255,255,255,0.28)">${escapeXml(initial)}</text>`;
      }
    } else {
      avatarSectionSvg += `<rect x="0" y="0" width="${width}" height="${headerH}" fill="${th.avatarFallbackBg}"/><text x="${width / 2}" y="275" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="140" font-weight="600" fill="rgba(255,255,255,0.28)">${escapeXml(initial)}</text>`;
    }
  } else {
    const avatarSize = 132;
    const avatarX = Math.round((width - avatarSize) / 2);
    const avatarY = 76;
    if (profile.avatarBuffer) {
      try {
        const circleAvatar = await makeCircularAvatar(profile.avatarBuffer, avatarSize);
        composites.push({ input: circleAvatar, left: avatarX, top: avatarY });
      } catch (_) {
        avatarSectionSvg += `<circle cx="${width / 2}" cy="${avatarY + avatarSize / 2}" r="${avatarSize / 2}" fill="${th.avatarFallbackBg}"/><text x="${width / 2}" y="${avatarY + avatarSize / 2 + 18}" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="52" font-weight="600" fill="#ffffff">${escapeXml(initial)}</text>`;
      }
    } else {
      avatarSectionSvg += `<circle cx="${width / 2}" cy="${avatarY + avatarSize / 2}" r="${avatarSize / 2}" fill="${th.avatarFallbackBg}"/><text x="${width / 2}" y="${avatarY + avatarSize / 2 + 18}" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="52" font-weight="600" fill="#ffffff">${escapeXml(initial)}</text>`;
    }

    // Floating Telegram Gifts around avatar on iPhone 18 (real gift thumbnails + sparkles)
    if (is18Pro && (profile.giftCount > 0 || (profile.giftThumbs && profile.giftThumbs.length > 0))) {
      const sourceGifts = (profile.giftThumbs && profile.giftThumbs.length > 0)
        ? profile.giftThumbs
        : getFallbackAppleGiftBuffers();
      const orbitSlots = [
        { x: avatarX - 58, y: avatarY + 58, size: 36 },
        { x: avatarX + avatarSize + 24, y: avatarY + 6, size: 38 },
        { x: avatarX - 46, y: avatarY + 8, size: 30 },
        { x: avatarX + avatarSize + 28, y: avatarY + 74, size: 32 }
      ];
      for (let i = 0; i < Math.min(orbitSlots.length, Math.max(2, sourceGifts.length)); i++) {
        const slot = orbitSlots[i];
        const giftBuf = sourceGifts[i % sourceGifts.length];
        if (!giftBuf) continue;
        try {
          const resizedGift = await sharp(giftBuf).resize(slot.size, slot.size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
          composites.push({ input: resizedGift, left: slot.x, top: slot.y });
          const cx = slot.x + slot.size / 2;
          const cy = slot.y + slot.size / 2;
          avatarSectionSvg += `
            <circle cx="${cx}" cy="${cy}" r="${slot.size * 0.72}" fill="${themeKey === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(219,39,119,0.08)'}"/>
            <path d="M${cx - 18},${cy - 16} l1.5,3.5 l3.5,1.5 l-3.5,1.5 l-1.5,3.5 l-1.5,-3.5 l-3.5,-1.5 l3.5,-1.5 z" fill="${th.textSecondary}" fill-opacity="0.75"/>
            <circle cx="${cx + 18}" cy="${cy + 14}" r="1.8" fill="${th.textSecondary}" fill-opacity="0.65"/>
          `;
        } catch (_) {}
      }
    }
  }

  // Action Buttons Row
  const actionsY = isZoom ? 464 : 302;
  const actBg = isZoom ? 'rgba(255,255,255,0.18)' : (is18Pro ? th.btnBg18 : th.btnBg17);
  const actStroke = isZoom ? 'none' : (is18Pro ? 'rgba(255,255,255,0.09)' : th.cardStroke17);
  const actIconColor = isZoom ? '#ffffff' : th.btnIcon;
  const actLabelColor = isZoom ? '#ffffff' : th.btnLabel;

  let actionsSvg = '';
  if (is18Pro) {
    const btns = [
      { label: 'call', icon: `<path d="M6.6 10.8a15.4 15.4 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25c1.1.36 2.3.55 3.6.55a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.6 21 3 13.4 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.55 3.6a1 1 0 0 1-.25 1l-2.2 2.2z" fill="${actIconColor}"/>` },
      { label: 'mute', icon: `<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9zM13.73 21a2 2 0 0 1-3.46 0" fill="${actIconColor}" stroke="${actIconColor}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>` },
      { label: 'search', icon: `<circle cx="11" cy="11" r="7" fill="none" stroke="${actIconColor}" stroke-width="2"/><line x1="16.5" y1="16.5" x2="21" y2="21" stroke="${actIconColor}" stroke-width="2" stroke-linecap="round"/>` },
      { label: 'more', icon: `<circle cx="5" cy="12" r="2" fill="${actIconColor}"/><circle cx="12" cy="12" r="2" fill="${actIconColor}"/><circle cx="19" cy="12" r="2" fill="${actIconColor}"/>` }
    ];
    const btnW = 117;
    const gap = 9;
    btns.forEach((b, i) => {
      const bx = 22 + i * (btnW + gap);
      actionsSvg += `
        <rect x="${bx}" y="${actionsY}" width="${btnW}" height="70" rx="18" fill="${actBg}" ${actStroke !== 'none' ? `stroke="${actStroke}" stroke-width="0.8"` : ''}/>
        <g transform="translate(${bx + btnW / 2 - 12}, ${actionsY + 14})">${b.icon}</g>
        <text x="${bx + btnW / 2}" y="${actionsY + 56}" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="13" font-weight="400" fill="${actLabelColor}">${b.label}</text>`;
    });
  } else {
    const btns = [
      { label: 'call', icon: `<path d="M6.6 10.8a15.4 15.4 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25c1.1.36 2.3.55 3.6.55a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.6 21 3 13.4 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.55 3.6a1 1 0 0 1-.25 1l-2.2 2.2z" fill="${actIconColor}"/>` },
      { label: 'video', icon: `<rect x="3" y="6" width="13" height="12" rx="2.5" fill="${actIconColor}"/><polygon points="17,10 22,7 22,17 17,14" fill="${actIconColor}"/>` },
      { label: 'mute', icon: `<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9zM13.73 21a2 2 0 0 1-3.46 0" fill="${actIconColor}" stroke="${actIconColor}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>` },
      { label: 'search', icon: `<circle cx="11" cy="11" r="7" fill="none" stroke="${actIconColor}" stroke-width="2"/><line x1="16.5" y1="16.5" x2="21" y2="21" stroke="${actIconColor}" stroke-width="2" stroke-linecap="round"/>` },
      { label: 'more', icon: `<circle cx="5" cy="12" r="2" fill="${actIconColor}"/><circle cx="12" cy="12" r="2" fill="${actIconColor}"/><circle cx="19" cy="12" r="2" fill="${actIconColor}"/>` }
    ];
    const btnW = 91;
    const gap = 10;
    btns.forEach((b, i) => {
      const bx = 22 + i * (btnW + gap);
      actionsSvg += `
        <rect x="${bx}" y="${actionsY}" width="${btnW}" height="66" rx="14" fill="${actBg}" ${actStroke !== 'none' ? `stroke="${actStroke}" stroke-width="0.8"` : ''}/>
        <g transform="translate(${bx + btnW / 2 - 12}, ${actionsY + 12})">${b.icon}</g>
        <text x="${bx + btnW / 2}" y="${actionsY + 52}" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="12.5" font-weight="400" fill="${actLabelColor}">${b.label}</text>`;
    });
  }

  let cursorY = isZoom ? 580 : (actionsY + 96);

  // Optional Linked Channel Card (when user has personal_chat channel in Telegram)
  let channelSvg = '';
  if (profile.channel && profile.channel.title) {
    const chTitle = String(profile.channel.title).slice(0, 26);
    const chSubRight = String(profile.channel.subscriberText || '1 subscriber').slice(0, 24);
    const chInitial = (chTitle.match(/[A-Za-z0-9]/)?.[0] || 'C').toUpperCase();
    const hasChAvatar = Boolean(profile.channel.avatarBuffer);
    let chAvatarRendered = false;
    if (hasChAvatar) {
      try {
        const chCirc = await makeCircularAvatar(profile.channel.avatarBuffer, 50);
        composites.push({ input: chCirc, left: 42, top: cursorY + 36 });
        chAvatarRendered = true;
      } catch (_) {}
    }
    channelSvg += `
      <text x="38" y="${cursorY + 12}" font-family="${SSIP_IOS_FONT}" font-size="12.5" font-weight="400" letter-spacing="0.4" fill="${th.textSecondary}">CHANNEL</text>
      <text x="502" y="${cursorY + 12}" text-anchor="end" font-family="${SSIP_IOS_FONT}" font-size="12.5" font-weight="400" fill="${th.textSecondary}">${escapeXml(chSubRight)}</text>
      <rect x="22" y="${cursorY + 22}" width="496" height="78" rx="${cardRadius}" fill="${cardBg}" ${cardStroke !== 'none' ? `stroke="${cardStroke}" stroke-width="0.8"` : ''}/>
      ${chAvatarRendered ? '' : `<circle cx="67" cy="${cursorY + 61}" r="25" fill="${th.avatarFallbackBg}"/><text x="67" y="${cursorY + 68}" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="20" font-weight="600" fill="#ffffff">${escapeXml(chInitial)}</text>`}
      <text x="106" y="${cursorY + 54}" font-family="${SSIP_IOS_FONT}" font-size="17.5" font-weight="600" fill="${th.textPrimary}">${escapeXml(chTitle)}</text>
      <text x="106" y="${cursorY + 78}" font-family="${SSIP_IOS_FONT}" font-size="14.5" font-weight="400" fill="${th.textSecondary}">— Telegram Channel</text>
    `;
    cursorY += 120;
  }

  // Main Info Card: username + bio + Add to Contacts + Block User
  const cardX = 22;
  const cardW = 496;
  const cardY = cursorY;
  let innerY = cardY;
  let rowsSvg = '';

  const primaryFieldLabel = profile.username ? 'username' : 'telegram id';
  const primaryFieldValue = profile.username || (profile.id ? String(profile.id) : '-');
  rowsSvg += `
    <text x="${cardX + 20}" y="${innerY + 28}" font-family="${SSIP_IOS_FONT}" font-size="13.5" font-weight="400" fill="${th.textSecondary}">${escapeXml(primaryFieldLabel)}</text>
    <text x="${cardX + 20}" y="${innerY + 56}" font-family="${SSIP_IOS_FONT}" font-size="18.5" font-weight="400" fill="${th.textPrimary}">${escapeXml(primaryFieldValue)}</text>
    <g transform="translate(${cardX + cardW - 44}, ${innerY + 26})" stroke="${th.accentText}" stroke-width="1.7" fill="none">
      <rect x="0" y="0" width="8" height="8" rx="1.5"/>
      <rect x="12" y="0" width="8" height="8" rx="1.5"/>
      <rect x="0" y="12" width="8" height="8" rx="1.5"/>
      <rect x="12" y="12" width="3" height="3" fill="${th.accentText}" stroke="none"/>
      <rect x="17" y="12" width="3" height="3" fill="${th.accentText}" stroke="none"/>
      <rect x="12" y="17" width="3" height="3" fill="${th.accentText}" stroke="none"/>
      <rect x="17" y="17" width="3" height="3" fill="${th.accentText}" stroke="none"/>
    </g>
  `;
  innerY += 76;

  if (profile.bio) {
    const bioLines = wrapTextLines(profile.bio, 42, 4);
    const bioH = 42 + bioLines.length * 25 + 14;
    rowsSvg += `<line x1="${cardX + 20}" y1="${innerY}" x2="${cardX + cardW}" y2="${innerY}" stroke="${th.divider}" stroke-width="0.9"/>`;
    rowsSvg += `<text x="${cardX + 20}" y="${innerY + 28}" font-family="${SSIP_IOS_FONT}" font-size="13.5" font-weight="400" fill="${th.textSecondary}">bio</text>`;
    bioLines.forEach((line, idx) => {
      rowsSvg += `<text x="${cardX + 20}" y="${innerY + 56 + idx * 25}" font-family="${SSIP_IOS_FONT}" font-size="17.5" font-weight="400" fill="${th.textPrimary}">${escapeXml(line)}</text>`;
    });
    innerY += bioH;
  }

  rowsSvg += `<line x1="${cardX + 20}" y1="${innerY}" x2="${cardX + cardW}" y2="${innerY}" stroke="${th.divider}" stroke-width="0.9"/>`;
  rowsSvg += `<text x="${cardX + 20}" y="${innerY + 37}" font-family="${SSIP_IOS_FONT}" font-size="18.5" font-weight="400" fill="${th.accentText}">Add to Contacts</text>`;
  innerY += 60;

  rowsSvg += `<line x1="${cardX + 20}" y1="${innerY}" x2="${cardX + cardW}" y2="${innerY}" stroke="${th.divider}" stroke-width="0.9"/>`;
  rowsSvg += `<text x="${cardX + 20}" y="${innerY + 37}" font-family="${SSIP_IOS_FONT}" font-size="18.5" font-weight="400" fill="${th.dangerText}">Block User</text>`;
  innerY += 60;

  const infoCardH = innerY - cardY;

  // Floating Bottom Liquid Glass Capsule (Posts | Gifts + miniature icons) ONLY on iPhone 18
  let bottomBarSvg = '';
  if (is18Pro) {
    const hasGiftIcons = profile.giftCount > 0 || (profile.giftThumbs && profile.giftThumbs.length > 0);
    const pillW = hasGiftIcons ? 268 : 236;
    const pillX = Math.round((width - pillW) / 2);
    const pillY = 1082;
    bottomBarSvg = `
      <rect x="${pillX}" y="${pillY}" width="${pillW}" height="52" rx="26" fill="${th.bottomPillBg}" fill-opacity="0.95" stroke="${cardStroke !== 'none' ? cardStroke : 'rgba(255,255,255,0.14)'}" stroke-width="0.9"/>
      <rect x="${pillX + 5}" y="${pillY + 5}" width="110" height="42" rx="21" fill="${th.bottomPillActive}"/>
      <text x="${pillX + 60}" y="${pillY + 32}" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="16" font-weight="600" fill="${th.bottomPillText}">Posts</text>
      <text x="${hasGiftIcons ? pillX + 152 : pillX + 171}" y="${pillY + 32}" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="16" font-weight="500" fill="${th.bottomPillText}">Gifts</text>
    `;
    if (hasGiftIcons) {
      const miniSources = (profile.giftThumbs && profile.giftThumbs.length > 0)
        ? profile.giftThumbs
        : getFallbackAppleGiftBuffers();
      for (let gi = 0; gi < Math.min(3, miniSources.length); gi++) {
        try {
          const miniBuf = await sharp(miniSources[gi]).resize(19, 19, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
          composites.push({ input: miniBuf, left: pillX + 183 + gi * 22, top: pillY + 17 });
        } catch (_) {}
      }
    }
  }

  // Status bar & header colors adapt cleanly when photo is zoomed at top
  const stFill = isZoom ? '#ffffff' : th.statusFill;
  const stFade = isZoom ? 'rgba(255,255,255,0.38)' : th.statusSignalFade;
  const batBg = isZoom ? 'rgba(255,255,255,0.92)' : th.batteryBg;
  const batTxt = isZoom ? '#000000' : th.batteryText;
  const bkBg = isZoom ? 'rgba(0,0,0,0.40)' : th.backBg;
  const bkStroke = isZoom ? 'rgba(255,255,255,0.22)' : th.backStroke;
  const bkIcon = isZoom ? '#ffffff' : th.backIcon;

  const overlaySvg = `
    <defs>
      <linearGradient id="topScrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="0.48"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="bottomPhotoFade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
        <stop offset="55%" stop-color="#000000" stop-opacity="0.38"/>
        <stop offset="86%" stop-color="#000000" stop-opacity="0.52"/>
        <stop offset="100%" stop-color="${th.bg}" stop-opacity="1"/>
      </linearGradient>
    </defs>

    ${isZoom ? `<rect x="0" y="0" width="${width}" height="95" fill="url(#topScrim)"/><rect x="0" y="340" width="${width}" height="222" fill="url(#bottomPhotoFade)"/>` : ''}

    <!-- iPhone Top Status Bar -->
    <text x="46" y="34" font-family="${SSIP_IOS_FONT}" font-size="18.5" font-weight="600" fill="${stFill}">${escapeXml(timeText)}</text>
    <rect x="392" y="29" width="3.5" height="6" rx="1.5" fill="${stFill}"/>
    <rect x="398" y="26" width="3.5" height="9" rx="1.5" fill="${stFill}"/>
    <rect x="404" y="23" width="3.5" height="12" rx="1.5" fill="${stFill}"/>
    <rect x="410" y="20" width="3.5" height="15" rx="1.5" fill="${stFade}"/>
    <path d="M426 26 Q435 18 444 26 M429 30 Q435 24 441 30" fill="none" stroke="${stFill}" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="435" cy="34" r="1.8" fill="${stFill}"/>
    <rect x="456" y="19" width="36" height="18" rx="6" fill="${batBg}"/>
    <rect x="493.5" y="24" width="2.5" height="8" rx="1" fill="${stFade}"/>
    <text x="474" y="32.5" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="12" font-weight="700" fill="${batTxt}">${batteryPct}</text>

    <!-- Top Back Button -->
    <circle cx="46" cy="96" r="23" fill="${bkBg}" ${bkStroke !== 'none' ? `stroke="${bkStroke}" stroke-width="0.9"` : ''}/>
    <path d="M50 87 L41 96 L50 105" fill="none" stroke="${bkIcon}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>

    <!-- Display Name & Status -->
    ${isZoom
      ? `<text x="24" y="406" text-anchor="start" font-family="${SSIP_IOS_FONT}" font-size="31" font-weight="600" fill="#ffffff">${escapeXml(cleanName)}</text>
         <text x="24" y="438" text-anchor="start" font-family="${SSIP_IOS_FONT}" font-size="17.5" font-weight="400" fill="rgba(255,255,255,0.88)">${statusLabel}</text>`
      : `<text x="${width / 2}" y="244" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="31" font-weight="600" fill="${th.textPrimary}">${escapeXml(cleanName)}</text>
         <text x="${width / 2}" y="274" text-anchor="middle" font-family="${SSIP_IOS_FONT}" font-size="17" font-weight="400" fill="${th.textSecondary}">${statusLabel}</text>`
    }

    <!-- Action Buttons -->
    ${actionsSvg}

    <!-- Linked Channel Card (if any) -->
    ${channelSvg}

    <!-- Profile Details Card -->
    <rect x="${cardX}" y="${cardY}" width="${cardW}" height="${infoCardH}" rx="${cardRadius}" fill="${cardBg}" ${cardStroke !== 'none' ? `stroke="${cardStroke}" stroke-width="0.8"` : ''}/>
    ${rowsSvg}

    <!-- Floating Bottom Capsule (18) & Home Indicator -->
    ${bottomBarSvg}
    <rect x="180" y="1152" width="180" height="5" rx="2.5" fill="${th.homeBar}"/>
  `;

  if (isZoom) {
    const baseBgPng = await sharp({
      create: { width, height, channels: 4, background: th.bg }
    }).png().toBuffer();

    const preOverlayComposites = [];
    const postOverlayComposites = [];
    for (const c of composites) {
      if (c.left === 0 && (c.top === 0 || c.top === headerH - 210)) preOverlayComposites.push(c);
      else postOverlayComposites.push(c);
    }

    let stepPng = baseBgPng;
    if (preOverlayComposites.length > 0) {
      stepPng = await sharp(stepPng).composite(preOverlayComposites).png().toBuffer();
    }
    const overlayPng = await sharp(Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${avatarSectionSvg}${overlaySvg}</svg>`)).png().toBuffer();
    const finalComposites = [{ input: overlayPng, left: 0, top: 0 }, ...postOverlayComposites];
    return sharp(stepPng).composite(finalComposites).png().toBuffer();
  }

  const baseSvg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${width}" height="${height}" fill="${th.bg}"/>
    ${avatarSectionSvg}
    ${overlaySvg}
  </svg>`;
  const basePng = await sharp(Buffer.from(baseSvg)).png().toBuffer();
  if (composites.length > 0) {
    return sharp(basePng).composite(composites).png().toBuffer();
  }
  return basePng;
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
    limitCount: Number(u.limit_count ?? 100),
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

async function isBotAdminInGroup(ctx) {
  if (!isGroupChat(ctx)) return true;
  try {
    const me = ctx.botInfo || (await ctx.telegram.getMe());
    const member = await ctx.telegram.getChatMember(ctx.chat.id, me.id);
    return Boolean(member && (member.status === 'administrator' || member.status === 'creator'));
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
      const gm = db.prepare('SELECT * FROM group_members WHERE LOWER(username) = ? ORDER BY last_seen DESC LIMIT 1').get(uname);
      if (gm) return getUser(gm.user_id, { name: gm.name, username: gm.username });
    }
  }
  const tokens = String(argText || '').trim().split(/\s+/);
  for (const tok of tokens) {
    const clean = tok.replace(/^@/, '').trim().toLowerCase();
    if (!clean) continue;
    const byId = db.prepare('SELECT * FROM users WHERE id = ?').get(clean);
    if (byId) return byId;
    const byUsername = db.prepare('SELECT * FROM users WHERE LOWER(push_name) = ?').get(clean);
    if (byUsername) return byUsername;
    const gm = db.prepare('SELECT * FROM group_members WHERE LOWER(username) = ? ORDER BY last_seen DESC LIMIT 1').get(clean);
    if (gm) return getUser(gm.user_id, { name: gm.name, username: gm.username });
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

  bot.use(async (ctx, next) => {
    try {
      if (isGroupChat(ctx) && ctx.message && ctx.message.message_id) {
        const origMsgId = ctx.message.message_id;
        const injectReplyParam = (extra = {}) => {
          const base = extra && typeof extra === 'object' ? { ...extra } : {};
          if (!base.reply_parameters && !base.reply_to_message_id) {
            base.reply_parameters = { message_id: origMsgId, allow_sending_without_reply: true };
          }
          return base;
        };

        const origReply = ctx.reply.bind(ctx);
        ctx.reply = (msg, extra) => origReply(msg, injectReplyParam(extra));

        const origPhoto = ctx.replyWithPhoto.bind(ctx);
        ctx.replyWithPhoto = (photo, extra) => origPhoto(photo, injectReplyParam(extra));

        const origVideo = ctx.replyWithVideo.bind(ctx);
        ctx.replyWithVideo = (video, extra) => origVideo(video, injectReplyParam(extra));

        const origAudio = ctx.replyWithAudio.bind(ctx);
        ctx.replyWithAudio = (audio, extra) => origAudio(audio, injectReplyParam(extra));

        const origSticker = ctx.replyWithSticker.bind(ctx);
        ctx.replyWithSticker = (sticker, extra) => origSticker(sticker, injectReplyParam(extra));

        const origDoc = ctx.replyWithDocument.bind(ctx);
        ctx.replyWithDocument = (doc, extra) => origDoc(doc, injectReplyParam(extra));

        const origMediaGroup = ctx.replyWithMediaGroup.bind(ctx);
        ctx.replyWithMediaGroup = (media, extra) => origMediaGroup(media, injectReplyParam(extra));
      }

      if (ctx.from) {
        getUser(ctx.from.id, ctx.from);
        if (ctx.message) {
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

  bot.start(async (ctx) => {
    if (isPrivateBotBlocked(ctx)) {
      return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
    }
    return ctx.reply(WELCOME_TEXT);
  });

  // Group Add / Admin Promotion Approval Flow (Popup only, ZERO chat in group)
  bot.on('my_chat_member', async (ctx) => {
    try {
      const update = ctx.myChatMember;
      if (!update || !update.chat) return;
      const chat = update.chat;
      if (chat.type !== 'group' && chat.type !== 'supergroup') return;

      const newStatus = update.new_chat_member && update.new_chat_member.status;
      const fromUser = update.from;

      if (!newStatus || newStatus === 'left' || newStatus === 'kicked') return;

      const groupRow = getGroup(chat.id, chat.title || 'Grup Telegram');
      const botIsAdmin = newStatus === 'administrator' || newStatus === 'creator';

      // Owner Faiz adds bot -> auto-approve silently (no chat in group)
      if (fromUser && String(fromUser.id) === OWNER_ID) {
        setGroupApproved(chat.id, true);
        return;
      }

      // Already approved earlier -> stay silent on status change
      if (groupRow.is_approved === 1) {
        return;
      }

      // Pending Owner Faiz approval: stay completely silent in group, notify Owner Faiz privately
      const reqId = fromUser ? String(fromUser.id) : '0';
      const reqName = fromUser
        ? ([fromUser.first_name, fromUser.last_name].filter(Boolean).join(' ') || fromUser.username || 'Pengguna')
        : 'Pengguna';
      const reqUsername = fromUser && fromUser.username ? fromUser.username : '';

      createGroupRequest(chat.id, chat.title || 'Grup Telegram', reqId, reqName, reqUsername, botIsAdmin);

      const unameLabel = reqUsername ? `@${reqUsername}` : `ID: ${reqId}`;
      const notifText = `📩 PERMINTAAN MASUKIN BOT KE GRUP\n\nGrup: ${chat.title || 'Grup Telegram'}\nID Grup: ${chat.id}\nPengaju: ${reqName} (${unameLabel})\nStatus Bot: ${botIsAdmin ? '✅ Sudah Admin' : '⚠️ Belum Admin'}\nWaktu: ${formatWib()}\n\nSetujui bot aktif di grup ini?`;

      try {
        await ctx.telegram.sendMessage(
          OWNER_ID,
          notifText,
          Markup.inlineKeyboard([
            [
              Markup.button.callback('✅ Setuju', `approve_grp:${chat.id}:${reqId}`),
              Markup.button.callback('❌ Tolak', `reject_grp:${chat.id}:${reqId}`)
            ]
          ])
        );
      } catch (err) {
        console.error(`[${formatWib()}] Gagal kirim notif persetujuan ke owner:`, err.message);
      }
    } catch (e) {
      console.error(`[${formatWib()}] my_chat_member error:`, e.message);
    }
  });

  bot.action(/^approve_grp:([^:]+):([^:]+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const groupId = ctx.match[1];
    const requesterId = ctx.match[2];

    setGroupApproved(groupId, true);
    updateGroupRequestStatus(groupId, 'approved');

    let groupTitle = 'Grup Telegram';
    let botIsAdmin = false;
    try {
      const ch = await ctx.telegram.getChat(groupId);
      groupTitle = ch.title || groupTitle;
      const me = ctx.botInfo || (await ctx.telegram.getMe());
      const member = await ctx.telegram.getChatMember(groupId, me.id);
      botIsAdmin = Boolean(member && (member.status === 'administrator' || member.status === 'creator'));
    } catch (_) {}

    await ctx.answerCbQuery('✅ Disetujui! Bot aktif di grup tanpa mengirim chat ke grup.', { show_alert: true });
    try {
      await ctx.editMessageText(
        `✅ PERMINTAAN DISETUJUI\n\nGrup: ${groupTitle}\nID Grup: ${groupId}\nStatus Bot: ${botIsAdmin ? 'Sudah Admin & Aktif' : 'Belum Admin'}\nWaktu: ${formatWib()}`
      );
    } catch (_) {}

    if (requesterId && requesterId !== '0') {
      try {
        await ctx.telegram.sendMessage(requesterId, `✅ Permintaan memasukkan SPIDERIZ BOT ke grup "${groupTitle}" telah DISETUJUI oleh Owner Faiz (@istamina)!`);
      } catch (_) {}
    }
  });

  bot.action(/^reject_grp:([^:]+):([^:]+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const groupId = ctx.match[1];
    const requesterId = ctx.match[2];

    setGroupApproved(groupId, false);
    updateGroupRequestStatus(groupId, 'rejected');

    await ctx.answerCbQuery('❌ Permintaan ditolak! Bot keluar dari grup.', { show_alert: true });
    try {
      await ctx.editMessageText(`❌ PERMINTAAN DITOLAK\n\nID Grup: ${groupId}\nBot keluar dari grup tersebut.\nWaktu: ${formatWib()}`);
    } catch (_) {}

    if (requesterId && requesterId !== '0') {
      try {
        await ctx.telegram.sendMessage(requesterId, GROUP_REJECT_TEXT);
      } catch (_) {}
    }
    try {
      await ctx.telegram.leaveChat(groupId);
    } catch (_) {}
  });

  // Order Cancel & Approval Flow (.buylimit / .buycoin)
  bot.action(/^cancel_order:(\d+)$/, async (ctx) => {
    const orderId = Number(ctx.match[1]);
    const order = getOrder(orderId);
    if (!order) {
      return ctx.answerCbQuery('Pesanan tidak ditemukan.', { show_alert: true });
    }
    if (String(ctx.from.id) !== String(order.user_id) && !isOwner(ctx)) {
      return ctx.answerCbQuery('Bukan pesanan kamu!', { show_alert: true });
    }
    if (order.status !== 'pending') {
      return ctx.answerCbQuery(`Pesanan sudah berstatus: ${order.status}`, { show_alert: true });
    }
    updateOrderStatus(order.id, 'cancelled');
    await ctx.answerCbQuery('Pesanan dibatalkan.');
    try {
      await ctx.editMessageCaption(`❌ PESANAN #${order.id} DIBATALKAN\n\nSilakan ketik .buylimit atau .buycoin lagi jika ingin memesan.`);
    } catch (_) {
      try {
        await ctx.editMessageText(`❌ PESANAN #${order.id} DIBATALKAN.`);
      } catch (__) {}
    }
  });

  bot.action(/^approve_order:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const orderId = Number(ctx.match[1]);
    const res = approveOrderAtomically(orderId, 'owner', '', '');
    if (!res.ok) {
      return ctx.answerCbQuery(res.order ? `Pesanan sudah berstatus: ${res.order.status}` : 'Pesanan tidak ditemukan.', { show_alert: true });
    }
    const { order, nextTotal } = res;
    const buyerMsg = order.item_type === 'limit'
      ? `hore ada kiriman limit dari owner faiz (@istamina), limit kamu bertambah ${order.amount} dan total limit kamu saat ini ${nextTotal}`
      : `hore ada kiriman coin dari owner faiz (@istamina), coin kamu bertambah ${order.amount} dan total coin kamu saat ini ${nextTotal}`;

    await ctx.answerCbQuery('Pesanan dikonfirmasi & otomatis terkirim!', { show_alert: true });

    const buyerLabel = order.username ? `@${order.username}` : `${order.user_name} (ID: ${order.user_id})`;
    const doneText = `✅ ORDER #${order.id} DIKONFIRMASI\n\nPembeli: ${order.user_name} (${buyerLabel})\nItem: ${order.amount} ${order.item_type.toUpperCase()}\nHarga: Rp ${Number(order.price).toLocaleString('id-ID')}\nTotal Baru Pembeli: ${nextTotal} ${order.item_type}\nWaktu: ${formatWib()}`;
    try {
      await ctx.editMessageCaption(doneText);
    } catch (_) {
      try {
        await ctx.editMessageText(doneText);
      } catch (__) {}
    }

    try {
      await ctx.telegram.sendMessage(order.user_id, buyerMsg);
    } catch (_) {}
  });

  bot.action(/^reject_order:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const orderId = Number(ctx.match[1]);
    const order = getOrder(orderId);
    if (!order) {
      return ctx.answerCbQuery('Pesanan tidak ditemukan.', { show_alert: true });
    }
    if (order.status !== 'pending') {
      return ctx.answerCbQuery(`Pesanan sudah berstatus: ${order.status}`, { show_alert: true });
    }

    updateOrderStatus(order.id, 'rejected');
    await ctx.answerCbQuery('Pesanan ditolak.', { show_alert: true });

    const buyerLabel = order.username ? `@${order.username}` : `${order.user_name} (ID: ${order.user_id})`;
    const rejText = `❌ ORDER #${order.id} DITOLAK\n\nPembeli: ${order.user_name} (${buyerLabel})\nItem: ${order.amount} ${order.item_type.toUpperCase()}\nHarga: Rp ${Number(order.price).toLocaleString('id-ID')}\nWaktu: ${formatWib()}`;
    try {
      await ctx.editMessageCaption(rejText);
    } catch (_) {
      try {
        await ctx.editMessageText(rejText);
      } catch (__) {}
    }

    try {
      await ctx.telegram.sendMessage(
        order.user_id,
        `❌ Maaf, pesanan #${order.id} (${order.amount} ${order.item_type} - Rp ${Number(order.price).toLocaleString('id-ID')}) ditolak.`
      );
    } catch (_) {}
  });

  bot.on('new_chat_members', async (ctx) => {
    if (!isGroupChat(ctx)) return;
    const group = await syncGroupMetadata(ctx);
    if (group.is_approved !== 1) return;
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
    if (group.is_approved !== 1) return;
    const member = ctx.message.left_chat_member;
    if (member && !member.is_bot && group && group.welcome_on && group.left_text) {
      const msg = group.left_text.replace(/\{nama\}/gi, member.first_name || 'Member').replace(/\{grup\}/gi, ctx.chat.title || 'Grup');
      await ctx.reply(msg);
    }
  });

  bot.on('photo', async (ctx) => {
    if (isGroupChat(ctx)) {
      const group = getGroup(ctx.chat.id, ctx.chat.title);
      if (group.is_approved !== 1) return;
      if (group.antifoto && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
        try {
          await ctx.deleteMessage();
          await ctx.reply('⚠️ Antifoto aktif! Foto dihapus otomatis.');
        } catch (_) {}
        return;
      }
    } else if (isPrivateBotBlocked(ctx)) {
      return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
    }

    const caption = (ctx.message.caption || '').trim().toLowerCase();
    if (caption === '.stiker' || caption === '.sticker') {
      if (isGroupChat(ctx) && !isOwner(ctx) && !(await isBotAdminInGroup(ctx))) {
        return ctx.reply('⚠️ Bot wajib dijadikan Admin grup dulu agar bisa digunakan di grup ini!');
      }
      const limitCheck = useLimit(ctx.from.id, 1);
      if (!limitCheck.ok) {
        return ctx.reply(LIMIT_EXHAUSTED_TEXT);
      }
      const user = getUser(ctx.from.id, ctx.from);
      addCoin(ctx.from.id, 1);
      const photos = ctx.message.photo;
      const largest = photos[photos.length - 1];
      const fileLink = await ctx.telegram.getFileLink(largest.file_id);
      const imgRes = await axios.get(fileLink.href, { responseType: 'arraybuffer' });
      const webp = await sharp(Buffer.from(imgRes.data))
        .resize(512, 512, { fit: 'inside' })
        .webp({ quality: 90 })
        .toBuffer();
      const wmWebp = await applyStickerWatermark(webp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
      return ctx.replyWithSticker({ source: wmWebp });
    }

    // Automatic QRIS Payment Verification (no need to DM Owner Faiz)
    const isPayCaption = /^\.(bayar|bukti|cek)\b/i.test(caption);
    const replyMsg = ctx.message.reply_to_message;
    const replyTxt = replyMsg ? (replyMsg.caption || replyMsg.text || '') : '';
    const isReplyToOrder = Boolean(replyTxt && /PESANAN\s*#\d+/i.test(replyTxt));
    const pendingOrder = getLatestPendingOrder(ctx.from.id);

    if (isPayCaption || isReplyToOrder || (!isGroupChat(ctx) && pendingOrder)) {
      if (!pendingOrder) {
        return ctx.reply('Kamu tidak memiliki pesanan aktif. Ketik .buylimit 200 atau .buycoin 500 terlebih dahulu.');
      }

      const photos = ctx.message.photo;
      const largest = photos[photos.length - 1];
      await ctx.reply(`⏳ Sistem sedang mengecek bukti pembayaran QRIS untuk Pesanan #${pendingOrder.id} (Rp ${pendingOrder.price})...`);

      try {
        const fileLink = await ctx.telegram.getFileLink(largest.file_id);
        const imgRes = await axios.get(fileLink.href, { responseType: 'arraybuffer', timeout: 20000 });
        const imgBuf = Buffer.from(imgRes.data);
        const receiptHash = crypto.createHash('sha256').update(imgBuf).digest('hex');

        const dupHashCheck = isReceiptDuplicate(receiptHash, null);
        if (dupHashCheck.duplicate) {
          return ctx.reply(`❌ Bukti pembayaran ditolak otomatis: ${dupHashCheck.reason}`);
        }

        const verification = await verifyQrisReceiptWithGemini(imgBuf, 'image/jpeg', pendingOrder.price);

        if (!verification.available) {
          // Fallback to Owner buttons only if GEMINI_API_KEY is not configured on host
          const buyerLabel = pendingOrder.username ? `@${pendingOrder.username}` : `${pendingOrder.user_name} (ID: ${pendingOrder.user_id})`;
          try {
            await ctx.telegram.sendPhoto(
              OWNER_ID,
              largest.file_id,
              {
                caption:
                  `🧾 BUKTI QRIS ORDER #${pendingOrder.id}\n` +
                  `Pembeli: ${pendingOrder.user_name} (${buyerLabel})\n` +
                  `Item: ${pendingOrder.amount} ${pendingOrder.item_type.toUpperCase()} (Rp ${Number(pendingOrder.price).toLocaleString('id-ID')})`,
                ...Markup.inlineKeyboard([
                  [
                    Markup.button.callback('✅ Konfirmasi & Kirim', `approve_order:${pendingOrder.id}`),
                    Markup.button.callback('❌ Tolak', `reject_order:${pendingOrder.id}`)
                  ]
                ])
              }
            );
          } catch (_) {}
          return ctx.reply('⚠️ Verifikasi otomatis AI sedang nonaktif (GEMINI_API_KEY belum diisi). Bukti pembayaran sudah diteruskan untuk dicek.');
        }

        if (!verification.isPaymentReceipt || !verification.isSuccess) {
          return ctx.reply(
            `❌ Bukti pembayaran ditolak otomatis oleh sistem.\nAlasan: ${verification.reason || 'Bukan screenshot bukti transfer QRIS yang berhasil.'}\nPastikan mengirim foto bukti transfer dengan status BERHASIL dan nominal Rp ${pendingOrder.price}.`
          );
        }

        if (Number(verification.amountPaid || 0) < Number(pendingOrder.price)) {
          return ctx.reply(
            `❌ Nominal transfer kurang / tidak sesuai!\nTerbaca sistem: Rp ${Number(verification.amountPaid || 0)}\nHarga Pesanan #${pendingOrder.id}: Rp ${pendingOrder.price}`
          );
        }

        const dupRefCheck = isReceiptDuplicate(null, verification.referenceId);
        if (dupRefCheck.duplicate) {
          return ctx.reply(`❌ Bukti pembayaran ditolak otomatis: ${dupRefCheck.reason}`);
        }

        const approval = approveOrderAtomically(pendingOrder.id, 'auto_qris_ai', receiptHash, verification.referenceId || '');
        if (!approval.ok) {
          return ctx.reply('Pesanan ini sudah diproses sebelumnya.');
        }

        const itemLabel = pendingOrder.item_type;
        const deliveryMsg = `hore ada kiriman ${itemLabel} dari owner faiz (@istamina), ${itemLabel} kamu bertambah ${pendingOrder.amount} dan total ${itemLabel} kamu saat ini ${approval.nextTotal}`;

        return ctx.reply(
          `✅ PEMBAYARAN OTOMATIS TERVERIFIKASI!\n` +
          `Order #${pendingOrder.id} (${pendingOrder.amount} ${itemLabel.toUpperCase()} - Rp ${pendingOrder.price}) lunas!\n\n` +
          `${deliveryMsg}`
        );
      } catch (err) {
        console.error(`[${formatWib()}] Auto QRIS photo check error:`, err.message);
        return ctx.reply('Gagal memproses foto bukti pembayaran. Silakan kirim ulang foto bukti transfer yang jelas.');
      }
    }

    if (!isGroupChat(ctx)) {
      const anon = getAnonymousSession(ctx.from.id);
      if (anon && anon.status === 'paired' && anon.partner_id) {
        const largest = ctx.message.photo[ctx.message.photo.length - 1];
        return ctx.telegram.sendPhoto(anon.partner_id, largest.file_id, { caption: ctx.message.caption || '' });
      }
      return ctx.reply(WELCOME_TEXT);
    }
  });

  bot.on('sticker', async (ctx) => {
    if (isGroupChat(ctx)) {
      const group = getGroup(ctx.chat.id, ctx.chat.title);
      if (group.is_approved !== 1) return;
      if (group.antistiker && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
        try {
          await ctx.deleteMessage();
          await ctx.reply('⚠️ Antistiker aktif! Stiker dihapus otomatis.');
        } catch (_) {}
        return;
      }
    } else {
      if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }
      const anon = getAnonymousSession(ctx.from.id);
      if (anon && anon.status === 'paired' && anon.partner_id) {
        return ctx.telegram.sendSticker(anon.partner_id, ctx.message.sticker.file_id);
      }
      return ctx.reply(WELCOME_TEXT);
    }
  });

  bot.on('video', async (ctx) => {
    if (isGroupChat(ctx)) {
      const group = getGroup(ctx.chat.id, ctx.chat.title);
      if (group.is_approved !== 1) return;
      if (group.antivideo && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
        try {
          await ctx.deleteMessage();
          await ctx.reply('⚠️ Antivideo aktif! Video dihapus otomatis.');
        } catch (_) {}
        return;
      }
    } else {
      if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }
      const anon = getAnonymousSession(ctx.from.id);
      if (anon && anon.status === 'paired' && anon.partner_id) {
        return ctx.telegram.sendVideo(anon.partner_id, ctx.message.video.file_id, { caption: ctx.message.caption || '' });
      }
      return ctx.reply(WELCOME_TEXT);
    }
  });

  bot.on('text', async (ctx) => {
    const text = (ctx.message.text || '').trim();
    if (!text) return;

    if (isGroupChat(ctx)) {
      const grp = getGroup(ctx.chat.id, ctx.chat.title);
      if (grp.is_approved !== 1) return;
    }

    if (isPrivateBotBlocked(ctx)) {
      return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
    }

    // 1. PRIORITY HANDLER: "bot" (Group & Private, checks OWNER_ID first)
    if (text.toLowerCase().trim() === 'bot') {
      if (isOwner(ctx)) {
        return ctx.reply('halo owner spideriz bot yang ganteng, aku hadirrr');
      } else {
        return ctx.reply('bat bot bat bot, lu bot');
      }
    }

    const user = getUser(ctx.from.id, ctx.from);

    // 2. Group Protection Checks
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
              await ctx.reply('⚠️ Kata terlarang terdeteksi! Pesan dihapus.');
            } catch (_) {}
            return;
          }
        }
      }

      if (user.afk_reason && !text.toLowerCase().startsWith('.afk')) {
        clearUserAfk(ctx.from.id);
        await ctx.reply(`👋 Selamat datang kembali, ${displayNameWithOwner(user)}! Status AFK kamu telah dicabut.`);
      }

      const mentionedOwner = text.toLowerCase().includes('@istamina') ||
        (ctx.message.entities || []).some(e => e.type === 'text_mention' && e.user && String(e.user.id) === OWNER_ID) ||
        (ctx.message.reply_to_message && ctx.message.reply_to_message.from && String(ctx.message.reply_to_message.from.id) === OWNER_ID);

      if (mentionedOwner && !text.startsWith('.')) {
        return ctx.reply('👑 Kamu baru saja tag Faiz (@istamina) — OWNER SPIDERIZ BOT!');
      }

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

    if (text.toLowerCase() === '/start' || text.toLowerCase().startsWith('/start ')) {
      return ctx.reply(WELCOME_TEXT);
    }

    // 3. Dot Commands
    if (text.startsWith('.')) {
      const rawBody = text.slice(1).trim();
      if (!rawBody) return;

      const spaceIdx = rawBody.search(/\s/);
      const cmd = (spaceIdx === -1 ? rawBody : rawBody.slice(0, spaceIdx)).toLowerCase();
      const argsText = spaceIdx === -1 ? '' : rawBody.slice(spaceIdx + 1).trim();
      const args = argsText ? argsText.split(/\s+/) : [];

      // Group guard: must be approved by Owner Faiz AND bot must be group admin
      if (isGroupChat(ctx) && !isOwner(ctx)) {
        const grp = getGroup(ctx.chat.id, ctx.chat.title);
        if (grp.is_approved !== 1) {
          return ctx.reply('⏳ Grup ini belum mendapat persetujuan Owner Faiz (@istamina).');
        }
        if (!(await isBotAdminInGroup(ctx))) {
          return ctx.reply('⚠️ Bot wajib dijadikan Admin grup dulu agar bisa digunakan di grup ini!');
        }
      }

      if (cmd !== 'nyerah') {
        addCoin(ctx.from.id, 1);
      }

      const freshUser = getUser(ctx.from.id, ctx.from);

      // --- MENUS ---
      if (cmd === 'menu') {
        const sub = (args[0] || '').toLowerCase();
        if (!sub) return ctx.reply(getMainMenu(freshUser, isOwner(ctx)));
        if (sub === 'download') return ctx.reply(MENU_DOWNLOAD);
        if (sub === 'game') return ctx.reply(MENU_GAME);
        if (sub === 'grup') return ctx.reply(MENU_GRUP);
        if (sub === 'fun') return ctx.reply(MENU_FUN);
        if (sub === 'stiker') return ctx.reply(MENU_STIKER);
        if (sub === 'anonymous' || sub === 'anon') return ctx.reply(MENU_ANONYMOUS);
        if (sub === 'random') return ctx.reply(MENU_RANDOM);
        if (sub === 'ai') return ctx.reply(MENU_AI);
        if (sub === 'owner') return ctx.reply(MENU_OWNER);
        return ctx.reply(getMainMenu(freshUser, isOwner(ctx)));
      }
      if (cmd === 'menudownload') return ctx.reply(MENU_DOWNLOAD);
      if (cmd === 'menugame') return ctx.reply(MENU_GAME);
      if (cmd === 'menugrup') return ctx.reply(MENU_GRUP);
      if (cmd === 'menufun') return ctx.reply(MENU_FUN);
      if (cmd === 'menustiker') return ctx.reply(MENU_STIKER);
      if (cmd === 'menuanonymous' || cmd === 'menuanon') return ctx.reply(MENU_ANONYMOUS);
      if (cmd === 'menurandom') return ctx.reply(MENU_RANDOM);
      if (cmd === 'menuai') return ctx.reply(MENU_AI);
      if (cmd === 'menuowner') return ctx.reply(MENU_OWNER);

      // --- .start ---
      if (cmd === 'start') {
        if (isGroupChat(ctx)) {
          return ctx.reply(getMainMenu(freshUser, isOwner(ctx)));
        }
        return handleAnonymousStart(ctx);
      }

      // --- ANONYMOUS ---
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
        let giftCount = 0;
        let bestPhotoId = null;

        try {
          const photos = await ctx.telegram.getUserProfilePhotos(ctx.from.id, 0, 1);
          if (photos && photos.total_count > 0 && photos.photos[0] && photos.photos[0].length > 0) {
            bestPhotoId = photos.photos[0][photos.photos[0].length - 1].file_id;
          }
        } catch (_) {}

        try {
          const ownedGifts = await ctx.telegram.callApi('getUserGifts', {
            user_id: Number(ctx.from.id),
            limit: 100
          });
          if (ownedGifts && typeof ownedGifts.total_count === 'number') {
            giftCount = ownedGifts.total_count;
          } else if (ownedGifts && Array.isArray(ownedGifts.gifts)) {
            giftCount = ownedGifts.gifts.length;
          }
        } catch (err) {
          console.error(`[${formatWib()}] getUserGifts error for ${ctx.from.id}:`, err.message);
        }

        db.prepare('UPDATE users SET total_postingan = 0, total_gift = ? WHERE id = ?')
          .run(giftCount, String(ctx.from.id));

        const caption = formatMeText(freshUser, isOwner(ctx), { gift: giftCount });

        if (bestPhotoId) {
          try {
            return await ctx.replyWithPhoto(bestPhotoId, { caption });
          } catch (_) {}
        }
        return ctx.reply(caption);
      }

      // --- MENU RANDOM: .buylimit & .buycoin (QRIS Otomatis) ---
      if (cmd === 'buylimit' || cmd === 'buycoin') {
        const itemType = cmd === 'buylimit' ? 'limit' : 'coin';
        const amount = parseInt(args[0] || '', 10);
        const validPackages = [200, 500, 1000];
        if (!validPackages.includes(amount)) {
          return ctx.reply(
            `🛒 BELI ${itemType.toUpperCase()} SPIDERIZ BOT (QRIS OTOMATIS)\n\n` +
            `Pilih paket yang tersedia (maksimal 1000):\n` +
            `• 200 ${itemType} = 200\n` +
            `• 500 ${itemType} = 500\n` +
            `• 1000 ${itemType} = 1.000\n\n` +
            `Contoh: .${cmd} 200 atau .${cmd} 500 atau .${cmd} 1000`
          );
        }

        const price = amount;
        const order = createOrder(
          ctx.from.id,
          freshUser.name,
          freshUser.push_name || '',
          itemType,
          amount,
          price
        );

        const buyerLabel = freshUser.push_name ? `@${freshUser.push_name}` : `${freshUser.name} (ID: ${ctx.from.id})`;
        const orderCaption =
          `🧾 PESANAN #${order.id}\n` +
          `Akun Tujuan: ${buyerLabel}\n` +
          `Item: ${amount} ${itemType.toUpperCase()}\n` +
          `Total Bayar: ${price.toLocaleString('id-ID')}\n\n` +
          `📲 Scan QRIS di atas untuk membayar (tanpa perlu chat owner).\n` +
          `Setelah bayar, kirim foto / screenshot bukti transfer ke bot ini ` +
          (isGroupChat(ctx) ? `(reply pesan ini dengan foto + caption .bayar)` : `(langsung kirim fotonya di chat ini)`) +
          ` untuk dicek & dikirim OTOMATIS oleh sistem!`;

        const cancelKb = Markup.inlineKeyboard([
          [Markup.button.callback('❌ Batalkan Pesanan', `cancel_order:${order.id}`)]
        ]);

        if (fs.existsSync(QRIS_IMAGE_PATH)) {
          return ctx.replyWithPhoto(
            { source: QRIS_IMAGE_PATH },
            { caption: orderCaption, ...cancelKb }
          );
        }
        return ctx.reply(orderCaption, cancelKb);
      }

      // --- MENU RANDOM: .ssip (Screenshot Profil Telegram iPhone 17 Pro Max & 18 Pro) ---
      if (cmd === 'ssip') {
        const replyMsg = ctx.message.reply_to_message;
        if (!argsText) {
          return ctx.reply(
            '📱 SCREENSHOT PROFIL TELEGRAM IPHONE (.ssip)\n\n' +
            'Silakan isi format lengkap:\n' +
            '.ssip (username) (warna) (hp) (nz/z)\n\n' +
            '• username : @username tujuan (atau reply chat orangnya)\n' +
            '• warna    : dark / hitam, putih, atau pink\n' +
            '• hp       : 17 (17 Pro Max) atau 18 (18 Pro)\n' +
            '• nz / z   : nz (no zoom profil) / z (zoom profil)\n\n' +
            'Contoh:\n' +
            '.ssip @istamina dark 18 z\n' +
            '.ssip @istamina hitam 17 nz\n' +
            '.ssip @istamina putih 18 nz\n' +
            '.ssip @istamina pink 18 z'
          );
        }

        let variant = 'both';
        let theme = 'dark';
        let zoom = false;
        const cleanedTokens = [];

        for (const t of args) {
          const low = t.toLowerCase();
          if (low === '17' || low === '17pm' || low === '17pro' || low === '17promax') {
            variant = '17';
          } else if (low === '18' || low === '18p' || low === '18pro') {
            variant = '18';
          } else if (low === 'dark' || low === 'hitam' || low === 'black' || low === 'gelap') {
            theme = 'dark';
          } else if (low === 'putih' || low === 'white' || low === 'light' || low === 'terang') {
            theme = 'putih';
          } else if (low === 'pink' || low === 'merahmuda' || low === 'rose') {
            theme = 'pink';
          } else if (low === 'z' || low === 'zoom') {
            zoom = true;
          } else if (low === 'nz' || low === 'nozoom' || low === 'no-zoom') {
            zoom = false;
          } else if (low === 'pro' || low === 'max' || low === 'iphone' || low === 'ip' || low === 'no') {
            continue;
          } else {
            cleanedTokens.push(t);
          }
        }
        const targetRaw = cleanedTokens[0] || '';
        if (!targetRaw && !(replyMsg && replyMsg.from)) {
          return ctx.reply('Masukkan username Telegram yang mau di-SS atau reply chat orangnya.\nContoh: .ssip @istamina dark 18 z');
        }

        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) {
          return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        }

        try {
          const fallbackFrom = !targetRaw ? replyMsg.from : null;
          const profile = await fetchTelegramProfileData(ctx, targetRaw, fallbackFrom);
          if (!profile.found) {
            return ctx.reply(`❌ Akun Telegram ${targetRaw ? `@${targetRaw.replace(/^@+/, '')} ` : ''}tidak ditemukan atau belum mengatur username publik.`);
          }

          const label = profile.username || profile.name;
          const modeLabel = zoom ? 'Zoom' : 'No Zoom';
          const themeLabel = theme === 'dark' ? 'Dark' : (theme === 'putih' ? 'Putih' : 'Pink');

          if (variant === '17') {
            const png17 = await createIphoneProfileScreenshot(profile, { variant: '17', theme, zoom });
            return ctx.replyWithPhoto({ source: png17 }, { caption: `📱 iPhone 17 Pro Max (${themeLabel} • ${modeLabel}) • ${label}` });
          }
          if (variant === '18') {
            const png18 = await createIphoneProfileScreenshot(profile, { variant: '18', theme, zoom });
            return ctx.replyWithPhoto({ source: png18 }, { caption: `📱 iPhone 18 Pro (${themeLabel} • ${modeLabel}) • ${label}` });
          }

          const [png17, png18] = await Promise.all([
            createIphoneProfileScreenshot(profile, { variant: '17', theme, zoom }),
            createIphoneProfileScreenshot(profile, { variant: '18', theme, zoom })
          ]);
          return ctx.replyWithMediaGroup([
            { type: 'photo', media: { source: png17 }, caption: `📱 iPhone 17 Pro Max (${themeLabel} • ${modeLabel}) • ${label}` },
            { type: 'photo', media: { source: png18 }, caption: `📱 iPhone 18 Pro (${themeLabel} • ${modeLabel}) • ${label}` }
          ]);
        } catch (err) {
          console.error(`[${formatWib()}] .ssip error:`, err.message);
          return ctx.reply('❌ Gagal membuat screenshot profil Telegram. Pastikan username valid lalu coba lagi.');
        }
      }

      // --- TRANSFER LIMIT & COIN (.tflimit & .tfcoin) ---
      if (cmd === 'tflimit' || cmd === 'tfcoin') {
        const isLimit = cmd === 'tflimit';
        const labelType = isLimit ? 'limit' : 'coin';

        const tokens = argsText ? argsText.split(/\s+/) : [];
        let amount = 0;
        let targetArgsText = argsText;
        for (let i = tokens.length - 1; i >= 0; i--) {
          if (/^\d+$/.test(tokens[i])) {
            amount = Number(tokens[i]);
            const cloned = tokens.slice();
            cloned.splice(i, 1);
            targetArgsText = cloned.join(' ');
            break;
          }
        }

        const target = await findGroupTargetUser(ctx, targetArgsText);
        if (!target || !amount || amount <= 0) {
          return ctx.reply(`Contoh: .${cmd} @username 50 atau reply chat user dengan .${cmd} 50`);
        }

        if (!isOwner(ctx)) {
          if (String(target.id) === String(ctx.from.id)) {
            return ctx.reply(`Tidak bisa transfer ${labelType} ke diri sendiri!`);
          }
          const senderCurrent = isLimit ? Number(freshUser.limit_count ?? 0) : Number(freshUser.coin ?? 0);
          if (senderCurrent < amount) {
            return ctx.reply(`Maaf ${labelType} kamu tidak cukup! (${labelType} kamu saat ini: ${senderCurrent})`);
          }
          if (isLimit) {
            db.prepare('UPDATE users SET limit_count = limit_count - ? WHERE id = ?').run(amount, String(ctx.from.id));
          } else {
            db.prepare('UPDATE users SET coin = coin - ? WHERE id = ?').run(amount, String(ctx.from.id));
          }
        }

        const nextTotal = isLimit ? addLimit(target.id, amount) : addCoinDirect(target.id, amount);

        const senderTag = isOwner(ctx)
          ? 'owner faiz (@istamina)'
          : (freshUser.push_name ? `@${freshUser.push_name}` : (freshUser.name || `ID:${ctx.from.id}`));

        const notifText = `hore ada kiriman ${labelType} dari ${senderTag}, ${labelType} kamu bertambah ${amount} dan total ${labelType} kamu saat ini ${nextTotal}`;

        let notifSent = false;
        try {
          await ctx.telegram.sendMessage(target.id, notifText);
          notifSent = true;
        } catch (_) {}

        const targetUname = target.push_name ? `@${target.push_name}` : displayNameWithOwner(target);
        return ctx.reply(
          `✅ Berhasil kirim +${amount} ${labelType} ke ${targetUname}!\n` +
          `Total ${labelType} penerima sekarang: ${nextTotal} ${labelType}\n` +
          (notifSent ? '📩 Notifikasi sudah dikirim ke chat pribadi penerima.' : 'ℹ️ Penerima belum pernah memulai chat pribadi dengan bot, namun saldo tetap sudah otomatis masuk.')
        );
      }

      // --- OWNER COMMANDS ---
      if ([
        'broadcastbot', 'broadcastgrup', 'leaderboarduser', 'leaderboardgrup',
        'leaderboardlimit', 'leaderboardcoin', 'pribadibot', 'publicbot', 'delete', 'del'
      ].includes(cmd)) {
        if (!isOwner(ctx)) {
          return ctx.reply('Khusus owner!');
        }

        if (cmd === 'pribadibot') {
          setSetting('private_bot_mode', '1');
          return ctx.reply('🔒 Mode pribadi AKTIF! Chat pribadi bot sekarang hanya bisa digunakan oleh Owner Faiz (@istamina).');
        }

        if (cmd === 'publicbot') {
          setSetting('private_bot_mode', '0');
          return ctx.reply('🌐 Mode publik AKTIF! Semua user sekarang bisa menggunakan bot kembali di chat pribadi.');
        }

        if (cmd === 'delete' || cmd === 'del') {
          if (!isGroupChat(ctx)) {
            return ctx.reply('Perintah .delete hanya bisa dipakai di dalam grup.');
          }
          const reply = ctx.message.reply_to_message;
          if (!reply) {
            return ctx.reply('Reply chat anggota grup yang ingin dihapus dengan .delete');
          }
          try {
            await ctx.telegram.deleteMessage(ctx.chat.id, reply.message_id);
          } catch (_) {
            return ctx.reply('Gagal menghapus chat. Pastikan bot sudah menjadi Admin grup dengan izin hapus pesan.');
          }
          try {
            await ctx.deleteMessage();
          } catch (_) {}
          return;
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
            if (isOwn) {
              return `${idx + 1}. Faiz 👑 [OWNER] - Unlimited COIN - Unlimited Limit`;
            }
            return `${idx + 1}. ${u.name || 'Pengguna'} - ${u.coin} COIN - Lv ${u.level}`;
          });
          return ctx.reply(`LEADERBOARD USER SPIDERIZ BOT\n\n${rows.join('\n')}`);
        }

        if (cmd === 'leaderboardlimit') {
          const top = getTopLimitUsers(20);
          if (top.length === 0) return ctx.reply('Belum ada data member.');
          const rows = top.map((u, idx) => {
            const uname = u.push_name ? ` (@${u.push_name})` : '';
            return `${idx + 1}. ${u.name || 'Pengguna'}${uname} - ${Number(u.limit_count ?? 0)} limit`;
          });
          return ctx.reply(`LEADERBOARD LIMIT SPIDERIZ BOT\n\n${rows.join('\n')}`);
        }

        if (cmd === 'leaderboardcoin') {
          const top = getTopCoinUsers(20);
          if (top.length === 0) return ctx.reply('Belum ada data member.');
          const rows = top.map((u, idx) => {
            const uname = u.push_name ? ` (@${u.push_name})` : '';
            return `${idx + 1}. ${u.name || 'Pengguna'}${uname} - ${Number(u.coin ?? 0)} coin - Lv ${u.level}`;
          });
          return ctx.reply(`LEADERBOARD COIN SPIDERIZ BOT\n\n${rows.join('\n')}`);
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

      // --- DOWNLOADER COMMANDS (1 link = 1 limit, not per photo) ---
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

        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) {
          return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        }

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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) {
          return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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

      // --- GAME COMMANDS (All playable in private & group EXCEPT .ww which is group-only) ---
      if (cmd === 'truthordare') {
        const td = getTruthOrDare(args[0] || '');
        return ctx.reply(`🎲 TRUTH OR DARE (${td.mode})\n\n${td.text}`);
      }

      if (ALL_PLAYABLE_GAMES.has(cmd)) {
        const res = startGameSession(ctx.chat.id, cmd, ctx.from.id, isGroupChat(ctx));
        if (res.groupOnly) {
          return ctx.reply('Game .ww (Werewolf) hanya bisa dimainkan di dalam grup!');
        }
        if (res.conflict) {
          return ctx.reply('Game ini lagi jalan di grup ini!');
        }
        return ctx.reply(
          `🎮 GAME: ${cmd.toUpperCase()}\n\n${res.session.question}\n\nPetunjuk: ${res.session.hint || '-'}\nHadiah: +50 COIN\nKetik jawaban langsung di chat atau .nyerah untuk menyerah.`
        );
      }

      if (cmd === 'nyerah') {
        const session = getActiveGame(ctx.chat.id);
        if (!session) {
          return ctx.reply('Tidak ada game yang sedang berjalan di chat ini.');
        }
        clearGameSession(ctx.chat.id);
        const rewardRes = addCoin(ctx.from.id, 1);
        const levelMsg = rewardRes.leveledUp ? `\n🎉 Level naik ke Lv ${rewardRes.level}!` : '';
        let displayAns = session.answer;
        if (displayAns.startsWith('prefix:')) {
          displayAns = `Kata berawalan huruf ${displayAns.slice('prefix:'.length).toUpperCase()}`;
        } else if (displayAns.includes('|')) {
          displayAns = displayAns.split('|').join(' / ');
        }
        return ctx.reply(`🏳️ ${displayNameWithOwner(freshUser)} menyerah!\nJawaban yang benar: ${displayAns.toUpperCase()}\n+1 COIN${levelMsg}`);
      }

      // --- STICKER COMMANDS (1 sticker = 1 limit) ---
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) {
          return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        }
        try {
          const fileId = photo ? photo.file_id : sticker.file_id;
          const fileLink = await ctx.telegram.getFileLink(fileId);
          const res = await axios.get(fileLink.href, { responseType: 'arraybuffer' });
          const webp = await sharp(Buffer.from(res.data))
            .resize(512, 512, { fit: 'inside' })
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
        if (reply.sticker.is_animated) {
          return ctx.reply('Stiker animasi (.tgs) belum bisa diubah ke foto, gunakan stiker gambar atau video (.webm).');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) {
          return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        }
        try {
          const fileLink = await ctx.telegram.getFileLink(reply.sticker.file_id);
          const res = await axios.get(fileLink.href, { responseType: 'arraybuffer' });
          const png = await convertStickerToFullImage(Buffer.from(res.data), Boolean(reply.sticker.is_video));
          return ctx.replyWithPhoto({ source: png }, { caption: 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot' });
        } catch (_) {
          return ctx.reply('Gagal mengubah stiker ke gambar.');
        }
      }

      if (cmd === 'brat') {
        if (!argsText) return ctx.reply('Contoh: .brat aku ganteng');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const webp = await createBratSticker(argsText, freshUser);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'bratvid') {
        if (!argsText) return ctx.reply('Contoh: .bratvid spideriz bot keren');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const res = await createBratVidSticker(argsText, freshUser);
        return ctx.replyWithSticker({ source: res.buffer, filename: res.filename });
      }

      if (cmd === 'ttp') {
        if (!argsText) return ctx.reply('Contoh: .ttp halo dunia');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const res = await createTtpSticker(argsText, freshUser, false);
        return ctx.replyWithSticker({ source: res.buffer, filename: res.filename });
      }

      if (cmd === 'attp') {
        if (!argsText) return ctx.reply('Contoh: .attp spideriz bot');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const res = await createTtpSticker(argsText, freshUser, true);
        return ctx.replyWithSticker({ source: res.buffer, filename: res.filename });
      }

      if (cmd === 'qc') {
        const replyMsg = ctx.message.reply_to_message;
        const repliedText = replyMsg ? (replyMsg.text || replyMsg.caption || '') : '';
        const parsed = parseQcArgs(argsText, repliedText);
        if (!parsed.text) {
          return ctx.reply('Contoh: .qc halo semua biru\nAtau reply chat dengan: .qc biru');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);

        const sender = replyMsg && replyMsg.from
          ? displayNameWithOwner(getUser(replyMsg.from.id, replyMsg.from))
          : displayNameWithOwner(freshUser);
        const webp = await createQcSticker(parsed.text, sender, parsed.colorKey, freshUser);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'stikerteksip') {
        const replyMsg = ctx.message.reply_to_message;
        const repliedText = replyMsg ? (replyMsg.text || replyMsg.caption || '') : '';
        const targetText = argsText || repliedText;
        if (!targetText) {
          return ctx.reply('Contoh: .stikerteksip halo guys atau reply chat dengan .stikerteksip');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);

        const sender = replyMsg && replyMsg.from
          ? displayNameWithOwner(getUser(replyMsg.from.id, replyMsg.from))
          : displayNameWithOwner(freshUser);
        const webp = await createIphoneTextSticker(targetText, sender, freshUser);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'stikerteksip2') {
        const replyMsg = ctx.message.reply_to_message;
        const repliedText = replyMsg ? (replyMsg.text || replyMsg.caption || '') : '';
        const targetText = argsText || repliedText;
        if (!targetText) {
          return ctx.reply('Contoh: .stikerteksip2 halo guys atau reply chat dengan .stikerteksip2');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);

        const sender = replyMsg && replyMsg.from
          ? displayNameWithOwner(getUser(replyMsg.from.id, replyMsg.from))
          : displayNameWithOwner(freshUser);
        const webp = await createIphoneChatQuoteSticker(targetText, sender, freshUser);
        return ctx.replyWithSticker({ source: webp });
      }

      if (cmd === 'emojimix') {
        const parts = argsText.split('+').map(s => s.trim()).filter(Boolean);
        if (parts.length < 2) return ctx.reply('Contoh: .emojimix 😭+😂');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const monthMap = {
          januari: 1, jan: 1, january: 1,
          februari: 2, feb: 2, february: 2,
          maret: 3, mar: 3, march: 3,
          april: 4, apr: 4,
          mei: 5, may: 5,
          juni: 6, jun: 6, june: 6,
          juli: 7, jul: 7, july: 7,
          agustus: 8, agu: 8, agt: 8, aug: 8, august: 8,
          september: 9, sep: 9, sept: 9,
          oktober: 10, okt: 10, oct: 10, october: 10,
          november: 11, nov: 11,
          desember: 12, des: 12, dec: 12, december: 12
        };
        const monthNames = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const maxDays = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

        let dd = 0;
        let mm = 0;
        const cleanInput = String(argsText || '').trim().toLowerCase();
        const textMatch = cleanInput.match(/^(\d{1,2})\s+([a-z]+)$/);
        const numMatch = cleanInput.match(/^(\d{1,2})[-/\s](\d{1,2})(?:[-/]\d{2,4})?$/);

        if (textMatch) {
          dd = Number(textMatch[1]);
          mm = monthMap[textMatch[2]] || 0;
        } else if (numMatch) {
          dd = Number(numMatch[1]);
          mm = Number(numMatch[2]);
        }

        if (!dd || !mm || mm < 1 || mm > 12 || dd < 1 || dd > maxDays[mm]) {
          return ctx.reply('Format salah! Cukup tanggal & bulan.\nContoh: .daftarhbd 18 maret');
        }

        const ddmm = `${String(dd).padStart(2, '0')}-${String(mm).padStart(2, '0')}`;
        const prettyDate = `${dd} ${monthNames[mm]}`;

        db.prepare(`
          INSERT INTO hbd (group_id, user_id, username, name, birth_date, last_wished_year, created_at)
          VALUES (?, ?, ?, ?, ?, 0, ?)
          ON CONFLICT(group_id, user_id) DO UPDATE SET
            username = excluded.username,
            name = excluded.name,
            birth_date = excluded.birth_date
        `).run(String(ctx.chat.id), String(ctx.from.id), ctx.from.username || '', freshUser.name, ddmm, Date.now());
        return ctx.reply(`🎂 Berhasil daftar HBD untuk ${displayNameWithOwner(freshUser)} (${prettyDate}). Bot akan mengucapkan tepat jam 00:00 WIB!`);
      }

      if (cmd === 'listdaftarhbd') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const list = db.prepare('SELECT * FROM hbd WHERE group_id = ? ORDER BY birth_date ASC').all(String(ctx.chat.id));
        if (list.length === 0) return ctx.reply('Belum ada yang daftar HBD di grup ini. Ketik .daftarhbd 18 maret');
        const monthNames = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const lines = list.map((r, i) => {
          const isOwn = String(r.user_id) === OWNER_ID;
          const nm = isOwn ? 'Faiz 👑 [OWNER]' : r.name;
          const parts = String(r.birth_date || '').split('-');
          const pretty = parts.length >= 2 && monthNames[Number(parts[1])]
            ? `${Number(parts[0])} ${monthNames[Number(parts[1])]}`
            : r.birth_date;
          return `${i + 1}. ${nm} — ${pretty}`;
        });
        return ctx.reply(`🎂 DAFTAR HBD GRUP\n\n${lines.join('\n')}`);
      }

      if (cmd === 'hapushbd') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const adminOrOwner = isOwner(ctx) || (await isGroupAdmin(ctx));
        if (adminOrOwner) {
          const info = db.prepare('DELETE FROM hbd WHERE group_id = ?').run(String(ctx.chat.id));
          return ctx.reply(`🗑️ Semua daftar HBD di grup ini (${info.changes} data) telah dihapus oleh ${displayNameWithOwner(freshUser)}!`);
        }
        const info = db.prepare('DELETE FROM hbd WHERE group_id = ? AND user_id = ?').run(String(ctx.chat.id), String(ctx.from.id));
        if (info.changes === 0) {
          return ctx.reply('Kamu belum terdaftar di daftar HBD grup ini.');
        }
        return ctx.reply(`✅ Daftar HBD milik ${displayNameWithOwner(freshUser)} berhasil dihapus!`);
      }

      if (cmd === 'hapusabsen') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const adminOrOwner = isOwner(ctx) || (await isGroupAdmin(ctx));
        if (adminOrOwner) {
          const info = db.prepare('DELETE FROM absen WHERE group_id = ?').run(String(ctx.chat.id));
          db.prepare('DELETE FROM absen_sessions WHERE group_id = ?').run(String(ctx.chat.id));
          return ctx.reply(`🗑️ Semua daftar absen di grup ini (${info.changes} peserta) telah dihapus oleh ${displayNameWithOwner(freshUser)}!`);
        }
        const info = db.prepare('DELETE FROM absen WHERE group_id = ? AND user_id = ?').run(String(ctx.chat.id), String(ctx.from.id));
        if (info.changes === 0) {
          return ctx.reply('Kamu belum mengisi absen di sesi ini.');
        }
        return ctx.reply(`✅ Absen milik ${displayNameWithOwner(freshUser)} berhasil dihapus!`);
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
          const link = ctx.chat.username ? `https://t.me/${ctx.chat.username}` : await ctx.telegram.exportChatInviteLink(ctx.chat.id);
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
            await ctx.telegram.setChatPermissions(ctx.chat.id, { can_send_messages: false });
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

      if (cmd === 'alaykata') {
        if (!argsText) return ctx.reply('Contoh: .alaykata aku keren banget');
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

      if (cmd === 'alay') {
        const replyMsg = ctx.message.reply_to_message;
        const targetLabel = argsText ||
          (replyMsg && replyMsg.from ? displayNameWithOwner(getUser(replyMsg.from.id, replyMsg.from)) : displayNameWithOwner(freshUser));
        const pct = Math.floor(Math.random() * 101);
        let verdict = 'Kalem & normal banget!';
        if (pct >= 85) verdict = 'Alay stadium akhir, tolong selamatkan keyboardnya!';
        else if (pct >= 65) verdict = 'Lumayan alay, sering ngetik 4l4y nih pasti!';
        else if (pct >= 40) verdict = 'Setengah alay, masih aman lah ya.';
        else if (pct >= 15) verdict = 'Sedikit alay tapi masih elegan.';
        return ctx.reply(`😎 CEK SEBERAPA ALAY\nTarget: ${targetLabel}\nTingkat Alay: ${pct}%\nKeterangan: ${verdict}`);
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
          'Cocok banget! Tinggal komunikasi dijaga biar makin langleng.',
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

    // 4. Non-command text: Check active Game Session first (works in both group & private!)
    const activeGame = getActiveGame(ctx.chat.id);
    if (activeGame) {
      const evalRes = evaluateGameInput(activeGame, text);
      if (evalRes.status === 'win') {
        clearGameSession(ctx.chat.id);
        const rewardRes = addCoin(ctx.from.id, 50);
        const levelMsg = rewardRes.leveledUp ? `\n🎉 Selamat! Level kamu naik menjadi Lv ${rewardRes.level}!` : '';
        return ctx.reply(
          `✅ JAWABAN BENAR!\nPemenang: ${displayNameWithOwner(freshUser)}\nJawaban: ${evalRes.answerText}\nHadiah: +50 COIN (Total Coin: ${rewardRes.coin})${levelMsg}`
        );
      }
      if (evalRes.status === 'lose') {
        clearGameSession(ctx.chat.id);
        const rewardRes = addCoin(ctx.from.id, 1);
        const levelMsg = rewardRes.leveledUp ? `\n🎉 Level naik ke Lv ${rewardRes.level}!` : '';
        return ctx.reply(`${evalRes.message}\nKamu kalah (+1 COIN)${levelMsg}`);
      }
      if (evalRes.status === 'continue') {
        return ctx.reply(evalRes.message);
      }
      // Do NOT send welcome message while a game is running
      return;
    }

    // 5. Non-command text in Private: Anonymous Paired Chat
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

    // 6. Non-command text fallback: Exact Welcome Message ONLY in private chat (no group spam!)
    if (isGroupChat(ctx)) {
      return;
    }
    return ctx.reply(WELCOME_TEXT);
  });

  // HBD WIB Scheduler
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
    bot.launch({ dropPendingUpdates: true }, () => {
      botOnline = true;
      console.log(`[${formatWib()}] SPIDERIZ BOT Telegram (${botUsername}) ONLINE 24 JAM!`);
    }).catch((err) => {
      botOnline = false;
      console.error(`[${formatWib()}] Gagal start Telegram bot:`, err.message);
    });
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
