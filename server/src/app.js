import { EMAIL_VERIFICATION_SETTING_SOURCE } from './config/env.js';
import { isEmailVerificationEnabled } from './config/email-verification.js';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdminAuthConfigurationStatus } from './config/admin-auth.js';
import { closeDB, connectDB, databaseReadiness, getSafeMongoConnectionDiagnostics, isDatabaseReady } from './config/db.js';
import { getEmailDeliveryConfigurationStatus } from './services/email.service.js';
import { errorHandler, notFound } from './middleware/error.middleware.js';
import routes from './routes/index.js';
import { startRankingCron } from './services/ranking.service.js';
import { startWalletOperationReconciliation } from './services/wallet-operation.service.js';
import { isEmailOtpSecretConfigured } from './services/registration-otp.service.js';
import { validateJwtConfiguration } from './services/token.service.js';

export const app = express();
const port = process.env.PORT || 5000;
const configuredClientOrigins = (process.env.CLIENT_URL || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const localDevelopmentOrigins = process.env.NODE_ENV === 'production'
  ? []
  : ['http://localhost:5173'];
const allowedClientOrigins = new Set([...localDevelopmentOrigins, ...configuredClientOrigins]);
const corsOptions = {
  origin(origin, callback) {
    callback(null, Boolean(origin && allowedClientOrigins.has(origin)));
  },
  credentials: true,
  optionsSuccessStatus: 204
};

// Render forwards one proxy hop; trust it so req.ip is safe and rate limits key correctly.
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());
// Reject untrusted preflights and answer allowed ones before body parsing and rate limits.
app.options('*', (req, res, next) => {
  const origin = req.get('Origin');
  if (!origin || !allowedClientOrigins.has(origin)) return res.sendStatus(403);
  return cors(corsOptions)(req, res, next);
});
app.use(cors(corsOptions));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use('/uploads', express.static('uploads'));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 250, standardHeaders: true, legacyHeaders: false }));

app.get('/api/health', (_req, res) => {
  const databaseReady = isDatabaseReady();
  const databases = Object.fromEntries(
    Object.entries(databaseReadiness()).map(([name, ready]) => [name, ready ? 'ready' : 'unavailable'])
  );
  res.status(databaseReady ? 200 : 503).json({
    status: databaseReady ? 'ok' : 'unavailable',
    service: 'VERTEX API',
    database: databaseReady ? 'ready' : 'unavailable',
    databases
  });
});

app.use('/api', (_req, res, next) => {
  if (process.env.NODE_ENV !== 'test' && !isDatabaseReady()) {
    return res.status(503).json({ message: 'API database is temporarily unavailable' });
  }
  return next();
});

app.use('/api', routes);
app.use(notFound);
app.use(errorHandler);

async function start() {
  validateJwtConfiguration();
  console.info('VERTEX authentication configuration', {
    emailVerificationEnabled: isEmailVerificationEnabled(),
    emailVerificationSettingSource: EMAIL_VERIFICATION_SETTING_SOURCE,
    emailOtpSecretConfigured: isEmailOtpSecretConfigured(),
    ...getEmailDeliveryConfigurationStatus(),
    googleClientIdConfigured: Boolean(process.env.GOOGLE_CLIENT_ID?.trim())
  });
  console.info('VERTEX Admin authentication configuration', getAdminAuthConfigurationStatus());
  const server = app.listen(port, () => {
    console.log(`VERTEX API running on port ${port}`);
  });

  let closing = false;
  let retryTimer;
  let rankingTask;
  let walletReconciliationTask;

  const scheduleDatabaseRetry = () => {
    if (closing || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      connectDatabase();
    }, Number(process.env.MONGODB_RETRY_INTERVAL_MS || 5000));
    retryTimer.unref?.();
  };

  const connectDatabase = async () => {
    if (closing) return;
    try {
      await connectDB();
      rankingTask ||= startRankingCron();
      walletReconciliationTask ||= startWalletOperationReconciliation();
    } catch (error) {
      console.error('MongoDB startup attempt failed; API remains in degraded mode', getSafeMongoConnectionDiagnostics(error));
      scheduleDatabaseRetry();
    }
  };

  connectDatabase();

  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`${signal} received; shutting down VERTEX API`);
    clearTimeout(retryTimer);
    rankingTask?.stop();
    walletReconciliationTask?.stop();
    server.close(async () => {
      await closeDB();
      process.exit(0);
    });
  };

  process.once('SIGINT', () => { shutdown('SIGINT').catch(() => process.exit(1)); });
  process.once('SIGTERM', () => { shutdown('SIGTERM').catch(() => process.exit(1)); });
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  start().catch((error) => {
    const errorName = typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(error.name)
      ? error.name
      : 'StartupError';
    const undefinedReference = error instanceof ReferenceError
      ? error.message.match(/^([A-Za-z_$][A-Za-z0-9_$]*) is not defined$/)?.[1]
      : undefined;
    const errorCode = typeof error?.code === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(error.code)
      ? error.code
      : undefined;
    console.error('Failed to start VERTEX API', {
      errorName,
      category: 'startup-configuration',
      ...(undefinedReference ? { undefinedReference } : {}),
      ...(errorCode ? { errorCode } : {})
    });
    process.exit(1);
  });
}
