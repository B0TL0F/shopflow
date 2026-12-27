// Shared plumbing: secrets, database, logging, metrics, health checks, auth.
// Each service keeps its own copy so it can be built and deployed independently.
import { readFileSync } from 'node:fs';
import express from 'express';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import pino from 'pino';
import client from 'prom-client';

export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: ['req.headers.authorization', 'password'],
});

// Reads NAME from the file in NAME_FILE (Key Vault mount) or from the NAME variable (local use).
export function readSecret(name) {
  const file = process.env[`${name}_FILE`];
  const value = file ? readFileSync(file, 'utf8').trim() : process.env[name];
  if (!value) throw new Error(`Missing secret ${name}`);
  return value;
}

export function createPool() {
  const pool = new pg.Pool({
    connectionString: readSecret('DATABASE_URL'),
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : false,
    max: Number(process.env.DB_POOL_MAX ?? 3),
    connectionTimeoutMillis: 5000,
  });
  pool.on('error', (err) => log.error({ err }, 'idle database client failed'));
  return pool;
}

// Runs fn in a transaction.
export async function withTransaction(pool, fn) {
  const conn = await pool.connect();
  try {
    await conn.query('BEGIN');
    const result = await fn(conn);
    await conn.query('COMMIT');
    return result;
  } catch (err) {
    await conn.query('ROLLBACK');
    throw err;
  } finally {
    conn.release();
  }
}

// Creates tables at startup. The advisory lock stops two replicas racing each other.
export async function migrate(pool, sql, attempts = 20) {
  for (let i = 1; ; i += 1) {
    try {
      await withTransaction(pool, async (conn) => {
        await conn.query('SELECT pg_advisory_xact_lock(727274)');
        await conn.query(sql);
      });
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      log.warn({ err: err.message, attempt: i }, 'database not ready, retrying');
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireUser(jwtSecret) {
  return (req, _res, next) => {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Sign in first');
    try {
      const claims = jwt.verify(token, jwtSecret, { algorithms: ['HS256'], issuer: 'shopflow' });
      req.user = { id: Number(claims.sub), email: claims.email };
    } catch {
      throw new HttpError(401, 'Session is invalid or expired');
    }
    next();
  };
}

// Builds an Express app with logging, metrics and health checks, then adds the service routes.
export function createService({ name, db, routes }) {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service: name });
  client.collectDefaultMetrics({ register: registry });
  const duration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));

  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
  app.get('/readyz', async (_req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'database unavailable' });
    }
  });
  app.get('/metrics', async (_req, res) => {
    res.type(registry.contentType).send(await registry.metrics());
  });

  app.use((req, res, next) => {
    const stop = duration.startTimer({ method: req.method });
    const started = Date.now();
    res.on('finish', () => {
      // Use the route pattern, never the raw URL, to keep the number of metric series small.
      const route = req.route ? `${req.baseUrl}${req.route.path}` : 'unmatched';
      stop({ route, status: res.statusCode });
      log.info({ method: req.method, route, status: res.statusCode, ms: Date.now() - started }, 'request');
    });
    next();
  });

  routes(app, registry);

  app.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use((err, _req, res, _next) => {
    const status = err.status ?? 500;
    if (status >= 500) log.error({ err }, 'request failed');
    res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.message });
  });
  return app;
}

export function start(app, pool) {
  const port = Number(process.env.PORT ?? 8080);
  const server = app.listen(port, () => log.info({ port }, 'listening'));
  // Kubernetes sends SIGTERM before it removes a pod: finish open requests, then exit.
  process.on('SIGTERM', () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}
