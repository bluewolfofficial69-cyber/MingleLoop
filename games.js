const gameRooms = new Map();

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
  }
  gameRooms.set(roomId, state);
  return state;
}

function getGame(roomId) { return gameRooms.get(roomId); }
function endGame(roomId) { gameRooms.delete(roomId); }

function makeMove(roomId, playerIdx, move) {
  const g = gameRooms.get(roomId);
  if (!g || g.ended) return { error: 'Game ended' };
  if (g.type !== 'rps' && g.turn !== playerIdx) return { error: 'Not your turn' }; // RPS: both pick at once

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
    if (g.meta.positions[playerIdx] >= 50) {
      g.ended = true;
      g.winner = playerIdx;
    } else {
      g.turn = 1 - g.turn;
    }
    return { ok: true, state: g, dice };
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

module.exports = { gamesOf, createGameRoom, getGame, endGame, makeMove };
