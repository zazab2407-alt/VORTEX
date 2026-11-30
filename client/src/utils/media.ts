/**
 * Uploaded images (/uploads/...) are served by the API. When the API lives on another domain, a relative link would point at
 * the shop's own domain and break, so it is given the API's origin. Photos that ship with the web app (/images/...) and full
 * URLs (for example from Cloudinary) are returned unchanged.
 */
const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

function apiOrigin(): string {
  if (!API_BASE.startsWith('http')) return ''; // same-domain deployment or development: relative links already work
  try { return new URL(API_BASE).origin; } catch { return ''; }
}

const ORIGIN = apiOrigin();

export function mediaUrl(src: string | undefined): string | undefined {
  if (!src || !ORIGIN || !src.startsWith('/uploads/')) return src;
  return ORIGIN + src;
}
