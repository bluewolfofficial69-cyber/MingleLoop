// The same custom badge beside a person's name, wherever the name appears
(() => {
  const cache = new Map();
  const get = id => {
    if (!cache.has(id)) {
      cache.set(id, fetch(`/api/perks/${id}`).then(r => r.ok ? r.json() : null).catch(() => null));
      setTimeout(() => cache.delete(id), 60000); // picks up badge changes
    }
    return cache.get(id);
  };
  window.tagWho = async el => {
    const id = el.dataset.who;
    if (!id) return el.querySelector('.p-badges')?.remove();
    const perks = await get(id);
    if (el.dataset.who === id) window.Premium?.tag(el, perks);
  };
  const scan = n => {
    if (n.matches?.('[data-who]')) window.tagWho(n);
    n.querySelectorAll?.('[data-who]').forEach(window.tagWho);
  };
  new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(scan))).observe(document.body, { childList: true, subtree: true });
  scan(document.body);
})();

// WhatsApp-style filters above the chat list
(() => {
  const list = document.getElementById('friendsList'), form = document.getElementById('addFriendForm');
  if (!list || !form) return;
  let mode = 'All';
  const bar = document.createElement('div');
  bar.className = 'chat-chips';
  const apply = () => list.querySelectorAll('.friend-item').forEach(row => {
    row.hidden = (mode === 'Unread' && !row.querySelector('.unread')) || (mode === 'Online' && !row.querySelector('.online-dot.online'));
  });
  ['All', 'Unread', 'Online'].forEach(name => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = name; b.setAttribute('aria-pressed', name === mode);
    b.onclick = () => {
      mode = name;
      [...bar.children].forEach(c => c.setAttribute('aria-pressed', c === b));
      apply();
    };
    bar.append(b);
  });
  form.after(bar);
  new MutationObserver(apply).observe(list, { childList: true });
})();
