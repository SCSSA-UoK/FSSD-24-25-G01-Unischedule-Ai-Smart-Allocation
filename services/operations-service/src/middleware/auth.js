const crypto = require('node:crypto');
const { loadConfig } = require('../config/env');

const DEV_MOCK_JWT_SECRET = 'dev-only-unischedule-operations-jwt-secret';

function base64UrlEncode(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buffer.toString('base64url');
}

function base64UrlDecodeToString(segment) {
  if (typeof segment !== 'string' || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error('Malformed base64url segment.');
  }
  return Buffer.from(segment, 'base64url').toString('utf8');
}

function normalizeRole(rawRole) {
  if (typeof rawRole !== 'string') {
    return '';
  }
  return rawRole.trim().toLowerCase().replace(/^role_/, '');
}

function extractPrimaryRole(payload) {
  if (typeof payload.role === 'string' && payload.role.trim() !== '') {
    return normalizeRole(payload.role);
  }
  if (Array.isArray(payload.roles) && payload.roles.length > 0) {
    const normalized = payload.roles.map(normalizeRole).filter(Boolean);
    if (normalized.includes('admin')) return 'admin';
    if (normalized.includes('administrator')) return 'administrator';
    if (normalized.includes('operator')) return 'operator';
    return normalized[0] || '';
  }
  return '';
}

function resolveJwtSecret(config = loadConfig()) {
  if (config.jwtSecret && String(config.jwtSecret).trim().length >= 16) {
    return String(config.jwtSecret).trim();
  }
  if (config.useMockClients) {
    return DEV_MOCK_JWT_SECRET;
  }
  return null;
}

function signAuthToken(
  { userId, role, expiresInSeconds = 3600 },
  { secret = resolveJwtSecret(), nowSeconds = Math.floor(Date.now() / 1000) } = {}
) {
  if (!secret) {
    throw new Error('JWT secret is not configured.');
  }
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new Error('userId is required to sign token.');
  }
  const normalizedRole = normalizeRole(role);
  if (!normalizedRole) {
    throw new Error('role is required to sign token.');
  }

  const headerSegment = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadSegment = base64UrlEncode(
    JSON.stringify({
      sub: userId.trim(),
      role: normalizedRole,
      iat: nowSeconds,
      exp: nowSeconds + expiresInSeconds
    })
  );
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signature = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}

function verifyJwtHs256(token, secret, { nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) {
    const err = new Error('Malformed bearer token.');
    err.status = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecodeToString(parts[0]));
    payload = JSON.parse(base64UrlDecodeToString(parts[1]));
  } catch {
    const err = new Error('Invalid token encoding.');
    err.status = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  if (!header || header.alg !== 'HS256') {
    const err = new Error('Unsupported token algorithm.');
    err.status = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  const signingInput = `${parts[0]}.${parts[1]}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  let actualSig;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(parts[2])) {
      throw new Error('Invalid signature characters.');
    }
    actualSig = Buffer.from(parts[2], 'base64url');
  } catch {
    const err = new Error('Invalid token signature.');
    err.status = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    const err = new Error('Invalid token signature.');
    err.status = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
    const err = new Error('Authentication token has expired.');
    err.status = 401;
    err.code = 'TOKEN_EXPIRED';
    throw err;
  }

  if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || nowSeconds < payload.nbf)) {
    const err = new Error('Authentication token is not yet valid.');
    err.status = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  const userId = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const role = extractPrimaryRole(payload);
  if (!userId || !role) {
    const err = new Error('Token is missing required identity or role claims.');
    err.status = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  return { userId, role, claims: payload };
}

async function verifyViaPlatformService(token, config, fetchImpl = global.fetch) {
  const url = `${config.platformBaseUrl}/api/auth/me`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal
    });

    if (response.status === 401 || response.status === 403) {
      const err = new Error('Platform rejected authentication token.');
      err.status = 401;
      err.code = 'UNAUTHORIZED';
      throw err;
    }

    if (!response.ok) {
      const err = new Error('Unable to verify credentials with Platform service.');
      err.status = 503;
      err.code = 'AUTH_SERVICE_UNAVAILABLE';
      throw err;
    }

    const data = await response.json();
    const userId = String(data.userId || data.id || data.sub || '').trim();
    const role = extractPrimaryRole(data);

    if (!userId || !role) {
      const err = new Error('Platform identity response is missing userId or role.');
      err.status = 401;
      err.code = 'UNAUTHORIZED';
      throw err;
    }

    return { userId, role, claims: data };
  } catch (error) {
    if (error.status) throw error;
    const err = new Error('Authentication verification with Platform service failed.');
    err.status = 503;
    err.code = 'AUTH_SERVICE_UNAVAILABLE';
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function extractBearerToken(request) {
  const header = request.header('authorization');
  if (!header || typeof header !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : '__MALFORMED__';
}

function createAuthMiddleware({ configProvider = loadConfig, fetchImpl = global.fetch } = {}) {
  async function verifyRequestToken(token) {
    const config = configProvider();
    if (config.verifyAuthViaPlatform) {
      return verifyViaPlatformService(token, config, fetchImpl);
    }

    const secret = resolveJwtSecret(config);
    if (!secret) {
      const err = new Error('Authentication verification is not configured on Operations service.');
      err.status = 503;
      err.code = 'AUTH_NOT_CONFIGURED';
      throw err;
    }

    return verifyJwtHs256(token, secret);
  }

  async function requireAuthenticated(request, response, next) {
    try {
      const token = extractBearerToken(request);
      if (!token) {
        const err = new Error('Bearer authentication token is required.');
        err.status = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
      }
      if (token === '__MALFORMED__') {
        const err = new Error('Authorization header must use Bearer <token> format.');
        err.status = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
      }

      request.auth = await verifyRequestToken(token);
      return next();
    } catch (error) {
      return next(error);
    }
  }

  async function optionalAuthenticate(request, response, next) {
    try {
      const token = extractBearerToken(request);
      if (!token) {
        request.auth = null;
        return next();
      }
      if (token === '__MALFORMED__') {
        const err = new Error('Authorization header must use Bearer <token> format.');
        err.status = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
      }

      request.auth = await verifyRequestToken(token);
      return next();
    } catch (error) {
      return next(error);
    }
  }

  function requireRoles(allowedRoles) {
    const normalizedAllowed = new Set(allowedRoles.map(normalizeRole));
    return async function roleGuard(request, response, next) {
      await requireAuthenticated(request, response, (err) => {
        if (err) return next(err);
        if (!request.auth || !normalizedAllowed.has(request.auth.role)) {
          const forbidden = new Error('Insufficient role permissions for this operation.');
          forbidden.status = 403;
          forbidden.code = 'FORBIDDEN';
          return next(forbidden);
        }
        return next();
      });
    };
  }

  return {
    requireAuthenticated,
    optionalAuthenticate,
    requireRoles,
    requireAdmin: requireRoles(['admin', 'administrator']),
    requireRecoveryRole: requireRoles(['admin', 'administrator', 'operator'])
  };
}

const defaultAuth = createAuthMiddleware();

module.exports = {
  DEV_MOCK_JWT_SECRET,
  normalizeRole,
  resolveJwtSecret,
  signAuthToken,
  verifyJwtHs256,
  createAuthMiddleware,
  requireAuthenticated: defaultAuth.requireAuthenticated,
  optionalAuthenticate: defaultAuth.optionalAuthenticate,
  requireRoles: defaultAuth.requireRoles,
  requireAdmin: defaultAuth.requireAdmin,
  requireRecoveryRole: defaultAuth.requireRecoveryRole
};
