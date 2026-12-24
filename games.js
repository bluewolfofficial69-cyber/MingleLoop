const gameRooms = new Map();
const secrets = new WeakMap(); // never sent to clients

function createGameRoom(roomId, type, playerA, playerB) {
  const state = {
    type,
    players: [playerA, playerB],
    turn: 0,
    winner: null,
    ended: false,
    board: null,
    meta: {}
  };
  if (type === 'tictactoe') {
    state.board = Array(9).fill(null);
  } else if (type === 'connect4') {
    state.board = Array.from({ length: 6 }, () => Array(7).fill(null));
  } else if (type === 'rps') {
    state.meta.round = 1;
    state.meta.picks = [null, null];
    state.meta.scores = [0, 0];
  } else if (type === 'ludo') {
    state.meta.positions = [0, 0];
  } else if (type === 'race') {
    Object.assign(state.meta, { seed: Math.floor(Math.random() * 233280), length: 600, dist: [0, 0], lane: [1, 1], startAt: Date.now() + 3000 });
  } else if (type === 'penalty') {
    Object.assign(state.meta, { kick: 0, picks: [null, null], goals: [0, 0], last: null });
  } else if (type === 'boxing') {
    Object.assign(state.meta, { hp: [100, 100], ev: null });
  } else if (type === 'tap') {
    state.meta.pull = 0; // -20 = player 0 wins, 20 = player 1 wins
  } else if (type === 'bomb') {
    state.meta.low = 1; state.meta.high = 100;
    secrets.set(state, 1 + Math.floor(Math.random() * 100));
  }
  if (type === 'bomber') {
    state.board = Array.from({ length: 81 }, (_, i) => (Math.floor(i / 9) % 2 && i % 2 ? 2 : // wall
      ![0, 1, 9, 80, 79, 71].includes(i) && Math.random() < 0.35 ? 1 : 0)); // crate
    Object.assign(state.meta, { pos: [0, 80], bombs: [null, null], fire: [] });
  } else if (type === 'puzzle') {
    let t = [1, 2, 3, 4, 5, 6, 7, 8, 0];
    for (let i = 0, prev = -1; i < 80 || t.join('') === '123456780'; i++) {
      const e = t.indexOf(0), n = near(e).filter(x => x !== prev);
      const x = n[Math.floor(Math.random() * n.length)];
      [t[e], t[x]] = [t[x], t[e]]; prev = e;
    }
    state.meta.boards = [[...t], [...t]];
  } else if (type === 'couple') {
    const q = [...COUPLE].sort(() => Math.random() - 0.5).slice(0, 5);
    Object.assign(state.meta, { q, i: 0, picks: [null, null], match: 0, last: '' });
  }
  gameRooms.set(roomId, state);
  return state;
}

// sliding puzzle neighbours
function near(e) { return [e - 3, e + 3, e % 3 ? e - 1 : -1, e % 3 < 2 ? e + 1 : -1].filter(x => x >= 0 && x < 9); }

const COUPLE = `ছুটিতে কোথায়?|পাহাড় |সমুদ্র 
ডেটে কী খাবে?|ফুচকা |বিরিয়ানি 
ঝগড়ার পর কে আগে কথা বলবে?|আমি |তুমি 
পছন্দের সময়?|বৃষ্টির বিকেল |শীতের সকাল 
উপহার কোনটা?|চিঠি |ফুল 
রাতে কী করবে?|মুভি |লম্বা গল্প 
ঘুরবে কীভাবে?|রিকশা |বাইক 
বেশি রোমান্টিক কী?|চমক |রোজ খোঁজ নেওয়া 
ঘরে রান্না করবে কে?|আমি |তুমি 
পোষা প্রাণী?|বিড়াল |কুকুর `.split('\n').map(l => l.split('|'));

// called by the server when a bomb's fuse runs out
function explode(roomId, p) {
  const g = gameRooms.get(roomId);
  if (!g || g.ended || g.meta.bombs[p] === null) return null;
  const at = g.meta.bombs[p], fire = [at];
  g.meta.bombs[p] = null;
  for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (let k = 1; k <= 2; k++) {
      const r = Math.floor(at / 9) + dr * k, c = at % 9 + dc * k, i = r * 9 + c;
      if (r < 0 || r > 8 || c < 0 || c > 8 || g.board[i] === 2) break;
      fire.push(i);
      if (g.board[i] === 1) { g.board[i] = 0; break; }
    }
  }
  g.meta.fire = fire;
  const hit = g.meta.pos.map(x => fire.includes(x));
  if (hit[0] || hit[1]) { g.ended = true; g.winner = hit[0] && hit[1] ? -1 : hit[0] ? 1 : 0; }
  return g;
}

function getGame(roomId) { return gameRooms.get(roomId); }
function endGame(roomId) { gameRooms.delete(roomId); }

function makeMove(roomId, playerIdx, move) {
  const g = gameRooms.get(roomId);
  if (!g || g.ended) return { error: 'Game ended' };
  if (!['rps', 'tap', 'bomber', 'puzzle', 'couple', 'penalty', 'boxing', 'race'].includes(g.type) && g.turn !== playerIdx) return { error: 'Not your turn' }; // RPS: both pick at once

  if (g.type === 'tictactoe') {
    const cell = move.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell > 8 || g.board[cell]) return { error: 'Invalid cell' };
    g.board[cell] = playerIdx === 0 ? 'X' : 'O';
    const w = checkTTT(g.board);
    if (w !== null) {
      g.ended = true;
      g.winner = w === 'draw' ? -1 : (w === 'X' ? 0 : 1);
    } else {
      g.turn = 1 - g.turn;
    }
    return { ok: true, state: g };
  }

  if (g.type === 'connect4') {
    const col = move.col;
    if (!Number.isInteger(col) || col < 0 || col > 6) return { error: 'Invalid column' };
    let row = -1;
    for (let r = 5; r >= 0; r--) {
      if (!g.board[r][col]) { row = r; break; }
    }
    if (row === -1) return { error: 'Column full' };
    g.board[row][col] = playerIdx === 0 ? 'R' : 'Y';
    const w = checkC4(g.board);
    if (w !== null) {
      g.ended = true;
      g.winner = w === 'draw' ? -1 : (w === 'R' ? 0 : 1);
    } else {
      g.turn = 1 - g.turn;
    }
    return { ok: true, state: g };
  }

  if (g.type === 'rps') {
    const pick = move.pick;
    if (!['rock', 'paper', 'scissors'].includes(pick)) return { error: 'Invalid pick' };
    if (g.meta.picks[playerIdx]) return { error: 'Already picked' };
    g.meta.picks[playerIdx] = pick;
    if (g.meta.picks[0] && g.meta.picks[1]) {
      g.meta.last = [...g.meta.picks];
      const result = rpsResult(g.meta.picks[0], g.meta.picks[1]);
      if (result === 0) g.meta.scores[0]++;
      else if (result === 1) g.meta.scores[1]++;
      if (g.meta.scores[0] >= 3 || g.meta.scores[1] >= 3) {
        g.ended = true;
        g.winner = g.meta.scores[0] >= 3 ? 0 : 1;
      } else {
        g.meta.round++;
        g.meta.picks = [null, null];
      }
    }
    return { ok: true, state: g };
  }

  if (g.type === 'ludo') {
    const dice = Math.floor(Math.random() * 6) + 1;
    g.meta.positions[playerIdx] += dice;
    g.meta.dice = dice;
    if (g.meta.positions[playerIdx] >= 50) {
      g.ended = true;
      g.winner = playerIdx;
    } else {
      g.turn = 1 - g.turn;
    }
    return { ok: true, state: g, dice };
  }

  if (g.type === 'tap') {
    const now = Date.now(), last = (g.lastTap ||= [0, 0]);
    if (now - last[playerIdx] < 70) return { ok: true, state: g }; // ignore auto-clickers
    last[playerIdx] = now;
    g.meta.pull += playerIdx === 0 ? -1 : 1;
    if (Math.abs(g.meta.pull) >= 20) { g.ended = true; g.winner = playerIdx; }
    return { ok: true, state: g };
  }

  if (g.type === 'bomb') {
    const n = move.n, secret = secrets.get(g);
    if (!Number.isInteger(n) || n < g.meta.low || n > g.meta.high) return { error: `Pick ${g.meta.low}-${g.meta.high}` };
    if (n === secret) { g.ended = true; g.winner = 1 - playerIdx; g.meta.boom = n; }
    else {
      if (n < secret) g.meta.low = n + 1; else g.meta.high = n - 1;
      g.turn = 1 - g.turn;
    }
    return { ok: true, state: g };
  }

  if (g.type === 'bomber') {
    const { pos, bombs } = g.meta, at = pos[playerIdx];
    if (move.drop) {
      if (bombs[playerIdx] !== null) return { ok: true, state: g };
      bombs[playerIdx] = at;
      return { ok: true, state: g, fuse: true };
    }
    const d = { up: -9, down: 9, left: -1, right: 1 }[move.dir], to = at + d;
    const now = Date.now(), last = (g.lastStep ||= [0, 0]);
    const sameRow = Math.abs(d) === 9 || Math.floor(to / 9) === Math.floor(at / 9);
    if (now - last[playerIdx] >= 100 && to >= 0 && to < 81 && sameRow && !g.board[to]) {
      pos[playerIdx] = to; last[playerIdx] = now; g.meta.fire = [];
    }
    return { ok: true, state: g };
  }

  if (g.type === 'puzzle') {
    const t = g.meta.boards[playerIdx], e = t.indexOf(0);
    if (!near(e).includes(move.tile)) return { ok: true, state: g };
    [t[e], t[move.tile]] = [t[move.tile], t[e]];
    if (t.join('') === '123456780') { g.ended = true; g.winner = playerIdx; }
    return { ok: true, state: g };
  }

  if (g.type === 'couple') {
    const m = g.meta;
    if (![1, 2].includes(move.pick) || move.q !== m.i || m.picks[playerIdx]) return { ok: true, state: g };
    m.picks[playerIdx] = move.pick;
    if (m.picks[0] && m.picks[1]) {
      const same = m.picks[0] === m.picks[1];
      if (same) m.match++;
      m.last = same ? 'মিলে গেছে!' : 'মিলল না';
      m.picks = [null, null];
      if (++m.i >= m.q.length) { g.ended = true; g.winner = -1; }
    }
    return { ok: true, state: g };
  }

  if (g.type === 'race') {
    const m = g.meta, d = Number(move.dist);
    if (!Number.isFinite(d) || ![0, 1, 2].includes(move.lane)) return { ok: true, state: g };
    // no car can go faster than the top speed
    const limit = Math.max(0, (Date.now() - m.startAt) / 1000 * 31 + 5);
    m.dist[playerIdx] = Math.max(m.dist[playerIdx], Math.min(d, limit, m.length));
    m.lane[playerIdx] = move.lane;
    if (m.dist[playerIdx] >= m.length) { g.ended = true; g.winner = playerIdx; }
    return { ok: true, state: g };
  }

  if (g.type === 'penalty') {
    const m = g.meta;
    if (!['left', 'center', 'right'].includes(move.dir) || m.picks[playerIdx]) return { ok: true, state: g };
    m.picks[playerIdx] = move.dir;
    if (m.picks[0] && m.picks[1]) {
      const s = m.kick % 2, shot = m.picks[s], dive = m.picks[1 - s];
      if (shot !== dive) m.goals[s]++;
      m.last = { shot, dive, goal: shot !== dive };
      m.picks = [null, null];
      m.kick++;
      // 5 kicks each, then sudden death in pairs
      if (m.kick >= 10 && m.kick % 2 === 0 && m.goals[0] !== m.goals[1]) { g.ended = true; g.winner = m.goals[0] > m.goals[1] ? 0 : 1; }
    }
    return { ok: true, state: g };
  }

  if (g.type === 'boxing') {
    const act = move.act, now = Date.now();
    g.cool ||= [0, 0]; g.guard ||= [0, 0];
    if (!['punch', 'block'].includes(act) || now < g.cool[playerIdx]) return { ok: true, state: g };
    let blocked = false;
    if (act === 'block') { g.guard[playerIdx] = now + 700; g.cool[playerIdx] = now + 1100; }
    else {
      g.cool[playerIdx] = now + 500; g.guard[playerIdx] = 0;
      blocked = now < g.guard[1 - playerIdx];
      g.meta.hp[1 - playerIdx] = Math.max(0, g.meta.hp[1 - playerIdx] - (blocked ? 1 : 8));
      if (!g.meta.hp[1 - playerIdx]) { g.ended = true; g.winner = playerIdx; }
    }
    g.meta.ev = { n: (g.meta.ev?.n || 0) + 1, by: playerIdx, kind: act, blocked };
    return { ok: true, state: g };
  }

  return { error: 'Unknown game' };
}

function checkTTT(b) {
  const lines = [
    [0,1,2],[3,4,5],[6,7,8],
    [0,3,6],[1,4,7],[2,5,8],
    [0,4,8],[2,4,6]
  ];
  for (const l of lines) {
    if (b[l[0]] && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) return b[l[0]];
  }
  if (b.every(c => c)) return 'draw';
  return null;
}

function checkC4(b) {
  const R = 6, C = 7;
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const p = b[r][c];
    if (!p) continue;
    if (c + 3 < C && p === b[r][c+1] && p === b[r][c+2] && p === b[r][c+3]) return p;
    if (r + 3 < R && p === b[r+1][c] && p === b[r+2][c] && p === b[r+3][c]) return p;
    if (r + 3 < R && c + 3 < C && p === b[r+1][c+1] && p === b[r+2][c+2] && p === b[r+3][c+3]) return p;
    if (r + 3 < R && c - 3 >= 0 && p === b[r+1][c-1] && p === b[r+2][c-2] && p === b[r+3][c-3]) return p;
  }
  if (b.every(row => row.every(c => c))) return 'draw';
  return null;
}

function rpsResult(a, b) {
  if (a === b) return -1;
  if ((a === 'rock' && b === 'scissors') ||
      (a === 'paper' && b === 'rock') ||
      (a === 'scissors' && b === 'paper')) return 0;
  return 1;
}

function gamesOf(userId) { return [...gameRooms].filter(([, g]) => g.players.includes(userId)); }

module.exports = { explode, gamesOf, createGameRoom, getGame, endGame, makeMove };
