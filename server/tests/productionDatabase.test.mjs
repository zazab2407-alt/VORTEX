// Regression: production refuses to start on a MongoDB without transactions (stock and orders need atomic writes). No database needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assertTransactionsForProduction } from '../src/utils/databaseReadiness.js';

describe('production needs transactions', () => {
  test('production on a replica set / Atlas starts', () => {
    assert.doesNotThrow(() => assertTransactionsForProduction({ isProd: true, supported: true, mode: 'auto' }));
  });
  test('production on a standalone server is refused', () => {
    assert.throws(() => assertTransactionsForProduction({ isProd: true, supported: false, mode: 'auto' }), /standalone/);
  });
  test('production with MONGO_TRANSACTIONS=off is refused (transactions are reported unsupported in that mode)', () => {
    assert.throws(() => assertTransactionsForProduction({ isProd: true, supported: false, mode: 'off' }), /not allowed in production/);
  });
  test('development and tests may run without transactions', () => {
    assert.doesNotThrow(() => assertTransactionsForProduction({ isProd: false, supported: false, mode: 'auto' }));
  });
});
