import test from 'node:test';
import assert from 'node:assert/strict';
import { createPayPalOrder, createPayPalPayout, isPayPalProcessingAvailable } from '../src/services/paypal.service.js';

test('placeholder PayPal integration fails closed instead of fabricating orders or payouts', async () => {
  assert.equal(isPayPalProcessingAvailable(), false);
  await assert.rejects(createPayPalOrder({ amount: 10 }), (error) => error.status === 503 && error.code === 'PAYMENT_PROVIDER_UNAVAILABLE');
  await assert.rejects(createPayPalPayout({ amount: 10 }), (error) => error.status === 503 && error.code === 'PAYMENT_PROVIDER_UNAVAILABLE');
});
