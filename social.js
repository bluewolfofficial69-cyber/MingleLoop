// Notes, 24h stories and profile views. Everything is friends-only.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { prepareMedia } = require('./extras');

module.exports = ({ app, db, io, requireAuth, isBlocked, UPLOAD_DIR }) => {
  db.exec(`CREATE TABLE IF NOT EXISTS moments (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT,
      text TEXT DEFAULT '', image_url TEXT DEFAULT '', created_at INTEGER DEFAULT (strftime('%s','now')));
    CREATE TABLE IF NOT EXISTS profile_views (viewer INTEGER, owner INTEGER, UNIQUE(viewer, owner));`);
  const live = "created_at > strftime('%s','now') - 86400";
  const isFriend = (a, b) => !!db.prepare(`SELECT 1 FROM friendships WHERE status='accepted'
    AND ((user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?))`).get(a, b, b, a);
  const user = id => db.prepare('SELECT id, username, display_name, avatar_color, avatar_url, bio, interests, cover_url, location, website, created_at FROM users WHERE id=? AND banned=0').get(id);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('image');
  // covers may also be a GIF or a short video
  const coverUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single('image');
  const unlink = url => url && fs.unlink(path.join(UPLOAD_DIR, path.basename(url)), () => {});

  app.get('/api/moments', requireAuth, (req, res) => {
    const me = req.user.id;
    const items = db.prepare(`SELECT * FROM moments WHERE ${live} ORDER BY id`).all()
      .filter(m => m.user_id === me || (!isBlocked(me, m.user_id) && isFriend(me, m.user_id)))
      .map(m => ({ ...m, mine: m.user_id === me, author: user(m.user_id) })).filter(m => m.author);
    res.json({ items });
  });

  app.post('/api/moments', requireAuth, (req, res) => upload(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    const me = req.user.id, kind = req.body.kind === 'note' ? 'note' : 'story';
    const text = String(req.body.text || '').trim().slice(0, kind === 'note' ? 60 : 200);
    let image = '';
    if (req.file && kind === 'story') {
      const m = prepareMedia(req.file.buffer);
      if (!m || !['.png', '.jpg', '.gif', '.webp'].includes(m.ext)) return res.status(400).json({ error: 'Only images allowed' });
      const name = `m_${me}_${crypto.randomBytes(8).toString('hex')}${m.ext}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, name), m.data);
      image = `/uploads/${name}`;
    }
    if (!text && !image) return res.status(400).json({ error: 'Write something or add a photo' });
    // drop expired items; one note per person
    db.prepare(`SELECT image_url FROM moments WHERE NOT ${live}`).all().forEach(m => unlink(m.image_url));
    db.prepare(`DELETE FROM moments WHERE NOT ${live}`).run();
    if (kind === 'note') db.prepare("DELETE FROM moments WHERE user_id=? AND kind='note'").run(me);
    db.prepare('INSERT INTO moments (user_id, kind, text, image_url) VALUES (?,?,?,?)').run(me, kind, text, image);
    io.emit('moments:changed');
    res.json({ ok: true });
  }));

  app.post('/api/me/cover', requireAuth, (req, res) => coverUpload(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Keep the cover under 15 MB' : err.message });
    const b = req.file?.buffer;
    const m = b && (b.length > 12 && b.toString('ascii', 4, 8) === 'ftyp' ? { ext: '.mp4', data: b } : prepareMedia(b));
    if (!m || !['.png', '.jpg', '.gif', '.webp', '.mp4', '.webm'].includes(m.ext)) return res.status(400).json({ error: 'Use a photo, GIF, MP4 or WEBM' });
    const name = `cover_${req.user.id}_${crypto.randomBytes(8).toString('hex')}${m.ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), m.data);
    db.prepare('UPDATE users SET cover_url=? WHERE id=?').run(`/uploads/${name}`, req.user.id);
    unlink(req.user.cover_url);
    res.json({ ok: true });
  }));

  app.get('/api/moments/me', requireAuth, (req, res) => res.json({ id: req.user.id }));

  app.delete('/api/moments/:id', requireAuth, (req, res) => {
    const m = db.prepare('SELECT * FROM moments WHERE id=? AND user_id=?').get(+req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: 'Not found' });
    db.prepare('DELETE FROM moments WHERE id=?').run(m.id);
    unlink(m.image_url);
    io.emit('moments:changed');
    res.json({ ok: true });
  });

  app.get('/api/profile/:id', requireAuth, (req, res) => {
    const me = req.user.id, id = +req.params.id, u = user(id);
    if (!u || (id !== me && isBlocked(me, id))) return res.status(404).json({ error: 'Profile not available' });
    const friend = id === me || isFriend(me, id);
    if (id !== me) db.prepare('INSERT OR IGNORE INTO profile_views VALUES (?,?)').run(me, id);
    res.json({
      user: u, friend,
      perks: app.locals.perks(id),
      friends: db.prepare("SELECT COUNT(*) n FROM friendships WHERE status='accepted' AND (user_id=? OR friend_id=?)").get(id, id).n,
      views: id === me ? db.prepare('SELECT COUNT(*) n FROM profile_views WHERE owner=?').get(id).n : null,
      // friends see every post; everyone else sees the public ones
      posts: db.prepare(`SELECT text, image_url, created_at FROM statuses WHERE user_id=? AND (? OR audience='public') ORDER BY id DESC LIMIT 30`).all(id, friend ? 1 : 0)
    });
  });

  // ---- group chats (friends only) ----
  db.exec(`CREATE TABLE IF NOT EXISTS groups_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS group_members (group_id INTEGER, user_id INTEGER, UNIQUE(group_id, user_id));
    CREATE TABLE IF NOT EXISTS group_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER, user_id INTEGER, text TEXT);`);
  if (!db.prepare('PRAGMA table_info(groups_chat)').all().some(c => c.name === 'avatar_url'))
    db.exec('ALTER TABLE groups_chat ADD COLUMN avatar_url TEXT');
  const friendsOf = me => db.prepare(`SELECT u.id, u.display_name AS name FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.user_id = ? THEN f.friend_id ELSE f.user_id END
    WHERE (f.user_id = ? OR f.friend_id = ?) AND f.status = 'accepted'`).all(me, me, me).filter(f => !isBlocked(me, f.id));
  const addMembers = (gid, me, ids) => {
    const allowed = new Set(friendsOf(me).map(f => f.id));
    const add = db.prepare('INSERT OR IGNORE INTO group_members VALUES (?,?)');
    (Array.isArray(ids) ? ids : []).map(Number).filter(id => allowed.has(id)).slice(0, 50).forEach(id => add.run(gid, id));
  };
  const member = (req, res, next) => db.prepare('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?').get(+req.params.id, req.user.id)
    ? next() : res.status(404).json({ error: 'Group not found' });

  app.get('/api/groups', requireAuth, (req, res) => res.json({
    friends: friendsOf(req.user.id),
    groups: db.prepare(`SELECT g.id, g.name, g.avatar_url, (SELECT COUNT(*) FROM group_members WHERE group_id=g.id) AS size
      FROM groups_chat g JOIN group_members m ON m.group_id=g.id WHERE m.user_id=? ORDER BY g.id DESC`).all(req.user.id)
  }));
  app.post('/api/groups', requireAuth, (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!name) return res.status(400).json({ error: 'Name the group' });
    const id = Number(db.prepare('INSERT INTO groups_chat (name) VALUES (?)').run(name).lastInsertRowid);
    db.prepare('INSERT INTO group_members VALUES (?,?)').run(id, req.user.id);
    addMembers(id, req.user.id, req.body.members);
    res.json({ id });
  });
  app.post('/api/groups/:id/photo', requireAuth, member, (req, res) => {
    const url = String(req.body?.url || '');
    // only a photo this member uploaded
    if (!new RegExp(`^/uploads/photo_${req.user.id}_\\w+\\.\\w+$`).test(url)) return res.status(400).json({ error: 'Invalid photo' });
    db.prepare('UPDATE groups_chat SET avatar_url=? WHERE id=?').run(url, +req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/groups/:id/members', requireAuth, member, (req, res) => { addMembers(+req.params.id, req.user.id, req.body?.members); res.json({ ok: true }); });
  app.post('/api/groups/:id/leave', requireAuth, member, (req, res) => {
    db.prepare('DELETE FROM group_members WHERE group_id=? AND user_id=?').run(+req.params.id, req.user.id);
    res.json({ ok: true });
  });
  app.get('/api/groups/:id/messages', requireAuth, member, (req, res) => {
    const after = +req.query.after || 0;
    const rows = db.prepare(`SELECT m.id, m.user_id, m.text, u.display_name AS name, u.avatar_url, u.avatar_color
      FROM group_messages m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND m.id>? ORDER BY m.id DESC LIMIT 100`).all(+req.params.id, after).reverse();
    res.json({ messages: rows.filter(m => m.user_id === req.user.id || !isBlocked(req.user.id, m.user_id)).map(m => ({ ...m, mine: m.user_id === req.user.id })) });
  });
  app.post('/api/groups/:id/messages', requireAuth, member, (req, res) => {
    const text = String(req.body?.text || '').trim().slice(0, 1000);
    if (!text) return res.status(400).json({ error: 'Empty message' });
    // a photo or voice message must be a file this person uploaded
    if (/^::(photo|voice)::/.test(text) && !new RegExp(`^::(photo|voice)::/uploads/\\1_${req.user.id}_\\w+\\.\\w+$`).test(text))
      return res.status(400).json({ error: 'Invalid attachment' });
    db.prepare('INSERT INTO group_messages (group_id, user_id, text) VALUES (?,?,?)').run(+req.params.id, req.user.id, text);
    res.json({ ok: true });
  });
};
