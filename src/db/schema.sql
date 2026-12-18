-- SoundWave PostgreSQL / SQLite-compatible Core Relational Schema

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'listener', -- 'listener' | 'dj' | 'admin'
  requested_role TEXT NOT NULL DEFAULT 'listener',
  dj_approval_status TEXT NOT NULL DEFAULT 'none', -- 'none' | 'pending' | 'approved' | 'rejected'
  is_guest INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  genre TEXT NOT NULL,
  accent_hex TEXT NOT NULL,
  accent_rgb TEXT NOT NULL,
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  dj_name TEXT NOT NULL,
  dj_initials TEXT NOT NULL,
  dj_bio TEXT NOT NULL,
  tip_goal_cents BIGINT NOT NULL DEFAULT 20000,
  current_track_index INTEGER NOT NULL DEFAULT 0,
  started_at_ms BIGINT NOT NULL,
  paused_offset_ms BIGINT NOT NULL DEFAULT 0,
  is_playing INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  bpm INTEGER NOT NULL,
  duration_sec DOUBLE PRECISION NOT NULL,
  audio_url TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_handle TEXT NOT NULL,
  is_dj INTEGER NOT NULL DEFAULT 0,
  is_tip INTEGER NOT NULL DEFAULT 0,
  tip_amount_cents BIGINT DEFAULT 0,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tips (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  dj_name TEXT NOT NULL,
  sender_handle TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  shoutout TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING', -- 'PENDING' | 'SUCCEEDED' | 'FAILED'
  provider TEXT NOT NULL DEFAULT 'stripe_test',
  provider_payment_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);

CREATE TABLE IF NOT EXISTS processed_webhook_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  tip_id TEXT NOT NULL REFERENCES tips(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL,
  dj_name TEXT NOT NULL,
  entry_type TEXT NOT NULL, -- 'CREDIT_DJ' | 'PLATFORM_FEE'
  amount_cents BIGINT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dj_follows (
  dj_name TEXT NOT NULL,
  follower_handle TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (dj_name, follower_handle)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email IS NOT NULL;
