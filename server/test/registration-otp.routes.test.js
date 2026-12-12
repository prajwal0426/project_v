import { randomBytes } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.EMAIL_OTP_SECRET = randomBytes(32).toString('hex');
process.env.EMAIL_VERIFICATION_ENABLED = 'true';
const { app } = await import('../src/app.js');
const { Credential, GooglePendingRegistration, User, Wallet } = await import('../src/models/index.js');
const { LEGAL_VERSIONS } = await import('../src/services/legal.service.js');
const testPassword = randomBytes(24).toString('base64url');

async function withServer(run) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function withoutSmtpConfiguration(t) {
  const names = ['EMAIL_VERIFICATION_ENABLED', 'EMAIL_OTP_SECRET', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.EMAIL_VERIFICATION_ENABLED = 'true';
  process.env.EMAIL_OTP_SECRET = randomBytes(32).toString('hex');
  for (const name of names.slice(2)) delete process.env[name];
}

function withSmtpButWithoutOtpSecret(t) {
  const names = ['EMAIL_VERIFICATION_ENABLED', 'EMAIL_OTP_SECRET', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.EMAIL_VERIFICATION_ENABLED = 'true';
  delete process.env.EMAIL_OTP_SECRET;
  process.env.SMTP_HOST = 'mail.example.test';
  process.env.SMTP_PORT = '587';
  process.env.SMTP_FROM = 'noreply@example.test';
  delete process.env.SMTP_SECURE;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;
}

test('registration OTP endpoint rejects malformed email addresses', async () => {
  await withServer(async (baseUrl) => {
    const requirements = await fetch(`${baseUrl}/api/auth/legal-requirements`);
    assert.equal((await requirements.json()).emailVerificationRequired, true);

    const invalidResponse = await fetch(`${baseUrl}/api/auth/registration-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' })
    });
    assert.equal(invalidResponse.status, 422);
  });
});

test('registration OTP reports an unavailable safe message and diagnostic code without SMTP configuration', async (t) => {
  withoutSmtpConfiguration(t);
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/registration-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'otp-config@example.test' })
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { message: 'Email verification is temporarily unavailable.' });
  });

  const serializedLogs = JSON.stringify(logs);
  assert.match(serializedLogs, /EMAIL_DELIVERY_NOT_CONFIGURED/);
  assert.match(serializedLogs, /registration-otp\.service\.js/);
  assert.equal(serializedLogs.includes('otp-config@example.test'), false);
  assert.equal(serializedLogs.includes(process.env.EMAIL_OTP_SECRET), false);
});

test('registration OTP reports a missing OTP secret before accessing MongoDB', async (t) => {
  withSmtpButWithoutOtpSecret(t);
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/registration-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'otp-secret-config@example.test' })
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { message: 'Email verification is temporarily unavailable.' });
  });

  const serializedLogs = JSON.stringify(logs);
  assert.match(serializedLogs, /EMAIL_OTP_SECRET_NOT_CONFIGURED/);
  assert.equal(serializedLogs.includes('otp-secret-config@example.test'), false);
});

test('OTP-specific rate limiting remains active when verification is enabled', async () => {
  process.env.EMAIL_VERIFICATION_ENABLED = 'true';
  await withServer(async (baseUrl) => {
    const responses = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      responses.push(await fetch(`${baseUrl}/api/auth/registration-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email' })
      }));
    }
    assert.equal(responses.at(-1).status, 429);
  });
});

test('registration route rejects missing OTP and rejects a six-digit OTP without its server session cookie', async () => {
  await withServer(async (baseUrl) => {
    const payload = {
      name: 'Test Member',
      email: 'new-member@custom-domain.example',
      password: testPassword,
      dateOfBirth: '2000-01-01',
      privacyPolicyAccepted: 'true',
      termsAccepted: 'true',
      ageConfirmed: 'true',
      privacyPolicyVersion: LEGAL_VERSIONS.privacyPolicy,
      termsVersion: LEGAL_VERSIONS.terms
    };

    const withoutCode = await fetch(`${baseUrl}/api/auth/user/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(withoutCode.status, 422);

    const malformedCode = await fetch(`${baseUrl}/api/auth/user/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, otp: 'abc123' })
    });
    assert.equal(malformedCode.status, 422);
    assert.equal(JSON.stringify(await malformedCode.json()).includes('abc123'), false);

    const withoutSession = await fetch(`${baseUrl}/api/auth/user/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, otp: '123456' })
    });
    assert.equal(withoutSession.status, 400);
    assert.match((await withoutSession.json()).message, /Invalid or expired verification code/);
  });
});

test('disabled verification allows normal registration without OTP, rejects duplicate email, and preserves login', async (t) => {
  const previous = process.env.EMAIL_VERIFICATION_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.EMAIL_VERIFICATION_ENABLED;
    else process.env.EMAIL_VERIFICATION_ENABLED = previous;
  });
  process.env.EMAIL_VERIFICATION_ENABLED = 'false';

  const accounts = new Map();
  const credentials = new Map();
  t.mock.method(User, 'create', async (fields) => {
    const key = fields.email.toLowerCase();
    if (accounts.has(key)) throw Object.assign(new Error('duplicate'), { code: 11000 });
    const account = { _id: '507f1f77bcf86cd799439011', ...fields };
    accounts.set(key, account);
    return account;
  });
  t.mock.method(Credential, 'create', async (fields) => {
    const credential = { _id: '507f1f77bcf86cd799439021', ...fields };
    credentials.set(fields.normalizedEmail, credential);
    return credential;
  });
  t.mock.method(Wallet, 'updateOne', async () => ({ acknowledged: true }));

  await withServer(async (baseUrl) => {
    const payload = {
      name: 'Test Member',
      email: 'new-member@custom-domain.example',
      password: testPassword,
      dateOfBirth: '2000-01-01',
      privacyPolicyAccepted: 'true',
      termsAccepted: 'true',
      ageConfirmed: 'true',
      privacyPolicyVersion: LEGAL_VERSIONS.privacyPolicy,
      termsVersion: LEGAL_VERSIONS.terms
    };

    const response = await fetch(`${baseUrl}/api/auth/user/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(response.status, 201);
    const registered = await response.json();
    assert.equal(registered.account.email, payload.email);
    assert.ok(registered.token);
    assert.equal(jwt.verify(registered.token, process.env.JWT_SECRET).email, undefined);

    const duplicate = await fetch(`${baseUrl}/api/auth/user/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(duplicate.status, 409);

    t.mock.method(Credential, 'findOne', (filter) => ({ select: async () => credentials.get(filter.normalizedEmail) || null }));
    t.mock.method(User, 'findById', async (id) => [...accounts.values()].find((account) => account._id === id) || null);
    t.mock.method(User, 'findByIdAndUpdate', async () => ({ acknowledged: true }));
    const login = await fetch(`${baseUrl}/api/auth/user/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: payload.email, password: payload.password })
    });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    assert.ok(loginBody.token);
    assert.equal(jwt.verify(loginBody.token, process.env.JWT_SECRET).email, undefined);

    const requirements = await fetch(`${baseUrl}/api/auth/legal-requirements`);
    assert.equal((await requirements.json()).emailVerificationRequired, false);

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const otpStart = await fetch(`${baseUrl}/api/auth/registration-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `member-${attempt}@custom-domain.example` })
      });
      assert.equal(otpStart.status, 200);
      assert.equal((await otpStart.json()).verificationRequired, false);
    }
  });
});

test('Google sign-in remains available while disabled and first-time Google registration completes consent without OTP', async (t) => {
  const previous = {
    emailVerificationEnabled: process.env.EMAIL_VERIFICATION_ENABLED,
    googleClientId: process.env.GOOGLE_CLIENT_ID
  };
  t.after(() => {
    if (previous.emailVerificationEnabled === undefined) delete process.env.EMAIL_VERIFICATION_ENABLED;
    else process.env.EMAIL_VERIFICATION_ENABLED = previous.emailVerificationEnabled;
    if (previous.googleClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previous.googleClientId;
  });
  process.env.EMAIL_VERIFICATION_ENABLED = 'false';
  process.env.GOOGLE_CLIENT_ID = '123456789012-testwebclient.apps.googleusercontent.com';

  let verifiedAudience;
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async ({ audience }) => {
    verifiedAudience = audience;
    return {
      getPayload: () => ({ email: 'google-member@example.com', name: 'Google Member', sub: 'google-subject', email_verified: true })
    };
  });
  t.mock.method(Credential, 'findOne', () => ({ select: async () => null }));
  const pendingRows = new Map();
  t.mock.method(GooglePendingRegistration, 'create', async (fields) => {
    const pending = { _id: '507f1f77bcf86cd799439031', ...fields };
    pendingRows.set(fields.pendingIdHash, pending);
    return pending;
  });
  t.mock.method(GooglePendingRegistration, 'findOne', (filter) => ({
    select() { return this; },
    lean: async () => {
      const pending = pendingRows.get(filter.pendingIdHash);
      return pending && pending.expiresAt > new Date() ? pending : null;
    }
  }));
  t.mock.method(GooglePendingRegistration, 'deleteOne', async (filter) => {
    for (const [hash, pending] of pendingRows) {
      if (filter._id === pending._id || filter.pendingIdHash === hash) pendingRows.delete(hash);
    }
    return { acknowledged: true };
  });
  t.mock.method(User, 'create', async (fields) => ({ _id: '507f1f77bcf86cd799439012', ...fields }));
  t.mock.method(Credential, 'create', async (fields) => ({ _id: '507f1f77bcf86cd799439022', ...fields }));
  t.mock.method(User, 'findByIdAndUpdate', async () => ({ acknowledged: true }));
  t.mock.method(Wallet, 'updateOne', async () => ({ acknowledged: true }));

  await withServer(async (baseUrl) => {
    const google = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'test-google-credential' })
    });
    assert.equal(google.status, 200);
    assert.equal(verifiedAudience, process.env.GOOGLE_CLIENT_ID);
    const pending = await google.json();
    assert.equal(pending.account.emailVerificationRequired, false);
    assert.ok(pending.token);
    const pendingClaims = jwt.verify(pending.token, process.env.JWT_SECRET);
    assert.equal(pendingClaims.role, 'google-pending');
    assert.match(pendingClaims.pendingRegistrationId, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(pendingClaims.email, undefined);
    assert.equal(pendingClaims.name, undefined);
    assert.equal(pendingClaims.googleSubject, undefined);

    const session = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: `Bearer ${pending.token}` }
    });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).account.email, 'google-member@example.com');

    const consent = await fetch(`${baseUrl}/api/auth/legal-consent`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pending.token}`
      },
      body: JSON.stringify({
        privacyPolicyAccepted: true,
        termsAccepted: true,
        ageConfirmed: true
      })
    });
    assert.equal(consent.status, 201);
    const account = await consent.json();
    assert.equal(account.account.email, 'google-member@example.com');
    assert.ok(account.token);
    assert.equal(pendingRows.size, 0);
  });
});

test('new Google registrations fail safely when email delivery is not configured', async (t) => {
  withoutSmtpConfiguration(t);
  const previousClientId = process.env.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  t.after(() => {
    if (previousClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previousClientId;
  });
  const logs = [];
  let pendingCreated = false;
  let pendingRemoved = false;

  t.mock.method(console, 'error', (...args) => logs.push(args));
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
    getPayload: () => ({ email: 'google-config@example.test', name: 'Google Test', sub: 'test-google-subject', email_verified: true })
  }));
  t.mock.method(Credential, 'findOne', () => ({ select: async () => null }));
  t.mock.method(GooglePendingRegistration, 'create', async (fields) => {
    pendingCreated = true;
    return { _id: 'test-pending-registration', ...fields };
  });
  t.mock.method(GooglePendingRegistration, 'deleteOne', async () => {
    pendingRemoved = true;
    return { acknowledged: true };
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'test-google-credential' })
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { message: 'Email verification is temporarily unavailable.' });
  });

  assert.equal(pendingCreated, true);
  assert.equal(pendingRemoved, true);
  const serializedLogs = JSON.stringify(logs);
  assert.match(serializedLogs, /EMAIL_DELIVERY_NOT_CONFIGURED/);
  assert.equal(serializedLogs.includes('google-config@example.test'), false);
  assert.equal(serializedLogs.includes(process.env.EMAIL_OTP_SECRET), false);
});

test('Google credential authentication fails closed when GOOGLE_CLIENT_ID is absent', async (t) => {
  const previousClientId = process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_ID;
  t.after(() => {
    if (previousClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previousClientId;
  });
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'test-google-credential' })
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { message: 'Google authentication is temporarily unavailable.' });
  });

  assert.match(JSON.stringify(logs), /GOOGLE_AUTH_NOT_CONFIGURED/);
});

test('Google verification failures do not expose OAuth tokens or client configuration', async (t) => {
  const previousClientId = process.env.GOOGLE_CLIENT_ID;
  const clientId = '123456789012-testwebclient.apps.googleusercontent.com';
  const credential = 'synthetic-google-token-for-safe-error-test';
  const internalMessage = `Google verification failed for ${clientId} and ${credential}`;
  process.env.GOOGLE_CLIENT_ID = clientId;
  t.after(() => {
    if (previousClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previousClientId;
  });

  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => {
    throw Object.assign(new Error(internalMessage), { code: 'INVALID_ID_TOKEN' });
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential })
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: 'Server error' });
  });

  const diagnostics = JSON.stringify(logs);
  assert.equal(diagnostics.includes(clientId), false);
  assert.equal(diagnostics.includes(credential), false);
  assert.equal(diagnostics.includes(internalMessage), false);
});
