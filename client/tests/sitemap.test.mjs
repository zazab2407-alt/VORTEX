// Task 4: product URLs in sitemap.xml. Eligibility = what the PUBLIC catalogue API returns; no domain is ever guessed.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { PUBLIC_ROUTES, isSitemapSlug, productPath, siteOrigin, sitemapXml, SITEMAP_MAX_URLS } from '../src/utils/seo.ts';
import { fetchProductSlugs } from '../src/utils/sitemapProducts.ts';
import { sitemapPlugin } from '../scripts/sitemapPlugin.mjs';

const ORIGIN = 'https://shop.example';
const locs = (xml) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);

describe('sitemapXml', () => {
  test('without products it is exactly the static public pages (nothing existing was lost)', () => {
    assert.deepEqual(locs(sitemapXml(ORIGIN)), Object.keys(PUBLIC_ROUTES).map((p) => ORIGIN + p)); assert.deepEqual(sitemapXml(ORIGIN, []), sitemapXml(ORIGIN));
  });
  test('every product gets its canonical /product/<slug> address after the static pages', () => {
    const l = locs(sitemapXml(ORIGIN, ['flux-high-waist-leggings', 'apex-performance-tee']));
    assert.deepEqual(l.slice(-2), [`${ORIGIN}/product/flux-high-waist-leggings`, `${ORIGIN}/product/apex-performance-tee`]); assert.equal(l.length, Object.keys(PUBLIC_ROUTES).length + 2);
    assert.ok(l.every((u) => u.startsWith(`${ORIGIN}/`)));
  });
  test('the product address is the storefront route (so it matches the canonical the product page itself declares)', () => { assert.equal(productPath('a-b'), '/product/a-b'); });
  test('duplicates are listed once, in first-seen order', () => { const l = locs(sitemapXml(ORIGIN, ['a', 'b', 'a', 'b', 'c'])).slice(Object.keys(PUBLIC_ROUTES).length); assert.deepEqual(l, ['a', 'b', 'c'].map((s) => `${ORIGIN}/product/${s}`)); });
  test('a slug that equals a static route name cannot duplicate or shadow a static page', () => { const l = locs(sitemapXml(ORIGIN, ['shop', 'faq'])); assert.equal(new Set(l).size, l.length); assert.ok(l.includes(`${ORIGIN}/shop`) && l.includes(`${ORIGIN}/product/shop`)); });
  test('unsafe or malformed slugs are skipped, never escaped into the file', () => {
    const bad = ['', ' ', 'a b', 'a/b', '../etc', '.', '..', 'a?x=1', 'a#b', 'a%2fb', '<script>', 'a"b', "a'b", 'a&b', 'a\\b', 'x'.repeat(201), null, undefined, 5, {}, ['a']];
    const xml = sitemapXml(ORIGIN, bad); assert.equal(locs(xml).length, Object.keys(PUBLIC_ROUTES).length, 'nothing was added'); assert.ok(!/<script|%2f|\.\./i.test(xml));
    for (const s of bad) assert.equal(isSitemapSlug(s), false, JSON.stringify(s));
  });
  test('non-Latin slugs are percent-encoded, the way the browser writes them in the address bar', () => {
    const slug = 'قميص-رياضي'; assert.equal(isSitemapSlug(slug), true); assert.ok(locs(sitemapXml(ORIGIN, [slug])).includes(`${ORIGIN}/product/${encodeURIComponent(slug)}`));
    assert.equal(new URL(`${ORIGIN}${productPath(slug)}`).pathname, productPath(slug), 'already in the canonical encoded form');
  });
  test('the XML stays well-formed whatever the slugs and origin contain', () => {
    const xml = sitemapXml('https://shop.example', ['ok-slug', 'valid_underscore.1']); assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/); assert.ok(xml.trimEnd().endsWith('</urlset>'));
    assert.equal((xml.match(/<url>/g) ?? []).length, (xml.match(/<\/url>/g) ?? []).length);
  });
  test('the file never exceeds the sitemaps.org limit of 50,000 URLs, and static pages are always kept', () => {
    const many = Array.from({ length: SITEMAP_MAX_URLS + 500 }, (_, i) => `p-${i}`); const l = locs(sitemapXml(ORIGIN, many)); assert.equal(l.length, SITEMAP_MAX_URLS); assert.ok(l.includes(`${ORIGIN}/shop`));
  });
});

describe('no domain is ever assumed', () => {
  test('siteOrigin only accepts a real http(s) URL', () => { for (const bad of [undefined, '', 'shop.example', 'ftp://x.example', 'javascript:alert(1)', '/relative', 'not a url']) assert.equal(siteOrigin(bad), null, String(bad)); assert.equal(siteOrigin('https://shop.example/some/path?x=1'), ORIGIN); });
  test('the source contains no hard-coded production host for the sitemap', () => {
    for (const f of ['../src/utils/seo.ts', '../src/utils/sitemapProducts.ts', '../scripts/sitemapPlugin.mjs']) { const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8'); assert.deepEqual([...src.matchAll(/https?:\/\/(?!www\.sitemaps\.org)[a-z0-9.-]+\.[a-z]{2,}/gi)].map((m) => m[0]), [], f); }
  });
});

describe('fetchProductSlugs (against a fake fetch)', () => {
  const page = (slugs, totalPages = 1) => ({ ok: true, status: 200, json: async () => ({ success: true, data: slugs.map((slug) => ({ slug, name: slug })), meta: { page: 1, totalPages } }) });
  const fetcher = (pages) => { const calls = []; const f = async (url) => { calls.push(url); const n = Number(new URL(url).searchParams.get('page')); const r = pages[n - 1]; if (r instanceof Error) throw r; return r; }; return { f, calls }; };

  test('walks every page of the public list and returns all slugs once', async () => {
    const { f, calls } = fetcher([page(['a', 'b'], 3), page(['c', 'a'], 3), page(['d'], 3)]); assert.deepEqual(await fetchProductSlugs('https://api.example/', { fetchImpl: f }), ['a', 'b', 'c', 'd']);
    assert.deepEqual(calls.map((u) => new URL(u).searchParams.get('page')), ['1', '2', '3']); assert.ok(calls.every((u) => u.startsWith('https://api.example/api/products?limit=50&page=')), 'a trailing slash on the base is harmless');
  });
  test('an EMPTY catalogue is an empty list, not an error', async () => { assert.deepEqual(await fetchProductSlugs('https://api.example', { fetchImpl: fetcher([page([], 1)]).f }), []); });
  test('a missing or nonsense totalPages means one page', async () => {
    for (const totalPages of [undefined, 0, -3, 'x', 1.5, null]) { const { f, calls } = fetcher([{ ok: true, json: async () => ({ data: [{ slug: 'a' }], meta: { totalPages } }) }]); assert.deepEqual(await fetchProductSlugs('https://x.example', { fetchImpl: f }), ['a'], String(totalPages)); assert.equal(calls.length, 1); }
  });
  test('entries without a usable slug are skipped', async () => { const f = async () => ({ ok: true, json: async () => ({ data: [{ slug: 'a' }, { slug: '' }, { slug: 5 }, {}, null, 'x'], meta: { totalPages: 1 } }) }); assert.deepEqual(await fetchProductSlugs('https://x.example', { fetchImpl: f }), ['a']); });
  test('DATABASE / SERVER ERROR (500, 503): throws a readable error naming the status', async () => {
    for (const status of [500, 503, 404, 429]) await assert.rejects(fetchProductSlugs('https://x.example', { fetchImpl: async () => ({ ok: false, status, json: async () => ({}) }) }), new RegExp(`answered ${status}`));
  });
  test('a failure on a LATER page fails the whole read (a partial sitemap would silently drop products)', async () => { await assert.rejects(fetchProductSlugs('https://x.example', { fetchImpl: fetcher([page(['a'], 2), { ok: false, status: 500 }]).f }), /answered 500/); });
  test('network errors, non-JSON and non-list answers are all readable errors', async () => {
    await assert.rejects(fetchProductSlugs('https://x.example', { fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND'); } }), /could not reach https:\/\/x\.example\/api\/products \(getaddrinfo ENOTFOUND\)/);
    await assert.rejects(fetchProductSlugs('https://x.example', { fetchImpl: async () => ({ ok: true, json: async () => { throw new SyntaxError('bad'); } }) }), /did not answer with JSON/);
    for (const body of [{}, { data: 'nope' }, { data: { slug: 'a' } }, null, []]) await assert.rejects(fetchProductSlugs('https://x.example', { fetchImpl: async () => ({ ok: true, json: async () => body }) }), /did not return a product list/);
  });
  test('a hung API is abandoned after the timeout (the build is never stuck)', async () => {
    const hang = (_url, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    const started = Date.now(); await assert.rejects(fetchProductSlugs('https://x.example', { fetchImpl: hang, timeoutMs: 40 }), /could not reach/); assert.ok(Date.now() - started < 2000);
  });
  test('a runaway page count is capped (no endless loop on a hostile API)', async () => { const { f, calls } = fetcher(Array.from({ length: 10 }, (_, i) => page([`p${i}`], 1_000_000))); await fetchProductSlugs('https://x.example', { fetchImpl: f, maxPages: 5 }).catch(() => {}); assert.ok(calls.length <= 5, String(calls.length)); });
});

describe('the build plugin, end to end (real HTTP against a local fake catalogue API, real files in a temp folder)', () => {
  let server; let base; let mode = 'ok'; let dist; const catalogue = ['alpha-tee', 'beta-hoodie', 'gamma-cap'];
  before(async () => {
    server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x'); if (u.pathname !== '/api/products') { res.statusCode = 404; return res.end('{}'); }
      if (mode === 'error') { res.statusCode = 500; return res.end('{"message":"Database unavailable"}'); }
      const list = mode === 'empty' ? [] : catalogue; const limit = Number(u.searchParams.get('limit')); const p = Number(u.searchParams.get('page'));
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ success: true, data: list.slice((p - 1) * limit, p * limit).map((slug) => ({ slug })), meta: { page: p, totalPages: Math.max(1, Math.ceil(list.length / limit)) } }));
    });
    await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => { server.close(); });
  const freshDist = () => { dist = fs.mkdtempSync(path.join(os.tmpdir(), 'vx-dist-')); fs.writeFileSync(path.join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /admin\n'); return dist; };
  async function build({ siteUrl, apiUrl } = {}) {
    const warnings = []; const plugin = sitemapPlugin({ env: { SITEMAP_API_URL: apiUrl } }); const out = freshDist();
    plugin.configResolved({ root: out, build: { outDir: '.' }, env: { VITE_SITE_URL: siteUrl }, logger: { warn: (m) => warnings.push(m) } }); await plugin.closeBundle();
    const read = (f) => (fs.existsSync(path.join(out, f)) ? fs.readFileSync(path.join(out, f), 'utf8') : null); return { warnings, sitemap: read('sitemap.xml'), robots: read('robots.txt') };
  }

  test('with a configured site and a reachable API: static pages + every product, and the robots.txt line', async () => {
    mode = 'ok'; const r = await build({ siteUrl: ORIGIN, apiUrl: base }); const l = locs(r.sitemap);
    assert.deepEqual(l, [...Object.keys(PUBLIC_ROUTES).map((p) => ORIGIN + p), ...catalogue.map((s) => `${ORIGIN}/product/${s}`)]); assert.deepEqual(r.warnings, []);
    assert.match(r.robots, /Disallow: \/admin/); assert.match(r.robots, new RegExp(`Sitemap: ${ORIGIN.replace(/\./g, '\\.')}/sitemap\\.xml`));
  });
  test('the URLs use the SITE address from VITE_SITE_URL, never the API address that was used to read the products', async () => {
    mode = 'ok'; const r = await build({ siteUrl: ORIGIN, apiUrl: base }); assert.ok(locs(r.sitemap).every((u) => u.startsWith(ORIGIN)) && !r.sitemap.includes('127.0.0.1'));
  });
  test('EMPTY catalogue: a valid static sitemap and a warning', async () => { mode = 'empty'; const r = await build({ siteUrl: ORIGIN, apiUrl: base }); assert.equal(locs(r.sitemap).length, Object.keys(PUBLIC_ROUTES).length); assert.ok(r.warnings.some((w) => /lists no products/.test(w))); });
  test('DATABASE ERROR from the API (500): the build is not stopped, the sitemap has the static pages, and the warning says products were not added and why', async () => {
    mode = 'error'; const r = await build({ siteUrl: ORIGIN, apiUrl: base }); assert.equal(locs(r.sitemap).length, Object.keys(PUBLIC_ROUTES).length);
    assert.ok(r.warnings.some((w) => /product pages were NOT added/.test(w) && /answered 500/.test(w) && /SITEMAP_API_URL/.test(w)));
  });
  test('API UNREACHABLE (nothing listening): same safe fallback', async () => {
    const r = await build({ siteUrl: ORIGIN, apiUrl: 'http://127.0.0.1:1' }); assert.equal(locs(r.sitemap).length, Object.keys(PUBLIC_ROUTES).length); assert.ok(r.warnings.some((w) => /NOT added/.test(w) && /could not reach/.test(w)));
  });
  test('NO site address configured: no sitemap.xml at all, robots.txt untouched, and the API is not even contacted', async () => {
    mode = 'ok'; let contacted = false; const plugin = sitemapPlugin({ env: {}, fetchSlugs: async () => { contacted = true; return []; } }); const out = freshDist(); const warnings = [];
    for (const siteUrl of [undefined, '', 'shop.example', 'ftp://x']) { plugin.configResolved({ root: out, build: { outDir: '.' }, env: { VITE_SITE_URL: siteUrl }, logger: { warn: (m) => warnings.push(m) } }); await plugin.closeBundle(); }
    assert.equal(fs.existsSync(path.join(out, 'sitemap.xml')), false); assert.equal(fs.readFileSync(path.join(out, 'robots.txt'), 'utf8'), 'User-agent: *\nDisallow: /admin\n'); assert.equal(contacted, false); assert.equal(warnings.length, 4); assert.ok(warnings.every((w) => /VITE_SITE_URL is not set/.test(w)));
  });
  test('without SITEMAP_API_URL the API is read from the configured site address itself', async () => {
    let asked; const plugin = sitemapPlugin({ env: {}, fetchSlugs: async (b) => { asked = b; return ['x']; } }); const out = freshDist();
    plugin.configResolved({ root: out, build: { outDir: '.' }, env: { VITE_SITE_URL: 'https://shop.example/anything' }, logger: { warn() {} } }); await plugin.closeBundle(); assert.equal(asked, ORIGIN);
    const p2 = sitemapPlugin({ env: { SITEMAP_API_URL: 'https://api.example/ignored/path' }, fetchSlugs: async (b) => { asked = b; return []; } }); p2.configResolved({ root: out, build: { outDir: '.' }, env: { VITE_SITE_URL: ORIGIN }, logger: { warn() {} } }); await p2.closeBundle(); assert.equal(asked, 'https://api.example');
    const p3 = sitemapPlugin({ env: { SITEMAP_API_URL: 'garbage' }, fetchSlugs: async (b) => { asked = b; return []; } }); p3.configResolved({ root: out, build: { outDir: '.' }, env: { VITE_SITE_URL: ORIGIN }, logger: { warn() {} } }); await p3.closeBundle(); assert.equal(asked, ORIGIN, 'a garbage override falls back to the site address');
  });
});
