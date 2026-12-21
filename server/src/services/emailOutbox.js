import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { EmailOutbox, Order } from '../models/index.js';
import { isEmailConfigured, sendOrderConfirmation } from './mailer.js';

/**
 * Durable, database-backed email outbox. A job is written in the same request that creates an order, so a crash or restart
 * can never lose a confirmation. Workers claim jobs with one atomic update, so any number of workers (or processes) can run
 * safely and a job is claimed by exactly one of them at a time.
 *
 * Delivery is at-least-once: SMTP cannot be made idempotent. If the process dies after the mail server accepted a message
 * but before the job was marked sent, the job is retried after its lease expires, so the customer may receive one duplicate.
 * Duplicates of the ORDER itself are impossible: this module never creates or changes orders, only reads them.
 */

/** Tunable limits. `leaseMs` must be longer than the longest send (the mailer allows up to 30 s). Tests shrink these. */
export const outboxLimits = { maxAttempts: 5, leaseMs: 120_000, baseDelayMs: 30_000, maxDelayMs: 3_600_000, pollMs: 5_000, notConfiguredDelayMs: 600_000 };

export const workerId = `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

/** Delay before the next try after `attempts` tries so far: 30 s, 60 s, 2 min, 4 min ... capped at one hour. */
export function retryDelayMs(attempts) {
  return Math.min(outboxLimits.baseDelayMs * 2 ** Math.max(0, attempts - 1), outboxLimits.maxDelayMs);
}

export const confirmationKey = (orderId) => `order-confirmation:${String(orderId)}`;

/** Records that an order confirmation must be sent. Enqueueing the same order twice creates one job (idempotent). */
export async function enqueueOrderConfirmation(orderId, now = new Date()) {
  const dedupeKey = confirmationKey(orderId);
  try {
    await EmailOutbox.updateOne(
      { dedupeKey },
      { $setOnInsert: { dedupeKey, kind: 'order-confirmation', orderId, status: 'pending', attempts: 0, nextAttemptAt: now } },
      { upsert: true }
    );
  } catch (err) {
    if (err.code !== 11000) throw err; // a parallel request queued the same job first: that is the desired outcome
  }
}

/**
 * Takes the next job that is due: a pending job whose time has come, or a processing job whose lease has expired (its worker
 * crashed). The filter and the update are one atomic operation, so two workers can never both claim the same job.
 */
export async function claimNext(now = new Date()) {
  return EmailOutbox.findOneAndUpdate(
    { $or: [{ status: 'pending', nextAttemptAt: { $lte: now } }, { status: 'processing', lockedUntil: { $lt: now } }] },
    { $set: { status: 'processing', lockedBy: workerId, lockedUntil: new Date(now.getTime() + outboxLimits.leaseMs) }, $inc: { attempts: 1 } },
    { sort: { nextAttemptAt: 1 }, returnDocument: 'after' }
  ).lean();
}

/** Writes the job's outcome, but only while this worker still holds the lease (a worker that lost its lease must not overwrite). */
async function settle(job, patch, { refundAttempt = false } = {}) {
  const update = { $set: { ...patch, lockedBy: null, lockedUntil: null } };
  if (refundAttempt) update.$inc = { attempts: -1 };
  // A database error here is retried briefly: a job left "processing" is only recovered after the lease expires.
  for (let i = 0; ; i++) {
    try {
      const res = await EmailOutbox.updateOne({ _id: job._id, status: 'processing', lockedBy: workerId }, update);
      if (res.matchedCount !== 1) console.warn('[mail] an outbox job changed owner while it was being sent; the newer owner decides its state');
      return;
    } catch (err) {
      if (i >= 2) throw err;
      await new Promise((r) => { setTimeout(r, 200 * (i + 1)); });
    }
  }
}

/** Records the email outcome on the order for the admin screens. Never throws: the job state is what matters for delivery. */
async function recordOrderEmail(orderId, status) {
  try { await Order.updateOne({ _id: orderId }, { confirmationEmail: status }); }
  catch (err) { console.error(`[mail] could not record the email status on an order (${err.name})`); }
}

/** Sends one claimed job. Permanent refusals stop at once; temporary failures back off; the attempt limit always ends the job. */
export async function processJob(job) {
  const order = await Order.findById(job.orderId).lean();
  if (!order) return settle(job, { status: 'failed', lastError: 'order_missing' });
  if (!isEmailConfigured()) {
    // Not an attempt: the job stays due for later, so the email goes out once email is set up.
    await recordOrderEmail(order._id, 'not_configured');
    return settle(job, { status: 'pending', nextAttemptAt: new Date(Date.now() + outboxLimits.notConfiguredDelayMs), lastError: 'smtp_not_configured' }, { refundAttempt: true });
  }
  if (job.attempts > outboxLimits.maxAttempts) {
    // Only reachable when a job has been taken over repeatedly after crashes: stop the loop instead of sending again.
    await recordOrderEmail(order._id, 'failed');
    return settle(job, { status: 'failed', lastError: 'retry_limit_reached' });
  }

  // Lease check before the send. If another worker took this job over after our lease expired, sending now would duplicate the
  // email that worker is already handling, so this worker stops and leaves the job to its current owner.
  const stillOwned = await EmailOutbox.exists({ _id: job._id, status: 'processing', lockedBy: job.lockedBy });
  if (!stillOwned) {
    console.warn('[mail] an outbox job was taken over by another worker before it was sent; not sending it here');
    return 'lease-lost';
  }

  let result;
  try { result = await sendOrderConfirmation(order, {}, { detailed: true }); } catch { result = { sent: false, reason: 'failed', code: 'exception' }; }
  const code = String(result.code ?? 'failed').slice(0, 60);

  if (result.sent) {
    await settle(job, { status: 'sent', sentAt: new Date(), lastError: null }); // delivery is recorded first, so a retry can never send it again
    await recordOrderEmail(order._id, 'sent');
    return 'sent';
  }
  await recordOrderEmail(order._id, 'failed');
  if (result.permanent) return settle(job, { status: 'failed', lastError: code });
  if (job.attempts >= outboxLimits.maxAttempts) return settle(job, { status: 'failed', lastError: 'retry_limit_reached' });
  return settle(job, { status: 'pending', nextAttemptAt: new Date(Date.now() + retryDelayMs(job.attempts)), lastError: code });
}

/** Every pump that is running right now (the background poll, a checkout, a drain). Shutdown waits for these, not only for checkout sends. */
const runningPumps = new Set();

/**
 * Set at shutdown: from then on NOTHING new is claimed. A job that is already claimed finishes (sent and recorded, or rescheduled); jobs
 * that are still waiting stay untouched in the database, so the next start sends them. Cleared by startOutboxWorker().
 */
let shuttingDown = false;
export const isOutboxShuttingDown = () => shuttingDown;

/** Keeps claiming and sending due jobs until none are left. Several calls may run at once; claims never overlap. */
export function pump() {
  const run = (async () => {
    for (;;) {
      if (shuttingDown) return; // a job already in hand was finished by the previous round; do not take another during shutdown
      let job;
      try { job = await claimNext(); } catch (err) { console.error(`[mail] outbox claim failed (${err.name})`); return; }
      if (!job) return;
      try { await processJob(job); }
      catch (err) { console.error(`[mail] an outbox job could not be finished (${err.name}); it will be retried when its lease expires`); }
    }
  })();
  runningPumps.add(run);
  run.finally(() => runningPumps.delete(run));
  return run;
}

/** Resolves when every pump running now has finished (each job it claimed has been sent and recorded, or rescheduled). Never rejects. */
export const settleOutboxPumps = () => Promise.allSettled([...runningPumps]);


let timer = null;
let pruneTimer = null;
/** Starts the background poll and the daily retention cleanup. Also sends anything left over from before a restart, right away. Idempotent. */
export function startOutboxWorker() {
  shuttingDown = false; // a (re)start means the process is serving again
  if (timer) return;
  timer = setInterval(() => { pump(); }, outboxLimits.pollMs);
  timer.unref();
  pruneTimer = setInterval(() => { pruneOutbox().catch((err) => console.error(`[mail] outbox cleanup failed (${err.name})`)); }, 24 * 3_600_000);
  pruneTimer.unref();
  pump();
}
/** Stops the poll and the cleanup. Jobs already claimed keep running until they finish (see drainNotifications in orderService). */
export function stopOutboxWorker() {
  clearInterval(timer);
  clearInterval(pruneTimer);
  timer = null;
  pruneTimer = null;
}
export const isOutboxWorkerRunning = () => timer !== null;

/**
 * Shutdown: stops the poll AND refuses every new claim (including pumps started by checkouts that are still finishing), so the only work
 * left is what is already in flight. Waiting jobs are not lost: they are rows in the database. Safe to call any number of times.
 */
export function shutdownOutboxWorker() {
  shuttingDown = true;
  stopOutboxWorker();
}
/** Test support only: lets a test that simulated a shutdown use the outbox again. */
export const resetOutboxShutdownForTests = () => { shuttingDown = false; };

/**
 * Retention: removes FINISHED jobs (sent or failed) whose last change is older than `days`. Pending and processing jobs are never
 * touched, whatever their age: a pending job is still owed an email, and a processing job may still be held by a live worker.
 * Failed jobs are kept for a while so an admin can see what went wrong. Returns the number of rows removed.
 */
export const OUTBOX_RETENTION_DAYS = 30;
export async function pruneOutbox(now = new Date(), days = OUTBOX_RETENTION_DAYS) {
  const cutoff = new Date(now.getTime() - days * 864e5);
  const res = await EmailOutbox.deleteMany({ status: { $in: ['sent', 'failed'] }, updatedAt: { $lt: cutoff } });
  return res.deletedCount ?? 0;
}

/**
 * Operational counts for admins. Contains no customer details, no addresses and no error text: only numbers and the age of
 * the oldest waiting job, so a stuck queue is visible without exposing anyone's information.
 */
export async function outboxStats(now = new Date()) {
  const rows = await EmailOutbox.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, oldest: { $min: '$createdAt' } } }]);
  const byStatus = { pending: 0, processing: 0, sent: 0, failed: 0, not_configured: 0 };
  let oldestPendingSeconds = null;
  for (const r of rows) {
    byStatus[r._id] = r.count;
    if (r._id === 'pending' && r.oldest) oldestPendingSeconds = Math.round((now - r.oldest) / 1000);
  }
  const staleProcessing = await EmailOutbox.countDocuments({ status: 'processing', lockedUntil: { $lt: now } });
  return { byStatus, staleProcessing, oldestPendingSeconds, workerRunning: isOutboxWorkerRunning() };
}
