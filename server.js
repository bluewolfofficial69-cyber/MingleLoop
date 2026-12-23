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
const { createGameRoom, getGame, endGame, makeMove } = require('./games');

const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');

try {
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
} catch (e) {
  console.error('Could not create upload dir', e.message);
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'dev_secret_change_me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 1000 * 60 * 60 * 24 * 30,
    secure: process.env.NODE_ENV === 'production' && process.env.TRUST_PROXY === '1'
  }
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);

if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname) || '.jpg';
      cb(null, `avatar_${req.session.userId}_${Date.now()}${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/^image\//.test(file.mimetype)) return cb(new Error('Only images allowed'));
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
    interests: row.interests,
    gender: row.gender,
    isAdmin: !!row.is_admin,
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

function broadcastStats() {
  io.emit('stats:update');
}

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
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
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

app.post('/api/login', (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(400).json({ error: 'Invalid username or password' });
    }
    if (user.banned) return res.status(403).json({ error: 'This account has been banned' });
    req.session.userId = user.id;
    db.prepare('UPDATE users SET last_seen = strftime(\'%s\',\'now\') WHERE id = ?').run(user.id);
    res.json({ user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (!user) return res.json({ user: null });
  res.json({ user: publicUser(user) });
});

app.patch('/api/me', requireAuth, (req, res) => {
  const { displayName, bio, interests, gender, avatarColor } = req.body || {};
  db.prepare(`
    UPDATE users SET
      display_name = COALESCE(?, display_name),
      bio = COALESCE(?, bio),
      interests = COALESCE(?, interests),
      gender = COALESCE(?, gender),
      avatar_color = COALESCE(?, avatar_color)
    WHERE id = ?
  `).run(displayName || null, bio ?? null, interests ?? null, gender || null, avatarColor || null, req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.post('/api/me/avatar', requireAuth, (req, res) => {
  upload.single('avatar')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const avatarUrl = `/uploads/${req.file.filename}`;
    db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, req.user.id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: publicUser(user) });
  });
});

// ---------- stats ----------
app.get('/api/stats', (req, res) => {
  res.json({
    online: onlineUsers.size,
    chatting: roomsCount(),
    waiting: queueSize(),
    messagesSent: getStat('messages_sent'),
    gamesPlayed: getStat('games_played'),
    friendsMade: getStat('friends_made')
  });
});

// ---------- friends ----------
app.get('/api/friends', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT u.* FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.user_id = ? THEN f.friend_id ELSE f.user_id END
    WHERE (f.user_id = ? OR f.friend_id = ?) AND f.status = 'accepted'
  `).all(req.user.id, req.user.id, req.user.id);
  const friends = rows.map(u => ({ ...publicUser(u), online: isOnline(u.id) }));
  res.json({ friends });
});

app.get('/api/friends/requests', requireAuth, (req, res) => {
  const incoming = db.prepare(`
    SELECT f.id AS reqId, u.username, u.display_name, u.avatar_color, u.avatar_url
    FROM friendships f JOIN users u ON u.id = f.user_id
    WHERE f.friend_id = ? AND f.status = 'pending'
  `).all(req.user.id);
  res.json({ incoming });
});

app.post('/api/friends/request', requireAuth, (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Username required' });
  const target = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.id === req.user.id) return res.status(400).json({ error: "You can't friend yourself" });

  const existing = db.prepare(`
    SELECT * FROM friendships
    WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)
  `).get(req.user.id, target.id, target.id, req.user.id);
  if (existing) return res.status(400).json({ error: 'Friend request already exists' });

  db.prepare('INSERT INTO friendships (user_id, friend_id, status) VALUES (?, ?, \'pending\')')
    .run(req.user.id, target.id);

  for (const sid of (onlineUsers.get(target.id) || [])) {
    io.to(sid).emit('friend:request');
  }
  res.json({ ok: true });
});

app.post('/api/friends/respond', requireAuth, (req, res) => {
  const { reqId, accept } = req.body || {};
  const fr = db.prepare('SELECT * FROM friendships WHERE id = ? AND friend_id = ?').get(reqId, req.user.id);
  if (!fr) return res.status(404).json({ error: 'Request not found' });
  if (accept) {
    db.prepare('UPDATE friendships SET status = \'accepted\' WHERE id = ?').run(reqId);
    bumpStat('friends_made');
    broadcastStats();
  } else {
    db.prepare('DELETE FROM friendships WHERE id = ?').run(reqId);
  }
  res.json({ ok: true });
});

// ---------- leaderboard ----------
const VALID_GAMES = ['reaction', 'memory', 'guess', 'typing'];
app.get('/api/leaderboard/:game', (req, res) => {
  const game = req.params.game;
  if (!VALID_GAMES.includes(game)) return res.status(400).json({ error: 'Invalid game' });
  const rows = db.prepare(`
    SELECT u.username, u.display_name, u.avatar_color, u.avatar_url, MAX(g.score) AS best
    FROM game_scores g JOIN users u ON u.id = g.user_id
    WHERE g.game = ?
    GROUP BY g.user_id
    ORDER BY best DESC
    LIMIT 20
  `).all(game);
  res.json({ leaderboard: rows });
});

app.post('/api/game/score', requireAuth, (req, res) => {
  const { game, score } = req.body || {};
  if (!VALID_GAMES.includes(game) || typeof score !== 'number') {
    return res.status(400).json({ error: 'Invalid score submission' });
  }
  db.prepare('INSERT INTO game_scores (user_id, game, score) VALUES (?, ?, ?)').run(req.user.id, game, score);
  bumpStat('games_played');
  broadcastStats();
  res.json({ ok: true });
});

app.post('/api/game/played', requireAuth, (req, res) => {
  bumpStat('games_played');
  broadcastStats();
  res.json({ ok: true });
});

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

  if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
  onlineUsers.get(userId).add(socket.id);
  db.prepare('UPDATE users SET last_seen = strftime(\'%s\',\'now\') WHERE id = ?').run(userId);

  if (onlineUsers.get(userId).size === 1) {
    io.emit('presence:update', { userId, online: true });
  }
  broadcastStats();

  // ---- lobby ----
  socket.join('lobby');
  const history = db.prepare(`
    SELECT * FROM messages WHERE room = 'lobby' ORDER BY id DESC LIMIT 50
  `).all().reverse();
  socket.emit('lobby:history', { messages: history });

  socket.on('lobby:send', ({ content }) => {
    if (typeof content !== 'string' || !content.trim()) return;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user || user.banned) return;
    const trimmed = content.slice(0, 1000);
    const info = db.prepare(`
      INSERT INTO messages (room, user_id, username, avatar_color, avatar_url, content)
      VALUES ('lobby', ?, ?, ?, ?, ?)
    `).run(userId, user.username, user.avatar_color, user.avatar_url, trimmed);
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    io.to('lobby').emit('lobby:message', msg);
    bumpStat('messages_sent');
    broadcastStats();
  });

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

  socket.on('dm:history', ({ withUserId }) => {
    withUserId = +withUserId;
    if (!withUserId || !areFriends(userId, withUserId)) return;
    const room = dmRoomName(userId, withUserId);
    socket.join(room);
    const messages = db.prepare(`
      SELECT * FROM messages WHERE room = ? ORDER BY id DESC LIMIT 50
    `).all(room).reverse();
    socket.emit('dm:history', { withUserId, messages });
  });

  socket.on('dm:send', ({ toUserId, content }) => {
    toUserId = +toUserId;
    if (!toUserId || typeof content !== 'string' || !content.trim()) return;
    if (!areFriends(userId, toUserId)) return;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user || user.banned) return;
    const room = dmRoomName(userId, toUserId);
    const trimmed = content.slice(0, 1000);
    const info = db.prepare(`
      INSERT INTO messages (room, user_id, username, avatar_color, avatar_url, content)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(room, userId, user.username, user.avatar_color, user.avatar_url, trimmed);
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    socket.join(room);
    io.to(room).emit('dm:message', msg);
    for (const sid of (onlineUsers.get(toUserId) || [])) {
      io.sockets.sockets.get(sid)?.join(room);
    }
    io.to(room).emit('dm:message', msg);
    bumpStat('messages_sent');
    broadcastStats();
  });

  socket.on('dm:typing', ({ toUserId }) => {
    toUserId = +toUserId;
    if (!toUserId) return;
    for (const sid of (onlineUsers.get(toUserId) || [])) {
      io.to(sid).emit('dm:typing', { fromUserId: userId });
    }
  });

  // ---- random matchmaking ----
  socket.on('random:start', ({ interests, gender }) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user || user.banned) return;
    const entry = {
      socketId: socket.id,
      userId,
      interests: interests || user.interests || '',
      gender: gender || ''
    };
    const match = joinQueue(entry);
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
    if (!room) return;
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
    if (!room) return;
    const other = room.a.socketId === socket.id ? room.b : room.a;
    db.prepare('INSERT INTO reports (reporter_id, reported_user_id, reason) VALUES (?, ?, ?)')
      .run(userId, other.userId, (reason || '').slice(0, 300));
    socket.emit('random:reported');
  });

  socket.on('random:block', ({ roomId }) => {
    const room = getRoom(roomId);
    if (!room) return;
    const other = room.a.socketId === socket.id ? room.b : room.a;
    try {
      db.prepare('INSERT OR IGNORE INTO blocks (user_id, blocked_user_id) VALUES (?, ?)')
        .run(userId, other.userId);
    } catch (e) { /* ignore */ }
    socket.emit('random:blocked');
    leaveRandomRoom(roomId);
  });

  // ---- 1v1 games ----
  const pendingGameInvites = new Map(); // inviteKey -> { fromUserId, toUserId, gameType }

  socket.on('game:invite', ({ toUserId, gameType }) => {
    toUserId = +toUserId;
    const validGames = ['tictactoe', 'connect4', 'rps', 'ludo'];
    if (!toUserId || !validGames.includes(gameType)) {
      socket.emit('game:invite-failed', { reason: 'Invalid invite' });
      return;
    }
    if (!areFriends(userId, toUserId)) {
      socket.emit('game:invite-failed', { reason: 'Not friends' });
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
    if (!invite) return;
    pendingGameInvites.delete(roomId);
    for (const sid of (onlineUsers.get(invite.fromUserId) || [])) {
      io.to(sid).emit('game:declined');
    }
  });

  socket.on('game:move', ({ roomId, move }) => {
    const g = getGame(roomId);
    if (!g) { socket.emit('game:error', { message: 'Game not found' }); return; }
    const playerIds = g.players.map(p => p.id);
    const playerIdx = playerIds.indexOf(userId);
    if (playerIdx === -1) { socket.emit('game:error', { message: 'Not your game' }); return; }
    const result = makeMove(roomId, playerIdx, move || {});
    if (result.error) { socket.emit('game:error', { message: result.error }); return; }
    if (g.ended) {
      bumpStat('games_played');
      broadcastStats();
    }
    for (let i = 0; i < 2; i++) {
      const pid = playerIds[i];
      for (const sid of (onlineUsers.get(pid) || [])) {
        io.to(sid).emit('game:state', { roomId, state: g, myIdx: i });
      }
    }
  });

  socket.on('game:leave', ({ roomId }) => {
    const g = getGame(roomId);
    if (!g) return;
    const playerIds = g.players.map(p => p.id);
    endGame(roomId);
    socket.leave(roomId);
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
        io.emit('presence:update', { userId, online: false });
      }
    }
    broadcastStats();
  });
});

server.listen(PORT, () => {
  console.log(`MingleLoop server running on port ${PORT}`);
});
