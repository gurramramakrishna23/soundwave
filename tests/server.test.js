const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { io: ioClient } = require('socket.io-client');
const { createApp } = require('../src/appFactory');
const { parseFilenameMetadata } = require('../src/audioMetadata');

async function guestLogin(baseUrl, handle = '') {
  const res = await fetch(`${baseUrl}/api/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(handle ? { handle } : {}),
  });
  const data = await res.json();
  const cookie = res.headers.get('set-cookie')?.split(';')[0] || '';
  return { status: res.status, data, cookie };
}

function connectSocket(baseUrl, cookie) {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
      extraHeaders: cookie ? { Cookie: cookie } : undefined,
    });
    client.once('connect', () => resolve(client));
    client.once('connect_error', reject);
  });
}

describe('SoundWave Full-Stack Integration Tests', () => {
  let serverCtx;
  let baseUrl;
  let djCookie;
  let roomTechnoId;
  let roomLofiId;

  before(async () => {
    serverCtx = await createApp({ dbPath: ':memory:', redisUrl: '' });
    await new Promise((resolve) => {
      serverCtx.httpServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = serverCtx.httpServer.address();
    baseUrl = `http://127.0.0.1:${port}`;

    const djAuth = await guestLogin(baseUrl, '@dj.kaelen');
    assert.equal(djAuth.status, 200);
    djCookie = djAuth.cookie;
  });

  after(async () => {
    if (serverCtx) await serverCtx.close();
  });

  it('auto-issues passwordless visitor sessions for API and WebSocket access', async () => {
    const meRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(meRes.status, 200);
    const { user } = await meRes.json();
    assert.ok(user.id);
    assert.ok(user.handle.startsWith('@'));
    assert.equal(user.role, 'dj');
    assert.ok(meRes.headers.get('set-cookie')?.includes('sw_session='));

    const roomsRes = await fetch(`${baseUrl}/api/rooms`);
    assert.equal(roomsRes.status, 200);

    const directSocket = await connectSocket(baseUrl, '');
    directSocket.disconnect();
  });

  it('supports custom display handle updates and random guest handle generation', async () => {
    const g = await guestLogin(baseUrl);
    assert.equal(g.status, 200);
    assert.ok(g.data.user.handle.startsWith('@wave.'));

    const badHandleRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: g.cookie },
      body: JSON.stringify({ handle: 'a' }),
    });
    assert.equal(badHandleRes.status, 400);

    const profRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: g.cookie },
      body: JSON.stringify({ handle: '@custom_wave' }),
    });
    assert.equal(profRes.status, 200);
    const profBody = await profRes.json();
    assert.equal(profBody.user.handle, '@custom_wave');
    const updatedCookie = profRes.headers.get('set-cookie').split(';')[0];

    const meCheck = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: updatedCookie } });
    const meData = await meCheck.json();
    assert.equal(meData.user.handle, '@custom_wave');
  });

  it('starts with 0 starter channels, creates custom channels, and streams MP3 tracks', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.roomsCount, 0);

    const emptyRes = await fetch(`${baseUrl}/api/rooms`, { headers: { Cookie: djCookie } });
    assert.equal(emptyRes.status, 200);
    const { rooms: emptyRooms } = await emptyRes.json();
    assert.equal(emptyRooms.length, 0);

    const r1 = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({ name: 'Pulse Arena', genre: 'Techno', themeKey: 'infrared', djName: 'DJ Kaelen' }),
    });
    assert.equal(r1.status, 201);
    roomTechnoId = (await r1.json()).room.id;

    await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({ title: 'Nocturne II', artist: 'Solis', bpm: 128, durationSec: 30, audioUrl: '/audio/techno-2.mp3' }),
    });

    const r2 = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({ name: 'Midnight Tape', genre: 'Lo-Fi', themeKey: 'emerald', djName: 'Mira Sol' }),
    });
    assert.equal(r2.status, 201);
    roomLofiId = (await r2.json()).room.id;

    const roomsRes = await fetch(`${baseUrl}/api/rooms`, { headers: { Cookie: djCookie } });
    const { rooms } = await roomsRes.json();
    assert.equal(rooms.length, 2);

    const audioRes = await fetch(`${baseUrl}${rooms[0].tracks[0].audioUrl}`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.ok(audioRes.status === 200 || audioRes.status === 206);
  });

  it('performs NTP time:ping clock sync and tracks multi-room presence', async () => {
    const g1 = await guestLogin(baseUrl, '@alpha');
    const g2 = await guestLogin(baseUrl, '@beta');
    const c1 = await connectSocket(baseUrl, g1.cookie);
    const c2 = await connectSocket(baseUrl, g2.cookie);

    try {
      const t1 = Date.now();
      const pingRes = await new Promise((resolve) => c1.emit('time:ping', t1, resolve));
      assert.equal(pingRes.clientT1, t1);
      assert.equal(typeof pingRes.serverT2, 'number');
      assert.equal(typeof pingRes.serverT3, 'number');
      assert.ok(pingRes.serverT3 >= pingRes.serverT2);

      const j1 = await new Promise((resolve) => c1.emit('room:join', { roomId: roomTechnoId }, resolve));
      const j2 = await new Promise((resolve) => c2.emit('room:join', { roomId: roomTechnoId }, resolve));
      assert.equal(j1.ok, true);
      assert.equal(j2.presence.counts[roomTechnoId], 2);

      const j2Switch = await new Promise((resolve) => c2.emit('room:join', { roomId: roomLofiId }, resolve));
      assert.equal(j2Switch.presence.counts[roomTechnoId], 1);
      assert.equal(j2Switch.presence.counts[roomLofiId], 1);
    } finally {
      c1.disconnect();
      c2.disconnect();
    }
  });

  it('isolates room chat broadcasts and persists messages in SQLite', async () => {
    const g1 = await guestLogin(baseUrl, '@chatter1');
    const g2 = await guestLogin(baseUrl, '@chatter2');
    const c1 = await connectSocket(baseUrl, g1.cookie);
    const c2 = await connectSocket(baseUrl, g2.cookie);

    try {
      await new Promise((resolve) => c1.emit('room:join', { roomId: roomTechnoId }, resolve));
      await new Promise((resolve) => c2.emit('room:join', { roomId: roomLofiId }, resolve));

      let ambientReceived = false;
      c2.on('chat:message', () => {
        ambientReceived = true;
      });

      const sendAck = await new Promise((resolve) =>
        c1.emit('chat:send', { roomId: roomTechnoId, body: 'Disco groove check!' }, resolve)
      );
      assert.equal(sendAck.ok, true);

      await new Promise((r) => setTimeout(r, 80));
      assert.equal(ambientReceived, false);

      const joinSame = await new Promise((resolve) => c2.emit('room:join', { roomId: roomTechnoId }, resolve));
      assert.ok(joinSame.messages.some((m) => m.text === 'Disco groove check!'));
    } finally {
      c1.disconnect();
      c2.disconnect();
    }
  });

  it('allows room host to control playback, blocks non-host hijack, and broadcasts room:sync', async () => {
    const gListener = await guestLogin(baseUrl, '@just_listening');
    const listener = await connectSocket(baseUrl, gListener.cookie);
    try {
      await new Promise((resolve) => listener.emit('room:join', { roomId: roomTechnoId }, resolve));
      const denied = await new Promise((resolve) =>
        listener.emit('dj:control', { roomId: roomTechnoId, action: 'next' }, resolve)
      );
      assert.equal(denied.ok, false);

      const djSocket = await connectSocket(baseUrl, djCookie);
      try {
        const djJoin = await new Promise((resolve) => djSocket.emit('room:join', { roomId: roomTechnoId }, resolve));
        const initialIdx = djJoin.room.currentTrackIndex;
        const expectedNextIdx = (initialIdx + 1) % djJoin.room.tracks.length;

        const syncPromise = new Promise((resolve) => {
          listener.once('room:sync', resolve);
        });
        const ctrlAck = await new Promise((resolve) =>
          djSocket.emit('dj:control', { roomId: roomTechnoId, action: 'next' }, resolve)
        );
        assert.equal(ctrlAck.ok, true);
        assert.equal(ctrlAck.room.currentTrackIndex, expectedNextIdx);

        const synced = await syncPromise;
        assert.equal(synced.room.currentTrackIndex, expectedNextIdx);

        const stopAck = await new Promise((resolve) =>
          djSocket.emit('dj:control', { roomId: roomTechnoId, action: 'stop' }, resolve)
        );
        assert.equal(stopAck.ok, true);
        assert.equal(stopAck.room.isPlaying, false);
        assert.equal(stopAck.room.pausedOffsetMs, 0);

        const playAck = await new Promise((resolve) =>
          djSocket.emit('dj:control', { roomId: roomTechnoId, action: 'play' }, resolve)
        );
        assert.equal(playAck.ok, true);
        assert.equal(playAck.room.isPlaying, true);
      } finally {
        djSocket.disconnect();
      }
    } finally {
      listener.disconnect();
    }
  });

  it('validates webhook HMAC signatures and enforces strict idempotency on DJ tips', async () => {
    const fanAuth = await guestLogin(baseUrl, '@generous_fan');
    const client = await connectSocket(baseUrl, fanAuth.cookie);
    try {
      const joinAck = await new Promise((resolve) => client.emit('room:join', { roomId: roomLofiId }, resolve));
      const initialCents = joinAck.room.dj.tipTotalCents;

      const intentRes = await fetch(`${baseUrl}/api/tips/create-intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: fanAuth.cookie },
        body: JSON.stringify({
          roomId: roomLofiId,
          amountDollars: 15,
          shoutout: 'Idempotent Rhodes love!',
          senderHandle: '@generous_fan',
        }),
      });
      assert.equal(intentRes.status, 201);
      const { demoWebhook } = await intentRes.json();

      const badHook = await fetch(`${baseUrl}/api/webhooks/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-soundwave-signature': 'deadbeef0000',
        },
        body: JSON.stringify(demoWebhook.payload),
      });
      assert.equal(badHook.status, 401);

      const tipEventPromise = new Promise((resolve) => client.once('tip:confirmed', resolve));

      const goodHook = await fetch(`${baseUrl}/api/webhooks/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-soundwave-signature': demoWebhook.signature,
        },
        body: JSON.stringify(demoWebhook.payload),
      });
      assert.equal(goodHook.status, 200);
      const goodData = await goodHook.json();
      assert.equal(goodData.duplicate, false);
      assert.equal(goodData.tipTotalCents, initialCents + 1500);

      const broadcasted = await tipEventPromise;
      assert.equal(broadcasted.tip.amountCents, 1500);
      assert.equal(broadcasted.tipTotalCents, initialCents + 1500);

      const replayHook = await fetch(`${baseUrl}/api/webhooks/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-soundwave-signature': demoWebhook.signature,
        },
        body: JSON.stringify(demoWebhook.payload),
      });
      assert.equal(replayHook.status, 200);
      const replayData = await replayHook.json();
      assert.equal(replayData.duplicate, true);

      const roomsRes = await fetch(`${baseUrl}/api/rooms`, { headers: { Cookie: fanAuth.cookie } });
      const { rooms } = await roomsRes.json();
      const lofiRoom = rooms.find((r) => r.id === roomLofiId);
      assert.equal(lofiRoom.dj.tipTotalCents, initialCents + 1500);
    } finally {
      client.disconnect();
    }
  });

  it('auto-detects track title, artist, and BPM from filename fallback and embedded ID3 tags', async () => {
    const parsed1 = parseFilenameMetadata('01 - Daft Punk - One More Time (123 BPM).mp3');
    assert.equal(parsed1.artist, 'Daft Punk');
    assert.equal(parsed1.title, 'One More Time');
    assert.equal(parsed1.bpm, 123);

    const parsed2 = parseFilenameMetadata('Kaelen_Voss_-_Subharmonic_Velvet.wav');
    assert.equal(parsed2.artist, 'Kaelen Voss');
    assert.equal(parsed2.title, 'Subharmonic Velvet');

    const taggedPath = path.join(os.tmpdir(), `sw-test-tagged-${Date.now()}.mp3`);
    let uploadedDiskPath = null;
    try {
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-metadata',
        'title=Midnight Pulse',
        '-metadata',
        'artist=Luna Nova',
        '-metadata',
        'TBPM=132',
        taggedPath,
      ]);

      const mp3Bytes = fs.readFileSync(taggedPath);

      const inspectForm = new FormData();
      inspectForm.append('audio', new Blob([mp3Bytes], { type: 'audio/mpeg' }), 'random_filename_999.mp3');
      const inspectRes = await fetch(`${baseUrl}/api/tracks/inspect`, {
        method: 'POST',
        headers: { Cookie: djCookie },
        body: inspectForm,
      });
      assert.equal(inspectRes.status, 200);
      const { metadata } = await inspectRes.json();
      assert.equal(metadata.title, 'Midnight Pulse');
      assert.equal(metadata.artist, 'Luna Nova');
      assert.equal(metadata.bpm, 132);
      assert.equal(metadata.source, 'embedded_tags');

      const uploadForm = new FormData();
      uploadForm.append('audio', new Blob([mp3Bytes], { type: 'audio/mpeg' }), 'random_filename_999.mp3');
      const uploadRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/tracks`, {
        method: 'POST',
        headers: { Cookie: djCookie },
        body: uploadForm,
      });
      assert.equal(uploadRes.status, 201);
      const { track, detectedSource } = await uploadRes.json();
      assert.equal(track.title, 'Midnight Pulse');
      assert.equal(track.artist, 'Luna Nova');
      assert.equal(track.bpm, 132);
      assert.equal(detectedSource, 'embedded_tags');

      uploadedDiskPath = path.resolve(__dirname, '..', 'public', track.audioUrl.replace(/^\/+/, ''));
    } finally {
      try {
        fs.unlinkSync(taggedPath);
      } catch {}
      if (uploadedDiskPath) {
        try {
          fs.unlinkSync(uploadedDiskPath);
        } catch {}
      }
    }
  });

  it('deletes queue tracks safely, deletes custom rooms, and queries room tip ledgers', async () => {
    const createRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({
        name: 'Afterhours Test Club',
        genre: 'Melodic House',
        themeKey: 'cobalt',
        djName: 'DJ TestHost',
        djBio: 'Automated test showcase room',
      }),
    });
    assert.equal(createRes.status, 201);
    const { room } = await createRes.json();

    const badScheme1 = await fetch(`${baseUrl}/api/rooms/${room.id}/tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({
        title: 'Bad Protocol Track',
        artist: 'Test Bot',
        audioUrl: 'javascript:alert(1)',
      }),
    });
    assert.equal(badScheme1.status, 400);

    const badScheme2 = await fetch(`${baseUrl}/api/rooms/${room.id}/tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({
        title: 'Bad Data URI',
        artist: 'Test Bot',
        audioUrl: 'data:text/html,<script>alert(1)</script>',
      }),
    });
    assert.equal(badScheme2.status, 400);

    const addRes = await fetch(`${baseUrl}/api/rooms/${room.id}/tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({
        title: '<img src=x onerror=alert(1)> Safe Text',
        artist: 'Test Bot',
        bpm: 125,
        durationSec: 60,
        audioUrl: '/audio/techno-1.mp3',
      }),
    });
    assert.equal(addRes.status, 201);
    const { track: addedTrack } = await addRes.json();
    assert.equal(addedTrack.title, '<img src=x onerror=alert(1)> Safe Text');

    const otherVisitor = await guestLogin(baseUrl, '@other_visitor');
    const otherDelTrackRes = await fetch(`${baseUrl}/api/rooms/${room.id}/tracks/${addedTrack.id}`, {
      method: 'DELETE',
      headers: { Cookie: otherVisitor.cookie },
    });
    assert.equal(otherDelTrackRes.status, 403);

    const otherDelRoomRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
      method: 'DELETE',
      headers: { Cookie: otherVisitor.cookie },
    });
    assert.equal(otherDelRoomRes.status, 403);

    const delRes = await fetch(`${baseUrl}/api/rooms/${room.id}/tracks/${addedTrack.id}`, {
      method: 'DELETE',
      headers: { Cookie: djCookie },
    });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.ok, true);
    assert.equal(delBody.room.tracks.some((t) => t.id === addedTrack.id), false);

    const onlyTrackId = delBody.room.tracks[0].id;
    const lastDelRes = await fetch(`${baseUrl}/api/rooms/${room.id}/tracks/${onlyTrackId}`, {
      method: 'DELETE',
      headers: { Cookie: djCookie },
    });
    assert.equal(lastDelRes.status, 400);

    const tipsRes = await fetch(`${baseUrl}/api/rooms/${roomLofiId}/tips`, { headers: { Cookie: djCookie } });
    assert.equal(tipsRes.status, 200);
    const tipsBody = await tipsRes.json();
    assert.ok(Array.isArray(tipsBody.tips) && tipsBody.tips.length >= 1);
    assert.ok(tipsBody.topSupporters.some((s) => s.senderHandle === '@generous_fan' && s.totalCents >= 1500));

    const delRoomRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
      method: 'DELETE',
      headers: { Cookie: djCookie },
    });
    assert.equal(delRoomRes.status, 200);
    const delRoomData = await delRoomRes.json();
    assert.equal(delRoomData.ok, true);
    assert.equal(delRoomData.rooms.some((r) => r.id === room.id), false);
  });

  it('persists DJ follow toggles, supports room moderation, advance, and QR invites', async () => {
    const follow1 = await fetch(`${baseUrl}/api/djs/${encodeURIComponent('DJ Kaelen')}/follow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({}),
    });
    assert.equal(follow1.status, 200);
    const body1 = await follow1.json();
    assert.equal(body1.following, true);
    assert.equal(body1.followers, 1);

    const gMod = await guestLogin(baseUrl, '@loud_guest');
    const guest = await connectSocket(baseUrl, gMod.cookie);
    const dj = await connectSocket(baseUrl, djCookie);

    try {
      await new Promise((resolve) => guest.emit('room:join', { roomId: roomTechnoId }, resolve));
      await new Promise((resolve) => dj.emit('room:join', { roomId: roomTechnoId }, resolve));

      const unauthorizedMod = await new Promise((resolve) =>
        guest.emit('dj:moderate', { roomId: roomTechnoId, action: 'mute', targetHandle: '@someone' }, resolve)
      );
      assert.equal(unauthorizedMod.ok, false);

      const muteRes = await new Promise((resolve) =>
        dj.emit('dj:moderate', { roomId: roomTechnoId, action: 'mute', targetHandle: '@loud_guest' }, resolve)
      );
      assert.equal(muteRes.ok, true);

      const blockedChat = await new Promise((resolve) =>
        guest.emit('chat:send', { roomId: roomTechnoId, body: 'Should be muted' }, resolve)
      );
      assert.equal(blockedChat.ok, false);

      const advanceRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/advance`, {
        method: 'POST',
        headers: { Cookie: djCookie },
      });
      assert.equal(advanceRes.status, 200);
      const advanceData = await advanceRes.json();
      assert.equal(typeof advanceData.advanced, 'boolean');

      // Room invite preview & QR code generation (accessible without sign-in)
      const inviteRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/invite`);
      assert.equal(inviteRes.status, 200);
      const inviteBody = await inviteRes.json();
      assert.equal(inviteBody.room.id, roomTechnoId);
      assert.equal(inviteBody.room.ownerUserId, undefined);

      const qrJsonRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/qr`);
      assert.equal(qrJsonRes.status, 200);
      const qrJson = await qrJsonRes.json();
      assert.ok(qrJson.shareUrl.includes(`?room=${roomTechnoId}`));
      assert.ok(qrJson.qrDataUrl.startsWith('data:image/png;base64,'));

      const qrPngRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/qr?format=png`);
      assert.equal(qrPngRes.status, 200);
      assert.equal(qrPngRes.headers.get('content-type'), 'image/png');
    } finally {
      guest.disconnect();
      dj.disconnect();
    }
  });

  it('supports serverless HTTP NTP time probe, DJ playback control, live chat, moderation, and state polling', async () => {
    const timeRes = await fetch(`${baseUrl}/api/time?t1=1700000000000`);
    assert.equal(timeRes.status, 200);
    const timeBody = await timeRes.json();
    assert.equal(timeBody.clientT1, 1700000000000);
    assert.ok(typeof timeBody.serverT2 === 'number' && typeof timeBody.serverT3 === 'number');

    const nonHost = await guestLogin(baseUrl, '@http_listener');
    const deniedCtrl = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nonHost.cookie },
      body: JSON.stringify({ action: 'pause' }),
    });
    assert.equal(deniedCtrl.status, 403);

    const pauseRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({ action: 'pause' }),
    });
    assert.equal(pauseRes.status, 200);
    const pausedData = await pauseRes.json();
    assert.equal(pausedData.room.isPlaying, false);

    const playRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({ action: 'play' }),
    });
    assert.equal(playRes.status, 200);
    assert.equal((await playRes.json()).room.isPlaying, true);

    const chatRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nonHost.cookie },
      body: JSON.stringify({ body: 'Synced over HTTP fallback!' }),
    });
    assert.equal(chatRes.status, 201);
    const chatData = await chatRes.json();
    assert.equal(chatData.message.text, 'Synced over HTTP fallback!');

    const stateRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/state`, {
      headers: { Cookie: nonHost.cookie },
    });
    assert.equal(stateRes.status, 200);
    const stateBody = await stateRes.json();
    assert.equal(stateBody.ok, true);
    assert.ok(stateBody.messages.some((m) => m.id === chatData.message.id));
    assert.ok(stateBody.presence.counts[roomTechnoId] >= 1);

    const modDelRes = await fetch(`${baseUrl}/api/rooms/${roomTechnoId}/moderate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: djCookie },
      body: JSON.stringify({ action: 'delete_message', messageId: chatData.message.id }),
    });
    assert.equal(modDelRes.status, 200);
  });
});
