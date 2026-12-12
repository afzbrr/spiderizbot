const path = require('path');
const Database = require('better-sqlite3');

const OWNER_ID = String(process.env.OWNER_ID || '6189849073');
const DB_PATH = path.join(__dirname, '..', 'spideriz.db');
const DAILY_LIMIT = 100;
const LIMIT_RESET_MS = 24 * 60 * 60 * 1000;

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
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
  ensureColumn('groups', 'link', 'TEXT');
  ensureColumn('groups', 'member_count', 'INTEGER DEFAULT 0');
  ensureColumn('groups', 'is_approved', 'INTEGER DEFAULT 0');
  ensureColumn('hbd', 'last_wished_year', 'INTEGER DEFAULT 0');
  ensureColumn('orders', 'receipt_ref', "TEXT DEFAULT ''");
  ensureColumn('orders', 'receipt_hash', "TEXT DEFAULT ''");
  ensureColumn('orders', 'verified_by', "TEXT DEFAULT ''");

  const now = Date.now();
  db.prepare(`
    INSERT OR IGNORE INTO users (id, name, push_name, coin, level, limit_count, limit_reset_at, is_owner, created_at)
    VALUES (?, 'Faiz', 'istamina', 50, 1, 100, ?, 1, ?)
  `).run(OWNER_ID, now, now);

  db.prepare(`
    UPDATE users SET is_owner = 1, name = 'Faiz' WHERE id = ?
  `).run(OWNER_ID);
}

initDb();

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
  const uid = String(id);
  const isOwnerUser = uid === OWNER_ID;
  const now = Date.now();

  let user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  const incomingName = isOwnerUser
    ? 'Faiz'
    : (profile.name || [profile.first_name, profile.last_name].filter(Boolean).join(' ') || 'Pengguna');
  const incomingPushName = isOwnerUser
    ? (profile.username || 'istamina')
    : (profile.username || profile.push_name || '');

  if (!user) {
    db.prepare(`
      INSERT INTO users (id, name, push_name, coin, level, limit_count, limit_reset_at, is_owner, created_at)
      VALUES (?, ?, ?, 50, 1, ?, ?, ?, ?)
    `).run(uid, incomingName, incomingPushName, DAILY_LIMIT, now, isOwnerUser ? 1 : 0, now);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  } else {
    const nextName = isOwnerUser ? 'Faiz' : (incomingName !== 'Pengguna' ? incomingName : user.name);
    const nextPush = incomingPushName || user.push_name || '';
    const nextOwner = isOwnerUser ? 1 : user.is_owner;
    if (nextName !== user.name || nextPush !== user.push_name || nextOwner !== user.is_owner) {
      db.prepare('UPDATE users SET name = ?, push_name = ?, is_owner = ? WHERE id = ?')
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
  let newCoin = (Number(user.coin) || 0) + Number(amount);
  let newLevel = Number(user.level) || 1;
  let leveledUp = false;

  while (newCoin >= newLevel * 100) {
    newLevel += 1;
    newCoin = 0;
    leveledUp = true;
  }

  db.prepare('UPDATE users SET coin = ?, level = ? WHERE id = ?').run(newCoin, newLevel, String(userId));
  return { coin: newCoin, level: newLevel, leveledUp };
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
  getUser(userId, profile);
  db.prepare('UPDATE users SET total_postingan = COALESCE(total_postingan, 0) + 1 WHERE id = ?').run(String(userId));
}

function setUserAfk(userId, reason) {
  getUser(userId);
  db.prepare('UPDATE users SET afk_reason = ? WHERE id = ?').run(reason, String(userId));
}

function clearUserAfk(userId) {
  db.prepare('UPDATE users SET afk_reason = NULL WHERE id = ?').run(String(userId));
}

function setUserWm(userId, pack, author) {
  getUser(userId);
  db.prepare('UPDATE users SET wm_pack = ?, wm_author = ? WHERE id = ?').run(pack, author, String(userId));
}

function getGroup(groupId, name = '', link = null, memberCount = null) {
  const gid = String(groupId);
  let group = db.prepare('SELECT * FROM groups WHERE id = ?').get(gid);
  const now = Date.now();
  if (!group) {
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
  const gid = String(groupId);
  const uid = String(user.id);
  const isOwnerUser = uid === OWNER_ID;
  const name = isOwnerUser
    ? 'Faiz'
    : ([user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'User');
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

function getGroupMembers(groupId) {
  return db.prepare('SELECT * FROM group_members WHERE group_id = ? ORDER BY last_seen DESC').all(String(groupId));
}

function getAllUsers() {
  return db.prepare('SELECT * FROM users').all();
}

function getAllGroups() {
  return db.prepare('SELECT * FROM groups').all();
}

function getTopUsers(limit = 20) {
  return db.prepare('SELECT * FROM users ORDER BY is_owner DESC, coin DESC, level DESC LIMIT ?').all(limit);
}

function getTopLimitUsers(limit = 20) {
  return db.prepare('SELECT * FROM users WHERE id != ? AND is_owner != 1 ORDER BY limit_count DESC, level DESC LIMIT ?').all(OWNER_ID, limit);
}

function getTopCoinUsers(limit = 20) {
  return db.prepare('SELECT * FROM users WHERE id != ? AND is_owner != 1 ORDER BY coin DESC, level DESC LIMIT ?').all(OWNER_ID, limit);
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

function getTopGroups(limit = 20) {
  return db.prepare('SELECT * FROM groups ORDER BY member_count DESC, created_at ASC LIMIT ?').all(limit);
}

function getStats() {
  const totalUsers = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  const totalGroups = db.prepare('SELECT COUNT(*) AS count FROM groups').get().count;
  const totalCoins = db.prepare('SELECT COALESCE(SUM(coin), 0) AS total FROM users').get().total;
  const totalMessages = db.prepare('SELECT COALESCE(SUM(total_postingan), 0) AS total FROM users').get().total;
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

module.exports = {
  db,
  OWNER_ID,
  DAILY_LIMIT,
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
};
