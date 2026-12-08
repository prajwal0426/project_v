import crypto from 'node:crypto';
import cron from 'node-cron';
import { getRootConnection } from '../config/databases.js';
import { Transaction, Wallet, WalletOperation } from '../models/index.js';

const LOCK_TTL_MS = 30_000;

function httpError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function transactionsUnavailable(error) {
  return error?.code === 20 || error?.code === 303 || error?.codeName === 'IllegalOperation' ||
    /transaction numbers are only allowed|does not support transactions|replica set.*mongos/i.test(error?.message || '');
}

function isInsufficientBalanceError(error) {
  return error?.code === 'INSUFFICIENT_WALLET_BALANCE';
}

async function findExistingTransaction({ idempotencyKey, userId }) {
  const existing = await Transaction.findOne({ idempotencyKey }).select('+idempotencyKey').lean();
  if (!existing) return null;
  if (String(existing.userId) !== String(userId)) {
    throw httpError(409, 'Duplicate withdrawal request', 'IDEMPOTENCY_KEY_CONFLICT');
  }
  return existing;
}

async function createOrGetTransaction({ idempotencyKey, userId, coinAmount, amountPaise }) {
  const existing = await findExistingTransaction({ idempotencyKey, userId });
  if (existing) return { transaction: existing, created: false };
  try {
    const [transaction] = await Transaction.create([{
      userId,
      type: 'withdrawal',
      coinAmount,
      inrAmountPaise: amountPaise,
      provider: 'paypal',
      idempotencyKey,
      status: 'processing'
    }]);
    return { transaction: transaction.toObject(), created: true };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const raced = await Transaction.findOne({ idempotencyKey }).select('+idempotencyKey').lean();
    if (String(raced?.userId) !== String(userId)) {
      throw httpError(409, 'Duplicate withdrawal request', 'IDEMPOTENCY_KEY_CONFLICT');
    }
    return { transaction: raced, created: false };
  }
}

async function markInsufficient(transactionId) {
  await Promise.all([
    Transaction.updateOne({ _id: transactionId, status: 'processing' }, { $set: { status: 'failed', failureCode: 'INSUFFICIENT_BALANCE' } }),
    WalletOperation.updateOne({ transactionId, status: 'pending' }, { $set: { status: 'failed', failureCode: 'INSUFFICIENT_BALANCE' } })
  ]);
  throw httpError(422, 'Insufficient coin balance', 'INSUFFICIENT_WALLET_BALANCE');
}

async function applyWalletOperation(operation, depth = 0) {
  if (depth > 3) throw httpError(409, 'Wallet operation is being reconciled. Retry shortly.', 'WALLET_OPERATION_BUSY');
  const now = new Date();
  const wallet = await Wallet.findById(operation.walletId).select('+operationLock.token +lastAppliedOperationId');
  if (!wallet) throw httpError(404, 'Wallet not found', 'WALLET_NOT_FOUND');

  const lock = wallet.operationLock;
  if (lock?.operationId && String(lock.operationId) !== String(operation._id)) {
    const expiresAt = lock.expiresAt ? new Date(lock.expiresAt) : new Date(0);
    if (expiresAt > now) {
      throw httpError(409, 'Another wallet operation is in progress. Retry shortly.', 'WALLET_OPERATION_BUSY');
    }

    const previous = await WalletOperation.findById(lock.operationId).lean();
    if (previous?.status === 'pending') {
      await applyWalletOperation(previous, depth + 1);
    } else {
      await Wallet.updateOne(
        { _id: wallet._id, 'operationLock.operationId': lock.operationId },
        { $unset: { operationLock: 1 } }
      );
    }
    return applyWalletOperation(operation, depth + 1);
  }

  if (operation.status === 'applied') return operation;
  const token = crypto.randomBytes(24).toString('base64url');
  const lockExpiry = new Date(now.getTime() + LOCK_TTL_MS);
  const locked = await Wallet.findOneAndUpdate({
    _id: wallet._id,
    $or: [
      { 'operationLock.operationId': { $exists: false } },
      { 'operationLock.operationId': null },
      { 'operationLock.expiresAt': { $lte: now } },
      { 'operationLock.operationId': operation._id }
    ]
  }, {
    $set: { operationLock: { operationId: operation._id, token, expiresAt: lockExpiry } }
  }, { new: true }).select('+operationLock.token +lastAppliedOperationId');
  if (!locked) throw httpError(409, 'Another wallet operation is in progress. Retry shortly.', 'WALLET_OPERATION_BUSY');

  try {
    const freshOperation = await WalletOperation.findById(operation._id).lean();
    if (!freshOperation || freshOperation.status === 'failed') {
      throw httpError(409, 'Wallet operation cannot be applied', 'WALLET_OPERATION_INVALID');
    }

    if (String(locked.lastAppliedOperationId || '') !== String(operation._id)) {
      const walletFilter = { _id: locked._id, 'operationLock.operationId': operation._id, 'operationLock.token': token };
      if (freshOperation.coinDelta < 0) walletFilter.coinBalance = { $gte: -freshOperation.coinDelta };
      if (freshOperation.pendingInrBalancePaiseDelta < 0) {
        walletFilter.pendingInrBalancePaise = { $gte: -freshOperation.pendingInrBalancePaiseDelta };
      }
      const updated = await Wallet.updateOne(walletFilter, {
        $inc: {
          coinBalance: freshOperation.coinDelta,
          pendingInrBalancePaise: freshOperation.pendingInrBalancePaiseDelta
        },
        $set: { lastAppliedOperationId: operation._id }
      });
      if (updated.modifiedCount !== 1) {
        const stillOwnsLock = await Wallet.exists({
          _id: locked._id,
          'operationLock.operationId': operation._id,
          'operationLock.token': token
        });
        if (!stillOwnsLock) throw httpError(409, 'Wallet operation lock was lost. Retry shortly.', 'WALLET_OPERATION_BUSY');
        return markInsufficient(operation.transactionId);
      }
    }

    await WalletOperation.updateOne(
      { _id: operation._id, status: 'pending' },
      { $set: { status: 'applied', appliedAt: new Date() } }
    );
    return await WalletOperation.findById(operation._id).lean();
  } finally {
    await Wallet.updateOne(
      { _id: locked._id, 'operationLock.operationId': operation._id, 'operationLock.token': token },
      { $unset: { operationLock: 1 } }
    );
  }
}

async function runSaga({ transaction, userId, coinAmount, amountPaise, idempotencyKey }) {
  if (transaction.status === 'failed' || transaction.status === 'cancelled') {
    throw httpError(409, 'This withdrawal request is no longer active', 'WITHDRAWAL_NOT_ACTIVE');
  }
  let operation = await WalletOperation.findOne({ transactionId: transaction._id }).lean();
  if (!operation) {
    const wallet = await Wallet.findOne({ userId }).select('_id').lean();
    if (!wallet) throw httpError(404, 'Wallet not found', 'WALLET_NOT_FOUND');
    try {
      operation = (await WalletOperation.create({
        transactionId: transaction._id,
        idempotencyKey,
        walletId: wallet._id,
        ownerId: userId,
        coinDelta: -coinAmount,
        pendingInrBalancePaiseDelta: amountPaise,
        status: 'pending'
      })).toObject();
    } catch (error) {
      if (error?.code !== 11000) throw error;
      operation = await WalletOperation.findOne({ transactionId: transaction._id }).lean();
      if (!operation) throw error;
    }
  }
  await applyWalletOperation(operation);
  await Transaction.updateOne(
    { _id: transaction._id, status: 'processing' },
    { $set: { walletAppliedAt: new Date(), walletOperationId: operation._id } }
  );
  return Transaction.findById(transaction._id).lean();
}

export async function reserveWithdrawal({ userId, coinAmount, amountPaise, idempotencyKey }) {
  const existing = await findExistingTransaction({ idempotencyKey, userId });
  if (existing?.walletReconciliationBlocked) {
    throw httpError(409, 'This legacy withdrawal requires financial reconciliation before it can be retried.', 'WITHDRAWAL_REQUIRES_REVIEW');
  }
  if (existing && ['failed', 'cancelled'].includes(existing.status)) {
    throw httpError(409, 'This withdrawal request is no longer active', 'WITHDRAWAL_NOT_ACTIVE');
  }
  if (existing && existing.status !== 'processing') return { transaction: existing, replayed: true };
  if (existing?.walletAppliedAt) return { transaction: existing, replayed: true };

  try {
    const session = await getRootConnection().startSession();
    try {
      await session.withTransaction(async () => {
        let currentTransaction = existing;
        if (!currentTransaction) {
          const [inserted] = await Transaction.create([{
            userId,
            type: 'withdrawal',
            coinAmount,
            inrAmountPaise: amountPaise,
            provider: 'paypal',
            idempotencyKey,
            status: 'processing'
          }], { session });
          currentTransaction = inserted.toObject();
        }
        const wallet = await Wallet.findOne({ userId }).select('_id').session(session).lean();
        if (!wallet) throw httpError(404, 'Wallet not found', 'WALLET_NOT_FOUND');
        const [operation] = await WalletOperation.create([{
          transactionId: currentTransaction._id,
          idempotencyKey,
          walletId: wallet._id,
          ownerId: userId,
          coinDelta: -coinAmount,
          pendingInrBalancePaiseDelta: amountPaise,
          status: 'applied',
          appliedAt: new Date()
        }], { session });
        const update = await Wallet.updateOne(
          { _id: wallet._id, coinBalance: { $gte: coinAmount }, 'operationLock.operationId': { $exists: false } },
          {
            $inc: { coinBalance: -coinAmount, pendingInrBalancePaise: amountPaise },
            $set: { lastAppliedOperationId: operation._id }
          },
          { session }
        );
        if (update.modifiedCount !== 1) throw httpError(422, 'Insufficient coin balance', 'INSUFFICIENT_WALLET_BALANCE');
        await Transaction.updateOne({ _id: currentTransaction._id }, {
          $set: { walletAppliedAt: new Date(), walletOperationId: operation._id }
        }, { session });
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      const committed = await Transaction.findOne({ idempotencyKey }).lean();
      return { transaction: committed, replayed: Boolean(existing) };
    } finally {
      await session.endSession();
    }
  } catch (error) {
    if (!transactionsUnavailable(error)) {
      if (error?.code === 11000) {
        const raced = await Transaction.findOne({ idempotencyKey }).lean();
        if (raced?.walletAppliedAt) return { transaction: raced, replayed: true };
        if (raced && (await WalletOperation.exists({ transactionId: raced._id }))) {
          const recovered = await runSaga({ transaction: raced, userId, coinAmount, amountPaise, idempotencyKey });
          return { transaction: recovered, replayed: true };
        }
      }
      if (isInsufficientBalanceError(error)) {
        if (existing) await Transaction.updateOne({ _id: existing._id, status: 'processing' }, { $set: { status: 'failed', failureCode: 'INSUFFICIENT_BALANCE' } });
      }
      throw error;
    }
  }

  const fallbackTransaction = await createOrGetTransaction({ idempotencyKey, userId, coinAmount, amountPaise });
  if (fallbackTransaction.transaction.status !== 'processing') {
    return { transaction: fallbackTransaction.transaction, replayed: true };
  }
  const result = await runSaga({
    transaction: fallbackTransaction.transaction,
    userId,
    coinAmount,
    amountPaise,
    idempotencyKey
  });
  return { transaction: result, replayed: !fallbackTransaction.created };
}

export async function reconcileWalletOperations(limit = 50) {
  const pending = await WalletOperation.find({ status: 'pending' })
    .sort({ createdAt: 1 })
    .limit(Math.min(Math.max(Number(limit) || 50, 1), 200))
    .lean();
  const results = { scanned: pending.length, applied: 0, failed: 0, deferred: 0 };

  for (const operation of pending) {
    try {
      const applied = await applyWalletOperation(operation);
      if (applied?.status === 'applied') {
        await Transaction.updateOne(
          { _id: operation.transactionId, status: 'processing' },
          { $set: { walletAppliedAt: applied.appliedAt || new Date(), walletOperationId: operation._id } }
        );
        results.applied += 1;
      } else results.deferred += 1;
    } catch (error) {
      if (error.code === 'INSUFFICIENT_WALLET_BALANCE') results.failed += 1;
      else results.deferred += 1;
    }
  }

  const orphanedTransactions = await Transaction.find({
    type: 'withdrawal',
    status: 'processing',
    walletAppliedAt: null,
    walletReconciliationBlocked: { $ne: true }
  }).select('+idempotencyKey').sort({ createdAt: 1 }).limit(Math.min(Math.max(Number(limit) || 50, 1), 200)).lean();
  for (const transaction of orphanedTransactions) {
    if (!transaction.idempotencyKey || !transaction.userId) {
      results.deferred += 1;
      continue;
    }
    try {
      await runSaga({
        transaction,
        userId: transaction.userId,
        coinAmount: transaction.coinAmount,
        amountPaise: transaction.inrAmountPaise,
        idempotencyKey: transaction.idempotencyKey
      });
      results.applied += 1;
    } catch (error) {
      if (error.code === 'INSUFFICIENT_WALLET_BALANCE') results.failed += 1;
      else results.deferred += 1;
    }
  }
  return results;
}

export function startWalletOperationReconciliation() {
  return cron.schedule('*/2 * * * *', () => {
    reconcileWalletOperations().catch((error) => {
      console.error('Wallet reconciliation failed', { code: error.code || error.name || 'RECONCILIATION_ERROR' });
    });
  });
}
