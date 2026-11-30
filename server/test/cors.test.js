import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'https://project-v-c4m.pages.dev,http://localhost:5173';
const { app } = await import('../src/app.js');

test('CORS allows configured frontend origins and rejects unknown origins before rate limiting', async () => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const productionPreflight = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://project-v-c4m.pages.dev',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type'
      }
    });
    assert.equal(productionPreflight.status, 204);
    assert.equal(productionPreflight.headers.get('access-control-allow-origin'), 'https://project-v-c4m.pages.dev');
    assert.equal(productionPreflight.headers.get('access-control-allow-credentials'), 'true');
    assert.match(productionPreflight.headers.get('access-control-allow-methods') || '', /POST/);

    const localPreflight = await fetch(`${baseUrl}/api/auth/legal-requirements`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'GET'
      }
    });
    assert.equal(localPreflight.status, 204);
    assert.equal(localPreflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(localPreflight.headers.get('access-control-allow-credentials'), 'true');

    const unknownPreflight = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted.example',
        'Access-Control-Request-Method': 'POST'
      }
    });
    assert.equal(unknownPreflight.status, 403);
    assert.equal(unknownPreflight.headers.get('access-control-allow-origin'), null);
    assert.equal(unknownPreflight.headers.get('access-control-allow-credentials'), null);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
