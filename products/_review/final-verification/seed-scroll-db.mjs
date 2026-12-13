// Seeds the disposable database vortex_test_scroll with the normal demo catalogue. Nothing else. Never touches "vortex".
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = 'F:/vortex';
const DB = 'vortex_test_scroll';
process.env.VORTEX_SKIP_DOTENV = '1';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/${DB}`;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.CLIENT_URL = 'http://localhost:5180';
delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;

const srv = (p) => pathToFileURL(path.join(ROOT, 'server/src', p)).href;
const mongoose = (await import(pathToFileURL(path.join(ROOT, 'server/node_modules/mongoose/index.js')).href)).default;
await mongoose.connect(process.env.MONGO_URI);
if (mongoose.connection.name !== DB || !DB.startsWith('vortex_test_')) throw new Error(`refusing: ${mongoose.connection.name}`);
await mongoose.connection.dropDatabase();
const models = await import(srv('models/index.js'));
await Promise.all(Object.values(models).filter((m) => m?.init).map((m) => m.init()));
const { seedCatalog } = await import(srv('seed/seed.js'));
await seedCatalog();
console.log(JSON.stringify({ db: DB, products: await models.Product.countDocuments({}) }));
await mongoose.disconnect();
