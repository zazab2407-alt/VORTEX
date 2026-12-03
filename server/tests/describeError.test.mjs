// describeError: the real cause stays visible, every secret is gone. No database needed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { describeError } from '../src/utils/describeError.js';

const URI = 'mongodb://dbuser:P%40ssw0rd-123@db.example.com:27017/vortex?replicaSet=rs0';
const KEY = 'ab'.repeat(32);

describe('describeError', () => {
  test('keeps name, code and message of an error', () => {
    const e = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:27017'), { name: 'MongoNetworkError', code: 'ECONNREFUSED' });
    assert.equal(describeError(e), 'MongoNetworkError ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:27017');
  });
  test('follows the cause chain', () => {
    const root = Object.assign(new Error('getaddrinfo ENOTFOUND db.example.com'), { code: 'ENOTFOUND' });
    const top = new Error('Server selection timed out', { cause: root });
    const text = describeError(top);
    assert.match(text, /Server selection timed out/); assert.match(text, /caused by .*ENOTFOUND/);
  });
  test('survives a cause loop and a non-Error value', () => {
    const a = new Error('a'); const b = new Error('b', { cause: a }); a.cause = b;
    assert.doesNotThrow(() => describeError(a)); assert.equal(describeError('plain text failure'), 'plain text failure');
    assert.equal(describeError(undefined), '');
  });
  test('redacts connection strings, the password inside them (also URL-decoded), the user and the key', () => {
    const e = new Error(`bad auth for ${URI}; user dbuser password P@ssw0rd-123 key ${KEY}`);
    const text = describeError(e, [URI, KEY]);
    for (const secret of [URI, 'dbuser', 'P%40ssw0rd-123', 'P@ssw0rd-123', KEY, 'db.example.com:27017/vortex']) assert.ok(!text.includes(secret), `leaked: ${secret}`);
    assert.match(text, /<redacted>/);
  });
  test('redacts a connection string and a 64-hex key even when it was not passed in', () => {
    const text = describeError(new Error(`could not use mongodb+srv://u:p@cluster0.example.net/db and ${KEY}`));
    assert.ok(!text.includes('cluster0.example.net') && !text.includes(KEY));
  });
  test('ordinary hosts and ports (not secrets) stay visible so the cause is diagnosable', () => {
    assert.match(describeError(new Error('connect ECONNREFUSED 127.0.0.1:1'), [URI]), /127\.0\.0\.1:1/);
  });
});
