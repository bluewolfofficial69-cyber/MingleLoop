// Animated 1v1 games. The characters are original SVG drawings moved by CSS.
(() => {
  const person = (shirt, cls, glove) => `<g class="p ${cls}">
    <g class="leg l1"><path d="M-5 0L-9 30h9" /></g><g class="leg l2"><path d="M5 0l5 30h9" /></g>
    <rect x="-13" y="-34" width="26" height="38" rx="11" fill="${shirt}"/>
    <g class="arm a1"><path d="M-9 -26L-22 -8"/><circle cx="-22" cy="-8" r="${glove ? 8 : 4}" fill="${glove || '#e8a87c'}"/></g>
    <g class="arm a2"><path d="M9 -26L22 -8"/><circle cx="22" cy="-8" r="${glove ? 8 : 4}" fill="${glove || '#e8a87c'}"/></g>
    <circle cy="-48" r="14" fill="#e8a87c"/><path d="M-14 -50q2 -18 18 -13t10 13q-12 -10 -28 0" fill="#2b1b17"/>
    <circle cx="-4" cy="-46" r="2" fill="#222"/><circle cx="6" cy="-46" r="2" fill="#222"/><path d="M-3 -40q4 4 9 0" fill="none" stroke="#222" stroke-width="1.5"/>
  </g>`;
  const stage = body => `<svg class="arena" viewBox="0 0 300 200">${body}</svg>`;
  const at = (x, y, inner, flip) => `<g transform="translate(${x} ${y})${flip ? ' scale(-1 1)' : ''}">${inner}</g>`;
  const btn = (label, move, off) => `<button class="game-btn" data-mv='${JSON.stringify(move)}' ${off ? 'disabled' : ''}>${label}</button>`;
  let seen = '', guard = [0, 0];
  const fresh = key => { const n = key !== seen; seen = key; return n; }; // play each animation once

  function penalty(s, me) {
    const m = s.meta, last = m.last, shooter = m.kick % 2;
    const play = last && fresh(`k${s.players[0].id}-${m.kick}`);
    const x = { left: 100, center: 150, right: 200 };
    const role = shooter === me ? 'Shoot' : 'Save';
    return `<p>Goals: you ${m.goals[me]}, them ${m.goals[1 - me]}</p>` + stage(`
      <rect width="300" height="200" rx="14" fill="#14532d"/><path d="M60 130V35h180v95" fill="none" stroke="#fff" stroke-width="5"/>
      ${at(last ? x[last.dive] : 150, 98, person('#f59e0b', play ? `dive ${last.dive}` : '', '#fde047'))}
      ${at(70, 168, person('#ef4444', play ? 'kick' : ''))}
      <g style="--x:${last ? x[last.shot] - 150 : 0}px;--y:${last ? (last.goal ? -105 : -82) : 0}px">
        <circle class="${play ? 'shot' : ''}" cx="150" cy="172" r="9" fill="#fff" stroke="#111" stroke-width="3" stroke-dasharray="6 5"/></g>
      ${play ? `<text class="flash" x="150" y="25">${last.goal ? 'GOAL' : 'SAVED'}</text>` : ''}`)
      + (s.ended ? '' : m.picks[me] ? '<p>Waiting for your friend…</p>'
        : `<p>${role}: choose a side</p><div class="arena-btns">${['left', 'center', 'right'].map(d => btn(d[0].toUpperCase() + d.slice(1), { dir: d })).join('')}</div>`);
  }

  function boxing(s, me) {
    const m = s.meta, ev = m.ev, play = ev && fresh(`b${s.players[0].id}-${ev.n}`);
    if (play && ev.kind === 'block') guard[ev.by] = Date.now() + 700;
    const pose = i => {
      if (s.ended && s.winner !== i) return 'down';
      if (play && ev.by === i && ev.kind === 'punch') return 'punch';
      if (play && ev.by !== i && ev.kind === 'punch' && !ev.blocked) return 'hurt';
      return guard[i] > Date.now() ? 'block' : 'idle';
    };
    const bar = (x, hp) => `<rect x="${x}" y="12" width="120" height="10" rx="5" fill="#334155"/><rect x="${x}" y="12" width="${hp * 1.2}" height="10" rx="5" fill="#22c55e"/>`;
    return stage(`<rect width="300" height="200" rx="14" fill="#1e1b4b"/><path d="M0 110h300M0 135h300" stroke="#e11d48" stroke-width="3"/><rect y="170" width="300" height="30" fill="#475569"/>
      ${bar(12, m.hp[me])}${bar(168, m.hp[1 - me])}<text x="12" y="38" class="tag">You</text>
      ${at(122, 142, person('#3b82f6', pose(me), '#ef4444'))}${at(178, 142, person('#f97316', pose(1 - me), '#22c55e'), true)}
      ${play && ev.kind === 'punch' ? `<text class="flash" x="150" y="62">${ev.blocked ? 'BLOCKED' : 'HIT'}</text>` : ''}`)
      + (s.ended ? '' : `<div class="arena-btns">${btn('Punch', { act: 'punch' })}${btn('Block', { act: 'block' })}</div>`);
  }

  let pull = 0;
  function tap(s, me) {
    const mine = (me === 0 ? -1 : 1) * s.meta.pull, x = -mine * 3.5;
    const moved = s.meta.pull !== pull; pull = s.meta.pull;
    const team = (cx, shirt, flip) => at(cx + x, 145, `<g transform="rotate(-14 0 30)">${person(shirt, moved ? 'tug' : '')}</g>`, flip);
    return stage(`<rect width="300" height="200" rx="14" fill="#7dd3fc"/><rect y="170" width="300" height="30" fill="#65a30d"/>
      <path d="M150 170v18" stroke="#fff" stroke-width="4"/>${team(70, '#3b82f6')}${team(230, '#f97316', true)}
      <path d="M${90 + x} 130H${210 + x}" stroke="#92400e" stroke-width="5"/><path d="M${150 + x} 130v18l12-9z" fill="#ef4444"/>
      <text x="14" y="24" class="tag">You are on the left</text>`)
      + (s.ended ? '' : '<button class="game-btn tap-btn" id="tapBtn">Pull!</button>');
  }

  // a CSS cube; each number has the turn that brings it to the front
  const TURN = { 1: '0deg,0deg', 2: '0deg,-90deg', 3: '-90deg,0deg', 4: '90deg,0deg', 5: '0deg,90deg', 6: '0deg,180deg' };
  function ludo(s, me) {
    const { positions: pos, dice } = s.meta, roll = dice && fresh(`l${s.players[0].id}-${pos}`);
    const [rx, ry] = TURN[dice || 1].split(',');
    const runner = (i, y, shirt) => `<g class="run" style="transform:translate(${30 + Math.min(pos[i], 50) * 4.8}px,${y}px)">
      <g transform="scale(.7)">${person(shirt, roll && s.turn !== i ? 'sprint' : '')}</g></g>`;
    return stage(`<rect width="300" height="200" rx="14" fill="#166534"/><path d="M15 100h270M15 180h270" stroke="#fbbf24" stroke-width="14"/>
      <path d="M270 30v155" stroke="#fff" stroke-width="4" stroke-dasharray="8 6"/>${runner(me, 72, '#3b82f6')}${runner(1 - me, 152, '#f97316')}
      <text x="14" y="22" class="tag">You ${pos[me]} / 50</text><text x="14" y="122" class="tag">Friend ${pos[1 - me]} / 50</text>`)
      + `<div class="dice-box"><div class="cube ${roll ? 'roll' : ''}" style="--rx:${rx};--ry:${ry}">${[1, 2, 3, 4, 5, 6].map(n => `<b class="f${n}">${n}</b>`).join('')}</div></div>`
      + (s.ended ? '' : s.turn === me ? '<button class="game-btn" id="rollDiceBtn">Roll dice</button>' : '<p>Waiting for your friend…</p>');
  }

  let spots = [0, 80];
  const xy = i => [(i % 9) * 30 + 15, Math.floor(i / 9) * 30 + 15];
  const bombArt = '<g class="tick"><circle r="9" fill="#111827"/><path d="M4-7q4-7 9-4" fill="none" stroke="#a16207" stroke-width="2"/><circle class="spark" cx="13" cy="-11" r="3" fill="#fbbf24"/></g>';
  function bomber(s, me) {
    const { pos, bombs, fire } = s.meta;
    const cells = s.board.map((v, i) => { const [x, y] = xy(i); return v ? `<rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="4" fill="${v === 2 ? '#64748b' : '#b45309'}" stroke="#0f172a" stroke-width="2"/>` : ''; }).join('');
    const players = pos.map((p, i) => {
      const [x, y] = xy(p), [a, b] = xy(spots[i]);
      return `<g class="step" style="--from:translate(${a}px,${b}px);transform:translate(${x}px,${y}px)"><g transform="translate(0 4) scale(.36)">${person(i === me ? '#3b82f6' : '#f97316', a !== x || b !== y ? 'sprint' : '')}</g></g>`;
    }).join('');
    spots = [...pos];
    const boom = fire.map(i => { const [x, y] = xy(i); return `<g transform="translate(${x} ${y})"><circle class="boom" r="15" fill="#f97316"/><circle class="boom" r="8" fill="#fde047"/></g>`; }).join('');
    const live = bombs.filter(b => b !== null).map(b => `<g transform="translate(${xy(b)})">${bombArt}</g>`).join('');
    const pad = [['left', 'Left'], ['up', 'Up'], ['down', 'Down'], ['right', 'Right']].map(([d, l]) => `<button class="game-btn" data-d="${d}">${l}</button>`).join('');
    return `<svg class="arena" viewBox="0 0 270 270"><rect width="270" height="270" fill="#166534"/>${cells}${live}${players}${boom}</svg><p>You are blue</p>`
      + (s.ended ? '' : `<div class="arena-btns">${pad}</div><button class="game-btn" data-d="drop">Drop bomb</button>`);
  }

  const finger = (x, a) => `<rect x="${x}" y="-38" width="9" height="38" rx="4" transform="rotate(${a})"/>`;
  const hand = pick => `<g fill="#e8a87c" stroke="#92400e" stroke-width="1.5">${pick === 'paper' ? [-18, -8, 2, 12].map(x => finger(x, 0)).join('') : pick === 'scissors' ? finger(-10, -18) + finger(1, 18) : ''}<rect x="-20" y="-10" width="42" height="34" rx="13"/></g>`;
  function rps(s, me) {
    const { picks, scores, round, last } = s.meta;
    const show = last && !picks[me], play = show && fresh(`r${s.players[0].id}-${scores}-${round}`);
    const side = (x, pick) => `<g transform="translate(${x} 75)"><g class="${play ? 'shake' : ''}">${hand(pick)}</g></g>`;
    return `<p>You ${scores[me]} : ${scores[1 - me]} Friend (first to 3)</p>`
      + stage(`<rect width="300" height="130" rx="14" fill="#312e81"/>${side(80, show ? last[me] : picks[me] || 'rock')}${side(220, show ? last[1 - me] : 'rock')}<text x="62" y="122">You</text><text x="196" y="122">Friend</text>`)
      + (s.ended ? '' : `<div class="arena-btns">${['rock', 'paper', 'scissors'].map(p => `<button class="game-btn rps-choice ${picks[me] === p ? 'picked' : ''}" data-pick="${p}"><i class="fas fa-${{ rock: 'hand-back-fist', paper: 'hand', scissors: 'hand-scissors' }[p]}"></i><span>${p[0].toUpperCase() + p.slice(1)}</span></button>`).join('')}</div>`);
  }

  function bomb(s, me) {
    const { low, high, boom } = s.meta, danger = 1 + (1 - (high - low) / 99);
    return stage(`<rect width="300" height="200" rx="14" fill="#1f2937"/>${at(70, 150, person('#3b82f6', ''))}
      ${s.ended ? '<g transform="translate(180 110)"><circle class="boom big" r="60" fill="#f97316"/><circle class="boom big" r="35" fill="#fde047"/></g>' : `<g transform="translate(180 120) scale(${danger * 2.4})">${bombArt}</g>`}
      <text x="150" y="25" style="text-anchor:middle">${s.ended ? `Boom at ${boom}` : `${low} to ${high}`}</text>`)
      + (s.ended ? '' : s.turn === me ? `<div class="arena-btns"><input id="bombNum" type="number" inputmode="numeric" min="${low}" max="${high}" placeholder="${low}-${high}"><button class="game-btn" id="bombBtn">Guess</button></div>` : '<p>Waiting for your friend…</p>');
  }

  window.Arena = { penalty, boxing, tap, ludo, bomber, rps, bomb };
})();
