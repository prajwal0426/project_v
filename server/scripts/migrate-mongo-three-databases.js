import '../src/config/env.js';
import mongoose from 'mongoose';

const CONFIRMATION = 'I_UNDERSTAND_THIS_WRITES_TO_MONGODB';
const writeRequested = process.env.MONGODB_MIGRATION_WRITE === 'true';
const writeMode = writeRequested && process.env.MONGODB_MIGRATION_CONFIRM === CONFIRMATION;
const sourceName = process.env.MONGODB_SOURCE_DB || 'vertex';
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
  'credentials', 'users', 'companies', 'projects', 'wallets', 'submissions', 'rankings',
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

async function writeCollection(sourceDb, targetDb, sourceCollection, targetCollection) {
  const source = sourceDb.collection(sourceCollection);
  const target = targetDb.collection(targetCollection);
  let operations = [];
  let seen = 0;
  const cursor = source.find({}).batchSize(250);
  for await (const document of cursor) {
    const transformed = parseSourceDocument(sourceCollection, document);
    for (const row of transformed) {
      operations.push({ updateOne: { filter: { _id: row._id }, update: { $setOnInsert: row }, upsert: true } });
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
      if (target) {
        const targetDb = client.useDb(targetNames[target[0]], { useCache: true }).db;
        targetCount = await targetDb.collection(target[1]).countDocuments({});
      }
      stats.push({
        sourceCollection,
        documentCount: count,
        indexes: indexes.map(({ name, key, unique, sparse, expireAfterSeconds }) => ({ name, key, unique: Boolean(unique), sparse: Boolean(sparse), expireAfterSeconds })),
        sampleShape: sample ? shape(sample) : null,
        target: target ? `${targetNames[target[0]]}.${target[1]}` : null,
        existingTargetCount: targetCount
      });
    }

    if (writeMode) {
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
        await writeCollection(sourceDb, client.useDb(targetNames[target[0]], { useCache: true }).db, sourceCollection, target[1]);
        if (['users', 'companies'].includes(normalizedCollectionName(sourceCollection))) {
          const credentialsTarget = client.useDb(targetNames.vault, { useCache: true }).db.collection('credentials');
          const cursor = sourceDb.collection(sourceCollection).find({});
          for await (const document of cursor) {
            const normalizedEmail = String(document.email || '').trim().toLowerCase();
            if (!normalizedEmail || (!document.passwordHash && !document.googleSubject)) continue;
            const accountType = normalizedCollectionName(sourceCollection) === 'companies' ? 'company' : 'user';
            const sourceCredentialCollection = sourceCollectionFor(collections, 'credentials');
            const separateCredential = sourceCredentialCollection
              ? await sourceDb.collection(sourceCredentialCollection).findOne({ accountType, accountId: document._id }, { projection: { _id: 1 } })
              : null;
            if (separateCredential) continue;
            await credentialsTarget.updateOne(
              { _id: document._id },
              { $setOnInsert: {
                _id: document._id,
                accountType,
                accountId: document._id,
                normalizedEmail,
                ...(document.passwordHash ? { passwordHash: document.passwordHash } : {}),
                ...(document.googleSubject ? { googleSubject: document.googleSubject } : {}),
                createdAt: document.createdAt || new Date(),
                updatedAt: document.updatedAt || new Date()
              } },
              { upsert: true }
            );
            const stored = await credentialsTarget.findOne({ _id: document._id }, { projection: { accountType: 1, accountId: 1, normalizedEmail: 1 } });
            if (stored?.accountType !== accountType || String(stored?.accountId) !== String(document._id) || stored?.normalizedEmail !== normalizedEmail) {
              throw new Error('An existing target credential conflicts with the source account. Resolve it before continuing.');
            }
          }
        }
      }
    }

    console.log(JSON.stringify({
      mode: writeMode ? 'write' : 'read-only dry-run',
      sourceDatabase: sourceName,
      availableDatabases: databaseList.databases.map((database) => database.name),
      targets: targetNames,
      collections: stats,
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
