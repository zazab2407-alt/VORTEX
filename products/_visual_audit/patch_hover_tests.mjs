// 2026-12-13 patch for productCardHover.test.mjs: a placeholder is no longer laid over a real photo on hover.
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/client/tests/productCardHover.test.mjs';
let t = readFileSync(F, 'utf8');
const rep = (a, b) => { if (!t.includes(a)) throw new Error('not found: ' + a.slice(0, 70)); t = t.replace(a, b); };

rep("// Product card hover: the product's own secondary picture (or, when it has none, its own placeholder) replaces the photo on mouse hover and the photo returns on leave. Mouse devices only.",
    "// Product card hover: the product's own secondary picture (if it has one) replaces the photo on mouse hover and the photo returns on leave. Mouse devices only.\n// A product with no secondary picture has no hover layer at all: a \"Product photo coming soon\" placeholder is never laid over a real photo.");

rep(`  test('every verified product hovers to ITS OWN placeholder, never another product\\'s', () => {
    for (const slug of Object.keys(VERIFIED_PHOTOS)) {
      const html = render(product(slug, ['/images/products/placeholder.webp', SECOND]));
      const hover = imgs(html).find((t) => t.includes('data-hover-image'));
      assert.ok(hover, slug);
      assert.equal(src(hover), \`/images/products/placeholders/\${slug}.webp\`);
    }
  });`,
`  test('a verified product with no secondary picture has NO hover layer: no placeholder over its real photo', () => {
    for (const slug of Object.keys(VERIFIED_PHOTOS)) {
      const html = render(product(slug, ['/images/products/placeholder.webp', SECOND]));
      assert.ok(!html.includes('data-hover-image'), slug);
      assert.ok(!html.includes('/images/products/placeholders/'), slug + ' must not render any placeholder');
      assert.equal(imgs(html).length, 1, slug);
    }
  });`);

rep("describe('rendered card', () => {\n  const slug = 'velocity-joggers';\n  const html = render(product(slug, ['/images/products/placeholder.webp', SECOND]));",
    "const UPX = '/uploads/products/' + 'd'.repeat(32) + '.webp';\ndescribe('rendered card (a product that has its own secondary picture)', () => {\n  const slug = 'velocity-joggers';\n  const html = render(product(slug, ['/images/products/placeholder.webp', UPX]));");
rep("assert.equal(src(main), productCover(slug, ['/images/products/placeholder.webp', SECOND]).src);", "assert.equal(src(main), productCover(slug, ['/images/products/placeholder.webp', UPX]).src);");
rep("test('on hover (mouse only): the real image fades out and the product placeholder fades in', () => {", "test('on hover (mouse only): the real image fades out and the product\\'s own secondary picture fades in', () => {");
rep("    assert.equal(src(hover), productFallbackSrc(slug));\n  });\n  test('on leave", "    assert.equal(src(hover), UPX);\n    assert.match(hover, /data-hover-image=\"secondary\"/);\n  });\n  test('on leave");
rep("test('the second gallery image is never used as the hover image, and no extra image is rendered', () => {\n    assert.ok(!html.includes('second-gallery-photo'));",
    "test('a stored second gallery photo is never used as the hover image, and no extra image is rendered', () => {\n    assert.ok(!render(product(slug, ['/images/products/placeholder.webp', SECOND])).includes('second-gallery-photo'));");
rep("so a tap never leaves the placeholder showing", "so a tap never leaves the hover picture showing");
rep("test('the placeholder is in the page from the start", "test('the hover picture is in the page from the start");

rep("  test('a saved admin upload is still the displayed photo, and hover goes to the placeholder', () => {", "  test('a saved admin upload is still the displayed photo, and there is no placeholder hover layer', () => {");
rep("    assert.equal(src(imgs(html)[1]), productFallbackSrc('pacific-swim-cap'));\n  });\n  test('productImage and the card cover", "    assert.equal(imgs(html).length, 1);\n    assert.ok(!html.includes('data-hover-image'));\n  });\n  test('productImage and the card cover");

rep("    assert.equal(src(imgs(two)[1]), productFallbackSrc('current-swim-shorts'), 'no secondary: its own placeholder');", "    assert.equal(imgs(two).length, 1, 'no secondary: no hover layer, no placeholder');");
rep("    assert.equal(src(imgs(html)[1]), productFallbackSrc('cadence-crop-tee'));\n    assert.match(imgs(html)[1], /data-hover-image=\"placeholder\"/);", "    assert.equal(imgs(html).length, 1, 'nothing qualifies as a secondary: no hover layer');\n    assert.ok(!html.includes('data-hover-image'));");
writeFileSync(F, t);
console.log('patched');
