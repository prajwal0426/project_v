export function notFound(req, res, next) {
  const error = new Error('Route not found');
  error.status = 404;
  next(error);
}

function safeIdentifier(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : undefined;
}

function safeErrorLocation(stack = '') {
  for (const frame of String(stack).split('\n').slice(1)) {
    const match = frame.match(/server[\\/](src|test)[\\/]([^():]+):(\d+):(\d+)/);
    if (match) return `server/${match[1]}/${match[2].replaceAll('\\', '/')}:${match[3]}:${match[4]}`;
  }
  return undefined;
}

export function getSafeErrorDiagnostics(error) {
  const describe = (item) => ({
    errorName: safeIdentifier(item?.name) || 'Error',
    ...(safeIdentifier(item?.code) ? { errorCode: safeIdentifier(item.code) } : {}),
    ...(safeErrorLocation(item?.stack) ? { location: safeErrorLocation(item.stack) } : {})
  });
  const causes = [];
  let cause = error?.cause;
  while (cause && causes.length < 3) {
    causes.push(describe(cause));
    cause = cause.cause;
  }

  return {
    ...describe(error),
    ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
    ...(causes.length ? { causes } : {})
  };
}

const safeServiceMessages = {
  EMAIL_DELIVERY_NOT_CONFIGURED: 'Email verification is temporarily unavailable.',
  EMAIL_OTP_SECRET_NOT_CONFIGURED: 'Email verification is temporarily unavailable.',
  EMAIL_DELIVERY_FAILED: 'Unable to send the verification email. Please try again shortly.',
  GOOGLE_AUTH_NOT_CONFIGURED: 'Google authentication is temporarily unavailable.'
};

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
  if (status >= 500) console.error('Request failed', getSafeErrorDiagnostics(error));
  const safeKnownMessage = error.code === 'PAYMENT_PROVIDER_UNAVAILABLE'
    ? error.message
    : safeServiceMessages[error.code];
  res.status(status).json({
    message: duplicateKey ? 'A record with that value already exists' : malformedId ? 'Invalid identifier' : databaseUnavailable ? 'API database is temporarily unavailable' : status >= 500 ? safeKnownMessage || 'Server error' : error.message || 'Request failed'
  });
}
