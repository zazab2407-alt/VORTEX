// Renders real order-confirmation e-mails for review. Writes HTML + plain text into handoff/email-preview (read-only inputs).
// Uses fictional customers and a fictional order only. Never sends anything.
process.env.VORTEX_SKIP_DOTENV = '1';
process.env.NODE_ENV = 'development';
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/vortex_test_preview';
process.env.JWT_SECRET = 'preview-only-secret-preview-only-secret-123';
process.env.CLIENT_URL = 'https://shop.vortexwear.com';
process.env.PUBLIC_API_URL = 'https://api.vortexwear.com';
process.env.STORE_EMAIL = 'help@vortexwear.com';
process.env.STORE_PHONE = '+20 100 000 0000';
process.env.STORE_ADDRESS = 'Cairo, Egypt';

const fs = await import('node:fs');
const path = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { buildConfirmationEmail } = await import('../src/services/mailer.js');
const { renderOrderConfirmation } = await import('../src/services/emailTemplates.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '../../handoff/email-preview');
fs.mkdirSync(outDir, { recursive: true });

const UPLOAD = '/uploads/0123456789abcdef0123456789abcdef.webp';
const order = {
  orderNumber: 'VX-PREVIEW-001',
  createdAt: new Date('2026-12-10T10:00:00Z'),
  status: 'confirmed',
  paymentMethod: 'cod',
  customer: { fullName: 'Layla <img src=x onerror=alert(1)>', email: 'layla@example.org', phone: '+20 111 222 3333' },
  shippingAddress: { address: '12 "Nile" St & Flat 4', city: 'Cairo' },
  items: [
    { slug: 'titan-compression-tank', name: 'Titan Compression Tank', size: 'M', color: 'Black', quantity: 2, unitPrice: 25, lineTotal: 50, image: '/images/products/demo/titan-compression-tank.webp' },
    { slug: 'uploaded-custom-tee', name: 'Custom Tee <script>x</script>', size: 'L', color: 'Orange', quantity: 1, unitPrice: 30, lineTotal: 30, image: UPLOAD },
    { slug: 'unreviewed-new-hoodie', name: 'New Hoodie', size: 'S', color: 'Grey', quantity: 3, unitPrice: 40, lineTotal: 120, image: undefined },
    { slug: undefined, name: 'Legacy Item (product deleted)', size: 'One size', color: 'Navy', quantity: 1, unitPrice: 15, lineTotal: 15, image: undefined },
  ],
  subtotal: 215, discount: 15, couponCode: 'SUMMER', shippingCost: 0, total: 200,
};
const base = 'https://shop.vortexwear.com';
const apiBase = 'https://api.vortexwear.com';

const html = renderOrderConfirmation(order, { base, apiBase });
const built = buildConfirmationEmail(order);
fs.writeFileSync(path.join(outDir, 'order-multi-product.html'), html, 'utf8');
fs.writeFileSync(path.join(outDir, 'order-multi-product.txt'), built.text, 'utf8');

const imgs = [...html.matchAll(/<img [^>]*src="([^"]+)"/g)].map((m) => m[1]);
const report = {
  htmlBytes: Buffer.byteLength(html),
  imageCount: imgs.length,
  images: imgs,
  allImagesHttps: imgs.every((u) => u.startsWith('https://')),
  brandColourPresent: html.includes('#FF5A1F'),
  injectedTagPresent: /<img src=x|<script>x<\/script>/.test(html),
  escapedNamePresent: html.includes('&lt;img src=x onerror=alert(1)&gt;'),
  plainTextHasEveryItem: order.items.every((i) => built.text.includes(i.name)),
  hiddenFromGmailLimit: Buffer.byteLength(html) > 102400,
};
console.log(JSON.stringify(report, null, 2));
