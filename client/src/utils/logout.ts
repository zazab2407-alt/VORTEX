// Logout rules. Pure functions (no React, no browser APIs) so Node can test them.
//
// The session cookie is httpOnly: only the SERVER can end it. So "logged out" may only be shown after the server said so.

const statusOf = (err: unknown): number | undefined => (typeof err === 'object' && err !== null && typeof (err as { status?: unknown }).status === 'number' ? (err as { status: number }).status : undefined);

export const LOGOUT_UNAVAILABLE_MESSAGE = 'You were NOT signed out: the server is temporarily unavailable (503). You are still signed in. Please try again in a moment.';
export const LOGOUT_OFFLINE_MESSAGE = 'You were NOT signed out: we could not reach the server. You are still signed in. Check your connection and try again.';

/**
 * Ends the session on the server FIRST, and only then forgets the user on this page:
 *  - success: the server confirmed, so the user is cleared;
 *  - 401: the session was already gone (expired or ended elsewhere), which is exactly the state we wanted, so the user is cleared;
 *  - anything else (503, 500, offline, ...): the session may still be valid, so NOTHING is cleared and the real error is thrown.
 */
export async function confirmedLogout({ serverLogout, clearUser }: { serverLogout: () => Promise<void>; clearUser: () => void }): Promise<void> {
  try {
    await serverLogout();
  } catch (err) {
    if (statusOf(err) === 401) { clearUser(); return; }
    throw err;
  }
  clearUser();
}

/** The message to show when logout failed. Always says plainly that the user is still signed in. */
export function logoutFailureMessage(err: unknown): string {
  const status = statusOf(err);
  if (status === 503) return LOGOUT_UNAVAILABLE_MESSAGE;
  const detail = err instanceof Error ? err.message.trim() : '';
  if (status === undefined || status === 0) return detail && !/^failed to fetch$/i.test(detail) ? `You were NOT signed out: ${detail} You are still signed in.` : LOGOUT_OFFLINE_MESSAGE;
  return detail ? `You were NOT signed out: ${detail} You are still signed in.` : `You were NOT signed out (error ${status}). You are still signed in. Please try again.`;
}

/**
 * Runs a logout from a button: success toast + redirect only when the server confirmed; otherwise an error toast and no redirect.
 * Resolves true when the user is signed out.
 */
export async function logoutAndReport({ logout, notify, goTo, destination }: {
  logout: () => Promise<void>;
  notify: (message: string, type: 'success' | 'error') => void;
  goTo: (path: string) => void;
  destination: string;
}): Promise<boolean> {
  try {
    await logout();
  } catch (err) {
    notify(logoutFailureMessage(err), 'error');
    return false;
  }
  notify('You have been logged out', 'success');
  goTo(destination);
  return true;
}
