// The "send a new code" countdown in the browser must match the cooldown the backend really enforces (60 seconds), in BOTH flows,
// and it must be driven by the server's answer, so the two can never drift apart silently. Reads the real source files; no browser.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const util = read('../src/utils/registrationOtp.ts');
const registerPage = read('../src/pages/Register.tsx');
const forgotPage = read('../src/pages/ForgotPassword.tsx');
const serverReg = read('../../server/src/services/registrationOtp.js');
const serverReset = read('../../server/src/services/passwordResetOtp.js');
const num = (src, name) => { const m = new RegExp(`${name}\\s*=\\s*(\\d+)(?:\\s*\\*\\s*(\\d+))?`).exec(src); return m ? Number(m[1]) * (m[2] ? Number(m[2]) : 1) : NaN; };

describe('the resend countdown matches the backend cooldown', () => {
  test('the default in the browser, the registration cooldown and the password-reset cooldown are all 60 seconds', () => {
    assert.equal(num(util, 'DEFAULT_RESEND_SECONDS'), 60);
    assert.equal(num(serverReg, 'OTP_RESEND_SECONDS'), 60);
    assert.equal(num(serverReset, 'RESET_OTP_RESEND_SECONDS'), 60);
  });

  test('the code lifetime shown in the browser matches the backend (10 minutes)', () => {
    assert.match(util, /DEFAULT_OTP_TTL_SECONDS\s*=\s*10 \* 60;/);
    assert.equal(num(serverReg, 'OTP_TTL_MINUTES'), 10);
    assert.equal(num(serverReset, 'RESET_OTP_TTL_MINUTES'), 10);
  });

  for (const [label, page] of [['registration', registerPage], ['password reset', forgotPage]]) {
    describe(label, () => {
      test('after every request the countdown restarts from the SERVER\'s resendInSeconds, not from a constant', () => {
        assert.match(page, /resendAt: t \+ [a-z]+\.resendInSeconds \* 1000/, 'the resend answer sets the next deadline');
        assert.match(page, /resendAt: t \+ \(c\.resendInSeconds \?\? DEFAULT_RESEND_SECONDS\) \* 1000/, 'the first answer does too, with the 60 s default only as a fallback');
      });
      test('the button is disabled exactly while the countdown runs (or a request is in flight), and shows the seconds left', () => {
        assert.match(page, /disabled=\{resendIn > 0 \|\| resendBusy\}/);
        assert.match(page, /Send a new code in \$\{resendIn\}s/);
        assert.match(page, /if \(!challenge \|\| resendIn > 0 \|\| resendBusy\) return;/, 'a click during the countdown never reaches the server');
      });
      test('a new code clears the code boxes and the old error, so the old digits cannot be re-sent by mistake', () => {
        assert.match(page, /setCode\(''\); setFailure\(null\); setResendNote\(/);
      });
      test('a failed request is reported to the customer instead of restarting the countdown as if it had worked', () => {
        assert.match(page, /catch \(err\) \{ setResendNote\(\(err as Error\)\.message\); \}/);
      });
    });
  }

  test('the countdown helpers count whole seconds up to zero and never negative', async () => {
    const m = /export const secondsLeft = \(deadlineMs: number, nowMs: number\): number => (.+);/.exec(util);
    assert.ok(m, 'secondsLeft is defined');
    const secondsLeft = new Function('Math', `return (deadlineMs, nowMs) => ${m[1]};`)(Math);
    assert.equal(secondsLeft(60_000, 0), 60);
    assert.equal(secondsLeft(60_000, 59_001), 1);
    assert.equal(secondsLeft(60_000, 60_000), 0, 'enabled exactly when the cooldown ends');
    assert.equal(secondsLeft(60_000, 90_000), 0, 'never below zero');
  });
});
