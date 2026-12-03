/**
 * Admin accounts run the store; they never shop. Every purchase path (cart quote, checkout, order creation) checks this
 * on the server using the role loaded from the database, never a value sent by the browser.
 */
export const ADMIN_SHOPPING_MESSAGE = 'Admin accounts cannot add items to a cart or place orders. Sign in with a customer account to shop.';

export const isAdminShopper = (user) => user?.role === 'admin';
