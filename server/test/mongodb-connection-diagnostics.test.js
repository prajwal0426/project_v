import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/config/env.js';
import { getSafeMongoConnectionDiagnostics } from '../src/config/db.js';

const configuredMongoUri = process.env.MONGODB_URI;
const isAtlasUri = typeof configuredMongoUri === 'string'
  && /^mongodb\+srv:\/\/[^/]+\.mongodb\.net(?:\/|$)/i.test(configuredMongoUri);
const atlasTestOptions = { skip: !isAtlasUri && 'MONGODB_URI is not configured for Atlas diagnostics' };

test('MongoDB diagnostics identify Atlas authentication errors without exposing URI credentials or host', atlasTestOptions, () => {
  const uri = process.env.MONGODB_URI;
  const parsedUri = new URL(uri);
  const error = Object.assign(new Error(`Authentication failed for ${uri}`), {
    name: 'MongoServerError',
    code: 18
  });

  const diagnostics = getSafeMongoConnectionDiagnostics(error, uri);
  const serialized = JSON.stringify(diagnostics);

  assert.equal(diagnostics.uriScheme, 'mongodb+srv');
  assert.equal(diagnostics.target, 'atlas');
  assert.equal(diagnostics.credentialsConfigured, Boolean(parsedUri.username || parsedUri.password));
  assert.equal(diagnostics.category, 'authentication-or-authorization');
  assert.deepEqual(diagnostics.databases, {
    core: 'vertex_core',
    control: 'vertex_control',
    vault: 'vertex_vault'
  });
  assert.equal(serialized.includes(uri), false);
  assert.equal(serialized.includes(parsedUri.hostname), false);
});

test('MongoDB diagnostics classify local network timeouts without exposing endpoint details', () => {
  const uri = 'mongodb://127.0.0.1:27017/vertex';
  const serverError = Object.assign(new Error('connect ETIMEDOUT to 127.0.0.1:27017'), { code: 'ETIMEDOUT' });
  const error = Object.assign(new Error(`Server selection failed for ${uri}`), {
    name: 'MongooseServerSelectionError',
    reason: { servers: new Map([['127.0.0.1:27017', { error: serverError }]]) }
  });

  const diagnostics = getSafeMongoConnectionDiagnostics(error, uri);
  const serialized = JSON.stringify(diagnostics);

  assert.equal(diagnostics.uriScheme, 'mongodb');
  assert.equal(diagnostics.target, 'local');
  assert.equal(diagnostics.credentialsConfigured, false);
  assert.equal(diagnostics.category, 'network-timeout');
  assert.equal(serialized.includes('127.0.0.1'), false);
  assert.equal(serialized.includes('/vertex'), false);
});

test('MongoDB diagnostics identify index conflicts without exposing URI data or server messages', atlasTestOptions, () => {
  const uri = process.env.MONGODB_URI;
  const parsedUri = new URL(uri);
  const serverError = Object.assign(new Error(`Conflict for ${uri}`), {
    name: 'MongoServerError',
    code: 86,
    codeName: 'IndexKeySpecsConflict'
  });
  const startupError = Object.assign(new Error('Index initialization failed', { cause: serverError }), {
    name: 'MongoIndexInitializationError',
    phase: 'index-initialization',
    database: 'vertex_vault',
    model: 'Credential',
    collection: 'credentials'
  });

  const diagnostics = getSafeMongoConnectionDiagnostics(startupError, uri);
  const serialized = JSON.stringify(diagnostics);

  assert.equal(diagnostics.category, 'index-specification-conflict');
  assert.equal(diagnostics.phase, 'index-initialization');
  assert.equal(diagnostics.database, 'vertex_vault');
  assert.equal(diagnostics.model, 'Credential');
  assert.equal(diagnostics.collection, 'credentials');
  assert.equal(diagnostics.code, '86');
  assert.equal(serialized.includes(uri), false);
  assert.equal(serialized.includes(parsedUri.hostname), false);
  assert.equal(serialized.includes('Conflict for'), false);
});
