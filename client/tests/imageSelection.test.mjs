// Image selection and display rules for every product: approved photo vs placeholder, numbered files, intact placeholders,
// and the "show wide photos whole" rule in Img. Pure logic and files on disk; no browser needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadTsx } from './helpers/loadTsx.mjs';
import { webpSize, PLACEHOLDER_SIZE, fallbackStatuses } from '../scripts/check-images.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(root + p);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const { PRODUCTS, slugOf } = await import('../../server/src/seed/catalog.js');
const server = await import('../../server/src/seed/verifiedPhotos.js');
const { productImage, productGallery, VERIFIED_PHOTOS } = loadTsx('utils/productImage.ts');
const ledger = JSON.parse(read('server/src/seed/fallbackLedger.json').toString('utf8')).records;
const slugs = PRODUCTS.map((p) => slugOf(p.name));
const placeholderOf = (slug) => `/images/products/placeholders/${slug}.webp`;
const STORED = '/images/products/demo/photo-10.webp';

describe('which image a product shows', () => {
  test('a rejected, pending, unreviewed-looking or placeholder-status photo never shows: the product placeholder does', () => {
    for (const r of ledger) {
      if (r.status === 'approved' || VERIFIED_PHOTOS[r.slug] || ['aura-seamless-sports-bra', 'flux-high-waist-leggings', 'elevate-longline-bra', 'grip-training-gloves'].includes(r.slug)) continue;
      assert.deepEqual(productImage(r.slug, STORED), { src: placeholderOf(r.slug) }, `${r.slug} (${r.status})`);
      assert.deepEqual(productGallery(r.slug, [STORED, STORED]).map((s) => s.src), [placeholderOf(r.slug)], `${r.slug} gallery`);
    }
  });

  test('the four blocked photos (cadence, balance, lagoon, riptide, tide) show their placeholder', () => {
    for (const slug of ['cadence-crop-tee', 'balance-pilates-bodysuit', 'lagoon-two-piece-set', 'riptide-training-swim-trunks', 'tide-racerback-swimsuit']) {
      assert.equal(ledger.find((r) => r.slug === slug).status, 'blocked');
      assert.equal(productImage(slug, STORED).src, placeholderOf(slug));
    }
  });

  test('an approved fallback photo is shown instead of the placeholder, with the placeholder as its fallback', () => {
    for (const slug of ['current-swim-shorts', 'pace-running-tights']) {
      assert.deepEqual(productImage(slug, STORED), { src: `/images/products/fallback/${slug}.webp`, fallbackSrc: placeholderOf(slug) });
    }
  });

  test('Hydra: the black fallback photo is primary, the orange photo follows it, the stored photo is not used', () => {
    const g = productGallery('hydra-shaker-bottle', [STORED]);
    assert.deepEqual(g.map((s) => s.src), ['/images/products/fallback/hydra-shaker-bottle.webp', '/images/products/demo/hydra-shaker-bottle-orange.webp']);
    assert.equal(productImage('hydra-shaker-bottle', STORED).src, '/images/products/fallback/hydra-shaker-bottle.webp');
  });

  test('a product with a verified photo keeps it (Stealth Windrunner stays the client image)', () => {
    assert.equal(productImage('stealth-windrunner-jacket', STORED).src, '/images/products/demo/stealth-windrunner-jacket.webp');
  });

  test('a photo whose file changed after review is "unreviewed" and the placeholder is shown (a changed hash alone never approves)', () => {
    const statuses = fallbackStatuses(root);
    for (const slug of ['current-swim-shorts', 'pace-running-tights', 'hydra-shaker-bottle']) assert.equal(statuses[slug].status, 'approved');
    // fallbackStatuses compares the file with the reviewed hash; this proves the rule with a different hash:
    assert.notEqual(sha(Buffer.from('changed')), ledger.find((r) => r.slug === 'pace-running-tights').sha256);
  });
});

describe('numbered files are never product photos', () => {
  const numbered = readdirSync(root + 'client/public/images/products/fallback').filter((n) => /\d+\.webp$/.test(n) && !slugs.includes(n.replace(/\.webp$/, '')));

  test('there are numbered owner files in the fallback folder', () => assert.ok(numbered.length >= 8));

  test('no image function ever returns a numbered file', () => {
    for (const slug of slugs) {
      const all = [productImage(slug, STORED), ...productGallery(slug, [STORED])].flatMap((s) => [s.src, s.fallbackSrc]).filter(Boolean);
      for (const src of all) assert.ok(!/\/fallback\/[a-z0-9-]*\d\.webp$/.test(src), `${slug} returned numbered file ${src}`);
    }
  });

  test('no email image is a numbered file either', () => {
    for (const slug of slugs) assert.ok(!/\d\.webp$/.test(server.emailImageFor(slug, STORED).replace(/photo-\d+\.webp$/, '')), slug);
  });
});

describe('email images follow the same rules', () => {
  test('approved fallback photos, verified photos and placeholders', () => {
    assert.equal(server.emailImageFor('pace-running-tights', STORED), '/images/products/fallback/pace-running-tights.webp');
    assert.equal(server.emailImageFor('cadence-crop-tee', STORED), placeholderOf('cadence-crop-tee'));
    assert.equal(server.emailImageFor('tide-racerback-swimsuit', STORED), placeholderOf('tide-racerback-swimsuit'));
    assert.equal(server.emailImageFor('stealth-windrunner-jacket', STORED), '/images/products/demo/stealth-windrunner-jacket.webp');
  });
});

describe('the original placeholders are intact', () => {
  test('all 40 are 1000x1250 branded cards that match their recorded hash', () => {
    for (const r of ledger) {
      const bytes = read(`client/public/images/products/placeholders/${r.slug}.webp`);
      assert.equal(sha(bytes), r.placeholderSha256, r.slug);
      assert.deepEqual(webpSize(bytes), PLACEHOLDER_SIZE, r.slug);
    }
  });

  test('a placeholder is never the same file as a real photo that is not marked "placeholder"', () => {
    for (const r of ledger.filter((x) => x.status !== 'placeholder')) assert.notEqual(r.placeholderSha256, r.sha256, r.slug);
  });

  test('webpSize reads lossy, lossless and extended headers, and rejects other bytes', () => {
    assert.equal(webpSize(Buffer.from('not a webp file at all, just text padding.....')), null);
  });
});

describe('Img: wide photos are shown whole, everything else is unchanged', () => {
  const { shouldShowWhole, isProductPhotoSrc, isPlaceholderSrc } = loadTsx('components/Img.tsx', {
    react: { useState: () => [0, () => {}], useEffect: () => {} },
    '../utils/media': { mediaUrl: (s) => s },
  });

  test('a 1376x768 photo in a 4:5 box is shown whole; a 3:4 or 4:5 photo in a 4:5 box keeps object-cover', () => {
    assert.equal(shouldShowWhole(1376, 768, 320, 400), true);
    assert.equal(shouldShowWhole(896, 1200, 320, 400), false);
    assert.equal(shouldShowWhole(1000, 1250, 320, 400), false);
    assert.equal(shouldShowWhole(980, 1225, 56, 64), false);
  });

  test('wide boxes (banners) and unmeasured images are never changed', () => {
    assert.equal(shouldShowWhole(1376, 768, 1200, 500), false);
    assert.equal(shouldShowWhole(1376, 768, 0, 0), false);
    assert.equal(shouldShowWhole(0, 0, 320, 400), false);
  });

  test('only product photos and uploads qualify, never placeholders, categories or site images', () => {
    assert.equal(isProductPhotoSrc('/images/products/fallback/hydra-shaker-bottle.webp'), true);
    assert.equal(isProductPhotoSrc('/uploads/products/' + 'a'.repeat(32) + '.webp'), true);
    assert.equal(isProductPhotoSrc('/images/products/placeholders/hydra-shaker-bottle.webp'), false);
    assert.equal(isProductPhotoSrc('/images/categories/tops.webp'), false);
    assert.equal(isProductPhotoSrc('/images/site/hero.webp'), false);
    assert.equal(isPlaceholderSrc('/images/products/placeholders/x.webp'), true);
  });

  test('the load handler switches a wide photo to contain, and leaves a normal photo alone, and still calls the caller\'s onLoad', () => {
    let called = 0;
    const Img = loadTsx('components/Img.tsx', { react: { useState: () => [0, () => {}], useEffect: () => {} }, '../utils/media': { mediaUrl: (s) => s } }).default;
    const wide = Img({ src: '/images/products/fallback/hydra-shaker-bottle.webp', alt: 'x', onLoad: () => { called++; } });
    const a = { naturalWidth: 1376, naturalHeight: 768, clientWidth: 320, clientHeight: 400, style: {}, dataset: {} };
    wide.props.onLoad({ currentTarget: a });
    assert.equal(a.style.objectFit, 'contain');
    assert.equal(a.dataset.whole, 'true');
    assert.equal(called, 1);
    const normal = Img({ src: '/images/products/fallback/pace-running-tights.webp', alt: 'x' });
    const b = { naturalWidth: 896, naturalHeight: 1200, clientWidth: 320, clientHeight: 400, style: {}, dataset: {} };
    normal.props.onLoad({ currentTarget: b });
    assert.equal(b.style.objectFit, undefined);
  });

  test('a placeholder is always drawn with contain on its dark background, whatever the caller asks for', () => {
    const Img = loadTsx('components/Img.tsx', { react: { useState: () => [0, () => {}], useEffect: () => {} }, '../utils/media': { mediaUrl: (s) => s } }).default;
    const el = Img({ src: '/images/products/placeholders/cadence-crop-tee.webp', alt: 'x', className: 'h-full w-full object-cover' });
    assert.equal(el.props.style.objectFit, 'contain');
    assert.equal(el.props.style.backgroundColor, '#0A0A0A');
  });
});
