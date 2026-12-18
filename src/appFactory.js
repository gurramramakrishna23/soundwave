const http = require('http');
const express = require('express');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { SoundWaveDB } = require('./db/database');
const { attachUserMiddleware } = require('./auth');
const { createSyncEngine } = require('./syncEngine');
const { createApiRouter, createWebhookHandler } = require('./routes/api');

function createAppSync(overrides = {}) {
  const dbPath = overrides.dbPath || config.DB_PATH;
  const databaseUrl = overrides.databaseUrl ?? (overrides.dbPath === ':memory:' ? '' : config.DATABASE_URL);
  const uploadDir = overrides.uploadDir || config.UPLOAD_DIR;
  const publicDir = overrides.publicDir || config.PUBLIC_DIR;
  const redisUrl = overrides.redisUrl ?? config.REDIS_URL;

  const db = new SoundWaveDB({ dbPath, databaseUrl });
  const app = express();
  const httpServer = http.createServer(app);
  const syncEngine = createSyncEngine({ httpServer, db, redisUrl });

  app.use('/api', async (_req, _res, next) => {
    try {
      await db.ready();
      next();
    } catch (err) {
      next(err);
    }
  });

  // Raw body parser MUST precede express.json() for webhook HMAC verification
  app.post('/api/webhooks/payment', express.raw({ type: 'application/json' }), createWebhookHandler({ db, syncEngine }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(attachUserMiddleware);

  app.use('/api', createApiRouter({ db, syncEngine }));
  app.use('/audio/uploads', express.static(uploadDir, { acceptRanges: true }));
  app.use(express.static(publicDir, { acceptRanges: true }));

  // Return JSON errors cleanly for Multer upload / API failures
  app.use((err, _req, res, _next) => {
    const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
    res.status(status).json({ error: err.message || 'Request failed' });
  });

  return {
    app,
    httpServer,
    db,
    syncEngine,
    async initAdapter() {
      await db.init();
      return syncEngine.initAdapter();
    },
    async close() {
      await syncEngine.close();
      await new Promise((resolve) => httpServer.close(resolve));
      await db.close();
    },
  };
}

async function createApp(overrides = {}) {
  const ctx = createAppSync(overrides);
  const adapterMode = await ctx.initAdapter();
  return { ...ctx, adapterMode };
}

module.exports = { createApp, createAppSync };
