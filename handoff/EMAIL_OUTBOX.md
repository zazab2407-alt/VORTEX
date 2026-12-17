# Order confirmation email outbox: operations notes

Order confirmation emails are stored in the database (collection `emailoutbox`) when an order is placed, then sent by a background
worker. This file explains what is guaranteed, what is not, and how old records are cleaned up.

## Guarantees

- A confirmation is recorded in the database in the same request that creates the order. A restart cannot lose it.
- Checkout never waits for the mail server.
- An email failure never changes or removes the order.
- Only one job exists per order (a unique key on the order id), so repeated enqueueing is harmless.
- Two workers (or two server processes) never send the same job at the same time: a job is claimed with one atomic update.
- A job whose worker crashed is taken over after its lease expires (2 minutes).
- Retries back off exponentially (30 s, 60 s, 2 min, ...), capped at 1 hour, and stop after 5 attempts.
- A permanent refusal from the mail server (SMTP 5xx, or an invalid customer address) is not retried.
- SMTP waits are bounded (8 s connect, 8 s greeting, 15 s socket, 30 s overall per message).

## Limitation: delivery is at-least-once, not exactly-once

SMTP has no way to say "this message is already delivered". The worker therefore cannot guarantee exactly one email.

Duplicate-send scenarios:

1. **Crash after the mail server accepted the message, before the job was marked sent.** The lease expires and another worker sends
   the same confirmation again. The customer may receive two identical emails. The order itself is not duplicated.
2. **Database unavailable while marking the job sent.** The job is retried after its lease expires; the customer may receive a second email.
3. **Slow mail server that times out.** The message may still be accepted after the worker gave up. The worker logs this case, then
   retries later, so a duplicate is possible.

What is never duplicated: orders, stock deductions, coupon redemptions, and payment records. Those are written by the checkout
path, not by the worker.

Operational mitigation: a duplicate confirmation is harmless (it carries the same order number and total). Investigate a customer
complaint by looking at the job's `attempts` and `lastError` fields, which are visible to the admin through `outboxStats()`.

## Retention policy

- `sent` and `failed` jobs whose last change is older than **30 days** are deleted by a daily cleanup started with the worker.
- `pending` and `processing` jobs are **never** deleted, whatever their age. A pending job is still owed an email; a processing job may
  still be held by a live worker.
- Failed jobs are kept for 30 days so an admin can see why a confirmation was not delivered.
- The cleanup is covered by tests (`tests/emailOutbox.test.mjs`: "retention removes only OLD finished jobs ...").

## Recovery checks (covered by tests)

- Pending jobs left by a restart are sent when the worker starts.
- A job left `processing` by a crashed worker is taken over after the lease expires.
- A job still locked by a live worker is not taken.
- Concurrent claims of one job: exactly one succeeds.
- A missing order fails the job rather than retrying forever.
- A failed database write while recording status does not lose the delivery.

## Operating the outbox

- Stuck queue: `outboxStats()` returns counts per status, the number of stale processing jobs, and the age of the oldest pending job.
  It contains no customer data.
- Graceful shutdown: the poll stops, jobs already claimed finish within 8 seconds, and jobs not yet due stay in the database.
