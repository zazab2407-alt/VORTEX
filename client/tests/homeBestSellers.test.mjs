// Regression: the public product JSON no longer carries `sold` (sales volume is private to admins), so the storefront
// must ask the server for best-selling order (sort=best) instead of sorting by `sold` itself.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('Home best sellers rely on the server ranking, not on a private field', () => {
  const home = read('../src/pages/Home.tsx');

  test('the product list is requested with sort=best', () => {
    assert.match(home, /productService\.list\(\{ limit: 50, sort: 'best' \}, s\)/);
  });
  test('Home never sorts by `sold` (the public payload does not include it)', () => {
    assert.doesNotMatch(home, /\.sold\b/);
  });
});
