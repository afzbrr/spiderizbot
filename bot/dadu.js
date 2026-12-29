const crypto = require('crypto');
const axios = require('axios');
const { Markup } = require('telegraf');
const {
  db,
  IS_VERCEL,
  formatWib,
  scheduleRemoteSync,
  flushDbToRemote,
  hydrateDbFromRemote,
  acquireRemoteLock,
  releaseRemoteLock,
  getSetting,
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
  upsertChannel
} = require('./db');

const DADU_ROUND_DURATION_MS = 60 * 1000;
const DADU_CLOCK_TICK_MS = 2 * 1000;
const DADU_MIN_EDIT_GAP_MS = 1500;
const daduRegTimers = new Map();
const daduRegIntervals = new Map();
const daduRoundTimers = new Map();
const daduLastEditAt = new Map();
const daduLastRenderedText = new Map();
const daduRetryAfterUntil = new Map();
const daduLocalOnce = new Map();
const daduLocalLeases = new Set();
const pendingDaduStarts = [];
let customWebhookUrlResolver = null;

function setDaduWebhookUrlResolver(fn) {
  customWebhookUrlResolver = typeof fn === 'function' ? fn : null;
}

function consumePendingDaduStarts(onlyGameId = null) {
  if (onlyGameId === null || onlyGameId === undefined) {
    return pendingDaduStarts.splice(0, pendingDaduStarts.length);
  }
  const target = String(onlyGameId);
  const matched = [];
  for (let i = pendingDaduStarts.length - 1; i >= 0; i--) {
    if (String(pendingDaduStarts[i].gameId) === target) {
      matched.unshift(pendingDaduStarts.splice(i, 1)[0]);
    }
  }
  return matched;
}

function pruneLocalOnce(now = Date.now()) {
  if (daduLocalOnce.size < 200) return;
  for (const [k, exp] of daduLocalOnce.entries()) {
    if (exp <= now) daduLocalOnce.delete(k);
  }
}

async function claimDaduOnce(key, ttlSec = 60) {
  const fullKey = `dadu_once:${key}`;
  const now = Date.now();
  pruneLocalOnce(now);
  const existingExp = Number(daduLocalOnce.get(fullKey) || 0);
  if (existingExp > now) return false;
  daduLocalOnce.set(fullKey, now + Math.max(5, Number(ttlSec) || 60) * 1000);
  const ok = await acquireRemoteLock(fullKey, ttlSec);
  if (!ok) return false;
  return true;
}

async function tryAcquireDaduLease(key, ttlSec = 50) {
  const fullKey = `dadu_lease:${key}`;
  if (daduLocalLeases.has(fullKey)) return false;
  daduLocalLeases.add(fullKey);
  const ok = await acquireRemoteLock(fullKey, ttlSec);
  if (!ok) {
    daduLocalLeases.delete(fullKey);
    return false;
  }
  return true;
}

async function releaseDaduLease(key) {
  const fullKey = `dadu_lease:${key}`;
  daduLocalLeases.delete(fullKey);
  await releaseRemoteLock(fullKey).catch(() => {});
}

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
  const hrs = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(min)}:${pad(sec)}`;
  return `${pad(min)}:${pad(sec)}`;
}

function formatWibClock(ts = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(new Date(ts));
    const hh = parts.find((p) => p.type === 'hour')?.value || '00';
    const mm = parts.find((p) => p.type === 'minute')?.value || '00';
    const ss = parts.find((p) => p.type === 'second')?.value || '00';
    return `${hh}:${mm}:${ss} WIB`;
  } catch (_) {
    return formatWib(new Date(ts));
  }
}

function getDaduTickSecret() {
  return String(
    process.env.TELEGRAM_BOT_TOKEN ||
    process.env.BOT_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    'spideriz-dadu-local'
  );
}

function makeDaduTickSig(gameId) {
  return crypto
    .createHmac('sha256', getDaduTickSecret())
    .update(`dadu:${String(gameId)}`)
    .digest('hex')
    .slice(0, 32);
}

function verifyDaduTickSig(gameId, sig) {
  const provided = String(sig || '').trim();
  if (!provided) return false;
  const expected = makeDaduTickSig(gameId);
  try {
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

function resolveDaduCronUrl() {
  let hookBase = '';
  try {
    if (customWebhookUrlResolver) hookBase = customWebhookUrlResolver() || '';
  } catch (_) {}
  if (!hookBase) {
    try { hookBase = getSetting('vercel_webhook_url', '') || ''; } catch (_) {}
  }
  if (!hookBase && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    hookBase = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}/api/telegram`;
  }
  if (!hookBase && process.env.VERCEL_URL) {
    hookBase = `https://${process.env.VERCEL_URL}/api/telegram`;
  }
  if (!hookBase || !/^https?:\/\//i.test(hookBase)) return '';
  return hookBase.replace(/\/api\/telegram\/?$/i, '/api/cron/dadu');
}

function getActiveDaduGames() {
  try {
    return db.prepare(
      "SELECT * FROM dadu_games WHERE status IN ('registering', 'playing') ORDER BY id ASC"
    ).all().map((row) => getDaduGameById(row.id)).filter(Boolean);
  } catch (_) {
    return [];
  }
}

async function scheduleDaduQStash(gameId, delaySec, mode = 'tick') {
  if (!IS_VERCEL || !process.env.QSTASH_TOKEN) return false;
  const baseCronUrl = resolveDaduCronUrl();
  if (!baseCronUrl) return false;
  const sig = makeDaduTickSig(gameId);
  const targetUrl = `${baseCronUrl}?id=${encodeURIComponent(String(gameId))}&sig=${sig}&mode=${encodeURIComponent(mode)}`;
  const safeDelay = Math.max(1, Math.floor(Number(delaySec) || 1));
  try {
    await axios.post(
      `https://qstash.upstash.io/v2/publish/${targetUrl}`,
      { gameId: Number(gameId), mode },
      {
        headers: {
          Authorization: `Bearer ${process.env.QSTASH_TOKEN}`,
          'Upstash-Delay': `${safeDelay}s`
        },
        timeout: 3000
      }
    );
    return true;
  } catch (_) {
    return false;
  }
}

async function triggerDaduCronNextHop(gameId, mode = 'tick') {
  if (!IS_VERCEL) return false;
  const baseCronUrl = resolveDaduCronUrl();
  if (!baseCronUrl) return false;
  const sig = makeDaduTickSig(gameId);
  const targetUrl = `${baseCronUrl}?id=${encodeURIComponent(String(gameId))}&sig=${sig}&mode=${encodeURIComponent(mode)}&async=1`;
  try {
    await axios.post(targetUrl, { gameId: Number(gameId), mode }, { timeout: 3000 });
    return true;
  } catch (_) {
    return false;
  }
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

function buildRoundsKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('5x', 'dadu_rounds:5'),
      Markup.button.callback('10x', 'dadu_rounds:10')
    ],
    [
      Markup.button.callback('15x', 'dadu_rounds:15'),
      Markup.button.callback('20x', 'dadu_rounds:20')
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
  const endClock = formatWibClock(Number(game.reg_ends_at || Date.now()));
  const remainMs = Number(game.reg_ends_at || 0) - Date.now();
  const maxRounds = Number(game.max_rounds || 0);
  const roundsLine = maxRounds > 0 ? `🎯 Total main: ${maxRounds}x ronde\n` : '';
  const claimTarget = String(game.claim_target || '').trim();
  const claimLine = claimTarget ? `🎁 Claim hadiah: ${claimTarget}\n` : '';
  const noteText = String(game.note_text || '').trim();
  const noteLine = noteText ? `📝 Catatan: ${noteText}\n` : '';
  const timeLines = closed
    ? `🔒 Pendaftaran DITUTUP! (${formatWibClock(Date.now())})`
    : `⏳ Sisa waktu pendaftaran: ${formatRemainingTime(remainMs)}\n⏰ Berakhir pukul: ${endClock}`;

  return (
    `🎲 GAME DADU DIBUKA!\n\n` +
    `${timeLines}\n` +
    `${roundsLine}` +
    `${claimLine}` +
    `${noteLine}` +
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
  if (daduRegIntervals.has(key)) {
    clearInterval(daduRegIntervals.get(key));
    daduRegIntervals.delete(key);
  }
  if (daduRoundTimers.has(key)) {
    clearTimeout(daduRoundTimers.get(key));
    daduRoundTimers.delete(key);
  }
  daduLastRenderedText.delete(key);
  daduRetryAfterUntil.delete(key);
}

async function editRegistrationClockTick(telegram, gameId, force = false) {
  const g = getDaduGameById(gameId);
  if (!g || g.status !== 'registering' || !g.reg_message_id) return false;
  if (Date.now() >= Number(g.reg_ends_at || 0)) return false;

  const key = String(gameId);
  const now = Date.now();
  const retryUntil = Number(daduRetryAfterUntil.get(key) || 0);
  if (now < retryUntil) return false;

  const lastAt = Number(daduLastEditAt.get(key) || 0);
  if (!force && now - lastAt < DADU_MIN_EDIT_GAP_MS) {
    return false;
  }

  const nextText = buildRegistrationText(g, false);
  if (daduLastRenderedText.get(key) === nextText) {
    return false;
  }

  try {
    await telegram.editMessageText(
      g.chat_id,
      Number(g.reg_message_id),
      undefined,
      nextText,
      buildJoinKeyboard(g.id)
    );
    daduLastEditAt.set(key, Date.now());
    daduLastRenderedText.set(key, nextText);
    return true;
  } catch (err) {
    const retryAfterSec = Number(err?.response?.parameters?.retry_after || 0);
    if (retryAfterSec > 0) {
      daduRetryAfterUntil.set(key, Date.now() + retryAfterSec * 1000);
    }
    return false;
  }
}

function scheduleDaduRegTimer(telegram, game) {
  if (!game || game.status !== 'registering' || IS_VERCEL) return;
  const key = String(game.id);
  if (daduRegTimers.has(key)) clearTimeout(daduRegTimers.get(key));
  if (daduRegIntervals.has(key)) clearInterval(daduRegIntervals.get(key));

  let tickInFlight = false;
  const iv = setInterval(() => {
    const cur = getDaduGameById(game.id);
    if (!cur || cur.status !== 'registering') {
      clearInterval(iv);
      daduRegIntervals.delete(key);
      return;
    }
    if (Date.now() >= Number(cur.reg_ends_at || 0)) {
      clearInterval(iv);
      daduRegIntervals.delete(key);
      closeRegistrationAndStart(telegram, cur.id).catch(() => {});
      return;
    }
    if (tickInFlight) return;
    tickInFlight = true;
    editRegistrationClockTick(telegram, cur.id).catch(() => {}).finally(() => {
      tickInFlight = false;
    });
  }, DADU_CLOCK_TICK_MS);
  if (iv.unref) iv.unref();
  daduRegIntervals.set(key, iv);

  const delay = Math.max(200, Number(game.reg_ends_at) - Date.now() + 100);
  const t = setTimeout(() => {
    daduRegTimers.delete(key);
    if (daduRegIntervals.has(key)) {
      clearInterval(daduRegIntervals.get(key));
      daduRegIntervals.delete(key);
    }
    closeRegistrationAndStart(telegram, game.id).catch(() => {});
  }, Math.min(delay, 2 * 60 * 60 * 1000));
  if (t.unref) t.unref();
  daduRegTimers.set(key, t);
}

function scheduleDaduRoundTimer(telegram, game) {
  if (!game || game.status !== 'playing' || IS_VERCEL) return;
  const key = String(game.id);
  if (daduRoundTimers.has(key)) clearTimeout(daduRoundTimers.get(key));
  const delay = Math.max(100, Number(game.round_ends_at) - Date.now() + 50);
  const t = setTimeout(() => {
    daduRoundTimers.delete(key);
    finalizeRoundTimeout(telegram, game.id).catch(() => {});
  }, Math.min(delay, 120000));
  if (t.unref) t.unref();
  daduRoundTimers.set(key, t);
}

async function pickPlayerAndStartRound(telegram, game, optionsOrSkip = false) {
  const opts = typeof optionsOrSkip === 'object' && optionsOrSkip !== null
    ? optionsOrSkip
    : { skipDelay: Boolean(optionsOrSkip), skipPendingPush: false };
  const skipDelay = Boolean(opts.skipDelay);
  const skipPendingPush = Boolean(opts.skipPendingPush);

  const freshBefore = getDaduGameById(game.id) || game;
  const list = freshBefore.participants || [];
  if (list.length === 0) return null;

  const nextRoundNum = Number(freshBefore.round_num || 0) + 1;
  // Distributed one-shot lock: strictly ONE player & ONE announcement per round number!
  const gotStartLock = await claimDaduOnce(`${freshBefore.id}:start_r${nextRoundNum}`, 90);
  if (!gotStartLock) return null;

  // Double-check DB after lock in case another worker already started this round
  const freshAfterLock = getDaduGameById(freshBefore.id);
  if (!freshAfterLock) return null;
  if (freshAfterLock.status === 'finished' || freshAfterLock.status === 'cancelled') return null;
  if (freshAfterLock.status === 'playing' && Number(freshAfterLock.round_num || 0) >= nextRoundNum) {
    return null;
  }

  // Post "🔍 Nyari pemain..." with snappy 0.8s reveal delay
  try {
    await sendToGameChat(telegram, freshAfterLock, '🔍 Nyari pemain...');
  } catch (_) {}

  if (!skipDelay) {
    await sleep(800);
  }

  // Fair shuffle-bag rotation: everyone plays once before repeating, and never back-to-back if 2+ players
  const curPlayers = freshAfterLock.participants || list;
  const prevPlayerId = String(freshAfterLock.current_player_id || '');
  const prevPickedIds = Array.isArray(freshAfterLock.picked_ids) ? freshAfterLock.picked_ids.map(String) : [];
  const validIds = new Set(curPlayers.map((p) => String(p.id)));
  let pickedSet = new Set(prevPickedIds.filter((id) => validIds.has(id)));
  if (prevPlayerId && validIds.has(prevPlayerId)) pickedSet.add(prevPlayerId);

  let candidates = curPlayers.filter((p) => !pickedSet.has(String(p.id)));
  if (candidates.length === 0) {
    pickedSet = new Set();
    candidates = curPlayers.length > 1
      ? curPlayers.filter((p) => String(p.id) !== prevPlayerId)
      : curPlayers;
  }

  const pickedIdx = crypto.randomInt(candidates.length);
  const player = candidates[pickedIdx];
  pickedSet.add(String(player.id));
  const nextPickedIds = Array.from(pickedSet);

  // Never repeat the exact same target number back-to-back
  const prevTarget = Number(freshAfterLock.target_number || 0);
  const targetPool = [1, 2, 3, 4, 5, 6].filter((n) => n !== prevTarget);
  const targetNum = targetPool[crypto.randomInt(targetPool.length)];
  const roundEndsAt = Date.now() + DADU_ROUND_DURATION_MS;

  const isChannel = freshAfterLock.chat_type === 'channel';
  const whereText = isChannel
    ? 'Lempar dadunya di komen postingan ini!'
    : 'Lempar dadunya langsung di grup ini!';

  const maxRounds = Number(freshAfterLock.max_rounds || 0);
  const roundLabel = maxRounds > 0 ? `Ronde ${nextRoundNum}/${maxRounds}\n` : '';
  const challengeText =
    `${roundLabel}` +
    `🎯 Terpilih: ${displayPlayer(player)}\n` +
    `Tantangan: Keluarkan angka ${targetNum} 🎲\n` +
    `Kesempatan: 3x lemparan\n` +
    `${whereText}\n` +
    `Waktu: 60 detik (selesai ${formatWibClock(roundEndsAt)})`;

  let sentAnnounce = null;
  try {
    sentAnnounce = await telegram.sendMessage(freshAfterLock.chat_id, challengeText);
  } catch (_) {
    try {
      sentAnnounce = await sendToGameChat(telegram, freshAfterLock, challengeText);
    } catch (_2) {}
  }

  const updated = updateDaduGame(freshAfterLock.id, {
    status: 'playing',
    current_player_id: String(player.id),
    current_player_name: String(player.first_name || 'Pemain'),
    current_player_username: String(player.username || '').replace(/^@+/, ''),
    picked_ids_json: JSON.stringify(nextPickedIds),
    target_number: targetNum,
    attempts_left: 3,
    round_ends_at: roundEndsAt,
    round_num: nextRoundNum,
    announce_message_id: sentAnnounce ? Number(sentAnnounce.message_id || 0) : 0,
    discussion_msg_id: 0
  });

  scheduleDaduRoundTimer(telegram, updated);
  if (IS_VERCEL) {
    if (!skipPendingPush) {
      pendingDaduStarts.push({ gameId: updated.id, mode: 'round' });
    }
    scheduleDaduQStash(updated.id, Math.max(1, Math.ceil(DADU_ROUND_DURATION_MS / 1000) + 1), 'round').catch(() => {});
  }
  if (isRemoteStoreConfigured()) {
    await flushDbToRemote().catch(() => {});
  } else {
    scheduleRemoteSync();
  }
  return updated;
}

async function closeRegistrationAndStart(telegram, gameId, fromCron = false) {
  const gotLock = await claimDaduOnce(`${gameId}:close_reg`, 90);
  if (!gotLock) return false;

  if (isRemoteStoreConfigured()) {
    await hydrateDbFromRemote(true, true).catch(() => {});
  }

  const claimed = claimDaduRegistrationCloseAtomically(gameId);
  if (!claimed) return false;

  if (isRemoteStoreConfigured()) {
    await flushDbToRemote().catch(() => {});
  }

  if (daduRegTimers.has(String(gameId))) {
    clearTimeout(daduRegTimers.get(String(gameId)));
    daduRegTimers.delete(String(gameId));
  }
  if (daduRegIntervals.has(String(gameId))) {
    clearInterval(daduRegIntervals.get(String(gameId)));
    daduRegIntervals.delete(String(gameId));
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

  await pickPlayerAndStartRound(telegram, claimed, { skipPendingPush: fromCron });
  return true;
}

async function finishDaduGameAndAnnounce(telegram, game, token = '') {
  const gotFinishLock = await claimDaduOnce(`${game.id}:finish`, 120);
  if (!gotFinishLock) return false;

  // Show ONLY the winners from this game session (exclude failed / timed-out / non-winning players)
  const winners = (Array.isArray(game.winners) ? [...game.winners] : [])
    .sort((a, b) => Number(b.wins || 0) - Number(a.wins || 0));

  const maxRounds = Number(game.max_rounds || 0);
  const headerLine = maxRounds > 0
    ? `🏁 GAME DADU SELESAI! (${maxRounds}x main)`
    : `🏁 GAME DADU SELESAI!`;

  const boardText = winners.length > 0
    ? `\n\n🏆 Daftar Pemenang:\n` + winners.map((w, i) => {
        const count = Number(w.wins || 1);
        return `${i + 1}. ${displayPlayer(w)} — ${count}x menang`;
      }).join('\n')
    : `\n\n😔 Belum ada pemenang di game kali ini.`;

  const claimTarget = String(game.claim_target || '').trim();
  const claimText = claimTarget ? `\n\n🎁 Claim hadiah ke: ${claimTarget}` : '';
  const noteText = String(game.note_text || '').trim();
  const noteTextBlock = noteText
    ? (claimText ? `\n📝 Catatan: ${noteText}` : `\n\n📝 Catatan: ${noteText}`)
    : '';

  await sendReplyWithFallback(
    telegram,
    game.chat_id,
    `${headerLine}\nMakasih udah pada main 🎉${boardText}${claimText}${noteTextBlock}`,
    0,
    {},
    token || telegram?.token || ''
  );
  return true;
}

async function advanceOrFinishAfterRound(telegram, gameId, token = '', fromCron = false) {
  const g = getDaduGameById(gameId);
  if (!g) return { mode: 'missing' };
  const maxRounds = Number(g.max_rounds || 0);
  if (maxRounds <= 0) return { mode: 'manual' };
  const curRoundNum = Number(g.round_num || 0);

  if (curRoundNum >= maxRounds) {
    const claimEnd = db.prepare(
      "UPDATE dadu_games SET status = 'finished', round_ends_at = 0, updated_at = ? WHERE id = ? AND status = 'round_end' AND round_num = ?"
    ).run(Date.now(), Number(g.id), curRoundNum);
    if (claimEnd.changes !== 1) return { mode: 'already_done' };
    clearGameTimers(g.id);
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    }
    await finishDaduGameAndAnnounce(telegram, g, token);
    if (!isRemoteStoreConfigured()) {
      scheduleRemoteSync();
    }
    return { mode: 'finished' };
  }

  const claimNext = db.prepare(
    "UPDATE dadu_games SET status = 'picking', updated_at = ? WHERE id = ? AND status = 'round_end' AND round_num = ?"
  ).run(Date.now(), Number(g.id), curRoundNum);
  if (claimNext.changes !== 1) return { mode: 'already_picking' };
  if (isRemoteStoreConfigured()) {
    await flushDbToRemote().catch(() => {});
  }
  const updated = await pickPlayerAndStartRound(telegram, getDaduGameById(g.id), { skipPendingPush: fromCron });
  return { mode: 'next_round', game: updated };
}

async function finalizeRoundTimeout(telegram, gameId, fromCron = false) {
  const pre = getDaduGameById(gameId);
  if (!pre || pre.status !== 'playing') return false;
  const rNum = Number(pre.round_num || 0);

  const gotEndLock = await claimDaduOnce(`${gameId}:end_r${rNum}`, 90);
  if (!gotEndLock) return false;

  if (isRemoteStoreConfigured()) {
    await hydrateDbFromRemote(true, true).catch(() => {});
  }

  const cur = getDaduGameById(gameId);
  if (!cur || cur.status !== 'playing' || Number(cur.round_num || 0) !== rNum) return false;

  const claimed = claimDaduRoundTimeoutAtomically(gameId);
  if (!claimed) return false;

  if (isRemoteStoreConfigured()) {
    await flushDbToRemote().catch(() => {});
  }

  if (daduRoundTimers.has(String(gameId))) {
    clearTimeout(daduRoundTimers.get(String(gameId)));
    daduRoundTimers.delete(String(gameId));
  }

  const label = displayPlayer({
    first_name: claimed.current_player_name,
    username: claimed.current_player_username
  });
  const maxRounds = Number(claimed.max_rounds || 0);
  const isAuto = maxRounds > 0;
  const hasMoreRounds = isAuto && Number(claimed.round_num || 0) < maxRounds;
  const footerLine = isAuto
    ? (hasMoreRounds ? `Lanjut ke ronde ${Number(claimed.round_num || 0) + 1}/${maxRounds}...` : `Semua ${maxRounds} ronde selesai!`)
    : `Lanjut ronde berikutnya atau selesai?`;
  const msg =
    `⏰ WAKTU HABIS! GAGAL 😢\n\n` +
    `${label} gagal mengeluarkan angka ${claimed.target_number} dalam 60 detik.\n` +
    footerLine;

  await sendReplyWithFallback(
    telegram,
    claimed.chat_id,
    msg,
    claimed.announce_message_id || 0,
    isAuto ? {} : buildRoundEndKeyboard(claimed.id),
    telegram?.token || ''
  );

  if (isAuto) {
    await advanceOrFinishAfterRound(telegram, claimed.id, telegram?.token || '', fromCron);
    return true;
  }

  if (!isRemoteStoreConfigured()) {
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

async function runDaduCronTick(telegram, gameId, options = {}) {
  const budgetMs = Number(options.budgetMs || 45000);
  const intervalMs = Number(options.intervalMs || DADU_CLOCK_TICK_MS);
  const startedAt = Date.now();
  const gid = Number(gameId);
  if (!gid || !telegram) return { ok: false, reason: 'invalid_args' };

  if (isRemoteStoreConfigured()) {
    await hydrateDbFromRemote(true, true).catch(() => {});
  }

  let game = getDaduGameById(gid);
  if (!game || (game.status !== 'registering' && game.status !== 'playing')) {
    return { ok: true, done: true, status: game?.status || 'missing' };
  }

  if (game.status === 'registering') {
    const leaseKey = `${gid}:reg_tick`;
    const gotLease = await tryAcquireDaduLease(leaseKey, Math.ceil(budgetMs / 1000) + 10);
    if (!gotLease) {
      return { ok: true, skipped: true, reason: 'reg_tick_busy' };
    }
    try {
      while (true) {
        const tickStart = Date.now();
        game = getDaduGameById(gid);
        if (!game || game.status !== 'registering') {
          return { ok: true, done: true, status: game?.status || 'missing' };
        }

        const remainingMs = Number(game.reg_ends_at || 0) - Date.now();
        if (remainingMs <= 0) {
          await closeRegistrationAndStart(telegram, gid, true).catch(() => {});
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          }
          const after = getDaduGameById(gid);
          if (after && after.status === 'playing') {
            const nextDelaySec = Math.max(1, Math.ceil((Number(after.round_ends_at || 0) - Date.now()) / 1000) + 1);
            return { ok: true, closed: true, started: true, nextDelaySec, mode: 'round' };
          }
          return { ok: true, closed: true, done: true };
        }

        if (options.updateClock !== false) {
          await editRegistrationClockTick(telegram, gid, true).catch(() => {});
        }

        const elapsed = Date.now() - startedAt;
        if (elapsed >= budgetMs) {
          return { ok: true, continueChain: true, mode: 'tick', remainingMs };
        }

        // Drift-free wait overlapped with remote hydrate so Redis sync adds zero lag to the countdown
        const targetWait = Math.max(250, intervalMs - (Date.now() - tickStart));
        const sleepMs = Math.min(targetWait, remainingMs + 50, Math.max(250, budgetMs - elapsed + 100));
        const waitTasks = [sleep(sleepMs)];
        if (isRemoteStoreConfigured()) {
          waitTasks.push(hydrateDbFromRemote(true).catch(() => {}));
        }
        await Promise.all(waitTasks);
      }
    } finally {
      await releaseDaduLease(leaseKey);
    }
  }

  if (game.status === 'playing') {
    const startRoundNum = Number(game.round_num || 0);
    const roundLeaseKey = `${gid}:round_tick_${startRoundNum}`;
    const gotLease = await tryAcquireDaduLease(roundLeaseKey, Math.ceil(budgetMs / 1000) + 10);
    if (!gotLease) {
      return { ok: true, skipped: true, reason: 'round_tick_busy' };
    }
    try {
      const remainingMs = Number(game.round_ends_at || 0) - Date.now();
      if (remainingMs <= 0) {
        await finalizeRoundTimeout(telegram, gid, true).catch(() => {});
        if (isRemoteStoreConfigured()) {
          await flushDbToRemote().catch(() => {});
        }
        const after = getDaduGameById(gid);
        if (after && after.status === 'playing') {
          const nextDelaySec = Math.max(1, Math.ceil((Number(after.round_ends_at || 0) - Date.now()) / 1000) + 1);
          return { ok: true, timeout: true, started: true, nextDelaySec, mode: 'round' };
        }
        return { ok: true, timeout: true, done: true };
      }

      if (remainingMs <= budgetMs) {
        await sleep(remainingMs + 50);
        if (isRemoteStoreConfigured()) {
          await hydrateDbFromRemote(true, true).catch(() => {});
        }
        const cur = getDaduGameById(gid);
        if (
          cur &&
          cur.status === 'playing' &&
          Number(cur.round_num || 0) === startRoundNum &&
          Date.now() >= Number(cur.round_ends_at || 0)
        ) {
          await finalizeRoundTimeout(telegram, gid, true).catch(() => {});
          if (isRemoteStoreConfigured()) {
            await flushDbToRemote().catch(() => {});
          }
          const after = getDaduGameById(gid);
          if (after && after.status === 'playing') {
            const nextDelaySec = Math.max(1, Math.ceil((Number(after.round_ends_at || 0) - Date.now()) / 1000) + 1);
            return { ok: true, timeout: true, started: true, nextDelaySec, mode: 'round' };
          }
          return { ok: true, timeout: true, done: true };
        }
        return { ok: true, done: true, status: cur?.status || 'missing' };
      }

      // Sleep cleanly before chaining so we never busy-loop on Vercel when remainingMs > budgetMs
      const sleepBeforeHop = Math.max(1000, Math.min(budgetMs - 2000, remainingMs - 15000));
      await sleep(sleepBeforeHop);
      if (isRemoteStoreConfigured()) {
        await hydrateDbFromRemote(true, true).catch(() => {});
      }
      const curCheck = getDaduGameById(gid);
      if (!curCheck || curCheck.status !== 'playing' || Number(curCheck.round_num || 0) !== startRoundNum) {
        return { ok: true, done: true, status: curCheck?.status || 'missing' };
      }
      return { ok: true, continueChain: true, mode: 'round', remainingMs: Number(curCheck.round_ends_at || 0) - Date.now() };
    } finally {
      await releaseDaduLease(roundLeaseKey);
    }
  }

  return { ok: true, done: true };
}

function extractAutoForwardOrigin(message) {
  if (!message) return null;
  let origChatId = null;
  let origMsgId = null;

  if (message.forward_origin && message.forward_origin.type === 'channel' && message.forward_origin.chat) {
    origChatId = message.forward_origin.chat.id;
    origMsgId = message.forward_origin.message_id || null;
  }
  if (!origChatId && message.forward_from_chat) {
    origChatId = message.forward_from_chat.id;
    origMsgId = message.forward_from_message_id || origMsgId;
  }
  if (!origChatId) return null;
  return {
    origChatId: String(origChatId),
    origMsgId: origMsgId ? Number(origMsgId) : 0
  };
}

function captureDaduDiscussionForward(message) {
  try {
    if (!message || !message.is_automatic_forward) return;
    const origin = extractAutoForwardOrigin(message);
    if (!origin) return;
    const discChatId = message.chat && message.chat.id;
    const discMsgId = message.message_id;
    if (!discChatId) return;

    let changed = 0;
    if (origin.origMsgId > 0) {
      const info = db.prepare(
        'UPDATE dadu_games SET discussion_chat_id = ?, discussion_msg_id = ?, updated_at = ? WHERE chat_id = ? AND announce_message_id = ?'
      ).run(String(discChatId), Number(discMsgId || 0), Date.now(), origin.origChatId, origin.origMsgId);
      changed += info.changes;
    }
    if (changed === 0) {
      const fallbackInfo = db.prepare(
        "UPDATE dadu_games SET discussion_chat_id = ?, updated_at = ? WHERE chat_id = ? AND status IN ('registering', 'picking', 'playing', 'round_end') AND (discussion_chat_id = '' OR discussion_chat_id IS NULL)"
      ).run(String(discChatId), Date.now(), origin.origChatId);
      changed += fallbackInfo.changes;
    }
    if (changed > 0) {
      scheduleRemoteSync();
    }
  } catch (_) {}
}

async function sendReplyWithFallback(telegram, chatId, text, replyMsgId, extra = {}, token = '') {
  const withReply = replyMsgId
    ? {
        ...extra,
        reply_parameters: { message_id: Number(replyMsgId), allow_sending_without_reply: true }
      }
    : { ...extra };

  try {
    return await telegram.sendMessage(chatId, text, withReply);
  } catch (err) {
    console.error(`[${formatWib()}] dadu sendMessage retry (no reply_parameters):`, sanitizeErr(err, token));
    try {
      return await telegram.sendMessage(chatId, text, extra);
    } catch (err2) {
      console.error(`[${formatWib()}] dadu sendMessage failed:`, sanitizeErr(err2, token));
      return null;
    }
  }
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

  if (chat.type === 'channel') {
    if (!chat.linked_chat_id) {
      return {
        ok: false,
        keepDraft: false,
        message: 'Channel itu belum punya grup komen (grup diskusi yang terhubung). Tambahkan grup diskusi dulu dan jadikan bot admin di keduanya ya, terus ketik .dadu lagi.'
      };
    }

    try {
      const discMember = await ctx.telegram.getChatMember(chat.linked_chat_id, botId);
      const isDiscAdmin = discMember && (discMember.status === 'administrator' || discMember.status === 'creator');
      if (!isDiscAdmin) {
        return {
          ok: false,
          keepDraft: false,
          message: 'Gue belum jadi admin di grup komen (grup diskusi) channel itu. Jadiin bot admin di channel DAN grup komen dulu ya, terus ketik .dadu lagi.'
        };
      }
    } catch (_) {
      return {
        ok: false,
        keepDraft: false,
        message: 'Gue belum jadi admin di grup komen (grup diskusi) channel itu. Jadiin bot admin di channel DAN grup komen dulu ya, terus ketik .dadu lagi.'
      };
    }

    try {
      upsertChannel(
        chat.id,
        chat.title || 'Channel Telegram',
        chat.username || '',
        chat.username ? `https://t.me/${chat.username}` : '',
        null
      );
    } catch (_) {}
  }

  return { ok: true, chat };
}

function parseClaimTargetInput(rawInput, ownBotUsername = 'spideriz_bot') {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (/^(-|skip|tidak|no|kosong|none)$/i.test(trimmed)) {
    return { ok: true, claimTarget: '' };
  }
  const clean = trimmed
    .replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '')
    .split(/[/?#]/)[0]
    .replace(/^@+/, '')
    .trim();

  if (!/^[A-Za-z0-9_]{5,32}$/.test(clean)) {
    return { ok: false, reason: 'invalid' };
  }

  const lower = clean.toLowerCase();
  const ownLower = String(ownBotUsername || 'spideriz_bot').replace(/^@+/, '').toLowerCase();
  if (lower === 'spideriz_bot' || (ownLower && lower === ownLower)) {
    return { ok: false, reason: 'self_bot' };
  }

  return { ok: true, claimTarget: `@${clean}` };
}

async function launchDaduGameFromDraft(ctx, draft, minutes, maxRounds = 0, claimTarget = '', noteText = '') {
  const mins = Number(minutes);
  if (!Number.isInteger(mins) || mins < 1 || mins > 120) {
    saveDaduDraft(ctx.from.id, { step: 'duration', duration_min: 0 });
    return ctx.reply(
      'Masukkan angka menit yang valid ya (1 sampai 120), contoh: 10',
      buildDurationKeyboard()
    );
  }

  const rounds = Number(maxRounds);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 100) {
    saveDaduDraft(ctx.from.id, { step: 'rounds' });
    return ctx.reply(
      'Masukkan angka berapa kali main yang valid ya (1 sampai 100), contoh: 5x / 10x / 15x / 20x',
      buildRoundsKeyboard()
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
  const cleanClaim = String(claimTarget || '').trim();
  const cleanNote = String(noteText || '').trim().slice(0, 300);

  const game = createDaduGame({
    creator_id: ctx.from.id,
    chat_id: draft.target_chat_id,
    chat_username: draft.target_username,
    chat_title: draft.target_title,
    chat_type: draft.target_type,
    discussion_chat_id: draft.linked_chat_id || '',
    max_rounds: rounds,
    claim_target: cleanClaim,
    note_text: cleanNote,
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
    daduLastEditAt.set(String(updated.id), Date.now());
    deleteDaduDraft(ctx.from.id);
    scheduleDaduRegTimer(ctx.telegram, updated);
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    } else {
      scheduleRemoteSync();
    }
    if (IS_VERCEL) {
      pendingDaduStarts.push({ gameId: updated.id, mode: 'tick' });
      const delaySec = Math.max(1, Math.ceil((regEndsAt - Date.now()) / 1000) + 1);
      scheduleDaduQStash(updated.id, delaySec, 'tick').catch(() => {});
    }
    const claimInfo = cleanClaim ? `, claim hadiah ke ${cleanClaim}` : '';
    const noteInfo = cleanNote ? `\n📝 Catatan: ${cleanNote}` : '';
    return ctx.reply(`Oke, game dadu dimulai di ${targetLabel}, pendaftaran dibuka selama ${mins} menit, total ${rounds}x main${claimInfo} (selesai ${formatWibClock(regEndsAt)})${noteInfo}`);
  } catch (err) {
    updateDaduGame(game.id, { status: 'cancelled' });
    deleteDaduDraft(ctx.from.id);
    console.error(`[${formatWib()}] .dadu post error:`, sanitizeErr(err, ctx?.telegram?.token));
    return ctx.reply('Gue belum jadi admin di sana. Jadiin admin dulu ya, terus ketik .dadu lagi.');
  }
}

async function promptDaduRoundsStep(ctx, minutes) {
  const mins = Number(minutes);
  if (!Number.isInteger(mins) || mins < 1 || mins > 120) {
    return ctx.reply(
      'Masukkan angka menit yang valid ya (1 sampai 120), contoh: 10',
      buildDurationKeyboard()
    );
  }
  saveDaduDraft(ctx.from.id, {
    step: 'rounds',
    duration_min: mins
  });
  scheduleRemoteSync();
  return ctx.reply(
    'Mau main berapa kali?\nPilih tombol di bawah atau ketik manual, contoh: 5x / 10x / 15x / 20x',
    buildRoundsKeyboard()
  );
}

async function promptDaduClaimStep(ctx, rounds) {
  const r = Number(rounds);
  if (!Number.isInteger(r) || r < 1 || r > 100) {
    return ctx.reply(
      'Masukkan angka berapa kali main yang valid ya (1 sampai 100), contoh: 5x / 10x / 15x / 20x',
      buildRoundsKeyboard()
    );
  }
  saveDaduDraft(ctx.from.id, {
    step: `claim:${r}`,
    claim_target: ''
  });
  scheduleRemoteSync();
  return ctx.reply(
    'Claim hadiah ke akun/bot Telegram mana?\nKirim username-nya, contoh: @username atau @namabot (bukan bot SPIDERIZ).\nKetik - kalau tanpa claim hadiah.'
  );
}

async function promptDaduNoteStep(ctx, rounds, claimTarget) {
  const r = Number(rounds) || 1;
  saveDaduDraft(ctx.from.id, {
    step: `note:${r}`,
    claim_target: String(claimTarget || '').trim(),
    note_text: ''
  });
  scheduleRemoteSync();
  return ctx.reply(
    'Ada catatan tambahan untuk pemenang?\nContoh: langsung send link damin ya\nKetik - kalau tanpa catatan.'
  );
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
      linked_chat_id: '',
      duration_min: 0,
      claim_target: '',
      note_text: ''
    });
    scheduleRemoteSync();
    return ctx.reply(
      'Mau main dadu di channel/grup mana? Kirim username-nya, contoh: @namachannel\n\n' +
      '⚠️ Wajib jadikan bot admin di channel DAN grup komen (grup diskusi) ya. Kalau channel belum punya grup komen, game nggak bisa dimulai.'
    );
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
    await ctx.reply(
      'Waktu pendaftarannya berapa lama?\nPilih tombol di bawah atau ketik sendiri, contoh: 10 menit / 15 menit',
      buildDurationKeyboard()
    );
    return true;
  }

  if (draft.step === 'duration') {
    const durMatch = trimmed.match(/^(\d+)\s*(?:menit|mnt|m)?$/i);
    if (!durMatch) {
      await ctx.reply(
        'Ketik waktu pendaftarannya ya (contoh: 10 menit, 15 menit, atau 10), atau klik salah satu tombol di bawah:',
        buildDurationKeyboard()
      );
      return true;
    }
    const mins = parseInt(durMatch[1], 10);
    await promptDaduRoundsStep(ctx, mins);
    return true;
  }

  if (draft.step === 'rounds') {
    const roundMatch = trimmed.match(/^(\d+)\s*(?:x|kali|ronde|round|r)?$/i);
    if (!roundMatch) {
      await ctx.reply(
        'Ketik mau main berapa kali ya (contoh: 5x, 10x, 15x, 20x), atau klik salah satu tombol di bawah:',
        buildRoundsKeyboard()
      );
      return true;
    }
    const rounds = parseInt(roundMatch[1], 10);
    await promptDaduClaimStep(ctx, rounds);
    return true;
  }

  if (String(draft.step || '').startsWith('claim:')) {
    const rounds = parseInt(String(draft.step).split(':')[1], 10) || 1;
    const ownBotUsername = (ctx.botInfo && ctx.botInfo.username) || 'spideriz_bot';
    const parsed = parseClaimTargetInput(trimmed, ownBotUsername);
    if (!parsed.ok) {
      if (parsed.reason === 'self_bot') {
        await ctx.reply('Jangan pakai bot SPIDERIZ ya! Kirim username akun Telegram atau bot lain untuk claim hadiah, contoh: @username atau @namabot (atau ketik - untuk tanpa claim).');
        return true;
      }
      await ctx.reply('Username tidak valid nih. Kirim username akun/bot Telegram (contoh: @username atau @namabot), atau ketik - untuk tanpa claim hadiah.');
      return true;
    }
    await promptDaduNoteStep(ctx, rounds, parsed.claimTarget);
    return true;
  }

  if (String(draft.step || '').startsWith('note:')) {
    const rounds = parseInt(String(draft.step).split(':')[1], 10) || 1;
    const noteText = /^(-|skip|tidak|no|kosong|none)$/i.test(trimmed)
      ? ''
      : trimmed.slice(0, 300);
    await launchDaduGameFromDraft(
      ctx,
      draft,
      draft.duration_min || 1,
      rounds,
      draft.claim_target || '',
      noteText
    );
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
    await promptDaduRoundsStep(ctx, mins);
  } catch (err) {
    console.error(`[${formatWib()}] dadu_dur error:`, sanitizeErr(err, ctx?.telegram?.token));
  }
}

async function handleDaduRoundsCallback(ctx, roundsStr) {
  try {
    const draft = getDaduDraft(ctx.from.id, true);
    if (!draft || draft.expired || draft.step !== 'rounds') {
      return ctx.answerCbQuery('Sesi setup dadu sudah tidak aktif. Ketik .dadu lagi ya.', { show_alert: true });
    }
    const rounds = parseInt(roundsStr, 10);
    await ctx.answerCbQuery(`Dipilih: ${rounds}x main`).catch(() => {});
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
    await promptDaduClaimStep(ctx, rounds);
  } catch (err) {
    console.error(`[${formatWib()}] dadu_rounds error:`, sanitizeErr(err, ctx?.telegram?.token));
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

    if (res.outcome === 'joined') {
      await ctx.answerCbQuery('Yey kamu berhasil ikut main dadu', { show_alert: true }).catch(() => {});
    } else {
      await ctx.answerCbQuery('❌ Kamu batal ikut main.').catch(() => {});
    }

    const g = res.game;
    if (g && g.reg_message_id) {
      const joinText = buildRegistrationText(g, false);
      await ctx.telegram.editMessageText(
        g.chat_id,
        Number(g.reg_message_id),
        undefined,
        joinText,
        buildJoinKeyboard(g.id)
      ).then(() => {
        daduLastEditAt.set(String(g.id), Date.now());
        daduLastRenderedText.set(String(g.id), joinText);
      }).catch(() => {});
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

function resolvePlayingDaduGameForDice(msg, chatId, fromUserId) {
  // 1. Direct match by chat_id or saved discussion_chat_id
  let game = getPlayingDaduGameForChat(chatId);
  if (game) return game;

  // 2. Match via reply_to_message automatic forward (channel comment thread!)
  const replyMsg = msg && msg.reply_to_message;
  if (replyMsg) {
    captureDaduDiscussionForward(replyMsg);
    game = getPlayingDaduGameForChat(chatId);
    if (game) return game;

    const origin = extractAutoForwardOrigin(replyMsg);
    if (origin) {
      const row = db.prepare(
        "SELECT * FROM dadu_games WHERE chat_id = ? AND status = 'playing' ORDER BY id DESC LIMIT 1"
      ).get(origin.origChatId);
      if (row) {
        return updateDaduGame(row.id, {
          discussion_chat_id: String(chatId),
          discussion_msg_id: Number(replyMsg.message_id || row.discussion_msg_id || 0)
        });
      }
    }

    if (replyMsg.sender_chat && replyMsg.sender_chat.id) {
      const row = db.prepare(
        "SELECT * FROM dadu_games WHERE chat_id = ? AND status = 'playing' ORDER BY id DESC LIMIT 1"
      ).get(String(replyMsg.sender_chat.id));
      if (row) {
        return updateDaduGame(row.id, { discussion_chat_id: String(chatId) });
      }
    }
  }

  // 3. Match by discussion thread id if recorded
  if (msg && msg.message_thread_id) {
    const row = db.prepare(
      "SELECT * FROM dadu_games WHERE discussion_msg_id = ? AND status = 'playing' ORDER BY id DESC LIMIT 1"
    ).get(Number(msg.message_thread_id));
    if (row) {
      return updateDaduGame(row.id, { discussion_chat_id: String(chatId) });
    }
  }

  // 4. Last-resort for channel comments when discussion_chat_id wasn't linked yet:
  //    only match if it's a comment/reply inside a supergroup from the active selected player
  if (msg && (msg.reply_to_message || msg.message_thread_id) && msg.chat && msg.chat.type === 'supergroup') {
    const row = db.prepare(
      "SELECT * FROM dadu_games WHERE chat_type = 'channel' AND status = 'playing' AND current_player_id = ? AND (discussion_chat_id = '' OR discussion_chat_id IS NULL) ORDER BY id DESC LIMIT 1"
    ).get(String(fromUserId));
    if (row) {
      return updateDaduGame(row.id, { discussion_chat_id: String(chatId) });
    }
  }

  return null;
}

async function handleDaduDiceMessage(ctx) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  try {
    const msg = ctx.message;
    if (!msg || !msg.dice || msg.dice.emoji !== '🎲') return;
    if (!ctx.from || !ctx.from.id) return;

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

    const game = resolvePlayingDaduGameForDice(msg, chatId, ctx.from.id);
    if (!game) return;

    // Tight 500ms grace buffer so expired rounds finalize promptly
    if (Number(game.round_ends_at || 0) > 0 && Date.now() > Number(game.round_ends_at) + 500) {
      await finalizeRoundTimeout(ctx.telegram, game.id).catch(() => {});
      return;
    }

    // ONLY count dice from the currently selected player!
    if (String(ctx.from.id) !== String(game.current_player_id)) return;

    // Deduplicate identical Telegram dice messages across webhook retries
    if (msg.message_id) {
      const gotDice = await claimDaduOnce(`${game.id}:dice_${msg.message_id}`, 120);
      if (!gotDice) return;
    }

    const curRoundNum = Number(game.round_num || 0);
    const curPlayerId = String(game.current_player_id || '');
    const value = Number(msg.dice.value || 0);
    const target = Number(game.target_number || 0);
    const playerLabel = displayPlayer({
      first_name: ctx.from.first_name || game.current_player_name,
      username: ctx.from.username || game.current_player_username
    });
    const isChannelGame = game.chat_type === 'channel';

    console.log(`[${formatWib()}] [DADU] game=${game.id} r=${curRoundNum} chat=${chatId} from=${ctx.from.id} dice=${value} target=${target} left=${game.attempts_left}`);

    if (value === target) {
      const gotEndLock = await claimDaduOnce(`${game.id}:end_r${curRoundNum}`, 90);
      if (!gotEndLock) return;

      const claimWin = db.prepare(
        "UPDATE dadu_games SET status = 'round_end', round_ends_at = 0, updated_at = ? WHERE id = ? AND status = 'playing' AND round_num = ? AND current_player_id = ?"
      ).run(Date.now(), Number(game.id), curRoundNum, curPlayerId);
      if (claimWin.changes !== 1) return;

      clearGameTimers(game.id);

      // Record winner ONLY for winning rounds (never for failed or timed-out players)
      const curWinners = Array.isArray(game.winners) ? [...game.winners] : [];
      const winUid = String(ctx.from.id);
      const existingWinner = curWinners.find((w) => String(w.id) === winUid);
      let winCount = 1;
      if (existingWinner) {
        existingWinner.wins = Number(existingWinner.wins || 1) + 1;
        existingWinner.first_name = ctx.from.first_name || existingWinner.first_name || 'Pemain';
        existingWinner.username = String(ctx.from.username || existingWinner.username || '').replace(/^@+/, '');
        winCount = existingWinner.wins;
      } else {
        curWinners.push({
          id: winUid,
          first_name: ctx.from.first_name || game.current_player_name || 'Pemain',
          username: String(ctx.from.username || game.current_player_username || '').replace(/^@+/, ''),
          wins: 1
        });
      }
      updateDaduGame(game.id, { winners_json: JSON.stringify(curWinners) });
      if (isRemoteStoreConfigured()) {
        await flushDbToRemote().catch(() => {});
      }

      const maxRounds = Number(game.max_rounds || 0);
      const isAuto = maxRounds > 0;
      const hasMoreRounds = isAuto && curRoundNum < maxRounds;
      const footerLine = isAuto
        ? (hasMoreRounds ? `Lanjut ke ronde ${curRoundNum + 1}/${maxRounds}...` : `Semua ${maxRounds} ronde selesai!`)
        : `Lanjut ronde berikutnya atau selesai?`;

      const winText =
        `🎉 MENANG!\n\n` +
        `Keluar ${value}! ${playerLabel} berhasil dapetin angka ${target} 🎲\n` +
        `Jumlah menang: ${winCount}x menang\n\n` +
        footerLine;

      const targetChatId = isChannelGame ? game.chat_id : chatId;
      const targetReplyId = isChannelGame ? (game.announce_message_id || 0) : msg.message_id;

      await sendReplyWithFallback(
        ctx.telegram,
        targetChatId,
        winText,
        targetReplyId,
        isAuto ? {} : buildRoundEndKeyboard(game.id),
        token
      );
      if (isAuto) {
        await advanceOrFinishAfterRound(ctx.telegram, game.id, token);
      } else if (!isRemoteStoreConfigured()) {
        scheduleRemoteSync();
      }
      return;
    }

    // Atomic decrement so rapid consecutive dice throws always count accurately toward 3x limit
    const dec = db.prepare(
      "UPDATE dadu_games SET attempts_left = MAX(0, attempts_left - 1), updated_at = ? WHERE id = ? AND status = 'playing' AND round_num = ? AND current_player_id = ?"
    ).run(Date.now(), Number(game.id), curRoundNum, curPlayerId);
    if (dec.changes !== 1) return;

    const afterRoll = getDaduGameById(game.id);
    const remaining = Math.max(0, Number(afterRoll?.attempts_left ?? 0));

    if (remaining > 0) {
      const tasks = [
        sendReplyWithFallback(
          ctx.telegram,
          chatId,
          `Keluar ${value}, belum dapet. Sisa ${remaining}x lagi`,
          msg.message_id,
          {},
          token
        )
      ];
      if (isRemoteStoreConfigured()) {
        tasks.push(flushDbToRemote().catch(() => {}));
      } else {
        scheduleRemoteSync();
      }
      await Promise.all(tasks);
      return;
    }

    // All 3 rolls failed! Atomically close round and send GAGAL directly in the channel/group.
    const gotEndLock = await claimDaduOnce(`${game.id}:end_r${curRoundNum}`, 90);
    if (!gotEndLock) return;

    const claimFail = db.prepare(
      "UPDATE dadu_games SET status = 'round_end', attempts_left = 0, round_ends_at = 0, updated_at = ? WHERE id = ? AND status = 'playing' AND round_num = ? AND current_player_id = ?"
    ).run(Date.now(), Number(game.id), curRoundNum, curPlayerId);
    if (claimFail.changes !== 1) return;

    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    }

    clearGameTimers(game.id);
    const maxRoundsFail = Number(game.max_rounds || 0);
    const isAutoFail = maxRoundsFail > 0;
    const hasMoreFail = isAutoFail && curRoundNum < maxRoundsFail;
    const failFooter = isAutoFail
      ? (hasMoreFail ? `Lanjut ke ronde ${curRoundNum + 1}/${maxRoundsFail}...` : `Semua ${maxRoundsFail} ronde selesai!`)
      : `Lanjut ronde berikutnya atau selesai?`;

    const failText =
      `😢 GAGAL!\n\n` +
      `Keluar ${value}, kesempatan 3x lemparan ${playerLabel} sudah habis (target: ${target} 🎲).\n\n` +
      failFooter;

    const failTargetChatId = isChannelGame ? game.chat_id : chatId;
    const failTargetReplyId = isChannelGame ? (game.announce_message_id || 0) : msg.message_id;

    await sendReplyWithFallback(
      ctx.telegram,
      failTargetChatId,
      failText,
      failTargetReplyId,
      isAutoFail ? {} : buildRoundEndKeyboard(game.id),
      token
    );

    if (isAutoFail) {
      await advanceOrFinishAfterRound(ctx.telegram, game.id, token);
    } else if (!isRemoteStoreConfigured()) {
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
    const callerId = String(ctx.from?.id || '');
    if (!callerId || callerId !== String(game.creator_id || '')) {
      return ctx.answerCbQuery('Cuma pembuat game dadu ini yang bisa klik tombol Main Lagi ya!', { show_alert: true });
    }
    if (game.status !== 'round_end') {
      return ctx.answerCbQuery('Ronde sudah berjalan atau game sudah selesai.', { show_alert: true });
    }
    if (!game.participants || game.participants.length === 0) {
      return ctx.answerCbQuery('Daftar peserta kosong.', { show_alert: true });
    }
    const curRoundNum = Number(game.round_num || 0);
    const gotAgainLock = await claimDaduOnce(`${game.id}:again_r${curRoundNum}`, 60);
    if (!gotAgainLock) {
      return ctx.answerCbQuery('Ronde sudah berjalan atau game sudah selesai.', { show_alert: true });
    }
    const claimAgain = db.prepare(
      "UPDATE dadu_games SET status = 'picking', updated_at = ? WHERE id = ? AND status = 'round_end' AND round_num = ? AND creator_id = ?"
    ).run(Date.now(), Number(game.id), curRoundNum, callerId);
    if (claimAgain.changes !== 1) {
      return ctx.answerCbQuery('Ronde sudah berjalan atau game sudah selesai.', { show_alert: true });
    }
    if (isRemoteStoreConfigured()) {
      await flushDbToRemote().catch(() => {});
    }
    await ctx.answerCbQuery('Mengacak pemain berikutnya...').catch(() => {});
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
    await pickPlayerAndStartRound(ctx.telegram, getDaduGameById(game.id));
  } catch (err) {
    console.error(`[${formatWib()}] dadu_again error:`, sanitizeErr(err, ctx?.telegram?.token));
  }
}

async function handleDaduEndCallback(ctx, gameId) {
  try {
    const game = getDaduGameById(gameId);
    if (!game) return ctx.answerCbQuery('Game dadu tidak ditemukan.', { show_alert: true });
    const callerId = String(ctx.from?.id || '');
    if (!callerId || callerId !== String(game.creator_id || '')) {
      return ctx.answerCbQuery('Cuma pembuat game dadu ini yang bisa klik tombol Selesai ya!', { show_alert: true });
    }
    if (game.status === 'finished' || game.status === 'cancelled') {
      return ctx.answerCbQuery('Game sudah berakhir.', { show_alert: true });
    }
    const claimEnd = db.prepare(
      "UPDATE dadu_games SET status = 'finished', round_ends_at = 0, updated_at = ? WHERE id = ? AND status NOT IN ('finished', 'cancelled') AND creator_id = ?"
    ).run(Date.now(), Number(game.id), callerId);
    if (claimEnd.changes !== 1) {
      return ctx.answerCbQuery('Game sudah berakhir.', { show_alert: true });
    }
    clearGameTimers(game.id);
    await ctx.answerCbQuery('Game dadu selesai!').catch(() => {});
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});

    await finishDaduGameAndAnnounce(ctx.telegram, game, ctx?.telegram?.token || '');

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
  formatWibClock,
  formatRemainingTime,
  buildRegistrationText,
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
  scheduleDaduQStash,
  getActiveDaduGames,
  consumePendingDaduStarts
};
