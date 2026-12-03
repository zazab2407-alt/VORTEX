import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';

const Field = loadTsx('components/Field.tsx').default;
const render = (...fields) => renderToStaticMarkup(h('div', null, ...fields.map((p, key) => h(Field, { key, ...p }))));
const attr = (html, tag, name) => [...html.matchAll(new RegExp(`<${tag}\\b[^>]*?\\s${name}="([^"]*)"`, 'g'))].map((m) => m[1]);

test('a caller id is used by both the label and the input', () => {
  const html = render({ id: 'co-email', label: 'Email' });
  assert.deepEqual(attr(html, 'label', 'for'), ['co-email']);
  assert.deepEqual(attr(html, 'input', 'id'), ['co-email']);
});

test('a caller id is used by the label of a textarea', () => {
  const html = render({ id: 'co-notes', label: 'Notes', multiline: true });
  assert.deepEqual(attr(html, 'label', 'for'), ['co-notes']);
  assert.deepEqual(attr(html, 'textarea', 'id'), ['co-notes']);
});

test('without an id, each field gets its own id and its label points to it', () => {
  const html = render({ label: 'First' }, { label: 'Second' });
  const ids = attr(html, 'input', 'id');
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.every(Boolean));
  assert.deepEqual(attr(html, 'label', 'for'), ids);
});

test('error and hint descriptions follow the caller id', () => {
  const withError = render({ id: 'co-city', label: 'City', error: 'Please enter your city', hint: 'ignored' });
  assert.match(withError, /aria-describedby="co-city-err"/);
  assert.match(withError, /<p id="co-city-err" role="alert"/);
  assert.match(withError, /aria-invalid="true"/);
  const withHint = render({ id: 'co-city', label: 'City', hint: 'Where you live' });
  assert.match(withHint, /aria-describedby="co-city-hint"/);
  assert.match(withHint, /<p id="co-city-hint"/);
});

test('other input props are still passed through', () => {
  const html = render({ label: 'Email', type: 'email', autoComplete: 'email', maxLength: 50, name: 'email' });
  assert.match(html, /type="email"/);
  assert.match(html, /autoComplete="email"/i);
  assert.match(html, /maxLength="50"/i);
  assert.match(html, /name="email"/);
});
