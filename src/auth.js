const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { SESSION_SECRET } = require('./config');

const COOKIE_NAME = 'sw_session';
const BCRYPT_ROUNDS = 10;

function hashPasswordSync(password) {
  return bcrypt.hashSync(String(password), BCRYPT_ROUNDS);
}

async function hashPassword(password) {
  return bcrypt.hash(String(password), BCRYPT_ROUNDS);
}

async function verifyPassword(password, storedHash) {
  if (!storedHash || typeof password !== 'string') return false;
  if (storedHash.startsWith('$2')) {
    return bcrypt.compare(password, storedHash);
  }
  // Backward compatibility if a legacy scrypt salt:hex entry exists
  if (storedHash.includes(':')) {
    const [salt, expectedHex] = storedHash.split(':');
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return false;
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    handle: row.handle,
    email: row.email || null,
    role: row.role || 'listener',
    requestedRole: row.requested_role || row.requestedRole || 'listener',
    djApprovalStatus: row.dj_approval_status || row.djApprovalStatus || 'none',
    isGuest: Boolean(row.is_guest ?? row.isGuest),
    createdAt: row.created_at || row.createdAt || null,
  };
}

function signToken(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadB64, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isSecureRequest(req) {
  return Boolean(process.env.VERCEL || req?.secure || req?.headers?.['x-forwarded-proto'] === 'https');
}

function setSessionCookie(res, user, req) {
  const token = signToken({
    id: user.id,
    handle: user.handle,
    role: user.role,
    isGuest: Boolean(user.isGuest),
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
}

function clearSessionCookie(res, req) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    path: '/',
  });
}

function parseCookiesFromHeader(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const val = decodeURIComponent(pair.slice(idx + 1).trim());
    out[key] = val;
  });
  return out;
}

function attachUserMiddleware(req, _res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  req.user = verifyToken(token);
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  return next();
}

function requireRegisteredAccount(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.user.isGuest) {
    return res.status(403).json({ error: 'Registered user account required.' });
  }
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Requires one of roles: ${roles.join(', ')}` });
    }
    return next();
  };
}

function signWebhookBody(rawBuffer, secret) {
  return crypto.createHmac('sha256', secret).update(rawBuffer).digest('hex');
}

function verifyWebhookSignature(rawBuffer, providedSig, secret) {
  if (!providedSig || typeof providedSig !== 'string') return false;
  const expected = signWebhookBody(rawBuffer, secret);
  const a = Buffer.from(providedSig.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  hashPasswordSync,
  verifyPassword,
  sanitizeUser,
  signToken,
  verifyToken,
  setSessionCookie,
  clearSessionCookie,
  parseCookiesFromHeader,
  attachUserMiddleware,
  requireAuth,
  requireRegisteredAccount,
  requireRole,
  signWebhookBody,
  verifyWebhookSignature,
};
