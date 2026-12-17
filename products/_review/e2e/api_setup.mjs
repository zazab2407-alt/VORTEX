// Drives the REAL API (throwaway database only, port 5055): admin login, real image upload, category, product with that image.
import { readFileSync, writeFileSync } from 'node:fs';
const API = 'http://localhost:5055/api';
const LOG = {};
const jsonOf = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return { raw: t.slice(0, 300) }; } };

// 1. login as the throwaway admin
let r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'vortex-web' }, body: JSON.stringify({ email: 'visual-check@example.test', password: 'VisualCheck-2026-ok' }) });
const loginBody = await jsonOf(r);
const cookie = (r.headers.getSetCookie?.() ?? [r.headers.get('set-cookie')]).filter(Boolean).map((c) => c.split(';')[0]).join('; ');
LOG.login = { status: r.status, ok: loginBody.success, role: loginBody.data?.user?.role, hasCookie: !!cookie };
const H = { Cookie: cookie, 'X-Requested-With': 'vortex-web' };

// 2. real uploads through the admin endpoint (multipart, field "image")
async function upload(path, name) {
  const form = new FormData();
  form.append('image', new Blob([readFileSync(path)], { type: 'image/webp' }), name);
  const res = await fetch(`${API}/admin/uploads`, { method: 'POST', headers: H, body: form });
  return { status: res.status, body: await jsonOf(res) };
}
LOG.uploadPortrait = await upload('F:/vortex/client/public/images/products/demo/titan-compression-tank.webp', 'titan.webp');
LOG.uploadLandscape = await upload('F:/vortex/client/public/images/products/fallback/cadence-crop-tee.webp', 'cadence.webp');
LOG.uploadInvalid = await upload('F:/vortex/products/_review/e2e/fixtures.json', 'not-an-image.webp');

// 3. category
r = await fetch(`${API}/categories`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Visual Check Tops', description: 'Throwaway test category', isActive: true }) });
LOG.category = { status: r.status, body: await jsonOf(r) };
const categoryId = LOG.category.body?.data?.id ?? LOG.category.body?.data?._id;

// 4. product using the uploaded (portrait) image
const product = {
  name: 'Visual Upload Tee', description: 'Throwaway product for the upload-to-storefront check.', sizeGuide: '', price: 49, salePrice: null,
  images: [LOG.uploadPortrait.body?.data?.url].filter(Boolean), category: categoryId, gender: 'unisex',
  sizes: ['S', 'M'], colors: [{ name: 'Black', hex: '#111111' }], variants: [{ size: 'S', color: 'Black', stock: 9 }, { size: 'M', color: 'Black', stock: 9 }],
  isFeatured: false, isActive: true,
};
r = await fetch(`${API}/products`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(product) });
LOG.product = { status: r.status, body: await jsonOf(r) };
writeFileSync('F:/vortex/products/_review/e2e/api_setup.json', JSON.stringify(LOG, null, 1));
console.log(JSON.stringify({ login: LOG.login, uploadPortrait: LOG.uploadPortrait.status, uploadLandscape: LOG.uploadLandscape.status, uploadInvalid: LOG.uploadInvalid.status, category: LOG.category.status, product: LOG.product.status }));
