const queue = [];
const rooms = new Map();

function joinQueue(entry, allowed = () => true) {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].userId === entry.userId) queue.splice(i, 1);
  const match = queue.find(u =>
    u.socketId !== entry.socketId &&
    u.userId !== entry.userId &&
    allowed(u.userId, entry.userId) &&
    compatible(u, entry)
  );
  if (match) {
    removeFromQueue(match.socketId);
    return createRoom(match, entry);
  }
  queue.push(entry);
  return null;
}

function compatible(a, b) {
  const ia = (a.interests || '').split(',').filter(Boolean);
  const ib = (b.interests || '').split(',').filter(Boolean);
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
