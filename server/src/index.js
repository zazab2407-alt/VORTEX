import { config } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import app from './app.js';
import { isEmailConfigured, verifySmtp } from './services/mailer.js';
import { drainNotifications } from './services/orderService.js';
import { startOutboxWorker, stopOutboxWorker } from './services/emailOutbox.js';
import { closeAllEventStreams } from './services/adminEvents.js';
import { backfillProductVisibility } from './services/categoryVisibility.js';

async function main() {
  await connectDB();
  // Products saved before the `categoryHidden` flag existed get it now, BEFORE the first request can reserve stock (idempotent: a second start changes nothing)
  const { visible, hidden } = await backfillProductVisibility();
  if (visible || hidden) console.log(`[db] Category visibility flags filled in: ${visible} product(s) visible, ${hidden} hidden.`);
  // Order confirmation emails live in the database outbox: starting the worker also sends anything still waiting from before a restart.
  startOutboxWorker();
  const server = app.listen(config.port, () => console.log(`[api] VORTEX API listening on http://localhost:${config.port} (${config.env})`));

  // Non-blocking: a wrong SMTP setting is reported once at startup instead of on the first customer order. Never prints credentials.
  if (isEmailConfigured()) {
    verifySmtp().then((r) => console.log(r.ok ? '[mail] SMTP connection verified.' : `[mail] SMTP check failed (${r.reason}). Orders still work; emails will not be delivered until this is fixed.`));
  } else {
    console.log('[mail] SMTP is not configured: order confirmation and contact emails are disabled.');
  }
  const shutdown = (signal) => {
    console.log(`\n[api] ${signal} received, shutting down...`);
    // Confirmation emails are sent in the background: stop picking up new ones, let the ones already claimed finish (and be recorded on their orders) before the database closes
    stopOutboxWorker();
    // The live admin streams never end on their own, and the HTTP server will not finish closing while they are open: end them first
    closeAllEventStreams();
    server.close(async () => { await drainNotifications(); await disconnectDB(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (err) => { console.error('[fatal] Unhandled rejection:', err); process.exit(1); });
main().catch((err) => { console.error('[fatal] Could not start server:', err.message); process.exit(1); });
