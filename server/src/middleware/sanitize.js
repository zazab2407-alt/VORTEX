/** Blocks NoSQL-operator injection by dropping keys that start with "$" or contain "." from user input.
 * Also drops prototype-pollution keys (`__proto__`, `constructor`, `prototype`): assigning `out.__proto__ = …` would change the
 * prototype of the cleaned object, so those keys are never copied. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const clean = (value) => {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('$') || k.includes('.') || UNSAFE_KEYS.has(k)) continue;
      out[k] = clean(v);
    }
    return out;
  }
  return value;
};

export default function sanitize(req, _res, next) {
  if (req.body) req.body = clean(req.body);
  if (req.params) req.params = clean(req.params);
  if (req.query) {
    const q = clean(req.query);
    for (const k of Object.keys(req.query)) delete req.query[k];
    Object.assign(req.query, q);
  }
  next();
}
export { clean as cleanInput };
