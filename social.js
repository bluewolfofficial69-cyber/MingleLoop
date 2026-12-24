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
  const user = id => db.prepare('SELECT id, username, display_name, avatar_color, avatar_url, bio, interests, cover_url, location, website FROM users WHERE id=? AND banned=0').get(id);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('image');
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

  app.post('/api/me/cover', requireAuth, (req, res) => upload(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    const m = req.file && prepareMedia(req.file.buffer);
    if (!m || !['.png', '.jpg', '.gif', '.webp'].includes(m.ext)) return res.status(400).json({ error: 'Only images allowed' });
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
      user: friend ? u : { ...u, bio: '', interests: '', location: '', website: '' }, friend,
      perks: app.locals.perks(id),
      friends: db.prepare("SELECT COUNT(*) n FROM friendships WHERE status='accepted' AND (user_id=? OR friend_id=?)").get(id, id).n,
      views: id === me ? db.prepare('SELECT COUNT(*) n FROM profile_views WHERE owner=?').get(id).n : null,
      posts: friend ? db.prepare('SELECT text, image_url, created_at FROM statuses WHERE user_id=? ORDER BY id DESC LIMIT 30').all(id) : []
    });
  });
};
