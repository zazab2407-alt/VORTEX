import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isValidPhone } from '../src/validators/phone.js';

describe('phone validation (checkout and profile share it)', () => {
  test('accepts real-world formats', () => {
    for (const ok of ['+20 100 123 4567', '01001234567', '0100 123 4567', '(02) 2345 6789', '+1 (415) 555-2671', '+44 20 7946 0958', '415.555.2671', '+201001234567', '  +20 100 123 4567  ']) assert.equal(isValidPhone(ok), true, ok);
  });
  test('digit-count boundaries: 7 to 15 digits', () => {
    assert.equal(isValidPhone('123456'), false, '6 digits'); assert.equal(isValidPhone('1234567'), true, '7 digits');
    assert.equal(isValidPhone('+123456789012345'), true, '15 digits'); assert.equal(isValidPhone('+1234567890123456'), false, '16 digits');
    assert.equal(isValidPhone('12345 6'), false, 'the old rule\'s 6-digit minimum is gone');
  });
  test('the + sign: only once, only first', () => {
    for (const bad of ['++201001234567', '+20+1001234567', '20100123456+', '+ +20 100 123 4567', '0100+1234567']) assert.equal(isValidPhone(bad), false, bad);
  });
  test('rejects letters, symbols, injection and junk that the old pattern let through', () => {
    for (const bad of ['abcdefghij', '0100123456x', '+20 100 123 4567 ext 5', '010-0123-4567;DROP', '<script>1234567</script>', '()()()()()()()()', '-------1234567', '........1234567', '+++++++++++', '', '   ', '1-- --2345678', '0100\n1234567', '0100\t1234567', 'tel:+201001234567'])
      assert.equal(isValidPhone(bad), false, JSON.stringify(bad));
  });
  test('rejects a run of one repeated digit and unbalanced or nested brackets', () => {
    for (const bad of ['0000000', '1111111111', '+99999999999', '(02 2345 6789', '02) 2345 6789', '((02)) 2345 6789', ')(02 23456789']) assert.equal(isValidPhone(bad), false, bad);
  });
  test('length and type limits', () => {
    assert.equal(isValidPhone('+12345678901234' + ' '.repeat(20)), true, 'outer whitespace is trimmed first'); assert.equal(isValidPhone('0100 123 4567\n'), true, 'a trailing line break is trimmed like any outer whitespace');
    assert.equal(isValidPhone('1 '.repeat(12)), false, 'over 30 characters');
    for (const bad of [null, undefined, 1234567, {}, [], ['01001234567']]) assert.equal(isValidPhone(bad), false, JSON.stringify(bad));
  });
});
