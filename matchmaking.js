const queue = [];
const rooms = new Map();

function joinQueue(entry, allowed = () => true) {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].userId === entry.userId) queue.splice(i, 1);
  const fits = queue.filter(u =>
    u.socketId !== entry.socketId &&
    u.userId !== entry.userId &&
    allowed(u.userId, entry.userId) &&
    compatible(u, entry)
  );
  // gender is a preference: take someone who fits it if possible, otherwise anyone
  const likes = (a, b) => !a.gender || a.gender === 'unspecified' || a.gender === b.own;
  const match = fits.find(u => likes(u, entry) && likes(entry, u)) || fits[0];
  if (match) {
    removeFromQueue(match.socketId);
    return createRoom(match, entry);
  }
  queue.push(entry);
  return null;
}

function compatible(a, b) {
  const ia = String(a.interests || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const ib = String(b.interests || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  if (!ia.length || !ib.length) return true;
  return ia.some(x => ib.includes(x));
}

function removeFromQueue(socketId) {
  const i = queue.findIndex(u => u.socketId === socketId);
  if (i >= 0) queue.splice(i, 1);
}

function createRoom(a, b) {
  const roomId = `rand-${a.userId}-${b.userId}-${Date.now()}`;
  rooms.set(roomId, { a, b, messages: [] });
  return { roomId, a, b };
}

function getRoom(roomId) { return rooms.get(roomId); }
function endRoom(roomId) { rooms.delete(roomId); }
function findRoomBySocket(socketId) {
  for (const [id, r] of rooms) {
    if (r.a.socketId === socketId || r.b.socketId === socketId) return { id, ...r };
  }
  return null;
}
function queueSize() { return queue.length; }
function roomsCount() { return rooms.size; }

module.exports = {
  joinQueue, removeFromQueue, createRoom, getRoom, endRoom,
  findRoomBySocket, queueSize, roomsCount
};
