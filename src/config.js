const os = require('os');
const path = require('path');
require('dotenv').config();

const IS_VERCEL = Boolean(process.env.VERCEL);

module.exports = {
  IS_VERCEL,
  PORT: Number(process.env.PORT || 4173),
  SESSION_SECRET: process.env.SESSION_SECRET || 'soundwave-dev-session-secret-change-in-prod',
  WEBHOOK_HMAC_SECRET: process.env.WEBHOOK_HMAC_SECRET || 'soundwave-dev-webhook-secret-change-in-prod',
  DB_PATH:
    process.env.DB_PATH ||
    (IS_VERCEL ? path.join(os.tmpdir(), 'soundwave.db') : path.resolve(__dirname, '..', 'data', 'soundwave.db')),
  DATABASE_URL: process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL || '',
  REDIS_URL: process.env.REDIS_URL || '',
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || '',
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || '',
  AUDIO_DIR: path.resolve(__dirname, '..', 'public', 'audio'),
  UPLOAD_DIR:
    process.env.UPLOAD_DIR ||
    (IS_VERCEL ? path.join(os.tmpdir(), 'soundwave-uploads') : path.resolve(__dirname, '..', 'public', 'audio', 'uploads')),
  PUBLIC_DIR: path.resolve(__dirname, '..', 'public'),
};
