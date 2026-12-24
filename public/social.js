(() => {
  const $ = s => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const avatar = u => {
    const a = el('div', 'avatar', u.avatar_url ? '' : u.display_name[0].toUpperCase());
    a.style.background = u.avatar_color;
    if (u.avatar_url) { const i = el('img'); i.src = u.avatar_url; a.append(i); }
    return a;
  };
  const picture = src => { const i = el('img', 'moment-img'); i.src = src; return i; };

  const tray = el('div', 'tray');
  $('#view-status .status-scroll').prepend(tray);
  const modal = el('div', 'modal hidden'), card = el('div', 'modal-card small social-card');
  modal.append(card); document.body.append(modal);
  const open = (...nodes) => {
    const x = el('button', 'modal-close', '×');
    x.onclick = () => modal.classList.add('hidden');
    card.replaceChildren(x, ...nodes);
    modal.classList.remove('hidden');
  };
  const button = (label, run) => { const b = el('button', 'btn-primary', label); b.type = 'button'; b.onclick = run; return b; };

  function compose(kind) {
    const text = el('input'); text.maxLength = kind === 'note' ? 60 : 200;
    text.placeholder = kind === 'note' ? 'Share a note…' : 'Say something (optional)';
    const file = el('input'); file.type = 'file'; file.accept = 'image/*';
    const msg = el('p');
    const share = button('Share for 24h', async () => {
      const fd = new FormData();
      fd.append('kind', kind); fd.append('text', text.value);
      if (file.files[0]) fd.append('image', file.files[0]);
      share.disabled = true;
      try {
        const res = await fetch('/api/moments', { method: 'POST', body: fd });
        if (res.ok) { modal.classList.add('hidden'); return load(); }
        msg.textContent = (await res.json()).error;
      } catch { msg.textContent = 'Could not share. Try again.'; }
      share.disabled = false;
    });
    open(el('h3', '', kind === 'note' ? '📝 New note' : '📸 New story'), text, ...(kind === 'story' ? [file] : []), share, msg);
  }

  function view(m) {
    const nodes = [avatar(m.author), el('h3', '', m.author.display_name)];
    if (m.image_url) nodes.push(picture(m.image_url));
    nodes.push(el('p', 'moment-text', m.text), button('View profile', () => profile(m.user_id)));
    if (m.mine) nodes.push(button('Delete', async () => { await fetch(`/api/moments/${m.id}`, { method: 'DELETE' }); modal.classList.add('hidden'); load(); }));
    if (m.mine) {
      const list = el('p', '', '…');
      nodes.push(list);
      fetch(`/api/moments/${m.id}/viewers`).then(r => r.json()).then(({ viewers = [] }) => {
        list.textContent = `👁 ${viewers.length} viewed${viewers.map(v => `\n${v.name} ${v.reaction}`).join('')}`;
        list.style.whiteSpace = 'pre-line';
      });
    } else {
      const send = body => fetch(`/api/moments/${m.id}/view`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      send({});
      const row = el('div', 'reacts');
      ['❤️', '😂', '😮', '😢', '🔥'].forEach(r => {
        const b = el('button', '', r);
        b.onclick = async () => { await send({ reaction: r }); b.classList.add('sent'); };
        row.append(b);
      });
      const input = el('input'); input.placeholder = 'Reply…'; input.maxLength = 300;
      nodes.push(row, input, button('Send reply', async () => {
        if (!input.value.trim()) return;
        const res = await send({ reply: input.value });
        if (res.ok) input.value = '';
      }));
    }
    open(...nodes);
  }

  async function daily(friend) {
    const url = `/api/daily/${friend.id}`;
    const show = data => {
      const nodes = [el('h3', '', `💞 ${friend.displayName}`), el('p', '', data.question)];
      if (data.mine) {
        nodes.push(el('p', '', `তুমি: ${data.mine}`), el('p', '', data.theirs ? `${friend.displayName}: ${data.theirs}` : 'সঙ্গীর উত্তরের অপেক্ষা…'));
      } else {
        const input = el('input'); input.maxLength = 300; input.placeholder = 'তোমার উত্তর';
        nodes.push(input, button('Answer', async () => {
          const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answer: input.value }) });
          if (res.ok) show(await res.json());
        }));
      }
      open(...nodes);
    };
    const res = await fetch(url);
    if (res.ok) show(await res.json());
  }
  async function pickFriend() {
    const res = await fetch('/api/friends');
    if (!res.ok) return;
    const friends = (await res.json()).friends.filter(f => f.isFriend);
    open(el('h3', '', '💞 আজকের প্রশ্ন'), ...(friends.length ? friends.map(f => button(f.displayName, () => daily(f))) : [el('p', '', 'Add a friend first.')]));
  }

  // push alerts: browsers only allow the permission prompt after a tap
  async function enablePush() {
    const note = text => open(el('h3', '', '🔔 Notifications'), el('p', '', text));
    try {
      if (await Notification.requestPermission() !== 'granted') return note('Notifications are blocked in your browser settings.');
      const { key } = await (await fetch('/api/push/key')).json();
      if (!key) return note('Push is not set up on the server.');
      const reg = await navigator.serviceWorker.ready;
      const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      const res = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub) });
      note(res.ok ? 'Notifications are on.' : 'Could not turn on notifications.');
    } catch { note('This browser cannot receive push here. On iPhone, add the app to your Home Screen first.'); }
  }
  $('#view-profile .profile-view').append(button('🔔 Turn on notifications', enablePush));

  async function profile(id) {
    const res = await fetch(`/api/profile/${id}`);
    if (!res.ok) return;
    const { user: u, friend, friends, views, posts } = await res.json();
    const nodes = [avatar(u), el('h3', '', u.display_name), el('p', '', `@${u.username} · ${friends} friends${views === null ? '' : ` · 👁 ${views} profile viewers`}`),
      el('p', '', u.bio), el('p', '', u.interests)];
    if (!friend) nodes.push(el('p', 'empty', 'Add as a friend to see their posts.'));
    posts.forEach(p => {
      const post = el('article', 'post');
      post.append(el('small', '', new Date(p.created_at * 1000).toLocaleString()), el('p', '', p.text));
      if (p.image_url) post.append(picture(p.image_url));
      nodes.push(post);
    });
    open(...nodes);
  }

  async function load() {
    const res = await fetch('/api/moments').catch(() => null);
    if (!res?.ok) return;
    const { items } = await res.json();
    const add = (label, kind) => { const b = el('button', 'moment add', label); b.onclick = () => compose(kind); return b; };
    tray.replaceChildren(add('➕ Story', 'story'), add('📝 Note', 'note'), Object.assign(el('button', 'moment add', '💞 Daily'), { onclick: pickFriend }), ...items.reverse().map(m => {
      const b = el('button', `moment ${m.kind}`);
      if (m.kind === 'note') b.append(el('span', 'bubble-note', m.text));
      b.append(avatar(m.author), el('small', '', m.mine ? 'You' : m.author.display_name));
      b.onclick = () => view(m);
      return b;
    }));
  }

  document.addEventListener('click', e => {
    const head = e.target.closest('[data-uid]');
    if (head) profile(head.dataset.uid);
  });
  document.querySelectorAll('[data-view="status"]').forEach(b => b.addEventListener('click', load));
  const mine = button('👁 My profile page', async () => {
    const res = await fetch('/api/moments/me');
    if (res.ok) profile((await res.json()).id);
  });
  $('#view-profile .profile-view').append(mine);
  // the app's socket is private, so refresh while the feed is open
  setInterval(() => { if (tray.offsetParent) load(); }, 30000);
  load();
})();
