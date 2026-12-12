import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { resolveGoogleClientId, GOOGLE_AUTH_CONFIGURATION_MESSAGE } from '../src/config/google-auth.js';

const syntheticClientId = '123456789012-testwebclient.apps.googleusercontent.com';
const frontendRoot = new URL('../', import.meta.url);
const readFrontendFile = (path) => readFile(new URL(path, frontendRoot), 'utf8');

test('missing frontend Client ID is unavailable', () => {
  assert.equal(resolveGoogleClientId(undefined), '');
  assert.equal(resolveGoogleClientId(''), '');
  assert.equal(resolveGoogleClientId('   '), '');
});

test('mock, placeholder, and malformed Client IDs are rejected', () => {
  assert.equal(resolveGoogleClientId('mock-google-client-id.apps.googleusercontent.com'), '');
  assert.equal(resolveGoogleClientId('your_google_web_client_id'), '');
  assert.equal(resolveGoogleClientId('replace_with_google_client_id.apps.googleusercontent.com'), '');
  assert.equal(resolveGoogleClientId('not-a-google-client-id'), '');
});

test('valid Web Client ID is accepted unchanged for SDK initialization', () => {
  assert.equal(resolveGoogleClientId(` ${syntheticClientId} `), syntheticClientId);
});

test('frontend and backend use their documented Client ID names and backend audience', async () => {
  const [config, main, loginPage, clientExample, serverExample, authController] = await Promise.all([
    readFrontendFile('src/config/google-auth.js'),
    readFrontendFile('src/main.jsx'),
    readFrontendFile('src/pages/LoginPage.jsx'),
    readFrontendFile('.env.example'),
    readFile(new URL('../server/.env.example', frontendRoot), 'utf8'),
    readFile(new URL('../server/src/controllers/auth.controller.js', frontendRoot), 'utf8')
  ]);

  assert.match(config, /import\.meta\.env\?\.VITE_GOOGLE_CLIENT_ID/);
  assert.match(main, /<GoogleOAuthProvider clientId=\{googleClientId\}>/);
  assert.doesNotMatch(main, /mock-google-client-id/);
  assert.match(loginPage, /googleClientId\s*\?\s*\(/);
  assert.match(loginPage, /type="button" disabled/);
  assert.match(loginPage, /GOOGLE_AUTH_CONFIGURATION_MESSAGE/);
  assert.match(clientExample, /^VITE_API_BASE_URL=http:\/\/localhost:5000$/m);
  assert.match(clientExample, /^VITE_GOOGLE_CLIENT_ID=your_google_web_client_id$/m);
  assert.match(serverExample, /^GOOGLE_CLIENT_ID=your_google_web_client_id$/m);
  assert.match(authController, /process\.env\.GOOGLE_CLIENT_ID\?\.trim\(\)/);
  assert.match(authController, /verifyIdToken\(\{ idToken: credential, audience: googleClientId \}\)/);
  const frontendExampleId = clientExample.match(/^VITE_GOOGLE_CLIENT_ID=(.+)$/m)?.[1];
  const backendExampleId = serverExample.match(/^GOOGLE_CLIENT_ID=(.+)$/m)?.[1];
  assert.equal(frontendExampleId, backendExampleId);
  assert.equal(resolveGoogleClientId(syntheticClientId), syntheticClientId);
});

test('configuration diagnostics never include a Client ID value', () => {
  assert.equal(GOOGLE_AUTH_CONFIGURATION_MESSAGE.includes(syntheticClientId), false);
  assert.match(GOOGLE_AUTH_CONFIGURATION_MESSAGE, /VITE_GOOGLE_CLIENT_ID/);
});
