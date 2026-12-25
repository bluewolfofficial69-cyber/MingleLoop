// Video profile pictures: still on the chosen frame in lists, moving on profiles and the chat header.
(() => {
  const VIDEO = /\.(mp4|webm)(#t=[\d.]+)?$/;
  const LIVE = '#dmAvatar, #profAvatar, #mobileAvatar, #sideAvatar, .ig-head';
  const AVATAR = '.avatar, .avatar-big, .avatar-wrap, .msg-avatar, .profile-big-avatar, .ig-head';

  // only on-screen videos are loaded, so long lists don't crash the phone
  const seen = new IntersectionObserver(list => list.forEach(({ target: v, isIntersecting }) => {
    if (isIntersecting) {
      if (v.src) return;
      const live = !!v.closest(LIVE);
      v.autoplay = v.loop = live;
      v.src = live ? v.dataset.src.split('#')[0] : v.dataset.src;
      if (live) v.play().catch(() => {});
    } else if (v.src) {
      v.pause(); v.removeAttribute('src'); v.load();
    }
  }));

  const swap = img => {
    const src = img.getAttribute('src') || '';
    if (!VIDEO.test(src) || !(img.closest(AVATAR) || img.parentElement?.id === 'mobileAvatar')) return;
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
    probe.onloadedmetadata = () => { slider.max = Number.isFinite(probe.duration) ? probe.duration : 10; URL.revokeObjectURL(probe.src); };
  });
  slider.addEventListener('input', () => {
    const v = document.querySelector('#editAvatarPreview video');
    if (v) { v.pause(); v.currentTime = +slider.value; }
  });
  document.getElementById('editForm').addEventListener('reset', () => { label.hidden = true; });
  document.addEventListener('profile:saved', () => { label.hidden = true; });
})();
