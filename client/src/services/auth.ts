import type { OrderSummary, Paginated, User } from '../types';
import { apiGet, apiSend } from './http';

/** Exact text of the 403 the server returns when a deactivated customer's signed-in cookie is used at checkout. Must match server/src/middleware/auth.js. */
export const ACCOUNT_DEACTIVATED_MESSAGE = 'This account has been deactivated, so orders cannot be placed while signed in. Please contact the store.';

/** What the server says after it accepted a registration (the same for every address). */
export interface RegistrationChallenge { email: string; codeLength: number; expiresInSeconds: number; resendInSeconds: number }
/** What the server says after a password-reset code was requested (the same for every address). The address is not echoed back. */
export interface ResetChallenge { codeLength: number; expiresInSeconds: number; resendInSeconds: number }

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
  /**
   * Step 2. The code proves the mailbox and the password proves who chose it: only the person who typed the pending password can finish
   * the sign-up. A correct pair creates the account (it does not sign anyone in). Every failure is the same 400.
   */
  async verifyRegistration(email: string, otp: string, password: string): Promise<void> { await apiSend('POST', '/auth/register/verify', { email, otp, password }); },
  /** Asks for a new code. Answers the same way for every address; the old code stops working once a new one has been sent. */
  async resendRegistrationCode(email: string): Promise<{ resendInSeconds: number; expiresInSeconds: number }> {
    return (await apiSend<{ resendInSeconds: number; expiresInSeconds: number }>('POST', '/auth/register/resend', { email })).data;
  },
  /**
   * Password reset, step 1: a 6-digit code is emailed IF the address has an active account. The answer is the same for every address and
   * its timing is the same, so it cannot be used to find out which addresses have an account.
   */
  async forgotPassword(email: string): Promise<ResetChallenge> {
    return (await apiSend<ResetChallenge>('POST', '/auth/forgot-password', { email })).data;
  },
  /**
   * Password reset, step 2: checks the emailed code. A correct code returns a single-use reset token (valid for a few minutes). Every
   * failure (wrong, expired, used, locked, unknown address) is the same 400, so the answer reveals nothing.
   */
  async verifyResetCode(email: string, otp: string): Promise<{ resetToken: string; expiresInSeconds: number }> {
    return (await apiSend<{ resetToken: string; expiresInSeconds: number }>('POST', '/auth/forgot-password/verify', { email, otp })).data;
  },
  /** Password reset, step 3: spends the reset token and sets the new password. Every older session is signed out. */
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
