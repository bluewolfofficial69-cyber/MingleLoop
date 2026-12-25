// Founder perks. The first account is the owner; the first PREMIUM_SEATS accounts get a premium profile.
const PREMIUM_SEATS = 3; // owner + the next two
const FRAMES = ['none', 'white'];
const FONTS = ['default', 'script', 'gothic', 'mono'];
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = (db) => {
  const have = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  for (const col of ['theme1', 'theme2', 'frame', 'name_font', 'status_text', 'owner_badge', 'row_badge', 'games']) {
    if (!have.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT DEFAULT ''`);
  }
  db.exec('CREATE TABLE IF NOT EXISTS owner_badges (url TEXT PRIMARY KEY, pack TEXT, emoji TEXT)');
  const imported = url => !!db.prepare('SELECT 1 FROM owner_badges WHERE url=?').get(url);
  const usable = v => v === 'verified' || imported(v);
  // rank = position in sign-up order, decided by the server only
  const rank = id => db.prepare('SELECT COUNT(*) n FROM users WHERE id <= ?').get(id).n;
  // Normally the very first sign-up (lowest id) becomes owner. If test/demo
  // accounts already exist from before this feature, "first" may not be who
  // you meant — set OWNER_USERNAME in the environment to pin ownership to
  // one exact username instead, no matter its id or sign-up order.
  const OWNER_USERNAME = (process.env.OWNER_USERNAME || '').trim().toLowerCase();
  const perks = id => {
    const u = db.prepare('SELECT username, theme1, theme2, frame, name_font, status_text, owner_badge, row_badge FROM users WHERE id=?').get(id);
    if (!u) return { premium: false, owner: false };
    const n = rank(id);
    const isOwner = OWNER_USERNAME ? u.username.toLowerCase() === OWNER_USERNAME : n === 1;
    if (n > PREMIUM_SEATS && !isOwner) return { premium: false, owner: false };
    return { premium: true, owner: isOwner, theme1: !u.theme1 || u.theme1 === '#6b8aff' ? '#2b2d31' : u.theme1, theme2: !u.theme2 || u.theme2 === '#0c1220' ? '#1e1f22' : u.theme2,
      frame: u.frame === 'none' ? 'none' : 'white', font: u.name_font || 'default', status: u.status_text || '',
      badges: isOwner ? String(u.owner_badge || '').split(',').filter(usable).slice(0, 1) : [],
      row: isOwner ? String(u.row_badge || '').split(',').filter(usable) : [] };
  };
  const ownerOnly = (req, res, next) => perks(req.user.id).owner ? next() : res.status(403).json({ error: 'Owner only' });
  const list = () => db.prepare('SELECT url, pack, emoji FROM owner_badges').all();

  // import a Telegram emoji pack through the official Bot API
  let busy = false;
  const importPack = (UPLOAD_DIR, prepareMedia) => async (req, res) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return res.status(400).json({ error: 'Server has no TELEGRAM_BOT_TOKEN set' });
    const name = String(req.body?.link || '').trim()
      .replace(/^(https?:\/\/)?t\.me\/(addemoji|addstickers)\//i, '').replace(/[/?#].*$/, '');
    if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) return res.status(400).json({ error: 'Paste a t.me/addemoji/... link' });
    if (busy) return res.status(429).json({ error: 'An import is already running' });
    busy = true;
    const get = async url => fetch(url, { signal: AbortSignal.timeout(15000) });
    const api = async (method, q) => {
      const j = await (await get(`https://api.telegram.org/bot${token}/${method}?${new URLSearchParams(q)}`)).json();
      if (!j.ok) throw new Error(j.description);
      return j.result;
    };
    try {
      const set = await api('getStickerSet', { name });
      let added = 0;
      const one = async st => {
        try {
          const file = await api('getFile', { file_id: st.file_id });
          const r = await get(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
          const m = r.ok && prepareMedia(Buffer.from(await r.arrayBuffer()));
          if (!m) return;
          // named by content, so importing the same pack again keeps the chosen badge
          const file_name = `badge_${crypto.createHash('sha1').update(m.data).digest('hex').slice(0, 20)}${m.ext}`;
          fs.writeFileSync(path.join(UPLOAD_DIR, file_name), m.data);
          db.prepare('INSERT OR REPLACE INTO owner_badges VALUES (?,?,?)')
            .run(`/uploads/${file_name}`, String(set.title || name).slice(0, 40), st.emoji || '');
          added++;
        } catch {}
      };
      // the whole pack, five at a time
      for (let i = 0; i < set.stickers.length; i += 5) await Promise.all(set.stickers.slice(i, i + 5).map(one));
      if (!added) return res.status(400).json({ error: 'Nothing could be imported' });
      res.json({ added, badges: list() });
    } catch (e) { res.status(400).json({ error: `Telegram: ${e.message}` }); }
    finally { busy = false; }
  };

  const routes = (app, requireAuth, UPLOAD_DIR, prepareMedia) => {
    // game collection: a name, plus an optional small picture the person chose
    app.get('/api/collection/:id', requireAuth, (req, res) => {
      let games = [];
      try { games = JSON.parse(db.prepare('SELECT games FROM users WHERE id=?').get(+req.params.id)?.games || '[]'); } catch {}
      res.json({ games });
    });
    app.get('/api/emoji', requireAuth, (req, res) => res.json({ urls: list().map(x => x.url) }));
    app.post('/api/me/games', requireAuth, (req, res) => {
      const games = (Array.isArray(req.body?.games) ? req.body.games : []).slice(0, 12).map(g => ({
        n: String(g?.n || '').trim().slice(0, 30),
        img: (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(g?.img) && g.img.length < 7000) || imported(g?.img) ? g.img : ''
      })).filter(g => g.n);
      db.prepare('UPDATE users SET games=? WHERE id=?').run(JSON.stringify(games), req.user.id);
      res.json({ games });
    });
    // the owner's own icon, checked the same way as imported ones
    app.post('/api/me/badges/upload', requireAuth, ownerOnly,
      require('express').raw({ type: 'application/octet-stream', limit: '1mb' }), (req, res) => {
        const m = Buffer.isBuffer(req.body) && prepareMedia(req.body);
        if (!m) return res.status(400).json({ error: 'Use a PNG, JPG, GIF or WEBP under 1 MB' });
        const file = `badge_${crypto.createHash('sha1').update(m.data).digest('hex').slice(0, 20)}${m.ext}`;
        fs.writeFileSync(path.join(UPLOAD_DIR, file), m.data);
        db.prepare('INSERT OR REPLACE INTO owner_badges VALUES (?,?,?)').run(`/uploads/${file}`, 'Custom', '');
        res.json({ url: `/uploads/${file}`, badges: list() });
      });
    app.get('/api/me/badges', requireAuth, ownerOnly, (req, res) => res.json({ badges: list() }));
    app.post('/api/me/badges/telegram', requireAuth, ownerOnly, importPack(UPLOAD_DIR, prepareMedia));
    app.post('/api/me/premium', requireAuth, (req, res) => {
    const me = req.user.id, p = perks(me), b = req.body || {};
    if (!p.premium) return res.status(403).json({ error: 'Premium is for founding members' });
    const color = (v, old) => /^#[0-9a-f]{6}$/i.test(v) ? v : old;
    const clean = (v, old, max) => (Array.isArray(v) ? [...new Set(v)].filter(usable).slice(0, max) : old).join(',');
    const pick = (v, list, old) => list.includes(v) ? v : old;
    db.prepare('UPDATE users SET theme1=?, theme2=?, frame=?, name_font=?, status_text=?, owner_badge=?, row_badge=? WHERE id=?').run(
      color(b.theme1, p.theme1), color(b.theme2, p.theme2), pick(b.frame, FRAMES, p.frame), pick(b.font, FONTS, p.font),
      typeof b.status === 'string' ? b.status.trim().slice(0, 40) : p.status,
      p.owner ? clean(b.badges, p.badges, 1) : '', p.owner ? clean(b.row, p.row, 9) : '', me);
    res.json({ perks: perks(me) });
    });
  };
  return { perks, routes };
};
