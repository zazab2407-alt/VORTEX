// The HTML of every email: structure, brand, dynamic data, images and their fallbacks, links, mail-client compatibility rules.
// No database. Images are never fetched: these tests only check the markup.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';

const T = await import('../src/services/emailTemplates.js');
const M = await import('../src/services/mailer.js');
const { config } = await import('../src/config/env.js');

const SITE = 'http://localhost:5173';
const PUBLIC = 'https://vortex-store.com';
const order = (over = {}) => ({
  orderNumber: 'VTX-261205-ABCD2345', createdAt: '2026-12-05T10:00:00Z', status: 'pending', paymentMethod: 'cod',
  customer: { fullName: 'Sara Ali', email: 'sara@example.com', phone: '+20 100 000 0000' },
  shippingAddress: { address: '12 Nile Corniche', city: 'Cairo' },
  items: [
    { name: 'Apex Performance Tee', size: 'M', color: 'Black', quantity: 2, unitPrice: 34, lineTotal: 68, image: '/images/products/demo/apex-performance-tee.webp' },
    { name: 'Calm Oversized Crewneck', size: 'L', color: 'Stone', quantity: 1, unitPrice: 59, lineTotal: 59, image: '/images/products/demo/calm-oversized-crewneck.webp' },
  ],
  subtotal: 127, discount: 12.7, couponCode: 'VORTEX10', shippingCost: 0, total: 114.3, ...over,
});
const plain = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&zwnj;/g, ' ').replace(/&middot;/g, '·').replace(/&copy;/g, '©').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

// A small well-formedness check: every opened tag is closed, in order. Catches a broken template before a mail client has to guess.
const VOID = new Set(['meta', 'br', 'img', 'hr', 'link', 'input']);
function assertBalanced(html, label) {
  const stack = [];
  const body = html.replace(/<!DOCTYPE[^>]*>/i, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/gi, '<style></style>');
  for (const m of body.matchAll(/<(\/)?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/)?>/g)) {
    const tag = m[2].toLowerCase();
    if (m[1]) { const open = stack.pop(); assert.equal(open, tag, `${label}: </${tag}> closes <${open}>`); } else if (!VOID.has(tag) && !m[3]) stack.push(tag);
  }
  assert.deepEqual(stack, [], `${label}: tags left open`);
}

/** Rules every mail client (Gmail, Outlook, Apple Mail) needs, whatever the message is. */
function assertMailSafe(html, label, attachments = []) {
  assertBalanced(html, label);
  assert.ok(html.startsWith('<!DOCTYPE html>'), `${label}: doctype`);
  assert.match(html, /<meta name="viewport" content="width=device-width,initial-scale=1">/, `${label}: viewport`);
  assert.match(html, /<meta charset="utf-8">/, `${label}: charset`);
  assert.doesNotMatch(html, /display\s*:\s*(flex|grid)|position\s*:\s*(absolute|fixed)|<script|javascript:|@import|<link\b|@font-face|var\(--|background-image|<form|<iframe|<svg|expression\(/i, `${label}: constructs mail clients strip or block`);
  for (const t of html.matchAll(/<table\b[^>]*>/g)) assert.match(t[0], /role="presentation"/, `${label}: layout tables are marked presentation`);
  for (const i of html.matchAll(/<img\b[^>]*>/g)) { assert.match(i[0], /\salt="[^"]+"/, `${label}: every image has alt text`); assert.match(i[0], /\swidth="\d+"/, `${label}: every image has a width`); const src = /\ssrc="([^"]*)"/.exec(i[0])?.[1] ?? ''; if (src.startsWith('cid:')) assert.ok(attachments.some((a) => a.cid === src.slice(4) && a.contentDisposition === 'inline' && a.contentType === 'image/jpeg'), `${label}: an embedded image (${src}) has a matching inline JPEG attachment`); else assert.match(i[0], /\ssrc="https:\/\//, `${label}: every image is an https URL, or an embedded picture that travels with the message`); }
  assert.match(html, /@media only screen and \(max-width:620px\)/, `${label}: phone layout`);
  assert.match(html, /max-width:600px/, `${label}: fluid column`);
  assert.ok(Buffer.byteLength(html) < 100_000, `${label}: stays under Gmail's 102 KB clipping limit (${Buffer.byteLength(html)} bytes)`);
  assert.doesNotMatch(html, /token/i, `${label}: nothing in the markup mentions a token`);
}

describe('where images may come from (never invented, never local)', () => {
  test('publicOrigin accepts only https on a real public host', () => {
    assert.equal(T.publicOrigin('https://vortex-store.com/shop?x=1'), 'https://vortex-store.com');
    assert.equal(T.publicOrigin('https://www.shop.co.uk'), 'https://www.shop.co.uk');
    for (const bad of ['http://vortex-store.com', 'https://localhost:5173', 'https://127.0.0.1', 'https://10.0.0.5', 'https://192.168.1.10', 'https://[::1]', 'https://shop.local', 'https://shop.test', 'https://shop.example', 'https://intranet', 'https://u:p@vortex-store.com', 'ftp://vortex-store.com', 'javascript:alert(1)', '', 'not a url', undefined, null]) {
      assert.equal(T.publicOrigin(bad), null, String(bad));
    }
  });
  test('publicAssetBase picks the first usable site address, and is null for local development', () => {
    assert.equal(T.publicAssetBase(['http://localhost:5173', 'https://vortex-store.com']), PUBLIC);
    assert.equal(T.publicAssetBase(['http://localhost:5173']), null);
    assert.equal(T.publicAssetBase([]), null);
    assert.equal(T.publicAssetBase(), null, 'this test environment has CLIENT_URL=localhost');
  });
  test('assetUrl joins a site path to the public base and refuses anything that could be unsafe', () => {
    assert.equal(T.assetUrl(PUBLIC, '/images/a.webp'), `${PUBLIC}/images/a.webp`);
    assert.equal(T.assetUrl(PUBLIC, '/images/my photo.jpg'), `${PUBLIC}/images/my%20photo.jpg`);
    assert.equal(T.assetUrl(null, '/images/a.webp'), null, 'no public base: no image');
    assert.equal(T.assetUrl(null, 'https://cdn.shop.com/p/1.jpg'), 'https://cdn.shop.com/p/1.jpg', 'an absolute public https URL needs no base');
    for (const bad of ['http://cdn.shop.com/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '//evil.test/a.png', '/../etc/passwd', '/images/../../x', 'https://localhost/a.jpg', 'https://192.168.1.2/a.jpg', 'https://u:p@cdn.shop.com/a.jpg', '/images/a.jpg"onerror="x', "/images/a.jpg'><script>", '/images/<x>.jpg', 'images/relative.jpg', '', '   ', null, undefined, 42]) {
      assert.equal(T.assetUrl(PUBLIC, bad), null, String(bad));
    }
  });
  test('orderLink: the account page for a signed-in customer, the tracking page for a guest, never an invented route', () => {
    assert.equal(T.orderLink({ orderNumber: 'VTX-1', user: 'u1' }, SITE), `${SITE}/orders/VTX-1`);
    assert.equal(T.orderLink({ orderNumber: 'VTX-1', userId: 'u1' }, SITE), `${SITE}/orders/VTX-1`);
    assert.equal(T.orderLink({ orderNumber: 'VTX-1' }, SITE), `${SITE}/track-order?order=VTX-1`);
    assert.equal(T.orderLink({ orderNumber: 'A B&c=d/../x' }, SITE), `${SITE}/track-order?order=A%20B%26c%3Dd%2F..%2Fx`, 'encoded, so it cannot add parameters or change the path');
  });
});

describe('order confirmation', () => {
  const html = (o = order(), opts = {}) => M.buildConfirmationEmail(o, opts).html;

  test('has every section the design calls for, with the customer\'s real data', () => {
    const h = html(order(), { base: PUBLIC });
    assertMailSafe(h, 'confirmation');
    const t = plain(h);
    for (const needle of [
      'VORTEX', 'ORDER PLACED', 'THANK YOU FOR YOUR ORDER', 'Hi Sara Ali', 'ORDER NUMBER VTX-261205-ABCD2345', 'Placed on 5 December 2026',
      'Your items', 'Apex Performance Tee', 'Black · Size M', 'Qty 2', '$68.00', '$34.00 each', 'Calm Oversized Crewneck', 'Stone · Size L', 'Qty 1', '$59.00',
      'Order summary', 'Subtotal $127.00', 'Discount (VORTEX10) -$12.70', 'Shipping Free', 'Total $114.30',
      'Payment & shipping', 'Cash on Delivery', 'Please pay the courier when your order arrives.', 'Order status: Pending', 'Ship to', 'Sara Ali', '12 Nile Corniche, Cairo', '+20 100 000 0000',
      'What happens next', 'We confirm your order', 'We prepare and ship it', 'You pay on delivery',
      'VIEW YOUR ORDER', 'Thank you for choosing VORTEX.', `© ${new Date().getFullYear()} VORTEX. All rights reserved.`,
    ]) assert.ok(t.includes(needle), `missing: ${needle}`);
    assert.ok(h.includes('<strong>VTX-261205-ABCD2345</strong>'), 'the order number stays in a plain <strong> (other tests and mail search rely on it)');
  });

  test('brand colours and structure: black header with the wordmark, orange accents, white card, dark footer', () => {
    const h = html();
    for (const c of ['#FF5A1F', '#F4F4F4', '#FFFFFF', '#171717', '#777777', '#111111']) assert.ok(h.includes(c), `uses ${c}`);
    assert.match(h, /<td bgcolor="#111111" align="center" style="padding:26px 24px;border-bottom:4px solid #FF5A1F"><a [^>]*>[\s\S]*?VORTE<span style="color:#FF5A1F">X<\/span>/, 'header: black, wordmark with the orange X');
    assert.match(h, /bgcolor="#FF5A1F"[^>]*><a href="[^"]*" style="[^"]*">VIEW YOUR ORDER<\/a>/, 'orange button');
    assert.match(h, /<td bgcolor="#111111" style="padding:18px 20px;[^"]*">Total<\/td><td bgcolor="#111111" align="right" style="padding:18px 20px;[^"]*color:#FF5A1F/, 'the total is on a dark bar in orange');
  });

  test('the customer\'s email address is not repeated in the message (only what is needed)', () => {
    assert.ok(!html().includes('sara@example.com'));
  });

  describe('images', () => {
    test('with a public https site: the hero and every product image are absolute https URLs with alt text and sizes', () => {
      const h = html(order(), { base: PUBLIC });
      const imgs = [...h.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
      assert.equal(imgs.length, 3, 'hero + 2 products');
      assert.match(imgs[0], new RegExp(`src="${PUBLIC}/images/email/hero\\.jpg"`));
      assert.match(imgs[0], /width="600" height="360"/);
      assert.match(imgs[1], new RegExp(`src="${PUBLIC}/images/products/demo/apex-performance-tee\\.webp"`));
      assert.match(imgs[1], /alt="Apex Performance Tee, Black"/);
      assert.match(imgs[1], /width="72" height="90"/);
      assert.match(imgs[2], /alt="Calm Oversized Crewneck, Stone"/);
    });

    test('without a public site (local development): no image at all, and a styled tile with the product initial instead', () => {
      const h = html(order(), { base: null });
      assert.ok(!/<img\b/.test(h), 'no <img> that a mail provider could not load');
      assertMailSafe(h, 'confirmation without images');
      assert.match(h, /height="90"[^>]*>A<\/td>/, 'initial of Apex...');
      assert.match(h, /height="90"[^>]*>C<\/td>/, 'initial of Calm...');
      assert.ok(plain(h).includes('Apex Performance Tee') && plain(h).includes('THANK YOU FOR YOUR ORDER'), 'the message is complete without pictures');
      assert.ok(!/images\/email\/hero|\/images\/products/.test(h), 'no local path leaks into the email');
    });

    test('the default (this environment is local) gives the no-image version; nothing is invented', () => {
      assert.ok(!/<img\b/.test(html()));
    });

    test('a product with no image, or an unusable one, gets the fallback tile; the others keep their picture', () => {
      const unsafe = ['http://cdn.shop.com/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '//evil.test/a.png', '/../etc/passwd', 'https://localhost/a.jpg', '/images/a.jpg"onerror="x', undefined, null, ''];
      const o = order({ items: [{ name: 'Good', size: 'M', color: 'Red', quantity: 1, unitPrice: 5, lineTotal: 5, image: '/images/products/x/1.webp' }, ...unsafe.map((image, n) => ({ name: `Bad ${n}`, size: 'M', color: 'Red', quantity: 1, unitPrice: 5, lineTotal: 5, image }))], subtotal: 5 * (unsafe.length + 1), total: 5 * (unsafe.length + 1) });
      const h = html(o, { base: PUBLIC });
      assertMailSafe(h, 'mixed images');
      assert.equal([...h.matchAll(/<img\b/g)].length, 2, 'hero + the one good product image');
      assert.equal([...h.matchAll(/height="90"[^>]*>B<\/td>/g)].length, unsafe.length, 'one fallback tile per unusable image');
      assert.ok(!/javascript:|data:image|evil\.test|etc\/passwd|onerror/.test(h));
    });

    test('an absolute public https image URL is used as given', () => {
      const h = html(order({ items: [{ name: 'Hosted', size: 'M', color: 'Red', quantity: 1, unitPrice: 5, lineTotal: 5, image: 'https://cdn.shop.com/p/1.jpg' }], subtotal: 5, total: 5 }), { base: null });
      assert.match(h, /<img src="https:\/\/cdn\.shop\.com\/p\/1\.jpg"/);
    });
  });

  describe('dynamic data', () => {
    test('discount only when there is one; shipping Free or priced; no status/phone/date when unknown', () => {
      const t = plain(html(order({ discount: 0, couponCode: null, shippingCost: 5, total: 132, subtotal: 127, status: undefined, createdAt: undefined, customer: { fullName: 'Sara Ali', email: 'sara@example.com' } })));
      assert.ok(!t.includes('Discount'));
      assert.ok(t.includes('Shipping $5.00') && t.includes('Total $132.00'));
      assert.ok(!t.includes('Order status') && !t.includes('Placed on') && !t.includes('+20'));
    });
    test('a discount without a coupon code, and a one-item order with quantity 1, read correctly', () => {
      const t = plain(html(order({ couponCode: null, items: [order().items[1]], subtotal: 59, discount: 5.9, total: 53.1 })));
      assert.ok(t.includes('Discount -$5.90') && !t.includes('Discount ('));
      assert.ok(!t.includes('each'), 'no per-unit price for a single unit');
    });
    test('unusual names never break the layout: empty, long, unicode, emoji, right-to-left', () => {
      for (const name of ['', 'x'.repeat(300), 'Éclair Été', '🏃 Runner', 'قميص رياضي']) {
        const h = html(order({ items: [{ name, size: 'M', color: 'Red', quantity: 1, unitPrice: 5, lineTotal: 5 }], subtotal: 5, total: 5 }));
        assertMailSafe(h, `name "${name.slice(0, 12)}"`);
      }
      assert.match(html(order({ items: [{ name: 'Éclair', size: 'M', color: 'Red', quantity: 1, unitPrice: 5, lineTotal: 5 }], subtotal: 5, total: 5 })), />É<\/td>/);
    });
    test('a very long order lists the first 30 items, says how many more, and still ends with the button and footer (Gmail clips near 102 KB)', () => {
      const mk = (n) => Array.from({ length: n }, (_, k) => ({ name: `Product number ${k}`, size: 'M', color: 'Black', quantity: 1, unitPrice: 10, lineTotal: 10, image: `/images/products/p${k}/1.webp` }));
      const big = html(order({ items: mk(80), subtotal: 800, discount: 0, total: 800 }), { base: PUBLIC });
      assertMailSafe(big, '80 items');
      assert.equal([...big.matchAll(/Qty 1/g)].length, 30, 'only 30 rows in the HTML');
      assert.ok(plain(big).includes('+ 50 more items. Open your order page to see the full list.'));
      assert.ok(plain(big).includes('Total $800.00') && plain(big).includes('VIEW YOUR ORDER') && plain(big).includes('All rights reserved'), 'the part that matters is never clipped away');
      assert.ok(Buffer.byteLength(big) < 75_000, // budget: the long-text wrapping rules on every cell cost about 6 KB at 30 rows; Gmail clips at about 102 KB
         `${Buffer.byteLength(big)} bytes`);
      const text = M.buildConfirmationEmail(order({ items: mk(80), subtotal: 800, discount: 0, total: 800 })).text;
      assert.equal([...text.matchAll(/ x Product number /g)].length, 80, 'the plain-text part lists all 80');
      const exactly = html(order({ items: mk(30), subtotal: 300, discount: 0, total: 300 }), { base: PUBLIC });
      assert.ok(!plain(exactly).includes('more item'), 'exactly 30: no note');
      assert.ok(plain(html(order({ items: mk(31), subtotal: 310, discount: 0, total: 310 }))).includes('+ 1 more item. Open'), 'singular');
    });
    test('money uses the store currency formatting', () => {
      assert.ok(plain(html()).includes('$114.30'));
    });
  });

  describe('the "VIEW YOUR ORDER" button', () => {
    const cta = (h) => /<a href="([^"]*)" style="[^"]*">VIEW YOUR ORDER<\/a>/.exec(h)?.[1];
    test('guest: tracking page with the order number prefilled', () => assert.equal(cta(html()), `${SITE}/track-order?order=VTX-261205-ABCD2345`));
    test('signed-in customer: their order page', () => assert.equal(cta(html(order({ user: '64b000000000000000000001' }))), `${SITE}/orders/VTX-261205-ABCD2345`));
    test('an explicit URL wins, and a non-http one is replaced by a harmless #', () => {
      assert.equal(cta(html(order(), { orderUrl: 'https://vortex-store.com/orders/X' })), 'https://vortex-store.com/orders/X');
      assert.equal(cta(html(order(), { orderUrl: 'javascript:alert(1)' })), '#');
    });
    test('the plain-text part carries the same link', () => {
      assert.ok(M.buildConfirmationEmail(order()).text.includes(`View your order: ${SITE}/track-order?order=VTX-261205-ABCD2345`));
    });
  });

  test('every link goes to a page that exists in the storefront router (no invented routes)', () => {
    const app = fs.readFileSync(new URL('../../client/src/App.tsx', import.meta.url), 'utf8');
    const routes = new Set([...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]));
    const hrefs = [...html(order({ user: 'u1' })).matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(hrefs.length >= 6);
    for (const h of hrefs) {
      if (h.startsWith('mailto:')) continue;
      assert.ok(h.startsWith(SITE), `${h} is on the store's own site`);
      const path = h.slice(SITE.length).split('?')[0].replace(/^\//, '');
      const matches = path === '' || routes.has(path) || [...routes].some((r) => r.includes(':') && new RegExp(`^${r.replace(/:[^/]+/g, '[^/]+')}$`).test(path));
      assert.ok(matches, `${h} -> "${path}" is a route`);
    }
  });

  test('footer shows contact details only when they are configured', () => {
    const before = { ...config.contact };
    try {
      assert.ok(!html().includes('mailto:'), 'nothing configured: no contact line');
      config.contact.email = 'help@vortex-store.com'; config.contact.phone = '+20 2 1234 5678';
      const t = html();
      assert.match(t, /<a href="mailto:help@vortex-store\.com"/);
      assert.ok(plain(t).includes('+20 2 1234 5678'));
    } finally { Object.assign(config.contact, before); }
  });

  test('the phone layout stacks the two info columns and the plain layout still works when the style block is stripped', () => {
    const h = html();
    assert.equal([...h.matchAll(/class="stack"/g)].length, 2);
    assert.match(h, /\.stack\{display:block!important;width:100%!important/);
    const stripped = h.replace(/<style>[\s\S]*?<\/style>/, '');
    assertBalanced(stripped, 'without the style block');
    assert.ok(plain(stripped).includes('VIEW YOUR ORDER') && plain(stripped).includes('Total $114.30'));
  });
});

describe('the other emails share the identity and keep their behaviour', () => {
  const emails = {
    'password reset code': M.buildPasswordResetOtpEmail({ name: 'Sara Ali', code: '720931', minutes: 10 }),
    'registration code': M.buildRegistrationOtpEmail({ name: 'Sara Ali', code: '048213', minutes: 10 }),
    'account notice': M.buildAccountExistsEmail({ name: 'Sara Ali', loginUrl: 'https://vortex-store.com/login', resetUrl: 'https://vortex-store.com/forgot-password' }),
    'contact form': M.buildContactEmail({ name: 'Sara Ali', email: 'sara@example.com', topic: 'Order help', message: 'Hello,\nwhere is my order?' }),
  };

  for (const [label, mail] of Object.entries(emails)) {
    test(`${label}: well-formed, mail-safe, branded`, () => {
      assertMailSafe(mail.html, label);
      for (const c of ['#111111', '#FF5A1F', '#F4F4F4', '#FFFFFF']) assert.ok(mail.html.includes(c), c);
      const t = plain(mail.html);
      assert.ok(t.includes('VORTEX') && t.includes(`© ${new Date().getFullYear()} VORTEX. All rights reserved.`) && t.includes('Thank you for choosing VORTEX.'), 'wordmark and footer');
      assert.ok(mail.text.length > 40 && mail.subject.length > 5);
      assert.ok(!/[\r\n]/.test(mail.subject));
    });
  }

  test('password reset code: shows the code, carries no link, and keeps the code out of the subject line', () => {
    const { html: h, text, subject } = emails['password reset code'];
    assert.ok(plain(h).includes('RESET YOUR PASSWORD') && plain(h).includes('Your code: 720931'));
    assert.ok(plain(h).includes('expires in 10 minutes') && plain(h).includes('your password stays the same'));
    assert.equal(subject, 'Your VORTEX password reset code');
    assert.ok(!subject.includes('720931'), 'the code is not in the subject line');
    assert.doesNotMatch(h + text, /reset-password|#token=|CHOOSE A NEW PASSWORD/, 'the link flow is gone');
    assert.ok(text.includes('720931') && text.includes('expires in 10 minutes'), 'the plain-text fallback carries the code');
    assert.doesNotMatch(text, /https?:\/\//, 'the plain-text version has no link at all');
  });
  test('registration code: the 6 digits, the 10 minute expiry, the do-not-share warning, and NO link', () => {
    const { html: h, text, subject } = emails['registration code'];
    for (const d of '048213') assert.ok(h.includes(`>${d}</td>`), `digit ${d} has its own cell`);
    assert.ok(plain(h).includes('VERIFY YOUR EMAIL') && plain(h).includes('Your code: 048213') && plain(h).includes('expires in 10 minutes') && /Never share this code/.test(plain(h)));
    assert.equal(subject, 'Your VORTEX verification code');
    assert.ok(!subject.includes('048213'), 'the code is not in the subject line (lock screens show it)');
    assert.ok(text.includes('048213') && text.includes('expires in 10 minutes') && /Never share this code/.test(text));
    assert.doesNotMatch(text, /https?:\/\//, 'the plain-text version has no link at all');
    assert.doesNotMatch(h, /verify-email|#token=|CONFIRM MY EMAIL/i, 'the HTML has no verification link or button');
  });
  test('account notice: no confirmation link and no secret, only log in and reset', () => {
    const { html: h, text } = emails['account notice'];
    assert.match(h, /<a href="https:\/\/vortex-store\.com\/login" style="[^"]*">LOG IN<\/a>/);
    assert.match(h, /<a href="https:\/\/vortex-store\.com\/forgot-password" style="[^"]*">Reset it here<\/a>/);
    assert.ok(plain(h).includes('YOU ALREADY HAVE AN ACCOUNT') && plain(h).includes('your account has not been changed'));
    const hrefs = [...h.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(hrefs.every((u) => !/token|#|[?]/i.test(u)), 'no secret or fragment in any link');
    assert.ok(!/token/i.test(text));
  });
  test('contact form (to the store owner): name, a mailto reply link, topic and the message with its line breaks', () => {
    const { html: h } = emails['contact form'];
    assert.match(h, /<a href="mailto:sara@example\.com"/);
    assert.ok(plain(h).includes('Name Sara Ali') && plain(h).includes('Topic Order help') && h.includes('Hello,<br>where is my order?'));
  });
  test('a contact email with an odd address is shown as text, never as a link', () => {
    const h = M.buildContactEmail({ name: 'A', email: 'a b"@x.test', topic: 'T', message: 'm' }).html;
    assert.ok(!h.includes('mailto:') && h.includes('a b&quot;@x.test'));
  });
});

describe('sending still works end to end with the new markup', () => {
  test('the message handed to the mail transport has the text and the HTML alternatives and the unchanged subject', async () => {
    const sent = []; M.setTransportForTests({ sendMail: async (m) => { sent.push(m); return { accepted: [m.to] }; } });
    try {
      assert.deepEqual(await M.sendOrderConfirmation(order()), { sent: true });
      assert.equal(sent[0].subject, 'Your VORTEX order VTX-261205-ABCD2345');
      assert.equal(sent[0].to, 'sara@example.com');
      assert.ok(sent[0].html.startsWith('<!DOCTYPE html>') && sent[0].text.includes('Total: $114.30'));
      assertMailSafe(sent[0].html, 'sent confirmation', sent[0].attachments);
      // Pictures travel inside the message: real JPEG bytes, one inline attachment per distinct picture, each used by the HTML.
      const atts = sent[0].attachments ?? [];
      assert.ok(atts.length > 0, 'the product pictures are embedded');
      for (const a of atts) { assert.deepEqual([...a.content.subarray(0, 3)], [0xff, 0xd8, 0xff], 'JPEG bytes'); assert.ok(sent[0].html.includes(`cid:${a.cid}`), 'every attachment is used'); }
      assert.equal(new Set(atts.map((a) => a.cid)).size, atts.length, 'no duplicate content ids');
    } finally { M.setTransportForTests(null); }
  });
});
