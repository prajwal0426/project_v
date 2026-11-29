import jwt from 'jsonwebtoken';

const TOKEN_ALGORITHM = 'HS256';
const SUPPORTED_ROLES = new Set(['user', 'company', 'admin', 'google-pending']);
const LEGACY_PERSONAL_CLAIMS = new Set(['email', 'name', 'username', 'googleSubject']);
const CLAIMS_BY_ROLE = {
  user: new Set(['id', 'role', 'tokenVersion']),
  company: new Set(['id', 'role', 'tokenVersion']),
  admin: new Set(['id', 'role', 'sid', 'deviceId']),
  'google-pending': new Set([
    'role',
    'pendingRegistrationId',
    'emailVerificationRequired',
    'emailVerificationExpiresAt',
    'emailVerificationResendAvailableAt'
  ])
};

function configurationError(message) {
  return Object.assign(new Error(message), { code: 'INVALID_JWT_CONFIGURATION' });
}

function validateExpiration(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,5}(ms|s|m|h|d|w|y)$/i.test(value)) {
    throw configurationError('JWT_EXPIRES_IN must be a positive duration such as 7d, 12h, or 30m.');
  }
}

export function validateJwtConfiguration() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw configurationError('JWT_SECRET is required. Configure it in the backend environment.');

  const secretBytes = Buffer.byteLength(secret, 'utf8');
  if (secretBytes < 32) {
    throw configurationError('JWT_SECRET must contain at least 32 bytes.');
  }

  if (process.env.NODE_ENV === 'production') {
    const placeholder = /^(replace|change|your|example|placeholder|secret|password|test|dummy|development)([_\s-]|$)/i;
    if (secretBytes < 64 || placeholder.test(secret) || new Set(secret).size < 12 || /^(.)\1+$/.test(secret)) {
      throw configurationError('Production JWT_SECRET must be a strong, externally generated secret of at least 64 bytes.');
    }
  }

  validateExpiration(process.env.JWT_EXPIRES_IN || '7d');
}

function normalizeClaims(payload, { fromToken = false } = {}) {
  const invalid = () => {
    throw fromToken
      ? new jwt.JsonWebTokenError('Invalid token claims')
      : new TypeError('JWT payload contains invalid or unsupported claims');
  };
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) invalid();

  const role = payload.role;
  if (!SUPPORTED_ROLES.has(role)) invalid();
  const allowedClaims = CLAIMS_BY_ROLE[role];
  const standardVerifiedClaims = new Set(['iat', 'exp']);
  if (Object.keys(payload).some((key) => (
    !allowedClaims.has(key)
    && !(fromToken && standardVerifiedClaims.has(key))
    && !(fromToken && LEGACY_PERSONAL_CLAIMS.has(key) && typeof payload[key] === 'string')
  ))) invalid();

  const claims = { role };
  if (role === 'google-pending') {
    if (!/^[A-Za-z0-9_-]{43}$/.test(String(payload.pendingRegistrationId || '')) || typeof payload.emailVerificationRequired !== 'boolean') invalid();
    claims.pendingRegistrationId = payload.pendingRegistrationId;
    claims.emailVerificationRequired = payload.emailVerificationRequired;

    for (const key of ['emailVerificationExpiresAt', 'emailVerificationResendAvailableAt']) {
      if (payload[key] !== undefined) {
        const date = new Date(payload[key]);
        if (Number.isNaN(date.getTime())) invalid();
        claims[key] = date.toISOString();
      }
    }
    return claims;
  }

  if (typeof payload.id !== 'string' && typeof payload.id?.toString !== 'function') invalid();
  claims.id = String(payload.id);
  if (!claims.id || claims.id.length > 128) invalid();

  if (role === 'admin') {
    if (claims.id !== 'env-admin' || typeof payload.sid !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(payload.sid) || typeof payload.deviceId !== 'string' || !/^[a-f\d]{24}$/i.test(payload.deviceId)) invalid();
    claims.sid = payload.sid;
    claims.deviceId = payload.deviceId;
    return claims;
  }

  if (payload.tokenVersion !== undefined) {
    if (!Number.isSafeInteger(payload.tokenVersion) || payload.tokenVersion < 0) invalid();
    claims.tokenVersion = payload.tokenVersion;
  }
  return claims;
}

export function signToken(payload, { expiresIn = process.env.JWT_EXPIRES_IN || '7d' } = {}) {
  validateJwtConfiguration();
  validateExpiration(expiresIn);
  return jwt.sign(normalizeClaims(payload), process.env.JWT_SECRET, {
    algorithm: TOKEN_ALGORITHM,
    expiresIn
  });
}

export function verifyToken(token) {
  validateJwtConfiguration();
  const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: [TOKEN_ALGORITHM] });
  return normalizeClaims(payload, { fromToken: true });
}
