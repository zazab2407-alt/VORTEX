/**
 * Production refuses to start without transactions. Checkout and cancellation keep stock and orders consistent only when their
 * writes commit together; on a standalone server a crash between two writes leaves stock taken or released wrongly, and no later
 * job repairs that. Pure (no config, no database), so it is tested on its own.
 */
export function assertTransactionsForProduction({ isProd, supported, mode }) {
  if (!isProd || supported) return;
  throw new Error(`Production needs MongoDB transactions (a replica set or MongoDB Atlas). ${mode === 'off' ? 'MONGO_TRANSACTIONS=off is not allowed in production.' : 'This MongoDB server is standalone.'}`);
}
