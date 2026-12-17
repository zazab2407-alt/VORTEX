// Production public-URL rules. Pure: calls parseSettings with an explicit env object, never touches process.env or a database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseSettings } from '../src/config/settings.js';

const prod = (extra = {}) => ({
  NODE_ENV: 'production',
  CLIENT_URL: 'https://shop.vortexwear.com',
  STORE_EMAIL: 'hello@vortexwear.com',
  STORE_PHONE: '+20 100 000 0000',
  STORE_ADDRESS: 'Cairo, Egypt',
  RETURN_WINDOW_DAYS: '14',
  SHIPPING_FLAT_RATE: '5',
  FREE_SHIPPING_THRESHOLD: '100',
  ...extra,
});
const errorsFor = (env) => parseSettings(env).errors.join('\n');

describe('production CLIENT_URL', () => {
  test('a valid public HTTPS store address is accepted', () => {
    assert.equal(errorsFor(prod()), '');
  });

  for (const bad of [
    'http://localhost:5173',
    'https://localhost',
    'https://127.0.0.1',
    'https://10.0.0.5',
    'https://192.168.1.10',
    'https://172.20.0.1',
    'https://169.254.10.10',
    'https://0.0.0.0',
    'https://[::1]',
    'https://[fd00::1]',
    'http://shop.vortexwear.com',
    'ftp://shop.vortexwear.com',
  ]) {
    test(`refuses ${bad}`, () => {
      assert.match(errorsFor(prod({ CLIENT_URL: bad })), /CLIENT_URL/);
    });
  }

  test('refuses when CLIENT_URL is unset (it would default to localhost)', () => {
    assert.match(errorsFor(prod({ CLIENT_URL: '' })), /CLIENT_URL/);
  });

  test('refuses when any one of several comma-separated origins is unsafe', () => {
    assert.match(errorsFor(prod({ CLIENT_URL: 'https://shop.vortexwear.com,http://localhost:5173' })), /CLIENT_URL/);
  });
});

describe('production PUBLIC_API_URL', () => {
  test('is optional, and accepted when it is a public HTTPS address', () => {
    assert.equal(errorsFor(prod({ PUBLIC_API_URL: 'https://api.vortexwear.com' })), '');
  });

  for (const bad of ['http://api.vortexwear.com', 'https://localhost:5000', 'https://192.168.0.20:5000', 'not a url']) {
    test(`refuses ${bad}`, () => {
      assert.match(errorsFor(prod({ PUBLIC_API_URL: bad })), /PUBLIC_API_URL/);
    });
  }
});

describe('development is not affected', () => {
  test('localhost is still allowed outside production', () => {
    assert.equal(errorsFor({ NODE_ENV: 'development', CLIENT_URL: 'http://localhost:5173', PUBLIC_API_URL: 'http://localhost:5000' }), '');
  });
});
