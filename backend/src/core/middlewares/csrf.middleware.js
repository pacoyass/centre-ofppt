import crypto from 'node:crypto';
import { doubleCsrf } from 'csrf-csrf';
import { config } from '../config/index.js';

const ANON_COOKIE = 'ps-anon-id';

function getAnonIdFromReq(req) {
  const id = req.cookies[ANON_COOKIE];
  if (id && id.length >= 8) return id;
  return null;
}

export const setAnonCookie = (req, res, next) => {
  let id = getAnonIdFromReq(req);
  if (!id) {
    id = crypto.randomUUID();
    res.cookie(ANON_COOKIE, id, {
      httpOnly: true,
      sameSite: config.env === 'production' ? 'none' : 'lax',
      secure: config.env === 'production',
      path: '/',
      maxAge: 86400000,
    });
  }
  req.anonId = id;
  next();
};

const { generateCsrfToken, doubleCsrfProtection } = doubleCsrf({
  getSecret: (_req) => config.csrf.secret,
  cookieName: 'ps-csrf-token',
  cookieOptions: {
    httpOnly: true,
    sameSite: config.env === 'production' ? 'none' : 'lax',
    secure: config.env === 'production',
    path: '/',
  },
  size: 64,
  ignoredMethods: ['GET', 'HEAD', 'OPTIONS'],
  getCsrfTokenFromRequest: (req) => req.headers['x-csrf-token'],
  getSessionIdentifier: (req) => {
    const refreshToken = req.cookies.refreshToken;
    if (refreshToken) {
      return crypto.createHash('sha256').update(refreshToken).digest('hex');
    }
    return req.anonId || getAnonIdFromReq(req) || 'anonymous';
  },
});

export const csrfProtection = doubleCsrfProtection;

export const setCsrfCookie = (req, res, next) => {
  const token = generateCsrfToken(req, res);
  res.setHeader('x-csrf-token', token);
  next();
};
