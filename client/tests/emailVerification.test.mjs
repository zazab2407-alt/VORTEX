// Issue #13, storefront side: registration never signs anyone in, the confirmation page only acts on a button press, and the token
// handling is safe. Pure helpers are tested directly; pages are checked by their source because Node tests do not render React.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMAIL_NOT_VERIFIED_CODE, needsEmailConfirmation, tokenFromHash, VERIFY_LINK_HOURS } from '../src/utils/emailVerification.ts';
import { PRIVATE_ROOTS, routeSeo } from '../src/utils/seo.ts';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const TOKEN = 'abcDEF0123456789_-abcDEF0123456789_-xyz';

describe('tokenFromHash', () => {
  test('reads the token from the URL fragment', () => {
    assert.equal(tokenFromHash(`#token=${TOKEN}`), TOKEN);
    assert.equal(tokenFromHash(`token=${TOKEN}`), TOKEN);
    assert.equal(tokenFromHash(`#other=1&token=${TOKEN}`), TOKEN);
  });
  test('anything missing, too short, too long or with odd characters counts as no token', () => {
    for (const h of ['', '#', '#token=', '#token=short', `#token=${'a'.repeat(201)}`, '#token=<script>alert(1)</script>aaaaaaaaaaaaaaaaaaaa', '#token=aaaa aaaaaaaaaaaaaaaaaaaaaaaa', '#tok=abc', `#token=${TOKEN}%00`]) {
      assert.equal(tokenFromHash(h), '', JSON.stringify(h));
    }
  });
  test('a token in the query string is NOT accepted (the link uses the fragment, which never reaches a server log)', () => {
    assert.equal(tokenFromHash(`?token=${TOKEN}`), '');
  });
});

describe('needsEmailConfirmation', () => {
  test('only a 403 that carries the EMAIL_NOT_VERIFIED code', () => {
    const coded = [{ field: 'code', message: EMAIL_NOT_VERIFIED_CODE }];
    assert.equal(needsEmailConfirmation(403, coded), true);
    assert.equal(needsEmailConfirmation(401, coded), false);
    assert.equal(needsEmailConfirmation(403, undefined), false);
    assert.equal(needsEmailConfirmation(403, [{ field: 'code', message: 'OTHER' }]), false);
    assert.equal(needsEmailConfirmation(403, [{ field: 'email', message: EMAIL_NOT_VERIFIED_CODE }]), false);
  });
  test('the code and the link lifetime match the server', () => {
    const server = readFileSync(new URL('../../server/src/controllers/authController.js', import.meta.url), 'utf8');
    assert.match(server, new RegExp(`EMAIL_NOT_VERIFIED_CODE = '${EMAIL_NOT_VERIFIED_CODE}'`));
    const service = readFileSync(new URL('../../server/src/services/emailVerification.js', import.meta.url), 'utf8');
    assert.match(service, new RegExp(`VERIFY_TOKEN_HOURS = ${VERIFY_LINK_HOURS}\\b`));
  });
});

describe('registration no longer signs anyone in', () => {
  test('the auth context does not set the user after registering, and register returns nothing', () => {
    const ctx = read('context/AuthContext.tsx');
    assert.match(ctx, /register: \(name: string, email: string, password: string\) => Promise<void>/);
    const line = ctx.split('\n').find((l) => l.includes('const register = useCallback'));
    assert.ok(line, 'register is defined');
    assert.doesNotMatch(line, /setUserState/);
  });
  test('the auth service returns nothing from register and uses the verification endpoints', () => {
    const svc = read('services/auth.ts');
    assert.match(svc, /async register\([^)]*\): Promise<void>/);
    assert.match(svc, /'POST', '\/auth\/verify-email'/);
    assert.match(svc, /'POST', '\/auth\/resend-verification'/);
  });
  test('the register page shows a "check your email" step and never says whether the address was new', () => {
    const page = read('pages/Register.tsx');
    assert.match(page, /Check your email/);
    assert.doesNotMatch(page, /navigate\(|toast\(|useNavigate|useToast/, 'no welcome toast or redirect as if signed in');
    assert.doesNotMatch(page, /already (registered|in use|exists|taken)|in use/i);
    assert.match(page, /setForm\(\(f\) => \(\{ \.\.\.f, password: '', confirm: '' \}\)\)/, 'the password is dropped from page state once sent');
  });
  test('the login page offers a new link only after the 403 confirmation answer', () => {
    const page = read('pages/Login.tsx');
    assert.match(page, /needsEmailConfirmation\(err\.status, err\.fieldErrors\)/);
    assert.match(page, /unconfirmed && \(/);
  });
});

describe('the confirmation page', () => {
  const page = read('pages/VerifyEmail.tsx');
  test('does nothing on load: the one-time link is used only when the customer presses the button', () => {
    assert.doesNotMatch(page, /useEffect/);
    assert.match(page, /onClick=\{confirm\}/);
    assert.match(page, /authService\.verifyEmail\(token\)/);
  });
  test('reads the token from the fragment only, and does not sign anyone in', () => {
    assert.match(page, /tokenFromHash\(useLocation\(\)\.hash\)/);
    assert.doesNotMatch(page, /useSearchParams|location\.search|setUser|refreshSession|login\(/);
  });
  test('the route exists and is kept out of search engines', () => {
    assert.match(read('App.tsx'), /<Route path="verify-email" element=\{<VerifyEmail \/>\} \/>/);
    assert.ok(PRIVATE_ROOTS.includes('/verify-email'));
    assert.equal(routeSeo('/verify-email').index, false);
  });
});
