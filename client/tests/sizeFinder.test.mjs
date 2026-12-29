// Size Finder: units, field checks, steps, on-device memory, the admin form, and what the screens contain.
// Opening, moving between steps, keyboard and mobile are checked in a real browser by e2e/sizefinder.e2e.mjs. Ranges here are fictional.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';

const u = loadTsx('utils/sizeFinder.ts');
const f = loadTsx('utils/sizeChartForm.ts');
const cm = { length: 'cm', weight: 'kg' }; const imperial = { length: 'in', weight: 'lb' };
const near = (a, b, d = 0.1) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`);
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; };

describe('units', () => {
  test('cm to ft/in and kg to lb and back keep the same body', () => {
    const inImperial = u.convertEntries({ height: '180', chest: '98', weight: '75' }, cm, imperial);
    assert.equal(inImperial.heightFt, '5'); near(Number(inImperial.heightIn), 10.9); near(Number(inImperial.chest), 38.6); near(Number(inImperial.weight), 165.3);
    const back = u.convertEntries(inImperial, imperial, cm);
    near(Number(back.height), 180, 0.3); near(Number(back.chest), 98, 0.2); near(Number(back.weight), 75);
  });
  test('the request carries numbers in the chosen units, feet and inches as inches', () => {
    const body = u.requestMeasurements(['height', 'weight', 'chest'], { heightFt: '5', heightIn: '11', weight: '165', chest: '38,5' }, imperial);
    near(body.height, 71); near(body.weight, 165); near(body.chest, 38.5);
    assert.deepEqual(u.requestMeasurements(['chest', 'waist'], { chest: '', waist: ' ' }, cm), {});
  });
});

describe('checks and steps', () => {
  test('empty is allowed; text and impossible values are explained', () => {
    assert.equal(u.fieldError('chest', {}, cm), null);
    assert.equal(u.fieldError('chest', { chest: '98' }, cm), null);
    assert.equal(u.fieldError('chest', { chest: 'abc' }, cm), 'Enter a number');
    assert.match(u.fieldError('chest', { chest: '980' }, cm), /looks wrong/);
    assert.match(u.fieldError('chest', { chest: '98' }, imperial), /looks wrong/, 'centimetres typed as inches');
  });
  test('only the steps the chart needs', () => {
    assert.deepEqual(u.stepsFor(['waist', 'hip', 'inseam']), ['intro', 'body', 'fit', 'result']);
    assert.deepEqual(u.stepsFor(['chest', 'height']), ['intro', 'basics', 'body', 'fit', 'result']);
  });
});

describe('optional memory on the device', () => {
  test('saved per account, merged, and deletable', () => {
    const s = memory(); const mine = u.storageKey('a1');
    assert.notEqual(mine, u.storageKey(null));
    assert.equal(u.loadSaved(mine, s), null);
    u.saveFit(mine, { values: { chest: 98 }, units: cm, fit: 'slim' }, s);
    u.saveFit(mine, { values: { waist: 82 }, units: imperial, fit: 'regular' }, s);
    assert.deepEqual(u.loadSaved(mine, s).values, { chest: 98, waist: 82 });
    u.deleteSaved(mine, s); assert.equal(s.m.size, 0);
  });
  test('damaged or blocked storage is harmless', () => {
    const s = memory(); s.setItem('k', '{not json');
    assert.equal(u.loadSaved('k', s), null);
    const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
    assert.equal(u.saveFit('k', { values: {}, units: cm, fit: 'regular' }, blocked), false); u.deleteSaved('k', blocked);
  });
});

describe('admin form', () => {
  const draft = { ...f.EMPTY_DRAFT, name: 'Tee', measurements: { chest: { required: true, instructions: '' } }, sizes: [{ label: 'M', ranges: { chest: { min: '95', max: '101' } } }] };
  test('becomes the API body and passes', () => {
    assert.equal(f.draftProblems(draft), null);
    assert.deepEqual(f.draftToInput(draft).sizes, [{ label: 'M', ranges: { chest: { min: 95, max: 101 } } }]);
    assert.equal(f.draftToInput(draft).category, null);
  });
  test('problems are found before sending', () => {
    assert.match(f.draftProblems({ ...draft, sizes: [{ label: 'M', ranges: { chest: { min: '101', max: '95' } } }] }), /greater than/);
    assert.match(f.draftProblems({ ...draft, sizes: [draft.sizes[0], draft.sizes[0]] }), /twice/);
    assert.match(f.draftProblems({ ...draft, sizes: [] }), /at least one size/);
    assert.match(f.draftProblems({ ...draft, measurements: { height: { required: false, instructions: '' } } }), /body measurement/);
  });
});

describe('screens', () => {
  const chart = { name: 'Tee', brand: '', sizeSystem: '', unit: 'cm', measurements: [{ key: 'chest', required: true, instructions: '' }], sizes: [{ label: 'M', ranges: { chest: { min: 95, max: 101 } } }], fitNotes: '', fits: ['regular'] };
  const hooks = { '../hooks/useDialogFocus': { useDialogFocus() {} }, '../services/sizeFinder': { sizeFinderService: {} } };
  test('the drawer opens on the introduction, as a labelled modal dialog with a close button', () => {
    const Finder = loadTsx('components/SizeFinder.tsx', hooks).default;
    const html = renderToStaticMarkup(h(Finder, { productId: 'p', chart, color: null, onSelect() {}, onClose() {} }));
    assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="sf-title"/);
    assert.match(html, /Find Your Perfect Fit/); assert.match(html, /Get Started/); assert.match(html, /aria-label="Close size finder"/);
    assert.match(html, /don&#x27;t store them on our servers/);
    assert.doesNotMatch(html, /accura|artificial intelligence/i);
  });
  test('the size chart is a real table with headers', () => {
    const Table = loadTsx('components/SizeChartTable.tsx').default;
    const html = renderToStaticMarkup(h(Table, { chart }));
    assert.match(html, /<th scope="col"[^>]*>Chest \(cm\)/); assert.match(html, /95–101/);
  });
  const entry = (data, error) => renderToStaticMarkup(h(loadTsx('components/SizeFinderEntry.tsx', {
    '../hooks/useAsync': { useAsync: () => ({ data, error, loading: false, reload() {} }) }, '../context/AuthContext': { useAuth: () => ({ user: null }) }, '../services/sizeFinder': { sizeFinderService: {} },
  }).default, { productId: 'p', slug: 's', color: null, onSelect() {} }));
  test('the button appears only with a chart; otherwise the page says why or stays quiet; errors can be retried', () => {
    assert.match(entry({ available: true, chart }), /Find My Size/);
    assert.match(entry({ available: false, reason: 'no_chart' }), /isn&#x27;t available for this product yet/);
    assert.equal(entry({ available: false, reason: 'one_size' }), '');
    assert.equal(entry(null), '');
    assert.match(entry(null, new Error('x')), /Try again/);
  });
  test('the product page only selects a size: the cart is still added in one place', () => {
    const pd = fs.readFileSync(new URL('../src/pages/ProductDetail.tsx', import.meta.url), 'utf8');
    assert.match(pd, /<SizeFinderEntry [^>]*onSelect=\{pickSize\}/);
    assert.equal((pd.match(/cart\.addItem\(/g) ?? []).length, 1);
  });
});
