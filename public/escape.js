// Escape the Lab: an original 3D story game with three levels.
(() => {
  const LEVELS = [
    ['You wake up locked in a lab. Take the keycard and slip past the guard.', ['#########', '#P......#', '#.#####.#', '#.#K....#', '#.#####.#', '#...G...#', '####D####']],
    ['The alarm is on. A laser blocks the hall: cross it while it is off.', ['#########', '#K..#..P#', '#.#.#.#.#', '#.#G..#.#', '#.###.#.#', '#...L...#', '#.#####.#', '#...G...#', '####D####']],
    ['Last floor. Two guards stand between you and the way out.', ['#########', '#P..#..V#', '#.#.L.#.#', '#.#.#.#.#', '#.#...#.#', '#.##L##.#', '#...G...#', '###.#####', '#K..L..D#', '#########']]
  ];
  window.Escape = host => {
    host.innerHTML = '<div class="live-game"><h3>Escape the Lab</h3><p class="esc-story"></p><p class="esc-hud"></p><div class="esc-view"></div><div class="esc-pad">' +
      ['up', 'left', 'down', 'right'].map(d => `<button class="game-btn ${d}" data-k="${d}" aria-label="${d}"><i class="fas fa-arrow-${d}"></i></button>`).join('') + '</div></div>';
    const view = host.querySelector('.esc-view'), story = host.querySelector('.esc-story'), hud = host.querySelector('.esc-hud');
    let gl;
    try { gl = new THREE.WebGLRenderer({ antialias: false }); } catch { view.textContent = '3D could not start. Check your internet, then reopen the game.'; return; }
    const w = Math.min(view.clientWidth || 320, 420);
    gl.setSize(w, w); gl.setPixelRatio(Math.min(devicePixelRatio, 1.5)); gl.domElement.className = 'g3'; view.append(gl.domElement);
    const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100), keys = {};
    host.querySelectorAll('[data-k]').forEach(b => {
      b.onpointerdown = e => { keys[b.dataset.k] = true; b.setPointerCapture(e.pointerId); };
      b.onpointerup = b.onpointercancel = b.onlostpointercapture = () => { keys[b.dataset.k] = false; };
    });
    let level = 0, map, scene, me, guards, lasers, keycard, door, hasKey, total = 0, last = performance.now(), done = false;
    const add = (a, b, c, color, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), new THREE.MeshLambertMaterial({ color }));
      m.position.set(x, y, z); scene.add(m); return m;
    };
    const wall = (x, z) => (map[Math.round(z)]?.[Math.round(x)] ?? '#') === '#';
    const blocked = (x, z) => [-0.25, 0.25].some(a => [-0.25, 0.25].some(b => wall(x + a, z + b)));
    const actor = (color, x, z) => { const g = window.Blocky(scene, color, x, z); g.scale.setScalar(0.55); return g; };
    const walk = (g, on, now) => g.legs.concat(g.arms).forEach((l, i) => { l.rotation.x = on ? Math.sin(now / 90) * (i % 3 ? -0.7 : 0.7) : 0; });
    function load() {
      map = LEVELS[level][1]; story.textContent = LEVELS[level][0];
      scene = new THREE.Scene(); scene.background = new THREE.Color('#0b1020');
      scene.add(new THREE.HemisphereLight('#ffffff', '#334155', 0.95));
      guards = []; lasers = []; hasKey = false;
      map.forEach((row, z) => [...row].forEach((c, x) => {
        add(0.98, 0.2, 0.98, (x + z) % 2 ? '#334155' : '#3f4c63', x, -0.1, z);
        if (c === '#') add(1, 0.8, 1, '#64748b', x, 0.4, z);
        if (c === 'P') me = actor('#2563eb', x, z);
        if (c === 'G' || c === 'V') guards.push({ g: actor('#dc2626', x, z), axis: c === 'G' ? 'x' : 'z', dir: 1 });
        if (c === 'L') lasers.push(add(0.95, 0.12, 0.12, '#ff1744', x, 0.45, z));
        if (c === 'K') keycard = add(0.45, 0.3, 0.08, '#facc15', x, 0.6, z);
        if (c === 'D') door = add(0.9, 1.1, 0.3, '#92400e', x, 0.55, z);
      }));
    }
    function frame(now) {
      if (!gl.domElement.isConnected) { gl.dispose(); gl.forceContextLoss(); return; }
      requestAnimationFrame(frame);
      if (now - last < 30) return;
      const dt = Math.min((now - last) / 1000, 0.05); last = now;
      if (done || document.querySelector('.rules-modal:not(.hidden)')) return;
      total += dt;
      const dx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), dz = (keys.down ? 1 : 0) - (keys.up ? 1 : 0), p = me.position;
      if (dx && !blocked(p.x + dx * dt * 2.6, p.z)) p.x += dx * dt * 2.6;
      if (dz && !blocked(p.x, p.z + dz * dt * 2.6)) p.z += dz * dt * 2.6;
      if (dx || dz) me.rotation.y = Math.atan2(dx, dz);
      walk(me, dx || dz, now);
      let caught = false;
      guards.forEach(q => {
        const n = q.g.position[q.axis] + q.dir * dt * (1.2 + level * 0.25);
        const x = q.axis === 'x' ? n : q.g.position.x, z = q.axis === 'z' ? n : q.g.position.z;
        if (blocked(x, z)) q.dir *= -1; else q.g.position.set(x, 0, z);
        q.g.rotation.y = q.axis === 'x' ? q.dir * Math.PI / 2 : (q.dir > 0 ? 0 : Math.PI);
        walk(q.g, true, now);
        if (Math.hypot(p.x - q.g.position.x, p.z - q.g.position.z) < 0.55) caught = true;
      });
      const on = Math.floor(total / 1.4) % 2 === 0;
      lasers.forEach(l => { l.visible = on; if (on && Math.hypot(p.x - l.position.x, p.z - l.position.z) < 0.45) caught = true; });
      keycard.rotation.y += dt * 3;
      if (!hasKey && Math.hypot(p.x - keycard.position.x, p.z - keycard.position.z) < 0.5) { hasKey = true; keycard.visible = false; door.material.color.set('#22c55e'); }
      if (caught) { load(); story.textContent = 'Caught! Try this floor again.'; }
      else if (hasKey && Math.hypot(p.x - door.position.x, p.z - door.position.z) < 0.6) {
        if (++level < LEVELS.length) load(); else { done = true; story.textContent = `You escaped in ${Math.round(total)} seconds!`; }
      }
      hud.textContent = `Floor ${Math.min(level + 1, 3)} of 3 | ${hasKey ? 'Go to the green door' : 'Find the keycard'} | ${Math.round(total)}s`;
      cam.position.set(me.position.x, 6.5, me.position.z + 4.5); cam.lookAt(me.position.x, 0, me.position.z);
      gl.render(scene, cam);
    }
    load(); requestAnimationFrame(frame);
  };
})();
