import nodemailer from 'nodemailer';
import { config } from '../config/env.js';
import { isPlainEmail } from '../config/settings.js';
import { formatMoney } from '../utils/currency.js';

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

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => formatMoney(n);
/** One line, no header-injection characters. */
const oneLine = (s, max = 200) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Log the error CODE only: provider messages can echo account names or server details. Never log credentials or message bodies. */
const why = (err) => err?.code || err?.responseCode || (err?.message === 'timeout' ? 'timeout' : 'error');

export function buildConfirmationEmail(order) {
  const lines = order.items.map((i) => `${i.quantity} x ${i.name} (${i.size} / ${i.color})  ${money(i.lineTotal)}`);
  const totals = [`Subtotal: ${money(order.subtotal)}`, order.discount > 0 ? `Discount${order.couponCode ? ` (${order.couponCode})` : ''}: -${money(order.discount)}` : null, `Shipping: ${order.shippingCost === 0 ? 'Free' : money(order.shippingCost)}`, `Total: ${money(order.total)}`].filter(Boolean);
  const text = [
    `Thank you for your order, ${order.customer.fullName}!`, '', `Order number: ${order.orderNumber}`, '', ...lines, '', ...totals, '',
    'Payment: Cash on Delivery. Please pay the courier when your order arrives.',
    `Shipping to: ${order.shippingAddress.address}, ${order.shippingAddress.city}`, '',
    'You can track your order any time with your order number and this email address.',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px"><h2>Thank you for your order, ${esc(order.customer.fullName)}!</h2><p>Order number: <strong>${esc(order.orderNumber)}</strong></p><ul>${order.items.map((i) => `<li>${i.quantity} x ${esc(i.name)} (${esc(i.size)} / ${esc(i.color)}) - ${money(i.lineTotal)}</li>`).join('')}</ul><p>${totals.map(esc).join('<br>')}</p><p>Payment: Cash on Delivery. Please pay the courier when your order arrives.</p><p>Shipping to: ${esc(order.shippingAddress.address)}, ${esc(order.shippingAddress.city)}</p></div>`;
  return { subject: `Your ${config.store.name} order ${order.orderNumber}`, text, html };
}

/** Sends with a time limit. Resolves { sent: true } ONLY after the mail server accepted the message; never throws. */
async function deliver(mail, { timeoutMs, label }) {
  const t = getTransport();
  if (!t) return { sent: false, reason: 'not_configured' };
  let timer;
  try {
    await Promise.race([
      t.sendMail({ from: config.smtp.from, ...mail }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), timeoutMs); }),
    ]);
    return { sent: true };
  } catch (err) {
    console.error(`[mail] ${label} not sent (${why(err)})`);
    return { sent: false, reason: 'failed' };
  } finally { clearTimeout(timer); }
}

/**
 * Resolves { sent: true } ONLY after the mail server accepted the message. Never throws: an order must not fail
 * because email did. Callers should say "email sent" to the customer only when `sent` is true.
 */
export async function sendOrderConfirmation(order, { timeoutMs = 5000 } = {}) {
  if (!getTransport()) return { sent: false, reason: 'not_configured' };
  // Refuse addresses with quotes, commas, brackets etc.: they are valid in theory but are how mail gets redirected to another domain
  if (!isPlainEmail(order.customer.email)) return { sent: false, reason: 'failed' };
  return deliver({ to: order.customer.email, ...buildConfirmationEmail(order) }, { timeoutMs, label: 'order confirmation' });
}

export function buildPasswordResetEmail({ name, link, minutes }) {
  const text = [
    `Hello ${oneLine(name, 80)},`, '', `Someone asked to reset the password of your ${config.store.name} account. To choose a new password, open this link:`, '', link, '',
    `The link works once and expires in ${minutes} minutes. If you did not ask for it, ignore this email: your password stays the same.`,
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px"><p>Hello ${esc(oneLine(name, 80))},</p><p>Someone asked to reset the password of your ${esc(config.store.name)} account.</p><p><a href="${esc(link)}">Choose a new password</a></p><p>The link works once and expires in ${minutes} minutes. If you did not ask for it, ignore this email: your password stays the same.</p></div>`;
  return { subject: oneLine(`Reset your ${config.store.name} password`, 120), text, html };
}

/** The link is a secret: it goes into the message and nowhere else (never logged). */
export async function sendPasswordReset({ email, name }, link, { minutes, timeoutMs = 8000 }) {
  if (!getTransport()) return { sent: false, reason: 'not_configured' };
  if (!isPlainEmail(email)) return { sent: false, reason: 'failed' };
  return deliver({ to: email, ...buildPasswordResetEmail({ name, link, minutes }) }, { timeoutMs, label: 'password reset' });
}

export function buildVerificationEmail({ name, link, hours }) {
  const text = [
    `Hello ${oneLine(name, 80)},`, '', `Thank you for creating a ${config.store.name} account. To finish, confirm that this email address is yours by opening this link:`, '', link, '',
    `The link works once and expires in ${hours} hours. You will not be able to log in until you have opened it. If you did not create this account, ignore this email: nothing will happen.`,
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px"><p>Hello ${esc(oneLine(name, 80))},</p><p>Thank you for creating a ${esc(config.store.name)} account. To finish, confirm that this email address is yours.</p><p><a href="${esc(link)}">Confirm my email address</a></p><p>The link works once and expires in ${hours} hours. You will not be able to log in until you have opened it. If you did not create this account, ignore this email: nothing will happen.</p></div>`;
  return { subject: oneLine(`Confirm your ${config.store.name} email address`, 120), text, html };
}

/** The link is a secret: it goes into the message and nowhere else (never logged). */
export async function sendVerificationEmail({ email, name }, link, { hours, timeoutMs = 8000 }) {
  if (!getTransport()) return { sent: false, reason: 'not_configured' };
  if (!isPlainEmail(email)) return { sent: false, reason: 'failed' };
  return deliver({ to: email, ...buildVerificationEmail({ name, link, hours }) }, { timeoutMs, label: 'email verification' });
}

/**
 * Sent instead of a verification link when someone signs up with an address that already has an account. It carries no secret.
 * Sending it (rather than saying nothing) keeps the website's answer and timing identical for new and existing addresses.
 */
export function buildAccountExistsEmail({ name, loginUrl, resetUrl }) {
  const text = [
    `Hello ${oneLine(name, 80)},`, '', `Someone tried to create a ${config.store.name} account with this email address, but you already have one.`, '',
    `Log in: ${loginUrl}`, `Forgot your password? ${resetUrl}`, '', 'If this was not you, ignore this email: your account has not been changed.',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px"><p>Hello ${esc(oneLine(name, 80))},</p><p>Someone tried to create a ${esc(config.store.name)} account with this email address, but you already have one.</p><p><a href="${esc(loginUrl)}">Log in</a> &middot; <a href="${esc(resetUrl)}">Forgot your password?</a></p><p>If this was not you, ignore this email: your account has not been changed.</p></div>`;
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
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px"><h2>New contact form message</h2><p><strong>Name:</strong> ${esc(n)}<br><strong>Email:</strong> ${esc(email)}<br><strong>Topic:</strong> ${esc(t)}</p><p style="white-space:pre-wrap">${esc(message)}</p></div>`;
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
