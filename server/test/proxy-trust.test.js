import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.NODE_ENV = 'test';
const { app } = await import('../src/app.js');

test('Express trusts exactly one Render proxy hop before applying rate limits', async () => {
  assert.equal(app.get('trust proxy'), 1);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`, {
      headers: { 'X-Forwarded-For': '203.0.113.10' }
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).status, 'unavailable');

    const authResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({})
    });
    assert.equal(authResponse.status, 400);
    assert.deepEqual(await authResponse.json(), { message: 'Google credential or access token is required' });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
