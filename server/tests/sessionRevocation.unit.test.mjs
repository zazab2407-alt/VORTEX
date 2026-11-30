// Session revocation: pure checks that need no database. Malformed, tampered and expired tokens are refused before any
// database call, and the stored identifier is a hash, never the token.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

const SECRET = 'unit-secret-unit-secret-unit-secret-123';
let rev;
let signed;

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = 'mongodb://127.0.0.1:1/vortex_unit_nodb'; // never connected: these tests make no database call
  process.env.JWT_SECRET = SECRET;
  process.env.CLIENT_URL = 'http://localhost:5173';
  rev = await import('../src/utils/sessionRevocation.js');
  signed = (opts) => jwt.sign({ tv: 0, jti: 'abc' }, SECRET, { subject: '64b7f0f0f0f0f0f0f0f0f0f0', algorithm: 'HS256', ...opts });
});

describe('tokenHash', () => {
  test('is a 64-character lowercase hex SHA-256 digest', () => {
    assert.match(rev.tokenHash('some.jwt.value'), /^[a-f0-9]{64}$/);
  });
  test('is deterministic and different for different tokens', () => {
    assert.equal(rev.tokenHash('a.b.c'), rev.tokenHash('a.b.c'));
    assert.notEqual(rev.tokenHash('a.b.c'), rev.tokenHash('a.b.d'));
  });
  test('does not contain the token', () => {
    const token = signed({ expiresIn: '1h' });
    assert.ok(!rev.tokenHash(token).includes(token));
  });
});

describe('revokeToken: nothing is recorded for tokens that are already dead or never valid', () => {
  test('malformed tokens return false without touching the store', async () => {
    for (const bad of ['garbage', 'a.b.c', '', 'x'.repeat(200)]) assert.equal(await rev.revokeToken(bad), false, JSON.stringify(bad));
  });
  test('a tampered signature returns false', async () => {
    const t = signed({ expiresIn: '1h' });
    const tampered = t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A');
    assert.equal(await rev.revokeToken(tampered), false);
  });
  test('an expired token returns false', async () => {
    assert.equal(await rev.revokeToken(signed({ expiresIn: -10 })), false);
  });
  test('a token signed with another secret returns false', async () => {
    assert.equal(await rev.revokeToken(jwt.sign({ tv: 0 }, 'some-other-secret-some-other-secret-1234', { subject: 'x', expiresIn: '1h' })), false);
  });
  test('a token without an expiry is not recorded (every token this app issues has one)', async () => {
    assert.equal(await rev.revokeToken(jwt.sign({ tv: 0 }, SECRET, { subject: 'x' })), false);
  });
});
