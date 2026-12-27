import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { serve } from './helpers.js';

const jwtSecret = 'unit-test-only';
const token = jwt.sign({ email: 'a@b.c' }, jwtSecret, { subject: '7', issuer: 'shopflow' });
const order = { items: [{ productId: 1, quantity: 2 }] };

function setup({ status = 200, dbFails = false } = {}) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(new URL(url).pathname);
    return Response.json(
      status === 200 ? { lines: [{ productId: 1, name: 'Mug', pricePaise: 150, quantity: 2 }] } : { error: 'An item is out of stock' },
      { status },
    );
  };
  const db = {
    async query(sql, params) {
      if (dbFails) throw new Error('database down');
      return { rows: [{ id: 1, userId: params?.[0], totalPaise: params?.[2] }] };
    },
  };
  return { calls, app: createApp({ db, jwtSecret, productUrl: 'http://products', fetchFn }) };
}

test('placing an order needs a signed-in user', async (t) => {
  const call = await serve(t, setup().app);
  assert.equal((await call('POST', '/api/orders', order)).status, 401);
});

test('order total uses prices from product-service', async (t) => {
  const call = await serve(t, setup().app);
  const res = await call('POST', '/api/orders', order, token);
  assert.equal(res.status, 201);
  assert.equal(res.body.totalPaise, 300);
  assert.equal(res.body.userId, 7);
});

test('out of stock is passed on to the customer', async (t) => {
  const call = await serve(t, setup({ status: 409 }).app);
  assert.equal((await call('POST', '/api/orders', order, token)).status, 409);
});

test('stock is released when the order cannot be saved', async (t) => {
  const { app, calls } = setup({ dbFails: true });
  const call = await serve(t, app);
  assert.equal((await call('POST', '/api/orders', order, token)).status, 500);
  assert.deepEqual(calls, ['/internal/reserve', '/internal/release']);
});
