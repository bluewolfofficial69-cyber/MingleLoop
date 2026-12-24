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
  const chatsHost = $('#view-friends');
  chatsHost.insertBefore(tray, chatsHost.querySelector('.add-friend'));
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
    open(el('h3', '', kind === 'note' ? 'New note' : 'New story'), text, ...(kind === 'story' ? [file] : []), share, msg);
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
        list.textContent = `${viewers.length} viewed${viewers.map(v => `\n${v.name}${v.reaction ? ' - ' + v.reaction : ''}`).join('')}`;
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
      const nodes = [el('h3', '', friend.displayName), el('p', '', data.question)];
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
    open(el('h3', '', 'আজকের প্রশ্ন'), ...(friends.length ? friends.map(f => button(f.displayName, () => daily(f))) : [el('p', '', 'Add a friend first.')]));
  }

  // push alerts turn on by themselves; browsers only allow the permission prompt after a tap
  let pushKey = null, subscribed = false, busy = false;
  async function subscribe(ask) {
    if (subscribed || busy || !('Notification' in window) || !('serviceWorker' in navigator)) return;
    if (Notification.permission === 'denied' || (!ask && Notification.permission !== 'granted')) return;
    busy = true;
    try {
      // ask first, while the browser still counts this as the user's tap
      if (Notification.permission === 'default' && await Notification.requestPermission() !== 'granted') return;
      pushKey = pushKey || (await (await fetch('/api/push/key')).json()).key;
      if (!pushKey) return;
      const reg = await navigator.serviceWorker.ready;
      const bytes = Uint8Array.from(atob(pushKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      const res = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub) });
      subscribed = res.ok;
    } catch { /* not supported here; try again on a later tap */ }
    finally { busy = false; }
  }
  document.addEventListener('click', () => {
    if (!$('#app').classList.contains('hidden')) subscribe(true);
  }, true);
  subscribe(false);

  const details = u => {
    const box = el('div', 'profile-details');
    if (u.location) box.append(el('p', '', `📍 ${u.location}`));
    if (/^https?:\/\//i.test(u.website || '')) {
      const a = el('a', '', `🔗 ${u.website.replace(/^https?:\/\//i, '')}`);
      a.href = u.website; a.target = '_blank'; a.rel = 'noopener noreferrer';
      box.append(a);
    }
    return box;
  };
  const coverBox = u => {
    const c = el('div', 'profile-cover');
    if (u.cover_url) c.style.backgroundImage = `url("${u.cover_url}")`;
    return c;
  };
  const photoGrid = posts => {
    const grid = el('div', 'photo-grid');
    posts.filter(p => p.image_url).slice(0, 9).forEach(p => grid.append(picture(p.image_url)));
    return grid;
  };

  // own profile tab: cover, location, link and photos
  const page = $('#view-profile .profile-view');
  const myCover = el('div', 'my-cover'), myExtra = el('div', 'my-extra');
  const coverInput = el('input'); coverInput.type = 'file'; coverInput.accept = 'image/*'; coverInput.hidden = true;
  const coverBtn = el('button', 'cover-btn', '📷 Change cover'); coverBtn.type = 'button';
  coverBtn.onclick = () => coverInput.click();
  page.prepend(myCover); page.append(myExtra);
  async function loadMine() {
    const me = await fetch('/api/moments/me');
    if (!me.ok) return;
    const res = await fetch(`/api/profile/${(await me.json()).id}`);
    if (!res.ok) return;
    const { user: u, posts } = await res.json();
    myCover.replaceChildren(coverBox(u), coverBtn, coverInput);
    myExtra.replaceChildren(details(u), photoGrid(posts));
  }
  coverInput.onchange = async () => {
    const file = coverInput.files[0];
    coverInput.value = '';
    if (!file) return;
    coverBtn.disabled = true; coverBtn.textContent = 'Uploading…';
    try {
      // shrink large phone photos before sending
      const img = await createImageBitmap(file), k = Math.min(1, 1280 / img.width);
      const cv = el('canvas'); cv.width = img.width * k; cv.height = img.height * k;
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const fd = new FormData();
      fd.append('image', await new Promise(done => cv.toBlob(done, 'image/jpeg', 0.85)), 'cover.jpg');
      const res = await fetch('/api/me/cover', { method: 'POST', body: fd });
      if (!res.ok) throw new Error();
      await loadMine();
      coverBtn.textContent = '📷 Change cover';
    } catch { coverBtn.textContent = 'Upload failed. Tap to retry'; }
    coverBtn.disabled = false;
  };
  document.querySelectorAll('[data-view="profile"]').forEach(b => b.addEventListener('click', loadMine));
  document.addEventListener('profile:saved', loadMine);
  loadMine();

  async function profile(id) {
    const res = await fetch(`/api/profile/${id}`);
    if (!res.ok) return;
    const { user: u, friend, friends, views, posts } = await res.json();

    const cover = coverBox(u);
    const av = avatar(u); av.classList.add('profile-cover-avatar');
    const header = el('div', 'profile-card-header');
    header.append(cover, av);

    const name = el('div', 'profile-card-name');
    name.append(el('h3', '', u.display_name), el('p', 'profile-card-handle', `@${u.username}`));

    const stats = el('div', 'profile-stats');
    const stat = (n, label) => { const s = el('div', 'profile-stat'); s.append(el('strong', '', String(n)), el('span', '', label)); return s; };
    stats.append(stat(friends, 'Friends'), stat(posts.length, 'Posts'));
    if (views !== null) stats.append(stat(views, 'Profile views'));

    const nodes = [header, name, details(u), stats];
    if (posts.some(p => p.image_url)) nodes.push(photoGrid(posts));

    if (u.bio || u.interests) {
      const about = el('div', 'profile-about');
      about.append(el('h4', '', 'About'));
      if (u.bio) about.append(el('p', '', u.bio));
      if (u.interests) about.append(el('p', 'profile-card-handle', u.interests));
      nodes.push(about);
    }

    if (!friend) {
      nodes.push(el('p', 'empty', 'Add as a friend to see their posts.'));
    } else if (posts.length) {
      nodes.push(el('h4', 'profile-posts-title', 'Posts'));
      posts.forEach(p => {
        const post = el('article', 'post');
        post.append(el('small', '', new Date(p.created_at * 1000).toLocaleString()), el('p', 'post-text', p.text));
        if (p.image_url) post.append(picture(p.image_url));
        nodes.push(post);
      });
    } else {
      nodes.push(el('p', 'empty', 'No posts yet.'));
    }
    open(...nodes);
  }

  async function load() {
    const res = await fetch('/api/moments').catch(() => null);
    if (!res?.ok) return;
    const { items } = await res.json();
    const add = (label, kind) => { const b = el('button', 'moment add', label); b.onclick = () => compose(kind); return b; };
    tray.replaceChildren(add('Add story', 'story'), add('Note', 'note'), Object.assign(el('button', 'moment add', 'Daily'), { onclick: pickFriend }), ...items.reverse().map(m => {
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
  document.querySelectorAll('[data-view="friends"]').forEach(b => b.addEventListener('click', load));
  const mine = button('👁 My profile page', async () => {
    const res = await fetch('/api/moments/me');
    if (res.ok) profile((await res.json()).id);
  });
  $('#view-profile .profile-view').append(mine);
  // the app's socket is private, so refresh while the feed is open
  setInterval(() => { if (tray.offsetParent) load(); }, 30000);
  load();
})();
