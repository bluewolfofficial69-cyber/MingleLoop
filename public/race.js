// 1v1 3D car race (three.js). The server decides who finishes first.
(() => {
  let run = null;
  function start(room, state, me, box, send) {
    box.innerHTML = '<div class="live-game"><h3><i class="fas fa-flag-checkered"></i> Turbo Race 3D</h3><p class="race-hud"></p><div class="race-view"></div><div class="arena-btns"><button class="game-btn" aria-label="Left"><i class="fas fa-arrow-left"></i></button><button class="game-btn" aria-label="Right"><i class="fas fa-arrow-right"></i></button></div></div>';
    const view = box.querySelector('.race-view'), hud = box.querySelector('.race-hud');
    if (!window.THREE) { view.textContent = '3D could not load. Check your internet and reopen the game.'; return { room }; }
    let gl;
    try { gl = new THREE.WebGLRenderer({ antialias: false }); }
    catch { view.textContent = 'This phone or browser cannot show 3D.'; return { room }; }
    const w = view.clientWidth || 320, h = 300;
    gl.setSize(w, h); gl.setPixelRatio(Math.min(devicePixelRatio, 1.5)); view.append(gl.domElement);
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#7ec8ff'); scene.fog = new THREE.Fog('#7ec8ff', 30, 90);
    const cam = new THREE.PerspectiveCamera(65, w / h, 0.1, 200);
    scene.add(new THREE.HemisphereLight('#ffffff', '#335533', 0.9));
    const sun = new THREE.DirectionalLight('#ffffff', 0.6); sun.position.set(5, 10, 4); scene.add(sun);
    const mesh = (geo, color, x, y, z, parent = scene, extra) => {
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, ...extra }));
      m.position.set(x, y, z); parent.add(m); return m;
    };
    const cube = (a, b, c) => new THREE.BoxGeometry(a, b, c);
    const LEN = state.meta.length, X = lane => (lane - 1) * 3;
    mesh(cube(200, 0.1, LEN + 200), '#4c9a3b', 0, -0.2, -LEN / 2);
    mesh(cube(10, 0.1, LEN + 100), '#374151', 0, -0.1, -LEN / 2);
    for (let z = 0; z < LEN + 40; z += 8) {
      [-1.5, 1.5].forEach(x => mesh(cube(0.15, 0.02, 3), '#ffffff', x, 0, -z));
      [-8, 8].forEach(x => mesh(new THREE.ConeGeometry(1.2, 3.5, 7), '#166534', x, 1.5, -z));
    }
    const car = (color, extra) => {
      const g = new THREE.Group(); scene.add(g);
      mesh(cube(1.7, 0.55, 3), color, 0, 0.6, 0, g, extra);
      mesh(cube(1.3, 0.5, 1.4), '#111827', 0, 1.1, 0.2, g, extra);
      g.wheels = [-0.9, 0.9].flatMap(x => [-1, 1].map(z => {
        const t = mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.3, 12), '#0b0b0b', x, 0.4, z, g);
        t.rotation.z = Math.PI / 2; return t;
      }));
      return g;
    };
    const mine = car('#2563eb'), other = car('#f97316', { transparent: true, opacity: 0.65 });
    // both players get the same barriers from the same seed
    const rows = [];
    for (let d = 40, s = state.meta.seed; d < LEN - 10; d += 22) {
      s = (s * 9301 + 49297) % 233280;
      const lane = Math.floor(s / 233280 * 3);
      rows.push({ d, lane }); mesh(cube(2.2, 1, 0.8), '#dc2626', X(lane), 0.5, -d);
    }
    mesh(cube(10, 0.05, 2), '#ffffff', 0, 0.02, -LEN);
    const r = { room, lane: 1, dist: 0, speed: 0, next: 0, sent: 0, last: performance.now(), go: performance.now() + 3000, rival: { d: 0, lane: 1 } };
    const [left, right] = box.querySelectorAll('.arena-btns button');
    left.onpointerdown = () => { r.lane = Math.max(0, r.lane - 1); };
    right.onpointerdown = () => { r.lane = Math.min(2, r.lane + 1); };
    let shown = 0;
    const frame = now => {
      if (!gl.domElement.isConnected || !gl.domElement.offsetParent) {
        if (!gl.domElement.isConnected) { gl.dispose(); gl.forceContextLoss(); return; }
        return requestAnimationFrame(frame);
      }
      if (now - r.last < 30) return requestAnimationFrame(frame);
      const dt = Math.min((now - r.last) / 1000, 0.1); r.last = now;
      const wait = Math.ceil((r.go - now) / 1000);
      if (wait <= 0) {
        r.speed = Math.min(30, r.speed + 14 * dt);
        r.dist = Math.min(LEN, r.dist + r.speed * dt);
        while (rows[r.next] && r.dist >= rows[r.next].d - 1.8) {
          if (rows[r.next].lane === r.lane) r.speed = 6;
          r.next++;
        }
        if (now - r.sent > 200) { r.sent = now; send({ dist: r.dist, lane: r.lane }); }
      }
      mine.position.x += (X(r.lane) - mine.position.x) * Math.min(1, dt * 12);
      mine.position.z = -r.dist;
      shown += (r.rival.d - shown) * Math.min(1, dt * 6);
      other.position.set(X(r.rival.lane), 0, -shown);
      mine.wheels.concat(other.wheels).forEach(t => { t.rotation.x -= r.speed * dt; });
      cam.position.set(mine.position.x * 0.5, 4.5, -r.dist + 8); cam.lookAt(mine.position.x * 0.5, 1, -r.dist - 8);
      hud.textContent = wait > 0 ? `Get ready: ${wait}` : `You ${Math.round(r.dist / LEN * 100)}% | Friend ${Math.round(r.rival.d / LEN * 100)}%`;
      gl.render(scene, cam);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return r;
  }
  window.Race = (room, state, me, box, send) => {
    if (!run || run.room !== room || !box.querySelector('.race-hud')) run = start(room, state, me, box, send);
    run.rival = { d: state.meta.dist[1 - me], lane: state.meta.lane[1 - me] };
  };
})();
