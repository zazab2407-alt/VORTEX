import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRIVATE_ROOTS, PUBLIC_ROUTES, routeSeo, shortDescription, siteOrigin, sitemapXml } from '../src/utils/seo.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('public pages are indexed and have their own description', () => {
  for (const path of Object.keys(PUBLIC_ROUTES)) assert.equal(routeSeo(path).index, true, path);
  assert.equal(new Set(Object.values(PUBLIC_ROUTES)).size, Object.keys(PUBLIC_ROUTES).length);
  assert.equal(routeSeo('/product/some-tee').index, true);
  assert.deepEqual(routeSeo('/shop/'), routeSeo('/shop'));
});

test('private, admin and unknown pages are not indexed', () => {
  for (const path of [...PRIVATE_ROOTS, '/admin/orders/1', '/orders/VX-1', '/order-confirmation/VX-1', '/nope', '/constructor', '/product']) {
    assert.equal(routeSeo(path).index, false, path);
  }
});

test('robots.txt blocks every private page and no public page', () => {
  const blocked = [...read('../public/robots.txt').matchAll(/^Disallow: (\S+)$/gm)].map((m) => m[1]);
  assert.deepEqual(blocked, PRIVATE_ROOTS);
  for (const path of Object.keys(PUBLIC_ROUTES)) assert.ok(!blocked.some((b) => path.startsWith(b)), path);
});

test('the sitemap lists only public pages, and only with a real address', () => {
  const xml = sitemapXml('https://shop.example');
  const locations = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locations, Object.keys(PUBLIC_ROUTES).map((p) => `https://shop.example${p}`));
  assert.equal(siteOrigin('https://shop.example/some/path'), 'https://shop.example');
  for (const bad of [undefined, '', 'shop.example', 'javascript:alert(1)', 'ftp://x']) assert.equal(siteOrigin(bad), null);
});

test('product descriptions are one short line', () => {
  assert.equal(shortDescription('  A   tee.\n'), 'A tee.');
  const long = shortDescription('word '.repeat(100));
  assert.ok(long.length <= 160 && long.endsWith('...'));
  assert.ok(shortDescription('').length > 0);
});

test('the static page has a title and a default description', () => {
  const html = read('../index.html');
  assert.match(html, /<title>VORTEX \| Premium Sportswear<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]{20,160}"/);
});
