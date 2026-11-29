export function notFound(req, res, next) {
  const error = new Error('Route not found');
  error.status = 404;
  next(error);
}

export function errorHandler(error, _req, res, _next) {
  const duplicateKey = error?.code === 11000;
  const malformedId = error?.name === 'CastError';
  const databaseUnavailable = [
    'MongooseServerSelectionError',
    'MongoServerSelectionError',
    'MongoNetworkError',
    'MongoNetworkTimeoutError',
    'MongoNotConnectedError',
    'MongoTopologyClosedError',
    'MongoPoolClosedError'
  ].includes(error?.name) || ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT'].includes(error?.code) ||
    (error?.name === 'MongooseError' && /buffering timed out|connection.*closed|not connected/i.test(error.message || ''));
  const status = error.status || (duplicateKey ? 409 : malformedId ? 400 : databaseUnavailable ? 503 : 500);
  if (status >= 500) console.error('Request failed', { code: error.code || error.name || 'INTERNAL_ERROR' });
  const safeKnownMessage = error.code === 'PAYMENT_PROVIDER_UNAVAILABLE' ? error.message : null;
  res.status(status).json({
    message: duplicateKey ? 'A record with that value already exists' : malformedId ? 'Invalid identifier' : databaseUnavailable ? 'API database is temporarily unavailable' : status >= 500 ? safeKnownMessage || 'Server error' : error.message || 'Request failed'
  });
}
