const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');

const app = express();
const httpServer = createServer(app);

// CORS: デプロイ後に ALLOWED_ORIGIN 環境変数で Cloudflare Pages の URL を指定してください
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

const io = new Server(httpServer, {
  cors: {
    origin: ALLOWED_ORIGIN,
    methods: ['GET', 'POST'],
  },
});

// ルームごとのデータ: Map<roomId, { strokes: Stroke[], users: Set<socketId> }>
const rooms = new Map();
const MAX_STROKES = 20000;

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, { strokes: [], users: new Set() });
  }
  return rooms.get(roomId);
}

function validateStroke(data) {
  const s = {
    x1: Number(data.x1),
    y1: Number(data.y1),
    x2: Number(data.x2),
    y2: Number(data.y2),
    size: Math.min(Math.max(Number(data.size), 1), 100),
    tool: data.tool === 'eraser' ? 'eraser' : 'pen',
    dot: !!data.dot,
  };
  if ([s.x1, s.y1, s.x2, s.y2, s.size].some(v => isNaN(v))) return null;
  return s;
}

io.on('connection', (socket) => {
  let currentRoom = null;

  socket.on('join-room', (roomId) => {
    if (typeof roomId !== 'string' || roomId.length < 1 || roomId.length > 64) return;

    currentRoom = roomId;
    socket.join(roomId);

    const room = getRoom(roomId);
    room.users.add(socket.id);

    // 新規参加者に既存の描画履歴を送信
    socket.emit('init-canvas', room.strokes);

    // ルーム全員にユーザー数を通知
    io.to(roomId).emit('user-count', room.users.size);
  });

  socket.on('draw', (data) => {
    if (!currentRoom) return;

    const stroke = validateStroke(data);
    if (!stroke) return;

    const room = rooms.get(currentRoom);
    if (!room) return;

    if (room.strokes.length < MAX_STROKES) {
      room.strokes.push(stroke);
    }

    // 自分以外のルームメンバーに配信
    socket.to(currentRoom).emit('draw', stroke);
  });

  socket.on('clear', () => {
    if (!currentRoom) return;

    const room = rooms.get(currentRoom);
    if (room) {
      room.strokes = [];
    }

    io.to(currentRoom).emit('clear');
  });

  socket.on('disconnect', () => {
    if (!currentRoom) return;

    const room = rooms.get(currentRoom);
    if (room) {
      room.users.delete(socket.id);
      io.to(currentRoom).emit('user-count', room.users.size);

      // 誰もいないルームは一定時間後に削除（メモリ節約）
      if (room.users.size === 0) {
        setTimeout(() => {
          const r = rooms.get(currentRoom);
          if (r && r.users.size === 0) {
            rooms.delete(currentRoom);
          }
        }, 30 * 60 * 1000); // 30分後
      }
    }
  });
});

app.get('/health', (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Whiteboard server listening on port ${PORT}`);
});
