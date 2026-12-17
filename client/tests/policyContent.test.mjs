// Customer-facing policy content: no placeholders, drafting notes, invented return periods or internal configuration names.
// See handoff/LAUNCH_POLICY_BLOCKERS.md for the business decisions that are still open.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
const policies = read('data/policies.ts');
const policyPage = read('components/PolicyPage.tsx');
const contact = read('pages/Contact.tsx');

const DRAFT_MARKERS = [/\[PLACEHOLDER/i, /\bTODO\b/, /\bTBD\b/, /\bdraft\b/i, /finali[sz]ed/i, /not (yet )?published/i, /lorem ipsum/i];

describe('policy content is approved text only', () => {
  for (const [name, text] of [['data/policies.ts', policies], ['components/PolicyPage.tsx', policyPage], ['pages/Contact.tsx', contact]]) {
    test(`${name} has no placeholder, drafting note or unfinished-policy wording`, () => {
      for (const re of DRAFT_MARKERS) assert.doesNotMatch(text, re, `${name} matches ${re}`);
    });
  }
  test('the Returns page states only the periods the owner approved (2026-12-15)', () => {
    const returns = policies.slice(policies.indexOf('export const RETURNS_DOC'));
    assert.deepEqual(returns.match(/\d+(?: to \d+)? (?:working |business )?days/g), ['14 days', '30 days', '14 working days', '2 to 5 business days']);
  });
  test('no policy page shows internal configuration names to customers', () => {
    for (const text of [policies, policyPage, contact]) assert.doesNotMatch(text, /STORE_(EMAIL|PHONE|ADDRESS)|CONTACT_TO|RETURN_WINDOW_DAYS|PROMO_CODE/);
  });
  test('the cancellation rule shown matches the server (customers: pending or confirmed only)', () => {
    const server = fs.readFileSync(new URL('../../server/src/models/Order.js', import.meta.url), 'utf8');
    assert.match(server, /CUSTOMER_CANCELLABLE = \['pending', 'confirmed'\]/);
    assert.match(policies, /pending or confirmed/);
  });
});

describe('policy page layout', () => {
  test('every policy page ends with a link to the Contact page', () => {
    assert.match(policyPage, /to="\/contact"/);
    assert.match(policyPage, /Contact us/);
  });
  test('the page is a single article with one h1', () => {
    assert.equal((policyPage.match(/<h1/g) ?? []).length, 1);
    assert.match(policyPage, /<article/);
  });
});
