// How a failed API response is described to the shopper (client/src/utils/apiFailure.ts, used by services/http.ts).
// node:test only; Node runs the .ts helper directly. Wiring checks at the bottom cover http.ts and ErrorState.tsx.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { failureMessage, parseRetryAfter, SERVER_DOWN_MESSAGE, RATE_LIMITED_MESSAGE, GENERIC_MESSAGE } from '../src/utils/apiFailure.ts';

describe('HTTP 429 is never reported as "server not responding"', () => {
  test('the API\'s own 429 message is shown as sent (it already says how long to wait)', () => {
    const m = 'Too many requests. Please try again in a few minutes.';
    assert.equal(failureMessage({ status: 429, ok: false, hasJson: true, serverMessage: m }), m);
  });
  test('REGRESSION: a non-JSON 429 (proxy, host or CDN rate limit) used to say "server not responding"', () => {
    const msg = failureMessage({ status: 429, ok: false, hasJson: false });
    assert.equal(msg, RATE_LIMITED_MESSAGE);
    assert.doesNotMatch(msg, /not responding/i);
  });
  test('a non-JSON 429 with Retry-After tells the shopper how long to wait', () => {
    assert.match(failureMessage({ status: 429, ok: false, hasJson: false, retryAfterSeconds: 30 }), /try again in a minute/);
    assert.match(failureMessage({ status: 429, ok: false, hasJson: false, retryAfterSeconds: 900 }), /about 15 minutes/);
  });
  test('a 429 whose JSON has no message still gets the 429 text', () => {
    assert.equal(failureMessage({ status: 429, ok: false, hasJson: true }), RATE_LIMITED_MESSAGE);
  });
});

describe('everything else keeps its existing behaviour', () => {
  test('an API error message is shown as sent', () => {
    assert.equal(failureMessage({ status: 400, ok: false, hasJson: true, serverMessage: 'Name must be 2 to 80 characters' }), 'Name must be 2 to 80 characters');
    assert.equal(failureMessage({ status: 401, ok: false, hasJson: true, serverMessage: 'Invalid email or password' }), 'Invalid email or password');
  });
  test('5xx without a usable message, and a non-JSON 5xx, mean the server is not responding', () => {
    assert.equal(failureMessage({ status: 500, ok: false, hasJson: true }), SERVER_DOWN_MESSAGE);
    for (const status of [500, 502, 503, 504]) assert.equal(failureMessage({ status, ok: false, hasJson: false }), SERVER_DOWN_MESSAGE, String(status));
  });
  test('a 2xx that is not JSON (the API is not what answered) means the server is not responding', () => {
    assert.equal(failureMessage({ status: 200, ok: true, hasJson: false }), SERVER_DOWN_MESSAGE);
  });
  test('a non-JSON 4xx (for example a proxy 403 or 413) is a generic failure, not an outage', () => {
    for (const status of [400, 403, 404, 413]) {
      const msg = failureMessage({ status, ok: false, hasJson: false });
      assert.doesNotMatch(msg, /not responding/i, String(status));
    }
  });
  test('JSON 4xx without a message uses the generic text', () => {
    assert.equal(failureMessage({ status: 400, ok: false, hasJson: true }), GENERIC_MESSAGE);
  });
});

describe('Retry-After parsing', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  test('whole seconds', () => { assert.equal(parseRetryAfter('120', now), 120); assert.equal(parseRetryAfter(' 7 ', now), 7); });
  test('an HTTP date', () => { assert.equal(parseRetryAfter('Sun, 29 Nov 2026 12:02:00 GMT', now), 120); });
  test('absent, zero, negative, past dates and garbage give null', () => {
    for (const v of [null, undefined, '', '0', '-5', 'soon', 'Sun, 29 Nov 2026 11:00:00 GMT']) assert.equal(parseRetryAfter(v, now), null, String(v));
  });
});

describe('wiring: the real client code uses it', () => {
  const http = fs.readFileSync(new URL('../src/services/http.ts', import.meta.url), 'utf8');
  const errorState = fs.readFileSync(new URL('../src/components/ErrorState.tsx', import.meta.url), 'utf8');
  test('http.ts builds its error text through failureMessage and no longer hard-codes the outage text', () => {
    assert.match(http, /import \{ failureMessage, parseRetryAfter \} from '\.\.\/utils\/apiFailure'/);
    assert.match(http, /failureMessage\(\{/);
    assert.doesNotMatch(http, /Our server is not responding/);
  });
  test('http.ts passes the Retry-After header through', () => {
    assert.match(http, /res\.headers\.get\('retry-after'\)/);
  });
  test('ErrorState gives 429 its own title', () => {
    assert.match(errorState, /error\.status === 429/);
    assert.match(errorState, /Too many requests/);
  });
});
