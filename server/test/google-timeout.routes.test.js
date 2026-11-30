import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
const { googleLogin } = await import('../src/controllers/auth.controller.js');

test('Google identity timeout returns a bounded, safe gateway response', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    throw new DOMException('simulated timeout', 'TimeoutError');
  });

  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };

  await googleLogin({ body: { access_token: 'test-only-access-token' } }, res, (error) => {
    throw error;
  });

  assert.equal(res.statusCode, 504);
  assert.deepEqual(res.body, { message: 'Google authentication timed out. Please try again.' });
});
