// Fictional demo values help local development and must never reach a live store. Pure: no database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_VALUES, withDemoValues } from '../src/config/demoValues.js';
import { parseSettings } from '../src/config/settings.js';

describe('fictional demo values', () => {
  test('fill only empty settings in development', () => {
    const { env, used } = withDemoValues({ NODE_ENV: 'development', STORE_PHONE: '+20 100 000 0000', STORE_EMAIL: '  ' });
    assert.equal(env.STORE_PHONE, '+20 100 000 0000');
    assert.equal(env.STORE_EMAIL, DEMO_VALUES.STORE_EMAIL);
    assert.deepEqual(used, ['STORE_EMAIL', 'STORE_ADDRESS', 'RETURN_WINDOW_DAYS']);
    assert.deepEqual(parseSettings(env).errors, []);
  });

  test('are never applied in production', () => {
    const input = { NODE_ENV: 'production' };
    assert.deepEqual(withDemoValues(input), { env: input, used: [] });
  });

  test('are refused if copied into a production configuration', () => {
    const { errors } = parseSettings({ ...DEMO_VALUES, NODE_ENV: 'production' });
    for (const key of ['STORE_EMAIL', 'STORE_PHONE', 'STORE_ADDRESS']) assert.match(errors.join('\n'), new RegExp(key));
  });
});
