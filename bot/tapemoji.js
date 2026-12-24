const crypto = require('crypto');
const { Markup } = require('telegraf');
const {
  getWibParts,
  formatWib,
  scheduleRemoteSync,
  flushDbToRemote,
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
  elapsedMs,
  wonTimeWib
}) {
  const rawName = String(winnerName || 'Pemenang').trim();
  const uname = String(winnerUsername || '').replace(/^@+/, '').trim();
  const nameLine = uname
    ? escapeHtml(rawName)
    : `<a href="tg://user?id=${winnerId}">${escapeHtml(rawName)}</a>`;
  const usernameLine = uname ? `@${escapeHtml(uname)}` : '-';
  const secStr = formatTapSeconds(elapsedMs);

  return (
    `🎮 GAME REBUTAN EMOJI\n\n` +
    `PEMENANG 🎉\n` +
    `Nama: ${nameLine}\n` +
    `Username: ${usernameLine}\n` +
    `Jumlah menang: ${Number(totalWins || 1)}\n` +
    `Waktu: ${secStr} (${wonTimeWib})`
  );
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

    createOrUpdateTapEmojiRound({
      roundId,
      emoji,
      startedAt: Date.now(),
      inlineMessageId
    });
    scheduleRemoteSync();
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

      createOrUpdateTapEmojiRound({
        roundId,
        emoji,
        startedAt,
        chatId: String(ctx.chat.id),
        messageId: Number(sent.message_id || 0)
      });
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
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

    const res = claimTapEmojiWinAtomically({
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

    // Late tap -> show popup with the winner's @username!
    if (res.outcome === 'already_won') {
      const round = res.round;
      const winnerLabel = round && round.winner_username
        ? `@${String(round.winner_username).replace(/^@+/, '')}`
        : String(round?.winner_name || 'pemenang');
      return ctx.answerCbQuery(`YAH KAMU TELAT, PEMENANGNYA ${winnerLabel}`, { show_alert: true });
    }

    // Winner -> NO popup alert! Silently stop spinner and immediately edit the message!
    if (res.outcome === 'winner') {
      await ctx.answerCbQuery().catch(() => {});

      const winnerHtml = buildTapEmojiWinnerHtml({
        winnerId: ctx.from.id,
        winnerName: userName,
        winnerUsername: username,
        totalWins: res.totalWins,
        elapsedMs: res.elapsedMs,
        wonTimeWib
      });

      // Keep the single emoji button underneath so late tappers trigger the "YAH KAMU TELAT..." popup!
      const keepButtonMarkup = {
        inline_keyboard: [[{ text: emoji, callback_data: data }]]
      };

      try {
        if (inlineMessageId) {
          await ctx.telegram.editMessageText(undefined, undefined, inlineMessageId, winnerHtml, {
            parse_mode: 'HTML',
            reply_markup: keepButtonMarkup
          });
        } else if (chatId && messageId) {
          await ctx.telegram.editMessageText(chatId, messageId, undefined, winnerHtml, {
            parse_mode: 'HTML',
            reply_markup: keepButtonMarkup
          });
        }
      } catch (editErr) {
        console.warn(`[${formatWib()}] tapemoji editMessageText error:`, sanitizeErr(editErr, token));
      }

      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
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
