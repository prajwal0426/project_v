import mongoose from 'mongoose';
import { databaseNames, getDatabaseReadiness, getRootConnection } from './databases.js';
import { modelRegistry } from '../models/index.js';
import { validateJwtConfiguration } from '../services/token.service.js';

const CONNECTING = 2;
const CONNECTED = 1;
const rootConnection = getRootConnection();
let connectionListenersBound = false;
let indexesReady = false;
let connectionAttempt;
let indexInitializationAttempt;

class MongoStartupError extends Error {
  constructor(phase, cause, context = {}) {
    super(phase === 'index-initialization' ? 'MongoDB index initialization failed.' : 'MongoDB connection failed.', { cause });
    this.name = phase === 'index-initialization' ? 'MongoIndexInitializationError' : 'MongoConnectionError';
    this.phase = phase;
    Object.assign(this, context);
  }
}

function getErrorDetails(error) {
  const names = [];
  const codes = [];
  const codeNames = [];
  const messages = [];
  const pending = [error];
  const visited = new Set();

  while (pending.length && visited.size < 30) {
    const current = pending.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);

    if (typeof current.name === 'string') names.push(current.name);
    if (typeof current.code === 'string' || typeof current.code === 'number') codes.push(String(current.code));
    if (typeof current.codeName === 'string') codeNames.push(current.codeName);
    if (typeof current.message === 'string') messages.push(current.message);

    pending.push(current.cause, current.reason);
    const servers = current.reason?.servers;
    if (servers && typeof servers.values === 'function') {
      for (const server of servers.values()) pending.push(server?.error);
    }
  }

  return { names, codes, codeNames, messages };
}

function connectionTarget(uri) {
  if (!uri) return 'unconfigured';
  try {
    const parsed = new URL(uri);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') return 'local';
    if (hostname === 'mongodb.net' || hostname.endsWith('.mongodb.net')) return 'atlas';
    return 'remote';
  } catch {
    return 'unrecognized';
  }
}

export function getSafeMongoConnectionDiagnostics(error, connectionString = process.env.MONGODB_URI) {
  const details = getErrorDetails(error);
  const diagnosticText = [...details.names, ...details.codes, ...details.codeNames, ...details.messages].join(' ').toLowerCase();
  const code = details.codes.find((value) => /^[A-Za-z0-9_.-]{1,80}$/.test(value));
  const errorName = details.names.find((value) => /^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(value));
  let uriScheme = 'unknown';
  let credentialsConfigured = false;

  try {
    const parsed = new URL(connectionString);
    uriScheme = parsed.protocol.replace(/:$/, '');
    credentialsConfigured = Boolean(parsed.username || parsed.password);
  } catch {
    if (typeof connectionString === 'string') {
      const scheme = connectionString.match(/^(mongodb(?:\+srv)?):\/\//i)?.[1];
      if (scheme) uriScheme = scheme.toLowerCase();
    }
  }

  let category = 'unknown';
  if (details.codes.includes('86') || details.codeNames.includes('IndexKeySpecsConflict')) {
    category = 'index-specification-conflict';
  } else if (details.codes.includes('85') || details.codeNames.includes('IndexOptionsConflict')) {
    category = 'index-options-conflict';
  } else if (connectionTarget(connectionString) === 'atlas' && /ip.{0,40}access list|access list.{0,40}ip/i.test(diagnosticText)) {
    category = 'atlas-network-access';
  } else if (/authenticationfailed|bad auth|authentication failed|not authorized/i.test(diagnosticText)) {
    category = 'authentication-or-authorization';
  } else if (/ENOTFOUND|EAI_AGAIN|DNS/i.test(diagnosticText)) {
    category = 'dns';
  } else if (/ECONNREFUSED/i.test(diagnosticText)) {
    category = 'connection-refused';
  } else if (/ETIMEDOUT|timed out|timeout/i.test(diagnosticText)) {
    category = 'network-timeout';
  } else if (/TLS|SSL|certificate/i.test(diagnosticText)) {
    category = 'tls';
  } else if (details.names.includes('MongooseServerSelectionError')) {
    category = 'server-selection';
  }

  return {
    errorName: errorName || 'DatabaseConnectionError',
    ...(code ? { code } : {}),
    category,
    ...(error?.phase === 'connection' || error?.phase === 'index-initialization' ? { phase: error.phase } : {}),
    ...(Object.values(databaseNames).includes(error?.database) ? { database: error.database } : {}),
    ...(typeof error?.model === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(error.model) ? { model: error.model } : {}),
    ...(typeof error?.collection === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(error.collection) ? { collection: error.collection } : {}),
    uriScheme,
    target: connectionTarget(connectionString),
    credentialsConfigured,
    databases: databaseNames
  };
}

export function validateRuntimeEnvironment() {
  const missing = ['MONGODB_URI'].filter((name) => !process.env[name]);
  if (missing.length) {
    throw new Error(`Missing required environment variable${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Add it to server/.env using server/.env.example as the template.`);
  }

  if (!/^mongodb(?:\+srv)?:\/\/\S+$/i.test(process.env.MONGODB_URI)) {
    throw new Error('MONGODB_URI must be a valid mongodb:// or mongodb+srv:// connection string.');
  }
  validateJwtConfiguration();

  for (const name of ['MONGODB_CORE_DB', 'MONGODB_CONTROL_DB', 'MONGODB_VAULT_DB']) {
    const value = process.env[name];
    if (value && !/^[A-Za-z0-9_-]{1,63}$/.test(value)) {
      throw new Error(`${name} must be a valid MongoDB database name.`);
    }
  }

  const names = [
    process.env.MONGODB_CORE_DB || 'vertex_core',
    process.env.MONGODB_CONTROL_DB || 'vertex_control',
    process.env.MONGODB_VAULT_DB || 'vertex_vault'
  ];
  if (new Set(names).size !== names.length) {
    throw new Error('The Core, Control, and Vault database names must be distinct.');
  }
}

export function isDatabaseReady() {
  return indexesReady && rootConnection.readyState === CONNECTED && Object.values(getDatabaseReadiness()).every(Boolean);
}

export function databaseReadiness() {
  const connected = indexesReady && rootConnection.readyState === CONNECTED;
  return Object.fromEntries(Object.entries(getDatabaseReadiness()).map(([name, ready]) => [name, connected && ready]));
}

function bindConnectionListeners() {
  if (connectionListenersBound) return;
  rootConnection.on('disconnected', () => {
    console.warn('MongoDB shared connection disconnected');
  });
  rootConnection.on('reconnected', () => {
    console.info('MongoDB shared connection reconnected');
  });
  rootConnection.on('error', (error) => {
    console.error('MongoDB shared connection error', getSafeMongoConnectionDiagnostics(error));
  });
  connectionListenersBound = true;
}

async function ensureConnection() {
  if (rootConnection.readyState === CONNECTED) return;
  if (connectionAttempt) return connectionAttempt;

  connectionAttempt = (async () => {
    try {
      if (rootConnection.readyState === CONNECTING) {
        await rootConnection.asPromise();
        return;
      }
      await rootConnection.openUri(process.env.MONGODB_URI, {
        maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE || 10),
        minPoolSize: Number(process.env.MONGODB_MIN_POOL_SIZE || 0),
        serverSelectionTimeoutMS: Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS || 10000),
        socketTimeoutMS: Number(process.env.MONGODB_SOCKET_TIMEOUT_MS || 45000),
        autoIndex: false,
        autoCreate: false
      });
    } catch (error) {
      throw new MongoStartupError('connection', error);
    }
  })();

  try {
    await connectionAttempt;
  } finally {
    connectionAttempt = undefined;
  }
}

async function initializeSchemaIndexes() {
  if (indexesReady) return;
  if (indexInitializationAttempt) return indexInitializationAttempt;

  indexesReady = false;
  indexInitializationAttempt = (async () => {
    for (const [group, databaseModels] of Object.entries(modelRegistry)) {
      for (const [modelName, Model] of Object.entries(databaseModels)) {
        try {
          await Model.createIndexes();
        } catch (error) {
          throw new MongoStartupError('index-initialization', error, {
            database: databaseNames[group],
            model: modelName,
            collection: Model.collection.collectionName
          });
        }
      }
    }
    indexesReady = true;
  })();

  try {
    await indexInitializationAttempt;
  } catch (error) {
    indexesReady = false;
    throw error;
  } finally {
    indexInitializationAttempt = undefined;
  }
}

export async function connectDB() {
  validateRuntimeEnvironment();
  bindConnectionListeners();
  mongoose.set('strictQuery', true);
  await ensureConnection();
  await initializeSchemaIndexes();

  console.info('MongoDB shared connection and schema indexes ready', {
    core: process.env.MONGODB_CORE_DB || 'vertex_core',
    control: process.env.MONGODB_CONTROL_DB || 'vertex_control',
    vault: process.env.MONGODB_VAULT_DB || 'vertex_vault'
  });
  return rootConnection;
}

export async function closeDB() {
  indexesReady = false;
  if (rootConnection.readyState !== 0) {
    await rootConnection.close(true);
  }
}

export default mongoose;
