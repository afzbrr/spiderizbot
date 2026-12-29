const path = require('path');
const axios = require('axios');
const Database = require('better-sqlite3');

const OWNER_ID = String(process.env.OWNER_ID || '6189849073');
const BOT_TOKEN_ID = (() => {
  const raw = String(process.env.BOT_TOKEN || '').split(':')[0].trim();
  return /^\d+$/.test(raw) ? raw : null;
})();
const SERVICE_BOT_USER_IDS = new Set(['777000', '1087968824', '136817688', '42777', ...(BOT_TOKEN_ID ? [BOT_TOKEN_ID] : [])]);
const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
const DB_PATH = process.env.DB_PATH || (IS_VERCEL ? '/tmp/spideriz.db' : path.join(__dirname, '..', 'spideriz.db'));
const DAILY_LIMIT = 100;
const LIMIT_RESET_MS = 24 * 60 * 60 * 1000;

const db = new Database(DB_PATH);
if (!IS_VERCEL) {
  db.pragma('journal_mode = WAL');
}
db.pragma('foreign_keys = ON');

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT,
      push_name TEXT,
      coin INTEGER DEFAULT 50,
      level INTEGER DEFAULT 1,
      limit_count INTEGER DEFAULT 100,
      limit_reset_at INTEGER DEFAULT 0,
      afk_reason TEXT,
      is_banned INTEGER DEFAULT 0,
      total_postingan INTEGER DEFAULT 0,
      total_gift INTEGER DEFAULT 0,
      is_owner INTEGER DEFAULT 0,
      wm_pack TEXT DEFAULT 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot',
      wm_author TEXT DEFAULT 'faiz @istamina',
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT,
      link TEXT,
      member_count INTEGER DEFAULT 0,
      welcome_text TEXT,
      left_text TEXT,
      welcome_on INTEGER DEFAULT 0,
      close_on INTEGER DEFAULT 0,
      open_on INTEGER DEFAULT 0,
      close_text TEXT,
      open_text TEXT,
      antilink INTEGER DEFAULT 0,
      antibadword INTEGER DEFAULT 0,
      antifoto INTEGER DEFAULT 0,
      antistiker INTEGER DEFAULT 0,
      antivideo INTEGER DEFAULT 0,
      antitagsw INTEGER DEFAULT 0,
      badwords TEXT DEFAULT '[]',
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS group_muted (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      muted_at INTEGER,
      PRIMARY KEY (group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS group_banned (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reason TEXT,
      banned_at INTEGER,
      PRIMARY KEY (group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS absen (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT,
      is_owner INTEGER DEFAULT 0,
      note TEXT,
      created_at INTEGER,
      PRIMARY KEY (group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS absen_sessions (
      group_id TEXT PRIMARY KEY,
      title TEXT,
      created_by TEXT,
      is_open INTEGER DEFAULT 1,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS couples (
      group_id TEXT NOT NULL,
      user1_id TEXT NOT NULL,
      user1_name TEXT,
      user2_id TEXT NOT NULL,
      user2_name TEXT,
      date_wib TEXT,
      created_at INTEGER,
      PRIMARY KEY (group_id, user1_id, user2_id)
    );

    CREATE TABLE IF NOT EXISTS anonymous_sessions (
      user_id TEXT PRIMARY KEY,
      partner_id TEXT,
      status TEXT DEFAULT 'waiting',
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS game_sessions (
      chat_id TEXT PRIMARY KEY,
      game_type TEXT,
      question TEXT,
      answer TEXT,
      hint TEXT,
      reward INTEGER DEFAULT 50,
      started_by TEXT,
      data TEXT,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS hbd (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      name TEXT,
      birth_date TEXT NOT NULL,
      last_wished_year INTEGER DEFAULT 0,
      created_at INTEGER,
      UNIQUE(group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS giveaway_drafts (
      user_id TEXT PRIMARY KEY,
      hadiah TEXT DEFAULT '[]',
      syarat TEXT DEFAULT '',
      claim TEXT DEFAULT '',
      duration_text TEXT DEFAULT '',
      end_time_ts INTEGER DEFAULT 0,
      end_time_str TEXT DEFAULT '',
      pdn TEXT DEFAULT '',
      has_pdn INTEGER DEFAULT 0,
      pdn_skipped INTEGER DEFAULT 0,
      pending_step TEXT DEFAULT '',
      pending_hadiah_name TEXT DEFAULT '',
      post_channel TEXT DEFAULT '',
      catatan TEXT DEFAULT '',
      builder_chat_id TEXT DEFAULT '',
      builder_msg_id INTEGER DEFAULT 0,
      prompt_msg_id INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS giveaways (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      giveaway_num INTEGER,
      creator_id TEXT,
      creator_name TEXT,
      chat_id TEXT,
      post_channel TEXT DEFAULT '',
      message_id INTEGER,
      mirror_chat_id TEXT DEFAULT '',
      mirror_message_id INTEGER DEFAULT 0,
      finish_message_id INTEGER DEFAULT 0,
      hadiah TEXT,
      syarat TEXT,
      claim TEXT,
      duration_text TEXT,
      end_time_ts INTEGER,
      end_time_str TEXT,
      catatan TEXT DEFAULT '',
      pdn TEXT,
      has_pdn INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active',
      winners_text TEXT DEFAULT '',
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS giveaway_participants (
      giveaway_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT,
      username TEXT,
      joined_at INTEGER,
      PRIMARY KEY (giveaway_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS gifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id TEXT NOT NULL,
      sender_name TEXT,
      receiver_id TEXT NOT NULL,
      receiver_name TEXT,
      amount INTEGER DEFAULT 1,
      message TEXT,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      name TEXT,
      username TEXT,
      last_seen INTEGER,
      message_count INTEGER DEFAULT 0,
      PRIMARY KEY (group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS group_warns (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      warn_count INTEGER DEFAULT 0,
      last_reason TEXT DEFAULT '',
      updated_at INTEGER,
      PRIMARY KEY (group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS menfess_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER DEFAULT 0,
      parent_id INTEGER DEFAULT 0,
      sender_id TEXT NOT NULL,
      sender_name TEXT DEFAULT '',
      sender_username TEXT DEFAULT '',
      receiver_id TEXT NOT NULL,
      receiver_name TEXT DEFAULT '',
      receiver_username TEXT DEFAULT '',
      alias_from TEXT DEFAULT 'Anonim',
      message TEXT NOT NULL,
      is_reply INTEGER DEFAULT 0,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS menfess_reply_state (
      user_id TEXT PRIMARY KEY,
      menfess_id INTEGER NOT NULL,
      thread_id INTEGER DEFAULT 0,
      target_id TEXT NOT NULL,
      target_username TEXT DEFAULT '',
      target_name TEXT DEFAULT '',
      alias_label TEXT DEFAULT 'Anonim',
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS quiz_drafts (
      user_id TEXT PRIMARY KEY,
      step TEXT NOT NULL DEFAULT 'question',
      question TEXT DEFAULT '',
      options_json TEXT DEFAULT '[]',
      correct_index INTEGER DEFAULT -1,
      target_chat_id TEXT DEFAULT '',
      target_username TEXT DEFAULT '',
      target_title TEXT DEFAULT '',
      target_type TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creator_id TEXT NOT NULL,
      creator_name TEXT DEFAULT '',
      creator_username TEXT DEFAULT '',
      chat_id TEXT NOT NULL,
      chat_username TEXT DEFAULT '',
      chat_title TEXT DEFAULT '',
      chat_type TEXT DEFAULT 'supergroup',
      discussion_chat_id TEXT DEFAULT '',
      message_id INTEGER DEFAULT 0,
      discussion_msg_id INTEGER DEFAULT 0,
      poll_id TEXT DEFAULT '',
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_index INTEGER NOT NULL,
      status TEXT DEFAULT 'active',
      posted_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      finished_at INTEGER DEFAULT 0,
      winner_id TEXT DEFAULT '',
      winner_name TEXT DEFAULT '',
      winner_username TEXT DEFAULT '',
      winner_ms INTEGER DEFAULT 0,
      timeout_announced INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_answers (
      quiz_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT DEFAULT '',
      username TEXT DEFAULT '',
      choice_index INTEGER NOT NULL,
      is_correct INTEGER DEFAULT 0,
      clicked_at INTEGER NOT NULL,
      PRIMARY KEY (quiz_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS tap_emoji_rounds (
      round_id TEXT PRIMARY KEY,
      emoji TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      inline_message_id TEXT DEFAULT '',
      chat_id TEXT DEFAULT '',
      message_id INTEGER DEFAULT 0,
      winner_id TEXT DEFAULT '',
      winner_name TEXT DEFAULT '',
      winner_username TEXT DEFAULT '',
      winner_ms INTEGER DEFAULT 0,
      won_at INTEGER DEFAULT 0,
      won_wib TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS tap_emoji_wins (
      user_id TEXT PRIMARY KEY,
      user_name TEXT DEFAULT '',
      username TEXT DEFAULT '',
      wins INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tap_emoji_session (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      session_started_at INTEGER NOT NULL DEFAULT 0,
      last_played_at INTEGER NOT NULL DEFAULT 0,
      wib_date TEXT DEFAULT '',
      last_winner_id TEXT DEFAULT '',
      last_winner_name TEXT DEFAULT '',
      last_winner_username TEXT DEFAULT '',
      last_streak INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS dadu_drafts (
      user_id TEXT PRIMARY KEY,
      step TEXT NOT NULL DEFAULT 'target',
      target_chat_id TEXT DEFAULT '',
      target_username TEXT DEFAULT '',
      target_title TEXT DEFAULT '',
      target_type TEXT DEFAULT '',
      linked_chat_id TEXT DEFAULT '',
      duration_min INTEGER DEFAULT 0,
      claim_target TEXT DEFAULT '',
      note_text TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dadu_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creator_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      chat_username TEXT DEFAULT '',
      chat_title TEXT DEFAULT '',
      chat_type TEXT DEFAULT 'supergroup',
      discussion_chat_id TEXT DEFAULT '',
      reg_message_id INTEGER DEFAULT 0,
      announce_message_id INTEGER DEFAULT 0,
      discussion_msg_id INTEGER DEFAULT 0,
      participants_json TEXT DEFAULT '[]',
      duration_min INTEGER DEFAULT 1,
      reg_ends_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'registering',
      current_player_id TEXT DEFAULT '',
      current_player_name TEXT DEFAULT '',
      current_player_username TEXT DEFAULT '',
      target_number INTEGER DEFAULT 0,
      attempts_left INTEGER DEFAULT 3,
      round_ends_at INTEGER DEFAULT 0,
      round_num INTEGER DEFAULT 0,
      winners_json TEXT DEFAULT '[]',
      picked_ids_json TEXT DEFAULT '[]',
      max_rounds INTEGER DEFAULT 0,
      claim_target TEXT DEFAULT '',
      note_text TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dadu_points (
      user_id TEXT PRIMARY KEY,
      user_name TEXT DEFAULT '',
      username TEXT DEFAULT '',
      points INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      name TEXT DEFAULT 'Channel Telegram',
      username TEXT DEFAULT '',
      link TEXT DEFAULT '',
      member_count INTEGER DEFAULT 0,
      created_at INTEGER,
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS removed_chats (
      id TEXT PRIMARY KEY,
      kind TEXT DEFAULT 'group',
      removed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS group_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id TEXT NOT NULL,
      group_name TEXT,
      requester_id TEXT NOT NULL,
      requester_name TEXT,
      requester_username TEXT,
      bot_is_admin INTEGER DEFAULT 0,
      status TEXT DEFAULT 'pending',
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      user_name TEXT,
      username TEXT,
      item_type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      price INTEGER NOT NULL,
      status TEXT DEFAULT 'pending',
      receipt_ref TEXT DEFAULT '',
      receipt_hash TEXT DEFAULT '',
      verified_by TEXT DEFAULT '',
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS event_invites (
      invited_id TEXT PRIMARY KEY,
      inviter_id TEXT NOT NULL,
      invited_name TEXT,
      invited_username TEXT,
      menu_used INTEGER DEFAULT 0,
      games_played INTEGER DEFAULT 0,
      event_id INTEGER DEFAULT 1,
      blocked_removed INTEGER DEFAULT 0,
      created_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_event_invites_inviter ON event_invites(inviter_id);

    CREATE TABLE IF NOT EXISTS event_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT,
      status TEXT DEFAULT 'active',
      started_at INTEGER,
      ended_at INTEGER,
      total_invited INTEGER DEFAULT 0,
      total_valid INTEGER DEFAULT 0,
      total_invalid INTEGER DEFAULT 0,
      winner_summary TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS pengaduan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT DEFAULT 'Pengguna',
      username TEXT DEFAULT '',
      content TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      owner_reply TEXT DEFAULT '',
      user_feedback TEXT DEFAULT '',
      owner_msg_id INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pengaduan_type_status ON pengaduan(type, status);

    CREATE TABLE IF NOT EXISTS daget (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creator_id TEXT NOT NULL,
      creator_name TEXT DEFAULT 'Pengguna',
      creator_username TEXT DEFAULT '',
      dana_url TEXT NOT NULL,
      max_slots INTEGER NOT NULL,
      required_channel TEXT DEFAULT '',
      required_channel_label TEXT DEFAULT '',
      status TEXT DEFAULT 'active',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daget_claims (
      daget_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT DEFAULT 'Pengguna',
      username TEXT DEFAULT '',
      claim_slot INTEGER DEFAULT 0,
      chat_id TEXT DEFAULT '',
      message_id INTEGER DEFAULT 0,
      opened_at INTEGER DEFAULT 0,
      claimed_at INTEGER NOT NULL,
      PRIMARY KEY (daget_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS daget_bans (
      user_id TEXT PRIMARY KEY,
      user_name TEXT DEFAULT 'Pengguna',
      username TEXT DEFAULT '',
      banned_by TEXT DEFAULT '',
      daget_id INTEGER DEFAULT 0,
      reason TEXT DEFAULT '',
      banned_until INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const ensureColumn = (table, col, def) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (!cols.includes(col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  };
  ensureColumn('users', 'wm_pack', "TEXT DEFAULT 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot'");
  ensureColumn('users', 'wm_author', "TEXT DEFAULT 'faiz @istamina'");
  ensureColumn('users', 'limit_count', 'INTEGER DEFAULT 100');
  ensureColumn('users', 'limit_reset_at', 'INTEGER DEFAULT 0');
  ensureColumn('users', 'is_bot', 'INTEGER DEFAULT 0');
  ensureColumn('users', 'used_private', 'INTEGER DEFAULT 0');
  ensureColumn('users', 'used_group', 'INTEGER DEFAULT 0');
  ensureColumn('groups', 'link', 'TEXT');
  ensureColumn('groups', 'member_count', 'INTEGER DEFAULT 0');
  ensureColumn('groups', 'is_approved', 'INTEGER DEFAULT 0');
  ensureColumn('hbd', 'last_wished_year', 'INTEGER DEFAULT 0');
  ensureColumn('orders', 'receipt_ref', "TEXT DEFAULT ''");
  ensureColumn('orders', 'receipt_hash', "TEXT DEFAULT ''");
  ensureColumn('orders', 'verified_by', "TEXT DEFAULT ''");
  ensureColumn('giveaway_drafts', 'pending_step', "TEXT DEFAULT ''");
  ensureColumn('giveaway_drafts', 'pending_hadiah_name', "TEXT DEFAULT ''");
  ensureColumn('giveaway_drafts', 'post_channel', "TEXT DEFAULT ''");
  ensureColumn('event_invites', 'menu_used', 'INTEGER DEFAULT 0');
  ensureColumn('event_invites', 'games_played', 'INTEGER DEFAULT 0');
  ensureColumn('event_invites', 'event_id', 'INTEGER DEFAULT 1');
  ensureColumn('event_invites', 'blocked_removed', 'INTEGER DEFAULT 0');
  ensureColumn('giveaway_drafts', 'catatan', "TEXT DEFAULT ''");
  ensureColumn('giveaway_drafts', 'builder_chat_id', "TEXT DEFAULT ''");
  ensureColumn('giveaway_drafts', 'builder_msg_id', 'INTEGER DEFAULT 0');
  ensureColumn('giveaway_drafts', 'prompt_msg_id', 'INTEGER DEFAULT 0');
  ensureColumn('pengaduan', 'user_feedback', "TEXT DEFAULT ''");
  ensureColumn('giveaways', 'post_channel', "TEXT DEFAULT ''");
  ensureColumn('giveaways', 'mirror_chat_id', "TEXT DEFAULT ''");
  ensureColumn('giveaways', 'mirror_message_id', 'INTEGER DEFAULT 0');
  ensureColumn('giveaways', 'finish_message_id', 'INTEGER DEFAULT 0');
  ensureColumn('giveaways', 'finish_pinned_at', 'INTEGER DEFAULT 0');
  ensureColumn('quizzes', 'poll_id', "TEXT DEFAULT ''");
  ensureColumn('dadu_games', 'winners_json', "TEXT DEFAULT '[]'");
  ensureColumn('dadu_games', 'picked_ids_json', "TEXT DEFAULT '[]'");
  ensureColumn('dadu_games', 'max_rounds', 'INTEGER DEFAULT 0');
  ensureColumn('dadu_games', 'claim_target', "TEXT DEFAULT ''");
  ensureColumn('dadu_games', 'note_text', "TEXT DEFAULT ''");
  ensureColumn('dadu_drafts', 'duration_min', 'INTEGER DEFAULT 0');
  ensureColumn('dadu_drafts', 'claim_target', "TEXT DEFAULT ''");
  ensureColumn('dadu_drafts', 'note_text', "TEXT DEFAULT ''");
  ensureColumn('giveaways', 'catatan', "TEXT DEFAULT ''");
  ensureColumn('daget_claims', 'claim_slot', 'INTEGER DEFAULT 0');
  ensureColumn('daget_claims', 'chat_id', "TEXT DEFAULT ''");
  ensureColumn('daget_claims', 'message_id', 'INTEGER DEFAULT 0');
  ensureColumn('daget_claims', 'opened_at', 'INTEGER DEFAULT 0');
  ensureColumn('daget', 'required_channel', "TEXT DEFAULT ''");
  ensureColumn('daget', 'required_channel_label', "TEXT DEFAULT ''");

  // Clean up malformed / non-user / bot / channel rows from earlier runs
  db.prepare(`
    DELETE FROM users
    WHERE id != ?
      AND (
        id NOT GLOB '[0-9]*'
        OR CAST(id AS INTEGER) <= 0
        OR id IN ('777000', '1087968824', '136817688', '42777')
        OR is_bot = 1
        OR LOWER(COALESCE(push_name, '')) LIKE '%bot'
      )
  `).run(OWNER_ID);
  db.prepare(`DELETE FROM groups WHERE id NOT GLOB '-[0-9]*'`).run();

  const now = Date.now();
  db.prepare(`
    INSERT OR IGNORE INTO users (id, name, push_name, coin, level, limit_count, limit_reset_at, is_owner, is_bot, created_at)
    VALUES (?, 'faiz', 'istamina', 50, 1, 100, ?, 1, 0, ?)
  `).run(OWNER_ID, now, now);

  db.prepare(`
    UPDATE users SET is_owner = 1, is_bot = 0 WHERE id = ?
  `).run(OWNER_ID);

  // One-time reset so previous events, invites, and custom event text start fresh at 0 events (#1 next)
  const resetRow = db.prepare("SELECT value FROM settings WHERE key = 'event_reset_v2'").get();
  if (!resetRow || resetRow.value !== '1') {
    db.prepare('DELETE FROM event_invites').run();
    db.prepare('DELETE FROM event_history').run();
    try {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'event_history'").run();
    } catch (_) {}
    const ts = Date.now();
    const setKv = db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    setKv.run('event_active', '0', ts);
    setKv.run('event_visible', '0', ts);
    setKv.run('current_event_id', '', ts);
    setKv.run('event_text', '', ts);
    setKv.run('event_reset_v2', '1', ts);
  }

  // One-time reset so DANA Kaget creation starts fresh from ID #1
  const dagetResetRow = db.prepare("SELECT value FROM settings WHERE key = 'daget_reset_v1'").get();
  if (!dagetResetRow || dagetResetRow.value !== '1') {
    db.prepare('DELETE FROM daget_claims').run();
    db.prepare('DELETE FROM daget').run();
    try {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'daget'").run();
    } catch (_) {}
    const ts = Date.now();
    db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES ('daget_reset_v1', '1', ?)
      ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at
    `).run(ts);
  }
}

initDb();

function normalizeScalarId(rawId) {
  if (rawId && typeof rawId === 'object' && rawId.id !== undefined) {
    return String(rawId.id).trim();
  }
  return String(rawId ?? '').trim();
}

function isRealTelegramUser(id, profile = {}) {
  const uid = normalizeScalarId(id);
  if (!/^\d+$/.test(uid)) return false;
  if (Number(uid) <= 0) return false;
  if (uid === OWNER_ID) return true;
  if (SERVICE_BOT_USER_IDS.has(uid)) return false;
  if (profile && (profile.is_bot === true || profile.is_bot === 1)) return false;
  if (profile && ['channel', 'group', 'supergroup'].includes(String(profile.type || '').toLowerCase())) return false;
  const uname = String((profile && (profile.username || profile.push_name)) || '').replace(/^@+/, '').trim().toLowerCase();
  if (uname && uname.endsWith('bot')) return false;
  return true;
}

function isValidTelegramGroupId(groupId) {
  const gid = normalizeScalarId(groupId);
  return /^-\d+$/.test(gid);
}

function getWibParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    year: Number(parts.year),
    month: parts.month,
    day: parts.day,
    hour,
    minute: parts.minute,
    second: parts.second,
    ddmm: `${parts.day}-${parts.month}`,
    ddmmyyyy: `${parts.day}-${parts.month}-${parts.year}`,
    yyyymmdd: `${parts.year}-${parts.month}-${parts.day}`,
    timeStr: `${hour}:${parts.minute}:${parts.second}`
  };
}

function formatWib(date = new Date()) {
  return date.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';
}

function getUser(id, profile = {}) {
  const safeProfile = profile && typeof profile === 'object' ? profile : {};
  const uid = normalizeScalarId(id);
  const isOwnerUser = uid === OWNER_ID;
  const now = Date.now();

  const profileFullName = (safeProfile.name || [safeProfile.first_name, safeProfile.last_name].filter(Boolean).join(' ') || '').trim();
  const incomingName = profileFullName || (isOwnerUser ? 'faiz' : 'Pengguna');
  const incomingPushName = String(safeProfile.username || safeProfile.push_name || (isOwnerUser ? 'istamina' : '')).replace(/^@+/, '').trim();

  // Never persist bots, channels, or malformed IDs into users table
  if (!isRealTelegramUser(uid, { ...safeProfile, push_name: incomingPushName })) {
    return {
      id: uid,
      name: incomingName,
      push_name: incomingPushName,
      coin: 50,
      level: 1,
      limit_count: DAILY_LIMIT,
      limit_reset_at: now,
      afk_reason: null,
      is_banned: 0,
      total_postingan: 0,
      total_gift: 0,
      is_owner: 0,
      is_bot: 1,
      used_private: 0,
      used_group: 0,
      wm_pack: 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot',
      wm_author: 'faiz @istamina',
      created_at: now
    };
  }

  let user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);

  if (!user) {
    db.prepare(`
      INSERT INTO users (id, name, push_name, coin, level, limit_count, limit_reset_at, is_owner, is_bot, created_at)
      VALUES (?, ?, ?, 50, 1, ?, ?, ?, 0, ?)
    `).run(uid, incomingName, incomingPushName, DAILY_LIMIT, now, isOwnerUser ? 1 : 0, now);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  } else {
    const nextName = profileFullName || user.name || (isOwnerUser ? 'faiz' : 'Pengguna');
    const nextPush = incomingPushName || user.push_name || '';
    const nextOwner = isOwnerUser ? 1 : user.is_owner;
    if (nextName !== user.name || nextPush !== user.push_name || nextOwner !== user.is_owner || user.is_bot !== 0) {
      db.prepare('UPDATE users SET name = ?, push_name = ?, is_owner = ?, is_bot = 0 WHERE id = ?')
        .run(nextName, nextPush, nextOwner, uid);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    }

    // Check 24-hour limit reset
    const lastReset = Number(user.limit_reset_at || 0);
    if (!lastReset) {
      db.prepare('UPDATE users SET limit_reset_at = ?, limit_count = COALESCE(limit_count, 100) WHERE id = ?')
        .run(now, uid);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    } else if (now - lastReset >= LIMIT_RESET_MS) {
      const nextLimit = Math.max(Number(user.limit_count || 0), DAILY_LIMIT);
      db.prepare('UPDATE users SET limit_count = ?, limit_reset_at = ? WHERE id = ?')
        .run(nextLimit, now, uid);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    }
  }
  return user;
}

function getUserByUsername(username) {
  const clean = String(username || '').trim().replace(/^@+/, '').toLowerCase();
  if (!clean) return null;
  const userRow = db.prepare('SELECT * FROM users WHERE LOWER(push_name) = ? LIMIT 1').get(clean);
  if (userRow) return userRow;
  const gmRow = db.prepare('SELECT user_id AS id, name, username AS push_name FROM group_members WHERE LOWER(username) = ? LIMIT 1').get(clean);
  return gmRow || null;
}

function addCoin(userId, amount = 1) {
  const user = getUser(userId);
  const newCoin = Math.max(0, (Number(user.coin) || 0) + Number(amount));
  const oldLevel = Number(user.level) || 1;
  const computedLevel = Math.max(oldLevel, Math.floor(newCoin / 100) + 1);
  const leveledUp = computedLevel > oldLevel;

  db.prepare('UPDATE users SET coin = ?, level = ? WHERE id = ?').run(newCoin, computedLevel, String(userId));
  return { coin: newCoin, level: computedLevel, leveledUp };
}

function useLimit(userId, amount = 1) {
  const uid = String(userId);
  const user = getUser(uid);
  if (uid === OWNER_ID || user.is_owner === 1) {
    return { ok: true, remaining: Number(user.limit_count ?? DAILY_LIMIT) };
  }
  const current = Number(user.limit_count ?? DAILY_LIMIT);
  if (current < amount) {
    return { ok: false, remaining: current };
  }
  const next = current - amount;
  db.prepare('UPDATE users SET limit_count = ? WHERE id = ?').run(next, uid);
  return { ok: true, remaining: next };
}

function addLimit(userId, amount) {
  const uid = String(userId);
  const user = getUser(uid);
  const next = Math.max(0, Number(user.limit_count ?? 0) + Number(amount));
  db.prepare('UPDATE users SET limit_count = ? WHERE id = ?').run(next, uid);
  return next;
}

function addCoinDirect(userId, amount) {
  const uid = String(userId);
  const user = getUser(uid);
  const next = Math.max(0, Number(user.coin ?? 0) + Number(amount));
  db.prepare('UPDATE users SET coin = ? WHERE id = ?').run(next, uid);
  return next;
}

function incrementPostingan(userId, profile = {}) {
  if (!isRealTelegramUser(userId, profile)) return;
  getUser(userId, profile);
  db.prepare('UPDATE users SET total_postingan = COALESCE(total_postingan, 0) + 1 WHERE id = ?').run(normalizeScalarId(userId));
}

function markUserChatUsage(userId, chatType = 'private', profile = {}, countActivity = true) {
  if (!isRealTelegramUser(userId, profile)) return null;
  const uid = normalizeScalarId(userId);
  const user = getUser(uid, profile);
  const isPriv = chatType === 'private';
  const isGrp = chatType === 'group' || chatType === 'supergroup';
  db.prepare(`
    UPDATE users SET
      used_private = CASE WHEN ? THEN 1 ELSE COALESCE(used_private, 0) END,
      used_group = CASE WHEN ? THEN 1 ELSE COALESCE(used_group, 0) END,
      total_postingan = COALESCE(total_postingan, 0) + ?
    WHERE id = ?
  `).run(isPriv ? 1 : 0, isGrp ? 1 : 0, countActivity ? 1 : 0, uid);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(uid) || user;
}

function setUserAfk(userId, reason) {
  if (!isRealTelegramUser(userId)) return;
  getUser(userId);
  db.prepare('UPDATE users SET afk_reason = ? WHERE id = ?').run(reason, normalizeScalarId(userId));
}

function clearUserAfk(userId) {
  db.prepare('UPDATE users SET afk_reason = NULL WHERE id = ?').run(normalizeScalarId(userId));
}

function setUserWm(userId, pack, author) {
  if (!isRealTelegramUser(userId)) return;
  getUser(userId);
  db.prepare('UPDATE users SET wm_pack = ?, wm_author = ? WHERE id = ?').run(pack, author, normalizeScalarId(userId));
}

function getGroup(groupId, name = '', link = null, memberCount = null) {
  const gid = normalizeScalarId(groupId);
  if (!isValidTelegramGroupId(gid)) {
    return {
      id: gid,
      name: name || 'Grup Telegram',
      link: link || '',
      member_count: memberCount || 0,
      is_approved: 0,
      created_at: Date.now()
    };
  }
  let group = db.prepare('SELECT * FROM groups WHERE id = ?').get(gid);
  const now = Date.now();
  if (!group) {
    if (isChatRemoved(gid)) {
      return {
        id: gid,
        name: name || 'Grup Telegram',
        link: link || '',
        member_count: memberCount || 0,
        is_approved: 0,
        created_at: now
      };
    }
    db.prepare(`
      INSERT INTO groups (id, name, link, member_count, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(gid, name || 'Grup Telegram', link || '', memberCount || 0, now);
    group = db.prepare('SELECT * FROM groups WHERE id = ?').get(gid);
  } else {
    const nextName = name || group.name;
    const nextLink = link !== null ? link : group.link;
    const nextCount = memberCount !== null ? memberCount : group.member_count;
    if (nextName !== group.name || nextLink !== group.link || nextCount !== group.member_count) {
      db.prepare('UPDATE groups SET name = ?, link = ?, member_count = ? WHERE id = ?')
        .run(nextName, nextLink, nextCount, gid);
      group = db.prepare('SELECT * FROM groups WHERE id = ?').get(gid);
    }
  }
  return group;
}

function clearRemovedChat(chatId) {
  const cid = normalizeScalarId(chatId);
  if (!cid) return;
  try {
    db.prepare('DELETE FROM removed_chats WHERE id = ?').run(cid);
  } catch (_) {}
}

function deleteGroupRecord(groupId) {
  const gid = normalizeScalarId(groupId);
  db.prepare('DELETE FROM groups WHERE id = ?').run(gid);
  try {
    db.prepare(
      "INSERT INTO removed_chats (id, kind, removed_at) VALUES (?, 'group', ?) ON CONFLICT(id) DO UPDATE SET kind = 'group', removed_at = excluded.removed_at"
    ).run(gid, Date.now());
  } catch (_) {}
}

function upsertChannel(channelId, name = 'Channel Telegram', username = '', link = '', memberCount = null) {
  const cid = normalizeScalarId(channelId);
  if (!cid || !/^-\d+$/.test(cid)) return null;
  if (isChatRemoved(cid)) return null;
  const now = Date.now();
  const cleanUname = String(username || '').replace(/^@+/, '').trim();
  const resolvedLink = link || (cleanUname ? `https://t.me/${cleanUname}` : '');
  const existing = db.prepare('SELECT * FROM channels WHERE id = ?').get(cid);
  if (!existing) {
    db.prepare(
      'INSERT INTO channels (id, name, username, link, member_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(cid, String(name || 'Channel Telegram').trim(), cleanUname, resolvedLink, Number(memberCount ?? 0), now, now);
  } else {
    const nextName = name ? String(name).trim() : (existing.name || 'Channel Telegram');
    const nextUname = cleanUname || existing.username || '';
    const nextLink = resolvedLink || existing.link || (nextUname ? `https://t.me/${nextUname}` : '');
    const nextCount = memberCount !== null && memberCount !== undefined ? Number(memberCount) : Number(existing.member_count || 0);
    db.prepare(
      'UPDATE channels SET name = ?, username = ?, link = ?, member_count = ?, updated_at = ? WHERE id = ?'
    ).run(nextName, nextUname, nextLink, nextCount, now, cid);
  }
  return db.prepare('SELECT * FROM channels WHERE id = ?').get(cid);
}

function getAllChannels() {
  return db.prepare('SELECT * FROM channels WHERE id NOT IN (SELECT id FROM removed_chats) ORDER BY member_count DESC, created_at ASC').all();
}

function deleteChannelRecord(channelId) {
  const cid = normalizeScalarId(channelId);
  db.prepare('DELETE FROM channels WHERE id = ?').run(cid);
  try {
    db.prepare(
      "INSERT INTO removed_chats (id, kind, removed_at) VALUES (?, 'channel', ?) ON CONFLICT(id) DO UPDATE SET kind = 'channel', removed_at = excluded.removed_at"
    ).run(cid, Date.now());
  } catch (_) {}
}

function isChatRemoved(chatId) {
  const cid = normalizeScalarId(chatId);
  if (!cid) return false;
  try {
    return Boolean(db.prepare('SELECT 1 FROM removed_chats WHERE id = ?').get(cid));
  } catch (_) {
    return false;
  }
}

function normalizeChatQuery(rawQuery) {
  const raw = String(rawQuery || '').trim();
  const slug = raw
    .replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '')
    .replace(/^@+/, '')
    .split(/[?#]/)[0]
    .trim()
    .replace(/\/+$/, '');
  return { raw, lower: raw.toLowerCase(), slug, slugLower: slug.toLowerCase() };
}

function findGroupByQuery(rawQuery) {
  const q = normalizeChatQuery(rawQuery);
  if (!q.raw) return null;
  const groups = getAllGroups();
  if (/^-?\d+$/.test(q.raw)) {
    const exactId = groups.find((g) => String(g.id) === q.raw);
    if (exactId) return exactId;
  }
  const byLinkExact = groups.find((g) => {
    const link = String(g.link || '').toLowerCase();
    if (!link) return false;
    const linkSlug = link.replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '').replace(/\/+$/, '');
    return link === q.lower || (q.slugLower && (linkSlug === q.slugLower || link.includes(q.slugLower)));
  });
  if (byLinkExact) return byLinkExact;
  const byNameExact = groups.find((g) => String(g.name || '').trim().toLowerCase() === q.lower);
  if (byNameExact) return byNameExact;
  return groups.find((g) => String(g.name || '').trim().toLowerCase().includes(q.lower)) || null;
}

function findChannelByQuery(rawQuery) {
  const q = normalizeChatQuery(rawQuery);
  if (!q.raw) return null;
  const channels = getAllChannels();
  if (/^-?\d+$/.test(q.raw)) {
    const exactId = channels.find((c) => String(c.id) === q.raw);
    if (exactId) return exactId;
  }
  const byUname = channels.find((c) => {
    const uname = String(c.username || '').replace(/^@+/, '').toLowerCase();
    return uname && uname === q.slugLower;
  });
  if (byUname) return byUname;
  const byLink = channels.find((c) => {
    const link = String(c.link || '').toLowerCase();
    if (!link) return false;
    const linkSlug = link.replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '').replace(/\/+$/, '');
    return link === q.lower || (q.slugLower && (linkSlug === q.slugLower || link.includes(q.slugLower)));
  });
  if (byLink) return byLink;
  const byNameExact = channels.find((c) => String(c.name || '').trim().toLowerCase() === q.lower);
  if (byNameExact) return byNameExact;
  return channels.find((c) => String(c.name || '').trim().toLowerCase().includes(q.lower)) || null;
}

function updateGroupField(groupId, field, value) {
  const allowed = [
    'name', 'link', 'member_count', 'welcome_text', 'left_text',
    'welcome_on', 'close_on', 'open_on', 'close_text', 'open_text',
    'antilink', 'antibadword', 'antifoto', 'antistiker', 'antivideo',
    'antitagsw', 'badwords'
  ];
  if (!allowed.includes(field)) return false;
  getGroup(groupId);
  db.prepare(`UPDATE groups SET ${field} = ? WHERE id = ?`).run(value, String(groupId));
  return true;
}

function trackGroupMember(groupId, user) {
  if (!user || user.is_bot) return;
  const uid = String(user.id);
  if (uid === '1087968824' || uid === '136817688' || uid === '777000') return;
  const gid = String(groupId);
  const isOwnerUser = uid === OWNER_ID;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || (isOwnerUser ? 'faiz' : 'User');
  const username = user.username || (isOwnerUser ? 'istamina' : '');
  const now = Date.now();

  db.prepare(`
    INSERT INTO group_members (group_id, user_id, name, username, last_seen, message_count)
    VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT(group_id, user_id) DO UPDATE SET
      name = excluded.name,
      username = excluded.username,
      last_seen = excluded.last_seen,
      message_count = group_members.message_count + 1
  `).run(gid, uid, name, username, now);
}

function upsertPassiveGroupMember(groupId, user) {
  if (!user || user.is_bot) return;
  const uid = String(user.id);
  if (!/^\d+$/.test(uid) || uid === '1087968824' || uid === '136817688' || uid === '777000') return;
  const gid = String(groupId);
  const isOwnerUser = uid === OWNER_ID;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || (isOwnerUser ? 'faiz' : 'User');
  const username = user.username || (isOwnerUser ? 'istamina' : '');

  db.prepare(`
    INSERT INTO group_members (group_id, user_id, name, username, last_seen, message_count)
    VALUES (?, ?, ?, ?, 0, 0)
    ON CONFLICT(group_id, user_id) DO UPDATE SET
      name = CASE WHEN excluded.name != '' THEN excluded.name ELSE group_members.name END,
      username = CASE WHEN excluded.username != '' THEN excluded.username ELSE group_members.username END
  `).run(gid, uid, name, username);
}

function removeGroupMember(groupId, userId) {
  db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(String(groupId), String(userId));
}

function getGroupMembers(groupId) {
  return db.prepare(`
    SELECT * FROM group_members
    WHERE group_id = ? AND user_id NOT IN ('1087968824', '136817688', '777000')
    ORDER BY last_seen DESC
  `).all(String(groupId));
}

function getAllDiscoverableGroupMembers(groupId, excludeBotId = null) {
  const gid = String(groupId);
  const excluded = new Set(['1087968824', '136817688', '777000']);
  if (excludeBotId) excluded.add(String(excludeBotId));

  const map = new Map();
  const addRow = (userId, name, username = '') => {
    const uid = String(userId || '').trim();
    if (!/^\d+$/.test(uid) || excluded.has(uid)) return;
    if (!map.has(uid)) {
      map.set(uid, {
        user_id: uid,
        name: uid === OWNER_ID ? 'faiz' : (String(name || '').trim() || (username ? `@${username}` : 'Member')),
        username: String(username || '').trim()
      });
    }
  };

  for (const m of db.prepare('SELECT user_id, name, username FROM group_members WHERE group_id = ?').all(gid)) {
    addRow(m.user_id, m.name, m.username);
  }
  for (const h of db.prepare('SELECT user_id, name, username FROM hbd WHERE group_id = ?').all(gid)) {
    addRow(h.user_id, h.name, h.username);
  }
  for (const a of db.prepare('SELECT user_id, user_name FROM absen WHERE group_id = ?').all(gid)) {
    addRow(a.user_id, a.user_name, '');
  }
  for (const c of db.prepare('SELECT user1_id, user1_name, user2_id, user2_name FROM couples WHERE group_id = ?').all(gid)) {
    addRow(c.user1_id, c.user1_name, '');
    addRow(c.user2_id, c.user2_name, '');
  }

  return Array.from(map.values());
}

function getAllUsers() {
  return db.prepare('SELECT * FROM users').all().filter(u => isRealTelegramUser(u.id, u));
}

function getAllGroups() {
  return db.prepare('SELECT * FROM groups WHERE id NOT IN (SELECT id FROM removed_chats)').all().filter(g => isValidTelegramGroupId(g.id));
}

function getTopUsers(limit = 50) {
  const rows = db.prepare(`
    SELECT * FROM users
    ORDER BY is_owner DESC, coin DESC, total_postingan DESC, level DESC, created_at ASC
  `).all();
  return rows.filter(u => isRealTelegramUser(u.id, u)).slice(0, limit);
}

function getTopLimitUsers(limit = 20) {
  const rows = db.prepare(`
    SELECT * FROM users
    WHERE id != ? AND is_owner != 1
    ORDER BY limit_count DESC, level DESC, coin DESC
  `).all(OWNER_ID);
  return rows.filter(u => isRealTelegramUser(u.id, u)).slice(0, limit);
}

function getTopCoinUsers(limit = 20) {
  const rows = db.prepare(`
    SELECT * FROM users
    WHERE id != ? AND is_owner != 1
    ORDER BY coin DESC, level DESC, total_postingan DESC
  `).all(OWNER_ID);
  return rows.filter(u => isRealTelegramUser(u.id, u)).slice(0, limit);
}

function getAllPrivateUsers() {
  return getAllUsers().filter(u => Number(u.used_private || 0) === 1);
}

function getAllGroupUsers() {
  return getAllUsers().filter(u => Number(u.used_group || 0) === 1);
}

const EVENT_MIN_GAMES = 5;
const EVENT_MIN_COIN = 500;

function getCurrentEventId(createIfMissing = false) {
  const stored = Number(getSetting('current_event_id', '') || 0);
  if (stored > 0) {
    const row = db.prepare('SELECT id FROM event_history WHERE id = ?').get(stored);
    if (row) return row.id;
  }
  const active = db.prepare("SELECT id FROM event_history WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
  if (active) {
    setSetting('current_event_id', String(active.id));
    return active.id;
  }
  if (createIfMissing) {
    const ev = startNewOrResumeEvent('Event Undang Teman');
    return ev.id;
  }
  return 0;
}

function getCurrentEvent() {
  const storedId = Number(getSetting('current_event_id', '') || 0);
  if (storedId > 0) {
    const row = db.prepare('SELECT * FROM event_history WHERE id = ?').get(storedId);
    if (row) return row;
  }
  return db.prepare('SELECT * FROM event_history ORDER BY id DESC LIMIT 1').get() || null;
}

function getEventHistory(limit = 10) {
  return db.prepare('SELECT * FROM event_history ORDER BY id DESC LIMIT ?').all(Number(limit) || 10);
}

function startNewOrResumeEvent(title = 'Event Undang Teman') {
  const existingActive = db.prepare("SELECT * FROM event_history WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
  if (existingActive) {
    setSetting('event_active', '1');
    setSetting('event_visible', '1');
    setSetting('current_event_id', String(existingActive.id));
    return { ...existingActive, resumed: true };
  }
  const res = db.prepare(`
    INSERT INTO event_history (title, status, started_at, ended_at, total_invited, total_valid, total_invalid, winner_summary)
    VALUES (?, 'active', ?, 0, 0, 0, 0, '')
  `).run(String(title || 'Event Undang Teman').slice(0, 120), Date.now());
  const ev = db.prepare('SELECT * FROM event_history WHERE id = ?').get(res.lastInsertRowid);
  setSetting('event_active', '1');
  setSetting('event_visible', '1');
  setSetting('current_event_id', String(ev.id));
  return { ...ev, resumed: false };
}

function hideEventFromUsers() {
  setSetting('event_visible', '0');
  const current = getCurrentEvent();
  const active = current && current.status === 'active' && getSetting('event_active', '0') === '1';
  return { ok: true, hasActiveEvent: Boolean(active), event: current || null };
}

function resetAllEvents() {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM event_invites').run();
    db.prepare('DELETE FROM event_history').run();
    try {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'event_history'").run();
    } catch (_) {}
    setSetting('event_active', '0');
    setSetting('event_visible', '0');
    setSetting('current_event_id', '');
    setSetting('event_text', '');
    setSetting('event_reset_v2', '1');
  });
  tx();
  return { ok: true };
}

function snapshotEventSummary(eventId) {
  const eid = Number(eventId || 0);
  if (eid <= 0) return null;
  const stats = getEventInviteStats(eid);
  const lb = getInviteLeaderboard(eid);
  const winner = lb.length > 0
    ? `${lb[0].name}${lb[0].push_name ? ` (@${lb[0].push_name})` : ''} — ${lb[0].valid_count} teman sah`
    : 'Belum ada teman sah';
  return { ...stats, winner };
}

function finishCurrentEvent() {
  const storedId = Number(getSetting('current_event_id', '') || 0);
  const ev = storedId > 0
    ? db.prepare('SELECT * FROM event_history WHERE id = ?').get(storedId)
    : db.prepare("SELECT * FROM event_history WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
  setSetting('event_active', '0');
  setSetting('event_visible', '0');
  setSetting('current_event_id', '');
  if (!ev) return { ok: false, stats: { totalInvited: 0, totalValid: 0, totalInvalid: 0, winner: 'Belum ada teman sah' } };
  const snap = snapshotEventSummary(ev.id);
  db.prepare(`
    UPDATE event_history
    SET status = 'finished', ended_at = ?, total_invited = ?, total_valid = ?, total_invalid = ?, winner_summary = ?
    WHERE id = ?
  `).run(Date.now(), snap.totalInvited, snap.totalValid, snap.totalInvalid, snap.winner, ev.id);
  return {
    ok: true,
    event: db.prepare('SELECT * FROM event_history WHERE id = ?').get(ev.id),
    stats: snap
  };
}

function deleteCurrentEvent(targetEventId = null) {
  const storedId = Number(getSetting('current_event_id', '') || 0);
  let ev = null;
  if (targetEventId !== null && targetEventId !== undefined && String(targetEventId).trim() !== '') {
    const parsedId = Number(String(targetEventId).trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return { ok: false, invalidId: true, event: null, stats: null };
    }
    ev = db.prepare('SELECT * FROM event_history WHERE id = ?').get(parsedId);
    if (!ev) {
      return { ok: false, notFound: true, eventId: parsedId, event: null, stats: null };
    }
  } else {
    ev = storedId > 0
      ? db.prepare('SELECT * FROM event_history WHERE id = ?').get(storedId)
      : db.prepare("SELECT * FROM event_history WHERE status IN ('active', 'finished') ORDER BY id DESC LIMIT 1").get();
  }
  if (!ev) return { ok: false, event: null, stats: null };

  const wasActiveOrCurrent = ev.status === 'active' || storedId === Number(ev.id);
  if (wasActiveOrCurrent) {
    setSetting('event_active', '0');
    setSetting('event_visible', '0');
    setSetting('current_event_id', '');
  }

  const snap = snapshotEventSummary(ev.id);
  db.prepare(`
    UPDATE event_history
    SET status = 'finished',
        ended_at = CASE WHEN ended_at > 0 THEN ended_at ELSE ? END,
        total_invited = ?,
        total_valid = ?,
        total_invalid = ?,
        winner_summary = ?
    WHERE id = ?
  `).run(Date.now(), snap.totalInvited, snap.totalValid, snap.totalInvalid, snap.winner, ev.id);
  return {
    ok: true,
    wasActiveOrCurrent,
    event: db.prepare('SELECT * FROM event_history WHERE id = ?').get(ev.id),
    stats: snap
  };
}

function evaluateInviteRow(row) {
  const menuOk = Number(row.menu_used || 0) === 1;
  const gamesCount = Number(row.games_played || 0);
  const gamesOk = gamesCount >= EVENT_MIN_GAMES;
  const isInvitedOwner = String(row.invited_id) === OWNER_ID || Number(row.invited_is_owner || 0) === 1;
  const coinVal = Number(row.invited_coin ?? 0);
  const coinOk = isInvitedOwner || coinVal >= EVENT_MIN_COIN;
  const isValid = menuOk && gamesOk && coinOk;
  return {
    ...row,
    menuOk,
    gamesCount,
    gamesOk,
    coinVal,
    coinOk,
    isInvitedOwner,
    isValid
  };
}

function getAllEvaluatedInvites(eventId = null) {
  const eid = eventId !== null ? Number(eventId) : getCurrentEventId(false);
  if (!eid) return [];
  const rows = db.prepare(`
    SELECT
      ei.*,
      COALESCE(u.name, ei.invited_name, 'Pengguna') AS display_name,
      COALESCE(NULLIF(u.push_name, ''), ei.invited_username, '') AS display_username,
      COALESCE(u.coin, 0) AS invited_coin,
      COALESCE(u.level, 1) AS invited_level,
      COALESCE(u.is_owner, 0) AS invited_is_owner,
      COALESCE(inv.is_owner, 0) AS inviter_is_owner
    FROM event_invites ei
    LEFT JOIN users u ON u.id = ei.invited_id
    LEFT JOIN users inv ON inv.id = ei.inviter_id
    WHERE ei.event_id = ?
      AND COALESCE(ei.blocked_removed, 0) = 0
      AND ei.inviter_id != ?
      AND COALESCE(inv.is_owner, 0) = 0
    ORDER BY ei.created_at DESC
  `).all(eid, OWNER_ID);
  return rows.map(evaluateInviteRow);
}

function getInvitedFriendsByInviter(inviterId, eventId = null) {
  const uid = normalizeScalarId(inviterId);
  if (!uid || uid === OWNER_ID) return [];
  const eid = eventId !== null ? Number(eventId) : getCurrentEventId(false);
  if (!eid) return [];
  const rows = db.prepare(`
    SELECT
      ei.*,
      COALESCE(u.name, ei.invited_name, 'Pengguna') AS display_name,
      COALESCE(NULLIF(u.push_name, ''), ei.invited_username, '') AS display_username,
      COALESCE(u.coin, 0) AS invited_coin,
      COALESCE(u.level, 1) AS invited_level,
      COALESCE(u.is_owner, 0) AS invited_is_owner,
      COALESCE(inv.is_owner, 0) AS inviter_is_owner
    FROM event_invites ei
    LEFT JOIN users u ON u.id = ei.invited_id
    LEFT JOIN users inv ON inv.id = ei.inviter_id
    WHERE ei.inviter_id = ?
      AND ei.event_id = ?
      AND COALESCE(ei.blocked_removed, 0) = 0
      AND COALESCE(inv.is_owner, 0) = 0
    ORDER BY ei.created_at DESC
  `).all(uid, eid);
  return rows.map(evaluateInviteRow);
}

function getEventInviteStats(eventId = null) {
  const all = getAllEvaluatedInvites(eventId);
  const totalInvited = all.length;
  const totalValid = all.filter(r => r.isValid).length;
  const totalInvalid = totalInvited - totalValid;
  return { totalInvited, totalValid, totalInvalid };
}

function getInviteCountByUser(userId, eventId = null) {
  const list = getInvitedFriendsByInviter(userId, eventId);
  return list.filter(r => r.isValid).length;
}

function getTotalEventInvites(eventId = null) {
  return getAllEvaluatedInvites(eventId).length;
}

function markInviteMenuUsed(userId) {
  if (getSetting('event_active', '0') !== '1') return false;
  const eid = getCurrentEventId(false);
  if (!eid) return false;
  const uid = normalizeScalarId(userId);
  if (!uid) return false;
  const res = db.prepare('UPDATE event_invites SET menu_used = 1 WHERE invited_id = ? AND inviter_id != ? AND event_id = ? AND COALESCE(blocked_removed, 0) = 0 AND menu_used = 0').run(uid, OWNER_ID, eid);
  return res.changes > 0;
}

function incrementInviteGamesPlayed(userId) {
  if (getSetting('event_active', '0') !== '1') return false;
  const eid = getCurrentEventId(false);
  if (!eid) return false;
  const uid = normalizeScalarId(userId);
  if (!uid) return false;
  const res = db.prepare('UPDATE event_invites SET games_played = COALESCE(games_played, 0) + 1 WHERE invited_id = ? AND inviter_id != ? AND event_id = ? AND COALESCE(blocked_removed, 0) = 0').run(uid, OWNER_ID, eid);
  return res.changes > 0;
}

function removeEventInviteByBlockedUser(invitedId) {
  if (getSetting('event_active', '0') !== '1') return { ok: false, reason: 'event_inactive' };
  const eid = getCurrentEventId(false);
  if (!eid) return { ok: false, reason: 'no_active_event' };
  const toId = normalizeScalarId(invitedId);
  if (!toId) return { ok: false, reason: 'invalid_id' };

  const row = db.prepare(`
    SELECT
      ei.*,
      COALESCE(u.name, ei.invited_name, 'Pengguna') AS display_name,
      COALESCE(NULLIF(u.push_name, ''), ei.invited_username, '') AS display_username,
      COALESCE(u.coin, 0) AS invited_coin,
      COALESCE(u.level, 1) AS invited_level,
      COALESCE(u.is_owner, 0) AS invited_is_owner,
      COALESCE(inv.is_owner, 0) AS inviter_is_owner
    FROM event_invites ei
    LEFT JOIN users u ON u.id = ei.invited_id
    LEFT JOIN users inv ON inv.id = ei.inviter_id
    WHERE ei.invited_id = ?
      AND ei.event_id = ?
      AND COALESCE(ei.blocked_removed, 0) = 0
      AND ei.inviter_id != ?
      AND COALESCE(inv.is_owner, 0) = 0
  `).get(toId, eid, OWNER_ID);

  if (!row) return { ok: false, reason: 'not_invited' };

  const evaluated = evaluateInviteRow(row);
  db.prepare('UPDATE event_invites SET blocked_removed = 1, menu_used = 0, games_played = 0 WHERE invited_id = ? AND event_id = ?').run(toId, eid);

  const remainingValid = getInviteCountByUser(row.inviter_id, eid);
  const remainingTotal = getInvitedFriendsByInviter(row.inviter_id, eid).length;
  return {
    ok: true,
    eventId: eid,
    inviterId: String(row.inviter_id),
    invitedId: toId,
    invitedName: evaluated.display_name || row.invited_name || 'Teman',
    invitedUsername: evaluated.display_username || row.invited_username || '',
    wasValid: evaluated.isValid,
    remainingValid,
    remainingTotal
  };
}

function recordEventInvite(inviterId, invitedId, invitedProfile = {}) {
  const fromId = normalizeScalarId(inviterId);
  const toId = normalizeScalarId(invitedId);
  if (!fromId || !toId) return { ok: false, reason: 'invalid_id' };
  if (fromId === toId) return { ok: false, reason: 'self_invite' };
  if (fromId === OWNER_ID) return { ok: false, reason: 'owner_excluded' };
  if (!isRealTelegramUser(fromId)) return { ok: false, reason: 'invalid_inviter' };
  if (!isRealTelegramUser(toId, invitedProfile)) return { ok: false, reason: 'invalid_invitee' };

  const inviterRow = db.prepare('SELECT id, is_owner FROM users WHERE id = ?').get(fromId);
  if (!inviterRow) return { ok: false, reason: 'inviter_not_found' };
  if (Number(inviterRow.is_owner || 0) === 1) return { ok: false, reason: 'owner_excluded' };

  const eid = getCurrentEventId(true);
  const existing = db.prepare(`
    SELECT
      ei.invited_id,
      ei.inviter_id,
      ei.event_id,
      COALESCE(ei.blocked_removed, 0) AS blocked_removed,
      COALESCE(inv.is_owner, 0) AS inviter_is_owner
    FROM event_invites ei
    LEFT JOIN users inv ON inv.id = ei.inviter_id
    WHERE ei.invited_id = ?
  `).get(toId);
  const existingIsOwnerInvite = Boolean(existing && (String(existing.inviter_id) === OWNER_ID || Number(existing.inviter_is_owner || 0) === 1));
  if (existing && !existingIsOwnerInvite && Number(existing.event_id || 1) === eid && Number(existing.blocked_removed || 0) === 0) {
    return { ok: false, reason: 'already_invited' };
  }

  const inviteeName = (
    invitedProfile.name ||
    [invitedProfile.first_name, invitedProfile.last_name].filter(Boolean).join(' ') ||
    invitedProfile.username ||
    'Pengguna'
  ).trim();
  const inviteeUsername = String(invitedProfile.username || invitedProfile.push_name || '').replace(/^@+/, '').trim();

  if (existing) {
    db.prepare(`
      UPDATE event_invites
      SET inviter_id = ?, invited_name = ?, invited_username = ?, menu_used = 0, games_played = 0, event_id = ?, blocked_removed = 0, created_at = ?
      WHERE invited_id = ?
    `).run(fromId, inviteeName, inviteeUsername, eid, Date.now(), toId);
  } else {
    db.prepare(`
      INSERT INTO event_invites (invited_id, inviter_id, invited_name, invited_username, menu_used, games_played, event_id, blocked_removed, created_at)
      VALUES (?, ?, ?, ?, 0, 0, ?, 0, ?)
    `).run(toId, fromId, inviteeName, inviteeUsername, eid, Date.now());
  }

  return {
    ok: true,
    eventId: eid,
    count: getInviteCountByUser(fromId, eid),
    total: getTotalEventInvites(eid)
  };
}

function getInviteLeaderboard(eventId = null) {
  const all = getAllEvaluatedInvites(eventId);
  if (all.length === 0) return [];
  const byInviter = new Map();
  for (const r of all) {
    const id = String(r.inviter_id);
    if (!byInviter.has(id)) {
      byInviter.set(id, { id, valid_count: 0, invalid_count: 0, total_count: 0, last_invite_at: 0 });
    }
    const agg = byInviter.get(id);
    agg.total_count++;
    if (r.isValid) {
      agg.valid_count++;
    } else {
      agg.invalid_count++;
    }
    if (Number(r.created_at || 0) > agg.last_invite_at) {
      agg.last_invite_at = Number(r.created_at || 0);
    }
  }
  const results = [];
  for (const agg of byInviter.values()) {
    if (agg.id === OWNER_ID) continue; // Owner is excluded from events
    if (agg.valid_count <= 0) continue; // Only TEMAN SAH appear on .leaderboardinvite
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(agg.id) || {};
    if (Number(u.is_owner || 0) === 1) continue;
    if (!isRealTelegramUser(agg.id, u)) continue;
    results.push({
      id: agg.id,
      name: u.name || 'Pengguna',
      push_name: u.push_name || '',
      level: Number(u.level ?? 1),
      coin: Number(u.coin ?? 0),
      limit_count: Number(u.limit_count ?? 100),
      is_owner: Number(u.is_owner ?? 0),
      invite_count: agg.valid_count,
      valid_count: agg.valid_count,
      invalid_count: agg.invalid_count,
      total_count: agg.total_count,
      last_invite_at: agg.last_invite_at
    });
  }
  results.sort((a, b) => {
    if (b.valid_count !== a.valid_count) return b.valid_count - a.valid_count;
    return a.last_invite_at - b.last_invite_at;
  });
  return results;
}

function createOrder(userId, userName, username, itemType, amount, price) {
  const res = db.prepare(`
    INSERT INTO orders (user_id, user_name, username, item_type, amount, price, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(String(userId), userName || 'Pengguna', username || '', itemType, amount, price, Date.now());
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(res.lastInsertRowid);
}

function getOrder(orderId) {
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(orderId));
}

function getLatestPendingOrder(userId) {
  return db.prepare("SELECT * FROM orders WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(String(userId));
}

function isReceiptDuplicate(receiptHash, receiptRef) {
  if (receiptHash) {
    const byHash = db.prepare("SELECT id FROM orders WHERE status = 'approved' AND receipt_hash = ? LIMIT 1").get(String(receiptHash));
    if (byHash) return { duplicate: true, orderId: byHash.id, reason: 'Foto bukti transfer ini sudah pernah dipakai.' };
  }
  const cleanRef = String(receiptRef || '').trim();
  if (cleanRef && cleanRef.length >= 5) {
    const byRef = db.prepare("SELECT id FROM orders WHERE status = 'approved' AND LOWER(receipt_ref) = LOWER(?) LIMIT 1").get(cleanRef);
    if (byRef) return { duplicate: true, orderId: byRef.id, reason: `Nomor referensi (${cleanRef}) sudah pernah dipakai.` };
  }
  return { duplicate: false };
}

function approveOrderAtomically(orderId, verifiedBy = 'auto_qris_ai', receiptHash = '', receiptRef = '') {
  const tx = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(orderId));
    if (!order || order.status !== 'pending') {
      return { ok: false, order };
    }
    db.prepare(
      "UPDATE orders SET status = 'approved', verified_by = ?, receipt_hash = ?, receipt_ref = ? WHERE id = ? AND status = 'pending'"
    ).run(verifiedBy, String(receiptHash || ''), String(receiptRef || ''), Number(orderId));

    const nextTotal = order.item_type === 'limit'
      ? addLimit(order.user_id, order.amount)
      : addCoinDirect(order.user_id, order.amount);

    return { ok: true, order, nextTotal };
  });
  return tx();
}

function updateOrderStatus(orderId, status) {
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, Number(orderId));
}

function getTopGroups(limit = 30) {
  const rows = db.prepare('SELECT * FROM groups ORDER BY member_count DESC, created_at ASC').all();
  return rows.filter(g => isValidTelegramGroupId(g.id)).slice(0, limit);
}

function getStats() {
  const validUsers = getAllUsers();
  const validGroups = getAllGroups();
  const totalUsers = validUsers.length;
  const totalGroups = validGroups.length;
  const totalCoins = validUsers.reduce((acc, u) => acc + Number(u.coin || 0), 0);
  const totalMessages = validUsers.reduce((acc, u) => acc + Number(u.total_postingan || 0), 0);
  return { totalUsers, totalGroups, totalCoins, totalMessages };
}

function getSetting(key, defaultValue = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : defaultValue;
}

function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, String(value), Date.now());
}

function setGroupApproved(groupId, approved) {
  getGroup(groupId);
  db.prepare('UPDATE groups SET is_approved = ? WHERE id = ?').run(approved ? 1 : 0, String(groupId));
}

function createGroupRequest(groupId, groupName, requesterId, requesterName, requesterUsername, botIsAdmin = false) {
  db.prepare(`
    INSERT INTO group_requests (group_id, group_name, requester_id, requester_name, requester_username, bot_is_admin, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(String(groupId), groupName || 'Grup Telegram', String(requesterId), requesterName || 'Pengguna', requesterUsername || '', botIsAdmin ? 1 : 0, Date.now());
}

function updateGroupRequestStatus(groupId, status) {
  db.prepare('UPDATE group_requests SET status = ? WHERE group_id = ?').run(status, String(groupId));
}

const REMOTE_SNAPSHOT_KEY = 'spideriz_bot_state_v1';
let remoteHydrated = false;
let syncTimer = null;

function isRemoteStoreConfigured() {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL &&
    process.env.UPSTASH_REDIS_REST_TOKEN
  );
}

function exportDbSnapshot() {
  return {
    savedAt: Date.now(),
    users: db.prepare('SELECT * FROM users').all(),
    groups: db.prepare('SELECT * FROM groups').all(),
    group_requests: db.prepare('SELECT * FROM group_requests').all(),
    group_members: db.prepare('SELECT * FROM group_members').all(),
    hbd: db.prepare('SELECT * FROM hbd').all(),
    couples: db.prepare('SELECT * FROM couples').all(),
    orders: db.prepare('SELECT * FROM orders').all(),
    settings: db.prepare('SELECT * FROM settings').all(),
    absen_sessions: db.prepare('SELECT * FROM absen_sessions').all(),
    absen: db.prepare('SELECT * FROM absen').all(),
    game_sessions: db.prepare('SELECT * FROM game_sessions').all(),
    anonymous_sessions: db.prepare('SELECT * FROM anonymous_sessions').all(),
    giveaway_drafts: db.prepare('SELECT * FROM giveaway_drafts').all(),
    giveaways: db.prepare('SELECT * FROM giveaways').all(),
    giveaway_participants: db.prepare('SELECT * FROM giveaway_participants').all(),
    event_invites: db.prepare('SELECT * FROM event_invites').all(),
    event_history: db.prepare('SELECT * FROM event_history').all(),
    pengaduan: db.prepare('SELECT * FROM pengaduan').all(),
    daget: db.prepare('SELECT * FROM daget').all(),
    daget_claims: db.prepare('SELECT * FROM daget_claims').all(),
    daget_bans: db.prepare('SELECT * FROM daget_bans').all(),
    menfess_logs: db.prepare('SELECT * FROM menfess_logs ORDER BY id DESC LIMIT 300').all(),
    menfess_reply_state: db.prepare('SELECT * FROM menfess_reply_state').all(),
    quiz_drafts: db.prepare('SELECT * FROM quiz_drafts').all(),
    quizzes: db.prepare('SELECT * FROM quizzes ORDER BY id DESC LIMIT 200').all(),
    quiz_answers: db.prepare('SELECT * FROM quiz_answers ORDER BY clicked_at DESC LIMIT 1000').all(),
    tap_emoji_rounds: db.prepare('SELECT * FROM tap_emoji_rounds ORDER BY started_at DESC LIMIT 300').all(),
    tap_emoji_wins: db.prepare('SELECT * FROM tap_emoji_wins').all(),
    tap_emoji_session: db.prepare('SELECT * FROM tap_emoji_session WHERE id = 1').get() || null,
    dadu_drafts: db.prepare('SELECT * FROM dadu_drafts').all(),
    dadu_games: db.prepare('SELECT * FROM dadu_games ORDER BY id DESC LIMIT 200').all(),
    dadu_points: db.prepare('SELECT * FROM dadu_points').all(),
    channels: db.prepare('SELECT * FROM channels').all(),
    removed_chats: db.prepare('SELECT * FROM removed_chats').all()
  };
}

function importDbSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return false;
  const tx = db.transaction(() => {
    if (Array.isArray(snap.users)) {
      const stmt = db.prepare(`
        INSERT INTO users (id, name, push_name, coin, level, limit_count, limit_reset_at, afk_reason, is_banned, total_postingan, total_gift, is_owner, is_bot, used_private, used_group, wm_pack, wm_author, created_at)
        VALUES (@id, @name, @push_name, @coin, @level, @limit_count, @limit_reset_at, @afk_reason, @is_banned, @total_postingan, @total_gift, @is_owner, 0, @used_private, @used_group, @wm_pack, @wm_author, @created_at)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          push_name = COALESCE(NULLIF(excluded.push_name, ''), users.push_name),
          coin = MAX(users.coin, excluded.coin),
          level = MAX(users.level, excluded.level),
          limit_count = excluded.limit_count,
          limit_reset_at = excluded.limit_reset_at,
          total_postingan = MAX(users.total_postingan, excluded.total_postingan),
          is_owner = MAX(users.is_owner, excluded.is_owner),
          is_bot = 0,
          used_private = MAX(users.used_private, excluded.used_private),
          used_group = MAX(users.used_group, excluded.used_group),
          total_gift = MAX(users.total_gift, excluded.total_gift)
      `);
      for (const u of snap.users) {
        if (!u || !isRealTelegramUser(u.id, u)) continue;
        stmt.run({
          id: normalizeScalarId(u.id),
          name: u.name || 'Pengguna',
          push_name: String(u.push_name || '').replace(/^@+/, '').trim(),
          coin: Number(u.coin ?? 50),
          level: Number(u.level ?? 1),
          limit_count: Number(u.limit_count ?? DAILY_LIMIT),
          limit_reset_at: Number(u.limit_reset_at ?? 0),
          afk_reason: u.afk_reason ?? null,
          is_banned: Number(u.is_banned ?? 0),
          total_postingan: Number(u.total_postingan ?? 0),
          total_gift: Number(u.total_gift ?? 0),
          is_owner: Number(u.is_owner ?? 0),
          used_private: Number(u.used_private ?? 0),
          used_group: Number(u.used_group ?? 0),
          wm_pack: u.wm_pack || 'SPIDERIZ BOT ON TELEGRAM @spideriz_bot',
          wm_author: u.wm_author || 'faiz @istamina',
          created_at: Number(u.created_at ?? Date.now())
        });
      }
    }

    if (Array.isArray(snap.removed_chats)) {
      const rmStmt = db.prepare(`
        INSERT INTO removed_chats (id, kind, removed_at)
        VALUES (@id, @kind, @removed_at)
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          removed_at = MAX(removed_chats.removed_at, excluded.removed_at)
      `);
      for (const r of snap.removed_chats) {
        if (!r || !r.id) continue;
        rmStmt.run({
          id: normalizeScalarId(r.id),
          kind: String(r.kind || 'group'),
          removed_at: Number(r.removed_at || Date.now())
        });
      }
      // Immediately purge any local rows covered by imported tombstones
      db.prepare('DELETE FROM groups WHERE id IN (SELECT id FROM removed_chats)').run();
      db.prepare('DELETE FROM channels WHERE id IN (SELECT id FROM removed_chats)').run();
    }

    if (Array.isArray(snap.groups)) {
      const stmt = db.prepare(`
        INSERT INTO groups (id, name, link, member_count, welcome_text, left_text, welcome_on, close_on, open_on, close_text, open_text, antilink, antibadword, antifoto, antistiker, antivideo, antitagsw, badwords, is_approved, created_at)
        VALUES (@id, @name, @link, @member_count, @welcome_text, @left_text, @welcome_on, @close_on, @open_on, @close_text, @open_text, @antilink, @antibadword, @antifoto, @antistiker, @antivideo, @antitagsw, @badwords, @is_approved, @created_at)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          link = COALESCE(NULLIF(excluded.link, ''), groups.link),
          member_count = MAX(groups.member_count, excluded.member_count),
          is_approved = MAX(groups.is_approved, excluded.is_approved)
      `);
      for (const g of snap.groups) {
        if (!g || !isValidTelegramGroupId(g.id)) continue;
        const gidNorm = normalizeScalarId(g.id);
        const rmRow = db.prepare('SELECT removed_at FROM removed_chats WHERE id = ?').get(gidNorm);
        if (rmRow) {
          db.prepare('DELETE FROM groups WHERE id = ?').run(gidNorm);
          continue;
        }
        stmt.run({
          id: gidNorm,
          name: g.name || 'Grup Telegram',
          link: g.link || '',
          member_count: Number(g.member_count ?? 0),
          welcome_text: g.welcome_text ?? null,
          left_text: g.left_text ?? null,
          welcome_on: Number(g.welcome_on ?? 0),
          close_on: Number(g.close_on ?? 0),
          open_on: Number(g.open_on ?? 0),
          close_text: g.close_text ?? null,
          open_text: g.open_text ?? null,
          antilink: Number(g.antilink ?? 0),
          antibadword: Number(g.antibadword ?? 0),
          antifoto: Number(g.antifoto ?? 0),
          antistiker: Number(g.antistiker ?? 0),
          antivideo: Number(g.antivideo ?? 0),
          antitagsw: Number(g.antitagsw ?? 0),
          badwords: g.badwords || '[]',
          is_approved: Number(g.is_approved ?? 0),
          created_at: Number(g.created_at ?? Date.now())
        });
      }
    }

    if (Array.isArray(snap.group_members)) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO group_members (group_id, user_id, name, username, last_seen, message_count)
        VALUES (@group_id, @user_id, @name, @username, @last_seen, @message_count)
      `);
      for (const m of snap.group_members) {
        stmt.run({
          group_id: String(m.group_id),
          user_id: String(m.user_id),
          name: m.name || 'User',
          username: m.username || '',
          last_seen: Number(m.last_seen ?? Date.now()),
          message_count: Number(m.message_count ?? 1)
        });
      }
    }

    if (Array.isArray(snap.group_requests)) {
      const existingCount = db.prepare('SELECT COUNT(*) AS c FROM group_requests').get().c;
      if (existingCount === 0) {
        const stmt = db.prepare(`
          INSERT INTO group_requests (group_id, group_name, requester_id, requester_name, requester_username, bot_is_admin, status, created_at)
          VALUES (@group_id, @group_name, @requester_id, @requester_name, @requester_username, @bot_is_admin, @status, @created_at)
        `);
        for (const r of snap.group_requests) {
          stmt.run({
            group_id: String(r.group_id),
            group_name: r.group_name || 'Grup Telegram',
            requester_id: String(r.requester_id || '0'),
            requester_name: r.requester_name || 'Pengguna',
            requester_username: r.requester_username || '',
            bot_is_admin: Number(r.bot_is_admin ?? 0),
            status: r.status || 'pending',
            created_at: Number(r.created_at ?? Date.now())
          });
        }
      }
    }

    const snapHasEventResetV2 = Array.isArray(snap.settings) &&
      snap.settings.some(s => String(s && s.key) === 'event_reset_v2' && String(s && s.value) === '1');
    const localHasEventResetV2 = getSetting('event_reset_v2', '0') === '1';
    const skipPreResetEvents = localHasEventResetV2 && !snapHasEventResetV2;

    const snapHasDagetResetV1 = Array.isArray(snap.settings) &&
      snap.settings.some(s => String(s && s.key) === 'daget_reset_v1' && String(s && s.value) === '1');
    const localHasDagetResetV1 = getSetting('daget_reset_v1', '0') === '1';
    const skipPreResetDaget = localHasDagetResetV1 && !snapHasDagetResetV1;

    if (Array.isArray(snap.settings)) {
      const stmt = db.prepare(`
        INSERT INTO settings (key, value, updated_at)
        VALUES (@key, @value, @updated_at)
        ON CONFLICT(key) DO UPDATE SET
          value = CASE
            WHEN settings.key IN ('giveaway_seq', 'giveaway_seq_v2') THEN CAST(MAX(CAST(COALESCE(NULLIF(settings.value, ''), '0') AS INTEGER), CAST(COALESCE(NULLIF(excluded.value, ''), '0') AS INTEGER)) AS TEXT)
            WHEN settings.key = 'giveaway_v2_reset_ts' THEN CASE
              WHEN CAST(COALESCE(NULLIF(settings.value, ''), '0') AS INTEGER) > 0 AND CAST(COALESCE(NULLIF(excluded.value, ''), '0') AS INTEGER) > 0
                THEN CAST(MIN(CAST(settings.value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)
              WHEN CAST(COALESCE(NULLIF(excluded.value, ''), '0') AS INTEGER) > 0 THEN excluded.value
              ELSE settings.value
            END
            ELSE excluded.value
          END,
          updated_at = MAX(settings.updated_at, excluded.updated_at)
        WHERE excluded.updated_at >= settings.updated_at OR settings.key IN ('giveaway_seq', 'giveaway_seq_v2', 'giveaway_v2_reset_ts')
      `);
      for (const s of snap.settings) {
        const k = String(s.key);
        if (skipPreResetEvents && ['event_active', 'event_visible', 'current_event_id', 'event_text'].includes(k)) {
          continue;
        }
        stmt.run({ key: k, value: String(s.value ?? ''), updated_at: Number(s.updated_at ?? Date.now()) });
      }
    }

    if (Array.isArray(snap.hbd)) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO hbd (group_id, user_id, username, name, birth_date, last_wished_year, created_at)
        VALUES (@group_id, @user_id, @username, @name, @birth_date, @last_wished_year, @created_at)
      `);
      for (const h of snap.hbd) {
        stmt.run({
          group_id: String(h.group_id),
          user_id: String(h.user_id),
          username: h.username || '',
          name: h.name || 'User',
          birth_date: String(h.birth_date || ''),
          last_wished_year: Number(h.last_wished_year ?? 0),
          created_at: Number(h.created_at ?? Date.now())
        });
      }
    }

    if (Array.isArray(snap.couples)) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO couples (group_id, user1_id, user1_name, user2_id, user2_name, date_wib, created_at)
        VALUES (@group_id, @user1_id, @user1_name, @user2_id, @user2_name, @date_wib, @created_at)
      `);
      for (const c of snap.couples) {
        stmt.run({
          group_id: String(c.group_id),
          user1_id: String(c.user1_id),
          user1_name: c.user1_name || 'User',
          user2_id: String(c.user2_id),
          user2_name: c.user2_name || 'User',
          date_wib: String(c.date_wib || ''),
          created_at: Number(c.created_at ?? Date.now())
        });
      }
    }

    if (Array.isArray(snap.game_sessions)) {
      db.prepare('DELETE FROM game_sessions').run();
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO game_sessions (chat_id, game_type, question, answer, hint, reward, started_by, data, created_at)
        VALUES (@chat_id, @game_type, @question, @answer, @hint, @reward, @started_by, @data, @created_at)
      `);
      for (const g of snap.game_sessions) {
        stmt.run({
          chat_id: String(g.chat_id),
          game_type: g.game_type || '',
          question: g.question || '',
          answer: g.answer || '',
          hint: g.hint || '',
          reward: Number(g.reward ?? 50),
          started_by: String(g.started_by || ''),
          data: g.data || '{}',
          created_at: Number(g.created_at ?? Date.now())
        });
      }
    }

    if (Array.isArray(snap.anonymous_sessions)) {
      db.prepare('DELETE FROM anonymous_sessions').run();
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO anonymous_sessions (user_id, partner_id, status, created_at)
        VALUES (@user_id, @partner_id, @status, @created_at)
      `);
      for (const a of snap.anonymous_sessions) {
        stmt.run({
          user_id: String(a.user_id),
          partner_id: a.partner_id ? String(a.partner_id) : null,
          status: a.status || 'waiting',
          created_at: Number(a.created_at ?? Date.now())
        });
      }
    }

    if (Array.isArray(snap.giveaway_drafts)) {
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO giveaway_drafts (user_id, hadiah, syarat, claim, duration_text, end_time_ts, end_time_str, pdn, has_pdn, pdn_skipped, pending_step, pending_hadiah_name, post_channel, catatan, builder_chat_id, builder_msg_id, prompt_msg_id)
        VALUES (@user_id, @hadiah, @syarat, @claim, @duration_text, @end_time_ts, @end_time_str, @pdn, @has_pdn, @pdn_skipped, @pending_step, @pending_hadiah_name, @post_channel, @catatan, @builder_chat_id, @builder_msg_id, @prompt_msg_id)
      `);
      for (const d of snap.giveaway_drafts) {
        stmt.run({
          user_id: String(d.user_id),
          hadiah: d.hadiah || '[]',
          syarat: d.syarat || '',
          claim: d.claim || '',
          duration_text: d.duration_text || '',
          end_time_ts: Number(d.end_time_ts ?? 0),
          end_time_str: d.end_time_str || '',
          pdn: d.pdn || '',
          has_pdn: Number(d.has_pdn ?? 0),
          pdn_skipped: Number(d.pdn_skipped ?? 0),
          pending_step: d.pending_step || '',
          pending_hadiah_name: d.pending_hadiah_name || '',
          post_channel: d.post_channel || '',
          catatan: d.catatan || '',
          builder_chat_id: d.builder_chat_id || '',
          builder_msg_id: Number(d.builder_msg_id ?? 0),
          prompt_msg_id: Number(d.prompt_msg_id ?? 0)
        });
      }
    }

    if (Array.isArray(snap.giveaways)) {
      const stmt = db.prepare(`
        INSERT INTO giveaways (id, giveaway_num, creator_id, creator_name, chat_id, post_channel, message_id, mirror_chat_id, mirror_message_id, finish_message_id, finish_pinned_at, hadiah, syarat, claim, duration_text, end_time_ts, end_time_str, catatan, pdn, has_pdn, status, winners_text, created_at)
        VALUES (@id, @giveaway_num, @creator_id, @creator_name, @chat_id, @post_channel, @message_id, @mirror_chat_id, @mirror_message_id, @finish_message_id, @finish_pinned_at, @hadiah, @syarat, @claim, @duration_text, @end_time_ts, @end_time_str, @catatan, @pdn, @has_pdn, @status, @winners_text, @created_at)
        ON CONFLICT(id) DO UPDATE SET
          message_id = COALESCE(NULLIF(excluded.message_id, 0), giveaways.message_id),
          post_channel = COALESCE(NULLIF(excluded.post_channel, ''), giveaways.post_channel),
          mirror_chat_id = COALESCE(NULLIF(excluded.mirror_chat_id, ''), giveaways.mirror_chat_id),
          mirror_message_id = CASE WHEN giveaways.mirror_message_id > 0 THEN giveaways.mirror_message_id ELSE excluded.mirror_message_id END,
          finish_message_id = CASE WHEN excluded.finish_message_id = 0 AND giveaways.finish_pinned_at > 0 THEN 0 WHEN giveaways.finish_message_id > 0 THEN giveaways.finish_message_id ELSE excluded.finish_message_id END,
          finish_pinned_at = CASE WHEN excluded.finish_message_id = 0 AND giveaways.finish_pinned_at > 0 THEN 0 WHEN giveaways.finish_pinned_at > 0 THEN giveaways.finish_pinned_at ELSE excluded.finish_pinned_at END,
          status = CASE WHEN giveaways.status = 'finished' THEN 'finished' ELSE excluded.status END,
          winners_text = CASE WHEN giveaways.winners_text != '' THEN giveaways.winners_text ELSE excluded.winners_text END
      `);
      for (const gw of snap.giveaways) {
        stmt.run({
          id: Number(gw.id),
          giveaway_num: Number(gw.giveaway_num ?? 1),
          creator_id: String(gw.creator_id || ''),
          creator_name: gw.creator_name || 'User',
          chat_id: String(gw.chat_id || ''),
          post_channel: String(gw.post_channel || ''),
          message_id: Number(gw.message_id ?? 0),
          mirror_chat_id: String(gw.mirror_chat_id || ''),
          mirror_message_id: Number(gw.mirror_message_id ?? 0),
          finish_message_id: Number(gw.finish_message_id ?? 0),
          finish_pinned_at: Number(gw.finish_pinned_at ?? 0),
          hadiah: gw.hadiah || '[]',
          syarat: gw.syarat || '',
          claim: gw.claim || '',
          duration_text: gw.duration_text || '',
          end_time_ts: Number(gw.end_time_ts ?? 0),
          end_time_str: gw.end_time_str || '',
          catatan: String(gw.catatan || ''),
          pdn: gw.pdn || '',
          has_pdn: Number(gw.has_pdn ?? 0),
          status: gw.status || 'active',
          winners_text: gw.winners_text || '',
          created_at: Number(gw.created_at ?? Date.now())
        });
      }
    }

    if (Array.isArray(snap.giveaway_participants)) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO giveaway_participants (giveaway_id, user_id, user_name, username, joined_at)
        VALUES (@giveaway_id, @user_id, @user_name, @username, @joined_at)
      `);
      for (const p of snap.giveaway_participants) {
        stmt.run({
          giveaway_id: Number(p.giveaway_id),
          user_id: String(p.user_id),
          user_name: p.user_name || 'User',
          username: p.username || '',
          joined_at: Number(p.joined_at ?? Date.now())
        });
      }
    }

    if (!skipPreResetEvents && Array.isArray(snap.event_invites)) {
      const stmt = db.prepare(`
        INSERT INTO event_invites (invited_id, inviter_id, invited_name, invited_username, menu_used, games_played, event_id, blocked_removed, created_at)
        VALUES (@invited_id, @inviter_id, @invited_name, @invited_username, @menu_used, @games_played, @event_id, @blocked_removed, @created_at)
        ON CONFLICT(invited_id) DO UPDATE SET
          inviter_id = CASE
            WHEN excluded.event_id > event_invites.event_id THEN excluded.inviter_id
            WHEN excluded.event_id = event_invites.event_id AND event_invites.inviter_id = @owner_id AND excluded.inviter_id != @owner_id THEN excluded.inviter_id
            WHEN excluded.event_id = event_invites.event_id AND excluded.created_at > event_invites.created_at AND excluded.inviter_id != @owner_id THEN excluded.inviter_id
            ELSE event_invites.inviter_id
          END,
          invited_name = COALESCE(NULLIF(excluded.invited_name, ''), event_invites.invited_name),
          invited_username = COALESCE(NULLIF(excluded.invited_username, ''), event_invites.invited_username),
          event_id = MAX(event_invites.event_id, excluded.event_id),
          blocked_removed = CASE
            WHEN excluded.event_id > event_invites.event_id THEN excluded.blocked_removed
            WHEN excluded.event_id = event_invites.event_id AND event_invites.inviter_id = @owner_id AND excluded.inviter_id != @owner_id THEN excluded.blocked_removed
            WHEN excluded.event_id = event_invites.event_id AND excluded.created_at > event_invites.created_at THEN excluded.blocked_removed
            WHEN excluded.event_id = event_invites.event_id THEN MAX(COALESCE(event_invites.blocked_removed, 0), excluded.blocked_removed)
            ELSE COALESCE(event_invites.blocked_removed, 0)
          END,
          menu_used = CASE
            WHEN excluded.event_id > event_invites.event_id THEN excluded.menu_used
            WHEN excluded.event_id = event_invites.event_id AND event_invites.inviter_id = @owner_id AND excluded.inviter_id != @owner_id THEN excluded.menu_used
            WHEN excluded.event_id = event_invites.event_id AND excluded.created_at > event_invites.created_at THEN excluded.menu_used
            WHEN excluded.event_id = event_invites.event_id AND (COALESCE(event_invites.blocked_removed, 0) = 1 OR excluded.blocked_removed = 1) THEN 0
            WHEN excluded.event_id = event_invites.event_id THEN MAX(event_invites.menu_used, excluded.menu_used)
            ELSE event_invites.menu_used
          END,
          games_played = CASE
            WHEN excluded.event_id > event_invites.event_id THEN excluded.games_played
            WHEN excluded.event_id = event_invites.event_id AND event_invites.inviter_id = @owner_id AND excluded.inviter_id != @owner_id THEN excluded.games_played
            WHEN excluded.event_id = event_invites.event_id AND excluded.created_at > event_invites.created_at THEN excluded.games_played
            WHEN excluded.event_id = event_invites.event_id AND (COALESCE(event_invites.blocked_removed, 0) = 1 OR excluded.blocked_removed = 1) THEN 0
            WHEN excluded.event_id = event_invites.event_id THEN MAX(event_invites.games_played, excluded.games_played)
            ELSE event_invites.games_played
          END,
          created_at = MAX(event_invites.created_at, excluded.created_at)
      `);
      for (const inv of snap.event_invites) {
        if (!inv || !inv.invited_id || !inv.inviter_id) continue;
        stmt.run({
          owner_id: OWNER_ID,
          invited_id: String(inv.invited_id),
          inviter_id: String(inv.inviter_id),
          invited_name: inv.invited_name || 'Pengguna',
          invited_username: String(inv.invited_username || '').replace(/^@+/, '').trim(),
          menu_used: Number(inv.menu_used ?? 0),
          games_played: Number(inv.games_played ?? 0),
          event_id: Number(inv.event_id ?? 1),
          blocked_removed: Number(inv.blocked_removed ?? 0),
          created_at: Number(inv.created_at ?? Date.now())
        });
      }
    }

    if (!skipPreResetEvents && Array.isArray(snap.event_history)) {
      const stmt = db.prepare(`
        INSERT INTO event_history (id, title, status, started_at, ended_at, total_invited, total_valid, total_invalid, winner_summary)
        VALUES (@id, @title, @status, @started_at, @ended_at, @total_invited, @total_valid, @total_invalid, @winner_summary)
        ON CONFLICT(id) DO UPDATE SET
          title = COALESCE(NULLIF(excluded.title, ''), event_history.title),
          status = CASE WHEN event_history.status = 'finished' OR excluded.status = 'finished' THEN 'finished' ELSE excluded.status END,
          started_at = CASE WHEN event_history.started_at > 0 THEN event_history.started_at ELSE excluded.started_at END,
          ended_at = MAX(event_history.ended_at, excluded.ended_at),
          total_invited = MAX(event_history.total_invited, excluded.total_invited),
          total_valid = MAX(event_history.total_valid, excluded.total_valid),
          total_invalid = MAX(event_history.total_invalid, excluded.total_invalid),
          winner_summary = CASE WHEN excluded.winner_summary != '' THEN excluded.winner_summary ELSE event_history.winner_summary END
      `);
      for (const eh of snap.event_history) {
        if (!eh || !eh.id) continue;
        stmt.run({
          id: Number(eh.id),
          title: eh.title || 'Event Undang Teman',
          status: eh.status || 'finished',
          started_at: Number(eh.started_at ?? 0),
          ended_at: Number(eh.ended_at ?? 0),
          total_invited: Number(eh.total_invited ?? 0),
          total_valid: Number(eh.total_valid ?? 0),
          total_invalid: Number(eh.total_invalid ?? 0),
          winner_summary: eh.winner_summary || ''
        });
      }
    }

    if (Array.isArray(snap.pengaduan)) {
      const stmt = db.prepare(`
        INSERT INTO pengaduan (id, type, user_id, user_name, username, content, status, owner_reply, user_feedback, owner_msg_id, created_at, updated_at)
        VALUES (@id, @type, @user_id, @user_name, @username, @content, @status, @owner_reply, @user_feedback, @owner_msg_id, @created_at, @updated_at)
        ON CONFLICT(id) DO UPDATE SET
          status = CASE WHEN excluded.updated_at >= pengaduan.updated_at THEN excluded.status ELSE pengaduan.status END,
          owner_reply = CASE WHEN excluded.updated_at >= pengaduan.updated_at THEN COALESCE(NULLIF(excluded.owner_reply, ''), pengaduan.owner_reply) ELSE pengaduan.owner_reply END,
          user_feedback = CASE WHEN excluded.updated_at >= pengaduan.updated_at THEN COALESCE(NULLIF(excluded.user_feedback, ''), pengaduan.user_feedback) ELSE pengaduan.user_feedback END,
          owner_msg_id = CASE WHEN excluded.owner_msg_id > 0 THEN excluded.owner_msg_id ELSE pengaduan.owner_msg_id END,
          updated_at = MAX(pengaduan.updated_at, excluded.updated_at)
      `);
      for (const pg of snap.pengaduan) {
        if (!pg || !pg.id || !pg.content) continue;
        stmt.run({
          id: Number(pg.id),
          type: String(pg.type || 'laporan'),
          user_id: String(pg.user_id || ''),
          user_name: String(pg.user_name || 'Pengguna'),
          username: String(pg.username || '').replace(/^@+/, '').trim(),
          content: String(pg.content),
          status: String(pg.status || 'pending'),
          owner_reply: String(pg.owner_reply || ''),
          user_feedback: String(pg.user_feedback || ''),
          owner_msg_id: Number(pg.owner_msg_id || 0),
          created_at: Number(pg.created_at || Date.now()),
          updated_at: Number(pg.updated_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.daget) && !skipPreResetDaget) {
      const stmt = db.prepare(`
        INSERT INTO daget (id, creator_id, creator_name, creator_username, dana_url, max_slots, required_channel, required_channel_label, status, created_at)
        VALUES (@id, @creator_id, @creator_name, @creator_username, @dana_url, @max_slots, @required_channel, @required_channel_label, @status, @created_at)
        ON CONFLICT(id) DO UPDATE SET
          status = CASE WHEN daget.status = 'finished' OR excluded.status = 'finished' THEN 'finished' ELSE excluded.status END,
          required_channel = CASE WHEN COALESCE(daget.required_channel, '') = '' THEN excluded.required_channel ELSE daget.required_channel END,
          required_channel_label = CASE WHEN COALESCE(daget.required_channel_label, '') = '' THEN excluded.required_channel_label ELSE daget.required_channel_label END
      `);
      for (const dg of snap.daget) {
        if (!dg || !dg.id || !dg.dana_url) continue;
        stmt.run({
          id: Number(dg.id),
          creator_id: String(dg.creator_id || ''),
          creator_name: String(dg.creator_name || 'Pengguna'),
          creator_username: String(dg.creator_username || '').replace(/^@+/, '').trim(),
          dana_url: String(dg.dana_url),
          max_slots: Math.max(1, Number(dg.max_slots || 1)),
          required_channel: String(dg.required_channel || '').trim(),
          required_channel_label: String(dg.required_channel_label || '').trim(),
          status: String(dg.status || 'active'),
          created_at: Number(dg.created_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.daget_claims) && !skipPreResetDaget) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO daget_claims (daget_id, user_id, user_name, username, claim_slot, chat_id, message_id, opened_at, claimed_at)
        VALUES (@daget_id, @user_id, @user_name, @username, @claim_slot, @chat_id, @message_id, @opened_at, @claimed_at)
      `);
      for (const dc of snap.daget_claims) {
        if (!dc || !dc.daget_id || !dc.user_id) continue;
        stmt.run({
          daget_id: Number(dc.daget_id),
          user_id: String(dc.user_id),
          user_name: String(dc.user_name || 'Pengguna'),
          username: String(dc.username || '').replace(/^@+/, '').trim(),
          claim_slot: Number(dc.claim_slot || 0),
          chat_id: String(dc.chat_id || ''),
          message_id: Number(dc.message_id || 0),
          opened_at: Number(dc.opened_at || 0),
          claimed_at: Number(dc.claimed_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.daget_bans)) {
      const stmt = db.prepare(`
        INSERT INTO daget_bans (user_id, user_name, username, banned_by, daget_id, reason, banned_until, created_at, updated_at)
        VALUES (@user_id, @user_name, @username, @banned_by, @daget_id, @reason, @banned_until, @created_at, @updated_at)
        ON CONFLICT(user_id) DO UPDATE SET
          user_name = excluded.user_name,
          username = excluded.username,
          banned_by = excluded.banned_by,
          daget_id = excluded.daget_id,
          reason = excluded.reason,
          banned_until = excluded.banned_until,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at
        WHERE excluded.updated_at >= daget_bans.updated_at
      `);
      for (const b of snap.daget_bans) {
        if (!b || !b.user_id) continue;
        stmt.run({
          user_id: String(b.user_id),
          user_name: String(b.user_name || 'Pengguna'),
          username: String(b.username || '').replace(/^@+/, '').trim(),
          banned_by: String(b.banned_by || ''),
          daget_id: Number(b.daget_id || 0),
          reason: String(b.reason || ''),
          banned_until: Number(b.banned_until || 0),
          created_at: Number(b.created_at || Date.now()),
          updated_at: Number(b.updated_at || b.created_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.menfess_logs)) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO menfess_logs (
          id, thread_id, parent_id, sender_id, sender_name, sender_username,
          receiver_id, receiver_name, receiver_username, alias_from, message, is_reply, created_at
        ) VALUES (
          @id, @thread_id, @parent_id, @sender_id, @sender_name, @sender_username,
          @receiver_id, @receiver_name, @receiver_username, @alias_from, @message, @is_reply, @created_at
        )
      `);
      for (const m of snap.menfess_logs) {
        if (!m || !m.id || !m.sender_id || !m.receiver_id) continue;
        stmt.run({
          id: Number(m.id),
          thread_id: Number(m.thread_id || 0),
          parent_id: Number(m.parent_id || 0),
          sender_id: String(m.sender_id),
          sender_name: String(m.sender_name || ''),
          sender_username: String(m.sender_username || ''),
          receiver_id: String(m.receiver_id),
          receiver_name: String(m.receiver_name || ''),
          receiver_username: String(m.receiver_username || ''),
          alias_from: String(m.alias_from || 'Anonim'),
          message: String(m.message || ''),
          is_reply: m.is_reply ? 1 : 0,
          created_at: Number(m.created_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.menfess_reply_state)) {
      const stmt = db.prepare(`
        INSERT INTO menfess_reply_state (user_id, menfess_id, thread_id, target_id, target_username, target_name, alias_label, updated_at)
        VALUES (@user_id, @menfess_id, @thread_id, @target_id, @target_username, @target_name, @alias_label, @updated_at)
        ON CONFLICT(user_id) DO UPDATE SET
          menfess_id = excluded.menfess_id,
          thread_id = excluded.thread_id,
          target_id = excluded.target_id,
          target_username = excluded.target_username,
          target_name = excluded.target_name,
          alias_label = excluded.alias_label,
          updated_at = excluded.updated_at
        WHERE excluded.updated_at >= menfess_reply_state.updated_at
      `);
      for (const st of snap.menfess_reply_state) {
        if (!st || !st.user_id) continue;
        stmt.run({
          user_id: String(st.user_id),
          menfess_id: Number(st.menfess_id || 0),
          thread_id: Number(st.thread_id || 0),
          target_id: String(st.target_id || ''),
          target_username: String(st.target_username || ''),
          target_name: String(st.target_name || ''),
          alias_label: String(st.alias_label || 'Anonim'),
          updated_at: Number(st.updated_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.quiz_drafts)) {
      const stmt = db.prepare(`
        INSERT INTO quiz_drafts (
          user_id, step, question, options_json, correct_index,
          target_chat_id, target_username, target_title, target_type, created_at, updated_at
        ) VALUES (
          @user_id, @step, @question, @options_json, @correct_index,
          @target_chat_id, @target_username, @target_title, @target_type, @created_at, @updated_at
        )
        ON CONFLICT(user_id) DO UPDATE SET
          step = excluded.step,
          question = excluded.question,
          options_json = excluded.options_json,
          correct_index = excluded.correct_index,
          target_chat_id = excluded.target_chat_id,
          target_username = excluded.target_username,
          target_title = excluded.target_title,
          target_type = excluded.target_type,
          updated_at = excluded.updated_at
        WHERE excluded.updated_at >= quiz_drafts.updated_at
      `);
      for (const d of snap.quiz_drafts) {
        if (!d || !d.user_id) continue;
        stmt.run({
          user_id: String(d.user_id),
          step: String(d.step || 'question'),
          question: String(d.question || ''),
          options_json: String(d.options_json || '[]'),
          correct_index: Number(d.correct_index ?? -1),
          target_chat_id: String(d.target_chat_id || ''),
          target_username: String(d.target_username || ''),
          target_title: String(d.target_title || ''),
          target_type: String(d.target_type || ''),
          created_at: Number(d.created_at || Date.now()),
          updated_at: Number(d.updated_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.quizzes)) {
      const stmt = db.prepare(`
        INSERT INTO quizzes (
          id, creator_id, creator_name, creator_username, chat_id, chat_username, chat_title, chat_type,
          discussion_chat_id, message_id, discussion_msg_id, poll_id, question, options_json, correct_index,
          status, posted_at, expires_at, finished_at, winner_id, winner_name, winner_username, winner_ms, timeout_announced, created_at
        ) VALUES (
          @id, @creator_id, @creator_name, @creator_username, @chat_id, @chat_username, @chat_title, @chat_type,
          @discussion_chat_id, @message_id, @discussion_msg_id, @poll_id, @question, @options_json, @correct_index,
          @status, @posted_at, @expires_at, @finished_at, @winner_id, @winner_name, @winner_username, @winner_ms, @timeout_announced, @created_at
        )
        ON CONFLICT(id) DO UPDATE SET
          discussion_chat_id = COALESCE(NULLIF(excluded.discussion_chat_id, ''), quizzes.discussion_chat_id),
          message_id = CASE WHEN quizzes.message_id > 0 THEN quizzes.message_id ELSE excluded.message_id END,
          discussion_msg_id = CASE WHEN quizzes.discussion_msg_id > 0 THEN quizzes.discussion_msg_id ELSE excluded.discussion_msg_id END,
          poll_id = COALESCE(NULLIF(excluded.poll_id, ''), quizzes.poll_id),
          status = CASE
            WHEN quizzes.status = 'finished' OR excluded.status = 'finished' THEN 'finished'
            WHEN quizzes.status = 'expired' OR excluded.status = 'expired' THEN 'expired'
            ELSE excluded.status
          END,
          finished_at = CASE WHEN quizzes.finished_at > 0 THEN quizzes.finished_at ELSE excluded.finished_at END,
          winner_id = CASE WHEN quizzes.winner_id != '' THEN quizzes.winner_id ELSE excluded.winner_id END,
          winner_name = CASE WHEN quizzes.winner_name != '' THEN quizzes.winner_name ELSE excluded.winner_name END,
          winner_username = CASE WHEN quizzes.winner_username != '' THEN quizzes.winner_username ELSE excluded.winner_username END,
          winner_ms = CASE WHEN quizzes.winner_ms > 0 THEN quizzes.winner_ms ELSE excluded.winner_ms END,
          timeout_announced = MAX(quizzes.timeout_announced, excluded.timeout_announced)
      `);
      for (const q of snap.quizzes) {
        if (!q || !q.id) continue;
        stmt.run({
          id: Number(q.id),
          creator_id: String(q.creator_id || ''),
          creator_name: String(q.creator_name || ''),
          creator_username: String(q.creator_username || ''),
          chat_id: String(q.chat_id || ''),
          chat_username: String(q.chat_username || ''),
          chat_title: String(q.chat_title || ''),
          chat_type: String(q.chat_type || 'supergroup'),
          discussion_chat_id: String(q.discussion_chat_id || ''),
          message_id: Number(q.message_id || 0),
          discussion_msg_id: Number(q.discussion_msg_id || 0),
          poll_id: String(q.poll_id || ''),
          question: String(q.question || ''),
          options_json: String(q.options_json || '[]'),
          correct_index: Number(q.correct_index ?? 0),
          status: String(q.status || 'active'),
          posted_at: Number(q.posted_at || Date.now()),
          expires_at: Number(q.expires_at || Date.now()),
          finished_at: Number(q.finished_at || 0),
          winner_id: String(q.winner_id || ''),
          winner_name: String(q.winner_name || ''),
          winner_username: String(q.winner_username || ''),
          winner_ms: Number(q.winner_ms || 0),
          timeout_announced: Number(q.timeout_announced || 0),
          created_at: Number(q.created_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.quiz_answers)) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO quiz_answers (quiz_id, user_id, user_name, username, choice_index, is_correct, clicked_at)
        VALUES (@quiz_id, @user_id, @user_name, @username, @choice_index, @is_correct, @clicked_at)
      `);
      for (const a of snap.quiz_answers) {
        if (!a || !a.quiz_id || !a.user_id) continue;
        stmt.run({
          quiz_id: Number(a.quiz_id),
          user_id: String(a.user_id),
          user_name: String(a.user_name || ''),
          username: String(a.username || ''),
          choice_index: Number(a.choice_index ?? 0),
          is_correct: a.is_correct ? 1 : 0,
          clicked_at: Number(a.clicked_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.tap_emoji_rounds)) {
      const stmt = db.prepare(`
        INSERT INTO tap_emoji_rounds (
          round_id, emoji, started_at, status, inline_message_id, chat_id, message_id,
          winner_id, winner_name, winner_username, winner_ms, won_at, won_wib
        ) VALUES (
          @round_id, @emoji, @started_at, @status, @inline_message_id, @chat_id, @message_id,
          @winner_id, @winner_name, @winner_username, @winner_ms, @won_at, @won_wib
        )
        ON CONFLICT(round_id) DO UPDATE SET
          started_at = CASE
            WHEN tap_emoji_rounds.status = 'finished' THEN tap_emoji_rounds.started_at
            WHEN excluded.started_at > tap_emoji_rounds.started_at THEN excluded.started_at
            ELSE tap_emoji_rounds.started_at
          END,
          status = CASE
            WHEN tap_emoji_rounds.status = 'finished' OR excluded.status = 'finished' THEN 'finished'
            ELSE excluded.status
          END,
          inline_message_id = COALESCE(NULLIF(excluded.inline_message_id, ''), tap_emoji_rounds.inline_message_id),
          chat_id = COALESCE(NULLIF(excluded.chat_id, ''), tap_emoji_rounds.chat_id),
          message_id = CASE WHEN tap_emoji_rounds.message_id > 0 THEN tap_emoji_rounds.message_id ELSE excluded.message_id END,
          winner_id = CASE WHEN tap_emoji_rounds.winner_id != '' THEN tap_emoji_rounds.winner_id ELSE excluded.winner_id END,
          winner_name = CASE WHEN tap_emoji_rounds.winner_name != '' THEN tap_emoji_rounds.winner_name ELSE excluded.winner_name END,
          winner_username = CASE WHEN tap_emoji_rounds.winner_username != '' THEN tap_emoji_rounds.winner_username ELSE excluded.winner_username END,
          winner_ms = CASE WHEN tap_emoji_rounds.winner_ms > 0 THEN tap_emoji_rounds.winner_ms ELSE excluded.winner_ms END,
          won_at = CASE WHEN tap_emoji_rounds.won_at > 0 THEN tap_emoji_rounds.won_at ELSE excluded.won_at END,
          won_wib = CASE WHEN tap_emoji_rounds.won_wib != '' THEN tap_emoji_rounds.won_wib ELSE excluded.won_wib END
      `);
      for (const r of snap.tap_emoji_rounds) {
        if (!r || !r.round_id) continue;
        stmt.run({
          round_id: String(r.round_id),
          emoji: String(r.emoji || '🎯'),
          started_at: Number(r.started_at || Date.now()),
          status: String(r.status || 'active'),
          inline_message_id: String(r.inline_message_id || ''),
          chat_id: String(r.chat_id || ''),
          message_id: Number(r.message_id || 0),
          winner_id: String(r.winner_id || ''),
          winner_name: String(r.winner_name || ''),
          winner_username: String(r.winner_username || ''),
          winner_ms: Number(r.winner_ms || 0),
          won_at: Number(r.won_at || 0),
          won_wib: String(r.won_wib || '')
        });
      }
    }

    const localSession = db.prepare('SELECT * FROM tap_emoji_session WHERE id = 1').get() || null;
    const remoteSession = snap.tap_emoji_session && typeof snap.tap_emoji_session === 'object'
      ? snap.tap_emoji_session
      : null;
    const localSessStart = localSession ? Number(localSession.session_started_at || 0) : 0;
    const remoteSessStart = remoteSession ? Number(remoteSession.session_started_at || 0) : 0;

    let mergeWinsMode = 'merge';
    if (remoteSession) {
      if (remoteSessStart > localSessStart) {
        mergeWinsMode = 'replace';
        db.prepare('DELETE FROM tap_emoji_wins').run();
        db.prepare(`
          INSERT INTO tap_emoji_session (
            id, session_started_at, last_played_at, wib_date,
            last_winner_id, last_winner_name, last_winner_username, last_streak
          ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            session_started_at = excluded.session_started_at,
            last_played_at = excluded.last_played_at,
            wib_date = excluded.wib_date,
            last_winner_id = excluded.last_winner_id,
            last_winner_name = excluded.last_winner_name,
            last_winner_username = excluded.last_winner_username,
            last_streak = excluded.last_streak
        `).run(
          remoteSessStart,
          Number(remoteSession.last_played_at || 0),
          String(remoteSession.wib_date || ''),
          String(remoteSession.last_winner_id || ''),
          String(remoteSession.last_winner_name || ''),
          String(remoteSession.last_winner_username || ''),
          Number(remoteSession.last_streak || 0)
        );
      } else if (remoteSessStart < localSessStart) {
        mergeWinsMode = 'skip';
      } else if (Number(remoteSession.last_played_at || 0) > Number(localSession?.last_played_at || 0)) {
        db.prepare(`
          UPDATE tap_emoji_session
          SET last_played_at = ?, wib_date = ?, last_winner_id = ?, last_winner_name = ?, last_winner_username = ?, last_streak = ?
          WHERE id = 1
        `).run(
          Number(remoteSession.last_played_at || 0),
          String(remoteSession.wib_date || ''),
          String(remoteSession.last_winner_id || ''),
          String(remoteSession.last_winner_name || ''),
          String(remoteSession.last_winner_username || ''),
          Number(remoteSession.last_streak || 0)
        );
      }
    }

    if (mergeWinsMode !== 'skip' && Array.isArray(snap.tap_emoji_wins)) {
      const stmt = db.prepare(`
        INSERT INTO tap_emoji_wins (user_id, user_name, username, wins, updated_at)
        VALUES (@user_id, @user_name, @username, @wins, @updated_at)
        ON CONFLICT(user_id) DO UPDATE SET
          wins = MAX(tap_emoji_wins.wins, excluded.wins),
          user_name = CASE WHEN excluded.updated_at >= tap_emoji_wins.updated_at AND excluded.user_name != '' THEN excluded.user_name ELSE tap_emoji_wins.user_name END,
          username = CASE WHEN excluded.updated_at >= tap_emoji_wins.updated_at THEN excluded.username ELSE tap_emoji_wins.username END,
          updated_at = MAX(tap_emoji_wins.updated_at, excluded.updated_at)
      `);
      for (const w of snap.tap_emoji_wins) {
        if (!w || !w.user_id) continue;
        stmt.run({
          user_id: String(w.user_id),
          user_name: String(w.user_name || ''),
          username: String(w.username || ''),
          wins: Number(w.wins || 0),
          updated_at: Number(w.updated_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.dadu_drafts)) {
      const stmt = db.prepare(`
        INSERT INTO dadu_drafts (
          user_id, step, target_chat_id, target_username, target_title, target_type, linked_chat_id, duration_min, claim_target, note_text, created_at, updated_at
        ) VALUES (
          @user_id, @step, @target_chat_id, @target_username, @target_title, @target_type, @linked_chat_id, @duration_min, @claim_target, @note_text, @created_at, @updated_at
        )
        ON CONFLICT(user_id) DO UPDATE SET
          step = excluded.step,
          target_chat_id = excluded.target_chat_id,
          target_username = excluded.target_username,
          target_title = excluded.target_title,
          target_type = excluded.target_type,
          linked_chat_id = excluded.linked_chat_id,
          duration_min = excluded.duration_min,
          claim_target = excluded.claim_target,
          note_text = excluded.note_text,
          updated_at = excluded.updated_at
        WHERE excluded.updated_at >= dadu_drafts.updated_at
      `);
      for (const d of snap.dadu_drafts) {
        if (!d || !d.user_id) continue;
        stmt.run({
          user_id: String(d.user_id),
          step: String(d.step || 'target'),
          target_chat_id: String(d.target_chat_id || ''),
          target_username: String(d.target_username || ''),
          target_title: String(d.target_title || ''),
          target_type: String(d.target_type || ''),
          linked_chat_id: String(d.linked_chat_id || ''),
          duration_min: Number(d.duration_min || 0),
          claim_target: String(d.claim_target || ''),
          note_text: String(d.note_text || ''),
          created_at: Number(d.created_at || Date.now()),
          updated_at: Number(d.updated_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.dadu_games)) {
      const stmt = db.prepare(`
        INSERT INTO dadu_games (
          id, creator_id, chat_id, chat_username, chat_title, chat_type, discussion_chat_id,
          reg_message_id, announce_message_id, discussion_msg_id, participants_json, winners_json, picked_ids_json, max_rounds, claim_target, note_text, duration_min,
          reg_ends_at, status, current_player_id, current_player_name, current_player_username,
          target_number, attempts_left, round_ends_at, round_num, created_at, updated_at
        ) VALUES (
          @id, @creator_id, @chat_id, @chat_username, @chat_title, @chat_type, @discussion_chat_id,
          @reg_message_id, @announce_message_id, @discussion_msg_id, @participants_json, @winners_json, @picked_ids_json, @max_rounds, @claim_target, @note_text, @duration_min,
          @reg_ends_at, @status, @current_player_id, @current_player_name, @current_player_username,
          @target_number, @attempts_left, @round_ends_at, @round_num, @created_at, @updated_at
        )
        ON CONFLICT(id) DO UPDATE SET
          discussion_chat_id = COALESCE(NULLIF(excluded.discussion_chat_id, ''), dadu_games.discussion_chat_id),
          reg_message_id = CASE WHEN dadu_games.reg_message_id > 0 THEN dadu_games.reg_message_id ELSE excluded.reg_message_id END,
          announce_message_id = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.announce_message_id ELSE dadu_games.announce_message_id END,
          discussion_msg_id = CASE WHEN excluded.updated_at >= dadu_games.updated_at AND excluded.discussion_msg_id > 0 THEN excluded.discussion_msg_id ELSE dadu_games.discussion_msg_id END,
          participants_json = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.participants_json ELSE dadu_games.participants_json END,
          winners_json = CASE WHEN excluded.updated_at >= dadu_games.updated_at AND excluded.winners_json != '[]' THEN excluded.winners_json WHEN dadu_games.winners_json IS NOT NULL AND dadu_games.winners_json != '[]' THEN dadu_games.winners_json ELSE excluded.winners_json END,
          picked_ids_json = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.picked_ids_json ELSE dadu_games.picked_ids_json END,
          max_rounds = MAX(dadu_games.max_rounds, excluded.max_rounds),
          claim_target = COALESCE(NULLIF(excluded.claim_target, ''), dadu_games.claim_target),
          note_text = COALESCE(NULLIF(excluded.note_text, ''), dadu_games.note_text),
          status = CASE WHEN dadu_games.status IN ('finished', 'cancelled') THEN dadu_games.status WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.status ELSE dadu_games.status END,
          current_player_id = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.current_player_id ELSE dadu_games.current_player_id END,
          current_player_name = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.current_player_name ELSE dadu_games.current_player_name END,
          current_player_username = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.current_player_username ELSE dadu_games.current_player_username END,
          target_number = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.target_number ELSE dadu_games.target_number END,
          attempts_left = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.attempts_left ELSE dadu_games.attempts_left END,
          round_ends_at = CASE WHEN excluded.updated_at >= dadu_games.updated_at THEN excluded.round_ends_at ELSE dadu_games.round_ends_at END,
          round_num = MAX(dadu_games.round_num, excluded.round_num),
          updated_at = MAX(dadu_games.updated_at, excluded.updated_at)
      `);
      for (const g of snap.dadu_games) {
        if (!g || !g.id) continue;
        stmt.run({
          id: Number(g.id),
          creator_id: String(g.creator_id || ''),
          chat_id: String(g.chat_id || ''),
          chat_username: String(g.chat_username || ''),
          chat_title: String(g.chat_title || ''),
          chat_type: String(g.chat_type || 'supergroup'),
          discussion_chat_id: String(g.discussion_chat_id || ''),
          reg_message_id: Number(g.reg_message_id || 0),
          announce_message_id: Number(g.announce_message_id || 0),
          discussion_msg_id: Number(g.discussion_msg_id || 0),
          participants_json: String(g.participants_json || '[]'),
          winners_json: String(g.winners_json || '[]'),
          picked_ids_json: String(g.picked_ids_json || '[]'),
          max_rounds: Number(g.max_rounds || 0),
          claim_target: String(g.claim_target || ''),
          note_text: String(g.note_text || ''),
          duration_min: Number(g.duration_min || 1),
          reg_ends_at: Number(g.reg_ends_at || 0),
          status: String(g.status || 'registering'),
          current_player_id: String(g.current_player_id || ''),
          current_player_name: String(g.current_player_name || ''),
          current_player_username: String(g.current_player_username || ''),
          target_number: Number(g.target_number || 0),
          attempts_left: Number(g.attempts_left ?? 3),
          round_ends_at: Number(g.round_ends_at || 0),
          round_num: Number(g.round_num || 0),
          created_at: Number(g.created_at || Date.now()),
          updated_at: Number(g.updated_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.dadu_points)) {
      const stmt = db.prepare(`
        INSERT INTO dadu_points (user_id, user_name, username, points, updated_at)
        VALUES (@user_id, @user_name, @username, @points, @updated_at)
        ON CONFLICT(user_id) DO UPDATE SET
          points = MAX(dadu_points.points, excluded.points),
          user_name = CASE WHEN excluded.updated_at >= dadu_points.updated_at AND excluded.user_name != '' THEN excluded.user_name ELSE dadu_points.user_name END,
          username = CASE WHEN excluded.updated_at >= dadu_points.updated_at THEN excluded.username ELSE dadu_points.username END,
          updated_at = MAX(dadu_points.updated_at, excluded.updated_at)
      `);
      for (const p of snap.dadu_points) {
        if (!p || !p.user_id) continue;
        stmt.run({
          user_id: String(p.user_id),
          user_name: String(p.user_name || ''),
          username: String(p.username || ''),
          points: Number(p.points || 0),
          updated_at: Number(p.updated_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.removed_chats)) {
      const rmStmt = db.prepare(`
        INSERT INTO removed_chats (id, kind, removed_at)
        VALUES (@id, @kind, @removed_at)
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          removed_at = MAX(removed_chats.removed_at, excluded.removed_at)
      `);
      for (const r of snap.removed_chats) {
        if (!r || !r.id) continue;
        rmStmt.run({
          id: normalizeScalarId(r.id),
          kind: String(r.kind || 'group'),
          removed_at: Number(r.removed_at || Date.now())
        });
      }
    }

    if (Array.isArray(snap.channels)) {
      const stmt = db.prepare(`
        INSERT INTO channels (id, name, username, link, member_count, created_at, updated_at)
        VALUES (@id, @name, @username, @link, @member_count, @created_at, @updated_at)
        ON CONFLICT(id) DO UPDATE SET
          name = CASE WHEN excluded.updated_at >= channels.updated_at AND excluded.name != '' THEN excluded.name ELSE channels.name END,
          username = CASE WHEN excluded.updated_at >= channels.updated_at THEN COALESCE(NULLIF(excluded.username, ''), channels.username) ELSE channels.username END,
          link = CASE WHEN excluded.updated_at >= channels.updated_at THEN COALESCE(NULLIF(excluded.link, ''), channels.link) ELSE channels.link END,
          member_count = CASE WHEN excluded.updated_at >= channels.updated_at AND excluded.member_count > 0 THEN excluded.member_count ELSE MAX(channels.member_count, excluded.member_count) END,
          updated_at = MAX(channels.updated_at, excluded.updated_at)
      `);
      for (const c of snap.channels) {
        if (!c || !c.id) continue;
        const cidNorm = normalizeScalarId(c.id);
        const rmRow = db.prepare('SELECT removed_at FROM removed_chats WHERE id = ?').get(cidNorm);
        if (rmRow) {
          db.prepare('DELETE FROM channels WHERE id = ?').run(cidNorm);
          continue;
        }
        stmt.run({
          id: cidNorm,
          name: String(c.name || 'Channel Telegram'),
          username: String(c.username || ''),
          link: String(c.link || ''),
          member_count: Number(c.member_count || 0),
          created_at: Number(c.created_at || Date.now()),
          updated_at: Number(c.updated_at || Date.now())
        });
      }
    }
  });
  tx();
  return true;
}

let hydrateInFlight = null;
let lastForceHydrateAt = 0;

async function hydrateDbFromRemote(force = false, bypassCooldown = false) {
  if (remoteHydrated && !force) return false;
  if (!isRemoteStoreConfigured()) {
    remoteHydrated = true;
    return false;
  }
  const now = Date.now();
  if (force && !bypassCooldown && remoteHydrated && now - lastForceHydrateAt < 4000) {
    return false;
  }
  if (hydrateInFlight) {
    return hydrateInFlight;
  }
  hydrateInFlight = (async () => {
    try {
      const baseUrl = process.env.UPSTASH_REDIS_REST_URL.replace(/\/+$/, '');
      const token = process.env.UPSTASH_REDIS_REST_TOKEN;
      const res = await axios.get(`${baseUrl}/get/${REMOTE_SNAPSHOT_KEY}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 3500
      });
      const raw = res.data && res.data.result;
      if (raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        importDbSnapshot(parsed);
      }
      remoteHydrated = true;
      lastForceHydrateAt = Date.now();
      return true;
    } catch (err) {
      console.error(`[${formatWib()}] Remote DB hydrate error:`, err.message);
      return false;
    } finally {
      hydrateInFlight = null;
    }
  })();
  return hydrateInFlight;
}

async function flushDbToRemote() {
  if (!isRemoteStoreConfigured()) return false;
  try {
    if (!remoteHydrated) {
      await hydrateDbFromRemote(false);
      if (!remoteHydrated) {
        console.warn(`[${formatWib()}] Remote DB flush skipped: cold DB belum ter-hydrate.`);
        return false;
      }
    }
    const baseUrl = process.env.UPSTASH_REDIS_REST_URL.replace(/\/+$/, '');
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    const snap = JSON.stringify(exportDbSnapshot());
    await axios.post(`${baseUrl}/set/${REMOTE_SNAPSHOT_KEY}`, snap, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'text/plain'
      },
      timeout: 3500
    });
    return true;
  } catch (err) {
    console.error(`[${formatWib()}] Remote DB flush error:`, err.message);
    return false;
  }
}

async function acquireRemoteLock(lockKey, ttlSec = 120) {
  if (!isRemoteStoreConfigured()) return true;
  try {
    const baseUrl = process.env.UPSTASH_REDIS_REST_URL.replace(/\/+$/, '');
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    const res = await axios.get(`${baseUrl}/set/${encodeURIComponent(lockKey)}/1/EX/${Math.max(5, Number(ttlSec) || 120)}/NX`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 3500
    });
    return Boolean(res.data && res.data.result === 'OK');
  } catch (_) {
    return true;
  }
}

async function releaseRemoteLock(lockKey) {
  if (!isRemoteStoreConfigured()) return true;
  try {
    const baseUrl = process.env.UPSTASH_REDIS_REST_URL.replace(/\/+$/, '');
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    await axios.get(`${baseUrl}/del/${encodeURIComponent(lockKey)}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 2500
    });
    return true;
  } catch (_) {
    return false;
  }
}

function scheduleRemoteSync() {
  if (!isRemoteStoreConfigured() || IS_VERCEL) return;
  if (syncTimer) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    flushDbToRemote().catch(() => {});
  }, 8000);
}

function getGiveawayDraft(userId) {
  const uid = String(userId);
  let row = db.prepare('SELECT * FROM giveaway_drafts WHERE user_id = ?').get(uid);
  if (!row) {
    db.prepare('INSERT INTO giveaway_drafts (user_id, hadiah, syarat, claim, duration_text, end_time_ts, end_time_str, pdn, has_pdn, pdn_skipped, pending_step, pending_hadiah_name, post_channel, catatan, builder_chat_id, builder_msg_id, prompt_msg_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(uid, '[]', '', '', '', 0, '', '', 0, 0, '', '', '', '', '', 0, 0);
    row = db.prepare('SELECT * FROM giveaway_drafts WHERE user_id = ?').get(uid);
  }
  let hadiah = [];
  try { hadiah = JSON.parse(row.hadiah || '[]'); } catch (_) {}
  return {
    ...row,
    pending_step: row.pending_step || '',
    pending_hadiah_name: row.pending_hadiah_name || '',
    post_channel: row.post_channel || '',
    catatan: row.catatan || '',
    builder_chat_id: row.builder_chat_id || '',
    builder_msg_id: Number(row.builder_msg_id || 0),
    prompt_msg_id: Number(row.prompt_msg_id || 0),
    hadiah: Array.isArray(hadiah) ? hadiah : []
  };
}

function resetGiveawayDraft(userId) {
  const uid = String(userId);
  db.prepare(`
    INSERT INTO giveaway_drafts (user_id, hadiah, syarat, claim, duration_text, end_time_ts, end_time_str, pdn, has_pdn, pdn_skipped, pending_step, pending_hadiah_name, post_channel, catatan, builder_chat_id, builder_msg_id, prompt_msg_id)
    VALUES (?, '[]', '', '', '', 0, '', '', 0, 0, '', '', '', '', '', 0, 0)
    ON CONFLICT(user_id) DO UPDATE SET
      hadiah = '[]',
      syarat = '',
      claim = '',
      duration_text = '',
      end_time_ts = 0,
      end_time_str = '',
      pdn = '',
      has_pdn = 0,
      pdn_skipped = 0,
      pending_step = '',
      pending_hadiah_name = '',
      post_channel = '',
      catatan = '',
      builder_chat_id = '',
      builder_msg_id = 0,
      prompt_msg_id = 0
  `).run(uid);
  return getGiveawayDraft(uid);
}

function saveGiveawayDraft(userId, draft) {
  const uid = String(userId);
  db.prepare(`
    INSERT INTO giveaway_drafts (user_id, hadiah, syarat, claim, duration_text, end_time_ts, end_time_str, pdn, has_pdn, pdn_skipped, pending_step, pending_hadiah_name, post_channel, catatan, builder_chat_id, builder_msg_id, prompt_msg_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      hadiah = excluded.hadiah,
      syarat = excluded.syarat,
      claim = excluded.claim,
      duration_text = excluded.duration_text,
      end_time_ts = excluded.end_time_ts,
      end_time_str = excluded.end_time_str,
      pdn = excluded.pdn,
      has_pdn = excluded.has_pdn,
      pdn_skipped = excluded.pdn_skipped,
      pending_step = excluded.pending_step,
      pending_hadiah_name = excluded.pending_hadiah_name,
      post_channel = excluded.post_channel,
      catatan = excluded.catatan,
      builder_chat_id = excluded.builder_chat_id,
      builder_msg_id = excluded.builder_msg_id,
      prompt_msg_id = excluded.prompt_msg_id
  `).run(
    uid,
    JSON.stringify(draft.hadiah || []),
    draft.syarat || '',
    draft.claim || '',
    draft.duration_text || '',
    Number(draft.end_time_ts || 0),
    draft.end_time_str || '',
    draft.pdn || '',
    draft.has_pdn ? 1 : 0,
    draft.pdn_skipped ? 1 : 0,
    draft.pending_step || '',
    draft.pending_hadiah_name || '',
    draft.post_channel || '',
    draft.catatan || '',
    draft.builder_chat_id || '',
    Number(draft.builder_msg_id || 0),
    Number(draft.prompt_msg_id || 0)
  );
}

function clearGiveawayDraft(userId) {
  db.prepare('DELETE FROM giveaway_drafts WHERE user_id = ?').run(String(userId));
}

function createGiveaway(creatorId, creatorName, chatId, messageId, draft, giveawayNum) {
  const info = db.prepare(`
    INSERT INTO giveaways (giveaway_num, creator_id, creator_name, chat_id, post_channel, message_id, mirror_chat_id, mirror_message_id, finish_message_id, hadiah, syarat, claim, duration_text, end_time_ts, end_time_str, catatan, pdn, has_pdn, status, winners_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '', 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', ?)
  `).run(
    Number(giveawayNum),
    String(creatorId),
    creatorName || 'User',
    String(chatId),
    String(draft.post_channel || ''),
    Number(messageId || 0),
    JSON.stringify(draft.hadiah || []),
    draft.syarat || '',
    draft.claim || '',
    draft.duration_text || '',
    Number(draft.end_time_ts || 0),
    draft.end_time_str || '',
    String(draft.catatan || ''),
    draft.pdn || '',
    draft.has_pdn ? 1 : 0,
    Date.now()
  );
  return Number(info.lastInsertRowid);
}

function updateGiveawayMessage(id, chatId, messageId) {
  db.prepare('UPDATE giveaways SET chat_id = ?, message_id = ? WHERE id = ?').run(String(chatId), Number(messageId), Number(id));
}

function setGiveawayMirrorMessage(id, mirrorChatId, mirrorMessageId) {
  db.prepare('UPDATE giveaways SET mirror_chat_id = ?, mirror_message_id = ? WHERE id = ?').run(String(mirrorChatId || ''), Number(mirrorMessageId || 0), Number(id));
}

function setGiveawayFinishMessageId(id, finishMessageId, pinnedAt = Date.now()) {
  db.prepare('UPDATE giveaways SET finish_message_id = ?, finish_pinned_at = ? WHERE id = ?').run(
    Number(finishMessageId || 0),
    Number(finishMessageId || 0) > 0 ? Number(pinnedAt || Date.now()) : 0,
    Number(id)
  );
}

function getFinishedPinnedGiveaways(chatId) {
  return db.prepare("SELECT id, finish_message_id, finish_pinned_at FROM giveaways WHERE chat_id = ? AND status = 'finished' AND COALESCE(finish_message_id, 0) > 0").all(String(chatId));
}

function getExpiredPinnedGiveaways(maxAgeMs = 24 * 60 * 60 * 1000) {
  const cutoff = Date.now() - Math.max(1000, Number(maxAgeMs) || 86400000);
  return db.prepare(
    "SELECT id, chat_id, finish_message_id, finish_pinned_at FROM giveaways WHERE status = 'finished' AND COALESCE(finish_message_id, 0) > 0 AND COALESCE(finish_pinned_at, 0) > 0 AND finish_pinned_at <= ?"
  ).all(cutoff);
}

function clearGiveawayFinishMessageId(id) {
  db.prepare('UPDATE giveaways SET finish_message_id = 0, finish_pinned_at = 0 WHERE id = ?').run(Number(id));
}

function deleteGiveaway(id) {
  db.prepare('DELETE FROM giveaway_participants WHERE giveaway_id = ?').run(Number(id));
  db.prepare('DELETE FROM giveaways WHERE id = ?').run(Number(id));
}

function getActiveGiveaways() {
  const rows = db.prepare("SELECT * FROM giveaways WHERE status = 'active'").all();
  return rows.map((row) => {
    let hadiah = [];
    try { hadiah = JSON.parse(row.hadiah || '[]'); } catch (_) {}
    return { ...row, hadiah: Array.isArray(hadiah) ? hadiah : [] };
  });
}

function getGiveaway(id) {
  const row = db.prepare('SELECT * FROM giveaways WHERE id = ?').get(Number(id));
  if (!row) return null;
  let hadiah = [];
  try { hadiah = JSON.parse(row.hadiah || '[]'); } catch (_) {}
  return { ...row, hadiah: Array.isArray(hadiah) ? hadiah : [] };
}

function finishGiveawayAtomically(id, winnersText) {
  const res = db.prepare("UPDATE giveaways SET status = 'finished', winners_text = ? WHERE id = ? AND status = 'active'").run(winnersText, Number(id));
  return res.changes > 0;
}

function addGiveawayParticipant(giveawayId, user) {
  const uid = String(user.id);
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.name || user.username || 'User';
  const uname = user.username ? `@${String(user.username).replace(/^@+/, '')}` : '';
  const tx = db.transaction(() => {
    const info = db.prepare(`
      INSERT OR IGNORE INTO giveaway_participants (giveaway_id, user_id, user_name, username, joined_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(Number(giveawayId), uid, name, uname, Date.now());
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM giveaway_participants WHERE giveaway_id = ?').get(Number(giveawayId));
    const count = countRow ? Number(countRow.cnt) : 0;
    if (info.changes === 0) {
      return { success: false, alreadyJoined: true, count };
    }
    return { success: true, alreadyJoined: false, count };
  });
  return tx();
}

function getGiveawayParticipantCount(giveawayId) {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM giveaway_participants WHERE giveaway_id = ?').get(Number(giveawayId));
  return row ? Number(row.cnt) : 0;
}

function getGiveawayParticipants(giveawayId) {
  return db.prepare('SELECT * FROM giveaway_participants WHERE giveaway_id = ? ORDER BY joined_at ASC').all(Number(giveawayId));
}

function getUserGiveaways(userId) {
  const rows = db.prepare('SELECT * FROM giveaways WHERE creator_id = ? ORDER BY id DESC LIMIT 20').all(String(userId));
  return rows.map((r) => ({
    ...r,
    participant_count: getGiveawayParticipantCount(r.id)
  }));
}

function getNextGiveawayNum() {
  const seqVal = parseInt(getSetting('giveaway_seq_v2', '0') || '0', 10) || 0;
  const resetTs = parseInt(getSetting('giveaway_v2_reset_ts', '0') || '0', 10) || 0;
  let maxNum = 0;
  if (resetTs > 0) {
    const maxRow = db.prepare('SELECT COALESCE(MAX(giveaway_num), 0) AS m FROM giveaways WHERE created_at >= ?').get(resetTs);
    maxNum = maxRow ? Number(maxRow.m || 0) : 0;
  }
  return Math.max(seqVal, maxNum) + 1;
}

function setGiveawaySeq(num, createdAtTs = 0) {
  const current = parseInt(getSetting('giveaway_seq_v2', '0') || '0', 10) || 0;
  const next = Math.max(current, Number(num) || 0);
  if (!getSetting('giveaway_v2_reset_ts', '')) {
    setSetting('giveaway_v2_reset_ts', String(Number(createdAtTs) > 0 ? Number(createdAtTs) : Date.now()));
  }
  setSetting('giveaway_seq_v2', String(next));
  return next;
}

function getGiveawayLeaderboard(limit = 20) {
  return db.prepare(`
    SELECT
      g.creator_id,
      COALESCE(NULLIF(u.name, ''), g.creator_name, 'User') AS creator_name,
      COALESCE(u.push_name, '') AS username,
      COUNT(DISTINCT g.id) AS total_giveaways,
      COUNT(gp.user_id) AS total_participants
    FROM giveaways g
    LEFT JOIN users u ON u.id = g.creator_id
    LEFT JOIN giveaway_participants gp ON gp.giveaway_id = g.id
    GROUP BY g.creator_id
    ORDER BY total_giveaways DESC, total_participants DESC
    LIMIT ?
  `).all(Number(limit));
}

function addGroupWarn(groupId, userId, reason = '') {
  const gid = String(groupId);
  const uid = String(userId);
  const existing = db.prepare('SELECT warn_count FROM group_warns WHERE group_id = ? AND user_id = ?').get(gid, uid);
  const nextCount = (existing ? Number(existing.warn_count || 0) : 0) + 1;
  db.prepare(`
    INSERT INTO group_warns (group_id, user_id, warn_count, last_reason, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(group_id, user_id) DO UPDATE SET
      warn_count = excluded.warn_count,
      last_reason = excluded.last_reason,
      updated_at = excluded.updated_at
  `).run(gid, uid, nextCount, String(reason || '').slice(0, 200), Date.now());
  return nextCount;
}

function getGroupWarns(groupId, userId) {
  const row = db.prepare('SELECT * FROM group_warns WHERE group_id = ? AND user_id = ?').get(String(groupId), String(userId));
  return row ? Number(row.warn_count || 0) : 0;
}

function resetGroupWarns(groupId, userId) {
  db.prepare('DELETE FROM group_warns WHERE group_id = ? AND user_id = ?').run(String(groupId), String(userId));
}

function createMenfessLog({
  threadId = 0,
  parentId = 0,
  senderId,
  senderName = '',
  senderUsername = '',
  receiverId,
  receiverName = '',
  receiverUsername = '',
  aliasFrom = 'Anonim',
  message,
  isReply = 0
}) {
  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO menfess_logs (
      thread_id, parent_id, sender_id, sender_name, sender_username,
      receiver_id, receiver_name, receiver_username, alias_from, message, is_reply, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(threadId) || 0,
    Number(parentId) || 0,
    String(senderId),
    String(senderName || ''),
    String(senderUsername || '').replace(/^@+/, ''),
    String(receiverId),
    String(receiverName || ''),
    String(receiverUsername || '').replace(/^@+/, ''),
    String(aliasFrom || 'Anonim').slice(0, 60),
    String(message || '').slice(0, 1500),
    isReply ? 1 : 0,
    now
  );
  const id = Number(info.lastInsertRowid);
  const finalThread = Number(threadId) || id;
  if (!Number(threadId)) {
    db.prepare('UPDATE menfess_logs SET thread_id = ? WHERE id = ?').run(finalThread, id);
  }
  return { id, thread_id: finalThread, created_at: now };
}

function getMenfessById(id) {
  return db.prepare('SELECT * FROM menfess_logs WHERE id = ?').get(Number(id)) || null;
}

function listMenfessLogs(limit = 25) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 25));
  return db.prepare('SELECT * FROM menfess_logs ORDER BY id DESC LIMIT ?').all(lim);
}

function listMenfessLogsByType(isReplyFlag, limit = 25) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 25));
  const flag = isReplyFlag ? 1 : 0;
  return db.prepare('SELECT * FROM menfess_logs WHERE is_reply = ? ORDER BY id DESC LIMIT ?').all(flag, lim);
}

function setMenfessReplyState(userId, state) {
  db.prepare(`
    INSERT INTO menfess_reply_state (user_id, menfess_id, thread_id, target_id, target_username, target_name, alias_label, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      menfess_id = excluded.menfess_id,
      thread_id = excluded.thread_id,
      target_id = excluded.target_id,
      target_username = excluded.target_username,
      target_name = excluded.target_name,
      alias_label = excluded.alias_label,
      updated_at = excluded.updated_at
  `).run(
    String(userId),
    Number(state.menfessId),
    Number(state.threadId || state.menfessId),
    String(state.targetId),
    String(state.targetUsername || '').replace(/^@+/, ''),
    String(state.targetName || ''),
    String(state.aliasLabel || 'Anonim').slice(0, 60),
    Date.now()
  );
}

function getMenfessReplyState(userId) {
  const row = db.prepare('SELECT * FROM menfess_reply_state WHERE user_id = ?').get(String(userId));
  if (!row) return null;
  if (Date.now() - Number(row.updated_at || 0) > 30 * 60 * 1000) {
    db.prepare('DELETE FROM menfess_reply_state WHERE user_id = ?').run(String(userId));
    return null;
  }
  return row;
}

function clearMenfessReplyState(userId) {
  db.prepare('DELETE FROM menfess_reply_state WHERE user_id = ?').run(String(userId));
}

const QUIZ_DRAFT_TTL_MS = 5 * 60 * 1000;

function parseQuizRow(row) {
  if (!row) return null;
  let options = [];
  try { options = JSON.parse(row.options_json || '[]'); } catch (_) {}
  return {
    ...row,
    options: Array.isArray(options) ? options : []
  };
}

function getQuizDraft(userId, allowExpiredFlag = false) {
  const row = db.prepare('SELECT * FROM quiz_drafts WHERE user_id = ?').get(String(userId));
  if (!row) return null;
  const expired = Date.now() - Number(row.updated_at || 0) > QUIZ_DRAFT_TTL_MS;
  if (expired) {
    db.prepare('DELETE FROM quiz_drafts WHERE user_id = ?').run(String(userId));
    return allowExpiredFlag ? { expired: true } : null;
  }
  return parseQuizRow(row);
}

function saveQuizDraft(userId, patch = {}) {
  const uid = String(userId);
  const existing = db.prepare('SELECT * FROM quiz_drafts WHERE user_id = ?').get(uid) || {};
  const now = Date.now();
  const optionsJson = patch.options !== undefined
    ? JSON.stringify(patch.options)
    : (patch.options_json !== undefined ? String(patch.options_json) : (existing.options_json || '[]'));

  db.prepare(`
    INSERT INTO quiz_drafts (
      user_id, step, question, options_json, correct_index,
      target_chat_id, target_username, target_title, target_type, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      step = excluded.step,
      question = excluded.question,
      options_json = excluded.options_json,
      correct_index = excluded.correct_index,
      target_chat_id = excluded.target_chat_id,
      target_username = excluded.target_username,
      target_title = excluded.target_title,
      target_type = excluded.target_type,
      updated_at = excluded.updated_at
  `).run(
    uid,
    String(patch.step ?? existing.step ?? 'question'),
    String(patch.question ?? existing.question ?? ''),
    optionsJson,
    Number(patch.correct_index ?? existing.correct_index ?? -1),
    String(patch.target_chat_id ?? existing.target_chat_id ?? ''),
    String(patch.target_username ?? existing.target_username ?? ''),
    String(patch.target_title ?? existing.target_title ?? ''),
    String(patch.target_type ?? existing.target_type ?? ''),
    Number(existing.created_at || now),
    now
  );
  return getQuizDraft(uid);
}

function deleteQuizDraft(userId) {
  const res = db.prepare('DELETE FROM quiz_drafts WHERE user_id = ?').run(String(userId));
  return res.changes > 0;
}

function createQuizRecord(data) {
  const now = Date.now();
  const postedAt = Number(data.posted_at || now);
  const expiresAt = Number(data.expires_at || (postedAt + 30000));
  const info = db.prepare(`
    INSERT INTO quizzes (
      creator_id, creator_name, creator_username, chat_id, chat_username, chat_title, chat_type,
      discussion_chat_id, message_id, discussion_msg_id, poll_id, question, options_json, correct_index,
      status, posted_at, expires_at, finished_at, winner_id, winner_name, winner_username, winner_ms, timeout_announced, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, 0, '', '', '', 0, 0, ?)
  `).run(
    String(data.creator_id),
    String(data.creator_name || ''),
    String(data.creator_username || '').replace(/^@+/, ''),
    String(data.chat_id),
    String(data.chat_username || '').replace(/^@+/, ''),
    String(data.chat_title || ''),
    String(data.chat_type || 'supergroup'),
    String(data.discussion_chat_id || ''),
    Number(data.message_id || 0),
    Number(data.discussion_msg_id || 0),
    String(data.poll_id || ''),
    String(data.question || ''),
    JSON.stringify(data.options || []),
    Number(data.correct_index),
    postedAt,
    expiresAt,
    now
  );
  return getQuizById(Number(info.lastInsertRowid));
}

function getQuizById(id) {
  const row = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(Number(id));
  return parseQuizRow(row);
}

function getQuizByPollId(pollId) {
  const pid = String(pollId || '').trim();
  if (!pid) return null;
  const row = db.prepare('SELECT * FROM quizzes WHERE poll_id = ? LIMIT 1').get(pid);
  return parseQuizRow(row);
}

function getActiveQuizForChat(chatId) {
  const row = db.prepare("SELECT * FROM quizzes WHERE chat_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1").get(String(chatId));
  if (!row) return null;
  if (Date.now() > Number(row.expires_at || 0)) {
    return null;
  }
  return parseQuizRow(row);
}

function getExpiredActiveQuizzes(now = Date.now()) {
  const rows = db.prepare("SELECT * FROM quizzes WHERE status = 'active' AND expires_at <= ? ORDER BY id ASC").all(Number(now));
  return rows.map(parseQuizRow);
}

function markQuizExpiredAtomically(quizId) {
  const now = Date.now();
  const res = db.prepare(
    "UPDATE quizzes SET status = 'expired', finished_at = ?, timeout_announced = 1 WHERE id = ? AND status = 'active'"
  ).run(now, Number(quizId));
  return res.changes === 1 ? getQuizById(quizId) : null;
}

function recordQuizAnswerAndTryWinAtomically({ quizId, userId, userName, username, choiceIndex, now = Date.now() }) {
  const tx = db.transaction(() => {
    const qRow = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(Number(quizId));
    if (!qRow) return { outcome: 'not_found' };
    const quiz = parseQuizRow(qRow);
    const uid = String(userId);
    const ts = Number(now);

    if (String(quiz.creator_id) === uid) {
      return { outcome: 'creator', quiz };
    }

    if (quiz.status !== 'active') {
      if (quiz.status === 'finished' && quiz.winner_id) {
        const elapsedSinceWin = ts - Number(quiz.finished_at || 0);
        return { outcome: elapsedSinceWin <= 60000 ? 'late' : 'ended', quiz };
      }
      return { outcome: 'ended', quiz };
    }

    if (ts > Number(quiz.expires_at || 0)) {
      return { outcome: 'expired_now', quiz };
    }

    const prev = db.prepare('SELECT * FROM quiz_answers WHERE quiz_id = ? AND user_id = ?').get(Number(quizId), uid);
    if (prev) {
      return { outcome: prev.is_correct ? 'already_won' : 'already_wrong', quiz };
    }

    const isCorrect = Number(choiceIndex) === Number(quiz.correct_index);
    const cleanUname = String(username || '').replace(/^@+/, '').trim();
    const cleanName = String(userName || 'Peserta').trim();

    db.prepare(`
      INSERT INTO quiz_answers (quiz_id, user_id, user_name, username, choice_index, is_correct, clicked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(Number(quizId), uid, cleanName, cleanUname, Number(choiceIndex), isCorrect ? 1 : 0, ts);

    if (!isCorrect) {
      return { outcome: 'wrong', quiz };
    }

    const timerMs = Math.max(100, ts - Number(quiz.posted_at || ts));
    const upd = db.prepare(`
      UPDATE quizzes
      SET status = 'finished', finished_at = ?, winner_id = ?, winner_name = ?, winner_username = ?, winner_ms = ?
      WHERE id = ? AND status = 'active' AND expires_at >= ?
    `).run(ts, uid, cleanName, cleanUname, timerMs, Number(quizId), ts);

    if (upd.changes !== 1) {
      const latest = getQuizById(quizId);
      return { outcome: 'late', quiz: latest || quiz };
    }

    const wonQuiz = getQuizById(quizId);
    return { outcome: 'winner', quiz: wonQuiz, timerMs };
  });
  return tx();
}

function createOrUpdateTapEmojiRound({ roundId, emoji, startedAt = Date.now(), inlineMessageId = '', chatId = '', messageId = 0 }) {
  const rid = String(roundId || '').trim();
  if (!rid) return null;
  const ts = Number(startedAt || Date.now());
  db.prepare(`
    INSERT INTO tap_emoji_rounds (
      round_id, emoji, started_at, status, inline_message_id, chat_id, message_id
    ) VALUES (?, ?, ?, 'active', ?, ?, ?)
    ON CONFLICT(round_id) DO UPDATE SET
      started_at = CASE WHEN tap_emoji_rounds.status = 'active' THEN excluded.started_at ELSE tap_emoji_rounds.started_at END,
      inline_message_id = COALESCE(NULLIF(excluded.inline_message_id, ''), tap_emoji_rounds.inline_message_id),
      chat_id = COALESCE(NULLIF(excluded.chat_id, ''), tap_emoji_rounds.chat_id),
      message_id = CASE WHEN excluded.message_id > 0 THEN excluded.message_id ELSE tap_emoji_rounds.message_id END
  `).run(rid, String(emoji || '🎯'), ts, String(inlineMessageId || ''), String(chatId || ''), Number(messageId || 0));
  return db.prepare('SELECT * FROM tap_emoji_rounds WHERE round_id = ?').get(rid);
}

function getTapEmojiRound(roundId) {
  const rid = String(roundId || '').trim();
  if (!rid) return null;
  return db.prepare('SELECT * FROM tap_emoji_rounds WHERE round_id = ?').get(rid) || null;
}

function getTapEmojiWins(userId) {
  const row = db.prepare('SELECT wins FROM tap_emoji_wins WHERE user_id = ?').get(String(userId));
  return row ? Number(row.wins || 0) : 0;
}

const TAP_EMOJI_IDLE_RESET_MS = 30 * 60 * 1000;

function claimTapEmojiWinAtomically({
  roundId,
  emoji,
  fallbackStartedAt = Date.now(),
  inlineMessageId = '',
  chatId = '',
  messageId = 0,
  userId,
  userName,
  username,
  now = Date.now(),
  wonWib = '',
  wibDate = '',
  idleResetMs = TAP_EMOJI_IDLE_RESET_MS
}) {
  const tx = db.transaction(() => {
    const rid = String(roundId || '').trim();
    const uid = String(userId || '').trim();
    const cleanName = String(userName || 'Pemenang').trim();
    const cleanUname = String(username || '').replace(/^@+/, '').trim();
    const ts = Number(now || Date.now());
    const fallbackStart = Number(fallbackStartedAt || ts);
    const currentWibDate = String(wibDate || getWibParts(new Date(ts)).yyyymmdd || '');
    if (!rid || !uid) return { outcome: 'invalid' };

    const existing = db.prepare('SELECT * FROM tap_emoji_rounds WHERE round_id = ?').get(rid);
    if (existing && existing.status === 'finished') {
      return { outcome: 'already_won', round: existing };
    }

    const startTs = existing && Number(existing.started_at) > 0
      ? Number(existing.started_at)
      : fallbackStart;
    const elapsedMs = Math.max(100, ts - startTs);

    if (existing) {
      const upd = db.prepare(`
        UPDATE tap_emoji_rounds
        SET status = 'finished',
            inline_message_id = COALESCE(NULLIF(?, ''), inline_message_id),
            chat_id = COALESCE(NULLIF(?, ''), chat_id),
            message_id = CASE WHEN ? > 0 THEN ? ELSE message_id END,
            winner_id = ?,
            winner_name = ?,
            winner_username = ?,
            winner_ms = ?,
            won_at = ?,
            won_wib = ?
        WHERE round_id = ? AND status = 'active'
      `).run(
        String(inlineMessageId || ''),
        String(chatId || ''),
        Number(messageId || 0),
        Number(messageId || 0),
        uid,
        cleanName,
        cleanUname,
        elapsedMs,
        ts,
        String(wonWib || ''),
        rid
      );
      if (upd.changes !== 1) {
        const latest = db.prepare('SELECT * FROM tap_emoji_rounds WHERE round_id = ?').get(rid);
        return { outcome: 'already_won', round: latest || existing };
      }
    } else {
      const ins = db.prepare(`
        INSERT OR IGNORE INTO tap_emoji_rounds (
          round_id, emoji, started_at, status, inline_message_id, chat_id, message_id,
          winner_id, winner_name, winner_username, winner_ms, won_at, won_wib
        ) VALUES (?, ?, ?, 'finished', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        rid,
        String(emoji || '🎯'),
        startTs,
        String(inlineMessageId || ''),
        String(chatId || ''),
        Number(messageId || 0),
        uid,
        cleanName,
        cleanUname,
        elapsedMs,
        ts,
        String(wonWib || '')
      );
      if (ins.changes !== 1) {
        const latest = db.prepare('SELECT * FROM tap_emoji_rounds WHERE round_id = ?').get(rid);
        return { outcome: 'already_won', round: latest || null };
      }
    }

    // Session reset check: idle > 30 mins OR new WIB calendar date resets win counts back to 0!
    const sess = db.prepare('SELECT * FROM tap_emoji_session WHERE id = 1').get() || null;
    const isIdleExpired = !sess || (ts - Number(sess.last_played_at || 0)) > Number(idleResetMs);
    const isNewDay = !sess || (currentWibDate && String(sess.wib_date || '') !== currentWibDate);
    const sessionReset = Boolean(isIdleExpired || isNewDay);

    let sessionStartedAt = ts;
    let prevWinner = null;
    let wasTikung = false;
    let streak = 1;

    if (sessionReset) {
      db.prepare('DELETE FROM tap_emoji_wins').run();
      sessionStartedAt = ts;
    } else {
      sessionStartedAt = Number(sess.session_started_at || ts);
      if (sess.last_winner_id) {
        prevWinner = {
          id: String(sess.last_winner_id),
          name: String(sess.last_winner_name || 'Pemain'),
          username: String(sess.last_winner_username || '').replace(/^@+/, '').trim()
        };
        if (prevWinner.id === uid) {
          streak = Math.max(1, Number(sess.last_streak || 1)) + 1;
        } else {
          wasTikung = true;
          streak = 1;
        }
      }
    }

    db.prepare(`
      INSERT INTO tap_emoji_session (
        id, session_started_at, last_played_at, wib_date,
        last_winner_id, last_winner_name, last_winner_username, last_streak
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        session_started_at = excluded.session_started_at,
        last_played_at = excluded.last_played_at,
        wib_date = excluded.wib_date,
        last_winner_id = excluded.last_winner_id,
        last_winner_name = excluded.last_winner_name,
        last_winner_username = excluded.last_winner_username,
        last_streak = excluded.last_streak
    `).run(sessionStartedAt, ts, currentWibDate, uid, cleanName, cleanUname, streak);

    db.prepare(`
      INSERT INTO tap_emoji_wins (user_id, user_name, username, wins, updated_at)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        wins = tap_emoji_wins.wins + 1,
        user_name = excluded.user_name,
        username = excluded.username,
        updated_at = excluded.updated_at
    `).run(uid, cleanName, cleanUname, ts);

    const winRow = db.prepare('SELECT wins FROM tap_emoji_wins WHERE user_id = ?').get(uid);
    const totalWins = winRow ? Number(winRow.wins || 1) : 1;
    const savedRound = db.prepare('SELECT * FROM tap_emoji_rounds WHERE round_id = ?').get(rid);
    return {
      outcome: 'winner',
      round: savedRound,
      totalWins,
      elapsedMs,
      wasTikung,
      prevWinner,
      streak,
      sessionReset
    };
  });
  return tx();
}

// --- GAME DADU DB HELPERS ---
const DADU_DRAFT_TTL_MS = 10 * 60 * 1000;

function getDaduDraft(userId, checkExpiry = false) {
  const row = db.prepare('SELECT * FROM dadu_drafts WHERE user_id = ?').get(String(userId));
  if (!row) return null;
  if (checkExpiry && Date.now() - Number(row.updated_at || 0) > DADU_DRAFT_TTL_MS) {
    db.prepare('DELETE FROM dadu_drafts WHERE user_id = ?').run(String(userId));
    return { expired: true };
  }
  return row;
}

function saveDaduDraft(userId, patch = {}) {
  const uid = String(userId);
  const now = Date.now();
  const prev = db.prepare('SELECT * FROM dadu_drafts WHERE user_id = ?').get(uid) || {};
  const next = {
    user_id: uid,
    step: patch.step !== undefined ? String(patch.step) : String(prev.step || 'target'),
    target_chat_id: patch.target_chat_id !== undefined ? String(patch.target_chat_id) : String(prev.target_chat_id || ''),
    target_username: patch.target_username !== undefined ? String(patch.target_username) : String(prev.target_username || ''),
    target_title: patch.target_title !== undefined ? String(patch.target_title) : String(prev.target_title || ''),
    target_type: patch.target_type !== undefined ? String(patch.target_type) : String(prev.target_type || ''),
    linked_chat_id: patch.linked_chat_id !== undefined ? String(patch.linked_chat_id) : String(prev.linked_chat_id || ''),
    duration_min: patch.duration_min !== undefined ? Number(patch.duration_min || 0) : Number(prev.duration_min || 0),
    claim_target: patch.claim_target !== undefined ? String(patch.claim_target || '') : String(prev.claim_target || ''),
    note_text: patch.note_text !== undefined ? String(patch.note_text || '') : String(prev.note_text || ''),
    created_at: Number(prev.created_at || now),
    updated_at: now
  };
  db.prepare(`
    INSERT INTO dadu_drafts (
      user_id, step, target_chat_id, target_username, target_title, target_type, linked_chat_id, duration_min, claim_target, note_text, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      step = excluded.step,
      target_chat_id = excluded.target_chat_id,
      target_username = excluded.target_username,
      target_title = excluded.target_title,
      target_type = excluded.target_type,
      linked_chat_id = excluded.linked_chat_id,
      duration_min = excluded.duration_min,
      claim_target = excluded.claim_target,
      note_text = excluded.note_text,
      updated_at = excluded.updated_at
  `).run(
    next.user_id,
    next.step,
    next.target_chat_id,
    next.target_username,
    next.target_title,
    next.target_type,
    next.linked_chat_id,
    next.duration_min,
    next.claim_target,
    next.note_text,
    next.created_at,
    next.updated_at
  );
  return next;
}

function deleteDaduDraft(userId) {
  db.prepare('DELETE FROM dadu_drafts WHERE user_id = ?').run(String(userId));
}

function parseDaduGameRow(row) {
  if (!row) return null;
  let participants = [];
  let winners = [];
  let picked_ids = [];
  try { participants = JSON.parse(row.participants_json || '[]'); } catch (_) {}
  try { winners = JSON.parse(row.winners_json || '[]'); } catch (_) {}
  try { picked_ids = JSON.parse(row.picked_ids_json || '[]'); } catch (_) {}
  if (!Array.isArray(participants)) participants = [];
  if (!Array.isArray(winners)) winners = [];
  if (!Array.isArray(picked_ids)) picked_ids = [];
  return { ...row, participants, winners, picked_ids };
}

function createDaduGame(data) {
  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO dadu_games (
      creator_id, chat_id, chat_username, chat_title, chat_type, discussion_chat_id,
      reg_message_id, announce_message_id, discussion_msg_id, participants_json, winners_json, picked_ids_json, max_rounds, claim_target, note_text, duration_min,
      reg_ends_at, status, current_player_id, current_player_name, current_player_username,
      target_number, attempts_left, round_ends_at, round_num, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, '[]', '[]', '[]', ?, ?, ?, ?, ?, 'registering', '', '', '', 0, 3, 0, 0, ?, ?)
  `).run(
    String(data.creator_id),
    String(data.chat_id),
    String(data.chat_username || '').replace(/^@+/, ''),
    String(data.chat_title || ''),
    String(data.chat_type || 'supergroup'),
    String(data.discussion_chat_id || ''),
    Number(data.max_rounds || 0),
    String(data.claim_target || ''),
    String(data.note_text || ''),
    Number(data.duration_min || 1),
    Number(data.reg_ends_at || (now + 60000)),
    now,
    now
  );
  return getDaduGameById(info.lastInsertRowid);
}

function getDaduGameById(id) {
  const row = db.prepare('SELECT * FROM dadu_games WHERE id = ?').get(Number(id));
  return parseDaduGameRow(row);
}

function getActiveDaduGameForChat(chatId) {
  const cid = String(chatId || '');
  const row = db.prepare(
    "SELECT * FROM dadu_games WHERE (chat_id = ? OR discussion_chat_id = ?) AND status IN ('registering', 'picking', 'playing', 'round_end') ORDER BY id DESC LIMIT 1"
  ).get(cid, cid);
  return parseDaduGameRow(row);
}

function getPlayingDaduGameForChat(chatId) {
  const cid = String(chatId || '');
  const row = db.prepare(
    "SELECT * FROM dadu_games WHERE (chat_id = ? OR discussion_chat_id = ?) AND status = 'playing' ORDER BY id DESC LIMIT 1"
  ).get(cid, cid);
  return parseDaduGameRow(row);
}

function updateDaduGame(id, patch = {}) {
  const now = Date.now();
  const fields = [];
  const vals = [];
  const allowed = [
    'discussion_chat_id', 'reg_message_id', 'announce_message_id', 'discussion_msg_id',
    'participants_json', 'winners_json', 'picked_ids_json', 'max_rounds', 'claim_target', 'note_text', 'status', 'current_player_id', 'current_player_name',
    'current_player_username', 'target_number', 'attempts_left', 'round_ends_at', 'round_num'
  ];
  for (const k of allowed) {
    if (patch[k] !== undefined) {
      fields.push(`${k} = ?`);
      vals.push(patch[k]);
    }
  }
  if (patch.participants !== undefined) {
    fields.push('participants_json = ?');
    vals.push(JSON.stringify(patch.participants));
  }
  if (patch.winners !== undefined) {
    fields.push('winners_json = ?');
    vals.push(JSON.stringify(patch.winners));
  }
  if (patch.picked_ids !== undefined) {
    fields.push('picked_ids_json = ?');
    vals.push(JSON.stringify(patch.picked_ids));
  }
  fields.push('updated_at = ?');
  vals.push(now);
  vals.push(Number(id));
  db.prepare(`UPDATE dadu_games SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
  return getDaduGameById(id);
}

function toggleDaduParticipantAtomically(gameId, user) {
  const tx = db.transaction(() => {
    const row = db.prepare('SELECT * FROM dadu_games WHERE id = ?').get(Number(gameId));
    if (!row) return { outcome: 'not_found' };
    if (row.status !== 'registering') return { outcome: 'closed', game: parseDaduGameRow(row) };
    if (Date.now() >= Number(row.reg_ends_at || 0)) return { outcome: 'expired', game: parseDaduGameRow(row) };

    const game = parseDaduGameRow(row);
    const uid = String(user.id);
    const firstName = String(user.first_name || user.username || 'Pemain').trim();
    const username = String(user.username || '').replace(/^@+/, '').trim();
    const idx = game.participants.findIndex((p) => String(p.id) === uid);

    let action = 'joined';
    if (idx >= 0) {
      game.participants.splice(idx, 1);
      action = 'left';
    } else {
      game.participants.push({ id: uid, first_name: firstName, username });
    }
    const now = Date.now();
    db.prepare('UPDATE dadu_games SET participants_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(game.participants),
      now,
      game.id
    );
    return { outcome: action, game: getDaduGameById(game.id) };
  });
  return tx();
}

function getExpiredDaduRegistrations(now = Date.now()) {
  return db.prepare("SELECT * FROM dadu_games WHERE status = 'registering' AND reg_ends_at <= ? ORDER BY id ASC")
    .all(Number(now))
    .map(parseDaduGameRow);
}

function getExpiredDaduRounds(now = Date.now()) {
  return db.prepare("SELECT * FROM dadu_games WHERE status = 'playing' AND round_ends_at > 0 AND round_ends_at <= ? ORDER BY id ASC")
    .all(Number(now))
    .map(parseDaduGameRow);
}

function claimDaduRegistrationCloseAtomically(gameId) {
  const now = Date.now();
  const res = db.prepare("UPDATE dadu_games SET status = 'picking', updated_at = ? WHERE id = ? AND status = 'registering'").run(now, Number(gameId));
  return res.changes === 1 ? getDaduGameById(gameId) : null;
}

function claimDaduRoundTimeoutAtomically(gameId) {
  const now = Date.now();
  const res = db.prepare("UPDATE dadu_games SET status = 'round_end', round_ends_at = 0, updated_at = ? WHERE id = ? AND status = 'playing'").run(now, Number(gameId));
  return res.changes === 1 ? getDaduGameById(gameId) : null;
}

function addDaduPoints(userId, userName, username, delta = 50) {
  const uid = String(userId);
  const now = Date.now();
  const cleanName = String(userName || 'Pemain').trim();
  const cleanUname = String(username || '').replace(/^@+/, '').trim();
  db.prepare(`
    INSERT INTO dadu_points (user_id, user_name, username, points, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      points = dadu_points.points + excluded.points,
      user_name = excluded.user_name,
      username = excluded.username,
      updated_at = excluded.updated_at
  `).run(uid, cleanName, cleanUname, Number(delta || 0), now);
  const row = db.prepare('SELECT * FROM dadu_points WHERE user_id = ?').get(uid);
  return row ? Number(row.points || 0) : 0;
}

function getDaduPoints(userId) {
  const row = db.prepare('SELECT * FROM dadu_points WHERE user_id = ?').get(String(userId));
  return row ? Number(row.points || 0) : 0;
}

module.exports = {
  db,
  OWNER_ID,
  DAILY_LIMIT,
  IS_VERCEL,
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
  addGroupWarn,
  getGroupWarns,
  resetGroupWarns,
  createMenfessLog,
  getMenfessById,
  listMenfessLogs,
  listMenfessLogsByType,
  setMenfessReplyState,
  getMenfessReplyState,
  clearMenfessReplyState,
  getQuizDraft,
  saveQuizDraft,
  deleteQuizDraft,
  createQuizRecord,
  getQuizById,
  getQuizByPollId,
  getActiveQuizForChat,
  getExpiredActiveQuizzes,
  markQuizExpiredAtomically,
  recordQuizAnswerAndTryWinAtomically,
  createOrUpdateTapEmojiRound,
  getTapEmojiRound,
  getTapEmojiWins,
  claimTapEmojiWinAtomically,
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
  addDaduPoints,
  getDaduPoints,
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
  getInviteCountByUser,
  getTotalEventInvites,
  recordEventInvite,
  getInviteLeaderboard,
  EVENT_MIN_GAMES,
  EVENT_MIN_COIN,
  getCurrentEventId,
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
  isRemoteStoreConfigured,
  hydrateDbFromRemote,
  flushDbToRemote,
  acquireRemoteLock,
  releaseRemoteLock,
  scheduleRemoteSync,
  getGiveawayDraft,
  resetGiveawayDraft,
  saveGiveawayDraft,
  clearGiveawayDraft,
  createGiveaway,
  updateGiveawayMessage,
  setGiveawayMirrorMessage,
  setGiveawayFinishMessageId,
  getFinishedPinnedGiveaways,
  getExpiredPinnedGiveaways,
  clearGiveawayFinishMessageId,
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
  findDagetUserByInput
};

function createPengaduan(type, userId, userProfile = {}, content = '') {
  const cleanType = ['laporan', 'saran', 'reqfitur'].includes(String(type)) ? String(type) : 'laporan';
  const cleanContent = String(content || '').trim().slice(0, 1500);
  if (!cleanContent) return null;
  const uid = normalizeScalarId(userId);
  const name = (
    userProfile.name ||
    [userProfile.first_name, userProfile.last_name].filter(Boolean).join(' ') ||
    userProfile.username ||
    'Pengguna'
  ).trim();
  const username = String(userProfile.username || userProfile.push_name || '').replace(/^@+/, '').trim();
  const now = Date.now();
  const res = db.prepare(`
    INSERT INTO pengaduan (type, user_id, user_name, username, content, status, owner_reply, owner_msg_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'pending', '', 0, ?, ?)
  `).run(cleanType, uid, name, username, cleanContent, now, now);
  return db.prepare('SELECT * FROM pengaduan WHERE id = ?').get(res.lastInsertRowid);
}

function getPengaduan(id) {
  return db.prepare('SELECT * FROM pengaduan WHERE id = ?').get(Number(id)) || null;
}

function listPengaduan(typeFilter = null, limit = 50) {
  const lim = Math.max(1, Math.min(200, Number(limit) || 50));
  if (typeFilter && ['laporan', 'saran', 'reqfitur'].includes(String(typeFilter))) {
    return db.prepare('SELECT * FROM pengaduan WHERE type = ? ORDER BY id DESC LIMIT ?').all(String(typeFilter), lim);
  }
  return db.prepare('SELECT * FROM pengaduan ORDER BY id DESC LIMIT ?').all(lim);
}

function updatePengaduanStatus(id, status) {
  const allowed = ['pending', 'approved', 'rejected', 'done'];
  const nextStatus = allowed.includes(String(status)) ? String(status) : 'pending';
  const row = getPengaduan(id);
  if (!row) return null;
  db.prepare('UPDATE pengaduan SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, Date.now(), Number(id));
  return getPengaduan(id);
}

function savePengaduanReply(id, replyText) {
  const row = getPengaduan(id);
  if (!row) return null;
  const cleanReply = String(replyText || '').trim().slice(0, 1500);
  if (!cleanReply) return null;
  db.prepare('UPDATE pengaduan SET owner_reply = ?, updated_at = ? WHERE id = ?').run(cleanReply, Date.now(), Number(id));
  return getPengaduan(id);
}

function setPengaduanOwnerMsgId(id, msgId) {
  db.prepare('UPDATE pengaduan SET owner_msg_id = ? WHERE id = ?').run(Number(msgId || 0), Number(id));
}

function savePengaduanUserFeedback(id, feedbackText) {
  const row = getPengaduan(id);
  if (!row) return null;
  const cleanFb = String(feedbackText || '').trim().slice(0, 1500) || 'kosong';
  db.prepare('UPDATE pengaduan SET user_feedback = ?, updated_at = ? WHERE id = ?').run(cleanFb, Date.now(), Number(id));
  return getPengaduan(id);
}

function resetAllPengaduan() {
  const tx = db.transaction(() => {
    const count = db.prepare('SELECT COUNT(*) AS c FROM pengaduan').get().c;
    db.prepare('DELETE FROM pengaduan').run();
    try {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'pengaduan'").run();
    } catch (_) {}
    setSetting('pengaduan_reply_pending', '');
    db.prepare("DELETE FROM settings WHERE key LIKE 'pg_user_fb_pending:%'").run();
    return count;
  });
  return { ok: true, deleted: tx() };
}

function createDaget(creatorId, creatorProfile = {}, danaUrl = '', maxSlots = 1, requiredChannel = '', requiredChannelLabel = '') {
  const cleanUrl = String(danaUrl || '').trim();
  const slots = Math.max(1, Math.min(500, Math.floor(Number(maxSlots) || 1)));
  if (!cleanUrl) return null;
  const uid = normalizeScalarId(creatorId);
  const name = (
    creatorProfile.name ||
    [creatorProfile.first_name, creatorProfile.last_name].filter(Boolean).join(' ') ||
    creatorProfile.username ||
    'Pengguna'
  ).trim();
  const username = String(creatorProfile.username || creatorProfile.push_name || '').replace(/^@+/, '').trim();
  const cleanChannel = String(requiredChannel || '').trim();
  const cleanLabel = String(requiredChannelLabel || cleanChannel).trim();
  const res = db.prepare(`
    INSERT INTO daget (creator_id, creator_name, creator_username, dana_url, max_slots, required_channel, required_channel_label, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
  `).run(uid, name, username, cleanUrl, slots, cleanChannel, cleanLabel, Date.now());
  return db.prepare('SELECT * FROM daget WHERE id = ?').get(res.lastInsertRowid);
}

function getDaget(id) {
  return db.prepare('SELECT * FROM daget WHERE id = ?').get(Number(id)) || null;
}

function getDagetClaimCount(dagetId) {
  return db.prepare('SELECT COUNT(*) AS c FROM daget_claims WHERE daget_id = ?').get(Number(dagetId)).c;
}

function hasClaimedDaget(dagetId, userId) {
  return Boolean(db.prepare('SELECT 1 FROM daget_claims WHERE daget_id = ? AND user_id = ?').get(Number(dagetId), normalizeScalarId(userId)));
}

function claimDagetAtomically(dagetId, userId, userProfile = {}) {
  const tx = db.transaction(() => {
    const id = Number(dagetId);
    const uid = normalizeScalarId(userId);
    const dg = db.prepare('SELECT * FROM daget WHERE id = ?').get(id);
    if (!dg) return { ok: false, reason: 'not_found' };

    const existing = db.prepare('SELECT 1 FROM daget_claims WHERE daget_id = ? AND user_id = ?').get(id, uid);
    if (existing) {
      return { ok: false, reason: 'already_claimed', daget: dg, count: getDagetClaimCount(id) };
    }

    const currentCount = getDagetClaimCount(id);
    if (dg.status === 'finished' || currentCount >= Number(dg.max_slots || 1)) {
      if (dg.status !== 'finished') {
        db.prepare("UPDATE daget SET status = 'finished' WHERE id = ?").run(id);
      }
      return { ok: false, reason: 'full', daget: dg, count: currentCount };
    }

    const name = (
      userProfile.name ||
      [userProfile.first_name, userProfile.last_name].filter(Boolean).join(' ') ||
      userProfile.username ||
      'Pengguna'
    ).trim();
    const username = String(userProfile.username || userProfile.push_name || '').replace(/^@+/, '').trim();
    const newCount = currentCount + 1;
    db.prepare(`
      INSERT INTO daget_claims (daget_id, user_id, user_name, username, claim_slot, chat_id, message_id, opened_at, claimed_at)
      VALUES (?, ?, ?, ?, ?, '', 0, 0, ?)
    `).run(id, uid, name, username, newCount, Date.now());

    const isFull = newCount >= Number(dg.max_slots || 1);
    if (isFull) {
      db.prepare("UPDATE daget SET status = 'finished' WHERE id = ?").run(id);
    }
    return {
      ok: true,
      daget: db.prepare('SELECT * FROM daget WHERE id = ?').get(id),
      count: newCount,
      remaining: Math.max(0, Number(dg.max_slots || 1) - newCount),
      isFull
    };
  });
  return tx();
}

function setDagetClaimMessage(dagetId, userId, chatId, messageId) {
  db.prepare(`
    UPDATE daget_claims
    SET chat_id = ?, message_id = ?
    WHERE daget_id = ? AND user_id = ?
  `).run(String(chatId || ''), Number(messageId || 0), Number(dagetId), normalizeScalarId(userId));
}

function markDagetClaimOpened(dagetId, userId) {
  const tx = db.transaction(() => {
    const id = Number(dagetId);
    const uid = normalizeScalarId(userId);
    const dg = db.prepare('SELECT * FROM daget WHERE id = ?').get(id);
    if (!dg) return { ok: false, reason: 'not_found' };
    const claim = db.prepare('SELECT * FROM daget_claims WHERE daget_id = ? AND user_id = ?').get(id, uid);
    if (!claim) return { ok: false, reason: 'not_found', daget: dg };
    if (Number(claim.opened_at || 0) > 0) {
      return { ok: false, reason: 'already_opened', claim, daget: dg };
    }
    const openedAt = Date.now();
    db.prepare('UPDATE daget_claims SET opened_at = ? WHERE daget_id = ? AND user_id = ?').run(openedAt, id, uid);
    return {
      ok: true,
      claim: { ...claim, opened_at: openedAt },
      daget: dg
    };
  });
  return tx();
}

function resetAllDaget() {
  const tx = db.transaction(() => {
    const count = db.prepare('SELECT COUNT(*) AS c FROM daget').get().c;
    db.prepare('DELETE FROM daget_claims').run();
    db.prepare('DELETE FROM daget').run();
    try {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'daget'").run();
    } catch (_) {}
    setSetting('daget_reset_v1', '1');
    return count;
  });
  return { ok: true, deleted: tx() };
}

const DAGET_BAN_DURATION_MS = 3 * 24 * 60 * 60 * 1000;

function banDagetUser(userId, userProfile = {}, opts = {}) {
  const uid = normalizeScalarId(userId);
  if (!uid) return null;
  const now = Date.now();
  const durationMs = Number(opts.durationMs || DAGET_BAN_DURATION_MS);
  const bannedUntil = now + durationMs;
  const existingUser = db.prepare('SELECT * FROM users WHERE id = ?').get(uid) || {};
  const existingClaim = db.prepare('SELECT user_name, username FROM daget_claims WHERE user_id = ? ORDER BY claimed_at DESC LIMIT 1').get(uid) || {};
  const name = (
    userProfile.name ||
    userProfile.user_name ||
    [userProfile.first_name, userProfile.last_name].filter(Boolean).join(' ') ||
    existingClaim.user_name ||
    existingUser.name ||
    userProfile.username ||
    'Pengguna'
  ).trim();
  const username = String(
    userProfile.username ||
    userProfile.push_name ||
    existingClaim.username ||
    existingUser.push_name ||
    ''
  ).replace(/^@+/, '').trim();
  const bannedBy = normalizeScalarId(opts.bannedBy || '');
  const dagetId = Number(opts.dagetId || 0);
  const reason = String(opts.reason || '').trim().slice(0, 500);

  db.prepare(`
    INSERT INTO daget_bans (user_id, user_name, username, banned_by, daget_id, reason, banned_until, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      user_name = excluded.user_name,
      username = excluded.username,
      banned_by = excluded.banned_by,
      daget_id = excluded.daget_id,
      reason = excluded.reason,
      banned_until = excluded.banned_until,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `).run(uid, name, username, bannedBy, dagetId, reason, bannedUntil, now, now);
  return db.prepare('SELECT * FROM daget_bans WHERE user_id = ?').get(uid);
}

function unbanDagetUser(userId) {
  const uid = normalizeScalarId(userId);
  if (!uid) return { ok: false, existed: false, ban: null };
  const existing = db.prepare('SELECT * FROM daget_bans WHERE user_id = ?').get(uid) || null;
  if (!existing) {
    return { ok: true, existed: false, ban: null };
  }
  const wasActive = Number(existing.banned_until || 0) > Date.now();
  const now = Date.now();
  db.prepare('UPDATE daget_bans SET banned_until = 0, updated_at = ? WHERE user_id = ?').run(now, uid);
  return {
    ok: true,
    existed: wasActive,
    ban: { ...existing, banned_until: 0, updated_at: now }
  };
}

function getActiveDagetBan(userId) {
  const uid = normalizeScalarId(userId);
  if (!uid) return null;
  const row = db.prepare('SELECT * FROM daget_bans WHERE user_id = ?').get(uid);
  if (!row) return null;
  if (Number(row.banned_until || 0) <= Date.now()) return null;
  return row;
}

function listActiveDagetBans() {
  return db.prepare('SELECT * FROM daget_bans WHERE banned_until > ? ORDER BY banned_until DESC').all(Date.now());
}

function findDagetUserByInput(rawInput) {
  const clean = String(rawInput || '').trim();
  if (!clean) return null;
  if (/^\d+$/.test(clean)) {
    const u = db.prepare('SELECT id, name, push_name FROM users WHERE id = ?').get(clean);
    if (u) return { user_id: String(u.id), name: u.name || 'Pengguna', username: String(u.push_name || '').replace(/^@+/, '') };
    const c = db.prepare('SELECT user_id, user_name, username FROM daget_claims WHERE user_id = ? ORDER BY claimed_at DESC LIMIT 1').get(clean);
    if (c) return { user_id: String(c.user_id), name: c.user_name || 'Pengguna', username: String(c.username || '').replace(/^@+/, '') };
    const b = db.prepare('SELECT user_id, user_name, username FROM daget_bans WHERE user_id = ?').get(clean);
    if (b) return { user_id: String(b.user_id), name: b.user_name || 'Pengguna', username: String(b.username || '').replace(/^@+/, '') };
    return { user_id: clean, name: 'Pengguna', username: '' };
  }
  const uname = clean.replace(/^@+/, '').toLowerCase();
  if (!uname) return null;
  const u = db.prepare('SELECT id, name, push_name FROM users WHERE LOWER(push_name) = ? LIMIT 1').get(uname);
  if (u) return { user_id: String(u.id), name: u.name || 'Pengguna', username: String(u.push_name || '').replace(/^@+/, '') };
  const c = db.prepare('SELECT user_id, user_name, username FROM daget_claims WHERE LOWER(username) = ? ORDER BY claimed_at DESC LIMIT 1').get(uname);
  if (c) return { user_id: String(c.user_id), name: c.user_name || 'Pengguna', username: String(c.username || '').replace(/^@+/, '') };
  const b = db.prepare('SELECT user_id, user_name, username FROM daget_bans WHERE LOWER(username) = ? LIMIT 1').get(uname);
  if (b) return { user_id: String(b.user_id), name: b.user_name || 'Pengguna', username: String(b.username || '').replace(/^@+/, '') };
  return null;
}
