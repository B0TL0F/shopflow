import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPassword, createApp, hashPassword } from '../src/app.js';
import { serve } from './helpers.js';

const jwtSecret = 'unit-test-only';

// In-memory stand-in for PostgreSQL.
function fakeDb() {
  const users = [];
  return {
    async query(sql, params = []) {
      if (sql.includes('INSERT')) {
        if (users.some((u) => u.email === params[0])) return { rows: [] };
        const user = { id: users.length + 1, email: params[0], name: params[1], password_hash: params[2] };
        users.push(user);
        return { rows: [user] };
      }
      if (sql.includes('WHERE email')) return { rows: users.filter((u) => u.email === params[0]) };
      if (sql.includes('WHERE id')) return { rows: users.filter((u) => u.id === params[0]) };
      return { rows: [{}] };
    },
  };
}

test('password hashing accepts only the right password', async () => {
  const hash = await hashPassword('correct horse');
  assert.equal(await checkPassword('correct horse', hash), true);
  assert.equal(await checkPassword('wrong horse', hash), false);
});

test('register, sign in and read profile', async (t) => {
  const call = await serve(t, createApp({ db: fakeDb(), jwtSecret }));
  const person = { email: 'Asha@example.com', name: 'Asha', password: 'long-enough-1' };
  assert.equal((await call('POST', '/api/users/register', person)).status, 201);
  assert.equal((await call('POST', '/api/users/register', person)).status, 409);
  assert.equal((await call('POST', '/api/users/login', { ...person, password: 'nope' })).status, 401);
  const login = await call('POST', '/api/users/login', person);
  assert.equal(login.status, 200);
  assert.equal(login.body.user.password_hash, undefined);
  assert.equal((await call('GET', '/api/users/me', null, login.body.token)).body.email, 'asha@example.com');
  assert.equal((await call('GET', '/api/users/me')).status, 401);
  assert.equal((await call('GET', '/api/users/me', null, 'forged')).status, 401);
});

test('weak passwords and bad emails are refused', async (t) => {
  const call = await serve(t, createApp({ db: fakeDb(), jwtSecret }));
  assert.equal((await call('POST', '/api/users/register', { email: 'a@b.c', name: 'A', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/users/register', { email: 'nope', name: 'A', password: 'long-enough-1' })).status, 400);
});
