const { Markup } = require('telegraf');
const {
  db,
  OWNER_ID,
  getUser,
  formatWib,
  scheduleRemoteSync,
  createMenfessLog,
  getMenfessById,
  listMenfessLogs,
  setMenfessReplyState,
  getMenfessReplyState,
  clearMenfessReplyState
} = require('./db');

const MENFESS_TEMPLATE = `╭━━〔 💌 FORMAT MENFESS 〕━━
Halo abangku! Isi & kirim balik persis format ini ya:

Untuk: @username_tujuan
Dari: Anonim
Pesan: tulis pesanmu di sini...
╰━━━━━━━━━━━━━━━━━━━

✨ Catatan manis:
• "Dari:" bebas diisi Anonim / nama samaran
• Penerima wajib sudah pernah /start bot ini
• Nanti penerima bisa balas lewat tombol Balas di bawah pesannya!`;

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
 * Strictly parse formatted menfess message.
 * Returns null for ordinary messages so regular chat is NEVER forwarded as menfess.
 */
function parseMenfessFormat(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // Must explicitly contain BOTH "Untuk:" (or "To:") and "Pesan:" (or "Message:")
  const untukMatch = text.match(/(?:^|\n)\s*(?:untuk|to|kepada)\s*:\s*([^\n]+)/i);
  const pesanMatch = text.match(/(?:^|\n)\s*(?:pesan|message|isi)\s*:\s*([\s\S]+)/i);
  if (!untukMatch || !pesanMatch) return null;

  const dariMatch = text.match(/(?:^|\n)\s*(?:dari|from|pengirim)\s*:\s*([^\n]+)/i);

  const rawTarget = untukMatch[1].trim();
  // Reject unmodified template placeholder
  if (/^@?username_tujuan$/i.test(rawTarget)) {
    return { error: 'Ganti @username_tujuan dengan username Telegram asli yang mau dikirimi ya abangku!' };
  }

  const targetMatch = rawTarget.match(/@?([a-zA-Z0-9_]{3,32})/);
  if (!targetMatch) {
    return { error: 'Username tujuan tidak valid abangku! Contoh: Untuk: @namateman' };
  }
  const targetUsername = targetMatch[1].replace(/^@+/, '').trim();

  // Strip trailing box-drawing footer if user copy-pasted the full template including border
  let body = pesanMatch[1]
    .replace(/\n\s*[╰└][━─═\-_]+[\s\S]*$/m, '')
    .replace(/\n\s*✨\s*Catatan[\s\S]*$/i, '')
    .trim();

  if (!body || /^tulis pesanmu di sini\.{0,3}$/i.test(body)) {
    return { error: 'Isi pesannya jangan dikosongin ya abangku! Ganti "tulis pesanmu di sini..." dengan pesan kamu.' };
  }
  if (body.length > 1500) {
    body = body.slice(0, 1500);
  }

  let aliasFrom = dariMatch ? dariMatch[1].trim() : 'Anonim';
  if (!aliasFrom || /^anonim\s*\(atau namamu\)$/i.test(aliasFrom)) {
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

  // 1) Fast SQLite users lookup (must have started/used the bot)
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

  // 3) Live Telegram getChat lookup (will still fail sendMessage with 403/400 if user never started bot)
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

function buildMenfessCard({ aliasFrom, message, isReply = false }) {
  const title = isReply ? '💌 BALASAN MENFESS' : '💌 ADA MENFESS NIH!';
  const intro = isReply
    ? 'Ada balasan lucu masuk buat kamu:'
    : 'Seseorang ngirim pesan rahasia buat kamu:';

  return `╭━━〔 ${title} 〕━━
${intro}

• Dari   : ${aliasFrom}
• Pesan  :
${message}
╰━━━━━━━━━━━━━━━━━━━

Klik tombol di bawah kalau mau balas balik ya ✨`;
}

async function handleMenfessStart(ctx) {
  if (ctx.chat && (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup')) {
    return ctx.reply('💌 Fitur .menfess khusus di chat pribadi bot aja ya abangku, biar rahasiamu aman!');
  }
  return ctx.reply(MENFESS_TEMPLATE);
}

async function handleFormattedMenfessSubmit(ctx, parsed, senderUser, hooks = {}) {
  if (parsed.error) {
    return ctx.reply(`⚠️ ${parsed.error}`);
  }

  const target = await resolveMenfessRecipient(ctx, parsed.targetUsername);
  if (!target) {
    return ctx.reply(
      `❌ Gagal kirim menfess abangku!\n` +
      `Username @${parsed.targetUsername} belum pernah /start bot ini (atau username tidak ditemukan).\n` +
      `Suruh dia buka & /start bot dulu ya supaya pesan bisa terkirim!`
    );
  }

  if (String(target.id) === String(ctx.from.id)) {
    return ctx.reply('Masa kirim menfess ke diri sendiri abangku 😅 Coba kirim ke @username orang lain ya!');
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
    message: parsed.message,
    isReply: false
  });

  try {
    await ctx.telegram.sendMessage(
      Number(target.id),
      cardText,
      Markup.inlineKeyboard([[Markup.button.callback('💌 Balas Menfess', `mf_reply:${logEntry.id}`)]])
    );
    scheduleRemoteSync();
    return ctx.reply(
      `✅ Yeay! Menfess kamu berhasil terkirim ke @${target.username}!\n` +
      `• Dari : ${parsed.aliasFrom}\n` +
      `• Kalau dia membalas, nanti otomatis masuk ke chat ini ya 💌`
    );
  } catch (err) {
    refund();
    try { db.prepare('DELETE FROM menfess_logs WHERE id = ?').run(logEntry.id); } catch (_) {}
    return ctx.reply(
      `❌ Gagal kirim menfess ke @${target.username} abangku!\n` +
      `Sepertinya dia belum pernah /start bot ini atau sedang memblokir bot.`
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

    await ctx.answerCbQuery('Silakan ketik balasan kamu!');
    return ctx.reply('💬 Ketik pesan balasan menfess kamu sekarang ya abangku!\n(Otomatis langsung terkirim balik. Ketik .batal kalau nggak jadi.)');
  } catch (err) {
    console.error('[MENFESS:CB] ERROR:', err.message);
    try { await ctx.answerCbQuery('Terjadi kendala, coba lagi ya.', { show_alert: true }); } catch (_) {}
  }
}

async function handleMenfessPendingReply(ctx, text, senderUser) {
  if (!ctx.chat || ctx.chat.type !== 'private') return false;
  const uid = String(ctx.from.id);
  const state = getMenfessReplyState(uid);
  if (!state) return false;

  const msgText = String(text || '').trim();
  if (/^[./]batal$/i.test(msgText)) {
    clearMenfessReplyState(uid);
    await ctx.reply('👌 Oke, balas menfess dibatalkan.');
    return true;
  }

  // Allow user to abort reply state if they start another explicit command
  if (/^[./][a-z]/i.test(msgText)) {
    clearMenfessReplyState(uid);
    return false;
  }

  clearMenfessReplyState(uid);

  const senderUsername = String((senderUser && senderUser.push_name) || ctx.from.username || '').replace(/^@+/, '');
  const senderName = String((senderUser && senderUser.name) || [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || 'Pengguna');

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
    message: msgText.slice(0, 1500),
    isReply: true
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

async function handleAktivitasMf(ctx) {
  // Hidden owner-only command: silently ignore non-owners
  if (String(ctx?.from?.id || '') !== OWNER_ID) return;

  const logs = listMenfessLogs(25);
  if (!logs || logs.length === 0) {
    return ctx.reply('📭 Belum ada aktivitas menfess tercatat.');
  }

  const lines = ['<b>🕵️ AKTIVITAS MENFESS (TERBARU)</b>\n'];
  for (let i = 0; i < logs.length; i++) {
    const row = logs[i];
    const senderLink = formatUserBlueLink(row.sender_id, row.sender_username, row.sender_name);
    const receiverLink = formatUserBlueLink(row.receiver_id, row.receiver_username, row.receiver_name);
    const tag = row.is_reply ? 'Balasan' : 'Menfess';
    const waktu = row.created_at
      ? new Date(Number(row.created_at)).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false })
      : '-';
    const safeMsg = escapeHtml(String(row.message || '').slice(0, 220));
    const safeAlias = escapeHtml(row.alias_from || 'Anonim');

    lines.push(
      `<b>${i + 1}. [${tag}]</b> (${escapeHtml(waktu)} WIB)\n` +
      `├ Pengirim: ${senderLink} <i>(tampil: ${safeAlias})</i>\n` +
      `├ Penerima: ${receiverLink}\n` +
      `└ Pesan: ${safeMsg}`
    );
  }

  // Split safely under Telegram 4096-char limit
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

module.exports = {
  MENFESS_TEMPLATE,
  parseMenfessFormat,
  handleMenfessStart,
  handleFormattedMenfessSubmit,
  handleMenfessReplyCallback,
  handleMenfessPendingReply,
  handleAktivitasMf
};
