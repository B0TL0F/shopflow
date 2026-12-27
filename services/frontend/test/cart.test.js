import assert from 'node:assert/strict';
import test from 'node:test';
import { cartItems, cartTotal, changeQuantity } from '../src/cart.js';

test('quantity stays between zero and stock', () => {
  let cart = changeQuantity({}, 1, 1, 2);
  cart = changeQuantity(cart, 1, 5, 2);
  assert.deepEqual(cart, { 1: 2 });
  assert.deepEqual(changeQuantity(cart, 1, -9, 2), {});
});

test('total and API payload', () => {
  const cart = { 1: 2, 3: 1 };
  assert.equal(cartTotal(cart, [{ id: 1, pricePaise: 100 }, { id: 3, pricePaise: 50 }]), 250);
  assert.deepEqual(cartItems(cart), [{ productId: 1, quantity: 2 }, { productId: 3, quantity: 1 }]);
});
