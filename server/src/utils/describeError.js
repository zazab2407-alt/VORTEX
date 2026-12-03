/**
 * Turns an error into one readable line that keeps the REAL cause (the name, the code and the message of the error and of the
 * errors that caused it) but never leaks a secret: connection strings, the passwords inside them, and any extra secret values
 * passed in (such as the backup encryption key) are replaced before anything is printed.
 *
 *   describeError(err, [process.env.BACKUP_MONGO_URI, process.env.BACKUP_ENCRYPTION_KEY])
 *   -> "MongooseServerSelectionError: connect ECONNREFUSED 127.0.0.1:1 <- caused by Error: ..."
 */
const REDACTED = '<redacted>';

function secretsFrom(values) {
  const out = new Set();
  for (const v of values) {
    if (typeof v !== 'string' || v.length < 4) continue;
    out.add(v);
    if (/^mongodb(\+srv)?:\/\//i.test(v)) {
      try { const u = new URL(v); for (const part of [u.password, decodeURIComponent(u.password), u.username]) if (part && part.length >= 3) out.add(part); } catch { /* an unparsable URI is still redacted as a whole */ }
    }
  }
  return [...out].sort((a, b) => b.length - a.length); // longest first, so a URI goes before the password inside it
}

export function describeError(err, secretValues = []) {
  const secrets = secretsFrom(secretValues);
  const redact = (s) => {
    let text = String(s ?? '');
    for (const secret of secrets) text = text.split(secret).join(REDACTED);
    return text.replace(/mongodb(?:\+srv)?:\/\/[^\s'",)]+/gi, `mongodb://${REDACTED}`).replace(/\b[0-9a-f]{64}\b/gi, REDACTED);
  };
  const parts = [];
  const seen = new Set();
  for (let cur = err, depth = 0; cur && depth < 4 && !seen.has(cur); cur = cur.cause, depth += 1) {
    seen.add(cur);
    if (typeof cur !== 'object') { parts.push(redact(cur)); break; }
    const tag = [cur.name, cur.codeName || cur.code].filter(Boolean).join(' ');
    parts.push(`${tag || 'Error'}: ${redact(cur.message) || '(no message)'}`);
  }
  return parts.join(' <- caused by ');
}
