/**
 * The HTML of every email the store sends, in one visual identity: black header with the wordmark, orange accents, a white card on a
 * light grey page, and a dark footer. Plain text versions live in mailer.js; this file only produces markup.
 *
 * Built for mail clients, not browsers: nested tables, inline styles, no flexbox/grid/JavaScript/external CSS. The only <style> block is
 * a media query for phones. Everything is also readable when that block is stripped (Gmail does this for some accounts) because the
 * layout is fluid: tables are `width:100%; max-width:600px`.
 *
 * Images are used ONLY when they can really be fetched by a mail provider: an https address on a public host. With no public site
 * address configured (local development) every image is left out and a styled fallback is shown, so the email is never broken.
 * Every dynamic value goes through esc(); nothing user-supplied is ever placed in an attribute except as an escaped URL or alt text.
 */
import { readFileSync } from 'node:fs';
import { config } from '../config/env.js';
import { formatMoney } from '../utils/currency.js';
import { emailImageFor, UPLOADED_PHOTO } from '../seed/verifiedPhotos.js';
import { emailJpegPath } from './emailImages.js';

export const BRAND = Object.freeze({ primary: '#FF5A1F', page: '#F4F4F4', card: '#FFFFFF', text: '#171717', muted: '#777777', dark: '#111111', line: '#E6E6E6', soft: '#D6D6D6', onDarkMuted: '#A3A3A3' });
const SANS = "Arial,'Helvetica Neue',Helvetica,sans-serif";
const DISPLAY = "'Barlow Condensed','Arial Narrow',Impact,Arial,sans-serif";
/** Demo photos whose licence (CC BY) requires a credit, from the same ledger the storefront's credits page is generated from. */
const CC_BY_PHOTOS = new Map(JSON.parse(readFileSync(new URL('../seed/demoImages.json', import.meta.url), 'utf8')).records
  .filter((r) => r.licence.startsWith('CC BY ')).map((r) => [r.file, r]));
/** The hero photo for order emails: a JPEG made from the site's CC0 hero (see server/scripts/build-email-assets.mjs). */
export const HERO_PATH = '/images/email/hero.jpg';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const nl2br = (s) => esc(s).replace(/\r\n|\r|\n/g, '<br>');
const money = (n) => formatMoney(n);
/** Only http(s) links are ever put in an href; anything else becomes a harmless "#". */
const href = (u) => (/^https?:\/\//i.test(String(u ?? '').trim()) ? esc(String(u).trim()) : '#');

// ---------- Where images may come from ----------

function isPublicHost(host) {
  if (!host || !host.includes('.')) return false; // "localhost", "intranet": a single label is never public
  if (/^\[/.test(host) || /^[\d.]+$/.test(host)) return false; // IP literals are never used for brand images
  return !/\.(local|localhost|test|invalid|internal|example|lan|home|corp)$/i.test(host);
}

/** `https://shop.com/anything` -> `https://shop.com`, or null when it is not an https address on a public host. */
export function publicOrigin(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' || u.username || u.password || !isPublicHost(u.hostname)) return null;
    return u.origin;
  } catch { return null; }
}

/** The first configured site address that a mail provider could reach, or null (then no image is used). Never invents a domain. */
export const publicAssetBase = (urls = config.clientUrls) => urls.map(publicOrigin).find(Boolean) ?? null;
export const siteBase = () => String(config.clientUrls[0] ?? '').replace(/\/+$/, '');

/** A usable image URL, or null. Accepts an https URL on a public host, or a site path ("/images/...") when a public base exists. */
export function assetUrl(base, src) {
  if (typeof src !== 'string') return null;
  const s = src.trim().replace(/ /g, '%20');
  if (!s) return null;
  if (/^https:\/\//i.test(s)) { try { return publicOrigin(s) ? new URL(s).href : null; } catch { return null; } }
  if (!base || s.includes('..') || !/^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/.test(s)) return null;
  return `${base}${s}`;
}

/** The page of one order: the account page for a signed-in customer, otherwise the tracking page (which still asks for the email). */
export function orderLink(order, site = siteBase()) {
  const n = String(order.orderNumber ?? '');
  return order.user || order.userId ? `${site}/orders/${encodeURIComponent(n)}` : `${site}/track-order?order=${encodeURIComponent(n)}`;
}

// ---------- Building blocks ----------

const S = (size, color = BRAND.text, weight = 400, extra = '') => `font-family:${SANS};font-size:${size}px;line-height:${Math.round(size * 1.5)}px;color:${color};font-weight:${weight};overflow-wrap:anywhere;word-break:break-word;${extra}`;
const D = (size, color, extra = '') => `font-family:${DISPLAY};font-size:${size}px;line-height:${Math.round(size * 1.1)}px;font-weight:800;color:${color};text-transform:uppercase;overflow-wrap:anywhere;word-break:break-word;${extra}`;
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

function wordmark(size, link) {
  const name = flat(config.store.name).toUpperCase() || 'VORTEX';
  const inner = `<span style="${D(size, '#FFFFFF', `letter-spacing:${Math.round(size * 0.12)}px;`)}">${esc(name.slice(0, -1))}<span style="color:${BRAND.primary}">${esc(name.slice(-1))}</span></span>`;
  return link ? `<a href="${href(link)}" style="text-decoration:none;color:#FFFFFF">${inner}</a>` : inner;
}

const button = (label, url) =>
  `<table ${TABLE} align="center" class="btn"><tr><td align="center" bgcolor="${BRAND.primary}" style="border-radius:4px"><a href="${href(url)}" style="display:inline-block;padding:16px 40px;${S(15, '#FFFFFF', 800, 'letter-spacing:2px;text-decoration:none;')}">${label}</a></td></tr></table>`;

/** Literal capitals as well as the CSS: Outlook for Windows ignores text-transform. `text` is always a literal from this file. */
const eyebrow = (text, color = BRAND.primary) => `<p style="margin:0 0 8px;${S(12, color, 800, 'letter-spacing:3px;text-transform:uppercase;')}">${String(text).toUpperCase()}</p>`;
const paragraph = (html, extra = '') => `<p style="margin:0 0 16px;${S(15, BRAND.text, 400, extra)}">${html}</p>`;

/** Dark block with the headline. `heading` may contain a literal <br>; every other value must already be escaped by the caller. */
const titleBand = ({ kicker, heading, sub }) =>
  `<tr><td bgcolor="${BRAND.dark}" align="center" class="px" style="padding:36px 32px 40px">${kicker ? eyebrow(kicker) : ''}<h1 class="h1" style="margin:0;${D(40, '#FFFFFF', 'letter-spacing:1px;')}">${heading}</h1>${sub ? `<p style="margin:14px 0 0;${S(16, BRAND.soft)}">${sub}</p>` : ''}</td></tr>`;

const card = (inner) => `<tr><td bgcolor="${BRAND.card}" class="px" style="padding:32px 32px 12px">${inner}</td></tr>`;

function footer({ note, site }) {
  const links = [['Shop', '/shop'], ['Track order', '/track-order'], ['Contact', '/contact'], ['Returns', '/returns']]
    .map(([label, path]) => `<a href="${href(`${site}${path}`)}" style="${S(12, '#FFFFFF', 700, 'letter-spacing:1.5px;text-decoration:none;text-transform:uppercase;')}">${label}</a>`).join(`<span style="${S(12, BRAND.onDarkMuted)}">&nbsp;&nbsp;|&nbsp;&nbsp;</span>`);
  const { email, phone } = config.contact;
  const reach = [email ? `<a href="mailto:${esc(email)}" style="color:${BRAND.soft};text-decoration:underline">${esc(email)}</a>` : '', phone ? esc(phone) : ''].filter(Boolean).join(' &nbsp;&middot;&nbsp; ');
  return `<tr><td bgcolor="${BRAND.dark}" align="center" class="px" style="padding:32px 32px 28px;border-top:4px solid ${BRAND.primary}">
<div style="margin:0 0 12px">${wordmark(26, site)}</div>
<p style="margin:0 0 18px;${S(14, BRAND.soft)}">Thank you for choosing ${esc(config.store.name)}.</p>
<p style="margin:0 0 16px">${links}</p>
${reach ? `<p style="margin:0 0 14px;${S(13, BRAND.soft)}">${reach}</p>` : ''}
<p style="margin:0 0 6px;${S(12, BRAND.onDarkMuted)}">${note}</p>
<p style="margin:0;${S(12, BRAND.onDarkMuted)}">&copy; ${new Date().getFullYear()} ${esc(config.store.name)}. All rights reserved.</p>
</td></tr>`;
}

/** The full document. `rows` are <tr> elements for the 600px column; `heroRow` (optional) goes between the header and the rows. */
function shell({ subject, preheader, heroRow = '', rows, note, site }) {
  const css = `@media only screen and (max-width:620px){.wrap{width:100%!important}.px{padding-left:20px!important;padding-right:20px!important}.h1{font-size:32px!important;line-height:35px!important}.stack{display:block!important;width:100%!important;padding:0 0 12px 0!important}.btn,.btn td{width:100%!important}.btn a{display:block!important;padding-left:12px!important;padding-right:12px!important}.hero{width:100%!important;height:auto!important}}`;
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${esc(subject)}</title>
<style>${css}</style>
</head>
<body style="margin:0;padding:0;background-color:${BRAND.page}" bgcolor="${BRAND.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${BRAND.page}">${esc(preheader)}${'&nbsp;&zwnj;'.repeat(40)}</div>
<table ${TABLE} width="100%" bgcolor="${BRAND.page}" style="width:100%;background-color:${BRAND.page}"><tr><td align="center" style="padding:24px 12px">
<table ${TABLE} class="wrap" width="600" style="width:100%;max-width:600px">
<tr><td bgcolor="${BRAND.dark}" align="center" style="padding:26px 24px;border-bottom:4px solid ${BRAND.primary}">${wordmark(34, site)}</td></tr>
${heroRow}${rows}
${footer({ note, site })}
</table>
</td></tr></table>
</body>
</html>`;
}

// ---------- Order confirmation ----------

const MAX_LISTED_ITEMS = 30;
const STATUS_LABEL = { pending: 'Pending', confirmed: 'Confirmed', processing: 'Processing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' };
const PAYMENT_LABEL = { cod: 'Cash on Delivery' };

function thumbnail(item, base, apiBase = base, inline = null) {
  const name = flat(item.name);
  // The same rules as the storefront: approved photo first, otherwise the product's placeholder (see seed/verifiedPhotos.js).
  // An admin's upload is served by the API, so it is linked from the API's public address (PUBLIC_API_URL) when one is set.
  const stored = emailImageFor(item.slug, item.image);
  // Uploaded photos are WebP on disk; mail clients show JPEG everywhere, so the e-mail links the JPEG copy the API makes (emailImages.js).
  const uploaded = UPLOADED_PHOTO.test(stored ?? '');
  // A picture embedded in the message itself (`cid:`, see emailImages.inlineImagesFor) needs no public address, so it comes first.
  const cid = inline?.get(stored);
  const src = cid ? `cid:${cid}` : (uploaded ? assetUrl(apiBase, emailJpegPath(stored)) : assetUrl(base, stored));
  if (src) {
    const alt = esc(flat(`${name}${item.color ? `, ${item.color}` : ''}`));
    // A placeholder card is shown whole (contain); a real photo fills the thumbnail (cover). Mail clients that ignore object-fit still get the same box.
    const fit = String(stored).includes('/images/products/placeholders/') ? 'contain' : 'cover';
    return `<img src="${esc(src)}" width="72" height="90" alt="${alt}" style="display:block;width:72px;height:90px;border:0;outline:none;object-fit:${fit};background-color:${BRAND.page};${S(11, BRAND.muted)}">`;
  }
  const initial = esc((Array.from(name)[0] ?? '?').toUpperCase());
  return `<table ${TABLE} width="72"><tr><td width="72" height="90" align="center" valign="middle" bgcolor="${BRAND.page}" style="width:72px;height:90px;${D(30, BRAND.primary)}">${initial}</td></tr></table>`;
}

/** A credit line for the CC BY photos actually shown in this email; empty when none are (or when images are left out). */
function photoCredit(items, base, site, inline = null) {
  if (!base && !inline?.size) return ''; // no picture is shown at all
  const names = [...new Set(items.map((i) => CC_BY_PHOTOS.get(i.imageOrigin ?? emailImageFor(i.slug, i.image))).filter(Boolean).map((r) => `${r.artist} (${r.licence})`))];
  if (!names.length) return '';
  return `<p style="margin:8px 0 0;${S(11, BRAND.muted)}">Product photos: ${names.map(esc).join(', ')}. <a href="${href(`${site}/credits`)}" style="color:${BRAND.muted}">Photo credits</a></p>`;
}

function itemRow(item, base, apiBase, inline = null) {
  const unit = typeof item.unitPrice === 'number' && item.quantity > 1 ? `<br><span style="${S(12, BRAND.muted)}">${money(item.unitPrice)} each</span>` : '';
  const meta = [item.color ? esc(item.color) : '', item.size ? `Size ${esc(item.size)}` : ''].filter(Boolean).join(' &nbsp;&middot;&nbsp; ');
  return `<tr>
<td width="72" valign="top" style="padding:16px 0;border-bottom:1px solid ${BRAND.line}">${thumbnail(item, base, apiBase, inline)}</td>
<td valign="top" style="padding:16px 12px;border-bottom:1px solid ${BRAND.line}"><span style="${S(15, BRAND.text, 700)}">${esc(item.name)}</span><br><span style="${S(13, BRAND.muted)}">${meta}</span><br><span style="${S(13, BRAND.text, 600)}">Qty ${esc(item.quantity)}</span></td>
<td valign="top" align="right" style="padding:16px 0;border-bottom:1px solid ${BRAND.line};white-space:nowrap"><span style="${S(15, BRAND.text, 700)}">${money(item.lineTotal)}</span>${unit}</td>
</tr>`;
}

const sumRow = (label, value, color = BRAND.text) => `<tr><td style="padding:5px 0;${S(14, BRAND.muted)}">${label}</td><td align="right" style="padding:5px 0;${S(14, color, 600)}">${value}</td></tr>`;
const sectionTitle = (text) => `<p style="margin:28px 0 6px;${S(12, BRAND.primary, 800, 'letter-spacing:3px;text-transform:uppercase;')}">${text}</p>`;
const infoBox = (title, inner) => `<table ${TABLE} width="100%" bgcolor="${BRAND.page}" style="background-color:${BRAND.page}"><tr><td style="padding:16px 18px"><p style="margin:0 0 6px;${S(11, BRAND.primary, 800, 'letter-spacing:2px;text-transform:uppercase;')}">${title}</p>${inner}</td></tr></table>`;

function nextSteps() {
  const steps = [['We confirm your order', 'You will get a call or message on the phone number you gave us if we need anything.'], ['We prepare and ship it', 'Your items are packed and handed to the courier.'], ['You pay on delivery', 'Pay the courier in cash when your order arrives.']];
  return `<table ${TABLE} width="100%">${steps.map(([t, d], i) => `<tr><td width="30" valign="top" style="padding:8px 0"><table ${TABLE}><tr><td width="24" height="24" align="center" valign="middle" bgcolor="${BRAND.primary}" style="width:24px;height:24px;${S(13, '#FFFFFF', 800)}">${i + 1}</td></tr></table></td><td valign="top" style="padding:8px 0"><span style="${S(14, BRAND.text, 700)}">${t}</span><br><span style="${S(13, BRAND.muted)}">${d}</span></td></tr>`).join('')}</table>`;
}

/**
 * `base` is the public https origin for images (default: from the configured site addresses; null = no images).
 * `orderUrl` is the "VIEW YOUR ORDER" target (default: orderLink()).
 */
export function renderOrderConfirmation(order, { base = publicAssetBase(), apiBase = publicOrigin(config.publicApiUrl) ?? base, orderUrl, subject, inline = null } = {}) {
  const site = siteBase();
  const url = orderUrl ?? orderLink(order, site);
  const placed = order.createdAt && !Number.isNaN(new Date(order.createdAt).getTime()) ? new Date(order.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
  const hero = assetUrl(base, HERO_PATH);
  const heroRow = hero ? `<tr><td bgcolor="${BRAND.dark}" style="font-size:0;line-height:0"><img class="hero" src="${esc(hero)}" width="600" height="360" alt="${esc(config.store.name)} sportswear" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none"></td></tr>` : '';
  // Gmail cuts a message at ~102 KB and hides the rest (button and footer included), so a very long order lists the first items only.
  // The plain-text part always lists every item.
  const allItems = Array.isArray(order.items) ? order.items : []; // a very old record may have no item list at all: render the rest of the mail
  const shown = allItems.slice(0, MAX_LISTED_ITEMS);
  const hidden = allItems.length - shown.length;
  const more = hidden > 0 ? `<tr><td colspan="3" style="padding:16px 0;${S(14, BRAND.muted, 600)}">+ ${hidden} more item${hidden === 1 ? '' : 's'}. Open your order page to see the full list.</td></tr>` : '';
  const free = order.shippingCost === 0;
  const status = STATUS_LABEL[order.status];
  const payment = PAYMENT_LABEL[order.paymentMethod] ?? 'Cash on Delivery';
  const phone = order.customer.phone ? `<br><span style="${S(14, BRAND.text)}">${esc(order.customer.phone)}</span>` : '';

  const band = `<tr><td bgcolor="${BRAND.dark}" align="center" class="px" style="padding:36px 32px 40px">${eyebrow('Order placed')}<h1 class="h1" style="margin:0;${D(40, '#FFFFFF', 'letter-spacing:1px;')}">THANK YOU FOR<br>YOUR ORDER</h1><p style="margin:14px 0 20px;${S(16, BRAND.soft)}">Hi ${esc(order.customer.fullName)}, your order is in. Here are the details.</p><table ${TABLE} align="center"><tr><td bgcolor="${BRAND.primary}" style="padding:10px 20px;border-radius:3px;${S(15, '#FFFFFF', 700, 'letter-spacing:1px;')}">ORDER NUMBER &nbsp;<strong>${esc(order.orderNumber)}</strong></td></tr></table>${placed ? `<p style="margin:12px 0 0;${S(13, BRAND.onDarkMuted)}">Placed on ${placed}</p>` : ''}</td></tr>`;

  const body = card(`
${sectionTitle('Your items')}
<table ${TABLE} width="100%" style="width:100%">${shown.map((i) => itemRow(i, base, apiBase, inline)).join('')}${more}</table>
${photoCredit(shown, base, site, inline)}
${sectionTitle('Order summary')}
<table ${TABLE} width="100%" style="width:100%">
${sumRow('Subtotal', money(order.subtotal))}
${order.discount > 0 ? sumRow(`Discount${order.couponCode ? ` (${esc(order.couponCode)})` : ''}`, `-${money(order.discount)}`, BRAND.primary) : ''}
${sumRow('Shipping', free ? 'Free' : money(order.shippingCost))}
</table>
<table ${TABLE} width="100%" style="width:100%;margin-top:10px"><tr><td bgcolor="${BRAND.dark}" style="padding:18px 20px;${S(14, '#FFFFFF', 700, 'letter-spacing:2px;text-transform:uppercase;')}">Total</td><td bgcolor="${BRAND.dark}" align="right" style="padding:18px 20px;${D(30, BRAND.primary)}">${money(order.total)}</td></tr></table>
${sectionTitle('Payment &amp; shipping')}
<table ${TABLE} width="100%" style="width:100%"><tr>
<td class="stack" width="50%" valign="top" style="padding-right:8px">${infoBox('Payment', `<span style="${S(14, BRAND.text, 700)}">${payment}</span><br><span style="${S(13, BRAND.muted)}">Please pay the courier when your order arrives.</span>${status ? `<br><span style="${S(13, BRAND.muted)}">Order status: <strong style="color:${BRAND.text}">${status}</strong></span>` : ''}`)}</td>
<td class="stack" width="50%" valign="top" style="padding-left:8px">${infoBox('Ship to', `<span style="${S(14, BRAND.text, 700)}">${esc(order.customer.fullName)}</span><br><span style="${S(14, BRAND.text)}">${esc(order.shippingAddress.address)}, ${esc(order.shippingAddress.city)}</span>${phone}`)}</td>
</tr></table>
${sectionTitle('What happens next')}
${nextSteps()}
<div style="padding:28px 0 8px">${button('VIEW YOUR ORDER', url)}</div>
<p style="margin:12px 0 20px;text-align:center;${S(12, BRAND.muted)}">You can track your order any time with your order number and this email address.<br>Button not working? <a href="${href(url)}" style="color:${BRAND.primary}">Open your order page</a></p>`);

  return shell({ subject: subject ?? `Your ${config.store.name} order ${order.orderNumber}`, preheader: `Order ${flat(order.orderNumber)} is placed. Total ${money(order.total)}, pay on delivery.`, heroRow, rows: `${band}${body}`, site, note: `You are receiving this email because you placed an order at ${esc(config.store.name)}.` });
}

// ---------- Account emails ----------

const note = (html) => `<table ${TABLE} width="100%" bgcolor="${BRAND.page}" style="background-color:${BRAND.page}"><tr><td style="padding:14px 18px;${S(13, BRAND.muted)}">${html}</td></tr></table>`;

/**
 * Password reset by emailed code. The code is a secret: it is rendered into this one message only. It is deliberately NOT in the
 * subject or the preview text, because lock screens and inbox previews show those without opening the message.
 */
export function renderPasswordResetOtp({ name, code, minutes }) {
  const site = siteBase();
  const digits = String(code).split('').map((d) => `<td align="center" style="width:44px;height:56px;border:2px solid ${BRAND.dark};background-color:${BRAND.card};font-family:${DISPLAY};font-size:32px;line-height:56px;font-weight:800;color:${BRAND.dark}">${esc(d)}</td>`).join('<td style="width:6px;font-size:0;line-height:0">&nbsp;</td>');
  return shell({
    subject: `Your ${config.store.name} password reset code`, preheader: `Your password reset code is inside. It expires in ${minutes} minutes.`, site,
    rows: `${titleBand({ kicker: 'Account security', heading: 'RESET YOUR<br>PASSWORD', sub: `Hi ${esc(name)}, we received a request to reset your password.` })}${card(`
${paragraph(`Enter this code on the ${esc(config.store.name)} website to choose a new password:`)}
<table ${TABLE} align="center" style="margin:8px auto 18px"><tr>${digits}</tr></table>
<p style="margin:0 0 20px;text-align:center;${S(13, BRAND.muted)}">Your code: <strong style="letter-spacing:3px;color:${BRAND.text}">${esc(code)}</strong></p>
${note(`The code works once and expires in <strong>${esc(minutes)} minutes</strong>. Your password does not change until you enter the code and choose a new one. <strong>Never share this code with anyone</strong>: ${esc(config.store.name)} will never ask for it by phone, chat or email. If you did not ask to reset your password, ignore this email: your password stays the same.`)}
<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>`)}`,
    note: `You are receiving this email because a password reset was requested for your ${esc(config.store.name)} account.`,
  });
}

/** The code is a secret: it is rendered into this one message and nowhere else. Digits are spaced so they are easy to read and to copy. */
export function renderRegistrationOtp({ name, code, minutes }) {
  const site = siteBase();
  const digits = String(code).split('').map((d) => `<td align="center" style="width:44px;height:56px;border:2px solid ${BRAND.dark};background-color:${BRAND.card};font-family:${DISPLAY};font-size:32px;line-height:56px;font-weight:800;color:${BRAND.dark}">${esc(d)}</td>`).join('<td style="width:6px;font-size:0;line-height:0">&nbsp;</td>');
  return shell({
    subject: `Your ${config.store.name} verification code: ${code}`, preheader: `Your verification code is ${code}. It expires in ${minutes} minutes.`, site,
    rows: `${titleBand({ kicker: 'One last step', heading: 'VERIFY YOUR<br>EMAIL', sub: `Hi ${esc(name)}, welcome to ${esc(config.store.name)}.` })}${card(`
${paragraph(`Enter this code on the ${esc(config.store.name)} sign-up page to finish creating your account:`)}
<table ${TABLE} align="center" style="margin:8px auto 18px"><tr>${digits}</tr></table>
<p style="margin:0 0 20px;text-align:center;${S(13, BRAND.muted)}">Your code: <strong style="letter-spacing:3px;color:${BRAND.text}">${esc(code)}</strong></p>
${note(`The code works once and expires in <strong>${esc(minutes)} minutes</strong>. Your account is created only after you enter it. <strong>Never share this code with anyone</strong>: ${esc(config.store.name)} will never ask for it by phone, chat or email. If you did not try to sign up, ignore this email: nothing will happen.`)}
<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>`)}`,
    note: `You are receiving this email because this address was used to start creating a ${esc(config.store.name)} account.`,
  });
}

export function renderAccountExists({ name, loginUrl, resetUrl }) {
  const site = siteBase();
  return shell({
    subject: `You already have a ${config.store.name} account`, preheader: 'Someone tried to create an account with this address. Nothing has changed.', site,
    rows: `${titleBand({ kicker: 'Account notice', heading: 'YOU ALREADY HAVE<br>AN ACCOUNT', sub: `Hi ${esc(name)}.` })}${card(`
${paragraph(`Someone tried to create a ${esc(config.store.name)} account with this email address, but you already have one.`)}
<div style="padding:8px 0 4px">${button('LOG IN', loginUrl)}</div>
<p style="margin:16px 0 20px;text-align:center;${S(14, BRAND.text)}">Forgot your password? <a href="${href(resetUrl)}" style="color:${BRAND.primary};font-weight:700">Reset it here</a></p>
${note('If this was not you, ignore this email: your account has not been changed.')}
<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>`)}`,
    note: `You are receiving this email because this address was used to sign up at ${esc(config.store.name)}.`,
  });
}

/** Goes to the store owner, not to a customer. */
export function renderContact({ name, email, topic, message }) {
  const site = siteBase();
  const mail = /^[^\s<>"'&]+@[^\s<>"'&]+$/.test(String(email)) ? `<a href="mailto:${esc(email)}" style="color:${BRAND.primary}">${esc(email)}</a>` : esc(email);
  const row = (label, value) => `<tr><td width="90" valign="top" style="padding:6px 0;${S(13, BRAND.muted, 700, 'text-transform:uppercase;letter-spacing:1px;')}">${label}</td><td valign="top" style="padding:6px 0;${S(15, BRAND.text, 600)}">${value}</td></tr>`;
  return shell({
    subject: `[${config.store.name} contact] ${flat(topic)}: ${flat(name)}`, preheader: `New contact form message from ${flat(name)}.`, site,
    rows: `${titleBand({ kicker: 'Contact form', heading: 'NEW<br>MESSAGE' })}${card(`
<table ${TABLE} width="100%" style="width:100%">${row('Name', esc(name))}${row('Email', mail)}${row('Topic', esc(topic))}</table>
<table ${TABLE} width="100%" style="width:100%;margin:16px 0 20px" bgcolor="${BRAND.page}"><tr><td style="padding:18px;${S(15, BRAND.text)}">${nl2br(message)}</td></tr></table>
${paragraph('Reply to this email to answer the customer directly.', `color:${BRAND.muted};font-size:13px;`)}`)}`,
    note: `This message was sent through the ${esc(config.store.name)} contact form.`,
  });
}
