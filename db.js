const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || '/data/mingleloop.db';
const fallback = path.join(__dirname, 'mingleloop.db');

let dbPath = DB_PATH;
try {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
} catch (e) {
  dbPath = fallback;
}

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    display_name TEXT NOT NULL,
    avatar_color TEXT DEFAULT '#6b8aff',
    avatar_url TEXT DEFAULT '',
    bio TEXT DEFAULT '',
    interests TEXT DEFAULT '',
    gender TEXT DEFAULT 'unspecified',
    is_admin INTEGER DEFAULT 0,
    banned INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    last_seen INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS friendships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    friend_id INTEGER NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(user_id, friend_id)
  );

  CREATE TABLE IF NOT EXISTS message_hidden (message_id INTEGER, user_id INTEGER, UNIQUE(user_id, message_id));
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room TEXT NOT NULL,
    user_id INTEGER,
    username TEXT NOT NULL,
    avatar_color TEXT,
    avatar_url TEXT,
    content TEXT NOT NULL,
    is_system INTEGER DEFAULT 0,
    read_at INTEGER DEFAULT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS game_scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    game TEXT NOT NULL,
    score INTEGER NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER,
    reported_user_id INTEGER,
    reason TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    blocked_user_id INTEGER NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(user_id, blocked_user_id)
  );

  CREATE TABLE IF NOT EXISTS stats (
    key TEXT PRIMARY KEY,
    value INTEGER DEFAULT 0
  );

  INSERT OR IGNORE INTO stats (key, value) VALUES ('total_visitors', 0);
  INSERT OR IGNORE INTO stats (key, value) VALUES ('messages_sent', 0);
  INSERT OR IGNORE INTO stats (key, value) VALUES ('games_played', 0);
  INSERT OR IGNORE INTO stats (key, value) VALUES ('friends_made', 0);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS reactions (message_id INTEGER, user_id INTEGER, emoji TEXT, UNIQUE(message_id, user_id, emoji));
  CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, data TEXT, expires INTEGER);
  CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room, id);
`);

// columns added after the first release
for (const col of ['cover_url', 'location', 'website']) {
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT DEFAULT ''`);
}

module.exports = db;
