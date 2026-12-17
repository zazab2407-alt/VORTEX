// Every API path the client calls must have a server route. Runs scripts/check-api-contract.mjs and fails on any mismatch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../scripts/check-api-contract.mjs');

test('every client API path has a matching server route', () => {
  const out = execFileSync(process.execPath, [script], { encoding: 'utf8' });
  assert.match(out, /every client API path has a matching server route/);
});
