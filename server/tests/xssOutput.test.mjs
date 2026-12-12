import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

const { buildConfirmationEmail, buildContactEmail, buildPasswordResetEmail } = await import('../src/services/mailer.js');
const { cleanInput } = await import('../src/middleware/sanitize.js');

const PAYLOADS = [
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  "'><svg/onload=alert(1)>",
  '<iframe src="javascript:alert(1)"></iframe>',
  '<a href="javascript:alert(1)">click</a>',
  '</p><style>body{display:none}</style>',
  '<body onload=alert(1)>',
];
// Live-tag census. The email templates have tags of their own (<a>, <img>, <style>, <body>), so "no <a> anywhere" can no longer be asserted.
// What matters is that USER DATA adds none: an email built from a payload must contain exactly the same live tags as one built from harmless text.
const LIVE_TAGS = ['script', 'img', 'svg', 'iframe', 'a', 'style', 'body'];
const liveTags = (html) => Object.fromEntries(LIVE_TAGS.map((tag) => [tag, (html.match(new RegExp(`<\\s*${tag}\\b`, 'gi')) ?? []).length]));
const hrefCount = (html) => (html.match(/href="/g) ?? []).length;

const order = (over = {}) => ({
  orderNumber: 'VX-1', customer: { fullName: 'Guest', email: 'g@example.com', phone: '+20 100 000 0000' },
  shippingAddress: { address: '12 Nile Corniche', city: 'Cairo' },
  items: [{ name: 'Runner', size: 'M', color: 'Red', quantity: 1, lineTotal: 20 }],
  subtotal: 20, discount: 0, shippingCost: 5, total: 25, couponCode: null, ...over,
});

describe('Stored XSS / HTML injection through outgoing email (the only place the server builds HTML)', () => {
  for (const payload of PAYLOADS) {
    test(`order confirmation escapes every user-controlled field: ${payload.slice(0, 28)}`, () => {
      const { html, text } = buildConfirmationEmail(order({
        customer: { fullName: payload, email: 'g@example.com', phone: '1' },
        shippingAddress: { address: payload, city: payload },
        items: [{ name: payload, size: payload, color: payload, quantity: 1, lineTotal: 20 }],
        couponCode: payload, discount: 2,
      }));
      assert.deepEqual(liveTags(html), liveTags(buildConfirmationEmail(order()).html), 'the payload added no live tag: same tags as an ordinary order');
      assert.equal(hrefCount(html), hrefCount(buildConfirmationEmail(order()).html), 'and no extra link');
      // The templates put user data only between tags, never inside an attribute, so an encoded < is what makes it inert.
      assert.ok(html.includes('&lt;'), 'angle brackets were encoded');
      assert.ok(!html.includes(payload), 'the raw payload never appears in the HTML part');
      assert.ok(text.includes(payload), 'the plain-text part is not HTML and keeps the text as typed');
      assert.ok(!text.includes('&lt;') && !text.includes('&amp;'), 'the plain-text part must not be HTML-encoded');
    });

    test(`password reset email escapes the name and the link: ${payload.slice(0, 28)}`, () => {
      const { html, text } = buildPasswordResetEmail({ name: payload, link: `https://shop.example/reset#${payload}`, minutes: 30 });
      const baseline = buildPasswordResetEmail({ name: 'Guest', link: 'https://shop.example/reset#abc', minutes: 30 }).html;
      const button = /<a href="([^"]*)" style="[^"]*">CHOOSE A NEW PASSWORD<\/a>/.exec(html);
      assert.ok(button, 'the button is still one intact <a href="..."> (a quote in the link did not break out)');
      assert.ok(!/[<>"]/.test(button[1]), 'the href holds an escaped URL');
      assert.deepEqual(liveTags(html), liveTags(baseline), 'the payload added no live tag');
      assert.equal(hrefCount(html), hrefCount(baseline), 'and no extra link or attribute');
      assert.ok(html.includes('&lt;') || html.includes('&quot;'), 'markup characters were encoded');
      assert.ok(!html.includes(payload), 'the raw payload never appears in the HTML part');
      assert.ok(text.includes(payload), 'the plain-text part keeps the text as typed');
    });

    test(`contact form email escapes name, topic and message: ${payload.slice(0, 28)}`, () => {
      const { html } = buildContactEmail({ name: payload, email: 'a@example.com', topic: payload, message: `hello ${payload} world` });
      assert.deepEqual(liveTags(html), liveTags(buildContactEmail({ name: 'Bob', email: 'a@example.com', topic: 'Help', message: 'hello world' }).html), 'the payload added no live tag');
      assert.ok(html.includes('&lt;'));
    });
  }

  test('a name containing line breaks cannot inject extra email headers into the subject', () => {
    const { subject } = buildContactEmail({ name: 'Bob\r\nBcc: attacker@evil.example', email: 'a@example.com', topic: 'order\nX-Evil: 1', message: 'hello world, long enough' });
    assert.doesNotMatch(subject, /[\r\n]/);
  });

  test('ordinary text with apostrophes and ampersands still reads correctly (escaped, not mangled)', () => {
    const { html } = buildConfirmationEmail(order({ customer: { fullName: "Sara O'Neil & Sons", email: 'g@example.com', phone: '1' } }));
    assert.ok(html.includes('Sara O&#39;Neil &amp; Sons'));
  });
});

describe('Database operator injection is stripped before it reaches a query', () => {
  test('keys starting with $ or containing a dot are removed, values are untouched', () => {
    const out = cleanInput({ email: { $ne: '' }, q: 'shoes', nested: { 'a.b': 1, ok: '<b>text</b>' }, list: [{ $gt: 1, keep: 2 }] });
    assert.deepEqual(out, { email: {}, q: 'shoes', nested: { ok: '<b>text</b>' }, list: [{ keep: 2 }] });
  });
});
