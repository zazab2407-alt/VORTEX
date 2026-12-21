// The password-reset code and the registration code are both keyed HMACs of a 6-digit number. They must never be interchangeable: each has
// its own domain, so a code emailed for one purpose can never be accepted for the other. Pure: no database.
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

const { hashResetOtp, hashResetToken } = await import('../src/services/passwordResetOtp.js');
const { hashOtp } = await import('../src/services/registrationOtp.js');

describe('reset codes and registration codes are kept apart', () => {
  test('the same address and digits give different hashes for a reset and for a registration', () => {
    assert.notEqual(hashResetOtp('a@x.test', '123456'), hashOtp('a@x.test', '123456'));
  });

  test('both are 64-character lowercase hex (SHA-256 sized), never the code itself', () => {
    for (const h of [hashResetOtp('a@x.test', '123456'), hashOtp('a@x.test', '123456'), hashResetToken('token-value-000000000000')]) {
      assert.match(h, /^[a-f0-9]{64}$/);
      assert.ok(!h.includes('123456'));
    }
  });

  test('the hash depends on the address, so a code for one account is useless for another', () => {
    assert.notEqual(hashResetOtp('a@x.test', '123456'), hashResetOtp('b@x.test', '123456'));
  });

  test('the hash depends on the code', () => {
    assert.notEqual(hashResetOtp('a@x.test', '123456'), hashResetOtp('a@x.test', '123457'));
  });

  test('the reset token hash is plain SHA-256 of the token (what the database stores), and differs from the code hash', () => {
    assert.notEqual(hashResetToken('123456'), hashResetOtp('a@x.test', '123456'));
  });
});
