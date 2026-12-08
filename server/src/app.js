import { EMAIL_VERIFICATION_SETTING_SOURCE } from './config/env.js';
import { isEmailVerificationEnabled } from './config/email-verification.js';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDB, connectDB, isDatabaseReady } from './config/db.js';
import { errorHandler, notFound } from './middleware/error.middleware.js';
import routes from './routes/index.js';
import { startRankingCron } from './services/ranking.service.js';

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
  res.status(databaseReady ? 200 : 503).json({
    status: databaseReady ? 'ok' : 'unavailable',
    service: 'VERTEX API',
    database: databaseReady ? 'ready' : 'unavailable'
  });
});

app.use('/api', routes);
app.use(notFound);
app.use(errorHandler);

async function start() {
  console.info(`VERTEX email verification: ${isEmailVerificationEnabled() ? 'enabled' : 'disabled'} (source: ${EMAIL_VERIFICATION_SETTING_SOURCE})`);
  await connectDB();
  startRankingCron();

  const server = app.listen(port, () => {
    console.log(`VERTEX API running on port ${port}`);
  });

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`${signal} received; shutting down VERTEX API`);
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
    console.error('Failed to start VERTEX API', error.message);
    process.exit(1);
  });
}
