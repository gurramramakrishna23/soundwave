const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const multer = require('multer');
const QRCode = require('qrcode');
const config = require('../config');
const { extractAudioMetadata } = require('../audioMetadata');
const {
  sanitizeUser,
  setSessionCookie,
  clearSessionCookie,
  signWebhookBody,
  verifyWebhookSignature,
} = require('../auth');

function normalizeHandle(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 22);
  if (!cleaned) return '';
  return cleaned.startsWith('@') ? cleaned : `@${cleaned}`;
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors
  }
}

function resolveShareBaseUrl(req) {
  const host = req.get('host');
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const protocol = protoHeader === 'http' ? 'http' : 'https';
  const fallback = host ? `${protocol}://${host}` : 'https://soundwave-delta-three.vercel.app';
  const rawOrigin = String(req.query?.origin || '').trim();
  if (!rawOrigin) return fallback;
  try {
    const parsed = new URL(rawOrigin);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && (!host || parsed.host === host)) {
      return parsed.origin;
    }
  } catch {
    // Ignore malformed origin query
  }
  return fallback;
}

function isSafeAudioUrl(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val) return false;
  if (val.startsWith('/audio/') && /^\/audio\/[a-zA-Z0-9._/-]+$/.test(val) && !val.includes('..')) {
    return true;
  }
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function createAudioFileFilter(_req, file, cb) {
  const allowed = ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac'];
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!allowed.includes(ext)) return cb(new Error('Unsupported audio format'));
  return cb(null, true);
}

function createApiRouter({ db, syncEngine }) {
  const router = express.Router();
  const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  const uploadDir = config.UPLOAD_DIR;
  fs.mkdirSync(uploadDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadDir),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '.mp3').toLowerCase() || '.mp3';
        cb(null, `trk-${Date.now()}-${crypto.randomUUID().slice(0, 6)}${ext}`);
      },
    }),
    limits: { fileSize: 25 * 1024 * 1024 }, // 25MB max
    fileFilter: createAudioFileFilter,
  });

  const inspectUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, os.tmpdir()),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '.mp3').toLowerCase() || '.mp3';
        cb(null, `sw-inspect-${Date.now()}-${crypto.randomUUID().slice(0, 6)}${ext}`);
      },
    }),
    limits: { fileSize: 25 * 1024 * 1024 },
    fileFilter: createAudioFileFilter,
  });

  function buildGuestUser(rawHandle = '') {
    const clean = normalizeHandle(rawHandle);
    const handle = clean && clean.length >= 3 ? clean : `@wave.${crypto.randomUUID().slice(0, 4)}`;
    return {
      id: `u-${crypto.randomUUID().slice(0, 8)}`,
      handle,
      email: null,
      role: 'dj',
      requestedRole: 'dj',
      djApprovalStatus: 'approved',
      isGuest: true,
      createdAt: new Date().toISOString(),
    };
  }

  function ensureVisitorSession(req, res, next) {
    if (!req.user || !req.user.id) {
      const guest = buildGuestUser();
      setSessionCookie(res, guest, req);
      req.user = guest;
    }
    return next();
  }

  function isBlobEnabled() {
    return Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
  }

  router.get('/health', asyncRoute(async (_req, res) => {
    const rooms = await db.listRooms();
    res.json({
      status: 'ok',
      dbDialect: db.dialect,
      roomsCount: rooms.length,
      blobUploadEnabled: isBlobEnabled(),
      uptimeSec: Math.round(process.uptime()),
    });
  }));

  router.get('/time', (req, res) => {
    const serverT2 = Date.now();
    res.setHeader('Cache-Control', 'no-store');
    const clientT1 = Number(req.query?.t1);
    const serverT3 = Date.now();
    return res.json({
      clientT1: Number.isFinite(clientT1) ? clientT1 : serverT2,
      serverT2,
      serverT3,
    });
  });

  router.get('/rooms', ensureVisitorSession, asyncRoute(async (_req, res) => {
    const [rooms, presence] = await Promise.all([db.listRooms(), syncEngine.getPresenceSnapshot()]);
    res.json({
      rooms,
      presence,
      blobUploadEnabled: isBlobEnabled(),
      serverNowMs: Date.now(),
    });
  }));

  router.post('/rooms', ensureVisitorSession, asyncRoute(async (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    const genre = String(req.body?.genre || 'Electronic').trim().slice(0, 24) || 'Electronic';
    const themeKey = String(req.body?.themeKey || 'violet').trim().toLowerCase();
    const djName = String(req.body?.djName || req.user?.handle || 'DJ').trim().slice(0, 32);
    const djBio = String(req.body?.djBio || 'Live curated silent disco room').trim().slice(0, 90);

    if (name.length < 2) {
      return res.status(400).json({ error: 'Room name (2+ chars) is required' });
    }

    const room = await db.createRoom({ name, genre, themeKey, djName, djBio, ownerUserId: req.user.id });
    syncEngine.io.emit('rooms:catalog-update', { rooms: await db.listRooms() });
    return res.status(201).json({ room });
  }));

  router.delete('/rooms/:roomId', ensureVisitorSession, asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });

    const isOwner = !room.ownerUserId || room.ownerUserId === req.user.id;
    const isAdmin = req.user.role === 'admin';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Only the room creator or an admin can delete this room' });
    }

    const result = await db.deleteRoom(req.params.roomId);
    if (result.notFound) return res.status(404).json({ error: 'Room not found' });

    await syncEngine.cleanupDeletedRoom(req.params.roomId);
    const rooms = await db.listRooms();
    syncEngine.io.emit('room:deleted', { roomId: req.params.roomId });
    syncEngine.io.emit('rooms:catalog-update', { rooms });
    return res.json({ ok: true, deletedRoomId: req.params.roomId, rooms });
  }));

  router.post('/rooms/:roomId/advance', ensureVisitorSession, asyncRoute(async (req, res) => {
    const result = await syncEngine.advanceRoomIfDue(req.params.roomId);
    if (!result.room) return res.status(404).json({ error: 'Room not found' });
    return res.json(result);
  }));

  router.get('/rooms/:roomId/state', ensureVisitorSession, asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const advancedRes = await syncEngine.advanceRoomIfDue(req.params.roomId);
    if (!advancedRes.room) return res.status(404).json({ error: 'Room not found' });

    syncEngine.recordHttpHeartbeat(req.params.roomId, req.user);
    const [messages, presence] = await Promise.all([
      db.getRoomMessages(req.params.roomId, 50),
      syncEngine.getPresenceSnapshot(),
    ]);
    return res.json({
      ok: true,
      room: advancedRes.room,
      messages,
      presence,
      serverNowMs: Date.now(),
    });
  }));

  router.post('/rooms/:roomId/control', ensureVisitorSession, asyncRoute(async (req, res) => {
    const result = await syncEngine.applyDjControl({
      roomId: req.params.roomId,
      user: req.user,
      action: req.body?.action,
      seekMs: req.body?.seekMs,
      trackIndex: req.body?.trackIndex,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    return res.json({
      ok: true,
      room: result.room,
      serverNowMs: result.serverNowMs,
    });
  }));

  router.post('/rooms/:roomId/moderate', ensureVisitorSession, asyncRoute(async (req, res) => {
    const result = await syncEngine.moderateRoom({
      roomId: req.params.roomId,
      user: req.user,
      action: req.body?.action,
      targetHandle: req.body?.targetHandle,
      messageId: req.body?.messageId,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    return res.json({ ok: true });
  }));

  router.post('/rooms/:roomId/react', ensureVisitorSession, asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });
    const emitted = syncEngine.emitReaction({
      roomId: room.id,
      user: req.user,
      emoji: req.body?.emoji,
    });
    if (!emitted) return res.status(400).json({ error: 'Invalid reaction' });
    return res.json({ ok: true });
  }));

  router.get('/rooms/:roomId/invite', asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });
    return res.json({
      room: {
        id: room.id,
        code: room.code,
        name: room.name,
        genre: room.genre,
        accentHex: room.accentHex,
        djName: room.dj.name,
      },
    });
  }));

  router.get('/rooms/:roomId/qr', ensureVisitorSession, asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });

    const baseUrl = resolveShareBaseUrl(req);
    const shareUrl = `${baseUrl}/?room=${encodeURIComponent(room.id)}`;
    const format = String(req.query?.format || 'json').toLowerCase();
    const qrOpts = {
      width: 512,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#080808', light: '#FFFFFF' },
    };

    if (format === 'png') {
      const pngBuffer = await QRCode.toBuffer(shareUrl, qrOpts);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `inline; filename="soundwave-${room.id}-qr.png"`);
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(pngBuffer);
    }

    if (format === 'svg') {
      const svg = await QRCode.toString(shareUrl, { ...qrOpts, type: 'svg' });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(svg);
    }

    const qrDataUrl = await QRCode.toDataURL(shareUrl, qrOpts);
    return res.json({
      roomId: room.id,
      code: room.code,
      name: room.name,
      genre: room.genre,
      djName: room.dj.name,
      shareUrl,
      qrDataUrl,
    });
  }));

  router.get('/rooms/:roomId/messages', ensureVisitorSession, asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });
    return res.json({ messages: await db.getRoomMessages(room.id, 50) });
  }));

  router.post('/rooms/:roomId/messages', ensureVisitorSession, asyncRoute(async (req, res) => {
    const result = await syncEngine.sendRoomChat({
      roomId: req.params.roomId,
      user: req.user,
      body: req.body?.body,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    return res.status(201).json({ ok: true, message: result.message });
  }));

  router.get('/rooms/:roomId/tips', ensureVisitorSession, asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });
    return res.json(await db.getRoomTips(room.id, 15));
  }));

  router.get('/djs/:djName/follow', ensureVisitorSession, asyncRoute(async (req, res) => {
    const viewer = req.user?.handle || req.query.viewer || '';
    return res.json(await db.getDjFollowSummary(req.params.djName, viewer));
  }));

  router.post('/djs/:djName/follow', ensureVisitorSession, asyncRoute(async (req, res) => {
    const viewer = req.user?.handle || '@guest';
    return res.json(await db.toggleDjFollow(req.params.djName, viewer));
  }));

  // --- Passwordless Visitor Session & Display Handle Endpoints ---
  router.get('/auth/me', asyncRoute(async (req, res) => {
    if (req.user && req.user.id) {
      if (req.user.isGuest) {
        const guest = {
          id: req.user.id,
          handle: req.user.handle || `@wave.${crypto.randomUUID().slice(0, 4)}`,
          role: 'dj',
          isGuest: true,
        };
        return res.json({ user: guest });
      }
      const freshDbUser = await db.findUserById(req.user.id);
      if (freshDbUser) {
        const safe = sanitizeUser(freshDbUser);
        return res.json({ user: safe });
      }
    }

    const guest = buildGuestUser();
    setSessionCookie(res, guest, req);
    return res.json({ user: guest });
  }));

  router.post('/auth/guest', (req, res) => {
    const guest = buildGuestUser(req.body?.handle);
    setSessionCookie(res, guest, req);
    return res.json({ user: guest });
  });

  router.post('/auth/logout', (req, res) => {
    clearSessionCookie(res, req);
    return res.json({ ok: true });
  });

  router.patch('/auth/profile', ensureVisitorSession, asyncRoute(async (req, res) => {
    const nextHandleRaw = req.body?.handle ? normalizeHandle(req.body.handle) : req.user.handle;
    if (!nextHandleRaw || nextHandleRaw.length < 3) {
      return res.status(400).json({ error: 'Handle must be at least 3 characters' });
    }

    if (req.user.isGuest) {
      const updatedGuest = {
        id: req.user.id,
        handle: nextHandleRaw,
        role: 'dj',
        isGuest: true,
      };
      setSessionCookie(res, updatedGuest, req);
      for (const sock of syncEngine.io.sockets.sockets.values()) {
        if (sock.data?.user?.id === updatedGuest.id) {
          sock.data.user.handle = updatedGuest.handle;
        }
      }
      await syncEngine.broadcastPresence();
      return res.json({ user: updatedGuest });
    }

    const existing = await db.findUserById(req.user.id);
    if (!existing) {
      const updatedGuest = {
        id: req.user.id,
        handle: nextHandleRaw,
        role: 'dj',
        isGuest: true,
      };
      setSessionCookie(res, updatedGuest, req);
      return res.json({ user: updatedGuest });
    }
    if (nextHandleRaw.toLowerCase() !== existing.handle.toLowerCase() && (await db.findUserByHandle(nextHandleRaw))) {
      return res.status(409).json({ error: 'Handle already taken' });
    }
    const updated = await db.updateUserProfile(existing.id, {
      handle: nextHandleRaw,
      email: existing.email,
      passwordHash: existing.password_hash,
    });
    setSessionCookie(res, updated, req);
    return res.json({ user: updated });
  }));

  // --- Inspect Embedded Audio Metadata Before Upload ---
  router.post('/tracks/inspect', ensureVisitorSession, inspectUpload.single('audio'), async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Audio file is required' });
    }

    try {
      const metadata = await extractAudioMetadata(req.file.path, req.file.originalname);
      return res.json({ metadata });
    } finally {
      safeUnlink(req.file.path);
    }
  });

  // --- Issue Presigned Vercel Blob Upload URL (supports large songs > 4.5MB on Vercel) ---
  router.post('/blob/presign', ensureVisitorSession, async (req, res) => {
    if (!isBlobEnabled()) {
      return res.status(400).json({ error: 'Vercel Blob storage is not configured' });
    }

    const rawName = String(req.body?.filename || 'track.mp3');
    const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_') || 'track.mp3';
    const pathname = `audio/uploads/${Date.now()}-${crypto.randomUUID().slice(0, 6)}-${safeName}`;

    try {
      const { issueSignedToken, presignUrl } = await import('@vercel/blob');
      const oidcToken = req.header('x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN || undefined;
      const storeId = process.env.BLOB_STORE_ID || undefined;
      const signed = await issueSignedToken({
        pathname,
        operations: ['put'],
        allowedContentTypes: ['audio/*', 'application/octet-stream'],
        maximumSizeInBytes: 50 * 1024 * 1024,
        oidcToken,
        storeId,
      });
      const { presignedUrl } = await presignUrl(signed, {
        operation: 'put',
        access: 'public',
        pathname,
        addRandomSuffix: true,
        allowedContentTypes: ['audio/*', 'application/octet-stream'],
        maximumSizeInBytes: 50 * 1024 * 1024,
      });
      return res.json({ presignedUrl, pathname });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Failed to generate Blob upload URL' });
    }
  });

  // --- Curated Track Upload (File or Blob/Stream URL) ---
  router.post('/rooms/:roomId/tracks', ensureVisitorSession, upload.single('audio'), asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.params.roomId);
    if (!room) {
      safeUnlink(req.file?.path);
      return res.status(404).json({ error: 'Room not found' });
    }

    let extracted = null;
    let audioUrl = String(req.body?.audioUrl || '').trim();
    let durationSec = Number(req.body?.durationSec) || 180;

    if (req.file) {
      audioUrl = `/audio/uploads/${req.file.filename}`;
      extracted = await extractAudioMetadata(req.file.path, req.file.originalname);
      durationSec = extracted.durationSec;
    }

    const bodyTitle = String(req.body?.title || '').trim();
    const bodyArtist = String(req.body?.artist || '').trim();
    const rawBodyBpm = req.body?.bpm;

    const title = (bodyTitle || extracted?.title || '').slice(0, 80);
    const artist = (bodyArtist || extracted?.artist || room.dj.name).slice(0, 60);
    const bpmCandidate =
      rawBodyBpm !== undefined && rawBodyBpm !== '' ? Number(rawBodyBpm) : extracted?.bpm || 120;
    const bpm = Math.max(60, Math.min(200, Number(bpmCandidate) || 120));

    if (!title) {
      safeUnlink(req.file?.path);
      return res.status(400).json({ error: 'Track title or audio file is required' });
    }

    if (!audioUrl) {
      return res.status(400).json({ error: 'Provide an audio file upload or audioUrl' });
    }
    if (!isSafeAudioUrl(audioUrl)) {
      safeUnlink(req.file?.path);
      return res.status(400).json({ error: 'Invalid audioUrl scheme (must be /audio/... or https://...)' });
    }

    const safeDurationSec = Math.max(1, Math.min(7200, Math.round(Number(durationSec) || 180)));
    const track = await db.addTrackToRoom(room.id, { title, artist, bpm, durationSec: safeDurationSec, audioUrl });
    const updatedRoom = await db.getRoom(room.id);
    syncEngine.io.emit('rooms:catalog-update', { rooms: await db.listRooms() });
    return res.status(201).json({ track, room: updatedRoom, detectedSource: extracted?.source || 'manual' });
  }));

  router.delete('/rooms/:roomId/tracks/:trackId', ensureVisitorSession, asyncRoute(async (req, res) => {
    const targetRoom = await db.getRoom(req.params.roomId);
    if (!targetRoom) return res.status(404).json({ error: 'Room or track not found' });
    const isOwner = !targetRoom.ownerUserId || targetRoom.ownerUserId === req.user.id;
    if (!isOwner && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the room creator or an admin can remove tracks from this room' });
    }
    const result = await db.deleteTrackFromRoom(req.params.roomId, req.params.trackId);
    if (result.notFound) return res.status(404).json({ error: 'Room or track not found' });
    if (result.cannotDeleteLast) {
      return res.status(400).json({ error: 'Each room must keep at least 1 active track' });
    }

    syncEngine.io.to(`room:${req.params.roomId}`).emit('room:sync', {
      room: result.room,
      serverNowMs: Date.now(),
    });
    syncEngine.io.emit('rooms:catalog-update', { rooms: await db.listRooms() });
    return res.json({ ok: true, room: result.room });
  }));

  // --- DJ Tipping Intent Creation ---
  router.post('/tips/create-intent', ensureVisitorSession, asyncRoute(async (req, res) => {
    const room = await db.getRoom(req.body?.roomId);
    if (!room) return res.status(404).json({ error: 'Room not found' });

    const amountDollars = Number(req.body?.amountDollars);
    if (!Number.isFinite(amountDollars) || amountDollars < 1 || amountDollars > 500) {
      return res.status(400).json({ error: 'Tip amount must be between $1 and $500' });
    }

    const amountCents = Math.round(amountDollars * 100);
    const shoutout = String(req.body?.shoutout || '').trim().slice(0, 100);
    const senderHandle = req.user?.handle || normalizeHandle(req.body?.senderHandle) || '@nova.wav';
    const provider = config.STRIPE_SECRET_KEY
      ? 'stripe'
      : config.RAZORPAY_KEY_ID
        ? 'razorpay'
        : 'stripe_test_hmac';
    const providerPaymentId = `pi_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

    const tip = await db.createPendingTip({
      roomId: room.id,
      djName: room.dj.name,
      senderHandle,
      amountCents,
      currency: 'USD',
      shoutout,
      provider,
      providerPaymentId,
    });

    const eventPayload = {
      eventId: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
      provider,
      type: 'payment_intent.succeeded',
      providerPaymentId,
    };

    // Provide a signed demo webhook payload when running without live Stripe/Razorpay keys
    const responseData = {
      tip,
      mode: provider,
    };

    if (provider === 'stripe_test_hmac') {
      const raw = Buffer.from(JSON.stringify(eventPayload), 'utf8');
      responseData.demoWebhook = {
        payload: eventPayload,
        signature: signWebhookBody(raw, config.WEBHOOK_HMAC_SECRET),
      };
    }

    return res.status(201).json(responseData);
  }));

  return router;
}

/**
 * Signed Webhook Handler (mounted with express.raw for exact byte HMAC verification)
 */
function createWebhookHandler({ db, syncEngine }) {
  return async (req, res, next) => {
    try {
      await db.ready();
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
      const sig = req.header('x-soundwave-signature') || req.header('x-razorpay-signature') || '';
      const secret = config.WEBHOOK_HMAC_SECRET;

      if (!verifyWebhookSignature(rawBody, sig, secret)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }

      let parsed;
      try {
        parsed = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return res.status(400).json({ error: 'Malformed JSON webhook body' });
      }

      const { eventId, provider = 'stripe_test_hmac', providerPaymentId } = parsed;
      if (!eventId || !providerPaymentId) {
        return res.status(400).json({ error: 'eventId and providerPaymentId required' });
      }

      const result = await db.confirmTipIdempotent({ eventId, provider, providerPaymentId });
      if (result.notFound) {
        return res.status(404).json({ error: 'Referenced tip intent not found' });
      }
      if (result.duplicate) {
        return res.status(200).json({ received: true, duplicate: true });
      }

      // Broadcast real-time celebration & updated tip total to the room
      syncEngine.io.to(`room:${result.tip.roomId}`).emit('tip:confirmed', {
        tip: result.tip,
        tipTotalCents: result.tipTotalCents,
      });
      syncEngine.io.to(`room:${result.tip.roomId}`).emit('chat:message', result.chatMessage);
      syncEngine.io.emit('rooms:catalog-update', { rooms: await db.listRooms() });

      return res.status(200).json({
        received: true,
        duplicate: false,
        tip: result.tip,
        tipTotalCents: result.tipTotalCents,
      });
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { createApiRouter, createWebhookHandler };
