// Builds the disposable browser-test database vortex_test_browser. Never touches "vortex" or "vortex_playground".
// Seeds the normal demo catalogue, then adds ONE clearly-labelled test product with several images so the gallery can be exercised:
// two uploaded images, one upload whose file is deliberately missing (a failed image URL).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';

const ROOT = 'F:/vortex';
const DB = 'vortex_test_browser';
process.env.MONGO_URI = `mongodb://127.0.0.1:27017/${DB}`;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.SMTP_HOST = ''; process.env.SMTP_USER = ''; process.env.SMTP_PASS = '';

const srv = (p) => pathToFileURL(path.join(ROOT, 'server/src', p)).href;
const mongoose = (await import(pathToFileURL(path.join(ROOT, 'server/node_modules/mongoose/index.js')).href)).default;
await mongoose.connect(process.env.MONGO_URI);
if (mongoose.connection.name !== DB) throw new Error(`refusing: connected to ${mongoose.connection.name}`);
await mongoose.connection.dropDatabase();
const models = await import(srv('models/index.js'));
await Promise.all(Object.values(models).filter((m) => m?.init).map((m) => m.init()));
const { seedCatalog } = await import(srv('seed/seed.js'));
await seedCatalog();

// Two uploaded images: copies of existing approved webp files under random 32-hex names (test data only, listed in the report).
const uploadsDir = path.join(ROOT, 'server/uploads');
fs.mkdirSync(uploadsDir, { recursive: true });
const hex = () => crypto.randomBytes(16).toString('hex');
const up1 = `${hex()}.webp`; const up2 = `${hex()}.webp`;
fs.copyFileSync(path.join(ROOT, 'client/public/images/products/demo/apex-performance-tee.webp'), path.join(uploadsDir, up1));
fs.copyFileSync(path.join(ROOT, 'client/public/images/products/demo/drift-oversized-tee.webp'), path.join(uploadsDir, up2));
const missing = `${hex()}.webp`; // NOT written to disk: a failed image URL

const cat = (await models.Category.findOne({ slug: 'tops' })) ?? (await models.Category.findOne({ isActive: true }));
const sizes = ['S', 'M'];
const colors = [{ name: 'Black', hex: '#000000' }];
await models.Product.create({
  name: 'Verification Gallery Tee', slug: 'verification-gallery-tee', description: 'Disposable test product for the gallery check.',
  price: 300, images: [`/uploads/${up1}`, `/uploads/${up2}`, `/uploads/${missing}`],
  category: cat._id, gender: 'unisex', sizes, colors,
  variants: sizes.map((s) => ({ size: s, color: 'Black', stock: 5 })), isActive: true, isFeatured: false,
});
console.log(JSON.stringify({ db: DB, testProductSlug: 'verification-gallery-tee', uploads: [up1, up2], missing, products: await models.Product.countDocuments({}) }));
await mongoose.disconnect();
