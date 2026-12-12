// The verified-photo registry (VERIFIED_PHOTOS in utils/productImage.ts): a product gets a real photo only when file, path and licence record all exist.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { loadTsx } from './helpers/loadTsx.mjs';
import { checkVerifiedPhotos } from '../scripts/check-images.mjs';

const productImageFile = fileURLToPath(new URL('../src/utils/productImage.ts', import.meta.url));
const productImageSource = readFileSync(productImageFile, 'utf8');
const fallbackModule = loadTsx('utils/productFallback.ts');
const { productFallbackSrc } = fallbackModule;
const real = loadTsx('utils/productImage.ts');

/** Runs the real productImage.ts source with a different registry, so precedence can be tested before any photo is approved. */
function withRegistry(registry, extras = {}) {
  const declaration = /VERIFIED_PHOTOS: Readonly<Record<string, string>> = \{[\s\S]*?\n\};/;
  const extraDeclaration = /VERIFIED_EXTRA_PHOTOS: Readonly<Record<string, readonly string\[\]>> = \{[\s\S]*?\n\};/;
  assert.ok(declaration.test(productImageSource), 'registry declaration changed; update this test');
  assert.ok(extraDeclaration.test(productImageSource), 'extra registry declaration changed; update this test');
  const source = productImageSource
    .replace(declaration, `VERIFIED_PHOTOS: Readonly<Record<string, string>> = ${JSON.stringify(registry)};`)
    .replace(extraDeclaration, `VERIFIED_EXTRA_PHOTOS: Readonly<Record<string, readonly string[]>> = ${JSON.stringify(extras)};`);
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)((spec) => (spec === './productFallback' ? fallbackModule : null), module, module.exports);
  return module.exports;
}

const STORED_WRONG = '/images/products/demo/photo-34.webp';

describe('registry behaviour', () => {
  const sample = { 'core-duffel-bag': '/images/products/demo/core-duffel-bag.webp' };
  const m = withRegistry(sample);

  test('a verified photo is used whatever the database stores, with its placeholder as the fallback', () => {
    assert.deepEqual(m.productImage('core-duffel-bag', STORED_WRONG), { src: sample['core-duffel-bag'], fallbackSrc: productFallbackSrc('core-duffel-bag') });
    assert.deepEqual(m.productImage('core-duffel-bag', undefined), { src: sample['core-duffel-bag'], fallbackSrc: productFallbackSrc('core-duffel-bag') });
    assert.ok(!JSON.stringify(m.productImage('core-duffel-bag', STORED_WRONG)).includes('photo-34'));
  });

  test('a registered product is not an "approved stored photo" product, so its stored extra photos never show', () => {
    assert.equal(m.isApprovedPhoto('core-duffel-bag'), false);
  });

  test('every other product behaves exactly as before', () => {
    assert.deepEqual(m.productImage('pacific-swim-cap', STORED_WRONG), real.productImage('pacific-swim-cap', STORED_WRONG));
    assert.deepEqual(m.productImage('hydra-shaker-bottle', '/images/products/demo/photo-10.webp'), real.productImage('hydra-shaker-bottle', '/images/products/demo/photo-10.webp'));
    assert.deepEqual(m.productImage(undefined, STORED_WRONG), { src: undefined });
  });

  test('inherited object keys are never mistaken for slugs', () => {
    assert.equal(m.verifiedPhoto('constructor'), undefined);
    assert.equal(m.verifiedPhoto('__proto__'), undefined);
  });
});

describe('the real registry', () => {
  test('the five previously approved stored photos are unchanged', () => {
    assert.deepEqual([...real.APPROVED_PRODUCT_PHOTOS].sort(), ['aura-seamless-sports-bra', 'elevate-longline-bra', 'flux-high-waist-leggings', 'grip-training-gloves', 'hydra-shaker-bottle']);
  });

  test('every entry passes the documentation check (file, path, WebP, licence record)', async () => {
    const { problems } = await checkVerifiedPhotos();
    assert.deepEqual(problems, []);
  });

  test('no photo is registered without a visual review: the registry only holds entries that pass check:images', async () => {
    const { count, problems } = await checkVerifiedPhotos();
    assert.equal(count, Object.keys(real.VERIFIED_PHOTOS).length + Object.values(real.VERIFIED_EXTRA_PHOTOS).flat().length);
    assert.deepEqual(problems, []);
  });
});

describe('product gallery (primary photo first, then approved extras)', () => {
  const primary = '/images/products/demo/core-duffel-bag.webp';
  const back = '/images/products/demo/core-duffel-bag-back.webp';
  const g = withRegistry({ 'core-duffel-bag': primary }, { 'core-duffel-bag': [back] });

  test('a verified product shows its primary photo first, then its extras, all with the placeholder as fallback', () => {
    const gallery = g.productGallery('core-duffel-bag', [STORED_WRONG]);
    assert.deepEqual(gallery.map((s) => s.src), [primary, back]);
    for (const s of gallery) assert.equal(s.fallbackSrc, productFallbackSrc('core-duffel-bag'));
    assert.ok(!JSON.stringify(gallery).includes('photo-34'));
  });

  test('a verified product without extras shows exactly one image', () => {
    const one = withRegistry({ 'core-duffel-bag': primary });
    assert.deepEqual(one.productGallery('core-duffel-bag', [STORED_WRONG]).map((s) => s.src), [primary]);
  });

  test('an unverified, unapproved product shows one placeholder and never its stored photos', () => {
    const gallery = real.productGallery('pacific-swim-cap', [STORED_WRONG, '/images/products/demo/photo-10.webp']);
    assert.deepEqual(gallery.map((s) => s.src), [productFallbackSrc('pacific-swim-cap')]);
  });

  test('an approved product shows each of its stored photos', () => {
    const gallery = real.productGallery('grip-training-gloves', ['/images/products/demo/a.webp', '/images/products/demo/b.webp']);
    assert.deepEqual(gallery.map((s) => s.src), ['/images/products/demo/a.webp', '/images/products/demo/b.webp']);
  });

  test('the real registry: every verified product gallery starts with its primary photo', () => {
    for (const [slug, path] of Object.entries(real.VERIFIED_PHOTOS)) assert.equal(real.productGallery(slug, [])[0].src, path);
  });
});

describe('server copy of the registry (used by order emails)', () => {
  test('matches the client registry exactly (primary and extra photos)', async () => {
    const server = await import('../../server/src/seed/verifiedPhotos.js');
    assert.deepEqual({ ...server.VERIFIED_PHOTOS }, { ...real.VERIFIED_PHOTOS });
    assert.deepEqual({ ...server.VERIFIED_EXTRA_PHOTOS }, { ...real.VERIFIED_EXTRA_PHOTOS });
  });

  test('verifiedPhotoFor never returns inherited keys', async () => {
    const server = await import('../../server/src/seed/verifiedPhotos.js');
    assert.equal(server.verifiedPhotoFor('constructor'), undefined);
    assert.equal(server.verifiedPhotoFor('__proto__'), undefined);
    assert.equal(server.verifiedPhotoFor('core-duffel-bag'), '/images/products/demo/core-duffel-bag.webp');
  });

  test('the server approved lists match the review ledger and the client approved list', async () => {
    const ledger = JSON.parse(readFileSync(fileURLToPath(new URL('../../server/src/seed/fallbackLedger.json', import.meta.url)), 'utf8')).records;
    const approvedInLedger = ledger.filter((r) => r.status === 'approved').map((r) => r.slug).sort();
    const server = await import('../../server/src/seed/verifiedPhotos.js');
    assert.deepEqual([...server.REVIEWED_BASE_SLUGS].sort(), approvedInLedger);
    assert.deepEqual([...server.APPROVED_STORED_SLUGS].sort(), [...real.APPROVED_PRODUCT_PHOTOS].sort());
  });
});

describe('extra photos follow the same documentation rules; numbered names are rejected', () => {
  const run = async (extras) => (await checkVerifiedPhotos(undefined, undefined, extras)).problems.join(' | ');

  test('a numbered extra (a placeholder, not an approved photo) is rejected', async () => assert.match(await run({ 'core-duffel-bag': ['/images/products/demo/core-duffel-bag2.webp'] }), /descriptive-name/));
  test('a descriptive extra without its file or licence record is rejected', async () => assert.match(await run({ 'core-duffel-bag': ['/images/products/demo/core-duffel-bag-back.webp'] }), /does not exist/));
  test('the registry as shipped has exactly one extra photo: the orange Hydra shaker (orange is a catalogue colour)', async () => {
    assert.deepEqual({ ...real.VERIFIED_EXTRA_PHOTOS }, { 'hydra-shaker-bottle': ['/images/products/demo/hydra-shaker-bottle-orange.webp'] });
    const { PRODUCTS, slugOf } = await import('../../server/src/seed/catalog.js');
    const hydra = PRODUCTS.find((p) => slugOf(p.name) === 'hydra-shaker-bottle');
    assert.ok(hydra.colors.some((c) => c.name === 'Orange'));
  });
});

describe('check:images rejects an incomplete registry entry', () => {
  const run = async (photos) => (await checkVerifiedPhotos(undefined, photos)).problems.join(' | ');

  test('unknown product', async () => assert.match(await run({ 'no-such-product': '/images/products/demo/no-such-product.webp' }), /no such product in the catalogue/));
  test('a path the server validator would reject', async () => assert.match(await run({ 'core-duffel-bag': '/images/products/core-duffel-bag.webp' }), /must be \/images\/products\/demo\/core-duffel-bag\.webp/));
  test('a missing file', async () => assert.match(await run({ 'pacific-swim-cap': '/images/products/demo/pacific-swim-cap.webp' }), /file .* does not exist/));
  test('a missing licence record', async () => assert.match(await run({ 'pacific-swim-cap': '/images/products/demo/pacific-swim-cap.webp' }), /no licence record/));
});

const { LOCAL_IMAGE, demoProductImagePath } = await import('../../server/src/seed/imagePaths.js');
const { PRODUCTS, slugOf } = await import('../../server/src/seed/catalog.js');
const syncScript = readFileSync(fileURLToPath(new URL('../../server/scripts/sync-product-images.mjs', import.meta.url)), 'utf8');

describe('sync-product-images.mjs path (prepared, never run by tests)', () => {
  const script = syncScript;

  test('the path the script would store is accepted by the server LOCAL_IMAGE validator for all 40 products', () => {
    for (const p of PRODUCTS) {
      const slug = slugOf(p.name);
      assert.equal(demoProductImagePath(slug), `/images/products/demo/${slug}.webp`);
      assert.ok(LOCAL_IMAGE.test(demoProductImagePath(slug)), `${slug} would be rejected by LOCAL_IMAGE`);
    }
  });

  test('the old flat path is what the validator rejects, which is why it was changed', () => {
    assert.equal(LOCAL_IMAGE.test('/images/products/core-duffel-bag.webp'), false);
  });

  test('the script reads and writes the demo folder only, and the client registry uses the same path shape', () => {
    assert.ok(script.includes('/images/products/demo/${slug}.webp'));
    assert.ok(script.includes("client/public/images/products/demo/"));
    assert.ok(!/images\/products\/\$\{slug\}\.webp/.test(script), 'flat path still present');
    assert.ok(productImageSource.includes('/images/products/demo/<slug>.webp'));
  });
});
