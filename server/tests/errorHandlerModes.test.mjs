// The error handler in each environment, run in a real child process so the REAL configuration is loaded for that environment.
//   every environment: a 5xx NEVER shows its own message (database errors can name hosts, collections and driver text); operational
//                      errors (ApiError, 4xx) keep their message
//   development only : the stack trace is added (never in production, test, or when NODE_ENV is unset)
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const LIVE = {
  CLIENT_URL: 'https://shop.vortexwear.com', MONGO_URI: 'mongodb://127.0.0.1:27017/vortexlive', JWT_SECRET: 'x'.repeat(64), STORE_EMAIL: 'help@vortexwear.com', STORE_PHONE: '+20 100 000 0000',
  STORE_ADDRESS: '1 Nile St, Cairo', RETURN_WINDOW_DAYS: '14', SHIPPING_FLAT_RATE: '5', FREE_SHIPPING_THRESHOLD: '100',
};
const SCRIPT = `
const { errorHandler } = await import('./src/middleware/errorHandler.js');
const ApiError = (await import('./src/utils/ApiError.js')).default;
const run = (err) => { const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } }; errorHandler(err, { method: 'GET', originalUrl: '/x' }, res, () => {}); return { status: res.statusCode, body: res.body }; };
const mongoish = Object.assign(new Error('E11000 duplicate key collection: vortex.products index: slug_1'), { code: 11000 });
console.log('RESULT' + JSON.stringify({
  generic: run(new Error('connection pool destroyed: secret-host.internal:27017')),
  api: run(ApiError.conflict('Only 1 left in stock')), notFound: run(ApiError.notFound('Product not found')),
  mongo: run(mongoish),
}));
`;
function inMode(NODE_ENV) {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', SCRIPT], {
    cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, VORTEX_SKIP_DOTENV: '1', ...LIVE, NODE_ENV }, stdio: ['ignore', 'pipe', 'ignore'],
  }).toString();
  return JSON.parse(out.split('\n').find((l) => l.startsWith('RESULT')).slice(6));
}
const SECRETS = /secret-host|27017|E11000|slug_1|vortex\.products|node_modules|\.js:\d+|connection pool/;

describe('production', () => {
  const r = inMode('production');
  test('an unexpected 5xx shows only a generic message: no internal text, no stack, no database details', () => {
    assert.equal(r.generic.status, 500); assert.equal(r.generic.body.success, false); assert.match(r.generic.body.message, /something went wrong/i);
    assert.ok(!('stack' in r.generic.body)); assert.doesNotMatch(JSON.stringify(r.generic), SECRETS);
  });
  test('a raw database error (duplicate key) never reaches the client with its collection and index names', () => { assert.doesNotMatch(JSON.stringify(r.mongo), SECRETS); assert.ok(!('stack' in r.mongo.body)); });
  test('errors written for customers keep their own message and status', () => {
    assert.deepEqual([r.api.status, r.api.body.message], [409, 'Only 1 left in stock']); assert.deepEqual([r.notFound.status, r.notFound.body.message], [404, 'Product not found']);
  });
});
describe('the other environments', () => {
  test('test and development ALSO mask the message of an unexpected 5xx (the full error goes to the server log only)', () => {
    for (const env of ['test', 'development']) { const r = inMode(env); assert.equal(r.generic.status, 500, env); assert.match(r.generic.body.message, /something went wrong/i, env); assert.doesNotMatch(JSON.stringify(r.generic.body).replace(/"stack":"[^"]*"/, ''), SECRETS, env); }
  });
  test('the stack trace appears ONLY when NODE_ENV is exactly "development"', () => {
    assert.ok(typeof inMode('development').generic.body.stack === 'string'); for (const env of ['test', 'production']) assert.ok(!('stack' in inMode(env).generic.body), env);
  });
  test('customer-facing errors keep their message and status in every environment', () => {
    for (const env of ['production', 'test', 'development']) { const r = inMode(env); assert.deepEqual([r.api.status, r.api.body.message], [409, 'Only 1 left in stock'], env); assert.deepEqual([r.notFound.status, r.notFound.body.message], [404, 'Product not found'], env); }
  });
});
