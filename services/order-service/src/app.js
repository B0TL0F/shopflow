import client from 'prom-client';
import { createService, HttpError, log, requireUser } from './platform.js';

export const schema = `
  CREATE TABLE IF NOT EXISTS orders (
    id          SERIAL PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    lines       JSONB NOT NULL,
    total_paise BIGINT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS orders_user_id ON orders (user_id, id DESC);
`;

export function createApp({ db, jwtSecret, productUrl, fetchFn = fetch }) {
  const callProducts = async (path, items) => {
    let res;
    try {
      res = await fetchFn(`${productUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      log.error({ err }, 'product-service unreachable');
      throw new HttpError(503, 'Products are unavailable, try again');
    }
    if (res.status === 400 || res.status === 409) throw new HttpError(res.status, (await res.json()).error);
    if (!res.ok) throw new HttpError(502, 'Products are unavailable, try again');
    return res;
  };

  return createService({
    name: 'order-service',
    db,
    routes(app, registry) {
      const placed = new client.Counter({
        name: 'shopflow_orders_placed_total',
        help: 'Orders placed successfully',
        registers: [registry],
      });
      const auth = requireUser(jwtSecret);

      app.post('/api/orders', auth, async (req, res) => {
        const items = req.body?.items;
        const { lines } = await (await callProducts('/internal/reserve', items)).json();
        const total = lines.reduce((sum, l) => sum + l.pricePaise * l.quantity, 0);
        try {
          const { rows } = await db.query(
            `INSERT INTO orders (user_id, lines, total_paise) VALUES ($1, $2, $3)
             RETURNING id, lines, total_paise::float8 AS "totalPaise", created_at AS "createdAt"`,
            [req.user.id, JSON.stringify(lines), total],
          );
          placed.inc();
          res.status(201).json(rows[0]);
        } catch (err) {
          // The order was not saved, so give the stock back.
          await callProducts('/internal/release', items).catch((e) => log.error({ err: e }, 'stock release failed'));
          throw err;
        }
      });

      app.get('/api/orders', auth, async (req, res) => {
        const { rows } = await db.query(
          `SELECT id, lines, total_paise::float8 AS "totalPaise", created_at AS "createdAt"
           FROM orders WHERE user_id = $1 ORDER BY id DESC LIMIT 50`,
          [req.user.id],
        );
        res.json(rows);
      });
    },
  });
}
