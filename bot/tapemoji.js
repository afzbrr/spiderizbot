const crypto = require('crypto');
const axios = require('axios');
const { Markup } = require('telegraf');
const {
  getWibParts,
  formatWib,
  scheduleRemoteSync,
  isRemoteStoreConfigured,
  createOrUpdateTapEmojiRound,
  claimTapEmojiWinAtomically
} = require('./db');

const TAP_EMOJIS = [
  '🍓', '🍉', '🍇', '🍒', '🍎', '🍊', '🍋', '🍍', '🥭', '🥝',
  '🍑', '🍔', '🍕', '🍩', '🍪', '🧁', '🍦', '🍭', '🎈', '🎉',
  '🎁', '🎀', '💎', '👑', '🏆', '⭐', '🌟', '⚡', '🔥', '🌈',
  '🦋', '🐬', '🦄', '🐼', '🐨', '🐯', '🦁', '🐸', '🐧', '🐙',
  '🚀', '🎮', '🎯', '🎲', '🎸', '⚽', '🏀', '🌸', '🍀', '❤️',
  '🤖', '👻', '🥳', '😎', '🤩', '🫶', '💥', '✨', '🍟', '🍿'
];

const TAP_EMOJI_START_TEXT =
  `🎮 Game Tap Emoji!\n\n` +
  `Klik tombol di bawah secepat mungkin!\n` +
  `Hanya 1 pemenang untuk setiap emoji!\n` +
  `Siapa yang paling cepet? 👇`;

const TAP_EMOJI_IDLE_RESET_MS = 30 * 60 * 1000;
const TE_ROUND_KEY_PREFIX = 'spideriz:te:r:';
const TE_START_KEY_PREFIX = 'spideriz:te:start:';
const TE_SESSION_KEY = 'spideriz:te:sess';
const TE_KEY_TTL_SEC = 86400;

let lastInlineEmojiIdx = -1;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeErr(err, token) {
  let msg = String(err?.message || 'unknown');
  if (token) msg = msg.split(token).join('[hidden]');
  msg = msg.replace(/https?:\/\/api\.telegram\.org\S*/gi, '[telegram]');
  return msg.slice(0, 140);
}

function generateRoundId() {
  return crypto.randomBytes(4).toString('base64url').replace(/[^A-Za-z0-9_-]/g, 'x').slice(0, 6);
}

function pickSingleRandomEmojiIndex() {
  if (TAP_EMOJIS.length <= 1) return 0;
  let idx = crypto.randomInt(TAP_EMOJIS.length);
  if (idx === lastInlineEmojiIdx) {
    idx = (idx + 1 + crypto.randomInt(TAP_EMOJIS.length - 1)) % TAP_EMOJIS.length;
  }
  lastInlineEmojiIdx = idx;
  return idx;
}

function formatTapSeconds(ms) {
  const sec = Math.max(0.1, Number(ms || 0) / 1000);
  return `${sec.toFixed(1).replace('.', ',')} detik`;
}

function formatWibClock(tsMs = Date.now()) {
  const p = getWibParts(new Date(tsMs));
  return `${p.hour}:${p.minute}:${p.second} WIB`;
}

function buildTapEmojiCallbackData(roundId, emojiIdx, startTsMs) {
  const ts36 = Math.max(0, Number(startTsMs || Date.now())).toString(36);
  return `te:${roundId}:${emojiIdx}:${ts36}`;
}

function buildTapEmojiWinnerHtml({
  winnerId,
  winnerName,
  winnerUsername,
  totalWins,
  elapsedMs
}) {
  const rawName = String(winnerName || 'Pemenang').trim();
  const uname = String(winnerUsername || '').replace(/^@+/, '').trim();
  const nameLine = uname
    ? escapeHtml(rawName)
    : `<a href="tg://user?id=${winnerId}">${escapeHtml(rawName)}</a>`;
  const usernameLine = uname ? `@${escapeHtml(uname)}` : '-';
  const secStr = formatTapSeconds(elapsedMs);

  return (
    `🎮 GAME TAP EMOJI\n\n` +
    `PEMENANG 🎉\n` +
    `Nama: ${nameLine}\n` +
    `Username: ${usernameLine}\n` +
    `Jumlah menang: ${Number(totalWins || 1)}\n` +
    `Waktu: ${secStr}`
  );
}

// --- Tiny ultra-fast Upstash Redis REST helpers (no full DB snapshot lag!) ---
function getRedisConfig() {
  if (!isRemoteStoreConfigured()) return null;
  const baseUrl = String(process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
  const token = String(process.env.UPSTASH_REDIS_REST_TOKEN || '');
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

async function redisCmd(cmd) {
  const cfg = getRedisConfig();
  if (!cfg) return { ok: false, result: null };
  const res = await axios.post(cfg.baseUrl, cmd, {
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    timeout: 2200
  });
  return { ok: true, result: res.data ? res.data.result : null };
}

async function redisPipeline(cmds) {
  const cfg = getRedisConfig();
  if (!cfg) return { ok: false, results: [] };
  const res = await axios.post(`${cfg.baseUrl}/pipeline`, cmds, {
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    timeout: 2200
  });
  const arr = Array.isArray(res.data) ? res.data.map((r) => (r ? r.result : null)) : [];
  return { ok: true, results: arr };
}

async function claimWinWithFastRedis({ roundId, fallbackStartedAt, uid, userName, username, now, wibDate }) {
  const roundKey = `${TE_ROUND_KEY_PREFIX}${roundId}`;
  const startKey = `${TE_START_KEY_PREFIX}${roundId}`;
  const winnerPayload = JSON.stringify({ id: String(uid), name: userName, username });

  // Atomic SET NX across ALL Vercel lambdas: guaranteed strictly 1 winner!
  const setRes = await redisCmd(['SET', roundKey, winnerPayload, 'EX', String(TE_KEY_TTL_SEC), 'NX']);
  if (!setRes.ok) return null; // Fall back to SQLite

  if (setRes.result !== 'OK') {
    const existingRes = await redisCmd(['GET', roundKey]).catch(() => ({ ok: false, result: null }));
    let winnerObj = null;
    if (existingRes.ok && existingRes.result) {
      try { winnerObj = JSON.parse(existingRes.result); } catch (_) {}
    }
    return {
      outcome: 'already_won',
      round: winnerObj
        ? {
            winner_id: winnerObj.id || '',
            winner_name: winnerObj.name || 'pemenang',
            winner_username: winnerObj.username || ''
          }
        : null
    };
  }

  // We won atomically! Fetch exact posted start time & tiny session object in 1 single round-trip.
  const pipe = await redisPipeline([
    ['GET', startKey],
    ['GET', TE_SESSION_KEY]
  ]).catch(() => ({ ok: false, results: [null, null] }));

  const rawStart = pipe.results[0];
  const rawSess = pipe.results[1];
  const startTs = rawStart && Number(rawStart) > 0 && Number(rawStart) <= now
    ? Number(rawStart)
    : fallbackStartedAt;
  const elapsedMs = Math.max(100, now - startTs);

  let sess = null;
  if (rawSess) {
    try { sess = JSON.parse(rawSess); } catch (_) {}
  }

  const isExpired = !sess ||
    !sess.last_played_at ||
    (now - Number(sess.last_played_at)) > TAP_EMOJI_IDLE_RESET_MS ||
    String(sess.wib_date || '') !== String(wibDate);

  const winsMap = isExpired || !sess || !sess.wins || typeof sess.wins !== 'object'
    ? {}
    : { ...sess.wins };

  const uidStr = String(uid);
  const totalWins = Number(winsMap[uidStr] || 0) + 1;
  winsMap[uidStr] = totalWins;

  const newSess = {
    last_played_at: now,
    wib_date: String(wibDate),
    wins: winsMap
  };

  return {
    outcome: 'winner',
    totalWins,
    elapsedMs,
    saveSessionPromise: redisCmd(['SET', TE_SESSION_KEY, JSON.stringify(newSess), 'EX', String(TE_KEY_TTL_SEC)]).catch(() => {})
  };
}

async function handleTapEmojiInlineQuery(ctx) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const now = Date.now();
    const emojiIdx = pickSingleRandomEmojiIndex();
    const emoji = TAP_EMOJIS[emojiIdx];
    const roundId = generateRoundId();
    const cbData = buildTapEmojiCallbackData(roundId, emojiIdx, now);

    // Only 1 top random emoji card; changes randomly every query!
    const results = [
      {
        type: 'article',
        id: `te:${roundId}:${emojiIdx}`,
        title: `${emoji} Game Tap Emoji`,
        description: `Tap tombol ${emoji} secepat mungkin! Siapa cepat dia menang.`,
        input_message_content: {
          message_text: TAP_EMOJI_START_TEXT
        },
        reply_markup: {
          inline_keyboard: [[{ text: emoji, callback_data: cbData }]]
        }
      }
    ];

    await ctx.answerInlineQuery(results, {
      cache_time: 0,
      is_personal: true
    });
  } catch (err) {
    console.error(`[${formatWib()}] tapemoji inline_query error:`, sanitizeErr(err, token));
  }
}

async function handleTapEmojiChosenInline(ctx) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const chosen = ctx.chosenInlineResult || (ctx.update && ctx.update.chosen_inline_result);
    if (!chosen || !chosen.result_id) return;
    const m = String(chosen.result_id).match(/^te:([A-Za-z0-9_-]+):(\d+)$/);
    if (!m) return;

    const roundId = m[1];
    const emojiIdx = Number(m[2]);
    const emoji = TAP_EMOJIS[emojiIdx] || '🎯';
    const inlineMessageId = String(chosen.inline_message_id || '');
    const now = Date.now();

    if (getRedisConfig()) {
      await redisCmd(['SET', `${TE_START_KEY_PREFIX}${roundId}`, String(now), 'EX', String(TE_KEY_TTL_SEC)]).catch(() => {});
    } else {
      createOrUpdateTapEmojiRound({
        roundId,
        emoji,
        startedAt: now,
        inlineMessageId
      });
      scheduleRemoteSync();
    }
  } catch (err) {
    console.error(`[${formatWib()}] tapemoji chosen_inline_result error:`, sanitizeErr(err, token));
  }
}

async function handleTapEmojiCommand(ctx, botUsername = 'spideriz_bot') {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const isGroup = ctx.chat && (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup');
    if (isGroup) {
      const emojiIdx = pickSingleRandomEmojiIndex();
      const emoji = TAP_EMOJIS[emojiIdx];
      const roundId = generateRoundId();
      const startedAt = Date.now();
      const cbData = buildTapEmojiCallbackData(roundId, emojiIdx, startedAt);

      const sent = await ctx.reply(
        TAP_EMOJI_START_TEXT,
        Markup.inlineKeyboard([[Markup.button.callback(emoji, cbData)]])
      );

      if (getRedisConfig()) {
        await redisCmd(['SET', `${TE_START_KEY_PREFIX}${roundId}`, String(startedAt), 'EX', String(TE_KEY_TTL_SEC)]).catch(() => {});
      }
      createOrUpdateTapEmojiRound({
        roundId,
        emoji,
        startedAt,
        chatId: String(ctx.chat.id),
        messageId: Number(sent.message_id || 0)
      });
      scheduleRemoteSync();
      return sent;
    }

    const cleanUname = String(botUsername || 'spideriz_bot').replace(/^@+/, '');
    return ctx.reply(
      `🎮 Game Tap Emoji!\n\n` +
      `Untuk main di Channel atau Grup:\n` +
      `1. Buka channel/grup tujuan\n` +
      `2. Ketik @${cleanUname}  (pakai spasi) lalu pilih kotak emoji random\n` +
      `3. Kirim ke channel/grup — siapa paling cepat tap tombolnya dia menang!\n\n` +
      `Atau klik tombol di bawah untuk langsung pilih channel/grup:`,
      Markup.inlineKeyboard([
        [Markup.button.switchToChat('🎮 Kirim Tap Emoji ke Channel/Grup', 'tapemoji')]
      ])
    );
  } catch (err) {
    console.error(`[${formatWib()}] .tapemoji error:`, sanitizeErr(err, token));
    return ctx.reply('⚠️ Gagal membuat game Tap Emoji. Coba lagi sebentar ya abangku.');
  }
}

async function handleTapEmojiCallback(ctx) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const data = String(ctx.callbackQuery?.data || '');
    const m = data.match(/^te:([A-Za-z0-9_-]+):(\d+):([a-z0-9]+)$/);
    if (!m) {
      return ctx.answerCbQuery('Tombol game tidak valid.', { show_alert: true });
    }

    const roundId = m[1];
    const emojiIdx = Number(m[2]);
    const emoji = TAP_EMOJIS[emojiIdx] || '🎯';
    const parsedTs = parseInt(m[3], 36);
    const now = Date.now();
    const fallbackStartedAt = Number.isFinite(parsedTs) && parsedTs > 0 && parsedTs <= now ? parsedTs : now;
    const wibParts = getWibParts(new Date(now));
    const wonTimeWib = `${wibParts.hour}:${wibParts.minute}:${wibParts.second} WIB`;
    const wibDate = wibParts.yyyymmdd;

    const inlineMessageId = String(ctx.callbackQuery?.inline_message_id || '');
    const chatId = ctx.callbackQuery?.message?.chat?.id ? String(ctx.callbackQuery.message.chat.id) : '';
    const messageId = ctx.callbackQuery?.message?.message_id ? Number(ctx.callbackQuery.message.message_id) : 0;

    const userName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ').trim() || ctx.from?.username || 'Pemenang';
    const username = String(ctx.from?.username || '').replace(/^@+/, '').trim();

    let res = null;
    if (getRedisConfig()) {
      try {
        res = await claimWinWithFastRedis({
          roundId,
          fallbackStartedAt,
          uid: ctx.from.id,
          userName,
          username,
          now,
          wibDate
        });
      } catch (redisErr) {
        console.warn(`[${formatWib()}] tapemoji fast Redis fallback:`, sanitizeErr(redisErr, token));
      }
    }

    if (!res) {
      res = claimTapEmojiWinAtomically({
        roundId,
        emoji,
        fallbackStartedAt,
        inlineMessageId,
        chatId,
        messageId,
        userId: ctx.from.id,
        userName,
        username,
        now,
        wonWib: wonTimeWib,
        wibDate
      });
    }

    // Late tap / ketikung -> popup alert with the real winner's @username, NO win counted, NO message overwrite!
    if (res.outcome === 'already_won') {
      const round = res.round;
      const winnerLabel = round && round.winner_username
        ? `@${String(round.winner_username).replace(/^@+/, '')}`
        : String(round?.winner_name || 'pemenang');
      return ctx.answerCbQuery(`YAH KAMU TELAT, PEMENANGNYA ${winnerLabel}`, { show_alert: true });
    }

    // Winner -> NO popup! Run answerCbQuery, editMessageText, and Redis session save IN PARALLEL for instant speed!
    if (res.outcome === 'winner') {
      const winnerHtml = buildTapEmojiWinnerHtml({
        winnerId: ctx.from.id,
        winnerName: userName,
        winnerUsername: username,
        totalWins: res.totalWins,
        elapsedMs: res.elapsedMs
      });

      const keepButtonMarkup = {
        inline_keyboard: [[{ text: emoji, callback_data: data }]]
      };

      const editPromise = inlineMessageId
        ? ctx.telegram.editMessageText(undefined, undefined, inlineMessageId, winnerHtml, {
            parse_mode: 'HTML',
            reply_markup: keepButtonMarkup
          })
        : (chatId && messageId
            ? ctx.telegram.editMessageText(chatId, messageId, undefined, winnerHtml, {
                parse_mode: 'HTML',
                reply_markup: keepButtonMarkup
              })
            : Promise.resolve());

      const tasks = [
        ctx.answerCbQuery().catch(() => {}),
        editPromise.catch((editErr) => {
          console.warn(`[${formatWib()}] tapemoji editMessageText error:`, sanitizeErr(editErr, token));
        })
      ];
      if (res.saveSessionPromise) tasks.push(res.saveSessionPromise);

      await Promise.allSettled(tasks);

      // Keep local SQLite updated without blocking on full remote snapshot dump
      if (!getRedisConfig()) {
        scheduleRemoteSync();
      }
    }
  } catch (err) {
    console.error(`[${formatWib()}] tapemoji callback error:`, sanitizeErr(err, token));
    try { await ctx.answerCbQuery('Terjadi gangguan, coba lagi ya.', { show_alert: true }); } catch (_) {}
  }
}

module.exports = {
  TAP_EMOJIS,
  TAP_EMOJI_START_TEXT,
  formatTapSeconds,
  formatWibClock,
  buildTapEmojiCallbackData,
  buildTapEmojiWinnerHtml,
  handleTapEmojiInlineQuery,
  handleTapEmojiChosenInline,
  handleTapEmojiCommand,
  handleTapEmojiCallback
};
