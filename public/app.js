(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);

  let me = null, socket = null;
  let currentDmFriend = null;
  let currentRandomRoom = null;
  let pendingInvite = null;
  let contacts = [], requestCount = 0;
  let currentGameRoomId = null;
  let lastStickerContext = null; // { target: 'random'|'dm', toUserId?, roomId? }

  // ========== AUTH ==========
  $$('.tab').forEach(tab => {
    tab.onclick = () => {
      $$('.tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      $$('.auth-form').forEach(f => f.classList.remove('active'));
      $(`#${tab.dataset.tab}Form`).classList.add('active');
    };
  });

  // never fail silently: a dropped connection or a server error page becomes a message
  async function send(url, body) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { ok: res.ok, data: await res.json() };
    } catch {
      return { ok: false, data: { error: 'Could not reach the server. Try again.' } };
    }
  }

  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const { ok, data } = await send('/api/login', {
      username: $('#loginUsername').value.trim(),
      password: $('#loginPassword').value
    });
    if (!ok) { $('#loginErr').textContent = data.error; return; }
    me = data.user; bootApp();
  };

  $('#registerForm').onsubmit = async (e) => {
    e.preventDefault();
    const { ok, data } = await send('/api/register', {
      username: $('#regUsername').value.trim(),
      password: $('#regPassword').value,
      displayName: $('#regDisplayName').value.trim(),
      interests: $('#regInterests').value.trim(),
      gender: $('#regGender').value
    });
    if (!ok) { $('#regErr').textContent = data.error; return; }
    me = data.user; bootApp();
  };

  $('#logoutBtn').onclick = async () => {
    // stop this device getting the old account's alerts
    try { await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe(); } catch {}
    await fetch('/api/logout', { method: 'POST' });
    location.reload();
  };

  // ========== BOOT ==========
  async function checkAuth() {
    const res = await fetch('/api/me');
    const data = await res.json();
    if (data.user) { me = data.user; bootApp(); }
  }

  function bootApp() {
    // close the phone keyboard and undo its page scroll, or the menus sit off screen
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = document.body.scrollTop = 0;
    $('#authScreen').classList.add('hidden');
    $('#app').classList.remove('hidden');
    updateProfileUI();
    connectSocket();
    loadFriends();
    loadFriendRequests();
    refreshStats();
  }


  function updateProfileUI() {
    const initial = (me.displayName[0] || '?').toUpperCase();
    ['#sideAvatar', '#profAvatar', '#mobileAvatar'].forEach(sel => {
      const el = $(sel);
      if (!el) return;
      if (me.avatarUrl) {
        el.innerHTML = `<img src="${me.avatarUrl}" alt=""/>`;
        el.style.background = me.avatarColor;
      } else {
        el.textContent = initial;
        el.style.background = me.avatarColor;
      }
    });
    $('#sideName').textContent = me.displayName;
    $('#sideHandle').textContent = '@' + me.username;
    $('#profDisplayName').textContent = me.displayName;
    $('#profUsername').textContent = '@' + me.username;
    $('#profBio').textContent = me.bio || 'No bio yet.';
    $('#profJoined').textContent = 'Joined ' + new Date(me.createdAt * 1000).toLocaleDateString();
    $('#profInterests').textContent = (me.interests || '').split(',').map(t => t.trim()).filter(Boolean).join(' • ');
  }

  // ========== NAV ==========
  $$('.nav-item').forEach(btn => {
    btn.onclick = () => {
      $$('.nav-item').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === btn.dataset.view));
      $$('.view').forEach(v => v.classList.remove('active'));
      $(`#view-${btn.dataset.view}`).classList.add('active');
      $('#mobileTitle').textContent = btn.querySelector('span').textContent;
      closeMobileSidebar();
      if (btn.dataset.view === 'status') loadStatus();
      if (btn.dataset.view === 'friends' && currentDmFriend) askHistory(currentDmFriend.id);
    };
  });

  $$('.tabbar button').forEach(b => b.onclick = () => $(`.nav-item[data-view="${b.dataset.view}"]`).click());
  $('#mobileMenuBtn').onclick = () => {
    $('#sidebar').classList.add('open');
    $('#sidebarOverlay').classList.add('show');
  };
  $('#sidebarOverlay').onclick = closeMobileSidebar;
  function closeMobileSidebar() {
    $('#sidebar').classList.remove('open');
    $('#sidebarOverlay').classList.remove('show');
  }

  // the bottom bar is the only menu, so account buttons live in Profile
  ['#editProfileBtn', '#installBtn', '#logoutBtn'].forEach(id => $('#profileMenu').append($(id)));

  // ========== STATS ==========
  async function refreshStats() {
    applyStats(await (await fetch('/api/stats')).json());
  }
  function applyStats(s) {
    $('#statOnline').textContent = s.online;
    $('#statChatting').textContent = s.chatting;
    $('#statWaiting').textContent = s.waiting;
    $('#statMessages').textContent = s.messagesSent.toLocaleString();
    $('#statGames').textContent = s.gamesPlayed.toLocaleString();
    $('#statFriends').textContent = s.friendsMade.toLocaleString();
  }

  // ========== SOCKET ==========
  function connectSocket() {
    socket = io();
    socket.on('stats:update', applyStats);
    socket.on('status:changed', () => { if ($('#view-status').classList.contains('active')) loadStatus(); });
    socket.on('connect', () => {
      loadFriends(); loadFriendRequests();
      if (currentDmFriend) askHistory(currentDmFriend.id);
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') return location.reload();
      showRandomState('idle'); currentRandomRoom = null;
      toast('Connection lost. Reconnecting...');
    });
    socket.on('friends:changed', () => { loadFriends(); loadFriendRequests(); });
    socket.on('reaction:update', ({ msgId, reactions }) => {
      $$(`.msg-reactions[data-msg-id="${msgId}"]`).forEach(box => paintReactions(box, reactions));
    });
    socket.on('dm:error', ({ message }) => toast(message));
    socket.on('presence:update', ({ userId, online, lastSeen }) => {
      for (const f of [...contacts.filter(c => c.id === userId), currentDmFriend?.id === userId ? currentDmFriend : null]) {
        if (f) Object.assign(f, { online }, lastSeen ? { lastSeen } : {});
      }
      const c = contacts.find(x => x.id === userId);
      if (c) c.online = online;
      if (currentDmFriend && currentDmFriend.id === userId) {
        currentDmFriend.online = online;
        $('#dmStatus').textContent = statusText(currentDmFriend);
      }
      const friendItem = $(`.friend-item[data-user-id="${userId}"]`);
      if (friendItem) {
        const dot = friendItem.querySelector('.online-dot');
        if (dot) dot.classList.toggle('online', online);
        const statusEl = friendItem.querySelector('.friend-status');
        if (statusEl) statusEl.textContent = statusText({ online, lastSeen });
      }
    });

    socket.on('dm:message', (msg) => {
      const open = currentDmFriend && msg.room === `dm-${Math.min(me.id, currentDmFriend.id)}-${Math.max(me.id, currentDmFriend.id)}`;
      const visible = open && $('#view-friends').classList.contains('active');
      if (open) renderDmMessage(msg);
      if (msg.user_id !== me.id) {
        if (visible) socket.emit('dm:read', { withUserId: msg.user_id });
        else toast(`New message from @${msg.username}`);

      }
      if (!contacts.some(c => msg.room.split('-').includes(String(c.id))) || !visible) loadFriends();
    });
    socket.on('dm:history', ({ withUserId, messages, more }) => {
      dmCache.set(withUserId, messages);
      if (currentDmFriend && currentDmFriend.id === withUserId) {
        const box = $('#dmMessages');
        // stay at the same place if the person was reading older messages
        const fromBottom = box.scrollHeight - box.scrollTop;
        const reading = box.childElementCount && fromBottom - box.clientHeight > 80;
        box.innerHTML = '';
        messages.forEach(renderDmMessage);
        if (more) {
          const older = document.createElement('button');
          older.type = 'button'; older.className = 'load-older'; older.textContent = 'Load older messages';
          older.onclick = () => { older.disabled = true; dmLimit += 100; askHistory(withUserId); };
          box.prepend(older);
        }
        box.scrollTop = reading ? box.scrollHeight - fromBottom : box.scrollHeight;
        loadFriends();
      }
    });
    socket.on('dm:refresh', () => {
      if (currentDmFriend) askHistory(currentDmFriend.id);
      loadFriends();
    });
    socket.on('dm:seen', ({ by }) => {
      if (currentDmFriend?.id === by) $$('#dmMessages .msg.own').forEach(m => m.dataset.read = '1');
    });
    socket.on('dm:typing', ({ fromUserId }) => {
      if (currentDmFriend && currentDmFriend.id === fromUserId) {
        $('#dmStatus').textContent = 'typing...';
        clearTimeout(window.__dmTyping);
        window.__dmTyping = setTimeout(() => {
          $('#dmStatus').textContent = statusText(currentDmFriend);
        }, 1500);
      }
    });
    socket.on('friend:request', () => loadFriendRequests());

    // ---- RANDOM ----
    socket.on('random:waiting', ({ position }) => {
      showRandomState('waiting');
      $('#waitingInfo').textContent = `Looking for someone... queue: ${position}`;
    });
    socket.on('random:matched', ({ roomId, partner }) => {
      currentRandomRoom = roomId;
      showRandomState('chat');
      const av = $('#partnerAvatar');
      if (partner.avatarUrl) {
        av.innerHTML = `<img src="${partner.avatarUrl}" alt=""/>`;
        av.style.background = partner.avatarColor;
      } else {
        av.textContent = partner.displayName[0].toUpperCase();
        av.style.background = partner.avatarColor;
      }
      $('#partnerName').textContent = partner.displayName;
      $('#partnerName').dataset.who = partner.id || '';
      window.tagWho?.($('#partnerName'));
      $('#randomMessages').innerHTML = '';
      toast(`Matched with ${partner.displayName}!`);
    });
    socket.on('random:message', (msg) => {
      if (msg.roomId === currentRandomRoom) renderRandomMessage(msg);
    });
    socket.on('random:ended', () => {
      showRandomState('idle'); currentRandomRoom = null;
      toast('Stranger left the chat.');
    });
    socket.on('random:left', () => {
      showRandomState('idle'); currentRandomRoom = null;
    });
    socket.on('random:cancelled', () => showRandomState('idle'));
    socket.on('random:reported', () => toast('Reported. Thanks!'));

    // ---- 1v1 ----
    socket.on('game:invite-sent', () => toast('Invite sent'));
    socket.on('game:invite-failed', ({ reason }) => toast('Invite failed: ' + reason));
    socket.on('game:invite-received', ({ roomId, gameType, from }) => {
      pendingInvite = { roomId, gameType, inviterId: from.id };
      $('#inviteNotif .invite-icon').innerHTML = avatarHtml(from);
      $('#inviteNotifText').textContent = `${from.displayName} invites you to ${GAMES[gameType]?.[0] || gameType}`;
      $('#inviteNotif').classList.remove('hidden');
    });
    $('#inviteAcceptBtn').onclick = () => {
      if (!pendingInvite) return;
      socket.emit('game:accept', pendingInvite);
      pendingInvite = null;
      $('#inviteNotif').classList.add('hidden');
    };
    $('#inviteDeclineBtn').onclick = () => {
      if (!pendingInvite) return;
      socket.emit('game:decline', pendingInvite);
      pendingInvite = null;
      $('#inviteNotif').classList.add('hidden');
    };

    socket.on('game:start', ({ roomId, state, myIdx }) => {
      currentGameRoomId = roomId;
      openLiveGame(state, myIdx);
    });
    socket.on('game:state', ({ roomId, state, myIdx }) => {
      if (roomId !== currentGameRoomId) return;
      renderLiveGame(state, myIdx);
    });
    socket.on('theme', ({ withUserId, theme }) => {
      if (currentDmFriend?.id === withUserId) applyTheme(theme);
    });
    socket.on('quick', ({ withUserId, emoji }) => {
      if (currentDmFriend?.id === withUserId) setQuick(emoji);
    });
    socket.on('game:declined', () => toast('Invite declined'));
    socket.on('game:error', ({ message }) => toast(message));
    socket.on('game:partner-left', ({ roomId }) => {
      toast('Partner left the game');
      if (roomId === currentGameRoomId) closeLiveGame();
    });
  }

  // ========== RANDOM ==========
  function showRandomState(state) {
    $('#randomIdle').classList.toggle('hidden', state !== 'idle');
    $('#randomWaiting').classList.toggle('hidden', state !== 'waiting');
    $('#randomChat').classList.toggle('hidden', state !== 'chat');
  }
  let randomPrefs = { interests: '', gender: 'unspecified' };
  $('#startRandomBtn').onclick = () => {
    randomPrefs = { interests: $('#prefInterests').value.trim(), gender: $('#prefGender').value };
    socket.emit('random:start', randomPrefs);
  };
  $('#cancelRandomBtn').onclick = () => socket.emit('random:cancel');
  $('#leaveRandomBtn').onclick = () => {
    if (currentRandomRoom) socket.emit('random:leave', { roomId: currentRandomRoom });
  };
  $('#nextRandomBtn').onclick = () => {
    socket.emit('random:next', { roomId: currentRandomRoom, ...randomPrefs });
    currentRandomRoom = null;
    showRandomState('waiting');
    $('#waitingInfo').textContent = 'Finding the next stranger...';
  };
  $('#reportRandomBtn').onclick = () => {
    if (!currentRandomRoom) return;
    const reason = prompt('Reason for report?') || 'inappropriate';
    socket.emit('random:report', { roomId: currentRandomRoom, reason });
  };
  $('#randomForm').onsubmit = (e) => {
    e.preventDefault();
    const inp = $('#randomInput');
    const content = inp.value.trim();
    if (!content || !currentRandomRoom) return;
    socket.emit('random:message', { roomId: currentRandomRoom, content });
    inp.value = '';
  };

  function renderRandomMessage(msg) {
    const box = $('#randomMessages');
    const own = msg.userId === me.id;
    const el = document.createElement('div');
    el.className = 'msg' + (own ? ' own' : '');
    const av = msg.avatarUrl
      ? `<div class="msg-avatar" style="background:${msg.avatarColor}"><img src="${msg.avatarUrl}"/></div>`
      : `<div class="msg-avatar" style="background:${msg.avatarColor}">${msg.displayName[0].toUpperCase()}</div>`;
    const isSticker = msg.content.startsWith('::sticker::');
    const voice = /^::voice::(\/uploads\/voice_\w+\.(webm|ogg|m4a))$/.exec(msg.content);
    const body = voice ? `<div class="msg-content"><i class="fas fa-microphone"></i><audio controls preload="metadata" src="${voice[1]}"></audio></div>` : isSticker
      ? stickerHtml(msg.content)
      : textBody(msg.content);
    el.innerHTML = `
      ${av}
      <div class="msg-bubble">
        <div class="msg-username" data-who="${msg.userId}">${escapeHtml(msg.displayName)}</div>
        ${body}
        <div class="msg-time">${formatTime(msg.createdAt)}</div>
        ${buildReactionTrigger(msg)}
      </div>`;
    box.appendChild(el);
    hydrateMedia(el);
    bindReactionTrigger(el, msg, 'random');
    box.scrollTop = box.scrollHeight;
  }

  // ========== FRIENDS / FIND / LIVE ==========
  function avatarHtml(u) {
    const inner = u.avatarUrl ? `<img src="${escapeHtml(u.avatarUrl)}" alt=""/>` : escapeHtml((u.displayName[0] || '?').toUpperCase());
    return `<div class="avatar small" style="background:${escapeHtml(u.avatarColor)}">${inner}</div>`;
  }
  function userRow(u) {
    const el = document.createElement('div');
    el.className = 'user-row';
    const isFriend = contacts.some(c => c.id === u.id && c.isFriend);
    queueMicrotask(() => window.Premium.tag(el.querySelector('.friend-name'), u.perks));
    el.innerHTML = `${avatarHtml(u)}
      <div class="info"><div class="friend-name">${escapeHtml(u.displayName)}</div>
      <div class="friend-status">${u.online ? 'Online' : 'Offline'} · @${escapeHtml(u.username)}${u.interests ? ' · ' + escapeHtml(u.interests) : ''}</div></div>
      <button class="btn-primary chat">Chat</button>
      ${isFriend ? '' : '<button class="btn-ghost add" title="Add friend"><i class="fas fa-user-plus"></i></button>'}`;
    el.querySelector('.chat').onclick = () => startChat(u);
    const add = el.querySelector('.add');
    if (add) add.onclick = () => addFriend(u.username);
    return el;
  }
  function showPane(p) {
    $$('.seg-btn').forEach(x => x.classList.toggle('active', x.dataset.pane === p));
    $('#view-friends').classList.toggle('gaming', p === 'games');
    $('#gamesPane').classList.toggle('hidden', p !== 'games');
  }
  $$('.seg-btn').forEach(x => x.onclick = () => showPane(x.dataset.pane));
  $('#playGamesBtn').onclick = () => showPane('games');
  function startChat(u) {
    $('.nav-item[data-view="friends"]').click();
    $('#addFriendInput').value = ''; $('#searchResults').innerHTML = '';
    showPane('chats');
    openDm(u);
  }

  let searchTimer = null;
  function runSearch() {
    const q = $('#addFriendInput').value.trim();
    const box = $('#searchResults');
    if (!q || !socket) { box.innerHTML = ''; return; }
    showPane('chats');
    if (!socket.connected) box.innerHTML = '<p class="empty">Reconnecting...</p>';
    socket.emit('users:search', { q }, (users) => {
      if (q !== $('#addFriendInput').value.trim()) return;
      box.innerHTML = users.length ? '' : '<p class="empty">No user with that username</p>';
      users.forEach(u => box.appendChild(userRow(u)));
    });
  }
  $('#addFriendInput').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 200); });
  $('#addFriendForm').onsubmit = (e) => { e.preventDefault(); runSearch(); };
  async function addFriend(username) {
    const res = await fetch('/api/friends/request', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username })
    });
    const data = await res.json();
    toast(!res.ok ? (data.error || 'Failed') : data.accepted ? 'You are now friends!' : 'Friend request sent!');
  }

  async function loadFriends() {
    const res = await fetch('/api/friends');
    if (!res.ok) return;
    contacts = (await res.json()).friends;
    const list = $('#friendsList'); list.innerHTML = '';
    if (!contacts.length) list.innerHTML = '<p class="empty">No chats yet. Find a username above </p>';
    contacts.forEach(f => {
      const el = document.createElement('div');
      el.className = 'friend-item' + (currentDmFriend && currentDmFriend.id === f.id ? ' active' : '');
      el.dataset.userId = f.id;
      el.innerHTML = `${avatarHtml(f).replace(/<\/div>$/, `<span class="online-dot ${f.online ? 'online' : ''}"></span></div>`)}
        <div><div class="friend-name" data-who="${f.id}">${escapeHtml(f.displayName)}</div>
        <div class="friend-preview">${f.lastMessage ? escapeHtml((f.lastMine ? 'You: ' : '') + preview(f.lastMessage)) + ' · ' + formatTime(f.lastAt) : 'Say hi'}</div>
        <div class="friend-status">${statusText(f)}</div></div>
        ${f.unread ? `<span class="unread">${f.unread}</span>` : ''}`;
      el.onclick = () => openDm(f);
      list.appendChild(el);
    });
    updateBadge();
  }
  function updateBadge() {
    const n = requestCount + contacts.reduce((sum, c) => sum + c.unread, 0);
    $('#friendReqBadge').textContent = n || '';
    $('#friendReqBadge').classList.toggle('show', n > 0);
    $('#tabBadge').textContent = n || '';
  }
  async function loadFriendRequests() {
    const res = await fetch('/api/friends/requests');
    if (!res.ok) return;
    const data = await res.json();
    requestCount = data.incoming.length;
    updateBadge();
    const box = $('#friendRequests'); box.innerHTML = '';
    data.incoming.forEach(r => {
      const el = document.createElement('div');
      el.className = 'req-item';
      el.innerHTML = `
        ${miniAvatar(r)}
        <div style="flex:1">
          <div class="friend-name" data-who="${r.id}">${escapeHtml(r.display_name)}</div>
          <div class="friend-status">@${escapeHtml(r.username)} wants to be friends</div>
        </div>
        <button class="btn-primary accept-btn" data-req="${r.reqId}">Accept</button>
        <button class="btn-ghost reject-btn" data-req="${r.reqId}">Reject</button>`;
      box.appendChild(el);
    });
    box.querySelectorAll('.accept-btn').forEach(b => b.onclick = () => respondRequest(+b.dataset.req, true));
    box.querySelectorAll('.reject-btn').forEach(b => b.onclick = () => respondRequest(+b.dataset.req, false));
  }
  async function respondRequest(reqId, accept) {
    await fetch('/api/friends/respond', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reqId, accept })
    });
    loadFriendRequests(); loadFriends();
  }
  let dmLimit = 50;
  const dmCache = new Map(); // last seen messages, shown at once while fresh ones load
  // phones freeze the connection in the background; check it on return
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !socket) return;
    const refresh = () => { if (currentDmFriend) askHistory(currentDmFriend.id); };
    if (!socket.connected) { socket.connect(); return refresh(); }
    socket.timeout(3000).emit('alive', err => {
      if (err) { socket.disconnect(); socket.connect(); }
      refresh();
    });
  });
  function askHistory(withUserId) { socket.emit('dm:history', { withUserId, limit: dmLimit }); }
  function openDm(friend) {
    dmLimit = 50;
    currentDmFriend = friend;
    setQuick('👍'); // until the server sends this chat's own emoji
    setReply(''); // a quote never follows you into another chat
    $$('.friend-item').forEach(el => el.classList.toggle('active', +el.dataset.userId === friend.id));
    $('#dmEmpty').classList.add('hidden');
    $('#dmChat').classList.remove('hidden');
    const av = $('#dmAvatar');
    if (friend.avatarUrl) {
      av.innerHTML = `<img src="${friend.avatarUrl}"/>`;
      av.style.background = friend.avatarColor;
    } else {
      av.textContent = friend.displayName[0].toUpperCase();
      av.style.background = friend.avatarColor;
    }
    $('#dmName').textContent = friend.displayName;
    window.Premium.tag($('#dmName'), friend.perks);
    $('#dmStatus').textContent = statusText(friend);
    $('#dmIdentity').dataset.uid = friend.id;
    $('#dmMessages').innerHTML = '';
    const cached = dmCache.get(friend.id);
    if (cached) cached.forEach(renderDmMessage);
    else $('#dmMessages').innerHTML = '<p class="empty">Loading messages…</p>';
    askHistory(friend.id);
    $('.dm-pane').classList.add('mobile-active');
  }
  async function setNickname() {
    const friend = currentDmFriend;
    if (!friend) return;
    const name = prompt('Nickname (leave empty to remove)', friend.displayName);
    if (name === null) return;
    const res = await fetch('/api/friends/nickname', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: friend.id, name })
    });
    if (!res.ok) return toast('Could not save nickname');
    friend.displayName = name.trim().slice(0, 30) || friend.realName || friend.displayName;
    if (currentDmFriend?.id === friend.id) {
      $('#dmName').textContent = friend.displayName;
      window.Premium.tag($('#dmName'), friend.perks);
    }
    loadFriends();
  }
  // Messenger-style "chat details" sheet: one info icon in the header opens
  // a sheet with the friend's name, username underneath, and the nickname,
  // game and theme actions that used to be separate header icons.
  function chatInfoSheet() {
    const friend = currentDmFriend;
    if (!friend) return;
    document.querySelector('.info-sheet')?.remove();
    const sheet = document.createElement('div');
    sheet.className = 'modal msg-sheet info-sheet';
    sheet.innerHTML = `<div class="sheet-card">
      <button type="button" class="modal-close" hidden></button>
      <div class="info-sheet-head">
        ${avatarHtml(friend)}
        <div class="dm-name">${escapeHtml(friend.displayName)}</div>
        ${friend.username ? `<div class="dm-status">@${escapeHtml(friend.username)}</div>` : ''}
      </div>
    </div>`;
    const card = sheet.firstChild, close = () => sheet.remove();
    sheet.onclick = e => { if (e.target === sheet) close(); };
    card.querySelector('.modal-close').onclick = close;
    const add = (label, run) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.onclick = () => { close(); run(); };
      card.appendChild(b);
    };
    add(friend.realName && friend.realName !== friend.displayName ? 'Change nickname' : 'Add a nickname', setNickname);
    add('Play a game', () => $('#dmGameBtn').click());
    add('Chat theme', () => $('#dmThemeBtn').click());
    add('Playful chat', () => $('#dmPlayfulBtn').click());
    document.body.appendChild(sheet);
  }
  $('#dmInfoBtn').onclick = chatInfoSheet;
  $('#dmBackBtn').onclick = () => {
    $('.dm-pane').classList.remove('mobile-active');
    currentDmFriend = null;
    $('#dmChat').classList.add('hidden'); $('#dmEmpty').classList.remove('hidden');
    $$('.friend-item').forEach(el => el.classList.remove('active'));
  };
  $('#dmForm').onsubmit = (e) => {
    e.preventDefault();
    if (!currentDmFriend) return;
    const content = $('#dmInput').value.trim() || quickEmoji; // empty box: send the quick emoji
    socket.emit('dm:send', { toUserId: currentDmFriend.id, content: replyTo ? `↩️ ${replyTo}\n${content}` : content });
    $('#dmInput').value = '';
    setReply('');
    paintSend();
  };

  // ---------- quick emoji: one per chat, shared by both people ----------
  const sendBtn = $('#dmForm button[type="submit"]');
  let quickEmoji = '👍';
  function paintSend() {
    const quick = !$('#dmInput').value.trim();
    sendBtn.classList.toggle('quick', quick);
    sendBtn.innerHTML = quick ? quickEmoji : '<i class="fas fa-paper-plane"></i>';
    sendBtn.title = quick ? 'Tap to send, hold to change' : 'Send';
  }
  function setQuick(emoji) { quickEmoji = emoji; paintSend(); }
  $('#dmInput').addEventListener('input', paintSend);
  $('#dmInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.target.value.trim()) e.preventDefault();
  });
  sendBtn.addEventListener('contextmenu', e => {
    e.preventDefault();
    const friend = currentDmFriend;
    if (!friend || !sendBtn.classList.contains('quick')) return;
    const sheet = document.createElement('div');
    sheet.className = 'modal msg-sheet';
    sheet.innerHTML = '<div class="sheet-card"><div class="sheet-react"></div></div>';
    sheet.onclick = ev => { if (ev.target === sheet) sheet.remove(); };
    REACTIONS.forEach(emoji => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = emoji;
      b.onclick = () => { sheet.remove(); socket.emit('quick:set', { withUserId: friend.id, emoji }); };
      sheet.querySelector('.sheet-react').appendChild(b);
    });
    document.body.appendChild(sheet);
  });
  $('#dmInput').addEventListener('input', () => {
    const now = Date.now();
    if (currentDmFriend && (currentDmFriend.id !== window.__typedTo || now - window.__typedAt > 1000)) {
      window.__typedTo = currentDmFriend.id; window.__typedAt = now;
      socket.emit('dm:typing', { toUserId: currentDmFriend.id });
    }
  });
  const preview = c => c.startsWith('::sticker::') ? 'Sticker' : c.startsWith('::voice::') ? 'Voice message'
    : c.startsWith('::photo::') ? 'Photo' : c === '::unsent::' ? 'Message removed' : c;
  let replyTo = '';
  function setReply(text) {
    replyTo = text.replace(/^↩️ .*\n/, '').slice(0, 60);
    $('#dmInput').placeholder = replyTo ? `Replying to: ${replyTo}` : 'Message';
    if (replyTo) $('#dmInput').focus();
  }
  function statusText(f) {
    if (f.online) return 'Online';
    if (!f.lastSeen) return 'Offline';
    const s = Math.max(0, Date.now() / 1000 - f.lastSeen);
    const d = new Date(f.lastSeen * 1000), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (s < 60) return 'Last seen just now';
    if (s < 3600) return `Last seen ${Math.floor(s / 60)}m ago`;
    if (d.toDateString() === new Date().toDateString()) return `Last seen today, ${time}`;
    return `Last seen ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
  }
  // keep the "ago" times moving
  setInterval(() => {
    contacts.forEach(f => {
      const el = $(`.friend-item[data-user-id="${f.id}"] .friend-status`);
      if (el) el.textContent = statusText(f);
    });
    if (currentDmFriend) $('#dmStatus').textContent = statusText(currentDmFriend);
  }, 60000);
  const REPLY = /^↩️ (.*)\n([\s\S]*)$/;
  function textBody(content) {
    const [, quoted, text] = REPLY.exec(content) || [null, null, content];
    return `<div class="msg-content">${quoted ? `<div class="msg-quote">${escapeHtml(quoted)}</div>` : ''}${escapeHtml(text)}</div>`;
  }
  // the first six show at once, "+" opens the rest (server.js holds the same list)
  const REACTIONS = '❤️ 😂 😮 😢 😠 👍 👎 🔥 🥰 😍 😘 🤣 😅 😊 😉 😎 🤩 🥳 😭 🥺 😳 🤔 🙄 😴 😱 🤯 😡 🤮 💀 👀 🙏 👏 🙌 💪 🤝 👌 ✌️ 🫶 💔 💯 🎉 ✨'.split(' ');
  // Messenger-style sheet: reactions on top, actions under them
  function messageMenu(msg) {
    document.querySelector('.msg-sheet')?.remove();
    const sheet = document.createElement('div');
    sheet.className = 'modal msg-sheet';
    sheet.innerHTML = '<div class="sheet-card"><button type="button" class="modal-close" hidden></button><div class="sheet-react"></div></div>';
    const card = sheet.firstChild, close = () => sheet.remove();
    sheet.onclick = e => { if (e.target === sheet) close(); };
    card.querySelector('.modal-close').onclick = close;
    const add = (parent, label, run) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.onclick = () => { close(); run(); };
      parent.appendChild(b);
    };
    const gone = msg.content === '::unsent::', own = msg.user_id === me.id;
    const text = preview(msg.content).replace(REPLY, '$2');
    if (!gone) {
      const bar = card.querySelector('.sheet-react');
      const react = emoji => add(bar, emoji, () => socket.emit('react', { scope: 'dm', msgId: msg.id, emoji }));
      REACTIONS.slice(0, 6).forEach(react);
      const more = document.createElement('button');
      more.type = 'button'; more.className = 'sheet-more'; more.textContent = '+';
      more.setAttribute('aria-label', 'More reactions');
      more.onclick = () => { more.remove(); REACTIONS.slice(6).forEach(react); };
      bar.appendChild(more);
      add(card, 'Reply', () => setReply(text));
      if (!msg.content.startsWith('::')) add(card, 'Copy', () => navigator.clipboard?.writeText(text).then(() => toast('Copied'), () => toast('Could not copy')));
    }
    add(card, 'Delete for me', () => {
      if (confirm('Delete this message for you? The other person will still see it.')) socket.emit('dm:hide', { id: msg.id });
    });
    if (own && !gone) add(card, 'Unsend for everyone', () => {
      if (confirm('Unsend this message for both of you?')) socket.emit('dm:unsend', { id: msg.id });
    });
    document.body.appendChild(sheet);
  }
  // one to three emoji on their own are shown large, without a bubble
  const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic}\uFE0F?)*\s*){1,3}$/u;
  function renderDmMessage(msg) {
    const box = $('#dmMessages');
    const own = msg.user_id === me.id;
    const el = document.createElement('div');
    el.className = 'msg' + (own ? ' own' : '') + (EMOJI_ONLY.test(msg.content) ? ' big' : '');
    const av = msg.avatar_url
      ? `<div class="msg-avatar" style="background:${msg.avatar_color}"><img src="${msg.avatar_url}"/></div>`
      : `<div class="msg-avatar" style="background:${msg.avatar_color}">${(msg.username[0] || '?').toUpperCase()}</div>`;
    const isSticker = msg.content.startsWith('::sticker::');
    const voice = /^::voice::(\/uploads\/voice_\w+\.(webm|ogg|m4a))$/.exec(msg.content);
    const photo = /^::photo::(\/uploads\/photo_\w+\.(png|jpg|gif|webp))$/.exec(msg.content);
    const body = msg.content === '::unsent::' ? '<div class="msg-content"><i>Message removed</i></div>'
      : photo ? `<div class="msg-content"><a href="${photo[1]}" target="_blank"><img class="chat-photo" src="${photo[1]}"/></a></div>`
      : voice ? `<div class="msg-content"><i class="fas fa-microphone"></i><audio controls preload="metadata" src="${voice[1]}"></audio></div>` : isSticker
      ? stickerHtml(msg.content)
      : `<div class="msg-content">${escapeHtml(msg.content)}</div>`;
    el.innerHTML = `
      ${av}
      <div class="msg-bubble">
        ${body}
        <div class="msg-time">${formatTime(msg.created_at)}</div>
        ${buildReactionTrigger(msg)}
      </div>`;
    el.dataset.read = msg.read_at ? '1' : '';
    const day = new Date(msg.created_at * 1000).toDateString();
    if (box.lastElementChild?.dataset.day !== day) {
      const chip = document.createElement('div');
      chip.className = 'day-chip';
      chip.textContent = day === new Date().toDateString() ? 'Today'
        : new Date(msg.created_at * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
      box.appendChild(chip);
    }
    el.dataset.day = day;
    const bubble = el.querySelector('.msg-bubble');
    const openMenu = e => {
      if (e.target.closest('button,audio,a,.msg-reactions')) return;
      e.preventDefault();
      messageMenu(msg);
    };
    bubble.addEventListener('click', openMenu);
    bubble.addEventListener('contextmenu', openMenu); // long press
    // swipe right to reply
    let start = null;
    bubble.addEventListener('touchstart', e => { start = e.touches[0]; }, { passive: true });
    bubble.addEventListener('touchend', e => {
      const end = e.changedTouches[0];
      if (start && msg.content !== '::unsent::' && end.clientX - start.clientX > 60 && Math.abs(end.clientY - start.clientY) < 30) {
        setReply(preview(msg.content).replace(REPLY, '$2'));
      }
    });
    box.appendChild(el);
    hydrateMedia(el);
    bindReactionTrigger(el, msg, 'dm');
    box.scrollTop = box.scrollHeight;
  }

  // ========== STICKERS ==========
  const STICKERS = {
    happy: ['😀','😃','😄','😁','😆','😊','🙂','😉','😎','🤩','🥳','😇'],
    love: ['❤️','💕','💖','💗','💘','💝','😍','🥰','😘','💋','💌','💞'],
    sad: ['😢','😭','😔','😞','🥺','😿','💔','😩','😫','😤','😠','😡'],
    funny: ['😂','🤣','😹','🤪','😜','😝','🙃','🤡','👻','💀','🤯','🥴'],
    bangla: ['🇧🇩','🪔','🎋','🍛','🥘','🫖','🛺','🐅','🌺','🎊','🎉','🌙']
,
    adult: ['🍻|Drunk texting', '🥴|Wasted AF', '🤬|WTF?!', '🖕|Screw you (with love)', '💩|Bullsh*t', '😈|Bad influence', '🍷|Wine o’clock', '🤮|Hangover from hell', '🙄|No sh*t, Sherlock', '🔥|Hot mess', '💸|Broke as hell', '😏|You wish']
  };
  STICKERS.funny.push('🐔|Why tho', '🗿|Bruh', '🐸|Not my problem', '🤡|Me, trusting again', '🛌|Adulting? No.', '👀|I saw that');
  const MEDIA = /^(\/uploads\/s_\d+_[0-9a-f]{16}\.(png|jpg|gif|webp|webm|json)|\/stickers\/[a-z]+\.svg)$/;
  const ANIMATED = ['heart','laugh','love','cry','fire','party','cool','sleep','wow','star'].map(n => `/stickers/${n}.svg`);
  function mediaEl(url) {
    const el = document.createElement(url.endsWith('.webm') ? 'video' : url.endsWith('.json') ? 'div' : 'img');
    el.className = 'media-sticker';
    if (url.endsWith('.webm')) Object.assign(el, { src: url, autoplay: true, loop: true, muted: true, playsInline: true });
    else if (url.endsWith('.json')) {
      if (window.lottie) {
        const anim = window.lottie.loadAnimation({ container: el, renderer: 'svg', loop: true, autoplay: true, path: url });
        new IntersectionObserver(([x]) => x.isIntersecting ? anim.play() : anim.pause()).observe(el);
      }
      else el.textContent = '';
    } else { el.src = url; el.alt = 'sticker'; }
    return el;
  }
  async function savePack(url) {
    if (!confirm('Save this sticker pack to My packs?')) return;
    try {
      const res = await fetch('/api/stickers/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url })
      });
      const data = await res.json();
      toast(res.ok ? `Saved ${data.added} from ${data.pack}` : data.error);
    } catch { toast('Could not save'); }
  }
  // media messages are filled in after the bubble is in the DOM
  function hydrateMedia(root) {
    root.querySelectorAll('[data-media]').forEach(slot => {
      const url = slot.dataset.media, el = mediaEl(url);
      if (url.startsWith('/uploads/')) {
        el.classList.add('savable');
        el.title = 'Tap to save this sticker pack';
        el.onclick = () => savePack(url);
      }
      slot.replaceWith(el);
    });
  }
  function stickerHtml(content) {
    const url = content.replace('::sticker::', '');
    if (MEDIA.test(url)) return `<div class="msg-media"><span data-media="${url}"></span></div>`;
    const [art, text] = content.replace('::sticker::', '').split('|');
    return `<div class="msg-sticker">${escapeHtml(art)}${text ? `<b>${escapeHtml(text)}</b>` : ''}</div>`;
  }

  $('#randomStickerBtn').onclick = () => {
    if (!currentRandomRoom) { toast('Start a chat first'); return; }
    openStickerPicker({ target: 'random', roomId: currentRandomRoom });
  };
  $('#dmStickerBtn').onclick = () => {
    if (!currentDmFriend) { toast('Open a friend chat first'); return; }
    openStickerPicker({ target: 'dm', toUserId: currentDmFriend.id });
  };

  let currentStickerCat = 'emoji';
  function openStickerPicker(context) {
    lastStickerContext = context;
    currentStickerCat = 'emoji';
    $$('.sticker-cat').forEach(c => c.classList.toggle('active', c.dataset.cat === 'emoji'));
    renderStickerGrid();
    $('#stickerModal').classList.remove('hidden');
  }
  function recentStickers() {
    try { return JSON.parse(localStorage.getItem('recentStickers')) || []; } catch { return []; }
  }
  function renderStickerGrid() {
    const grid = $('#stickerGrid');
    grid.innerHTML = '';
    const mine = currentStickerCat === 'mine', stickers = currentStickerCat === 'sticker';
    $('#packTools').classList.toggle('hidden', !mine);
    grid.classList.toggle('media', mine || stickers);
    grid.classList.toggle('emoji', !mine && !stickers);
    if (mine) return renderPacks(grid, currentStickerCat);
    // emoji are the plain ones; captioned and animated ones are stickers
    const all = Object.entries(STICKERS).filter(([k]) => k !== 'adult').flatMap(([, arr]) => arr);
    if (stickers) ANIMATED.forEach(url => grid.appendChild(mediaItem(url)));
    all.filter(v => v.includes('|') === stickers).forEach(v => {
      const el = document.createElement('div');
      el.className = 'sticker-item';
      const [art, text] = v.split('|');
      el.textContent = art;
      if (text) { const b = document.createElement('b'); b.textContent = text; el.appendChild(b); }
      el.onclick = () => sendSticker(v);
      grid.appendChild(el);
    });
  }
  function mediaItem(url, id) {
    const el = document.createElement('div');
    el.className = 'sticker-item';
    el.appendChild(mediaEl(url));
    el.onclick = () => sendSticker(url);
    if (id) {
      const x = document.createElement('button');
      x.className = 'sticker-del'; x.textContent = '×'; x.title = 'Remove';
      x.onclick = async (e) => {
        e.stopPropagation();
        await fetch(`/api/stickers/${id}`, { method: 'DELETE' });
        renderStickerGrid();
      };
      el.appendChild(x);
    }
    return el;
  }
  let packRender = 0;
  async function renderPacks(grid, cat) {
    const ticket = ++packRender;
    const res = await fetch('/api/stickers');
    if (ticket !== packRender || cat !== currentStickerCat || !res.ok) return;
    const all = (await res.json()).stickers;
    if (ticket !== packRender || cat !== currentStickerCat) return;
    grid.innerHTML = all.length ? '' : '<p class="empty grid-wide">No packs yet. Import from Telegram or add files.</p>';
    let pack = null;
    all.forEach(s => {
      if (s.pack !== pack) {
        pack = s.pack;
        const h = document.createElement('h4'); h.className = 'grid-wide'; h.textContent = `${pack}`; grid.appendChild(h);
        const from = pack;
        h.onclick = async () => {
          const to = prompt('Pack name', from)?.trim();
          if (!to) return;
          await fetch('/api/stickers/pack', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to }) });
          renderStickerGrid();
        };
      }
      grid.appendChild(mediaItem(s.url, s.id));
    });
  }
  async function packRequest(url, options, button) {
    button.classList.add('busy');
    try {
      const res = await fetch(url, options);
      const data = await res.json();
      toast(res.ok ? `Added ${data.added}${data.failed ? `, ${data.failed} failed` : ''}` : data.error || 'Failed');
      renderStickerGrid();
    } catch { toast('Upload failed'); }
    button.classList.remove('busy');
  }
  $('#tgImport').onclick = () => {
    const link = $('#tgLink').value.trim();
    if (link) packRequest('/api/stickers/telegram', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link })
    }, $('#tgImport'));
  };
  // draw the person's own text on still pictures before upload
  async function withText(file, text) {
    if (!text || !/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
    const img = await createImageBitmap(file);
    const cv = document.createElement('canvas');
    cv.width = cv.height = 512;
    const x = cv.getContext('2d'), k = 512 / Math.max(img.width, img.height);
    x.drawImage(img, (512 - img.width * k) / 2, (512 - img.height * k) / 2, img.width * k, img.height * k);
    x.font = 'bold 60px sans-serif'; x.textAlign = 'center'; x.lineWidth = 10; x.lineJoin = 'round';
    x.strokeStyle = '#000'; x.fillStyle = '#fff';
    x.strokeText(text, 256, 485, 490); x.fillText(text, 256, 485, 490);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    return new File([blob], 'sticker.png', { type: 'image/png' });
  }
  $('#packFiles').onchange = async (e) => {
    const files = [...e.target.files], text = $('#stickerText').value.trim();
    e.target.value = '';
    for (let i = 0; i < files.length; i += 30) {
      const fd = new FormData();
      fd.append('pack', $('#packName').value);
      for (const f of files.slice(i, i + 30)) fd.append('files', await withText(f, text).catch(() => f));
      await packRequest('/api/stickers', { method: 'POST', body: fd }, $('#tgImport'));
    }
  };

  // ========== VOICE MESSAGES ==========
  let recorder = null;
  async function toggleVoice(button, send) {
    if (recorder) return recorder.stop();
    recorder = { stop() {} }; // blocks double taps while permission is asked
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
      const chunks = [];
      const limit = setTimeout(() => rec.state === 'recording' && rec.stop(), 60000);
      rec.ondataavailable = e => chunks.push(e.data);
      rec.onstop = async () => {
        clearTimeout(limit); stream.getTracks().forEach(t => t.stop());
        button.classList.remove('recording'); recorder = null;
        const fd = new FormData();
        fd.append('voice', new Blob(chunks, { type: rec.mimeType }), 'voice');
        try {
          const res = await fetch('/api/voice', { method: 'POST', body: fd });
          const data = await res.json();
          if (!res.ok) return toast(data.error || 'Voice message failed');
          send(`::voice::${data.url}`);
        } catch { toast('Voice message failed'); }
      };
      rec.start(); button.classList.add('recording'); toast('Recording… tap again to send');
    } catch { recorder = null; toast('Microphone is not available'); }
  }
  $('#dmVoiceBtn').onclick = e => {
    const friend = currentDmFriend; // stays with this chat even if another is opened
    if (friend) toggleVoice(e.currentTarget, content => socket.emit('dm:send', { toUserId: friend.id, content }));
  };
  $('#randomVoiceBtn').onclick = e => {
    const roomId = currentRandomRoom;
    if (!roomId) return toast('Start a chat first');
    toggleVoice(e.currentTarget, content => socket.emit('random:message', { roomId, content }));
  };

  // ========== STATUS FEED ==========
  const miniAvatar = u => avatarHtml({ displayName: u.display_name, avatarColor: u.avatar_color, avatarUrl: u.avatar_url });
  async function loadStatus() {
    const res = await fetch('/api/status');
    if (!res.ok) return;
    const { posts } = await res.json();
    const feed = $('#statusFeed');
    // keep half-typed comments across live refreshes
    const drafts = {};
    feed.querySelectorAll('.comment-form input').forEach(i => { drafts[i.dataset.id] = [i.value, i === document.activeElement]; });
    feed.innerHTML = posts.length ? '' : '<p class="empty">No posts yet. Share the first one.</p>';
    posts.forEach(p => {
      const el = document.createElement('article');
      el.className = 'post';
      el.innerHTML = `
        <header>${miniAvatar(p.author)}<div data-uid="${p.author.id}"><div class="friend-name" data-who="${p.author.id}">${escapeHtml(p.author.display_name)}</div>
          <div class="friend-status">${new Date(p.created_at * 1000).toLocaleString()} · <i class="fas fa-${p.audience === 'friends' ? 'user-group' : 'earth-asia'}"></i></div></div>
          ${p.mine ? '<button class="icon-btn del" title="Delete"><i class="fas fa-trash"></i></button>' : ''}</header>
        ${p.text ? `<p class="post-text">${escapeHtml(p.text)}</p>` : ''}
        ${p.image_url ? `<img class="post-img" src="${escapeHtml(p.image_url)}" alt="" loading="lazy"/>` : ''}
        <div class="post-actions"><button class="like ${p.liked ? 'on' : ''}"><i class="fas fa-heart"></i> ${p.likes}</button>
          <span><i class="fas fa-comment"></i> ${p.comments.length}</span></div>
        ${p.comments.map(c => `<div class="comment"><b data-who="${c.author.id}">${escapeHtml(c.author.display_name)}</b> ${escapeHtml(c.text)}</div>`).join('')}
        <form class="comment-form"><input data-id="${p.id}" maxlength="300" placeholder="Write a comment..." /><button type="submit"><i class="fas fa-paper-plane"></i></button></form>`;
      const act = async (path, options) => { await fetch(`/api/status/${p.id}${path}`, options); loadStatus(); };
      el.querySelector('.like').onclick = () => act('/like', { method: 'POST' });
      const del = el.querySelector('.del');
      if (del) del.onclick = () => { if (confirm('Delete this post?')) act('', { method: 'DELETE' }); };
      const input = el.querySelector('.comment-form input');
      el.querySelector('.comment-form').onsubmit = (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        act('/comment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      };
      feed.appendChild(el);
      if (drafts[p.id]) { input.value = drafts[p.id][0]; if (drafts[p.id][1]) input.focus(); }
    });
  }
  $('#statusImage').onchange = (e) => { $('#statusFileName').textContent = e.target.files[0]?.name.slice(0, 16) || 'Photo'; };
  $('#statusForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#statusForm button[type="submit"]');
    const fd = new FormData();
    fd.append('text', $('#statusText').value);
    fd.append('audience', $('#statusAudience').value);
    if ($('#statusImage').files[0]) fd.append('image', $('#statusImage').files[0]);
    btn.disabled = true;
    try {
      const res = await fetch('/api/status', { method: 'POST', body: fd });
      if (!res.ok) toast((await res.json()).error || 'Post failed');
      else { $('#statusText').value = ''; $('#statusImage').value = ''; $('#statusFileName').textContent = 'Photo'; loadStatus(); }
    } catch { toast('Post failed'); }
    btn.disabled = false;
  };
  $('#miniRandomBtn').onclick = () => $('#randomChat').classList.toggle('mini');

  $$('.sticker-cat').forEach(cat => {
    cat.onclick = () => {
      if (cat.dataset.cat === 'adult' && !confirm('This pack has swearing and adult humor. Are you 18+?')) return;
      $$('.sticker-cat').forEach(c => c.classList.remove('active'));
      cat.classList.add('active');
      currentStickerCat = cat.dataset.cat;
      renderStickerGrid();
    };
  });
  $('#stickerClose').onclick = () => $('#stickerModal').classList.add('hidden');

  function sendSticker(emoji) {
    if (!lastStickerContext) return;
    const payload = `::sticker::${emoji}`;
    localStorage.setItem('recentStickers', JSON.stringify([emoji, ...recentStickers().filter(x => x !== emoji)].slice(0, 30)));
    if (lastStickerContext.target === 'random') {
      socket.emit('random:message', { roomId: lastStickerContext.roomId, content: payload });
    } else if (lastStickerContext.target === 'dm') {
      socket.emit('dm:send', { toUserId: lastStickerContext.toUserId, content: payload });
    }
    $('#stickerModal').classList.add('hidden');
  }

  // ========== REACTIONS (live, stored on server) ==========
  function buildReactionTrigger(msg) {
    const id = msg.id || `${msg.createdAt}-${msg.userId}`;
    return `
      <div class="reaction-trigger" data-msg-id="${id}">
        ${REACTIONS.slice(0, 6).map(e => `<button data-emoji="${e}">${e}</button>`).join('')}
      </div>
      <div class="msg-reactions" data-msg-id="${id}"></div>
    `;
  }
  function paintReactions(box, reactions) {
    box.innerHTML = reactions.filter(r => r.n).map(r =>
      `<span class="reaction-pill" data-emoji="${r.emoji}">${r.emoji} <span class="count">${r.n}</span></span>`).join('');
  }
  function bindReactionTrigger(el, msg, scope) {
    const box = el.querySelector('.msg-reactions');
    const send = (emoji) => socket.emit('react', { scope, msgId: msg.id, emoji, roomId: currentRandomRoom });
    el.querySelectorAll('.reaction-trigger button').forEach(b => b.onclick = () => send(b.dataset.emoji));
    box.onclick = (e) => { const p = e.target.closest('.reaction-pill'); if (p) send(p.dataset.emoji); };
    paintReactions(box, msg.reactions || []);
  }

  // ========== PLAYFUL CHAT (BANGLA) ==========
  $('#dmGameBtn').onclick = () => {
    if (!currentDmFriend) return;
    $('#inviteGameHint').textContent = `Invite ${currentDmFriend.displayName} to play:`;
    $('#inviteGameModal').classList.remove('hidden');
  };
  $('#inviteGameClose').onclick = () => $('#inviteGameModal').classList.add('hidden');
  $$('#inviteGameList button').forEach(b => b.onclick = () => {
    if (!currentDmFriend) return;
    if (b.dataset.game) { $('#inviteGameModal').classList.add('hidden'); return openSoloGame(b.dataset.game); }
    socket.emit('game:invite', { toUserId: currentDmFriend.id, gameType: b.dataset.type });
    $('#inviteGameModal').classList.add('hidden');
  });

  function applyTheme(theme) {
    const box = $('#dmMessages'), photo = theme.startsWith('data:');
    box.dataset.theme = photo ? 'photo' : theme;
    box.style.backgroundImage = photo ? `linear-gradient(#0006, #0006), url("${theme}")` : '';
  }
  $('#themePhoto').onchange = async e => {
    const file = e.target.files[0], friend = currentDmFriend;
    e.target.value = '';
    if (!file || !friend) return;
    try {
      const img = await createImageBitmap(file);
      const k = Math.min(1, 1000 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = img.width * k; cv.height = img.height * k;
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const theme = cv.toDataURL('image/jpeg', 0.7);
      if (theme.length > 700000) return toast('Photo is too large, try another');
      socket.emit('theme:set', { withUserId: friend.id, theme });
      $('#themeModal').classList.add('hidden');
    } catch { toast('Could not open that photo'); }
  };
  $('#chatPhoto').onchange = async e => {
    const file = e.target.files[0], friend = currentDmFriend;
    e.target.value = '';
    if (!file || !friend) return;
    const fd = new FormData(); fd.append('photo', file);
    try {
      const res = await fetch('/api/photo', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) return toast(data.error || 'Photo failed');
      socket.emit('dm:send', { toUserId: friend.id, content: `::photo::${data.url}` });
    } catch { toast('Photo failed'); }
  };
  $('#dmInput').addEventListener('keydown', e => { if (e.key === 'Escape') setReply(''); });
  $('#dmThemeBtn').onclick = () => currentDmFriend && $('#themeModal').classList.remove('hidden');
  $('#themeClose').onclick = () => $('#themeModal').classList.add('hidden');
  $$('#themeList button').forEach(b => b.onclick = () => {
    if (currentDmFriend) socket.emit('theme:set', { withUserId: currentDmFriend.id, theme: b.dataset.theme });
    $('#themeModal').classList.add('hidden');
  });

  $('#dmPlayfulBtn').onclick = () => {
    if (!currentDmFriend) return;
    $('#playfulHint').textContent = '';
    $('#playfulModal').classList.remove('hidden');
  };
  $('#playfulClose').onclick = () => $('#playfulModal').classList.add('hidden');
  $$('#playfulList button').forEach(b => b.onclick = () => {
    if (!currentDmFriend) return;
    const text = playfulMessage(b.dataset.type);
    socket.emit('dm:send', { toUserId: currentDmFriend.id, content: text });
    $('#playfulModal').classList.add('hidden');
  });

  const PLAYFUL_BANGLA = {
    truth: [
      'সত্য: তোমার সবচেয়ে লজ্জাজনক মুহূর্ত কোনটি?',
      'সত্য: এমন একটি গোপন কথা বলো যা কাউকে বলা হয়নি',
      'সত্য: তোমার সবচেয়ে বড় ভয় কী?',
      'সত্য: স্কুলে সবচেয়ে বেশি রাগ করেছিলে কার উপর?',
      'সত্য: তোমার জীবনের সবচেয়ে মজার ভুল কোনটি?',
      'সাহস: এখনই একটি সেলফি পাঠাও!',
      'সাহস: ১০ সেকেন্ডে উল্টো করে ABC বলো!',
      'সাহস: তোমার সবচেয়ে বেশি শোনা গানটি শেয়ার করো!',
      'সাহস: তোমার ফোনের সবচেয়ে মজার ছবিটি দেখাও!',
      'সাহস: ৫টি প্রাণীর ডাক অনুকরণ করো!'
    ],
    would: [
      'তুমি কোনটা বেছে নেবে: উড়তে পারা নাকি অদৃশ্য হতে পারা?',
      'তুমি কোনটা বেছে নেবে: কখনো ঘুমাবে না নাকি কখনো খাবে না?',
      'তুমি কোনটা বেছে নেবে: ভবিষ্যৎ জানা নাকি অতীত বদলানো?',
      'তুমি কোনটা বেছে নেবে: বিখ্যাত হওয়া নাকি ধনী হওয়া?',
      'তুমি কোনটা বেছে নেবে: সমুদ্র নাকি পাহাড়ে বেড়াতে যাবে?'
    ],
    never: [
      'আমি কখনোই বৃষ্টিতে নাচিনি',
      'আমি কখনোই সুশি খাইনি',
      'আমি কখনোই একা ঘুরতে যাইনি',
      'আমি কখনোই ভূতের গল্প বিশ্বাস করিনি',
      'আমি কখনোই রাত ৩টা পর্যন্ত জেগে থাকিনি'
    ],
    riddle: [
      'ধাঁধা: যত ছোট, তত বেশি দাম — কী?',
      'ধাঁধা: যা আছে কিন্তু দেখা যায় না — কী?',
      'ধাঁধা: যার মুখ আছে কিন্তু কথা বলে না — কী?',
      'ধাঁধা: যত এগোও, তত পিছিয়ে যাও — কী?',
      'ধাঁধা: সবচেয়ে মিষ্টি জিনিস যা কেউ চুরি করতে পারে না — কী?'
    ],
    compliment: [
      'তোমার হাসি সত্যিই সুন্দর!',
      'তোমার সাথে কথা বলতে খুব ভালো লাগে!',
      'তুমি বেশ মজার একজন!',
      'তোমার ভাইব এত সুন্দর, একটু তো ছড়িয়ে দাও!',
      'তুমি সত্যিকারের একজন ভালো বন্ধু!'
    ],
    joke: [
      'জোকস: ডাক্তার বললেন — প্রতিদিন হাঁটবেন। আমি টিভির রিমোট হাতে নিয়ে হাঁটতে শুরু করলাম!',
      'জোকস: বন্ধুকে বললাম — আমি ২ ঘণ্টা পড়েছি। বন্ধু বলল — কত পাতা? আমি বললাম — ২ পাতা!',
      'জোকস: মা বললেন — মোবাইল ছাড়ো। আমি বললাম — মা, এটা তো মোবাইল না, এটা আমার হার্টবিট!',
      'জোকস: শিক্ষক বললেন — ভবিষ্যতে কী হতে চাও? আমি বললাম — অদৃশ্য!',
      'জোকস: আমার GPA ৫.০ — গ্রেড পয়েন্ট অফ অ্যাটেনডেন্স!'
    ]
  };
  function playfulMessage(type) {
    return window.funBangla(type, PLAYFUL_BANGLA[type] || []);
  }

  // ========== PROFILE EDIT ==========
  $('#editProfileBtn').onclick = () => {
    $('#editDisplayName').value = me.displayName;
    $('#editBio').value = me.bio;
    $('#editInterests').value = me.interests;
    $('#editGender').value = me.gender;
    $('#editLocation').value = me.location || '';
    $('#editWebsite').value = me.website || '';
    $$('#colorPicker span').forEach(s => s.classList.toggle('selected', s.dataset.color === me.avatarColor));
    const preview = $('#editAvatarPreview');
    if (me.avatarUrl) preview.innerHTML = `<img src="${me.avatarUrl}"/>`;
    else preview.textContent = me.displayName[0].toUpperCase();
    preview.style.background = me.avatarColor;
    $('#editModal').classList.remove('hidden');
  };
  $('#editClose').onclick = () => $('#editModal').classList.add('hidden');
  $$('#colorPicker span').forEach(s => s.onclick = () => {
    $$('#colorPicker span').forEach(x => x.classList.remove('selected'));
    s.classList.add('selected');
    $('#editAvatarPreview').style.background = s.dataset.color;
  });
  $('#avatarFileInput').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const preview = $('#editAvatarPreview');
    const video = file.type.startsWith('video/');
    const m = document.createElement(video ? 'video' : 'img');
    if (video) Object.assign(m, { autoplay: true, loop: true, muted: true, playsInline: true, className: 'av-video' });
    m.src = URL.createObjectURL(file);
    preview.replaceChildren(m);
  };
  $('#editForm').onsubmit = async (e) => {
    e.preventDefault();
    const res = await fetch('/api/me', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: $('#editDisplayName').value.trim() || me.displayName,
        bio: $('#editBio').value.trim(),
        interests: $('#editInterests').value.trim(),
        gender: $('#editGender').value,
        location: $('#editLocation').value,
        website: $('#editWebsite').value,
        avatarColor: $('#colorPicker .selected')?.dataset.color || me.avatarColor
      })
    });
    const data = await res.json();
    if (!res.ok) { toast('Save failed'); return; }
    me = data.user;
    const fileInput = $('#avatarFileInput');
    if (fileInput.files && fileInput.files[0]) {
      const fd = new FormData();
      fd.append('t', $('#avFrame')?.value || 0);
      fd.append('avatar', fileInput.files[0]);
      const avRes = await fetch('/api/me/avatar', { method: 'POST', body: fd });
      const avData = await avRes.json();
      if (avRes.ok) me = avData.user;
      else toast(avData.error || 'Photo/video upload failed');
      fileInput.value = '';
      if (!avRes.ok) return;
    }
    updateProfileUI();
    $('#editModal').classList.add('hidden');
    toast('Profile updated!');
    document.dispatchEvent(new Event('profile:saved'));
  };

  // ========== SOLO GAMES ==========
  $$('.play-btn').forEach(b => b.onclick = () => openSoloGame(b.dataset.game));
  $('#gameClose').onclick = () => {
    $('#gameModal').classList.add('hidden');
    $('#gameContainer').innerHTML = '';
  };
  function openSoloGame(name) {
    if (name === 'fun') {
      if (!currentDmFriend) { showPane('chats'); toast('Pick a chat, then tap the button'); return; }
      $('#dmPlayfulBtn').click();
      return;
    }
    if (['rps', 'tictactoe', 'connect4', 'ludo', 'tap', 'bomb', 'bomber', 'puzzle', 'couple', 'penalty', 'boxing', 'race'].includes(name)) {
      if (!currentDmFriend) {
        showPane('chats'); toast('Pick a chat, then tap the button');
        return;
      }
      socket.emit('game:invite', { toUserId: currentDmFriend.id, gameType: name });
      return;
    }
    $('#gameModal').classList.remove('hidden');
    const c = $('#gameContainer'); c.innerHTML = '';
    fetch('/api/game/played', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    if (name === 'escape') window.Escape(c);
    if (name === 'reaction') startReaction(c);
    if (name === 'memory') startMemory(c);
    if (name === 'guess') startGuess(c);
    if (name === 'typing') startTyping(c);
  }
  function startReaction(c) {
    c.innerHTML = `
      <div class="game-wrap">
        <h3><i class="fas fa-bolt"></i> Reaction Test</h3>
        <p style="color:var(--text-dim);font-size:13px">Wait for GREEN, then click!</p>
        <div class="game-score" id="reactionScore">—</div>
        <button class="game-btn" id="reactionBtn">Start</button>
      </div>`;
    const btn = $('#reactionBtn'), scoreEl = $('#reactionScore');
    let state = 'idle', startTime = 0, timeout;
    $('#gameClose').addEventListener('click', () => clearTimeout(timeout), { once: true });
    btn.onclick = () => {
      if (state === 'idle') {
        state = 'waiting'; scoreEl.textContent = 'Wait...';
        btn.style.background = 'linear-gradient(135deg,#444,#333)';
        btn.textContent = 'Wait for green';
        timeout = setTimeout(() => {
          state = 'ready'; scoreEl.textContent = 'GO!';
          btn.style.background = 'linear-gradient(135deg,#5eff9e,#00c97a)';
          btn.textContent = 'CLICK NOW!';
          startTime = performance.now();
        }, 1000 + Math.random() * 3000);
      } else if (state === 'waiting') {
        clearTimeout(timeout); state = 'idle';
        scoreEl.textContent = 'Too soon! Try again';
        btn.style.background = '';
        btn.textContent = 'Start';
      } else if (state === 'ready') {
        const ms = Math.round(performance.now() - startTime);
        state = 'idle'; scoreEl.textContent = `${ms} ms`;
        btn.textContent = 'Play again';
        btn.style.background = '';
      }
    };
  }

  function startMemory(c) {
    const emojis = ['rocket','guitar','star','fish','heart','bolt','leaf','futbol'].map(n => `<i class="fas fa-${n}"></i>`);
    const deck = [...emojis, ...emojis].sort(() => Math.random() - 0.5);
    let flipped = [], matched = 0, moves = 0, lock = false;
    c.innerHTML = `
      <div class="game-wrap">
        <h3><i class="fas fa-brain"></i> Memory Match</h3>
        <p style="color:var(--text-dim);font-size:13px">Moves: <span id="memMoves">0</span></p>
        <div class="game-board" id="memBoard" style="grid-template-columns:repeat(4,1fr)"></div>
      </div>`;
    const board = $('#memBoard');
    deck.forEach((emoji) => {
      const card = document.createElement('div');
      card.className = 'memory-card'; card.textContent = '?';
      card.onclick = () => {
        if (lock || card.classList.contains('flipped') || card.classList.contains('matched')) return;
        card.classList.add('flipped'); card.innerHTML = emoji;
        flipped.push({ card, emoji });
        if (flipped.length === 2) {
          moves++; $('#memMoves').textContent = moves;
          if (flipped[0].emoji === flipped[1].emoji) {
            flipped.forEach(f => f.card.classList.add('matched'));
            flipped = []; matched++;
            if (matched === emojis.length) setTimeout(() => {
              toast(`Solved in ${moves} moves!`);
            }, 300);
          } else {
            lock = true;
            setTimeout(() => {
              flipped.forEach(f => { f.card.classList.remove('flipped'); f.card.textContent = '?'; });
              flipped = []; lock = false;
            }, 700);
          }
        }
      };
      board.appendChild(card);
    });
  }

  function startGuess(c) {
    const secret = Math.floor(Math.random() * 100) + 1;
    let attempts = 0;
    c.innerHTML = `
      <div class="game-wrap">
        <h3><i class="fas fa-dice"></i> Number Guess</h3>
        <p style="color:var(--text-dim);font-size:13px">Guess 1–100</p>
        <div class="game-score" id="guessHint">—</div>
        <div style="display:flex;gap:10px;justify-content:center;margin-top:12px">
          <input type="number" id="guessInput" class="guess-input" min="1" max="100" />
          <button class="game-btn" id="guessBtn" style="margin:0">Guess</button>
        </div>
        <p style="margin-top:12px;color:var(--text-dim);font-size:13px">Attempts: <span id="guessAtt">0</span></p>
      </div>`;
    $('#guessInput').onkeydown = (e) => { if (e.key === 'Enter') $('#guessBtn').click(); };
    $('#guessBtn').onclick = () => {
      if ($('#guessBtn').disabled) return;
      const v = parseInt($('#guessInput').value);
      if (!v || v < 1 || v > 100) return;
      attempts++; $('#guessAtt').textContent = attempts;
      if (v === secret) {
        $('#guessHint').textContent = `Correct! (${attempts} tries)`;
        $('#guessBtn').disabled = true;
      } else if (v < secret) $('#guessHint').textContent = 'Higher';
      else $('#guessHint').textContent = 'Lower';
      $('#guessInput').value = '';
    };
  }

  function startTyping(c) {
    const phrases = [
      'The quick brown fox jumps over the lazy dog',
      'Programming is the art of telling another human what one wants the computer to do',
      'Never gonna give you up never gonna let you down',
      'Simplicity is the ultimate sophistication'
    ];
    const phrase = phrases[Math.floor(Math.random() * phrases.length)];
    c.innerHTML = `
      <div class="game-wrap">
        <h3><i class="fas fa-keyboard"></i> Typing Speed</h3>
        <div class="type-text">${phrase}</div>
        <input type="text" id="typeInput" class="type-input" placeholder="Start typing..." />
        <p style="margin-top:12px;color:var(--text-dim);font-size:13px">WPM: <span id="typeWpm">—</span></p>
        <button class="game-btn" id="typeRestart">New phrase</button>
      </div>`;
    const input = $('#typeInput');
    let startTime = null; input.focus();
    input.oninput = () => {
      if (!startTime) startTime = performance.now();
      if (input.value === phrase) {
        const elapsed = (performance.now() - startTime) / 1000;
        const wpm = Math.round((phrase.split(' ').length / elapsed) * 60);
        $('#typeWpm').textContent = wpm;
        input.disabled = true;
        toast(`${wpm} WPM!`);
      }
    };
    $('#typeRestart').onclick = () => startTyping(c);
  }

  // ========== LIVE 1v1 ==========
  function openLiveGame(state, myIdx) {
    $('#liveGameModal').classList.remove('hidden');
    renderLiveGame(state, myIdx);
  }
  function closeLiveGame() {
    if (currentGameRoomId) socket.emit('game:leave', { roomId: currentGameRoomId });
    $('#liveGameModal').classList.add('hidden');
    $('#liveGameContainer').innerHTML = '';
    currentGameRoomId = null;
  }
  $('#liveGameClose').onclick = closeLiveGame;

  const GAMES = {
    rps: ['Rock Paper Scissors', 'hand-scissors'], tictactoe: ['Tic-Tac-Toe', 'hashtag'],
    connect4: ['Connect Four', 'circle-dot'], ludo: ['Ludo Race', 'dice-d20'],
    tap: ['Tug of War', 'hand-pointer'], bomber: ['Bomber Friends', 'burst'],
    puzzle: ['Puzzle Race', 'puzzle-piece'], couple: ['Couple Match', 'heart'], bomb: ['Number Bomb', 'bomb'],
    penalty: ['Penalty Shootout', 'futbol'], boxing: ['Boxing Match', 'hand-fist'], race: ['Turbo Race 3D', 'flag-checkered']
  };
  function renderLiveGame(state, myIdx) {
    const c = $('#liveGameContainer');
    const meP = state.players[myIdx];
    const oppP = state.players[1 - myIdx];
    const myTurn = state.turn === myIdx;
    if (state.type === 'race' && !state.ended) {
      const room = currentGameRoomId;
      window.Race(room, state, myIdx, c, move => socket.emit('game:move', { roomId: room, move }));
      return;
    }
    let boardHTML = '';

    if (state.type === 'tictactoe') {
      boardHTML = `<div class="ttt-board">${state.board.map((cell, i) => `
        <div class="ttt-cell ${cell || ''} ${cell ? 'taken' : ''}" data-cell="${i}">${cell || ''}</div>
      `).join('')}</div>`;
    } else if (state.type === 'connect4') {
      boardHTML = `<div class="c4-board">${state.board.map((row) => row.map((cell, c2) => `
        <div class="c4-cell ${cell || ''} ${cell ? 'taken' : ''}" data-col="${c2}"></div>
      `).join('')).join('')}</div>`;
    } else if (state.type === 'rps') {
      const myPick = state.meta.picks[myIdx];
      boardHTML = `
        <div class="rps-score">
          <span>You: <b>${state.meta.scores[myIdx]}</b></span>
          <span>${escapeHtml(oppP.displayName)}: <b>${state.meta.scores[1 - myIdx]}</b></span>
        </div>
        <p style="color:var(--text-dim);font-size:13px">Round ${state.meta.round} · First to 3</p>
        <div class="rps-choices">
          <div class="rps-choice ${myPick === 'rock' ? 'picked' : ''}" data-pick="rock"></div>
          <div class="rps-choice ${myPick === 'paper' ? 'picked' : ''}" data-pick="paper"></div>
          <div class="rps-choice ${myPick === 'scissors' ? 'picked' : ''}" data-pick="scissors"></div>
        </div>
        <p style="font-size:12px;color:var(--text-dim)">${myPick ? 'Waiting for opponent...' : 'Pick your move!'}</p>
      `;
    } else if (state.type === 'ludo') {
      const pos = state.meta.positions;
      boardHTML = `
        <div class="ludo-track">
          <div style="text-align:center">
            <div style="font-size:11px;color:var(--text-dim)">You</div>
            <div style="font-weight:700">${pos[myIdx]}</div>
          </div>
          <div class="ludo-lane">
            <div class="ludo-token" style="left:${Math.min(pos[myIdx] * 2, 100)}%;background:${meP.avatarColor}"></div>
          </div>
        </div>
        <div class="ludo-track">
          <div style="text-align:center">
            <div style="font-size:11px;color:var(--text-dim)">${escapeHtml(oppP.displayName)}</div>
            <div style="font-weight:700">${pos[1 - myIdx]}</div>
          </div>
          <div class="ludo-lane">
            <div class="ludo-token" style="left:${Math.min(pos[1 - myIdx] * 2, 100)}%;background:${oppP.avatarColor}"></div>
          </div>
        </div>
        ${myTurn ? `<button class="game-btn" id="rollDiceBtn">Roll dice</button>` : '<p style="color:var(--text-dim)">Waiting for opponent...</p>'}
      `;
    }

    if (state.type === 'tap') {
      const toMe = (myIdx === 0 ? -1 : 1) * state.meta.pull; // + means I'm winning
      boardHTML = `<div class="tug"><span>You</span><b style="left:${50 - toMe * 2.25}%"></b><span></span></div>
        ${state.ended ? '' : '<button class="game-btn tap-btn" id="tapBtn">TAP!</button>'}`;
    } else if (state.type === 'bomb') {
      const { low, high, boom } = state.meta;
      boardHTML = state.ended ? `<div class="boom">${boom}</div>` : `<div class="bomb"></div>
        <p>${low} – ${high}</p>${state.turn === myIdx ? `<input id="bombNum" type="number" inputmode="numeric" min="${low}" max="${high}"/>
        <button class="game-btn" id="bombBtn">Pick</button>` : '<p>Waiting for opponent...</p>'}`;
    }

    if (state.type === 'bomber') {
      const { pos, bombs, fire } = state.meta;
      boardHTML = `<p>You are · blast reaches 2 squares</p><div class="bm">${state.board.map((v, i) =>
        `<i class="${fire.includes(i) ? 'fire' : v === 2 ? 'wall' : ''}">${pos[myIdx] === i ? '' : pos[1 - myIdx] === i ? '' : bombs.includes(i) ? '' : fire.includes(i) ? '' : v === 1 ? '' : ''}</i>`).join('')}</div>
        ${state.ended ? '' : `<div class="pad">${[['up', ''], ['left', ''], ['drop', ''], ['right', ''], ['down', '']].map(([d, e]) => `<button class="${d}" data-d="${d}">${e}</button>`).join('')}</div>`}`;
    } else if (state.type === 'puzzle') {
      const [mine, theirs] = [myIdx, 1 - myIdx].map(p => state.meta.boards[p]);
      boardHTML = `<p>Order 1–8 first! Opponent: ${theirs.filter((v, i) => v === i + 1).length}/8</p>
        <div class="pz">${mine.map((v, i) => `<button data-t="${i}" class="${v ? '' : 'gap'}">${v || ''}</button>`).join('')}</div>`;
    } else if (state.type === 'couple') {
      const { q, i, picks, match, last } = state.meta;
      boardHTML = state.ended ? `<div class="boom">${match * 20}%</div><p>${match}/${q.length} মিলেছে</p>`
        : `<p>${last}</p><h4>${i + 1}/${q.length}: ${q[i][0]}</h4>${picks[myIdx] ? '<p>সঙ্গীর উত্তরের অপেক্ষা…</p>'
        : [1, 2].map(n => `<button class="game-btn" data-c="${n}">${q[i][n]}</button>`).join('')}`;
    }

    const winnerText = state.type === 'couple' ? '' : state.ended
      ? (state.winner === -1 ? 'Draw!' :
         state.winner === myIdx ? 'You win!' : `${escapeHtml(oppP.displayName)} wins`)
      : '';

    if (window.Arena[state.type]) boardHTML = window.Arena[state.type](state, myIdx);

    c.innerHTML = `
      <div class="live-game">
        <h3><i class="fas fa-${GAMES[state.type][1]}"></i> ${GAMES[state.type][0]}</h3>
        <div class="players">
          <div class="player ${state.turn === myIdx && !state.ended ? 'active' : ''} ${state.ended && state.winner === myIdx ? 'winner' : ''}">
            <div class="avatar" style="background:${meP.avatarColor}">${meP.avatarUrl ? `<img src="${meP.avatarUrl}"/>` : meP.displayName[0].toUpperCase()}</div>
            <span>You</span>
          </div>
          <div style="display:flex;align-items:center;font-size:12px;color:var(--text-dim)">vs</div>
          <div class="player ${state.turn === 1 - myIdx && !state.ended ? 'active' : ''} ${state.ended && state.winner === 1 - myIdx ? 'winner' : ''}">
            <div class="avatar" style="background:${oppP.avatarColor}">${oppP.avatarUrl ? `<img src="${oppP.avatarUrl}"/>` : oppP.displayName[0].toUpperCase()}</div>
            <span>${escapeHtml(oppP.displayName)}</span>
          </div>
        </div>
        ${boardHTML}
        ${winnerText ? `<div class="game-score">${winnerText}</div>` : ''}
        ${state.ended && (state.winner === myIdx || (state.type === 'couple' && state.meta.match >= Math.ceil(state.meta.q.length / 2))) ? '<div class="confetti"></div>' : ''}
      </div>
    `;
    window.G3?.(currentGameRoomId, state, myIdx, c, move => socket.emit('game:move', { roomId: currentGameRoomId, move }));
    const confettiBox = c.querySelector('.confetti');
    if (confettiBox) {
      const colors = ['#6b8aff', '#ff6b9d', '#6bffb8', '#ffd77a', '#b86bff'];
      for (let i = 0; i < 24; i++) {
        const piece = document.createElement('i');
        piece.style.left = Math.random() * 100 + '%';
        piece.style.background = colors[i % colors.length];
        piece.style.animationDelay = (Math.random() * 0.3) + 's';
        confettiBox.appendChild(piece);
      }
    }

    const send = move => socket.emit('game:move', { roomId: currentGameRoomId, move });
    c.querySelectorAll('[data-mv]').forEach(b => b.onpointerdown = () => send(JSON.parse(b.dataset.mv)));
    c.querySelectorAll('[data-d]').forEach(b => b.onpointerdown = () => send(b.dataset.d === 'drop' ? { drop: true } : { dir: b.dataset.d }));
    c.querySelectorAll('[data-t]').forEach(b => b.onclick = () => send({ tile: +b.dataset.t }));
    c.querySelectorAll('[data-c]').forEach(b => b.onclick = () => send({ pick: +b.dataset.c, q: state.meta.i }));
    const tapBtn = c.querySelector('#tapBtn');
    if (tapBtn) tapBtn.onpointerdown = () => socket.emit('game:move', { roomId: currentGameRoomId, move: {} });
    const bombBtn = c.querySelector('#bombBtn');
    if (bombBtn) bombBtn.onclick = () => socket.emit('game:move', { roomId: currentGameRoomId, move: { n: Number(c.querySelector('#bombNum').value) } });

    if (state.type === 'tictactoe') {
      c.querySelectorAll('.ttt-cell').forEach(cell => {
        cell.onclick = () => {
          if (!myTurn || state.ended || cell.classList.contains('taken')) return;
          socket.emit('game:move', { roomId: currentGameRoomId, move: { cell: +cell.dataset.cell } });
        };
      });
    } else if (state.type === 'connect4') {
      c.querySelectorAll('.c4-cell').forEach(cell => {
        cell.onclick = () => {
          if (!myTurn || state.ended) return;
          socket.emit('game:move', { roomId: currentGameRoomId, move: { col: +cell.dataset.col } });
        };
      });
    } else if (state.type === 'rps') {
      c.querySelectorAll('.rps-choice').forEach(el => {
        el.onclick = () => {
          if (state.ended || state.meta.picks[myIdx]) return;
          socket.emit('game:move', { roomId: currentGameRoomId, move: { pick: el.dataset.pick } });
        };
      });
    } else if (state.type === 'ludo') {
      const rollBtn = c.querySelector('#rollDiceBtn');
      if (rollBtn) rollBtn.onclick = () => {
        if (!myTurn || state.ended) return;
        socket.emit('game:move', { roomId: currentGameRoomId, move: {} });
      };
    }
  }

  // ========== UTIL ==========
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, ch =>
      ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[ch]));
  }
  function formatTime(ts) {
    return new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  window.toast = toast; // premium.js uses it too
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
  }

  // close the developer-info popover when tapping elsewhere
  document.addEventListener('click', (e) => {
    document.querySelectorAll('.dev-chip[open]').forEach(chip => {
      if (!chip.contains(e.target)) chip.removeAttribute('open');
    });
  });

  checkAuth();
})();
