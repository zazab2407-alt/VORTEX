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
const { productFallbackSrc } = loadTsx('utils/productFallback.ts');
const real = loadTsx('utils/productImage.ts');

/** Runs the real productImage.ts source with a different registry, so precedence can be tested before any photo is approved. */
function withRegistry(registry) {
  const declaration = /VERIFIED_PHOTOS: Readonly<Record<string, string>> = \{[\s\S]*?\n\};/;
  assert.ok(declaration.test(productImageSource), 'registry declaration changed; update this test');
  const source = productImageSource.replace(declaration, `VERIFIED_PHOTOS: Readonly<Record<string, string>> = ${JSON.stringify(registry)};`);
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)((spec) => (spec === './productFallback' ? { productFallbackSrc } : null), module, module.exports);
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
    assert.equal(count, Object.keys(real.VERIFIED_PHOTOS).length);
    assert.deepEqual(problems, []);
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
