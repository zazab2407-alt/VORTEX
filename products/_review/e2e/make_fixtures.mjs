// Builds the API fixtures for the browser test from the REAL catalogue module (server/src/seed/catalog.js).
// It does not touch any database: the product list, images and prices come from code, and the browser test serves them
// through route interception. Images are NOT mocked: the browser loads the real files from client/public through Vite.
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';

const catalog = await import(pathToFileURL('F:/vortex/server/src/seed/catalog.js').href);
const { PRODUCTS, CATEGORIES, slugOf, productImages } = catalog;

const idFor = (i) => (i + 1).toString(16).padStart(24, '0');
const CAT_ID = {};
const categories = CATEGORIES.map((c, i) => { const id = idFor(500 + i); CAT_ID[c.name] = id; return { id, name: c.name, slug: slugOf(c.name), description: c.description ?? '', image: c.image ?? '', isActive: true, productCount: 0 }; });

const products = PRODUCTS.map((p, i) => {
  const slug = slugOf(p.name);
  const sizes = p.sizes ?? ['S', 'M', 'L'];
  const colors = (p.colors ?? [{ name: 'Black', hex: '#111111' }]).map((c) => (typeof c === 'string' ? { name: c, hex: '#111111' } : c));
  const stock = {};
  for (const s of sizes) for (const c of colors) stock[`${s}|${c.name}`] = 8;
  return {
    id: idFor(i), slug, name: p.name, description: p.description ?? 'Description', sizeGuide: '', price: p.price, salePrice: p.salePrice ?? null,
    images: productImages(p), category: p.category, categorySlug: slugOf(p.category), categoryId: CAT_ID[p.category] ?? idFor(999),
    gender: p.gender ?? 'unisex', sizes, colors, stock, rating: 4.5, reviewCount: 3, sold: 10, totalStock: sizes.length * colors.length * 8,
    isFeatured: i < 4, isActive: true, isNew: i % 3 === 0, isBestSeller: i % 5 === 0, createdAt: new Date(2026, 0, 1 + i).toISOString(), reviews: [],
  };
});

const user = { id: idFor(9000), name: 'Visual Check Admin', email: 'visual-check@example.test', role: 'admin', phone: '', address: '', city: '', createdAt: new Date().toISOString() };
const config = {
  currency: 'USD', currencySymbol: '$', locale: 'en-US', storeName: 'VORTEX', shipping: { flatRate: 5, freeThreshold: 100 },
  contact: { formEnabled: true, email: 'hello@example.test', phone: null, address: null }, returns: { windowDays: 14 }, promoCode: null,
};
writeFileSync('F:/vortex/products/_review/e2e/fixtures.json', JSON.stringify({ products, categories, user, config }, null, 1));
console.log('products', products.length, 'categories', categories.length);
console.log('lagoon images', products.find((p) => p.slug === 'lagoon-two-piece-set')?.images);
