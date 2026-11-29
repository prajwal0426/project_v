import test from 'node:test';
import assert from 'node:assert/strict';
import { modelRegistry, Project, User } from '../src/models/index.js';
import { databaseNames } from '../src/config/databases.js';

test('models are registered only on their assigned database handles', () => {
  assert.deepEqual(databaseNames, {
    core: 'vertex_core',
    control: 'vertex_control',
    vault: 'vertex_vault'
  });
  for (const model of Object.values(modelRegistry.core)) assert.equal(model.db.name, databaseNames.core);
  for (const model of Object.values(modelRegistry.control)) assert.equal(model.db.name, databaseNames.control);
  for (const model of Object.values(modelRegistry.vault)) assert.equal(model.db.name, databaseNames.vault);
});

test('credentials are isolated in Vault and cross-database project references point to Control models', () => {
  assert.equal(User.schema.path('passwordHash'), undefined);
  assert.equal(User.schema.path('googleSubject'), undefined);
  assert.equal(Project.schema.path('companyId').options.ref.db.name, databaseNames.control);
  assert.equal(modelRegistry.vault.Credential.schema.path('passwordHash').options.select, false);
  assert.equal(modelRegistry.vault.Credential.schema.indexes().some(([keys, options]) => keys.normalizedEmail === 1 && options.unique), true);
});

test('wallet data stays in Core and transaction/security data stays in Vault', () => {
  assert.equal(modelRegistry.core.Wallet.db.name, databaseNames.core);
  assert.equal(modelRegistry.core.WalletOperation.db.name, databaseNames.core);
  for (const model of [modelRegistry.vault.Transaction, modelRegistry.vault.PasswordReset, modelRegistry.vault.EmailVerificationChallenge, modelRegistry.vault.AdminSession, modelRegistry.vault.AdminDevice, modelRegistry.vault.AdminSecurityEvent]) {
    assert.equal(model.db.name, databaseNames.vault);
  }
});
