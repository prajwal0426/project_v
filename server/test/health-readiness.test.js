import { randomBytes } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.NODE_ENV = 'test';
const { app } = await import('../src/app.js');

test('health reports each database readiness state without connection details', async () => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.deepEqual(Object.keys(body.databases).sort(), ['control', 'core', 'vault']);
    assert.deepEqual(Object.values(body.databases), ['unavailable', 'unavailable', 'unavailable']);
    assert.equal(JSON.stringify(body).includes('mongodb'), false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('database-dependent auth requests receive 503 while API remains available', async () => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/user/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.test', password: randomBytes(24).toString('base64url') })
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { message: 'API database is temporarily unavailable' });
  } finally {
    process.env.NODE_ENV = previousNodeEnv;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
