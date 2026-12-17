// Items 19 and 20: the shop never trusts the URL, shows the right title, and its filter drawer is a real dialog.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { parseShopParams, shopTitle, SORT_VALUES, GENDER_VALUES, COLLECTION_VALUES } from '../src/utils/shopParams.ts';

const parse = (qs) => parseShopParams(new URLSearchParams(qs));

describe('parseShopParams: numbers (Number.isFinite, plain decimals only)', () => {
  test('valid prices and page are read', () => { assert.deepEqual([parse('minPrice=10&maxPrice=99.5&page=3').minPrice, parse('minPrice=10&maxPrice=99.5&page=3').maxPrice, parse('minPrice=10&maxPrice=99.5&page=3').page], [10, 99.5, 3]); });
  test('malformed numbers are dropped, not turned into NaN', () => {
    for (const bad of ['abc', '12abc', 'NaN', 'Infinity', '-Infinity', '1e999', '1e3', '0x10', '--5', '5-', '1,5', '1 000', 'Ã¯Â¼â€˜Ã¯Â¼â€™', '.5', '5.', '1.23456', '', ' ', 'null', 'undefined', '999999999999']) {
      const f = parse(`minPrice=${encodeURIComponent(bad)}&maxPrice=${encodeURIComponent(bad)}`);
      assert.equal(f.minPrice, undefined, `minPrice=${bad}`); assert.equal(f.maxPrice, undefined, `maxPrice=${bad}`);
      for (const k of ['minPrice', 'maxPrice']) assert.ok(!(k in f) || f[k] === undefined || Number.isFinite(f[k]));
    }
  });
  test('negative prices are dropped; zero is a real price', () => { assert.equal(parse('minPrice=-5').minPrice, undefined); assert.equal(parse('minPrice=0').minPrice, 0); });
  test('page: never below 1, never fractional, never NaN, capped', () => {
    for (const bad of ['0', '-3', 'abc', 'NaN', '1e9', '', '99999999999', 'Infinity']) assert.equal(parse(`page=${bad}`).page, 1, `page=${bad}`);
    assert.equal(parse('page=2.9').page, 2); assert.equal(parse('page=10000').page, 10000); assert.equal(parse('page=10001').page, 1);
  });
  test('whatever is parsed is always finite', () => {
    for (const qs of ['minPrice=1e400&page=1e400', 'maxPrice=%00&page=%FF', 'minPrice=9'.repeat(30)]) { const f = parse(qs); for (const v of [f.minPrice, f.maxPrice, f.page]) assert.ok(v === undefined || Number.isFinite(v), qs); }
  });
});

describe('parseShopParams: whitelists', () => {
  test('sort: only the four known values; anything else becomes the default', () => {
    for (const s of SORT_VALUES) assert.equal(parse(`sort=${s}`).sort, s);
    for (const bad of ['', 'price', 'PRICE-ASC', 'newest;drop', '__proto__', 'constructor', 'toString', 'best ', '<script>', 'sold', 'rating']) assert.equal(parse(`sort=${encodeURIComponent(bad)}`).sort, 'random', bad);
    assert.equal(parse('').sort, 'random'); // the default browsing order is random (a fixed seed per page load, see browseSeed)
  });
  test('gender: men, women, unisex only', () => {
    for (const g of GENDER_VALUES) assert.equal(parse(`gender=${g}`).gender, g);
    for (const bad of ['Men', 'MEN', 'kids', 'boys', 'all', '', 'null', 'undefined', '__proto__', 'men,women', 'men ']) assert.equal(parse(`gender=${encodeURIComponent(bad)}`).gender, undefined, bad);
  });
  test('collection: new, best, sale only', () => {
    for (const c of COLLECTION_VALUES) assert.equal(parse(`collection=${c}`).collection, c);
    for (const bad of ['New', 'all', 'featured', '', '__proto__', 'sale;', 'best ']) assert.equal(parse(`collection=${encodeURIComponent(bad)}`).collection, undefined, bad);
  });
  test('text filters drop blanks, "undefined"/"null" leftovers and oversize values; real values are trimmed', () => {
    for (const k of ['q', 'category', 'size', 'color']) {
      for (const bad of ['', '  ', 'undefined', 'null', 'NaN', 'UNDEFINED', 'x'.repeat(200)]) assert.equal(parse(`${k}=${encodeURIComponent(bad)}`)[k], undefined, `${k}=${bad.slice(0, 12)}`);
    }
    assert.deepEqual([parse('q=%20hoodie%20').q, parse('size=XL').size, parse('color=Black').color, parse('category=tops').category], ['hoodie', 'XL', 'Black', 'tops']);
    assert.equal(parse(`q=${'a'.repeat(80)}`).q?.length, 80); assert.equal(parse(`q=${'a'.repeat(81)}`).q, undefined);
  });
  test('unknown parameters are ignored, and a fully valid URL round-trips', () => {
    assert.equal('evil' in parse('evil=1&__proto__=x'), false);
    assert.deepEqual(parse('gender=women&category=tops&size=M&color=Red&minPrice=10&maxPrice=50&collection=sale&sort=price-desc&page=2&q=tee'),
      { q: 'tee', category: 'tops', gender: 'women', size: 'M', color: 'Red', minPrice: 10, maxPrice: 50, collection: 'sale', sort: 'price-desc', page: 2 });
  });
});

describe('shopTitle', () => {
  test('men, women AND unisex each get their own title (unisex used to read "Women\'s Gear")', () => {
    assert.equal(shopTitle({ gender: 'men' }), "Men's Gear"); assert.equal(shopTitle({ gender: 'women' }), "Women's Gear"); assert.equal(shopTitle({ gender: 'unisex' }), 'Unisex Gear');
  });
  test('collection beats gender beats search; default otherwise', () => {
    assert.equal(shopTitle({ collection: 'sale', gender: 'men', q: 'x' }), 'Sale'); assert.equal(shopTitle({ gender: 'men', q: 'x' }), "Men's Gear");
    assert.equal(shopTitle({ q: 'hoodie' }), 'Results for "hoodie"'); assert.equal(shopTitle({}), 'All Products');
    assert.equal(shopTitle({ collection: 'new' }), 'New Arrivals'); assert.equal(shopTitle({ collection: 'best' }), 'Best Sellers');
  });
});

describe('Shop page', () => {
  const Stub = () => null;
  function render(qs) {
    const listCalls = []; let title = null;
    const mod = loadTsx('pages/Shop.tsx', {
      'react-router-dom': { useSearchParams: () => [new URLSearchParams(qs), () => {}] },
      '../services/api': { productService: { list: async (f) => { listCalls.push(f); return { items: [], meta: { total: 0, page: 1, pages: 1 } }; }, priceRange: async () => ({ min: 0, max: 100 }) } },
      '../hooks/useAsync': { useAsync: (fn) => { try { fn(undefined); } catch { /* fetchers may need a signal */ } return { data: null, loading: true, error: null, reload() {} }; } },
      '../hooks/useShopConfig': { useShopConfig: () => ({ currencySymbol: '$' }) }, '../hooks/useDialogFocus': { useDialogFocus: () => {} },
      '../hooks/useDocumentTitle': { useDocumentTitle: (t) => { title = t; } },
      '../components/FilterPanel': { __esModule: true, default: Stub }, '../components/ProductGrid': { __esModule: true, default: Stub }, '../components/Pagination': { __esModule: true, default: Stub }, '../components/ErrorState': { __esModule: true, default: Stub },
      '../utils/priceScale': { priceScale: () => ({ min: 0, max: 100 }) },
    });
    const html = renderToStaticMarkup(h(mod.default));
    return { html, listCalls, title };
  }
  test('the API receives sanitized filters even for a nasty URL', () => {
    const { listCalls } = render('minPrice=abc&maxPrice=1e999&page=-4&sort=__proto__&gender=kids&collection=x&category=undefined&size=%20&q=');
    assert.equal(listCalls.length, 1);
    const f = listCalls[0]; assert.deepEqual([f.minPrice, f.maxPrice, f.page, f.sort, f.gender, f.collection, f.category, f.size, f.q, f.limit], [undefined, undefined, 1, 'random', undefined, undefined, undefined, undefined, undefined, 12]);
  });
  test('valid parameters are passed through unchanged', () => {
    const f = render('gender=women&sort=price-asc&minPrice=10&maxPrice=80&page=2&q=tee').listCalls[0];
    assert.deepEqual([f.gender, f.sort, f.minPrice, f.maxPrice, f.page, f.q], ['women', 'price-asc', 10, 80, 2, 'tee']);
  });
  test('titles: unisex is "Unisex Gear" (the document title and the heading)', () => {
    const r = render('gender=unisex'); assert.equal(r.title, 'Unisex Gear'); assert.match(r.html, /<h1[^>]*>Unisex Gear<\/h1>/); assert.ok(!r.html.includes("Women's Gear"));
    assert.equal(render('gender=men').title, "Men's Gear"); assert.equal(render('gender=kids').title, 'All Products', 'an unsupported gender is ignored, not shown');
  });
  test('the sort selector shows the chosen value, and an unsupported sort falls back to the random default', () => {
    assert.match(render('sort=price-desc').html, /<option value="price-desc" selected="">/); assert.match(render('sort=evil').html, /<option value="random" selected="">/);
  });
  test('malformed chips cannot appear: a bad price range shows no price chip', () => { assert.ok(!/\$NaN|Infinity/.test(render('minPrice=NaN&maxPrice=1e999').html)); });
});

describe('Home: no duplicate catalogue request (item 19)', () => {
  test('the homepage asks for the catalogue exactly once', () => {
    const src = fs.readFileSync(new URL('../src/pages/Home.tsx', import.meta.url), 'utf8');
    assert.equal((src.match(/productService\.list\(/g) ?? []).length, 1, 'one productService.list call'); assert.equal((src.match(/limit: 50/g) ?? []).length, 1);
    assert.match(src, /sort: 'best'/, 'ranked by the server; the public JSON has no `sold`'); assert.doesNotMatch(src, /\.sold\b/);
  });
});

describe('filter drawer (item 20)', () => {
  const src = fs.readFileSync(new URL('../src/pages/Shop.tsx', import.meta.url), 'utf8');
  test('uses the shared dialog hook on the drawer panel (initial focus, Tab trap, Escape, scroll lock, focus restore)', () => {
    assert.match(src, /useDialogFocus\(drawer, drawerPanel, \(\) => setDrawer\(false\)\)/); assert.match(src, /<aside ref=\{drawerPanel\}/);
    assert.match(src, /role="dialog" aria-modal="true" aria-label="Filters"/);
  });
  test('closes itself if the window grows past the breakpoint (otherwise the page stays scroll-locked behind a hidden dialog)', () => {
    assert.match(src, /matchMedia\('\(min-width: 1024px\)'\)/); assert.match(src, /removeEventListener\('change', onChange\)/);
  });
});
