// Registration with a 6-digit emailed code, storefront side. Pure helpers are tested directly; pages and the component are checked by
// their source because Node tests do not render React.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { EMAIL_NOT_VERIFIED_CODE, needsEmailConfirmation } from '../src/utils/emailVerification.ts';
import {
  applyOtpInput, classifyVerifyFailure, digitsOnly, formatCountdown, isCompleteCode, OTP_FAILURE_MESSAGE, OTP_LENGTH, secondsLeft,
} from '../src/utils/registrationOtp.ts';
import { PRIVATE_ROOTS, routeSeo } from '../src/utils/seo.ts';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

describe('digitsOnly / isCompleteCode', () => {
  test('keeps digits only, at most six', () => {
    assert.equal(digitsOnly('123 456'), '123456');
    assert.equal(digitsOnly('12-34-56'), '123456');
    assert.equal(digitsOnly('abc'), '');
    assert.equal(digitsOnly('1234567890'), '123456');
    assert.equal(digitsOnly('１２３４５６'), '', 'full-width digits are not accepted: the server would refuse them');
  });
  test('a code is complete with exactly six digits', () => {
    assert.equal(OTP_LENGTH, 6);
    for (const ok of ['000000', '123456', '048213']) assert.equal(isCompleteCode(ok), true, ok);
    for (const bad of ['', '12345', '1234567', '12345a', ' 12345', '12 456']) assert.equal(isCompleteCode(bad), false, JSON.stringify(bad));
  });
  test('the length matches the server', () => {
    const server = readFileSync(new URL('../../server/src/services/registrationOtp.js', import.meta.url), 'utf8');
    assert.match(server, new RegExp(`OTP_LENGTH = ${OTP_LENGTH}\\b`));
    assert.match(server, /OTP_TTL_MINUTES = 10\b/);
    assert.match(server, /OTP_RESEND_SECONDS = 60\b/);
  });
});

describe('applyOtpInput', () => {
  test('typing digits one after another builds the code', () => {
    let v = '';
    for (const [i, d] of ['4', '8', '2', '1', '3', '0'].entries()) v = applyOtpInput(v, i, d);
    assert.equal(v, '482130');
  });
  test('non-digits are ignored', () => {
    assert.equal(applyOtpInput('12', 2, 'x'), '12');
    assert.equal(applyOtpInput('12', 2, ' '), '12');
  });
  test('deleting a digit removes it and closes the gap', () => {
    assert.equal(applyOtpInput('123456', 2, ''), '12456');
    assert.equal(applyOtpInput('1', 0, ''), '');
    assert.equal(applyOtpInput('', 0, ''), '');
  });
  test('typing over a filled box replaces that digit (the browser reports two characters)', () => {
    assert.equal(applyOtpInput('123456', 2, '93'), '129456', 'typed before the old digit');
    assert.equal(applyOtpInput('123456', 2, '39'), '129456', 'typed after the old digit');
    assert.equal(applyOtpInput('123456', 2, '33'), '123456', 'the same digit again');
    assert.equal(applyOtpInput('123456', 0, '7'), '723456');
  });
  test('a pasted or auto-filled code (spaces, dashes and all) fills every box, wherever the cursor was', () => {
    assert.equal(applyOtpInput('', 0, '123456'), '123456');
    assert.equal(applyOtpInput('12', 4, '123 456'), '123456');
    assert.equal(applyOtpInput('', 0, '048-213'), '048213');
    assert.equal(applyOtpInput('999999', 3, '482130'), '482130', 'a full paste replaces what was there');
    assert.equal(applyOtpInput('', 0, 'Your code is 482130.'), '482130');
  });
  test('a partial paste fills from the box it was pasted into and never goes past six digits', () => {
    assert.equal(applyOtpInput('12', 2, '345'), '12345');
    assert.equal(applyOtpInput('1234', 4, '5678'), '123456');
    assert.equal(applyOtpInput('', 0, '123'), '123');
  });
  test('typing into a box far to the right fills the first empty box, so the code stays contiguous', () => {
    assert.equal(applyOtpInput('12', 5, '9'), '129');
  });
  test('the result is always digits only and never longer than six', () => {
    for (const [v, i, raw] of [['', 0, '9999999999'], ['123456', 5, '77'], ['12', 1, '٣٤٥'], ['12', 1, '<b>5</b>']]) {
      const r = applyOtpInput(v, i, raw); assert.match(r, /^\d{0,6}$/, JSON.stringify([v, i, raw]));
    }
  });
});

describe('countdown helpers', () => {
  test('secondsLeft rounds up and never goes negative', () => {
    assert.equal(secondsLeft(10_000, 0), 10); assert.equal(secondsLeft(10_000, 9_001), 1); assert.equal(secondsLeft(10_000, 10_000), 0); assert.equal(secondsLeft(10_000, 20_000), 0);
  });
  test('formatCountdown', () => {
    assert.equal(formatCountdown(600), '10:00'); assert.equal(formatCountdown(125), '2:05'); assert.equal(formatCountdown(59), '0:59'); assert.equal(formatCountdown(0), '0:00');
  });
});

describe('classifyVerifyFailure', () => {
  test('the page says "expired" only when ITS OWN clock says so; the server gives one answer for every failure', () => {
    assert.equal(classifyVerifyFailure(400, false), 'invalid');
    assert.equal(classifyVerifyFailure(400, true), 'expired');
    assert.equal(classifyVerifyFailure(0, false), 'network');
    assert.equal(classifyVerifyFailure(429, false), 'rate');
    assert.equal(classifyVerifyFailure(503, false), 'unavailable');
    assert.equal(classifyVerifyFailure(500, false), 'unavailable');
  });
  test('every state has a message, and none of them says whether the address exists', () => {
    for (const k of ['invalid', 'expired', 'network', 'rate', 'unavailable']) assert.ok(OTP_FAILURE_MESSAGE[k].length > 20, k);
    for (const m of Object.values(OTP_FAILURE_MESSAGE)) assert.doesNotMatch(m, /no account|not registered|already (registered|exists|in use)/i);
  });
});

describe('needsEmailConfirmation', () => {
  test('only a 403 that carries the EMAIL_NOT_VERIFIED code', () => {
    const coded = [{ field: 'code', message: EMAIL_NOT_VERIFIED_CODE }];
    assert.equal(needsEmailConfirmation(403, coded), true);
    assert.equal(needsEmailConfirmation(401, coded), false);
    assert.equal(needsEmailConfirmation(403, undefined), false);
    assert.equal(needsEmailConfirmation(403, [{ field: 'code', message: 'OTHER' }]), false);
  });
  test('the code matches the server', () => {
    const server = readFileSync(new URL('../../server/src/controllers/authController.js', import.meta.url), 'utf8');
    assert.match(server, new RegExp(`EMAIL_NOT_VERIFIED_CODE = '${EMAIL_NOT_VERIFIED_CODE}'`));
  });
});

describe('the services', () => {
  const svc = read('services/auth.ts');
  test('register returns the challenge, does not sign in, and the code endpoints exist', () => {
    assert.match(svc, /async register\([^)]*\): Promise<RegistrationChallenge>/);
    assert.match(svc, /'POST', '\/auth\/register\/verify'/);
    assert.match(svc, /'POST', '\/auth\/register\/resend'/);
  });
  test('the link endpoints are gone', () => {
    assert.doesNotMatch(svc, /verify-email|resend-verification|verifyEmail|resendVerification/);
  });
  test('the auth context does not set the user after registering', () => {
    const ctx = read('context/AuthContext.tsx');
    assert.match(ctx, /register: \(name: string, email: string, password: string\) => Promise<RegistrationChallenge>/);
    const line = ctx.split('\n').find((l) => l.includes('const register = useCallback'));
    assert.ok(line, 'register is defined'); assert.doesNotMatch(line, /setUserState/);
  });
});

const svc2 = () => read('services/auth.ts');

describe('the registration page', () => {
  const page = read('pages/Register.tsx');
  test('shows a code screen with the address, instead of redirecting anywhere', () => {
    assert.match(page, /Verify your email/);
    assert.match(page, /\{challenge\.email\}/);
    assert.doesNotMatch(page, /useNavigate|navigate\(|toast\(|useToast|window\.location|href=/, 'no redirect, no welcome toast, no outside link');
  });
  test('the account is not treated as created until the server accepted the code, and nobody is signed in', () => {
    assert.match(page, /await authService\.verifyRegistration\(challenge\.email, code, form\.password\); setVerified\(true\)/);
    assert.match(svc2(), /verifyRegistration\(email: string, otp: string, password: string\)/, 'the password travels with the code, so ownership and password are verified together');
    assert.doesNotMatch(page, /setUser|refreshSession|login\(/);
  });
  test('Verify needs six digits and is blocked while verifying or after the code expired', () => {
    assert.match(page, /disabled=\{verifying \|\| !isCompleteCode\(code\) \|\| expired\}/);
  });
  test('the page shows loading, invalid, expired, network and success states', () => {
    for (const re of [/Verifying\.\.\./, /OTP_FAILURE_MESSAGE\[failure\]/, /OTP_FAILURE_MESSAGE\.expired/, /classifyVerifyFailure\(/, /Email verified/]) assert.match(page, re);
  });
  test('resend has a visible countdown and is disabled until it is over', () => {
    assert.match(page, /Send a new code in \$\{resendIn\}s/);
    assert.match(page, /disabled=\{resendIn > 0 \|\| resendBusy\}/);
    assert.match(page, /if \(!challenge \|\| resendIn > 0 \|\| resendBusy\) return;/);
    assert.match(page, /setInterval/); assert.match(page, /clearInterval/);
  });
  test('going back keeps everything typed; the password lives in page memory only and is dropped once verification succeeds', () => {
    assert.match(page, /const backToForm = \(\) => \{ setChallenge\(null\);/);
    assert.doesNotMatch(page.slice(page.indexOf('const backToForm')).split('\n')[0], /setForm\(/, 'the form values are left alone');
    assert.match(page, /setVerified\(true\); setForm\(\(f\) => \(\{ \.\.\.f, password: '', confirm: '' \}\)\)/);
    assert.doesNotMatch(page, /localStorage|sessionStorage|useLocalStorage/, 'the password is never written to browser storage');
  });
  test('never says whether the address was new', () => {
    assert.doesNotMatch(page, /already (registered|in use|exists|taken)|in use/i);
  });
  test('a wrong code clears the boxes; a network failure keeps what was typed so it can be retried', () => {
    assert.match(page, /if \(!\(err instanceof ApiClientError\) \|\| err\.status === 400\) setCode\(''\)/);
  });
});

describe('the code input', () => {
  const src = read('components/OtpInput.tsx');
  test('is built for paste, autofill, keyboard and phones', () => {
    assert.match(src, /autoComplete=\{i === 0 \? 'one-time-code' : 'off'\}/);
    assert.match(src, /inputMode="numeric"/); assert.match(src, /pattern="\[0-9\]\*"/);
    assert.match(src, /onPaste=\{paste\}/); assert.match(src, /clipboardData\.getData\('text'\)/);
    for (const key of ['Backspace', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) assert.match(src, new RegExp(`'${key}'`), key);
  });
  test('is labelled for screen readers', () => {
    assert.match(src, /role="group"/); assert.match(src, /aria-label=\{`Digit \$\{i \+ 1\} of \$\{OTP_LENGTH\}`\}/); assert.match(src, /aria-invalid/);
  });
});

describe('the login page and the retired link page', () => {
  test('an account that was never confirmed is pointed to sign-up, not to a link', () => {
    const page = read('pages/Login.tsx');
    assert.match(page, /needsEmailConfirmation\(err\.status, err\.fieldErrors\)/);
    assert.match(page, /unconfirmed && \(/); assert.match(page, /Sign up again to get a code/);
    assert.doesNotMatch(page, /resendVerification|RESEND_NOTICE|confirmation email/);
  });
  test('the link page and its helpers are gone; old links in emails land on sign-up', () => {
    assert.equal(existsSync(new URL('../src/pages/VerifyEmail.tsx', import.meta.url)), false);
    const helpers = read('utils/emailVerification.ts');
    assert.doesNotMatch(helpers, /tokenFromHash|VERIFY_LINK_HOURS/);
    assert.match(read('App.tsx'), /<Route path="verify-email" element=\{<Navigate to="\/register" replace \/>\} \/>/);
    assert.doesNotMatch(read('App.tsx'), /VerifyEmail/);
  });
  test('the old address stays out of search engines', () => {
    assert.ok(PRIVATE_ROOTS.includes('/verify-email')); assert.equal(routeSeo('/verify-email').index, false);
  });
});
