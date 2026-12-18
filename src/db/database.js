const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { hashPasswordSync, sanitizeUser } = require('../auth');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

function toPgSql(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

class SoundWaveDB {
  constructor(dbPathOrOptions, maybeDatabaseUrl = '') {
    let dbPath = ':memory:';
    let databaseUrl = maybeDatabaseUrl || '';

    if (typeof dbPathOrOptions === 'string') {
      dbPath = dbPathOrOptions;
    } else if (dbPathOrOptions && typeof dbPathOrOptions === 'object') {
      dbPath = dbPathOrOptions.dbPath || ':memory:';
      databaseUrl = dbPathOrOptions.databaseUrl ?? databaseUrl;
    }

    const usePostgres = Boolean(databaseUrl && dbPath !== ':memory:');
    this.dialect = usePostgres ? 'postgres' : 'sqlite';
    this.dbPath = dbPath;
    this.databaseUrl = databaseUrl;
    this.sqlite = null;
    this.pool = null;
    this._initPromise = null;
    this._initialized = false;

    if (this.dialect === 'postgres') {
      const { Pool } = require('pg');
      this.pool = new Pool({
        connectionString: databaseUrl,
        max: 5,
        idleTimeoutMillis: 10000,
      });
      try {
        const { attachDatabasePool } = require('@vercel/functions');
        attachDatabasePool(this.pool);
      } catch {
        // Optional outside Vercel Functions runtime
      }
      this.exec = this._createPgExec(this.pool);
    } else {
      if (dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      }
      this.sqlite = new DatabaseSync(dbPath);
      this.exec = this._createSqliteExec();
    }
  }

  _createSqliteExec() {
    const db = this.sqlite;
    return {
      async get(sql, ...params) {
        return db.prepare(sql).get(...params);
      },
      async all(sql, ...params) {
        return db.prepare(sql).all(...params);
      },
      async run(sql, ...params) {
        return db.prepare(sql).run(...params);
      },
      async batch(sql) {
        db.exec(sql);
      },
    };
  }

  _createPgExec(conn) {
    return {
      async get(sql, ...params) {
        const res = await conn.query(toPgSql(sql), params);
        return res.rows[0];
      },
      async all(sql, ...params) {
        const res = await conn.query(toPgSql(sql), params);
        return res.rows;
      },
      async run(sql, ...params) {
        const res = await conn.query(toPgSql(sql), params);
        return { changes: res.rowCount || 0 };
      },
      async batch(sql) {
        await conn.query(sql);
      },
    };
  }

  async withTransaction(fn) {
    if (this.dialect === 'postgres') {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(this._createPgExec(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback failure
        }
        throw err;
      } finally {
        client.release();
      }
    }

    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn(this._createSqliteExec());
      this.sqlite.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.sqlite.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  async init() {
    if (this._initialized) return;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
      if (this.dialect === 'sqlite') {
        await this.exec.batch('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
        await this.exec.batch(schemaSql);
        await this._ensureSqliteColumns();
      } else {
        await this.exec.batch(schemaSql);
        await this.exec.batch(`
          ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS requested_role TEXT NOT NULL DEFAULT 'listener';
          ALTER TABLE users ADD COLUMN IF NOT EXISTS dj_approval_status TEXT NOT NULL DEFAULT 'none';
          ALTER TABLE users ADD COLUMN IF NOT EXISTS is_guest INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE rooms ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email IS NOT NULL;
        `);
      }

      await this._seedIfEmpty();
      this._initialized = true;
    })();

    try {
      await this._initPromise;
    } catch (err) {
      this._initPromise = null;
      throw err;
    }
  }

  async ready() {
    if (!this._initialized) {
      await this.init();
    }
  }

  async _ensureSqliteColumns() {
    const userCols = new Set((await this.exec.all('PRAGMA table_info(users)')).map((c) => c.name));
    if (!userCols.has('email')) await this.exec.batch('ALTER TABLE users ADD COLUMN email TEXT');
    if (!userCols.has('requested_role')) {
      await this.exec.batch("ALTER TABLE users ADD COLUMN requested_role TEXT NOT NULL DEFAULT 'listener'");
    }
    if (!userCols.has('dj_approval_status')) {
      await this.exec.batch("ALTER TABLE users ADD COLUMN dj_approval_status TEXT NOT NULL DEFAULT 'none'");
    }
    if (!userCols.has('is_guest')) {
      await this.exec.batch('ALTER TABLE users ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0');
    }
    await this.exec.batch(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email IS NOT NULL'
    );

    const roomCols = new Set((await this.exec.all('PRAGMA table_info(rooms)')).map((c) => c.name));
    if (!roomCols.has('owner_user_id')) {
      await this.exec.batch('ALTER TABLE rooms ADD COLUMN owner_user_id TEXT');
    }
  }

  async _seedIfEmpty() {
    const existing = await this.exec.get('SELECT COUNT(*) AS cnt FROM users');
    if (Number(existing?.cnt || 0) > 0) return;

    const nowIso = new Date().toISOString();
    const adminPassHash = hashPasswordSync(process.env.ADMIN_SEED_PASSWORD || 'SoundWaveAdmin!2026');
    const djPassHash = hashPasswordSync(process.env.DJ_SEED_PASSWORD || 'soundwave-dj');
    const demoPassHash = hashPasswordSync('soundwave-user');

    const seedUsers = [
      ['u-admin', '@admin', 'admin@soundwave.local', adminPassHash, 'admin', 'admin', 'approved'],
      ['u-dj-kaelen', '@dj.kaelen', 'kaelen@soundwave.local', djPassHash, 'dj', 'dj', 'approved'],
      ['u-dj-mira', '@mira.sol', 'mira@soundwave.local', djPassHash, 'dj', 'dj', 'approved'],
      ['u-dj-vespera', '@vespera', 'vespera@soundwave.local', djPassHash, 'dj', 'dj', 'approved'],
      ['u-dj-nori', '@nori.sato', 'nori@soundwave.local', djPassHash, 'dj', 'dj', 'approved'],
      ['u-demo', '@nova.wav', 'nova@soundwave.local', demoPassHash, 'listener', 'listener', 'none'],
    ];

    const sql =
      this.dialect === 'postgres'
        ? `INSERT INTO users (
             id, handle, email, password_hash, role, requested_role, dj_approval_status, is_guest, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
           ON CONFLICT DO NOTHING`
        : `INSERT OR IGNORE INTO users (
             id, handle, email, password_hash, role, requested_role, dj_approval_status, is_guest, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`;

    await this.withTransaction(async (tx) => {
      for (const [id, handle, email, hash, role, reqRole, status] of seedUsers) {
        await tx.run(sql, id, handle, email, hash, role, reqRole, status, nowIso);
      }
    });
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    if (this.sqlite) {
      this.sqlite.close();
      this.sqlite = null;
    }
  }

  _formatRoom(row, tracks, tipTotalCents) {
    if (!row) return null;
    const safeIndex = tracks.length ? Number(row.current_track_index) % tracks.length : 0;
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      genre: row.genre,
      accentHex: row.accent_hex,
      accentRgb: row.accent_rgb,
      ownerUserId: row.owner_user_id || null,
      dj: {
        name: row.dj_name,
        initials: row.dj_initials,
        bio: row.dj_bio,
        tipTotalCents: Number(tipTotalCents || 0),
        tipGoalCents: Number(row.tip_goal_cents || 20000),
      },
      currentTrackIndex: safeIndex,
      startedAtMs: Number(row.started_at_ms),
      pausedOffsetMs: Number(row.paused_offset_ms || 0),
      isPlaying: Boolean(row.is_playing),
      tracks,
    };
  }

  _mapTrackRow(t) {
    return {
      id: t.id,
      position: Number(t.position),
      title: t.title,
      artist: t.artist,
      bpm: Number(t.bpm),
      durationSec: Number(t.duration_sec),
      audioUrl: t.audio_url,
    };
  }

  async listRooms() {
    await this.ready();
    const [rows, trackRows, tipRows] = await Promise.all([
      this.exec.all('SELECT * FROM rooms ORDER BY code ASC'),
      this.exec.all(
        'SELECT id, room_id, position, title, artist, bpm, duration_sec, audio_url FROM tracks ORDER BY position ASC'
      ),
      this.exec.all(
        "SELECT room_id, COALESCE(SUM(amount_cents), 0) AS total_cents FROM tips WHERE status = 'SUCCEEDED' GROUP BY room_id"
      ),
    ]);

    const tracksByRoom = new Map();
    for (const t of trackRows) {
      if (!tracksByRoom.has(t.room_id)) tracksByRoom.set(t.room_id, []);
      tracksByRoom.get(t.room_id).push(this._mapTrackRow(t));
    }

    const tipsByRoom = new Map();
    for (const tip of tipRows) {
      tipsByRoom.set(tip.room_id, Number(tip.total_cents || 0));
    }

    return rows.map((row) =>
      this._formatRoom(row, tracksByRoom.get(row.id) || [], tipsByRoom.get(row.id) || 0)
    );
  }

  async getRoom(roomId) {
    await this.ready();
    const row = await this.exec.get('SELECT * FROM rooms WHERE id = ?', roomId);
    if (!row) return null;

    const [trackRows, tipAgg] = await Promise.all([
      this.exec.all(
        'SELECT id, position, title, artist, bpm, duration_sec, audio_url FROM tracks WHERE room_id = ? ORDER BY position ASC',
        row.id
      ),
      this.exec.get(
        "SELECT COALESCE(SUM(amount_cents), 0) AS total_cents FROM tips WHERE room_id = ? AND status = 'SUCCEEDED'",
        row.id
      ),
    ]);

    return this._formatRoom(
      row,
      trackRows.map((t) => this._mapTrackRow(t)),
      Number(tipAgg?.total_cents || 0)
    );
  }

  async updateRoomPlayback(roomId, { currentTrackIndex, startedAtMs, pausedOffsetMs, isPlaying }) {
    await this.ready();
    await this.exec.run(
      'UPDATE rooms SET current_track_index = ?, started_at_ms = ?, paused_offset_ms = ?, is_playing = ? WHERE id = ?',
      currentTrackIndex,
      startedAtMs,
      pausedOffsetMs,
      isPlaying ? 1 : 0,
      roomId
    );
    return this.getRoom(roomId);
  }

  async addTrackToRoom(roomId, { title, artist, bpm, durationSec, audioUrl }) {
    await this.ready();
    const row = await this.exec.get('SELECT COALESCE(MAX(position), -1) AS max_pos FROM tracks WHERE room_id = ?', roomId);
    const id = `trk-${crypto.randomUUID().slice(0, 8)}`;
    const position = Number(row?.max_pos ?? -1) + 1;
    await this.exec.run(
      'INSERT INTO tracks (id, room_id, position, title, artist, bpm, duration_sec, audio_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      roomId,
      position,
      title,
      artist,
      bpm,
      durationSec,
      audioUrl
    );
    return { id, roomId, position, title, artist, bpm, durationSec, audioUrl };
  }

  async deleteTrackFromRoom(roomId, trackId) {
    await this.ready();
    const room = await this.getRoom(roomId);
    if (!room) return { notFound: true };
    if (room.tracks.length <= 1) return { cannotDeleteLast: true };

    const targetIdx = room.tracks.findIndex((t) => t.id === trackId);
    if (targetIdx === -1) return { notFound: true };

    await this.withTransaction(async (tx) => {
      await tx.run('DELETE FROM tracks WHERE id = ? AND room_id = ?', trackId, roomId);
      const remaining = await tx.all('SELECT id FROM tracks WHERE room_id = ? ORDER BY position ASC', roomId);
      for (let idx = 0; idx < remaining.length; idx++) {
        await tx.run('UPDATE tracks SET position = ? WHERE id = ?', idx, remaining[idx].id);
      }

      let nextIdx = room.currentTrackIndex;
      if (targetIdx < room.currentTrackIndex) nextIdx = Math.max(0, room.currentTrackIndex - 1);
      else if (nextIdx >= remaining.length) nextIdx = 0;

      await tx.run(
        'UPDATE rooms SET current_track_index = ?, started_at_ms = ? WHERE id = ?',
        nextIdx,
        targetIdx === room.currentTrackIndex ? Date.now() : room.startedAtMs,
        roomId
      );
    });

    return { deleted: true, room: await this.getRoom(roomId) };
  }

  async createRoom({ name, genre = 'Electronic', themeKey = 'violet', djName = 'Guest DJ', djBio = 'Live curated silent disco room', ownerUserId = null }) {
    await this.ready();
    const THEMES = {
      infrared: { hex: '#ff3b5c', rgb: '255, 59, 92', file: 'techno-1.mp3', bpm: 128, title: 'Subharmonic Velvet', artist: 'Kaelen Voss', dur: 30 },
      emerald: { hex: '#10e5a4', rgb: '16, 229, 164', file: 'lofi-1.mp3', bpm: 84, title: 'Rain on Glass 04', artist: 'Sora Hayashi', dur: 34.29 },
      amber: { hex: '#ffb020', rgb: '255, 176, 32', file: 'disco-1.mp3', bpm: 116, title: 'Golden Hour Boogie', artist: 'Vespera Collective', dur: 33.1 },
      cobalt: { hex: '#5c8dff', rgb: '92, 141, 255', file: 'ambient-1.mp3', bpm: 96, title: 'Lunar Horizon', artist: 'Haruki Abe', dur: 40 },
      violet: { hex: '#b47aff', rgb: '180, 122, 255', file: 'techno-2.mp3', bpm: 128, title: 'Nocturne Phase II', artist: 'Solis', dur: 30 },
    };
    const theme = THEMES[themeKey] || THEMES.violet;
    const countRow = await this.exec.get('SELECT COUNT(*) AS cnt FROM rooms');
    const code = `CH ${String(Number(countRow?.cnt || 0) + 1).padStart(2, '0')}`;
    const slug = String(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 16);
    const id = `${slug || 'room'}-${crypto.randomUUID().slice(0, 4)}`;
    const initials = String(djName || 'DJ')
      .replace(/[^a-zA-Z0-9 ]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'DJ';

    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    await this.withTransaction(async (tx) => {
      if (ownerUserId) {
        const ownerRow = await tx.get('SELECT id FROM users WHERE id = ?', ownerUserId);
        if (!ownerRow) {
          const guestHandle = `@${ownerUserId}`;
          const guestSql =
            this.dialect === 'postgres'
              ? `INSERT INTO users (id, handle, role, requested_role, dj_approval_status, is_guest, created_at)
                 VALUES (?, ?, 'dj', 'dj', 'approved', 1, ?) ON CONFLICT DO NOTHING`
              : `INSERT OR IGNORE INTO users (id, handle, role, requested_role, dj_approval_status, is_guest, created_at)
                 VALUES (?, ?, 'dj', 'dj', 'approved', 1, ?)`;
          await tx.run(guestSql, ownerUserId, guestHandle, nowIso);
        }
      }

      await tx.run(
        `INSERT INTO rooms (
          id, code, name, genre, accent_hex, accent_rgb, owner_user_id, dj_name, dj_initials, dj_bio,
          tip_goal_cents, current_track_index, started_at_ms, paused_offset_ms, is_playing
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 15000, 0, ?, 0, 1)`,
        id,
        code,
        name,
        genre,
        theme.hex,
        theme.rgb,
        ownerUserId,
        djName,
        initials,
        djBio,
        now
      );

      await tx.run(
        'INSERT INTO tracks (id, room_id, position, title, artist, bpm, duration_sec, audio_url) VALUES (?, ?, 0, ?, ?, ?, ?, ?)',
        `trk-${crypto.randomUUID().slice(0, 8)}`,
        id,
        theme.title,
        theme.artist,
        theme.bpm,
        theme.dur,
        `/audio/${theme.file}`
      );

      await tx.run(
        'INSERT INTO chat_messages (id, room_id, user_handle, is_dj, is_tip, tip_amount_cents, body, created_at) VALUES (?, ?, ?, 1, 0, 0, ?, ?)',
        `msg-${crypto.randomUUID().slice(0, 8)}`,
        id,
        djName,
        `Room "${name}" is live — drop tracks or tune in!`,
        nowIso
      );
    });

    return this.getRoom(id);
  }

  async deleteRoom(roomId) {
    await this.ready();
    const existing = await this.exec.get('SELECT id FROM rooms WHERE id = ?', roomId);
    if (!existing) return { notFound: true };

    await this.withTransaction(async (tx) => {
      await tx.run('DELETE FROM ledger_entries WHERE room_id = ?', roomId);
      await tx.run('DELETE FROM rooms WHERE id = ?', roomId);
    });

    return { deleted: true, roomId };
  }

  async getRoomTips(roomId, limit = 12) {
    await this.ready();
    const [tipRows, supRows] = await Promise.all([
      this.exec.all(
        `SELECT id, sender_handle, amount_cents, shoutout, confirmed_at
         FROM tips
         WHERE room_id = ? AND status = 'SUCCEEDED'
         ORDER BY confirmed_at DESC
         LIMIT ?`,
        roomId,
        limit
      ),
      this.exec.all(
        `SELECT sender_handle, SUM(amount_cents) AS total_cents, COUNT(*) AS tip_count
         FROM tips
         WHERE room_id = ? AND status = 'SUCCEEDED'
         GROUP BY sender_handle
         ORDER BY total_cents DESC
         LIMIT 5`,
        roomId
      ),
    ]);

    return {
      tips: tipRows.map((t) => ({
        id: t.id,
        senderHandle: t.sender_handle,
        amountCents: Number(t.amount_cents),
        shoutout: t.shoutout || '',
        confirmedAt: t.confirmed_at,
      })),
      topSupporters: supRows.map((s) => ({
        senderHandle: s.sender_handle,
        totalCents: Number(s.total_cents),
        tipCount: Number(s.tip_count),
      })),
    };
  }

  async getRoomMessages(roomId, limit = 40) {
    await this.ready();
    const rows = await this.exec.all(
      'SELECT id, room_id, user_handle, is_dj, is_tip, tip_amount_cents, body, created_at FROM chat_messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?',
      roomId,
      limit
    );
    return rows.reverse().map((r) => ({
      id: r.id,
      roomId: r.room_id,
      user: r.user_handle,
      isDj: Boolean(r.is_dj),
      isTip: Boolean(r.is_tip),
      amountCents: Number(r.tip_amount_cents || 0),
      text: r.body,
      createdAt: r.created_at,
    }));
  }

  async insertChatMessage({ roomId, userHandle, isDj = false, isTip = false, tipAmountCents = 0, body }) {
    await this.ready();
    const id = `msg-${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = new Date().toISOString();
    await this.exec.run(
      'INSERT INTO chat_messages (id, room_id, user_handle, is_dj, is_tip, tip_amount_cents, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      roomId,
      userHandle,
      isDj ? 1 : 0,
      isTip ? 1 : 0,
      tipAmountCents,
      body,
      createdAt
    );
    return {
      id,
      roomId,
      user: userHandle,
      isDj,
      isTip,
      amountCents: tipAmountCents,
      text: body,
      createdAt,
    };
  }

  async deleteChatMessage(messageId, roomId) {
    await this.ready();
    const res = await this.exec.run('DELETE FROM chat_messages WHERE id = ? AND room_id = ?', messageId, roomId);
    return (res.changes || 0) > 0;
  }

  async getDjFollowSummary(djName, viewerHandle = '') {
    await this.ready();
    const cleanDj = String(djName || '').trim();
    const row = await this.exec.get('SELECT COUNT(*) AS cnt FROM dj_follows WHERE dj_name = ?', cleanDj);
    const followers = Number(row?.cnt || 0);
    const cleanViewer = String(viewerHandle || '').trim().toLowerCase();
    let following = false;
    if (cleanViewer) {
      const hit = await this.exec.get(
        'SELECT 1 FROM dj_follows WHERE dj_name = ? AND lower(follower_handle) = ?',
        cleanDj,
        cleanViewer
      );
      following = Boolean(hit);
    }
    return { djName: cleanDj, followers, following };
  }

  async toggleDjFollow(djName, viewerHandle) {
    await this.ready();
    const cleanDj = String(djName || '').trim();
    const cleanViewer = String(viewerHandle || '@guest').trim().slice(0, 32);
    const existing = await this.exec.get(
      'SELECT follower_handle FROM dj_follows WHERE dj_name = ? AND lower(follower_handle) = ?',
      cleanDj,
      cleanViewer.toLowerCase()
    );
    if (existing) {
      await this.exec.run(
        'DELETE FROM dj_follows WHERE dj_name = ? AND follower_handle = ?',
        cleanDj,
        existing.follower_handle
      );
    } else {
      await this.exec.run(
        'INSERT INTO dj_follows (dj_name, follower_handle, created_at) VALUES (?, ?, ?)',
        cleanDj,
        cleanViewer,
        new Date().toISOString()
      );
    }
    return this.getDjFollowSummary(cleanDj, cleanViewer);
  }

  async findUserByHandle(handle) {
    await this.ready();
    return this.exec.get(
      'SELECT id, handle, email, password_hash, role, requested_role, dj_approval_status, is_guest, created_at FROM users WHERE lower(handle) = lower(?)',
      handle
    );
  }

  async findUserByEmail(email) {
    await this.ready();
    if (!email) return null;
    return this.exec.get(
      'SELECT id, handle, email, password_hash, role, requested_role, dj_approval_status, is_guest, created_at FROM users WHERE lower(email) = lower(?)',
      email
    );
  }

  async findUserByHandleOrEmail(identifier) {
    const raw = String(identifier || '').trim();
    if (!raw) return null;
    if (raw.includes('@') && raw.indexOf('@') > 0) {
      return this.findUserByEmail(raw);
    }
    const cleanHandle = raw.startsWith('@') ? raw : `@${raw}`;
    return this.findUserByHandle(cleanHandle);
  }

  async findUserById(id) {
    await this.ready();
    return this.exec.get(
      'SELECT id, handle, email, password_hash, role, requested_role, dj_approval_status, is_guest, created_at FROM users WHERE id = ?',
      id
    );
  }

  async createUser({ handle, email = null, passwordHash = null, role = 'listener', requestedRole = 'listener', djApprovalStatus = 'none', isGuest = false }) {
    await this.ready();
    const id = `u-${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = new Date().toISOString();
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    await this.exec.run(
      `INSERT INTO users (
        id, handle, email, password_hash, role, requested_role, dj_approval_status, is_guest, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      handle,
      cleanEmail,
      passwordHash || null,
      role,
      requestedRole,
      djApprovalStatus,
      isGuest ? 1 : 0,
      createdAt
    );
    return sanitizeUser({
      id,
      handle,
      email: cleanEmail,
      role,
      requested_role: requestedRole,
      dj_approval_status: djApprovalStatus,
      is_guest: isGuest ? 1 : 0,
      created_at: createdAt,
    });
  }

  async updateUserProfile(userId, { handle, email, passwordHash }) {
    await this.ready();
    const existing = await this.findUserById(userId);
    if (!existing) return null;
    const nextHandle = handle || existing.handle;
    const nextEmail = email !== undefined ? (email ? String(email).trim().toLowerCase() : null) : existing.email;
    const nextHash = passwordHash !== undefined ? passwordHash : existing.password_hash;

    await this.exec.run(
      'UPDATE users SET handle = ?, email = ?, password_hash = ? WHERE id = ?',
      nextHandle,
      nextEmail,
      nextHash,
      userId
    );
    return sanitizeUser(await this.findUserById(userId));
  }

  async requestDjUpgrade(userId) {
    await this.ready();
    const existing = await this.findUserById(userId);
    if (!existing) return null;
    if (existing.role === 'dj' || existing.role === 'admin') return sanitizeUser(existing);
    await this.exec.run(
      "UPDATE users SET requested_role = 'dj', dj_approval_status = 'pending' WHERE id = ?",
      userId
    );
    return sanitizeUser(await this.findUserById(userId));
  }

  async listAllUsers() {
    await this.ready();
    const rows = await this.exec.all(
      `SELECT id, handle, email, role, requested_role, dj_approval_status, is_guest, created_at
       FROM users
       WHERE is_guest = 0
       ORDER BY
         CASE dj_approval_status WHEN 'pending' THEN 0 ELSE 1 END,
         created_at DESC`
    );
    return rows.map(sanitizeUser);
  }

  async reviewDjApproval(userId, approved) {
    await this.ready();
    const existing = await this.findUserById(userId);
    if (!existing) return null;
    if (existing.role === 'admin') return sanitizeUser(existing);

    const nextRole = approved ? 'dj' : 'listener';
    const nextStatus = approved ? 'approved' : 'rejected';
    await this.exec.run(
      'UPDATE users SET role = ?, dj_approval_status = ? WHERE id = ?',
      nextRole,
      nextStatus,
      userId
    );
    return sanitizeUser(await this.findUserById(userId));
  }

  async createPendingTip({ roomId, djName, senderHandle, amountCents, currency = 'USD', shoutout = '', provider, providerPaymentId }) {
    await this.ready();
    const id = `tip-${crypto.randomUUID().slice(0, 12)}`;
    const createdAt = new Date().toISOString();
    await this.exec.run(
      `INSERT INTO tips (
        id, room_id, dj_name, sender_handle, amount_cents, currency, shoutout,
        status, provider, provider_payment_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
      id,
      roomId,
      djName,
      senderHandle,
      amountCents,
      currency,
      shoutout,
      provider,
      providerPaymentId,
      createdAt
    );

    return {
      id,
      roomId,
      djName,
      senderHandle,
      amountCents,
      currency,
      shoutout,
      status: 'PENDING',
      provider,
      providerPaymentId,
      createdAt,
    };
  }

  async confirmTipIdempotent({ eventId, provider, providerPaymentId }) {
    await this.ready();
    return this.withTransaction(async (tx) => {
      const seen = await tx.get('SELECT event_id FROM processed_webhook_events WHERE event_id = ?', eventId);
      if (seen) return { duplicate: true };

      const tip = await tx.get('SELECT * FROM tips WHERE provider_payment_id = ?', providerPaymentId);
      if (!tip) return { notFound: true };

      const nowIso = new Date().toISOString();
      await tx.run(
        'INSERT INTO processed_webhook_events (event_id, provider, processed_at) VALUES (?, ?, ?)',
        eventId,
        provider,
        nowIso
      );

      const amountCents = Number(tip.amount_cents);
      if (tip.status !== 'SUCCEEDED') {
        await tx.run("UPDATE tips SET status = 'SUCCEEDED', confirmed_at = ? WHERE id = ?", nowIso, tip.id);

        const djCredit = Math.round(amountCents * 0.95);
        const fee = amountCents - djCredit;
        await tx.run(
          'INSERT INTO ledger_entries (id, tip_id, room_id, dj_name, entry_type, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          `led-${crypto.randomUUID().slice(0, 8)}`,
          tip.id,
          tip.room_id,
          tip.dj_name,
          'CREDIT_DJ',
          djCredit,
          nowIso
        );
        await tx.run(
          'INSERT INTO ledger_entries (id, tip_id, room_id, dj_name, entry_type, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          `led-${crypto.randomUUID().slice(0, 8)}`,
          tip.id,
          tip.room_id,
          tip.dj_name,
          'PLATFORM_FEE',
          fee,
          nowIso
        );
      }

      const shoutText = tip.shoutout?.trim()
        ? tip.shoutout.trim()
        : `Dropped a $${(amountCents / 100).toFixed(0)} sonic wave for ${tip.dj_name}!`;

      const msgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
      await tx.run(
        'INSERT INTO chat_messages (id, room_id, user_handle, is_dj, is_tip, tip_amount_cents, body, created_at) VALUES (?, ?, ?, 0, 1, ?, ?, ?)',
        msgId,
        tip.room_id,
        tip.sender_handle,
        amountCents,
        shoutText,
        nowIso
      );

      const tipAgg = await tx.get(
        "SELECT COALESCE(SUM(amount_cents), 0) AS total_cents FROM tips WHERE room_id = ? AND status = 'SUCCEEDED'",
        tip.room_id
      );

      return {
        duplicate: false,
        tip: {
          id: tip.id,
          roomId: tip.room_id,
          djName: tip.dj_name,
          senderHandle: tip.sender_handle,
          amountCents,
          shoutout: shoutText,
          confirmedAt: nowIso,
        },
        tipTotalCents: Number(tipAgg?.total_cents || 0),
        chatMessage: {
          id: msgId,
          roomId: tip.room_id,
          user: tip.sender_handle,
          isDj: false,
          isTip: true,
          amountCents,
          text: shoutText,
          createdAt: nowIso,
        },
      };
    });
  }
}

module.exports = { SoundWaveDB };
