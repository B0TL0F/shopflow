import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { createService, HttpError, requireUser } from './platform.js';

const scryptAsync = promisify(scrypt);

export const schema = `
  CREATE TABLE IF NOT EXISTS users (
    id            SERIAL PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
`;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await scryptAsync(password, salt, 64), hash);
}

export function createApp({ db, jwtSecret }) {
  const issueToken = (user) =>
    jwt.sign({ email: user.email }, jwtSecret, {
      algorithm: 'HS256',
      subject: String(user.id),
      issuer: 'shopflow',
      expiresIn: '1h',
    });

  return createService({
    name: 'user-service',
    db,
    routes(app) {
      app.post('/api/users/register', async (req, res) => {
        const { email, name, password } = req.body ?? {};
        if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
          throw new HttpError(400, 'Enter a valid email');
        }
        if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new HttpError(400, 'Enter your name');
        if (typeof password !== 'string' || password.length < 10 || password.length > 200) {
          throw new HttpError(400, 'Password needs at least 10 characters');
        }
        const { rows } = await db.query(
          `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
           ON CONFLICT (email) DO NOTHING RETURNING id, email, name`,
          [email.toLowerCase(), name.trim(), await hashPassword(password)],
        );
        if (!rows.length) throw new HttpError(409, 'That email is already registered');
        res.status(201).json({ user: rows[0], token: issueToken(rows[0]) });
      });

      app.post('/api/users/login', async (req, res) => {
        const { email, password } = req.body ?? {};
        if (typeof email !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Enter email and password');
        const { rows } = await db.query('SELECT id, email, name, password_hash FROM users WHERE email = $1', [email.toLowerCase()]);
        if (!rows.length || !(await checkPassword(password, rows[0].password_hash))) {
          throw new HttpError(401, 'Wrong email or password');
        }
        const { id, name } = rows[0];
        res.json({ user: { id, email: rows[0].email, name }, token: issueToken(rows[0]) });
      });

      app.get('/api/users/me', requireUser(jwtSecret), async (req, res) => {
        const { rows } = await db.query('SELECT id, email, name FROM users WHERE id = $1', [req.user.id]);
        if (!rows.length) throw new HttpError(404, 'User not found');
        res.json(rows[0]);
      });
    },
  });
}
