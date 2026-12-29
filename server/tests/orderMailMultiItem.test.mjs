// Order confirmation e-mail, end to end through the real checkout API: one order with three products must produce ONE
// e-mail that lists all three and embeds all three of their pictures. Captured by an in-memory sink (no real mail is sent).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi, testUri } from './helpers.mjs';

let t; let mailer; let sent = [];
const dbDescribe = process.env.MONGO_TEST_URI ? describe : describe.skip;
const FLUX = ['flux-high-waist-leggings', 'M', 'Black'];
const APEX = ['apex-performance-tee', 'M', 'Black'];
const DRIFT = ['drift-oversized-tee', 'M', 'White'];

before(async () => {
  if (!process.env.MONGO_TEST_URI) return;
  t = await setupApi('ordermail');
  mailer = await import('../src/services/mailer.js');
  mailer.setTransportForTests({ sendMail: async (m) => { sent.push(m); return { accepted: [m.to], response: '250 queued (test sink)' }; } });
});
after(async () => { mailer?.setTransportForTests(null); if (t) await t.close(); });

dbDescribe('order confirmation with several products', () => {
  test('one order with three products sends exactly ONE e-mail that lists and shows all three', async () => {
    sent = [];
    const r = await t.call('POST', '/orders', { body: t.orderBody([
      await t.line(...FLUX), await t.line(...APEX), await t.line(...DRIFT),
    ]) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const { settleNotifications } = await import('../src/services/orderService.js');
    await settleNotifications();
    assert.equal(sent.length, 1, `expected one e-mail for one order, got ${sent.length}`);
    const m = sent[0];
    for (const name of ['Flux', 'Apex', 'Drift']) assert.ok(m.text.includes(name), `text lists ${name}`);
    for (const name of ['Flux', 'Apex', 'Drift']) assert.ok(m.html.includes(name), `html shows ${name}`);
    assert.ok(m.subject.includes('VTX-'), 'the subject names the order');
    assert.ok(m.attachments.length >= 1, 'pictures are attached inline');
    const cids = (m.html.match(/cid:([^"'\s>]+)/g) || []).map((c) => c.slice(4));
    assert.equal(new Set(cids).size, cids.length, 'no duplicate picture references');
    for (const cid of cids) assert.ok(m.attachments.some((a) => a.cid === cid), `every cid:${cid} has a matching attachment`);
  });
});
