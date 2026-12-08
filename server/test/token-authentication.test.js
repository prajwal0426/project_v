import { randomBytes } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.JWT_EXPIRES_IN = '7d';

const { authenticate, authorize } = await import('../src/middleware/auth.middleware.js');
const { signToken, validateJwtConfiguration } = await import('../src/services/token.service.js');

async function runAuthentication(authorization) {
  const req = {
    headers: { authorization },
    get: () => 'VERTEX authentication test'
  };
  let responseStatus;
  let responseBody;
  let nextCalled = false;
  let nextError;
  const res = {
    status(status) { responseStatus = status; return this; },
    json(body) { responseBody = body; return this; }
  };

  await authenticate(req, res, (error) => {
    nextCalled = true;
    nextError = error;
  });
  return { req, responseStatus, responseBody, nextCalled, nextError };
}

test('JWT configuration requires a secret and a valid expiry duration', () => {
  const originalMode = process.env.NODE_ENV;
  const originalSecret = process.env.JWT_SECRET;
  const originalExpiry = process.env.JWT_EXPIRES_IN;
  try {
    delete process.env.JWT_SECRET;
    assert.throws(validateJwtConfiguration, /JWT_SECRET is required/);
    process.env.JWT_SECRET = originalSecret;
    process.env.JWT_EXPIRES_IN = 'forever';
    assert.throws(validateJwtConfiguration, /JWT_EXPIRES_IN must be a positive duration/);

    process.env.NODE_ENV = 'production';
    process.env.JWT_EXPIRES_IN = '7d';
    process.env.JWT_SECRET = randomBytes(1).toString('hex').repeat(64);
    assert.throws(validateJwtConfiguration, /Production JWT_SECRET must be a strong/);
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    assert.doesNotThrow(validateJwtConfiguration);
  } finally {
    process.env.NODE_ENV = originalMode;
    process.env.JWT_SECRET = originalSecret;
    process.env.JWT_EXPIRES_IN = originalExpiry;
  }
});

test('authentication rejects missing and malformed tokens with 401', async () => {
  const missing = await runAuthentication(undefined);
  assert.equal(missing.responseStatus, 401);
  assert.equal(missing.responseBody.message, 'Authentication token required');

  const malformed = await runAuthentication('Bearer not.a.jwt');
  assert.equal(malformed.responseStatus, 401);
});

test('authentication accepts a valid signed token and enforces its signed role', async () => {
  const token = signToken({ id: '507f1f77bcf86cd799439011', role: 'user', tokenVersion: 2 });
  const result = await runAuthentication(`Bearer ${token}`);
  assert.equal(result.nextCalled, true);
  assert.equal(result.nextError, undefined);
  assert.equal(result.req.user.role, 'user');

  let authorizationStatus;
  let authorizationPassed = false;
  authorize('admin')(
    { user: result.req.user },
    { status(status) { authorizationStatus = status; return this; }, json() { return this; } },
    () => { authorizationPassed = true; }
  );
  assert.equal(authorizationPassed, false);
  assert.equal(authorizationStatus, 403);
});

test('legacy account tokens remain valid without exposing their personal claims to handlers', async () => {
  const legacyToken = jwt.sign({
    id: '507f1f77bcf86cd799439011',
    role: 'user',
    email: 'legacy@example.test',
    tokenVersion: 0
  }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '7d' });
  const result = await runAuthentication(`Bearer ${legacyToken}`);
  assert.equal(result.nextCalled, true);
  assert.equal(result.req.user.email, undefined);
});

test('authentication rejects modified token claims and expired tokens', async () => {
  const validToken = signToken({ id: '507f1f77bcf86cd799439011', role: 'user' });
  const [header, encodedPayload, signature] = validToken.split('.');
  const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  payload.role = 'admin';
  const modifiedToken = `${header}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`;
  assert.equal((await runAuthentication(`Bearer ${modifiedToken}`)).responseStatus, 401);

  const expiredToken = signToken({ id: '507f1f77bcf86cd799439011', role: 'user' }, { expiresIn: '1ms' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const expired = await runAuthentication(`Bearer ${expiredToken}`);
  assert.equal(expired.responseStatus, 401);
  assert.equal(expired.responseBody.message, 'Session expired. Please sign in again.');
});

test('token creation refuses unnecessary personal and unsupported claims', () => {
  assert.throws(
    () => signToken({ id: '507f1f77bcf86cd799439011', role: 'user', email: 'person@example.test' }),
    /unsupported claims/
  );
});
