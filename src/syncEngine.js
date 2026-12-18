const crypto = require('crypto');
const { Server } = require('socket.io');
const { parseCookiesFromHeader, verifyToken } = require('./auth');

const ALLOWED_REACTIONS = new Set(['🔥', '⚡', '🎧', '✨']);

function canControlRoom(user, room) {
  if (!user || !room) return false;
  if (user.role === 'admin') return true;
  return !room.ownerUserId || room.ownerUserId === user.id;
}

async function attachOptionalRedisAdapter(io, redisUrl) {
  if (!redisUrl) return { mode: 'in-memory', close: async () => {} };

  const Redis = require('ioredis');
  const { createAdapter } = require('@socket.io/redis-adapter');
  const pubClient = new Redis(redisUrl);
  const subClient = pubClient.duplicate();

  await Promise.all([
    new Promise((resolve, reject) => {
      pubClient.once('ready', resolve);
      pubClient.once('error', reject);
    }),
    new Promise((resolve, reject) => {
      subClient.once('ready', resolve);
      subClient.once('error', reject);
    }),
  ]);

  io.adapter(createAdapter(pubClient, subClient));
  return {
    mode: 'redis-adapter',
    close: async () => {
      await Promise.all([pubClient.quit(), subClient.quit()]);
    },
  };
}

function createSyncEngine({ httpServer, db, redisUrl = '' }) {
  const io = new Server(httpServer, {
    cors: { origin: true, credentials: true },
  });

  // Map<roomId, Map<socketId, { userId, handle, role }>>
  const roomMembers = new Map();
  // Map<roomId, Map<userId, { userId, handle, role, expiresAt }>>
  const httpMembers = new Map();
  // Map<roomId, Set<string>> muted lowercase handles
  const mutedByRoom = new Map();
  const chatRateByUser = new Map();
  let adapterCleanup = { mode: 'in-memory', close: async () => {} };

  function ensureRoomSet(roomId) {
    if (!roomMembers.has(roomId)) roomMembers.set(roomId, new Map());
    return roomMembers.get(roomId);
  }

  function ensureHttpSet(roomId) {
    if (!httpMembers.has(roomId)) httpMembers.set(roomId, new Map());
    return httpMembers.get(roomId);
  }

  function ensureMutedSet(roomId) {
    if (!mutedByRoom.has(roomId)) mutedByRoom.set(roomId, new Set());
    return mutedByRoom.get(roomId);
  }

  function recordHttpHeartbeat(roomId, user) {
    if (!roomId || !user?.id) return;
    const now = Date.now();
    for (const [rId, map] of httpMembers.entries()) {
      if (rId !== roomId) map.delete(user.id);
    }
    ensureHttpSet(roomId).set(user.id, {
      userId: user.id,
      handle: user.handle,
      role: user.role || 'dj',
      expiresAt: now + 20000,
    });
  }

  async function getPresenceSnapshot() {
    const now = Date.now();
    const rooms = await db.listRooms();
    const counts = {};
    const dots = [];
    const muted = {};
    let totalOnline = 0;

    rooms.forEach((r) => {
      const members = ensureRoomSet(r.id);
      const httpMap = ensureHttpSet(r.id);
      const roomMuted = ensureMutedSet(r.id);
      const seenIds = new Set();
      let roomCount = 0;

      members.forEach((m) => {
        if (m.userId) seenIds.add(m.userId);
        roomCount += 1;
        dots.push({
          roomId: r.id,
          userId: m.userId || null,
          handle: m.handle,
          role: m.role,
          accentHex: r.accentHex,
        });
      });

      for (const [uid, entry] of httpMap.entries()) {
        if (entry.expiresAt <= now) {
          httpMap.delete(uid);
          continue;
        }
        if (seenIds.has(uid)) continue;
        seenIds.add(uid);
        roomCount += 1;
        dots.push({
          roomId: r.id,
          userId: uid,
          handle: entry.handle,
          role: entry.role,
          accentHex: r.accentHex,
        });
      }

      counts[r.id] = roomCount;
      muted[r.id] = [...roomMuted];
      totalOnline += roomCount;
    });

    return { counts, dots, muted, totalOnline };
  }

  async function broadcastPresence() {
    io.emit('presence:update', await getPresenceSnapshot());
  }

  function buildRoomSyncPayload(room) {
    return {
      room,
      serverNowMs: Date.now(),
    };
  }

  async function applyDjControl({ roomId, user, action, seekMs, trackIndex }) {
    const room = await db.getRoom(roomId);
    if (!room || !room.tracks.length) {
      return { ok: false, status: 404, error: 'Room or tracks missing' };
    }
    if (!canControlRoom(user, room)) {
      return { ok: false, status: 403, error: 'Only the room host or an admin can control playback' };
    }

    const now = Date.now();
    const currentTrack = room.tracks[room.currentTrackIndex] || room.tracks[0];
    const trackDurMs = Math.max(1000, currentTrack.durationSec * 1000);
    const currentElapsedMs = room.isPlaying ? Math.max(0, (now - room.startedAtMs) % trackDurMs) : room.pausedOffsetMs;

    let nextIdx = room.currentTrackIndex;
    let nextStartedAt = room.startedAtMs;
    let nextPausedOffset = room.pausedOffsetMs;
    let nextPlaying = room.isPlaying;

    if (action === 'pause' && room.isPlaying) {
      nextPlaying = false;
      nextPausedOffset = currentElapsedMs;
    } else if (action === 'stop') {
      nextPlaying = false;
      nextPausedOffset = 0;
    } else if (action === 'play' && !room.isPlaying) {
      nextPlaying = true;
      nextStartedAt = now - room.pausedOffsetMs;
      nextPausedOffset = 0;
    } else if (action === 'next') {
      nextIdx = (room.currentTrackIndex + 1) % room.tracks.length;
      nextPlaying = true;
      nextStartedAt = now;
      nextPausedOffset = 0;
    } else if (action === 'prev') {
      nextIdx = (room.currentTrackIndex - 1 + room.tracks.length) % room.tracks.length;
      nextPlaying = true;
      nextStartedAt = now;
      nextPausedOffset = 0;
    } else if (action === 'select' && Number.isInteger(trackIndex) && trackIndex >= 0 && trackIndex < room.tracks.length) {
      nextIdx = trackIndex;
      nextPlaying = true;
      nextStartedAt = now;
      nextPausedOffset = 0;
    } else if (action === 'seek' && typeof seekMs === 'number' && Number.isFinite(seekMs)) {
      const clamped = Math.max(0, Math.min(trackDurMs - 500, seekMs));
      if (room.isPlaying) {
        nextStartedAt = now - clamped;
        nextPausedOffset = 0;
      } else {
        nextPausedOffset = clamped;
      }
    }

    const updated = await db.updateRoomPlayback(room.id, {
      currentTrackIndex: nextIdx,
      startedAtMs: nextStartedAt,
      pausedOffsetMs: nextPausedOffset,
      isPlaying: nextPlaying,
    });

    const payload = buildRoomSyncPayload(updated);
    io.to(`room:${room.id}`).emit('room:sync', payload);
    io.emit('rooms:catalog-update', { rooms: await db.listRooms() });
    return { ok: true, status: 200, room: updated, serverNowMs: payload.serverNowMs };
  }

  async function sendRoomChat({ roomId, user, body }) {
    const clean = typeof body === 'string' ? body.trim().slice(0, 160) : '';
    if (!roomId || !clean) {
      return { ok: false, status: 400, error: 'Empty message' };
    }
    const room = await db.getRoom(roomId);
    if (!room) {
      return { ok: false, status: 404, error: 'Room not found' };
    }

    const now = Date.now();
    const rateKey = user?.id || user?.handle || 'anon';
    if (now - (chatRateByUser.get(rateKey) || 0) < 350) {
      return { ok: false, status: 429, error: 'Slow down slightly' };
    }
    chatRateByUser.set(rateKey, now);

    if (ensureMutedSet(roomId).has(String(user.handle || '').toLowerCase())) {
      return { ok: false, status: 403, error: 'You are muted in this room by the DJ.' };
    }

    const saved = await db.insertChatMessage({
      roomId,
      userHandle: user.handle,
      isDj: user.role === 'dj' || canControlRoom(user, room),
      body: clean,
    });

    io.to(`room:${roomId}`).emit('chat:message', saved);
    return { ok: true, status: 201, message: saved };
  }

  async function moderateRoom({ roomId, user, action, targetHandle, messageId }) {
    if (!roomId) return { ok: false, status: 400, error: 'Room missing' };
    const room = await db.getRoom(roomId);
    if (!room) return { ok: false, status: 404, error: 'Room not found' };
    if (!canControlRoom(user, room)) {
      return { ok: false, status: 403, error: 'Only the room host or an admin can moderate this room' };
    }

    if (action === 'mute' && targetHandle) {
      ensureMutedSet(roomId).add(String(targetHandle).trim().toLowerCase());
      await broadcastPresence();
      io.to(`room:${roomId}`).emit('room:moderation', { roomId, action, targetHandle });
      return { ok: true, status: 200 };
    }

    if (action === 'unmute' && targetHandle) {
      ensureMutedSet(roomId).delete(String(targetHandle).trim().toLowerCase());
      await broadcastPresence();
      io.to(`room:${roomId}`).emit('room:moderation', { roomId, action, targetHandle });
      return { ok: true, status: 200 };
    }

    if (action === 'delete_message' && messageId) {
      const deleted = await db.deleteChatMessage(messageId, roomId);
      if (deleted) {
        io.to(`room:${roomId}`).emit('chat:deleted', { roomId, messageId });
      }
      return { ok: deleted, status: deleted ? 200 : 404, error: deleted ? undefined : 'Message not found' };
    }

    return { ok: false, status: 400, error: 'Unsupported moderation action' };
  }

  function emitReaction({ roomId, user, emoji }) {
    if (!roomId || !ALLOWED_REACTIONS.has(emoji)) return false;
    io.to(`room:${roomId}`).emit('reaction:burst', {
      roomId,
      emoji,
      sender: user?.handle || '@listener',
    });
    return true;
  }

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookiesFromHeader(socket.handshake.headers.cookie);
      const tokenUser = verifyToken(cookies.sw_session);
      if (tokenUser && tokenUser.id) {
        if (tokenUser.isGuest) {
          socket.data.user = {
            id: tokenUser.id,
            handle: tokenUser.handle || `@wave.${crypto.randomUUID().slice(0, 4)}`,
            role: 'dj',
            isGuest: true,
          };
        } else {
          const dbUser = await db.findUserById(tokenUser.id);
          if (dbUser) {
            socket.data.user = {
              id: dbUser.id,
              handle: dbUser.handle,
              role: dbUser.role || 'dj',
              isGuest: Boolean(dbUser.is_guest),
            };
          }
        }
      }

      if (!socket.data.user) {
        socket.data.user = {
          id: `u-${crypto.randomUUID().slice(0, 8)}`,
          handle: `@wave.${crypto.randomUUID().slice(0, 4)}`,
          role: 'dj',
          isGuest: true,
        };
      }

      socket.data.roomId = null;
      socket.data.lastChatAt = 0;
      return next();
    } catch (err) {
      return next(err);
    }
  });

  io.on('connection', (socket) => {
    // 1. NTP-style clock sync probe
    socket.on('time:ping', (clientT1, ack) => {
      const serverT2 = Date.now();
      const serverT3 = Date.now();
      if (typeof ack === 'function') {
        ack({ clientT1, serverT2, serverT3 });
      }
    });

    // 2. Join or switch virtual listening room
    socket.on('room:join', async ({ roomId } = {}, ack) => {
      try {
        const targetRoom = await db.getRoom(roomId);
        if (!targetRoom) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Room not found' });
          return;
        }

        const prevRoomId = socket.data.roomId;
        if (prevRoomId && prevRoomId !== targetRoom.id) {
          socket.leave(`room:${prevRoomId}`);
          ensureRoomSet(prevRoomId).delete(socket.id);
        }

        socket.data.roomId = targetRoom.id;
        socket.join(`room:${targetRoom.id}`);
        ensureRoomSet(targetRoom.id).set(socket.id, {
          userId: socket.data.user.id,
          handle: socket.data.user.handle,
          role: socket.data.user.role,
        });

        await broadcastPresence();

        if (typeof ack === 'function') {
          ack({
            ok: true,
            room: targetRoom,
            messages: await db.getRoomMessages(targetRoom.id, 40),
            presence: await getPresenceSnapshot(),
            serverNowMs: Date.now(),
            user: socket.data.user,
          });
        }
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message || 'Join failed' });
      }
    });

    // 3. Synchronized DJ Playback Controls (Play / Pause / Stop / Next / Prev / Select / Seek)
    socket.on('dj:control', async ({ roomId, action, seekMs, trackIndex } = {}, ack) => {
      try {
        const result = await applyDjControl({
          roomId: roomId || socket.data.roomId,
          user: socket.data.user,
          action,
          seekMs,
          trackIndex,
        });
        if (typeof ack === 'function') ack(result);
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message || 'Control failed' });
      }
    });

    // 4. Room-Scoped Live Chat
    socket.on('chat:send', async ({ roomId, body } = {}, ack) => {
      try {
        const result = await sendRoomChat({
          roomId: roomId || socket.data.roomId,
          user: socket.data.user,
          body,
        });
        if (typeof ack === 'function') ack(result);
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message || 'Chat failed' });
      }
    });

    // 4b. DJ Room Moderation (mute/unmute handle, remove message)
    socket.on('dj:moderate', async ({ roomId, action, targetHandle, messageId } = {}, ack) => {
      try {
        const result = await moderateRoom({
          roomId: roomId || socket.data.roomId,
          user: socket.data.user,
          action,
          targetHandle,
          messageId,
        });
        if (typeof ack === 'function') ack(result);
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message || 'Moderation failed' });
      }
    });

    // 5. Ephemeral Stage Reactions
    socket.on('reaction:send', ({ roomId, emoji } = {}) => {
      emitReaction({ roomId: roomId || socket.data.roomId, user: socket.data.user, emoji });
    });

    socket.on('disconnect', async () => {
      const prevRoomId = socket.data.roomId;
      if (prevRoomId) {
        ensureRoomSet(prevRoomId).delete(socket.id);
        await broadcastPresence();
      }
    });
  });

  async function advanceRoomIfDue(roomId) {
    const room = await db.getRoom(roomId);
    if (!room || !room.isPlaying || room.tracks.length <= 1) {
      return { advanced: false, room };
    }
    const now = Date.now();
    const current = room.tracks[room.currentTrackIndex] || room.tracks[0];
    const durMs = Math.max(1000, current.durationSec * 1000);
    if (now - room.startedAtMs < durMs) {
      return { advanced: false, room };
    }
    const nextIdx = (room.currentTrackIndex + 1) % room.tracks.length;
    const updated = await db.updateRoomPlayback(room.id, {
      currentTrackIndex: nextIdx,
      startedAtMs: now,
      pausedOffsetMs: 0,
      isPlaying: true,
    });
    io.to(`room:${room.id}`).emit('room:sync', buildRoomSyncPayload(updated));
    io.emit('rooms:catalog-update', { rooms: await db.listRooms() });
    return { advanced: true, room: updated };
  }

  // Authoritative auto-advance loop for persistent Node servers (skipped on Vercel serverless to avoid out-of-scope pool warnings)
  let advancing = false;
  const autoAdvanceTimer = process.env.VERCEL
    ? null
    : setInterval(async () => {
        if (advancing) return;
        advancing = true;
        try {
          const now = Date.now();
          const rooms = await db.listRooms();
          for (const room of rooms) {
            if (!room.isPlaying || !room.tracks.length) continue;
            const current = room.tracks[room.currentTrackIndex] || room.tracks[0];
            const durMs = Math.max(1000, current.durationSec * 1000);
            if (now - room.startedAtMs >= durMs) {
              const nextIdx = (room.currentTrackIndex + 1) % room.tracks.length;
              const updated = await db.updateRoomPlayback(room.id, {
                currentTrackIndex: nextIdx,
                startedAtMs: now,
                pausedOffsetMs: 0,
                isPlaying: true,
              });
              io.to(`room:${room.id}`).emit('room:sync', buildRoomSyncPayload(updated));
              io.emit('rooms:catalog-update', { rooms: await db.listRooms() });
            }
          }
        } catch {
          // Ignore transient timer tick failures
        } finally {
          advancing = false;
        }
      }, 1000);

  return {
    io,
    getPresenceSnapshot,
    broadcastPresence,
    recordHttpHeartbeat,
    applyDjControl,
    sendRoomChat,
    moderateRoom,
    emitReaction,
    advanceRoomIfDue,
    async cleanupDeletedRoom(roomId) {
      roomMembers.delete(roomId);
      httpMembers.delete(roomId);
      mutedByRoom.delete(roomId);
      io.in(`room:${roomId}`).socketsLeave(`room:${roomId}`);
      await broadcastPresence();
    },
    async initAdapter() {
      adapterCleanup = await attachOptionalRedisAdapter(io, redisUrl);
      return adapterCleanup.mode;
    },
    async close() {
      if (autoAdvanceTimer) clearInterval(autoAdvanceTimer);
      await adapterCleanup.close();
      io.close();
    },
  };
}

module.exports = { createSyncEngine };
