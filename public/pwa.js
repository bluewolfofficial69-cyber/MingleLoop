// App-like behaviour: install button and Android back button.
(() => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(console.error);

  const el = id => document.getElementById(id);
  const btn = el('installBtn'), overlay = el('installOverlay'), steps = el('installSteps');
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const SNOOZE = 'installSnoozedUntil';
  const snoozed = () => { try { return Date.now() < +localStorage.getItem(SNOOZE); } catch { return false; } };
  let prompt = null;

  const show = () => { steps.classList.add('hidden'); overlay.classList.remove('hidden'); };
  const hide = () => overlay.classList.add('hidden');
  const later = () => {
    hide();
    try { localStorage.setItem(SNOOZE, Date.now() + 24 * 60 * 60 * 1000); } catch { /* storage blocked */ }
  };
  const install = async () => {
    if (prompt) {
      const p = prompt; prompt = null; // a prompt can only be used once
      hide();
      await p.prompt();
      if ((await p.userChoice).outcome === 'accepted') btn.classList.add('hidden'); else later();
      return;
    }
    // no native prompt (iPhone, or the browser has not offered one): show the manual way
    overlay.classList.remove('hidden');
    steps.textContent = ios ? 'In Safari tap the Share button, then "Add to Home Screen".'
      : 'Open the browser menu (\u22ee), then tap "Install app" or "Add to Home screen".';
    steps.classList.remove('hidden');
  };

  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; });
  addEventListener('appinstalled', () => { hide(); btn.classList.add('hidden'); });
  el('installNow').onclick = install;
  btn.onclick = install;
  el('installClose').onclick = later;
  el('installLater').onclick = later;
  if (!standalone) {
    btn.classList.remove('hidden');
    if (!snoozed()) setTimeout(show, 1500);
  }

  // Back closes the top layer (popup, then menu, then open chat) before leaving the app.
  const $ = s => document.querySelector(s);
  const closers = () => [
    ...[...document.querySelectorAll('.modal:not(.hidden)')].map(m => () =>
      (m.querySelector('.modal-close') || m.querySelector('#inviteDeclineBtn')).click()),
    ...($('.sidebar.open') ? [() => $('#sidebarOverlay').click()] : []),
    ...($('#view-friends.active .dm-pane.mobile-active') ? [() => $('#dmBackBtn').click()] : []),
    ...($('#view-random.active #randomChat:not(.hidden):not(.mini)') ? [() => $('#miniRandomBtn').click()] : [])
  ];
  let armed = false;
  const arm = () => {
    if (!armed && closers().length) { history.pushState({ layer: true }, ''); armed = true; }
  };
  let queued = false;
  new MutationObserver(() => {
    if (queued || armed) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; arm(); });
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  addEventListener('popstate', () => {
    armed = false;
    const top = closers()[0];
    if (top) top();
    setTimeout(arm);
  });
})();
