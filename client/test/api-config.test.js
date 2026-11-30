import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveApiBaseUrl } from '../src/services/api-config.js';

const backendOrigin = 'https://project-v-fo45.onrender.com';

test('backend origin receives the API prefix exactly once for auth endpoints', () => {
  const baseUrl = resolveApiBaseUrl(backendOrigin);

  assert.equal(baseUrl, `${backendOrigin}/api`);
  assert.equal(`${baseUrl}/auth/google`, `${backendOrigin}/api/auth/google`);
  assert.equal(`${baseUrl}/auth/legal-requirements`, `${backendOrigin}/api/auth/legal-requirements`);
  assert.equal(`${baseUrl}/auth/user/login`, `${backendOrigin}/api/auth/user/login`);
});

test('existing API prefixes and the local Vite proxy are preserved', () => {
  assert.equal(resolveApiBaseUrl(`${backendOrigin}/api/`), `${backendOrigin}/api`);
  assert.equal(resolveApiBaseUrl(undefined), '/api');
  assert.equal(resolveApiBaseUrl('  '), '/api');
});
