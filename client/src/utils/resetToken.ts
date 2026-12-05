// The password-reset link carries its one-time token in the URL hash (#token=...), which browsers never send to servers or put in
// Referer headers. The page reads it ONCE and then removes it from the address bar, so it cannot leak through history entries,
// "copy link", screenshots or a later navigation.

const MAX_TOKEN_LENGTH = 512;

/** The token from "#token=abc" (the leading # is optional), or "" when there is none or it is not a plausible token. */
export function readResetToken(hash: string): string {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token')?.trim() ?? '';
  return token.length > 0 && token.length <= MAX_TOKEN_LENGTH && !/\s/.test(token) ? token : '';
}

/** Where to go to drop the hash while keeping the page and its query string. */
export function withoutHash(location: { pathname: string; search: string }): { pathname: string; search: string; hash: '' } {
  return { pathname: location.pathname, search: location.search, hash: '' };
}
