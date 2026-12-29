import { config } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import app from './app.js';
import { isEmailConfigured, verifySmtp } from './services/mailer.js';
import { drainNotifications } from './services/orderService.js';
import { shutdownOutboxWorker, startOutboxWorker } from './services/emailOutbox.js';
import { closeAllEventStreams } from './services/adminEvents.js';
import { backfillProductVisibility } from './services/categoryVisibility.js';
import { completePendingUploadDeletions } from './services/imageService.js';
import { createShutdown } from './lifecycle/shutdown.js';

async function main() {
  await connectDB();
  // Products saved before the `categoryHidden` flag existed get it now, BEFORE the first request can reserve stock (idempotent: a second start changes nothing)
  const { visible, hidden } = await backfillProductVisibility();
  if (visible || hidden) console.log(`[db] Category visibility flags filled in: ${visible} product(s) visible, ${hidden} hidden.`);
  // Picture removals that a crash interrupted are finished before the first request (idempotent; see services/imageService.js).
  const finishedRemovals = await completePendingUploadDeletions();
  if (finishedRemovals) console.log(`[uploads] Finished ${finishedRemovals} interrupted picture removal(s).`);
  // Order confirmation emails live in the database outbox: starting the worker also sends anything still waiting from before a restart.
  startOutboxWorker();
  const server = app.listen(config.port, () => console.log(`[api] VORTEX API listening on port ${config.port} (${config.env})`));
  // Keep idle connections open longer than a load balancer does (see keepAliveTimeoutMs in config/env.js); headersTimeout must exceed it.
  server.keepAliveTimeout = config.keepAliveTimeoutMs;
  server.headersTimeout = config.keepAliveTimeoutMs + 1_000;

  // Non-blocking: a wrong SMTP setting is reported once at startup instead of on the first customer order. Never prints credentials.
  if (isEmailConfigured()) {
    verifySmtp().then((r) => console.log(r.ok ? '[mail] SMTP connection verified.' : `[mail] SMTP check failed (${r.reason}). Orders still work; emails will not be delivered until this is fixed.`));
  } else {
    console.log('[mail] SMTP is not configured: order confirmation and contact emails are disabled.');
  }
  // The order of the steps, the 8 s e-mail drain, the 10 s hard limit and "a second signal does nothing" are in lifecycle/shutdown.js (tested there).
  // Confirmation emails are sent in the background: no new ones are picked up, the ones already claimed finish (and are recorded on their
  // orders) before the database closes. The live admin streams never end on their own and would keep server.close() waiting: they end first.
  const shutdown = createShutdown({ server, stopWorker: shutdownOutboxWorker, closeStreams: closeAllEventStreams, drain: drainNotifications, disconnect: disconnectDB });
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (err) => { console.error('[fatal] Unhandled rejection:', err); process.exit(1); });
main().catch((err) => { console.error('[fatal] Could not start server:', err.message); process.exit(1); });
