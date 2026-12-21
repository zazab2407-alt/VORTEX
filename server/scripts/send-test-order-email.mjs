// Sends ONE sample order-confirmation e-mail through this store's real SMTP settings (server/.env), so you can see in your own inbox
// whether the product pictures appear. It exists because automated tests can prove the message is built correctly but cannot show how Gmail
// displays it; only a real send can.
//
//   node scripts/send-test-order-email.mjs --to you@your-address.com
//
// - Nothing is sent without --to, and only to that one address. Use an address of your own.
// - It sends the sample through exactly the code a real order uses (pictures embedded in the message), marked "[TEST]" in the subject.
// - The order is made up (no database, no customer, no stock change). It prints the outcome and never prints SMTP credentials.
import { config } from '../src/config/env.js';
import { isPlainEmail } from '../src/config/settings.js';
import { createSmtpTransport, buildConfirmationEmailWithImages } from '../src/services/mailer.js';
import { PRODUCTS, slugOf } from '../src/seed/catalog.js';

const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const to = arg('--to');
if (!to || !isPlainEmail(to)) { console.error('Usage: node scripts/send-test-order-email.mjs --to <your own e-mail address>'); process.exit(2); }
if (!config.smtp.enabled) { console.error('SMTP is not configured in server/.env (SMTP_HOST, SMTP_USER, SMTP_PASS), so nothing can be sent.'); process.exit(2); }

const price = (n) => Math.round(n * 100) / 100;
const items = PRODUCTS.filter((p) => p.price > 0).slice(0, 4).map((p, n) => {
  const quantity = n === 1 ? 2 : 1;
  return { name: p.name, slug: slugOf(p.name), image: null, size: p.sizes?.[0] ?? 'M', color: p.colors?.[0]?.name ?? p.colors?.[0] ?? 'Black', quantity, unitPrice: price(p.price), lineTotal: price(p.price * quantity) };
});
const subtotal = price(items.reduce((s, i) => s + i.lineTotal, 0));
const order = {
  orderNumber: `TEST-${Date.now().toString(36).toUpperCase()}`, createdAt: new Date(), status: 'confirmed', paymentMethod: 'cod',
  customer: { fullName: 'Test Customer', email: to, phone: config.contact?.phone || '0100 000 0000' }, shippingAddress: { address: '1 Sample Street', city: 'Sample City' },
  items, subtotal, discount: 0, shippingCost: 0, total: subtotal, user: null,
};

const mail = await buildConfirmationEmailWithImages(order);
const embedded = mail.attachments?.length ?? 0;
console.log(`Sending a TEST order e-mail to ${to} with ${items.length} products, ${embedded} picture(s) embedded in the message...`);
try {
  const info = await createSmtpTransport(config.smtp).sendMail({ from: config.smtp.from, to, ...mail, subject: `[TEST] ${mail.subject}` });
  console.log(`The mail server accepted it (accepted: ${info.accepted?.length ?? 0}, rejected: ${info.rejected?.length ?? 0}). Check your inbox, and the spam folder.`);
  console.log('Look at: do the product pictures show next to each line, on the phone app and on the web?');
} catch (e) {
  console.error(`The mail server refused it (${e?.code || e?.responseCode || 'error'}). The settings in server/.env need fixing; nothing was sent.`);
  process.exit(1);
}
