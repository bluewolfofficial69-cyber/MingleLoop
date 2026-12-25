// True 3D views for board and arena games. If 3D is unavailable the 2D view stays.
(() => {
  let gl, scene, cam, world, key = '', prev = {}, anims = [], t0 = 0, onTap = null;
  const cache = {};
  const geo = (k, make) => cache[k] || (cache[k] = make());
  const mat = c => cache['m' + c] || (cache['m' + c] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.15 }));
  const add = (g, color, x, y, z, parent = world) => { const m = new THREE.Mesh(g, mat(color)); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
  const box = (a, b, c) => geo(`b${a},${b},${c}`, () => new THREE.BoxGeometry(a, b, c));
  const ball = r => geo('s' + r, () => new THREE.SphereGeometry(r, 24, 18));
  const tube = (r, h) => geo(`c${r},${h}`, () => new THREE.CylinderGeometry(r, r, h, 28));
  const ring = () => geo('o', () => new THREE.TorusGeometry(0.32, 0.09, 12, 32));
  const group = (x, y, z, parent = world) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

  // blocky toy-style character
  function person(shirt, glove, x, z, parent = world) {
    const g = group(x, 0, z, parent), skin = '#f2c14e';
    const limb = (px, py, color, len, hand) => {
      const p = group(px, py, 0, g);
      add(box(0.26, len, 0.28), color, 0, -len / 2, 0, p);
      if (hand) add(box(0.36, 0.34, 0.38), hand, 0, -len, 0, p);
      return p;
    };
    g.legs = [-0.16, 0.16].map(px => limb(px, 0.75, '#1e3a8a', 0.75));
    g.body = add(box(0.66, 0.75, 0.36), shirt, 0, 1.13, 0, g);
    g.arms = [-0.47, 0.47].map(px => limb(px, 1.45, skin, 0.7, glove));
    add(box(0.48, 0.46, 0.46), skin, 0, 1.76, 0, g);
    add(box(0.52, 0.14, 0.5), '#2b1b17', 0, 2.04, 0, g);
    [-0.11, 0.11].forEach(px => add(box(0.07, 0.09, 0.02), '#111111', px, 1.8, 0.24, g));
    add(box(0.2, 0.04, 0.02), '#111111', 0, 1.65, 0.24, g);
    return g;
  }
  window.Blocky = (parent, shirt, x, z) => person(shirt, null, x, z, parent);

  // number painted on a tile or dice face
  const face = text => cache['t' + text] || (cache['t' + text] = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'); x.fillStyle = '#f8fafc'; x.fillRect(0, 0, 128, 128);
    x.fillStyle = '#1e1b4b'; x.font = 'bold 76px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 64, 68);
    return new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(c) });
  })());
  const clamp = v => Math.min(1, v);

  const builders = {
    penalty(s, me) {
      const { last, kick, goals } = s.meta, shooter = last ? (kick - 1) % 2 : 0, fresh = last && prev.kick !== undefined && prev.kick !== kick;
      const X = { left: -2, center: 0, right: 2 };
      add(box(10, 0.3, 10), '#2f8f46', 0, -0.15, 0);
      [-3, 3].forEach(x => add(box(0.16, 2.4, 0.16), '#ffffff', x, 1.2, -3));
      add(box(6.16, 0.16, 0.16), '#ffffff', 0, 2.4, -3);
      const keeper = person('#f59e0b', '#fde047', 0, -2.7), striker = person('#ef4444', null, -0.7, 2.6);
      striker.rotation.y = Math.PI;
      const b = add(ball(0.28), '#ffffff', 0, 0.28, 1.6);
      if (last) anims.push(t => {
        const k = fresh ? clamp(t * 1.4) : 1, side = X[last.dive];
        keeper.position.set(side * k, last.dive === 'center' ? Math.sin(k * Math.PI) * 0.5 : 0.25 * k, -2.7);
        keeper.rotation.z = -Math.sign(side) * k * 1.1;
        b.position.set(X[last.shot] * k, 0.28 + Math.sin(k * Math.PI) * 0.8 + (last.goal ? 0.5 : 0.9) * k, 1.6 - (last.goal ? 4.8 : 3.9) * k);
        striker.legs[1].rotation.x = fresh ? -Math.sin(clamp(t * 3) * Math.PI) * 1.4 : 0;
      });
      return [0, 3.6, 7, 0, 1, -1, `Goals: you ${goals[me]}, friend ${goals[1 - me]}${last ? (last.goal ? ' | Goal!' : ' | Saved!') : ''}`];
    },
    tap(s, me) {
      const x = (me === 0 ? 1 : -1) * s.meta.pull * 0.1, moved = prev.pull !== undefined && prev.pull !== s.meta.pull;
      add(box(10, 0.3, 4), '#65a30d', 0, -0.15, 0); add(box(0.12, 0.05, 3), '#ffffff', 0, 0.03, 0);
      const rope = add(box(3.4, 0.1, 0.1), '#92400e', x, 1.1, 0); add(box(0.2, 0.45, 0.14), '#ef4444', 0, -0.2, 0, rope);
      [-1, 1].forEach(dir => {
        const g = person(dir < 0 ? '#2563eb' : '#f97316', null, x + dir * 2, 0); g.rotation.y = -dir * Math.PI / 2;
        g.arms.forEach(a => { a.rotation.x = -1.3; });
        anims.push(t => { g.rotation.z = dir * -(0.22 + (moved ? Math.sin(clamp(t * 4) * Math.PI) * 0.18 : 0)); });
      });
      return [0, 3, 8, 0, 0.9, 0, 'You are blue, on the left'];
    },
    ludo(s, me) {
      const { positions: p, dice } = s.meta, was = prev.positions || p, roll = String(was) !== String(p);
      add(box(12, 0.3, 5), '#166534', 0, -0.15, 0); add(box(0.15, 0.05, 4), '#ffffff', 5, 0.03, 0);
      [me, 1 - me].forEach((who, lane) => {
        const at = n => -5 + Math.min(n, 50) * 0.2, z = lane * 1.8 - 0.4;
        add(box(10.4, 0.05, 0.8), '#fbbf24', 0, 0.02, z);
        const g = person(lane ? '#f97316' : '#2563eb', null, at(p[who]), z); g.scale.setScalar(0.65); g.rotation.y = Math.PI / 2;
        if (was[who] !== p[who]) anims.push(t => {
          const k = clamp(t); g.position.x = at(was[who]) + (at(p[who]) - at(was[who])) * k;
          g.legs.concat(g.arms).forEach((l, i) => { l.rotation.x = k < 1 ? Math.sin(t * 22) * (i % 3 ? -0.9 : 0.9) : 0; });
        });
      });
      const d = new THREE.Mesh(box(1, 1, 1), face(String(dice || 1))); d.position.set(0, 1.6, -1.8); world.add(d);
      if (roll) anims.push(t => { const k = 1 - clamp(t * 1.2); d.rotation.set(k * 9, k * 7, 0); });
      return [0, 7, 8.6, 0, 0, 0, `You ${p[me]} / 50, friend ${p[1 - me]} / 50`];
    },
    rps(s, me) {
      const { picks, last, scores, round } = s.meta, show = last && !picks[me], fresh = show && prev.round !== undefined && prev.round !== round;
      [me, 1 - me].forEach((who, i) => {
        const pick = show ? last[who] : (i ? 'rock' : picks[me] || 'rock'), dir = i ? -1 : 1, h = group(-dir * 1.6, 1, 0);
        h.rotation.z = -dir * Math.PI / 2; const skin = i ? '#d98e5f' : '#f2c14e';
        add(box(0.9, 0.8, 0.5), skin, 0, 0, 0, h); add(box(0.6, 0.8, 0.4), i ? '#f97316' : '#2563eb', 0, -0.8, 0, h);
        if (pick === 'paper') [-0.33, -0.11, 0.11, 0.33].forEach(x => add(box(0.19, 0.9, 0.24), skin, x, 0.8, 0, h));
        if (pick === 'scissors') [-1, 1].forEach(k => { add(box(0.22, 1, 0.26), skin, k * 0.3, 0.8, 0, h).rotation.z = -k * 0.28; });
        if (fresh) anims.push(t => { h.position.y = 1 + (t < 0.6 ? Math.abs(Math.sin(t * 15)) * 0.7 : 0); });
      });
      return [0, 2, 6, 0, 1, 0, `Round ${round} | You ${scores[me]} : ${scores[1 - me]} Friend`];
    },
    bomb(s) {
      const { low, high, boom } = s.meta;
      add(box(8, 0.3, 6), '#334155', 0, -0.15, 0);
      const hero = person('#2563eb', null, -2.2, 0.5); hero.rotation.y = 0.7;
      const size = 1 + (1 - (high - low) / 99) * 0.8, g = group(0.8, 0.8, 0);
      if (!s.ended) {
        add(ball(0.75), '#111827', 0, 0, 0, g); add(tube(0.09, 0.5), '#a16207', 0, 0.9, 0, g);
        const spark = add(ball(0.16), '#fbbf24', 0, 1.2, 0, g);
        anims.push((t, now) => { g.scale.setScalar(size * (1 + Math.sin(now / 90) * 0.04)); spark.visible = Math.sin(now / 30) > 0; });
      } else {
        const bits = [...Array(24)].map((_, i) => add(ball(0.3), i % 2 ? '#f97316' : '#fde047', 0, 0, 0, g));
        anims.push(t => { bits.forEach((m, i) => { const r = clamp(t * 1.5) * 2.4; m.position.set(Math.cos(i * 2.4) * r, Math.sin(i * 1.7) * r * 0.6 + r * 0.3, Math.sin(i * 2.4) * r * 0.6); m.scale.setScalar(Math.max(0.01, 1 - t * 0.7)); }); hero.rotation.z = clamp(t * 3) * 1.4; });
      }
      return [0, 3.2, 6.5, 0, 0.8, 0, s.ended ? `Boom at ${boom}` : `The secret number is between ${low} and ${high}`];
    },
    puzzle(s, me, send) {
      const b = s.meta.boards[me];
      add(box(4.8, 0.3, 4.8), '#1e1b4b', 0, -0.2, 0);
      b.forEach((n, i) => {
        if (!n) return;
        const at = j => [(j % 3 - 1) * 1.5, (Math.floor(j / 3) - 1) * 1.5], [x, z] = at(i);
        const tile = new THREE.Mesh(box(1.4, 0.45, 1.4), face(String(n))); tile.position.set(x, 0.2, z); tile.userData.move = { tile: i }; world.add(tile);
        const from = prev.boards ? prev.boards[me].indexOf(n) : i;
        if (from !== i) { const [a, c] = at(from); anims.push(t => { const k = clamp(t * 6); tile.position.set(a + (x - a) * k, 0.2, c + (z - c) * k); }); }
      });
      onTap = send;
      return [0, 6.4, 3.6, 0, 0, 0.2, `Friend has ${s.meta.boards[1 - me].filter((n, i) => n === i + 1).length} of 8 tiles in place`];
    },
    tictactoe(s, me, send) {
      add(box(4.8, 0.3, 4.8), '#1e293b', 0, -0.2, 0);
      s.board.forEach((v, i) => {
        const x = (i % 3 - 1) * 1.5, z = (Math.floor(i / 3) - 1) * 1.5;
        add(box(1.35, 0.15, 1.35), '#475569', x, 0.02, z).userData.move = { cell: i };
        if (!v) return;
        const p = group(x, 0.3, z);
        if (v === 'X') [1, -1].forEach(k => { add(box(1.05, 0.22, 0.22), '#38bdf8', 0, 0, 0, p).rotation.y = k * Math.PI / 4; });
        else { const o = add(ring(), '#fb7185', 0, 0, 0, p); o.rotation.x = Math.PI / 2; o.scale.set(1.3, 1.3, 1.3); }
        if (prev.board && !prev.board[i]) anims.push(t => { p.position.y = 0.3 + 4 * Math.max(0, 1 - t * 3); });
      });
      onTap = send;
      return [0, 6, 4, 0, 0, 0, 'Tap a square'];
    },
    connect4(s, me, send) {
      add(box(7.4, 0.4, 1.2), '#1e3a8a', 0, -0.2, 0);
      s.board.forEach((row, r) => row.forEach((v, c) => {
        const x = c - 3, y = 5.5 - r;
        const rim = add(ring(), '#2563eb', x, y, 0.2); rim.scale.set(1.25, 1.25, 1.25); rim.userData.move = { col: c };
        const d = add(tube(0.4, 0.25), v === 'R' ? '#ef4444' : v === 'Y' ? '#facc15' : '#0f172a', x, y, v ? 0 : -0.3);
        d.rotation.x = Math.PI / 2; d.userData.move = { col: c };
        if (v && prev.board && !prev.board[r][c]) anims.push(t => { d.position.y = y + (7 - y) * Math.max(0, 1 - t * 2.5); });
      }));
      onTap = send;
      return [0, 3.5, 8.5, 0, 3, 0, 'Tap a column'];
    },
    bomber(s, me) {
      const at = i => [i % 9 - 4, Math.floor(i / 9) - 4];
      add(box(9.2, 0.4, 9.2), '#3f8f46', 0, -0.2, 0);
      s.board.forEach((v, i) => { if (v) add(box(0.9, v === 2 ? 1 : 0.8, 0.9), v === 2 ? '#64748b' : '#b45309', at(i)[0], 0.45, at(i)[1]); });
      s.meta.pos.forEach((p, i) => {
        const [x, z] = at(p), [a, b] = at(prev.pos ? prev.pos[i] : p);
        const g = person(i === me ? '#2563eb' : '#f97316', null, x, z); g.scale.setScalar(0.62);
        if (a !== x || b !== z) anims.push(t => {
          const k = Math.min(1, t * 7);
          g.position.set(a + (x - a) * k, 0, b + (z - b) * k);
          g.legs.forEach((l, j) => { l.rotation.x = k < 1 ? Math.sin(t * 30 + j * Math.PI) : 0; });
        });
      });
      s.meta.bombs.forEach(p => {
        if (p === null) return;
        const g = group(at(p)[0], 0.35, at(p)[1]);
        add(ball(0.32), '#111827', 0, 0, 0, g); const spark = add(ball(0.09), '#fbbf24', 0.2, 0.38, 0, g);
        anims.push(t => { g.scale.setScalar(1 + Math.sin(t * 14) * 0.1); spark.visible = Math.sin(t * 40) > 0; });
      });
      s.meta.fire.forEach(p => {
        const f = add(ball(0.55), '#f97316', at(p)[0], 0.4, at(p)[1]);
        anims.push(t => { f.scale.setScalar(Math.max(0.001, Math.sin(Math.min(1, t * 1.6) * Math.PI) * 1.2)); });
      });
      return [0, 10, 6.5, 0, 0, 0.5, 'You are blue'];
    },
    boxing(s, me) {
      add(box(7, 0.4, 5), '#cbd5e1', 0, -0.2, 0);
      [-3.4, 3.4].forEach(x => [-2.4, 2.4].forEach(z => add(tube(0.12, 2), '#e11d48', x, 1, z)));
      [0.8, 1.3, 1.8].forEach(y => add(box(6.8, 0.06, 0.06), '#e11d48', 0, y, -2.4));
      const ev = s.meta.ev, fresh = ev && ev.n !== prev.n;
      [me, 1 - me].forEach((who, side) => {
        const dir = side ? -1 : 1, home = -dir * 0.85;
        const g = person(side ? '#f97316' : '#2563eb', side ? '#22c55e' : '#ef4444', home, 0);
        g.rotation.y = dir * Math.PI / 2;
        anims.push((t, now) => {
          const k = Math.sin(Math.min(1, t * 3) * Math.PI);
          g.position.y = Math.sin(now / 180 + side) * 0.04;
          g.arms.forEach(a => { a.rotation.x = -0.9; });
          if (fresh && ev.kind === 'block' && ev.by === who && t < 0.7) g.arms.forEach(a => { a.rotation.x = -2.4; });
          if (fresh && ev.kind === 'punch') {
            if (ev.by === who) { g.arms[1].rotation.x = -0.9 - k * 0.8; g.position.x = home + dir * k * 0.45; }
            else if (!ev.blocked) { g.rotation.z = dir * k * 0.35; g.position.x = home - dir * k * 0.35; }
          }
          if (s.ended && s.winner !== who) { g.rotation.z = dir * Math.min(1.5, t * 3); g.position.y = 0.1; }
        });
      });
      return [0, 2.8, 5.2, 0, 1.1, 0, `Health: you ${s.meta.hp[me]}, friend ${s.meta.hp[1 - me]}`];
    }
  };

  function init() {
    gl = new THREE.WebGLRenderer({ antialias: false, alpha: true });
    gl.shadowMap.enabled = false;
    scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(48, 1, 0.1, 100);
    scene.add(new THREE.HemisphereLight('#ffffff', '#334155', 0.85));
    const sun = new THREE.DirectionalLight('#ffffff', 0.7); sun.position.set(4, 10, 6); sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
    scene.add(sun);
    gl.domElement.className = 'g3';
    gl.domElement.addEventListener('pointerdown', e => {
      if (!onTap) return;
      const r = gl.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera({ x: (e.clientX - r.left) / r.width * 2 - 1, y: 1 - (e.clientY - r.top) / r.height * 2 }, cam);
      const hit = ray.intersectObjects(world.children, true).find(h => h.object.userData.move);
      if (hit) onTap(hit.object.userData.move);
    });
    const loop = now => {
      requestAnimationFrame(loop);
      if (!gl.domElement.offsetParent || document.hidden || now - (loop.last || 0) < 30) return;
      loop.last = now;
      anims.forEach(f => f((now - t0) / 1000, now));
      gl.render(scene, cam);
    };
    requestAnimationFrame(loop);
  }

  window.G3 = (room, state, me, host, send) => {
    const build = builders[state.type], flat = host.querySelector('.arena, .ttt-board, .c4-board') || host.querySelector('[data-t]')?.parentElement;
    if (!build || !flat || !window.THREE) return;
    try { if (!gl) init(); } catch { return; }
    if (room !== key) { key = room; prev = {}; }
    flat.style.display = 'none'; flat.after(gl.domElement);
    const dice2d = host.querySelector('.dice-box'); if (dice2d) dice2d.style.display = 'none';
    const w = Math.min(host.clientWidth || 320, 420);
    gl.setSize(w, w * 0.85); gl.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    cam.aspect = 1 / 0.85; cam.updateProjectionMatrix();
    if (world) scene.remove(world);
    world = new THREE.Group(); scene.add(world);
    anims = []; onTap = null; t0 = performance.now();
    const [x, y, z, a, b, c, text] = build(state, me, send);
    const caption = document.createElement('p'); caption.className = 'race-hud'; caption.textContent = text; gl.domElement.after(caption);
    cam.position.set(x, y, z); cam.lookAt(a, b, c);
    prev = JSON.parse(JSON.stringify({ ...state.meta, board: state.board, n: state.meta.ev?.n }));
  };
})();
