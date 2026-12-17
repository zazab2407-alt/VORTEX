import type { OrderSummary, Paginated, User } from '../types';
import { apiGet, apiSend } from './http';

/** Exact text of the 403 the server returns when a deactivated customer's signed-in cookie is used at checkout. Must match server/src/middleware/auth.js. */
export const ACCOUNT_DEACTIVATED_MESSAGE = 'This account has been deactivated, so orders cannot be placed while signed in. Please contact the store.';

/** What the server says after it accepted a registration (the same for every address). */
export interface RegistrationChallenge { email: string; codeLength: number; expiresInSeconds: number; resendInSeconds: number }

export const authService = {
  /** null = not logged in (a normal state, not an error, and no 401 in the console). */
  async me(signal?: AbortSignal): Promise<User | null> {
    return (await apiGet<{ user: User | null }>('/auth/session', { signal })).data.user;
  },
  async login(email: string, password: string): Promise<User> {
    return (await apiSend<{ user: User }>('POST', '/auth/login', { email, password })).data.user;
  },
  /**
   * Step 1 of registration. Nothing is created and nobody is signed in: the server emails a 6-digit code and the customer enters it on
   * the next screen. It answers the same way whether or not the address already has an account, so nothing here tells the two apart.
   */
  async register(name: string, email: string, password: string): Promise<RegistrationChallenge> {
    return (await apiSend<RegistrationChallenge>('POST', '/auth/register', { name, email, password })).data;
  },
  /** Step 2. A correct code creates the account (it does not sign anyone in). Every failure is the same 400. */
  async verifyRegistration(email: string, otp: string): Promise<void> { await apiSend('POST', '/auth/register/verify', { email, otp }); },
  /** Asks for a new code. Answers the same way for every address; the old code stops working once a new one has been sent. */
  async resendRegistrationCode(email: string): Promise<{ resendInSeconds: number; expiresInSeconds: number }> {
    return (await apiSend<{ resendInSeconds: number; expiresInSeconds: number }>('POST', '/auth/register/resend', { email })).data;
  },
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
