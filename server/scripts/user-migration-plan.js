const USER_PROFILE_FIELDS = [
  'name', 'email', 'legacyPostgresId', 'dateOfBirth', 'governmentIdFile', 'idVerificationStatus',
  'privacyPolicyAccepted', 'termsAccepted', 'ageConfirmed', 'legalAcceptedAt',
  'privacyPolicyVersion', 'termsVersion', 'accountStatus', 'blockedAt', 'blockedBy',
  'restrictedAt', 'restrictedBy', 'restrictionData', 'suspendedAt', 'suspendedBy',
  'suspensionReason', 'suspensionUntil', 'tokenVersion', 'lastLoginAt',
  'passwordResetRequestedAt', 'createdAt', 'updatedAt', '__v'
];
const KNOWN_SOURCE_USER_FIELDS = new Set(['_id', 'role', 'passwordHash', 'googleSubject', ...USER_PROFILE_FIELDS]);

const isObjectId = (value) => Boolean(value && typeof value.toHexString === 'function' && /^[a-f\d]{24}$/i.test(value.toHexString()));
const idKey = (value) => value == null ? '' : String(value);

export function normalizeAccountEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isCompatibleBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value);
}

const WALLET_BALANCE_FIELDS = ['coinBalance', 'inrBalancePaise', 'pendingInrBalancePaise'];

function hasValidWalletBalances(wallet) {
  return WALLET_BALANCE_FIELDS.every((field) => {
    const value = Number(wallet[field] || 0);
    return Number.isSafeInteger(value) && value >= 0;
  });
}

function walletBalancesMatch(left, right) {
  return hasValidWalletBalances(left) && hasValidWalletBalances(right) &&
    WALLET_BALANCE_FIELDS.every((field) => Number(left[field] || 0) === Number(right[field] || 0));
}

function sameWalletLedgerState(left, right) {
  return walletBalancesMatch(left, right) && idKey(left.lastAppliedOperationId) === idKey(right.lastAppliedOperationId) &&
    !left.operationLock?.operationId && !right.operationLock?.operationId;
}

export function buildWalletMigrationPlan({ sourceWallets, targetWallets, sourceToCanonicalUserId }) {
  const targetsById = new Map();
  const targetsByOwner = new Map();
  for (const wallet of targetWallets) {
    addToIndex(targetsById, idKey(wallet._id), wallet);
    if (wallet.userId) addToIndex(targetsByOwner, idKey(wallet.userId), wallet);
  }

  const sourceOwners = new Set();
  const walletInserts = [];
  let linkedToEligibleUsers = 0;
  let linkedToBlockedUsers = 0;
  let existingTargetWalletsSkipped = 0;
  let remappedOwnerReferences = 0;
  let ownerReferencesToRemap = 0;
  let conflicts = 0;
  const conflictReasons = Object.create(null);
  const recordConflict = (reason) => {
    conflicts += 1;
    conflictReasons[reason] = (conflictReasons[reason] || 0) + 1;
  };

  for (const wallet of sourceWallets) {
    const ownerId = idKey(wallet.userId);
    const canonicalUserId = sourceToCanonicalUserId.get(ownerId);
    if (!canonicalUserId) {
      linkedToBlockedUsers += 1;
      continue;
    }
    linkedToEligibleUsers += 1;

    const canonicalOwnerKey = idKey(canonicalUserId);
    if (ownerId !== canonicalOwnerKey) ownerReferencesToRemap += 1;
    if (sourceOwners.has(canonicalOwnerKey)) {
      recordConflict('multiple_source_wallets_for_canonical_account');
      continue;
    }
    sourceOwners.add(canonicalOwnerKey);

    if (wallet.companyId) {
      recordConflict('source_wallet_has_company_owner');
      continue;
    }
    if (wallet.operationLock?.operationId) {
      recordConflict('source_wallet_operation_active');
      continue;
    }
    if (!hasValidWalletBalances(wallet)) {
      recordConflict('source_wallet_balance_invalid');
      continue;
    }

    const targetOwnerWallets = targetsByOwner.get(canonicalOwnerKey) || [];
    const targetIdMatches = targetsById.get(idKey(wallet._id)) || [];
    if (targetOwnerWallets.length) {
      const target = targetOwnerWallets[0];
      if (targetOwnerWallets.length !== 1) recordConflict('multiple_target_wallets_for_canonical_account');
      else if (targetIdMatches.length !== 1 || idKey(target._id) !== idKey(wallet._id)) {
        recordConflict('target_wallet_record_id_mismatch');
      } else if (target.operationLock?.operationId) recordConflict('target_wallet_operation_active');
      else if (!walletBalancesMatch(wallet, target)) recordConflict('target_wallet_balance_mismatch');
      else if (idKey(wallet.lastAppliedOperationId) !== idKey(target.lastAppliedOperationId)) {
        recordConflict('target_wallet_operation_state_mismatch');
      } else existingTargetWalletsSkipped += 1;
      continue;
    }
    if (targetIdMatches.length) {
      recordConflict('target_wallet_id_owned_by_another_account');
      continue;
    }

    const walletWithoutLock = { ...wallet };
    delete walletWithoutLock.operationLock;
    walletInserts.push({ ...walletWithoutLock, userId: canonicalUserId });
    if (ownerId !== canonicalOwnerKey) remappedOwnerReferences += 1;
  }

  return {
    walletInserts,
    sourceWalletsForLegacyUsers: sourceWallets.length,
    linkedToEligibleUsers,
    linkedToBlockedUsers,
    existingTargetWalletsSkipped,
    newRecordsToInsert: walletInserts.length,
    remappedOwnerReferences,
    ownerReferencesToRemap,
    conflicts,
    conflictReasons,
    safeToWrite: conflicts === 0 && linkedToBlockedUsers === 0
  };
}

function userProfile(document, normalizedEmail) {
  return Object.fromEntries([
    ['_id', document._id],
    ...USER_PROFILE_FIELDS.filter((field) => field !== 'email' && document[field] !== undefined).map((field) => [field, document[field]]),
    ['email', normalizedEmail],
    ['role', 'user']
  ]);
}

function addToIndex(index, key, row) {
  if (!key) return;
  const rows = index.get(key) || [];
  rows.push(row);
  index.set(key, rows);
}

function credentialIdentityMatches(row, userId, email) {
  return row.accountType === 'user' && idKey(row.accountId) === idKey(userId) && normalizeAccountEmail(row.normalizedEmail) === email;
}

export function remapUserReferences(collectionName, document, sourceToCanonicalUserId) {
  const row = { ...document };
  const name = String(collectionName).toLowerCase();
  const remap = (value) => sourceToCanonicalUserId.get(String(value)) || value;

  if (['wallets', 'submissions', 'rankings', 'transactions'].includes(name) && row.userId) {
    row.userId = remap(row.userId);
  }
  if (name === 'wallets') delete row.operationLock;
  if (name === 'notifications') {
    if (row.userId) row.userId = remap(row.userId);
    if (row.recipientRole === 'user' && row.recipientId) row.recipientId = remap(row.recipientId);
  }
  if (name === 'notificationreceipts' && row.recipientRole === 'user' && row.recipientId) {
    row.recipientId = remap(row.recipientId);
  }
  if (name === 'walletoperations' && row.ownerId) row.ownerId = remap(row.ownerId);
  return row;
}

export function buildUserMigrationPlan({ sourceUsers, targetUsers, sourceCredentials = [], targetCredentials }) {
  const targetCredentialRows = targetCredentials || [];
  const sourceEmails = new Map();
  const sourceSubjects = new Map();
  const targetUsersById = new Map();
  const targetUsersByEmail = new Map();
  const sourceCredentialsByAccount = new Map();
  const targetCredentialsById = new Map();
  const targetCredentialsByAccount = new Map();
  const targetCredentialsByEmail = new Map();
  const targetCredentialsBySubject = new Map();

  for (const user of sourceUsers) {
    addToIndex(sourceEmails, normalizeAccountEmail(user.email), user);
    addToIndex(sourceSubjects, user.googleSubject, user);
  }
  for (const user of targetUsers) {
    addToIndex(targetUsersById, idKey(user._id), user);
    addToIndex(targetUsersByEmail, normalizeAccountEmail(user.email), user);
  }
  for (const credential of sourceCredentials) {
    if (credential.accountType === 'user') addToIndex(sourceCredentialsByAccount, idKey(credential.accountId), credential);
  }
  for (const credential of targetCredentialRows) {
    addToIndex(targetCredentialsById, idKey(credential._id), credential);
    if (credential.accountType === 'user') addToIndex(targetCredentialsByAccount, idKey(credential.accountId), credential);
    addToIndex(targetCredentialsByEmail, normalizeAccountEmail(credential.normalizedEmail), credential);
    addToIndex(targetCredentialsBySubject, credential.googleSubject, credential);
  }

  const profileInserts = [];
  const credentialInserts = [];
  const credentialUpdates = [];
  const eligibleUserIds = [];
  const sourceToCanonicalUserId = new Map();
  let existingProfileMatches = 0;
  let reconciledProfiles = 0;
  let skippedProfiles = 0;
  let blockedProfiles = 0;
  let conflicts = 0;
  let cannotSafelyMigrate = 0;
  let existingCredentialMatches = 0;
  let credentialsToInsert = 0;
  let credentialsToEnrich = 0;
  let credentialConflicts = 0;
  let credentialCannotSafelyMigrate = 0;
  let embeddedPasswordHashes = 0;
  let compatiblePasswordHashes = 0;
  let embeddedGoogleSubjects = 0;
  let separateCredentialRecords = 0;
  const conflictReasons = Object.create(null);
  const unsafeReasons = Object.create(null);
  const unmappedSourceProfileFields = new Set();

  const recordReason = (map, reason) => { map[reason] = (map[reason] || 0) + 1; };

  for (const user of sourceUsers) {
    const email = normalizeAccountEmail(user.email);
    const sourceId = idKey(user._id);
    const sourceCredentialMatches = sourceCredentialsByAccount.get(sourceId) || [];
    const reasons = [];
    const unsafe = [];
    let profileMatch = false;
    let identityReconciliation = false;
    let credentialMatch = false;
    let credentialInsert;
    let credentialUpdate;
    let canonicalUserId = user._id;

    const embeddedHash = typeof user.passwordHash === 'string' && user.passwordHash ? user.passwordHash : undefined;
    const embeddedSubject = typeof user.googleSubject === 'string' && user.googleSubject.trim() ? user.googleSubject : undefined;
    if (embeddedHash) {
      embeddedPasswordHashes += 1;
      if (isCompatibleBcryptHash(embeddedHash)) compatiblePasswordHashes += 1;
    }
    if (embeddedSubject) embeddedGoogleSubjects += 1;
    if (sourceCredentialMatches.length) separateCredentialRecords += sourceCredentialMatches.length;

    if (!isObjectId(user._id)) unsafe.push('unsupported_id_type');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) unsafe.push('invalid_email');
    if (typeof user.name !== 'string' || !user.name.trim() || user.name.length > 160) unsafe.push('invalid_name');
    if (user.role !== undefined && String(user.role).toLowerCase() !== 'user') unsafe.push('unsupported_role');
    for (const field of Object.keys(user)) {
      if (!KNOWN_SOURCE_USER_FIELDS.has(field)) unmappedSourceProfileFields.add(field);
    }
    if (Object.keys(user).some((field) => !KNOWN_SOURCE_USER_FIELDS.has(field) && /(password|credential|google|oauth|secret)/i.test(field))) {
      unsafe.push('unsupported_auth_fields');
    }
    if (Object.keys(user).some((field) => !KNOWN_SOURCE_USER_FIELDS.has(field) && !/(password|credential|google|oauth|secret)/i.test(field))) {
      unsafe.push('unsupported_profile_fields');
    }
    if (sourceEmails.get(email)?.length > 1) reasons.push('duplicate_source_email');
    if (embeddedSubject && sourceSubjects.get(embeddedSubject)?.length > 1) reasons.push('duplicate_source_google_subject');

    if (sourceCredentialMatches.length > 1) reasons.push('multiple_source_credentials_for_account');
    const sourceCredential = sourceCredentialMatches[0];
    let passwordHash = embeddedHash;
    let googleSubject = embeddedSubject;
    if (sourceCredential) {
      const credentialEmail = normalizeAccountEmail(sourceCredential.normalizedEmail);
      if (credentialEmail !== email) reasons.push('source_credential_email_mismatch');
      if (sourceCredential.passwordHash) {
        if (passwordHash && passwordHash !== sourceCredential.passwordHash) reasons.push('source_password_hash_mismatch');
        else passwordHash = sourceCredential.passwordHash;
      }
      if (sourceCredential.googleSubject) {
        if (googleSubject && googleSubject !== sourceCredential.googleSubject) reasons.push('source_google_subject_mismatch');
        else googleSubject = sourceCredential.googleSubject;
      }
    }
    if (passwordHash && !isCompatibleBcryptHash(passwordHash)) unsafe.push('unsupported_password_hash');
    if (googleSubject && (typeof googleSubject !== 'string' || googleSubject.length > 255)) unsafe.push('invalid_google_subject');

    const sameId = targetUsersById.get(sourceId) || [];
    const sameEmail = targetUsersByEmail.get(email) || [];
    if (sameId.length > 1 || sameEmail.length > 1) reasons.push('ambiguous_target_profile_match');
    else if (sameId.length || sameEmail.length) {
      const target = sameId[0] || sameEmail[0];
      if (sameId.length && sameEmail.length && idKey(sameId[0]._id) !== idKey(sameEmail[0]._id)) {
        reasons.push('target_id_and_email_match_different_profiles');
      } else if (normalizeAccountEmail(target.email) !== email) {
        reasons.push(sameEmail.length ? 'target_email_owned_by_different_id' : 'target_id_has_different_email');
      } else if (!isObjectId(target._id)) {
        reasons.push('target_profile_id_invalid');
      } else if ((target.role !== undefined && String(target.role).toLowerCase() !== 'user') ||
          (idKey(target._id) !== sourceId && String(target.role || '').toLowerCase() !== 'user')) {
        reasons.push('target_profile_role_mismatch');
      } else {
        canonicalUserId = target._id;
        if (idKey(target._id) === sourceId) profileMatch = true;
        else identityReconciliation = true;
      }
    }
    if (identityReconciliation && String(user.role || '').toLowerCase() !== 'user') {
      reasons.push('source_profile_role_unverified');
    }

    const targetCredentialCandidates = new Set([
      ...(targetCredentialsByAccount.get(idKey(canonicalUserId)) || []),
      ...(idKey(canonicalUserId) === sourceId ? [] : targetCredentialsByAccount.get(sourceId) || []),
      ...(targetCredentialsByEmail.get(email) || []),
      ...(googleSubject ? targetCredentialsBySubject.get(googleSubject) || [] : []),
      ...(sourceCredential?._id ? targetCredentialsById.get(idKey(sourceCredential._id)) || [] : [])
    ]);
    if (targetCredentialCandidates.size > 1) reasons.push('ambiguous_target_credential_match');
    const targetCredential = [...targetCredentialCandidates][0];
    if (targetCredential) {
      if (!credentialIdentityMatches(targetCredential, canonicalUserId, email)) {
        reasons.push('target_credential_identity_mismatch');
      } else if (googleSubject && targetCredential.googleSubject && targetCredential.googleSubject !== googleSubject) {
        reasons.push('target_google_subject_mismatch');
      } else if (targetCredential.passwordHash && !isCompatibleBcryptHash(targetCredential.passwordHash)) {
        reasons.push('target_password_hash_incompatible');
      } else {
        credentialMatch = true;
        const fieldsToAdd = {};
        if (passwordHash && !targetCredential.passwordHash) fieldsToAdd.passwordHash = passwordHash;
        if (googleSubject && !targetCredential.googleSubject) fieldsToAdd.googleSubject = googleSubject;
        if (Object.keys(fieldsToAdd).length) {
          credentialUpdate = {
            _id: targetCredential._id,
            accountType: 'user',
            accountId: canonicalUserId,
            normalizedEmail: email,
            fields: fieldsToAdd
          };
        }
      }
    } else if (passwordHash || googleSubject) {
      const credentialId = sourceCredential?._id || canonicalUserId;
      const idCollision = targetCredentialsById.get(idKey(credentialId)) || [];
      if (idCollision.length) reasons.push('target_credential_id_collision');
      else {
        credentialInsert = {
          _id: credentialId,
          accountType: 'user',
          accountId: canonicalUserId,
          normalizedEmail: email,
          ...(passwordHash ? { passwordHash } : {}),
          ...(googleSubject ? { googleSubject } : {}),
          ...((sourceCredential?.createdAt || user.createdAt) ? { createdAt: sourceCredential?.createdAt || user.createdAt } : {}),
          ...((sourceCredential?.updatedAt || user.updatedAt || user.createdAt) ? { updatedAt: sourceCredential?.updatedAt || user.updatedAt || user.createdAt } : {})
        };
      }
    }

    const targetHasSupportedCredential = Boolean(targetCredential && (
      (targetCredential.passwordHash && isCompatibleBcryptHash(targetCredential.passwordHash)) ||
      (typeof targetCredential.googleSubject === 'string' && targetCredential.googleSubject.length > 0)
    ));
    if (!passwordHash && !googleSubject && !targetHasSupportedCredential) {
      unsafe.push('no_supported_authentication_credential');
    }

    if (reasons.length) {
      conflicts += 1;
      blockedProfiles += 1;
      for (const reason of new Set(reasons)) recordReason(conflictReasons, reason);
      if (reasons.some((reason) => reason.startsWith('target_') || reason.startsWith('multiple_'))) credentialConflicts += 1;
      continue;
    }
    if (unsafe.length) {
      cannotSafelyMigrate += 1;
      blockedProfiles += 1;
      credentialCannotSafelyMigrate += unsafe.includes('unsupported_password_hash') || unsafe.includes('no_supported_authentication_credential') ? 1 : 0;
      for (const reason of new Set(unsafe)) recordReason(unsafeReasons, reason);
      continue;
    }

    if (profileMatch) {
      existingProfileMatches += 1;
      skippedProfiles += 1;
    }
    else if (identityReconciliation) reconciledProfiles += 1;
    else profileInserts.push(userProfile(user, email));
    if (credentialMatch) existingCredentialMatches += 1;
    if (credentialInsert) {
      credentialInserts.push(credentialInsert);
      credentialsToInsert += 1;
    }
    if (credentialUpdate) {
      credentialUpdates.push(credentialUpdate);
      credentialsToEnrich += 1;
    }
    sourceToCanonicalUserId.set(sourceId, canonicalUserId);
    eligibleUserIds.push(user._id);
  }

  return {
    profileInserts,
    credentialInserts,
    credentialUpdates,
    eligibleUserIds,
    sourceToCanonicalUserId,
    safeToWrite: conflicts === 0 && cannotSafelyMigrate === 0,
    summary: {
      sourceUsers: sourceUsers.length,
      existingProfileMatches,
      profiles: {
        toInsert: profileInserts.length,
        toReconcile: reconciledProfiles,
        toSkip: skippedProfiles,
        blocked: blockedProfiles
      },
      canonicalIdMappings: sourceToCanonicalUserId.size,
      remappedIdentityMappings: reconciledProfiles,
      newProfilesToInsert: profileInserts.length,
      conflicts,
      cannotSafelyMigrate,
      safeToWrite: conflicts === 0 && cannotSafelyMigrate === 0,
      conflictReasons,
      unsafeReasons,
      unmappedSourceProfileFields: [...unmappedSourceProfileFields].sort(),
      credentials: {
        sourceEmbeddedPasswordHashes: embeddedPasswordHashes,
        compatibleSourcePasswordHashes: compatiblePasswordHashes,
        sourceEmbeddedGoogleSubjects: embeddedGoogleSubjects,
        sourceSeparateCredentialRecords: separateCredentialRecords,
        existingTargetMatches: existingCredentialMatches,
        newCredentialsToInsert: credentialsToInsert,
        existingCredentialsToEnrich: credentialsToEnrich,
        conflicts: credentialConflicts,
        cannotSafelyMigrate: credentialCannotSafelyMigrate
      }
    }
  };
}
