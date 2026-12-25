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
      nameEl?.after(row);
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
      <label>Row under name (max 8)</label><div class="p-pack" data-slot="row"></div>
      <input id="pLink" placeholder="t.me/addemoji/PackName"><button type="button" id="pImport"><i class="fab fa-telegram"></i> Import premium emoji from Telegram</button>
      <label>Custom icon<input type="file" id="pIcon" accept="image/png,image/jpeg,image/gif,image/webp"></label>
      <small id="pMsg"></small></div>`;
  form.querySelector('[type="submit"], .btn-primary').before(box);
  const q = s => box.querySelector(s);
  const chosen = { badges: [], row: [] };
  const MAX = { badges: 1, row: 8 };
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
      pack.replaceChildren(...['verified', ...imported.map(x => x.url)].map(name => {
        const b = make('button'); b.type = 'button'; b.dataset.badge = name; b.append(custom(name, true));
        b.onclick = () => toggle(pack.dataset.slot, name);
        return b;
      }));
    });
    mark();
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

  return { tag, decorate, clear };
})();
