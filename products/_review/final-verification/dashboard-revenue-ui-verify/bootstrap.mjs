// Isolated UI-verification bootstrap: a NEW disposable database only (vortex_test_ui on port 27110).
process.env.VORTEX_SKIP_DOTENV = '1';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27110/vortex_test_ui';
process.env.JWT_SECRET = 'ui-verify-secret-0123456789abcdef0123456789';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://127.0.0.1:4210';
import { createRequire } from 'node:module';

const DB = 'vortex_test_ui';
const req = createRequire('file:///F:/vortex/server/package.json');
const mongoose = req('mongoose');
const root = 'file:///F:/vortex/server/src/';
const models = await import(root + 'models/index.js');
const { seedCatalog } = await import(root + 'seed/seed.js');
const { isResettableDatabase } = await import(root + 'seed/databaseGuard.js');

await mongoose.connect(process.env.MONGO_URI);
if (mongoose.connection.name !== DB || !isResettableDatabase(DB)) throw new Error('refusing: unexpected database ' + mongoose.connection.name);
await mongoose.connection.dropDatabase();
await Promise.all(Object.values(models).filter((m) => typeof m?.init === 'function').map((m) => m.init()));
await seedCatalog();
await models.Product.updateMany({}, { $set: { 'variants.$[].stock': 500 } });
const password = 'ui-verify-pass-12345';
await models.User.create({ name: 'UI Admin', email: 'admin@ui-verify.test', password, role: 'admin' });
await models.User.create({ name: 'UI Customer', email: 'customer@ui-verify.test', password, role: 'customer' });
console.log(JSON.stringify({ db: DB, password, admin: 'admin@ui-verify.test', customer: 'customer@ui-verify.test' }));
await mongoose.disconnect();
