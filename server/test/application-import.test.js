import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('importing app and Mongo diagnostic modules does not connect to MongoDB', () => {
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "await import('./server/src/app.js'); await import('./server/src/config/test.js');"],
    {
      cwd: repositoryRoot,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb://127.0.0.1:1/vertex',
        MONGODB_SERVER_SELECTION_TIMEOUT_MS: '100',
        JWT_SECRET: randomBytes(32).toString('hex')
      }
    }
  );

  assert.equal(child.status, 0, 'module imports must not start the API or a MongoDB connection');
});
