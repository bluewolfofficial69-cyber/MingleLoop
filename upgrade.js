// Push alerts, story views/reactions and the daily couple question.
module.exports = ({ app, db, io, requireAuth, isBlocked }) => {
  db.exec(`CREATE TABLE IF NOT EXISTS app_keys (id INTEGER PRIMARY KEY, data TEXT);
    CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id INTEGER, data TEXT);
    CREATE TABLE IF NOT EXISTS story_views (moment_id INTEGER, viewer INTEGER, reaction TEXT DEFAULT '', UNIQUE(moment_id, viewer));
    CREATE TABLE IF NOT EXISTS daily_answers (day TEXT, room TEXT, user_id INTEGER, answer TEXT, UNIQUE(day, room, user_id));`);
  const isFriend = (a, b) => a !== b && !isBlocked(a, b) && !!db.prepare(`SELECT 1 FROM friendships WHERE status='accepted'
    AND ((user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?))`).get(a, b, b, a);
  const user = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);

  // ---------- push (keys are created once and kept in the database) ----------
  let webpush = null, keys = null;
  try {
    webpush = require('web-push');
    const row = db.prepare('SELECT data FROM app_keys WHERE id=1').get();
    keys = row ? JSON.parse(row.data) : webpush.generateVAPIDKeys();
    if (!row) db.prepare('INSERT INTO app_keys VALUES (1, ?)').run(JSON.stringify(keys));
    webpush.setVapidDetails('mailto:admin@example.com', keys.publicKey, keys.privateKey);
  } catch (e) { console.warn('Push is off:', e.message); webpush = null; }

  const notify = (to, title, body) => {
    if (!webpush) return;
    for (const s of db.prepare('SELECT * FROM push_subs WHERE user_id=?').all(to)) {
      webpush.sendNotification(JSON.parse(s.data), JSON.stringify({ title, body }), { TTL: 86400 }).catch(e => {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(s.endpoint);
      });
    }
  };
  app.locals.notify = notify;
  app.get('/api/push/key', requireAuth, (req, res) => res.json({ key: webpush ? keys.publicKey : null }));
  app.post('/api/push/subscribe', requireAuth, (req, res) => {
    let host = '';
    try { const u = new URL(req.body.endpoint); if (u.protocol === 'https:') host = u.hostname; } catch {}
    if (!/(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(host)) {
      return res.status(400).json({ error: 'Unsupported push service' });
    }
    db.prepare('INSERT OR REPLACE INTO push_subs VALUES (?,?,?)').run(req.body.endpoint, req.user.id, JSON.stringify(req.body));
    res.json({ ok: true });
  });

  // a normal chat message, used for story reactions and replies
  const sendDm = (from, to, content) => {
    const u = user(from), room = `dm-${Math.min(from, to)}-${Math.max(from, to)}`;
    const id = db.prepare('INSERT INTO messages (room, user_id, username, avatar_color, avatar_url, content) VALUES (?,?,?,?,?,?)')
      .run(room, from, u.username, u.avatar_color, u.avatar_url, content).lastInsertRowid;
    io.to([`u:${from}`, `u:${to}`]).emit('dm:message', db.prepare('SELECT * FROM messages WHERE id=?').get(id));
    notify(to, u.display_name, content);
  };

  // ---------- story views, reactions, replies ----------
  const story = id => db.prepare("SELECT * FROM moments WHERE id=? AND created_at > strftime('%s','now') - 86400").get(id);
  app.post('/api/moments/:id/view', requireAuth, (req, res) => {
    const me = req.user.id, m = story(+req.params.id);
    if (!m || !isFriend(me, m.user_id)) return res.status(404).json({ error: 'Not available' });
    db.prepare('INSERT OR IGNORE INTO story_views (moment_id, viewer) VALUES (?,?)').run(m.id, me);
    const reaction = ['❤️', '😂', '😮', '😢', '🔥'].includes(req.body?.reaction) ? req.body.reaction : '';
    const reply = String(req.body?.reply || '').trim().slice(0, 300);
    const changed = reaction && db.prepare('UPDATE story_views SET reaction=? WHERE moment_id=? AND viewer=? AND reaction<>?')
      .run(reaction, m.id, me, reaction).changes;
    if (changed) sendDm(me, m.user_id, `${reaction} reacted to your ${m.kind}`);
    if (reply) sendDm(me, m.user_id, `↩️ Your ${m.kind}: ${m.text.slice(0, 40) || '📷'}\n${reply}`);
    res.json({ ok: true });
  });
  app.get('/api/moments/:id/viewers', requireAuth, (req, res) => {
    const m = story(+req.params.id);
    if (!m || m.user_id !== req.user.id) return res.status(404).json({ error: 'Not available' });
    res.json({ viewers: db.prepare(`SELECT u.display_name name, v.reaction FROM story_views v
      JOIN users u ON u.id = v.viewer WHERE v.moment_id=?`).all(m.id) });
  });

  // ---------- daily couple question (changes at midnight, Bangladesh time) ----------
  const QUESTIONS = `আজ আমাকে নিয়ে প্রথম কী মনে হলো?|আমাদের প্রিয় স্মৃতি কোনটা?|আমার কোন অভ্যাসটা তোমার ভালো লাগে?|একসাথে কোথায় ঘুরতে যেতে চাও?|আজ তোমার মন কেমন, কেন?|আমাকে এক শব্দে কী বলবে?|কোন গানটা শুনলে আমাদের কথা মনে পড়ে?|আমার কাছে তুমি কী চাও?|প্রথম দেখা বা প্রথম কথায় কী ভেবেছিলে?|পাঁচ বছর পরে আমাদের কোথায় দেখো?|আমি কী করলে তোমার দিন ভালো হয়?|কোন খাবারটা একসাথে খেতে চাও?|আমার কোন কথায় সবচেয়ে হেসেছ?|কোন কথাটা এখনো বলা হয়নি?`.split('|');
  const today = () => new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
  app.all('/api/daily/:friend', requireAuth, (req, res) => {
    const me = req.user.id, other = +req.params.friend;
    if (!isFriend(me, other)) return res.status(404).json({ error: 'Friends only' });
    const day = today(), room = `${Math.min(me, other)}-${Math.max(me, other)}`;
    const get = id => db.prepare('SELECT answer FROM daily_answers WHERE day=? AND room=? AND user_id=?').get(day, room, id)?.answer;
    const answer = String(req.body?.answer || '').trim().slice(0, 300);
    if (req.method === 'POST' && answer && !get(me)) {
      db.prepare('INSERT INTO daily_answers VALUES (?,?,?,?)').run(day, room, me, answer);
      notify(other, user(me).display_name, get(other) ? '💞 আজকের উত্তর দেখো' : '💞 আজকের প্রশ্নের উত্তর দাও');
    }
    const mine = get(me);
    res.json({ question: QUESTIONS[Math.floor(Date.parse(day) / 864e5) % QUESTIONS.length],
      mine: mine || null, theirs: mine ? get(other) || null : null }); // hidden until you answer
  });
};
