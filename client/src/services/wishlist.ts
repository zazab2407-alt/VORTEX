import { apiGet, apiSend } from './http';

/**
 * The signed-in customer's own wishlist on the server. The owner is decided by the login cookie, never by anything sent here:
 * the only value that leaves the browser is a product id.
 */
export const wishlistService = {
  /** `ids` are the products that can be viewed now; `unavailable` counts saved ones that cannot be at the moment (still saved). */
  async list(signal?: AbortSignal): Promise<{ ids: string[]; unavailable?: number }> {
    return (await apiGet<{ ids: string[]; unavailable?: number }>('/wishlist', { signal })).data;
  },
  async add(productId: string): Promise<void> {
    await apiSend('PUT', `/wishlist/${encodeURIComponent(productId)}`);
  },
  async remove(productId: string): Promise<void> {
    await apiSend('DELETE', `/wishlist/${encodeURIComponent(productId)}`);
  },
};
