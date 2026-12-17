// The owner's public store details live in server/store.local.json, which git ignores, so phone numbers and addresses
// never end up in the repository. Each one fills its setting only when that setting is empty, so server/.env and the
// host's environment variables always win. On a hosting service, set the same names as environment variables.
import { readFileSync } from 'node:fs';

const FILE = new URL('../../store.local.json', import.meta.url);
const KEYS = ['STORE_EMAIL', 'CONTACT_TO', 'STORE_PHONE', 'STORE_ADDRESS', 'RETURN_WINDOW_DAYS'];

function readLocal() {
  try {
    return JSON.parse(readFileSync(FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`[config] Warning: server/store.local.json was ignored because it cannot be read: ${err.message}`);
    return {};
  }
}

export function withStoreDetails(env, details = readLocal()) {
  const fill = KEYS.filter((key) => !String(env[key] ?? '').trim() && String(details[key] ?? '').trim());
  return { ...env, ...Object.fromEntries(fill.map((key) => [key, String(details[key])])) };
}
