import { randomBytes } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.ADMIN_USERNAME = randomBytes(12).toString('hex');
process.env.ADMIN_PASSWORD = randomBytes(32).toString('hex');
const { app } = await import('../src/app.js');
const { AdminDevice, AdminSecurityEvent, AdminSession } = await import('../src/models/index.js');

async function withServer(run) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('Admin login rejects incorrect credentials with the established response', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: randomBytes(24).toString('base64url') })
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: 'Invalid admin credentials' });
  });
});

test('Admin login fails closed with a safe configuration response if either credential is missing', async () => {
  const previousUsername = process.env.ADMIN_USERNAME;
  const previousPassword = process.env.ADMIN_PASSWORD;

  try {
    for (const missingName of ['ADMIN_USERNAME', 'ADMIN_PASSWORD']) {
      delete process.env[missingName];
      const responseBody = await withServer(async (baseUrl) => {
        const response = await fetch(`${baseUrl}/api/auth/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'not-a-real-admin', password: randomBytes(24).toString('base64url') })
        });
        assert.equal(response.status, 503);
        return response.json();
      });
      assert.deepEqual(responseBody, { message: 'Admin login is not configured' });
      process.env.ADMIN_USERNAME = previousUsername;
      process.env.ADMIN_PASSWORD = previousPassword;
    }
  } finally {
    if (previousUsername === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = previousUsername;
    if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previousPassword;
  }
});

test('Admin login issues a device-bound session only after backend credential validation', async (t) => {
  t.mock.method(AdminDevice, 'createIndexes', async () => undefined);
  t.mock.method(AdminDevice, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(AdminDevice, 'create', async (fields) => ({ _id: '507f1f77bcf86cd799439011', ...fields }));
  t.mock.method(AdminDevice, 'updateOne', async () => ({ acknowledged: true }));
  t.mock.method(AdminSecurityEvent, 'create', async () => ({ acknowledged: true }));
  t.mock.method(AdminSession, 'create', async () => ({ acknowledged: true }));

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'VERTEX test browser' },
      body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD })
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    const claims = jwt.verify(body.token, process.env.JWT_SECRET);
    assert.equal(body.account.role, 'admin');
    assert.equal(claims.role, 'admin');
    assert.equal(claims.deviceId, '507f1f77bcf86cd799439011');
    assert.equal(claims.username, undefined);
    assert.equal(body.account.password, undefined);
    assert.match(response.headers.get('set-cookie') || '', /vertex_admin_device=.*HttpOnly/i);
  });
});
