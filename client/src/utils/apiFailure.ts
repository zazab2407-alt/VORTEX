// Chooses the message shown to the shopper for a failed API response. Pure functions (no browser or Vite APIs) so Node can test them.

export const SERVER_DOWN_MESSAGE = 'Our server is not responding right now. Please try again in a moment.';
export const GENERIC_MESSAGE = 'Something went wrong.';
export const RATE_LIMITED_MESSAGE = 'Too many requests. Please wait a moment and try again.';

/** Seconds to wait from a Retry-After header (whole seconds or an HTTP date). Returns null when absent, invalid or not positive. */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) { const s = Number(v); return s > 0 ? s : null; }
  const at = Date.parse(v);
  if (Number.isNaN(at)) return null;
  const s = Math.ceil((at - now) / 1000);
  return s > 0 ? s : null;
}

const wait = (seconds: number) => (seconds < 90 ? 'a minute' : `about ${Math.round(seconds / 60)} minutes`);

export interface FailureInput {
  status: number;
  ok: boolean;
  /** true when the body was valid JSON */
  hasJson: boolean;
  /** `message` from the API's JSON error body, if any */
  serverMessage?: string;
  retryAfterSeconds?: number | null;
}

/**
 * - 429: the API's own message when it sent one (it already says how long to wait); otherwise (a proxy or host answered
 *   with a non-JSON 429) a clear "too many requests" text. It is never reported as "server not responding".
 * - Any other API error message is shown as before.
 * - "Server not responding" is only for 5xx, and for a 2xx that is not JSON (the API is not what answered).
 * - A non-JSON 4xx (for example a proxy's 403 or 413) is a generic failure, not an outage.
 */
export function failureMessage({ status, ok, hasJson, serverMessage, retryAfterSeconds }: FailureInput): string {
  if (status === 429) {
    if (hasJson && serverMessage) return serverMessage;
    return retryAfterSeconds ? `Too many requests. Please try again in ${wait(retryAfterSeconds)}.` : RATE_LIMITED_MESSAGE;
  }
  if (hasJson && serverMessage) return serverMessage;
  if (status >= 500 || (ok && !hasJson)) return SERVER_DOWN_MESSAGE;
  if (!hasJson) return 'Something went wrong. Please try again.';
  return GENERIC_MESSAGE;
}
