// Image failure behaviour and fallback integrity. Img is driven through fake React hooks so its real onError logic runs without a browser.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadTsx } from './helpers/loadTsx.mjs';
import { checkFallbacks } from '../scripts/check-images.mjs';

const { PRODUCTS, slugOf } = await import('../../server/src/seed/catalog.js');
const { productImage } = loadTsx('utils/productImage.ts');
const { productFallbackSrc } = loadTsx('utils/productFallback.ts');

/** Mounts Img with fake hooks. render() returns the element Img would draw; fail() fires its onError handler. */
function mount(props) {
  let failures = 0;
  let effect;
  const react = {
    useState: () => [failures, (v) => { failures = typeof v === 'function' ? v(failures) : v; }],
    useEffect: (fn) => { effect = fn; },
  };
  const Img = loadTsx('components/Img.tsx', { react, '../utils/media': { mediaUrl: (s) => s } }).default;
  const render = () => Img(props);
  return {
    render,
    fail: () => render().props.onError(),
    changeSource: () => effect(), // what React runs when src / fallbackSrc change
  };
}
const isBlock = (el) => el.type === 'div' && el.props.role === 'img';

describe('Img: primary image failure and fallback failure', () => {
  test('a working photo is shown as is, with no fallback marker', () => {
    const el = mount({ src: '/p.webp', fallbackSrc: '/f.webp', alt: 'Tee' }).render();
    assert.equal(el.type, 'img');
    assert.equal(el.props.src, '/p.webp');
    assert.equal(el.props['data-fallback'], undefined);
  });

  test('when the photo fails, the fallback is shown and marked', () => {
    const m = mount({ src: '/p.webp', fallbackSrc: '/f.webp', alt: 'Tee' });
    m.fail();
    const el = m.render();
    assert.equal(el.type, 'img');
    assert.equal(el.props.src, '/f.webp');
    assert.equal(el.props['data-fallback'], 'true');
    assert.equal(el.props.alt, 'Tee');
  });

  test('when the fallback fails too, a branded block with the product name is shown, never a broken image', () => {
    const m = mount({ src: '/p.webp', fallbackSrc: '/f.webp', alt: 'Tee' });
    m.fail();
    m.fail();
    const el = m.render();
    assert.ok(isBlock(el));
    assert.equal(el.props['aria-label'], 'Tee');
  });

  test('no photo at all goes straight to the fallback; no fallback either gives the block', () => {
    assert.equal(mount({ alt: 'x', fallbackSrc: '/f.webp' }).render().props.src, '/f.webp');
    assert.ok(isBlock(mount({ alt: 'x' }).render()));
  });

  test('a fallback identical to the photo is not retried', () => {
    const m = mount({ src: '/same.webp', fallbackSrc: '/same.webp', alt: 'x' });
    m.fail();
    assert.ok(isBlock(m.render()));
  });

  test('a new src or fallbackSrc starts again from the first image', () => {
    const m = mount({ src: '/p.webp', fallbackSrc: '/f.webp', alt: 'x' });
    m.fail();
    assert.equal(m.render().props.src, '/f.webp');
    m.changeSource();
    assert.equal(m.render().props.src, '/p.webp');
  });

  test('fallbackSrc is a component prop and is not passed on to the <img> element', () => {
    assert.ok(!('fallbackSrc' in mount({ src: '/p.webp', fallbackSrc: '/f.webp', alt: 'x' }).render().props));
  });
});

describe('all 40 products: the image chain ends on the right fallback', () => {
  test('every product resolves to its own placeholder, and no two products share one', () => {
    const seen = new Set();
    for (const p of PRODUCTS) {
      const slug = slugOf(p.name);
      const expected = `/images/products/placeholders/${slug}.webp`;
      assert.equal(productFallbackSrc(slug), expected);
      assert.ok(!seen.has(expected), `${slug} shares a placeholder`);
      seen.add(expected);
    }
    assert.equal(seen.size, 40);
  });

  test('even if every file fails, a product only ever shows its own images and then the plain block', () => {
    for (const p of PRODUCTS) {
      const slug = slugOf(p.name);
      const shown = [];
      const m = mount({ ...productImage(slug, '/images/products/demo/stored-photo.webp'), alt: p.name });
      for (let step = 0; step < 4; step++) {
        const el = m.render();
        if (isBlock(el)) break;
        shown.push(el.props.src);
        m.fail();
      }
      assert.ok(isBlock(m.render()), `${slug} must end on the branded block`);
      for (const src of shown) assert.ok(src === `/images/products/placeholders/${slug}.webp` || src === '/images/products/demo/stored-photo.webp' || src === productImage(slug, null).src, `${slug} showed ${src}`);
      assert.ok(shown.includes(`/images/products/placeholders/${slug}.webp`), `${slug} never reached its placeholder`);
    }
  });
});

describe('fallback files', () => {
  test('all 40 exist as real WebP files, one per product, with no strays (the same check as npm run check:images)', async () => {
    const { expected, problems } = await checkFallbacks();
    assert.equal(expected, 40);
    assert.deepEqual(problems, []);
  });
});
