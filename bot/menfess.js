const { Markup } = require('telegraf');
const {
  db,
  OWNER_ID,
  formatWib,
  scheduleRemoteSync,
  createMenfessLog,
  getMenfessById,
  listMenfessLogsByType,
  setMenfessReplyState,
  getMenfessReplyState,
  clearMenfessReplyState
} = require('./db');

const COMPOSE_TARGET_SENTINEL = '__COMPOSE__';

const MENFESS_COPYABLE_FORMAT = `₊˚ 💌 ‧₊˚ 𝗵𝗮𝗹𝗼, 𝗮𝗱𝗮 𝗺𝗲𝗻𝗳𝗲𝘀𝘀 𝗯𝘂𝗮𝘁 𝗸𝗮𝗺𝘂!

𝗱𝗮𝗿𝗶 : [username/anonim/inisial]
𝘂𝗻𝘁𝘂𝗸 : [username]
𝗽𝗲𝘀𝗮𝗻 : [isi pesan]

— klik tombol di bawah untuk membalas ↴`;

const MENFESS_PROMPT_HTML =
  `Tap format di bawah untuk langsung salin, lalu isi & kirim balik ya:\n\n` +
  `<pre>${MENFESS_COPYABLE_FORMAT}</pre>\n\n` +
  `Ketik /batal untuk membatalkan menfess.`;

const MENFESS_WRONG_FORMAT_HTML =
  `⚠️ Pesan belum sesuai format menfess abangku! Tap format di bawah untuk salin, lalu isi dengan benar:\n\n` +
  `<pre>${MENFESS_COPYABLE_FORMAT}</pre>\n\n` +
  `Ketik /batal untuk membatalkan menfess.`;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatUserBlueLink(userId, username, name) {
  const uid = String(userId || '').trim();
  const cleanUname = String(username || '').replace(/^@+/, '').trim();
  const label = cleanUname ? `@${cleanUname}` : (String(name || '').trim() || `User ${uid}`);
  if (/^\d+$/.test(uid)) {
    return `<a href="tg://user?id=${uid}">${escapeHtml(label)}</a>`;
  }
  return escapeHtml(label);
}

/**
 * Normalize Unicode bold/italic math letters (e.g. 𝗱𝗮𝗿𝗶 → dari) so parser accepts BOTH
 * bold styled format and plain ASCII format seamlessly.
 */
function normalizeStyledLetters(str) {
  return String(str || '').replace(/[\u{1D400}-\u{1D7FF}]/gu, (ch) => {
    const cp = ch.codePointAt(0);
    // Bold sans-serif lowercase a-z: 0x1D5EE..0x1D607
    if (cp >= 0x1d5ee && cp <= 0x1d607) return String.fromCharCode(97 + (cp - 0x1d5ee));
    // Bold sans-serif uppercase A-Z: 0x1D5D4..0x1D5ED
    if (cp >= 0x1d5d4 && cp <= 0x1d5ed) return String.fromCharCode(65 + (cp - 0x1d5d4));
    // Fallback NFKC normalization for other math styles
    return ch.normalize('NFKC');
  });
}

function stripWrappedBrackets(val) {
  return String(val || '').trim().replace(/^\[\s*([\s\S]*?)\s*\]$/, '$1').trim();
}

/**
 * Strictly parse formatted menfess message (supports both Unicode bold `𝗱𝗮𝗿𝗶`/`𝘂𝗻𝘁𝘂𝗸`/`𝗽𝗲𝘀𝗮𝗻` and ASCII).
 * Returns null when message is NOT a menfess format at all.
 */
function parseMenfessFormat(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const norm = normalizeStyledLetters(text);

  const untukMatch = norm.match(/(?:^|\n)\s*(?:untuk|to|kepada)\s*:\s*([^\n]+)/i);
  const pesanMatch = norm.match(/(?:^|\n)\s*(?:pesan|message|isi)\s*:\s*([\s\S]+)/i);
  if (!untukMatch || !pesanMatch) return null;

  const dariMatch = norm.match(/(?:^|\n)\s*(?:dari|from|pengirim)\s*:\s*([^\n]+)/i);

  const rawTarget = stripWrappedBrackets(untukMatch[1]);
  if (!rawTarget || /^(?:@?username|@?username_tujuan)$/i.test(rawTarget)) {
    return { error: 'Ganti [username] dengan username Telegram tujuan asli ya abangku! Contoh: 𝘂𝗻𝘁𝘂𝗸 : @namateman' };
  }

  const targetMatch = rawTarget.match(/@?([a-zA-Z0-9_]{3,32})/);
  if (!targetMatch) {
    return { error: 'Username tujuan tidak valid abangku! Contoh: 𝘂𝗻𝘁𝘂𝗸 : @namateman' };
  }
  const targetUsername = targetMatch[1].replace(/^@+/, '').trim();

  // Strip footer line `— klik tombol di bawah untuk membalas ↴` if user copied the whole template
  let body = pesanMatch[1]
    .replace(/\n\s*[—–-]\s*klik tombol[\s\S]*$/i, '')
    .replace(/\n\s*ketik\s+\/?batal[\s\S]*$/i, '')
    .trim();
  body = stripWrappedBrackets(body);

  if (!body || /^(?:isi pesan|tulis pesanmu di sini\.{0,3})$/i.test(body)) {
    return { error: 'Isi pesannya jangan dikosongin ya abangku! Ganti [isi pesan] dengan pesan kamu.' };
  }
  if (body.length > 1500) {
    body = body.slice(0, 1500);
  }

  let aliasFrom = dariMatch ? stripWrappedBrackets(dariMatch[1]) : 'Anonim';
  if (!aliasFrom || /^(?:username\/anonim\/inisial|anonim\s*\(atau namamu\))$/i.test(aliasFrom)) {
    aliasFrom = 'Anonim';
  }
  aliasFrom = aliasFrom.slice(0, 60);

  return {
    targetUsername,
    aliasFrom,
    message: body
  };
}

async function resolveMenfessRecipient(ctx, rawUsername) {
  const uname = String(rawUsername || '').replace(/^@+/, '').trim().toLowerCase();
  if (!uname) return null;

  // 1) Fast SQLite users lookup
  const uRow = db.prepare('SELECT id, name, push_name FROM users WHERE LOWER(push_name) = ? LIMIT 1').get(uname);
  if (uRow && /^\d+$/.test(String(uRow.id))) {
    return {
      id: String(uRow.id),
      username: String(uRow.push_name || uname).replace(/^@+/, ''),
      name: String(uRow.name || uname)
    };
  }

  // 2) Group members fallback
  const gmRow = db.prepare('SELECT user_id, name, username FROM group_members WHERE LOWER(username) = ? ORDER BY last_seen DESC LIMIT 1').get(uname);
  if (gmRow && /^\d+$/.test(String(gmRow.user_id))) {
    return {
      id: String(gmRow.user_id),
      username: String(gmRow.username || uname).replace(/^@+/, ''),
      name: String(gmRow.name || uname)
    };
  }

  // 3) Live getChat fallback
  try {
    const chat = await ctx.telegram.getChat(`@${uname}`);
    if (chat && chat.id && chat.type === 'private') {
      return {
        id: String(chat.id),
        username: String(chat.username || uname).replace(/^@+/, ''),
        name: [chat.first_name, chat.last_name].filter(Boolean).join(' ').trim() || uname
      };
    }
  } catch (_) {}

  return null;
}

function buildMenfessCard({ aliasFrom, targetUsername, message }) {
  const targetLabel = targetUsername ? `@${String(targetUsername).replace(/^@+/, '')}` : '-';
  return (
    `₊˚ 💌 ‧₊˚ 𝗵𝗮𝗹𝗼, 𝗮𝗱𝗮 𝗺𝗲𝗻𝗳𝗲𝘀𝘀 𝗯𝘂𝗮𝘁 𝗸𝗮𝗺𝘂!\n\n` +
    `𝗱𝗮𝗿𝗶 : ${aliasFrom}\n` +
    `𝘂𝗻𝘁𝘂𝗸 : ${targetLabel}\n` +
    `𝗽𝗲𝘀𝗮𝗻 : ${message}\n\n` +
    `— klik tombol di bawah untuk membalas ↴`
  );
}

async function handleMenfessStart(ctx) {
  if (ctx.chat && (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup')) {
    return ctx.reply('💌 Fitur .menfess khusus di chat pribadi bot aja ya abangku, biar rahasiamu aman!');
  }
  // Activate compose session so non-formatted follow-ups get prompted back with the format
  setMenfessReplyState(String(ctx.from.id), {
    menfessId: 0,
    threadId: 0,
    targetId: COMPOSE_TARGET_SENTINEL,
    targetUsername: '',
    targetName: '',
    aliasLabel: ''
  });
  scheduleRemoteSync();
  return ctx.reply(MENFESS_PROMPT_HTML, { parse_mode: 'HTML' });
}

async function handleFormattedMenfessSubmit(ctx, parsed, senderUser, hooks = {}) {
  if (parsed.error) {
    return ctx.reply(`⚠️ ${parsed.error}\n\n<pre>${MENFESS_COPYABLE_FORMAT}</pre>\n\nKetik /batal untuk membatalkan menfess.`, { parse_mode: 'HTML' });
  }

  const target = await resolveMenfessRecipient(ctx, parsed.targetUsername);
  if (!target) {
    return ctx.reply(
      `❌ Gagal kirim menfess abangku!\n` +
      `Username @${parsed.targetUsername} belum pernah /start bot ini (atau username tidak ditemukan).\n` +
      `Suruh dia buka & /start bot dulu ya supaya pesan bisa terkirim!\n\n` +
      `Ketik /batal untuk membatalkan menfess.`
    );
  }

  if (String(target.id) === String(ctx.from.id)) {
    return ctx.reply('Masa kirim menfess ke diri sendiri abangku 😅 Coba kirim ke @username orang lain ya!\n\nKetik /batal untuk membatalkan menfess.');
  }

  let limitCharged = false;
  if (typeof hooks.checkAndUseLimit === 'function') {
    const lim = hooks.checkAndUseLimit();
    if (lim && !lim.ok) {
      return ctx.reply(lim.message || 'Maaf limit kamu sudah habis abangku.');
    }
    limitCharged = true;
  }
  const refund = () => {
    if (limitCharged && typeof hooks.refundLimit === 'function') {
      limitCharged = false;
      try { hooks.refundLimit(); } catch (_) {}
    }
  };

  const senderId = String(ctx.from.id);
  const senderUsername = String((senderUser && senderUser.push_name) || ctx.from.username || '').replace(/^@+/, '');
  const senderName = String((senderUser && senderUser.name) || [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || 'Pengguna');

  const logEntry = createMenfessLog({
    senderId,
    senderName,
    senderUsername,
    receiverId: target.id,
    receiverName: target.name,
    receiverUsername: target.username,
    aliasFrom: parsed.aliasFrom,
    message: parsed.message,
    isReply: 0,
    parentId: 0
  });

  const cardText = buildMenfessCard({
    aliasFrom: parsed.aliasFrom,
    targetUsername: target.username,
    message: parsed.message
  });

  try {
    await ctx.telegram.sendMessage(
      Number(target.id),
      cardText,
      Markup.inlineKeyboard([[Markup.button.callback('💌 Balas Menfess', `mf_reply:${logEntry.id}`)]])
    );
    clearMenfessReplyState(senderId);
    scheduleRemoteSync();
    return ctx.reply(
      `✅ Yeay! Menfess kamu berhasil terkirim ke @${target.username}!\n` +
      `• 𝗱𝗮𝗿𝗶 : ${parsed.aliasFrom}\n` +
      `• Kalau dia membalas, nanti otomatis masuk ke chat ini ya 💌`
    );
  } catch (err) {
    refund();
    try { db.prepare('DELETE FROM menfess_logs WHERE id = ?').run(logEntry.id); } catch (_) {}
    return ctx.reply(
      `❌ Gagal kirim menfess ke @${target.username} abangku!\n` +
      `Sepertinya dia belum pernah /start bot ini atau sedang memblokir bot.\n\n` +
      `Ketik /batal untuk membatalkan menfess.`
    );
  }
}

async function handleMenfessReplyCallback(ctx, menfessId) {
  try {
    const mf = getMenfessById(menfessId);
    if (!mf) {
      return ctx.answerCbQuery('Menfess tidak ditemukan atau sudah terlalu lama.', { show_alert: true });
    }
    const uid = String(ctx.from.id);
    if (uid !== String(mf.receiver_id) && uid !== String(mf.sender_id)) {
      return ctx.answerCbQuery('Tombol balas ini bukan untuk akun kamu.', { show_alert: true });
    }

    const isOriginalReceiver = uid === String(mf.receiver_id);
    const partnerId = isOriginalReceiver ? mf.sender_id : mf.receiver_id;
    const partnerUsername = isOriginalReceiver ? mf.sender_username : mf.receiver_username;
    const partnerName = isOriginalReceiver ? mf.sender_name : mf.receiver_name;
    // Preserve anonymity cleanly!
    const myAlias = isOriginalReceiver ? `@${mf.receiver_username || 'Penerima'}` : (mf.alias_from || 'Anonim');

    setMenfessReplyState(uid, {
      menfessId: mf.id,
      threadId: mf.thread_id || mf.id,
      targetId: partnerId,
      targetUsername: partnerUsername,
      targetName: partnerName,
      aliasLabel: myAlias
    });
    scheduleRemoteSync();

    await ctx.answerCbQuery('Silakan ketik balasan kamu!');
    return ctx.reply('💬 Ketik pesan balasan menfess kamu sekarang ya abangku!\n(Otomatis langsung terkirim balik. Ketik /batal untuk membatalkan.)');
  } catch (err) {
    console.error('[MENFESS:CB] ERROR:', err.message);
    try { await ctx.answerCbQuery('Terjadi kendala, coba lagi ya.', { show_alert: true }); } catch (_) {}
  }
}

async function handleMenfessPendingReply(ctx, text, senderUser, hooks = {}) {
  if (!ctx.chat || ctx.chat.type !== 'private') return false;
  const uid = String(ctx.from.id);
  const state = getMenfessReplyState(uid);
  if (!state) return false;

  const msgText = String(text || '').trim();
  if (/^[./]batal$/i.test(msgText)) {
    clearMenfessReplyState(uid);
    scheduleRemoteSync();
    await ctx.reply('👌 Oke, sesi menfess sudah dibatalkan.');
    return true;
  }

  // Allow user to switch to another explicit command (e.g. .menu, /start)
  if (/^[./][a-z]/i.test(msgText)) {
    clearMenfessReplyState(uid);
    scheduleRemoteSync();
    return false;
  }

  // COMPOSE mode: strictly require format!
  if (Number(state.menfess_id) === 0 || state.target_id === COMPOSE_TARGET_SENTINEL) {
    const parsed = parseMenfessFormat(msgText);
    if (!parsed) {
      await ctx.reply(MENFESS_WRONG_FORMAT_HTML, { parse_mode: 'HTML' });
      return true;
    }
    await handleFormattedMenfessSubmit(ctx, parsed, senderUser, hooks);
    return true;
  }

  // REPLY mode: send reply with exact menfess card format
  clearMenfessReplyState(uid);

  const senderUsername = String((senderUser && senderUser.push_name) || ctx.from.username || '').replace(/^@+/, '');
  const senderName = String((senderUser && senderUser.name) || [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || 'Pengguna');
  const targetLabel = state.target_username || state.target_name || 'kamu';

  const logEntry = createMenfessLog({
    threadId: state.thread_id || state.menfess_id,
    parentId: state.menfess_id,
    senderId: uid,
    senderName,
    senderUsername,
    receiverId: state.target_id,
    receiverName: state.target_name || '',
    receiverUsername: state.target_username || '',
    aliasFrom: state.alias_label || 'Anonim',
    message: msgText.slice(0, 1500),
    isReply: 1
  });

  const cardText = buildMenfessCard({
    aliasFrom: state.alias_label || 'Anonim',
    targetUsername: targetLabel,
    message: msgText.slice(0, 1500)
  });

  try {
    await ctx.telegram.sendMessage(
      Number(state.target_id),
      cardText,
      Markup.inlineKeyboard([[Markup.button.callback('💌 Balas Menfess', `mf_reply:${logEntry.id}`)]])
    );
    scheduleRemoteSync();
    await ctx.reply('✅ Balasan menfess kamu berhasil terkirim! 💌');
  } catch (err) {
    try { db.prepare('DELETE FROM menfess_logs WHERE id = ?').run(logEntry.id); } catch (_) {}
    await ctx.reply('❌ Gagal mengirim balasan menfess. Penerima mungkin sudah memblokir bot.');
  }
  return true;
}

async function sendMenfessLogReport(ctx, isReplyFlag, heading, emptyMsg) {
  // Hidden owner-only command: silently ignore non-owners
  if (String(ctx?.from?.id || '') !== OWNER_ID) return;

  const logs = listMenfessLogsByType(isReplyFlag, 25);
  if (!logs || logs.length === 0) {
    return ctx.reply(emptyMsg);
  }

  const lines = [`<b>${heading}</b>\n`];
  for (let i = 0; i < logs.length; i++) {
    const row = logs[i];
    const senderLink = formatUserBlueLink(row.sender_id, row.sender_username, row.sender_name);
    const receiverLink = formatUserBlueLink(row.receiver_id, row.receiver_username, row.receiver_name);
    const waktu = row.created_at
      ? new Date(Number(row.created_at)).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false })
      : '-';
    const safeMsg = escapeHtml(String(row.message || '').slice(0, 220));
    const safeAlias = escapeHtml(row.alias_from || 'Anonim');

    lines.push(
      `<b>${i + 1}.</b> (${escapeHtml(waktu)} WIB)\n` +
      `├ Pengirim: ${senderLink} <i>(tampil: ${safeAlias})</i>\n` +
      `├ Penerima: ${receiverLink}\n` +
      `└ Pesan: ${safeMsg}`
    );
  }

  let chunk = '';
  for (const block of lines) {
    if ((chunk + '\n\n' + block).length > 3800) {
      await ctx.reply(chunk, { parse_mode: 'HTML' });
      chunk = block;
    } else {
      chunk = chunk ? `${chunk}\n\n${block}` : block;
    }
  }
  if (chunk) {
    await ctx.reply(chunk, { parse_mode: 'HTML' });
  }
}

async function handleMfSend(ctx) {
  return sendMenfessLogReport(
    ctx,
    0,
    '📨 MENFESS DIKIRIM (TERBARU)',
    '📭 Belum ada menfess terkirim yang tercatat.'
  );
}

async function handleMfBalas(ctx) {
  return sendMenfessLogReport(
    ctx,
    1,
    '💌 BALASAN MENFESS (TERBARU)',
    '📭 Belum ada balasan menfess yang tercatat.'
  );
}

module.exports = {
  MENFESS_COPYABLE_FORMAT,
  MENFESS_TEMPLATE: MENFESS_COPYABLE_FORMAT,
  parseMenfessFormat,
  buildMenfessCard,
  handleMenfessStart,
  handleFormattedMenfessSubmit,
  handleMenfessReplyCallback,
  handleMenfessPendingReply,
  handleMfSend,
  handleMfBalas
};
