// Chats summary card, styled like the profile stats card
(() => {
  const list = document.getElementById('friendsList');
  const view = document.getElementById('view-friends');
  if (!list || !view) return;
  const card = document.createElement('div');
  card.className = 'chat-stats';
  view.prepend(card);
  const draw = () => {
    const unread = [...list.querySelectorAll('.unread')].reduce((n, e) => n + (+e.textContent || 0), 0);
    const data = [[list.querySelectorAll('.friend-item').length, 'Chats'], [list.querySelectorAll('.online-dot.online').length, 'Online'], [unread, 'Unread']];
    card.innerHTML = data.map(([n, label]) => `<div><b>${n}</b><span>${label}</span></div>`).join('');
  };
  new MutationObserver(draw).observe(list, { childList: true, subtree: true, attributes: true, characterData: true });
  draw();
})();
