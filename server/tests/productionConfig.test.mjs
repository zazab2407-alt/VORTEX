// Demo and test values must never reach a live store. Pure: no database and no process.env involved.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseSettings } from '../src/config/settings.js';

const live = {
  NODE_ENV: 'production', CLIENT_URL: 'https://shop.vortexwear.com', MONGO_URI: 'mongodb://127.0.0.1:27017/vortex',
  STORE_EMAIL: 'help@vortexwear.com', STORE_PHONE: '+20 100 000 0000', STORE_ADDRESS: '1 Nile St, Cairo', RETURN_WINDOW_DAYS: '14',
  SHIPPING_FLAT_RATE: '5', FREE_SHIPPING_THRESHOLD: '100',
  // A complete production setup stores pictures in an S3-compatible bucket such as Cloudflare R2 (fixture values, never real credentials).
  STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://0000000000000000000000000000000f.r2.cloudflarestorage.com', S3_BUCKET: 'vortex-pictures',
  S3_ACCESS_KEY_ID: 'fixture-access-key-id', S3_SECRET_ACCESS_KEY: 'fixture-secret-access-key',
};
const parse = (env = {}) => parseSettings({ ...live, ...env });

describe('production configuration', () => {
  test('a complete real configuration has no errors and no warnings', () => {
    const { errors, warnings } = parse();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  test('placeholder domains are refused', () => {
    for (const [key, value] of [
      ['CLIENT_URL', 'https://shop.example.com'], ['CLIENT_URL', 'https://vortex.test'], ['STORE_EMAIL', 'shop@example.com'],
      ['CONTACT_TO', 'inbox@shop.example'], ['MAIL_FROM', 'VORTEX <no-reply@example.com>'],
    ]) assert.match(parse({ [key]: value }).errors.join(), new RegExp(`${key} uses a placeholder domain`), `${key}=${value}`);
  });

  test('the seeded demo coupons cannot be advertised', () => {
    for (const code of ['VORTEX10', 'welcome15']) assert.match(parse({ PROMO_CODE: code }).errors.join(), /demo coupon/);
    assert.deepEqual(parse({ PROMO_CODE: 'SUMMER25' }).errors, []);
  });

  test('the demo and test databases are refused, without echoing the connection string', () => {
    for (const db of ['vortex_playground', 'vortex_test', 'vortex_test_orders']) {
      const { errors } = parse({ MONGO_URI: `mongodb+srv://user:secret-pass@cluster0.mongodb.net/${db}?retryWrites=true` });
      assert.match(errors.join(), /demo or test database/, db);
      assert.ok(!errors.join().includes('secret-pass'));
    }
  });

  test('timeoutMS in the connection string is refused', () => {
    assert.match(parse({ MONGO_URI: 'mongodb://127.0.0.1:27017/vortex?retryWrites=true&timeoutMS=5000' }).errors.join(), /must not set timeoutMS/);
  });

  test('SMTP needs its own sender address', () => {
    assert.match(parse({ SMTP_HOST: 'smtp.vortexwear.com', SMTP_USER: 'u', SMTP_PASS: 'p', CONTACT_TO: 'in@vortexwear.com' }).errors.join(), /MAIL_FROM is required/);
  });

  test('unfinished business details only warn; a local address is refused unless this is an explicit rehearsal', () => {
    const { errors, warnings } = parse({ CLIENT_URL: 'http://localhost:5173', ALLOW_LOCAL_REHEARSAL: '1', STORE_EMAIL: '', STORE_PHONE: '', STORE_ADDRESS: '', RETURN_WINDOW_DAYS: '' });
    assert.deepEqual(errors, []);
    assert.match(warnings.join('\n'), /points to this computer/);
    assert.match(warnings.join('\n'), /Business details not set yet: STORE_EMAIL, STORE_PHONE, STORE_ADDRESS, RETURN_WINDOW_DAYS/);
  });

  test('a local address is an error in production without the explicit rehearsal flag', () => {
    assert.match(parse({ CLIENT_URL: 'http://localhost:5173' }).errors.join('\n'), /CLIENT_URL points to this computer/);
  });

  test('development is unaffected by any of these rules', () => {
    const env = { NODE_ENV: 'development', CLIENT_URL: 'http://localhost:5173', MONGO_URI: 'mongodb://127.0.0.1:27017/vortex_playground', PROMO_CODE: 'VORTEX10', STORE_EMAIL: 'shop@example.com' };
    const { errors, warnings } = parseSettings(env);
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });
});
