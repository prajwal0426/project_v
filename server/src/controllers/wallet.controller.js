import crypto from 'crypto';
import { Transaction, Wallet } from '../models/index.js';
import { createPayPalOrder, createPayPalPayout, isPayPalProcessingAvailable } from '../services/paypal.service.js';
import { assertWholeCoinAmount, coinsToInr, coinsToInrPaise, paiseToInr } from '../services/wallet.service.js';
import { reserveWithdrawal } from '../services/wallet-operation.service.js';

function publicWallet(wallet = {}) {
  const inrBalancePaise = wallet.inrBalancePaise || 0;
  const pendingInrBalancePaise = wallet.pendingInrBalancePaise || 0;
  const rest = { ...wallet };
  delete rest.operationLock;
  delete rest.lastAppliedOperationId;
  return {
    ...rest,
    id: wallet._id || wallet.id,
    inrBalance: paiseToInr(inrBalancePaise),
    pendingInrBalance: paiseToInr(pendingInrBalancePaise)
  };
}

function publicTransaction(transaction) {
  const inrAmountPaise = transaction.inrAmountPaise || 0;
  const rest = { ...transaction };
  for (const field of ['idempotencyKey', 'walletAppliedAt', 'walletOperationId', 'walletReconciliationBlocked', 'failureCode']) {
    delete rest[field];
  }
  return { ...rest, id: transaction._id || transaction.id, inrAmount: paiseToInr(inrAmountPaise) };
}

export async function getWallet(req, res, next) {
  try {
    const [wallet, transactions] = await Promise.all([
      Wallet.findOne({ userId: req.user.id }).lean(),
      Transaction.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean()
    ]);
    const w = publicWallet(wallet || { coinBalance: 0, inrBalancePaise: 0, pendingInrBalancePaise: 0 });
    res.json({ ...w, convertedInr: coinsToInr(w.coinBalance), transactions: transactions.map(publicTransaction) });
  } catch (error) { next(error); }
}

export async function withdraw(req, res, next) {
  try {
    const { paypalEmail } = req.body;
    const coinAmount = assertWholeCoinAmount(req.body.coinAmount);
    const amountPaise = coinsToInrPaise(coinAmount);
    if (!isPayPalProcessingAvailable()) {
      const unavailable = new Error('PayPal processing is unavailable. No withdrawal or balance change was made.');
      unavailable.status = 503;
      unavailable.code = 'PAYMENT_PROVIDER_UNAVAILABLE';
      throw unavailable;
    }
    const idempotencyKey = String(req.get('Idempotency-Key') || crypto.randomUUID()).slice(0, 200);
    const result = await reserveWithdrawal({ userId: req.user.id, coinAmount, amountPaise, idempotencyKey });
    const payout = await createPayPalPayout({ email: paypalEmail, amount: paiseToInr(amountPaise) });
    const transaction = await Transaction.findByIdAndUpdate(result.transaction._id, {
      $set: { providerReference: payout.payoutBatchId, status: 'pending' }
    }, { new: true }).lean();
    return res.status(result.replayed ? 200 : 201).json({ transaction: publicTransaction(transaction), payout, replayed: result.replayed });
  } catch (error) { next(error); }
}

export async function createPurchase(req, res, next) {
  try {
    const order = await createPayPalOrder(req.body);
    res.status(201).json(order);
  } catch (error) { next(error); }
}
