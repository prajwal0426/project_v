import test from 'node:test';
import assert from 'node:assert/strict';
import { errorHandler, getSafeErrorDiagnostics } from '../src/middleware/error.middleware.js';

test('server error diagnostics preserve safe codes and locations but omit messages and secrets', (t) => {
  const error = new Error('private email person@example.test secret OTP 123456');
  error.status = 503;
  error.code = 'EMAIL_DELIVERY_FAILED';
  error.stack = [
    `${error.name}: ${error.message}`,
    '    at sendRegistrationCode (C:\\private\\agent\\server\\src\\services\\email.service.js:42:11)'
  ].join('\n');
  error.cause = Object.assign(new Error('smtp password must not appear'), { code: 'EAUTH' });

  const diagnostics = getSafeErrorDiagnostics(error);
  const serialized = JSON.stringify(diagnostics);
  assert.equal(diagnostics.errorName, 'Error');
  assert.equal(diagnostics.errorCode, 'EMAIL_DELIVERY_FAILED');
  assert.equal(diagnostics.location, 'server/src/services/email.service.js:42:11');
  assert.equal(diagnostics.causes[0].errorCode, 'EAUTH');
  assert.equal(serialized.includes('person@example.test'), false);
  assert.equal(serialized.includes('123456'), false);
  assert.equal(serialized.includes('smtp password'), false);
  assert.equal(serialized.includes('private\\agent'), false);

  let logged;
  t.mock.method(console, 'error', (...args) => { logged = args; });
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  errorHandler(error, {}, response, () => {});
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, { message: 'Unable to send the verification email. Please try again shortly.' });
  assert.equal(JSON.stringify(logged).includes('person@example.test'), false);
  assert.equal(JSON.stringify(logged).includes('smtp password'), false);
});
