import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, validateItems } from '../src/app.js';
import { serve } from './helpers.js';

function fakeDb(stock) {
  const log = [];
  const query = async (sql, params) => {
    log.push(sql.trim().split(/\s/)[0]);
    if (sql.includes('stock >=')) {
      if (stock < params[1]) return { rows: [] };
      stock -= params[1];
      return { rows: [{ productId: params[0], name: 'Mug', pricePaise: 100 }] };
    }
    return { rows: params?.[0] === 1 ? [{ id: 1 }] : [] };
  };
  return { log, query, connect: async () => ({ query, release() {} }) };
}

test('validateItems rejects bad input and sorts by product', () => {
  for (const bad of [undefined, [], [{ productId: 1, quantity: 0 }], [{ productId: '1', quantity: 1 }]]) {
    assert.throws(() => validateItems(bad), { status: 400 });
  }
  assert.deepEqual(validateItems([{ productId: 2, quantity: 1 }, { productId: 1, quantity: 1 }]).map((i) => i.productId), [1, 2]);
});

test('reserve commits when in stock and rolls back when not', async (t) => {
  const db = fakeDb(3);
  const call = await serve(t, createApp({ db }));
  assert.equal((await call('POST', '/internal/reserve', { items: [{ productId: 1, quantity: 2 }] })).status, 200);
  assert.equal(db.log.at(-1), 'COMMIT');
  assert.equal((await call('POST', '/internal/reserve', { items: [{ productId: 1, quantity: 2 }] })).status, 409);
  assert.equal(db.log.at(-1), 'ROLLBACK');
});

test('product lookup, health and metrics', async (t) => {
  const call = await serve(t, createApp({ db: fakeDb(1) }));
  assert.equal((await call('GET', '/api/products/1')).status, 200);
  assert.equal((await call('GET', '/api/products/9')).status, 404);
  assert.equal((await call('GET', '/api/products/abc')).status, 400);
  assert.equal((await call('GET', '/healthz')).status, 200);
  assert.match((await call('GET', '/metrics')).body, /route="\/api\/products\/:id"/);
});
