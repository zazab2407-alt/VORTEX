/**
 * A token for ONE browsing session. It is created when the shop page loads and kept only in memory: it is not stored and not put in
 * the URL, so a refresh (or a fresh visit) gets a new one, and pagination inside the page keeps the same one.
 * 12 random bytes as hex: 24 characters, which the server accepts (8 to 40 letters, digits, _ or -).
 */
export function newBrowseSeed(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
