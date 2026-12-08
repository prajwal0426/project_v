import mongoose from 'mongoose';

const rootConnection = mongoose.createConnection();

function databaseName(envName, fallback) {
  const value = String(process.env[envName] || fallback).trim();
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(value)) {
    throw new Error(`${envName} must be a valid MongoDB database name.`);
  }
  return value;
}

export const databaseNames = Object.freeze({
  core: databaseName('MONGODB_CORE_DB', 'vertex_core'),
  control: databaseName('MONGODB_CONTROL_DB', 'vertex_control'),
  vault: databaseName('MONGODB_VAULT_DB', 'vertex_vault')
});

if (new Set(Object.values(databaseNames)).size !== 3) {
  throw new Error('MONGODB_CORE_DB, MONGODB_CONTROL_DB, and MONGODB_VAULT_DB must be distinct.');
}

export const coreConnection = rootConnection.useDb(databaseNames.core, { useCache: true });
export const controlConnection = rootConnection.useDb(databaseNames.control, { useCache: true });
export const vaultConnection = rootConnection.useDb(databaseNames.vault, { useCache: true });

export function getRootConnection() {
  return rootConnection;
}

export function getDatabaseConnections() {
  return {
    core: coreConnection,
    control: controlConnection,
    vault: vaultConnection
  };
}

export function getDatabaseReadiness() {
  return Object.fromEntries(
    Object.entries(getDatabaseConnections()).map(([name, connection]) => [
      name,
      connection.readyState === 1
    ])
  );
}

export default mongoose;
