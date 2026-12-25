// Video profile pictures: wherever an avatar <img> points at a video, show a muted looping video.
(() => {
  const seen = new IntersectionObserver(list => list.forEach(({ target: v, isIntersecting }) => {
    if (isIntersecting) {
      if (!v.getAttribute('src')) v.src = v.dataset.src;
      v.play().catch(() => {});
    } else if (v.getAttribute('src')) { v.pause(); v.removeAttribute('src'); v.load(); }
  }));
  const swap = img => {
    const src = img.getAttribute('src') || '';
    if (!/^\/uploads\/avatar_[\w-]+\.(mp4|webm)$/.test(src)) return;
    const v = document.createElement('video');
    Object.assign(v, { loop: true, muted: true, playsInline: true, className: `${img.className} av-video` });
    v.dataset.src = src;
    img.replaceWith(v);
    seen.observe(v);
  };
  const scan = n => { if (n.matches?.('img')) swap(n); else n.querySelectorAll?.('img').forEach(swap); };
  new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(scan)))
    .observe(document.body, { childList: true, subtree: true });
  scan(document.body);
})();

// Premium profile: theme, avatar frame, name style, status bubble and badges. All art is original.
window.Premium = (() => {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  // Imported emoji are only loaded while on screen: a whole pack at once crashes phones.
  const mount = s => {
    const { url, still } = s.dataset;
    if (url.endsWith('.json')) {
      if (!window.lottie) return window.addEventListener('load', () => s.isConnected && !s.firstChild && window.lottie && mount(s), { once: true });
      s.anim?.destroy();
      const a = s.anim = window.lottie.loadAnimation({ container: s, renderer: 'svg', loop: !still, autoplay: !still, path: url });
      // picker icons are frozen on a middle frame
      if (still) a.addEventListener('DOMLoaded', () => a.goToAndStop(Math.floor(a.totalFrames / 2), true));
    } else {
      const video = url.endsWith('.webm');
      const m = make(video ? 'video' : 'img');
      if (video) Object.assign(m, { autoplay: !still, loop: true, muted: true, playsInline: true, preload: 'auto' });
      else m.alt = 'Verified owner';
      m.src = video && still ? url + '#t=0.1' : url;
      s.replaceChildren(m);
    }
  };
  const unmount = s => {
    s.anim?.destroy();
    s.anim = null;
    const v = s.querySelector('video');
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    s.replaceChildren();
  };
  const seen = new IntersectionObserver(list => list.forEach(({ target, isIntersecting }) => {
    if (!isIntersecting) unmount(target);
    else if (!target.firstChild) mount(target);
  }));
  const custom = (url, still) => {
    const s = make('span', 'p-badge');
    s.title = 'Verified owner';
    if (url === 'verified') {
      s.append(make('i', 'fas fa-circle-check p-verified'));
      return s;
    }
    s.dataset.url = url;
    if (still) s.dataset.still = '1';
    seen.observe(s);
    return s;
  };
  window.emojiIcon = custom;
  // long lists are drawn 40 at a time, so any number of imports stays light
  window.pagedList = (box, items, draw) => {
    let shown = 0;
    const more = make('button', '', 'More ▾'); more.type = 'button';
    const next = () => {
      more.remove();
      box.append(...items.slice(shown, shown += 40).map(draw));
      if (shown < items.length) box.append(more);
    };
    more.onclick = () => { next(); box.dispatchEvent(new Event('paged', { bubbles: true })); };
    box.replaceChildren();
    next();
  };
  function tag(nameEl, p) {
    if (!nameEl) return;
    nameEl.querySelectorAll('.p-badges').forEach(e => e.remove());
    nameEl.classList.remove('p-font-script', 'p-font-gothic', 'p-font-mono');
    if (!p?.premium) return;
    if (p.font !== 'default') nameEl.classList.add('p-font-' + p.font);
    if (p.owner && p.badges?.length) {
      const row = make('span', 'p-badges');
      row.append(...p.badges.map(u => custom(u)));
      nameEl.append(row);
    }
  }

  function clear(root) {
    root.classList.remove('p-card');
    root.querySelectorAll('.p-chips, .p-status, .p-rowbadges').forEach(e => e.remove());
  }

  function decorate(root, nameEl, p, avatarEl) {
    clear(root);
    root.querySelectorAll('.gem').forEach(e => e.remove());
    tag(nameEl, p);
    avatarEl?.classList.remove('p-frame', 'p-noframe');
    if (!p?.premium) return;
    root.classList.add('p-card');
    root.style.setProperty('--p1', p.theme1);
    root.style.setProperty('--p2', p.theme2);
    if (p.frame !== 'none') avatarEl?.classList.add('p-frame');
    else avatarEl?.classList.add('p-noframe');
    if (p.owner && p.row?.length) {
      const row = make('div', 'p-badges p-rowbadges');
      row.append(...p.row.map(u => custom(u)));
      // the username sits right under the name; badges go under that, not between them
      const afterName = nameEl?.nextElementSibling;
      const anchor = (afterName?.id === 'profUsername' || afterName?.classList.contains('ig-user')) ? afterName : nameEl;
      anchor?.after(row);
    }
    // thought bubble sits beside the avatar
    if (p.status) (avatarEl?.closest('.ig-ring') || avatarEl)?.after(make('div', 'p-status', p.status));
  }

  // ----- edit profile section -----
  const form = document.getElementById('editForm');
  const box = make('fieldset', 'p-edit');
  box.hidden = true;
  const select = (id, label, values) => `<label>${label}<select id="${id}">${values.map(v => `<option value="${v}">${v}</option>`).join('')}</select></label>`;
  box.innerHTML = `<legend>Premium profile</legend>
    <input id="pStatus" maxlength="40" placeholder="Status bubble">
    <div class="p-row"><label>Theme top<input type="color" id="pTheme1"></label><label>Theme bottom<input type="color" id="pTheme2"></label></div>
    ${select('pFrame', 'Profile border', ['white', 'none'])}
    ${select('pFont', 'Name style', ['default', 'script', 'gothic', 'mono'])}
    <div class="p-owner"><label>Name badge (only 1)</label><div class="p-pack" data-slot="badges"></div>
      <label>Badges under name (max 9, 3 per row)</label><div class="p-pack" data-slot="row"></div>
      <input id="pLink" placeholder="t.me/addemoji/PackName"><button type="button" id="pImport"><i class="fab fa-telegram"></i> Import premium emoji from Telegram</button>
      <label>Custom icon<input type="file" id="pIcon" accept="image/png,image/jpeg,image/gif,image/webp"></label>
      <small id="pMsg"></small></div>`;
  form.querySelector('[type="submit"], .btn-primary').before(box);
  const q = s => box.querySelector(s);
  const chosen = { badges: [], row: [] };
  const MAX = { badges: 1, row: 9 };
  const mark = () => box.querySelectorAll('.p-pack').forEach(pack => pack.querySelectorAll('[data-badge]')
    .forEach(b => b.classList.toggle('selected', chosen[pack.dataset.slot].includes(b.dataset.badge))));
  const toggle = (slot, name) => {
    if (chosen[slot].includes(name)) chosen[slot] = chosen[slot].filter(x => x !== name);
    else if (MAX[slot] === 1) chosen[slot] = [name]; // tapping another one swaps it
    else if (chosen[slot].length < MAX[slot]) chosen[slot] = [...chosen[slot], name];
    mark();
  };
  const showChoices = imported => {
    box.querySelectorAll('.p-pack').forEach(pack => {
      window.pagedList(pack, ['verified', ...imported.map(x => x.url)], name => {
        const b = make('button'); b.type = 'button'; b.dataset.badge = name; b.append(custom(name, true));
        b.onclick = () => toggle(pack.dataset.slot, name);
        return b;
      });
    });
    mark();
  };
  box.addEventListener('paged', () => mark());
  showChoices([]);
  q('#pImport').onclick = async () => {
    q('#pImport').disabled = true;
    q('#pMsg').textContent = 'Importing…';
    try {
      const res = await fetch('/api/me/badges/telegram', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: q('#pLink').value })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      showChoices(data.badges);
      document.dispatchEvent(new Event('emoji:imported'));
      q('#pMsg').textContent = `${data.added} added. Tap to choose, then Save changes.`;
    } catch (e) { q('#pMsg').textContent = e.message; }
    q('#pImport').disabled = false;
  };
  q('#pLink').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); q('#pImport').click(); } });
  q('#pIcon').onchange = async () => {
    const file = q('#pIcon').files[0];
    if (!file) return;
    q('#pMsg').textContent = 'Uploading…';
    try {
      const res = await fetch('/api/me/badges/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      showChoices(data.badges);
      q('#pMsg').textContent = 'Added. Tap it above, then Save changes.';
    } catch (e) { q('#pMsg').textContent = e.message; }
    q('#pIcon').value = '';
  };

  document.getElementById('editProfileBtn').addEventListener('click', async () => {
    box.hidden = true;
    const p = (await (await fetch('/api/me')).json()).user?.perks;
    if (!p?.premium) return;
    q('#pStatus').value = p.status;
    q('#pTheme1').value = p.theme1;
    q('#pTheme2').value = p.theme2;
    q('#pFrame').value = p.frame === 'none' ? 'none' : 'white';
    q('#pFont').value = p.font;
    q('.p-owner').hidden = !p.owner;
    chosen.badges = p.badges || [];
    chosen.row = p.row || [];
    if (p.owner) showChoices((await (await fetch('/api/me/badges')).json()).badges);
    box.hidden = false;
  });

  form.addEventListener('submit', async () => {
    if (box.hidden) return;
    const res = await fetch('/api/me/premium', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: q('#pStatus').value, theme1: q('#pTheme1').value, theme2: q('#pTheme2').value,
        frame: q('#pFrame').value, font: q('#pFont').value, badges: chosen.badges, row: chosen.row })
    });
    if (res.ok) document.dispatchEvent(new Event('profile:saved'));
  });

  // Tapping any badge — the single tick beside a name, or an icon in the
  // 3x3 collection row — shows a rich, gold "Owner Badge" toast instead of
  // whatever the badge happens to sit inside (a chat, a profile link, etc).
  let badgeToastTimer = null;
  function badgeToast() {
    let t = document.querySelector('.owner-badge-toast');
    if (!t) {
      t = make('div', 'owner-badge-toast');
      t.innerHTML = `<i class="fas fa-crown"></i><div><strong>Owner Badge</strong><span>Verified · Premium member</span></div><i class="fas fa-gem"></i>`;
      document.body.append(t);
    }
    t.classList.remove('show'); void t.offsetWidth; // restart the animation on repeat taps
    t.classList.add('show');
    clearTimeout(badgeToastTimer);
    badgeToastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }
  document.addEventListener('click', e => {
    if (!e.target.closest('.p-badge')) return;
    e.preventDefault();
    e.stopPropagation();
    badgeToast();
  }, true);

  return { tag, decorate, clear };
})();

// Video profile pictures: still on the chosen frame in lists, moving on profiles and the chat header.
(() => {
  const VIDEO = /\.(mp4|webm)(#t=[\d.]+)?$/;
  const LIVE = '#dmAvatar, #profAvatar, #mobileAvatar, #sideAvatar, .ig-head';
  const AVATAR = '.avatar, .avatar-big, .avatar-wrap, .msg-avatar, .profile-big-avatar, .ig-head';

  // only on-screen videos are loaded, so long lists don't crash the phone
  const seen = new IntersectionObserver(list => list.forEach(({ target: v, isIntersecting }) => {
    if (isIntersecting) {
      if (v.src) return;
      const live = true; // only on-screen videos are loaded
      v.autoplay = v.loop = live;
      v.src = live ? v.dataset.src.split('#')[0] : v.dataset.src;
      if (live) v.play().catch(() => {});
    } else if (v.src) {
      v.pause(); v.removeAttribute('src'); v.load();
    }
  }));

  const swap = img => {
    const src = img.getAttribute('src') || '';
    if (!VIDEO.test(src) || !(/^\/uploads\/avatar_/.test(src) || img.closest(AVATAR) || img.parentElement?.id === 'mobileAvatar')) return;
    const v = document.createElement('video');
    Object.assign(v, { muted: true, playsInline: true, preload: 'auto', className: 'av-video' });
    v.dataset.src = src.includes('#') ? src : src + '#t=0.1';
    img.replaceWith(v);
    seen.observe(v);
  };
  const scan = node => {
    if (node.nodeName === 'IMG') swap(node);
    else node.querySelectorAll?.('img').forEach(swap);
  };
  new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(scan)))
    .observe(document.body, { childList: true, subtree: true });
  scan(document.body);

  // tap a profile picture on a profile to see all of it, uncropped
  document.addEventListener('click', e => {
    const box = e.target.closest('#profAvatar, .ig-head .avatar');
    const media = box?.querySelector('img, video');
    if (!media) return;
    e.stopPropagation();
    const view = document.createElement('div');
    view.className = 'av-full';
    const full = media.cloneNode();
    full.removeAttribute('class');
    if (full.nodeName === 'VIDEO') {
      Object.assign(full, { src: media.dataset.src.split('#')[0], autoplay: true, loop: true, controls: true, muted: false, playsInline: true });
    }
    view.append(full);
    view.onclick = ev => { if (ev.target === view) view.remove(); };
    document.body.append(view);
  }, true);

  // pick which frame of a new video is the still picture
  const input = document.getElementById('avatarFileInput');
  const slider = Object.assign(document.createElement('input'), { type: 'range', id: 'avFrame', min: 0, step: 0.05, value: 0 });
  const label = Object.assign(document.createElement('label'), { className: 'av-frame', hidden: true });
  label.append('Slide to choose your picture frame', slider);
  input.closest('.avatar-upload-row').after(label);
  input.addEventListener('change', () => {
    const file = input.files[0];
    label.hidden = !file?.type.startsWith('video/');
    slider.value = 0;
    if (label.hidden) return;
    const probe = Object.assign(document.createElement('video'), { preload: 'metadata', src: URL.createObjectURL(file) });
    probe.onerror = () => cannot();
    probe.onloadedmetadata = () => {
      if (!probe.videoWidth) return cannot(); slider.max = Number.isFinite(probe.duration) ? probe.duration : 10; URL.revokeObjectURL(probe.src); };
  });
  // say so now, instead of saving a video that will only show as a blank circle
  const cannot = () => {
    input.value = '';
    label.hidden = true;
    document.getElementById('editAvatarPreview').textContent = '?';
    alert('This video cannot play in the browser. Please choose an MP4 (H.264) or WEBM video.');
  };
  // a missing or broken file shows a person icon, never an empty circle
  document.addEventListener('error', e => {
    const m = e.target;
    if (!['IMG', 'VIDEO'].includes(m.nodeName) || !m.getAttribute('src') || !m.closest(AVATAR)) return;
    if (m.closest('.ig-head, .avatar, .msg-avatar, .profile-big-avatar, .avatar-big')) {
      seen.unobserve(m);
      m.replaceWith(Object.assign(document.createElement('i'), { className: 'fas fa-user' }));
    }
  }, true);
  slider.addEventListener('input', () => {
    const v = document.querySelector('#editAvatarPreview video');
    if (v) { v.pause(); v.currentTime = +slider.value; }
  });
  document.getElementById('editForm').addEventListener('reset', () => { label.hidden = true; });
  document.addEventListener('profile:saved', () => { label.hidden = true; });
})();

// Game collection. Icons are generic by genre; people can add their own picture.
(() => {
  const POPULAR = { 'Free Fire': 'fire', 'PUBG Mobile': 'crosshairs', 'Minecraft': 'hammer', 'Roblox': 'cubes', 'Mobile Legends': 'shield-halved',
    'Call of Duty Mobile': 'person-rifle', 'Valorant': 'bullseye', 'GTA V': 'car', 'Fortnite': 'parachute-box', 'Clash of Clans': 'chess-rook',
    'eFootball': 'futbol', 'EA FC': 'futbol', 'Genshin Impact': 'wand-sparkles', 'League of Legends': 'khanda', 'Counter-Strike 2': 'crosshairs', 'Among Us': 'user-secret' };
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const icon = (g, still) => {
    if (g.img?.startsWith('data:')) return el('img', { src: g.img, alt: g.n, title: g.n, className: 'gc-icon' });
    if (g.img) { const s = window.emojiIcon(g.img, still); s.classList.add('gc-icon'); s.title = g.n; return s; }
    return el('i', { title: g.n, className: `gc-icon fas fa-${POPULAR[g.n] || 'gamepad'}` });
  };
  const load = async id => (await (await fetch(`/api/collection/${id}`)).json()).games || [];

  window.showCollection = async (id, box) => {
    const games = await load(id).catch(() => []);
    box.querySelectorAll('.gc').forEach(e => e.remove());
    if (!games.length) return;
    const wrap = el('details', { className: 'gc' }), head = el('summary'), icons = el('span');
    icons.append(...games.slice(0, 3).map(g => icon(g)));
    if (games.length > 3) icons.append(el('b', { textContent: `+${games.length - 3}` }));
    head.append(el('span', { textContent: 'Game Collection' }), icons);
    wrap.append(head, ...games.map(g => { const row = el('p'); row.append(icon(g), el('span', { textContent: g.n })); return row; }));
    box.append(wrap);
  };

  let games = [], changed = false;
  const form = document.getElementById('editForm');
  const box = el('fieldset', { className: 'p-edit' });
  const list = el('div'), name = el('input', { placeholder: 'Pick or type a game', maxLength: 30 });
  const options = el('datalist', { id: 'gcPopular' });
  options.append(...Object.keys(POPULAR).map(value => el('option', { value })));
  name.setAttribute('list', 'gcPopular');
  const picker = el('div', { className: 'p-pack' });
  let picked = '';
  const mark = () => picker.querySelectorAll('[data-url]').forEach(b => b.classList.toggle('selected', b.dataset.url === picked));
  picker.addEventListener('paged', mark);
  const drawPicker = urls => window.pagedList(picker, urls, url => {
    const b = el('button', { type: 'button' });
    b.dataset.url = url;
    b.append(window.emojiIcon(url, true));
    b.onclick = () => { picked = picked === url ? '' : url; mark(); };
    return b;
  });
  const loadPicker = async () => drawPicker((await (await fetch('/api/emoji')).json()).urls || []);
  document.addEventListener('emoji:imported', () => loadPicker());
  const add = el('button', { type: 'button', textContent: 'Add game', className: 'p-editbtn' });
  box.append(el('legend', { textContent: 'Game Collection' }), list, name, options, el('label', { textContent: 'Icon from imported emoji (optional)' }), picker, add);
  form.querySelector('[type="submit"]').before(box);

  const draw = () => list.replaceChildren(...games.map((g, i) => {
    const b = el('button', { type: 'button', className: 'gc-chip' });
    b.append(icon(g, true), ` ${g.n} ✕`);
    b.onclick = () => { games.splice(i, 1); changed = true; draw(); };
    return b;
  }));
  const addGame = () => {
    const n = name.value.trim();
    if (!n || games.length >= 12) return;
    games.push({ n, img: picked }); changed = true; name.value = ''; picked = ''; mark(); draw();
  };
  add.onclick = addGame;
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addGame(); } });
  document.getElementById('editProfileBtn').addEventListener('click', async () => {
    changed = false; box.disabled = true; picked = '';
    loadPicker().catch(() => {});
    try {
      games = await load((await (await fetch('/api/me')).json()).user.id);
      box.disabled = false;
    } catch { games = []; }
    draw();
  });
  form.addEventListener('submit', async () => {
    if (!changed) return;
    changed = false;
    const res = await fetch('/api/me/games', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ games }) });
    if (res.ok) document.dispatchEvent(new Event('profile:saved'));
    else alert('Could not save your games');
  });
})();
