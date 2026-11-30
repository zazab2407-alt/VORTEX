import { apiGet, apiSend } from './http';

/**
 * The signed-in customer's own wishlist on the server. The owner is decided by the login cookie, never by anything sent here:
 * the only value that leaves the browser is a product id.
 */
export const wishlistService = {
  async list(signal?: AbortSignal): Promise<string[]> {
    return (await apiGet<{ ids: string[] }>('/wishlist', { signal })).data.ids;
  },
  async add(productId: string): Promise<void> {
    await apiSend('PUT', `/wishlist/${encodeURIComponent(productId)}`);
  },
  async remove(productId: string): Promise<void> {
    await apiSend('DELETE', `/wishlist/${encodeURIComponent(productId)}`);
  },
};
