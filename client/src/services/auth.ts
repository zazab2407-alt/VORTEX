import type { OrderSummary, Paginated, User } from '../types';
import { apiGet, apiSend } from './http';

/** Exact text of the 403 the server returns when a deactivated customer's signed-in cookie is used at checkout. Must match server/src/middleware/auth.js. */
export const ACCOUNT_DEACTIVATED_MESSAGE = 'This account has been deactivated, so orders cannot be placed while signed in. Please contact the store.';

export const authService = {
  /** null = not logged in (a normal state, not an error, and no 401 in the console). */
  async me(signal?: AbortSignal): Promise<User | null> {
    return (await apiGet<{ user: User | null }>('/auth/session', { signal })).data.user;
  },
  async login(email: string, password: string): Promise<User> {
    return (await apiSend<{ user: User }>('POST', '/auth/login', { email, password })).data.user;
  },
  /**
   * Registration never signs anyone in: the server emails a link, and the customer logs in after opening it. It answers the same way
   * whether or not the address already has an account, so this returns nothing the page could use to tell the two apart.
   */
  async register(name: string, email: string, password: string): Promise<void> { await apiSend('POST', '/auth/register', { name, email, password }); },
  /** Uses the link from the confirmation email. Does not sign anyone in. */
  async verifyEmail(token: string): Promise<void> { await apiSend('POST', '/auth/verify-email', { token }); },
  /** The server answers the same way whether or not the address has an account waiting to be confirmed. */
  async resendVerification(email: string): Promise<void> { await apiSend('POST', '/auth/resend-verification', { email }); },
  /** The server answers the same way whether or not the address has an account. */
  async forgotPassword(email: string): Promise<void> { await apiSend('POST', '/auth/forgot-password', { email }); },
  async resetPassword(token: string, password: string): Promise<void> { await apiSend('POST', '/auth/reset-password', { token, password }); },
  async logout(): Promise<void> { await apiSend('POST', '/auth/logout'); },
  async updateProfile(patch: Partial<Pick<User, 'name' | 'phone' | 'address' | 'city'>>): Promise<User> {
    return (await apiSend<{ user: User }>('PATCH', '/auth/me', patch)).data.user;
  },
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await apiSend('PUT', '/auth/password', { currentPassword, newPassword });
  },
  async myOrders(page = 1, signal?: AbortSignal): Promise<Paginated<OrderSummary>> {
    const { data, meta } = await apiGet<OrderSummary[]>('/orders/mine', { params: { page }, signal });
    return { items: data, meta: meta! };
  },
};
