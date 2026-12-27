const crypto = require('crypto');
const { Markup } = require('telegraf');
const {
  db,
  IS_VERCEL,
  formatWib,
  scheduleRemoteSync,
  flushDbToRemote,
  isRemoteStoreConfigured,
  getDaduDraft,
  saveDaduDraft,
  deleteDaduDraft,
  createDaduGame,
  getDaduGameById,
  getActiveDaduGameForChat,
  getPlayingDaduGameForChat,
  updateDaduGame,
  toggleDaduParticipantAtomically,
  getExpiredDaduRegistrations,
  getExpiredDaduRounds,
  claimDaduRegistrationCloseAtomically,
  claimDaduRoundTimeoutAtomically,
  getUser,
  addCoin
} = require('./db');

const DADU_ROUND_DURATION_MS = 60 * 1000;
const daduRegTimers = new Map();
const daduRoundTimers = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeErr(err, token) {
  let msg = String(err?.message || 'unknown');
  if (token) msg = msg.split(token).join('[hidden]');
  msg = msg.replace(/https?:\/\/api\.telegram\.org\S*/gi, '[telegram]');
  return msg.slice(0, 140);
}

function displayPlayer(p) {
  if (!p) return 'Pemain';
  const uname = String(p.username || '').replace(/^@+/, '').trim();
  if (uname) return `@${uname}`;
  return String(p.first_name || p.name || 'Pemain').trim();
}

function formatRemainingTime(ms) {
  const totalSec = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min > 0 && sec > 0) return `${min} menit ${sec} detik`;
  if (min > 0) return `${min} menit`;
  return `${sec} detik`;
}

function buildDurationKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('1 Menit', 'dadu_dur:1'),
      Markup.button.callback('2 Menit', 'dadu_dur:2')
    ],
    [
      Markup.button.callback('3 Menit', 'dadu_dur:3'),
      Markup.button.callback('5 Menit', 'dadu_dur:5')
    ]
  ]);
}

function buildJoinKeyboard(gameId) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Ikut Main 🙋', `dadu_join:${gameId}`)]
  ]);
}

function buildRoundEndKeyboard(gameId) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('Main Lagi', `dadu_again:${gameId}`),
      Markup.button.callback('Selesai', `dadu_end:${gameId}`)
    ]
  ]);
}

function buildRegistrationText(game, closed = false) {
  const list = game.participants || [];
  const listText = list.length > 0
    ? list.map((p, i) => `${i + 1}. ${displayPlayer(p)}`).join('\n')
    : '(Belum ada peserta)';
  const remainLine = closed
    ? '🔒 Pendaftaran DITUTUP!'
    : `⏳ Sisa waktu pendaftaran: ${formatRemainingTime(Number(game.reg_ends_at) - Date.now())}`;

  return (
    `🎲 GAME DADU DIBUKA!\n\n` +
    `${remainLine}\n` +
    `👥 Peserta (${list.length} orang):\n${listText}\n\n` +
    (closed
      ? `Menyiapkan ronde...`
      : `Klik tombol di bawah untuk ikut main (klik lagi untuk batal).`)
  );
}

async function sendToGameChat(telegram, game, text, extra = {}) {
  const isChannel = game.chat_type === 'channel';
  if (isChannel && game.discussion_chat_id) {
    try {
      const opts = { ...extra };
      if (Number(game.discussion_msg_id) > 0 && !opts.reply_parameters) {
        opts.reply_parameters = {
          message_id: Number(game.discussion_msg_id),
          allow_sending_without_reply: true
        };
      }
      return await telegram.sendMessage(game.discussion_chat_id, text, opts);
    } catch (_) {}
  }
  return telegram.sendMessage(game.chat_id, text, extra);
}

function clearGameTimers(gameId) {
  const key = String(gameId);
  if (daduRegTimers.has(key)) {
    clearTimeout(daduRegTimers.get(key));
    daduRegTimers.delete(key);
  }
  if (daduRoundTimers.has(key)) {
    clearTimeout(daduRoundTimers.get(key));
    daduRoundTimers.delete(key);
  }
}

function scheduleDaduRegTimer(telegram, game) {
  if (!game || game.status !== 'registering' || IS_VERCEL) return;
  const key = String(game.id);
  if (daduRegTimers.has(key)) clearTimeout(daduRegTimers.get(key));
  const delay = Math.max(300, Number(game.reg_ends_at) - Date.now() + 200);
  const t = setTimeout(() => {
    daduRegTimers.delete(key);
    closeRegistrationAndStart(telegram, game.id).catch(() => {});
  }, Math.min(delay, 2 * 60 * 60 * 1000));
  if (t.unref) t.unref();
  daduRegTimers.set(key, t);
}

function scheduleDaduRoundTimer(telegram, game) {
  if (!game || game.status !== 'playing' || IS_VERCEL) return;
  const key = String(game.id);
  if (daduRoundTimers.has(key)) clearTimeout(daduRoundTimers.get(key));
  const delay = Math.max(300, Number(game.round_ends_at) - Date.now() + 250);
  const t = setTimeout(() => {
    daduRoundTimers.delete(key);
    finalizeRoundTimeout(telegram, game.id).catch(() => {});
  }, Math.min(delay, 120000));
  if (t.unref) t.unref();
  daduRoundTimers.set(key, t);
}

async function pickPlayerAndStartRound(telegram, game, skipDelay = false) {
  const list = game.participants || [];
  if (list.length === 0) return;

  // Post "🔍 Nyari pemain..." then pause 3 seconds
  try {
    await sendToGameChat(telegram, game, '🔍 Nyari pemain...');
  } catch (_) {}

  if (!skipDelay) {
    await sleep(3000);
  }

  const pickedIdx = crypto.randomInt(list.length);
  const player = list[pickedIdx];
  const targetNum = 1 + crypto.randomInt(6);
  const roundEndsAt = Date.now() + DADU_ROUND_DURATION_MS;
  const nextRoundNum = Number(game.round_num || 0) + 1;

  const isChannel = game.chat_type === 'channel';
  const whereText = isChannel
    ? 'Lempar dadunya di komen postingan ini!'
    : 'Lempar dadunya langsung di grup ini!';

  const challengeText =
    `🎯 Terpilih: ${displayPlayer(player)}\n` +
    `Tantangan: Keluarkan angka ${targetNum} 🎲\n` +
    `Kesempatan: 3x lemparan\n` +
    `${whereText}\n` +
    `Waktu: 60 detik`;

  let sentAnnounce = null;
  try {
    sentAnnounce = await telegram.sendMessage(game.chat_id, challengeText);
  } catch (_) {
    try {
      sentAnnounce = await sendToGameChat(telegram, game, challengeText);
    } catch (_2) {}
  }

  const updated = updateDaduGame(game.id, {
    status: 'playing',
    current_player_id: String(player.id),
    current_player_name: String(player.first_name || 'Pemain'),
    current_player_username: String(player.username || '').replace(/^@+/, ''),
    target_number: targetNum,
    attempts_left: 3,
    round_ends_at: roundEndsAt,
    round_num: nextRoundNum,
    announce_message_id: sentAnnounce ? Number(sentAnnounce.message_id || 0) : 0,
    discussion_msg_id: 0
  });

  scheduleDaduRoundTimer(telegram, updated);
  if (isRemoteStoreConfigured()) {
    await flushDbToRemote().catch(() => {});
  } else {
    scheduleRemoteSync();
  }
  return updated;
}

async function closeRegistrationAndStart(telegram, gameId) {
  const claimed = claimDaduRegistrationCloseAtomically(gameId);
  if (!claimed) return false;

  if (daduRegTimers.has(String(gameId))) {
    clearTimeout(daduRegTimers.get(String(gameId)));
    daduRegTimers.delete(String(gameId));
  }

  // Close registration & remove inline button
  if (claimed.reg_message_id) {
    try {
      await telegram.editMessageText(
        claimed.chat_id,
        Number(claimed.reg_message_id),
        undefined,
        buildRegistrationText(claimed, true),
        { reply_markup: { inline_keyboard: [] } }
      );
    } catch (_) {
      try {
        await telegram.editMessageReplyMarkup(
          claimed.chat_id,
          Number(claimed.reg_message_id),
          undefined,
          { inline_keyboard: [] }
        );
      } catch (_2) {}
    }
  }

  // Cancel if fewer than 2 players
  if (!claimed.participants || claimed.participants.length < 2) {
    updateDaduGame(claimed.id, { status: 'cancelled' });
    try {
      await telegram.sendMessage(
        claimed.chat_id,
        '⏰ Pendaftaran ditutup! Peserta kurang dari 2 orang, jadi game dadu dibatalkan ya.'
      );
    } catch (_) {}
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
    return true;
  }

  await pickPlayerAndStartRound(telegram, claimed);
  return true;
}

async function finalizeRoundTimeout(telegram, gameId) {
  const claimed = claimDaduRoundTimeoutAtomically(gameId);
  if (!claimed) return false;

  if (daduRoundTimers.has(String(gameId))) {
    clearTimeout(daduRoundTimers.get(String(gameId)));
    daduRoundTimers.delete(String(gameId));
  }

  const label = displayPlayer({
    first_name: claimed.current_player_name,
    username: claimed.current_player_username
  });
  const msg =
    `⏰ WAKTU HABIS! GAGAL 😢\n\n` +
    `${label} gagal mengeluarkan angka ${claimed.target_number} dalam 60 detik.\n` +
    `Lanjut ronde berikutnya atau selesai?`;

  try {
    await sendToGameChat(telegram, claimed, msg, buildRoundEndKeyboard(claimed.id));
  } catch (_) {}

  if (isRemoteStoreConfigured()) {
    await flushDbToRemote().catch(() => {});
  } else {
    scheduleRemoteSync();
  }
  return true;
}

async function checkAndFinalizeExpiredDaduGames(botOrTelegram) {
  const telegram = botOrTelegram && botOrTelegram.telegram ? botOrTelegram.telegram : botOrTelegram;
  if (!telegram) return;
  try {
    const now = Date.now();
    const expRegs = getExpiredDaduRegistrations(now);
    for (const g of expRegs) {
      await closeRegistrationAndStart(telegram, g.id).catch(() => {});
    }
    const expRounds = getExpiredDaduRounds(now);
    for (const g of expRounds) {
      await finalizeRoundTimeout(telegram, g.id).catch(() => {});
    }
  } catch (_) {}
}

function captureDaduDiscussionForward(message) {
  try {
    if (!message || !message.is_automatic_forward) return;
    const origChatId = message.forward_from_chat && message.forward_from_chat.id;
    const origMsgId = message.forward_from_message_id;
    if (!origChatId || !origMsgId) return;
    const discChatId = message.chat && message.chat.id;
    const discMsgId = message.message_id;
    if (!discChatId || !discMsgId) return;

    const info = db.prepare(
      'UPDATE dadu_games SET discussion_chat_id = ?, discussion_msg_id = ?, updated_at = ? WHERE chat_id = ? AND announce_message_id = ?'
    ).run(String(discChatId), Number(discMsgId), Date.now(), String(origChatId), Number(origMsgId));
    if (info.changes > 0) {
      scheduleRemoteSync();
    }
  } catch (_) {}
}

async function validateDaduTarget(ctx, rawInput) {
  let clean = String(rawInput || '').trim();
  clean = clean
    .replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '')
    .split(/[/?#]/)[0]
    .trim();

  if (!clean) {
    return {
      ok: false,
      keepDraft: true,
      message: 'Username channel/grupnya nggak valid nih. Kirim ulang ya, contoh: @namachannel (atau /batal).'
    };
  }

  const chatLookup = /^-?\d+$/.test(clean) ? Number(clean) : `@${clean.replace(/^@+/, '')}`;
  let chat;
  try {
    chat = await ctx.telegram.getChat(chatLookup);
  } catch (_) {
    return {
      ok: false,
      keepDraft: true,
      message: 'Channel/grup itu nggak ketemu atau nggak bisa diakses bot. Cek lagi username-nya terus kirim ulang ya (atau /batal).'
    };
  }

  if (!chat || !['channel', 'group', 'supergroup'].includes(chat.type)) {
    return {
      ok: false,
      keepDraft: true,
      message: 'Tujuan harus berupa channel atau grup Telegram ya. Kirim ulang username-nya (atau /batal).'
    };
  }

  let botId = ctx.botInfo && ctx.botInfo.id;
  if (!botId) {
    try {
      const me = await ctx.telegram.getMe();
      botId = me.id;
    } catch (_) {}
  }

  try {
    const botMember = await ctx.telegram.getChatMember(chat.id, botId);
    const isAdmin = botMember && (botMember.status === 'administrator' || botMember.status === 'creator');
    const canPost = chat.type === 'channel'
      ? Boolean(botMember && (botMember.status === 'creator' || botMember.can_post_messages !== false))
      : Boolean(isAdmin);
    if (!isAdmin || !canPost) {
      return {
        ok: false,
        keepDraft: false,
        message: 'Gue belum jadi admin di sana. Jadiin admin dulu ya, terus ketik .dadu lagi.'
      };
    }
  } catch (_) {
    return {
      ok: false,
      keepDraft: false,
      message: 'Gue belum jadi admin di sana. Jadiin admin dulu ya, terus ketik .dadu lagi.'
    };
  }

  return { ok: true, chat };
}

async function launchDaduGameFromDraft(ctx, draft, minutes) {
  const mins = Number(minutes);
  if (!Number.isInteger(mins) || mins < 1 || mins > 120) {
    return ctx.reply(
      'Masukkan angka menit yang valid ya (1 sampai 120), contoh: 10',
      buildDurationKeyboard()
    );
  }

  const existingActive = getActiveDaduGameForChat(draft.target_chat_id);
  if (existingActive) {
    const targetDisp = draft.target_username ? `@${draft.target_username}` : (draft.target_title || draft.target_chat_id);
    deleteDaduDraft(ctx.from.id);
    scheduleRemoteSync();
    return ctx.reply(`Masih ada game dadu yang sedang berjalan di ${targetDisp}. Tunggu selesai dulu ya!`);
  }

  const regEndsAt = Date.now() + mins * 60 * 1000;
  const targetLabel = draft.target_username ? `@${draft.target_username}` : (draft.target_title || draft.target_chat_id);

  const game = createDaduGame({
    creator_id: ctx.from.id,
    chat_id: draft.target_chat_id,
    chat_username: draft.target_username,
    chat_title: draft.target_title,
    chat_type: draft.target_type,
    discussion_chat_id: draft.linked_chat_id || '',
    duration_min: mins,
    reg_ends_at: regEndsAt
  });

  try {
    const sent = await ctx.telegram.sendMessage(
      game.chat_id,
      buildRegistrationText(game, false),
      buildJoinKeyboard(game.id)
    );
    const updated = updateDaduGame(game.id, { reg_message_id: Number(sent.message_id || 0) });
    deleteDaduDraft(ctx.from.id);
    scheduleDaduRegTimer(ctx.telegram, updated);
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
    return ctx.reply(`Oke, game dadu dimulai di ${targetLabel}, pendaftaran dibuka selama ${mins} menit`);
  } catch (err) {
    updateDaduGame(game.id, { status: 'cancelled' });
    deleteDaduDraft(ctx.from.id);
    console.error(`[${formatWib()}] .dadu post error:`, sanitizeErr(err, ctx?.telegram?.token));
    return ctx.reply('Gue belum jadi admin di sana. Jadiin admin dulu ya, terus ketik .dadu lagi.');
  }
}

async function handleDaduCommand(ctx, botUsername = 'spideriz_bot') {
  try {
    const isGroup = ctx.chat && (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup');
    if (isGroup) {
      const cleanUname = String(botUsername || 'spideriz_bot').replace(/^@+/, '');
      return ctx.reply(
        'Mulai game dadu lewat chat pribadi bot ya! Klik tombol di bawah:',
        Markup.inlineKeyboard([[Markup.button.url('🎲 Buka Chat Bot', `https://t.me/${cleanUname}?start=dadu`)]])
      );
    }

    saveDaduDraft(ctx.from.id, {
      step: 'target',
      target_chat_id: '',
      target_username: '',
      target_title: '',
      target_type: '',
      linked_chat_id: ''
    });
    scheduleRemoteSync();
    return ctx.reply('Mau main dadu di channel/grup mana? Kirim username-nya, contoh: @namachannel');
  } catch (err) {
    console.error(`[${formatWib()}] .dadu start error:`, sanitizeErr(err, ctx?.telegram?.token));
    return ctx.reply('⚠️ Gagal memulai game dadu. Coba lagi sebentar ya.');
  }
}

async function handleDaduCancelCommand(ctx) {
  if (!ctx.chat || ctx.chat.type !== 'private') return false;
  const draft = getDaduDraft(ctx.from.id, true);
  if (!draft) return false;
  deleteDaduDraft(ctx.from.id);
  scheduleRemoteSync();
  await ctx.reply('Oke, setup game dadu dibatalkan.');
  return true;
}

async function handleDaduDraftInput(ctx, text) {
  if (!ctx.chat || ctx.chat.type !== 'private') return false;
  const draft = getDaduDraft(ctx.from.id, true);
  if (!draft) return false;

  if (draft.expired) {
    scheduleRemoteSync();
    await ctx.reply('Waktu setup game dadu sudah habis. Ketik .dadu lagi untuk mulai ulang ya.');
    return true;
  }

  const trimmed = String(text || '').trim();
  if (/^[./]batal$/i.test(trimmed)) {
    deleteDaduDraft(ctx.from.id);
    scheduleRemoteSync();
    await ctx.reply('Oke, setup game dadu dibatalkan.');
    return true;
  }

  if (draft.step === 'target') {
    const check = await validateDaduTarget(ctx, trimmed);
    if (!check.ok) {
      if (!check.keepDraft) {
        deleteDaduDraft(ctx.from.id);
        scheduleRemoteSync();
      }
      await ctx.reply(check.message);
      return true;
    }

    saveDaduDraft(ctx.from.id, {
      step: 'duration',
      target_chat_id: String(check.chat.id),
      target_username: String(check.chat.username || '').replace(/^@+/, ''),
      target_title: String(check.chat.title || ''),
      target_type: String(check.chat.type || 'supergroup'),
      linked_chat_id: check.chat.linked_chat_id ? String(check.chat.linked_chat_id) : ''
    });
    scheduleRemoteSync();
    await ctx.reply('Waktu pendaftarannya berapa lama?', buildDurationKeyboard());
    return true;
  }

  if (draft.step === 'duration') {
    if (!/^\d+$/.test(trimmed)) {
      await ctx.reply(
        'Ketik angka menitnya aja ya (contoh: 10), atau klik salah satu tombol di bawah:',
        buildDurationKeyboard()
      );
      return true;
    }
    const mins = parseInt(trimmed, 10);
    await launchDaduGameFromDraft(ctx, draft, mins);
    return true;
  }

  return false;
}

async function handleDaduDurationCallback(ctx, minutesStr) {
  try {
    const draft = getDaduDraft(ctx.from.id, true);
    if (!draft || draft.expired || draft.step !== 'duration') {
      return ctx.answerCbQuery('Sesi setup dadu sudah tidak aktif. Ketik .dadu lagi ya.', { show_alert: true });
    }
    const mins = parseInt(minutesStr, 10);
    await ctx.answerCbQuery(`Dipilih: ${mins} menit`).catch(() => {});
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
    await launchDaduGameFromDraft(ctx, draft, mins);
  } catch (err) {
    console.error(`[${formatWib()}] dadu_dur error:`, sanitizeErr(err, ctx?.telegram?.token));
  }
}

async function handleDaduJoinCallback(ctx, gameId) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const res = toggleDaduParticipantAtomically(gameId, ctx.from);
    if (res.outcome === 'not_found') {
      return ctx.answerCbQuery('Game dadu tidak ditemukan.', { show_alert: true });
    }
    if (res.outcome === 'closed') {
      return ctx.answerCbQuery('Pendaftaran sudah ditutup!', { show_alert: true });
    }
    if (res.outcome === 'expired') {
      await ctx.answerCbQuery('Waktu pendaftaran sudah habis!', { show_alert: true });
      await closeRegistrationAndStart(ctx.telegram, gameId).catch(() => {});
      return;
    }

    const msg = res.outcome === 'joined'
      ? '🙋 Kamu berhasil ikut main!'
      : '❌ Kamu batal ikut main.';
    await ctx.answerCbQuery(msg).catch(() => {});

    const g = res.game;
    if (g && g.reg_message_id) {
      await ctx.telegram.editMessageText(
        g.chat_id,
        Number(g.reg_message_id),
        undefined,
        buildRegistrationText(g, false),
        buildJoinKeyboard(g.id)
      ).catch(() => {});
    }

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
  } catch (err) {
    console.error(`[${formatWib()}] dadu_join error:`, sanitizeErr(err, token));
    try { await ctx.answerCbQuery('Terjadi gangguan, coba lagi ya.', { show_alert: true }); } catch (_) {}
  }
}

async function handleDaduDiceMessage(ctx) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const msg = ctx.message;
    if (!msg || !msg.dice || msg.dice.emoji !== '🎲') return;

    // Ignore forwarded dice!
    const isForwarded = Boolean(
      msg.forward_date ||
      msg.forward_from ||
      msg.forward_from_chat ||
      msg.forward_from_message_id ||
      msg.forward_origin
    );
    if (isForwarded) return;

    const chatId = msg.chat && String(msg.chat.id);
    if (!chatId) return;

    const game = getPlayingDaduGameForChat(chatId);
    if (!game) return;

    // Ignore if round expired
    if (Date.now() > Number(game.round_ends_at || 0)) {
      await finalizeRoundTimeout(ctx.telegram, game.id).catch(() => {});
      return;
    }

    // ONLY count dice from the currently selected player!
    if (String(ctx.from.id) !== String(game.current_player_id)) return;

    const value = Number(msg.dice.value || 0);
    const target = Number(game.target_number || 0);
    const playerLabel = displayPlayer({
      first_name: ctx.from.first_name || game.current_player_name,
      username: ctx.from.username || game.current_player_username
    });
    const replyOpts = {
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true }
    };

    if (value === target) {
      clearGameTimers(game.id);
      updateDaduGame(game.id, { status: 'round_end', round_ends_at: 0 });
      getUser(ctx.from.id, ctx.from);
      const reward = addCoin(ctx.from.id, 50);

      await ctx.telegram.sendMessage(
        chatId,
        `🎉 MENANG!\n\n` +
        `Keluar ${value}! ${playerLabel} berhasil dapetin angka ${target} 🎲\n` +
        `Bonus: +50 coin (Total: ${reward.coin} coin)\n\n` +
        `Lanjut ronde berikutnya atau selesai?`,
        {
          ...replyOpts,
          ...buildRoundEndKeyboard(game.id)
        }
      ).catch(() => {});

      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
      return;
    }

    const remaining = Math.max(0, Number(game.attempts_left || 1) - 1);
    if (remaining > 0) {
      updateDaduGame(game.id, { attempts_left: remaining });
      await ctx.telegram.sendMessage(
        chatId,
        `Keluar ${value}, belum dapet. Sisa ${remaining}x lagi`,
        replyOpts
      ).catch(() => {});
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
      return;
    }

    // All 3 rolls failed!
    clearGameTimers(game.id);
    updateDaduGame(game.id, { status: 'round_end', attempts_left: 0, round_ends_at: 0 });
    await ctx.telegram.sendMessage(
      chatId,
      `😢 GAGAL!\n\n` +
      `Keluar ${value}, kesempatan 3x lemparan ${playerLabel} sudah habis (target: ${target} 🎲).\n\n` +
      `Lanjut ronde berikutnya atau selesai?`,
      {
        ...replyOpts,
        ...buildRoundEndKeyboard(game.id)
      }
    ).catch(() => {});

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
  } catch (err) {
    console.error(`[${formatWib()}] dadu dice handler error:`, sanitizeErr(err, token));
  }
}

async function handleDaduAgainCallback(ctx, gameId) {
  try {
    const game = getDaduGameById(gameId);
    if (!game) return ctx.answerCbQuery('Game dadu tidak ditemukan.', { show_alert: true });
    if (game.status !== 'round_end') {
      return ctx.answerCbQuery('Ronde sudah berjalan atau game sudah selesai.', { show_alert: true });
    }
    if (!game.participants || game.participants.length === 0) {
      return ctx.answerCbQuery('Daftar peserta kosong.', { show_alert: true });
    }
    await ctx.answerCbQuery('Mengacak pemain berikutnya...').catch(() => {});
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
    updateDaduGame(game.id, { status: 'picking' });
    await pickPlayerAndStartRound(ctx.telegram, getDaduGameById(game.id));
  } catch (err) {
    console.error(`[${formatWib()}] dadu_again error:`, sanitizeErr(err, ctx?.telegram?.token));
  }
}

async function handleDaduEndCallback(ctx, gameId) {
  try {
    const game = getDaduGameById(gameId);
    if (!game) return ctx.answerCbQuery('Game dadu tidak ditemukan.', { show_alert: true });
    if (game.status === 'finished' || game.status === 'cancelled') {
      return ctx.answerCbQuery('Game sudah berakhir.', { show_alert: true });
    }
    clearGameTimers(game.id);
    updateDaduGame(game.id, { status: 'finished', round_ends_at: 0 });
    await ctx.answerCbQuery('Game dadu selesai!').catch(() => {});
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});

    // Show quick scoreboard of participants based on their coin balance
    const board = (game.participants || [])
      .map((p) => {
        const u = getUser(p.id, p);
        return { label: displayPlayer(p), coins: Number(u?.coin || 0) };
      })
      .sort((a, b) => b.coins - a.coins)
      .slice(0, 10);

    const boardText = board.length > 0
      ? `\n\n🏆 Coin Peserta:\n` + board.map((b, i) => `${i + 1}. ${b.label} — ${b.coins} coin`).join('\n')
      : '';

    await sendToGameChat(
      ctx.telegram,
      game,
      `🏁 GAME DADU SELESAI!\nMakasih udah pada main 🎉${boardText}\n\nCek coin kamu kapan saja dengan .me`
    ).catch(() => {});

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
  } catch (err) {
    console.error(`[${formatWib()}] dadu_end error:`, sanitizeErr(err, ctx?.telegram?.token));
  }
}

module.exports = {
  displayPlayer,
  formatRemainingTime,
  buildRegistrationText,
  captureDaduDiscussionForward,
  handleDaduCommand,
  handleDaduCancelCommand,
  handleDaduDraftInput,
  handleDaduDurationCallback,
  handleDaduJoinCallback,
  handleDaduDiceMessage,
  handleDaduAgainCallback,
  handleDaduEndCallback,
  checkAndFinalizeExpiredDaduGames
};
