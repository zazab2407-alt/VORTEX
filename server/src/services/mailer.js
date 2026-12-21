import nodemailer from 'nodemailer';
import { config } from '../config/env.js';
import { isPlainEmail } from '../config/settings.js';
import { formatMoney } from '../utils/currency.js';
import { orderLink, renderAccountExists, renderContact, renderOrderConfirmation, renderPasswordResetOtp, renderRegistrationOtp } from './emailTemplates.js';
import { inlineImagesFor } from './emailImages.js';

let transport = null;
let testTransport = null;
/** Tests inject a fake transport; production uses the SMTP settings from .env. */
export const setTransportForTests = (t) => { testTransport = t; };
export const isEmailConfigured = () => Boolean(testTransport || config.smtp.enabled);
/** The contact form needs both a way to send mail and an inbox to send it to (CONTACT_TO). */
export const isContactFormEnabled = () => isEmailConfigured() && Boolean(config.contact.to);

/**
 * The one place that builds the real SMTP transport. Exported so the SMTP stub test can exercise exactly the production
 * options; `overrides` is for tests only (for example a short greetingTimeout).
 */
export function createSmtpTransport(smtp, overrides = {}) {
  return nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    ...overrides,
  });
}

function getTransport() {
  if (testTransport) return testTransport;
  if (!config.smtp.enabled) return null;
  transport ??= createSmtpTransport(config.smtp);
  return transport;
}

const money = (n) => formatMoney(n);
/** One line, no header-injection characters. */
const oneLine = (s, max = 200) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Log the error CODE only: provider messages can echo account names or server details. Never log credentials or message bodies. */
const why = (err) => err?.code || err?.responseCode || (err?.message === 'timeout' ? 'timeout' : 'error');

export function buildConfirmationEmail(order, opts = {}) {
  const orderUrl = opts.orderUrl ?? orderLink(order);
  const lines = (order.items ?? []).map((i) => `${i.quantity} x ${i.name} (${i.size} / ${i.color})  ${money(i.lineTotal)}`);
  const totals = [`Subtotal: ${money(order.subtotal)}`, order.discount > 0 ? `Discount${order.couponCode ? ` (${order.couponCode})` : ''}: -${money(order.discount)}` : null, `Shipping: ${order.shippingCost === 0 ? 'Free' : money(order.shippingCost)}`, `Total: ${money(order.total)}`].filter(Boolean);
  const text = [
    `Thank you for your order, ${order.customer.fullName}!`, '', `Order number: ${order.orderNumber}`, '', ...lines, '', ...totals, '',
    'Payment: Cash on Delivery. Please pay the courier when your order arrives.',
    `Shipping to: ${order.shippingAddress.address}, ${order.shippingAddress.city}`, '',
    'You can track your order any time with your order number and this email address.',
    `View your order: ${orderUrl}`,
  ].join('\n');
  const html = renderOrderConfirmation(order, { ...opts, orderUrl });
  return { subject: `Your ${config.store.name} order ${order.orderNumber}`, text, html };
}

/**
 * The same message with every product picture EMBEDDED in it (inline `cid:` attachments), so the pictures show in Gmail and any other
 * client without needing a public address for the store. A picture that cannot be read is left out and the template falls back to a
 * public link or a styled tile. This is what is actually sent; buildConfirmationEmail stays synchronous for previews and tests.
 */
export async function buildConfirmationEmailWithImages(order, opts = {}) {
  const { map, attachments } = await inlineImagesFor(order.items);
  const mail = buildConfirmationEmail(order, { ...opts, inline: map });
  return attachments.length ? { ...mail, attachments } : mail;
}

/** Sends with a time limit. Resolves { sent: true } ONLY after the mail server accepted the message; never throws. */
async function deliver(mail, { timeoutMs, label, detailed = false }) {
  const t = getTransport();
  if (!t) return { sent: false, reason: 'not_configured' };
  let timer;
  const pending = t.sendMail({ from: config.smtp.from, ...mail });
  let timedOut = false;
  // `detailed` callers (the outbox) also learn WHY it failed; everyone else keeps the original { sent, reason } shape.
  const failed = (extra = {}) => (detailed ? { sent: false, reason: 'failed', ...extra } : { sent: false, reason: 'failed' });
  try {
    await Promise.race([
      pending,
      new Promise((_, rej) => { timer = setTimeout(() => { timedOut = true; rej(new Error('timeout')); }, timeoutMs); }),
    ]);
    return { sent: true };
  } catch (err) {
    console.error(`[mail] ${label} not sent (${why(err)})`);
    // A permanent refusal (SMTP 5xx: bad address, rejected sender, policy) will fail the same way every time; anything else may succeed later.
    const permanent = Number(err?.responseCode) >= 500 && Number(err?.responseCode) < 600;
    if (permanent) { pending.catch(() => {}); return failed({ permanent: true, code: String(why(err)) }); }
    if (timedOut) {
      // The SMTP request is NOT cancelled by our time limit: Nodemailer keeps going until its own connection/socket
      // timeouts. The message may still be accepted, so log the real outcome instead of leaving it unknown.
      pending.then(
        () => console.warn(`[mail] ${label}: the server accepted the message AFTER our ${timeoutMs} ms limit, so it was delivered although reported as not sent`),
        (late) => console.error(`[mail] ${label}: confirmed not sent after the time limit (${why(late)})`),
      );
    } else pending.catch(() => {});
    return failed({ permanent: false, code: String(why(err)) });
  } finally { clearTimeout(timer); }
}


/**
 * Resolves { sent: true } ONLY after the mail server accepted the message. Never throws: an order must not fail
 * because email did. Callers should say "email sent" to the customer only when `sent` is true.
 */
// Runs in the background (queueOrderNotification), so nobody waits on it: allow the transport's own timeouts (8 s connect + 8 s greeting,
// 15 s socket) to decide instead of declaring failure at 5 s while the message may still be on its way.
export async function sendOrderConfirmation(order, { timeoutMs = 30000 } = {}, { detailed = false } = {}) {
  if (!getTransport()) return { sent: false, reason: 'not_configured' };
  // Refuse addresses with quotes, commas, brackets etc.: they are valid in theory but are how mail gets redirected to another domain
  if (!isPlainEmail(order.customer.email)) return detailed ? { sent: false, reason: 'failed', permanent: true, code: 'invalid_address' } : { sent: false, reason: 'failed' };
  return deliver({ to: order.customer.email, ...(await buildConfirmationEmailWithImages(order)) }, { timeoutMs, label: 'order confirmation', detailed });
}

export function buildPasswordResetOtpEmail({ name, code, minutes }) {
  const text = [
    `Hello ${oneLine(name, 80)},`, '', `Your ${config.store.name} password reset code is:`, '', String(code), '',
    `Enter it on the website to choose a new password. The code works once and expires in ${minutes} minutes. Your password does not change until you enter it and choose a new one.`, '',
    `Never share this code with anyone: ${config.store.name} will never ask for it. If you did not ask to reset your password, ignore this email: your password stays the same.`,
  ].join('\n');
  const html = renderPasswordResetOtp({ name: oneLine(name, 80), code, minutes });
  return { subject: oneLine(`Your ${config.store.name} password reset code`, 120), text, html };
}

/** The code is a secret: it goes into the message and nowhere else (never logged; deliver() logs only a label and an error reason). */
export async function sendPasswordResetOtpEmail({ email, name }, code, { minutes, timeoutMs = 8000 }) {
  if (!getTransport()) return { sent: false, reason: 'not_configured' };
  if (!isPlainEmail(email)) return { sent: false, reason: 'failed' };
  return deliver({ to: email, ...buildPasswordResetOtpEmail({ name, code, minutes }) }, { timeoutMs, label: 'password reset code' });
}

export function buildRegistrationOtpEmail({ name, code, minutes }) {
  const text = [
    `Hello ${oneLine(name, 80)},`, '', `Your ${config.store.name} verification code is:`, '', String(code), '',
    `Enter it on the sign-up page to finish creating your account. The code works once and expires in ${minutes} minutes. Your account is only created after you enter it.`, '',
    `Never share this code with anyone: ${config.store.name} will never ask for it. If you did not try to sign up, ignore this email: nothing will happen.`,
  ].join('\n');
  const html = renderRegistrationOtp({ name: oneLine(name, 80), code, minutes });
  return { subject: oneLine(`Your ${config.store.name} verification code: ${code}`, 120), text, html };
}

/** The code is a secret: it goes into the message and nowhere else (never logged; deliver() logs only a label and an error reason). */
export async function sendRegistrationOtpEmail({ email, name }, code, { minutes, timeoutMs = 8000 }) {
  if (!getTransport()) return { sent: false, reason: 'not_configured' };
  if (!isPlainEmail(email)) return { sent: false, reason: 'failed' };
  return deliver({ to: email, ...buildRegistrationOtpEmail({ name, code, minutes }) }, { timeoutMs, label: 'registration code' });
}

/**
 * Sent instead of a verification code when someone signs up with an address that already has an account. It carries no secret.
 * Sending it (rather than saying nothing) keeps the website's answer and timing identical for new and existing addresses.
 */
export function buildAccountExistsEmail({ name, loginUrl, resetUrl }) {
  const text = [
    `Hello ${oneLine(name, 80)},`, '', `Someone tried to create a ${config.store.name} account with this email address, but you already have one.`, '',
    `Log in: ${loginUrl}`, `Forgot your password? ${resetUrl}`, '', 'If this was not you, ignore this email: your account has not been changed.',
  ].join('\n');
  const html = renderAccountExists({ name: oneLine(name, 80), loginUrl, resetUrl });
  return { subject: oneLine(`You already have a ${config.store.name} account`, 120), text, html };
}

export async function sendAccountExistsEmail({ email, name }, links, { timeoutMs = 8000 } = {}) {
  if (!getTransport()) return { sent: false, reason: 'not_configured' };
  if (!isPlainEmail(email)) return { sent: false, reason: 'failed' };
  return deliver({ to: email, ...buildAccountExistsEmail({ name, ...links }) }, { timeoutMs, label: 'account notice' });
}

export function buildContactEmail({ name, email, topic, message }) {
  const n = oneLine(name, 80); const t = oneLine(topic, 40);
  const text = [`New message from the ${config.store.name} contact form`, '', `Name: ${n}`, `Email: ${email}`, `Topic: ${t}`, '', message].join('\n');
  const html = renderContact({ name: n, email, topic: t, message });
  return { subject: oneLine(`[${config.store.name} contact] ${t}: ${n}`, 120), text, html };
}

/** Same honesty rules as order emails: { sent: true } only when the server accepted it. The message is never stored or logged. */
export async function sendContactMessage(input, { timeoutMs = 8000 } = {}) {
  if (!isContactFormEnabled()) return { sent: false, reason: 'not_configured' };
  if (!isPlainEmail(input.email)) return { sent: false, reason: 'invalid_email' };
  return deliver({ to: config.contact.to, replyTo: input.email, ...buildContactEmail(input) }, { timeoutMs, label: 'contact message' });
}

/** Startup check so a typo in SMTP settings is noticed early. Never throws and never prints credentials. */
export async function verifySmtp({ timeoutMs = 8000 } = {}) {
  const t = getTransport();
  if (!t?.verify) return { ok: false, reason: 'not_configured' };
  let timer;
  try {
    await Promise.race([t.verify(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), timeoutMs); })]);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: String(why(err)) };
  } finally { clearTimeout(timer); }
}
