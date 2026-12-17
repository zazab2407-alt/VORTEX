// ALLOW_LOCAL_REHEARSAL must never relax protection for a live server. Pure: explicit env objects only.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseSettings } from '../src/config/settings.js';

const live = {
  NODE_ENV: 'production',
  CLIENT_URL: 'https://shop.vortexwear.com',
  STORE_EMAIL: 'hello@vortexwear.com', STORE_PHONE: '+20 100 000 0000', STORE_ADDRESS: 'Cairo, Egypt',
  RETURN_WINDOW_DAYS: '14', SHIPPING_FLAT_RATE: '5', FREE_SHIPPING_THRESHOLD: '100',
};
const ATLAS = 'mongodb+srv://user:pass@cluster0.example-host.net/vortex?retryWrites=true';
const LOCAL = 'mongodb://127.0.0.1:27017/vortex';
const run = (env) => parseSettings({ ...live, ...env });

describe('ALLOW_LOCAL_REHEARSAL cannot relax a live server', () => {
  test('with a hosted database it is refused, even with a public site', () => {
    const { errors } = run({ MONGO_URI: ATLAS, ALLOW_LOCAL_REHEARSAL: '1' });
    assert.match(errors.join('\n'), /ALLOW_LOCAL_REHEARSAL=1 is only allowed when MONGO_URI points to a local database/);
  });

  test('with a hosted database and a localhost site it is refused, and the localhost site is still refused', () => {
    const { errors } = run({ MONGO_URI: ATLAS, CLIENT_URL: 'http://localhost:5173', ALLOW_LOCAL_REHEARSAL: '1' });
    assert.match(errors.join('\n'), /ALLOW_LOCAL_REHEARSAL/);
    assert.match(errors.join('\n'), /CLIENT_URL points to this computer/);
  });

  test('a hosted database with a localhost site and no flag is refused', () => {
    assert.match(run({ MONGO_URI: ATLAS, CLIENT_URL: 'http://localhost:5173' }).errors.join('\n'), /CLIENT_URL points to this computer/);
  });

  test('the flag does not make a private-network public URL acceptable on a hosted database', () => {
    const { errors } = run({ MONGO_URI: ATLAS, PUBLIC_API_URL: 'https://192.168.1.10:5000', ALLOW_LOCAL_REHEARSAL: '1' });
    assert.match(errors.join('\n'), /PUBLIC_API_URL points to this computer/);
  });

  test('the flag never waives http:// on a public host, a placeholder domain or demo values', () => {
    const { errors } = run({ MONGO_URI: LOCAL, CLIENT_URL: 'http://shop.vortexwear.com', ALLOW_LOCAL_REHEARSAL: '1' });
    assert.match(errors.join('\n'), /CLIENT_URL must start with https/);
    assert.match(run({ MONGO_URI: LOCAL, CLIENT_URL: 'https://shop.example.com', ALLOW_LOCAL_REHEARSAL: '1' }).errors.join('\n'), /placeholder domain/);
    assert.match(run({ MONGO_URI: LOCAL, STORE_PHONE: '+20 000 000 0000', ALLOW_LOCAL_REHEARSAL: '1' }).errors.join('\n'), /STORE_PHONE is a fictional demo value/);
  });

  test('with a local database the flag allows only a local site, as a warning', () => {
    const { errors, warnings } = run({ MONGO_URI: LOCAL, CLIENT_URL: 'http://localhost:5173', ALLOW_LOCAL_REHEARSAL: '1' });
    assert.deepEqual(errors, []);
    assert.match(warnings.join('\n'), /allowed: ALLOW_LOCAL_REHEARSAL=1/);
  });

  test('the flag set to anything other than exactly "1" has no effect', () => {
    for (const v of ['true', 'yes', '0', '2']) {
      assert.match(run({ MONGO_URI: LOCAL, CLIENT_URL: 'http://localhost:5173', ALLOW_LOCAL_REHEARSAL: v }).errors.join('\n'), /CLIENT_URL points to this computer/, v);
    }
  });
});
