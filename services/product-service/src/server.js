import { createApp, schema } from './app.js';
import { createPool, migrate, start } from './platform.js';

const db = createPool();
const app = createApp({ db });
await migrate(db, schema);
start(app, db);
