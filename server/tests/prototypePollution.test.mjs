// Regression: user input must never change object prototypes (no database needed).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cleanInput } from '../src/middleware/sanitize.js';

describe('prototype pollution is blocked in user input', () => {
  test('a "__proto__" key from JSON does not change the prototype or add inherited properties', () => {
    const input = JSON.parse('{"__proto__":{"isAdmin":true},"name":"tee"}');
    const out = cleanInput(input);
    assert.equal(out.name, 'tee', 'valid fields are kept');
    assert.equal(Object.getPrototypeOf(out), Object.prototype, 'the prototype is untouched');
    assert.equal(out.isAdmin, undefined);
    assert.equal(({}).isAdmin, undefined, 'the global prototype is untouched');
  });
  test('"constructor" and "prototype" keys are dropped at every depth', () => {
    const out = cleanInput(JSON.parse('{"a":{"constructor":{"prototype":{"x":1}},"ok":2},"prototype":3}'));
    assert.deepEqual(out, { a: { ok: 2 } });
  });
  test('ordinary input, including arrays, is unchanged', () => {
    const input = { sizes: ['M', 'L'], price: 10, nested: { color: 'Black' } };
    assert.deepEqual(cleanInput(input), input);
  });
  test('NoSQL operators and dotted keys are still stripped', () => {
    assert.deepEqual(cleanInput({ email: { $ne: null }, 'a.b': 1, safe: 'x' }), { email: {}, safe: 'x' }, 'the operator is removed; the field is left empty, so it matches nothing');
  });
});
