// Premium profile: theme, avatar frame, name style, status bubble and badges. All art is original.
window.Premium = (() => {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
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
  function tag(nameEl, p) {
    if (!nameEl) return;
    nameEl.querySelectorAll('.p-badge').forEach(e => e.remove());
    nameEl.classList.remove('p-font-script', 'p-font-gothic', 'p-font-mono');
    if (!p?.premium) return;
    if (p.font !== 'default') nameEl.classList.add('p-font-' + p.font);
    if (p.owner && p.badge) nameEl.append(custom(p.badge));
  }

  function clear(root) {
    root.classList.remove('p-card');
    root.querySelectorAll('.p-chips, .p-status').forEach(e => e.remove());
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
    const chips = make('div', 'p-chips');
    chips.append(make('span', '', p.owner ? 'Owner' : 'Founder'), make('span', '', 'Premium'));
    nameEl?.after(chips);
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
    <div class="p-owner"><label>Telegram premium emoji</label><div class="p-pack"></div>
      <input id="pLink" placeholder="t.me/addemoji/PackName"><button type="button" id="pImport"><i class="fab fa-telegram"></i> Import premium emoji from Telegram</button>
      <small id="pMsg"></small></div>`;
  form.querySelector('[type="submit"], .btn-primary').before(box);
  const q = s => box.querySelector(s);
  let chosen = '';
  const addChoice = name => {
    const b = make('button'); b.type = 'button'; b.dataset.badge = name; b.append(custom(name));
    b.onclick = () => mark(name);
    q('.p-pack').append(b);
  };
  const showChoices = imported => {
    q('.p-pack').replaceChildren();
    imported.map(x => x.url).forEach(addChoice);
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
    q('#pFrame').value = p.frame === 'none' ? 'none' : 'white';
    q('#pFont').value = p.font;
    q('.p-owner').hidden = !p.owner;
    chosen = p.badge;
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
