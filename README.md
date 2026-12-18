# SoundWave — Real-Time Multi-Room Synchronized Virtual Silent Disco

A full-stack synchronized listening platform where distributed web clients tune into curated audio rooms locked to an authoritative master clock via **Socket.io** and the **Web Audio API**, complete with multi-room channel hopping, persistent live chat, DJ deck controls, and idempotent webhook-verified DJ tipping.

## Features

- **NTP-Style Clock Sync (`time:ping` / `time:pong`)**: Estimates client-to-server clock offset ($\theta$) and RTT, driving real-time **elastic `playbackRate` drift correction** (`0.97x` / `1.03x`) on streamed MP3 tracks.
- **4 Synchronized Silent Disco Rooms**: Switch seamlessly between `CH 01 · Techno`, `CH 02 · Lo-Fi`, `CH 03 · Nu-Disco`, and `CH 04 · Ambient` with dynamic lighting, audio-reactive radial spectrum (`AnalyserNode`), and live listener aura dots.
- **Interactive Room Chat & Reactions**: Room-isolated Socket.io broadcasts persisted in SQLite (`node:sqlite`), plus floating reactions.
- **DJ Booth Controls & Track Uploads**: Sign in as a resident DJ (e.g., `@dj.kaelen` / `soundwave-dj`) to control Play/Pause/Next/Prev in real time or upload new curated tracks (`multer` + `ffprobe`).
- **Signed Webhook DJ Tipping**: Creates `PENDING` tip intents, verifies HMAC-SHA256 webhook signatures over raw request bytes, enforces idempotency via `processed_webhook_events`, records double-entry rows in `ledger_entries`, and broadcasts `tip:confirmed` celebrations to the room.
- **Production Scaling Ready**: Optional `REDIS_URL` (`@socket.io/redis-adapter`) and PostgreSQL schema (`src/db/schema.sql` + `docker-compose.yml`).

## Quick Start

```bash
npm install
npm run seed:audio   # Generates 8 curated MP3 tracks via FFmpeg
npm test             # Runs integration test suite
npm start            # Starts server at http://localhost:4173
```
