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
    card.classList.remove('ig-card');
    window.Premium.clear(card);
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

  const icon = cls => { const i = el('i', `fas ${cls}`); i.setAttribute('aria-hidden', 'true'); return i; };
  const withIcon = (node, cls, text) => { node.replaceChildren(icon(cls), document.createTextNode(' ' + text)); return node; };
  const gem = () => { const i = icon('fa-gem'); i.classList.add('gem'); return i; };
  const stat = (n, label) => { const s = el('div', 'profile-stat'); s.append(el('strong', '', String(n)), el('span', '', label)); return s; };
  const ring = node => { const r = el('div', 'ig-ring'); r.append(node); return r; };
  // Instagram-style posts: a square grid or a full list
  const postTabs = posts => {
    const wrap = el('div', 'ig-posts'), bar = el('div', 'ig-tabs'), body = el('div');
    const full = p => {
      const post = el('article', 'post');
      post.append(el('small', '', new Date(p.created_at * 1000).toLocaleString()), el('p', 'post-text', p.text));
      if (p.image_url) post.append(picture(p.image_url));
      return post;
    };
    const show = list => {
      [...bar.children].forEach((b, i) => b.classList.toggle('active', i === (list ? 1 : 0)));
      body.className = list ? 'ig-list' : 'ig-grid';
      if (!posts.length) {
        const none = el('div', 'ig-empty');
        none.append(icon('fa-camera'), el('p', '', 'No posts yet'));
        body.className = ''; body.replaceChildren(none); return;
      }
      body.replaceChildren(...posts.map((p, i) => {
        if (list) return full(p);
        const tile = el('button', 'ig-tile'); tile.type = 'button';
        tile.setAttribute('aria-label', 'Open post');
        tile.append(p.image_url ? picture(p.image_url) : el('span', '', p.text));
        tile.onclick = () => { show(true); body.children[i].scrollIntoView({ block: 'nearest' }); };
        return tile;
      }));
    };
    [['fa-table-cells', 'Grid view'], ['fa-bars', 'List view']].forEach(([cls, label], i) => {
      const b = el('button'); b.type = 'button'; b.setAttribute('aria-label', label);
      b.append(icon(cls)); b.onclick = () => show(i === 1); bar.append(b);
    });
    wrap.append(bar, body); show(false);
    return wrap;
  };
  const details = u => {
    const box = el('div', 'profile-details');
    if (u.location) box.append(withIcon(el('p'), 'fa-location-dot', u.location));
    if (/^https?:\/\//i.test(u.website || '')) {
      const a = withIcon(el('a'), 'fa-link', u.website.replace(/^https?:\/\//i, ''));
      a.href = u.website; a.target = '_blank'; a.rel = 'noopener noreferrer';
      box.append(a);
    }
    return box;
  };
  const coverBox = u => {
    const c = el('div', 'profile-cover');
    if (/\.(mp4|webm)$/i.test(u.cover_url || '')) {
      const v = document.createElement('video');
      Object.assign(v, { muted: true, loop: true, autoplay: true, playsInline: true, src: u.cover_url });
      v.onloadedmetadata = () => { c.classList.add('whole'); c.style.aspectRatio = `${v.videoWidth} / ${v.videoHeight}`; };
      c.append(v);
    } else if (u.cover_url) {
      c.style.backgroundImage = `url("${u.cover_url}")`;
      // give the box the photo's own shape, so nothing is cut off
      const probe = new Image();
      probe.onload = () => { c.classList.add('whole'); c.style.aspectRatio = `${probe.naturalWidth} / ${probe.naturalHeight}`; };
      probe.src = u.cover_url;
    }
    return c;
  };

  // own profile tab: cover, location, link and photos
  const page = $('#view-profile .profile-view');
  const myCover = el('div', 'my-cover'), myExtra = el('div', 'my-extra');
  const coverInput = el('input'); coverInput.type = 'file'; coverInput.accept = 'image/*,video/mp4,video/webm'; coverInput.hidden = true;
  const coverBtn = el('button', 'cover-btn'); coverBtn.type = 'button';
  const coverLabel = () => withIcon(coverBtn, 'fa-camera', 'Edit cover');
  coverLabel();
  coverBtn.onclick = () => coverInput.click();
  page.prepend(myCover);
  const myStats = el('div', 'profile-stats my-stats');
  $('#profAvatar').after(myStats);
  page.append(myExtra);
  async function loadMine() {
    const me = await fetch('/api/moments/me');
    if (!me.ok) return;
    const res = await fetch(`/api/profile/${(await me.json()).id}`);
    if (!res.ok) return;
    const { user: u, friends, views, posts, perks } = await res.json();
    myStats.replaceChildren(stat(posts.length, 'Posts'), stat(friends, 'Friends'));
    myCover.replaceChildren(coverBox(u), coverBtn, coverInput);
    myExtra.replaceChildren(postTabs(posts));
    myLinks.replaceChildren(details(u));
    window.showCollection?.(u.id, myLinks);
    window.Premium.decorate(page, $('#profDisplayName'), perks, page.querySelector('#profAvatar'));

  }
  coverInput.onchange = async () => {
    const file = coverInput.files[0];
    coverInput.value = '';
    if (!file) return;
    coverBtn.disabled = true; coverBtn.textContent = 'Uploading…';
    try {
      const fd = new FormData();
      // GIFs and videos go as they are, so they keep moving; photos are shrunk first
      if (/^video\/|^image\/gif$/.test(file.type)) fd.append('image', file, file.name);
      else {
        const img = await createImageBitmap(file), k = Math.min(1, 1280 / img.width);
        const cv = el('canvas'); cv.width = img.width * k; cv.height = img.height * k;
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        fd.append('image', await new Promise(done => cv.toBlob(done, 'image/jpeg', 0.85)), 'cover.jpg');
      }
      const res = await fetch('/api/me/cover', { method: 'POST', body: fd });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
      await loadMine();
      coverLabel();
    } catch (e) { coverBtn.textContent = e.message || 'Upload failed. Tap to retry'; }
    coverBtn.disabled = false;
  };
  document.querySelectorAll('[data-view="profile"]').forEach(b => b.addEventListener('click', loadMine));
  document.addEventListener('profile:saved', loadMine);
  loadMine();

  async function profile(id) {
    const res = await fetch(`/api/profile/${id}`);
    if (!res.ok) return;
    const { user: u, friend, friends, views, posts, perks } = await res.json();

    const top = el('div', 'ig-top'), back = el('button', 'ig-back');
    back.type = 'button'; back.setAttribute('aria-label', 'Back');
    back.append(icon('fa-arrow-left'));
    back.onclick = () => modal.classList.add('hidden');
    top.append(back, el('strong', '', u.username), gem());

    const stats = el('div', 'profile-stats');
    stats.append(stat(posts.length, 'Posts'), stat(friends, 'Friends'));
    const head = el('div', 'ig-head');
    head.append(ring(avatar(u)));

    // same order as the own profile: stats, name, username, bio, interests, joined, links
    const bio = el('div', 'ig-bio');
    bio.append(el('h3', '', u.display_name), el('p', 'ig-user', '@' + u.username), el('p', 'ig-about', u.bio || 'No bio yet.'));
    const likes = (u.interests || '').split(',').map(t => t.trim()).filter(Boolean).join(' • ');
    if (likes) bio.append(el('p', 'interests', likes));
    if (u.created_at) bio.append(el('p', 'ig-joined', 'Joined ' + new Date(u.created_at * 1000).toLocaleDateString()));
    bio.append(stats, details(u));
    window.showCollection?.(id, bio);

    const nodes = [top, coverBox(u), head, bio,
      postTabs(posts)];
    open(...nodes);
    card.classList.add('ig-card');
    card.querySelector('.modal-close').remove();
    card.scrollTop = 0;
    window.Premium.decorate(card, bio.querySelector('h3'), perks, head.querySelector('.avatar'));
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
  const action = (cls, label, run) => withIcon(Object.assign(el('button'), { type: 'button', onclick: run }), cls, label);
  const myLinks = el('div', 'my-links'), actions = el('div', 'ig-actions');
  actions.append(
    action('fa-pen', 'Edit profile', () => $('#editProfileBtn').click()),
    action('fa-eye', 'View profile', async () => {
      const res = await fetch('/api/moments/me');
      if (res.ok) profile((await res.json()).id);
    }));
  myExtra.before(myLinks, actions);
  // the app's socket is private, so refresh while the feed is open
  setInterval(() => { if (tray.offsetParent) load(); }, 30000);
  load();
})();

// Group chat: a list above the friends in Chats; an open group checks for new messages every 2.5s.
(() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const btn = (cls, text, run) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = run; return b; };
  const api = async (url, body) => {
    const res = await fetch(url, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  };
  const anchor = document.getElementById('addFriendForm');
  const panel = el('div', 'grp-panel');
  anchor.before(panel);
  let friends = [], timer, screen;
  const close = () => { clearTimeout(timer); screen?.remove(); screen = null; load(); };
  const open = title => {
    clearTimeout(timer); screen?.remove();
    screen = el('div', 'grp-full');
    const top = el('div', 'grp-top');
    top.append(btn('', '←', close), el('strong', '', title));
    screen.append(top);
    document.body.append(screen);
    return top;
  };
  const picker = list => {
    const box = el('div', 'grp-list');
    list.forEach(f => {
      const row = el('label'), check = el('input');
      check.type = 'checkbox'; check.value = f.id;
      row.append(check, ` ${f.name}`);
      box.append(row);
    });
    if (!list.length) box.append(el('p', '', 'Add friends first, then add them here.'));
    return box;
  };
  const picked = box => [...box.querySelectorAll('input:checked')].map(c => +c.value);

  function create() {
    open('New group');
    const name = el('input'); name.placeholder = 'Group name'; name.maxLength = 40;
    const list = picker(friends);
    screen.append(name, list, btn('grp-main', 'Create group', async () => {
      try {
        const { id } = await api('/api/groups', { name: name.value, members: picked(list) });
        chat({ id, name: name.value.trim() });
      } catch (e) { alert(e.message); }
    }));
  }

  const face = g => {
    const a = el('span', 'grp-pp', g.avatar_url ? '' : g.name[0].toUpperCase());
    if (g.avatar_url) { const i = el('img'); i.src = g.avatar_url; i.alt = ''; a.append(i); }
    return a;
  };
  const changePhoto = g => {
    const pick = el('input'); pick.type = 'file'; pick.accept = 'image/*';
    pick.onchange = async () => {
      const fd = new FormData(); fd.append('photo', pick.files[0], 'photo');
      try {
        const res = await fetch('/api/photo', { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        await api(`/api/groups/${g.id}/photo`, { url: data.url });
        chat({ ...g, avatar_url: data.url });
      } catch (e) { alert(e.message); }
    };
    pick.click();
  };

  function chat(g) {
    const top = open(g.name), log = el('div', 'grp-log'), form = el('form'), input = el('input');
    const me = screen;
    const pp = btn('grp-pp-btn', '', () => changePhoto(g));
    pp.setAttribute('aria-label', 'Change group photo');
    pp.append(face(g));
    top.children[0].after(pp);
    top.append(btn('', 'Add', () => {
      open(`Add to ${g.name}`);
      const list = picker(friends);
      screen.append(list, btn('grp-main', 'Add to group', async () => {
        try { await api(`/api/groups/${g.id}/members`, { members: picked(list) }); chat(g); } catch (e) { alert(e.message); }
      }));
    }), btn('', 'Leave', async () => {
      if (!confirm(`Leave ${g.name}?`)) return;
      try { await api(`/api/groups/${g.id}/leave`, {}); close(); } catch (e) { alert(e.message); }
    }));
    input.placeholder = 'Message'; input.maxLength = 1000; input.autocomplete = 'off';
    // photo and voice go through the same uploads as private chats
    const send = async (kind, blob) => {
      const fd = new FormData(); fd.append(kind, blob, kind);
      try {
        const res = await fetch(`/api/${kind}`, { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        await api(`/api/groups/${g.id}/messages`, { text: `::${kind}::${data.url}` });
        pull();
      } catch (e) { alert(e.message); }
    };
    const file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    file.onchange = () => { if (file.files[0]) send('photo', file.files[0]); file.value = ''; };
    let rec = null, asking = false;
    const mic = btn('', '🎤', async () => {
      if (rec) return rec.stop();
      if (asking) return;
      asking = true;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const stop = () => stream.getTracks().forEach(t => t.stop());
        if (screen !== me) return stop();
        const r = rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000 }), chunks = [];
        const limit = setTimeout(() => r.state === 'recording' && r.stop(), 60000);
        // leaving the group drops the recording and frees the microphone
        const watch = setInterval(() => { if (screen !== me && r.state === 'recording') r.stop(); }, 500);
        r.ondataavailable = e => chunks.push(e.data);
        r.onstop = () => {
          clearTimeout(limit); clearInterval(watch); stop(); rec = null; mic.textContent = '🎤';
          if (screen === me) send('voice', new Blob(chunks, { type: r.mimeType }));
        };
        r.start(); mic.textContent = '⏹';
      } catch { alert('Microphone is not available'); }
      finally { asking = false; }
    });
    form.append(btn('', '📷', () => file.click()), mic, file, input, el('button', '', 'Send'));
    screen.append(log, form);
    let last = 0, busy = false;
    const pull = async () => {
      if (busy || screen !== me) return;
      busy = true; clearTimeout(timer);
      try {
        const { messages } = await api(`/api/groups/${g.id}/messages?after=${last}`);
        for (const m of messages) {
          last = m.id;
          const row = el('div', m.mine ? 'grp-msg mine' : 'grp-msg'), body = el('div');
          if (!m.mine) {
            const a = el('div', 'avatar small', m.avatar_url ? '' : m.name[0].toUpperCase());
            a.style.background = m.avatar_color;
            if (m.avatar_url) { const i = el('img'); i.src = m.avatar_url; a.append(i); }
            row.append(a);
            const who = el('small', '', m.name);
            who.dataset.who = m.user_id;
            body.append(who);
          }
          const media = /^::(photo|voice)::(\/uploads\/\w+\.\w+)$/.exec(m.text);
          if (media) {
            const node = el(media[1] === 'photo' ? 'img' : 'audio', 'grp-media');
            if (media[1] === 'photo') { node.onload = () => { log.scrollTop = log.scrollHeight; }; node.onclick = () => window.open(media[2], '_blank'); }
            else { node.controls = true; node.preload = 'metadata'; }
            node.src = media[2];
            body.append(node);
          } else body.append(el('p', '', m.text));
          row.append(body);
          log.append(row);
        }
        if (messages.length) log.scrollTop = log.scrollHeight;
      } catch {}
      busy = false;
      if (screen === me) timer = setTimeout(pull, 2500);
    };
    form.onsubmit = async e => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      try { await api(`/api/groups/${g.id}/messages`, { text }); pull(); }
      catch (err) { input.value = text; alert(err.message); }
    };
    pull();
  }

  async function load() {
    try {
      const data = await api('/api/groups');
      friends = data.friends;
      panel.replaceChildren(btn('grp-new', '+ New group', create), ...data.groups.map(g => {
        const row = btn('grp-row', '', () => chat(g));
        row.append(face(g), el('span', '', `${g.name} · ${g.size} members`));
        return row;
      }));
    } catch {}
  }
  document.querySelectorAll('[data-view="friends"]').forEach(b => b.addEventListener('click', load));
})();
