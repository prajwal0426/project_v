import test from 'node:test';
import assert from 'node:assert/strict';
import { getSafeMongoConnectionDiagnostics } from '../src/config/db.js';

test('MongoDB diagnostics identify Atlas metadata without exposing URI credentials or host', () => {
  const uri = 'mongodb+srv://vertex-user:private-password@vertex-cluster0.example.mongodb.net/vertex?retryWrites=true';
  const error = Object.assign(new Error(`Authentication failed for ${uri}`), {
    name: 'MongoServerError',
    code: 18
  });

  const diagnostics = getSafeMongoConnectionDiagnostics(error, uri);
  const serialized = JSON.stringify(diagnostics);

  assert.equal(diagnostics.uriScheme, 'mongodb+srv');
  assert.equal(diagnostics.target, 'atlas');
  assert.equal(diagnostics.credentialsConfigured, true);
  assert.equal(diagnostics.category, 'authentication-or-authorization');
  assert.deepEqual(diagnostics.databases, {
    core: 'vertex_core',
    control: 'vertex_control',
    vault: 'vertex_vault'
  });
  assert.equal(serialized.includes('private-password'), false);
  assert.equal(serialized.includes('vertex-cluster0.example.mongodb.net'), false);
  assert.equal(serialized.includes(uri), false);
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

test('MongoDB diagnostics identify index specification conflicts by startup phase without exposing messages', () => {
  const uri = 'mongodb+srv://vertex-user:private-password@vertex-cluster0.example.mongodb.net/';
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
  assert.equal(serialized.includes('private-password'), false);
  assert.equal(serialized.includes('vertex-cluster0.example.mongodb.net'), false);
  assert.equal(serialized.includes(uri), false);
  assert.equal(serialized.includes('Conflict for'), false);
});
