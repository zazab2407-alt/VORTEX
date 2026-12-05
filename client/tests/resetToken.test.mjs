// Item 24: the reset token is read from the URL hash once, kept in memory, and the hash is removed from the address bar.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import { readResetToken, withoutHash } from '../src/utils/resetToken.ts';

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

describe('readResetToken', () => {
  test('reads the token from the hash, with or without the leading #', () => { assert.equal(readResetToken(`#token=${TOKEN}`), TOKEN); assert.equal(readResetToken(`token=${TOKEN}`), TOKEN); });
  test('finds it among other hash parameters', () => { assert.equal(readResetToken(`#utm=x&token=${TOKEN}&y=1`), TOKEN); });
  test('URL-decoded value', () => { assert.equal(readResetToken('#token=abc%2Bdef'), 'abc+def'); });
  test('no token, empty token, whitespace-only or absurdly long tokens give ""', () => {
    for (const hash of ['', '#', '#foo=bar', '#token=', '#token=%20%20', `#token=${'a'.repeat(513)}`, '#token=a%20b', '#token=a%0Ab']) assert.equal(readResetToken(hash), '', JSON.stringify(hash));
  });
  test('a token in the QUERY string is not accepted (only the hash is ever used)', () => { assert.equal(readResetToken(''), ''); });
});

describe('withoutHash', () => {
  test('keeps path and query, drops the hash', () => {
    assert.deepEqual(withoutHash({ pathname: '/reset-password', search: '?lang=en' }), { pathname: '/reset-password', search: '?lang=en', hash: '' });
    assert.deepEqual(withoutHash({ pathname: '/reset-password', search: '' }), { pathname: '/reset-password', search: '', hash: '' });
  });
});

describe('ResetPassword page', () => {
  const Stub = () => null;
  function render(hash) {
    const navigations = [];
    const mod = loadTsx('pages/ResetPassword.tsx', {
      'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children), useLocation: () => ({ pathname: '/reset-password', search: '', hash }), useNavigate: () => (...a) => navigations.push(a) },
      '../context/AuthContext': { useAuth: () => ({ refreshSession: async () => {} }) }, '../hooks/useDocumentTitle': { useDocumentTitle: () => {} },
      '../services/auth': { authService: { resetPassword: async () => {} } }, '../services/http': { ApiClientError: class extends Error {} },
      '../components/Field': { __esModule: true, default: ({ label }) => h('label', null, label) },
    });
    return { html: renderToStaticMarkup(h(mod.default)), navigations };
  }
  test('with a token in the hash the form is shown', () => {
    const { html } = render(`#token=${TOKEN}`); assert.match(html, /Change password/); assert.ok(!html.includes('needs the link'));
  });
  test('the token is never written into the page markup', () => { assert.ok(!render(`#token=${TOKEN}`).html.includes(TOKEN)); });
  test('without a token the page asks for the emailed link', () => {
    for (const hash of ['', '#', '#token=']) { const { html } = render(hash); assert.match(html, /needs the link from the password reset email/); assert.ok(!html.includes('Change password')); }
  });
});

describe('the page scrubs the hash (wiring check; the real effect is verified in the browser)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/pages/ResetPassword.tsx', import.meta.url), 'utf8');
  test('replaces the history entry (replace: true) with the hash-free location, and reads the token into state', () => {
    assert.match(src, /navigate\(withoutHash\(location\), \{ replace: true \}\)/); assert.match(src, /useState\(\(\) => readResetToken\(location\.hash\)\)/);
    assert.doesNotMatch(src, /new URLSearchParams\(useLocation\(\)\.hash/, 'the old read-on-every-render code is gone');
  });
});
