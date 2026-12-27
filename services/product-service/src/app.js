import { createService, HttpError, withTransaction } from './platform.js';

export const schema = `
  CREATE TABLE IF NOT EXISTS products (
    id          SERIAL PRIMARY KEY,
    sku         TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL,
    price_paise INTEGER NOT NULL CHECK (price_paise > 0),
    stock       INTEGER NOT NULL CHECK (stock >= 0)
  );
  INSERT INTO products (sku, name, description, price_paise, stock) VALUES
    ('KEY-01', 'Mechanical keyboard', 'Hot-swap switches, compact layout', 649900, 40),
    ('MOU-01', 'Wireless mouse', 'Quiet clicks, USB-C charging', 249900, 60),
    ('LMP-01', 'Desk lamp', 'Warm to cool light, touch dimmer', 189900, 35),
    ('STD-01', 'Laptop stand', 'Folding aluminium, six heights', 159900, 50),
    ('MUG-01', 'Insulated mug', 'Keeps chai hot for four hours', 89900, 120),
    ('NTB-01', 'Dotted notebook', 'A5, 160 pages, lies flat', 44900, 200)
  ON CONFLICT (sku) DO NOTHING;
`;

const COLUMNS = 'id, sku, name, description, price_paise AS "pricePaise", stock';

export function validateItems(items) {
  const valid =
    Array.isArray(items) &&
    items.length > 0 &&
    items.length <= 50 &&
    items.every((i) => Number.isInteger(i?.productId) && Number.isInteger(i?.quantity) && i.quantity > 0 && i.quantity <= 100);
  if (!valid) throw new HttpError(400, 'Items are not valid');
  // Same lock order for every request, so two orders cannot deadlock.
  return [...items].sort((a, b) => a.productId - b.productId);
}

export function createApp({ db }) {
  return createService({
    name: 'product-service',
    db,
    routes(app) {
      app.get('/api/products', async (_req, res) => {
        const { rows } = await db.query(`SELECT ${COLUMNS} FROM products ORDER BY id`);
        res.json(rows);
      });

      app.get('/api/products/:id', async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new HttpError(400, 'Product id is not valid');
        const { rows } = await db.query(`SELECT ${COLUMNS} FROM products WHERE id = $1`, [id]);
        if (!rows.length) throw new HttpError(404, 'Product not found');
        res.json(rows[0]);
      });

      // /internal is not exposed by the ingress, and a network policy allows only order-service.
      app.post('/internal/reserve', async (req, res) => {
        const items = validateItems(req.body?.items);
        const lines = await withTransaction(db, async (conn) => {
          const reserved = [];
          for (const { productId, quantity } of items) {
            const { rows } = await conn.query(
              `UPDATE products SET stock = stock - $2 WHERE id = $1 AND stock >= $2
               RETURNING id AS "productId", name, price_paise AS "pricePaise"`,
              [productId, quantity],
            );
            if (!rows.length) throw new HttpError(409, 'An item is out of stock');
            reserved.push({ ...rows[0], quantity });
          }
          return reserved;
        });
        res.json({ lines });
      });

      app.post('/internal/release', async (req, res) => {
        const items = validateItems(req.body?.items);
        await withTransaction(db, async (conn) => {
          for (const { productId, quantity } of items) {
            await conn.query('UPDATE products SET stock = stock + $2 WHERE id = $1', [productId, quantity]);
          }
        });
        res.status(204).end();
      });
    },
  });
}
