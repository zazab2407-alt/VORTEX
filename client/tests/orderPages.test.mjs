import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { emailNotice } from '../src/utils/emailNotice.ts';

test('only a real "sent" answer claims that the email was sent', () => {
  assert.deepEqual(emailNotice(true, 'a@b.co'), { tone: 'sent', text: 'A confirmation email was sent to a@b.co.' });
  for (const value of [false, undefined]) {
    const notice = emailNotice(value, 'a@b.co');
    assert.notEqual(notice.tone, 'sent');
    assert.doesNotMatch(notice.text, /^A confirmation email was sent/);
    assert.match(notice.text, /order number/i);
  }
  assert.match(emailNotice(false, 'a@b.co').text, /could not confirm/);
});

test('a missing email address is not printed as a blank or "undefined"', () => {
  for (const value of [true, false, undefined]) {
    for (const address of [undefined, '', '  ']) assert.doesNotMatch(emailNotice(value, address).text, /undefined| to \.|  /);
  }
  for (const status of ['queued', 'sent', 'failed', 'not_configured', undefined]) {
    for (const address of [undefined, '', '  ']) assert.doesNotMatch(emailNotice(false, address, status).text, /undefined| to \.|  /, String(status));
  }
});

// The server sends the email in the background, so a fresh order is answered with emailStatus 'queued' and emailSent false.
// That is "being sent", not "failed": the page must not show the warning for it, and must not claim it was sent either.
test('a queued email is neither a warning nor a claim that it was sent', () => {
  const notice = emailNotice(false, 'a@b.co', 'queued');
  assert.equal(notice.tone, 'info');
  assert.match(notice.text, /We are sending a confirmation email to a@b\.co/);
  assert.match(notice.text, /spam folder/);
  assert.match(notice.text, /order number/i);
  assert.doesNotMatch(notice.text, /could not confirm|was sent/);
  assert.deepEqual(emailNotice(true, 'a@b.co', 'queued'), notice, 'the precise status wins over the older yes/no');
});

test('the precise emailStatus decides; the old yes/no is only a fallback', () => {
  assert.equal(emailNotice(false, 'a@b.co', 'sent').tone, 'sent');
  assert.match(emailNotice(false, 'a@b.co', 'sent').text, /^A confirmation email was sent to a@b\.co\./);
  for (const status of ['failed', 'not_configured']) {
    const notice = emailNotice(true, 'a@b.co', status);
    assert.equal(notice.tone, 'warning', status);
    assert.match(notice.text, /could not confirm/);
    assert.match(notice.text, /save your order number/i);
  }
  assert.deepEqual(emailNotice(true, 'a@b.co'), emailNotice(true, 'a@b.co', undefined), 'without a status the old answers are unchanged');
  assert.deepEqual(emailNotice(false, 'a@b.co'), emailNotice(false, 'a@b.co', undefined));
});

const Stub = () => null;
const order = { orderNumber: 'VX-1001', customer: { fullName: 'Sam Taylor', email: 'sam@example.com' } };

function renderConfirmation({ state, stored = null }) {
  const Page = loadTsx('pages/OrderConfirmation.tsx', {
    'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children), useLocation: () => ({ state }), useParams: () => ({ orderNumber: 'VX-1001' }) },
    '../context/AuthContext': { useAuth: () => ({ user: null, loading: false }) },
    '../hooks/useAsync': { useAsync: () => ({ data: null, loading: false, error: null }) },
    '../hooks/useDocumentTitle': { useDocumentTitle: () => {} },
    '../services/shop': { lastOrder: { read: () => stored }, orderService: {} },
    '../utils/emailNotice': { emailNotice },
    '../components/OrderView': { __esModule: true, default: Stub },
    '../components/ErrorState': { __esModule: true, default: Stub },
    '../components/RouteGuards': { PageSpinner: Stub },
  }).default;
  return renderToStaticMarkup(h(Page));
}

test('confirmation page: email sent', () => {
  const html = renderConfirmation({ state: { order, emailSent: true } });
  assert.match(html, /A confirmation email was sent to sam@example.com\./);
  assert.match(html, /Thank you, Sam!/);
});

test('confirmation page: email not sent keeps the success message and asks to save the number', () => {
  const html = renderConfirmation({ state: { order, emailSent: false } });
  assert.match(html, /Order placed/);
  assert.match(html, /VX-1001/);
  assert.match(html, /could not confirm that a confirmation email was sent/);
  assert.match(html, /save your order number/i);
  assert.doesNotMatch(html, /A confirmation email was sent to/);
});

test('confirmation page: a queued email shows the calm "we are sending it" note and NOT the warning', () => {
  const html = renderConfirmation({ state: { order, emailSent: false, emailStatus: 'queued' } });
  assert.match(html, /Order placed/);
  assert.match(html, /We are sending a confirmation email to sam@example\.com/);
  assert.doesNotMatch(html, /could not confirm|A confirmation email was sent to/);
});

test('confirmation page: a queued status kept in the browser (after a reload) is shown the same way', () => {
  const html = renderConfirmation({ state: null, stored: { order, emailSent: false, emailStatus: 'queued' } });
  assert.match(html, /We are sending a confirmation email to sam@example\.com/);
  assert.doesNotMatch(html, /could not confirm/);
});

test('confirmation page: a recorded failure still warns', () => {
  const html = renderConfirmation({ state: { order, emailSent: false, emailStatus: 'failed' } });
  assert.match(html, /could not confirm that a confirmation email was sent/);
  assert.match(html, /save your order number/i);
});

test('confirmation page: restored from the browser after a reload, with missing details', () => {
  const html = renderConfirmation({ state: null, stored: { order: { orderNumber: 'VX-1001' } } });
  assert.match(html, /Thank you!/);
  assert.match(html, /keep your order number/i);
  assert.doesNotMatch(html, /undefined|A confirmation email was sent/);
});

test('checkout offers no online payment and still sends cash on delivery', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pages/Checkout.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Online payment|value="online"|type="radio"/);
  assert.match(source, /Cash on Delivery/);
  assert.match(source, /paymentMethod: 'cod'/);
});
