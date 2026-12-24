// Premium profile: theme, avatar frame, name style, status bubble and badges. All art is original.
window.Premium = (() => {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const shape = {
    verified: ['#4aa8ff', '<path fill="#fff" d="M7 12.5l3.2 3.2L17 9l-1.7-1.7-5.1 5.1-1.5-1.5z"/>'],
    crown: ['#f5b301', '<path fill="#fff" d="M6 16l-1-8 4 3 3-5 3 5 4-3-1 8z"/>'],
    flame: ['#ff5a36', '<path fill="#fff" d="M12 5c1 4 5 5 5 9a5 5 0 01-10 0c0-2 1-3 2-4 0 2 1 2 2 2-1-3 0-5 1-7z"/>'],
    star: ['#9b6bff', '<path fill="#fff" d="M12 5l2 4.6 5 .5-3.8 3.3 1.1 4.9-4.3-2.6-4.3 2.6 1.1-4.9L5 10.1l5-.5z"/>'],
    heart: ['#ff4f8b', '<path fill="#fff" d="M12 18s-7-4.200-7-8.500C5 6 10 5 12 8c2-3 7-2 7 1.5 0 4.300-7 8.500-7 8.500z"/>']
  };
  const seal = 'M12 1l2.600 2.200 3.400-.3 1 3.200 3 1.800-1.300 3.100 1.300 3.100-3 1.800-1 3.200-3.400-.3L12 23l-2.600-2.200-3.400.3-1-3.200-3-1.800L3.300 13 2 9.900l3-1.800 1-3.200 3.400.3z';
  // imported Telegram emoji are drawn at icon size, whatever their original size
  const custom = url => {
    const s = make('span', 'p-badge');
    s.title = 'Verified owner';
    if (url.endsWith('.json')) {
      // lottie loads deferred, so wait for it if needed
      const play = () => window.lottie?.loadAnimation({ container: s, renderer: 'svg', loop: true, autoplay: true, path: url });
      if (window.lottie) play(); else window.addEventListener('load', play, { once: true });
    } else {
      const m = make(url.endsWith('.webm') ? 'video' : 'img');
      if (url.endsWith('.webm')) Object.assign(m, { autoplay: true, loop: true, muted: true, playsInline: true });
      else m.alt = 'Verified owner';
      m.src = url;
      s.append(m);
    }
    return s;
  };
  const badge = (name) => {
    if (name?.startsWith('/uploads/')) return custom(name);
    const [color, inner] = shape[name] || shape.verified;
    const s = make('span', 'p-badge');
    s.title = name === 'verified' ? 'Verified owner' : 'Owner ' + name;
    s.innerHTML = `<svg viewBox="0 0 24 24" aria-label="${s.title}"><path fill="${color}" d="${seal}"/>${inner}</svg>`;
    return s;
  };

  function tag(nameEl, p) {
    if (!nameEl) return;
    nameEl.querySelectorAll('.p-badge').forEach(e => e.remove());
    nameEl.classList.remove('p-font-script', 'p-font-gothic', 'p-font-mono');
    if (!p?.premium) return;
    if (p.font !== 'default') nameEl.classList.add('p-font-' + p.font);
    if (p.owner) nameEl.append(badge(p.badge));
  }

  function clear(root) {
    root.classList.remove('p-card');
    root.querySelectorAll('.p-chips, .p-status').forEach(e => e.remove());
  }

  function decorate(root, nameEl, p, avatarEl) {
    clear(root);
    root.querySelectorAll('.gem').forEach(e => e.remove());
    tag(nameEl, p);
    avatarEl?.classList.remove('p-frame', 'p-blade', 'p-neon', 'p-sakura');
    if (!p?.premium) return;
    root.classList.add('p-card');
    root.style.setProperty('--p1', p.theme1);
    root.style.setProperty('--p2', p.theme2);
    if (p.frame !== 'none') avatarEl?.classList.add('p-frame', 'p-' + p.frame);
    const chips = make('div', 'p-chips');
    chips.append(make('span', '', p.owner ? '👑 Owner' : '✦ Founder'), make('span', '', '💎 Premium'));
    nameEl?.after(chips);
    if (p.status) nameEl?.before(make('div', 'p-status', p.status));
  }

  // ----- edit profile section -----
  const form = document.getElementById('editForm');
  const box = make('fieldset', 'p-edit');
  box.hidden = true;
  const select = (id, label, values) => `<label>${label}<select id="${id}">${values.map(v => `<option value="${v}">${v}</option>`).join('')}</select></label>`;
  box.innerHTML = `<legend>💎 Premium profile</legend>
    <input id="pStatus" maxlength="40" placeholder="Status bubble">
    <div class="p-row"><label>Theme top<input type="color" id="pTheme1"></label><label>Theme bottom<input type="color" id="pTheme2"></label></div>
    ${select('pFrame', 'Avatar frame', ['none', 'blade', 'neon', 'sakura'])}
    ${select('pFont', 'Name style', ['default', 'script', 'gothic', 'mono'])}
    <div class="p-owner"><label>Owner badge pack</label><div class="p-pack"></div>
      <input id="pLink" placeholder="t.me/addemoji/PackName"><button type="button" id="pImport">Import Telegram pack</button>
      <small id="pMsg"></small></div>`;
  form.querySelector('[type="submit"], .btn-primary').before(box);
  const q = s => box.querySelector(s);
  let chosen = 'verified';
  const addChoice = name => {
    const b = make('button'); b.type = 'button'; b.dataset.badge = name; b.append(badge(name));
    b.onclick = () => mark(name);
    q('.p-pack').append(b);
  };
  const showChoices = imported => {
    q('.p-pack').replaceChildren();
    [...Object.keys(shape), ...imported.map(x => x.url)].forEach(addChoice);
    mark(chosen);
  };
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
      q('#pMsg').textContent = `${data.added} added. Tap one, then Save changes.`;
    } catch (e) { q('#pMsg').textContent = e.message; }
    q('#pImport').disabled = false;
  };
  q('#pLink').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); q('#pImport').click(); } });
  function mark(name) {
    chosen = name;
    box.querySelectorAll('[data-badge]').forEach(b => b.classList.toggle('selected', b.dataset.badge === name));
  }

  document.getElementById('editProfileBtn').addEventListener('click', async () => {
    box.hidden = true;
    const p = (await (await fetch('/api/me')).json()).user?.perks;
    if (!p?.premium) return;
    q('#pStatus').value = p.status;
    q('#pTheme1').value = p.theme1;
    q('#pTheme2').value = p.theme2;
    q('#pFrame').value = p.frame;
    q('#pFont').value = p.font;
    q('.p-owner').hidden = !p.owner;
    chosen = p.badge || 'verified';
    if (p.owner) showChoices((await (await fetch('/api/me/badges')).json()).badges);
    box.hidden = false;
  });

  form.addEventListener('submit', async () => {
    if (box.hidden) return;
    const res = await fetch('/api/me/premium', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: q('#pStatus').value, theme1: q('#pTheme1').value, theme2: q('#pTheme2').value,
        frame: q('#pFrame').value, font: q('#pFont').value, badge: chosen })
    });
    if (res.ok) document.dispatchEvent(new Event('profile:saved'));
  });

  return { tag, decorate, clear };
})();
