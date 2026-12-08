import '../src/config/env.js';
import mongoose from 'mongoose';
import { buildUserMigrationPlan, buildWalletMigrationPlan, remapUserReferences } from './user-migration-plan.js';

const CONFIRMATION = 'I_UNDERSTAND_THIS_WRITES_TO_MONGODB';
const writeRequested = process.env.MONGODB_MIGRATION_WRITE === 'true';
const writeMode = writeRequested && process.env.MONGODB_MIGRATION_CONFIRM === CONFIRMATION;
const sourceName = process.env.MONGODB_SOURCE_DB || 'test';
const targetNames = {
  core: process.env.MONGODB_CORE_DB || 'vertex_core',
  control: process.env.MONGODB_CONTROL_DB || 'vertex_control',
  vault: process.env.MONGODB_VAULT_DB || 'vertex_vault'
};

const mapping = new Map([
  ['users', ['core', 'users']], ['projects', ['core', 'projects']],
  ['submissions', ['core', 'submissions']], ['rankings', ['core', 'rankings']],
  ['wallets', ['core', 'wallets']], ['walletoperations', ['core', 'walletoperations']],
  ['notifications', ['core', 'notifications']], ['notificationreceipts', ['core', 'notificationreceipts']],
  ['companies', ['control', 'companies']], ['auditlogs', ['control', 'auditlogs']],
  ['admin_audit_logs', ['control', 'auditlogs']],
  ['transactions', ['vault', 'transactions']], ['passwordresets', ['vault', 'passwordresets']],
  ['password_reset_requests', ['vault', 'passwordresets']],
  ['emailverificationchallenges', ['vault', 'emailverificationchallenges']],
  ['email_verification_challenges', ['vault', 'emailverificationchallenges']],
  ['admins', ['control', 'admins']], ['credentials', ['vault', 'credentials']],
  ['adminsessions', ['vault', 'adminsessions']], ['admindevices', ['vault', 'admindevices']],
  ['adminsecurityevents', ['vault', 'adminsecurityevents']]
]);
const migrationOrder = [
  'users', 'credentials', 'companies', 'projects', 'wallets', 'submissions', 'rankings',
  'transactions', 'walletoperations', 'notifications', 'notificationreceipts',
  'passwordresets', 'password_reset_requests', 'emailverificationchallenges',
  'email_verification_challenges', 'admindevices', 'admins', 'adminsessions',
  'adminsecurityevents', 'auditlogs', 'admin_audit_logs'
];

const referenceSets = new Map();
const stats = [];

function shape(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return { type: 'array', sample: value.length ? shape(value[0]) : 'empty' };
  if (value instanceof Date) return 'date';
  if (value?._bsontype === 'ObjectId') return 'objectId';
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shape(child)]));
  }
  return typeof value;
}

function normalizedCollectionName(name) {
  return name.toLowerCase();
}

function parseSourceDocument(sourceName, document) {
  const collectionName = normalizedCollectionName(sourceName);
  if (['users', 'companies'].includes(collectionName)) {
    const { passwordHash, googleSubject, ...profile } = document;
    return [profile];
  }
  if (collectionName === 'transactions' && document.type === 'withdrawal' && !document.walletAppliedAt && !['failed', 'cancelled'].includes(document.status)) {
    return [{ ...document, walletReconciliationBlocked: true }];
  }
  return [document];
}

function sourceCollectionFor(collections, normalizedName) {
  return collections.find((collection) => normalizedCollectionName(collection) === normalizedName);
}

async function countTargetIdMatches(sourceCollection, targetCollection, filter = {}) {
  let batch = [];
  let matches = 0;
  const flush = async () => {
    if (!batch.length) return;
    matches += await targetCollection.countDocuments({ _id: { $in: batch } });
    batch = [];
  };
  for await (const row of sourceCollection.find(filter, { projection: { _id: 1 } })) {
    batch.push(row._id);
    if (batch.length >= 500) await flush();
  }
  await flush();
  return matches;
}

async function planUserWallets(sourceDb, targetCoreDb, sourceUsers, userMigrationPlan) {
  const sourceIds = sourceUsers.map((user) => user._id);
  const sourceWallets = await sourceDb.collection('wallets')
    .find({ userId: { $in: sourceIds } }).toArray();
  const targetWallets = await targetCoreDb.collection('wallets').find({ userId: { $exists: true, $ne: null } })
    .project({
      _id: 1, userId: 1, coinBalance: 1, inrBalancePaise: 1,
      pendingInrBalancePaise: 1, lastAppliedOperationId: 1, 'operationLock.operationId': 1
    }).toArray();
  return buildWalletMigrationPlan({
    sourceWallets,
    targetWallets,
    sourceToCanonicalUserId: userMigrationPlan.sourceToCanonicalUserId
  });
}

async function buildUserRelatedFilters(sourceDb, targetCoreDb, targetControlDb, eligibleUserIds) {
  const ids = eligibleUserIds;
  const submissions = await sourceDb.collection('submissions')
    .find({ userId: { $in: ids } }).project({ projectId: 1 }).toArray();
  const wallets = await sourceDb.collection('wallets')
    .find({ userId: { $in: ids } }).project({ _id: 1 }).toArray();
  const transactions = await sourceDb.collection('transactions')
    .find({ userId: { $in: ids } }).project({ _id: 1 }).toArray();
  const receipts = await sourceDb.collection('notificationreceipts')
    .find({ recipientRole: 'user', recipientId: { $in: ids } }).project({ notificationId: 1 }).toArray();
  const uniqueIds = (values) => [...new Map(values.filter(Boolean).map((value) => [String(value), value])).values()];
  const projectIds = uniqueIds(submissions.map((row) => row.projectId));
  const notificationIds = uniqueIds(receipts.map((row) => row.notificationId));
  const walletIds = wallets.map((row) => row._id);
  const transactionIds = transactions.map((row) => row._id);

  const candidateProjects = projectIds.length
    ? await sourceDb.collection('projects').find({ _id: { $in: projectIds } }).project({ _id: 1, companyId: 1 }).toArray()
    : [];
  const targetProjects = projectIds.length
    ? await targetCoreDb.collection('projects').find({ _id: { $in: projectIds } }).project({ _id: 1 }).toArray()
    : [];
  const alreadyPresentProjectIds = new Set(targetProjects.map((row) => String(row._id)));
  const companyIds = uniqueIds(candidateProjects
    .filter((project) => !alreadyPresentProjectIds.has(String(project._id)))
    .map((project) => project.companyId));
  const targetCompanies = companyIds.length
    ? await targetControlDb.collection('companies').find({ _id: { $in: companyIds } }).project({ _id: 1 }).toArray()
    : [];
  const availableCompanyIds = new Set(targetCompanies.map((row) => String(row._id)));
  const unresolvedProjectCompanies = candidateProjects.filter((project) =>
    !alreadyPresentProjectIds.has(String(project._id)) && !availableCompanyIds.has(String(project.companyId))
  ).length;

  const notificationsFilter = {
    $or: [
      { userId: { $in: ids } },
      { recipientRole: 'user', recipientId: { $in: ids } },
      { _id: { $in: notificationIds } }
    ]
  };
  const filters = new Map([
    ['users', { _id: { $in: ids } }],
    ['wallets', { userId: { $in: ids } }],
    ['projects', { _id: { $in: projectIds } }],
    ['submissions', { userId: { $in: ids } }],
    ['rankings', { userId: { $in: ids } }],
    ['transactions', { userId: { $in: ids } }],
    ['walletoperations', { $or: [
      { walletId: { $in: walletIds } },
      { transactionId: { $in: transactionIds } }
    ] }],
    ['notifications', notificationsFilter],
    ['notificationreceipts', { recipientRole: 'user', recipientId: { $in: ids } }]
  ]);

  return { filters, unresolvedProjectCompanies, linkedProjectCount: projectIds.length };
}

async function countReferences(sourceDb, collections) {
  const refs = [
    ['projects', 'companyId', 'companies'],
    ['submissions', 'userId', 'users'],
    ['submissions', 'projectId', 'projects'],
    ['rankings', 'userId', 'users'],
    ['wallets', 'userId', 'users'],
    ['wallets', 'companyId', 'companies'],
    ['transactions', 'userId', 'users'],
    ['transactions', 'companyId', 'companies'],
    ['notifications', 'userId', 'users'],
    ['notifications', 'companyId', 'companies'],
    ['notificationreceipts', 'notificationId', 'notifications'],
    ['adminsecurityevents', 'deviceId', 'admindevices']
  ];
  for (const [collectionName, field, targetName] of refs) {
    const sourceCollection = sourceCollectionFor(collections, collectionName);
    const targetCollection = sourceCollectionFor(collections, targetName);
    if (!sourceCollection || !targetCollection) continue;
    const key = `${collectionName}.${field}->${targetName}`;
    let missing = 0;
    let invalidTypeCount = 0;
    const cursor = sourceDb.collection(sourceCollection).find({ [field]: { $exists: true, $ne: null } }, { projection: { [field]: 1 } });
    let checked = 0;
    for await (const row of cursor) {
      checked += 1;
      if (row[field]?._bsontype !== 'ObjectId') {
        invalidTypeCount += 1;
        continue;
      }
      const exists = await sourceDb.collection(targetCollection).findOne({ _id: row[field] }, { projection: { _id: 1 } });
      if (!exists) missing += 1;
    }
    referenceSets.set(key, { checked, missing, invalidTypeCount });
  }
}

async function findMissingCredentials(sourceDb, collections) {
  let missing = 0;
  const existingCredentialAccounts = new Set();
  const credentialCollection = sourceCollectionFor(collections, 'credentials');
  if (credentialCollection) {
    const cursor = sourceDb.collection(credentialCollection).find({}, { projection: { accountType: 1, accountId: 1, normalizedEmail: 1, passwordHash: 1, googleSubject: 1 } });
    for await (const credential of cursor) {
      if (credential.accountType && credential.accountId && credential.normalizedEmail && (credential.passwordHash || credential.googleSubject)) {
        existingCredentialAccounts.add(`${credential.accountType}:${credential.accountId}`);
      }
    }
  }
  for (const collectionName of ['users', 'companies']) {
    const sourceCollection = sourceCollectionFor(collections, collectionName);
    if (!sourceCollection) continue;
    const cursor = sourceDb.collection(sourceCollection).find({}, { projection: { passwordHash: 1, googleSubject: 1 } });
    for await (const document of cursor) {
      const accountType = collectionName === 'companies' ? 'company' : 'user';
      if (!document.passwordHash && !document.googleSubject && !existingCredentialAccounts.has(`${accountType}:${document._id}`)) missing += 1;
    }
  }
  return missing;
}

async function findCredentialIntegrityIssues(sourceDb, collections) {
  const sourceCredentialCollection = sourceCollectionFor(collections, 'credentials');
  if (!sourceCredentialCollection) return 0;

  const accounts = new Map();
  for (const [collectionName, accountType] of [['users', 'user'], ['companies', 'company']]) {
    const collection = sourceCollectionFor(collections, collectionName);
    if (!collection) continue;
    const cursor = sourceDb.collection(collection).find({}, { projection: { email: 1 } });
    for await (const account of cursor) accounts.set(`${accountType}:${account._id}`, String(account.email || '').trim().toLowerCase());
  }

  const accountKeys = new Set();
  const emails = new Set();
  let issues = 0;
  const cursor = sourceDb.collection(sourceCredentialCollection).find({}, {
    projection: { accountType: 1, accountId: 1, normalizedEmail: 1, passwordHash: 1, googleSubject: 1 }
  });
  for await (const credential of cursor) {
    const accountKey = `${credential.accountType}:${credential.accountId}`;
    const email = String(credential.normalizedEmail || '').trim().toLowerCase();
    if (!['user', 'company'].includes(credential.accountType) || !credential.accountId || !email ||
        (!credential.passwordHash && !credential.googleSubject) || accounts.get(accountKey) !== email ||
        accountKeys.has(accountKey) || emails.has(email)) {
      issues += 1;
    }
    accountKeys.add(accountKey);
    emails.add(email);
  }
  return issues;
}

async function findDuplicateAccountEmails(sourceDb, collections) {
  const emails = new Set();
  let duplicates = 0;
  for (const collectionName of ['users', 'companies']) {
    const sourceCollection = sourceCollectionFor(collections, collectionName);
    if (!sourceCollection) continue;
    const cursor = sourceDb.collection(sourceCollection).find({}, { projection: { email: 1 } });
    for await (const document of cursor) {
      const email = String(document.email || '').trim().toLowerCase();
      if (!email) continue;
      if (emails.has(email)) duplicates += 1;
      emails.add(email);
    }
  }
  return duplicates;
}

function indexOptions(index) {
  const options = {};
  for (const key of ['name', 'unique', 'sparse', 'expireAfterSeconds', 'partialFilterExpression', 'collation', 'default_language', 'language_override', 'weights']) {
    if (index[key] !== undefined) options[key] = index[key];
  }
  return options;
}

async function writeCollection(sourceDb, targetDb, sourceCollection, targetCollection, filter = {}, transform = (row) => row) {
  const source = sourceDb.collection(sourceCollection);
  const target = targetDb.collection(targetCollection);
  let operations = [];
  let seen = 0;
  const cursor = source.find(filter).batchSize(250);
  for await (const document of cursor) {
    const transformed = parseSourceDocument(sourceCollection, document);
    for (const row of transformed) {
      const remapped = transform(row);
      operations.push({ updateOne: { filter: { _id: remapped._id }, update: { $setOnInsert: remapped }, upsert: true } });
    }
    seen += 1;
    if (operations.length >= 250) {
      await target.bulkWrite(operations, { ordered: true });
      operations = [];
    }
  }
  if (operations.length) await target.bulkWrite(operations, { ordered: true });

  const skipIndexKeys = new Set(['passwordHash', 'googleSubject']);
  for (const index of await source.listIndexes().toArray()) {
    if (index.name === '_id_') continue;
    if (['users', 'companies'].includes(normalizedCollectionName(sourceCollection)) && Object.keys(index.key || {}).some((key) => skipIndexKeys.has(key))) continue;
    let existing = [];
    try {
      existing = await target.listIndexes().toArray();
    } catch (error) {
      if (error?.code !== 26) throw error;
    }
    if (existing.some((candidate) => JSON.stringify(candidate.key) === JSON.stringify(index.key))) continue;
    await target.createIndex(index.key, indexOptions(index));
  }
  return seen;
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required. Configure it in server/.env; the value is never printed.');
  if (writeRequested && !writeMode) throw new Error('Write mode was requested without the exact migration confirmation; no writes were made.');
  if (new Set(Object.values(targetNames)).size !== 3 || Object.values(targetNames).some((name) => !/^[A-Za-z0-9_-]{1,63}$/.test(name))) {
    throw new Error('Target database names must be valid and distinct.');
  }
  if (writeMode && [targetNames.core, targetNames.control, targetNames.vault].includes(sourceName)) {
    throw new Error('The source database must be distinct from every migration target.');
  }

  const client = mongoose.createConnection();
  try {
    await client.openUri(process.env.MONGODB_URI, {
      maxPoolSize: 3,
      serverSelectionTimeoutMS: Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS || 10000),
      autoIndex: false,
      autoCreate: false
    });
    const admin = client.db.admin();
    const databaseList = await admin.listDatabases({ nameOnly: true });
    const sourceExists = databaseList.databases.some((database) => database.name === sourceName);
    if (!sourceExists) throw new Error('Configured source database does not exist. No migration was performed.');

    const sourceDb = client.useDb(sourceName, { useCache: true }).db;
    const collections = (await sourceDb.listCollections({}, { nameOnly: true }).toArray()).map((collection) => collection.name);
    const sourceUsersCollection = sourceCollectionFor(collections, 'users');
    const sourceCredentialsCollection = sourceCollectionFor(collections, 'credentials');
    const sourceUsers = sourceUsersCollection
      ? await sourceDb.collection(sourceUsersCollection).find({}).toArray()
      : [];
    const sourceCredentials = sourceCredentialsCollection
      ? await sourceDb.collection(sourceCredentialsCollection).find({ accountType: 'user' }).toArray()
      : [];
    const coreDb = client.useDb(targetNames.core, { useCache: true }).db;
    const vaultDb = client.useDb(targetNames.vault, { useCache: true }).db;
    const [targetUsers, targetCredentials] = await Promise.all([
      coreDb.collection('users').find({}).toArray(),
      vaultDb.collection('credentials').find({}).toArray()
    ]);
    const userMigrationPlan = buildUserMigrationPlan({
      sourceUsers,
      sourceCredentials,
      targetUsers,
      targetCredentials
    });
    const userWalletPlan = await planUserWallets(sourceDb, coreDb, sourceUsers, userMigrationPlan);
    const controlDb = client.useDb(targetNames.control, { useCache: true }).db;
    const userRelatedPlan = await buildUserRelatedFilters(
      sourceDb,
      coreDb,
      controlDb,
      userMigrationPlan.eligibleUserIds
    );
    if (sourceCredentialsCollection) userRelatedPlan.filters.set('credentials', { accountType: 'user' });
    const orderedCollections = [...collections].sort((left, right) => {
      const leftOrder = migrationOrder.indexOf(normalizedCollectionName(left));
      const rightOrder = migrationOrder.indexOf(normalizedCollectionName(right));
      return (leftOrder < 0 ? Number.MAX_SAFE_INTEGER : leftOrder) - (rightOrder < 0 ? Number.MAX_SAFE_INTEGER : rightOrder);
    });
    const unknown = collections.filter((name) => !mapping.has(normalizedCollectionName(name)));
    const aliasTargets = new Set();
    const seenTargetCollections = new Set();
    for (const name of collections) {
      const target = mapping.get(normalizedCollectionName(name));
      if (target) {
        const key = `${target[0]}.${target[1]}`;
        if (seenTargetCollections.has(key)) aliasTargets.add(key);
        seenTargetCollections.add(key);
      }
    }

    await countReferences(sourceDb, collections);
    const duplicateAccountEmailCount = await findDuplicateAccountEmails(sourceDb, collections);
    const missingCredentialAccountCount = await findMissingCredentials(sourceDb, collections);
    const credentialIntegrityIssueCount = await findCredentialIntegrityIssues(sourceDb, collections);
    const transactionCollection = sourceCollectionFor(collections, 'transactions');
    const legacyWithdrawalReviewCount = transactionCollection
      ? await sourceDb.collection(transactionCollection).countDocuments({
        type: 'withdrawal', walletAppliedAt: null, status: { $nin: ['failed', 'cancelled'] }
      })
      : 0;
    for (const sourceCollection of collections) {
      const target = mapping.get(normalizedCollectionName(sourceCollection));
      const collection = sourceDb.collection(sourceCollection);
      const sample = await collection.findOne({}, { projection: {} });
      const indexes = await collection.listIndexes().toArray();
      const count = await collection.countDocuments({});
      let targetCount = null;
      let existingTargetIdMatches = null;
      if (target) {
        const targetDb = client.useDb(targetNames[target[0]], { useCache: true }).db;
        const targetCollection = targetDb.collection(target[1]);
        targetCount = await targetCollection.countDocuments({});
        existingTargetIdMatches = await countTargetIdMatches(collection, targetCollection, userRelatedPlan.filters.get(normalizedCollectionName(sourceCollection)) || {});
      }
      const normalizedName = normalizedCollectionName(sourceCollection);
      const migrationFilter = userRelatedPlan.filters.get(normalizedName);
      const plannedSourceCount = migrationFilter ? await collection.countDocuments(migrationFilter) : null;
      const userRelatedField = {
        wallets: 'userId', submissions: 'userId', rankings: 'userId', transactions: 'userId'
      }[normalizedName];
      const relatedToLegacyUsers = userRelatedField
        ? await collection.countDocuments({ [userRelatedField]: { $in: sourceUsers.map((user) => user._id) } })
        : null;
      const relatedToEligibleUsers = userRelatedField
        ? await collection.countDocuments({ [userRelatedField]: { $in: userMigrationPlan.eligibleUserIds } })
        : null;
      stats.push({
        sourceCollection,
        documentCount: count,
        indexes: indexes.map(({ name, key, unique, sparse, expireAfterSeconds }) => ({ name, key, unique: Boolean(unique), sparse: Boolean(sparse), expireAfterSeconds })),
        sampleShape: sample ? shape(sample) : null,
        target: target ? `${targetNames[target[0]]}.${target[1]}` : null,
        existingTargetCount: targetCount,
        existingTargetIdMatches,
        migrationScope: migrationFilter ? 'user-linked' : 'inventory-only',
        plannedSourceCount,
        newRecordsToInsert: normalizedName === 'users'
          ? userMigrationPlan.profileInserts.length
          : normalizedName === 'wallets'
            ? userWalletPlan.newRecordsToInsert
          : migrationFilter && target ? plannedSourceCount - existingTargetIdMatches : null,
        ...(normalizedName === 'users' ? {
          profileActions: userMigrationPlan.summary.profiles,
          canonicalIdMappings: userMigrationPlan.summary.canonicalIdMappings,
          identityConflicts: userMigrationPlan.summary.conflicts,
          recordsCannotSafelyMigrate: userMigrationPlan.summary.cannotSafelyMigrate
        } : {}),
        ...(userRelatedField ? {
          linkedToLegacyUsers: relatedToLegacyUsers,
          linkedToEligibleUsers: relatedToEligibleUsers,
          linkedToHeldUsers: relatedToLegacyUsers - relatedToEligibleUsers,
          ...(normalizedName === 'wallets' ? {
            existingTargetOwnerMatches: userWalletPlan.existingTargetOwnerMatches,
            relationshipConflicts: userWalletPlan.conflicts
          } : {})
        } : {})
      });
    }

    if (writeMode) {
      if (!userMigrationPlan.safeToWrite) throw new Error('User records have identity conflicts or unsupported credential data. Review the dry-run report before write mode.');
      if (!userWalletPlan.safeToWrite) throw new Error('Wallet ownership or balances conflict with existing target records. Review the dry-run report before write mode.');
      if (userRelatedPlan.unresolvedProjectCompanies) throw new Error('A user submission references a project whose company is not present in Control. Resolve the project dependency before write mode.');
      if (unknown.length) throw new Error(`Unmapped source collections must be reviewed first: ${unknown.join(', ')}`);
      if (aliasTargets.size) throw new Error(`Multiple source aliases map to one target. Consolidate first: ${[...aliasTargets].join(', ')}`);
      if ([...referenceSets.values()].some((result) => result.missing > 0 || result.invalidTypeCount > 0)) throw new Error('Source references are missing or not ObjectIds. Resolve them before write mode.');
      if (duplicateAccountEmailCount > 0) throw new Error('Duplicate account emails were found across user and company records. Resolve them before write mode.');
      if (missingCredentialAccountCount > 0) throw new Error('Accounts without a transferable password or Google credential were found. Resolve them before write mode.');
      if (credentialIntegrityIssueCount > 0) throw new Error('Existing credential records do not match their account profiles or contain duplicates. Resolve them before write mode.');
      const credentials = client.useDb(targetNames.vault, { useCache: true }).db.collection('credentials');
      await credentials.createIndex({ normalizedEmail: 1 }, { unique: true, name: 'normalizedEmail_1' });
      await credentials.createIndex({ accountType: 1, accountId: 1 }, { unique: true, name: 'accountType_1_accountId_1' });
      await credentials.createIndex({ googleSubject: 1 }, { unique: true, sparse: true, name: 'googleSubject_1' });
      for (const sourceCollection of orderedCollections) {
        const target = mapping.get(normalizedCollectionName(sourceCollection));
        if (!target) continue;
        const normalizedName = normalizedCollectionName(sourceCollection);
        const migrationFilter = userRelatedPlan.filters.get(normalizedName);
        if (!migrationFilter) continue;
        if (normalizedName === 'credentials') continue;
        if (normalizedName === 'wallets') {
          const walletIds = userWalletPlan.walletInserts.map((wallet) => wallet._id);
          await writeCollection(
            sourceDb,
            client.useDb(targetNames[target[0]], { useCache: true }).db,
            sourceCollection,
            target[1],
            { _id: { $in: walletIds } },
            (row) => remapUserReferences(normalizedName, row, userMigrationPlan.sourceToCanonicalUserId)
          );
          continue;
        }
        if (normalizedName === 'users') {
          const targetUsers = client.useDb(targetNames.core, { useCache: true }).db.collection('users');
          const targetCredentials = client.useDb(targetNames.vault, { useCache: true }).db.collection('credentials');
          for (const profile of userMigrationPlan.profileInserts) await targetUsers.insertOne(profile);
          for (const credential of userMigrationPlan.credentialInserts) await targetCredentials.insertOne(credential);
          for (const update of userMigrationPlan.credentialUpdates) {
            const absentFieldConditions = Object.keys(update.fields).map((field) => ({
              $or: [{ [field]: { $exists: false } }, { [field]: null }]
            }));
            const result = await targetCredentials.updateOne({
              _id: update._id,
              accountType: update.accountType,
              accountId: update.accountId,
              normalizedEmail: update.normalizedEmail,
              $and: absentFieldConditions
            }, { $set: update.fields });
            if (!result.matchedCount) {
              const stored = await targetCredentials.findOne({ _id: update._id });
              if (Object.entries(update.fields).some(([field, value]) => stored?.[field] !== value)) {
                throw new Error('Credential changed during migration; rerun a dry-run before continuing.');
              }
            }
          }
          continue;
        }
        await writeCollection(
          sourceDb,
          client.useDb(targetNames[target[0]], { useCache: true }).db,
          sourceCollection,
          target[1],
          migrationFilter,
          (row) => remapUserReferences(normalizedName, row, userMigrationPlan.sourceToCanonicalUserId)
        );
      }
    }

    const userWalletMigrationSummary = Object.fromEntries(
      Object.entries(userWalletPlan).filter(([key]) => key !== 'walletInserts')
    );
    console.log(JSON.stringify({
      mode: writeMode ? 'write' : 'read-only dry-run',
      sourceDatabase: sourceName,
      availableDatabases: databaseList.databases.map((database) => database.name),
      targets: targetNames,
      migrationScope: 'users and records linked to eligible user ObjectIds; other collections are inventory-only',
      collections: stats,
      userMigration: userMigrationPlan.summary,
      userWalletMigration: userWalletMigrationSummary,
      unresolvedProjectCompanyReferences: userRelatedPlan.unresolvedProjectCompanies,
      linkedProjectCount: userRelatedPlan.linkedProjectCount,
      referenceChecks: Object.fromEntries(referenceSets),
      duplicateAccountEmailCount,
      missingCredentialAccountCount,
      credentialIntegrityIssueCount,
      legacyWithdrawalReviewCount,
      unmappedCollections: unknown,
      duplicateTargetAliases: [...aliasTargets],
      sourcePreserved: true,
      writesPerformed: writeMode
    }, null, 2));
  } finally {
    await client.close(true);
  }
}

main().catch((error) => {
  console.error('Migration utility stopped safely.', { code: error.code || error.name || 'MIGRATION_ERROR' });
  process.exitCode = 1;
});
