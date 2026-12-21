// Forgot password (three steps: email, emailed code, new password). Renders the page without a browser and checks the wiring that matters:
// nothing is stored in the browser, the page uses the shared code input, the server endpoints are the ones the backend exposes, and the
// old link-based page is gone. The full journey against the real server is covered by the server test suite.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';

const src = (rel) => fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

function renderPage() {
  const mod = loadTsx('pages/ForgotPassword.tsx', {
    'react-router-dom': { Link: ({ to, children }) => h('a', { href: to }, children) },
    '../hooks/useDocumentTitle': { useDocumentTitle: () => {} },
    '../services/auth': { authService: { forgotPassword: async () => ({ codeLength: 6, expiresInSeconds: 600, resendInSeconds: 60 }), verifyResetCode: async () => ({ resetToken: 't', expiresInSeconds: 600 }), resetPassword: async () => {} } },
    '../services/http': { ApiClientError: class extends Error {} },
    '../components/Field': { __esModule: true, default: ({ label }) => h('label', null, label) },
    '../components/OtpInput': { __esModule: true, default: () => h('div', { 'data-otp': 'true' }) },
  });
  return renderToStaticMarkup(h(mod.default));
}

describe('forgot password: the first step (email)', () => {
  test('starts with the email step and asks for a code, not a link', () => {
    const html = renderPage();
    assert.match(html, /Forgot password/);
    assert.match(html, /Send me a code/);
    assert.match(html, /6-digit code/);
    assert.doesNotMatch(html, /reset link|link to choose|Send reset link/i, 'no link wording remains');
  });

  test('no password fields are shown before a code has been checked', () => {
    const html = renderPage();
    assert.doesNotMatch(html, /New password/);
    assert.doesNotMatch(html, /Confirm new password/);
  });

  test('the page offers a way back to log in', () => {
    assert.match(renderPage(), /Back to log in/);
  });
});

describe('forgot password: nothing is kept in the browser', () => {
  test('the page never touches localStorage or sessionStorage (code, reset token and passwords stay in memory)', () => {
    const page = src('pages/ForgotPassword.tsx');
    assert.doesNotMatch(page, /localStorage|sessionStorage/, 'no browser storage');
    assert.doesNotMatch(page, /document\.cookie/, 'no cookie written by the page');
  });

  test('the reset token is held in component state only and is cleared once it has been used', () => {
    const page = src('pages/ForgotPassword.tsx');
    assert.match(page, /const \[resetToken, setResetToken\] = useState\(''\)/);
    assert.match(page, /setResetToken\(''\); setForm\(\{ password: '', confirm: '' \}\);/, 'cleared on success');
  });
});

describe('forgot password: the wiring matches the backend', () => {
  test('uses the server endpoints: request, verify, and the reset', () => {
    const svc = src('services/auth.ts');
    assert.match(svc, /'POST', '\/auth\/forgot-password', \{ email \}/);
    assert.match(svc, /'POST', '\/auth\/forgot-password\/verify', \{ email, otp \}/);
    assert.match(svc, /'POST', '\/auth\/reset-password', \{ token, password \}/);
  });

  test('the code is entered with the shared six-box input (paste, keyboard and autofill support)', () => {
    const page = src('pages/ForgotPassword.tsx');
    assert.match(page, /import OtpInput from '\.\.\/components\/OtpInput'/);
    assert.match(page, /<OtpInput /);
  });

  test('failures use the shared, generic classification, and the password step rejects 72+ bytes like the server', () => {
    const page = src('pages/ForgotPassword.tsx');
    assert.match(page, /classifyVerifyFailure\(/);
    assert.match(page, /const MAX_PASSWORD_BYTES = 72;/);
    assert.match(page, /new TextEncoder\(\)\.encode\(value\)\.length/, 'measured in bytes, not characters');
    assert.match(page, /Password is too long \(max 72 characters\)/);
  });

  test('a rejected reset token tells the customer to start again, with no further attempt', () => {
    const page = src('pages/ForgotPassword.tsx');
    assert.match(page, /setTokenDead\(true\)/);
    assert.match(page, /disabled=\{busy \|\| tokenDead\}/);
  });

  test('the countdowns come from the server answer, and resend is blocked until the cooldown ends', () => {
    const page = src('pages/ForgotPassword.tsx');
    assert.match(page, /resendInSeconds/);
    assert.match(page, /disabled=\{resendIn > 0 \|\| resendBusy\}/);
  });
});

describe('forgot password: routing and the old page', () => {
  test('the old link page and its reset-token utilities have been removed', () => {
    for (const gone of ['pages/ResetPassword.tsx', 'utils/resetToken.ts']) {
      assert.equal(fs.existsSync(new URL(`../src/${gone}`, import.meta.url)), false, `${gone} still exists`);
    }
  });

  test('the old reset address redirects to the new flow instead of showing anything', () => {
    const app = src('App.tsx');
    assert.doesNotMatch(app, /ResetPassword/, 'no reference to the old page');
    assert.match(app, /path="reset-password" element=\{<Navigate to="\/forgot-password" replace \/>\}/);
    assert.match(app, /path="forgot-password" element=\{<ForgotPassword \/>\}/);
  });
});
