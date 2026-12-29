// Mongoose 9 removed `next` from pre middleware. These hooks are rewritten so they run unchanged on Mongoose 8 AND 9:
// no `next` parameter, no next() call (a thrown error / invalidate() still fails validation exactly as before).
import { readFileSync, writeFileSync } from 'node:fs';
const base = 'F:/vortex/server/src/models/';
const edits = {
  'Category.js': [["function makeSlug(next) {", "function makeSlug() {"], ["strict: true });\n  next();\n});", "strict: true });\n});"]],
  'Coupon.js': [["function checkValue(next) {", "function checkValue() {"], ["'Fixed discount is too large');\n  next();\n});", "'Fixed discount is too large');\n});"]],
  'Order.js': [["function checkTotals(next) {", "function checkTotals() {"], ["'Discount cannot exceed the subtotal');\n  next();\n});", "'Discount cannot exceed the subtotal');\n});"], ["function recordStatus(next) {", "function recordStatus() {"], ["this.statusHistory.push({ status: this.status });\n  next();\n});", "this.statusHistory.push({ status: this.status });\n});"]],
  'Product.js': [["function checkProduct(next) {", "function checkProduct() {"], ["    seen.add(key);\n  }\n  next();\n});", "    seen.add(key);\n  }\n});"]],
  'User.js': [["async function hashPassword(next) {", "async function hashPassword() {"], ["if (!this.isModified('password')) return next();", "if (!this.isModified('password')) return;"], ["    this.passwordResetAttempts = 0;\n  }\n  next();\n});", "    this.passwordResetAttempts = 0;\n  }\n});"]],
};
for (const [file, list] of Object.entries(edits)) {
  let t = readFileSync(base + file, 'utf8');
  const crlf = t.includes('\r\n');
  if (crlf) t = t.replace(/\r\n/g, '\n');
  for (const [a, b] of list) { if (!t.includes(a)) throw new Error(`${file}: not found: ${a.slice(0, 60)}`); t = t.replace(a, b); }
  if (crlf) t = t.replace(/\n/g, '\r\n');
  writeFileSync(base + file, t);
  console.log('patched', file);
}
