function providerUnavailable() {
  const error = new Error('PayPal processing is unavailable because a verified provider integration is not configured. No payment was created.');
  error.status = 503;
  error.code = 'PAYMENT_PROVIDER_UNAVAILABLE';
  return error;
}

// Credentials alone do not make this safe: order creation, capture verification,
// payout status handling, and signed webhook processing are not implemented yet.
export function isPayPalProcessingAvailable() {
  return false;
}

export async function createPayPalOrder() {
  throw providerUnavailable();
}

export async function createPayPalPayout() {
  throw providerUnavailable();
}
