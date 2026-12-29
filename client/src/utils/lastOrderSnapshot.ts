import type { Order } from '../types';

/**
 * What is kept in sessionStorage so the confirmation page still works after a reload. The phone number, the delivery note and the
 * payment ledger are not written to the browser; the name, e-mail, address and items are, because the page shows them.
 * Pure (no browser APIs), so it is tested in Node.
 */
export function confirmationSnapshot(order: Order): Order {
  const { customer, shippingAddress, ...rest } = order;
  return {
    ...rest,
    paymentHistory: [],
    customer: customer ? { fullName: customer.fullName, email: customer.email, phone: '' } : undefined,
    shippingAddress: shippingAddress ? { address: shippingAddress.address, city: shippingAddress.city, notes: '' } : undefined,
  };
}
