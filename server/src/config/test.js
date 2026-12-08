import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import './env.js';

export async function testMongoConnection() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MongoDB connection test skipped: MONGODB_URI is not configured.');
    process.exitCode = 1;
    return false;
  }

  let connection;
  try {
    connection = mongoose.createConnection(uri, {
      serverSelectionTimeoutMS: Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS || 8000)
    });
    await connection.asPromise();
    console.info('MongoDB connection test passed.');
    return true;
  } catch (error) {
    console.error('MongoDB connection test failed:', error?.name || 'UnknownError');
    process.exitCode = 1;
    return false;
  } finally {
    if (connection) await connection.close().catch(() => {});
  }
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule && !process.env.NODE_TEST_CONTEXT) await testMongoConnection();
