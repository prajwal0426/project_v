import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.NODE_ENV = 'test';
const { app } = await import('../src/app.js');

test('auth and legal endpoints exist under /api and not at the unprefixed paths', async () => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const legal = await fetch(`${baseUrl}/api/auth/legal-requirements`);
    assert.equal(legal.status, 200);
    assert.ok((await legal.json()).privacyPolicyVersion);

    const google = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(google.status, 400);
    assert.deepEqual(await google.json(), { message: 'Google credential or access token is required' });

    const login = await fetch(`${baseUrl}/api/auth/user/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(login.status, 422);

    for (const [path, method] of [
      ['/auth/google', 'POST'],
      ['/auth/legal-requirements', 'GET'],
      ['/auth/user/login', 'POST']
    ]) {
      const response = await fetch(`${baseUrl}${path}`, { method });
      assert.equal(response.status, 404, `${method} ${path} must not be mounted without /api`);
      assert.match((await response.json()).message, new RegExp(`Route not found: ${path.replaceAll('/', '\\/')}`));
    }
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
