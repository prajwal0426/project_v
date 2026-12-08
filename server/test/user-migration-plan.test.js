import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import {
  buildUserMigrationPlan,
  buildWalletMigrationPlan,
  isCompatibleBcryptHash,
  remapUserReferences
} from '../scripts/user-migration-plan.js';

function legacyUser(overrides = {}) {
  return {
    _id: new ObjectId(),
    name: 'Legacy User',
    email: 'legacy@example.test',
    role: 'user',
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
    ...overrides
  };
}

test('duplicate source accounts are detected using normalized email and not inserted', () => {
  const first = legacyUser({ email: 'Legacy@example.test', googleSubject: 'google-1' });
  const second = legacyUser({ email: ' legacy@EXAMPLE.test ', googleSubject: 'google-2' });
  const plan = buildUserMigrationPlan({ sourceUsers: [first, second], targetUsers: [], targetCredentials: [] });

  assert.equal(plan.summary.conflicts, 2);
  assert.equal(plan.summary.conflictReasons.duplicate_source_email, 2);
  assert.equal(plan.profileInserts.length, 0);
  assert.equal(plan.credentialInserts.length, 0);
  assert.equal(plan.safeToWrite, false);
});

test('a confirmed normalized-email match reconciles to the canonical target ID', () => {
  const user = legacyUser({ googleSubject: 'google-subject' });
  const targetProfile = { _id: new ObjectId(), name: 'Existing', email: ' LEGACY@example.test ', role: 'user' };
  const targetCredential = {
    _id: new ObjectId(),
    accountType: 'user',
    accountId: targetProfile._id,
    normalizedEmail: 'legacy@example.test',
    googleSubject: 'google-subject'
  };
  const plan = buildUserMigrationPlan({
    sourceUsers: [user],
    targetUsers: [targetProfile],
    targetCredentials: [targetCredential]
  });

  assert.equal(plan.summary.conflicts, 0);
  assert.equal(plan.summary.profiles.toReconcile, 1);
  assert.equal(plan.summary.profiles.toInsert, 0);
  assert.equal(plan.summary.profiles.toSkip, 0);
  assert.equal(plan.summary.profiles.blocked, 0);
  assert.equal(plan.profileInserts.length, 0);
  assert.equal(plan.credentialInserts.length, 0);
  assert.equal(plan.summary.credentials.existingTargetMatches, 1);
  assert.equal(plan.sourceToCanonicalUserId.get(String(user._id)), targetProfile._id);
  assert.equal(plan.safeToWrite, true);
});

test('a canonical credential with a valid password hash is never overwritten during reconciliation', () => {
  const sourceHash = bcrypt.hashSync('legacy-password', 4);
  const targetHash = bcrypt.hashSync('current-password', 4);
  const user = legacyUser({ passwordHash: sourceHash });
  const targetProfile = { _id: new ObjectId(), name: 'Existing', email: user.email, role: 'user' };
  const targetCredential = {
    _id: new ObjectId(), accountType: 'user', accountId: targetProfile._id,
    normalizedEmail: user.email, passwordHash: targetHash
  };
  const plan = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [targetProfile], targetCredentials: [targetCredential] });

  assert.equal(plan.safeToWrite, true);
  assert.equal(plan.credentialUpdates.length, 0);
  assert.equal(plan.credentialInserts.length, 0);
  assert.equal(targetCredential.passwordHash, targetHash);
});

test('a missing canonical authentication method can be enriched from the verified source credential', () => {
  const passwordHash = bcrypt.hashSync('legacy-password', 4);
  const user = legacyUser({ passwordHash });
  const targetProfile = { _id: new ObjectId(), name: 'Existing', email: user.email, role: 'user' };
  const targetCredential = {
    _id: new ObjectId(), accountType: 'user', accountId: targetProfile._id,
    normalizedEmail: user.email
  };
  const plan = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [targetProfile], targetCredentials: [targetCredential] });

  assert.equal(plan.safeToWrite, true);
  assert.equal(plan.credentialUpdates.length, 1);
  assert.equal(plan.credentialUpdates[0].accountId, targetProfile._id);
  assert.equal(plan.credentialUpdates[0].fields.passwordHash, passwordHash);
  assert.equal(plan.credentialInserts.length, 0);
});

test('conflicting Google identifiers block canonical identity reconciliation', () => {
  const user = legacyUser({ googleSubject: 'legacy-google-subject' });
  const targetProfile = { _id: new ObjectId(), name: 'Existing', email: user.email, role: 'user' };
  const targetCredential = {
    _id: new ObjectId(), accountType: 'user', accountId: targetProfile._id,
    normalizedEmail: user.email, googleSubject: 'different-google-subject'
  };
  const plan = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [targetProfile], targetCredentials: [targetCredential] });

  assert.equal(plan.safeToWrite, false);
  assert.equal(plan.summary.conflictReasons.target_google_subject_mismatch, 1);
  assert.equal(plan.profileInserts.length, 0);
  assert.equal(plan.sourceToCanonicalUserId.has(String(user._id)), false);
});

test('a duplicate source email is not eligible for canonical reconciliation', () => {
  const first = legacyUser({ email: 'shared@example.test', googleSubject: 'google-a' });
  const second = legacyUser({ email: ' SHARED@example.test ', googleSubject: 'google-b' });
  const targetProfile = { _id: new ObjectId(), email: 'shared@example.test', role: 'user' };
  const targetCredential = {
    _id: new ObjectId(), accountType: 'user', accountId: targetProfile._id,
    normalizedEmail: 'shared@example.test', googleSubject: 'google-a'
  };
  const plan = buildUserMigrationPlan({ sourceUsers: [first, second], targetUsers: [targetProfile], targetCredentials: [targetCredential] });

  assert.equal(plan.safeToWrite, false);
  assert.equal(plan.summary.profiles.blocked, 2);
  assert.equal(plan.profileInserts.length, 0);
  assert.equal(plan.sourceToCanonicalUserId.size, 0);
});

test('canonical reconciliation requires a verified source user role', () => {
  const user = legacyUser({ role: undefined, googleSubject: 'google-subject' });
  const targetProfile = { _id: new ObjectId(), email: user.email, role: 'user' };
  const targetCredential = {
    _id: new ObjectId(), accountType: 'user', accountId: targetProfile._id,
    normalizedEmail: user.email, googleSubject: 'google-subject'
  };
  const plan = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [targetProfile], targetCredentials: [targetCredential] });

  assert.equal(plan.safeToWrite, false);
  assert.equal(plan.summary.conflictReasons.source_profile_role_unverified, 1);
  assert.equal(plan.sourceToCanonicalUserId.size, 0);
});

test('existing valid target credentials are preserved and not overwritten', () => {
  const passwordHash = bcrypt.hashSync('existing-password', 4);
  const user = legacyUser({ passwordHash });
  const targetProfile = { _id: user._id, email: user.email, name: 'Current Target Name', role: 'user' };
  const targetCredential = {
    _id: new ObjectId(),
    accountType: 'user',
    accountId: user._id,
    normalizedEmail: user.email,
    passwordHash
  };
  const plan = buildUserMigrationPlan({
    sourceUsers: [user],
    targetUsers: [targetProfile],
    targetCredentials: [targetCredential]
  });

  assert.equal(plan.summary.existingProfileMatches, 1);
  assert.equal(plan.summary.credentials.existingTargetMatches, 1);
  assert.equal(plan.profileInserts.length, 0);
  assert.equal(plan.credentialInserts.length, 0);
  assert.equal(plan.credentialUpdates.length, 0);
  assert.equal(targetCredential.passwordHash, passwordHash);
});

test('compatible bcrypt hash is preserved byte-for-byte in a separate Vault credential', () => {
  const passwordHash = bcrypt.hashSync('legacy-password', 4);
  const user = legacyUser({ passwordHash, googleSubject: 'google-subject' });
  const plan = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [], targetCredentials: [] });

  assert.equal(isCompatibleBcryptHash(passwordHash), true);
  assert.equal(plan.summary.credentials.compatibleSourcePasswordHashes, 1);
  assert.equal(plan.credentialInserts.length, 1);
  assert.equal(plan.credentialInserts[0].passwordHash, passwordHash);
  assert.equal(plan.credentialInserts[0].googleSubject, 'google-subject');
  assert.equal(plan.credentialInserts[0].accountId, user._id);
  assert.equal(plan.credentialInserts[0]._id, user._id);
  assert.equal(Object.hasOwn(plan.profileInserts[0], 'passwordHash'), false);
  assert.equal(Object.hasOwn(plan.profileInserts[0], 'googleSubject'), false);
});

test('rerunning the plan after insertion creates no duplicate profile or credential', () => {
  const user = legacyUser({ googleSubject: 'google-subject' });
  const first = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [], targetCredentials: [] });
  const rerun = buildUserMigrationPlan({
    sourceUsers: [user],
    targetUsers: first.profileInserts,
    targetCredentials: first.credentialInserts
  });

  assert.equal(first.profileInserts.length, 1);
  assert.equal(first.credentialInserts.length, 1);
  assert.equal(rerun.profileInserts.length, 0);
  assert.equal(rerun.credentialInserts.length, 0);
  assert.equal(rerun.summary.existingProfileMatches, 1);
  assert.equal(rerun.summary.credentials.existingTargetMatches, 1);
  assert.equal(rerun.safeToWrite, true);
});

test('unsupported password hash formats are reported as unsafe, without being copied', () => {
  const user = legacyUser({ passwordHash: 'not-a-bcrypt-hash' });
  const plan = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [], targetCredentials: [] });

  assert.equal(plan.summary.cannotSafelyMigrate, 1);
  assert.equal(plan.summary.unsafeReasons.unsupported_password_hash, 1);
  assert.equal(plan.credentialInserts.length, 0);
  assert.equal(plan.safeToWrite, false);
});

test('unmapped profile or authentication fields block writes instead of being silently dropped', () => {
  const user = legacyUser({ googleSubject: 'google-subject', password: 'must-not-be-copied', profileImage: 'legacy-image' });
  const plan = buildUserMigrationPlan({ sourceUsers: [user], targetUsers: [], targetCredentials: [] });

  assert.equal(plan.summary.cannotSafelyMigrate, 1);
  assert.equal(plan.summary.unsafeReasons.unsupported_auth_fields, 1);
  assert.equal(plan.summary.unsafeReasons.unsupported_profile_fields, 1);
  assert.deepEqual(plan.summary.unmappedSourceProfileFields, ['password', 'profileImage']);
  assert.equal(plan.profileInserts.length, 0);
  assert.equal(plan.credentialInserts.length, 0);
});

test('wallet inserts remap ownership to the canonical ID and omit operation locks', () => {
  const sourceId = new ObjectId();
  const canonicalId = new ObjectId();
  const wallet = {
    _id: new ObjectId(), userId: sourceId, coinBalance: 3,
    inrBalancePaise: 500, pendingInrBalancePaise: 0,
    operationLock: { token: 'not-copied', expiresAt: new Date() }
  };
  const plan = buildWalletMigrationPlan({
    sourceWallets: [wallet], targetWallets: [],
    sourceToCanonicalUserId: new Map([[String(sourceId), canonicalId]])
  });

  assert.equal(plan.safeToWrite, true);
  assert.equal(plan.remappedOwnerReferences, 1);
  assert.equal(plan.walletInserts[0]._id, wallet._id);
  assert.equal(plan.walletInserts[0].userId, canonicalId);
  assert.equal(Object.hasOwn(plan.walletInserts[0], 'operationLock'), false);
});

test('matching canonical wallets are skipped without duplicating balances', () => {
  const sourceId = new ObjectId();
  const canonicalId = new ObjectId();
  const wallet = {
    _id: new ObjectId(), userId: sourceId, coinBalance: 3,
    inrBalancePaise: 500, pendingInrBalancePaise: 0
  };
  const existing = { ...wallet, userId: canonicalId };
  const plan = buildWalletMigrationPlan({
    sourceWallets: [wallet], targetWallets: [existing],
    sourceToCanonicalUserId: new Map([[String(sourceId), canonicalId]])
  });

  assert.equal(plan.safeToWrite, true);
  assert.equal(plan.existingTargetWalletsSkipped, 1);
  assert.equal(plan.newRecordsToInsert, 0);
  assert.equal(plan.walletInserts.length, 0);
});

test('wallet financial conflicts block writes instead of merging balances', () => {
  const sourceId = new ObjectId();
  const canonicalId = new ObjectId();
  const wallet = { _id: new ObjectId(), userId: sourceId, coinBalance: 3, inrBalancePaise: 500 };
  const targetWallet = { ...wallet, userId: canonicalId, inrBalancePaise: 700 };
  const plan = buildWalletMigrationPlan({
    sourceWallets: [wallet], targetWallets: [targetWallet],
    sourceToCanonicalUserId: new Map([[String(sourceId), canonicalId]])
  });

  assert.equal(plan.safeToWrite, false);
  assert.equal(plan.conflicts, 1);
  assert.equal(plan.conflictReasons.target_wallet_balance_mismatch, 1);
  assert.equal(plan.walletInserts.length, 0);
});

test('wallet record ID mismatches for an existing canonical owner are blocked', () => {
  const sourceId = new ObjectId();
  const canonicalId = new ObjectId();
  const wallet = { _id: new ObjectId(), userId: sourceId, coinBalance: 3, inrBalancePaise: 500 };
  const targetWallet = { ...wallet, _id: new ObjectId(), userId: canonicalId };
  const plan = buildWalletMigrationPlan({
    sourceWallets: [wallet], targetWallets: [targetWallet],
    sourceToCanonicalUserId: new Map([[String(sourceId), canonicalId]])
  });

  assert.equal(plan.safeToWrite, false);
  assert.equal(plan.conflictReasons.target_wallet_record_id_mismatch, 1);
  assert.equal(plan.ownerReferencesToRemap, 1);
});

test('wallet migration reruns skip an already reconciled owner and ledger state', () => {
  const sourceId = new ObjectId();
  const canonicalId = new ObjectId();
  const wallet = { _id: new ObjectId(), userId: sourceId, coinBalance: 3, inrBalancePaise: 500 };
  const mapping = new Map([[String(sourceId), canonicalId]]);
  const first = buildWalletMigrationPlan({ sourceWallets: [wallet], targetWallets: [], sourceToCanonicalUserId: mapping });
  const rerun = buildWalletMigrationPlan({
    sourceWallets: [wallet], targetWallets: first.walletInserts,
    sourceToCanonicalUserId: mapping
  });

  assert.equal(first.newRecordsToInsert, 1);
  assert.equal(rerun.newRecordsToInsert, 0);
  assert.equal(rerun.existingTargetWalletsSkipped, 1);
  assert.equal(rerun.safeToWrite, true);
});

test('related user references remap to canonical IDs without changing other users', () => {
  const legacyId = new ObjectId();
  const canonicalId = new ObjectId();
  const otherId = new ObjectId();
  const mapping = new Map([[String(legacyId), canonicalId], [String(otherId), otherId]]);

  const submission = remapUserReferences('submissions', { userId: legacyId }, mapping);
  const receipt = remapUserReferences('notificationreceipts', { recipientRole: 'user', recipientId: legacyId }, mapping);
  const companyReceipt = remapUserReferences('notificationreceipts', { recipientRole: 'company', recipientId: legacyId }, mapping);
  const otherSubmission = remapUserReferences('submissions', { userId: otherId }, mapping);

  assert.equal(submission.userId, canonicalId);
  assert.equal(receipt.recipientId, canonicalId);
  assert.equal(companyReceipt.recipientId, legacyId);
  assert.equal(otherSubmission.userId, otherId);
});

