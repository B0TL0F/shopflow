import { createApp, schema } from './app.js';
import { createPool, migrate, readSecret, start } from './platform.js';

const db = createPool();
const app = createApp({ db, jwtSecret: readSecret('JWT_SECRET') });
await migrate(db, schema);
start(app, db);
