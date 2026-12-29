require('dotenv').config();

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');
const { AsyncLocalStorage } = require('async_hooks');
const { execFile } = require('child_process');

const SPIDERIZ_TMP_DIR = path.join(os.tmpdir(), 'spideriz_tmp');
function ensureTempDir(prefix = '') {
  fs.mkdirSync(SPIDERIZ_TMP_DIR, { recursive: true });
  return prefix ? fs.mkdtempSync(path.join(SPIDERIZ_TMP_DIR, prefix)) : SPIDERIZ_TMP_DIR;
}

if (!global.__spiderizProcessGuards) {
  global.__spiderizProcessGuards = true;
  process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED_REJECTION]', reason && reason.stack ? reason.stack : reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[UNCAUGHT_EXCEPTION]', err && err.stack ? err.stack : err);
  });
}

// Ensure fontconfig & bundled NotoSans fonts work cleanly across local & serverless Linux
(function ensureFontconfigReady() {
  try {
    const fontsDir = path.join(__dirname, 'assets', 'fonts');
    const regularFont = path.join(fontsDir, 'NotoSans-Regular.ttf');
    const hasBundledFonts = fs.existsSync(regularFont);
    const missingSysFonts = !fs.existsSync('/etc/fonts/fonts.conf') || Boolean(process.env.VERCEL);
    if (hasBundledFonts && (Boolean(process.env.VERCEL) || (!process.env.FONTCONFIG_FILE && missingSysFonts))) {
      const confPath = path.join(ensureTempDir(), 'spideriz_fonts.conf');
      const cacheDir = path.join(ensureTempDir(), 'spideriz_fc_cache');
      const extraSysDir = fs.existsSync('/usr/share/fonts') ? '  <dir>/usr/share/fonts</dir>\n' : '';
      const confXml =
        '<?xml version="1.0"?>\n' +
        '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">\n' +
        '<fontconfig>\n' +
        `  <dir>${fontsDir}</dir>\n` +
        extraSysDir +
        `  <cachedir>${cacheDir}</cachedir>\n` +
        '  <alias><family>sans-serif</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '  <alias><family>Liberation Sans</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '  <alias><family>Arial</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '  <alias><family>Impact</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '  <alias><family>Arial Black</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '  <alias><family>Helvetica Neue</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '  <alias><family>-apple-system</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '  <alias><family>BlinkMacSystemFont</family><prefer><family>Noto Sans</family></prefer></alias>\n' +
        '</fontconfig>\n';
      try { fs.mkdirSync(cacheDir, { recursive: true }); } catch (_) {}
      fs.writeFileSync(confPath, confXml);
      process.env.FONTCONFIG_FILE = confPath;
    }
  } catch (_) {}
})();

const express = require('express');
const axios = require('axios');
const sharp = require('sharp');
const opentype = require('opentype.js');
const { Telegraf, Telegram, Markup } = require('telegraf');
const { GoogleGenAI, Type } = require('@google/genai');

// Pure-JS TTF font outlines (100% immune to missing OS fonts / fontconfig on Vercel Lambda)
const NOTO_REGULAR_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSans-Regular.ttf');
const NOTO_BOLD_PATH = path.join(__dirname, 'assets', 'fonts', 'NotoSans-Bold.ttf');
const BUNDLED_FONT_REGULAR = (() => {
  try {
    return fs.existsSync(NOTO_REGULAR_PATH) ? opentype.parse(fs.readFileSync(NOTO_REGULAR_PATH).buffer) : null;
  } catch (err) {
    console.error('[Fonts] Failed to load NotoSans-Regular.ttf:', err.message);
    return null;
  }
})();
const BUNDLED_FONT_BOLD = (() => {
  try {
    return fs.existsSync(NOTO_BOLD_PATH) ? opentype.parse(fs.readFileSync(NOTO_BOLD_PATH).buffer) : null;
  } catch (err) {
    console.error('[Fonts] Failed to load NotoSans-Bold.ttf:', err.message);
    return null;
  }
})();

function renderSvgTextPaths({
  text,
  x = 0,
  y = 0,
  fontSize = 24,
  fill = '#000000',
  bold = false,
  anchor = 'start',
  baseline = 'alphabetic',
  letterSpacing = 0,
  stroke = '',
  strokeWidth = 0
}) {
  const font = (bold ? BUNDLED_FONT_BOLD : BUNDLED_FONT_REGULAR) || BUNDLED_FONT_REGULAR || BUNDLED_FONT_BOLD;
  const rawStr = String(text ?? '');
  if (!rawStr) return '';
  if (!font) {
    const strokeAttrs = stroke && strokeWidth > 0
      ? ` stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" paint-order="stroke"`
      : '';
    return `<text x="${x}" y="${y}" text-anchor="${anchor}" dominant-baseline="${baseline === 'middle' ? 'middle' : 'auto'}" font-family="Noto Sans, sans-serif" font-weight="${bold ? 700 : 400}" font-size="${fontSize}" fill="${fill}"${strokeAttrs}>${escapeXml(rawStr)}</text>`;
  }

  const scale = fontSize / font.unitsPerEm;
  const chars = Array.from(rawStr);
  const glyphs = [];
  for (const ch of chars) {
    const glyphIndex = font.charToGlyphIndex(ch);
    if (glyphIndex === 0) continue; // skip missing glyphs (e.g. emojis) so no tofu boxes render
    const glyph = font.glyphs.get(glyphIndex);
    if (glyph) glyphs.push(glyph);
  }
  if (glyphs.length === 0) return '';

  let totalWidth = 0;
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    const kern = i > 0 ? font.getKerningValue(glyphs[i - 1], g) * scale : 0;
    totalWidth += kern + (g.advanceWidth || 0) * scale;
    if (i < glyphs.length - 1 && letterSpacing) {
      totalWidth += letterSpacing;
    }
  }

  let cursorX = Number(x);
  if (anchor === 'middle') cursorX -= totalWidth / 2;
  else if (anchor === 'end') cursorX -= totalWidth;

  let baselineY = Number(y);
  if (baseline === 'middle') {
    const capHeight = (font.tables && font.tables.os2 && font.tables.os2.sCapHeight) || 714;
    baselineY += (capHeight / 2) * scale;
  }

  const combinedPath = new opentype.Path();
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (i > 0) {
      cursorX += font.getKerningValue(glyphs[i - 1], g) * scale;
    }
    const gp = g.getPath(cursorX, baselineY, fontSize);
    if (gp && Array.isArray(gp.commands) && gp.commands.length > 0) {
      combinedPath.extend(gp);
    }
    cursorX += (g.advanceWidth || 0) * scale + letterSpacing;
  }

  const d = combinedPath.toPathData(2);
  if (!d) return '';
  if (stroke && strokeWidth > 0) {
    return `<g><path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round"/><path d="${d}" fill="${fill}"/></g>`;
  }
  return `<path d="${d}" fill="${fill}"/>`;
}

const FFMPEG_BIN = (() => {
  try {
    const bin = require('ffmpeg-static');
    if (bin && fs.existsSync(bin)) {
      try {
        fs.accessSync(bin, fs.constants.X_OK);
        return bin;
      } catch (_) {
        try { fs.chmodSync(bin, 0o755); return bin; } catch (_2) {}
        try {
          const tmpBin = path.join(ensureTempDir(), 'spideriz_ffmpeg');
          if (!fs.existsSync(tmpBin) || fs.statSync(tmpBin).size !== fs.statSync(bin).size) {
            fs.copyFileSync(bin, tmpBin);
          }
          fs.chmodSync(tmpBin, 0o755);
          return tmpBin;
        } catch (_3) {}
      }
      return bin;
    }
  } catch (_) {}
  return 'ffmpeg';
})();

const { waitUntil: vercelWaitUntil, getContext: vercelGetContext } = (() => {
  try {
    return require('@vercel/functions');
  } catch (_) {
    return {};
  }
})();

const {
  db,
  OWNER_ID,
  getWibParts,
  formatWib,
  getUser,
  isRealTelegramUser,
  isValidTelegramGroupId,
  getUserByUsername,
  addCoin,
  addCoinDirect,
  useLimit,
  addLimit,
  incrementPostingan,
  markUserChatUsage,
  setUserAfk,
  clearUserAfk,
  setUserWm,
  getGroup,
  deleteGroupRecord,
  updateGroupField,
  setGroupApproved,
  createGroupRequest,
  updateGroupRequestStatus,
  trackGroupMember,
  upsertPassiveGroupMember,
  removeGroupMember,
  getGroupMembers,
  getAllDiscoverableGroupMembers,
  getAllUsers,
  getAllPrivateUsers,
  getAllGroupUsers,
  getAllGroups,
  clearRemovedChat,
  upsertChannel,
  getAllChannels,
  deleteChannelRecord,
  isChatRemoved,
  findGroupByQuery,
  findChannelByQuery,
  getTopUsers,
  getTopLimitUsers,
  getTopCoinUsers,
  EVENT_MIN_GAMES,
  EVENT_MIN_COIN,
  getCurrentEvent,
  getEventHistory,
  startNewOrResumeEvent,
  hideEventFromUsers,
  resetAllEvents,
  finishCurrentEvent,
  deleteCurrentEvent,
  getInvitedFriendsByInviter,
  getEventInviteStats,
  markInviteMenuUsed,
  incrementInviteGamesPlayed,
  removeEventInviteByBlockedUser,
  getInviteCountByUser,
  getTotalEventInvites,
  recordEventInvite,
  getInviteLeaderboard,
  createOrder,
  getOrder,
  getLatestPendingOrder,
  isReceiptDuplicate,
  approveOrderAtomically,
  updateOrderStatus,
  getTopGroups,
  getStats,
  getSetting,
  setSetting,
  IS_VERCEL,
  isRemoteStoreConfigured,
  hydrateDbFromRemote,
  flushDbToRemote,
  scheduleRemoteSync,
  acquireRemoteLock,
  getGiveawayDraft,
  resetGiveawayDraft,
  saveGiveawayDraft,
  clearGiveawayDraft,
  createGiveaway,
  updateGiveawayMessage,
  deleteGiveaway,
  getActiveGiveaways,
  getGiveaway,
  finishGiveawayAtomically,
  addGiveawayParticipant,
  getGiveawayParticipantCount,
  getGiveawayParticipants,
  getUserGiveaways,
  getNextGiveawayNum,
  setGiveawaySeq,
  getGiveawayLeaderboard,
  setGiveawayMirrorMessage,
  setGiveawayFinishMessageId,
  getFinishedPinnedGiveaways,
  getExpiredPinnedGiveaways,
  clearGiveawayFinishMessageId,
  createPengaduan,
  getPengaduan,
  listPengaduan,
  updatePengaduanStatus,
  savePengaduanReply,
  savePengaduanUserFeedback,
  resetAllPengaduan,
  setPengaduanOwnerMsgId,
  createDaget,
  getDaget,
  getDagetClaimCount,
  hasClaimedDaget,
  claimDagetAtomically,
  setDagetClaimMessage,
  markDagetClaimOpened,
  resetAllDaget,
  banDagetUser,
  unbanDagetUser,
  getActiveDagetBan,
  listActiveDagetBans,
  findDagetUserByInput,
  addGroupWarn,
  resetGroupWarns
} = require('./db');

const {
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
} = require('./menus');

const {
  STICKER_COMMANDS: NEW_STICKER_COMMANDS,
  handleStickerCommand
} = require('./stickers');

const {
  TOOLS_COMMANDS,
  handleToolCommand
} = require('./tools');

const {
  FUN_EXTRA_COMMANDS,
  handleFunExtraCommand
} = require('./fun');

const {
  parseMenfessFormat,
  handleMenfessStart,
  handleFormattedMenfessSubmit,
  handleMenfessReplyCallback,
  handleMenfessPendingReply,
  handleMfSend,
  handleMfBalas
} = require('./menfess');

const {
  captureQuizDiscussionForward,
  handleQuizCommand,
  handleQuizPostCommand,
  handleQuizCancelCommand,
  handleQuizDraftAnswerCallback,
  handleQuizDraftInput,
  handleQuizPollAnswer,
  handleQuizPlayCallback,
  checkAndFinalizeExpiredQuizzes
} = require('./quiz');

const {
  handleTapEmojiCommand,
  handleTapEmojiInlineQuery,
  handleTapEmojiChosenInline,
  handleTapEmojiCallback
} = require('./tapemoji');

const {
  handleLirikLaguCommand
} = require('./lyrics');

const {
  captureDaduDiscussionForward,
  handleDaduCommand,
  handleDaduCancelCommand,
  handleDaduDraftInput,
  handleDaduDurationCallback,
  handleDaduRoundsCallback,
  handleDaduJoinCallback,
  handleDaduDiceMessage,
  handleDaduAgainCallback,
  handleDaduEndCallback,
  checkAndFinalizeExpiredDaduGames,
  setDaduWebhookUrlResolver,
  verifyDaduTickSig,
  runDaduCronTick,
  triggerDaduCronNextHop,
  consumePendingDaduStarts
} = require('./dadu');

setDaduWebhookUrlResolver(() => (typeof liveWebhookUrl === 'string' && liveWebhookUrl) || getSetting('vercel_webhook_url', '') || (typeof resolveTargetWebhookUrl === 'function' ? resolveTargetWebhookUrl() : ''));

const {
  ALL_PLAYABLE_GAMES,
  getActiveGame,
  startGameSession,
  clearGameSession,
  evaluateGameInput,
  getTruthOrDare
} = require('./games');

const {
  DOWNLOAD_COMMANDS: NEW_DOWNLOAD_COMMANDS,
  handleDownloadCommand
} = require('./downloader');

const DEFAULT_WM = 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot';
const GROUP_REJECT_TEXT = 'halo kak maaf permintaan masukin bot ke grup di tolak, silahkan kirim permintaan masukin bot lagi';
const MENU_MAINTENANCE_TEXT = 'menu ini di tutup sementara oleh faiz karna lagi perbaikan';
const DOWNLOAD_STICKER_MAINTENANCE = true;
const QRIS_IMAGE_PATH = path.join(__dirname, '..', 'public', 'assets', 'aistudio', 'IMG_20260920_210457_246_ab87caf4.png');
const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = (process.env.BOT_TOKEN || '').trim();
const BOT_NUMERIC_ID = /^\d+$/.test((BOT_TOKEN.split(':')[0] || '').trim())
  ? Number(BOT_TOKEN.split(':')[0].trim())
  : null;
const START_TIME = Date.now();
const ALLOWED_WEBHOOK_UPDATES = ['message', 'callback_query', 'my_chat_member', 'chat_member', 'poll_answer', 'poll', 'inline_query', 'chosen_inline_result'];

let botOnline = false;
let botUsername = '@spideriz_bot';
let liveWebhookUrl = '';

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
  const baseName = user.name || [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || user.push_name || 'faiz';
  if (uid === OWNER_ID || user.is_owner === 1) {
    return `${baseName} 👑 [OWNER]`;
  }
  return baseName;
}

function plainTelegramName(user) {
  if (!user) return 'Pengguna';
  const tgFull = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  if (tgFull) return tgFull;
  if (user.name && String(user.name).trim()) {
    return String(user.name).replace(/\s*👑\s*\[OWNER\]\s*/gi, '').trim();
  }
  return user.username || user.push_name || 'Pengguna';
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

async function generateGeminiWithFallback(ai, params) {
  const models = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  let lastErr = null;
  for (let i = 0; i < models.length; i++) {
    try {
      return await ai.models.generateContent({ ...params, model: models[i] });
    } catch (err) {
      lastErr = err;
      const msg = String((err && err.message) || '');
      const status = err && (err.status || err.code);
      if (i < models.length - 1 && (status === 503 || status === 429 || /503|UNAVAILABLE|high demand|429|RESOURCE_EXHAUSTED/i.test(msg))) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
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

    const response = await generateGeminiWithFallback(ai, {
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
    if (!Buffer.isBuffer(webpBuf) || webpBuf.length < 20) return webpBuf;
    if (webpBuf.slice(0, 4).toString('ascii') !== 'RIFF' || webpBuf.slice(8, 12).toString('ascii') !== 'WEBP') {
      return webpBuf;
    }
    const exifTag = Buffer.from('EXIF', 'ascii');
    const pad = exifPayload.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
    const exifLenBuf = Buffer.alloc(4);
    exifLenBuf.writeUInt32LE(exifPayload.length, 0);
    const exifChunk = Buffer.concat([exifTag, exifLenBuf, exifPayload, pad]);

    const firstTag = webpBuf.slice(12, 16).toString('ascii');
    if (firstTag === 'VP8X') {
      const copy = Buffer.from(webpBuf);
      copy[20] = copy[20] | 0x08;
      const combined = Buffer.concat([copy, exifChunk]);
      combined.writeUInt32LE(combined.length - 8, 4);
      return combined;
    }

    let width = 512;
    let height = 512;
    let hasAlpha = false;
    if (firstTag === 'VP8L' && webpBuf.length >= 25 && webpBuf[20] === 0x2f) {
      const bits = webpBuf.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
      hasAlpha = Boolean((bits >> 28) & 1);
    } else if (firstTag === 'VP8 ' && webpBuf.length >= 30 && webpBuf[23] === 0x9d && webpBuf[24] === 0x01 && webpBuf[25] === 0x2a) {
      width = webpBuf.readUInt16LE(26) & 0x3fff;
      height = webpBuf.readUInt16LE(28) & 0x3fff;
    }

    const vp8x = Buffer.alloc(18);
    vp8x.write('VP8X', 0, 4, 'ascii');
    vp8x.writeUInt32LE(10, 4);
    vp8x[8] = 0x08 | (hasAlpha ? 0x10 : 0x00);
    const wm1 = Math.max(0, width - 1);
    const hm1 = Math.max(0, height - 1);
    vp8x[12] = wm1 & 0xff;
    vp8x[13] = (wm1 >> 8) & 0xff;
    vp8x[14] = (wm1 >> 16) & 0xff;
    vp8x[15] = hm1 & 0xff;
    vp8x[16] = (hm1 >> 8) & 0xff;
    vp8x[17] = (hm1 >> 16) & 0xff;

    const header = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'latin1');
    const bodyChunks = webpBuf.slice(12);
    const combined = Buffer.concat([header, vp8x, bodyChunks, exifChunk]);
    combined.writeUInt32LE(combined.length - 8, 4);
    return combined;
  } catch (_) {
    return webpBuf;
  }
}

// =========================================================================
// SETTING KOMPRESI UKURAN, STREAM UPLOAD, ANTRIAN & RETRY STIKER
// =========================================================================
const STICKER_MAX_DIMENSION = 512;     // Ukuran dimensi stiker (512x512 px)
const STICKER_MAX_BYTES = 256 * 1024;  // Maksimal ukuran file stiker 256 KB
const STICKER_QUEUE_DELAY_MS = 1000;   // Jeda 1 detik antar kirim stiker di antrian
const STICKER_SEND_TIMEOUT_MS = 10000; // Timeout 10 detik untuk sendSticker
const STICKER_SEND_RETRIES = 2;        // Retry otomatis 2x saat ECONNRESET / socket hang up
const STICKER_RETRY_DELAY_MS = 1000;   // Jeda 1 detik antar retry

const stickerQueueStorage = new AsyncLocalStorage();
let stickerQueueChain = Promise.resolve();
let lastStickerSentAt = 0;

function runInStickerQueue(taskFn) {
  if (stickerQueueStorage.getStore() === true) {
    return Promise.resolve().then(taskFn);
  }
  const run = stickerQueueChain.then(() =>
    stickerQueueStorage.run(true, () => Promise.resolve().then(taskFn))
  );
  stickerQueueChain = run.catch(() => {});
  return run;
}

function withStickerDeadline(taskFn, timeoutMs = 34000) {
  let timer = null;
  return Promise.race([
    Promise.resolve().then(taskFn),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error('Waktu pembuatan/kirim stiker habis (timeout)');
        err.code = 'ETIMEDOUT';
        err.isStickerApiTimeout = true;
        reject(err);
      }, timeoutMs);
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function applyStickerWatermark(webpBuffer, packName = DEFAULT_WM, authorName = 'faiz @istamina') {
  try {
    const exifData = buildStickerExif(packName, authorName);
    let combined = injectWebpExifChunk(webpBuffer, exifData);
    if (combined.length > STICKER_MAX_BYTES) {
      const headroom = Math.max(32 * 1024, STICKER_MAX_BYTES - exifData.length - 1024);
      const recompressed = await normalizeStickerWebp512(webpBuffer, { lossless: false, maxBytes: headroom });
      combined = injectWebpExifChunk(recompressed, exifData);
    }
    return combined;
  } catch (_) {
    return webpBuffer;
  }
}

function serializeErrorBodySnippet(data, maxLen = 180) {
  if (data == null) return '';
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8', 0, Math.min(data.length, maxLen)).replace(/\s+/g, ' ').trim();
  }
  if (typeof data === 'object') {
    try {
      return JSON.stringify(data).slice(0, maxLen);
    } catch (_) {
      return String(data).slice(0, maxLen);
    }
  }
  return String(data).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function isStickerTimeoutError(err) {
  if (!err) return false;
  if (err.isStickerApiTimeout) return true;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT' || msg.includes('timeout') || msg.includes('aborted');
}

function isTelegramDisconnectError(err) {
  if (!err) return false;
  const code = String(err.code || err.errno || '').toUpperCase();
  const msg = String(err.message || err.description || '').toLowerCase();
  return (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ECONNABORTED' ||
    code === 'ETIMEDOUT' ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('connection reset') ||
    msg.includes('sticker_send_timeout') ||
    msg.includes('network timeout')
  );
}

function formatDetailedError(err) {
  if (!err) return 'Unknown error';
  const status = err.httpStatus || err.response?.status || '';
  const code = err.code || '';
  const body = err.bodySnippet || serializeErrorBodySnippet(err.response?.data, 140);
  const msg = String(err.message || 'Unknown error').trim();
  const prefix = [status ? `HTTP ${status}` : '', code && !msg.includes(code) ? code : ''].filter(Boolean).join(' / ');
  const detail = prefix ? `[${prefix}] ${msg}` : msg;
  if (body && !detail.includes(body.slice(0, 30)) && !body.startsWith('<html')) {
    return `${detail} (${body})`.slice(0, 260);
  }
  return detail.slice(0, 260);
}

async function normalizeStickerWebp512(inputBuffer, { lossless = false, maxBytes = STICKER_MAX_BYTES } = {}) {
  const resizePipeline = () =>
    sharp(inputBuffer)
      .rotate()
      .resize(STICKER_MAX_DIMENSION, STICKER_MAX_DIMENSION, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
        kernel: 'lanczos3'
      });

  let out = await resizePipeline()
    .webp(lossless ? { lossless: true } : { quality: 90, effort: 5 })
    .toBuffer();

  for (const q of [82, 72, 62, 52, 42, 32, 24, 16, 10]) {
    if (out.length <= maxBytes) break;
    out = await resizePipeline().webp({ quality: q, effort: 6 }).toBuffer();
  }
  return out;
}

function uploadStickerNativeHttps(token, chatId, filePath, safeName, fileSize, replyParamsJson, timeoutMs) {
  return new Promise((resolve, reject) => {
    const boundary = `----SpiderizSticker${crypto.randomBytes(8).toString('hex')}`;
    const mimeType = safeName.endsWith('.webm') ? 'video/webm' : 'image/webp';
    const fields = [`--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${String(chatId)}\r\n`];
    if (replyParamsJson) {
      fields.push(`--${boundary}\r\nContent-Disposition: form-data; name="reply_parameters"\r\n\r\n${replyParamsJson}\r\n`);
    }
    fields.push(`--${boundary}\r\nContent-Disposition: form-data; name="sticker"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`);
    const headBuf = Buffer.from(fields.join(''), 'utf8');
    const tailBuf = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const totalLength = headBuf.length + fileSize + tailBuf.length;

    let settled = false;
    let stream = null;
    let timer = null;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (stream && !stream.destroyed) {
        try { stream.destroy(); } catch (_) {}
      }
      if (err) reject(err);
      else resolve(val);
    };

    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${token}/sendSticker`,
        method: 'POST',
        agent: false,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(totalLength),
          Connection: 'close'
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch (_) {}
          if (res.statusCode >= 200 && res.statusCode < 300 && parsed && parsed.ok) {
            return finish(null, parsed.result);
          }
          const desc = (parsed && parsed.description) || raw.slice(0, 180) || `HTTP ${res.statusCode}`;
          const apiErr = new Error(desc);
          apiErr.httpStatus = res.statusCode;
          apiErr.description = desc;
          apiErr.response = {
            error_code: (parsed && parsed.error_code) || res.statusCode,
            description: desc,
            parameters: parsed && parsed.parameters ? parsed.parameters : undefined
          };
          finish(apiErr);
        });
      }
    );

    timer = setTimeout(() => {
      const toErr = new Error(`STICKER_SEND_TIMEOUT: upload sendSticker melebihi ${timeoutMs}ms`);
      toErr.code = 'ETIMEDOUT';
      try { req.destroy(toErr); } catch (_) {}
      finish(toErr);
    }, timeoutMs);

    req.on('error', (err) => finish(err));

    try {
      req.write(headBuf);
      stream = fs.createReadStream(filePath, { highWaterMark: 32 * 1024, autoClose: true });
      stream.on('error', (sErr) => {
        try { req.destroy(sErr); } catch (_) {}
        finish(sErr);
      });
      stream.on('end', () => {
        if (!settled && !req.destroyed) {
          req.end(tailBuf);
        }
      });
      stream.pipe(req, { end: false });
    } catch (writeErr) {
      finish(writeErr);
    }
  });
}

async function sendStickerBufferViaStream(ctx, buf, targetFilename) {
  const tmpDir = ensureTempDir('sp_send_');
  const safeName = path.basename(String(targetFilename || 'sticker.webp')).replace(/[^a-zA-Z0-9._-]/g, '_') || 'sticker.webp';
  const tmpFile = path.join(tmpDir, safeName);
  fs.writeFileSync(tmpFile, buf);
  const fileSize = fs.statSync(tmpFile).size;

  const canUseNativeHttps = Boolean(
    BOT_TOKEN &&
    ctx &&
    ctx.chat &&
    ctx.chat.id &&
    ctx.telegram &&
    ctx.telegram.callApi === Telegram.prototype.callApi
  );
  const replyMsgId = isGroupChat(ctx) && ctx.message && ctx.message.message_id ? ctx.message.message_id : null;
  let replyParamsJson = replyMsgId
    ? JSON.stringify({ message_id: replyMsgId, allow_sending_without_reply: true })
    : '';

  try {
    let lastErr = null;
    const maxAttempts = 1 + STICKER_SEND_RETRIES; // 1 awal + 2x retry = maks 3 percobaan
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const elapsedSinceLast = Date.now() - lastStickerSentAt;
      if (lastStickerSentAt > 0 && elapsedSinceLast < STICKER_QUEUE_DELAY_MS) {
        await new Promise((resolve) => setTimeout(resolve, STICKER_QUEUE_DELAY_MS - elapsedSinceLast));
      }

      try {
        let result;
        if (canUseNativeHttps) {
          try {
            result = await uploadStickerNativeHttps(BOT_TOKEN, ctx.chat.id, tmpFile, safeName, fileSize, replyParamsJson, STICKER_SEND_TIMEOUT_MS);
          } catch (firstErr) {
            const firstMsg = String((firstErr && (firstErr.description || firstErr.message)) || '');
            const firstCode = firstErr && (firstErr.httpStatus || firstErr.response?.error_code);
            if (replyParamsJson && firstCode === 400 && /message to (?:be )?repl(?:y|ied) not found|REPLY_MESSAGE_ID_INVALID|replied message not found|reply_parameters/i.test(firstMsg)) {
              replyParamsJson = '';
              result = await uploadStickerNativeHttps(BOT_TOKEN, ctx.chat.id, tmpFile, safeName, fileSize, '', STICKER_SEND_TIMEOUT_MS);
            } else if (firstCode === 429 || /Too Many Requests|retry after/i.test(firstMsg)) {
              const retrySec = Number(firstErr?.response?.parameters?.retry_after || 2);
              const waitMs = Math.min(Math.max(1, retrySec) * 1000 + 250, 6000);
              await new Promise((r) => setTimeout(r, waitMs));
              result = await uploadStickerNativeHttps(BOT_TOKEN, ctx.chat.id, tmpFile, safeName, fileSize, replyParamsJson, STICKER_SEND_TIMEOUT_MS);
            } else {
              throw firstErr;
            }
          }
        } else {
          const stream = fs.createReadStream(tmpFile, { autoClose: true });
          stream.on('error', () => {});
          let timer = null;
          const closeStreamSafe = () =>
            new Promise((resolve) => {
              if (stream.destroyed || stream.closed) return resolve();
              stream.once('close', () => resolve());
              try { stream.destroy(); } catch (_) { resolve(); }
              setTimeout(resolve, 60);
            });
          try {
            result = await Promise.race([
              ctx.replyWithSticker({ source: stream, filename: safeName }),
              new Promise((_, reject) => {
                timer = setTimeout(() => {
                  const toErr = new Error(`STICKER_SEND_TIMEOUT: upload sendSticker melebihi ${STICKER_SEND_TIMEOUT_MS}ms`);
                  toErr.code = 'ETIMEDOUT';
                  try { stream.destroy(toErr); } catch (_) {}
                  reject(toErr);
                }, STICKER_SEND_TIMEOUT_MS);
              })
            ]);
          } finally {
            clearTimeout(timer);
            await closeStreamSafe();
          }
        }
        lastStickerSentAt = Date.now();
        return result;
      } catch (err) {
        lastStickerSentAt = Date.now();
        lastErr = err;
        console.error(
          `[${formatWib()}] sendSticker attempt ${attempt}/${maxAttempts} failed (${safeName}):`,
          formatDetailedError(err)
        );

        if (isTelegramDisconnectError(err) && attempt < maxAttempts) {
          console.log(
            `[${formatWib()}] Koneksi Telegram terputus (${err.code || err.message}), retry ${attempt}/${STICKER_SEND_RETRIES} dalam ${STICKER_RETRY_DELAY_MS}ms...`
          );
          await new Promise((resolve) => setTimeout(resolve, STICKER_RETRY_DELAY_MS));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function sendStickerSafe(ctx, buffer, filename, fallbackFn = null) {
  let payloadBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const isWebp = String(filename || '').toLowerCase().endsWith('.webp');
  if (isWebp) {
    try {
      const meta = await sharp(payloadBuf).metadata();
      if (meta.width !== STICKER_MAX_DIMENSION || meta.height !== STICKER_MAX_DIMENSION || payloadBuf.length > STICKER_MAX_BYTES) {
        const compressed = await normalizeStickerWebp512(payloadBuf, { lossless: false, maxBytes: STICKER_MAX_BYTES });
        const wmPack = (ctx && ctx.state && ctx.state.dbUser && ctx.state.dbUser.wm_pack) || DEFAULT_WM;
        const wmAuthor = (ctx && ctx.state && ctx.state.dbUser && ctx.state.dbUser.wm_author) || 'faiz @istamina';
        payloadBuf = await applyStickerWatermark(compressed, wmPack, wmAuthor);
      }
    } catch (_) {
      if (payloadBuf.length > STICKER_MAX_BYTES) {
        payloadBuf = await normalizeStickerWebp512(payloadBuf, { lossless: false, maxBytes: STICKER_MAX_BYTES });
      }
    }
  }

  return runInStickerQueue(async () => {
    const fileSizeKb = (payloadBuf.length / 1024).toFixed(2);
    console.log('Ukuran stiker:', `${fileSizeKb} KB`);

    try {
      return await sendStickerBufferViaStream(ctx, payloadBuf, filename);
    } catch (err) {
      if (isTelegramDisconnectError(err)) {
        const netErr = new Error('Gagal mengirim stiker, jaringan ke Telegram putus, coba lagi');
        netErr.isTelegramNetworkError = true;
        netErr.cause = err;
        throw netErr;
      }
      if (typeof fallbackFn === 'function') {
        try {
          const fb = await fallbackFn();
          if (fb && fb.buffer) {
            let fbBuf = Buffer.isBuffer(fb.buffer) ? fb.buffer : Buffer.from(fb.buffer);
            const fbName = fb.filename || 'sticker.webp';
            if (String(fbName).toLowerCase().endsWith('.webp')) {
              const meta = await sharp(fbBuf).metadata().catch(() => ({}));
              if (meta.width !== STICKER_MAX_DIMENSION || meta.height !== STICKER_MAX_DIMENSION || fbBuf.length > STICKER_MAX_BYTES) {
                fbBuf = await normalizeStickerWebp512(fbBuf, { lossless: false, maxBytes: STICKER_MAX_BYTES });
              }
            }
            console.log('Ukuran stiker:', `${(fbBuf.length / 1024).toFixed(2)} KB`);
            return await sendStickerBufferViaStream(ctx, fbBuf, fbName);
          }
        } catch (fbErr) {
          console.error(`[${formatWib()}] sendSticker fallback failed:`, formatDetailedError(fbErr));
          if (isTelegramDisconnectError(fbErr)) {
            const netErr = new Error('Gagal mengirim stiker, jaringan ke Telegram putus, coba lagi');
            netErr.isTelegramNetworkError = true;
            netErr.cause = fbErr;
            throw netErr;
          }
        }
      }
      if (isWebp) {
        const plainWebp = await normalizeStickerWebp512(payloadBuf, { lossless: false, maxBytes: STICKER_MAX_BYTES });
        console.log('Ukuran stiker:', `${(plainWebp.length / 1024).toFixed(2)} KB`);
        try {
          return await sendStickerBufferViaStream(ctx, plainWebp, 'sticker.webp');
        } catch (plainErr) {
          if (isTelegramDisconnectError(plainErr)) {
            const netErr = new Error('Gagal mengirim stiker, jaringan ke Telegram putus, coba lagi');
            netErr.isTelegramNetworkError = true;
            netErr.cause = plainErr;
            throw netErr;
          }
          throw plainErr;
        }
      }
      throw err;
    }
  });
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

// WhatsApp-style .brat sticker (crisp black text on pure white square, zero blur)
function buildBratLayout(text) {
  const clean = String(text || '').trim().toLowerCase();
  const charLen = clean.length;
  const maxChars = charLen <= 12 ? 9 : (charLen <= 28 ? 11 : (charLen <= 56 ? 14 : 17));
  const lines = wrapTextLines(clean, maxChars, 8);
  const maxLineLen = Math.max(...lines.map(l => l.length), 1);

  let fontSize = Math.floor(
    Math.min(436 / Math.max(maxLineLen * 0.56, 1), 420 / Math.max(lines.length * 1.18, 1))
  );
  fontSize = Math.max(40, Math.min(126, fontSize));
  const lineHeight = Math.round(fontSize * 1.14);
  const startY = 34 + fontSize * 0.86;
  return { lines, fontSize, lineHeight, startY };
}

function buildBratSvg(text, layoutOverride = null, linesOverride = null) {
  const layout = layoutOverride || buildBratLayout(text);
  const lines = linesOverride || layout.lines;

  const linePaths = lines
    .map((line, i) =>
      renderSvgTextPaths({
        text: line,
        x: 34,
        y: layout.startY + i * layout.lineHeight,
        fontSize: layout.fontSize,
        fill: '#000000',
        bold: false,
        anchor: 'start',
        baseline: 'alphabetic',
        letterSpacing: -0.6
      })
    )
    .join('');

  return `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <rect width="512" height="512" fill="#ffffff"/>
    ${linePaths}
  </svg>`;
}

// Hardcoded public no-key sticker APIs (tidak memakai Env Var / API Key)
const BRAT_PUBLIC_APIS = [
  'https://api.siputzx.my.id/api/m/brat',
  'https://api.ryzumi.vip/api/image/brat'
];
const BRATVID_PUBLIC_APIS = [
  'https://api.siputzx.my.id/api/m/brat',
  'https://api.ryzumi.vip/api/image/brat/animate'
];
const QC_PUBLIC_APIS = [
  'https://bot.lyo.su/quote/generate',
  'https://quote.btch.bz/generate',
  'https://quotly.netorare.codes/generate'
];
const TTP_PUBLIC_APIS = [
  'https://api.siputzx.my.id/api/m/ttp',
  'https://api.ryzumi.vip/api/image/ttp'
];
const ATTP_PUBLIC_APIS = [
  'https://api.siputzx.my.id/api/m/attp',
  'https://api.ryzumi.vip/api/image/attp'
];

async function fetchBratFromApi(text, isAnimated = false) {
  const endpoints = isAnimated ? BRATVID_PUBLIC_APIS : BRAT_PUBLIC_APIS;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'image/*,*/*;q=0.8'
  };
  const controllers = endpoints.map(() => new AbortController());
  const abortAll = (skipIdx = -1) => {
    controllers.forEach((c, idx) => {
      if (idx !== skipIdx && !c.signal.aborted) {
        try { c.abort(); } catch (_) {}
      }
    });
  };
  try {
    return await Promise.any(
      endpoints.map(async (endpoint, idx) => {
        const params = isAnimated && endpoint.includes('siputzx') ? { text, isAnimated: 'true' } : { text };
        const res = await axios.get(endpoint, {
          params,
          responseType: 'arraybuffer',
          timeout: 3500,
          signal: controllers[idx].signal,
          headers
        });
        const ct = String(res.headers?.['content-type'] || '').toLowerCase();
        const buf = Buffer.from(res.data || '');
        if (ct.includes('application/json') || ct.includes('text/') || buf.length < 256) {
          const snippet = serializeErrorBodySnippet(buf, 200);
          const e = new Error(`Brat API (${endpoint}) returned invalid payload (${ct || 'unknown'}): ${snippet || 'empty body'}`);
          e.httpStatus = res.status;
          e.bodySnippet = snippet;
          throw e;
        }
        abortAll(idx);
        return { buffer: buf, contentType: ct };
      })
    );
  } catch (aggErr) {
    abortAll(-1);
    const firstErr = (aggErr && Array.isArray(aggErr.errors) && aggErr.errors[0]) || aggErr;
    if (firstErr && isStickerTimeoutError(firstErr)) firstErr.isStickerApiTimeout = true;
    throw firstErr || new Error('Semua API publik brat gagal merespons');
  }
}

async function fetchQcFromApi(text, senderName, colorKey, _user, _avatarPngBuffer = null) {
  const palette = QC_COLORS[colorKey] || { bg: '#1f2c34', text: '#f8fafc' };
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  };
  const body = {
    type: 'quote',
    format: 'png',
    backgroundColor: palette.bg,
    width: 512,
    height: 512,
    scale: 2,
    messages: [{
      entities: [],
      avatar: true,
      from: { id: 1, name: String(senderName || 'User'), photo: {} },
      text: String(text || ''),
      replyMessage: {}
    }]
  };

  const controllers = QC_PUBLIC_APIS.map(() => new AbortController());
  const abortAll = (skipIdx = -1) => {
    controllers.forEach((c, idx) => {
      if (idx !== skipIdx && !c.signal.aborted) {
        try { c.abort(); } catch (_) {}
      }
    });
  };
  try {
    return await Promise.any(
      QC_PUBLIC_APIS.map(async (endpoint, idx) => {
        const res = await axios.post(endpoint, body, { headers, timeout: 3500, signal: controllers[idx].signal });
        const b64 = res.data?.result?.image || res.data?.image || res.data?.data?.image;
        if (b64 && typeof b64 === 'string') {
          abortAll(idx);
          return Buffer.from(b64.replace(/^data:image\/\w+;base64,/, ''), 'base64');
        }
        const e = new Error(`QC API (${endpoint}) returned no image: ${serializeErrorBodySnippet(res.data, 180)}`);
        e.httpStatus = res.status;
        throw e;
      })
    );
  } catch (aggErr) {
    abortAll(-1);
    const firstErr = (aggErr && Array.isArray(aggErr.errors) && aggErr.errors[0]) || aggErr;
    if (firstErr && isStickerTimeoutError(firstErr)) firstErr.isStickerApiTimeout = true;
    throw firstErr || new Error('Semua API publik qc gagal merespons');
  }
}

async function fetchTtpFromApi(text, isAnimated = false) {
  const endpoints = isAnimated ? ATTP_PUBLIC_APIS : TTP_PUBLIC_APIS;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'image/*,*/*;q=0.8'
  };
  const controllers = endpoints.map(() => new AbortController());
  const abortAll = (skipIdx = -1) => {
    controllers.forEach((c, idx) => {
      if (idx !== skipIdx && !c.signal.aborted) {
        try { c.abort(); } catch (_) {}
      }
    });
  };
  try {
    return await Promise.any(
      endpoints.map(async (endpoint, idx) => {
        const res = await axios.get(endpoint, {
          params: { text },
          responseType: 'arraybuffer',
          timeout: 3200,
          signal: controllers[idx].signal,
          headers
        });
        const ct = String(res.headers?.['content-type'] || '').toLowerCase();
        const buf = Buffer.from(res.data || '');
        if (ct.includes('application/json') || ct.includes('text/') || buf.length < 256) {
          const e = new Error(`TTP API (${endpoint}) returned invalid payload (${ct || 'unknown'})`);
          e.httpStatus = res.status;
          throw e;
        }
        abortAll(idx);
        return { buffer: buf, contentType: ct };
      })
    );
  } catch (aggErr) {
    abortAll(-1);
    const firstErr = (aggErr && Array.isArray(aggErr.errors) && aggErr.errors[0]) || aggErr;
    throw firstErr || new Error('API publik ttp/attp tidak tersedia');
  }
}

async function createBratSticker(text, user) {
  const svg = buildBratSvg(text);
  const rawWebp = await normalizeStickerWebp512(Buffer.from(svg), { lossless: true });
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

async function encodeFramesToWebmSticker(frameEntries, transparent = false) {
  const tmpDir = ensureTempDir('sp_stk_');
  const outPath = path.join(tmpDir, 'out.webm');
  const concatPath = path.join(tmpDir, 'frames.txt');
  try {
    const concatLines = ['ffconcat version 1.0'];
    frameEntries.forEach((entry, idx) => {
      const buf = Buffer.isBuffer(entry) ? entry : entry.buffer;
      const dur = Buffer.isBuffer(entry) ? 0.25 : Number(entry.duration || 0.45);
      const fname = `frame_${String(idx).padStart(3, '0')}.png`;
      fs.writeFileSync(path.join(tmpDir, fname), buf);
      concatLines.push(`file '${fname}'`);
      concatLines.push(`duration ${dur.toFixed(3)}`);
    });
    if (frameEntries.length > 0) {
      const lastName = `frame_${String(frameEntries.length - 1).padStart(3, '0')}.png`;
      concatLines.push(`file '${lastName}'`);
    }
    fs.writeFileSync(concatPath, concatLines.join('\n'));

    const buildArgs = (bitrate, crf) => {
      const args = [
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatPath,
        '-c:v', 'libvpx-vp9',
        '-pix_fmt', transparent ? 'yuva420p' : 'yuv420p',
        '-vf', 'scale=512:512,fps=15',
        '-b:v', bitrate,
        '-crf', crf,
        '-deadline', 'realtime',
        '-cpu-used', '8',
        '-an',
        '-t', '2.9'
      ];
      if (transparent) args.push('-auto-alt-ref', '0');
      args.push(outPath);
      return args;
    };

    await new Promise((resolve, reject) => {
      execFile(FFMPEG_BIN, buildArgs('165k', '32'), { timeout: 18000 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    let webmBuf = fs.readFileSync(outPath);
    if (webmBuf && webmBuf.length > 0 && webmBuf.length <= Math.min(255 * 1024, STICKER_MAX_BYTES)) {
      return webmBuf;
    }
    await new Promise((resolve, reject) => {
      execFile(FFMPEG_BIN, buildArgs('95k', '39'), { timeout: 18000 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    webmBuf = fs.readFileSync(outPath);
    if (webmBuf.length > STICKER_MAX_BYTES) {
      await new Promise((resolve, reject) => {
        execFile(FFMPEG_BIN, buildArgs('65k', '44'), { timeout: 18000 }, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      webmBuf = fs.readFileSync(outPath);
    }
    return webmBuf;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function convertVideoBufferToWebmSticker(rawBuffer, transparent = true, extHint = 'mp4') {
  const tmpDir = ensureTempDir('sp_vidstk_');
  const safeExt = String(extHint || 'mp4').replace(/[^a-z0-9]/gi, '') || 'mp4';
  const inPath = path.join(tmpDir, `input.${safeExt}`);
  const outPath = path.join(tmpDir, 'out.webm');
  try {
    fs.writeFileSync(inPath, rawBuffer);
    const vf = transparent
      ? 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=15,format=yuva420p'
      : 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white,fps=15,format=yuv420p';
    const runPass = (bitrate, crf) => new Promise((resolve, reject) => {
      const args = [
        '-y', '-i', inPath, '-t', '2.9',
        '-vf', vf,
        '-c:v', 'libvpx-vp9', '-b:v', bitrate, '-crf', crf,
        '-deadline', 'realtime', '-cpu-used', '8', '-an'
      ];
      if (transparent) args.push('-auto-alt-ref', '0');
      args.push(outPath);
      execFile(FFMPEG_BIN, args, { timeout: 20000 }, (err) => (err ? reject(err) : resolve()));
    });
    await runPass('185k', '29');
    let outBuf = fs.readFileSync(outPath);
    if (outBuf.length > Math.min(255 * 1024, STICKER_MAX_BYTES)) {
      await runPass('98k', '38');
      outBuf = fs.readFileSync(outPath);
    }
    if (outBuf.length > STICKER_MAX_BYTES) {
      await runPass('65k', '44');
      outBuf = fs.readFileSync(outPath);
    }
    return outBuf;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

// WhatsApp-style .bratvid animated WebM video sticker (word-by-word reveal, crisp black text on pure white)
async function createBratVidSticker(text, user) {
  const clean = String(text || '').trim().toLowerCase();
  const words = clean.split(/\s+/).filter(Boolean);
  const steps = [];

  if (words.length > 1) {
    const capped = words.slice(0, 12);
    for (let k = 1; k <= capped.length; k++) {
      steps.push(capped.slice(0, k).join(' '));
    }
  } else {
    const single = words[0] || 'brat';
    const maxStep = Math.min(single.length, 8);
    if (single.length <= 2) {
      steps.push(single[0], single);
    } else {
      let prev = '';
      for (let i = 1; i <= maxStep; i++) {
        const idx = Math.ceil((i / maxStep) * single.length);
        const slice = single.slice(0, idx);
        if (slice !== prev) {
          steps.push(slice);
          prev = slice;
        }
      }
    }
  }

  // Reserve ~1.0s on final full phrase, distribute remaining ~1.8s evenly across reveal steps
  const n = steps.length;
  const stepDur = n > 1 ? Math.max(0.22, Math.min(0.65, 1.8 / (n - 1))) : 1.0;

  try {
    const frameEntries = [];
    for (let i = 0; i < n; i++) {
      const partialText = steps[i];
      const svg = buildBratSvg(partialText);
      const png = await sharp(Buffer.from(svg)).png().toBuffer();
      frameEntries.push({
        buffer: png,
        duration: i === n - 1 ? 1.05 : stepDur
      });
    }
    const webmBuf = await encodeFramesToWebmSticker(frameEntries, false);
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
        const linePaths = lines
          .map((line, idx) =>
            renderSvgTextPaths({
              text: line,
              x: 256,
              y: startY + idx * lineHeight,
              fontSize,
              fill: color,
              bold: true,
              anchor: 'middle',
              baseline: 'middle',
              stroke: '#000000',
              strokeWidth: 10
            })
          )
          .join('');
        const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${linePaths}</svg>`;
        colorPngs.push(await sharp(Buffer.from(svg)).png().toBuffer());
      }
      const frames = [...colorPngs, ...colorPngs].map(buf => ({ buffer: buf, duration: 0.17 }));
      const webmBuf = await encodeFramesToWebmSticker(frames, true);
      return { buffer: webmBuf, filename: 'attp.webm' };
    } catch (err) {
      console.error(`[${formatWib()}] createTtpSticker animated fallback:`, err.message);
    }
  }

  const linePaths = lines
    .map((line, idx) =>
      renderSvgTextPaths({
        text: line,
        x: 256,
        y: startY + idx * lineHeight,
        fontSize,
        fill: '#ffffff',
        bold: true,
        anchor: 'middle',
        baseline: 'middle',
        stroke: '#000000',
        strokeWidth: 10
      })
    )
    .join('');
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${linePaths}</svg>`;
  const rawWebp = await normalizeStickerWebp512(Buffer.from(svg));
  const wmWebp = await applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
  return { buffer: wmWebp, filename: 'ttp.webp' };
}

// Compact WhatsApp-style .qc bubble with bilingual (EN/ID) color selector
const QC_COLORS = {
  biru: { bg: '#1d4ed8', name: '#bfdbfe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  blue: { bg: '#1d4ed8', name: '#bfdbfe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  birumuda: { bg: '#0284c7', name: '#e0f2fe', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  lightblue: { bg: '#0284c7', name: '#e0f2fe', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  sky: { bg: '#0284c7', name: '#e0f2fe', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  langit: { bg: '#0284c7', name: '#e0f2fe', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  birutua: { bg: '#1e3a8a', name: '#bfdbfe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  darkblue: { bg: '#1e3a8a', name: '#bfdbfe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  navy: { bg: '#1e3a8a', name: '#bfdbfe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  merah: { bg: '#dc2626', name: '#fecaca', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  red: { bg: '#dc2626', name: '#fecaca', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  merahtua: { bg: '#991b1b', name: '#fecaca', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  darkred: { bg: '#991b1b', name: '#fecaca', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  maroon: { bg: '#991b1b', name: '#fecaca', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  hijau: { bg: '#15803d', name: '#bbf7d0', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  ijo: { bg: '#15803d', name: '#bbf7d0', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  green: { bg: '#15803d', name: '#bbf7d0', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  hijaumuda: { bg: '#16a34a', name: '#dcfce7', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  ijomuda: { bg: '#16a34a', name: '#dcfce7', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  lightgreen: { bg: '#16a34a', name: '#dcfce7', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  mint: { bg: '#10b981', name: '#d1fae5', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  hijautua: { bg: '#14532d', name: '#bbf7d0', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  darkgreen: { bg: '#14532d', name: '#bbf7d0', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  kuning: { bg: '#facc15', name: '#713f12', text: '#111827', time: 'rgba(17,24,39,0.65)' },
  yellow: { bg: '#facc15', name: '#713f12', text: '#111827', time: 'rgba(17,24,39,0.65)' },
  emas: { bg: '#eab308', name: '#422006', text: '#111827', time: 'rgba(17,24,39,0.65)' },
  gold: { bg: '#eab308', name: '#422006', text: '#111827', time: 'rgba(17,24,39,0.65)' },
  pink: { bg: '#db2777', name: '#fbcfe8', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  merahmuda: { bg: '#db2777', name: '#fbcfe8', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  rose: { bg: '#e11d48', name: '#ffe4e6', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  ungu: { bg: '#7c3aed', name: '#ddd6fe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  purple: { bg: '#7c3aed', name: '#ddd6fe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  violet: { bg: '#7c3aed', name: '#ddd6fe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  lavender: { bg: '#8b5cf6', name: '#ede9fe', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  oren: { bg: '#ea580c', name: '#fed7aa', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  oranye: { bg: '#ea580c', name: '#fed7aa', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  jingga: { bg: '#ea580c', name: '#fed7aa', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  orange: { bg: '#ea580c', name: '#fed7aa', text: '#ffffff', time: 'rgba(255,255,255,0.72)' },
  dark: { bg: '#18181b', name: '#38bdf8', text: '#f4f4f5', time: 'rgba(244,244,245,0.65)' },
  gelap: { bg: '#18181b', name: '#38bdf8', text: '#f4f4f5', time: 'rgba(244,244,245,0.65)' },
  hitam: { bg: '#18181b', name: '#38bdf8', text: '#f4f4f5', time: 'rgba(244,244,245,0.65)' },
  black: { bg: '#18181b', name: '#38bdf8', text: '#f4f4f5', time: 'rgba(244,244,245,0.65)' },
  putih: { bg: '#ffffff', name: '#0284c7', text: '#111827', time: 'rgba(17,24,39,0.55)' },
  white: { bg: '#ffffff', name: '#0284c7', text: '#111827', time: 'rgba(17,24,39,0.55)' },
  abu: { bg: '#374151', name: '#93c5fd', text: '#f9fafb', time: 'rgba(249,250,251,0.65)' },
  abuabu: { bg: '#374151', name: '#93c5fd', text: '#f9fafb', time: 'rgba(249,250,251,0.65)' },
  gray: { bg: '#374151', name: '#93c5fd', text: '#f9fafb', time: 'rgba(249,250,251,0.65)' },
  grey: { bg: '#374151', name: '#93c5fd', text: '#f9fafb', time: 'rgba(249,250,251,0.65)' },
  coklat: { bg: '#78350f', name: '#fde68a', text: '#ffffff', time: 'rgba(255,255,255,0.7)' },
  cokelat: { bg: '#78350f', name: '#fde68a', text: '#ffffff', time: 'rgba(255,255,255,0.7)' },
  brown: { bg: '#78350f', name: '#fde68a', text: '#ffffff', time: 'rgba(255,255,255,0.7)' },
  tosca: { bg: '#0d9488', name: '#ccfbf1', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  toska: { bg: '#0d9488', name: '#ccfbf1', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  teal: { bg: '#0d9488', name: '#ccfbf1', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  aqua: { bg: '#0891b2', name: '#cffafe', text: '#ffffff', time: 'rgba(255,255,255,0.75)' },
  cyan: { bg: '#0891b2', name: '#cffafe', text: '#ffffff', time: 'rgba(255,255,255,0.75)' }
};

function parseQcArgs(rawArgs, repliedText = '') {
  let clean = String(rawArgs || '').trim();
  if (clean.startsWith('1 ')) {
    clean = clean.slice(2).trim();
  } else if (clean === '1') {
    clean = '';
  }

  let colorKey = null;

  // 1. Check leading parenthesized color: "(dark) halo" or "(biru)"
  const leadParenMatch = clean.match(/^\(([a-zA-Z\s-]+)\)(?:\s+([\s\S]+))?$/);
  if (leadParenMatch) {
    const candidate = leadParenMatch[1].replace(/[\s-]+/g, '').toLowerCase();
    if (QC_COLORS[candidate]) {
      colorKey = candidate;
      clean = (leadParenMatch[2] || '').trim();
    }
  }

  // 2. Check leading 2-word or 1-word color: ".qc biru muda halo" or ".qc dark halo" or ".qc putih"
  if (!colorKey && clean) {
    const tokens = clean.split(/\s+/);
    if (tokens.length >= 2) {
      const twoWord = (tokens[0] + tokens[1]).replace(/[^a-zA-Z]/g, '').toLowerCase();
      if (QC_COLORS[twoWord]) {
        colorKey = twoWord;
        clean = tokens.slice(2).join(' ').trim();
      }
    }
    if (!colorKey) {
      const firstToken = tokens[0].replace(/[()]/g, '').toLowerCase();
      if (QC_COLORS[firstToken]) {
        colorKey = firstToken;
        clean = tokens.slice(1).join(' ').trim();
      }
    }
  }

  // 3. Backward-compatible fallback: trailing parenthesized color like "halo (biru)"
  if (!colorKey && clean) {
    const trailParen = clean.match(/\(([a-zA-Z\s-]+)\)\s*$/);
    if (trailParen) {
      const candidate = trailParen[1].replace(/[\s-]+/g, '').toLowerCase();
      if (QC_COLORS[candidate]) {
        colorKey = candidate;
        clean = clean.slice(0, trailParen.index).trim();
      }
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

const avatarPngCache = new Map();

async function fetchTelegramAvatarPng(ctx, userId, sizePx = 160) {
  if (!userId) return null;
  const cacheKey = `${userId}:${sizePx}`;
  const cached = avatarPngCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.buffer;
  }
  const fetchTask = (async () => {
    try {
      let fileId = null;
      try {
        const photos = await ctx.telegram.getUserProfilePhotos(Number(userId), 0, 1);
        if (photos && photos.total_count > 0 && photos.photos[0] && photos.photos[0].length > 0) {
          const list = photos.photos[0];
          fileId = list[list.length - 1].file_id;
        }
      } catch (_) {}

      if (!fileId) {
        try {
          const chatInfo = await ctx.telegram.getChat(Number(userId));
          if (chatInfo && chatInfo.photo) {
            fileId = chatInfo.photo.big_file_id || chatInfo.photo.small_file_id || null;
          }
        } catch (_) {}
      }

      if (!fileId) {
        avatarPngCache.set(cacheKey, { buffer: null, expiresAt: Date.now() + 30000 });
        return null;
      }
      const link = await ctx.telegram.getFileLink(fileId);
      const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 1800 });
      const circleMask = Buffer.from(
        `<svg width="${sizePx}" height="${sizePx}" xmlns="http://www.w3.org/2000/svg"><circle cx="${sizePx / 2}" cy="${sizePx / 2}" r="${sizePx / 2}" fill="#ffffff"/></svg>`
      );
      const pngBuf = await sharp(Buffer.from(res.data))
        .resize(sizePx, sizePx, { fit: 'cover', kernel: 'lanczos3' })
        .ensureAlpha()
        .composite([{ input: circleMask, blend: 'dest-in' }])
        .png()
        .toBuffer();
      avatarPngCache.set(cacheKey, { buffer: pngBuf, expiresAt: Date.now() + 5 * 60 * 1000 });
      return pngBuf;
    } catch (_) {
      return null;
    }
  })();

  return Promise.race([
    fetchTask,
    new Promise((resolve) => setTimeout(() => resolve(null), 1800))
  ]);
}

async function createQcSticker(text, senderName, colorKey, user, avatarPngBuffer = null) {
  const palette = QC_COLORS[colorKey] || {
    bg: '#1f2c34',
    name: '#34d399',
    text: '#f8fafc',
    time: 'rgba(248,250,252,0.65)'
  };

  const scale = 1.5;
  const cleanText = String(text || '').trim();
  const lines = cleanText.length <= 20
    ? wrapTextLines(cleanText, 16, 6)
    : wrapTextLines(cleanText, 20, 7);
  const cleanSender = String(senderName || 'User').slice(0, 22);
  const wib = getWibParts();
  const timeText = `${wib.hour}.${wib.minute}`;
  const initial = cleanSender.trim().charAt(0).toUpperCase() || 'U';

  const fontSize = lines.length <= 2 ? 32 : (lines.length <= 4 ? 28 : 24);
  const lineStep = lines.length <= 2 ? 40 : (lines.length <= 4 ? 35 : 30);
  const nameSize = 23;

  const avatarDia = 84;
  const avatarGap = 14;
  const startX = 8;
  const boxX = startX + avatarDia + avatarGap; // 106

  const maxLineLen = Math.max(...lines.map(l => l.length), 1);
  const approxTextW = maxLineLen * (fontSize * 0.58) + 52;
  const approxNameW = cleanSender.length * (nameSize * 0.62) + 60;
  const boxWidth = Math.min(398, Math.max(280, Math.round(Math.max(approxTextW, approxNameW))));
  const boxHeight = Math.min(480, Math.max(134, 72 + lines.length * lineStep + 28));

  const padY = 14;
  const finalW = 512;
  const finalH = Math.min(512, boxHeight + padY * 2);
  const W = Math.round(finalW * scale);
  const H = Math.round(finalH * scale);

  const boxY = Math.max(8, Math.floor((finalH - boxHeight) / 2));
  const avatarX = startX;
  const avatarY = boxY;

  const textTags = lines
    .map((line, i) =>
      renderSvgTextPaths({
        text: line,
        x: (boxX + 22) * scale,
        y: (boxY + 78 + i * lineStep) * scale,
        fontSize: fontSize * scale,
        fill: palette.text,
        bold: false,
        anchor: 'start',
        baseline: 'alphabetic'
      })
    )
    .join('');

  const fallbackAvatarSvg = avatarPngBuffer
    ? ''
    : `<circle cx="${(avatarX + avatarDia / 2) * scale}" cy="${(avatarY + avatarDia / 2) * scale}" r="${(avatarDia / 2) * scale}" fill="#0ea5e9"/>
       ${renderSvgTextPaths({
         text: initial,
         x: (avatarX + avatarDia / 2) * scale,
         y: (avatarY + avatarDia / 2) * scale,
         fontSize: 36 * scale,
         fill: '#ffffff',
         bold: true,
         anchor: 'middle',
         baseline: 'middle'
       })}`;

  const senderPath = renderSvgTextPaths({
    text: cleanSender,
    x: (boxX + 22) * scale,
    y: (boxY + 40) * scale,
    fontSize: nameSize * scale,
    fill: palette.name,
    bold: true,
    anchor: 'start',
    baseline: 'alphabetic'
  });

  const timePath = renderSvgTextPaths({
    text: timeText,
    x: (boxX + boxWidth - 18) * scale,
    y: (boxY + boxHeight - 13) * scale,
    fontSize: 16 * scale,
    fill: palette.time,
    bold: false,
    anchor: 'end',
    baseline: 'alphabetic'
  });

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="qcShadow" x="-12%" y="-12%" width="124%" height="124%">
        <feDropShadow dx="0" dy="${4 * scale}" stdDeviation="${5 * scale}" flood-color="#000000" flood-opacity="0.32"/>
      </filter>
    </defs>
    ${fallbackAvatarSvg}
    <g filter="url(#qcShadow)">
      <polygon points="${(boxX - 13) * scale},${(boxY + 14) * scale} ${(boxX + 6) * scale},${(boxY + 14) * scale} ${(boxX + 6) * scale},${(boxY + 36) * scale}" fill="${palette.bg}"/>
      <rect x="${boxX * scale}" y="${boxY * scale}" width="${boxWidth * scale}" height="${boxHeight * scale}" rx="${22 * scale}" fill="${palette.bg}"/>
    </g>
    ${senderPath}
    ${textTags}
    ${timePath}
  </svg>`;

  let pipeline = sharp(Buffer.from(svg)).png();
  if (avatarPngBuffer) {
    const avatarPx = Math.round(avatarDia * scale);
    const sizedAvatar = await sharp(avatarPngBuffer)
      .resize(avatarPx, avatarPx, { fit: 'cover', kernel: 'lanczos3' })
      .png()
      .toBuffer();
    const baseBuf = await pipeline.toBuffer();
    pipeline = sharp(baseBuf).composite([{
      input: sizedAvatar,
      left: Math.round(avatarX * scale),
      top: Math.round(avatarY * scale)
    }]);
  }

  const downscaledPng = await sharp(await pipeline.png().toBuffer())
    .resize(finalW, finalH, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const rawWebp = await normalizeStickerWebp512(downscaledPng);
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
    .map((line, i) =>
      renderSvgTextPaths({
        text: line,
        x: cardX + 22,
        y: cardY + 86 + i * 26,
        fontSize: 20,
        fill: '#1c1c1e',
        bold: false,
        anchor: 'start',
        baseline: 'alphabetic'
      })
    )
    .join('');

  const pesanLabelPath = renderSvgTextPaths({
    text: 'PESAN',
    x: cardX + 50,
    y: cardY + 33,
    fontSize: 13,
    fill: '#636366',
    bold: true,
    anchor: 'start',
    baseline: 'alphabetic',
    letterSpacing: 0.4
  });
  const timePath = renderSvgTextPaths({
    text: timeText,
    x: cardX + cardWidth - 20,
    y: cardY + 33,
    fontSize: 13,
    fill: '#8e8e93',
    bold: false,
    anchor: 'end',
    baseline: 'alphabetic'
  });
  const senderPath = renderSvgTextPaths({
    text: cleanSender,
    x: cardX + 22,
    y: cardY + 60,
    fontSize: 18,
    fill: '#000000',
    bold: true,
    anchor: 'start',
    baseline: 'alphabetic'
  });

  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="iosShadow" x="-10%" y="-10%" width="120%" height="120%">
        <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.26"/>
      </filter>
    </defs>
    <rect x="${cardX}" y="${cardY}" width="${cardWidth}" height="${cardHeight}" rx="26" fill="#f2f2f7" fill-opacity="0.97" stroke="rgba(255,255,255,0.85)" stroke-width="1.5" filter="url(#iosShadow)"/>
    <rect x="${cardX + 18}" y="${cardY + 16}" width="24" height="24" rx="6" fill="#34c759"/>
    <path d="M${cardX + 24} ${cardY + 26} a6 5 0 1 1 12 0 a6 5 0 0 1 -6 5 l-4 3 l1 -4 a5 4 0 0 1 -3 -4 z" fill="#ffffff"/>
    ${pesanLabelPath}
    ${timePath}
    ${senderPath}
    ${msgLines}
  </svg>`;

  const rawWebp = await normalizeStickerWebp512(Buffer.from(svg));
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

// iPhone Long-Press Chat Quote Screenshot Sticker (.stikerteksip2 - crisp supersampled WebP)
async function createIphoneChatQuoteSticker(text, _senderName, user) {
  const scale = 1.5;
  const width = Math.round(312 * scale);
  const height = Math.round(512 * scale);
  const cleanText = String(text || '').trim();
  const lines = wrapTextLines(cleanText, 27, 6);
  const wib = getWibParts();
  const timeText = `${wib.hour}.${wib.minute}`;

  const isSingleShort = lines.length === 1 && lines[0].length <= 23;
  let bubbleW;
  let bubbleH;
  if (isSingleShort) {
    bubbleW = Math.max(122, Math.min(258, Math.round(lines[0].length * 7.6 + 62))) * scale;
    bubbleH = 34 * scale;
  } else {
    const maxLineLen = Math.max(...lines.map(l => l.length), 10);
    bubbleW = Math.min(264, Math.max(160, Math.round(maxLineLen * 7.6 + 38))) * scale;
    bubbleH = (24 + lines.length * 18 + 15) * scale;
  }

  const reactionW = 234 * scale;
  const reactionH = 38 * scale;
  const menuW = 204 * scale;
  const rowH = 29 * scale;
  const menuRows = [
    {
      label: 'Beri Bintang',
      color: '#ffffff',
      iconPath: '<polygon points="12,3 14.7,8.6 21,9.5 16.4,13.9 17.5,20.1 12,17.2 6.5,20.1 7.6,13.9 3,9.5 9.3,8.6" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>'
    },
    {
      label: 'Balas',
      color: '#ffffff',
      iconPath: '<path d="M9 14L4 9l5-5" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 19v-3a6 6 0 0 0-6-6H4" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
    },
    {
      label: 'Teruskan',
      color: '#ffffff',
      iconPath: '<path d="M15 14l5-5-5-5" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 19v-3a6 6 0 0 1 6-6h10" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
    },
    {
      label: 'Salin',
      color: '#ffffff',
      iconPath: '<rect x="8" y="8" width="11" height="12" rx="2" fill="none" stroke="#ffffff" stroke-width="1.8"/><path d="M5 16V6a2 2 0 0 1 2-2h8" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>'
    },
    {
      label: 'Sematkan',
      color: '#ffffff',
      iconPath: '<path d="M12 17v5M7 5h10l-1.5 5 2 3H6.5l2-3L7 5z" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
    },
    {
      label: 'Laporkan',
      color: '#ffffff',
      iconPath: '<path d="M12 4L3 20h18L12 4z" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/><line x1="12" y1="10" x2="12" y2="14" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="17" r="1.0" fill="#ffffff"/>'
    },
    {
      label: 'Hapus',
      color: '#ff453a',
      iconPath: '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6" fill="none" stroke="#ff453a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
    }
  ];
  const menuH = menuRows.length * rowH;

  const totalStackH = reactionH + 8 * scale + bubbleH + 8 * scale + menuH;
  const topY = Math.max(78 * scale, Math.min(198 * scale, Math.floor((height - totalStackH) * 0.62)));

  const leftEdge = 15 * scale;
  const reactionX = leftEdge;
  const reactionY = topY;

  const bubbleX = leftEdge;
  const bubbleY = reactionY + reactionH + 8 * scale;

  const menuX = leftEdge;
  const menuY = bubbleY + bubbleH + 8 * scale;

  const msgLines = isSingleShort
    ? renderSvgTextPaths({
        text: lines[0],
        x: bubbleX + 13 * scale,
        y: bubbleY + 22 * scale,
        fontSize: 13.5 * scale,
        fill: '#ffffff',
        bold: false,
        anchor: 'start',
        baseline: 'alphabetic'
      })
    : lines
        .map((line, i) =>
          renderSvgTextPaths({
            text: line,
            x: bubbleX + 13 * scale,
            y: bubbleY + (23 + i * 18) * scale,
            fontSize: 13.5 * scale,
            fill: '#ffffff',
            bold: false,
            anchor: 'start',
            baseline: 'alphabetic'
          })
        )
        .join('');

  const timeY = isSingleShort ? bubbleY + 22.5 * scale : bubbleY + bubbleH - 9 * scale;

  const menuItemsSvg = menuRows
    .map((r, i) => {
      const y = menuY + i * rowH;
      const divider = i > 0 ? `<line x1="${menuX}" y1="${y}" x2="${menuX + menuW}" y2="${y}" stroke="rgba(255,255,255,0.14)" stroke-width="${1.2}"/>` : '';
      const labelPath = renderSvgTextPaths({
        text: r.label,
        x: menuX + 14 * scale,
        y: y + 19 * scale,
        fontSize: 12.5 * scale,
        fill: r.color,
        bold: false,
        anchor: 'start',
        baseline: 'alphabetic'
      });
      return `${divider}
        ${labelPath}
        <g transform="translate(${menuX + menuW - 28 * scale}, ${y + 6 * scale}) scale(${0.72 * scale})">${r.iconPath}</g>`;
    })
    .join('');

  const emojiPngs = [];
  const emojiFiles = ['1f44d.png', '2764-fe0f.png', '1f602.png', '1f62e.png', '1f622.png', '1f64f.png'];
  const emojiDir = path.join(__dirname, 'assets', 'emoji');
  const useAppleEmojiAssets = emojiFiles.every(f => fs.existsSync(path.join(emojiDir, f)));
  if (useAppleEmojiAssets) {
    const iconPx = Math.round(21 * scale);
    for (let idx = 0; idx < emojiFiles.length; idx++) {
      const iconBuf = await sharp(path.join(emojiDir, emojiFiles[idx]))
        .resize(iconPx, iconPx, { fit: 'contain', kernel: 'lanczos3' })
        .png()
        .toBuffer();
      emojiPngs.push({
        input: iconBuf,
        left: Math.round(reactionX + (25 + idx * 30) * scale - iconPx / 2),
        top: Math.round(reactionY + reactionH / 2 - iconPx / 2)
      });
    }
  }

  const emojiFallbackSvg = '';
  const statusCarrierPath = renderSvgTextPaths({
    text: 'INDOSAT',
    x: 12 * scale,
    y: 16 * scale,
    fontSize: 9.5 * scale,
    fill: '#f5f5f7',
    bold: true,
    anchor: 'start',
    baseline: 'alphabetic',
    letterSpacing: 0.2
  });
  const statusTimePath = renderSvgTextPaths({
    text: timeText,
    x: width / 2,
    y: 16 * scale,
    fontSize: 10.5 * scale,
    fill: '#f5f5f7',
    bold: true,
    anchor: 'middle',
    baseline: 'alphabetic'
  });
  const statusBattPath = renderSvgTextPaths({
    text: '64%',
    x: 272 * scale,
    y: 16 * scale,
    fontSize: 9.5 * scale,
    fill: '#f5f5f7',
    bold: true,
    anchor: 'end',
    baseline: 'alphabetic'
  });
  const bubbleTimePath = renderSvgTextPaths({
    text: timeText,
    x: bubbleX + bubbleW - 10 * scale,
    y: timeY,
    fontSize: 9.5 * scale,
    fill: '#a1a1aa',
    bold: false,
    anchor: 'end',
    baseline: 'alphabetic'
  });

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="waBlur" x="-15%" y="-15%" width="130%" height="130%">
        <feGaussianBlur stdDeviation="${6.5 * scale}"/>
      </filter>
      <filter id="iosCardShadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="${5 * scale}" stdDeviation="${6 * scale}" flood-color="#000000" flood-opacity="0.45"/>
      </filter>
    </defs>

    <!-- Full-bleed dark WhatsApp background -->
    <rect width="${width}" height="${height}" fill="#0a110e"/>

    <!-- Blurred background WhatsApp conversation -->
    <g filter="url(#waBlur)">
      <rect x="0" y="0" width="${width}" height="${64 * scale}" fill="#18221e"/>
      <circle cx="${44 * scale}" cy="${42 * scale}" r="${14 * scale}" fill="#525a57"/>
      <rect x="${66 * scale}" y="${34 * scale}" width="${110 * scale}" height="${12 * scale}" rx="${6 * scale}" fill="#9ca3af" fill-opacity="0.55"/>
      <rect x="${248 * scale}" y="${35 * scale}" width="${42 * scale}" height="${10 * scale}" rx="${5 * scale}" fill="#6b7280" fill-opacity="0.45"/>

      <rect x="${14 * scale}" y="${78 * scale}" width="${176 * scale}" height="${32 * scale}" rx="${12 * scale}" fill="#1e2723"/>
      <rect x="${116 * scale}" y="${122 * scale}" width="${180 * scale}" height="${38 * scale}" rx="${12 * scale}" fill="#0d4b3c"/>
      <rect x="${14 * scale}" y="${172 * scale}" width="${156 * scale}" height="${30 * scale}" rx="${12 * scale}" fill="#1e2723"/>
      <rect x="${92 * scale}" y="${216 * scale}" width="${204 * scale}" height="${44 * scale}" rx="${12 * scale}" fill="#115c49"/>
      <rect x="${14 * scale}" y="${274 * scale}" width="${198 * scale}" height="${52 * scale}" rx="${12 * scale}" fill="#1e2723"/>
      <rect x="${104 * scale}" y="${340 * scale}" width="${192 * scale}" height="${42 * scale}" rx="${12 * scale}" fill="#0f5342"/>
      <rect x="${14 * scale}" y="${394 * scale}" width="${146 * scale}" height="${32 * scale}" rx="${12 * scale}" fill="#1e2723"/>
      <rect x="${146 * scale}" y="${434 * scale}" width="${150 * scale}" height="${30 * scale}" rx="${12 * scale}" fill="#0d4b3c"/>

      <rect x="0" y="${472 * scale}" width="${width}" height="${40 * scale}" fill="#141c19"/>
      <rect x="${38 * scale}" y="${480 * scale}" width="${220 * scale}" height="${22 * scale}" rx="${11 * scale}" fill="#232d29"/>
      <circle cx="${280 * scale}" cy="${491 * scale}" r="${11 * scale}" fill="#10b981" fill-opacity="0.7"/>
    </g>

    <!-- Soft dark frost overlay -->
    <rect width="${width}" height="${height}" fill="#070a09" fill-opacity="0.32"/>

    <!-- iPhone Top Status Bar -->
    ${statusCarrierPath}
    <rect x="${60 * scale}" y="${13 * scale}" width="${2 * scale}" height="${3.2 * scale}" rx="${0.6 * scale}" fill="#f5f5f7"/>
    <rect x="${63.5 * scale}" y="${11.5 * scale}" width="${2 * scale}" height="${4.7 * scale}" rx="${0.6 * scale}" fill="#f5f5f7"/>
    <rect x="${67 * scale}" y="${10 * scale}" width="${2 * scale}" height="${6.2 * scale}" rx="${0.6 * scale}" fill="#f5f5f7"/>
    <rect x="${70.5 * scale}" y="${8.5 * scale}" width="${2 * scale}" height="${7.7 * scale}" rx="${0.6 * scale}" fill="rgba(245,245,247,0.4)"/>
    ${statusTimePath}
    ${statusBattPath}
    <rect x="${276 * scale}" y="${8 * scale}" width="${19 * scale}" height="${9.5 * scale}" rx="${2.4 * scale}" fill="none" stroke="rgba(255,255,255,0.7)" stroke-width="${1.2}"/>
    <rect x="${277.6 * scale}" y="${9.6 * scale}" width="${12 * scale}" height="${6.3 * scale}" rx="${1.2 * scale}" fill="#30d158"/>
    <rect x="${296 * scale}" y="${10.5 * scale}" width="${1.8 * scale}" height="${4.5 * scale}" rx="${0.7 * scale}" fill="rgba(255,255,255,0.7)"/>

    <!-- Floating iOS Emoji Reaction Bar -->
    <rect x="${reactionX}" y="${reactionY}" width="${reactionW}" height="${reactionH}" rx="${reactionH / 2}" fill="#2c2d30" stroke="rgba(255,255,255,0.12)" stroke-width="${1.2}" filter="url(#iosCardShadow)"/>
    ${emojiFallbackSvg}
    <circle cx="${reactionX + reactionW - 19 * scale}" cy="${reactionY + reactionH / 2}" r="${11 * scale}" fill="rgba(255,255,255,0.14)"/>
    <line x1="${reactionX + reactionW - 23.5 * scale}" y1="${reactionY + reactionH / 2}" x2="${reactionX + reactionW - 14.5 * scale}" y2="${reactionY + reactionH / 2}" stroke="#e5e7eb" stroke-width="${1.8 * scale}" stroke-linecap="round"/>
    <line x1="${reactionX + reactionW - 19 * scale}" y1="${reactionY + reactionH / 2 - 4.5 * scale}" x2="${reactionX + reactionW - 19 * scale}" y2="${reactionY + reactionH / 2 + 4.5 * scale}" stroke="#e5e7eb" stroke-width="${1.8 * scale}" stroke-linecap="round"/>

    <!-- Focused Dark-Grey WhatsApp Bubble (Left-Aligned) -->
    <polygon points="${bubbleX - 4 * scale},${bubbleY + 2 * scale} ${bubbleX + 8 * scale},${bubbleY + 2 * scale} ${bubbleX + 2 * scale},${bubbleY + 12 * scale}" fill="#28292b"/>
    <rect x="${bubbleX}" y="${bubbleY}" width="${bubbleW}" height="${bubbleH}" rx="${13 * scale}" fill="#28292b" filter="url(#iosCardShadow)"/>
    ${msgLines}
    ${bubbleTimePath}

    <!-- Floating iOS Context Menu -->
    <rect x="${menuX}" y="${menuY}" width="${menuW}" height="${menuH}" rx="${13 * scale}" fill="#232426" fill-opacity="0.97" stroke="rgba(255,255,255,0.12)" stroke-width="${1.2}" filter="url(#iosCardShadow)"/>
    ${menuItemsSvg}
  </svg>`;

  const basePng = await sharp(Buffer.from(svg)).png().toBuffer();
  const compositedPng = emojiPngs.length > 0
    ? await sharp(basePng).composite(emojiPngs).png().toBuffer()
    : basePng;

  const crispPng = await sharp(compositedPng)
    .resize(312, 512, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const rawWebp = await normalizeStickerWebp512(crispPng);
  return applyStickerWatermark(rawWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

function toCodePointHex(emoji) {
  return [...String(emoji || '')].map(c => c.codePointAt(0).toString(16)).filter(h => h !== 'fe0f').join('-');
}

function parseEmojiMixPair(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return null;
  if (clean.includes('+')) {
    const parts = clean.split('+').map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) return [parts[0], parts[1]];
  }
  const spaceParts = clean.split(/\s+/).filter(Boolean);
  if (spaceParts.length >= 2) {
    return [spaceParts[0], spaceParts[1]];
  }
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const segs = Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(clean))
      .map(s => s.segment.trim())
      .filter(Boolean);
    if (segs.length >= 2) return [segs[0], segs[1]];
  }
  const chars = Array.from(clean.replace(/\uFE0F/g, '')).filter(c => c.trim());
  if (chars.length >= 2) return [chars[0], chars[1]];
  return null;
}

async function createEmojiMixSticker(e1, e2, user) {
  const c1 = toCodePointHex(e1);
  const c2 = toCodePointHex(e2);
  const dates = ['20240530', '20231113', '20230418', '20220823', '20210831', '20210218', '20201001'];
  const urls = [];
  for (const d of dates) {
    urls.push(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/u${c1}/u${c1}_u${c2}.png`);
    urls.push(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/u${c2}/u${c2}_u${c1}.png`);
  }

  try {
    const kitchenBuf = await Promise.any(
      urls.map(async (url) => {
        const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 2200 });
        if (res.status === 200 && res.data && Buffer.byteLength(res.data) > 256) {
          return Buffer.from(res.data);
        }
        throw new Error('Not found');
      })
    );
    const webp = await normalizeStickerWebp512(kitchenBuf);
    return applyStickerWatermark(webp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
  } catch (_) {}

  // Crisp Twemoji / Google Noto Emoji PNG composite fallback (never renders blank boxes on Linux/Vercel)
  const fetchTwemojiPng = async (hex) => {
    const cleanHex = String(hex || '').trim().toLowerCase();
    const underHex = cleanHex.replace(/-/g, '_');
    const twUrls = [
      `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${cleanHex}.png`,
      `https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/72x72/${cleanHex}.png`,
      `https://raw.githubusercontent.com/googlefonts/noto-emoji/main/png/128/emoji_u${underHex}.png`
    ];
    try {
      return await Promise.any(
        twUrls.map(async (u) => {
          const r = await axios.get(u, { responseType: 'arraybuffer', timeout: 2200 });
          if (r.status === 200 && r.data && Buffer.byteLength(r.data) > 128) {
            return await sharp(Buffer.from(r.data)).resize(210, 210, { fit: 'contain', kernel: 'lanczos3' }).png().toBuffer();
          }
          throw new Error('Not found');
        })
      );
    } catch (_) {
      return null;
    }
  };

  const [png1, png2] = await Promise.all([fetchTwemojiPng(c1), fetchTwemojiPng(c2)]);
  if (png1 && png2) {
    const baseBg = Buffer.from('<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" rx="72" fill="#0f172a" fill-opacity="0.88"/></svg>');
    const compositedPng = await sharp(baseBg)
      .composite([
        { input: png1, left: 68, top: 151 },
        { input: png2, left: 234, top: 151 }
      ])
      .png()
      .toBuffer();
    const composited = await normalizeStickerWebp512(compositedPng);
    return applyStickerWatermark(composited, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
  }

  const fallbackPath1 = renderSvgTextPaths({ text: e1, x: 176, y: 256, fontSize: 150, fill: '#ffffff', bold: true, anchor: 'middle', baseline: 'middle' });
  const fallbackPath2 = renderSvgTextPaths({ text: e2, x: 336, y: 256, fontSize: 150, fill: '#ffffff', bold: true, anchor: 'middle', baseline: 'middle' });
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <rect width="512" height="512" rx="64" fill="rgba(15,23,42,0.85)"/>
    ${fallbackPath1}
    ${fallbackPath2}
  </svg>`;
  const fallbackWebp = await normalizeStickerWebp512(Buffer.from(svg));
  return applyStickerWatermark(fallbackWebp, user.wm_pack || DEFAULT_WM, user.wm_author || 'faiz @istamina');
}

async function convertStickerToFullImage(rawBuffer, isVideo = false) {
  let imageBuf = rawBuffer;
  if (isVideo) {
    const tmpDir = ensureTempDir('sp_toimg_');
    const inPath = path.join(tmpDir, 'sticker.webm');
    const outPath = path.join(tmpDir, 'frame.png');
    try {
      fs.writeFileSync(inPath, rawBuffer);
      try {
        await new Promise((resolve, reject) => {
          execFile(FFMPEG_BIN, ['-y', '-sseof', '-0.3', '-i', inPath, '-frames:v', '1', outPath], { timeout: 15000 }, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      } catch (_) {
        await new Promise((resolve, reject) => {
          execFile(FFMPEG_BIN, ['-y', '-i', inPath, '-frames:v', '1', outPath], { timeout: 15000 }, (err) => {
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
    if (Math.max(cropW, cropH) < 1080) {
      pipeline = pipeline.resize(1080, 1080, { fit: 'inside', kernel: 'lanczos3' });
    }
  } else if (Math.max(w, h) < 1080) {
    pipeline = pipeline.resize(1080, 1080, { fit: 'inside', kernel: 'lanczos3' });
  }

  return pipeline
    .sharpen({ sigma: 0.75, m1: 0.4, m2: 1.5 })
    .png({ compressionLevel: 6 })
    .toBuffer();
}

// Remote DB Hydration Helper (shared across cold-start requests on Vercel)
let remoteReadyPromise = null;
async function ensureRemoteReady() {
  if (!isRemoteStoreConfigured()) return false;
  if (!remoteReadyPromise) {
    remoteReadyPromise = hydrateDbFromRemote().catch((err) => {
      console.error(`[${formatWib()}] ensureRemoteReady error:`, err.message);
      remoteReadyPromise = null;
      return false;
    });
  }
  return remoteReadyPromise;
}

function normalizeWebhookUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = '/api/telegram';
    }
    return parsed.toString();
  } catch (_) {
    return '';
  }
}

function isProductionVercelEnv() {
  return !process.env.VERCEL_ENV || process.env.VERCEL_ENV === 'production';
}

function resolveTargetWebhookUrl(req = null) {
  const explicit = normalizeWebhookUrl(process.env.WEBHOOK_URL || '');
  if (explicit) return explicit;
  const prodHost = String(process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  if (prodHost) {
    return normalizeWebhookUrl(`https://${prodHost.replace(/^https?:\/\//i, '')}/api/telegram`);
  }
  if (req && isProductionVercelEnv()) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
    if (host && !/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(host)) {
      return normalizeWebhookUrl(`${proto}://${host}/api/telegram`);
    }
  }
  const vercelUrl = String(process.env.VERCEL_URL || '').trim();
  if (vercelUrl && isProductionVercelEnv()) {
    return normalizeWebhookUrl(`https://${vercelUrl.replace(/^https?:\/\//i, '')}/api/telegram`);
  }
  return '';
}

let webhookEnsured = false;
let webhookEnsurePromise = null;

async function ensureWebhookIfNeeded(req = null) {
  if (!bot || !IS_VERCEL || webhookEnsured || !isProductionVercelEnv()) return liveWebhookUrl;
  if (webhookEnsurePromise) return webhookEnsurePromise;
  webhookEnsurePromise = (async () => {
    try {
      const targetUrl = resolveTargetWebhookUrl(req);
      if (!targetUrl) return '';
      const info = await Promise.race([
        bot.telegram.getWebhookInfo(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('getWebhookInfo timeout')), 3500))
      ]).catch(() => null);

      const currentUrl = info && info.url ? normalizeWebhookUrl(info.url) : '';
      const currentUpdates = Array.isArray(info && info.allowed_updates) ? info.allowed_updates : [];
      const missingUpdates = ALLOWED_WEBHOOK_UPDATES.some((u) => !currentUpdates.includes(u));
      if (currentUrl !== targetUrl || missingUpdates) {
        await bot.telegram.setWebhook(targetUrl, {
          drop_pending_updates: false,
          allowed_updates: ALLOWED_WEBHOOK_UPDATES
        });
      }
      liveWebhookUrl = targetUrl;
      if (getSetting('vercel_webhook_url', '') !== targetUrl) {
        setSetting('vercel_webhook_url', targetUrl);
      }
      botOnline = true;
      webhookEnsured = true;
      return targetUrl;
    } catch (err) {
      console.error(`[${formatWib()}] ensureWebhookIfNeeded error:`, err && err.message ? err.message : err);
      return '';
    } finally {
      webhookEnsurePromise = null;
    }
  })();
  return webhookEnsurePromise;
}

// Express App & Web Dashboard
const app = express();
app.use((req, _res, next) => {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    req._body = true;
  } else if (typeof req.body === 'string' && req.body.trim().startsWith('{')) {
    try {
      req.body = JSON.parse(req.body);
      req._body = true;
    } catch (_) {}
  }
  next();
});
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '..', 'web')));

app.get('/api/health', (req, res) => {
  if (IS_VERCEL && BOT_TOKEN && !webhookEnsured) {
    ensureWebhookIfNeeded(req).catch(() => {});
  }
  if (typeof checkActiveGiveawaysLoop === 'function') {
    checkActiveGiveawaysLoop().catch(() => {});
  }
  const activeHook = liveWebhookUrl || getSetting('vercel_webhook_url', '') || normalizeWebhookUrl(process.env.WEBHOOK_URL || '');
  res.json({
    ok: true,
    botOnline: IS_VERCEL ? Boolean(BOT_TOKEN) : (botOnline || Boolean(liveWebhookUrl)),
    mode: IS_VERCEL ? 'vercel-webhook' : (liveWebhookUrl ? 'remote-webhook-active' : 'server-polling'),
    tokenConfigured: Boolean(BOT_TOKEN),
    remoteStoreConfigured: isRemoteStoreConfigured(),
    webhookConfigured: Boolean(activeHook),
    webhookUrl: activeHook || null,
    botUsername,
    uptimeSeconds: Math.floor((Date.now() - START_TIME) / 1000),
    wibTime: formatWib()
  });
});

app.get('/api/status', async (req, res) => {
  await ensureRemoteReady();
  if (IS_VERCEL && BOT_TOKEN && !webhookEnsured) {
    ensureWebhookIfNeeded(req).catch(() => {});
  }
  if (typeof checkActiveGiveawaysLoop === 'function') {
    await checkActiveGiveawaysLoop().catch(() => {});
  }
  const stats = getStats();
  const ownerRow = getUser(OWNER_ID);
  res.json({
    botOnline: IS_VERCEL ? Boolean(BOT_TOKEN) : (botOnline || Boolean(liveWebhookUrl)),
    tokenConfigured: Boolean(BOT_TOKEN),
    remoteStoreConfigured: isRemoteStoreConfigured(),
    mode: IS_VERCEL ? 'webhook' : (liveWebhookUrl ? 'webhook-external' : 'polling'),
    webhookUrl: liveWebhookUrl || getSetting('vercel_webhook_url', '') || normalizeWebhookUrl(process.env.WEBHOOK_URL || '') || null,
    botName: 'SPIDERIZ BOT',
    botUsername,
    owner: {
      id: OWNER_ID,
      name: ownerRow.name || 'faiz',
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

app.get('/api/leaderboard', async (req, res) => {
  await ensureRemoteReady();
  const users = getTopUsers(50).map((u, idx) => ({
    rank: idx + 1,
    id: u.id,
    name: u.name || (String(u.id) === OWNER_ID ? 'faiz' : 'Pengguna'),
    username: String(u.id) === OWNER_ID ? (u.push_name || 'istamina') : (u.push_name || ''),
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

let checkActiveGiveawaysLoop = null;
let lastRemoteGiveawayHydrateAt = 0;

app.all('/api/cron/giveaways', async (_req, res) => {
  try {
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true).catch(() => {});
    } else {
      await ensureRemoteReady();
    }
    if (typeof checkActiveGiveawaysLoop === 'function') {
      await checkActiveGiveawaysLoop();
    }
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    }
    return res.json({
      ok: true,
      activeCount: getActiveGiveaways().length,
      wibTime: formatWib()
    });
  } catch (err) {
    console.error(`[${formatWib()}] /api/cron/giveaways error:`, err && err.message ? err.message : err);
    return res.status(500).json({ ok: false, error: err && err.message ? err.message : 'error' });
  }
});

app.all('/api/cron/dadu', async (req, res) => {
  try {
    if (!bot) {
      return res.status(503).json({ ok: false, error: 'BOT_TOKEN belum dikonfigurasi' });
    }
    const gameId = Number(req.query.id || req.body?.id || req.body?.gameId || 0);
    const sig = String(req.query.sig || req.body?.sig || '');
    const mode = String(req.query.mode || req.body?.mode || 'tick');
    const isAsync = String(req.query.async || '') === '1';

    if (!gameId || !verifyDaduTickSig(gameId, sig)) {
      return res.status(403).json({ ok: false, error: 'invalid_signature' });
    }

    const executeTick = async () => {
      if (isRemoteStoreConfigured()) {
        await hydrateDbFromRemote(true).catch(() => {});
      } else {
        await ensureRemoteReady();
      }
      const result = await runDaduCronTick(bot.telegram, gameId, {
        budgetMs: 45000,
        intervalMs: 2000
      });
      consumePendingDaduStarts(gameId);
      if (result && result.continueChain) {
        await triggerDaduCronNextHop(gameId, result.mode || mode).catch(() => {});
      } else if (result && result.started && result.nextDelaySec) {
        await triggerDaduCronNextHop(gameId, 'round').catch(() => {});
      }
      return result;
    };

    const hasWaitUntil = IS_VERCEL &&
      typeof vercelWaitUntil === 'function' &&
      typeof vercelGetContext === 'function' &&
      typeof vercelGetContext()?.waitUntil === 'function';

    if (isAsync && hasWaitUntil) {
      vercelWaitUntil(executeTick().catch((err) => {
        console.error(`[${formatWib()}] /api/cron/dadu async error:`, err && err.message ? err.message : err);
      }));
      return res.status(200).json({ ok: true, queued: true, gameId, mode });
    }

    const result = await executeTick();
    return res.status(200).json({ ok: true, ...result, wibTime: formatWib() });
  } catch (err) {
    console.error(`[${formatWib()}] /api/cron/dadu error:`, err && err.message ? err.message : err);
    return res.status(500).json({ ok: false, error: err && err.message ? err.message : 'error' });
  }
});

async function handleTelegramWebhook(req, res) {
  try {
    if (!bot) {
      return res.status(503).json({ ok: false, error: 'BOT_TOKEN belum dikonfigurasi' });
    }
    let update = req.body;
    if (typeof update === 'string') {
      try { update = JSON.parse(update); } catch (_) { update = null; }
    }
    if (!update || typeof update !== 'object') {
      return res.status(200).json({ ok: true });
    }

    // Deduplicate retried Telegram webhook deliveries across Vercel instances
    if (IS_VERCEL && isRemoteStoreConfigured() && typeof update.update_id === 'number') {
      const claimedUpdate = await acquireRemoteLock(`tg_upd:${update.update_id}`, 120);
      if (!claimedUpdate) {
        return res.status(200).json({ ok: true, dedup: true });
      }
    }

    // Fast-path Tap Emoji inline_query, chosen_inline_result, and te: callback_query (no full DB snapshot lag!)
    const isTapEmojiFastUpdate =
      Boolean(update.inline_query) ||
      Boolean(update.chosen_inline_result && String(update.chosen_inline_result.result_id || '').startsWith('te:')) ||
      Boolean(update.callback_query && String(update.callback_query.data || '').startsWith('te:'));

    if (isTapEmojiFastUpdate) {
      if (!bot.botInfo && BOT_NUMERIC_ID) {
        bot.botInfo = {
          id: BOT_NUMERIC_ID,
          is_bot: true,
          first_name: 'SPIDERIZ BOT',
          username: botUsername.replace(/^@/, '') || 'spideriz_bot'
        };
      }
      await Promise.race([
        bot.handleUpdate(update),
        new Promise((resolve) => setTimeout(resolve, 6000))
      ]).catch((err) => {
        console.error(`[${formatWib()}] Fast TapEmoji update error:`, err && err.message ? err.message : err);
      });
      return res.status(200).json({ ok: true });
    }

    if (IS_VERCEL && isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true).catch(() => {});
    } else {
      await ensureRemoteReady();
    }
    if (!bot.botInfo) {
      const fastMe = await Promise.race([
        bot.telegram.getMe().catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500))
      ]);
      if (fastMe && fastMe.id) {
        bot.botInfo = fastMe;
      } else if (BOT_NUMERIC_ID) {
        bot.botInfo = {
          id: BOT_NUMERIC_ID,
          is_bot: true,
          first_name: 'SPIDERIZ BOT',
          username: botUsername.replace(/^@/, '') || 'spideriz_bot'
        };
      }
    }
    if (IS_VERCEL && !webhookEnsured && isProductionVercelEnv()) {
      liveWebhookUrl = resolveTargetWebhookUrl(req) || liveWebhookUrl;
      if (liveWebhookUrl && getSetting('vercel_webhook_url', '') !== liveWebhookUrl) {
        setSetting('vercel_webhook_url', liveWebhookUrl);
      }
      webhookEnsured = true;
      botOnline = true;
    }

    const workPromise = (async () => {
      await Promise.race([
        bot.handleUpdate(update),
        new Promise((resolve) => setTimeout(resolve, 48000))
      ]);
      if (isRemoteStoreConfigured()) {
        await Promise.race([
          flushDbToRemote().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 3500))
        ]);
      }
      if (IS_VERCEL) {
        const startedDadu = consumePendingDaduStarts();
        for (const item of startedDadu) {
          const ok = await triggerDaduCronNextHop(item.gameId, item.mode || 'tick').catch(() => false);
          if (!ok) {
            const fallbackTask = async () => {
              const r = await runDaduCronTick(bot.telegram, item.gameId, { budgetMs: 45000, intervalMs: 2000 });
              if (r && r.continueChain) await triggerDaduCronNextHop(item.gameId, r.mode || 'tick').catch(() => {});
              else if (r && r.started && r.nextDelaySec) await triggerDaduCronNextHop(item.gameId, 'round').catch(() => {});
            };
            if (typeof vercelWaitUntil === 'function' && typeof vercelGetContext === 'function' && typeof vercelGetContext()?.waitUntil === 'function') {
              vercelWaitUntil(fallbackTask().catch(() => {}));
            }
          }
        }
      }
      if (typeof checkActiveGiveawaysLoop === 'function') {
        await checkActiveGiveawaysLoop().catch(() => {});
      }
    })().catch((err) => {
      console.error(`[${formatWib()}] Async webhook task error:`, err && err.message ? err.message : err);
    });

    const hasActiveWaitUntil = IS_VERCEL &&
      typeof vercelWaitUntil === 'function' &&
      typeof vercelGetContext === 'function' &&
      typeof vercelGetContext()?.waitUntil === 'function';

    if (hasActiveWaitUntil) {
      const outcome = await Promise.race([
        workPromise.then(() => 'done'),
        new Promise((resolve) => setTimeout(() => resolve('background'), 45000))
      ]);
      if (outcome === 'background') {
        vercelWaitUntil(workPromise);
      } else if (typeof checkActiveGiveawaysLoop === 'function') {
        // Keep serverless alive inside waitUntil if an active giveaway finishes within ~45s
        const soonEnding = getActiveGiveaways()
          .map((g) => Number(g.end_time_ts || 0) - Date.now())
          .filter((d) => d > 0 && d <= 45000)
          .sort((a, b) => a - b)[0];
        if (soonEnding) {
          vercelWaitUntil((async () => {
            await new Promise((resolve) => setTimeout(resolve, soonEnding + 250));
            if (isRemoteStoreConfigured()) await hydrateDbFromRemote(true).catch(() => {});
            await checkActiveGiveawaysLoop().catch(() => {});
            if (isRemoteStoreConfigured()) await flushDbToRemote().catch(() => {});
          })());
        }
      }
      return res.status(200).json({ ok: true });
    }

    await Promise.race([
      workPromise,
      new Promise((resolve) => setTimeout(resolve, 52000))
    ]);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(`[${formatWib()}] Webhook error:`, err && err.message ? err.message : err);
    return res.status(200).json({ ok: true });
  }
}

app.post(['/api/telegram', '/api/telegram/'], handleTelegramWebhook);
app.post('/', (req, res, next) => {
  if (req.body && typeof req.body.update_id === 'number') {
    return handleTelegramWebhook(req, res);
  }
  return next();
});

app.get('/api/setup-webhook', async (req, res) => {
  if (!bot) {
    return res.status(503).json({ ok: false, error: 'BOT_TOKEN belum dikonfigurasi' });
  }
  try {
    await ensureRemoteReady();
    const targetUrl = resolveTargetWebhookUrl(req);
    if (!targetUrl) {
      return res.status(400).json({ ok: false, error: 'Host tidak terdeteksi untuk URL webhook' });
    }
    await bot.telegram.setWebhook(targetUrl, {
      drop_pending_updates: false,
      allowed_updates: ALLOWED_WEBHOOK_UPDATES
    });
    const info = await bot.telegram.getWebhookInfo();
    liveWebhookUrl = targetUrl;
    setSetting('vercel_webhook_url', targetUrl);
    webhookEnsured = true;
    botOnline = true;
    if (typeof checkActiveGiveawaysLoop === 'function') {
      await checkActiveGiveawaysLoop().catch(() => {});
    }
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    }
    return res.json({
      ok: true,
      message: 'Webhook 24 jam aktif! Bot siap merespon kapan saja.',
      webhookUrl: targetUrl,
      info
    });
  } catch (err) {
    console.error(`[${formatWib()}] setup-webhook error:`, err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
});

function getDagetOpenSecret() {
  return crypto
    .createHash('sha256')
    .update(`${BOT_TOKEN || 'spideriz_local'}:daget_open_v1`)
    .digest();
}

function signDagetOpenToken(dagetId, userId) {
  const payload = `${String(dagetId)}.${String(userId)}`;
  const sig = crypto
    .createHmac('sha256', getDagetOpenSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyDagetOpenToken(rawToken) {
  const parts = String(rawToken || '').trim().split('.');
  if (parts.length !== 3) return null;
  const [dagetIdStr, userIdStr, sig] = parts;
  if (!/^\d+$/.test(dagetIdStr) || !/^\d+$/.test(userIdStr) || !sig) return null;
  const expected = crypto
    .createHmac('sha256', getDagetOpenSecret())
    .update(`${dagetIdStr}.${userIdStr}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  return { dagetId: Number(dagetIdStr), userId: userIdStr };
}

function isValidDanaUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'dana.id' || host.endsWith('.dana.id');
  } catch (_) {
    return false;
  }
}

function resolvePublicBaseUrl() {
  const candidates = [
    liveWebhookUrl,
    getSetting('vercel_webhook_url', ''),
    resolveTargetWebhookUrl(),
    process.env.APP_URL || ''
  ];
  for (const raw of candidates) {
    const val = String(raw || '').trim();
    if (!val) continue;
    try {
      const origin = new URL(val).origin;
      if (origin && origin.startsWith('https://')) return origin;
    } catch (_) {}
  }
  return '';
}

function buildDagetClaimDoneText(dagetId, claimSlot, maxSlots) {
  return (
    `🎁 <b>DANA KAGET #${dagetId}</b>\n\n` +
    `Berhasil diklaim! Slot kamu: <b>${claimSlot}/${maxSlots}</b>\n` +
    `🔒 <i>Pesan ini dilindungi: tidak bisa disalin, diteruskan, atau di-screenshot.</i>\n\n` +
    `<b>DANA KAGET SUDAH DI KLIK, 1 AKUN HANYA BISA CLAIM 1X</b>`
  );
}

function renderDagetStatusHtml(title, message) {
  const safeTitle = escapeHtml(String(title || 'DANA Kaget'));
  const safeMsg = escapeHtml(String(message || ''));
  return (
    `<!doctype html><html lang="id"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="referrer" content="no-referrer">` +
    `<title>${safeTitle}</title>` +
    `<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;padding:24px;text-align:center}.card{max-width:380px;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:28px 24px}h1{font-size:18px;margin:0 0 12px}p{font-size:14px;line-height:1.5;color:#cbd5e1;margin:0}</style>` +
    `</head><body><div class="card"><h1>${safeTitle}</h1><p>${safeMsg}</p></div></body></html>`
  );
}

app.get('/api/daget-open', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const ua = String(req.headers['user-agent'] || '');
  if (req.method === 'HEAD' || /TelegramBot|Twitterbot|facebookexternalhit|WhatsApp|Slackbot|Discordbot/i.test(ua)) {
    return res.status(200).type('html').send(renderDagetStatusHtml('DANA Kaget', 'Buka amplop langsung dari bot Telegram.'));
  }

  const parsed = verifyDagetOpenToken(req.query.t);
  if (!parsed) {
    return res.status(403).type('html').send(renderDagetStatusHtml('Link Tidak Valid', 'Link Dana Kaget tidak valid atau sudah kedaluwarsa.'));
  }

  try {
    await ensureRemoteReady();
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }

    if (String(parsed.userId) !== String(OWNER_ID)) {
      const activeBan = getActiveDagetBan(parsed.userId);
      if (activeBan) {
        return res.status(403).type('html').send(
          renderDagetStatusHtml(
            'Akun Di-Banned',
            `Akun kamu sedang di-banned dari klaim DANA Kaget sampai ${formatWib(new Date(Number(activeBan.banned_until)))}. Hubungi Owner Faiz (@istamina) untuk minta unban.`
          )
        );
      }
    }

    const opened = markDagetClaimOpened(parsed.dagetId, parsed.userId);
    if (!opened.ok) {
      if (opened.reason === 'already_opened') {
        return res.status(410).type('html').send(
          renderDagetStatusHtml(
            'Sudah Diklaim',
            'DANA KAGET SUDAH DI KLIK, 1 AKUN HANYA BISA CLAIM 1X'
          )
        );
      }
      return res.status(404).type('html').send(renderDagetStatusHtml('Tidak Ditemukan', 'Link Dana Kaget tidak ditemukan atau sudah berakhir.'));
    }

    const { claim, daget } = opened;
    if (!daget || !isValidDanaUrl(daget.dana_url)) {
      return res.status(400).type('html').send(renderDagetStatusHtml('Link Tidak Valid', 'Link Dana Kaget tidak valid.'));
    }

    const claimSlot = Number(claim.claim_slot || 0) || getDagetClaimCount(daget.id);
    const editTask = (async () => {
      if (bot && claim.chat_id && Number(claim.message_id || 0) > 0) {
        try {
          await bot.telegram.editMessageText(
            claim.chat_id,
            Number(claim.message_id),
            undefined,
            buildDagetClaimDoneText(daget.id, claimSlot, daget.max_slots),
            {
              parse_mode: 'HTML',
              link_preview_options: { is_disabled: true },
              disable_web_page_preview: true,
              reply_markup: { inline_keyboard: [] }
            }
          );
        } catch (err) {
          console.error(`[${formatWib()}] Failed editing daget claim msg:`, err && err.message ? err.message : err);
        }
      }
    })();

    const syncTask = isRemoteStoreConfigured()
      ? flushDbToRemote().catch(() => {})
      : Promise.resolve(scheduleRemoteSync());

    await Promise.race([
      Promise.allSettled([editTask, syncTask]),
      new Promise((resolve) => setTimeout(resolve, 4000))
    ]);

    return res.redirect(302, daget.dana_url);
  } catch (err) {
    console.error(`[${formatWib()}] daget-open error:`, err && err.message ? err.message : err);
    return res.status(500).type('html').send(renderDagetStatusHtml('Terjadi Kesalahan', 'Gagal membuka amplop Dana Kaget, coba ulangi lagi.'));
  }
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  return res.sendFile(path.join(__dirname, '..', 'web', 'index.html'));
});

// Telegram Bot Setup & TTL Caches (Prevents Telegram API rate limits during group spam)
const telegramHttpsAgent = new https.Agent({ keepAlive: false });
const bot = BOT_TOKEN
  ? new Telegraf(BOT_TOKEN, {
      handlerTimeout: IS_VERCEL ? 55000 : 120000,
      telegram: { agent: telegramHttpsAgent }
    })
  : null;

const userAdminCache = new Map();
const botAdminCache = new Map();
const groupMetaSyncCache = new Map();
const groupNoticeCooldown = new Map();
const memberTrackCache = new Map();
const gameWrongCooldown = new Map();
const infoChannelJoinCache = new Map();
const INFO_CHANNEL_USERNAME = '@spiderizbotinfo';
const GROUP_WELCOME_BOT_TEXT =
  `HALO SPIDERIZ BOT DISINI, ketik .menu untuk melihat semua menu\n` +
  `jangan lupa masuk ke channel info bot:\n` +
  `https://t.me/spiderizbotinfo\n` +
  `dan channel daftar giveaway:\n` +
  `https://t.me/giveawayspiderizbot\n` +
  `kalo bot error atau ga respon langsung hubungi owner @istamina atau lewat bot @faizdisinibot`;

async function isJoinedInfoChannel(ctx, userId, bypassCache = false) {
  if (ctx && isGroupChat(ctx)) return true;
  const uid = String(userId || '').trim();
  if (!uid || uid === OWNER_ID) return true;
  if (!bypassCache) {
    const cached = infoChannelJoinCache.get(uid);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }
  const numericUid = Number(uid);
  if (!Number.isFinite(numericUid) || numericUid <= 0) {
    return false;
  }

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const member = await Promise.race([
        ctx.telegram.getChatMember(INFO_CHANNEL_USERNAME, numericUid),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4500))
      ]);
      const st = member && member.status;
      const joined =
        st === 'creator' ||
        st === 'administrator' ||
        st === 'member' ||
        (st === 'restricted' && member.is_member !== false);

      if (joined) {
        infoChannelJoinCache.set(uid, { value: true, expiresAt: Date.now() + 30000 });
      } else {
        infoChannelJoinCache.delete(uid);
      }
      return joined;
    } catch (err) {
      lastErr = err;
      const desc = String((err && (err.description || err.message)) || '').toLowerCase();
      if (/user not found|member not found|participant_id_invalid|user_not_participant|user_id_invalid/.test(desc)) {
        infoChannelJoinCache.delete(uid);
        return false;
      }
      if (/member list is inaccessible|bot is not a member|chat_admin_required|not enough rights|channel_private/.test(desc)) {
        break;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  const errDesc = String((lastErr && (lastErr.description || lastErr.message)) || 'unknown');
  console.error(`[${formatWib()}] isJoinedInfoChannel failed for user ${uid} on ${INFO_CHANNEL_USERNAME}: ${errDesc}`);
  if (/member list is inaccessible|bot is not a member|chat_admin_required|not enough rights|channel_private|chat not found/i.test(errDesc)) {
    const warnKey = 'info_ch_admin_warn';
    const lastWarn = groupNoticeCooldown.get(warnKey) || 0;
    if (Date.now() - lastWarn > 3600000) {
      groupNoticeCooldown.set(warnKey, Date.now());
      ctx.telegram.sendMessage(
        OWNER_ID,
        `⚠️ PERINGATAN CHANNEL WAJIB (${INFO_CHANNEL_USERNAME})\n\nBot gagal mengecek keanggotaan user (${errDesc}). Pastikan SPIDERIZ BOT sudah menjadi ADMIN di channel ${INFO_CHANNEL_USERNAME} agar pengecekan join channel berjalan.`
      ).catch(() => {});
    }
  }
  infoChannelJoinCache.delete(uid);
  return false;
}

async function replyMustJoinInfoChannel(ctx) {
  const kb = Markup.inlineKeyboard([
    [Markup.button.url('📢 Masuk Channel Info Bot', 'https://t.me/spiderizbotinfo')],
    [Markup.button.callback('✅ Saya Sudah Masuk, Cek Sekarang', 'check_join_info')]
  ]);
  return ctx.reply(
    `⚠️ Wajib masuk ke channel info bot dulu sebelum memakai SPIDERIZ BOT!\n\n` +
    `Silahkan masuk ke https://t.me/spiderizbotinfo dulu, lalu klik tombol cek di bawah atau ketik .menu lagi.`,
    { ...kb, link_preview_options: { is_disabled: true } }
  );
}

// Concurrency semaphore for heavy commands (downloads/ffmpeg/AI) with timeout safety so hung tasks never leak slots
const MAX_HEAVY_CONCURRENT = 5;
let activeHeavyCount = 0;
const heavyWaitQueue = [];

async function withHeavyLock(fn, timeoutMs = 36000) {
  if (activeHeavyCount >= MAX_HEAVY_CONCURRENT) {
    await new Promise((resolve) => heavyWaitQueue.push(resolve));
  }
  activeHeavyCount++;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Task timeout')), timeoutMs))
    ]);
  } finally {
    activeHeavyCount--;
    if (heavyWaitQueue.length > 0 && activeHeavyCount < MAX_HEAVY_CONCURRENT) {
      const nextResolve = heavyWaitQueue.shift();
      if (nextResolve) nextResolve();
    }
  }
}

async function safeTelegramCall(fn, strippedFn = null) {
  try {
    return await fn();
  } catch (err) {
    const code = err && err.response && err.response.error_code;
    const msg = String((err && (err.description || err.message)) || '');

    if ((code === 400 && /message to (?:be )?repl(?:y|ied) not found|REPLY_MESSAGE_ID_INVALID|replied message not found|reply_parameters/i.test(msg)) && strippedFn) {
      return await safeTelegramCall(strippedFn, null);
    }

    if (code === 429 || /Too Many Requests|retry after/i.test(msg)) {
      const retrySec = Number((err && err.response && err.response.parameters && err.response.parameters.retry_after) || 2);
      const waitMs = Math.min(Math.max(1, retrySec) * 1000 + 250, 6000);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      try {
        return await fn();
      } catch (retryErr) {
        const retryCode = retryErr && retryErr.response && retryErr.response.error_code;
        const retryMsg = String((retryErr && (retryErr.description || retryErr.message)) || '');
        if ((retryCode === 400 || /message to be replied not found|REPLY_MESSAGE_ID_INVALID/i.test(retryMsg)) && strippedFn) {
          return await strippedFn();
        }
        throw retryErr;
      }
    }

    throw err;
  }
}

function invalidateGroupCaches(chatId) {
  const key = String(chatId);
  botAdminCache.delete(key);
  groupMetaSyncCache.delete(key);
  for (const k of userAdminCache.keys()) {
    if (k.startsWith(`${key}:`)) userAdminCache.delete(k);
  }
}

async function isGroupAdmin(ctx, userId = null) {
  if (!isGroupChat(ctx)) return false;
  if (!userId && ctx.message && ctx.message.sender_chat && String(ctx.message.sender_chat.id) === String(ctx.chat.id)) {
    return true;
  }
  const targetId = userId ? String(userId) : String(ctx.from.id);
  if (targetId === OWNER_ID) return true;
  const cacheKey = `${ctx.chat.id}:${targetId}`;
  const cached = userAdminCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  try {
    const member = await ctx.telegram.getChatMember(ctx.chat.id, Number(targetId));
    const isAdmin = Boolean(member && (member.status === 'administrator' || member.status === 'creator'));
    userAdminCache.set(cacheKey, { value: isAdmin, expiresAt: Date.now() + 60000 });
    return isAdmin;
  } catch (_) {
    userAdminCache.set(cacheKey, { value: false, expiresAt: Date.now() + 10000 });
    return false;
  }
}

async function isBotAdminInGroup(ctx) {
  if (!isGroupChat(ctx)) return true;
  const chatKey = String(ctx.chat.id);
  const cached = botAdminCache.get(chatKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const botId = (ctx.botInfo && ctx.botInfo.id) || (bot && bot.botInfo && bot.botInfo.id) || BOT_NUMERIC_ID || (await ctx.telegram.getMe()).id;
      const member = await ctx.telegram.getChatMember(ctx.chat.id, botId);
      const isAdmin = Boolean(member && (member.status === 'administrator' || member.status === 'creator'));
      botAdminCache.set(chatKey, { value: isAdmin, expiresAt: Date.now() + (isAdmin ? 120000 : 12000) });
      return isAdmin;
    } catch (_) {
      if (attempt === 0) await new Promise((r) => setTimeout(r, 200));
    }
  }
  // Do NOT poison-cache false when Telegram API temporarily hiccups
  return false;
}

function syncGroupMetadataNonBlocking(ctx, force = false) {
  if (!isGroupChat(ctx)) return null;
  const chatId = String(ctx.chat.id);
  const existing = getGroup(chatId, ctx.chat.title || 'Grup Telegram');
  const lastSync = groupMetaSyncCache.get(chatId) || 0;
  if (!force && Date.now() - lastSync < 5 * 60 * 1000) {
    return existing;
  }
  groupMetaSyncCache.set(chatId, Date.now());
  (async () => {
    try {
      let memberCount = null;
      let link = ctx.chat.username ? `https://t.me/${ctx.chat.username}` : null;
      try {
        memberCount = await ctx.telegram.getChatMembersCount(ctx.chat.id);
      } catch (_) {}
      if (!link && !existing.link) {
        try {
          link = await ctx.telegram.exportChatInviteLink(ctx.chat.id);
        } catch (_) {}
      }
      try {
        const admins = await ctx.telegram.getChatAdministrators(ctx.chat.id);
        for (const adm of admins) {
          if (adm && adm.user && !adm.user.is_bot) {
            upsertPassiveGroupMember(chatId, adm.user);
          }
        }
      } catch (_) {}
      getGroup(chatId, ctx.chat.title || existing.name, link, memberCount);
    } catch (_) {}
  })();
  return existing;
}

async function ensureGroupReady(ctx) {
  if (!isGroupChat(ctx)) return { ok: true, group: null };
  const chatId = String(ctx.chat.id);
  let grp = getGroup(chatId, ctx.chat.title || 'Grup Telegram');
  if (grp.is_approved !== 1) {
    setGroupApproved(chatId, true);
    grp = getGroup(chatId);
  }
  return { ok: true, group: grp };
}

async function findGroupTargetUser(ctx, argText = '', options = {}) {
  if (ctx.message && ctx.message.reply_to_message && ctx.message.reply_to_message.from) {
    const u = ctx.message.reply_to_message.from;
    if (isRealTelegramUser(u.id, u)) {
      return getUser(u.id, u);
    }
  }

  const resolveByUsername = async (rawUname) => {
    const uname = String(rawUname || '').replace(/^@+/, '').trim().toLowerCase();
    if (!uname) return null;
    const row = db.prepare('SELECT * FROM users WHERE LOWER(push_name) = ?').get(uname);
    if (row && isRealTelegramUser(row.id, row)) return row;
    const gm = db.prepare('SELECT * FROM group_members WHERE LOWER(username) = ? ORDER BY last_seen DESC LIMIT 1').get(uname);
    if (gm && isRealTelegramUser(gm.user_id, { name: gm.name, username: gm.username })) {
      return getUser(gm.user_id, { name: gm.name, username: gm.username });
    }
    try {
      const chatInfo = await ctx.telegram.getChat(`@${uname}`);
      if (chatInfo && chatInfo.id && chatInfo.type === 'private' && isRealTelegramUser(chatInfo.id, { ...chatInfo, username: chatInfo.username || uname })) {
        return getUser(chatInfo.id, {
          first_name: chatInfo.first_name || '',
          last_name: chatInfo.last_name || '',
          username: chatInfo.username || uname
        });
      }
    } catch (_) {}
    if (options.allowUsernameFallback && !uname.endsWith('bot')) {
      return { id: `@${uname}`, name: `@${uname}`, push_name: uname, is_username_only: true };
    }
    return null;
  };

  const entities = ctx.message && ctx.message.entities ? ctx.message.entities : [];
  for (const ent of entities) {
    if (ent.type === 'text_mention' && ent.user && isRealTelegramUser(ent.user.id, ent.user)) {
      return getUser(ent.user.id, ent.user);
    }
    if (ent.type === 'mention' && ctx.message && ctx.message.text) {
      const uname = ctx.message.text.slice(ent.offset + 1, ent.offset + ent.length);
      const found = await resolveByUsername(uname);
      if (found) return found;
    }
  }
  const tokens = String(argText || '').trim().split(/\s+/);
  for (const tok of tokens) {
    const clean = tok.replace(/^@/, '').trim().toLowerCase();
    if (!clean) continue;
    if (/^\d+$/.test(clean)) {
      const byId = db.prepare('SELECT * FROM users WHERE id = ?').get(clean);
      if (byId) return byId;
      try {
        const cm = await ctx.telegram.getChatMember(ctx.chat.id, Number(clean));
        if (cm && cm.user && isRealTelegramUser(cm.user.id, cm.user)) {
          return getUser(cm.user.id, cm.user);
        }
      } catch (_) {}
      return { id: clean, name: `User ${clean}`, push_name: '' };
    }
    const found = await resolveByUsername(clean);
    if (found) return found;
    const byName = db.prepare('SELECT * FROM users WHERE LOWER(name) = ? LIMIT 1').get(clean);
    if (byName) return byName;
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
      const shouldInjectReply = Boolean(isGroupChat(ctx) && ctx.message && ctx.message.message_id);
      const origMsgId = shouldInjectReply ? ctx.message.message_id : null;
      const injectReplyParam = (extra = {}) => {
        const base = extra && typeof extra === 'object' ? { ...extra } : {};
        if (shouldInjectReply && !base.reply_parameters && !base.reply_to_message_id) {
          base.reply_parameters = { message_id: origMsgId, allow_sending_without_reply: true };
        }
        return base;
      };
      const stripReplyParam = (extra = {}) => {
        if (!extra || typeof extra !== 'object') return extra;
        const copy = { ...extra };
        delete copy.reply_parameters;
        delete copy.reply_to_message_id;
        return copy;
      };
      const refreshStreamPayload = (p) => {
        if (p && typeof p === 'object' && p.source && typeof p.source.pipe === 'function' && typeof p.source.path === 'string') {
          try { if (!p.source.destroyed) p.source.destroy(); } catch (_) {}
          return { ...p, source: fs.createReadStream(p.source.path) };
        }
        return p;
      };
      const wrapReplyMethod = (origFn) => (payload, extra) => {
        let firstCall = true;
        const getPayload = () => {
          if (firstCall) {
            firstCall = false;
            return payload;
          }
          return refreshStreamPayload(payload);
        };
        return safeTelegramCall(
          () => origFn(getPayload(), injectReplyParam(extra)),
          () => origFn(getPayload(), stripReplyParam(extra))
        );
      };

      ctx.reply = wrapReplyMethod(ctx.reply.bind(ctx));
      ctx.replyWithPhoto = wrapReplyMethod(ctx.replyWithPhoto.bind(ctx));
      ctx.replyWithVideo = wrapReplyMethod(ctx.replyWithVideo.bind(ctx));
      ctx.replyWithAudio = wrapReplyMethod(ctx.replyWithAudio.bind(ctx));
      ctx.replyWithSticker = wrapReplyMethod(ctx.replyWithSticker.bind(ctx));
      ctx.replyWithDocument = wrapReplyMethod(ctx.replyWithDocument.bind(ctx));
      ctx.replyWithMediaGroup = wrapReplyMethod(ctx.replyWithMediaGroup.bind(ctx));

      if (ctx.message && ctx.message.is_automatic_forward) {
        captureDaduDiscussionForward(ctx.message);
      }
      if (ctx.from) {
        const senderChat = ctx.message && ctx.message.sender_chat;
        const isChannelOrAnonSender = Boolean(
          senderChat && (senderChat.type === 'channel' || [136817688, 1087968824, 777000].includes(Number(ctx.from.id)))
        );
        if (!isChannelOrAnonSender && isRealTelegramUser(ctx.from.id, ctx.from)) {
          const prevUser = db.prepare('SELECT id, used_private, used_group FROM users WHERE id = ?').get(String(ctx.from.id));
          ctx.state.isNewUser = !prevUser;
          ctx.state.wasUsedPrivateBefore = Boolean(prevUser && Number(prevUser.used_private || 0) === 1);
          const chatType = ctx.chat && ctx.chat.type ? ctx.chat.type : 'private';
          ctx.state.dbUser = markUserChatUsage(ctx.from.id, chatType, ctx.from, Boolean(ctx.message));
        } else {
          ctx.state.isNewUser = false;
          ctx.state.wasUsedPrivateBefore = true;
          ctx.state.dbUser = getUser(ctx.from.id, ctx.from);
        }
        if (ctx.message) {
          const msgTxt = ctx.message.text || ctx.message.caption || '';
          if (!isGroupChat(ctx) || msgTxt.startsWith('.')) {
            const chatLabel = isGroupChat(ctx) ? `GRUP:${ctx.chat.title || ctx.chat.id}` : 'PRIBADI';
            console.log(`[${formatWib()}] [${chatLabel}] ${plainTelegramName(ctx.from)} (${ctx.from.id}): ${msgTxt || ctx.updateType}`);
          }
        }
      }
      if (isGroupChat(ctx) && ctx.from && !ctx.from.is_bot) {
        const trackKey = `${ctx.chat.id}:${ctx.from.id}`;
        const cachedTrack = memberTrackCache.get(trackKey);
        const curName = plainTelegramName(ctx.from);
        const curUname = ctx.from.username || '';
        const nowTs = Date.now();
        if (!cachedTrack || cachedTrack.expiresAt <= nowTs || cachedTrack.name !== curName || cachedTrack.username !== curUname) {
          memberTrackCache.set(trackKey, { name: curName, username: curUname, expiresAt: nowTs + 60000 });
          trackGroupMember(ctx.chat.id, ctx.from);
        }
        const replyFrom = ctx.message && ctx.message.reply_to_message && ctx.message.reply_to_message.from;
        if (replyFrom && !replyFrom.is_bot && String(replyFrom.id) !== String(ctx.from.id)) {
          upsertPassiveGroupMember(ctx.chat.id, replyFrom);
        }
        const ents = ctx.message && Array.isArray(ctx.message.entities) ? ctx.message.entities : [];
        for (const ent of ents) {
          if (ent && ent.type === 'text_mention' && ent.user && !ent.user.is_bot) {
            upsertPassiveGroupMember(ctx.chat.id, ent.user);
          }
        }
        syncGroupMetadataNonBlocking(ctx);
      }
    } catch (e) {
      console.error(`[${formatWib()}] Middleware error:`, e.message);
    }
    try {
      await next();
    } finally {
      scheduleRemoteSync();
    }
  });

  async function handleReferralStart(ctx, rawPayload) {
    if (!ctx || !ctx.from || isGroupChat(ctx)) return false;
    if (ctx.state && ctx.state.refHandled) return true;
    const payload = String(rawPayload || '').trim();
    const refMatch = payload.match(/^ref_(\d+)$/i);
    if (!refMatch) return false;
    if (ctx.state) ctx.state.refHandled = true;

    const inviterId = refMatch[1];
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }
    if (!isEventActive()) {
      console.log(`[${formatWib()}] Referral ignored (event inactive): inviter=${inviterId}, invited=${ctx.from.id}`);
      return false;
    }
    if (String(inviterId) === String(ctx.from.id)) {
      console.log(`[${formatWib()}] Referral ignored (self_invite): user=${ctx.from.id}`);
      return false;
    }
    if (String(inviterId) === String(OWNER_ID)) {
      console.log(`[${formatWib()}] Referral ignored (owner_excluded): inviter=${inviterId}, invited=${ctx.from.id}`);
      if (isOwner(ctx)) {
        await ctx.reply('ℹ️ Link undangan owner tidak dihitung (owner hanya bisa klik link user lain untuk membantu).').catch(() => {});
      }
      return false;
    }

    // Ensure valid non-owner inviter exists locally even if remote sync raced on serverless cold start
    if (!db.prepare('SELECT id FROM users WHERE id = ?').get(String(inviterId))) {
      try {
        const inviterChat = await ctx.telegram.getChat(inviterId);
        if (inviterChat && inviterChat.type === 'private' && !inviterChat.is_bot) {
          getUser(inviterId, inviterChat);
        }
      } catch (_) {}
    }

    const invRes = recordEventInvite(inviterId, ctx.from.id, ctx.from);
    if (!invRes.ok) {
      console.log(`[${formatWib()}] Referral ignored (${invRes.reason}): inviter=${inviterId}, invited=${ctx.from.id}`);
      return false;
    }

    const friendLabel = ctx.from.username
      ? `@${String(ctx.from.username).replace(/^@+/, '')}`
      : plainTelegramName(ctx.from);
    const notifText =
      `KAMU BERHASIL UNDANG TEMAN ${friendLabel}\n\n` +
      `jangan lupa yang di hitung hanya teman sah:\n` +
      `1. teman yang di undang wajib ketik .menu\n` +
      `2. teman yang di undang wajib main game minimal 5x\n` +
      `3. teman yang di undang wajib punya minimal 500 coin\n\n` +
      `kalo 3 syarat tidak terpenuhi maka undangan teman tidak sah, klik /invite untuk melihat daftar teman yang sah dan tidak sah`;

    try {
      await ctx.telegram.sendMessage(inviterId, notifText);
      console.log(`[${formatWib()}] Referral notification sent: inviter=${inviterId}, invited=${ctx.from.id} (${friendLabel}), event=#${invRes.eventId}`);
    } catch (err) {
      console.error(`[${formatWib()}] Failed sending referral notification to ${inviterId}:`, err && err.message ? err.message : err);
    }

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch((err) => {
        console.error(`[${formatWib()}] Failed flushing referral invite to remote:`, err && err.message ? err.message : err);
      });
    } else {
      scheduleRemoteSync();
    }
    return true;
  }

  function getBotDagetLink(dagetId) {
    const cleanUname = String((bot && bot.botInfo && bot.botInfo.username) || botUsername || 'spideriz_bot').replace(/^@+/, '').trim() || 'spideriz_bot';
    return `https://t.me/${cleanUname}?start=daget_${String(dagetId)}`;
  }

  function formatDagetBanRemaining(bannedUntil) {
    const ms = Math.max(0, Number(bannedUntil || 0) - Date.now());
    const totalHours = Math.ceil(ms / (60 * 60 * 1000));
    if (totalHours >= 24) {
      const days = Math.floor(totalHours / 24);
      const hours = totalHours % 24;
      return hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`;
    }
    const mins = Math.ceil(ms / (60 * 1000));
    if (mins >= 60) return `${Math.ceil(mins / 60)} jam`;
    return `${Math.max(1, mins)} menit`;
  }

  function buildDagetBanUserNotice(ban) {
    const untilText = formatWib(new Date(Number(ban.banned_until || 0)));
    const remainingText = formatDagetBanRemaining(ban.banned_until);
    const reasonLine = ban.reason ? `\n📝 Alasan: ${escapeHtml(ban.reason)}` : '';
    const text =
      `🚫 <b>KAMU DI-BANNED DARI DANA KAGET</b>\n\n` +
      `Akun kamu sementara diblokir dari klaim DANA Kaget selama <b>3 hari</b>.${reasonLine}\n` +
      `⏳ Berakhir: <b>${escapeHtml(untilText)}</b> (sisa ±${remainingText})\n\n` +
      `Kalau ingin segera dibuka lebih cepat, silakan minta buka banned ke <b>Owner Faiz (@istamina)</b> lewat tombol <b>Minta Unban</b> di bawah.`;
    const extra = {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      disable_web_page_preview: true,
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('🙏 Minta Unban', `daget_unban_req_${ban.user_id}`),
          Markup.button.callback('Abaikan', `daget_unban_ignore_${ban.user_id}`)
        ]
      ])
    };
    return { text, extra };
  }

  function buildDagetBanListText() {
    const bans = listActiveDagetBans();
    if (bans.length === 0) {
      return '📋 Saat ini tidak ada user yang sedang di-banned dari DANA Kaget.';
    }
    const lines = bans.slice(0, 20).map((b, i) => {
      const uname = b.username ? ` (@${String(b.username).replace(/^@+/, '')})` : '';
      return `${i + 1}. <b>${escapeHtml(b.user_name || 'Pengguna')}</b>${escapeHtml(uname)} — <code>${escapeHtml(b.user_id)}</code> (sisa ${formatDagetBanRemaining(b.banned_until)})`;
    });
    return `🚫 <b>Daftar Banned DANA Kaget (${bans.length}):</b>\n\n${lines.join('\n')}`;
  }

  function parseDagetRequiredChannel(rawInput) {
    const raw = String(rawInput || '').trim();
    if (!raw) return { ok: false, reason: 'empty' };
    if (/t\.me\/(\+|joinchat\/)/i.test(raw)) {
      return { ok: false, reason: 'private_invite' };
    }
    let username = '';
    const urlMatch = raw.match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{4,32})(?:\/|\?|$)/i);
    if (urlMatch) {
      username = urlMatch[1];
    } else if (/^@?[a-zA-Z0-9_]{4,32}$/.test(raw)) {
      username = raw.replace(/^@+/, '');
    } else {
      return { ok: false, reason: 'invalid' };
    }
    const lower = username.toLowerCase();
    if (['joinchat', 'addstickers', 'share', 'proxy', 'socks', 'c', 's', 'iv', 'msg'].includes(lower)) {
      return { ok: false, reason: 'invalid' };
    }
    const chatId = `@${username}`;
    const url = `https://t.me/${username}`;
    const display = raw.startsWith('@') ? chatId : (/t\.me\//i.test(raw) ? url : chatId);
    return { ok: true, chatId, username, url, display };
  }

  async function checkUserJoinedDagetChannel(telegram, channelChatId, userId) {
    const uid = Number(userId);
    if (!channelChatId || !Number.isFinite(uid)) {
      return { ok: false, reason: 'check_failed' };
    }
    try {
      const member = await telegram.getChatMember(channelChatId, uid);
      const st = member && member.status;
      if (['member', 'administrator', 'creator'].includes(st)) {
        return { ok: true };
      }
      if (st === 'restricted' && member.is_member === true) {
        return { ok: true };
      }
      return { ok: false, reason: 'not_member' };
    } catch (err) {
      const desc = String((err && (err.description || err.message)) || '').toLowerCase();
      if (/user not found|member not found|participant_id_invalid|user_not_participant/.test(desc)) {
        return { ok: false, reason: 'not_member' };
      }
      console.error(`[${formatWib()}] Daget channel check failed for ${channelChatId} / ${uid}:`, desc);
      return { ok: false, reason: 'check_failed' };
    }
  }

  async function handleDagetStart(ctx, rawPayload) {
    if (!ctx || !ctx.from || isGroupChat(ctx)) return false;
    if (ctx.state && ctx.state.dagetHandled) return true;
    const payload = String(rawPayload || '').trim();
    const match = payload.match(/^daget_(\d+)$/i);
    if (!match) return false;
    if (ctx.state) ctx.state.dagetHandled = true;

    const dagetId = parseInt(match[1], 10);
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }

    const noPreviewOpts = { link_preview_options: { is_disabled: true }, disable_web_page_preview: true };
    if (!isOwner(ctx)) {
      const activeBan = getActiveDagetBan(ctx.from.id);
      if (activeBan) {
        const notice = buildDagetBanUserNotice(activeBan);
        await ctx.reply(notice.text, notice.extra);
        return true;
      }
    }

    const dgCheck = getDaget(dagetId);
    if (!dgCheck) {
      await ctx.reply('❌ Link Dana Kaget tidak ditemukan atau sudah tidak berlaku.', noPreviewOpts);
      return true;
    }
    if (hasClaimedDaget(dagetId, ctx.from.id)) {
      await ctx.reply('⚠️ Kamu sudah pernah mengklaim Dana Kaget ini! 1 akun hanya bisa claim 1 kali.', noPreviewOpts);
      return true;
    }
    if (dgCheck.status === 'finished' || getDagetClaimCount(dagetId) >= Number(dgCheck.max_slots || 1)) {
      await ctx.reply('😔 Maaf, slot Dana Kaget ini sudah habis!', noPreviewOpts);
      return true;
    }

    if (dgCheck.required_channel) {
      const chChatId = String(dgCheck.required_channel).trim();
      const chLabel = String(dgCheck.required_channel_label || chChatId).trim();
      const chParsed = parseDagetRequiredChannel(chChatId);
      const chUrl = chParsed.ok ? chParsed.url : `https://t.me/${chChatId.replace(/^@+/, '')}`;
      const joined = await checkUserJoinedDagetChannel(ctx.telegram, chChatId, ctx.from.id);
      if (!joined.ok) {
        const failText = joined.reason === 'check_failed'
          ? `⚠️ <b>Gagal memverifikasi status subscribe!</b>\n\n` +
            `DANA Kaget ini khusus subscriber channel <b>${escapeHtml(chLabel)}</b>.\n` +
            `Pastikan kamu sudah subscribe channel tersebut dan pembuat DANA Kaget sudah menjadikan bot sebagai admin channel.`
          : `❌ <b>Gagal claim DANA Kaget!</b>\n\n` +
            `DANA Kaget ini khusus untuk subscriber channel <b>${escapeHtml(chLabel)}</b>.\n` +
            `Silakan subscribe/join channel dulu, lalu klik tombol <b>Sudah Subs, Claim Sekarang</b> di bawah.`;
        await ctx.reply(failText, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          disable_web_page_preview: true,
          ...Markup.inlineKeyboard([
            [Markup.button.url('📢 Join Channel', chUrl)],
            [Markup.button.callback('✅ Sudah Subs, Claim Sekarang', `daget_retry_${dagetId}`)]
          ])
        });
        return true;
      }
    }

    const res = claimDagetAtomically(dagetId, ctx.from.id, ctx.from);
    if (!res.ok) {
      if (res.reason === 'already_claimed') {
        await ctx.reply('⚠️ Kamu sudah pernah mengklaim Dana Kaget ini! 1 akun hanya bisa claim 1 kali.', noPreviewOpts);
        return true;
      }
      if (res.reason === 'full') {
        await ctx.reply('😔 Maaf, slot Dana Kaget ini sudah habis!', noPreviewOpts);
        return true;
      }
      await ctx.reply('❌ Link Dana Kaget tidak ditemukan atau sudah tidak berlaku.', noPreviewOpts);
      return true;
    }

    const dg = res.daget;
    const claimText =
      `🎁 <b>DANA KAGET #${dg.id}</b>\n\n` +
      `Berhasil diklaim! Slot kamu: <b>${res.count}/${dg.max_slots}</b>\n` +
      `🔒 <i>Pesan ini dilindungi: tidak bisa disalin, diteruskan, atau di-screenshot.</i>\n\n` +
      `Klik tombol di bawah untuk langsung membuka amplop di aplikasi DANA:`;

    const publicBase = resolvePublicBaseUrl();
    const openToken = signDagetOpenToken(dg.id, ctx.from.id);
    const buttonUrl = publicBase
      ? `${publicBase}/api/daget-open?t=${encodeURIComponent(openToken)}`
      : dg.dana_url;

    const sentClaim = await ctx.reply(claimText, {
      parse_mode: 'HTML',
      protect_content: true,
      link_preview_options: { is_disabled: true },
      disable_web_page_preview: true,
      ...Markup.inlineKeyboard([
        [Markup.button.url('🎁 Buka Amplop DANA Kaget', buttonUrl)]
      ])
    });

    if (sentClaim && sentClaim.message_id && sentClaim.chat && sentClaim.chat.id !== undefined) {
      setDagetClaimMessage(dg.id, ctx.from.id, sentClaim.chat.id, sentClaim.message_id);
    }

    const claimerUname = ctx.from.username
      ? ` (@${String(ctx.from.username).replace(/^@+/, '')})`
      : '';
    const slotNote = res.isFull
      ? '🔴 Slot sudah habis!'
      : `🟢 Sisa slot: ${res.remaining}`;
    const creatorNotif =
      `🎁 <b>ADA YANG CLAIM DANA KAGET #${dg.id}!</b>\n\n` +
      `👤 User: <b>${escapeHtml(plainTelegramName(ctx.from))}</b>${escapeHtml(claimerUname)}\n` +
      `🆔 ID: <code>${escapeHtml(String(ctx.from.id))}</code>\n` +
      `📊 Slot Terpakai: <b>${res.count}/${dg.max_slots}</b>\n` +
      `${slotNote}`;
    const creatorOpts = {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      disable_web_page_preview: true
    };
    if (String(ctx.from.id) !== String(OWNER_ID)) {
      Object.assign(creatorOpts, Markup.inlineKeyboard([
        [Markup.button.callback('🚫 BANNED', `daget_ban_${dg.id}_${ctx.from.id}`)]
      ]));
    }
    try {
      await ctx.telegram.sendMessage(dg.creator_id, creatorNotif, creatorOpts);
    } catch (err) {
      console.error(`[${formatWib()}] Failed sending daget claim notification to ${dg.creator_id}:`, err && err.message ? err.message : err);
    }

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
    return true;
  }

  bot.action(/^daget_retry_(\d+)$/, async (ctx) => {
    const dagetId = Number(ctx.match[1]);
    await ctx.answerCbQuery('Mengecek status subscribe...').catch(() => {});
    if (ctx.state) ctx.state.dagetHandled = false;
    await handleDagetStart(ctx, `daget_${dagetId}`).catch((err) => {
      console.error(`[${formatWib()}] daget_retry error:`, err && err.message ? err.message : err);
    });
  });

  bot.action(/^daget_ban_(\d+)_(\d+)$/, async (ctx) => {
    const dagetId = Number(ctx.match[1]);
    const targetUserId = String(ctx.match[2]);
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }
    const dg = getDaget(dagetId);
    if (!isOwner(ctx) && (!dg || String(dg.creator_id) !== String(ctx.from.id))) {
      return ctx.answerCbQuery('Hanya pembuat DANA Kaget atau owner yang bisa banned user ini!', { show_alert: true });
    }
    if (targetUserId === String(OWNER_ID)) {
      return ctx.answerCbQuery('Owner tidak bisa di-banned!', { show_alert: true });
    }
    const ban = banDagetUser(targetUserId, {}, {
      bannedBy: ctx.from.id,
      dagetId,
      reason: `Dilaporkan dari DANA Kaget #${dagetId}`
    });
    if (!ban) {
      return ctx.answerCbQuery('Gagal memproses banned.', { show_alert: true });
    }
    await ctx.answerCbQuery('User berhasil di-banned selama 3 hari!', { show_alert: true }).catch(() => {});
    try {
      const origText = (ctx.callbackQuery.message && ctx.callbackQuery.message.text) || '';
      await ctx.editMessageText(
        `${escapeHtml(origText)}\n\n🚫 <b>User ini sudah di-banned dari DANA Kaget selama 3 hari.</b>`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [] }
        }
      );
    } catch (_) {}

    const notice = buildDagetBanUserNotice(ban);
    try {
      await ctx.telegram.sendMessage(targetUserId, notice.text, notice.extra);
    } catch (err) {
      console.error(`[${formatWib()}] Failed sending daget ban notice to ${targetUserId}:`, err && err.message ? err.message : err);
    }

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
  });

  bot.action(/^daget_unban_ignore_(\d+)$/, async (ctx) => {
    const targetUserId = String(ctx.match[1]);
    if (String(ctx.from.id) !== targetUserId && !isOwner(ctx)) {
      return ctx.answerCbQuery('Tombol ini bukan untuk kamu.', { show_alert: true });
    }
    await ctx.answerCbQuery('Pesan diabaikan.').catch(() => {});
    try {
      const origText = (ctx.callbackQuery.message && ctx.callbackQuery.message.text) || '';
      await ctx.editMessageText(
        `${escapeHtml(origText)}\n\nℹ️ <i>Pesan diabaikan. Masa banned 3 hari tetap berjalan.</i>`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [] }
        }
      );
    } catch (_) {}
  });

  bot.action(/^daget_unban_req_(\d+)$/, async (ctx) => {
    const targetUserId = String(ctx.match[1]);
    if (String(ctx.from.id) !== targetUserId) {
      return ctx.answerCbQuery('Tombol ini hanya untuk akun yang di-banned.', { show_alert: true });
    }
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }
    const activeBan = getActiveDagetBan(targetUserId);
    if (!activeBan) {
      await ctx.answerCbQuery('Akun kamu sudah tidak di-banned.', { show_alert: true }).catch(() => {});
      try {
        await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
      } catch (_) {}
      return;
    }
    setSetting(`daget_unban_pending:${targetUserId}`, JSON.stringify({ ts: Date.now() }));
    await ctx.answerCbQuery('Ketik alasan unban kamu sekarang.').catch(() => {});
    try {
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
    } catch (_) {}
    await ctx.reply(
      '✍️ Silakan ketik <b>alasan kenapa akun kamu harus di-unban</b> dari DANA Kaget:\n\n<i>(Ketik /cancel jika ingin membatalkan)</i>',
      { parse_mode: 'HTML' }
    );
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
  });

  bot.action(/^daget_owner_unban_(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Hanya Owner Faiz yang bisa melakukan ini!', { show_alert: true });
    }
    const targetUserId = String(ctx.match[1]);
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }
    const res = unbanDagetUser(targetUserId);
    await ctx.answerCbQuery(res.existed ? 'User berhasil di-unban!' : 'User sudah tidak dalam masa ban.', { show_alert: true }).catch(() => {});
    try {
      const origText = (ctx.callbackQuery.message && ctx.callbackQuery.message.text) || '';
      await ctx.editMessageText(
        `${escapeHtml(origText)}\n\n✅ <b>USER SUDAH DI-UNBAN OLEH OWNER FAIZ</b>`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [] }
        }
      );
    } catch (_) {}
    try {
      await ctx.telegram.sendMessage(
        targetUserId,
        '✅ <b>Kabar baik!</b> Banned DANA Kaget akun kamu sudah dibuka oleh <b>Owner Faiz (@istamina)</b>. Sekarang kamu bisa klaim DANA Kaget lagi!',
        { parse_mode: 'HTML' }
      );
    } catch (_) {}
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
  });

  bot.action(/^daget_owner_keepban_(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Hanya Owner Faiz yang bisa melakukan ini!', { show_alert: true });
    }
    const targetUserId = String(ctx.match[1]);
    await ctx.answerCbQuery('Permohonan unban ditolak, banned tetap aktif.', { show_alert: true }).catch(() => {});
    try {
      const origText = (ctx.callbackQuery.message && ctx.callbackQuery.message.text) || '';
      await ctx.editMessageText(
        `${escapeHtml(origText)}\n\n🚫 <b>PERMOHONAN DITOLAK — BANNED TETAP AKTIF</b>`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [] }
        }
      );
    } catch (_) {}
    try {
      await ctx.telegram.sendMessage(
        targetUserId,
        '🚫 Permohonan unban DANA Kaget kamu ditolak oleh Owner Faiz. Masa banned 3 hari tetap berjalan sampai selesai.',
        { parse_mode: 'HTML' }
      );
    } catch (_) {}
  });

  bot.start(async (ctx, next) => {
    if (isPrivateBotBlocked(ctx)) {
      return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
    }
    let payload = String(ctx.startPayload || '').trim();
    if (!payload && ctx.message && typeof ctx.message.text === 'string') {
      const m = ctx.message.text.match(/^\/start(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
      if (m) payload = String(m[1] || '').trim();
    }
    if (/^gw_\d+$/i.test(payload)) {
      return next();
    }
    if (/^daget_\d+$/i.test(payload)) {
      await handleDagetStart(ctx, payload).catch((err) => {
        console.error(`[${formatWib()}] bot.start daget error:`, err && err.message ? err.message : err);
      });
      return;
    }
    if (/^ref_\d+$/i.test(payload)) {
      await handleReferralStart(ctx, payload).catch((err) => {
        console.error(`[${formatWib()}] bot.start referral error:`, err && err.message ? err.message : err);
      });
      return ctx.reply(WELCOME_TEXT, { link_preview_options: { is_disabled: true } });
    }
    if (payload.toLowerCase() === 'quiz') {
      return handleQuizCommand(ctx, botUsername);
    }
    if (payload.toLowerCase() === 'dadu') {
      return handleDaduCommand(ctx, botUsername);
    }
    return ctx.reply(WELCOME_TEXT, { link_preview_options: { is_disabled: true } });
  });

  bot.action('check_join_info', async (ctx) => {
    try {
      infoChannelJoinCache.delete(String(ctx.from.id));
      const joined = await isJoinedInfoChannel(ctx, ctx.from.id, true);
      if (!joined) {
        return ctx.answerCbQuery('Kamu belum masuk ke @spiderizbotinfo! Masuk dulu lalu tekan cek lagi.', { show_alert: true });
      }
      await ctx.answerCbQuery('✅ Berhasil! Kamu sudah masuk @spiderizbotinfo.', { show_alert: false });
      const freshUser = getUser(ctx.from.id, ctx.from);
      const menuText = getMainMenu(freshUser, isOwner(ctx));
      try {
        await ctx.editMessageText(`✅ Berhasil! Kamu sudah masuk https://t.me/spiderizbotinfo.\n\n${menuText}`, {
          link_preview_options: { is_disabled: true }
        });
      } catch (_) {
        await ctx.reply(menuText).catch(() => {});
      }
    } catch (e) {
      console.error(`[${formatWib()}] check_join_info error:`, e.message);
    }
  });

  function buildLeaderboardPaginationKeyboard(prefix, page, totalPages) {
    const nav = [];
    if (page > 1) nav.push(Markup.button.callback('⬅️ Sebelumnya', `${prefix}:${page - 1}`));
    if (page < totalPages) nav.push(Markup.button.callback('Selanjutnya ➡️', `${prefix}:${page + 1}`));
    return nav.length > 0 ? Markup.inlineKeyboard([nav]) : {};
  }

  const DEFAULT_EVENT_DESC =
    `Ajak teman pakai link pribadimu. User baru/lama boleh ikut (wajib klik link & ulangi syarat).`;

  function getBotReferralLink(userId) {
    const cleanUname = String((bot && bot.botInfo && bot.botInfo.username) || botUsername || 'spideriz_bot').replace(/^@+/, '').trim() || 'spideriz_bot';
    return `https://t.me/${cleanUname}?start=ref_${String(userId)}`;
  }

  function isEventActive() {
    return getSetting('event_active', '0') === '1';
  }

  function isEventVisible() {
    return getSetting('event_visible', '0') === '1';
  }

  function getEventDescription() {
    const custom = String(getSetting('event_text', '') || '').trim();
    return custom || DEFAULT_EVENT_DESC;
  }

  function buildEventBroadcastMessage(targetUserId) {
    const refLink = getBotReferralLink(targetUserId);
    const isTargetOwner = String(targetUserId) === String(OWNER_ID);
    const linkSection = isTargetOwner
      ? `ℹ️ Link owner tidak dihitung (owner hanya bisa bantu klik link user lain).`
      : `🔗 Link kamu:\n${refLink}\n\n👥 /invite — Cek teman\n🏆 .leaderboardinvite — Klasemen`;
    return (
      `🟢 EVENT SEDANG BERLANGSUNG\n\n` +
      `${getEventDescription()}\n\n` +
      `📌 Syarat Teman Sah:\n` +
      `1. Ketik .menu\n` +
      `2. Main game min ${EVENT_MIN_GAMES}x\n` +
      `3. Saldo min ${EVENT_MIN_COIN} coin\n\n` +
      `⚠️ Belum lengkap = tidak sah. Blokir bot = berkurang.\n\n` +
      `${linkSection}`
    );
  }

  function renderEventView(userId, isOwnerView = false) {
    const active = isEventActive();
    const currentEv = getCurrentEvent();
    const history = getEventHistory(10);

    const listBlock = history.length > 0
      ? history.map((eh, idx) => {
          const isLive = eh.status === 'active' && active;
          const statusText = isLive ? '🟢 EVENT SEDANG BERLANGSUNG' : '🔴 EVENT SELESAI';
          let tot = Number(eh.total_invited || 0);
          let val = Number(eh.total_valid || 0);
          let inv = Number(eh.total_invalid || 0);
          let leader = eh.winner_summary || 'Belum ada';
          if (isLive) {
            const liveStats = getEventInviteStats(eh.id);
            const liveLb = getInviteLeaderboard(eh.id);
            tot = liveStats.totalInvited;
            val = liveStats.totalValid;
            inv = liveStats.totalInvalid;
            leader = liveLb.length > 0
              ? `${liveLb[0].name}${liveLb[0].push_name ? ` (@${liveLb[0].push_name})` : ''} — ${liveLb[0].valid_count} sah`
              : 'Belum ada';
          }
          const leaderLabel = isLive ? 'Pemimpin' : 'Pemenang';
          return (
            `<b>${idx + 1}. Event #${eh.id} — ${escapeHtml(eh.title || 'Event Undang Teman')}</b>\n` +
            `${statusText}\n` +
            `👥 Total: ${tot.toLocaleString('id-ID')} (Sah: ${val.toLocaleString('id-ID')} | Tidak Sah: ${inv.toLocaleString('id-ID')})\n` +
            `🏆 ${leaderLabel}: ${escapeHtml(leader)}`
          );
        }).join('\n\n')
      : 'Belum ada event (0 event).';

    let bodyBlock = '';
    if (active) {
      const evNum = currentEv ? ` #${currentEv.id}` : '';
      const hiddenBadge = isOwnerView && !isEventVisible() ? ' 🔒' : '';
      const userFooter = isOwnerView
        ? `ℹ️ <i>Owner tidak ikut lomba (hanya bisa bantu klik link user lain).</i>\n🏆 .leaderboardinvite — Klasemen`
        : `🔗 <b>Link Kamu:</b>\n<code>${escapeHtml(getBotReferralLink(userId))}</code>\n\n` +
          `👥 /invite — Cek teman sah &amp; tidak sah\n` +
          `🏆 .leaderboardinvite — Klasemen`;
      bodyBlock =
        `<b>Info Event${evNum}${hiddenBadge}</b>\n` +
        `${escapeHtml(getEventDescription())}\n\n` +
        `<b>Syarat Teman Sah:</b>\n` +
        `1. Wajib ketik .menu\n` +
        `2. Main game min ${EVENT_MIN_GAMES}x\n` +
        `3. Saldo min ${EVENT_MIN_COIN} coin\n` +
        `<i>Belum lengkap = tidak sah. Blokir bot = berkurang.</i>\n\n` +
        `${userFooter}`;
    } else {
      bodyBlock = `Belum ada event yang sedang berlangsung.`;
    }

    const ownerBlock = isOwnerView
      ? `\n\n──────────\n` +
        `⚙️ <b>Owner:</b>\n` +
        `• .eventon — Buka ke semua user\n` +
        `• .eventoff — Sembunyikan (owner only)\n` +
        `• .eventend1 — Akhiri event jadi selesai\n` +
        `• .eventbc — Broadcast event\n` +
        `• .event &lt;teks&gt; — Ubah info event`
      : '';

    return {
      text:
        `📋 <b>DAFTAR EVENT</b>\n\n` +
        `${listBlock}\n\n` +
        `──────────\n` +
        `${bodyBlock}${ownerBlock}`,
      extra: { parse_mode: 'HTML', link_preview_options: { is_disabled: true } }
    };
  }

  function sortLeaderboardUsers(list) {
    return list.sort((a, b) => {
      const ownDiff = Number(String(b.id) === OWNER_ID || b.is_owner === 1) - Number(String(a.id) === OWNER_ID || a.is_owner === 1);
      if (ownDiff !== 0) return ownDiff;
      const coinDiff = Number(b.coin || 0) - Number(a.coin || 0);
      if (coinDiff !== 0) return coinDiff;
      const postDiff = Number(b.total_postingan || 0) - Number(a.total_postingan || 0);
      if (postDiff !== 0) return postDiff;
      return Number(b.level || 1) - Number(a.level || 1);
    });
  }

  function formatLeaderboardUserTreeRow(rank, u) {
    const isOwn = String(u.id) === OWNER_ID || u.is_owner === 1;
    const cleanName = escapeHtml(u.name || (isOwn ? 'Faiz' : 'Pengguna'));
    const uname = u.push_name ? ` (@${escapeHtml(String(u.push_name).replace(/^@+/, ''))})` : '';
    const lvlVal = Number(u.level ?? 1);
    if (isOwn) {
      return (
        `<b>${rank}. ${cleanName} [OWNER]</b>${uname}\n` +
        `💰 Coin: Unlimited\n` +
        `⭐ Lv: ${lvlVal}\n` +
        `🔥 Limit: Unlimited`
      );
    }
    const coinVal = Number(u.coin ?? 0).toLocaleString('id-ID');
    const limitVal = Number(u.limit_count ?? 0).toLocaleString('id-ID');
    return (
      `<b>${rank}. ${cleanName}</b>${uname}\n` +
      `💰 Coin: ${coinVal}\n` +
      `⭐ Lv: ${lvlVal}\n` +
      `🔥 Limit: ${limitVal}`
    );
  }

  function renderLeaderboardUserPage(requestedPage = 1) {
    const perPage = 10;
    const allReal = sortLeaderboardUsers(getAllPrivateUsers());
    if (allReal.length === 0) return null;
    const totalPages = Math.max(1, Math.ceil(allReal.length / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const slice = allReal.slice(startIdx, startIdx + perPage);
    const header =
      `👤 <b>User List (Chat Pribadi)</b>\n\n` +
      `Total: <b>${allReal.length.toLocaleString('id-ID')} Users</b>\n` +
      `Halaman: <b>${page} dari ${totalPages}</b>`;
    const rows = slice.map((u, idx) => formatLeaderboardUserTreeRow(startIdx + idx + 1, u));
    return {
      text: `${header}\n\n${rows.join('\n\n')}`,
      extra: { parse_mode: 'HTML', ...buildLeaderboardPaginationKeyboard('lb_user', page, totalPages) }
    };
  }

  function renderLeaderboardGcUserPage(requestedPage = 1) {
    const perPage = 10;
    const allReal = sortLeaderboardUsers(getAllGroupUsers());
    if (allReal.length === 0) return null;
    const totalPages = Math.max(1, Math.ceil(allReal.length / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const slice = allReal.slice(startIdx, startIdx + perPage);
    const header =
      `👥 <b>User List (Grup)</b>\n\n` +
      `Total: <b>${allReal.length.toLocaleString('id-ID')} Users</b>\n` +
      `Halaman: <b>${page} dari ${totalPages}</b>`;
    const rows = slice.map((u, idx) => formatLeaderboardUserTreeRow(startIdx + idx + 1, u));
    return {
      text: `${header}\n\n${rows.join('\n\n')}`,
      extra: { parse_mode: 'HTML', ...buildLeaderboardPaginationKeyboard('lb_gc', page, totalPages) }
    };
  }

  function renderLeaderboardLimitPage(requestedPage = 1) {
    const perPage = 10;
    const allReal = getTopLimitUsers(500);
    if (allReal.length === 0) return null;
    const totalPages = Math.max(1, Math.ceil(allReal.length / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const slice = allReal.slice(startIdx, startIdx + perPage);
    const header =
      `🔥 <b>Leaderboard Limit</b>\n\n` +
      `Total: <b>${allReal.length.toLocaleString('id-ID')} Users</b>\n` +
      `Halaman: <b>${page} dari ${totalPages}</b>`;
    const rows = slice.map((u, idx) => {
      const rank = startIdx + idx + 1;
      const cleanName = escapeHtml(u.name || 'Pengguna');
      const uname = u.push_name ? ` (@${escapeHtml(String(u.push_name).replace(/^@+/, ''))})` : '';
      const limitVal = Number(u.limit_count ?? 0).toLocaleString('id-ID');
      const coinVal = Number(u.coin ?? 0).toLocaleString('id-ID');
      const lvlVal = Number(u.level ?? 1);
      return (
        `<b>${rank}. ${cleanName}</b>${uname}\n` +
        `🔥 Limit: ${limitVal}\n` +
        `⭐ Lv: ${lvlVal}\n` +
        `💰 Coin: ${coinVal}`
      );
    });
    return {
      text: `${header}\n\n${rows.join('\n\n')}`,
      extra: { parse_mode: 'HTML', ...buildLeaderboardPaginationKeyboard('lb_limit', page, totalPages) }
    };
  }

  function renderLeaderboardCoinPage(requestedPage = 1) {
    const perPage = 10;
    const allReal = getTopCoinUsers(500);
    if (allReal.length === 0) return null;
    const totalPages = Math.max(1, Math.ceil(allReal.length / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const slice = allReal.slice(startIdx, startIdx + perPage);
    const header =
      `💰 <b>Leaderboard Coin</b>\n\n` +
      `Total: <b>${allReal.length.toLocaleString('id-ID')} Users</b>\n` +
      `Halaman: <b>${page} dari ${totalPages}</b>`;
    const rows = slice.map((u, idx) => {
      const rank = startIdx + idx + 1;
      const cleanName = escapeHtml(u.name || 'Pengguna');
      const uname = u.push_name ? ` (@${escapeHtml(String(u.push_name).replace(/^@+/, ''))})` : '';
      const coinVal = Number(u.coin ?? 0).toLocaleString('id-ID');
      const limitVal = Number(u.limit_count ?? 0).toLocaleString('id-ID');
      const lvlVal = Number(u.level ?? 1);
      return (
        `<b>${rank}. ${cleanName}</b>${uname}\n` +
        `💰 Coin: ${coinVal}\n` +
        `⭐ Lv: ${lvlVal}\n` +
        `🔥 Limit: ${limitVal}`
      );
    });
    return {
      text: `${header}\n\n${rows.join('\n\n')}`,
      extra: { parse_mode: 'HTML', ...buildLeaderboardPaginationKeyboard('lb_coin', page, totalPages) }
    };
  }

  function renderMyInvitesPage(userId, requestedPage = 1) {
    const perPage = 10;
    const targetId = String(userId);
    const friends = getInvitedFriendsByInviter(targetId);
    const validCount = friends.filter(r => r.isValid).length;
    const invalidCount = friends.length - validCount;
    const refLink = getBotReferralLink(targetId);
    const totalPages = Math.max(1, Math.ceil(Math.max(1, friends.length) / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));

    const header =
      `👥 <b>Daftar Teman Undangan Kamu</b>\n\n` +
      `🔗 Link: <code>${escapeHtml(refLink)}</code>\n` +
      `Total: <b>${friends.length.toLocaleString('id-ID')} Teman</b>\n` +
      `✅ Teman Sah: <b>${validCount.toLocaleString('id-ID')}</b>\n` +
      `❌ Teman Tidak Sah: <b>${invalidCount.toLocaleString('id-ID')}</b>\n` +
      `Halaman: <b>${page} dari ${totalPages}</b>`;

    if (friends.length === 0) {
      return {
        text:
          `${header}\n\n` +
          `Belum ada teman yang kamu undang di event ini.\n\n` +
          `Syarat teman sah:\n` +
          `1. Wajib ketik .menu\n` +
          `2. Wajib main game minimal ${EVENT_MIN_GAMES}x\n` +
          `3. Wajib punya minimal ${EVENT_MIN_COIN} coin`,
        extra: { parse_mode: 'HTML', link_preview_options: { is_disabled: true } }
      };
    }

    const startIdx = (page - 1) * perPage;
    const slice = friends.slice(startIdx, startIdx + perPage);
    const rows = slice.map((f, idx) => {
      const rank = startIdx + idx + 1;
      const cleanName = escapeHtml(f.display_name || 'Pengguna');
      const uname = f.display_username ? ` (@${escapeHtml(String(f.display_username).replace(/^@+/, ''))})` : '';
      const statusLabel = f.isValid ? '✅ TEMAN SAH' : '❌ TEMAN TIDAK SAH';
      const menuLabel = f.menuOk ? '✅ Sudah' : '❌ Belum';
      const gamesLabel = `${f.gamesCount}/${EVENT_MIN_GAMES}x${f.gamesOk ? ' ✅' : ' ❌'}`;
      const coinLabel = f.isInvitedOwner
        ? 'Unlimited ✅'
        : `${Number(f.coinVal || 0).toLocaleString('id-ID')}/${EVENT_MIN_COIN}${f.coinOk ? ' ✅' : ' ❌'}`;
      return (
        `<b>${rank}. ${cleanName}</b>${uname}\n` +
        `📌 Status: <b>${statusLabel}</b>\n` +
        `📋 .menu: ${menuLabel}\n` +
        `🎮 Main Game: ${gamesLabel}\n` +
        `💰 Saldo Coin: ${coinLabel}`
      );
    });

    const nav = [];
    if (page > 1) nav.push(Markup.button.callback('⬅️ Sebelumnya', `my_inv:${targetId}:${page - 1}`));
    if (page < totalPages) nav.push(Markup.button.callback('Selanjutnya ➡️', `my_inv:${targetId}:${page + 1}`));
    const kb = nav.length > 0 ? Markup.inlineKeyboard([nav]) : {};

    return {
      text: `${header}\n\n${rows.join('\n\n')}`,
      extra: { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...kb }
    };
  }

  function renderLeaderboardInvitePage(requestedPage = 1) {
    const perPage = 10;
    const allReal = getInviteLeaderboard();
    if (allReal.length === 0) return null;
    const stats = getEventInviteStats();
    const totalPages = Math.max(1, Math.ceil(allReal.length / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const slice = allReal.slice(startIdx, startIdx + perPage);
    const header =
      `🎉 <b>Leaderboard Invite Event</b>\n\n` +
      `Total Teman Sah: <b>${stats.totalValid.toLocaleString('id-ID')}</b> (Tidak Sah: <b>${stats.totalInvalid.toLocaleString('id-ID')}</b>)\n` +
      `Pengundang Sah: <b>${allReal.length.toLocaleString('id-ID')} Users</b>\n` +
      `Halaman: <b>${page} dari ${totalPages}</b>`;
    const rows = slice.map((u, idx) => {
      const rank = startIdx + idx + 1;
      const isOwn = String(u.id) === OWNER_ID || u.is_owner === 1;
      const cleanName = escapeHtml(u.name || (isOwn ? 'Faiz' : 'Pengguna'));
      const uname = u.push_name ? ` (@${escapeHtml(String(u.push_name).replace(/^@+/, ''))})` : '';
      const invVal = Number(u.valid_count ?? u.invite_count ?? 0).toLocaleString('id-ID');
      const totVal = Number(u.total_count ?? u.valid_count ?? u.invite_count ?? 0).toLocaleString('id-ID');
      const lvlVal = Number(u.level ?? 1);
      const coinText = isOwn ? 'Unlimited' : Number(u.coin ?? 0).toLocaleString('id-ID');
      return (
        `<b>${rank}. ${cleanName}${isOwn ? ' [OWNER]' : ''}</b>${uname}\n` +
        `👥 Total Diundang: ${totVal} teman\n` +
        `✅ Teman Sah: ${invVal} teman\n` +
        `⭐ Lv: ${lvlVal}\n` +
        `💰 Coin: ${coinText}`
      );
    });
    return {
      text: `${header}\n\n${rows.join('\n\n')}`,
      extra: { parse_mode: 'HTML', ...buildLeaderboardPaginationKeyboard('lb_invite', page, totalPages) }
    };
  }

  async function renderLeaderboardGroupPage(ctx, requestedPage = 1) {
    const perPage = 10;
    const allGroups = getAllGroups()
      .filter((g) => !isChatRemoved(g.id))
      .sort((a, b) => {
        const mDiff = Number(b.member_count || 0) - Number(a.member_count || 0);
        if (mDiff !== 0) return mDiff;
        return Number(a.created_at || 0) - Number(b.created_at || 0);
      });
    if (allGroups.length === 0) return null;
    const totalPages = Math.max(1, Math.ceil(allGroups.length / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const pageSlice = allGroups.slice(startIdx, startIdx + perPage);

    let removedAny = false;
    const refreshedSlice = (await Promise.all(
      pageSlice.map(async (g) => {
        if (isChatRemoved(g.id)) return null;
        let link = g.link || '';
        let name = g.name || 'Grup Telegram';
        let memberCount = Number(g.member_count || 0);
        try {
          const chatInfo = await Promise.race([
            ctx.telegram.getChat(g.id),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
          ]);
          if (chatInfo && chatInfo.type === 'channel') {
            deleteGroupRecord(g.id);
            removedAny = true;
            return null;
          }
          if (chatInfo && chatInfo.title) name = chatInfo.title;
          if (chatInfo && chatInfo.username) {
            link = `https://t.me/${chatInfo.username}`;
          } else if (!link) {
            try {
              link = await Promise.race([
                ctx.telegram.exportChatInviteLink(g.id),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
              ]);
            } catch (_) {}
          }
          try {
            memberCount = await Promise.race([
              ctx.telegram.getChatMembersCount(g.id),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
            ]);
          } catch (_) {}
          getGroup(g.id, name, link, memberCount);
        } catch (err) {
          const msg = String(err?.message || '').toLowerCase();
          if (
            msg.includes('bot was kicked') ||
            msg.includes('chat not found') ||
            msg.includes('bot is not a member') ||
            msg.includes('group chat was upgraded')
          ) {
            deleteGroupRecord(g.id);
            invalidateGroupCaches(g.id);
            removedAny = true;
            return null;
          }
        }
        return { id: g.id, name, link, memberCount };
      })
    )).filter(Boolean);

    if (removedAny) {
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
    }

    const remainingGroups = getAllGroups().filter((g) => !isChatRemoved(g.id));
    if (remainingGroups.length === 0) return null;
    const fallbackSlice = pageSlice
      .filter((g) => !isChatRemoved(g.id))
      .map((g) => ({
        id: g.id,
        name: g.name || 'Grup Telegram',
        link: g.link || '',
        memberCount: Number(g.member_count || 0)
      }));
    const displayGroups = refreshedSlice.length > 0 ? refreshedSlice : fallbackSlice;
    if (displayGroups.length === 0) return null;
    const currentTotal = remainingGroups.length;
    const finalTotalPages = Math.max(1, Math.ceil(currentTotal / perPage));
    const finalPage = Math.max(1, Math.min(finalTotalPages, page));
    const header =
      `👥 <b>Group List</b>\n\n` +
      `Total: <b>${currentTotal.toLocaleString('id-ID')} Groups</b>\n` +
      `Halaman: <b>${finalPage} dari ${finalTotalPages}</b>`;
    const blocks = displayGroups.map((g, idx) => {
      const rank = startIdx + idx + 1;
      const safeTitle = escapeHtml(g.name || 'Grup Telegram');
      const safeCount = Number(g.memberCount || 0).toLocaleString('id-ID');
      const linkLine = g.link ? `🔗 ${escapeHtml(g.link)}` : `🔒 <i>Grup Privat</i>`;
      return (
        `<b>${rank}. ${safeTitle}</b>\n` +
        `👥 ${safeCount} members\n` +
        `${linkLine}`
      );
    });
    return {
      text: `${header}\n\n${blocks.join('\n\n')}`,
      extra: {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...buildLeaderboardPaginationKeyboard('lb_grup', finalPage, finalTotalPages)
      }
    };
  }

  function normalizeChannelLookup(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (/^-100\d+$/.test(s)) return s;
    const tmeMatch = s.match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{4,})(?:[/?#].*)?$/i);
    if (tmeMatch) {
      const slug = tmeMatch[1];
      if (/^(?:joinchat|c|s|share|addstickers|proxy|socks|iv)$/i.test(slug)) return '';
      return `@${slug}`;
    }
    if (/^@[A-Za-z0-9_]{4,}$/.test(s)) return s;
    if (/^[A-Za-z0-9_]{5,}$/.test(s)) return `@${s}`;
    return '';
  }

  async function renderLeaderboardChannelPage(ctx, requestedPage = 1) {
    const perPage = 10;
    const knownMap = new Map();
    const knownUsernames = new Set();
    let discoveredNew = false;

    const registerKnown = (row) => {
      if (!row) return;
      const cid = String(row.id);
      knownMap.set(cid, row);
      const uname = String(row.username || '').replace(/^@+/, '').toLowerCase();
      if (uname) knownUsernames.add(uname);
    };

    for (const c of getAllChannels()) {
      registerKnown(c);
    }

    // 1. Direct structured channel tables (already verified as channel when saved)
    const directQueries = [
      {
        sql: "SELECT DISTINCT chat_id AS id, chat_username AS username, chat_title AS title FROM dadu_games WHERE chat_type = 'channel' AND chat_id != ''"
      },
      {
        sql: "SELECT DISTINCT target_chat_id AS id, target_username AS username, target_title AS title FROM dadu_drafts WHERE target_type = 'channel' AND target_chat_id != ''"
      },
      {
        sql: "SELECT DISTINCT chat_id AS id, chat_username AS username, chat_title AS title FROM quizzes WHERE chat_type = 'channel' AND chat_id != ''"
      },
      {
        sql: "SELECT DISTINCT target_chat_id AS id, target_username AS username, target_title AS title FROM quiz_drafts WHERE target_type = 'channel' AND target_chat_id != ''"
      }
    ];
    for (const q of directQueries) {
      try {
        const rows = db.prepare(q.sql).all();
        for (const r of rows) {
          const cid = String(r.id || '').trim();
          if (!cid || knownMap.has(cid) || isChatRemoved(cid)) continue;
          const uname = String(r.username || '').replace(/^@+/, '');
          const saved = upsertChannel(cid, r.title || 'Channel Telegram', uname, uname ? `https://t.me/${uname}` : '', 0);
          if (saved) {
            registerKnown(saved);
            discoveredNew = true;
          }
        }
      } catch (_) {}
    }

    // 2. Collect candidate IDs / @usernames from older tables & bot channels
    const candidateLookups = new Set();
    const pushCandidate = (raw) => {
      const lookup = normalizeChannelLookup(raw);
      if (!lookup) return;
      if (/^-100\d+$/.test(lookup)) {
        if (knownMap.has(lookup) || isChatRemoved(lookup)) return;
      } else {
        const uname = lookup.replace(/^@+/, '').toLowerCase();
        if (knownUsernames.has(uname)) return;
      }
      candidateLookups.add(lookup);
    };

    try {
      const rows = db.prepare("SELECT DISTINCT chat_id, post_channel, mirror_chat_id FROM giveaways").all();
      for (const r of rows) {
        pushCandidate(r.chat_id);
        pushCandidate(r.post_channel);
        pushCandidate(r.mirror_chat_id);
      }
    } catch (_) {}
    try {
      const rows = db.prepare("SELECT DISTINCT post_channel FROM giveaway_drafts WHERE post_channel != ''").all();
      for (const r of rows) pushCandidate(r.post_channel);
    } catch (_) {}
    try {
      const rows = db.prepare("SELECT DISTINCT required_channel FROM daget WHERE required_channel != ''").all();
      for (const r of rows) pushCandidate(r.required_channel);
    } catch (_) {}
    try {
      const rows = db.prepare("SELECT DISTINCT chat_id FROM tap_emoji_rounds WHERE chat_id != ''").all();
      for (const r of rows) {
        if (/^-100\d+$/.test(String(r.chat_id || '').trim())) {
          pushCandidate(r.chat_id);
        }
      }
    } catch (_) {}
    pushCandidate(INFO_CHANNEL_USERNAME);
    pushCandidate('@giveawayspiderizbot');

    if (candidateLookups.size > 0) {
      let botId = (ctx.botInfo && ctx.botInfo.id) || (bot && bot.botInfo && bot.botInfo.id) || BOT_NUMERIC_ID || null;
      if (!botId) {
        try {
          const me = await Promise.race([
            ctx.telegram.getMe(),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
          ]);
          botId = me && me.id;
        } catch (_) {}
      }

      const candidatesArr = Array.from(candidateLookups).slice(0, 40);
      await Promise.all(
        candidatesArr.map(async (lookup) => {
          try {
            const chatInfo = await Promise.race([
              ctx.telegram.getChat(lookup),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
            ]);
            if (!chatInfo || chatInfo.type !== 'channel') return;
            const cid = String(chatInfo.id);
            if (knownMap.has(cid) || isChatRemoved(cid)) return;

            if (botId) {
              try {
                const mem = await Promise.race([
                  ctx.telegram.getChatMember(chatInfo.id, botId),
                  new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
                ]);
                if (!mem || !['administrator', 'creator', 'member'].includes(mem.status)) return;
              } catch (memErr) {
                const memMsg = String(memErr?.message || '').toLowerCase();
                if (
                  memMsg.includes('kicked') ||
                  memMsg.includes('not a member') ||
                  memMsg.includes('chat not found') ||
                  memMsg.includes('member list is inaccessible')
                ) {
                  return;
                }
                return;
              }
            }

            let memberCount = 0;
            try {
              memberCount = await Promise.race([
                ctx.telegram.getChatMembersCount(chatInfo.id),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
              ]);
            } catch (_) {}
            const uname = String(chatInfo.username || '').replace(/^@+/, '');
            const link = uname ? `https://t.me/${uname}` : (chatInfo.invite_link || '');
            const saved = upsertChannel(cid, chatInfo.title || 'Channel Telegram', uname, link, memberCount);
            if (saved) {
              registerKnown(saved);
              discoveredNew = true;
            }
          } catch (_) {}
        })
      );
    }

    if (discoveredNew) {
      try { scheduleRemoteSync(); } catch (_) {}
    }

    const allChannels = getAllChannels()
      .filter((c) => !isChatRemoved(c.id))
      .sort((a, b) => {
        const mDiff = Number(b.member_count || 0) - Number(a.member_count || 0);
        if (mDiff !== 0) return mDiff;
        return Number(a.created_at || 0) - Number(b.created_at || 0);
      });
    if (allChannels.length === 0) return null;

    const totalPages = Math.max(1, Math.ceil(allChannels.length / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const pageSlice = allChannels.slice(startIdx, startIdx + perPage);

    let removedAny = false;
    const refreshedSlice = (await Promise.all(
      pageSlice.map(async (c) => {
        if (isChatRemoved(c.id)) return null;
        let link = c.link || '';
        let name = c.name || 'Channel Telegram';
        let username = c.username || '';
        let memberCount = Number(c.member_count || 0);
        try {
          const chatInfo = await Promise.race([
            ctx.telegram.getChat(c.id),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
          ]);
          if (chatInfo && chatInfo.title) name = chatInfo.title;
          if (chatInfo && chatInfo.username) {
            username = chatInfo.username;
            link = `https://t.me/${chatInfo.username}`;
          } else if (chatInfo && chatInfo.invite_link && !link) {
            link = chatInfo.invite_link;
          }
          try {
            memberCount = await Promise.race([
              ctx.telegram.getChatMembersCount(c.id),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
            ]);
          } catch (_) {}
          upsertChannel(c.id, name, username, link, memberCount);
        } catch (err) {
          const msg = String(err?.message || '').toLowerCase();
          if (
            msg.includes('bot was kicked') ||
            msg.includes('chat not found') ||
            msg.includes('bot is not a member')
          ) {
            deleteChannelRecord(c.id);
            removedAny = true;
            return null;
          }
        }
        return { id: c.id, name, username, link, memberCount };
      })
    )).filter(Boolean);

    if (removedAny) {
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
    }

    const remainingChannels = getAllChannels().filter((c) => !isChatRemoved(c.id));
    const currentTotal = remainingChannels.length;
    if (currentTotal === 0) return null;
    const fallbackSlice = pageSlice
      .filter((c) => !isChatRemoved(c.id))
      .map((c) => ({
        id: c.id,
        name: c.name || 'Channel Telegram',
        username: c.username || '',
        link: c.link || '',
        memberCount: Number(c.member_count || 0)
      }));
    const displayChannels = refreshedSlice.length > 0 ? refreshedSlice : fallbackSlice;
    if (displayChannels.length === 0) return null;
    const finalTotalPages = Math.max(1, Math.ceil(currentTotal / perPage));
    const finalPage = Math.max(1, Math.min(finalTotalPages, page));
    const header =
      `📢 <b>Channel List</b>\n\n` +
      `Total: <b>${currentTotal.toLocaleString('id-ID')} Channels</b>\n` +
      `Halaman: <b>${finalPage} dari ${finalTotalPages}</b>`;
    const blocks = displayChannels.map((c, idx) => {
      const rank = startIdx + idx + 1;
      const safeTitle = escapeHtml(c.name || 'Channel Telegram');
      const safeCount = Number(c.memberCount || 0).toLocaleString('id-ID');
      const linkLine = c.link ? `🔗 ${escapeHtml(c.link)}` : (c.username ? `🔗 https://t.me/${escapeHtml(c.username)}` : `🔒 <i>Channel Privat</i>`);
      return (
        `<b>${rank}. ${safeTitle}</b>\n` +
        `👥 ${safeCount} subscribers\n` +
        `🆔 <code>${escapeHtml(c.id)}</code>\n` +
        `${linkLine}`
      );
    });
    return {
      text: `${header}\n\n${blocks.join('\n\n')}`,
      extra: {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...buildLeaderboardPaginationKeyboard('lb_ch', finalPage, finalTotalPages)
      }
    };
  }

  bot.action(/^lb_user:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const page = parseInt(ctx.match[1], 10) || 1;
    const rendered = renderLeaderboardUserPage(page);
    if (!rendered) {
      return ctx.answerCbQuery('Belum ada data user chat pribadi.', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  bot.action(/^lb_gc:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const page = parseInt(ctx.match[1], 10) || 1;
    const rendered = renderLeaderboardGcUserPage(page);
    if (!rendered) {
      return ctx.answerCbQuery('Belum ada data user grup.', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  bot.action(/^lb_grup:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }
    const page = parseInt(ctx.match[1], 10) || 1;
    const rendered = await renderLeaderboardGroupPage(ctx, page);
    if (!rendered) {
      return ctx.answerCbQuery('Belum ada data grup.', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  bot.action(/^lb_ch:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    if (isRemoteStoreConfigured()) {
      await hydrateDbFromRemote(true, true).catch(() => {});
    }
    const page = parseInt(ctx.match[1], 10) || 1;
    const rendered = await renderLeaderboardChannelPage(ctx, page);
    if (!rendered) {
      return ctx.answerCbQuery('Belum ada data channel.', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  bot.action(/^lb_limit:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const page = parseInt(ctx.match[1], 10) || 1;
    const rendered = renderLeaderboardLimitPage(page);
    if (!rendered) {
      return ctx.answerCbQuery('Belum ada data member.', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  bot.action(/^lb_coin:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const page = parseInt(ctx.match[1], 10) || 1;
    const rendered = renderLeaderboardCoinPage(page);
    if (!rendered) {
      return ctx.answerCbQuery('Belum ada data member.', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  bot.action(/^lb_invite:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx) && !(isEventActive() && isEventVisible())) {
      return ctx.answerCbQuery('Belum ada event yang aktif!', { show_alert: true });
    }
    const page = parseInt(ctx.match[1], 10) || 1;
    const rendered = renderLeaderboardInvitePage(page);
    if (!rendered) {
      return ctx.answerCbQuery('Belum ada teman sah di event ini.', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  bot.action(/^my_inv:(\d+):(\d+)$/, async (ctx) => {
    const targetUserId = String(ctx.match[1]);
    if (String(ctx.from.id) !== targetUserId && !isOwner(ctx)) {
      return ctx.answerCbQuery('Daftar ini hanya bisa dibuka oleh pemiliknya!', { show_alert: true });
    }
    const page = parseInt(ctx.match[2], 10) || 1;
    const rendered = renderMyInvitesPage(targetUserId, page);
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  // --- PENGADUAN (.laporan, .saran, .reqfitur, .pengaduan) ---
  function getPengaduanMeta(type) {
    if (type === 'saran') {
      return {
        emoji: '💡',
        label: 'SARAN',
        lowerLabel: 'saran',
        title: 'Daftar Saran',
        ack: '✅ Pesan terkirim ke owner faiz, terimakasi atas saran anda'
      };
    }
    if (type === 'reqfitur') {
      return {
        emoji: '✨',
        label: 'REQ FITUR',
        lowerLabel: 'request fitur',
        title: 'Daftar ReqFitur',
        ack: '✅ Pesan terkirim ke owner faiz, terimakasi atas request fiturnya, fitur akan segera hadir dan silahkan cek menu untuk melihat apakah fitur sudah ada atau belum'
      };
    }
    return {
      emoji: '🚨',
      label: 'LAPORAN',
      lowerLabel: 'laporan',
      title: 'Daftar Laporan',
      ack: '✅ Pesan terkirim ke owner faiz, terimakasi atas laporan anda'
    };
  }

  function getPengaduanStatusLabel(status) {
    if (status === 'approved') return '✅ Disetujui';
    if (status === 'rejected') return '❌ Ditolak';
    if (status === 'done') return '☑️ Done';
    return '⏳ Pending';
  }

  function buildPengaduanOwnerText(pg) {
    const meta = getPengaduanMeta(pg.type);
    const uname = pg.username ? ` (@${escapeHtml(String(pg.username).replace(/^@+/, ''))})` : '';
    const replyLine = pg.owner_reply
      ? `\n\n💬 <b>Pesan Owner:</b>\n${escapeHtml(pg.owner_reply)}`
      : '';
    const fbLine = pg.user_feedback
      ? `\n\n📩 <b>Pesan User:</b>\n${escapeHtml(pg.user_feedback)}`
      : '';
    return (
      `${meta.emoji} <b>${meta.label} BARU #${pg.id}</b>\n\n` +
      `👤 Dari: <b>${escapeHtml(pg.user_name || 'Pengguna')}</b>${uname}\n` +
      `🆔 ID: <code>${escapeHtml(String(pg.user_id))}</code>\n` +
      `📌 Status: <b>${getPengaduanStatusLabel(pg.status)}</b>\n\n` +
      `📝 <b>Isi Pesan:</b>\n${escapeHtml(pg.content)}${replyLine}${fbLine}`
    );
  }

  function buildPengaduanOwnerKeyboard(pg) {
    if (pg && pg.status === 'done') {
      return { reply_markup: { inline_keyboard: [] } };
    }
    return Markup.inlineKeyboard([
      [
        Markup.button.callback('✅ Setujui', `pg_set:${pg.id}:approved`),
        Markup.button.callback('❌ Tolak', `pg_set:${pg.id}:rejected`)
      ],
      [
        Markup.button.callback('☑️ Done', `pg_set:${pg.id}:done`)
      ]
    ]);
  }

  function formatPengaduanEntry(pg, idx) {
    const uname = pg.username ? ` (@${escapeHtml(String(pg.username).replace(/^@+/, ''))})` : '';
    const replyLine = pg.owner_reply ? `\n💬 Owner: ${escapeHtml(pg.owner_reply)}` : '';
    const fbLine = pg.user_feedback ? `\n📩 User: ${escapeHtml(pg.user_feedback)}` : '';
    return (
      `<b>${idx}. #${pg.id} — ${escapeHtml(pg.user_name || 'Pengguna')}</b>${uname}\n` +
      `📌 Status: <b>${getPengaduanStatusLabel(pg.status)}</b>\n` +
      `📝 ${escapeHtml(pg.content)}${replyLine}${fbLine}`
    );
  }

  function renderPengaduanList(filter = 'all', requestedPage = 1) {
    const validFilter = ['all', 'laporan', 'saran', 'reqfitur'].includes(String(filter)) ? String(filter) : 'all';
    const perPage = 8;
    const allItems = listPengaduan(null, 200);
    const laporanAll = allItems.filter(r => r.type === 'laporan');
    const saranAll = allItems.filter(r => r.type === 'saran');
    const reqAll = allItems.filter(r => r.type === 'reqfitur');

    const navRows = [
      [
        Markup.button.callback(validFilter === 'all' ? '• Semua' : 'Semua', 'pg_list:all:1'),
        Markup.button.callback(validFilter === 'laporan' ? `• Laporan (${laporanAll.length})` : `Laporan (${laporanAll.length})`, 'pg_list:laporan:1')
      ],
      [
        Markup.button.callback(validFilter === 'saran' ? `• Saran (${saranAll.length})` : `Saran (${saranAll.length})`, 'pg_list:saran:1'),
        Markup.button.callback(validFilter === 'reqfitur' ? `• ReqFitur (${reqAll.length})` : `ReqFitur (${reqAll.length})`, 'pg_list:reqfitur:1')
      ]
    ];

    if (validFilter === 'all') {
      const renderGroup = (title, emoji, list) => {
        if (list.length === 0) return `${emoji} <b>${title} (0)</b>\nBelum ada data.`;
        const shown = list.slice(0, 5).map((pg, i) => formatPengaduanEntry(pg, i + 1)).join('\n\n');
        const extraNote = list.length > 5 ? `\n<i>...dan ${list.length - 5} lainnya (klik filter di bawah)</i>` : '';
        return `${emoji} <b>${title} (${list.length})</b>\n${shown}${extraNote}`;
      };
      const text =
        `📋 <b>DAFTAR PENGADUAN &amp; MASUKAN</b>\n` +
        `Total: <b>${allItems.length}</b> (Laporan: ${laporanAll.length} | Saran: ${saranAll.length} | ReqFitur: ${reqAll.length})\n\n` +
        `${renderGroup('Daftar Laporan', '🚨', laporanAll)}\n\n` +
        `──────────\n` +
        `${renderGroup('Daftar Saran', '💡', saranAll)}\n\n` +
        `──────────\n` +
        `${renderGroup('Daftar ReqFitur', '✨', reqAll)}`;
      return {
        text,
        extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(navRows) }
      };
    }

    const filtered = validFilter === 'laporan' ? laporanAll : validFilter === 'saran' ? saranAll : reqAll;
    const meta = getPengaduanMeta(validFilter);
    const totalPages = Math.max(1, Math.ceil(Math.max(1, filtered.length) / perPage));
    const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
    const startIdx = (page - 1) * perPage;
    const slice = filtered.slice(startIdx, startIdx + perPage);
    const body = slice.length > 0
      ? slice.map((pg, i) => formatPengaduanEntry(pg, startIdx + i + 1)).join('\n\n')
      : 'Belum ada data.';
    if (page > 1 || page < totalPages) {
      const pageBtns = [];
      if (page > 1) pageBtns.push(Markup.button.callback('⬅️ Sebelumnya', `pg_list:${validFilter}:${page - 1}`));
      if (page < totalPages) pageBtns.push(Markup.button.callback('Selanjutnya ➡️', `pg_list:${validFilter}:${page + 1}`));
      navRows.push(pageBtns);
    }
    return {
      text:
        `${meta.emoji} <b>${meta.title.toUpperCase()} (${filtered.length})</b>\n` +
        `Halaman: <b>${page} dari ${totalPages}</b>\n\n${body}`,
      extra: { parse_mode: 'HTML', ...Markup.inlineKeyboard(navRows) }
    };
  }

  bot.action(/^pg_list:(all|laporan|saran|reqfitur):(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const filter = ctx.match[1];
    const page = parseInt(ctx.match[2], 10) || 1;
    const rendered = renderPengaduanList(filter, page);
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.editMessageText(rendered.text, rendered.extra);
    } catch (_) {}
  });

  function getPengaduanUserTag(pg) {
    if (pg && pg.username) return `@${String(pg.username).replace(/^@+/, '').trim()}`;
    return pg && pg.user_name ? String(pg.user_name).trim() : 'Pengguna';
  }

  async function finalizePengaduanDecision(ctx, pgId, nextStatus, ownerMessage = '') {
    const cleanMsg = String(ownerMessage || '').trim();
    const isEmptyMsg = !cleanMsg || /^(kosong|-|skip|lewati)$/i.test(cleanMsg);
    const updatedStatus = updatePengaduanStatus(pgId, nextStatus);
    if (!updatedStatus) return { ok: false, delivered: false, updated: null };
    const updated = isEmptyMsg ? updatedStatus : (savePengaduanReply(pgId, cleanMsg) || updatedStatus);
    const meta = getPengaduanMeta(updated.type);

    if (updated.owner_msg_id > 0) {
      try {
        await ctx.telegram.editMessageText(
          OWNER_ID,
          updated.owner_msg_id,
          undefined,
          buildPengaduanOwnerText(updated),
          { parse_mode: 'HTML', ...buildPengaduanOwnerKeyboard(updated) }
        );
      } catch (_) {}
    }

    const decisionHeader = nextStatus === 'approved'
      ? `✅ ${meta.label} kamu (#${updated.id}) telah <b>DISETUJUI</b> oleh owner faiz!`
      : `❌ ${meta.label} kamu (#${updated.id}) <b>DITOLAK</b> oleh owner faiz.`;
    const extraMsgBlock = !isEmptyMsg
      ? `\n\n💬 <b>Pesan dari owner faiz:</b>\n${escapeHtml(cleanMsg)}`
      : '';
    let delivered = false;
    try {
      await ctx.telegram.sendMessage(
        updated.user_id,
        `${decisionHeader}${extraMsgBlock}\n\n📝 Pesan kamu:\n${escapeHtml(updated.content)}`,
        { parse_mode: 'HTML' }
      );
      delivered = true;
    } catch (_) {}

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
    return { ok: true, delivered, updated, hasMsg: !isEmptyMsg };
  }

  async function notifyOwnerPengaduanDoneByUser(ctx, pg, rawUserMsg) {
    const meta = getPengaduanMeta(pg.type);
    const userTag = getPengaduanUserTag(pg);
    const trimmed = String(rawUserMsg || '').trim();
    const displayMsg = (!trimmed || /^(kosong|-)$/i.test(trimmed)) ? 'kosong' : trimmed;
    const updated = savePengaduanUserFeedback(pg.id, displayMsg) || pg;

    if (updated.owner_msg_id > 0) {
      try {
        await ctx.telegram.editMessageText(
          OWNER_ID,
          updated.owner_msg_id,
          undefined,
          buildPengaduanOwnerText(updated),
          { parse_mode: 'HTML', ...buildPengaduanOwnerKeyboard(updated) }
        );
      } catch (_) {}
    }

    const ownerText =
      `${meta.lowerLabel} yang sudah done oleh user ${userTag} telah selesai teratasi\n\n` +
      `pesan dari user ${userTag}:\n` +
      `${displayMsg}`;
    try {
      await ctx.telegram.sendMessage(OWNER_ID, ownerText);
    } catch (_) {}

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
    return updated;
  }

  bot.action(/^pg_set:(\d+):(approved|rejected|done)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const pgId = parseInt(ctx.match[1], 10);
    const nextStatus = ctx.match[2];
    const pg = getPengaduan(pgId);
    if (!pg) {
      return ctx.answerCbQuery('Data tidak ditemukan.', { show_alert: true });
    }
    const meta = getPengaduanMeta(pg.type);

    if (nextStatus === 'approved' || nextStatus === 'rejected') {
      const actionLabel = nextStatus === 'approved' ? 'SETUJUI' : 'TOLAK';
      setSetting('pengaduan_reply_pending', JSON.stringify({ id: pg.id, action: nextStatus, ts: Date.now() }));
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
      await ctx.answerCbQuery(`Tambahkan pesan untuk ${actionLabel}`).catch(() => {});
      await ctx.reply(
        `${nextStatus === 'approved' ? '✅' : '❌'} Kamu memilih <b>${actionLabel}</b> untuk ${meta.label} <b>#${pg.id}</b> dari <b>${escapeHtml(pg.user_name || 'Pengguna')}</b>.\n\n` +
        `Silahkan ketik pesan tambahan untuk user (jika tidak ada pesan, ketik <code>kosong</code> atau klik tombol di bawah).\n` +
        `Ketik /cancel untuk membatalkan.`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [Markup.button.callback('Tanpa Pesan (Kirim Sekarang)', `pg_skip:${pg.id}:${nextStatus}`)]
          ])
        }
      );
      return;
    }

    // Done: directly notify user from the bot (NOT framed as "dari owner faiz") with Oke / Abaikan buttons
    const updated = updatePengaduanStatus(pgId, 'done');
    if (!updated) {
      return ctx.answerCbQuery('Data tidak ditemukan.', { show_alert: true });
    }
    await ctx.answerCbQuery('Status diubah: ☑️ Done').catch(() => {});
    try {
      await ctx.editMessageText(buildPengaduanOwnerText(updated), {
        parse_mode: 'HTML',
        ...buildPengaduanOwnerKeyboard(updated)
      });
    } catch (_) {}

    try {
      await ctx.telegram.sendMessage(
        updated.user_id,
        `☑️ ${meta.label} kamu (#${updated.id}) sudah <b>DONE / selesai teratasi</b>!\n\n` +
        `📝 Pesan kamu:\n${escapeHtml(updated.content)}`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('Oke', `pg_user_ok:${updated.id}`),
              Markup.button.callback('Abaikan', `pg_user_ignore:${updated.id}`)
            ]
          ])
        }
      );
    } catch (_) {}

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
  });

  bot.action(/^pg_skip:(\d+):(approved|rejected)$/, async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.answerCbQuery('Khusus owner!', { show_alert: true });
    }
    const pgId = parseInt(ctx.match[1], 10);
    const nextStatus = ctx.match[2];
    setSetting('pengaduan_reply_pending', '');
    try {
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
    } catch (_) {}
    const res = await finalizePengaduanDecision(ctx, pgId, nextStatus, '');
    await ctx.answerCbQuery(res.ok ? 'Notifikasi terkirim!' : 'Data tidak ditemukan.').catch(() => {});
    if (!res.ok) return;
    const meta = getPengaduanMeta(res.updated.type);
    const label = nextStatus === 'approved' ? 'DISETUJUI' : 'DITOLAK';
    await ctx.reply(
      res.delivered
        ? `✅ ${meta.label} #${res.updated.id} ditandai <b>${label}</b> (tanpa pesan tambahan) dan notif terkirim ke user!`
        : `⚠️ ${meta.label} #${res.updated.id} ditandai <b>${label}</b>, tetapi gagal mengirim notif ke user.`,
      { parse_mode: 'HTML' }
    );
  });

  bot.action(/^pg_user_ok:(\d+)$/, async (ctx) => {
    const pgId = parseInt(ctx.match[1], 10);
    const pg = getPengaduan(pgId);
    if (!pg) {
      return ctx.answerCbQuery('Data sudah tidak tersedia.', { show_alert: true });
    }
    if (String(ctx.from.id) !== String(pg.user_id) && !isOwner(ctx)) {
      return ctx.answerCbQuery('Tombol ini bukan untuk kamu.', { show_alert: true });
    }
    setSetting(`pg_user_fb_pending:${pg.user_id}`, JSON.stringify({ id: pg.id, ts: Date.now() }));
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
    try {
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
    } catch (_) {}
    await ctx.answerCbQuery().catch(() => {});
    await ctx.reply('Ada pesan yang mau disampaikan ke owner? Silahkan ketik pesan kamu sekarang (jika tidak ada, ketik kosong).');
  });

  bot.action(/^pg_user_ignore:(\d+)$/, async (ctx) => {
    const pgId = parseInt(ctx.match[1], 10);
    const pg = getPengaduan(pgId);
    if (!pg) {
      return ctx.answerCbQuery('Data sudah tidak tersedia.', { show_alert: true });
    }
    if (String(ctx.from.id) !== String(pg.user_id) && !isOwner(ctx)) {
      return ctx.answerCbQuery('Tombol ini bukan untuk kamu.', { show_alert: true });
    }
    setSetting(`pg_user_fb_pending:${pg.user_id}`, '');
    try {
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
    } catch (_) {}
    await ctx.answerCbQuery('Selesai!').catch(() => {});
    await notifyOwnerPengaduanDoneByUser(ctx, pg, 'kosong');
  });

  // Group & Channel Add / Admin Promotion: Auto-approve groups immediately and notify Owner Faiz with link (including private)
  bot.on('my_chat_member', async (ctx) => {
    try {
      const update = ctx.myChatMember;
      if (!update || !update.chat) return;
      const chat = update.chat;
      const oldStatus = update.old_chat_member && update.old_chat_member.status;
      const newStatus = update.new_chat_member && update.new_chat_member.status;

      // Private chat: detect when an invited friend blocks or deletes/stops the bot
      if (chat.type === 'private') {
        if (newStatus === 'kicked' || newStatus === 'left') {
          const blockedId = (ctx.from && ctx.from.id) || chat.id;
          if (isRemoteStoreConfigured()) {
            await hydrateDbFromRemote(true, true).catch(() => {});
          }
          const rm = removeEventInviteByBlockedUser(blockedId);
          if (rm && rm.ok) {
            const friendLabel = rm.invitedUsername
              ? `@${String(rm.invitedUsername).replace(/^@+/, '')}`
              : (rm.invitedName || 'Teman kamu');
            const prevStatus = rm.wasValid ? 'TEMAN SAH' : 'TEMAN TIDAK SAH';
            const notifText =
              `⚠️ UNDANGAN BERKURANG\n\n` +
              `Teman yang kamu undang (${friendLabel}) telah memblokir atau menghapus bot.\n` +
              `Status sebelumnya: ${prevStatus}\n` +
              `Jumlah TEMAN SAH kamu sekarang: ${rm.remainingValid} teman\n\n` +
              `Cek daftar terbaru di /invite atau klasemen di .leaderboardinvite`;
            try {
              await ctx.telegram.sendMessage(rm.inviterId, notifText);
              console.log(`[${formatWib()}] Blocked-invite notif sent: inviter=${rm.inviterId}, blocked=${blockedId} (${friendLabel}), remainingValid=${rm.remainingValid}`);
            } catch (err) {
              console.error(`[${formatWib()}] Failed sending blocked-invite notif to ${rm.inviterId}:`, err && err.message ? err.message : err);
            }
            if (isRemoteStoreConfigured()) {
              await flushDbToRemote().catch(() => {});
            } else {
              scheduleRemoteSync();
            }
          }
        }
        return;
      }

      const isGroupOrSupergroup = chat.type === 'group' || chat.type === 'supergroup';
      const isChannel = chat.type === 'channel';
      if (!isGroupOrSupergroup && !isChannel) return;

      if (isGroupOrSupergroup) {
        invalidateGroupCaches(chat.id);
      }

      if (!newStatus || newStatus === 'left' || newStatus === 'kicked') {
        if (isChannel) {
          deleteChannelRecord(chat.id);
        } else if (isGroupOrSupergroup) {
          deleteGroupRecord(chat.id);
        }
        if (isRemoteStoreConfigured()) {
          await flushDbToRemote().catch(() => {});
        } else {
          scheduleRemoteSync();
        }
        return;
      }

      const resolveChatInviteLink = async (existingDbLink = '') => {
        if (chat.username) {
          return `https://t.me/${chat.username}`;
        }
        if (update.invite_link && update.invite_link.invite_link) {
          return update.invite_link.invite_link;
        }
        try {
          const chatInfo = await ctx.telegram.getChat(chat.id);
          if (chatInfo && chatInfo.invite_link) return chatInfo.invite_link;
        } catch (_) {}
        try {
          const exported = await ctx.telegram.exportChatInviteLink(chat.id);
          if (exported) return exported;
        } catch (_) {}
        try {
          const created = await ctx.telegram.createChatInviteLink(chat.id);
          if (created && created.invite_link) return created.invite_link;
        } catch (_) {}
        return existingDbLink || '';
      };

      let memberCount = null;
      try {
        memberCount = await ctx.telegram.getChatMembersCount(chat.id);
      } catch (_) {}

      let existingLink = '';
      if (isGroupOrSupergroup) {
        clearRemovedChat(chat.id);
        const existingGroup = getGroup(chat.id, chat.title || 'Grup Telegram');
        existingLink = (existingGroup && existingGroup.link) || '';
      }
      const resolvedLink = await resolveChatInviteLink(existingLink);

      if (isGroupOrSupergroup) {
        getGroup(chat.id, chat.title || 'Grup Telegram', resolvedLink || null, memberCount);
        setGroupApproved(chat.id, true);
        updateGroupRequestStatus(chat.id, 'approved');
        if (resolvedLink) {
          updateGroupField(chat.id, 'link', resolvedLink);
        }
      } else if (isChannel) {
        clearRemovedChat(chat.id);
        upsertChannel(chat.id, chat.title || 'Channel Telegram', chat.username || '', resolvedLink || '', memberCount);
        if (isRemoteStoreConfigured()) {
          await flushDbToRemote().catch(() => {});
        } else {
          scheduleRemoteSync();
        }
      }

      const isFreshJoin = !oldStatus || oldStatus === 'left' || oldStatus === 'kicked';
      if (isFreshJoin && isGroupOrSupergroup) {
        const noticeKey = `grp_join_welcome:${chat.id}`;
        const lastSent = groupNoticeCooldown.get(noticeKey) || 0;
        if (Date.now() - lastSent > 10000) {
          groupNoticeCooldown.set(noticeKey, Date.now());
          await ctx.telegram.sendMessage(chat.id, GROUP_WELCOME_BOT_TEXT, {
            link_preview_options: { is_disabled: true }
          }).catch(() => {});
        }
      }

      const typeLabel = isChannel ? 'CHANNEL' : (chat.type === 'supergroup' ? 'SUPERGROUP' : 'GRUP');
      const visibilityLabel = chat.username ? 'Public' : 'Private';
      const titleText = escapeHtml(chat.title || (isChannel ? 'Channel Telegram' : 'Grup Telegram'));
      const botStatusLabel = (newStatus === 'administrator' || newStatus === 'creator') ? 'Admin' : 'Member';
      const linkDisplay = resolvedLink
        ? escapeHtml(resolvedLink)
        : '<i>Tidak tersedia (bot belum menjadi admin / tidak memiliki izin buat link)</i>';
      const memberCountText = memberCount !== null && memberCount !== undefined
        ? `${Number(memberCount).toLocaleString('id-ID')} member`
        : '-';
      const adder = update.from;
      const adderName = adder
        ? ([adder.first_name, adder.last_name].filter(Boolean).join(' ') || adder.username || 'Pengguna')
        : 'Tidak diketahui';
      const adderUname = adder && adder.username ? ` (@${adder.username})` : '';
      const adderId = adder && adder.id ? adder.id : '-';
      const adderDisplay = `${escapeHtml(adderName)}${escapeHtml(adderUname)} [ID: <code>${escapeHtml(adderId)}</code>]`;

      const ownerNotifKey = `owner_join_notif:${chat.id}`;
      const ownerLinkStateKey = `owner_join_has_link:${chat.id}`;

      if (isFreshJoin) {
        const lastOwnerSent = groupNoticeCooldown.get(ownerNotifKey) || 0;
        if (Date.now() - lastOwnerSent > 10000) {
          groupNoticeCooldown.set(ownerNotifKey, Date.now());
          groupNoticeCooldown.set(ownerLinkStateKey, resolvedLink ? 1 : 0);
          const notifText =
            `📢 <b>NOTIFIKASI BOT DIMASUKKAN KE ${typeLabel}</b>\n\n` +
            `• Tipe: ${typeLabel} (${visibilityLabel})\n` +
            `• Nama: <b>${titleText}</b>\n` +
            `• ID Chat: <code>${escapeHtml(chat.id)}</code>\n` +
            `• Link: ${linkDisplay}\n` +
            `• Jumlah Member: ${memberCountText}\n` +
            `• Status Bot: ${botStatusLabel} (Langsung aktif otomatis tanpa persetujuan)\n` +
            `• Dimasukkan Oleh: ${adderDisplay}\n` +
            `• Waktu: ${escapeHtml(formatWib())}`;
          await ctx.telegram.sendMessage(OWNER_ID, notifText, {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true }
          }).catch(() => {});
        }
      } else if (
        !chat.username &&
        resolvedLink &&
        groupNoticeCooldown.get(ownerLinkStateKey) === 0 &&
        (newStatus === 'administrator' || newStatus === 'creator')
      ) {
        groupNoticeCooldown.set(ownerLinkStateKey, 1);
        const linkUpdateText =
          `🔗 <b>UPDATE LINK ${typeLabel} PRIVATE</b>\n\n` +
          `• Nama: <b>${titleText}</b>\n` +
          `• ID Chat: <code>${escapeHtml(chat.id)}</code>\n` +
          `• Link: ${escapeHtml(resolvedLink)}\n` +
          `• Status Bot: ${botStatusLabel}\n` +
          `• Waktu: ${escapeHtml(formatWib())}`;
        await ctx.telegram.sendMessage(OWNER_ID, linkUpdateText, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true }
        }).catch(() => {});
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

  // --- GIVEAWAY SYSTEM & REAL-TIME ENGINE ---
  const giveawayLocks = new Map();
  const giveawayEditThrottle = new Map();
  const giveawayScheduledTimers = new Map();

  async function withGiveawayLock(gwId, fn) {
    const key = String(gwId);
    const prev = giveawayLocks.get(key) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => { release = resolve; });
    giveawayLocks.set(key, prev.then(() => next, () => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (giveawayLocks.get(key) === next) {
        giveawayLocks.delete(key);
      }
    }
  }

  const GIVEAWAY_DIRECTORY_CHANNEL = '@giveawayspiderizbot';

  function buildGiveawayStartText(gw, participantCount, isMirror = false) {
    const hadiahList = (gw.hadiah || []).map((h, i) => `${i + 1}. ${h.name} (${h.winners} pemenang)`).join('\n');
    let text =
      `🎉 GIVEAWAY #${gw.giveaway_num} MULAI\n\n` +
      `🎁 HADIAH:\n${hadiahList}\n\n`;
    if (gw.syarat) {
      text += `📌 SYARAT MENGIKUTI:\nWajib join channel: ${gw.syarat}\n\n`;
    }
    if (isMirror && (gw.post_channel || gw.chat_id)) {
      text += `📢 Channel Post: ${gw.post_channel || gw.chat_id}\n\n`;
    }
    text +=
      `⏰ Durasi: ${gw.duration_text}\n` +
      `🎊 Selesai: ${gw.end_time_str}\n\n` +
      `👤 Total Peserta: ${participantCount} orang`;
    return text;
  }

  function buildGiveawayKeyboard(gwId) {
    const cleanUname = ((bot && bot.botInfo && bot.botInfo.username) || botUsername || 'spideriz_bot').replace(/^@+/, '');
    return Markup.inlineKeyboard([
      [Markup.button.url('🎉 IKUTI GIVEAWAY', `https://t.me/${cleanUname}?start=gw_${gwId}`)]
    ]);
  }

  async function refreshGiveawayMessageCount(gwId) {
    const gw = getGiveaway(gwId);
    if (!gw || gw.status !== 'active' || !gw.message_id || !gw.chat_id) return;
    const state = giveawayEditThrottle.get(String(gwId)) || { lastSent: 0, timer: null };
    const now = Date.now();
    const waitMs = 1500 - (now - state.lastSent);

    const doEdit = async () => {
      try {
        const latestGw = getGiveaway(gwId);
        if (!latestGw || latestGw.status !== 'active') return;
        const latestCount = getGiveawayParticipantCount(gwId);
        const kb = buildGiveawayKeyboard(gwId);
        const edits = [
          bot.telegram.editMessageText(latestGw.chat_id, latestGw.message_id, undefined, buildGiveawayStartText(latestGw, latestCount, false), kb).catch(() => {})
        ];
        if (Number(latestGw.mirror_message_id) > 0 && latestGw.mirror_chat_id) {
          edits.push(
            bot.telegram.editMessageText(latestGw.mirror_chat_id, Number(latestGw.mirror_message_id), undefined, buildGiveawayStartText(latestGw, latestCount, true), kb).catch(() => {})
          );
        }
        await Promise.all(edits);
      } catch (e) {
        const msg = String((e && (e.description || e.message)) || '');
        if (!/message is not modified|too many requests|retry after/i.test(msg)) {
          // Non-fatal edit failure
        }
      }
    };

    if (waitMs <= 0) {
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      state.lastSent = now;
      giveawayEditThrottle.set(String(gwId), state);
      await doEdit();
    } else if (!state.timer) {
      state.timer = setTimeout(() => {
        state.timer = null;
        state.lastSent = Date.now();
        giveawayEditThrottle.set(String(gwId), state);
        doEdit().catch(() => {});
      }, waitMs + 50);
      giveawayEditThrottle.set(String(gwId), state);
    }
  }

  async function concludeGiveaway(gw) {
    if (!gw) return;
    await withGiveawayLock(gw.id, async () => {
      const fresh = getGiveaway(gw.id);
      if (!fresh || fresh.status !== 'active') return;

      const gotRemoteLock = await acquireRemoteLock(`giveaway:lock:${fresh.id}`, 120);
      if (!gotRemoteLock) return;

      const participants = getGiveawayParticipants(fresh.id);
      const shuffled = [...participants];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      const winnersLines = [];
      const summaryLines = [];
      let pIdx = 0;

      for (let i = 0; i < (fresh.hadiah || []).length; i++) {
        const h = fresh.hadiah[i];
        const prizeName = h.name;
        const need = Math.max(1, Number(h.winners || 1));
        const picked = [];
        for (let w = 0; w < need; w++) {
          if (pIdx < shuffled.length) {
            picked.push(shuffled[pIdx]);
            pIdx++;
          }
        }
        if (picked.length > 0) {
          const tags = picked.map((p) => {
            if (p.username) {
              return p.username.startsWith('@') ? p.username : `@${p.username}`;
            }
            return p.user_name || `ID:${p.user_id}`;
          }).join(', ');
          winnersLines.push(`${i + 1}. ${prizeName} → ${tags}`);
          summaryLines.push(`${i + 1}. ${prizeName} → ${tags}`);
        } else {
          winnersLines.push(`${i + 1}. ${prizeName} → Tidak ada peserta`);
          summaryLines.push(`${i + 1}. ${prizeName} → Tidak ada peserta`);
        }
      }

      const claimedOk = finishGiveawayAtomically(fresh.id, JSON.stringify(summaryLines));
      if (!claimedOk) return;

      const catatanSuffix = fresh.catatan && String(fresh.catatan).trim()
        ? `\n📝 CATATAN: ${String(fresh.catatan).trim()}`
        : '';
      const finishText =
        `🎉 GIVEAWAY #${fresh.giveaway_num} SELESAI\n\n` +
        `SELAMAT KEPADA PEMENANG\n\n` +
        `🥳 WINNERS\n` +
        `${winnersLines.join('\n')}\n\n` +
        `TERIMAKASI SUDAH IKUTAN GIVEAWAY\n\n` +
        `💌 CLAIM HADIAH: ${fresh.claim}${catatanSuffix}`;

      let finishMsgId = null;
      try {
        const sentFinish = await bot.telegram.sendMessage(fresh.chat_id, finishText);
        finishMsgId = sentFinish.message_id;
        setGiveawayFinishMessageId(fresh.id, finishMsgId);
      } catch (err) {
        console.error(`[${formatWib()}] Gagal kirim pengumuman giveaway #${fresh.id}:`, err.message);
      }

      try {
        if (fresh.message_id) {
          await bot.telegram.editMessageReplyMarkup(fresh.chat_id, fresh.message_id, undefined, { inline_keyboard: [] });
        }
      } catch (_) {}

      try {
        if (fresh.message_id) {
          await bot.telegram.unpinChatMessage(fresh.chat_id, fresh.message_id);
        }
      } catch (_) {}

      try {
        if (finishMsgId) {
          await bot.telegram.pinChatMessage(fresh.chat_id, finishMsgId, { disable_notification: true });
        }
      } catch (_) {}

      if (fresh.mirror_chat_id && String(fresh.mirror_chat_id) !== String(fresh.chat_id)) {
        try {
          if (Number(fresh.mirror_message_id) > 0) {
            await bot.telegram.editMessageReplyMarkup(fresh.mirror_chat_id, Number(fresh.mirror_message_id), undefined, { inline_keyboard: [] }).catch(() => {});
          }
          try {
            await bot.telegram.sendMessage(
              fresh.mirror_chat_id,
              finishText,
              Number(fresh.mirror_message_id) > 0 ? { reply_to_message_id: Number(fresh.mirror_message_id) } : undefined
            );
          } catch (_) {
            await bot.telegram.sendMessage(fresh.mirror_chat_id, finishText).catch(() => {});
          }
        } catch (_) {}
      }

      const timer = giveawayScheduledTimers.get(String(fresh.id));
      if (timer) {
        clearTimeout(timer);
        giveawayScheduledTimers.delete(String(fresh.id));
      }
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
    });
  }

  function scheduleGiveawayTimer(gw) {
    if (!gw || gw.status !== 'active' || IS_VERCEL) return;
    const key = String(gw.id);
    if (giveawayScheduledTimers.has(key)) {
      clearTimeout(giveawayScheduledTimers.get(key));
    }
    const delayMs = Math.max(0, Number(gw.end_time_ts) - Date.now());
    const safeDelay = Math.min(delayMs, 2147483000);
    const t = setTimeout(() => {
      giveawayScheduledTimers.delete(key);
      const latest = getGiveaway(gw.id);
      if (!latest || latest.status !== 'active') return;
      if (Date.now() >= latest.end_time_ts) {
        concludeGiveaway(latest).catch(() => {});
      } else {
        scheduleGiveawayTimer(latest);
      }
    }, safeDelay);
    if (t.unref) t.unref();
    giveawayScheduledTimers.set(key, t);
  }

  checkActiveGiveawaysLoop = async function checkActiveGiveawaysLoop() {
    try {
      if (!IS_VERCEL && isRemoteStoreConfigured() && Date.now() - lastRemoteGiveawayHydrateAt >= 15000) {
        lastRemoteGiveawayHydrateAt = Date.now();
        await hydrateDbFromRemote(true).catch(() => {});
      }
      const activeList = getActiveGiveaways();
      const now = Date.now();
      for (const gw of activeList) {
        if (now >= Number(gw.end_time_ts || 0)) {
          await concludeGiveaway(gw);
        } else if (!IS_VERCEL && !giveawayScheduledTimers.has(String(gw.id))) {
          scheduleGiveawayTimer(gw);
        }
      }
      // Auto-unpin giveaway finish announcements after 24 hours
      const expiredPins = getExpiredPinnedGiveaways(24 * 60 * 60 * 1000);
      for (const pinRow of expiredPins) {
        try {
          await bot.telegram.unpinChatMessage(pinRow.chat_id, Number(pinRow.finish_message_id));
        } catch (_) {}
        clearGiveawayFinishMessageId(pinRow.id);
        scheduleRemoteSync();
      }
      // Finalize expired 30-second quizzes & dadu games (skip on local preview when external Vercel webhook handles live traffic)
      if (IS_VERCEL || !liveWebhookUrl) {
        await checkAndFinalizeExpiredQuizzes(bot).catch(() => {});
        await checkAndFinalizeExpiredDaduGames(bot).catch(() => {});
      }
    } catch (err) {
      console.error(`[${formatWib()}] Giveaway loop error:`, err.message);
    }
  };

  if (!IS_VERCEL) {
    setInterval(() => { checkActiveGiveawaysLoop().catch(() => {}); }, 5000).unref();
  }

  async function attemptJoinGiveaway(ctx, gwId) {
    const gw = getGiveaway(gwId);
    if (!gw) {
      return { notFound: true };
    }
    if (gw.status !== 'active') {
      return { ended: true, giveawayNum: gw.giveaway_num };
    }
    if (Date.now() >= Number(gw.end_time_ts || 0)) {
      concludeGiveaway(gw).catch(() => {});
      return { ended: true, giveawayNum: gw.giveaway_num };
    }

    return withGiveawayLock(gwId, async () => {
      const latestGw = getGiveaway(gwId);
      if (!latestGw || latestGw.status !== 'active') {
        return { ended: true, giveawayNum: gw.giveaway_num };
      }
      const existingParticipants = getGiveawayParticipants(gwId);
      if (existingParticipants.some((p) => String(p.user_id) === String(ctx.from.id))) {
        return { already: true, count: existingParticipants.length, giveawayNum: latestGw.giveaway_num };
      }

      // Check required channel/group membership (Channel Syarat, Post Channel, and @giveawayspiderizbot)
      const checkTargets = [];
      if (latestGw.syarat && String(latestGw.syarat).trim()) {
        checkTargets.push({ query: String(latestGw.syarat).trim(), label: String(latestGw.syarat).trim() });
      }
      const postLabel = (latestGw.post_channel && String(latestGw.post_channel).trim()) || '';
      const postQuery = (latestGw.chat_id && String(latestGw.chat_id).trim()) || postLabel;
      if (postQuery && !checkTargets.some((t) => t.query.toLowerCase() === postQuery.toLowerCase() || (postLabel && t.label.toLowerCase() === postLabel.toLowerCase()))) {
        checkTargets.push({ query: postQuery, label: postLabel || postQuery });
      }
      const dirQuery = (latestGw.mirror_chat_id && String(latestGw.mirror_chat_id).trim()) || GIVEAWAY_DIRECTORY_CHANNEL;
      if (!checkTargets.some((t) => t.query.toLowerCase() === dirQuery.toLowerCase() || t.label.toLowerCase() === GIVEAWAY_DIRECTORY_CHANNEL.toLowerCase())) {
        checkTargets.push({ query: dirQuery, label: GIVEAWAY_DIRECTORY_CHANNEL });
      }

      const missingTargets = [];
      for (const target of checkTargets) {
        try {
          const member = await ctx.telegram.getChatMember(target.query, ctx.from.id);
          const st = member && member.status;
          if (['left', 'kicked', 'banned'].includes(st)) {
            if (!missingTargets.includes(target.label)) {
              missingTargets.push(target.label);
            }
          }
        } catch (err) {
          const desc = String((err && (err.description || err.message)) || '').toLowerCase();
          if (/user not found|member not found|participant_id_invalid|user_not_participant/.test(desc)) {
            if (!missingTargets.includes(target.label)) {
              missingTargets.push(target.label);
            }
          }
        }
      }

      if (missingTargets.length > 0) {
        const missingLabel = missingTargets.length === 1
          ? missingTargets[0]
          : `${missingTargets.slice(0, -1).join(', ')} dan ${missingTargets[missingTargets.length - 1]}`;
        return { notJoined: true, target: missingLabel };
      }

      // Check PDN ONLY if PDN is configured (legacy giveaways)
      if (Number(latestGw.has_pdn) === 1 && latestGw.pdn) {
        const pdnNeedle = String(latestGw.pdn).trim();
        const fullName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ');
        let hasPdn = fullName.toLowerCase().includes(pdnNeedle.toLowerCase());
        if (!hasPdn) {
          try {
            const userChat = await Promise.race([
              ctx.telegram.getChat(ctx.from.id),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
            ]);
            if (userChat && userChat.bio && String(userChat.bio).toLowerCase().includes(pdnNeedle.toLowerCase())) {
              hasPdn = true;
            }
          } catch (_) {}
        }
        if (!hasPdn) {
          return { missingPdn: true, pdn: pdnNeedle };
        }
      }

      const addRes = addGiveawayParticipant(gwId, ctx.from);
      return {
        joinedNow: addRes.success,
        already: addRes.alreadyJoined,
        count: addRes.count,
        giveawayNum: latestGw.giveaway_num
      };
    });
  }

  bot.action(/^gw_join:(\d+)$/, async (ctx) => {
    try {
      const gwId = parseInt(ctx.match[1], 10);
      const result = await attemptJoinGiveaway(ctx, gwId);
      if (result.notFound) {
        return ctx.answerCbQuery('Giveaway tidak ditemukan!', { show_alert: true });
      }
      if (result.ended) {
        return ctx.answerCbQuery('Giveaway ini sudah berakhir!', { show_alert: true });
      }
      if (result.notJoined) {
        return ctx.answerCbQuery(`❌ GAGAL IKUT GIVEAWAY, SILAHKAN MASUK KE CHANNEL ${result.target} DULU`, { show_alert: true });
      }
      if (result.missingPdn) {
        return ctx.answerCbQuery(`⚠️ Wajib pakai PDN "${result.pdn}" di nama/bio profil Telegram kamu!`, { show_alert: true });
      }
      if (result.already) {
        return ctx.answerCbQuery(`Kamu sudah terdaftar! Total peserta: ${result.count} orang`, { show_alert: true });
      }

      await ctx.answerCbQuery('✅ BERHASIL IKUTAN GIVEAWAY, SEMOGA MENANG YA', { show_alert: true });
      refreshGiveawayMessageCount(gwId).catch(() => {});
    } catch (err) {
      console.error(`[${formatWib()}] gw_join error:`, err.message);
      try { await ctx.answerCbQuery('Sedang memproses, coba klik lagi sebentar.', { show_alert: false }); } catch (_) {}
    }
  });

  bot.action(/^gw_manual_win:(\d+)$/, async (ctx) => {
    try {
      const gwId = parseInt(ctx.match[1], 10);
      const gw = getGiveaway(gwId);
      if (!gw) {
        return ctx.answerCbQuery('Giveaway tidak ditemukan!', { show_alert: true });
      }
      if (gw.status !== 'active') {
        return ctx.answerCbQuery('Giveaway ini sudah selesai diumumkan!', { show_alert: true });
      }
      const allowed = String(gw.creator_id) === String(ctx.from.id) || isOwner(ctx);
      if (!allowed) {
        return ctx.answerCbQuery('Hanya pembuat giveaway atau Owner yang bisa mengumumkan manual!', { show_alert: true });
      }
      await ctx.answerCbQuery(`Mengumumkan pemenang Giveaway #${gw.giveaway_num}...`);
      await concludeGiveaway(gw);
      const after = getGiveaway(gwId);
      const targetLabel = after.post_channel || after.syarat || after.chat_id;
      try {
        await ctx.editMessageText(
          `✅ GIVEAWAY #${after.giveaway_num} berhasil diumumkan secara manual ke ${targetLabel}!`
        );
      } catch (_) {}
    } catch (err) {
      console.error(`[${formatWib()}] gw_manual_win error:`, err.message);
      try { await ctx.answerCbQuery('Gagal mengumumkan pemenang.', { show_alert: true }); } catch (_) {}
    }
  });

  bot.action(/^mf_reply:(\d+)$/, async (ctx) => handleMenfessReplyCallback(ctx, ctx.match[1]));
  bot.action(/^quiz_pick:(\d+)$/, async (ctx) => handleQuizDraftAnswerCallback(ctx, ctx.match[1]));
  bot.action(/^quiz_ans:(\d+):(\d+)$/, async (ctx) => handleQuizPlayCallback(ctx, ctx.match[1], ctx.match[2]));
  bot.action('quiz_preview_noop', async (ctx) => {
    try { await ctx.answerCbQuery('Ini hanya preview abangku.'); } catch (_) {}
  });
  bot.on('poll_answer', async (ctx) => handleQuizPollAnswer(ctx));
  bot.action(/^te:([A-Za-z0-9_-]+):(\d+):([a-z0-9]+)$/, async (ctx) => handleTapEmojiCallback(ctx));
  bot.on('inline_query', async (ctx) => handleTapEmojiInlineQuery(ctx));
  bot.on('chosen_inline_result', async (ctx) => handleTapEmojiChosenInline(ctx));
  bot.action(/^dadu_dur:(\d+)$/, async (ctx) => handleDaduDurationCallback(ctx, ctx.match[1]));
  bot.action(/^dadu_rounds:(\d+)$/, async (ctx) => handleDaduRoundsCallback(ctx, ctx.match[1]));
  bot.action(/^dadu_join:(\d+)$/, async (ctx) => handleDaduJoinCallback(ctx, ctx.match[1]));
  bot.action(/^dadu_again:(\d+)$/, async (ctx) => handleDaduAgainCallback(ctx, ctx.match[1]));
  bot.action(/^dadu_end:(\d+)$/, async (ctx) => handleDaduEndCallback(ctx, ctx.match[1]));
  bot.on('dice', async (ctx) => handleDaduDiceMessage(ctx));



  bot.on('new_chat_members', async (ctx) => {
    try {
      if (!isGroupChat(ctx)) return;
      const ready = await ensureGroupReady(ctx);
      if (!ready.ok) return;
      const group = syncGroupMetadataNonBlocking(ctx, true) || ready.group;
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
    } catch (e) {
      console.error(`[${formatWib()}] new_chat_members error:`, e.message);
    }
  });

  bot.on('chat_member', async (ctx) => {
    try {
      const upd = ctx.chatMember;
      if (!upd || !upd.chat || (upd.chat.type !== 'group' && upd.chat.type !== 'supergroup')) return;
      const memberInfo = upd.new_chat_member;
      const u = memberInfo && memberInfo.user;
      if (!u || u.is_bot) return;
      const st = memberInfo.status;
      if (st === 'left' || st === 'kicked') {
        removeGroupMember(upd.chat.id, u.id);
      } else if (['creator', 'administrator', 'member', 'restricted'].includes(st) && memberInfo.is_member !== false) {
        getUser(u.id, u);
        upsertPassiveGroupMember(upd.chat.id, u);
      }
    } catch (e) {
      console.error(`[${formatWib()}] chat_member error:`, e.message);
    }
  });

  bot.on('left_chat_member', async (ctx) => {
    try {
      if (!isGroupChat(ctx)) return;
      const member = ctx.message.left_chat_member;
      if (member && !member.is_bot) {
        removeGroupMember(ctx.chat.id, member.id);
      }
      const ready = await ensureGroupReady(ctx);
      if (!ready.ok) return;
      const group = syncGroupMetadataNonBlocking(ctx, true) || ready.group;
      if (member && !member.is_bot && group && group.welcome_on && group.left_text) {
        const msg = group.left_text.replace(/\{nama\}/gi, member.first_name || 'Member').replace(/\{grup\}/gi, ctx.chat.title || 'Grup');
        await ctx.reply(msg);
      }
    } catch (e) {
      console.error(`[${formatWib()}] left_chat_member error:`, e.message);
    }
  });

  bot.on('photo', async (ctx) => {
    try {
      if (isGroupChat(ctx)) {
        const ready = await ensureGroupReady(ctx);
        if (!ready.ok) return;
        const group = ready.group;
        if (group && group.antifoto && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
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
    const isStickerCaption = /^[./](stiker|sticker|s)(?:@[a-z0-9_]+)?(?:\s|$)/i.test(caption);
    if (isStickerCaption) {
      if (!(await isJoinedInfoChannel(ctx, ctx.from.id))) {
        return replyMustJoinInfoChannel(ctx);
      }
      return handleStickerCommand(ctx, 'stiker', '');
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
    } catch (err) {
      console.error(`[${formatWib()}] photo handler error:`, err.message);
    }
  });

  bot.on('sticker', async (ctx) => {
    try {
      if (isGroupChat(ctx)) {
        const ready = await ensureGroupReady(ctx);
        if (!ready.ok) return;
        const group = ready.group;
        if (group && group.antistiker && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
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
    } catch (err) {
      console.error(`[${formatWib()}] sticker handler error:`, err.message);
    }
  });

  bot.on('video', async (ctx) => {
    try {
      if (isGroupChat(ctx)) {
        const ready = await ensureGroupReady(ctx);
        if (!ready.ok) return;
        const group = ready.group;
        if (group && group.antivideo && !isOwner(ctx) && !(await isGroupAdmin(ctx))) {
          try {
            await ctx.deleteMessage();
            await ctx.reply('⚠️ Antivideo aktif! Video dihapus otomatis.');
          } catch (_) {}
          return;
        }
      } else if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }

      const caption = (ctx.message.caption || '').trim().toLowerCase();
      if (/^[./](stiker|sticker|s)(?:@[a-z0-9_]+)?(?:\s|$)/i.test(caption)) {
        if (!(await isJoinedInfoChannel(ctx, ctx.from.id))) {
          return replyMustJoinInfoChannel(ctx);
        }
        if (DOWNLOAD_STICKER_MAINTENANCE) {
          return ctx.reply(MENU_MAINTENANCE_TEXT);
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        ctx.sendChatAction('choose_sticker').catch(() => {});
        try {
          await withStickerDeadline(async () => {
            const webmBuf = await withHeavyLock(async () => {
              const link = await ctx.telegram.getFileLink(ctx.message.video.file_id);
              const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 25000, maxContentLength: 20 * 1024 * 1024 });
              return convertVideoBufferToWebmSticker(Buffer.from(res.data));
            });
            addCoin(ctx.from.id, 1);
            return await sendStickerSafe(ctx, webmBuf, 'video_stiker.webm');
          });
          return;
        } catch (err) {
          console.error(`[${formatWib()}] video .stiker error:`, formatDetailedError(err));
          addLimit(ctx.from.id, 1);
          if (err && err.isTelegramNetworkError) {
            return ctx.reply('Gagal mengirim stiker, jaringan ke Telegram putus, coba lagi');
          }
          return ctx.reply(`Gagal mengubah video ke stiker: ${formatDetailedError(err)}. (Limit dikembalikan)`);
        }
      }

      if (/^[./]toaudio(?:@[a-z0-9_]+)?(?:\s|$)/i.test(caption)) {
        if (!(await isJoinedInfoChannel(ctx, ctx.from.id))) {
          return replyMustJoinInfoChannel(ctx);
        }
        if (DOWNLOAD_STICKER_MAINTENANCE) {
          return ctx.reply(MENU_MAINTENANCE_TEXT);
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        try {
          await withHeavyLock(async () => {
            const link = await ctx.telegram.getFileLink(ctx.message.video.file_id);
            const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 30000 });
            const tmpDir = ensureTempDir('sp_aud_');
            const tmpIn = path.join(tmpDir, 'in.mp4');
            const tmpOut = path.join(tmpDir, 'out.mp3');
            fs.writeFileSync(tmpIn, Buffer.from(res.data));
            await new Promise((resolve, reject) => {
              execFile(FFMPEG_BIN, ['-y', '-i', tmpIn, '-vn', '-ab', '192k', tmpOut], { timeout: 25000 }, (err) => (err ? reject(err) : resolve()));
            }).then(async () => {
              await ctx.replyWithAudio({ source: tmpOut }, { title: 'SPIDERIZ Audio' });
            }).finally(() => {
              try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
            });
          });
          return;
        } catch (_) {
          addLimit(ctx.from.id, 1);
          return ctx.reply('Gagal mengubah video ke audio. (Limit dikembalikan)');
        }
      }

      if (!isGroupChat(ctx)) {
        const anon = getAnonymousSession(ctx.from.id);
        if (anon && anon.status === 'paired' && anon.partner_id) {
          return ctx.telegram.sendVideo(anon.partner_id, ctx.message.video.file_id, { caption: ctx.message.caption || '' });
        }
        return ctx.reply(WELCOME_TEXT);
      }
    } catch (err) {
      console.error(`[${formatWib()}] video handler error:`, err.message);
    }
  });

  bot.on('animation', async (ctx) => {
    try {
      if (isGroupChat(ctx)) {
        const ready = await ensureGroupReady(ctx);
        if (!ready.ok) return;
      } else if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }
      const caption = (ctx.message.caption || '').trim().toLowerCase();
      if (/^[./](stiker|sticker|s)(?:@[a-z0-9_]+)?(?:\s|$)/i.test(caption)) {
        if (!(await isJoinedInfoChannel(ctx, ctx.from.id))) {
          return replyMustJoinInfoChannel(ctx);
        }
        if (DOWNLOAD_STICKER_MAINTENANCE) {
          return ctx.reply(MENU_MAINTENANCE_TEXT);
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        ctx.sendChatAction('choose_sticker').catch(() => {});
        try {
          await withStickerDeadline(async () => {
            const webmBuf = await withHeavyLock(async () => {
              const link = await ctx.telegram.getFileLink(ctx.message.animation.file_id);
              const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 25000, maxContentLength: 20 * 1024 * 1024 });
              return convertVideoBufferToWebmSticker(Buffer.from(res.data));
            });
            addCoin(ctx.from.id, 1);
            return await sendStickerSafe(ctx, webmBuf, 'gif_stiker.webm');
          });
          return;
        } catch (err) {
          console.error(`[${formatWib()}] gif .stiker error:`, formatDetailedError(err));
          addLimit(ctx.from.id, 1);
          if (err && err.isTelegramNetworkError) {
            return ctx.reply('Gagal mengirim stiker, jaringan ke Telegram putus, coba lagi');
          }
          return ctx.reply(`Gagal membuat stiker dari GIF: ${formatDetailedError(err)}. (Limit dikembalikan)`);
        }
      }
      if (!isGroupChat(ctx)) {
        const anon = getAnonymousSession(ctx.from.id);
        if (anon && anon.status === 'paired' && anon.partner_id) {
          return ctx.telegram.sendAnimation(anon.partner_id, ctx.message.animation.file_id, { caption: ctx.message.caption || '' });
        }
        return ctx.reply(WELCOME_TEXT);
      }
    } catch (err) {
      console.error(`[${formatWib()}] animation handler error:`, err.message);
    }
  });

  bot.on('document', async (ctx) => {
    try {
      if (isGroupChat(ctx)) {
        const ready = await ensureGroupReady(ctx);
        if (!ready.ok) return;
      } else if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }
      const doc = ctx.message.document;
      const mime = String((doc && doc.mime_type) || '').toLowerCase();
      const caption = (ctx.message.caption || '').trim().toLowerCase();
      if (doc && /^[./](stiker|sticker|s)(?:@[a-z0-9_]+)?(?:\s|$)/i.test(caption) && mime.startsWith('image/')) {
        if (!(await isJoinedInfoChannel(ctx, ctx.from.id))) {
          return replyMustJoinInfoChannel(ctx);
        }
        return handleStickerCommand(ctx, 'stiker', '');
      }
      if (doc && DOWNLOAD_STICKER_MAINTENANCE && (
        (/^[./](stiker|sticker|s)(?:@[a-z0-9_]+)?(?:\s|$)/i.test(caption) && mime.startsWith('video/')) ||
        (/^[./]toaudio(?:@[a-z0-9_]+)?(?:\s|$)/i.test(caption) && mime.startsWith('video/'))
      )) {
        if (!(await isJoinedInfoChannel(ctx, ctx.from.id))) {
          return replyMustJoinInfoChannel(ctx);
        }
        return ctx.reply(MENU_MAINTENANCE_TEXT);
      }
      if (!isGroupChat(ctx)) {
        const anon = getAnonymousSession(ctx.from.id);
        if (anon && anon.status === 'paired' && anon.partner_id && doc) {
          return ctx.telegram.sendDocument(anon.partner_id, doc.file_id, { caption: ctx.message.caption || '' });
        }
      }
    } catch (err) {
      console.error(`[${formatWib()}] document handler error:`, err.message);
    }
  });

  bot.on('voice', async (ctx) => {
    try {
      if (isGroupChat(ctx)) {
        const ready = await ensureGroupReady(ctx);
        if (!ready.ok) return;
      } else if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }
      if (!isGroupChat(ctx)) {
        const anon = getAnonymousSession(ctx.from.id);
        if (anon && anon.status === 'paired' && anon.partner_id) {
          return ctx.telegram.sendVoice(anon.partner_id, ctx.message.voice.file_id, { caption: ctx.message.caption || '' });
        }
      }
    } catch (err) {
      console.error(`[${formatWib()}] voice handler error:`, err.message);
    }
  });

  bot.on('audio', async (ctx) => {
    try {
      if (isGroupChat(ctx)) {
        const ready = await ensureGroupReady(ctx);
        if (!ready.ok) return;
      } else if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }
      if (!isGroupChat(ctx)) {
        const anon = getAnonymousSession(ctx.from.id);
        if (anon && anon.status === 'paired' && anon.partner_id) {
          return ctx.telegram.sendAudio(anon.partner_id, ctx.message.audio.file_id, { caption: ctx.message.caption || '' });
        }
      }
    } catch (err) {
      console.error(`[${formatWib()}] audio handler error:`, err.message);
    }
  });

  const GIVEAWAY_FORMAT_TEXT =
    `Gunakan Command:\n` +
    `/addhadiah - Tambah hadiah & jumlah winner\n` +
    `/delhadiah - Hapus hadiah\n` +
    `/addsyarat - Tambah channel/grup syarat join\n` +
    `/chpost - Tambah channel/grup tujuan post\n` +
    `/addclaim - Akun untuk claim hadiah\n` +
    `/addtime - Atur waktu / durasi giveaway\n` +
    `/catatan - Tambah catatan giveaway (ketik "kosong" jika tidak ada)\n` +
    `/data - Refresh preview format lengkap\n` +
    `/postgiveaway - Posting giveaway\n` +
    `/manualinfowin - Umumkan pemenang manual\n` +
    `/cancel - Batalkan giveaway`;

  function buildGiveawayFormHeader(userId, draft) {
    const nextNum = getNextGiveawayNum();
    const totalWinner = (draft.hadiah || []).reduce((sum, h) => sum + Math.max(1, Number(h.winners || 1)), 0);
    const hadiahLines = draft.hadiah.length > 0
      ? draft.hadiah.map((h, i) => `${i + 1}. ${h.name} – ${h.winners} winner`).join('\n')
      : 'kosong';
    return (
      `📝 Form Giveaway #${nextNum}\n\n` +
      `🎁 Hadiah:\n${hadiahLines}\n\n` +
      `📢 Channel Syarat: ${draft.syarat || 'kosong'}\n` +
      `📣 Post Channel: ${draft.post_channel || 'kosong'}\n` +
      `🎯 Claim Hadiah: ${draft.claim || 'kosong'}\n\n` +
      `👑 Total Winner: ${totalWinner}\n` +
      `⏳ Durasi: ${draft.duration_text || 'kosong'}\n` +
      `🏁 Selesai: ${draft.end_time_str || '-'}\n` +
      `📝 Catatan: ${draft.catatan || 'kosong'}`
    );
  }

  function buildGiveawayPreviewSection(userId, draft) {
    const nextNum = getNextGiveawayNum();
    const hadiahLines = draft.hadiah.length > 0
      ? draft.hadiah.map((h, i) => `${i + 1}. ${h.name} (${h.winners} pemenang)`).join('\n')
      : '1. (belum diisi — klik /addhadiah)';
    const syaratBlock = draft.syarat
      ? `📌 SYARAT MENGIKUTI:\nWajib join channel: ${draft.syarat}\n\n`
      : '';
    return (
      `📋 PREVIEW GIVEAWAY #${nextNum}:\n` +
      `🎉 GIVEAWAY #${nextNum} MULAI\n\n` +
      `🎁 HADIAH:\n${hadiahLines}\n\n` +
      `${syaratBlock}` +
      `⏰ Durasi: ${draft.duration_text || '(belum diisi — klik /addtime)'}\n` +
      `🎊 Selesai: ${draft.end_time_str || '-'}\n\n` +
      `👤 Total Peserta: 0 orang`
    );
  }

  function buildGiveawayBuilderMessage(userId, draft, statusHeader = '') {
    const head = statusHeader ? `${statusHeader}\n\n` : '';
    return `${head}${buildGiveawayFormHeader(userId, draft)}\n\n${GIVEAWAY_FORMAT_TEXT}\n\n${buildGiveawayPreviewSection(userId, draft)}`;
  }

  async function deleteGiveawayMsgSafe(chatId, msgId) {
    if (!chatId || !msgId || Number(msgId) <= 0) return;
    try {
      await bot.telegram.deleteMessage(chatId, Number(msgId));
    } catch (_) {}
  }

  function collectGiveawayChatterTasks(ctx, draft, deleteUserMsg = true) {
    const chatId = (draft && draft.builder_chat_id) || (ctx && ctx.chat && String(ctx.chat.id)) || '';
    const tasks = [];
    if (draft && Number(draft.prompt_msg_id) > 0) {
      tasks.push(deleteGiveawayMsgSafe(chatId, draft.prompt_msg_id));
      draft.prompt_msg_id = 0;
    }
    if (deleteUserMsg && ctx && ctx.message && ctx.message.message_id && Number(ctx.message.message_id) !== Number((draft && draft.builder_msg_id) || 0)) {
      tasks.push(deleteGiveawayMsgSafe(ctx.chat.id, ctx.message.message_id));
    }
    return tasks;
  }

  async function cleanGiveawayChatter(ctx, draft, deleteUserMsg = true) {
    const tasks = collectGiveawayChatterTasks(ctx, draft, deleteUserMsg);
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  async function upsertGiveawayBuilderMsg(ctx, userId, draft, statusBanner = '', extraTasks = []) {
    const chatId = draft.builder_chat_id || String(ctx.chat.id);
    const fullText = buildGiveawayBuilderMessage(userId, draft, statusBanner);
    if (Number(draft.builder_msg_id) > 0) {
      try {
        await Promise.all([
          ...extraTasks,
          ctx.telegram.editMessageText(chatId, Number(draft.builder_msg_id), undefined, fullText)
        ]);
        saveGiveawayDraft(userId, draft);
        return;
      } catch (err) {
        const msg = String((err && (err.description || err.message)) || '');
        if (/message is not modified/i.test(msg)) {
          saveGiveawayDraft(userId, draft);
          return;
        }
      }
    }
    if (extraTasks.length > 0) {
      await Promise.all(extraTasks);
    }
    const sent = await ctx.reply(fullText);
    draft.builder_chat_id = String(ctx.chat.id);
    draft.builder_msg_id = sent.message_id;
    saveGiveawayDraft(userId, draft);
  }

  function buildGiveawayStepStatus(draft, statusLine) {
    const missing = [];
    if (!draft.hadiah || draft.hadiah.length === 0) missing.push('/addhadiah');
    if (!draft.post_channel) missing.push('/chpost');
    if (!draft.claim) missing.push('/addclaim');
    if (!draft.end_time_ts) missing.push('/addtime');
    const nextHint = missing.length > 0
      ? `Lanjut isi: ${missing.join(', ')}`
      : `Semua data wajib sudah lengkap! Klik /postgiveaway untuk mulai.`;
    return `${statusLine}\n${nextHint}`;
  }

  function normalizeGiveawayChatTarget(rawInput) {
    let target = String(rawInput || '').trim().split(/\s+/)[0].trim();
    if (!target) return '';
    if (/^https?:\/\/t\.me\//i.test(target)) {
      const slug = target.replace(/^https?:\/\/t\.me\//i, '').split(/[/?#]/)[0];
      if (slug && !slug.startsWith('+')) target = `@${slug}`;
    }
    if (!target.startsWith('@') && !/^-?\d+$/.test(target)) {
      target = `@${target.replace(/^@+/, '')}`;
    }
    return target;
  }

  const ADD_HADIAH_PROMPT_TEXT =
    `🎁 Ketik nama hadiah (ketik 1 hadiah aja)\n` +
    `Contoh: daget 1k\n\n` +
    `Jangan langsung banyak kirim hadiah ya, klik /addhadiah lagi kalo mau nambah hadiah`;

  const ADD_HADIAH_WINNER_PROMPT_TEXT =
    `Kirim jumlah pemenang berupa angka ya\n` +
    `Contoh: 3`;

  function applyGiveawayStepInput(userId, step, rawInput) {
    const draft = getGiveawayDraft(userId);
    const value = String(rawInput || '').trim();

    if (step === 'hadiah_name') {
      if (!value) {
        return { ok: false, message: ADD_HADIAH_PROMPT_TEXT };
      }
      const explicitParen = value.match(/^(.+?)\s*\((\d{1,3})\s*(?:pemenang|org|orang|winner|winners)?\)\s*$/i);
      if (explicitParen) {
        const prizeName = explicitParen[1].trim();
        const winners = Math.max(1, Math.min(100, parseInt(explicitParen[2], 10) || 1));
        draft.hadiah.push({ name: prizeName, winners });
        draft.pending_hadiah_name = '';
        draft.pending_step = '';
        saveGiveawayDraft(userId, draft);
        return { ok: true };
      }
      draft.pending_hadiah_name = value;
      draft.pending_step = 'hadiah_winner';
      saveGiveawayDraft(userId, draft);
      return {
        ok: true,
        promptNext: ADD_HADIAH_WINNER_PROMPT_TEXT
      };
    }

    if (step === 'hadiah_winner') {
      if (!draft.pending_hadiah_name) {
        draft.pending_step = 'hadiah_name';
        saveGiveawayDraft(userId, draft);
        return { ok: false, message: ADD_HADIAH_PROMPT_TEXT };
      }
      const m = value.match(/^(\d{1,3})(?:\s*(?:winner|winners|pemenang|orang|org))?$/i);
      const num = m ? parseInt(m[1], 10) : 0;
      if (!num || num < 1 || num > 100) {
        return { ok: false, message: ADD_HADIAH_WINNER_PROMPT_TEXT };
      }
      draft.hadiah.push({ name: draft.pending_hadiah_name, winners: num });
      draft.pending_hadiah_name = '';
      draft.pending_step = '';
      saveGiveawayDraft(userId, draft);
      return { ok: true };
    }

    if (step === 'delhadiah') {
      if (draft.hadiah.length === 0) {
        draft.pending_step = '';
        saveGiveawayDraft(userId, draft);
        return { ok: true };
      }
      if (/^(all|semua)$/i.test(value)) {
        draft.hadiah = [];
        draft.pending_step = '';
        saveGiveawayDraft(userId, draft);
        return { ok: true };
      }
      const idx = parseInt(value.replace(/[^\d]/g, ''), 10) - 1;
      if (Number.isNaN(idx) || idx < 0 || idx >= draft.hadiah.length) {
        return {
          ok: false,
          message: `Nomor hadiah tidak valid! Kirim angka 1 - ${draft.hadiah.length} atau "semua".`
        };
      }
      draft.hadiah.splice(idx, 1);
      draft.pending_step = '';
      saveGiveawayDraft(userId, draft);
      return { ok: true };
    }

    if (step === 'syarat') {
      if (!value) {
        return {
          ok: false,
          message: '📢 Kirim username/ID channel atau grup syarat join\n(Contoh: @channelsyarat, atau ketik "kosong" untuk menghapus syarat)'
        };
      }
      if (/^(kosong|hapus|none|-)$/i.test(value)) {
        draft.syarat = '';
        draft.pending_step = '';
        saveGiveawayDraft(userId, draft);
        return { ok: true };
      }
      const target = normalizeGiveawayChatTarget(value);
      draft.syarat = target;
      draft.pending_step = '';
      saveGiveawayDraft(userId, draft);
      return { ok: true };
    }

    if (step === 'post_channel') {
      if (!value) {
        return {
          ok: false,
          message: '📣 Kirim username/ID channel atau grup tujuan post giveaway\n(Contoh: @channelpost)'
        };
      }
      const target = normalizeGiveawayChatTarget(value);
      draft.post_channel = target;
      draft.pending_step = '';
      saveGiveawayDraft(userId, draft);
      return { ok: true };
    }

    if (step === 'claim') {
      if (!value) {
        return { ok: false, message: '🎯 Kirim akun tujuan claim hadiahnya ya\n(Contoh: @afzbrr)' };
      }
      draft.claim = value;
      draft.pending_step = '';
      saveGiveawayDraft(userId, draft);
      return { ok: true };
    }

    if (step === 'catatan') {
      if (!value || /^(kosong|hapus|none|-)$/i.test(value)) {
        draft.catatan = '';
      } else {
        draft.catatan = value;
      }
      draft.pending_step = '';
      saveGiveawayDraft(userId, draft);
      return { ok: true };
    }

    if (step === 'time') {
      if (!value) {
        return { ok: false, message: '⏳ Kirim waktu atau durasi giveawaynya ya\n(Contoh: 10.00 wib atau 60 menit)' };
      }
      const monthsId = [
        'januari', 'februari', 'maret', 'april', 'mei', 'juni',
        'juli', 'agustus', 'september', 'oktober', 'november', 'desember'
      ];
      const monthLookup = {
        januari: 0, jan: 0, februari: 1, feb: 1, maret: 2, mar: 2,
        april: 3, apr: 3, mei: 4, juni: 5, jun: 5, juli: 6, jul: 6,
        agustus: 7, agu: 7, agt: 7, september: 8, sep: 8, sept: 8,
        oktober: 9, okt: 9, november: 10, nov: 10, desember: 11, des: 11
      };
      const formatDurationId = (diffMs) => {
        const totalSec = Math.max(1, Math.round(diffMs / 1000));
        if (totalSec < 60) return `${totalSec} detik`;
        const totalMin = Math.max(1, Math.round(diffMs / 60000));
        const days = Math.floor(totalMin / 1440);
        const hours = Math.floor((totalMin % 1440) / 60);
        const mins = totalMin % 60;
        const parts = [];
        if (days > 0) parts.push(`${days} hari`);
        if (hours > 0) parts.push(`${hours} jam`);
        if (mins > 0) parts.push(`${mins} menit`);
        return parts.join(' ') || '1 menit';
      };
      const formatWibDateTime = (ms) => {
        const d = new Date(ms + 7 * 3600 * 1000);
        const day = d.getUTCDate();
        const month = monthsId[d.getUTCMonth()];
        const hh = String(d.getUTCHours()).padStart(2, '0');
        const mm = String(d.getUTCMinutes()).padStart(2, '0');
        return `${day} ${month} ${hh}.${mm} wib`;
      };

      const raw = value.toLowerCase();
      const nowMs = Date.now();
      const wibNow = new Date(nowMs + 7 * 3600 * 1000);
      let endTs = 0;
      let durationText = '';

      const clockMatch = raw.match(/^(\d{1,2})[.:](\d{2})(?:\s*wib)?$/i);
      const dateClockMatch = raw.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{1,2})[.:](\d{2})(?:\s*wib)?$/i);

      if (clockMatch) {
        const hh = parseInt(clockMatch[1], 10);
        const mm = parseInt(clockMatch[2], 10);
        if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
          return { ok: false, message: 'Jam tidak valid! Kirim ulang ya (Contoh: 10.00 wib atau 20.30 wib)' };
        }
        endTs = Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth(), wibNow.getUTCDate(), hh, mm, 0) - 7 * 3600 * 1000;
        if (endTs <= nowMs) {
          endTs += 24 * 3600 * 1000;
        }
        durationText = formatDurationId(endTs - nowMs);
      } else if (dateClockMatch && monthLookup[dateClockMatch[2]] !== undefined) {
        const dd = parseInt(dateClockMatch[1], 10);
        const mo = monthLookup[dateClockMatch[2]];
        const hh = parseInt(dateClockMatch[3], 10);
        const mm = parseInt(dateClockMatch[4], 10);
        if (dd < 1 || dd > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
          return { ok: false, message: 'Tanggal/jam tidak valid! Contoh: 15 desember 10.00 wib' };
        }
        const yr = wibNow.getUTCFullYear();
        endTs = Date.UTC(yr, mo, dd, hh, mm, 0) - 7 * 3600 * 1000;
        if (endTs <= nowMs) {
          endTs = Date.UTC(yr + 1, mo, dd, hh, mm, 0) - 7 * 3600 * 1000;
        }
        durationText = formatDurationId(endTs - nowMs);
      } else if (/^\d+$/.test(raw)) {
        const mins = parseInt(raw, 10);
        if (!mins || mins < 1) {
          return { ok: false, message: 'Masukkan angka menit minimal 1 (Contoh: 60 atau 5 menit)' };
        }
        endTs = nowMs + Math.min(mins * 60000, 30 * 86400 * 1000);
        durationText = formatDurationId(endTs - nowMs);
      } else {
        const unitRegex = /(\d+)\s*(detik|dtk|sec|s|menit|mnt|min|m|jam|hr|j|h|hari|day|d)/gi;
        let m;
        let totalMs = 0;
        const durLabels = [];
        while ((m = unitRegex.exec(raw)) !== null) {
          const val = parseInt(m[1], 10);
          const unit = m[2].toLowerCase();
          if (!val || val <= 0) continue;
          if (/^(detik|dtk|sec|s)$/.test(unit)) {
            totalMs += val * 1000;
            durLabels.push(`${val} detik`);
          } else if (/^(menit|mnt|min|m)$/.test(unit)) {
            totalMs += val * 60 * 1000;
            durLabels.push(`${val} menit`);
          } else if (/^(jam|j|h)$/.test(unit)) {
            totalMs += val * 3600 * 1000;
            durLabels.push(`${val} jam`);
          } else if (/^(hari|hr|day|d)$/.test(unit)) {
            totalMs += val * 86400 * 1000;
            durLabels.push(`${val} hari`);
          }
        }
        if (totalMs < 10000) {
          return { ok: false, message: 'Format waktu tidak dikenali (minimal 10 detik)!\nContoh: 10.00 wib atau 60 menit' };
        }
        endTs = nowMs + Math.min(totalMs, 30 * 86400 * 1000);
        durationText = durLabels.join(' ');
      }

      const endStr = formatWibDateTime(endTs);
      draft.duration_text = durationText;
      draft.end_time_ts = endTs;
      draft.end_time_str = endStr;
      draft.pending_step = '';
      saveGiveawayDraft(userId, draft);
      return { ok: true };
    }

    return { ok: false, message: GIVEAWAY_FORMAT_TEXT };
  }

  bot.on('text', async (ctx) => {
    try {
      const rawText = (ctx.message.text || '').trim();
      captureQuizDiscussionForward(ctx.message);
      captureDaduDiscussionForward(ctx.message);
      if (!rawText) return;

      // Support /cmd@spideriz_bot and /cmd aliases for menu, sticker, giveaway, and main commands
      const cleanBotUname = botUsername.replace(/^@/, '').toLowerCase();
      const slashAllowedCmds = new Set([
        'menu', 'me', 'help', 'pasangantoday', 'jadian', 'couplegc', 'lagu', 'play', 'song', 'mp3',
        'menudownload', 'menustiker', 'menusticker', 'stiker', 'sticker', 's', 'brat', 'bratvid', 'ttp', 'attp',
        'artimimpi', 'cekjin', 'menfess', 'mf', 'batal', 'quiz', 'tapemoji', 'dadu', 'menugamegcch', 'gamegcch', 'postquiz', 'ww',
        'translate', 'tr', 'kalkulator', 'calc', 'hitung', 'liriklagu', 'lirik',
        'qc', 'qc2', 'stikergc', 'stikerteks', 'stikerssip', 'stikercampuran',
        'stikerteksip', 'stikerteksip2', 'fototeksip', 'emojimix', 'toimage', 'toimg', 'wm',
        'instagram', 'ig', 'tiktok', 'tt', 'spotify', 'facebook', 'fb',
        'threads', 'x', 'twitter', 'capcut', 'am', 'pinterest', 'pin', 'toaudio',
        'cekganteng', 'cekcantik', 'cekimut', 'pantun', 'puisi', 'faktaunik', 'katabijak',
        'kick', 'warn', 'ban', 'unban', 'mute', 'unmute', 'admin',
        'buatgiveaway', 'new', 'addhadiah', 'delhadiah', 'addsyarat', 'delsyarat',
        'chpost', 'channelbuat', 'addpost', 'addclaim', 'addtime', 'addwaktu', 'data', 'postgiveaway',
        'mygiveaway', 'cancel', 'manualinfowin', 'catatan', 'menurandom',
        'event', 'eventon', 'eventoff', 'eventbc', 'eventend', 'deleteevent', 'resetevent', 'invite', 'undang', 'ref',
        'laporan', 'saran', 'reqfitur', 'pengaduan', 'resetpengaduan', 'buatdaget', 'buatdagetch', 'resetdaget', 'bandaget', 'unbandaget',
        'leaderboarduser', 'leaderboardgc', 'leaderboardgrup', 'leaderboardch', 'leaderboardinvite',
        'leaderboardlimit', 'leaderboardcoin', 'outgc', 'outch'
      ]);
      let text = rawText;
      if (rawText.startsWith('/')) {
        const slashMatch = rawText.match(/^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i);
        if (slashMatch) {
          let sCmd = slashMatch[1].toLowerCase();
          const sTarget = (slashMatch[2] || '').toLowerCase();
          let sRest = slashMatch[3] || '';
          if (sCmd === 'add' && /^claim(?:\s|$)/i.test(sRest)) {
            sCmd = 'addclaim';
            sRest = sRest.replace(/^claim\s*/i, '').trim();
          }
          if ((sTarget && sTarget === cleanBotUname) || (!sTarget && (!isGroupChat(ctx) || slashAllowedCmds.has(sCmd)))) {
            if (sCmd !== 'start') {
              text = `.${sCmd === 'help' ? 'menu' : sCmd}${sRest ? ` ${sRest}` : ''}`;
            }
          }
        }
      }

      let groupReady = { ok: true, group: null };
      if (isGroupChat(ctx)) {
        groupReady = await ensureGroupReady(ctx);
      }

      if (isPrivateBotBlocked(ctx)) {
        return ctx.reply(PRIVATE_BOT_BLOCKED_TEXT);
      }

      // 1. PRIORITY HANDLER: "bot" (Group & Private, checks OWNER_ID first)
      if (text.toLowerCase().trim() === 'bot') {
        if (isOwner(ctx)) {
          return ctx.reply('HALO FAIZ GANTENG, BOT ONLINE YA ABANGKU 🔥');
        } else {
          return ctx.reply('BOT ONLINE YA, silahkan ketik .menu untuk melihat semua menu');
        }
      }

    const user = ctx.state.dbUser || getUser(ctx.from.id, ctx.from);

    // 2. Group Protection Checks
    if (isGroupChat(ctx)) {
      const group = groupReady.group || getGroup(ctx.chat.id);
      const hasTextProtections = Boolean(group && (group.antitagsw || group.antilink || group.antibadword));
      const adminOrOwner = hasTextProtections ? (isOwner(ctx) || (await isGroupAdmin(ctx))) : true;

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

      if (ctx.message.reply_to_message && ctx.message.reply_to_message.from) {
        const replySender = ctx.message.reply_to_message.from;
        if (isRealTelegramUser(replySender.id, replySender)) {
          const target = getUser(replySender.id, replySender);
          if (target.afk_reason && String(target.id) !== String(ctx.from.id)) {
            await ctx.reply(`💤 ${displayNameWithOwner(target)} sedang AFK: ${target.afk_reason}`);
          }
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

    const startMatch = rawText.match(/^\/start(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
    if (startMatch) {
      const startPayload = String(startMatch[1] || '').trim();
      const gwDeepMatch = startPayload.match(/^gw_(\d+)$/i);
      if (gwDeepMatch) {
        if (isGroupChat(ctx)) {
          return ctx.reply(`Silahkan buka chat pribadi dengan bot untuk ikut giveaway: ${botUsername}`);
        }
        const gwId = parseInt(gwDeepMatch[1], 10);
        const joinRes = await attemptJoinGiveaway(ctx, gwId);
        if (joinRes.notFound) {
          return ctx.reply('❌ Giveaway tidak ditemukan atau sudah dihapus.');
        }
        if (joinRes.ended) {
          return ctx.reply(`⚠️ Giveaway #${joinRes.giveawayNum} ini sudah berakhir!`);
        }
        if (joinRes.notJoined) {
          return ctx.reply(`❌ GAGAL IKUT GIVEAWAY, SILAHKAN MASUK KE CHANNEL ${joinRes.target} DULU`);
        }
        if (joinRes.missingPdn) {
          return ctx.reply(`⚠️ Wajib pakai PDN "${joinRes.pdn}" di nama/bio profil Telegram kamu!`);
        }
        if (joinRes.already) {
          return ctx.reply(`ℹ️ Kamu sudah terdaftar di GIVEAWAY #${joinRes.giveawayNum}! Total peserta: ${joinRes.count} orang`);
        }
        await ctx.reply('✅ BERHASIL IKUTAN GIVEAWAY, SEMOGA MENANG YA');
        await refreshGiveawayMessageCount(gwId).catch(() => {});
        if (isRemoteStoreConfigured()) {
          await flushDbToRemote().catch(() => {});
        } else {
          scheduleRemoteSync();
        }
        return;
      }
      if (/^daget_\d+$/i.test(startPayload)) {
        await handleDagetStart(ctx, startPayload).catch((err) => {
          console.error(`[${formatWib()}] text start daget error:`, err && err.message ? err.message : err);
        });
        return;
      }
      if (/^ref_\d+$/i.test(startPayload)) {
        await handleReferralStart(ctx, startPayload).catch((err) => {
          console.error(`[${formatWib()}] text start referral error:`, err && err.message ? err.message : err);
        });
      }
      if (startPayload.toLowerCase() === 'quiz') {
        return handleQuizCommand(ctx, botUsername);
      }
      if (startPayload.toLowerCase() === 'dadu') {
        return handleDaduCommand(ctx, botUsername);
      }
      return ctx.reply(WELCOME_TEXT, { link_preview_options: { is_disabled: true } });
    }

    // 3. Dot Commands
    if (text.startsWith('.')) {
      const rawBody = text.slice(1).trim();
      if (!rawBody) return;

      const spaceIdx = rawBody.search(/\s/);
      let rawCmd = (spaceIdx === -1 ? rawBody : rawBody.slice(0, spaceIdx)).toLowerCase();
      let cmd = rawCmd.replace(/@[a-z0-9_]+$/i, '');
      let argsText = spaceIdx === -1 ? '' : rawBody.slice(spaceIdx + 1).trim();
      let args = argsText ? argsText.split(/\s+/) : [];

      // Helpful command aliases so common typos and requested sticker aliases resolve cleanly
      if (cmd === 's' || cmd === 'sticker') cmd = 'stiker';
      else if (cmd === 'toimg') cmd = 'toimage';
      else if (cmd === 'stikerssip') cmd = 'stikerteksip';
      else if (cmd === 'stikerteks') cmd = 'ttp';
      else if (cmd === 'stikergc') cmd = 'qc';
      else if (cmd === 'stikercampuran') cmd = 'emojimix';
      else if (cmd === 'qc2') cmd = 'stikerteksip2';
      else if (cmd === 'mp3') cmd = 'lagu';
      else if (cmd === 'stikerteksip' && /^2(?:\s|$)/.test(argsText)) {
        cmd = 'stikerteksip2';
        argsText = argsText.replace(/^2\s*/, '').trim();
        args = argsText ? argsText.split(/\s+/) : [];
      } else if (cmd === 'brat' && /^vid(?:\s|$)/i.test(argsText)) {
        cmd = 'bratvid';
        argsText = argsText.replace(/^vid\s*/i, '').trim();
        args = argsText ? argsText.split(/\s+/) : [];
      } else if (cmd === 'anon' || cmd === 'anonymous') {
        cmd = 'menuanonymous';
      } else if (cmd === 'add' && /^claim(?:\s|$)/i.test(argsText)) {
        cmd = 'addclaim';
        argsText = argsText.replace(/^claim\s*/i, '').trim();
        args = argsText ? argsText.split(/\s+/) : [];
      } else if (/^eventend(\d+)$/i.test(cmd)) {
        const m = cmd.match(/^eventend(\d+)$/i);
        cmd = 'eventend';
        args = [m[1]];
        argsText = m[1];
      } else if (/^deleteevent(\d+)$/i.test(cmd)) {
        const m = cmd.match(/^deleteevent(\d+)$/i);
        cmd = 'deleteevent';
        args = [m[1]];
        argsText = m[1];
      }

      // Hidden owner-only commands (no channel-check hint, no coin reward for non-owners)
      if (cmd === 'mfsend') {
        return handleMfSend(ctx);
      }
      if (cmd === 'mfbalas') {
        return handleMfBalas(ctx);
      }

      if (!(await isJoinedInfoChannel(ctx, ctx.from.id))) {
        return replyMustJoinInfoChannel(ctx);
      }

      // Group guard: only admin-moderation commands require bot admin status
      const botAdminRequiredCmds = new Set([
        'open', 'close', 'pinchat', 'unpinchat', 'add', 'acc',
        'kick', 'warn', 'ban', 'unban', 'mute', 'unmute', 'admin',
        'antilink', 'antibadword', 'addbadword', 'antifoto', 'antistiker', 'antivideo', 'antitagsw', 'welcome'
      ]);
      if (isGroupChat(ctx) && !isOwner(ctx)) {
        if (botAdminRequiredCmds.has(cmd) && !(await isBotAdminInGroup(ctx))) {
          return ctx.reply('⚠️ Bot wajib dijadikan Admin grup dulu agar bisa menjalankan fitur pengaturan/moderasi grup ini!');
        }
      }

      let freshUser = user;
      if (cmd !== 'nyerah' && cmd !== 'stopgame' && cmd !== 'skipgame' && cmd !== 'hint' && cmd !== 'clue' && cmd !== 'batal' && cmd !== 'postquiz' && cmd !== 'postgiveaway') {
        addCoin(ctx.from.id, 1);
        freshUser = getUser(ctx.from.id, ctx.from);
      }

      // Quiz builder commands (.quiz, /postquiz, /batal), Tap Emoji (.tapemoji), & Dadu (.dadu)
      if (cmd === 'quiz') {
        return handleQuizCommand(ctx, botUsername);
      }
      if (cmd === 'tapemoji') {
        return handleTapEmojiCommand(ctx, botUsername);
      }
      if (cmd === 'dadu') {
        return handleDaduCommand(ctx, botUsername);
      }
      if (cmd === 'liriklagu' || cmd === 'lirik') {
        return handleLirikLaguCommand(ctx, args.join(' '));
      }
      if (cmd === 'postquiz') {
        if (isGroupChat(ctx)) {
          return ctx.reply('Post quiz hanya bisa di chat pribadi bot ya abangku.');
        }
        return handleQuizPostCommand(ctx, bot);
      }
      if (cmd === 'batal' && !isGroupChat(ctx)) {
        if (await handleDaduCancelCommand(ctx)) return;
        if (await handleQuizCancelCommand(ctx)) return;
      }

      // --- MENUS ---
      if (cmd === 'menu') {
        if (markInviteMenuUsed(ctx.from.id)) {
          scheduleRemoteSync();
        }
        const sub = (args[0] || '').toLowerCase();
        const subFull = args.join(' ').trim().toLowerCase().replace(/\s+/g, ' ');
        if (!sub) return ctx.reply(getMainMenu(freshUser, isOwner(ctx)));
        if (subFull === 'game gc ch' || subFull === 'gamegcch' || subFull === 'gc ch' || subFull === 'gcch') {
          return ctx.reply(MENU_GAME_GC_CH);
        }
        if (sub === 'download') return ctx.reply(MENU_DOWNLOAD);
        if (sub === 'game') return ctx.reply(MENU_GAME);
        if (sub === 'grup') return ctx.reply(MENU_GRUP);
        if (sub === 'fun') return ctx.reply(MENU_FUN);
        if (sub === 'stiker' || sub === 'sticker') return ctx.reply(MENU_STIKER);
        if (sub === 'anonymous' || sub === 'anon') return ctx.reply(MENU_ANONYMOUS);
        if (sub === 'random') return ctx.reply(MENU_RANDOM);
        if (sub === 'ai') return ctx.reply(MENU_AI);
        if (sub === 'owner') return ctx.reply(MENU_OWNER);
        return ctx.reply(getMainMenu(freshUser, isOwner(ctx)));
      }
      if (cmd === 'menudownload') return ctx.reply(MENU_DOWNLOAD);
      if (cmd === 'menugame') return ctx.reply(MENU_GAME);
      if (cmd === 'menugamegcch' || cmd === 'gamegcch') return ctx.reply(MENU_GAME_GC_CH);
      if (cmd === 'menugrup') return ctx.reply(MENU_GRUP);
      if (cmd === 'menufun') return ctx.reply(MENU_FUN);
      if (cmd === 'menustiker' || cmd === 'menusticker') return ctx.reply(MENU_STIKER);
      if (cmd === 'menuanonymous' || cmd === 'menuanon') return ctx.reply(MENU_ANONYMOUS);
      if (cmd === 'menurandom') return ctx.reply(MENU_RANDOM);
      if (cmd === 'menuai') return ctx.reply(MENU_AI);
      if (cmd === 'menuowner') return ctx.reply(MENU_OWNER);

      // --- .start ---
      if (cmd === 'start') {
        if (isGroupChat(ctx)) {
          return ctx.reply(getMainMenu(freshUser, isOwner(ctx)));
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        await handleAnonymousStop(ctx, true);
        return handleAnonymousStart(ctx);
      }

      // --- .me ---
      if (cmd === 'me') {
        let bestPhotoId = null;

        try {
          const photos = await ctx.telegram.getUserProfilePhotos(ctx.from.id, 0, 1);
          if (photos && photos.total_count > 0 && photos.photos[0] && photos.photos[0].length > 0) {
            bestPhotoId = photos.photos[0][photos.photos[0].length - 1].file_id;
          }
        } catch (_) {}

        const caption = formatMeText(freshUser, isOwner(ctx));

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

      // --- MANUAL GIVEAWAY WINNER ANNOUNCEMENT (PRIVATE & GROUP) ---
      if (cmd === 'manualinfowin') {
        const allActive = getActiveGiveaways();
        let candidates = [];
        if (isGroupChat(ctx)) {
          const chatGws = allActive.filter((g) => String(g.chat_id) === String(ctx.chat.id));
          const adminOk = isOwner(ctx) || (await isGroupAdmin(ctx));
          candidates = chatGws.filter((g) => String(g.creator_id) === String(ctx.from.id) || adminOk);
        } else {
          const ownActive = allActive.filter((g) => String(g.creator_id) === String(ctx.from.id));
          candidates = ownActive.length > 0 ? ownActive : (isOwner(ctx) ? allActive : []);
        }

        if (candidates.length === 0) {
          return ctx.reply('ℹ️ Tidak ada giveaway aktif yang bisa diumumkan saat ini.');
        }

        let targetGw = null;
        const numArg = parseInt(String(args[0] || '').replace(/^#/, ''), 10);
        if (numArg > 0) {
          targetGw = candidates.find((g) => Number(g.giveaway_num) === numArg || Number(g.id) === numArg) || null;
          if (!targetGw) {
            return ctx.reply(`❌ Giveaway aktif #${numArg} tidak ditemukan.`);
          }
        } else if (candidates.length === 1) {
          targetGw = candidates[0];
        }

        if (targetGw) {
          await concludeGiveaway(targetGw);
          const label = targetGw.post_channel || targetGw.syarat || targetGw.chat_id;
          return ctx.reply(`✅ GIVEAWAY #${targetGw.giveaway_num} berhasil diumumkan secara manual ke ${label}!`);
        }

        const buttons = candidates.slice(0, 10).map((g) => {
          const label = g.post_channel || g.syarat || g.chat_id;
          return [Markup.button.callback(`🏁 Umumkan Giveaway #${g.giveaway_num} (${label})`, `gw_manual_win:${g.id}`)];
        });
        return ctx.reply(
          'Pilih giveaway aktif yang ingin diumumkan pemenangnya secara manual:',
          Markup.inlineKeyboard(buttons)
        );
      }

      // --- GIVEAWAY BUILDER COMMANDS (PRIVATE CHAT ONLY) ---
      const giveawayCmds = new Set([
        'buatgiveaway', 'new', 'addhadiah', 'delhadiah', 'addsyarat', 'delsyarat',
        'chpost', 'channelbuat', 'addpost', 'addclaim', 'addtime', 'addwaktu',
        'data', 'postgiveaway', 'mygiveaway', 'cancel', 'catatan'
      ]);

      if (giveawayCmds.has(cmd)) {
        if (isGroupChat(ctx)) {
          if (cmd === 'buatgiveaway' || cmd === 'new') {
            return ctx.reply(`Maaf, /buatgiveaway hanya bisa di chat pribadi dengan bot ya! Chat bot dulu di sini: ${botUsername}`);
          }
          return ctx.reply('Command giveaway hanya bisa di chat pribadi ya!');
        }

        if (cmd === 'buatgiveaway' || cmd === 'new') {
          const prevDraft = getGiveawayDraft(ctx.from.id);
          // Do NOT delete previous giveaway builder messages in creator's private chat!
          const delTasks = collectGiveawayChatterTasks(ctx, prevDraft, false);
          const freshDraft = resetGiveawayDraft(ctx.from.id);
          const [, sent] = await Promise.all([
            delTasks.length > 0 ? Promise.all(delTasks) : Promise.resolve(),
            ctx.reply(buildGiveawayBuilderMessage(ctx.from.id, freshDraft))
          ]);
          freshDraft.builder_chat_id = String(ctx.chat.id);
          freshDraft.builder_msg_id = sent.message_id;
          freshDraft.prompt_msg_id = 0;
          saveGiveawayDraft(ctx.from.id, freshDraft);
          return;
        }

        if (cmd === 'cancel') {
          if (isOwner(ctx) && !isGroupChat(ctx) && getSetting('pengaduan_reply_pending', '')) {
            setSetting('pengaduan_reply_pending', '');
            if (isRemoteStoreConfigured()) await flushDbToRemote().catch(() => {});
            return ctx.reply('❌ Balasan pengaduan dibatalkan.');
          }
          if (!isGroupChat(ctx) && getSetting(`daget_unban_pending:${ctx.from.id}`, '')) {
            setSetting(`daget_unban_pending:${ctx.from.id}`, '');
            if (isRemoteStoreConfigured()) await flushDbToRemote().catch(() => {});
            return ctx.reply('❌ Permohonan unban DANA Kaget dibatalkan.');
          }
          const prevDraft = getGiveawayDraft(ctx.from.id);
          const delTasks = collectGiveawayChatterTasks(ctx, prevDraft, true);
          const cancelMsg = '❌ Giveaway berhasil dibatalkan dan draft dihapus. Ketik /buatgiveaway jika ingin buat lagi.';
          if (prevDraft && Number(prevDraft.builder_msg_id) > 0) {
            try {
              await Promise.all([
                ...delTasks,
                ctx.telegram.editMessageText(prevDraft.builder_chat_id || ctx.chat.id, Number(prevDraft.builder_msg_id), undefined, cancelMsg)
              ]);
              clearGiveawayDraft(ctx.from.id);
              return;
            } catch (_) {}
          }
          if (delTasks.length > 0) await Promise.all(delTasks);
          clearGiveawayDraft(ctx.from.id);
          return ctx.reply(cancelMsg);
        }

        if (cmd === 'mygiveaway') {
          const list = getUserGiveaways(ctx.from.id);
          if (list.length === 0) {
            return ctx.reply('Kamu belum pernah membuat giveaway. Ketik /buatgiveaway untuk membuat!');
          }
          const lines = list.map((g) => {
            const st = g.status === 'active' ? '🟢 AKTIF' : '🥳🏁 SELESAI';
            return `#${g.giveaway_num} | ${st} | ${g.post_channel || g.syarat || g.chat_id}\n   Peserta: ${g.participant_count} orang | Selesai: ${g.end_time_str}`;
          });
          return ctx.reply(`🎉 DAFTAR GIVEAWAY KAMU\n\n${lines.join('\n\n')}`);
        }

        const draft = getGiveawayDraft(ctx.from.id);

        const sendStepPrompt = async (stepName, promptText, extraMutator = null) => {
          const delTasks = collectGiveawayChatterTasks(ctx, draft, true);
          draft.pending_step = stepName;
          if (typeof extraMutator === 'function') extraMutator(draft);
          const [, sentPrompt] = await Promise.all([
            delTasks.length > 0 ? Promise.all(delTasks) : Promise.resolve(),
            ctx.reply(promptText)
          ]);
          draft.builder_chat_id = draft.builder_chat_id || String(ctx.chat.id);
          draft.prompt_msg_id = sentPrompt.message_id;
          saveGiveawayDraft(ctx.from.id, draft);
        };

        const applyInlineAndRefresh = async (stepName, inputVal) => {
          const delTasks = collectGiveawayChatterTasks(ctx, draft, true);
          saveGiveawayDraft(ctx.from.id, draft);
          const res = applyGiveawayStepInput(ctx.from.id, stepName, inputVal);
          const updated = getGiveawayDraft(ctx.from.id);
          if (res.promptNext) {
            const [, sentNext] = await Promise.all([
              delTasks.length > 0 ? Promise.all(delTasks) : Promise.resolve(),
              ctx.reply(res.promptNext)
            ]);
            updated.builder_chat_id = updated.builder_chat_id || String(ctx.chat.id);
            updated.prompt_msg_id = sentNext.message_id;
            saveGiveawayDraft(ctx.from.id, updated);
            return;
          }
          if (res.ok) {
            await upsertGiveawayBuilderMsg(ctx, ctx.from.id, updated, '', delTasks);
            return;
          }
          const [, errPrompt] = await Promise.all([
            delTasks.length > 0 ? Promise.all(delTasks) : Promise.resolve(),
            ctx.reply(res.message)
          ]);
          updated.builder_chat_id = updated.builder_chat_id || String(ctx.chat.id);
          updated.prompt_msg_id = errPrompt.message_id;
          saveGiveawayDraft(ctx.from.id, updated);
        };

        if (cmd === 'addhadiah') {
          if (!argsText) {
            return sendStepPrompt(
              'hadiah_name',
              ADD_HADIAH_PROMPT_TEXT,
              (d) => { d.pending_hadiah_name = ''; }
            );
          }
          return applyInlineAndRefresh('hadiah_name', argsText);
        }

        if (cmd === 'delhadiah') {
          if (draft.hadiah.length === 0) {
            return sendStepPrompt('', '⚠️ Belum ada hadiah untuk dihapus. Klik /addhadiah untuk menambah hadiah.', (d) => { d.pending_step = ''; });
          }
          if (!argsText) {
            const list = draft.hadiah.map((h, i) => `${i + 1}. ${h.name} – ${h.winners} winner`).join('\n');
            return sendStepPrompt('delhadiah', `🗑️ Kirim nomor hadiah yang ingin dihapus (atau ketik "semua"):\n${list}`);
          }
          return applyInlineAndRefresh('delhadiah', argsText);
        }

        if (cmd === 'addsyarat') {
          if (!argsText) {
            return sendStepPrompt('syarat', '📢 Kirim username/ID channel atau grup syarat join ya\nContoh: @channelsyarat (atau ketik "kosong" untuk hapus syarat)');
          }
          return applyInlineAndRefresh('syarat', argsText);
        }

        if (cmd === 'delsyarat') {
          const delTasks = collectGiveawayChatterTasks(ctx, draft, true);
          draft.syarat = '';
          draft.pending_step = '';
          await upsertGiveawayBuilderMsg(ctx, ctx.from.id, draft, '', delTasks);
          return;
        }

        if (cmd === 'chpost' || cmd === 'channelbuat' || cmd === 'addpost') {
          if (!argsText) {
            return sendStepPrompt('post_channel', '📣 Kirim username/ID channel atau grup tujuan post giveaway ya\nContoh: @channelpost');
          }
          return applyInlineAndRefresh('post_channel', argsText);
        }

        if (cmd === 'addclaim') {
          if (!argsText) {
            return sendStepPrompt('claim', '🎯 Kirim akun untuk claim hadiah giveaway ya\nContoh: @afzbrr');
          }
          return applyInlineAndRefresh('claim', argsText);
        }

        if (cmd === 'catatan') {
          if (!argsText) {
            return sendStepPrompt(
              'catatan',
              `📝 Kirim catatan giveaway (akan muncul di bawah "Selesai")\nContoh: jangan lupa claim bawa link damin\n\nKetik "kosong" jika tidak ingin pakai catatan.`
            );
          }
          return applyInlineAndRefresh('catatan', argsText);
        }

        if (cmd === 'addtime' || cmd === 'addwaktu') {
          if (!argsText) {
            return sendStepPrompt('time', '⏳ Kirim waktu atau durasi giveawaynya ya\nContoh: 10.00 wib atau 60 menit');
          }
          return applyInlineAndRefresh('time', argsText);
        }

        if (cmd === 'data') {
          const delTasks = collectGiveawayChatterTasks(ctx, draft, true);
          draft.pending_step = '';
          draft.pending_hadiah_name = '';
          await upsertGiveawayBuilderMsg(ctx, ctx.from.id, draft, '', delTasks);
          return;
        }

        if (cmd === 'postgiveaway') {
          await cleanGiveawayChatter(ctx, draft, true);
          draft.pending_step = '';
          draft.pending_hadiah_name = '';
          saveGiveawayDraft(ctx.from.id, draft);

          const sendPostWarn = async (warnText) => {
            const sentWarn = await ctx.reply(warnText);
            draft.builder_chat_id = draft.builder_chat_id || String(ctx.chat.id);
            draft.prompt_msg_id = sentWarn.message_id;
            saveGiveawayDraft(ctx.from.id, draft);
          };

          const missing = [];
          if (!draft.hadiah || draft.hadiah.length === 0) missing.push('/addhadiah');
          if (!draft.post_channel) missing.push('/chpost');
          if (!draft.claim) missing.push('/addclaim');
          if (!draft.end_time_ts) missing.push('/addtime');
          if (missing.length > 0) {
            return sendPostWarn(`⚠️ Data giveaway belum lengkap! Lengkapi dulu:\n${missing.join(', ')}`);
          }
          if (Date.now() >= Number(draft.end_time_ts)) {
            return sendPostWarn('⚠️ Waktu giveaway sudah terlewat! Silakan atur ulang dengan /addtime');
          }

          let targetChatId = draft.post_channel;
          try {
            const chatInfo = await ctx.telegram.getChat(draft.post_channel);
            if (chatInfo && chatInfo.id) {
              targetChatId = String(chatInfo.id);
            }
          } catch (err) {
            return sendPostWarn(
              `❌ Bot tidak bisa mengakses ${draft.post_channel}!\n` +
              `Pastikan username channel/grup benar dan bot sudah ditambahkan sebagai Admin di sana.`
            );
          }

          const gwNum = getNextGiveawayNum();
          const creatorName = plainTelegramName(ctx.from);
          const gwId = createGiveaway(ctx.from.id, creatorName, targetChatId, 0, draft, gwNum);
          const createdGw = getGiveaway(gwId);
          const startText = buildGiveawayStartText(createdGw, 0, false);

          let sentMsg;
          try {
            sentMsg = await bot.telegram.sendMessage(targetChatId, startText, buildGiveawayKeyboard(gwId));
          } catch (err) {
            deleteGiveaway(gwId);
            return sendPostWarn(
              `❌ Gagal memposting giveaway ke ${draft.post_channel}: ${err.description || err.message}\n` +
              `Pastikan bot sudah menjadi Admin di channel/grup tersebut dengan izin kirim pesan.`
            );
          }

          setGiveawaySeq(gwNum, createdGw.created_at);
          updateGiveawayMessage(gwId, targetChatId, sentMsg.message_id);

          // Automatically unpin any previously pinned finished giveaway announcements in this chat/channel
          try {
            const prevFinished = getFinishedPinnedGiveaways(targetChatId);
            for (const oldGw of prevFinished) {
              if (oldGw.finish_message_id) {
                try {
                  await bot.telegram.unpinChatMessage(targetChatId, Number(oldGw.finish_message_id));
                } catch (_) {}
                clearGiveawayFinishMessageId(oldGw.id);
              }
            }
          } catch (_) {}

          try {
            await bot.telegram.pinChatMessage(targetChatId, sentMsg.message_id, { disable_notification: true });
          } catch (_) {}

          // Auto-post giveaway collection card to @giveawayspiderizbot directory channel (with retry & ID fallback!)
          let mirrorStatusNote = '';
          try {
            const cachedDirId = getSetting('giveaway_dir_chat_id', '') || '-1005858834384';
            let dirChatId = cachedDirId;
            try {
              const dirInfo = await bot.telegram.getChat(GIVEAWAY_DIRECTORY_CHANNEL);
              if (dirInfo && dirInfo.id) {
                dirChatId = String(dirInfo.id);
                if (cachedDirId !== dirChatId) {
                  setSetting('giveaway_dir_chat_id', dirChatId);
                }
              }
            } catch (_) {}

            const isSameAsDirectory =
              String(draft.post_channel || '').trim().toLowerCase() === GIVEAWAY_DIRECTORY_CHANNEL.toLowerCase() ||
              String(targetChatId) === String(dirChatId) ||
              String(targetChatId) === '-1005858834384';

            if (!isSameAsDirectory) {
              const mirrorText = buildGiveawayStartText(createdGw, 0, true);
              const mirrorTargets = Array.from(new Set([dirChatId, GIVEAWAY_DIRECTORY_CHANNEL].filter(Boolean)));
              let sentMirror = null;
              let lastMirrorErr = null;

              for (let attempt = 0; attempt < 2 && !sentMirror; attempt++) {
                for (const mTarget of mirrorTargets) {
                  try {
                    sentMirror = await bot.telegram.sendMessage(mTarget, mirrorText, buildGiveawayKeyboard(gwId));
                    dirChatId = String((sentMirror && sentMirror.chat && sentMirror.chat.id) || mTarget);
                    if (/^-?\d+$/.test(dirChatId)) {
                      setSetting('giveaway_dir_chat_id', dirChatId);
                    }
                    break;
                  } catch (err) {
                    lastMirrorErr = err;
                  }
                }
                if (!sentMirror && attempt === 0) {
                  await new Promise((resolve) => setTimeout(resolve, 600));
                }
              }

              if (sentMirror && sentMirror.message_id) {
                setGiveawayMirrorMessage(gwId, dirChatId, sentMirror.message_id);
                mirrorStatusNote = `\n📣 Ikut otomatis diposting ke ${GIVEAWAY_DIRECTORY_CHANNEL}!`;
              } else {
                const reason = lastMirrorErr ? (lastMirrorErr.description || lastMirrorErr.message || 'error') : 'error';
                console.error(`[${formatWib()}] Mirror post ke ${GIVEAWAY_DIRECTORY_CHANNEL} gagal:`, reason);
                mirrorStatusNote = `\n⚠️ Belum masuk ke ${GIVEAWAY_DIRECTORY_CHANNEL} (pastikan bot jadi Admin dengan izin kirim pesan di sana).`;
              }
            }
          } catch (mirrorErr) {
            console.error(`[${formatWib()}] Mirror post ke ${GIVEAWAY_DIRECTORY_CHANNEL} gagal:`, mirrorErr.message);
            mirrorStatusNote = `\n⚠️ Belum masuk ke ${GIVEAWAY_DIRECTORY_CHANNEL} (pastikan bot jadi Admin dengan izin kirim pesan di sana).`;
          }

          const finalGw = getGiveaway(gwId);
          scheduleGiveawayTimer(finalGw);
          const prevBuilderChatId = draft.builder_chat_id || String(ctx.chat.id);
          const prevBuilderMsgId = Number(draft.builder_msg_id || 0);
          const postedTargetLabel = draft.post_channel;
          clearGiveawayDraft(ctx.from.id);
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }

          if (IS_VERCEL && process.env.QSTASH_TOKEN) {
            try {
              const hookBase = liveWebhookUrl || getSetting('vercel_webhook_url', '') || resolveTargetWebhookUrl();
              if (hookBase) {
                const cronUrl = hookBase.replace(/\/api\/telegram\/?$/i, '/api/cron/giveaways');
                const delaySec = Math.max(1, Math.ceil((Number(finalGw.end_time_ts) - Date.now()) / 1000) + 2);
                axios.post(
                  `https://qstash.upstash.io/v2/publish/${cronUrl}`,
                  { gwId },
                  {
                    headers: {
                      Authorization: `Bearer ${process.env.QSTASH_TOKEN}`,
                      'Upstash-Delay': `${delaySec}s`
                    },
                    timeout: 3000
                  }
                ).catch(() => {});
              }
            } catch (_) {}
          }

          const successMsg =
            `✅ GIVEAWAY #${gwNum} BERHASIL DIPOSTING ke ${postedTargetLabel}!${mirrorStatusNote}\n` +
            `Selesai: ${finalGw.end_time_str}\n` +
            `Pengumuman pemenang akan dikirim & disematkan otomatis tepat waktu.\n` +
            `(Ketik /manualinfowin jika ingin umumkan manual atau /buatgiveaway untuk buat lagi)`;

          if (prevBuilderMsgId > 0) {
            try {
              await ctx.telegram.editMessageText(prevBuilderChatId, prevBuilderMsgId, undefined, successMsg);
              return;
            } catch (_) {}
          }
          return ctx.reply(successMsg);
        }
      }

      // --- EVENT INVITE USER COMMANDS ---
      if (cmd === 'invite' || cmd === 'undang' || cmd === 'ref' || cmd === 'linkinvite') {
        if (!(isEventActive() && isEventVisible()) && !isOwner(ctx)) {
          return ctx.reply('Saat ini belum ada event undang teman yang aktif.');
        }
        const rendered = renderMyInvitesPage(ctx.from.id, 1);
        return ctx.reply(rendered.text, rendered.extra);
      }

      if (cmd === 'event' && !isOwner(ctx)) {
        if (!isEventVisible()) {
          return ctx.reply('Saat ini belum ada event yang tersedia.');
        }
        const rendered = renderEventView(ctx.from.id, false);
        return ctx.reply(rendered.text, rendered.extra);
      }

      if (cmd === 'leaderboardinvite' && !isOwner(ctx)) {
        if (!(isEventActive() && isEventVisible())) {
          return ctx.reply('Saat ini belum ada event undang teman yang aktif.');
        }
        const rendered = renderLeaderboardInvitePage(1);
        if (!rendered) {
          return ctx.reply('Belum ada teman sah yang masuk ke leaderboard invite event ini.');
        }
        return ctx.reply(rendered.text, rendered.extra);
      }

      // --- PROTECTED DANA KAGET (/buatdaget & /buatdagetch) ---
      if (cmd === 'buatdaget' || cmd === 'buatdagetch') {
        const isChannelMode = cmd === 'buatdagetch';
        const noPreviewOpts = { link_preview_options: { is_disabled: true }, disable_web_page_preview: true };
        const rawUrl = String(args[0] || '').trim();
        const rawSlot = String(args[1] || '').trim();
        const rawChannel = isChannelMode ? String(args[2] || '').trim() : '';
        if (!rawUrl || !rawSlot || (isChannelMode && !rawChannel)) {
          const fmtMsg = isChannelMode
            ? 'Format salah!\nGunakan: /buatdagetch <link daget> <jumlah slot> <username/link channel>\nContoh: /buatdagetch https://link.dana.id/kaget?c=xxxx 10 @namachannel'
            : 'Format salah!\nGunakan: /buatdaget <link daget> <jumlah slot>\nContoh: /buatdaget https://link.dana.id/kaget?c=xxxx 10';
          return ctx.reply(fmtMsg, noPreviewOpts);
        }
        if (!isValidDanaUrl(rawUrl)) {
          return ctx.reply('❌ Link harus berupa link Dana Kaget yang valid (dana.id / link.dana.id).', noPreviewOpts);
        }
        const slots = parseInt(rawSlot, 10);
        if (!/^\d+$/.test(rawSlot) || !Number.isInteger(slots) || slots < 1 || slots > 500) {
          return ctx.reply('❌ Jumlah slot harus berupa angka bulat antara 1 sampai 500.', noPreviewOpts);
        }

        let parsedChannel = null;
        if (isChannelMode) {
          parsedChannel = parseDagetRequiredChannel(rawChannel);
          if (!parsedChannel.ok) {
            const chErr = parsedChannel.reason === 'private_invite'
              ? '❌ Channel privat (t.me/+... / joinchat) tidak bisa dicek otomatis oleh bot. Gunakan username/link channel publik seperti @namachannel atau https://t.me/namachannel.'
              : '❌ Format username/link channel tidak valid! Contoh: @namachannel atau https://t.me/namachannel';
            return ctx.reply(chErr, noPreviewOpts);
          }
        }

        // Best-effort remove raw link message so it cannot be copied or forwarded
        try {
          await ctx.deleteMessage();
        } catch (_) {}

        const dg = createDaget(
          ctx.from.id,
          ctx.from,
          rawUrl,
          slots,
          parsedChannel ? parsedChannel.chatId : '',
          parsedChannel ? parsedChannel.display : ''
        );
        if (!dg) {
          return ctx.reply('Gagal membuat link Dana Kaget terlindungi, coba ulangi lagi.', noPreviewOpts);
        }
        if (isRemoteStoreConfigured()) {
          await flushDbToRemote().catch(() => {});
        } else {
          scheduleRemoteSync();
        }

        const protectedLink = getBotDagetLink(dg.id);
        const channelHeader = parsedChannel
          ? `DAGET KHUSUS SUBS CHANNEL ${escapeHtml(parsedChannel.display)}\n`
          : '';
        await ctx.reply(
          `Aku lagi sebar DANA Kaget nih! Yuk, sikat segera sebelum melayang 💸💸💸\n\n` +
          channelHeader +
          `🔗 Link Daget:\n${escapeHtml(protectedLink)}\n` +
          `👥 Slot Daget: ${dg.max_slots} orang (1 akun = 1x claim)\n` +
          `🔒 Link DAGET asli disimpan rahasia &amp; pesan claim memakai proteksi gabisa salin, gabisa forward dan gabisa screenshot link\n\n` +
          `Kamu akan otomatis dapat notifikasi setiap ada user yang mengklaim!`,
          { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_web_page_preview: true }
        );

        if (parsedChannel) {
          try {
            const botId = (bot && bot.botInfo && bot.botInfo.id) || null;
            if (botId) {
              const bm = await ctx.telegram.getChatMember(parsedChannel.chatId, botId);
              if (!bm || !['administrator', 'creator'].includes(bm.status)) {
                await ctx.reply(
                  `⚠️ Pengingat: Jadikan bot (@${String((bot && bot.botInfo && bot.botInfo.username) || botUsername || 'spideriz_bot').replace(/^@+/, '')}) sebagai <b>admin</b> di channel ${escapeHtml(parsedChannel.display)} agar pengecekan subscriber otomatis berjalan lancar!`,
                  { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_web_page_preview: true }
                );
              }
            }
          } catch (_) {
            await ctx.reply(
              `⚠️ Pengingat: Bot belum terdeteksi sebagai admin di ${escapeHtml(parsedChannel.display)}. Pastikan channel publik dan jadikan bot sebagai admin agar pengecekan subscriber otomatis berhasil!`,
              { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_web_page_preview: true }
            );
          }
        }
        return;
      }

      // --- USER FEEDBACK COMMANDS (.laporan, .saran, .reqfitur) ---
      if (cmd === 'laporan' || cmd === 'saran' || cmd === 'reqfitur') {
        if (!argsText) {
          const example =
            cmd === 'laporan'
              ? 'Contoh: .laporan botnya ga respon'
              : cmd === 'saran'
                ? 'Contoh: .saran banyakin menu bot'
                : 'Contoh: .reqfitur hd in foto sama game tebak gambar';
          return ctx.reply(`Tuliskan isi ${cmd === 'reqfitur' ? 'request fitur' : cmd} kamu!\n${example}`);
        }
        const pg = createPengaduan(cmd, ctx.from.id, ctx.from, argsText);
        if (!pg) {
          return ctx.reply('Gagal mengirim pesan, coba ulangi lagi.');
        }
        const meta = getPengaduanMeta(cmd);
        try {
          const sentOwner = await ctx.telegram.sendMessage(OWNER_ID, buildPengaduanOwnerText(pg), {
            parse_mode: 'HTML',
            ...buildPengaduanOwnerKeyboard(pg)
          });
          if (sentOwner && sentOwner.message_id) {
            setPengaduanOwnerMsgId(pg.id, sentOwner.message_id);
          }
        } catch (err) {
          console.error(`[${formatWib()}] Failed notifying owner about pengaduan #${pg.id}:`, err && err.message ? err.message : err);
        }
        if (isRemoteStoreConfigured()) {
          await flushDbToRemote().catch(() => {});
        } else {
          scheduleRemoteSync();
        }
        return ctx.reply(meta.ack);
      }

      // --- OWNER COMMANDS ---

      if ([
        'broadcastbot', 'broadcastgrup',
        'event', 'eventon', 'eventoff', 'eventbc', 'eventend', 'deleteevent', 'resetevent',
        'leaderboarduser', 'leaderboardgc', 'leaderboardgrup', 'leaderboardch', 'leaderboardinvite',
        'leaderboardlimit', 'leaderboardcoin', 'outgc', 'outch', 'pengaduan', 'resetpengaduan', 'resetdaget', 'bandaget', 'unbandaget', 'pribadibot', 'publicbot', 'delete', 'del'
      ].includes(cmd)) {
        if (!isOwner(ctx)) {
          return ctx.reply('Kamu bukan owner!');
        }

        if (cmd === 'bandaget') {
          const targetArg = String(args[0] || '').trim();
          const reasonArg = args.slice(1).join(' ').trim();
          if (!targetArg) {
            return ctx.reply(
              `Format: <code>.bandaget &lt;user_id/@username&gt; [alasan]</code>\nContoh: <code>.bandaget @budi nakal spam claim</code>\n\n${buildDagetBanListText()}`,
              { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_web_page_preview: true }
            );
          }
          const target = findDagetUserByInput(targetArg);
          if (!target || !target.user_id) {
            return ctx.reply(`❌ User "${targetArg}" tidak ditemukan. Coba gunakan user ID Telegram.`);
          }
          if (String(target.user_id) === String(OWNER_ID)) {
            return ctx.reply('❌ Owner tidak bisa di-banned!');
          }
          const ban = banDagetUser(target.user_id, target, {
            bannedBy: ctx.from.id,
            dagetId: 0,
            reason: reasonArg || 'Di-banned oleh Owner Faiz'
          });
          let notified = false;
          try {
            const notice = buildDagetBanUserNotice(ban);
            await ctx.telegram.sendMessage(target.user_id, notice.text, notice.extra);
            notified = true;
          } catch (_) {}
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          const uname = ban.username ? ` (@${String(ban.username).replace(/^@+/, '')})` : '';
          return ctx.reply(
            `🚫 <b>${escapeHtml(ban.user_name || 'Pengguna')}</b>${escapeHtml(uname)} (<code>${escapeHtml(ban.user_id)}</code>) berhasil di-banned dari DANA Kaget selama <b>3 hari</b>!\n` +
            `⏳ Berakhir: <b>${escapeHtml(formatWib(new Date(Number(ban.banned_until))))}</b>\n` +
            (notified ? '📩 Notif banned sudah dikirim ke user.' : 'ℹ️ Gagal kirim notif ke user (mungkin belum start bot).'),
            { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_web_page_preview: true }
          );
        }

        if (cmd === 'unbandaget') {
          const targetArg = String(args[0] || '').trim();
          if (!targetArg) {
            return ctx.reply(
              `Format: <code>.unbandaget &lt;user_id/@username&gt;</code>\nContoh: <code>.unbandaget @budi</code>\n\n${buildDagetBanListText()}`,
              { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_web_page_preview: true }
            );
          }
          const target = findDagetUserByInput(targetArg);
          if (!target || !target.user_id) {
            return ctx.reply(`❌ User "${targetArg}" tidak ditemukan. Coba gunakan user ID Telegram.`);
          }
          const res = unbanDagetUser(target.user_id);
          if (!res.existed) {
            return ctx.reply(`ℹ️ User <code>${escapeHtml(target.user_id)}</code> saat ini tidak sedang di-banned dari DANA Kaget.`, { parse_mode: 'HTML' });
          }
          let notified = false;
          try {
            await ctx.telegram.sendMessage(
              target.user_id,
              '✅ <b>Kabar baik!</b> Banned DANA Kaget akun kamu sudah dibuka oleh <b>Owner Faiz (@istamina)</b>. Sekarang kamu bisa klaim DANA Kaget lagi!',
              { parse_mode: 'HTML' }
            );
            notified = true;
          } catch (_) {}
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          const uname = (res.ban && res.ban.username) ? ` (@${String(res.ban.username).replace(/^@+/, '')})` : '';
          return ctx.reply(
            `✅ Banned DANA Kaget untuk <b>${escapeHtml((res.ban && res.ban.user_name) || target.name || 'Pengguna')}</b>${escapeHtml(uname)} (<code>${escapeHtml(target.user_id)}</code>) berhasil dibuka!\n` +
            (notified ? '📩 Notif unban sudah dikirim ke user.' : 'ℹ️ Gagal kirim notif ke user.'),
            { parse_mode: 'HTML' }
          );
        }

        if (cmd === 'resetdaget') {
          const res = resetAllDaget();
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          return ctx.reply(`🗑 Semua data DANA Kaget berhasil direset dari 0! (${res.deleted} data dihapus, pembuatan berikutnya mulai dari #1)`);
        }

        if (cmd === 'resetpengaduan') {
          const res = resetAllPengaduan();
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          return ctx.reply(`🗑 Semua data pengaduan (laporan, saran, reqfitur) berhasil direset dari 0! (${res.deleted} data dihapus)`);
        }

        if (cmd === 'pengaduan') {
          const filterArg = String(args[0] || '').toLowerCase();
          const filter = ['laporan', 'saran', 'reqfitur'].includes(filterArg) ? filterArg : 'all';
          const rendered = renderPengaduanList(filter, 1);
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'resetevent') {
          resetAllEvents();
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          return ctx.reply(
            `🗑 Semua event, riwayat, teks event, dan data undangan berhasil dihapus & direset dari <b>0 event</b>!\n\nKetik .eventon untuk mulai bersih dari Event #1.`,
            { parse_mode: 'HTML' }
          );
        }

        if (cmd === 'event') {
          if (argsText) {
            setSetting('event_text', argsText);
            if (isRemoteStoreConfigured()) {
              await flushDbToRemote().catch(() => {});
            } else {
              scheduleRemoteSync();
            }
          }
          const rendered = renderEventView(ctx.from.id, true);
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'eventon') {
          const ev = startNewOrResumeEvent('Event Undang Teman');
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          const statusTitle = ev.resumed
            ? `Event #${ev.id} dibuka kembali untuk semua user!`
            : `Event #${ev.id} dimulai & dibuka untuk semua user!`;
          return ctx.reply(
            `✅ <b>EVENT SEDANG BERLANGSUNG</b> — ${statusTitle}\n\n` +
            `Semua user sekarang bisa melihat .event dan .leaderboardinvite.\n` +
            `Syarat teman sah: ketik .menu, main game min ${EVENT_MIN_GAMES}x, dan punya min ${EVENT_MIN_COIN} coin.\n\n` +
            `Cek panel di .event atau kirim pengumuman dengan .eventbc.`,
            { parse_mode: 'HTML' }
          );
        }

        if (cmd === 'eventoff') {
          const res = hideEventFromUsers();
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          const activeNote = res.hasActiveEvent && res.event
            ? `Event #${res.event.id} <b>TETAP BERJALAN</b> (belum diakhiri), hanya disembunyikan dari semua user.`
            : `Saat ini tidak ada event aktif; tampilan event disembunyikan dari semua user.`;
          return ctx.reply(
            `🔒 <b>EVENT DITUTUP DARI SEMUA USER (OWNER ONLY)</b>\n\n` +
            `${activeNote}\n` +
            `Hanya Owner Faiz yang bisa melihat .event & .leaderboardinvite sekarang.\n\n` +
            `• Ketik .eventon untuk membuka kembali ke semua user\n` +
            `• Ketik .eventend1 (atau .eventend &lt;nomor&gt;) jika ingin mengakhiri event menjadi EVENT SELESAI`,
            { parse_mode: 'HTML' }
          );
        }

        if (cmd === 'eventend' || cmd === 'deleteevent') {
          const numArg = (args[0] || '').replace(/^#/, '').trim();
          if (!numArg || !/^\d+$/.test(numArg)) {
            const list = getEventHistory(10);
            const active = isEventActive();
            const listText = list.length > 0
              ? `\n\nDaftar event:\n` + list.map(eh => {
                  const badge = (eh.status === 'active' && active) ? 'EVENT SEDANG BERLANGSUNG' : 'EVENT SELESAI';
                  return `• Event #${eh.id} — ${eh.title || 'Event Undang Teman'} (${badge})`;
                }).join('\n')
              : '';
            return ctx.reply(
              `Masukkan nomor event yang ingin diselesaikan!\nContoh: .eventend1 atau .eventend 1${listText}`
            );
          }
          const res = deleteCurrentEvent(numArg);
          if (res.notFound) {
            return ctx.reply(`❌ Event #${numArg} tidak ditemukan. Cek daftar nomor event di .event`);
          }
          if (!res.ok) {
            return ctx.reply('ℹ️ Tidak ada event yang bisa diselesaikan.');
          }
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          const stats = res.stats || { totalInvited: 0, totalValid: 0, totalInvalid: 0, winner: 'Belum ada teman sah' };
          return ctx.reply(
            `🛑 Event #${res.event.id} (${escapeHtml(res.event.title || 'Event Undang Teman')}) berhasil diakhiri dan bertuliskan <b>EVENT SELESAI</b> di .event.\n\n` +
            `• Total Undangan: <b>${stats.totalInvited.toLocaleString('id-ID')} teman</b>\n` +
            `• Teman Sah: <b>${stats.totalValid.toLocaleString('id-ID')} teman</b>\n` +
            `• Teman Tidak Sah: <b>${stats.totalInvalid.toLocaleString('id-ID')} teman</b>\n` +
            `• Pemenang: <b>${escapeHtml(stats.winner)}</b>\n\n` +
            `Ketik .eventon kapan saja untuk memulai event baru.`,
            { parse_mode: 'HTML' }
          );
        }

        if (cmd === 'eventbc') {
          if (!isEventActive() || !isEventVisible()) {
            return ctx.reply('⚠️ Event masih tertutup/OFF! Ketik .eventon dulu agar semua user bisa melihat .event & .leaderboardinvite sebelum broadcast.');
          }
          const users = getAllUsers();
          let ok = 0;
          let fail = 0;
          await ctx.reply(`Mengirim broadcast event undang teman ke ${users.length} user...`);
          for (const u of users) {
            try {
              await ctx.telegram.sendMessage(u.id, buildEventBroadcastMessage(u.id), {
                link_preview_options: { is_disabled: true }
              });
              ok++;
            } catch (_) {
              fail++;
            }
            await new Promise(r => setTimeout(r, 40));
          }
          return ctx.reply(`Broadcast event selesai.\nBerhasil: ${ok}\nGagal: ${fail}`);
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
          const rendered = renderLeaderboardUserPage(1);
          if (!rendered) return ctx.reply('Belum ada data user chat pribadi.');
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'leaderboardgc') {
          const rendered = renderLeaderboardGcUserPage(1);
          if (!rendered) return ctx.reply('Belum ada data user grup.');
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'leaderboardlimit') {
          const rendered = renderLeaderboardLimitPage(1);
          if (!rendered) return ctx.reply('Belum ada data member.');
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'leaderboardcoin') {
          const rendered = renderLeaderboardCoinPage(1);
          if (!rendered) return ctx.reply('Belum ada data member.');
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'leaderboardinvite') {
          const rendered = renderLeaderboardInvitePage(1);
          if (!rendered) return ctx.reply('Belum ada data undangan event.');
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'leaderboardgrup') {
          if (isRemoteStoreConfigured()) {
            await hydrateDbFromRemote(true, true).catch(() => {});
          }
          const rendered = await renderLeaderboardGroupPage(ctx, 1);
          if (!rendered) return ctx.reply('Belum ada data grup.');
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'leaderboardch') {
          if (isRemoteStoreConfigured()) {
            await hydrateDbFromRemote(true, true).catch(() => {});
          }
          const rendered = await renderLeaderboardChannelPage(ctx, 1);
          if (!rendered) return ctx.reply('Belum ada data channel.');
          return ctx.reply(rendered.text, rendered.extra);
        }

        if (cmd === 'outgc') {
          if (isRemoteStoreConfigured()) {
            await hydrateDbFromRemote(true, true).catch(() => {});
          }
          if (!argsText) {
            return ctx.reply(
              'Format: .outgc <link grup / nama grup / ID>\nContoh:\n• .outgc https://t.me/namagrup\n• .outgc Nama Grup\n• .outgc -1001234567890'
            );
          }
          let targetGroup = findGroupByQuery(argsText);
          let targetId = targetGroup ? String(targetGroup.id) : '';
          let targetName = targetGroup ? (targetGroup.name || targetId) : argsText;

          if (!targetId) {
            const cleanSlug = argsText
              .replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '')
              .split(/[?#]/)[0]
              .trim()
              .replace(/\/+$/, '');
            const lookup = /^-?\d+$/.test(argsText.trim())
              ? Number(argsText.trim())
              : (cleanSlug && !cleanSlug.startsWith('+') && !/\s/.test(cleanSlug) ? `@${cleanSlug.replace(/^@+/, '')}` : null);
            if (lookup !== null) {
              try {
                const info = await ctx.telegram.getChat(lookup);
                if (info && (info.type === 'group' || info.type === 'supergroup')) {
                  targetId = String(info.id);
                  targetName = info.title || targetId;
                }
              } catch (_) {}
            }
          }

          if (!targetId) {
            return ctx.reply(`❌ Grup "${argsText}" tidak ditemukan di leaderboard maupun Telegram. Coba kirim nama persis, @username, atau ID grup (-100...).`);
          }

          let leftNote = 'Berhasil keluar dari grup.';
          try {
            await ctx.telegram.leaveChat(targetId);
          } catch (err) {
            leftNote = `Bot sudah tidak ada di grup / gagal leaveChat (${String(err?.message || 'unknown').slice(0, 80)}).`;
          }
          deleteGroupRecord(targetId);
          invalidateGroupCaches(targetId);
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          return ctx.reply(
            `✅ PROSES OUT GRUP SELESAI\n\n` +
            `• Grup: ${targetName}\n` +
            `• ID: ${targetId}\n` +
            `• Status: ${leftNote}\n` +
            `• Leaderboard: Sudah dihapus dari daftar grup.`
          );
        }

        if (cmd === 'outch') {
          if (isRemoteStoreConfigured()) {
            await hydrateDbFromRemote(true, true).catch(() => {});
          }
          if (!argsText) {
            return ctx.reply(
              'Format: .outch <link channel / nama channel / ID>\nContoh:\n• .outch https://t.me/namachannel\n• .outch Nama Channel\n• .outch -1001234567890'
            );
          }
          let targetCh = findChannelByQuery(argsText);
          let targetId = targetCh ? String(targetCh.id) : '';
          let targetName = targetCh ? (targetCh.name || targetId) : argsText;

          if (!targetId) {
            const cleanSlug = argsText
              .replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '')
              .split(/[?#]/)[0]
              .trim()
              .replace(/\/+$/, '');
            const lookup = /^-?\d+$/.test(argsText.trim())
              ? Number(argsText.trim())
              : (cleanSlug && !cleanSlug.startsWith('+') && !/\s/.test(cleanSlug) ? `@${cleanSlug.replace(/^@+/, '')}` : null);
            if (lookup !== null) {
              try {
                const info = await ctx.telegram.getChat(lookup);
                if (info && info.type === 'channel') {
                  targetId = String(info.id);
                  targetName = info.title || targetId;
                }
              } catch (_) {}
            }
          }

          if (!targetId) {
            return ctx.reply(`❌ Channel "${argsText}" tidak ditemukan di leaderboard maupun Telegram. Coba kirim nama persis, @username, atau ID channel (-100...).`);
          }

          let leftNote = 'Berhasil keluar dari channel.';
          try {
            await ctx.telegram.leaveChat(targetId);
          } catch (err) {
            leftNote = `Bot sudah tidak ada di channel / gagal leaveChat (${String(err?.message || 'unknown').slice(0, 80)}).`;
          }
          deleteChannelRecord(targetId);
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          return ctx.reply(
            `✅ PROSES OUT CHANNEL SELESAI\n\n` +
            `• Channel: ${targetName}\n` +
            `• ID: ${targetId}\n` +
            `• Status: ${leftNote}\n` +
            `• Leaderboard: Sudah dihapus dari daftar channel.`
          );
        }
      }

      // --- DOWNLOADER COMMANDS (reset clean engine: independent per user, no global lock) ---
      if (NEW_DOWNLOAD_COMMANDS.has(cmd)) {
        return handleDownloadCommand(ctx, cmd, argsText, {
          checkAndUseLimit: () => {
            const limitCheck = useLimit(ctx.from.id, 1);
            if (!limitCheck.ok) {
              return { ok: false, message: LIMIT_EXHAUSTED_TEXT };
            }
            return { ok: true };
          },
          refundLimit: () => {
            try { addLimit(ctx.from.id, 1); } catch (_) {}
          }
        });
      }

      if (cmd === 'toaudio') {
        if (DOWNLOAD_STICKER_MAINTENANCE) {
          return ctx.reply(MENU_MAINTENANCE_TEXT);
        }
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
          await withHeavyLock(async () => {
            const link = await ctx.telegram.getFileLink(media.file_id);
            const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 30000 });
            const tmpDir = ensureTempDir('sp_aud_');
            const tmpIn = path.join(tmpDir, 'in.mp4');
            const tmpOut = path.join(tmpDir, 'out.mp3');
            fs.writeFileSync(tmpIn, Buffer.from(res.data));

            await new Promise((resolve, reject) => {
              execFile(FFMPEG_BIN, ['-y', '-i', tmpIn, '-vn', '-ab', '192k', tmpOut], { timeout: 25000 }, (err) => {
                if (err) reject(err);
                else resolve();
              });
            }).then(async () => {
              await ctx.replyWithAudio({ source: tmpOut }, { title: 'SPIDERIZ Audio' });
            }).catch(async () => {
              await ctx.replyWithAudio({ source: Buffer.from(res.data), filename: 'audio.mp3' }, { title: 'SPIDERIZ Audio' });
            }).finally(() => {
              try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
            });
          });
          return;
        } catch (err) {
          console.error(`[${formatWib()}] .toaudio error:`, formatDetailedError(err));
          addLimit(ctx.from.id, 1);
          return ctx.reply(`Gagal mengubah video ke audio: ${formatDetailedError(err)}. (Limit dikembalikan)`);
        }
      }

      // --- GAME COMMANDS (All playable in private & group EXCEPT .ww which is group-only) ---
      if (cmd === 'truthordare' || cmd === 'truth' || cmd === 'dare') {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        if (incrementInviteGamesPlayed(ctx.from.id)) {
          scheduleRemoteSync();
        }
        const modeArg = cmd === 'truth' ? 'truth' : (cmd === 'dare' ? 'dare' : (args[0] || ''));
        const td = getTruthOrDare(modeArg, ctx.chat.id);
        return ctx.reply(`🎲 TRUTH OR DARE (${td.mode})\n\n${td.text}`);
      }

      if (cmd === 'ww' || cmd === 'werewolf') {
        return ctx.reply('Maaf abangku, game .ww sedang ditutup sementara dulu ya.');
      }

      if (ALL_PLAYABLE_GAMES.has(cmd)) {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const res = startGameSession(ctx.chat.id, cmd, ctx.from.id, isGroupChat(ctx));
        if (res.groupOnly) {
          addLimit(ctx.from.id, 1);
          return ctx.reply('Game .ww (Werewolf) hanya bisa dimainkan di dalam grup!');
        }
        if (res.conflict) {
          addLimit(ctx.from.id, 1);
          const active = res.existing || res.session || getActiveGame(ctx.chat.id);
          if (!active) {
            return ctx.reply('Masih ada game yang sedang berjalan. Ketik .nyerah untuk menghentikan game tersebut.');
          }
          return ctx.reply(
            `Masih ada game ${String(active.game_type || '').toUpperCase()} yang sedang berjalan!\n\n` +
            `Soal: ${active.question}\nPetunjuk: ${active.hint || '-'}\n\n` +
            `Jawab dulu soalnya atau ketik .nyerah untuk menghentikan game tersebut.`
          );
        }
        if (!res.session) {
          addLimit(ctx.from.id, 1);
          return ctx.reply('Maaf, soal game gagal dibuat. Silakan coba lagi.');
        }
        gameWrongCooldown.delete(String(ctx.chat.id));
        return ctx.reply(
          `🎮 GAME: ${cmd.toUpperCase()}\n\n${res.session.question}\n\nPetunjuk: ${res.session.hint || '-'}\nHadiah: +10 COIN | Salah / Kalah: -5 COIN\nKetik jawaban langsung di chat, .hint untuk petunjuk, atau .nyerah untuk menyerah.`
        );
      }

      if (cmd === 'hint' || cmd === 'clue') {
        const session = getActiveGame(ctx.chat.id);
        if (!session) {
          return ctx.reply('Tidak ada game yang sedang berjalan di chat ini.');
        }
        return ctx.reply(
          `💡 PETUNJUK GAME (${String(session.game_type || '').toUpperCase()})\n\nSoal: ${session.question}\nPetunjuk: ${session.hint || '-'}\n\nJawab langsung di chat atau ketik .nyerah jika menyerah.`
        );
      }

      if (cmd === 'nyerah' || cmd === 'stopgame' || cmd === 'skipgame') {
        const session = getActiveGame(ctx.chat.id);
        if (!session) {
          return ctx.reply('Tidak ada game yang sedang berjalan di chat ini.');
        }
        clearGameSession(ctx.chat.id);
        gameWrongCooldown.delete(String(ctx.chat.id));
        if (incrementInviteGamesPlayed(ctx.from.id)) {
          scheduleRemoteSync();
        }
        const rewardRes = addCoin(ctx.from.id, -5);
        let displayAns = session.answer;
        if (displayAns.startsWith('prefix:')) {
          displayAns = `Kata berawalan huruf ${displayAns.slice('prefix:'.length).toUpperCase()}`;
        } else if (displayAns.includes('|')) {
          displayAns = displayAns.split('|').join(' / ');
        }
        return ctx.reply(`🏳️ ${displayNameWithOwner(freshUser || user)} menyerah!\nJawaban yang benar: ${displayAns.toUpperCase()}\n-5 COIN (Total Coin: ${rewardRes.coin})`);
      }

      // --- STICKER COMMANDS (rebuilt cleanly in bot/stickers.js) ---
      if (NEW_STICKER_COMMANDS.has(cmd)) {
        return handleStickerCommand(ctx, cmd, argsText);
      }

      // --- TOOLS COMMANDS (bot/tools.js) ---
      if (TOOLS_COMMANDS.has(cmd)) {
        return handleToolCommand(ctx, cmd, argsText, {
          checkAndUseLimit: () => {
            const r = useLimit(ctx.from.id, 1);
            return r.ok ? r : { ok: false, message: LIMIT_EXHAUSTED_TEXT };
          },
          refundLimit: () => addLimit(ctx.from.id, 1)
        });
      }

      // --- EXTRA FUN COMMANDS (bot/fun.js) ---
      if (FUN_EXTRA_COMMANDS.has(cmd)) {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        return handleFunExtraCommand(ctx, cmd, argsText, displayNameWithOwner(freshUser));
      }

      // --- MENFESS (bot/menfess.js) ---
      if (cmd === 'menfess' || cmd === 'mf') {
        return handleMenfessStart(ctx);
      }
      if (cmd === 'batal' && !isGroupChat(ctx)) {
        if (await handleMenfessPendingReply(ctx, '.batal', freshUser)) return;
      }

      // --- AI COMMANDS (GEMINI SERVER-SIDE) ---
      if (cmd === 'ngobrolai') {
        if (!argsText) return ctx.reply('Contoh: .ngobrolai jelaskan kenapa langit berwarna biru');
        const ai = getGeminiClient();
        if (!ai) {
          return ctx.reply('GEMINI_API_KEY belum diisi oleh owner di .env server.');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        try {
          const response = await withHeavyLock(() => generateGeminiWithFallback(ai, {
            contents: argsText,
            config: {
              systemInstruction: 'Kamu adalah SPIDERIZ BOT, bot Telegram grup iseng buatan Faiz (@istamina). Jawab dengan bahasa Indonesia yang asik, santai, ramah, dan informatif.'
            }
          }));
          const outText = String(response.text || 'AI tidak mengembalikan jawaban.').slice(0, 4000);
          return ctx.reply(outText);
        } catch (err) {
          addLimit(ctx.from.id, 1);
          console.error(`[${formatWib()}] Gemini .ngobrolai error:`, err.message);
          return ctx.reply('Maaf, layanan AI sedang sibuk atau API key tidak valid. (Limit dikembalikan)');
        }
      }

      if (cmd === 'buatlagu') {
        if (!argsText) return ctx.reply('Contoh: .buatlagu lagu galau anak kos hujan malam');
        const ai = getGeminiClient();
        if (!ai) {
          return ctx.reply('GEMINI_API_KEY belum diisi oleh owner di .env server.');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        try {
          const response = await withHeavyLock(() => generateGeminiWithFallback(ai, {
            contents: `Buatkan lirik lagu lengkap (Judul, Chord saran, Verse 1, Chorus, Verse 2, Bridge, Outro) dengan tema: ${argsText}`,
            config: {
              systemInstruction: 'Kamu adalah penulis lagu profesional. Buat lirik berbahasa Indonesia yang puitis, mudah dinyanyikan, dan berstruktur rapi.'
            }
          }));
          const outText = String(response.text || 'Gagal membuat lirik lagu.').slice(0, 4000);
          return ctx.reply(outText);
        } catch (err) {
          addLimit(ctx.from.id, 1);
          console.error(`[${formatWib()}] Gemini .buatlagu error:`, err.message);
          return ctx.reply('Maaf, layanan AI pembuat lagu sedang sibuk. (Limit dikembalikan)');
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        db.prepare(`
          INSERT INTO gifts (sender_id, sender_name, receiver_id, receiver_name, amount, message, created_at)
          VALUES (?, ?, ?, ?, 1, ?, ?)
        `).run(String(ctx.from.id), freshUser.name, String(target.id), target.name, argsText || 'Gift', Date.now());
        db.prepare('UPDATE users SET total_gift = COALESCE(total_gift, 0) + 1 WHERE id = ?').run(String(target.id));
        return ctx.reply(`🎁 ${displayNameWithOwner(freshUser)} mengirim 1 Gift kepada ${displayNameWithOwner(target)}!`);
      }

      // --- GROUP COMMANDS ---
      if (cmd === 'afk') {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const reason = argsText || 'Tanpa alasan';
        setUserAfk(ctx.from.id, reason);
        return ctx.reply(`💤 ${displayNameWithOwner(freshUser)} sekarang AFK.\nAlasan: ${reason}\nWaktu: ${formatWib()}`);
      }

      if (cmd === 'tagme') {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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

        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);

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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        try {
          const count = await ctx.telegram.getChatMembersCount(ctx.chat.id);
          updateGroupField(ctx.chat.id, 'member_count', count);
          return ctx.reply(`👥 Total member di ${ctx.chat.title}: ${count} Member`);
        } catch (_) {
          addLimit(ctx.from.id, 1);
          return ctx.reply('Gagal mengambil jumlah member grup.');
        }
      }

      if (cmd === 'listadmin') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
          addLimit(ctx.from.id, 1);
          return ctx.reply('Gagal mengambil daftar admin.');
        }
      }

      if (cmd === 'linkgrup') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        try {
          const link = ctx.chat.username ? `https://t.me/${ctx.chat.username}` : await ctx.telegram.exportChatInviteLink(ctx.chat.id);
          updateGroupField(ctx.chat.id, 'link', link);
          return ctx.reply(`🔗 Link Grup ${ctx.chat.title}:\n${link}`);
        } catch (_) {
          addLimit(ctx.from.id, 1);
          return ctx.reply('Bot harus jadi admin untuk mengambil link invite grup.');
        }
      }

      if (cmd === 'sider') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const members = getGroupMembers(ctx.chat.id);
        if (members.length === 0) return ctx.reply('Belum ada aktivitas member yang tercatat di grup ini.');
        const inactive = [...members].sort((a, b) => a.last_seen - b.last_seen).slice(0, 15);
        const lines = inactive.map((m, i) => {
          const nm = String(m.user_id) === OWNER_ID ? 'Faiz 👑 [OWNER]' : (m.name || 'User');
          const seen = m.last_seen > 0
            ? `terakhir aktif ${new Date(m.last_seen).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`
            : 'belum pernah chat sejak bot aktif';
          return `${i + 1}. ${nm} — ${seen}`;
        });
        return ctx.reply(`👀 DETEKSI SIDER GRUP\n\n${lines.join('\n')}`);
      }

      const adminCommands = [
        'open', 'close', 'mulaiabsen', 'hidetag', 'pinchat', 'unpinchat',
        'add', 'acc', 'kick', 'warn', 'ban', 'unban', 'mute', 'unmute', 'admin',
        'antilink', 'antibadword', 'addbadword',
        'antifoto', 'antistiker', 'antivideo', 'antitagsw', 'welcome'
      ];
      if (adminCommands.includes(cmd)) {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        if (!isOwner(ctx) && !(await isGroupAdmin(ctx))) {
          return ctx.reply('Khusus admin grup!');
        }

        if (cmd === 'admin') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target || !/^\d+$/.test(String(target.id))) {
            return ctx.reply('Reply pesan member atau ketik .admin @username / user_id ya!');
          }
          const targetId = Number(target.id);
          if (await isGroupAdmin(ctx, targetId)) {
            return ctx.reply(`ℹ️ ${displayNameWithOwner(target)} sudah menjadi admin grup ini.`);
          }
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.promoteChatMember(ctx.chat.id, targetId, {
              can_manage_chat: true,
              can_delete_messages: true,
              can_manage_video_chats: true,
              can_restrict_members: true,
              can_promote_members: false,
              can_change_info: true,
              can_invite_users: true,
              can_pin_messages: true
            });
            return ctx.reply(`👑 ${displayNameWithOwner(target)} berhasil dijadikan admin grup!`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Gagal menjadikan admin. Pastikan bot adalah admin dengan izin "Tambah admin baru"!');
          }
        }

        if (cmd === 'open') {
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
            addLimit(ctx.from.id, 1);
            return ctx.reply('Bot harus jadi admin dengan izin kelola grup untuk membuka grup.');
          }
        }

        if (cmd === 'close') {
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.setChatPermissions(ctx.chat.id, { can_send_messages: false });
            updateGroupField(ctx.chat.id, 'close_on', 1);
            updateGroupField(ctx.chat.id, 'open_on', 0);
            return ctx.reply(`🔒 Grup ditutup oleh ${displayNameWithOwner(freshUser)} pada ${formatWib()}`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Bot harus jadi admin dengan izin kelola grup untuk menutup grup.');
          }
        }

        if (cmd === 'mulaiabsen') {
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          const msg = argsText || 'Perhatian semuanya!';
          try {
            const admins = await ctx.telegram.getChatAdministrators(ctx.chat.id);
            for (const adm of admins) {
              if (adm && adm.user && !adm.user.is_bot) upsertPassiveGroupMember(ctx.chat.id, adm.user);
            }
          } catch (_) {}
          const members = getAllDiscoverableGroupMembers(ctx.chat.id, BOT_NUMERIC_ID);
          const tags = members.slice(0, 60).map(m => `<a href="tg://user?id=${m.user_id}">\u200B</a>`).join('');
          return ctx.reply(`${escapeHtml(msg)}${tags}`, { parse_mode: 'HTML' });
        }

        if (cmd === 'pinchat') {
          const reply = ctx.message.reply_to_message;
          if (!reply) return ctx.reply('Reply pesan yang mau di-pin dengan .pinchat');
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.pinChatMessage(ctx.chat.id, reply.message_id);
            return ctx.reply('📌 Pesan berhasil di-pin!');
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Bot butuh izin pin pesan untuk melakukan ini.');
          }
        }

        if (cmd === 'unpinchat') {
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            if (ctx.message.reply_to_message) {
              await ctx.telegram.unpinChatMessage(ctx.chat.id, ctx.message.reply_to_message.message_id);
            } else {
              await ctx.telegram.unpinChatMessage(ctx.chat.id);
            }
            return ctx.reply('📌 Pin pesan dilepas!');
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Bot butuh izin pin pesan untuk melakukan ini.');
          }
        }

        if (cmd === 'add') {
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            let inviteLink = '';
            if (ctx.chat.username) {
              inviteLink = `https://t.me/${ctx.chat.username}`;
            } else {
              try {
                const created = await ctx.telegram.createChatInviteLink(ctx.chat.id, {
                  name: 'SPIDERIZ .add',
                  ...(argsText ? { member_limit: 1 } : {})
                });
                inviteLink = created && created.invite_link ? created.invite_link : '';
              } catch (_) {}
              if (!inviteLink) {
                try {
                  inviteLink = await ctx.telegram.exportChatInviteLink(ctx.chat.id);
                } catch (_2) {}
              }
              if (!inviteLink) {
                try {
                  const info = await ctx.telegram.getChat(ctx.chat.id);
                  inviteLink = (info && info.invite_link) || '';
                } catch (_3) {}
              }
            }
            if (!inviteLink) {
              addLimit(ctx.from.id, 1);
              return ctx.reply('⚠️ Bot belum punya izin "Undang pengguna lewat tautan" di grup ini.\nAktifkan dulu di Pengaturan Grup → Admin → SPIDERIZ BOT.');
            }

            const target = argsText ? await findGroupTargetUser(ctx, argsText) : null;
            let dmSent = false;
            if (target && /^\d+$/.test(String(target.id))) {
              try {
                await ctx.telegram.sendMessage(
                  Number(target.id),
                  `📨 Kamu diundang masuk ke grup ${ctx.chat.title || 'Telegram'} oleh ${displayNameWithOwner(freshUser)}!\nKlik tombol di bawah atau link ini:\n${inviteLink}`,
                  Markup.inlineKeyboard([[Markup.button.url('➕ Gabung Grup', inviteLink)]])
                );
                dmSent = true;
              } catch (_) {}
            }

            const targetLabel = target ? displayNameWithOwner(target) : (argsText || 'teman kamu');
            const note = dmSent
              ? `✅ Undangan langsung sudah dikirim ke DM ${targetLabel}!`
              : `ℹ️ Telegram membatasi bot memasukkan member secara paksa.\nBagikan tombol / link undangan ini ke ${targetLabel}:`;

            return ctx.reply(
              `${note}\n\n🔗 ${inviteLink}`,
              Markup.inlineKeyboard([[Markup.button.url('➕ Gabung Grup', inviteLink)]])
            );
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Bot harus jadi admin dengan izin "Undang pengguna lewat tautan" untuk membuat link undangan.');
          }
        }

        if (cmd === 'kick') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target || !/^\d+$/.test(String(target.id))) {
            return ctx.reply('Reply pesan user atau ketik .kick @username / user_id ya!');
          }
          const targetId = Number(target.id);
          if (String(targetId) === OWNER_ID) return ctx.reply('Tidak bisa kick owner bot!');
          if (await isGroupAdmin(ctx, targetId)) return ctx.reply('Tidak bisa kick sesama admin grup!');
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.banChatMember(ctx.chat.id, targetId);
            await ctx.telegram.unbanChatMember(ctx.chat.id, targetId, { only_if_banned: true }).catch(() => {});
            resetGroupWarns(ctx.chat.id, targetId);
            return ctx.reply(`👢 ${displayNameWithOwner(target)} berhasil dikeluarkan (kick) dari grup!`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Gagal kick member. Pastikan bot adalah admin dengan izin "Blokir pengguna".');
          }
        }

        if (cmd === 'ban') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target || !/^\d+$/.test(String(target.id))) {
            return ctx.reply('Reply pesan user atau ketik .ban @username / user_id ya!');
          }
          const targetId = Number(target.id);
          if (String(targetId) === OWNER_ID) return ctx.reply('Tidak bisa ban owner bot!');
          if (await isGroupAdmin(ctx, targetId)) return ctx.reply('Tidak bisa ban sesama admin grup!');
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.banChatMember(ctx.chat.id, targetId);
            return ctx.reply(`🔨 ${displayNameWithOwner(target)} berhasil di-BAN permanen dari grup!`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Gagal ban member. Pastikan bot adalah admin dengan izin "Blokir pengguna".');
          }
        }

        if (cmd === 'unban') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target || !/^\d+$/.test(String(target.id))) {
            return ctx.reply('Reply pesan user atau ketik .unban @username / user_id ya!');
          }
          const targetId = Number(target.id);
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.unbanChatMember(ctx.chat.id, targetId, { only_if_banned: true });
            return ctx.reply(`✅ ${displayNameWithOwner(target)} berhasil di-UNBAN dan bisa gabung lagi!`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Gagal unban member. Pastikan bot adalah admin dengan izin "Blokir pengguna".');
          }
        }

        if (cmd === 'mute') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target || !/^\d+$/.test(String(target.id))) {
            return ctx.reply('Reply pesan user atau ketik .mute @username / user_id [durasi: 10m/1h/1d] ya!');
          }
          const targetId = Number(target.id);
          if (String(targetId) === OWNER_ID) return ctx.reply('Tidak bisa mute owner bot!');
          if (await isGroupAdmin(ctx, targetId)) return ctx.reply('Tidak bisa mute sesama admin grup!');
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          const durMatch = String(argsText || '').match(/\b(\d+)\s*([mhd])\b/i);
          let untilDate = 0;
          let durLabel = 'permanen (sampai di-.unmute)';
          if (durMatch) {
            const n = Math.max(1, Number(durMatch[1]));
            const u = durMatch[2].toLowerCase();
            const sec = u === 'm' ? n * 60 : (u === 'h' ? n * 3600 : n * 86400);
            untilDate = Math.floor(Date.now() / 1000) + sec;
            durLabel = `${n}${u}`;
          }
          try {
            await ctx.telegram.restrictChatMember(ctx.chat.id, targetId, {
              permissions: {
                can_send_messages: false,
                can_send_audios: false,
                can_send_documents: false,
                can_send_photos: false,
                can_send_videos: false,
                can_send_video_notes: false,
                can_send_voice_notes: false,
                can_send_polls: false,
                can_send_other_messages: false,
                can_add_web_page_previews: false
              },
              ...(untilDate > 0 ? { until_date: untilDate } : {})
            });
            return ctx.reply(`🔇 ${displayNameWithOwner(target)} berhasil di-MUTE (${durLabel})!`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Gagal mute member. Pastikan bot adalah admin dengan izin "Blokir pengguna".');
          }
        }

        if (cmd === 'unmute') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target || !/^\d+$/.test(String(target.id))) {
            return ctx.reply('Reply pesan user atau ketik .unmute @username / user_id ya!');
          }
          const targetId = Number(target.id);
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.restrictChatMember(ctx.chat.id, targetId, {
              permissions: {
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
              }
            });
            return ctx.reply(`🔊 ${displayNameWithOwner(target)} berhasil di-UNMUTE dan bisa chat lagi!`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Gagal unmute member. Pastikan bot adalah admin dengan izin "Blokir pengguna".');
          }
        }

        if (cmd === 'warn') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target || !/^\d+$/.test(String(target.id))) {
            return ctx.reply('Reply pesan user atau ketik .warn @username [alasan] ya!');
          }
          const targetId = Number(target.id);
          if (String(targetId) === OWNER_ID) return ctx.reply('Tidak bisa warn owner bot!');
          if (await isGroupAdmin(ctx, targetId)) return ctx.reply('Tidak bisa warn sesama admin grup!');
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          const reason = String(argsText || '').replace(/^@\S+\s*/, '').replace(/^\d+\s*/, '').trim() || 'Melanggar aturan grup';
          const count = addGroupWarn(ctx.chat.id, targetId, reason);
          if (count >= 3) {
            try {
              await ctx.telegram.banChatMember(ctx.chat.id, targetId);
              await ctx.telegram.unbanChatMember(ctx.chat.id, targetId, { only_if_banned: true }).catch(() => {});
              resetGroupWarns(ctx.chat.id, targetId);
              return ctx.reply(`⚠️ ${displayNameWithOwner(target)} mencapai 3/3 WARN dan otomatis di-KICK dari grup!\nAlasan: ${reason}`);
            } catch (_) {
              return ctx.reply(`⚠️ ${displayNameWithOwner(target)} sudah mencapai 3/3 WARN!\nAlasan: ${reason}\n(Bot gagal auto-kick, pastikan bot punya izin "Blokir pengguna".)`);
            }
          }
          return ctx.reply(`⚠️ PERINGATAN (${count}/3)\n\nUser: ${displayNameWithOwner(target)}\nAlasan: ${reason}\n(3/3 warn = otomatis kick!)`);
        }

        if (cmd === 'acc') {
          const target = await findGroupTargetUser(ctx, argsText);
          if (!target) return ctx.reply('Masukkan user ID atau reply pesan user yang mau di-ACC.');
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          try {
            await ctx.telegram.approveChatJoinRequest(ctx.chat.id, Number(target.id));
            return ctx.reply(`✅ Permintaan gabung ${displayNameWithOwner(target)} disetujui!`);
          } catch (_) {
            addLimit(ctx.from.id, 1);
            return ctx.reply('Tidak ada join request tertunda untuk user tersebut atau bot belum punya izin.');
          }
        }

        if (['antilink', 'antibadword', 'antifoto', 'antistiker', 'antivideo', 'antitagsw', 'welcome'].includes(cmd)) {
          const val = (args[0] || '').toLowerCase();
          if (val !== 'on' && val !== 'off') {
            return ctx.reply(`Contoh: .${cmd} on atau .${cmd} off`);
          }
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
          const field = cmd === 'welcome' ? 'welcome_on' : cmd;
          updateGroupField(ctx.chat.id, field, val === 'on' ? 1 : 0);
          return ctx.reply(`✅ Fitur ${cmd} sekarang ${val.toUpperCase()}.`);
        }

        if (cmd === 'addbadword') {
          if (!argsText) return ctx.reply('Contoh: .addbadword katakasar');
          const limitCheck = useLimit(ctx.from.id, 1);
          if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        try {
          const admins = await ctx.telegram.getChatAdministrators(ctx.chat.id);
          for (const adm of admins) {
            if (adm && adm.user && !adm.user.is_bot) {
              upsertPassiveGroupMember(ctx.chat.id, adm.user);
            }
          }
        } catch (_) {}

        const members = getAllDiscoverableGroupMembers(ctx.chat.id, BOT_NUMERIC_ID);
        if (members.length < 2) {
          return ctx.reply('Minimal harus ada 2 member yang terdata di grup ini untuk dijodohkan! Ajak member lain chat sebentar di grup agar terdata.');
        }

        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);

        // Uniform Fisher-Yates shuffle across ALL known group members (not biased to recent joiners/chatters)
        const pool = [...members];
        for (let i = pool.length - 1; i > 0; i--) {
          const j = crypto.randomInt(0, i + 1);
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }

        let m1 = pool[0];
        let m2 = pool[1];
        if (pool.length >= 4) {
          const lastCouple = db.prepare('SELECT user1_id, user2_id FROM couples WHERE group_id = ? ORDER BY created_at DESC LIMIT 1').get(String(ctx.chat.id));
          if (lastCouple) {
            const lastPair = new Set([String(lastCouple.user1_id), String(lastCouple.user2_id)]);
            if (lastPair.has(String(m1.user_id)) && lastPair.has(String(m2.user_id))) {
              m1 = pool[2];
              m2 = pool[3];
            }
          }
        }

        const wibDate = getWibParts().ddmmyyyy;
        const n1 = String(m1.user_id) === OWNER_ID ? 'Faiz 👑 [OWNER]' : m1.name;
        const n2 = String(m2.user_id) === OWNER_ID ? 'Faiz 👑 [OWNER]' : m2.name;

        db.prepare(`
          INSERT OR REPLACE INTO couples (group_id, user1_id, user1_name, user2_id, user2_name, date_wib, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(String(ctx.chat.id), m1.user_id, n1, m2.user_id, n2, wibDate, Date.now());

        const pct = crypto.randomInt(60, 101);
        return ctx.reply(
          `💘 ${cmd === 'jadian' ? 'CIYEEE JADIAN!' : 'PASANGAN HARI INI'}\n\n<a href="tg://user?id=${m1.user_id}">${escapeHtml(n1)}</a> ❤️ <a href="tg://user?id=${m2.user_id}">${escapeHtml(n2)}</a>\nKecocokan: ${pct}%\nTanggal: ${wibDate} WIB`,
          { parse_mode: 'HTML' }
        );
      }

      if (cmd === 'couplegc') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const target = await findGroupTargetUser(ctx, argsText, { allowUsernameFallback: true });
        if (!target) {
          return ctx.reply('Tag pasanganmu atau reply pesannya!\nContoh: .couplegc @pasangan');
        }
        const myUname = String(ctx.from.username || '').toLowerCase();
        const targetUname = String(target.push_name || '').replace(/^@+/, '').toLowerCase();
        if (String(target.id) === String(ctx.from.id) || (myUname && targetUname && myUname === targetUname)) {
          return ctx.reply('Waduh jomblo amat, masa couple sama diri sendiri? Tag orang lain dong!');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const wibDate = getWibParts().ddmmyyyy;
        const senderLabel = displayNameWithOwner(freshUser);
        const targetLabel = target.is_username_only ? `@${targetUname}` : displayNameWithOwner(target);
        db.prepare(`
          INSERT OR REPLACE INTO couples (group_id, user1_id, user1_name, user2_id, user2_name, date_wib, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(String(ctx.chat.id), String(ctx.from.id), senderLabel, String(target.id), targetLabel, wibDate, Date.now());

        const senderTag = `<a href="tg://user?id=${ctx.from.id}">${escapeHtml(senderLabel)}</a>`;
        const targetTag = target.is_username_only
          ? escapeHtml(targetLabel)
          : `<a href="tg://user?id=${target.id}">${escapeHtml(targetLabel)}</a>`;
        const vibes = [
          'Ciyeee resmi jadi couple grup! Jangan lupa traktir gorengan member lain ya!',
          'Sah! Semoga langgeng sampai HP keburu lowbat bareng!',
          'Resmi jadian di grup! Yang jomblo dilarang iri, cukup nonton aja.',
          'Fix couple paling gemoy di grup hari ini! Awas baper beneran.'
        ];
        const vibe = vibes[Math.floor(Math.random() * vibes.length)];
        return ctx.reply(
          `💑 RESMI COUPLE GRUP!\n\n${senderTag} ❤️ ${targetTag}\n📅 Tanggal: ${wibDate} WIB\n💬 ${vibe}`,
          { parse_mode: 'HTML' }
        );
      }

      if (cmd === 'listcouplegc') {
        if (!isGroupChat(ctx)) return ctx.reply('Perintah ini hanya bisa dipakai di dalam grup.');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const list = db.prepare('SELECT * FROM couples WHERE group_id = ? ORDER BY created_at DESC LIMIT 15').all(String(ctx.chat.id));
        if (list.length === 0) return ctx.reply('Belum ada daftar couple di grup ini.');
        const lines = list.map((c, i) => `${i + 1}. ${c.user1_name} ❤️ ${c.user2_name} (${c.date_wib})`);
        return ctx.reply(`💑 LIST COUPLE GRUP\n\n${lines.join('\n')}`);
      }

      const pickFunRandom = (key, list) => {
        if (!Array.isArray(list) || list.length === 0) return '';
        if (list.length === 1) return list[0];
        if (!global.__funLastPick) global.__funLastPick = new Map();
        const cacheKey = `${ctx.chat.id}:${key}`;
        const prevIdx = global.__funLastPick.get(cacheKey);
        let idx = Math.floor(Math.random() * list.length);
        if (idx === prevIdx) {
          idx = (idx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
        }
        if (global.__funLastPick.size > 4000) global.__funLastPick.clear();
        global.__funLastPick.set(cacheKey, idx);
        return list[idx];
      };

      if (cmd === 'cekkhodam') {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const nama = argsText || displayNameWithOwner(freshUser);
        const khodams = [
          'Macan Putih Salto', 'Tuyul S3 Manajemen', 'Naga Indosiar', 'Kucing Oren Pemalas',
          'Pocong Naik Skuter', 'Kulkas 2 Pintu', 'Rawa Rontek Santuy', 'Garuda Keseleo',
          'Kura-kura Ninja', 'Babi Ngepet Crypto', 'Bakso Urat Terbang', 'Sapu Lidi Sakti',
          'Kuntilanak Goyang Pargoy', 'Genderuwo Overthinking', 'Kambing Salto Kayang'
        ];
        const chosen = pickFunRandom('khodam', khodams);
        return ctx.reply(`🔮 CEK KHODAM\nNama: ${nama}\nKhodam: ${chosen}`);
      }

      if (cmd === 'santet') {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const replyMsg = ctx.message.reply_to_message;
        const target = argsText ||
          (replyMsg && replyMsg.from ? displayNameWithOwner(getUser(replyMsg.from.id, replyMsg.from)) : 'Si Dia');
        const effects = [
          'sinyal WiFi hilang pas lagi war game dan tinggal 1 hit terakhir',
          'saldo e-wallet kepotong Rp500 terus buat beli gorengan gaib',
          'baterai HP drop dari 85% langsung 1% pas lagi chatan sama gebetan',
          'tidur ngoroknya bunyi knalpot brong jam 2 pagi',
          'ketipu link typo pas lagi buru-buru checkout promo',
          'lagi ngetik panjang lebar eh kepencet back dan ilang semua',
          'udah dandan rapi taunya acara di-cancel lewat grup chat',
          'beli es teh manis pas nyampe rumah isinya tinggal es batu doang',
          'HP ke-silent pas orang tua nelpon 15 kali berturut-turut',
          'salah kirim stiker kocak ke grup keluarga besar',
          'makan mie kuah eh bumbunya lupa dibuka pas udah dituang air',
          'kaki kelingking kepentok ujung lemari dua kali dalam sehari',
          'kuota sekarat pas video lagi mau nyampe bagian paling seru',
          'ketiduran pas alarm bunyi 7 kali tapi malah kerasa kayak 5 detik',
          'niat stalking akun orang malah kepencet like postingan tahun 2019',
          'pulpen ilang pas lagi dibutuhin, munculnya pas udah gak butuh',
          'udah siap rebahan eh baru inget pintu depan belum dikunci',
          'nungguin balasan chat sejam, pas dibales cuma "y" doang'
        ];
        const mantras = [
          'Level Dukun: Cabang WiFi Tetangga',
          'Level Dukun: Senior Magang Malam Jumat',
          'Level Dukun: S3 Ilmu Per-random-an',
          'Level Dukun: Pakar Santet Jalur Online 5G'
        ];
        const eff = pickFunRandom('santet_eff', effects);
        const mantra = pickFunRandom('santet_lvl', mantras);
        return ctx.reply(`🕯️ SANTET ONLINE\nTarget: ${target}\n${mantra}\nEfek: ${eff} (canda ya!)`);
      }

      if (cmd === 'siapakahaku') {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const roles = [
          'Orang paling random tapi kalau gak ada kamu grup langsung sepi kayak kuburan',
          'Admin bayangan yang munculnya cuma jam 1 pagi sambil kirim stiker gajelas',
          'Kang stiker andalan grup, stok stiker recehnya lebih banyak dari chat penting',
          'Pencari koin sejati di SPIDERIZ BOT, tidur aja mimpiin leaderboard',
          'Si paling kalem di luar, padahal aslinya otaknya penuh plot twist kocak',
          'Penunggu setia chat gebetan, balesnya 0,2 detik padahal cuma dibales "ok"',
          'Duta rebahan nasional, cita-cita kaya tapi gerak dari kasur aja males',
          'Si paling update gosip padahal bilangnya "aku gak kepo orangnya"',
          'Tukang bikin grup rame tiap malam, tapi giliran diajak ketemu bilangnya sibuk',
          'Master overthinking jam 2 pagi, mikirin hal memalukan 5 tahun lalu',
          'Kolektor tangkapan layar chat buat bahan ketawaan nanti',
          'Orang yang bilangnya "bentar lagi otw" padahal baru mau mandi',
          'Pahlawan tanpa tanda jasa yang selalu ngeramein game grup walaupun sering salah jawab',
          'Si paling kuat pura-pura gak liat chat kalau lagi males bales',
          'CEO wacana liburan yang dari tahun lalu cuma jadi rencana doang',
          'Orang yang beli HP mahal-mahal cuma buat scrolling sosmed sambil tiduran miring',
          'Pengamat diam-diam alias sider profesional bersertifikat internasional',
          'Si paling gampang laper tengah malam tapi takut keluar kamar gelap'
        ];
        const auras = [
          'Aura saat ini: 80% ngantuk, 20% butuh jajan',
          'Aura saat ini: Sinyal hati lagi 1 bar',
          'Aura saat ini: Cerah ceria pengen ditraktir',
          'Aura saat ini: Mode hemat baterai tapi tetep nimbrung',
          'Aura saat ini: Magnet stiker lucu & meme receh'
        ];
        const role = pickFunRandom('siapakahaku_role', roles);
        const aura = pickFunRandom('siapakahaku_aura', auras);
        return ctx.reply(`🪞 SIAPAKAH AKU?\n${displayNameWithOwner(freshUser)} adalah:\n${role}\n\n✨ ${aura}`);
      }

      if (cmd === 'alaykata') {
        if (!argsText) return ctx.reply('Contoh: .alaykata aku keren banget');
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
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
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const cards = [
          'The Fool — Nekat tapi hoki! Awas aja pas jalan ke warung malah salah ambil sandal orang.',
          'The Magician — Skill tersembunyimu bakal muncul pas lagi mepet deadline, mendadak jadi jenius!',
          'The Empress — Aura sultan lagi nempel! Cocok buat kodein temen biar traktir es kopi.',
          'Wheel of Fortune — Nasib lagi muter ke atas, tapi jangan kepedean dulu nanti kepeleset keset.',
          'The Sun — Hari ini cerah banget, secerah harapanmu yang sayangnya belum tentu dibalas dia.',
          'The Star — Keinginan lama perlahan mendekat, asal jangan cuma rebahan nunggu keajaiban.',
          'The Hermit — Kamu butuh me-time di kamar sambil dengerin lagu galau dan ngemil kerupuk.',
          'The Lovers — Ada yang diam-diam memperhatikanmu... eh ternyata cuma admin nagih uang kas.',
          'The Chariot — Gas terus jangan kasih kendor! Masalah bakal lewat kayak notif yang langsung di-swipe.',
          'Strength — Sabarmu hari ini diuji sama sinyal lemot dan orang ngetik lama banget.',
          'Justice — Apa yang kamu tabur itu yang kamu tuai. Kalau kemaren minjem korek, balikin woy!',
          'The Moon — Hati-hati halusinasi jam 12 malam, nanti chat mantan pas lagi ngantuk.',
          'Temperance — Jaga emosi dan saldo rekening. Jangan lihat keranjang belanja dulu malam ini.',
          'The Tower — Ada kejutan mendadak di grup, siapin popcorn karena bakal rame banget!',
          'The World — Semua urusan beres dengan mulus, tinggal siapin alasan kenapa belum mandi.',
          'Ace of Cups — Hati lagi berbunga-bunga, cuma ya gitu... bunga plastik, gak ada baunya.',
          'Knight of Wands — Semangat menggebu-gebu di awal, 10 menit kemudian ngantuk berat.',
          'Queen of Swords — Lidahmu hari ini tajem bener, sekali nyindir langsung kena mental orang.'
        ];
        const warnings = [
          'Pantangan hari ini: Jangan buka aplikasi belanja pas tengah malam.',
          'Benda hoki: Charger HP yang kabelnya gak putus-putus.',
          'Pantangan hari ini: Jangan bilang "terserah" pas ditanya mau makan apa.',
          'Benda hoki: Gorengan hangat isi tahu atau bakwan.',
          'Pantangan hari ini: Jangan stalking profil mantan tanpa sengaja nge-like.'
        ];
        const card = pickFunRandom('tarot_card', cards);
        const warn = pickFunRandom('tarot_warn', warnings);
        return ctx.reply(`🃏 KARTU TAROT HARI INI\n${card}\n\n🔮 ${warn}`);
      }

      if (cmd === 'artinama') {
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const nama = argsText || displayNameWithOwner(freshUser);
        const traits = [
          'Pribadi yang cerdas dan berwibawa, tapi gampang goyah kalau ditawarin bakso urat gratis.',
          'Sosok setia kawan yang katanya pendiam, padahal kalau udah akrab mulutnya gak ada rem.',
          'Pemikir strategis ber-IQ tinggi, sayang sering dipake buat mikirin alasan telat.',
          'Berjiwa pemimpin yang karismatik, cocok jadi ketua panitia wacana liburan.',
          'Orang yang manis senyumnya, penyabar hatinya, tapi boros banget tiap gajian.',
          'Memiliki aura misterius yang bikin orang penasaran, padahal aslinya cuma bingung mau ngomong apa.',
          'Kreatif, humoris, dan pembawa kebahagiaan di grup, walaupun hidupnya sendiri penuh drama receh.',
          'Tipe pejuang tangguh yang pantang menyerah sebelum saldo e-wallet beneran nol rupiah.',
          'Hatinya lembut kayak puding, gampang baper kalau dikasih perhatian dikit aja.',
          'Punya insting tajam kayak detektif, apalagi kalau soal nyari wifi gratisan.',
          'Sosok pekerja keras yang rajin menabung... menabung rencana tanpa eksekusi.',
          'Penyayang, perhatian, dan cocok jadi pasangan idaman — cuma sayangnya masih suka ghosting chat.',
          'Pembawa hoki buat tongkrongan karena kalau dia datang pasti suasana langsung pecah.',
          'Kelihatannya cuek dan dingin, aslinya kalau nonton video kucing sedih ikut mewek.',
          'Pribadi elegan yang selalu keliatan sibuk padahal lagi nyari meme lucu di internet.',
          'Orang yang tahan banting menghadapi cobaan, kecuali cobaan bangun pagi pas hari Senin.',
          'Punya selera humor unik yang kadang cuma dia sendiri yang ketawa, tapi tetep ngangenin.',
          'Calon orang sukses masa depan, tinggal nunggu momen pas buat berhenti rebahan.'
        ];
        const jobs = [
          'Cocok jadi: CEO perusahaan rebahan internasional',
          'Cocok jadi: Menteri keuangan jajan malam',
          'Cocok jadi: Konsultan percintaan orang lain (padahal sendiri jomblo)',
          'Cocok jadi: Duta besar stiker grup Telegram',
          'Cocok jadi: Pengusaha sukses yang hobi traktir temen'
        ];
        const trait = pickFunRandom('artinama_trait', traits);
        const job = pickFunRandom('artinama_job', jobs);
        return ctx.reply(`📖 ARTI NAMA: ${nama}\n✨ Makna: ${trait}\n💼 ${job}`);
      }

      if (cmd === 'ramalancinta' || cmd === 'ramalanjodoh') {
        const replyMsg = ctx.message.reply_to_message;
        let pairText = argsText;
        if (!pairText && replyMsg && replyMsg.from) {
          pairText = `${displayNameWithOwner(freshUser)} & ${displayNameWithOwner(getUser(replyMsg.from.id, replyMsg.from))}`;
        }
        if (!pairText) {
          return ctx.reply(`Contoh: .${cmd} Budi & Ani atau .${cmd} @pasangan`);
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        if (!pairText.includes('&') && !pairText.includes('dan') && !pairText.includes('+')) {
          pairText = `${displayNameWithOwner(freshUser)} & ${pairText}`;
        }
        const pct = Math.floor(Math.random() * 96) + 5;
        let notes;
        if (pct >= 85) {
          notes = [
            'Jodoh sejati nih! Tinggal siapin katering sama tenda biru aja tahun depan.',
            'Chemistry-nya nembus langit! Satu ngode dikit, satunya udah langsung paham.',
            'Cocok parah! Kalau nikah kayaknya maharnya seperangkat WiFi unlimited.',
            'Fix ini mah soulmate! Yang lain cuma bisa jadi penonton dan panitia prasmanan.',
            'Udah klop 1000%, tinggal jangan gengsi duluan pas lagi kangen!'
          ];
        } else if (pct >= 60) {
          notes = [
            'Lumayan serasi! Berantemnya paling gara-gara bingung mau makan di mana.',
            'Ada peluang besar jadian! Syaratnya satu: jangan bales chat "hmm" doang.',
            'Cocok sih, cuma dua-duanya sama-sama gengsi nungguin siapa yang chat duluan.',
            'Bibit-bibit baper udah keliatan! Tinggal gas sebelum ditikung orang lain.',
            'Serasi banget, beda pendapat dikit ujung-ujungnya tetep nyariin.'
          ];
        } else if (pct >= 35) {
          notes = [
            'Masih 50:50 nih, butuh usaha ekstra minimal traktir boba seminggu tiga kali.',
            'Lumayan menantang! Satunya peka, satunya lagi sinyalnya masih 2G.',
            'Bisa cocok kok asal jangan terlalu sering ngilang tanpa kabar.',
            'Temen tapi agak mesra, hati-hati kejebak di zona nyaman tanpa status!'
          ];
        } else {
          notes = [
            'Waduh skor tipis! Kayaknya lebih cocok jadi partner mabar daripada pacar.',
            'Aduh agak berat nih, saran peramal mending ngopi dulu biar gak salah langkah.',
            'Sinyalnya lagi tabrakan! Coba kenalan ulang dari awal sambil bawa martabak.',
            'Cocoknya sih jadi sahabat yang saling ngejek, tapi siapa tau nanti kena karma cinta!'
          ];
        }
        const statuses = [
          'Status Ramalan: Lampu hijau menyala terang',
          'Status Ramalan: Sinyal baper terdeteksi',
          'Status Ramalan: Butuh perjuangan & martabak',
          'Status Ramalan: Dipantau dukun asmara online'
        ];
        const note = pickFunRandom('ramalan_note', notes);
        const status = pickFunRandom('ramalan_status', statuses);
        return ctx.reply(
          `💞 ${cmd === 'ramalancinta' ? 'RAMALAN CINTA' : 'RAMALAN JODOH'}\n` +
          `Pasangan: ${pairText}\n` +
          `Skor Kecocokan: ${pct}%\n` +
          `${status}\n` +
          `Prediksi: ${note}`
        );
      }

      if (cmd === 'zodiak') {
        const zodiacAliases = {
          aries: 'aries',
          taurus: 'taurus',
          gemini: 'gemini',
          cancer: 'cancer',
          kanser: 'cancer',
          leo: 'leo',
          virgo: 'virgo',
          libra: 'libra',
          scorpio: 'scorpio',
          skorpion: 'scorpio',
          sagittarius: 'sagittarius',
          sagitarius: 'sagittarius',
          capricorn: 'capricorn',
          kaprikonus: 'capricorn',
          aquarius: 'aquarius',
          akuarius: 'aquarius',
          pisces: 'pisces',
          pises: 'pisces'
        };
        const rawZ = (args[0] || '').toLowerCase();
        const z = zodiacAliases[rawZ];
        const ramalan = {
          aries: [
            'Energi meledak-ledak hari ini! Cocok buat beresin kerjaan, tapi jangan emosi pas kalah main game.',
            'Ada rezeki tak terduga mampir, awas aja langsung habis buat jajan online dalam 5 menit.',
            'Kamu lagi berani banget hari ini, tapi kalau nge-chat dia tetep deg-degan ya.',
            'Jangan buru-buru ambil keputusan pas lagi laper, nanti nyesel kayak kemaren.',
            'Keberuntungan lagi berpihak padamu, gas coba hal baru tapi jangan lupa bawa dompet.'
          ],
          taurus: [
            'Dompet mulai tersenyum dikit, tapi godaan promo makanan datang bertubi-tubi!',
            'Mood kamu hari ini adem ayem, asal jangan ada yang ganggu jam tidur siangmu.',
            'Lagi pengen dimanja tapi gengsi bilang, akhirnya cuma kode lewat status doang.',
            'Keras kepalamu lagi kumat, tapi untungnya kali ini beneran bawa hasil bagus.',
            'Ada yang diem-diem kangen kamu, coba cek chat paling bawah siapa tau ada notif.'
          ],
          gemini: [
            'Mulutmu hari ini gak bisa diem, cocok buat ngehost grup yang lagi sepi!',
            'Mood berubah 4 kali dalam sejam: pagi semangat, siang ngantuk, sore galau, malem ngemil.',
            'Kabar baik datang lewat chat grup, jangan cuma jadi sider doang hari ini.',
            'Banyak ide brilian muncul di kepalamu, sayangnya separuhnya lupa pas mau dicatat.',
            'Skill ngelesmu hari ini level dewa, semua pertanyaan sulit lolos dengan mulus!'
          ],
          cancer: [
            'Hati lagi sensitif banget, denger lagu galau dikit langsung berasa main sinetron.',
            'Waktunya istirahat dan jajan enak, kamu terlalu banyak mikirin orang yang gak mikirin kamu.',
            'Aura keibuan/penyayangmu naik drastis, bikin temen-temen pada betah curhat ke kamu.',
            'Kenangan lama nyoba mampir di pikiran, langsung usir aja pake mie goreng telor.',
            'Rezeki lancar hari ini, asal jangan kebawa emosi kalau ada yang bales chat singkat.'
          ],
          leo: [
            'Karisma lagi maksimal! Masuk grup langsung berasa punya karpet merah.',
            'Semua mata tertuju padamu hari ini, pastikan rambut rapi dan baterai HP penuh.',
            'Jiwa bossy lagi keluar, tapi temen-temen tetep nurut soalnya kamu suka traktir.',
            'Jangan terlalu gengsi minta maaf duluan, kalah di argumen gak bikin mahkotamu jatuh kok.',
            'Ada peluang dapet pujian tak terduga hari ini, tahan senyumnya biar tetep elegan!'
          ],
          virgo: [
            'Jiwa perfeksionismu meronta-ronta lihat temen ngetik typo di grup.',
            'Detail kecil yang kamu perhatikan hari ini menyelamatkanmu dari masalah gede.',
            'Jangan terlalu keras sama diri sendiri, rebahan 15 menit gak bikin dunia kiamat kok.',
            'Rencana rapi banget dari A sampai Z, tinggal eksekusinya yang masih nunggu mood.',
            'Dompet aman terkendali karena kamu teliti banget ngecek harga sebelum bayar.'
          ],
          libra: [
            'Bingung pilih A atau B sampe besok pagi — ujung-ujungnya malah gak pilih dua-duanya.',
            'Aura damai banget hari ini, cocok jadi penengah kalau ada dua temen lagi debat receh.',
            'Pesonamu bikin seseorang salah tingkah, tapi kamu malah gak sadar dan dikira cuma ramah.',
            'Hindari drama yang gak perlu, fokus aja sama ketenangan batin dan es kopi susu.',
            'Ada kabar seru soal asmara atau pertemanan yang bikin harimu mendadak cerah.'
          ],
          scorpio: [
            'Insting detektifmu lagi tajam! Gampang banget ketahuan kalau ada yang bohong ke kamu.',
            'Kelihatannya dingin dan cuek, padahal dalem hati udah nyusun rencana balas budi yang manis.',
            'Misterius banget hari ini, sampe orang-orang bingung kamu lagi seneng atau lagi ngantuk.',
            'Fokusmu lagi tinggi, kalau udah niat sesuatu pasti dapet — tinggal jaga jangan kebawa baper.',
            'Rahasia kecilmu aman terkendali, tapi jangan lupa hapus history chat yang gak perlu.'
          ],
          sagittarius: [
            'Jiwa petualang memanggil! Pengen jalan-jalan jauh tapi cek saldo akhirnya jalan ke dapur.',
            'Kejujuranmu hari ini kelewat polos, hati-hati bikin orang tersenyum kecut mendengarnya.',
            'Keberuntungan dateng dari obrolan santai sama orang yang gak disangka-sangka.',
            'Lagi anti diatur-atur, pengen bebas kayak WiFi tanpa password.',
            'Humor recehmu hari ini ampuh banget mencairkan suasana yang lagi tegang.'
          ],
          capricorn: [
            'Kerja kerasmu mulai kelihatan hasilnya, walau badan rasanya udah minta dipijat.',
            'Terlalu serius mulu, sekali-kali ikut ketawa receh di grup biar awet muda!',
            'Keuangan stabil dan makin naik, cocok buat mulai nabung atau beli barang impian.',
            'Ada orang yang diam-diam kagum sama tanggung jawab dan keteguhanmu.',
            'Target yang sempat tertunda akhirnya mulai kelihatan titik terangnya hari ini.'
          ],
          aquarius: [
            'Ide unikmu hari ini agak di luar nalar tapi malah berhasil dan dipuji banyak orang!',
            'Tiba-tiba pengen ngilang dari sosmed bentar biar tenang, eh sejam kemudian balik lagi.',
            'Kamu lagi anti-mainstream banget, semua tren malah kebalikan dari pilihanmu.',
            'Pertemanan makin asik karena ada satu orang yang nyambung banget sama pemikiran randommu.',
            'Jangan kebanyakan mikir teori aneh-aneh tengah malam, tidur biar besok seger!'
          ],
          pisces: [
            'Imajinasimu melayang tinggi banget hari ini, cocok buat bikin karya atau ngayal masa depan.',
            'Empatimu tinggi, gampang kasihan sama orang — hati-hati dimanfaatin buat dipinjemin duit.',
            'Lagi romantis-romantisnya, liat awan bentuk hati aja langsung keinget seseorang.',
            'Intuisimu hari ini akurat banget, ikuti kata hati pertama sebelum ragu datang.',
            'Rezeki kecil tapi manis bakal nyapa kamu sebelum malam tiba!'
          ]
        };
        if (!z || !ramalan[z]) {
          return ctx.reply('Contoh: .zodiak leo\nDaftar: aries, taurus, gemini, cancer, leo, virgo, libra, scorpio, sagitarius, capricorn, aquarius, pisces');
        }
        const limitCheck = useLimit(ctx.from.id, 1);
        if (!limitCheck.ok) return ctx.reply(LIMIT_EXHAUSTED_TEXT);
        const fortune = pickFunRandom(`zodiak_${z}`, ramalan[z]);
        const luckyColors = ['Biru Langit', 'Hitam Elegan', 'Pink Gemoy', 'Hijau Mint', 'Ungu Galaxy', 'Kuning Cerah'];
        const financeMoods = ['Aman terkendali', 'Rada rawan jajan', 'Ada peluang rezeki kecil', 'Tahan godaan diskon!'];
        const loveMoods = ['Ada yang diam-diam kepo', 'Lagi manis-manisnya', 'Fokus self-love dulu', 'Sinyal hijau tipis-tipis'];
        const lColor = pickFunRandom('zodiak_clr', luckyColors);
        const fMood = pickFunRandom('zodiak_fin', financeMoods);
        const lMood = pickFunRandom('zodiak_lov', loveMoods);
        return ctx.reply(
          `♈ RAMALAN ZODIAK ${z.toUpperCase()}\n\n` +
          `${fortune}\n\n` +
          `💰 Keuangan: ${fMood}\n` +
          `💘 Asmara: ${lMood}\n` +
          `🎨 Warna Hoki: ${lColor}`
        );
      }

      if (/^[a-z0-9_]{2,25}$/.test(cmd)) {
        return ctx.reply(`Perintah ".${cmd}" tidak ditemukan. Ketik .menu untuk melihat semua daftar menu!`);
      }
      return;
    }

    // 4. Non-command text in Private: Check pending Owner pengaduan decision message first
    if (!isGroupChat(ctx) && isOwner(ctx)) {
      const pendingRaw = getSetting('pengaduan_reply_pending', '');
      if (pendingRaw) {
        let pending = null;
        try { pending = JSON.parse(pendingRaw); } catch (_) { pending = null; }
        setSetting('pengaduan_reply_pending', '');
        if (pending && pending.id && Date.now() - Number(pending.ts || 0) < 30 * 60 * 1000) {
          const actionStatus = pending.action === 'rejected' ? 'rejected' : 'approved';
          const res = await finalizePengaduanDecision(ctx, pending.id, actionStatus, rawText);
          if (res.ok) {
            const meta = getPengaduanMeta(res.updated.type);
            const label = actionStatus === 'approved' ? 'DISETUJUI' : 'DITOLAK';
            const msgNote = res.hasMsg ? ' beserta pesanmu' : ' (tanpa pesan tambahan)';
            return ctx.reply(
              res.delivered
                ? `✅ ${meta.label} #${res.updated.id} ditandai <b>${label}</b>${msgNote} dan notif terkirim ke user!`
                : `⚠️ ${meta.label} #${res.updated.id} ditandai <b>${label}</b>, tetapi gagal mengirim notif ke user.`,
              { parse_mode: 'HTML' }
            );
          }
        }
      }
    }

    // Check pending User feedback message after clicking "Oke" on a DONE notification
    if (!isGroupChat(ctx)) {
      const userFbKey = `pg_user_fb_pending:${ctx.from.id}`;
      const userFbRaw = getSetting(userFbKey, '');
      if (userFbRaw) {
        let fbPending = null;
        try { fbPending = JSON.parse(userFbRaw); } catch (_) { fbPending = null; }
        setSetting(userFbKey, '');
        if (fbPending && fbPending.id && Date.now() - Number(fbPending.ts || 0) < 24 * 60 * 60 * 1000) {
          const pg = getPengaduan(fbPending.id);
          if (pg && String(pg.user_id) === String(ctx.from.id)) {
            await notifyOwnerPengaduanDoneByUser(ctx, pg, rawText);
            return ctx.reply('✅ Terimakasi! Pesan kamu sudah disampaikan ke owner.');
          }
        }
      }

      const dagetUnbanKey = `daget_unban_pending:${ctx.from.id}`;
      const dagetUnbanRaw = getSetting(dagetUnbanKey, '');
      if (dagetUnbanRaw) {
        let unbanPending = null;
        try { unbanPending = JSON.parse(dagetUnbanRaw); } catch (_) { unbanPending = null; }
        setSetting(dagetUnbanKey, '');
        if (unbanPending && Date.now() - Number(unbanPending.ts || 0) < 24 * 60 * 60 * 1000) {
          const activeBan = getActiveDagetBan(ctx.from.id);
          if (!activeBan) {
            return ctx.reply('ℹ️ Akun kamu sudah tidak dalam masa banned DANA Kaget.');
          }
          const uname = ctx.from.username ? ` (@${String(ctx.from.username).replace(/^@+/, '')})` : '';
          const ownerMsg =
            `🙏 <b>PERMOHONAN UNBAN DANA KAGET</b>\n\n` +
            `👤 User: <b>${escapeHtml(plainTelegramName(ctx.from))}</b>${escapeHtml(uname)}\n` +
            `🆔 ID: <code>${escapeHtml(String(ctx.from.id))}</code>\n` +
            `⏳ Sisa ban: <b>${formatDagetBanRemaining(activeBan.banned_until)}</b>\n\n` +
            `💬 <b>Alasan minta unban:</b>\n${escapeHtml(rawText.slice(0, 1000))}`;
          try {
            await ctx.telegram.sendMessage(OWNER_ID, ownerMsg, {
              parse_mode: 'HTML',
              link_preview_options: { is_disabled: true },
              disable_web_page_preview: true,
              ...Markup.inlineKeyboard([
                [
                  Markup.button.callback('✅ Unban Sekarang', `daget_owner_unban_${ctx.from.id}`),
                  Markup.button.callback('🚫 Tetap Banned', `daget_owner_keepban_${ctx.from.id}`)
                ]
              ])
            });
          } catch (err) {
            console.error(`[${formatWib()}] Failed sending daget unban appeal to owner:`, err && err.message ? err.message : err);
          }
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          } else {
            scheduleRemoteSync();
          }
          return ctx.reply('✅ Permohonan unban kamu beserta alasannya sudah terkirim ke Owner Faiz (@istamina). Silakan tunggu ya!');
        }
      }
    }

    // Check pending Interactive Giveaway Builder input
    if (!isGroupChat(ctx) && typeof applyGiveawayStepInput === 'function') {
      const gwDraft = getGiveawayDraft(ctx.from.id);
      if (gwDraft && gwDraft.pending_step) {
        const delTasks = collectGiveawayChatterTasks(ctx, gwDraft, true);
        saveGiveawayDraft(ctx.from.id, gwDraft);
        const res = applyGiveawayStepInput(ctx.from.id, gwDraft.pending_step, rawText);
        const updatedDraft = getGiveawayDraft(ctx.from.id);
        if (res.promptNext) {
          const [, sentNext] = await Promise.all([
            delTasks.length > 0 ? Promise.all(delTasks) : Promise.resolve(),
            ctx.reply(res.promptNext)
          ]);
          updatedDraft.builder_chat_id = updatedDraft.builder_chat_id || String(ctx.chat.id);
          updatedDraft.prompt_msg_id = sentNext.message_id;
          saveGiveawayDraft(ctx.from.id, updatedDraft);
          return;
        }
        if (res.ok) {
          await upsertGiveawayBuilderMsg(ctx, ctx.from.id, updatedDraft, '', delTasks);
          return;
        }
        const [, errPrompt] = await Promise.all([
          delTasks.length > 0 ? Promise.all(delTasks) : Promise.resolve(),
          ctx.reply(res.message)
        ]);
        updatedDraft.builder_chat_id = updatedDraft.builder_chat_id || String(ctx.chat.id);
        updatedDraft.prompt_msg_id = errPrompt.message_id;
        saveGiveawayDraft(ctx.from.id, updatedDraft);
        return;
      }
    }

    // 5. Non-command text: Check active Game Session first (works in both group & private!)
    const activeGame = getActiveGame(ctx.chat.id);
    if (activeGame) {
      const evalRes = evaluateGameInput(activeGame, text);
      if (evalRes.status === 'win') {
        clearGameSession(ctx.chat.id);
        gameWrongCooldown.delete(String(ctx.chat.id));
        if (incrementInviteGamesPlayed(ctx.from.id)) {
          scheduleRemoteSync();
        }
        const rewardRes = addCoin(ctx.from.id, 10);
        const levelMsg = rewardRes.leveledUp ? `\n🎉 Selamat! Level kamu naik menjadi Lv ${rewardRes.level}!` : '';
        return ctx.reply(
          `✅ JAWABAN BENAR!\nPemenang: ${displayNameWithOwner(user)}\nJawaban: ${evalRes.answerText}\nHadiah: +10 COIN (Total Coin: ${rewardRes.coin})${levelMsg}`
        );
      }
      if (evalRes.status === 'lose') {
        clearGameSession(ctx.chat.id);
        gameWrongCooldown.delete(String(ctx.chat.id));
        if (incrementInviteGamesPlayed(ctx.from.id)) {
          scheduleRemoteSync();
        }
        const rewardRes = addCoin(ctx.from.id, -5);
        return ctx.reply(`${evalRes.message}\nKamu kalah (-5 COIN | Total Coin: ${rewardRes.coin})`);
      }
      if (evalRes.status === 'continue' || evalRes.status === 'hint') {
        return ctx.reply(evalRes.message);
      }
      if (evalRes.status === 'wrong' && evalRes.message) {
        if (!isGroupChat(ctx)) {
          const penaltyRes = addCoin(ctx.from.id, -5);
          return ctx.reply(`${evalRes.message}\n(-5 COIN | Total Coin: ${penaltyRes.coin})`);
        }
        const replyMsg = ctx.message.reply_to_message;
        const isReplyToBot = Boolean(replyMsg && replyMsg.from && replyMsg.from.is_bot);
        const looksLikeGuess = isReplyToBot || (text.length <= 55 && !text.startsWith('@') && !/^https?:\/\//i.test(text));
        if (looksLikeGuess) {
          const gKey = String(ctx.chat.id);
          const nowTs = Date.now();
          const win = gameWrongCooldown.get(gKey) || { windowStart: nowTs, count: 0 };
          if (nowTs - win.windowStart > 3000) {
            win.windowStart = nowTs;
            win.count = 0;
          }
          const maxPerWindow = isReplyToBot ? 10 : 6;
          if (win.count < maxPerWindow) {
            win.count++;
            gameWrongCooldown.set(gKey, win);
            const penaltyRes = addCoin(ctx.from.id, -5);
            return ctx.reply(`${evalRes.message}\n(-5 COIN | Total Coin: ${penaltyRes.coin})`);
          }
        }
      }
      // Do NOT send welcome message while a game is running
      return;
    }

    if (/^(?:menu\s+download|menudownload)$/i.test(text)) {
      if (!isGroupChat(ctx) && !(await isJoinedInfoChannel(ctx, ctx.from.id))) {
        return replyMustJoinInfoChannel(ctx);
      }
      return ctx.reply(MENU_DOWNLOAD);
    }

    // 5. Non-command text in Private: Menfess Reply/Submit, then Anonymous Paired Chat
    if (!isGroupChat(ctx)) {
      if (await handleDaduDraftInput(ctx, text)) return;
      if (await handleQuizDraftInput(ctx, text)) return;
      const mfHooks = {
        checkAndUseLimit: () => {
          const r = useLimit(ctx.from.id, 1);
          return r.ok ? r : { ok: false, message: LIMIT_EXHAUSTED_TEXT };
        },
        refundLimit: () => addLimit(ctx.from.id, 1)
      };
      if (await handleMenfessPendingReply(ctx, text, user, mfHooks)) return;
      const parsedMf = parseMenfessFormat(text);
      if (parsedMf) {
        return handleFormattedMenfessSubmit(ctx, parsedMf, user, mfHooks);
      }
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
      if (/^menu$/i.test(text) && !(await isJoinedInfoChannel(ctx, ctx.from.id))) {
        return replyMustJoinInfoChannel(ctx);
      }
      return ctx.reply(WELCOME_TEXT, { link_preview_options: { is_disabled: true } });
    } catch (err) {
      console.error(`[${formatWib()}] bot.on(text) error:`, err && err.stack ? err.stack : err);
      try {
        const rawT = String((ctx.message && ctx.message.text) || '').trim();
        if (rawT.startsWith('.') || rawT.startsWith('/')) {
          await ctx.reply('⚠️ Terjadi gangguan saat memproses perintah. Silakan coba lagi.');
        }
      } catch (_) {}
    }
  });

  if (!IS_VERCEL) {
    // HBD WIB Scheduler (persistent Node server only)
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
              scheduleRemoteSync();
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
}

let pollingStarting = false;
let pollingRetryMs = 3000;
let lastPollAt = Date.now();
let pollHookInstalled = false;

async function startPollingWithRetry() {
  if (!bot || IS_VERCEL || pollingStarting) return;
  pollingStarting = true;
  try {
    if (!pollHookInstalled && bot.telegram && typeof bot.telegram.callApi === 'function') {
      pollHookInstalled = true;
      const origCallApi = bot.telegram.callApi.bind(bot.telegram);
      bot.telegram.callApi = async (method, data, extra) => {
        const res = await origCallApi(method, data, extra);
        if (method === 'getUpdates') {
          lastPollAt = Date.now();
        }
        return res;
      };
    }

    const me = await bot.telegram.getMe();
    if (me && me.username) {
      botUsername = `@${me.username}`;
    }

    const explicitWebhook = normalizeWebhookUrl(process.env.WEBHOOK_URL || '');
    if (explicitWebhook) {
      await bot.telegram.setWebhook(explicitWebhook, {
        drop_pending_updates: false,
        allowed_updates: ALLOWED_WEBHOOK_UPDATES
      });
      liveWebhookUrl = explicitWebhook;
      botOnline = true;
      lastPollAt = Date.now();
      pollingStarting = false;
      console.log(`[${formatWib()}] SPIDERIZ BOT (${botUsername}) mode WEBHOOK aktif: ${explicitWebhook}`);
      return;
    }

    // CRITICAL: Preserve any existing live Telegram webhook (e.g., Vercel 24/7 deployment) when running in a non-webhook environment
    if (process.env.FORCE_LOCAL_POLLING !== '1') {
      let currentWebhook = null;
      try {
        currentWebhook = await bot.telegram.getWebhookInfo();
      } catch (whErr) {
        const storedHook = getSetting('vercel_webhook_url', '');
        if (storedHook || liveWebhookUrl) {
          liveWebhookUrl = liveWebhookUrl || storedHook;
          botOnline = true;
          lastPollAt = Date.now();
          pollingStarting = false;
          console.log(`[${formatWib()}] Gagal cek getWebhookInfo (${whErr.message}), webhook tersimpan (${liveWebhookUrl}) tetap dipertahankan.`);
          return;
        }
        throw whErr;
      }

      if (currentWebhook && currentWebhook.url) {
        liveWebhookUrl = currentWebhook.url;
        if (getSetting('vercel_webhook_url', '') !== currentWebhook.url) {
          setSetting('vercel_webhook_url', currentWebhook.url);
        }
        botOnline = true;
        lastPollAt = Date.now();
        pollingStarting = false;
        console.log(`[${formatWib()}] Webhook aktif terdeteksi (${currentWebhook.url}); polling lokal dilewati agar bot Vercel tetap online 24 jam.`);
        return;
      }

      const storedHook = getSetting('vercel_webhook_url', '');
      if (storedHook) {
        try {
          await bot.telegram.setWebhook(storedHook, {
            drop_pending_updates: false,
            allowed_updates: ALLOWED_WEBHOOK_UPDATES
          });
          liveWebhookUrl = storedHook;
          botOnline = true;
          lastPollAt = Date.now();
          pollingStarting = false;
          console.log(`[${formatWib()}] Webhook Vercel dipulihkan otomatis (${storedHook}); polling lokal dilewati.`);
          return;
        } catch (restoreErr) {
          console.warn(`[${formatWib()}] Gagal pulihkan webhook (${storedHook}):`, restoreErr.message);
        }
      }
    } else {
      try {
        await bot.telegram.deleteWebhook({ drop_pending_updates: false });
      } catch (_) {}
    }

    pollingRetryMs = 3000;
    botOnline = true;
    lastPollAt = Date.now();
    console.log(`[${formatWib()}] SPIDERIZ BOT Telegram (${botUsername}) ONLINE 24 JAM!`);

    // Non-blocking concurrent update dispatcher for polling (slow downloads/ffmpeg never stall fast commands in groups or private chats)
    let activeWorkers = 0;
    const waitQueue = [];
    const runConcurrentUpdate = (u) => {
      activeWorkers++;
      bot.handleUpdate(u)
        .catch((err) => {
          console.error(`[${formatWib()}] Concurrent update error:`, err && err.message ? err.message : err);
        })
        .finally(() => {
          activeWorkers--;
          if (waitQueue.length > 0 && activeWorkers < 24) {
            const resume = waitQueue.shift();
            if (resume) resume();
          }
        });
    };
    bot.handleUpdates = async (updates) => {
      lastPollAt = Date.now();
      for (const u of updates) {
        if (activeWorkers >= 24) {
          await new Promise((resolve) => waitQueue.push(resolve));
        }
        runConcurrentUpdate(u);
      }
    };

    bot.launch({
      dropPendingUpdates: false,
      allowedUpdates: ALLOWED_WEBHOOK_UPDATES
    }).then(() => {
      botOnline = false;
    }).catch((err) => {
      botOnline = false;
      pollingStarting = false;
      console.error(`[${formatWib()}] Telegram polling terhenti (${err.message}), auto-restart dalam ${Math.round(pollingRetryMs / 1000)}d...`);
      setTimeout(() => startPollingWithRetry(), pollingRetryMs);
      pollingRetryMs = Math.min(30000, pollingRetryMs * 2);
    });
    pollingStarting = false;
  } catch (err) {
    botOnline = false;
    pollingStarting = false;
    console.error(`[${formatWib()}] Gagal konek Telegram (${err.message}), mencoba lagi dalam ${Math.round(pollingRetryMs / 1000)}d...`);
    setTimeout(() => startPollingWithRetry(), pollingRetryMs);
    pollingRetryMs = Math.min(30000, pollingRetryMs * 2);
  }
}

function pruneBotCaches() {
  const now = Date.now();
  const pruneExpiring = (map, maxSize = 5000) => {
    for (const [k, v] of map.entries()) {
      if (v && v.expiresAt && v.expiresAt <= now) map.delete(k);
    }
    if (map.size > maxSize) map.clear();
  };
  pruneExpiring(userAdminCache);
  pruneExpiring(botAdminCache);
  pruneExpiring(memberTrackCache);
  pruneExpiring(infoChannelJoinCache);
  pruneExpiring(avatarPngCache, 500);
  if (groupMetaSyncCache.size > 2000) groupMetaSyncCache.clear();
  if (groupNoticeCooldown.size > 2000) groupNoticeCooldown.clear();
  if (gameWrongCooldown.size > 2000) gameWrongCooldown.clear();
  if (global.__funLastPick && global.__funLastPick.size > 3000) global.__funLastPick.clear();
}

if (!IS_VERCEL && require.main === module) {

  ensureRemoteReady().finally(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[${formatWib()}] SPIDERIZ BOT Web Dashboard aktif di http://0.0.0.0:${PORT}`);

      if (!BOT_TOKEN) {
        console.log(`[${formatWib()}] BOT_TOKEN belum diisi di .env. Dashboard tetap aktif, Telegram menunggu BOT_TOKEN.`);
        return;
      }

      startPollingWithRetry();
      if (typeof checkActiveGiveawaysLoop === 'function') {
        checkActiveGiveawaysLoop().catch(() => {});
      }

      // Watchdog ensures polling self-heals if connection drops or stalls silently (never interrupts active external webhooks)
      setInterval(() => {
        const pollStale = Date.now() - lastPollAt > 120000;
        if (BOT_TOKEN && !process.env.WEBHOOK_URL && !liveWebhookUrl && !pollingStarting && (!botOnline || pollStale)) {
          console.log(`[${formatWib()}] Watchdog mendeteksi bot ${pollStale ? 'macet/stale' : 'offline'}, memulai ulang polling...`);
          try { if (botOnline) bot.stop('WATCHDOG'); } catch (_) {}
          botOnline = false;
          startPollingWithRetry();
        }
      }, 45000);

      // Periodic in-memory cache pruning for stable 24/7 memory usage
      setInterval(pruneBotCaches, 10 * 60 * 1000).unref();

      // Periodic remote snapshot backup when Upstash is configured
      if (isRemoteStoreConfigured()) {
        setInterval(() => {
          flushDbToRemote().catch(() => {});
        }, 5 * 60 * 1000);
      }
    });
  });

  const shutdown = async () => {
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    }
    if (bot && botOnline) {
      try { bot.stop('SIGTERM'); } catch (_) {}
    }
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

module.exports = {
  app,
  bot,
  ensureRemoteReady,
  handleTelegramWebhook
};
