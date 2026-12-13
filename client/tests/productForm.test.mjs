// Items 18 and 26: stock conflicts keep the form; leaving with unsaved edits is guarded; uploads are never orphaned or wrongly deleted.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { baselineFrom, buildStockChanges, classifySaveError, formSnapshot, hasUnsavedChanges, refreshBaseline } from '../src/utils/productSave.ts';
import { UploadTracker } from '../src/utils/uploadTracker.ts';

const key = (s, c) => `${s}|${c}`;
const parse = (t) => (t === '' ? 0 : Number(t));
const apiError = (status, message, fieldErrors) => Object.assign(new Error(message), { status, fieldErrors });

describe('buildStockChanges: only edited cells, each with the value that was shown', () => {
  const original = { 'M|Black': 5, 'L|Black': 3 };
  test('unchanged cells are not sent', () => { assert.deepEqual(buildStockChanges(['M', 'L'], ['Black'], { 'M|Black': '5', 'L|Black': '3' }, original, key, parse), []); });
  test('an edited cell carries its expectedStock', () => {
    assert.deepEqual(buildStockChanges(['M', 'L'], ['Black'], { 'M|Black': '9', 'L|Black': '3' }, original, key, parse), [{ size: 'M', color: 'Black', stock: 9, expectedStock: 5 }]);
  });
  test('a brand-new size/colour expects 0 and an empty cell counts as 0', () => {
    assert.deepEqual(buildStockChanges(['M', 'XL'], ['Black'], { 'M|Black': '5', 'XL|Black': '4' }, original, key, parse), [{ size: 'XL', color: 'Black', stock: 4, expectedStock: 0 }]);
    assert.deepEqual(buildStockChanges(['M'], ['Black'], { 'M|Black': '' }, original, key, parse), [{ size: 'M', color: 'Black', stock: 0, expectedStock: 5 }]);
  });
});

describe('classifySaveError', () => {
  test('409 about stock lists the rows and their real current stock', () => {
    const f = classifySaveError(apiError(409, 'Stock changed', [{ field: 'stock', message: 'M / Black now has 2', size: 'M', color: 'Black', current: 2 }]));
    assert.deepEqual(f, { kind: 'stock-conflict', message: 'Stock changed', rows: [{ size: 'M', color: 'Black', current: 2 }] });
  });
  test('409 about the product revision is a product conflict', () => { assert.equal(classifySaveError(apiError(409, 'Changed by someone else', [{ field: 'revision', message: 'x', current: 4 }])).kind, 'product-conflict'); });
  test('409 about removing a size/colour that still has stock', () => {
    const f = classifySaveError(apiError(409, 'Cannot remove', [{ field: 'variants', message: 'L / Red still has 3', size: 'L', color: 'Red', current: 3 }]));
    assert.equal(f.kind, 'remove-with-stock'); assert.deepEqual(f.rows, [{ size: 'L', color: 'Red', current: 3 }]);
  });
  test('any other 409, even without details, is a conflict (never something that wipes the form)', () => { assert.equal(classifySaveError(apiError(409, 'Conflict')).kind, 'stock-conflict'); assert.deepEqual(classifySaveError(apiError(409, 'Conflict')).rows, []); });
  test('validation errors map to form fields (dotted paths use their first segment)', () => {
    assert.deepEqual(classifySaveError(apiError(400, 'Invalid', [{ field: 'price', message: 'Enter a valid price' }, { field: 'images.0', message: 'Bad image' }])), { kind: 'fields', message: 'Invalid', fields: { price: 'Enter a valid price', images: 'Bad image' } });
  });
  test('everything else is "other", with a safe message even for odd inputs', () => {
    assert.equal(classifySaveError(apiError(500, 'Boom')).kind, 'other'); assert.equal(classifySaveError(new Error('Failed to fetch')).kind, 'other');
    for (const odd of [null, undefined, 'text', 5, {}]) assert.ok(classifySaveError(odd).message.length > 0);
  });
});

describe('item 18: a stock conflict refreshes ONLY the baselines', () => {
  test('only the reported rows get their real value; every other baseline is untouched and the input is not mutated', () => {
    const original = { 'M|Black': 5, 'L|Black': 3, 'S|Red': 8 }; const copy = { ...original };
    const next = refreshBaseline(original, [{ size: 'M', color: 'Black', current: 2 }], key);
    assert.deepEqual(next, { 'M|Black': 2, 'L|Black': 3, 'S|Red': 8 }); assert.deepEqual(original, copy);
  });
  test('baselineFrom copies a loaded product stock map', () => { const s = { 'M|Black': 1 }; const b = baselineFrom(s); assert.deepEqual(b, s); assert.notEqual(b, s); });
  test('FULL SCENARIO: typed edits survive, and the next save compares against the real current stock', () => {
    // the form was opened when M/Black held 5; the admin typed 9, edited the name and the price
    const typed = { name: 'New name typed by admin', price: '49.90', stock: { 'M|Black': '9', 'L|Black': '3' } };
    let original = { 'M|Black': 5, 'L|Black': 3 };
    const first = buildStockChanges(['M', 'L'], ['Black'], typed.stock, original, key, parse); assert.equal(first[0].expectedStock, 5);
    // the server answers 409: a customer bought 3 meanwhile, so it holds 2
    const failure = classifySaveError(apiError(409, 'Stock changed', [{ field: 'stock', message: 'x', size: 'M', color: 'Black', current: 2 }]));
    assert.equal(failure.kind, 'stock-conflict');
    original = refreshBaseline(original, failure.rows, key);
    // the typed values are exactly what they were (the helper never receives or returns them), and the retry is judged against 2
    assert.deepEqual(typed, { name: 'New name typed by admin', price: '49.90', stock: { 'M|Black': '9', 'L|Black': '3' } });
    assert.deepEqual(buildStockChanges(['M', 'L'], ['Black'], typed.stock, original, key, parse), [{ size: 'M', color: 'Black', stock: 9, expectedStock: 2 }]);
  });
  test('if the admin retypes the real current number there is nothing left to conflict on', () => {
    assert.deepEqual(buildStockChanges(['M'], ['Black'], { 'M|Black': '2' }, { 'M|Black': 2 }, key, parse), []);
  });
});

describe('unsaved-changes detection (item 26)', () => {
  const base = () => ({ name: 'Tee', description: 'A nice tee.', sizeGuide: '', price: '30', salePrice: '', category: 'c1', gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }], stock: { 'M|Black': '5' }, images: ['/a.webp'], isFeatured: false, isActive: true });
  const snap = (f) => formSnapshot(f);
  test('an untouched form is not dirty; a null saved snapshot (still loading) is never dirty', () => { assert.equal(hasUnsavedChanges(snap(base()), snap(base())), false); assert.equal(hasUnsavedChanges(snap(base()), null), false); });
  test('every editable field makes it dirty', () => {
    const edits = [(f) => { f.name = 'Tee 2'; }, (f) => { f.description = 'Other text here.'; }, (f) => { f.sizeGuide = 'M: 96'; }, (f) => { f.price = '31'; }, (f) => { f.salePrice = '20'; }, (f) => { f.category = 'c2'; }, (f) => { f.gender = 'women'; },
      (f) => { f.sizes = ['M', 'L']; }, (f) => { f.colors = [{ name: 'Black', hex: '#111111' }]; }, (f) => { f.stock = { 'M|Black': '6' }; }, (f) => { f.images = ['/a.webp', '/b.webp']; }, (f) => { f.isFeatured = true; }, (f) => { f.isActive = false; }];
    for (const [i, edit] of edits.entries()) { const f = base(); edit(f); assert.equal(hasUnsavedChanges(snap(f), snap(base())), true, `edit ${i}`); }
  });
  test('the order of images matters (first is the cover); stock key order and outer whitespace do not', () => {
    const a = base(); a.images = ['/a.webp', '/b.webp']; const b = base(); b.images = ['/b.webp', '/a.webp']; assert.equal(hasUnsavedChanges(snap(b), snap(a)), true);
    const c = base(); c.stock = { 'L|Black': '1', 'M|Black': '5' }; const d = base(); d.stock = { 'M|Black': '5', 'L|Black': '1' }; assert.equal(snap(c), snap(d));
    const e = base(); e.name = '  Tee  '; assert.equal(hasUnsavedChanges(snap(e), snap(base())), false);
  });
  test('changing something and changing it back is not dirty', () => { const f = base(); f.price = '99'; f.price = '30'; assert.equal(hasUnsavedChanges(snap(f), snap(base())), false); });
});

describe('UploadTracker: cancellation, navigation and cleanup (item 26)', () => {
  test('CANCEL after uploading: every unsaved upload is an orphan to discard', () => {
    const t = new UploadTracker(['/saved.webp']); t.uploaded('/u1.webp'); t.uploaded('/u2.webp'); assert.deepEqual(t.orphans().sort(), ['/u1.webp', '/u2.webp']);
  });
  test('the product\'s saved images are NEVER discardable, even when removed from the form', () => {
    const t = new UploadTracker(['/saved.webp']); assert.equal(t.canDiscard('/saved.webp'), false); assert.equal(t.removed('/saved.webp'), null); assert.ok(!t.orphans().includes('/saved.webp'));
  });
  test('removing an image uploaded in this session discards it at once, and only once', () => {
    const t = new UploadTracker(); t.uploaded('/u1.webp'); assert.equal(t.removed('/u1.webp'), '/u1.webp'); assert.equal(t.removed('/u1.webp'), null); assert.deepEqual(t.orphans(), []);
  });
  test('an image the tracker never saw (somebody else\'s, or typed in) is never discarded', () => { const t = new UploadTracker(); assert.equal(t.removed('/other.webp'), null); assert.equal(t.canDiscard('/other.webp'), false); });
  test('SAVE: kept uploads become protected saved state; uploads that did not make it into the product are orphans', () => {
    const t = new UploadTracker(['/saved.webp']); t.uploaded('/keep.webp'); t.uploaded('/dropped.webp');
    const orphans = t.afterSave(['/saved.webp', '/keep.webp']); assert.deepEqual(orphans, ['/dropped.webp']);
    assert.equal(t.canDiscard('/keep.webp'), false, 'now part of the saved product'); assert.deepEqual(t.orphans(), [], 'closing after the save discards nothing');
  });
  test('an upload also used by ANOTHER product is protected once it is part of this saved state, and the tracker never targets a url it did not upload', () => {
    const t = new UploadTracker(['/shared.webp']); assert.equal(t.removed('/shared.webp'), null); assert.deepEqual(t.afterSave(['/shared.webp']), []);
  });
  test('a failed save changes nothing: the uploads stay tracked so Cancel can still clean up', () => {
    const t = new UploadTracker(); t.uploaded('/u1.webp'); /* save failed: afterSave is not called */ assert.deepEqual(t.orphans(), ['/u1.webp']);
  });
  test('reloading the latest version re-protects the freshly loaded images', () => {
    const t = new UploadTracker(['/a.webp']); t.uploaded('/u1.webp'); t.markSaved(['/a.webp', '/u1.webp']); assert.equal(t.canDiscard('/u1.webp'), false); assert.deepEqual(t.orphans(), []);
  });
});

describe('ProductForm wiring', () => {
  const src = fs.readFileSync(new URL('../src/pages/admin/ProductForm.tsx', import.meta.url), 'utf8');
  const catchBlock = src.slice(src.indexOf('} catch (err) {\n      const failure = classifySaveError(err);'), src.indexOf('} finally { setBusy(false); }'));
  test('a save is ONE atomic request carrying expectedRevision and stockChanges (no separate stock call any more)', () => {
    assert.match(src, /updateProduct\(id!, \{[^}]*expectedRevision: revision[^}]*stockChanges/s); assert.doesNotMatch(src, /adminService\.setStock\(/);
  });
  test('the stock-conflict branch never resets the form: no setForm, no reload, only the baseline is refreshed', () => {
    const branch = catchBlock.slice(catchBlock.indexOf("failure.kind === 'stock-conflict'"), catchBlock.indexOf("failure.kind === 'product-conflict'"));
    assert.ok(branch.length > 100); assert.doesNotMatch(branch, /setForm\(|product\.reload\(|navigate\(/); assert.match(branch, /setOriginal\(next\)/); assert.match(branch, /refreshBaseline\(/);
  });
  test('no failure branch reloads the product by itself: only the explicit "Load the latest version" button does', () => {
    assert.doesNotMatch(catchBlock, /product\.reload\(/); assert.equal((src.match(/product\.reload\(\)/g) ?? []).filter(Boolean).length >= 1, true); assert.match(src, /Load the latest version \(discards my changes\)/);
  });
  test('leaving is guarded: in-app navigation via useBlocker, refresh/close via beforeunload, released once saved', () => {
    assert.match(src, /useBlocker\(/); assert.match(src, /addEventListener\('beforeunload', warn\)/); assert.match(src, /leaving\.current = true/); assert.match(src, /window\.confirm\(LEAVE_MESSAGE\)/);
    assert.ok(src.indexOf('leaving.current = true') < src.indexOf("navigate('/admin/products')"), 'released BEFORE navigating after a save');
  });
  test('uploads are tracked, discarded on removal and on close, and a successful save keeps the saved ones', () => {
    assert.match(src, /tracker\.current\.uploaded\(url\)/); assert.match(src, /tracker\.current\.removed\(url\)/); assert.match(src, /discard\(tracker\.current\.orphans\(\)\)/); assert.match(src, /discard\(tracker\.current\.afterSave\(/);
  });
  test('the app uses a data router (required by useBlocker), created inside the component and not at import time', () => {
    const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.match(app, /createBrowserRouter\(\[\{ path: '\*', element: <Root \/> \}\]\)/); assert.match(app, /useState\(\(\) => createBrowserRouter/); assert.match(app, /<RouterProvider router=\{router\} \/>/); assert.doesNotMatch(app, /<BrowserRouter>/);
  });
});

describe('ProductForm renders', () => {
  const Stub = () => null;
  function render() {
    const mod = loadTsx('pages/admin/ProductForm.tsx', {
      'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children), useNavigate: () => () => {}, useParams: () => ({}), useBlocker: () => ({ state: 'unblocked' }) },
      '../../services/admin': { adminService: { categories: async () => [], product: async () => null, uploadImage: async () => ({}), discardUpload: async () => ({}) } },
      '../../hooks/useAsync': { useAsync: () => ({ data: null, loading: false, error: null, reload() {} }) }, '../../hooks/useDocumentTitle': { useDocumentTitle: () => {} },
      '../../context/ToastContext': { useToast: () => ({ toast: () => {} }) }, '../../services/http': { ApiClientError: class extends Error {} },
      '../../hooks/useShopConfig': { useShopConfig: () => ({ currencySymbol: '$' }) }, '../../utils/productImage': { productImage: () => ({ src: '/x.webp' }) },
      '../../components/Field': { __esModule: true, default: ({ label }) => h('label', null, label) }, '../../components/ErrorState': { __esModule: true, default: Stub }, '../../components/Img': { __esModule: true, default: Stub },
    });
    return renderToStaticMarkup(h(mod.default));
  }
  test('the new-product form mounts with the router guard in place, no conflict banner, and a Cancel link', () => {
    const html = render(); assert.match(html, /New product/); assert.match(html, /Create product/); assert.match(html, /href="\/admin\/products"[^>]*>Cancel</); assert.ok(!html.includes('Load the latest version'));
  });
});
