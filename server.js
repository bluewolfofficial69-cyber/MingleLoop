require('dotenv').config();

const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { Server } = require('socket.io');

const db = require('./db');
const { joinQueue, removeFromQueue, getRoom, endRoom, findRoomBySocket, queueSize, roomsCount } = require('./matchmaking');
const { createGameRoom, getGame, endGame, makeMove, gamesOf, explode } = require('./games');

const PORT = process.env.PORT || 3000;
// keep in step with REACTIONS in public/app.js
const REACTIONS = new Set('❤️ 😂 😮 😢 😠 👍 👎 🔥 🥰 😍 😘 🤣 😅 😊 😉 😎 🤩 🥳 😭 🥺 😳 🤔 🙄 😴 😱 🤯 😡 🤮 💀 👀 🙏 👏 🙌 💪 🤝 👌 ✌️ 🫶 💔 💯 🎉 ✨'.split(' '));
// uploads live beside the database, so a mounted /data volume keeps both
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(path.dirname(require('./db').name), 'uploads');

try {
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
} catch (e) {
  console.error('Could not create upload dir', e.message);
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);

if (process.env.TRUST_PROXY === '1' || process.env.K_SERVICE) app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

class DbStore extends session.Store {
  get(sid, cb) {
    const r = db.prepare('SELECT data FROM sessions WHERE sid = ? AND expires > ?').get(sid, Date.now());
    cb(null, r ? JSON.parse(r.data) : null);
  }
  set(sid, s, cb) {
    db.prepare('INSERT OR REPLACE INTO sessions (sid, data, expires) VALUES (?, ?, ?)')
      .run(sid, JSON.stringify(s), Date.now() + (s.cookie.maxAge || 86400000));
    if (cb) cb();
  }
  destroy(sid, cb) { db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid); if (cb) cb(); }
}

const dropExpiredSessions = () => db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
dropExpiredSessions();
setInterval(dropExpiredSessions, 60 * 60 * 1000).unref();

if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET is not set: set it before going live');

const sessionMiddleware = session({
  store: new DbStore(),
  secret: process.env.SESSION_SECRET || 'dev_secret_change_me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 1000 * 60 * 60 * 24 * 30,
    // Cloud Run (AI Studio) is HTTPS and previews the app inside an iframe
    secure: !!process.env.K_SERVICE || (process.env.NODE_ENV === 'production' && process.env.TRUST_PROXY === '1'),
    sameSite: process.env.K_SERVICE ? 'none' : 'lax'
  }
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);


const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = { 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/webm': '.webm' }[file.mimetype] || '.jpg';
      cb(null, `avatar_${req.session.userId}_${Date.now()}${ext}`);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/^(image\/(png|jpe?g|gif|webp)|video\/(mp4|webm))$/.test(file.mimetype)) return cb(new Error('Use a photo, or an MP4/WEBM video'));
    cb(null, true);
  }
});

// ---------- helpers ----------
function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    avatarUrl: row.avatar_url,
    bio: row.bio,
    coverUrl: row.cover_url,
    location: row.location,
    website: row.website,
    interests: row.interests,
    gender: row.gender,
    isAdmin: !!row.is_admin,
    perks: premium.perks(row.id),
    banned: !!row.banned,
    createdAt: row.created_at
  };
}

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Not logged in' });
  if (user.banned) return res.status(403).json({ error: 'Account banned' });
  req.user = user;
  next();
}

function bumpStat(key, by = 1) {
  db.prepare('UPDATE stats SET value = value + ? WHERE key = ?').run(by, key);
}
function getStat(key) {
  const row = db.prepare('SELECT value FROM stats WHERE key = ?').get(key);
  return row ? row.value : 0;
}

const onlineUsers = new Map(); // userId -> Set(socketId)

function isOnline(userId) { return onlineUsers.has(userId) && onlineUsers.get(userId).size > 0; }

function statsPayload() {
  return {
    online: onlineUsers.size, chatting: roomsCount(), waiting: queueSize(),
    messagesSent: getStat('messages_sent'), gamesPlayed: getStat('games_played'), friendsMade: getStat('friends_made')
  };
}
function broadcastStats() { io.emit('stats:update', statsPayload()); }

db.exec('CREATE TABLE IF NOT EXISTS chat_themes (room TEXT PRIMARY KEY, theme TEXT)');
db.exec('CREATE TABLE IF NOT EXISTS chat_emojis (room TEXT PRIMARY KEY, emoji TEXT)');
const toUser = (id, event, data) => io.to(`u:${id}`).emit(event, data);
const isBlocked = () => false; // blocking is turned off
const card = u => ({
  id: u.id, username: u.username, displayName: u.display_name, avatarColor: u.avatar_color,
  avatarUrl: u.avatar_url, perks: premium.perks(u.id), interests: u.interests, online: isOnline(u.id)
});
const findUser = name => {
  const n = String(name || '').trim().replace(/^@/, '');
  return db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE ORDER BY username = ? DESC').get(n, n);
};

function withReactions(messages) {
  const q = db.prepare('SELECT emoji, COUNT(*) AS n FROM reactions WHERE message_id = ? GROUP BY emoji');
  return messages.map(m => ({ ...m, reactions: q.all(m.id) }));
}

const premium = require('./premium')(db);
const pendingGameInvites = new Map(); // shared by all sockets

// ---------- auth routes ----------
app.post('/api/register', (req, res) => {
  try {
    const { username, password, displayName, interests, gender } = req.body || {};
    if (!username || !password || !displayName) {
      return res.status(400).json({ error: 'Username, password and display name are required' });
    }
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      return res.status(400).json({ error: 'Username must be 3-20 letters, numbers or underscores' });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters' });
    }
    if (typeof password !== 'string' || typeof displayName !== 'string' || !displayName.trim() || displayName.length > 30) {
      return res.status(400).json({ error: 'Display name must be 1-30 characters' });
    }
    const existing = findUser(username);
    if (existing) return res.status(400).json({ error: 'Username already taken' });

    const colors = ['#6b8aff', '#ff6b8a', '#6bffb0', '#ffb06b', '#b06bff', '#ff6b6b', '#6bd4ff'];
    const avatarColor = colors[Math.floor(Math.random() * colors.length)];
    const hash = bcrypt.hashSync(password, 10);

    const info = db.prepare(`
      INSERT INTO users (username, password, display_name, avatar_color, interests, gender)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(username, hash, displayName, avatarColor, interests || '', gender || 'unspecified');

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    req.session.userId = user.id;
    bumpStat('total_visitors');
    res.json({ user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Registration failed' });
  }
});

const failedLogins = new Map(); // ip + username -> { count, until }
setInterval(() => {
  for (const [key, f] of failedLogins) if (f.until <= Date.now()) failedLogins.delete(key);
}, 15 * 60 * 1000).unref();

app.post('/api/login', (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
    const key = `${req.ip} ${String(username).toLowerCase()}`;
    let fail = failedLogins.get(key);
    if (!fail || fail.until <= Date.now()) fail = { count: 0, until: Date.now() + 15 * 60 * 1000 };
    if (fail.count >= 10) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
    const user = findUser(username);
    if (!user || !bcrypt.compareSync(password, user.password)) {
      failedLogins.set(key, { ...fail, count: fail.count + 1 });
      return res.status(400).json({ error: 'Invalid username or password' });
    }
    if (user.banned) return res.status(403).json({ error: 'This account has been banned' });
    failedLogins.delete(key);
    req.session.userId = user.id;
    db.prepare('UPDATE users SET last_seen = strftime(\'%s\',\'now\') WHERE id = ?').run(user.id);
    res.json({ user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/logout', (req, res) => {
  const sid = req.session.id;
  req.session.destroy(() => { io.in(`s:${sid}`).disconnectSockets(true); res.json({ ok: true }); });
});

app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (!user) return res.json({ user: null });
  res.json({ user: publicUser(user) });
});

app.patch('/api/me', requireAuth, (req, res) => {
  const { displayName, bio, interests, gender, avatarColor, location, website } = req.body || {};
  const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : null;
  let site = text(website, 120);
  if (site && !/^https?:\/\//i.test(site)) site = 'https://' + site;
  db.prepare(`
    UPDATE users SET
      display_name = COALESCE(?, display_name),
      bio = COALESCE(?, bio),
      interests = COALESCE(?, interests),
      gender = COALESCE(?, gender),
      avatar_color = COALESCE(?, avatar_color),
      location = COALESCE(?, location),
      website = COALESCE(?, website)
    WHERE id = ?
  `).run(text(displayName, 30) || null, text(bio, 500), text(interests, 200),
    ['unspecified', 'male', 'female', 'other'].includes(gender) ? gender : null, /^#[0-9a-f]{6}$/i.test(avatarColor) ? avatarColor : null, text(location, 60), site, req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.post('/api/me/avatar', requireAuth, (req, res) => {
  upload.single('avatar')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    // a video keeps the chosen still frame in its address
    const t = Math.max(0, Number(req.body?.t) || 0.1);
    const avatarUrl = `/uploads/${req.file.filename}` + (req.file.mimetype.startsWith('video/') ? `#t=${t.toFixed(2)}` : '');
    db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, req.user.id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: publicUser(user) });
  });
});

// ---------- stats ----------
app.get('/api/stats', (req, res) => res.json(statsPayload()));

// ---------- friends ----------
app.get('/api/friends', requireAuth, (req, res) => {
  const me = req.user.id;
  const friendIds = db.prepare(`
    SELECT CASE WHEN user_id = ? THEN friend_id ELSE user_id END AS id FROM friendships
    WHERE (user_id = ? OR friend_id = ?) AND status = 'accepted'
  `).all(me, me, me).map(r => r.id);
  const chatIds = db.prepare('SELECT DISTINCT room FROM messages WHERE room LIKE ? OR room LIKE ?')
    .all(`dm-${me}-%`, `dm-%-${me}`)
    .map(r => r.room.split('-').slice(1).map(Number).find(id => id !== me));
  const unread = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room = ? AND user_id = ? AND read_at IS NULL');
  const friends = [...new Set([...friendIds, ...chatIds])]
    .filter(id => id && !isBlocked(me, id))
    .map(id => db.prepare('SELECT * FROM users WHERE id = ?').get(id)).filter(Boolean)
    .map(u => ({ ...card(u), lastSeen: u.last_seen, isFriend: friendIds.includes(u.id),
      unread: unread.get(`dm-${Math.min(me, u.id)}-${Math.max(me, u.id)}`, u.id).n }));
  // newest conversation first, with a preview, like other messengers
  const last = db.prepare('SELECT content, user_id, created_at FROM messages WHERE room = ? AND id NOT IN (SELECT message_id FROM message_hidden WHERE user_id = ?) ORDER BY id DESC LIMIT 1');
  for (const f of friends) {
    const m = last.get(`dm-${Math.min(me, f.id)}-${Math.max(me, f.id)}`, me);
    if (m) Object.assign(f, { lastMessage: m.content.slice(0, 200), lastMine: m.user_id === me, lastAt: m.created_at });
  }
  friends.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  // my own names for people; nobody else sees them
  const nick = db.prepare('SELECT name FROM nicknames WHERE user_id = ? AND target_id = ?');
  for (const f of friends) {
    f.realName = f.displayName;
    f.displayName = nick.get(me, f.id)?.name || f.displayName;
  }
  res.json({ friends });
});

db.exec('CREATE TABLE IF NOT EXISTS nicknames (user_id INTEGER, target_id INTEGER, name TEXT, UNIQUE(user_id, target_id))');
app.post('/api/friends/nickname', requireAuth, (req, res) => {
  const id = Math.floor(+req.body?.id), name = String(req.body?.name || '').trim().slice(0, 30);
  if (!(id > 0)) return res.status(400).json({ error: 'No person chosen' });
  if (name) db.prepare('INSERT OR REPLACE INTO nicknames VALUES (?, ?, ?)').run(req.user.id, id, name);
  else db.prepare('DELETE FROM nicknames WHERE user_id = ? AND target_id = ?').run(req.user.id, id);
  res.json({ ok: true });
});

app.get('/api/friends/requests', requireAuth, (req, res) => {
  const incoming = db.prepare(`
    SELECT f.id AS reqId, u.id, u.username, u.display_name, u.avatar_color, u.avatar_url
    FROM friendships f JOIN users u ON u.id = f.user_id
    WHERE f.friend_id = ? AND f.status = 'pending'
  `).all(req.user.id);
  res.json({ incoming });
});

app.post('/api/friends/request', requireAuth, (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  const target = findUser(username);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (isBlocked(req.user.id, target.id)) return res.status(404).json({ error: 'User not found' });
  if (target.id === req.user.id) return res.status(400).json({ error: "You can't friend yourself" });

  const existing = db.prepare(`
    SELECT * FROM friendships
    WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)
  `).get(req.user.id, target.id, target.id, req.user.id);
  if (existing && existing.status === 'pending' && existing.user_id === target.id) {
    db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(existing.id);
    bumpStat('friends_made'); broadcastStats();
    toUser(target.id, 'friends:changed'); toUser(req.user.id, 'friends:changed');
    return res.json({ ok: true, accepted: true });
  }
  if (existing) return res.status(400).json({ error: existing.status === 'accepted' ? 'Already friends' : 'Request already sent' });

  db.prepare('INSERT INTO friendships (user_id, friend_id, status) VALUES (?, ?, \'pending\')')
    .run(req.user.id, target.id);

  toUser(target.id, 'friend:request');
  res.json({ ok: true });
});

app.post('/api/friends/respond', requireAuth, (req, res) => {
  const { reqId, accept } = req.body || {};
  const fr = db.prepare('SELECT * FROM friendships WHERE id = ? AND friend_id = ? AND status = \'pending\'').get(reqId, req.user.id);
  if (!fr) return res.status(404).json({ error: 'Request not found' });
  if (accept) {
    db.prepare('UPDATE friendships SET status = \'accepted\' WHERE id = ?').run(reqId);
    bumpStat('friends_made');
    broadcastStats();
  } else {
    db.prepare('DELETE FROM friendships WHERE id = ?').run(reqId);
  }
  toUser(fr.user_id, 'friends:changed'); toUser(req.user.id, 'friends:changed');
  res.json({ ok: true });
});

app.post('/api/game/played', requireAuth, (req, res) => {
  bumpStat('games_played');
  broadcastStats();
  res.json({ ok: true });
});

require('./extras')({ app, db, io, requireAuth, isBlocked, UPLOAD_DIR });

require('./social')({ app, db, io, requireAuth, isBlocked, UPLOAD_DIR });

app.locals.perks = premium.perks;
app.get('/api/perks/:id', requireAuth, (req, res) => res.json(premium.perks(+req.params.id) || {}));
premium.routes(app, requireAuth, UPLOAD_DIR, require('./extras').prepareMedia);
require('./upgrade')({ app, db, io, requireAuth, isBlocked });

// catch-all -> SPA shell
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/') || req.path.startsWith('/socket.io/')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------- socket.io ----------
io.use((socket, next) => {
  const session = socket.request.session;
  if (!session || !session.userId) return next(new Error('unauthorized'));
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId);
  if (!user || user.banned) return next(new Error('unauthorized'));
  socket.userId = user.id;
  socket.userRow = user;
  next();
});

function userSnapshot(userId) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  return row ? publicUser(row) : null;
}

io.on('connection', (socket) => {
  const userId = socket.userId;
  const rawOn = socket.on.bind(socket);
  // a bad or empty payload must never crash the server
  socket.on = (event, fn) => rawOn(event, (data, ack) => {
    try { fn(data || {}, typeof ack === 'function' ? ack : () => {}); } catch (e) { console.error(event, e); }
  });
  socket.join([`u:${userId}`, `s:${socket.request.session.id}`]);

  if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
  onlineUsers.get(userId).add(socket.id);
  db.prepare('UPDATE users SET last_seen = strftime(\'%s\',\'now\') WHERE id = ?').run(userId);

  if (onlineUsers.get(userId).size === 1) {
    io.emit('presence:update', { userId, online: true });
  }
  broadcastStats();

  // ---- direct messages ----
  function dmRoomName(a, b) { return `dm-${Math.min(a, b)}-${Math.max(a, b)}`; }

  function areFriends(a, b) {
    const row = db.prepare(`
      SELECT 1 FROM friendships
      WHERE status = 'accepted' AND
        ((user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?))
    `).get(a, b, b, a);
    return !!row;
  }

  const canDm = other => other !== userId && !isBlocked(userId, other) &&
    !!db.prepare('SELECT 1 FROM users WHERE id = ? AND banned = 0').get(other);
  const markRead = (room, other) => db.prepare(
    "UPDATE messages SET read_at = strftime('%s','now') WHERE room = ? AND user_id = ? AND read_at IS NULL").run(room, other);

  // people are only discoverable by their exact username
  socket.on('users:search', ({ q }, ack) => {
    const name = String(q || '').trim().replace(/^@/, '');
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(name)) return ack([]);
    const u = findUser(name);
    ack(u && !u.banned && u.id !== userId ? [card(u)] : []);
  });

  socket.on('alive', done => typeof done === 'function' && done());
  socket.on('dm:history', ({ withUserId, limit } = {}) => {
    withUserId = +withUserId;
    if (!withUserId || !canDm(withUserId)) return;
    const room = dmRoomName(userId, withUserId);
    const size = Math.max(50, Math.floor(+limit) || 50);
    markRead(room, withUserId);
    toUser(withUserId, 'dm:seen', { by: userId });
    const messages = db.prepare('SELECT * FROM messages WHERE room = ? AND id NOT IN (SELECT message_id FROM message_hidden WHERE user_id = ?) ORDER BY id DESC LIMIT ?').all(room, userId, size + 1);
    const more = messages.length > size; // one extra row tells us older ones exist
    if (more) messages.pop();
    messages.reverse();
    // old messages show each person's picture or video as it is now
    const face = db.prepare('SELECT avatar_url, avatar_color FROM users WHERE id = ?');
    messages.forEach(m => Object.assign(m, face.get(m.user_id)));
    socket.emit('dm:history', { withUserId, messages: withReactions(messages), more });
    socket.emit('quick', { withUserId, emoji: db.prepare('SELECT emoji FROM chat_emojis WHERE room=?').get(room)?.emoji || '👍' });
    socket.emit('theme', { withUserId, theme: db.prepare('SELECT theme FROM chat_themes WHERE room=?').get(room)?.theme || '' });
  });

  socket.on('quick:set', ({ withUserId, emoji }) => {
    withUserId = +withUserId;
    if (!withUserId || !canDm(withUserId) || !REACTIONS.has(emoji)) return;
    db.prepare('INSERT OR REPLACE INTO chat_emojis (room, emoji) VALUES (?, ?)').run(dmRoomName(userId, withUserId), emoji);
    toUser(userId, 'quick', { withUserId, emoji });
    toUser(withUserId, 'quick', { withUserId: userId, emoji });
  });

  // one theme per chat, shared by both people
  socket.on('theme:set', ({ withUserId, theme } = {}) => {
    withUserId = +withUserId;
    if (!withUserId || !canDm(withUserId) || typeof theme !== 'string' || theme.length > 700000 ||
        !/^(|love|ocean|sunset|forest|galaxy|candy|boishakh|night|data:image\/jpeg;base64,[A-Za-z0-9+\/=]+)$/.test(theme)) return;
    db.prepare('INSERT OR REPLACE INTO chat_themes (room, theme) VALUES (?, ?)').run(dmRoomName(userId, withUserId), theme);
    toUser(userId, 'theme', { withUserId, theme });
    toUser(withUserId, 'theme', { withUserId: userId, theme });
  });
  socket.on('dm:read', ({ withUserId }) => {
    markRead(dmRoomName(userId, +withUserId), +withUserId);
    toUser(+withUserId, 'dm:seen', { by: userId });
  });

  socket.on('dm:send', ({ toUserId, content }) => {
    toUserId = +toUserId;
    if (!toUserId || typeof content !== 'string' || !content.trim()) return;
    if (!canDm(toUserId)) return socket.emit('dm:error', { message: "You can't message this user" });
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user || user.banned) return;
    const room = dmRoomName(userId, toUserId);
    const info = db.prepare(`
      INSERT INTO messages (room, user_id, username, avatar_color, avatar_url, content)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(room, userId, user.username, user.avatar_color, user.avatar_url, content.slice(0, 1000));
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    io.to([`u:${userId}`, `u:${toUserId}`]).emit('dm:message', msg); // exactly once
    const c = msg.content;
    app.locals.notify?.(toUserId, user.display_name, c.startsWith('::photo::') ? 'Photo' : c.startsWith('::voice::') ? 'Voice message' : c.startsWith('::sticker::') ? 'Sticker' : c.slice(0, 80));
    bumpStat('messages_sent');
    broadcastStats();
  });

  // delete for me: hides it from this user only
  socket.on('dm:hide', ({ id } = {}) => {
    const m = db.prepare("SELECT id, room FROM messages WHERE id=? AND room LIKE 'dm-%'").get(+id);
    if (!m || !m.room.split('-').slice(1).map(Number).includes(+userId)) return;
    db.prepare('INSERT OR IGNORE INTO message_hidden (message_id, user_id) VALUES (?, ?)').run(m.id, userId);
    toUser(userId, 'dm:refresh', { room: m.room });
  });

  socket.on('dm:unsend', ({ id } = {}) => {
    const m = db.prepare("SELECT * FROM messages WHERE id=? AND user_id=? AND room LIKE 'dm-%'").get(+id, userId);
    if (!m) return;
    const file = /^::(?:photo|voice)::\/uploads\/((?:photo|voice)_\w+\.\w+)$/.exec(m.content);
    if (file && m.content.includes(`_${userId}_`)) fs.unlink(path.join(UPLOAD_DIR, file[1]), () => {});
    db.prepare("UPDATE messages SET content='::unsent::' WHERE id=?").run(m.id);
    for (const uid of m.room.split('-').slice(1)) toUser(+uid, 'dm:refresh', { room: m.room });
  });

  socket.on('dm:typing', ({ toUserId }) => {
    if (canDm(+toUserId)) toUser(+toUserId, 'dm:typing', { fromUserId: userId });
  });

  // ---- reactions (toggle, shared by everyone in the chat) ----
  socket.on('react', ({ scope, msgId, emoji, roomId }) => {
    if (!REACTIONS.has(emoji)) return;
    if (scope === 'random') {
      if (!/^r\d+$/.test(msgId)) return;
      const room = getRoom(roomId);
      if (!room || (room.a.socketId !== socket.id && room.b.socketId !== socket.id)) return;
      room.reactions = room.reactions || {};
      const byEmoji = room.reactions[msgId] = room.reactions[msgId] || {};
      const set = byEmoji[emoji] = byEmoji[emoji] || new Set();
      const had = set.has(userId);
      Object.values(byEmoji).forEach(s => s.delete(userId));
      if (!had) set.add(userId);
      const reactions = Object.entries(byEmoji).filter(([, s]) => s.size).map(([e, s]) => ({ emoji: e, n: s.size }));
      return io.to(roomId).emit('reaction:update', { msgId, reactions });
    }
    const m = db.prepare('SELECT id, room FROM messages WHERE id = ?').get(+msgId);
    if (!m) return;
    const ids = m.room === 'lobby' ? null : m.room.split('-').slice(1).map(Number);
    if (ids && !ids.includes(userId)) return;
    const gone = db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(m.id, userId, emoji);
    db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ?').run(m.id, userId);
    if (!gone.changes) db.prepare('INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)').run(m.id, userId, emoji);
    const data = { msgId: m.id, reactions: withReactions([m])[0].reactions };
    (ids ? io.to(ids.map(i => `u:${i}`)) : io.to('lobby')).emit('reaction:update', data);
  });

  // ---- random matchmaking ----
  function startMatching({ interests, gender }) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user || user.banned) return;
    const entry = {
      socketId: socket.id,
      userId,
      interests: interests || user.interests || '',
      gender: gender || '',
      own: user.gender
    };
    if (findRoomBySocket(socket.id)) return;
    const match = joinQueue(entry, (a, b) => !isBlocked(a, b));
    if (match) {
      const { roomId, a, b } = match;
      const otherSocket = a.socketId === socket.id ? b : a;
      socket.join(roomId);
      io.sockets.sockets.get(otherSocket.socketId)?.join(roomId);

      const mePub = userSnapshot(userId);
      const otherPub = userSnapshot(otherSocket.userId);

      socket.emit('random:matched', { roomId, partner: otherPub });
      io.to(otherSocket.socketId).emit('random:matched', { roomId, partner: mePub });
    } else {
      socket.emit('random:waiting', { position: queueSize() });
    }
    broadcastStats();
  }

  socket.on('random:start', startMatching);

  // "Next" skips the current stranger and immediately re-queues for a new one in one step
  socket.on('random:next', ({ roomId, interests, gender }) => {
    if (roomId) leaveRandomRoom(roomId, { notifyOther: true, event: 'random:left' });
    startMatching({ interests, gender });
  });

  socket.on('random:cancel', () => {
    removeFromQueue(socket.id);
    socket.emit('random:cancelled');
    broadcastStats();
  });

  socket.on('random:message', ({ roomId, content }) => {
    if (!roomId || typeof content !== 'string' || !content.trim()) return;
    const room = getRoom(roomId);
    if (!room) return;
    const inRoom = room.a.socketId === socket.id || room.b.socketId === socket.id;
    if (!inRoom) return;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const msg = {
      id: `r${Date.now()}${Math.floor(Math.random() * 1e6)}`,
      roomId,
      userId,
      displayName: user.display_name,
      avatarColor: user.avatar_color,
      avatarUrl: user.avatar_url,
      content: content.slice(0, 1000),
      createdAt: Math.floor(Date.now() / 1000)
    };
    io.to(roomId).emit('random:message', msg);
    bumpStat('messages_sent');
    broadcastStats();
  });

  function leaveRandomRoom(roomId, { notifyOther = true, event = 'random:left' } = {}) {
    const room = getRoom(roomId);
    if (!room || (room.a.socketId !== socket.id && room.b.socketId !== socket.id)) return;
    const other = room.a.socketId === socket.id ? room.b : room.a;
    endRoom(roomId);
    socket.leave(roomId);
    socket.emit(event);
    if (notifyOther) {
      io.sockets.sockets.get(other.socketId)?.leave(roomId);
      io.to(other.socketId).emit('random:ended');
    }
    broadcastStats();
  }

  socket.on('random:leave', ({ roomId }) => leaveRandomRoom(roomId));

  socket.on('random:report', ({ roomId, reason }) => {
    const room = getRoom(roomId);
    if (!room || (room.a.socketId !== socket.id && room.b.socketId !== socket.id)) return;
    const other = room.a.socketId === socket.id ? room.b : room.a;
    db.prepare('INSERT INTO reports (reporter_id, reported_user_id, reason) VALUES (?, ?, ?)')
      .run(userId, other.userId, String(reason || '').slice(0, 300));
    socket.emit('random:reported');
  });

  // ---- 1v1 games ----
  socket.on('game:invite', ({ toUserId, gameType }) => {
    toUserId = +toUserId;
    const validGames = ['tictactoe', 'connect4', 'rps', 'ludo', 'tap', 'bomb', 'bomber', 'puzzle', 'couple', 'penalty', 'boxing', 'race'];
    if (!toUserId || !validGames.includes(gameType)) {
      socket.emit('game:invite-failed', { reason: 'Invalid invite' });
      return;
    }
    if (!canDm(toUserId)) {
      socket.emit('game:invite-failed', { reason: 'You cannot play with this user' });
      return;
    }
    const targetSockets = onlineUsers.get(toUserId);
    if (!targetSockets || targetSockets.size === 0) {
      socket.emit('game:invite-failed', { reason: 'User is offline' });
      return;
    }
    const roomId = `game-${userId}-${toUserId}-${Date.now()}`;
    pendingGameInvites.set(roomId, { fromUserId: userId, toUserId, gameType });
    const fromPub = userSnapshot(userId);
    for (const sid of targetSockets) {
      io.to(sid).emit('game:invite-received', { roomId, gameType, from: fromPub });
    }
    socket.emit('game:invite-sent');
  });

  socket.on('game:accept', ({ roomId, gameType, inviterId }) => {
    const invite = pendingGameInvites.get(roomId);
    if (!invite || invite.toUserId !== userId) {
      socket.emit('game:error', { message: 'Invite expired' });
      return;
    }
    pendingGameInvites.delete(roomId);
    const inviterSockets = onlineUsers.get(invite.fromUserId);
    if (!inviterSockets || inviterSockets.size === 0) {
      socket.emit('game:error', { message: 'Inviter went offline' });
      return;
    }
    // one live game per player, so nobody is left waiting in an abandoned one
    for (const player of [invite.fromUserId, userId]) {
      for (const [oldId, old] of gamesOf(player)) {
        endGame(oldId);
        if (!old.ended) old.players.filter(p => p !== player).forEach(p => toUser(p, 'game:partner-left', { roomId: oldId }));
      }
    }
    const state = createGameRoom(roomId, invite.gameType, invite.fromUserId, userId);
    const playerObjs = [userSnapshot(invite.fromUserId), userSnapshot(userId)];
    const gameState = { ...state, players: playerObjs };

    socket.join(roomId);
    for (const sid of inviterSockets) io.sockets.sockets.get(sid)?.join(roomId);

    socket.emit('game:start', { roomId, state: gameState, myIdx: 1 });
    for (const sid of inviterSockets) {
      io.to(sid).emit('game:start', { roomId, state: gameState, myIdx: 0 });
    }
  });

  socket.on('game:decline', ({ roomId }) => {
    const invite = pendingGameInvites.get(roomId);
    if (!invite || invite.toUserId !== userId) return;
    pendingGameInvites.delete(roomId);
    for (const sid of (onlineUsers.get(invite.fromUserId) || [])) {
      io.to(sid).emit('game:declined');
    }
  });

  socket.on('game:move', ({ roomId, move }) => {
    const g = getGame(roomId);
    if (!g) { socket.emit('game:error', { message: 'Game not found' }); return; }
    const playerIds = g.players;
    const playerIdx = playerIds.indexOf(userId);
    if (playerIdx === -1) { socket.emit('game:error', { message: 'Not your game' }); return; }
    const result = makeMove(roomId, playerIdx, move || {});
    if (result.error) { socket.emit('game:error', { message: result.error }); return; }
    publish(g);
    if (result.fuse) setTimeout(() => {
      if (getGame(roomId) === g && explode(roomId, playerIdx)) publish(g);
    }, 2000);

    function publish(g) {
    const playerIds = g.players;
    if (g.ended) {
      if (g.winner >= 0) {
        db.prepare('INSERT INTO game_scores (user_id, game, score) VALUES (?, ?, 1)').run(playerIds[g.winner], g.type);
      }
      bumpStat('games_played');
      broadcastStats();
    }
    for (let i = 0; i < 2; i++) {
      const pid = playerIds[i];
      for (const sid of (onlineUsers.get(pid) || [])) {
        // hide the opponent's rock/paper/scissors pick until both have chosen
        const state = ['rps', 'couple', 'penalty'].includes(g.type) && !g.ended
          ? { ...g, meta: { ...g.meta, picks: g.meta.picks.map((p, j) => (j === i ? p : null)) } }
          : g;
        io.to(sid).emit('game:state', { roomId, state: { ...state, players: playerIds.map(userSnapshot) }, myIdx: i });
      }
    }
    }
  });

  socket.on('game:leave', ({ roomId }) => {
    const g = getGame(roomId);
    if (!g) return;
    const playerIds = g.players;
    if (!playerIds.includes(userId)) return;
    endGame(roomId);
    socket.leave(roomId);
    if (g.ended) return; // closing a finished game must not kick the other player
    for (const pid of playerIds) {
      if (pid === userId) continue;
      for (const sid of (onlineUsers.get(pid) || [])) {
        io.to(sid).emit('game:partner-left', { roomId });
      }
    }
  });

  // ---- disconnect ----
  socket.on('disconnect', () => {
    removeFromQueue(socket.id);
    const foundRoom = findRoomBySocket(socket.id);
    if (foundRoom) leaveRandomRoom(foundRoom.id);

    const set = onlineUsers.get(userId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) {
        onlineUsers.delete(userId);
        db.prepare("UPDATE users SET last_seen = strftime('%s','now') WHERE id = ?").run(userId);
        io.emit('presence:update', { userId, online: false, lastSeen: Math.floor(Date.now() / 1000) });
        for (const [roomId, g] of gamesOf(userId)) {
          endGame(roomId);
          g.players.filter(p => p !== userId).forEach(p => toUser(p, 'game:partner-left', { roomId }));
        }
      }
    }
    broadcastStats();
  });
});

server.listen(PORT, () => {
  console.log(`ShadeLink server running on port ${PORT}`);
});
