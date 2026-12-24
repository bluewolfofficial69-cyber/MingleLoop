// Status feed, personal sticker/GIF packs and Telegram pack import.
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const multer = require('multer');

const MAX_STICKERS = Infinity; // no pack limit
const IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

// trust the file's bytes, not the client-declared type
function sniff(b) {
  if (b.length < 12) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return '.png';
  if (b[0] === 0xff && b[1] === 0xd8) return '.jpg';
  if (b.toString('ascii', 0, 4) === 'GIF8') return '.gif';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  if (b.readUInt32BE(0) === 0x1a45dfa3) return '.webm';
  if (b[0] === 0x1f && b[1] === 0x8b) return '.tgs';
  return null;
}
// returns { ext, data } ready to store, or null
function prepareMedia(buf) {
  let ext = sniff(buf);
  if (!ext) return null;
  if (ext !== '.tgs') return { ext, data: buf };
  try {
    const json = zlib.gunzipSync(buf, { maxOutputLength: 3 * 1024 * 1024 }).toString('utf8');
    const a = JSON.parse(json);
    if (!Array.isArray(a.layers)) return null;
    return { ext: '.json', data: Buffer.from(json) };
  } catch { return null; }
}

module.exports = function extras({ app, db, io, requireAuth, isBlocked, UPLOAD_DIR }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS statuses (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      text TEXT DEFAULT '', image_url TEXT DEFAULT '', audience TEXT DEFAULT 'public',
      created_at INTEGER DEFAULT (strftime('%s','now')));
    CREATE TABLE IF NOT EXISTS status_likes (status_id INTEGER, user_id INTEGER, UNIQUE(status_id, user_id));
    CREATE TABLE IF NOT EXISTS status_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, status_id INTEGER, user_id INTEGER,
      text TEXT, created_at INTEGER DEFAULT (strftime('%s','now')));
    CREATE TABLE IF NOT EXISTS stickers (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      pack TEXT NOT NULL, url TEXT NOT NULL, created_at INTEGER DEFAULT (strftime('%s','now')));
  `);

  const memory = limits => multer({ storage: multer.memoryStorage(), limits });
  const run = (mw, req, res, next) => mw(req, res, err => err ? res.status(400).json({ error: err.message }) : next());
  const save = (prefix, userId, { ext, data }) => {
    const name = `${prefix}_${userId}_${crypto.randomBytes(8).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), data);
    return `/uploads/${name}`;
  };
  const unlink = url => url && fs.unlink(path.join(UPLOAD_DIR, path.basename(url)), () => {});
  const wrap = fn => (req, res) => Promise.resolve().then(() => fn(req, res))
    .catch(e => { console.error(e.message); res.status(500).json({ error: 'Something went wrong' }); });

  // ---------- status ----------
  const isFriend = (a, b) => !!db.prepare(`SELECT 1 FROM friendships WHERE status='accepted'
    AND ((user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?))`).get(a, b, b, a);
  const canSee = (me, s) => {
    if (s.user_id === me) return true;
    if (isBlocked(me, s.user_id)) return false;
    if (!db.prepare('SELECT 1 FROM users WHERE id=? AND banned=0').get(s.user_id)) return false;
    return isFriend(me, s.user_id); // feed is friends only
  };
  const visible = req => {
    const s = db.prepare('SELECT * FROM statuses WHERE id=?').get(+req.params.id);
    return s && canSee(req.user.id, s) ? s : null;
  };
  const changed = () => io.emit('status:changed');
  const author = id => db.prepare('SELECT id, username, display_name, avatar_color, avatar_url FROM users WHERE id=?').get(id);

  app.get('/api/status', requireAuth, wrap((req, res) => {
    const me = req.user.id;
    const posts = db.prepare('SELECT * FROM statuses ORDER BY id DESC LIMIT 200').all()
      .filter(s => canSee(me, s)).slice(0, 50).map(s => ({
        ...s,
        mine: s.user_id === me,
        author: author(s.user_id),
        likes: db.prepare('SELECT COUNT(*) AS n FROM status_likes WHERE status_id=?').get(s.id).n,
        liked: !!db.prepare('SELECT 1 FROM status_likes WHERE status_id=? AND user_id=?').get(s.id, me),
        comments: db.prepare('SELECT * FROM status_comments WHERE status_id=? ORDER BY id DESC LIMIT 30').all(s.id)
          .reverse().filter(c => c.user_id === me || !isBlocked(me, c.user_id))
          .map(c => ({ text: c.text, author: author(c.user_id) }))
      }));
    res.json({ posts });
  }));

  app.post('/api/status', requireAuth,
    (req, res, next) => run(memory({ fileSize: 5 * 1024 * 1024, files: 1 }).single('image'), req, res, next),
    wrap((req, res) => {
      const text = String(req.body.text || '').trim().slice(0, 500);
      let image = '';
      if (req.file) {
        const m = prepareMedia(req.file.buffer);
        if (!m || !Object.values(IMAGE_EXT).includes(m.ext)) return res.status(400).json({ error: 'Only images allowed' });
        image = save('p', req.user.id, m);
      }
      if (!text && !image) return res.status(400).json({ error: 'Write something or add a photo' });
      db.prepare('INSERT INTO statuses (user_id, text, image_url, audience) VALUES (?,?,?,?)')
        .run(req.user.id, text, image, 'friends');
      changed();
      res.json({ ok: true });
    }));

  app.post('/api/status/:id/like', requireAuth, wrap((req, res) => {
    const s = visible(req);
    if (!s) return res.status(404).json({ error: 'Post not found' });
    const gone = db.prepare('DELETE FROM status_likes WHERE status_id=? AND user_id=?').run(s.id, req.user.id);
    if (!gone.changes) db.prepare('INSERT INTO status_likes (status_id, user_id) VALUES (?,?)').run(s.id, req.user.id);
    changed();
    res.json({ ok: true });
  }));

  app.post('/api/status/:id/comment', requireAuth, wrap((req, res) => {
    const s = visible(req);
    const text = String((req.body || {}).text || '').trim().slice(0, 300);
    if (!s || !text) return res.status(400).json({ error: 'Cannot comment' });
    db.prepare('INSERT INTO status_comments (status_id, user_id, text) VALUES (?,?,?)').run(s.id, req.user.id, text);
    changed();
    res.json({ ok: true });
  }));

  app.delete('/api/status/:id', requireAuth, wrap((req, res) => {
    const s = db.prepare('SELECT * FROM statuses WHERE id=? AND user_id=?').get(+req.params.id, req.user.id);
    if (!s) return res.status(404).json({ error: 'Post not found' });
    for (const t of ['status_likes', 'status_comments']) db.prepare(`DELETE FROM ${t} WHERE status_id=?`).run(s.id);
    db.prepare('DELETE FROM statuses WHERE id=?').run(s.id);
    unlink(s.image_url);
    changed();
    res.json({ ok: true });
  }));

  // ---------- sticker / GIF packs ----------
  const count = id => db.prepare('SELECT COUNT(*) AS n FROM stickers WHERE user_id=?').get(id).n;
  const addSticker = (userId, pack, media) => db.prepare('INSERT INTO stickers (user_id, pack, url) VALUES (?,?,?)')
    .run(userId, pack, save('s', userId, media));

  app.get('/api/stickers', requireAuth, wrap((req, res) =>
    res.json({ stickers: db.prepare('SELECT id, pack, url FROM stickers WHERE user_id=? ORDER BY pack, id').all(req.user.id) })));

  app.post('/api/stickers', requireAuth,
    (req, res, next) => run(memory({ fileSize: 2 * 1024 * 1024, files: 30 }).array('files', 30), req, res, next),
    wrap((req, res) => {
      const pack = String(req.body.pack || '').trim().slice(0, 40) || 'My stickers';
      let added = 0;
      for (const f of req.files || []) {
        const m = prepareMedia(f.buffer);
        if (!m || count(req.user.id) >= MAX_STICKERS) continue;
        addSticker(req.user.id, pack, m);
        added++;
      }
      if (!added) return res.status(400).json({ error: 'No usable files (PNG, JPG, WEBP, GIF, WEBM, TGS), or pack limit reached' });
      res.json({ added });
    }));

  // copy a sticker (and its whole pack) that was sent in chat into my packs
  app.post('/api/stickers/save', requireAuth, wrap((req, res) => {
    const me = req.user.id;
    const src = db.prepare('SELECT * FROM stickers WHERE url=? ORDER BY user_id=? DESC LIMIT 1')
      .get(String((req.body || {}).url || ''), me);
    if (!src) return res.status(404).json({ error: 'This sticker is no longer available' });
    if (src.user_id === me) return res.status(400).json({ error: 'Already in your packs' });
    const has = db.prepare('SELECT 1 FROM stickers WHERE user_id=? AND url=?');
    const insert = db.prepare('INSERT INTO stickers (user_id, pack, url) VALUES (?,?,?)');
    const all = db.prepare('SELECT url FROM stickers WHERE user_id=? AND pack=? ORDER BY id').all(src.user_id, src.pack);
    let added = 0;
    for (const { url } of all) {
      if (count(me) >= MAX_STICKERS) break;
      if (has.get(me, url)) continue;
      insert.run(me, src.pack, url);
      added++;
    }
    if (!added) return res.status(400).json({ error: count(me) >= MAX_STICKERS ? 'Your sticker limit is full' : 'Already in your packs' });
    res.json({ added, pack: src.pack });
  }));

  app.delete('/api/stickers/:id', requireAuth, wrap((req, res) => {
    const s = db.prepare('SELECT * FROM stickers WHERE id=? AND user_id=?').get(+req.params.id, req.user.id);
    if (!s) return res.status(404).json({ error: 'Not found' });
    db.prepare('DELETE FROM stickers WHERE id=?').run(s.id);
    // the file stays: old chat messages still point at it
    res.json({ ok: true });
  }));

  app.patch('/api/stickers/pack', requireAuth, wrap((req, res) => {
    const from = String(req.body?.from || ''), to = String(req.body?.to || '').trim().slice(0, 40);
    if (!to) return res.status(400).json({ error: 'Name required' });
    db.prepare('UPDATE stickers SET pack=? WHERE user_id=? AND pack=?').run(to, req.user.id, from);
    res.json({ ok: true });
  }));

  app.post('/api/voice', requireAuth,
    (req, res, next) => run(memory({ fileSize: 2 * 1024 * 1024, files: 1 }).single('voice'), req, res, next),
    wrap((req, res) => {
      const b = req.file?.buffer;
      const ext = !b || b.length < 12 ? null : b.readUInt32BE(0) === 0x1a45dfa3 ? '.webm'
        : b.toString('ascii', 0, 4) === 'OggS' ? '.ogg' : b.toString('ascii', 4, 8) === 'ftyp' ? '.m4a' : null;
      if (!ext) return res.status(400).json({ error: 'Unsupported recording' });
      res.json({ url: save('voice', req.user.id, { ext, data: b }) });
    }));

  app.post('/api/photo', requireAuth,
    (req, res, next) => run(memory({ fileSize: 5 * 1024 * 1024, files: 1 }).single('photo'), req, res, next),
    wrap((req, res) => {
      const m = req.file && prepareMedia(req.file.buffer);
      if (!m || !Object.values(IMAGE_EXT).includes(m.ext)) return res.status(400).json({ error: 'Only images allowed' });
      res.json({ url: save('photo', req.user.id, m) });
    }));

  const importing = new Set();
  app.post('/api/stickers/telegram', requireAuth, wrap(async (req, res) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return res.status(400).json({ error: 'Server has no TELEGRAM_BOT_TOKEN set' });
    const name = String((req.body || {}).link || '').trim()
      .replace(/^(https?:\/\/)?t\.me\/(addstickers|addemoji)\//i, '').replace(/[/?#].*$/, '');
    if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) return res.status(400).json({ error: 'Paste a t.me/addstickers/... link' });
    if (importing.has(req.user.id)) return res.status(429).json({ error: 'An import is already running' });
    importing.add(req.user.id);
    try {
      const api = async (method, q) => {
        const r = await fetch(`https://api.telegram.org/bot${token}/${method}?${new URLSearchParams(q)}`,
          { signal: AbortSignal.timeout(15000) });
        const j = await r.json();
        if (!j.ok) throw new Error(j.description);
        return j.result;
      };
      let set;
      try { set = await api('getStickerSet', { name }); }
      catch (e) { return res.status(400).json({ error: `Telegram: ${e.message}` }); }
      const pack = String(set.title || name).slice(0, 40);
      db.prepare('DELETE FROM stickers WHERE user_id=? AND pack=?').run(req.user.id, pack);
      let added = 0, failed = 0;
      for (const st of set.stickers.slice(0, 200)) {
        if (count(req.user.id) >= MAX_STICKERS) break;
        try {
          const file = await api('getFile', { file_id: st.file_id });
          const r = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`,
            { signal: AbortSignal.timeout(15000) });
          const m = r.ok && prepareMedia(Buffer.from(await r.arrayBuffer()));
          if (!m) { failed++; continue; }
          addSticker(req.user.id, pack, m);
          added++;
        } catch { failed++; }
      }
      res.json({ added, failed, pack });
    } finally { importing.delete(req.user.id); }
  }));
};
module.exports.prepareMedia = prepareMedia;
