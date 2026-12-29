const { Markup } = require('telegraf');
const {
  db,
  IS_VERCEL,
  formatWib,
  scheduleRemoteSync,
  flushDbToRemote,
  isRemoteStoreConfigured,
  getQuizDraft,
  saveQuizDraft,
  deleteQuizDraft,
  createQuizRecord,
  getQuizById,
  getQuizByPollId,
  getActiveQuizForChat,
  getExpiredActiveQuizzes,
  markQuizExpiredAtomically,
  recordQuizAnswerAndTryWinAtomically
} = require('./db');

const LETTERS = ['A', 'B', 'C', 'D'];
const QUIZ_DURATION_MS = 30 * 1000;
const quizTimers = new Map();

const OPTIONS_FORMAT_GUIDE =
  `Format pilihan jawaban (maksimal 4, kirim sekaligus dalam 1 pesan):\n\n` +
  `A. Jakarta\n` +
  `B. Bandung\n` +
  `C. Surabaya\n` +
  `D. Medan`;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeQuizErr(err, token) {
  let msg = String(err?.message || 'unknown');
  if (token) msg = msg.split(token).join('[hidden]');
  msg = msg.replace(/https?:\/\/api\.telegram\.org\S*/gi, '[telegram]');
  return msg.slice(0, 140);
}

function formatTimerComma(ms) {
  const sec = Math.max(0.1, Number(ms || 0) / 1000);
  return `${sec.toFixed(1).replace('.', ',')} detik`;
}

function parseQuizOptions(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, reason: 'empty' };

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return { ok: false, reason: 'too_few' };
  if (lines.length > 4) return { ok: false, reason: 'too_many' };

  const items = [];
  const seenLetters = new Set();

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([a-dA-D])\s*[.):]\s*(.+)$/);
    if (!m) return { ok: false, reason: 'bad_format' };
    const letter = m[1].toUpperCase();
    const val = m[2].trim();
    if (!val) return { ok: false, reason: 'empty_option' };
    if (seenLetters.has(letter)) return { ok: false, reason: 'duplicate' };
    if (letter !== LETTERS[i]) return { ok: false, reason: 'order' };
    seenLetters.add(letter);
    items.push(val.slice(0, 100));
  }

  return { ok: true, options: items };
}

function buildQuizPostText(question) {
  return String(question || '').trim();
}

function buildQuizPreviewText(draft) {
  const ansLetter = LETTERS[Number(draft.correct_index)] || '?';
  const ansVal = draft.options[Number(draft.correct_index)] || '';
  const targetDisplay = draft.target_username ? `@${draft.target_username}` : (draft.target_title || draft.target_chat_id);
  const modeNote = draft.target_type === 'channel'
    ? ' (channel: tombol cepat-cepatan)'
    : ' (grup: polling quiz Telegram)';
  return (
    `📝 PREVIEW QUIZ (hanya kamu yang lihat)\n` +
    `Tujuan: ${targetDisplay}${modeNote}\n` +
    `Jawaban benar: ${ansLetter}. ${ansVal} ✅\n\n` +
    `${draft.question}\n\n` +
    `ketik /postquiz kalo udah benar\n` +
    `ketik /batal buat batalin quiz`
  );
}

function buildPlayKeyboard(quizId, options) {
  const rows = [];
  for (let i = 0; i < options.length; i++) {
    const label = `${LETTERS[i]}. ${options[i]}`.slice(0, 60);
    rows.push([Markup.button.callback(label, `quiz_ans:${quizId}:${i}`)]);
  }
  return Markup.inlineKeyboard(rows);
}

function buildPreviewKeyboard(options, correctIndex) {
  const rows = [];
  for (let i = 0; i < options.length; i++) {
    const mark = i === Number(correctIndex) ? ' ✅' : '';
    const label = `${LETTERS[i]}. ${options[i]}${mark}`.slice(0, 60);
    rows.push([Markup.button.callback(label, 'quiz_preview_noop')]);
  }
  return Markup.inlineKeyboard(rows);
}

function buildPickAnswerKeyboard(optionsCount) {
  const btns = [];
  for (let i = 0; i < optionsCount; i++) {
    btns.push(Markup.button.callback(LETTERS[i], `quiz_pick:${i}`));
  }
  return Markup.inlineKeyboard([btns]);
}

function buildClosedKeyboard(quizId, options, correctIndex) {
  const rows = [];
  const opts = Array.isArray(options) ? options : [];
  for (let i = 0; i < opts.length; i++) {
    const mark = i === Number(correctIndex) ? ' ✅' : '';
    const label = `${LETTERS[i]}. ${opts[i]}${mark}`.slice(0, 60);
    rows.push([Markup.button.callback(label, `quiz_ans:${quizId}:${i}`)]);
  }
  return Markup.inlineKeyboard(rows);
}

// Closes the quiz poll or marks the inline buttons closed WITHOUT deleting the question or options!
async function closeQuizWithoutDeleting(telegram, quiz) {
  if (!quiz || !quiz.chat_id || !quiz.message_id) return;
  if (quiz.poll_id) {
    try {
      await telegram.stopPoll(quiz.chat_id, Number(quiz.message_id));
    } catch (_) {}
    return;
  }
  try {
    const closedMarkup = Array.isArray(quiz.options) && quiz.options.length > 0
      ? buildClosedKeyboard(quiz.id, quiz.options, quiz.correct_index).reply_markup
      : undefined;
    if (closedMarkup) {
      await telegram.editMessageReplyMarkup(quiz.chat_id, Number(quiz.message_id), undefined, closedMarkup);
    }
  } catch (_) {}
}

function buildWinnerAnnouncementHtml(quiz) {
  const rawName = String(quiz.winner_name || 'Pemenang').trim();
  const uname = String(quiz.winner_username || '').replace(/^@+/, '').trim();
  const timerStr = formatTimerComma(quiz.winner_ms);
  const nameLine = uname
    ? escapeHtml(rawName)
    : `<a href="tg://user?id=${quiz.winner_id}">${escapeHtml(rawName)}</a>`;
  const usernameLine = uname ? `@${escapeHtml(uname)}` : '-';

  return (
    `🎉 YEY SELAMAT MENANG QUIZ\n\n` +
    `Nama: ${nameLine}\n` +
    `Username: ${usernameLine}\n` +
    `Timer jawab: ${timerStr}\n\n` +
    `Silahkan kirim link damin di komen`
  );
}

async function sendReplyToQuizPost(telegram, quiz, { text, html }) {
  const destChatId = quiz.chat_id;
  const replyMsgId = Number(quiz.message_id) > 0 ? Number(quiz.message_id) : undefined;
  const content = html || text;
  const plainText = text || String(html || '').replace(/<[^>]+>/g, '');

  const attempts = [];
  if (replyMsgId) {
    attempts.push({
      body: content,
      opts: {
        parse_mode: html ? 'HTML' : undefined,
        reply_parameters: { message_id: replyMsgId, allow_sending_without_reply: true }
      }
    });
  }
  attempts.push({
    body: content,
    opts: {
      parse_mode: html ? 'HTML' : undefined
    }
  });
  if (html && plainText && plainText !== content) {
    attempts.push({
      body: plainText,
      opts: replyMsgId
        ? { reply_parameters: { message_id: replyMsgId, allow_sending_without_reply: true } }
        : {}
    });
    attempts.push({
      body: plainText,
      opts: {}
    });
  }

  let lastErr = null;
  for (const attempt of attempts) {
    try {
      await telegram.sendMessage(destChatId, attempt.body, attempt.opts);
      return true;
    } catch (err) {
      lastErr = err;
    }
  }
  console.error(
    `[${formatWib()}] Quiz sendReplyToQuizPost failed (chat=${destChatId}, msg=${replyMsgId || 0}):`,
    sanitizeQuizErr(lastErr, telegram?.token)
  );
  return false;
}

// Text-only winner announcement (NO profile photo; avatars appear natively inside Telegram poll choices!)
async function announceQuizWinner(telegram, quiz) {
  const html = buildWinnerAnnouncementHtml(quiz);
  const postedToTarget = await sendReplyToQuizPost(telegram, quiz, { html });

  try {
    const uname = String(quiz.winner_username || '').replace(/^@+/, '').trim();
    const timerStr = formatTimerComma(quiz.winner_ms);
    const creatorNameDisplay = uname
      ? escapeHtml(quiz.winner_name || 'Pemenang')
      : `<a href="tg://user?id=${quiz.winner_id}">${escapeHtml(quiz.winner_name || 'Pemenang')}</a>`;
    const targetDisp = quiz.chat_username ? `@${quiz.chat_username}` : (quiz.chat_title || quiz.chat_id);
    const statusNote = postedToTarget
      ? ''
      : '\n\n⚠️ Gagal mengirim pengumuman ke channel/grup. Pastikan bot masih admin dengan izin kirim pesan.';

    await telegram.sendMessage(
      Number(quiz.creator_id),
      `🏆 Quiz kamu di ${escapeHtml(targetDisp)} sudah ada pemenangnya!\n\n` +
      `Nama: ${creatorNameDisplay}\n` +
      `Username: ${uname ? `@${escapeHtml(uname)}` : '-'}\n` +
      `Timer jawab: ${timerStr}${statusNote}`,
      { parse_mode: 'HTML' }
    );
  } catch (_) {}
}

async function finalizeExpiredQuiz(telegram, quiz) {
  if (!quiz) return false;
  const expiredRow = markQuizExpiredAtomically(quiz.id);
  if (!expiredRow) return false;

  const t = quizTimers.get(String(quiz.id));
  if (t) {
    clearTimeout(t);
    quizTimers.delete(String(quiz.id));
  }

  await closeQuizWithoutDeleting(telegram, expiredRow);

  const ansLetter = LETTERS[Number(expiredRow.correct_index)] || '?';
  const ansText = expiredRow.options[Number(expiredRow.correct_index)] || '';
  const msg =
    `⏰ WAKTU HABIS!\n\n` +
    `Tidak ada yang menjawab benar.\n` +
    `Jawaban yang benar: ${ansLetter}. ${ansText}`;

  await sendReplyToQuizPost(telegram, expiredRow, { text: msg });

  try {
    const targetDisp = expiredRow.chat_username ? `@${expiredRow.chat_username}` : (expiredRow.chat_title || expiredRow.chat_id);
    await telegram.sendMessage(
      Number(expiredRow.creator_id),
      `⏰ Waktu quiz kamu di ${targetDisp} sudah habis dan tidak ada pemenang.\n` +
      `Jawaban benar: ${ansLetter}. ${ansText}`
    );
  } catch (_) {}

  if (isRemoteStoreConfigured()) {
    flushDbToRemote().catch(() => {});
  } else {
    scheduleRemoteSync();
  }
  return true;
}

async function checkAndFinalizeExpiredQuizzes(botOrTelegram) {
  const telegram = botOrTelegram && botOrTelegram.telegram ? botOrTelegram.telegram : botOrTelegram;
  if (!telegram) return;
  try {
    const expired = getExpiredActiveQuizzes(Date.now());
    for (const q of expired) {
      await finalizeExpiredQuiz(telegram, q).catch((err) => {
        console.error(`[${formatWib()}] Quiz expire error #${q.id}:`, sanitizeQuizErr(err));
      });
    }
  } catch (_) {}
}

function scheduleQuizTimeout(bot, quiz) {
  if (!quiz || quiz.status !== 'active' || IS_VERCEL) return;
  const key = String(quiz.id);
  if (quizTimers.has(key)) clearTimeout(quizTimers.get(key));
  const delay = Math.max(200, Number(quiz.expires_at) - Date.now() + 250);
  const timer = setTimeout(() => {
    quizTimers.delete(key);
    const latest = getQuizById(quiz.id);
    if (latest && latest.status === 'active') {
      finalizeExpiredQuiz(bot.telegram, latest).catch(() => {});
    }
  }, Math.min(delay, 60000));
  if (timer.unref) timer.unref();
  quizTimers.set(key, timer);
}

function captureQuizDiscussionForward(message) {
  try {
    if (!message || !message.is_automatic_forward) return;
    const origChatId = message.forward_from_chat && message.forward_from_chat.id;
    const origMsgId = message.forward_from_message_id;
    if (!origChatId || !origMsgId) return;
    const discChatId = message.chat && message.chat.id;
    const discMsgId = message.message_id;
    if (!discChatId || !discMsgId) return;

    const info = db.prepare(
      'UPDATE quizzes SET discussion_chat_id = ?, discussion_msg_id = ? WHERE chat_id = ? AND message_id = ?'
    ).run(String(discChatId), Number(discMsgId), String(origChatId), Number(origMsgId));
    if (info.changes > 0) {
      scheduleRemoteSync();
    }
  } catch (_) {}
}

async function handleQuizCommand(ctx, botUsername = 'spideriz_bot') {
  try {
    const isGroup = ctx.chat && (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup');
    if (isGroup) {
      const cleanUname = String(botUsername || 'spideriz_bot').replace(/^@+/, '');
      return ctx.reply(
        'Buat quiz di chat pribadi bot ya abangku, supaya jawaban benarnya tidak ketahuan member.',
        Markup.inlineKeyboard([[Markup.button.url('💬 Buka Chat Bot', `https://t.me/${cleanUname}?start=quiz`)]])
      );
    }

    saveQuizDraft(ctx.from.id, {
      step: 'question',
      question: '',
      options: [],
      correct_index: -1,
      target_chat_id: '',
      target_username: '',
      target_title: '',
      target_type: ''
    });
    scheduleRemoteSync();
    return ctx.reply('silahkan kirim pertanyaan');
  } catch (err) {
    console.error(`[${formatWib()}] .quiz start error:`, sanitizeQuizErr(err, ctx?.telegram?.token));
    return ctx.reply('⚠️ Gagal memulai pembuatan quiz. Coba lagi sebentar ya abangku.');
  }
}

async function handleQuizCancelCommand(ctx) {
  if (!ctx.chat || ctx.chat.type !== 'private') return false;
  const draft = getQuizDraft(ctx.from.id, true);
  if (!draft) return false;
  if (draft.expired) {
    scheduleRemoteSync();
    await ctx.reply('Waktu pembuatan quiz sudah kedaluwarsa (lebih dari 5 menit). Mulai lagi dari .quiz ya abangku.');
    return true;
  }
  deleteQuizDraft(ctx.from.id);
  scheduleRemoteSync();
  await ctx.reply('quiz dibatalkan');
  return true;
}

async function handleQuizPostCommand(ctx, bot) {
  if (!ctx.chat || ctx.chat.type !== 'private') return false;
  const draft = getQuizDraft(ctx.from.id, true);
  if (!draft) {
    await ctx.reply('Tidak ada draft quiz aktif abangku. Mulai dulu dari .quiz ya.');
    return true;
  }

  if (draft.expired) {
    scheduleRemoteSync();
    await ctx.reply('Waktu pembuatan quiz sudah kedaluwarsa (lebih dari 5 menit). Mulai lagi dari .quiz ya abangku.');
    return true;
  }

  if (draft.step !== 'confirm' || !draft.target_chat_id || !draft.question || draft.options.length < 2 || draft.correct_index < 0) {
    await ctx.reply('Data quiz belum lengkap abangku. Lanjutkan langkah yang diminta atau ketik /batal buat batalin.');
    return true;
  }

  await checkAndFinalizeExpiredQuizzes(ctx.telegram);

  const existingActive = getActiveQuizForChat(draft.target_chat_id);
  if (existingActive) {
    const destLabel = draft.target_username ? `@${draft.target_username}` : (draft.target_title || draft.target_chat_id);
    await ctx.reply(`Masih ada quiz yang sedang berjalan di ${destLabel} abangku. Tunggu selesai dulu baru posting quiz baru ya.`);
    return true;
  }

  const check = await validateQuizTarget(ctx, draft.target_username || draft.target_chat_id);
  if (!check.ok) {
    await ctx.reply(check.message);
    return true;
  }

  try {
    const postedAt = Date.now();
    const expiresAt = postedAt + QUIZ_DURATION_MS;
    const creatorName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || ctx.from.username || 'Admin';
    const creatorUsername = String(ctx.from.username || '').replace(/^@+/, '');
    const isChannel = check.chat.type === 'channel';

    const quiz = createQuizRecord({
      creator_id: ctx.from.id,
      creator_name: creatorName,
      creator_username: creatorUsername,
      chat_id: check.chat.id,
      chat_username: check.chat.username || draft.target_username || '',
      chat_title: check.chat.title || draft.target_title || '',
      chat_type: check.chat.type || draft.target_type || 'supergroup',
      discussion_chat_id: check.chat.linked_chat_id ? String(check.chat.linked_chat_id) : '',
      message_id: 0,
      discussion_msg_id: 0,
      poll_id: '',
      question: draft.question,
      options: draft.options,
      correct_index: draft.correct_index,
      posted_at: postedAt,
      expires_at: expiresAt
    });

    let sentMsg = null;
    let pollId = '';
    let usedPoll = false;

    // Groups/supergroups use NATIVE Telegram non-anonymous Quiz Poll so voters' profile pics appear beside answers!
    if (!isChannel) {
      try {
        sentMsg = await ctx.telegram.sendPoll(
          check.chat.id,
          String(draft.question).slice(0, 300),
          draft.options.map((o) => String(o).slice(0, 100)),
          {
            type: 'quiz',
            correct_option_id: Number(draft.correct_index),
            is_anonymous: false,
            open_period: 30
          }
        );
        pollId = sentMsg && sentMsg.poll ? String(sentMsg.poll.id) : '';
        usedPoll = Boolean(pollId);
      } catch (pollErr) {
        console.warn(`[${formatWib()}] Quiz sendPoll fallback to buttons:`, sanitizeQuizErr(pollErr, ctx?.telegram?.token));
      }
    }

    // Channels (Telegram forbids non-anonymous polls in channels) or sendPoll fallback use inline buttons
    if (!sentMsg) {
      sentMsg = await ctx.telegram.sendMessage(
        check.chat.id,
        buildQuizPostText(draft.question),
        buildPlayKeyboard(quiz.id, draft.options)
      );
    }

    const actualPostedAt = Date.now();
    const actualExpiresAt = actualPostedAt + QUIZ_DURATION_MS;
    db.prepare('UPDATE quizzes SET message_id = ?, poll_id = ?, posted_at = ?, expires_at = ? WHERE id = ?').run(
      Number(sentMsg.message_id),
      pollId,
      actualPostedAt,
      actualExpiresAt,
      quiz.id
    );

    deleteQuizDraft(ctx.from.id);
    const savedQuiz = getQuizById(quiz.id);
    if (bot) scheduleQuizTimeout(bot, savedQuiz);

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }

    const destLabel = savedQuiz.chat_username ? `@${savedQuiz.chat_username}` : (savedQuiz.chat_title || savedQuiz.chat_id);
    const extraNote = isChannel
      ? '\n(Catatan: di channel Telegram melarang polling non-anonim, jadi otomatis memakai tombol agar pemenang tercepat tetap terdeteksi.)'
      : (usedPoll ? '\n(Polling quiz aktif — foto profil penjawab langsung tampil di pilihan jawaban!)' : '');
    await ctx.reply(`✅ Quiz berhasil diposting ke ${destLabel}! Waktu menjawab 30 detik dimulai sekarang.${extraNote}`);
    return true;
  } catch (err) {
    console.error(`[${formatWib()}] Quiz post error:`, sanitizeQuizErr(err, ctx?.telegram?.token));
    await ctx.reply('Gagal memposting quiz ke tujuan abangku. Pastikan bot adalah admin dengan izin kirim pesan.');
    return true;
  }
}

async function validateQuizTarget(ctx, rawInput) {
  let clean = String(rawInput || '').trim();
  clean = clean
    .replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '')
    .split(/[/?#]/)[0]
    .trim();

  if (!clean) {
    return { ok: false, message: 'Channel/grupnya ga ketemu abangku, cek lagi usernamenya' };
  }

  const chatLookup = /^-?\d+$/.test(clean) ? Number(clean) : `@${clean.replace(/^@+/, '')}`;
  let chat;
  try {
    chat = await ctx.telegram.getChat(chatLookup);
  } catch (_) {
    return { ok: false, message: 'Channel/grupnya ga ketemu abangku, cek lagi usernamenya' };
  }

  if (!chat || !['channel', 'group', 'supergroup'].includes(chat.type)) {
    return { ok: false, message: 'Channel/grupnya ga ketemu abangku, cek lagi usernamenya' };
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
      return { ok: false, message: 'Jadikan bot admin dulu di channel/grup itu abangku' };
    }
  } catch (_) {
    return { ok: false, message: 'Jadikan bot admin dulu di channel/grup itu abangku' };
  }

  try {
    const userMember = await ctx.telegram.getChatMember(chat.id, ctx.from.id);
    if (!userMember || !['administrator', 'creator'].includes(userMember.status)) {
      return { ok: false, message: 'Kamu bukan admin di channel/grup itu abangku' };
    }
  } catch (_) {
    return { ok: false, message: 'Kamu bukan admin di channel/grup itu abangku' };
  }

  return { ok: true, chat };
}

async function sendQuizPreview(ctx, draft) {
  await ctx.reply(
    buildQuizPreviewText(draft),
    buildPreviewKeyboard(draft.options, draft.correct_index)
  );
}

async function handleQuizDraftAnswerCallback(ctx, choiceIdx) {
  try {
    const draft = getQuizDraft(ctx.from.id, true);
    if (!draft) {
      return ctx.answerCbQuery('Sesi pembuatan quiz tidak aktif. Mulai lagi dari .quiz', { show_alert: true });
    }
    if (draft.expired) {
      scheduleRemoteSync();
      await ctx.answerCbQuery('Pembuatan quiz kedaluwarsa (>5 menit).', { show_alert: true });
      return ctx.reply('Waktu pembuatan quiz sudah kedaluwarsa (lebih dari 5 menit). Mulai lagi dari .quiz ya abangku.');
    }
    if (draft.step !== 'answer') {
      return ctx.answerCbQuery('Langkah ini sudah lewat abangku.');
    }
    const idx = Number(choiceIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= draft.options.length) {
      return ctx.answerCbQuery('Pilihan tidak valid.', { show_alert: true });
    }

    saveQuizDraft(ctx.from.id, { correct_index: idx, step: 'target' });
    scheduleRemoteSync();
    await ctx.answerCbQuery(`Jawaban benar: ${LETTERS[idx]}`);
    return ctx.reply('ketik username channel/grup untuk memulai quiz');
  } catch (err) {
    console.error(`[${formatWib()}] quiz_pick error:`, sanitizeQuizErr(err, ctx?.telegram?.token));
    try { await ctx.answerCbQuery('Terjadi gangguan, coba lagi ya.', { show_alert: true }); } catch (_) {}
  }
}

async function handleQuizDraftInput(ctx, text) {
  if (!ctx.chat || ctx.chat.type !== 'private') return false;
  const draft = getQuizDraft(ctx.from.id, true);
  if (!draft) return false;

  const trimmed = String(text || '').trim();
  if (draft.expired) {
    scheduleRemoteSync();
    await ctx.reply('Waktu pembuatan quiz sudah kedaluwarsa (lebih dari 5 menit). Mulai lagi dari .quiz ya abangku.');
    return true;
  }

  if (/^[./]batal$/i.test(trimmed)) {
    deleteQuizDraft(ctx.from.id);
    scheduleRemoteSync();
    await ctx.reply('quiz dibatalkan');
    return true;
  }

  if (draft.step === 'question') {
    if (!trimmed) {
      await ctx.reply('silahkan kirim pertanyaan');
      return true;
    }
    saveQuizDraft(ctx.from.id, { question: trimmed.slice(0, 300), step: 'options' });
    scheduleRemoteSync();
    await ctx.reply(`silahkan kirim pilihan jawaban\n\n${OPTIONS_FORMAT_GUIDE}`);
    return true;
  }

  if (draft.step === 'options') {
    const parsed = parseQuizOptions(trimmed);
    if (!parsed.ok) {
      await ctx.reply(`Format pilihan jawaban belum benar abangku (minimal 2, maksimal 4 pilihan, berurutan A-D dalam 1 pesan).\n\n${OPTIONS_FORMAT_GUIDE}`);
      return true;
    }
    saveQuizDraft(ctx.from.id, { options: parsed.options, correct_index: -1, step: 'answer' });
    scheduleRemoteSync();
    await ctx.reply('jawaban yang benar yang mana', buildPickAnswerKeyboard(parsed.options.length));
    return true;
  }

  if (draft.step === 'answer') {
    const m = trimmed.match(/^([a-dA-D])[.):]?$/);
    if (!m) {
      await ctx.reply(
        `Jawab dengan huruf pilihan yang tersedia (${LETTERS.slice(0, draft.options.length).join(', ')}) atau klik tombol di bawah ya abangku.`,
        buildPickAnswerKeyboard(draft.options.length)
      );
      return true;
    }
    const idx = LETTERS.indexOf(m[1].toUpperCase());
    if (idx < 0 || idx >= draft.options.length) {
      await ctx.reply(
        `Pilihan ${m[1].toUpperCase()} tidak ada abangku! Pilih antara ${LETTERS.slice(0, draft.options.length).join(', ')}.`,
        buildPickAnswerKeyboard(draft.options.length)
      );
      return true;
    }
    saveQuizDraft(ctx.from.id, { correct_index: idx, step: 'target' });
    scheduleRemoteSync();
    await ctx.reply('ketik username channel/grup untuk memulai quiz');
    return true;
  }

  if (draft.step === 'target') {
    const check = await validateQuizTarget(ctx, trimmed);
    if (!check.ok) {
      await ctx.reply(`${check.message}\n\nKirim username lain atau ketik /batal.`);
      return true;
    }
    const updated = saveQuizDraft(ctx.from.id, {
      step: 'confirm',
      target_chat_id: String(check.chat.id),
      target_username: String(check.chat.username || '').replace(/^@+/, ''),
      target_title: String(check.chat.title || ''),
      target_type: String(check.chat.type || 'supergroup')
    });
    scheduleRemoteSync();
    await sendQuizPreview(ctx, updated);
    return true;
  }

  if (draft.step === 'confirm') {
    await ctx.reply('ketik /postquiz kalo udah benar\nketik /batal buat batalin quiz');
    return true;
  }

  return false;
}

// Native Telegram Quiz Poll answer handler (shows voters' mini profile photos inside the poll choices!)
async function handleQuizPollAnswer(ctx) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const pa = ctx.pollAnswer || (ctx.update && ctx.update.poll_answer);
    if (!pa || !pa.poll_id || !pa.user) return;
    if (!Array.isArray(pa.option_ids) || pa.option_ids.length === 0) return;

    const quiz = getQuizByPollId(pa.poll_id);
    if (!quiz) return;

    const now = Date.now();
    const userName = [pa.user.first_name, pa.user.last_name].filter(Boolean).join(' ').trim() || pa.user.username || 'Peserta';
    const username = String(pa.user.username || '').replace(/^@+/, '');
    const choiceIdx = Number(pa.option_ids[0]);

    const res = recordQuizAnswerAndTryWinAtomically({
      quizId: quiz.id,
      userId: pa.user.id,
      userName,
      username,
      choiceIndex: choiceIdx,
      now
    });

    if (res.outcome === 'expired_now') {
      await finalizeExpiredQuiz(ctx.telegram, res.quiz).catch(() => {});
      return;
    }
    if (res.outcome === 'wrong') {
      scheduleRemoteSync();
      return;
    }
    if (res.outcome === 'winner') {
      const t = quizTimers.get(String(res.quiz.id));
      if (t) {
        clearTimeout(t);
        quizTimers.delete(String(res.quiz.id));
      }
      // Keep the poll question & voter profile avatars visible (close polling without deleting!)
      await closeQuizWithoutDeleting(ctx.telegram, res.quiz);
      await announceQuizWinner(ctx.telegram, res.quiz);
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
    }
  } catch (err) {
    console.error(`[${formatWib()}] quiz poll_answer error:`, sanitizeQuizErr(err, token));
  }
}

async function handleQuizPlayCallback(ctx, quizId, choiceIdx) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const now = Date.now();
    const userName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || ctx.from.username || 'Peserta';
    const username = String(ctx.from.username || '').replace(/^@+/, '');

    const res = recordQuizAnswerAndTryWinAtomically({
      quizId: Number(quizId),
      userId: ctx.from.id,
      userName,
      username,
      choiceIndex: Number(choiceIdx),
      now
    });

    if (res.outcome === 'not_found') {
      return ctx.answerCbQuery('Quiz ini udah selesai abangku', { show_alert: true });
    }
    if (res.outcome === 'creator') {
      return ctx.answerCbQuery('Ini quiz buatanmu sendiri abangku, ga bisa ikut jawab', { show_alert: true });
    }
    if (res.outcome === 'late') {
      return ctx.answerCbQuery('Telat abangku, udah dijawab duluan', { show_alert: true });
    }
    if (res.outcome === 'ended') {
      return ctx.answerCbQuery('Quiz ini udah selesai abangku', { show_alert: true });
    }
    if (res.outcome === 'expired_now') {
      await ctx.answerCbQuery('Quiz ini udah selesai abangku', { show_alert: true });
      await finalizeExpiredQuiz(ctx.telegram, res.quiz).catch(() => {});
      return;
    }
    if (res.outcome === 'already_wrong' || res.outcome === 'wrong') {
      scheduleRemoteSync();
      return ctx.answerCbQuery('Salah abangku, kamu gugur di soal ini', { show_alert: true });
    }
    if (res.outcome === 'already_won') {
      return ctx.answerCbQuery('Kamu sudah menang di quiz ini!', { show_alert: true });
    }
    if (res.outcome === 'winner') {
      const t = quizTimers.get(String(res.quiz.id));
      if (t) {
        clearTimeout(t);
        quizTimers.delete(String(res.quiz.id));
      }
      await ctx.answerCbQuery(`🎉 Kamu menang! (${formatTimerComma(res.timerMs)})`, { show_alert: true });
      await closeQuizWithoutDeleting(ctx.telegram, res.quiz);
      await announceQuizWinner(ctx.telegram, res.quiz);
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      } else {
        scheduleRemoteSync();
      }
    }
  } catch (err) {
    console.error(`[${formatWib()}] quiz_ans error:`, sanitizeQuizErr(err, token));
    try { await ctx.answerCbQuery('Terjadi kendala saat memproses jawaban, coba lagi ya.', { show_alert: true }); } catch (_) {}
  }
}

module.exports = {
  LETTERS,
  QUIZ_DURATION_MS,
  parseQuizOptions,
  formatTimerComma,
  buildQuizPreviewText,
  buildWinnerAnnouncementHtml,
  captureQuizDiscussionForward,
  handleQuizCommand,
  handleQuizPostCommand,
  handleQuizCancelCommand,
  handleQuizDraftAnswerCallback,
  handleQuizDraftInput,
  handleQuizPollAnswer,
  handleQuizPlayCallback,
  checkAndFinalizeExpiredQuizzes,
  scheduleQuizTimeout
};
