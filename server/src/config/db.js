import mongoose from 'mongoose';
import { config } from './env.js';
import { transactionsSupported } from '../utils/transaction.js';
import { assertTransactionsForProduction } from '../utils/databaseReadiness.js';

mongoose.set('strictQuery', true);

/**
 * Works with a local MongoDB and with MongoDB Atlas (mongodb+srv://...). For Atlas, put the full connection string in MONGO_URI;
 * keep retryWrites=true&w=majority (Atlas adds them by default). The URI is never logged because it contains the password.
 */
export async function connectDB() {
  mongoose.connection.on('disconnected', () => console.warn('[db] MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => console.log('[db] MongoDB reconnected'));
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 8000, maxPoolSize: config.mongo.maxPoolSize });
  console.log(`[db] Connected to MongoDB (${mongoose.connection.name})`);

  const supported = await transactionsSupported();
  assertTransactionsForProduction({ isProd: config.isProd, supported, mode: config.mongo.transactions });
  if (supported) console.log('[db] Transactions available: checkout and order cancellation are atomic.');
  else console.warn('[db] Standalone MongoDB or MONGO_TRANSACTIONS=off: checkout and cancellation use compensating rollbacks (development only).');
}

/**
 * Production refuses to start without transactions (see utils/databaseReadiness.js). Re-exported for callers that need it.
 */
export { assertTransactionsForProduction } from '../utils/databaseReadiness.js';

export async function disconnectDB() {
  await mongoose.disconnect();
}
