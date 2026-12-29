// Regression guard: the storefront receives only yes/no availability (`inStock`). The exact stock counts (`stock`, `totalStock`) are
// admin-only, so no public storefront component may read them.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const PUBLIC_FILES = ['pages/ProductDetail.tsx', 'components/ProductCard.tsx', 'utils/optionPicker.ts', 'pages/Cart.tsx', 'pages/Checkout.tsx', 'hooks/useCartQuote.ts'];

describe('the storefront never reads exact stock', () => {
  for (const f of PUBLIC_FILES) {
    test(`${f} uses only yes/no availability`, () => {
      const src = read(f);
      assert.doesNotMatch(src, /\.stock\[/, 'no per-variant exact count');
      assert.doesNotMatch(src, /totalStock/, 'no total exact count');
      assert.doesNotMatch(src, /Only \$\{|left in stock/, 'no "only N left" wording built from a count');
    });
  }
});
