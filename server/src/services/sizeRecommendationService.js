/**
 * Rule-based size recommendation. There is NO machine-learning model here: the result comes only from the approved chart's
 * ranges, the customer's measurements and the fit they asked for. The module is pure (no database, no logging), so body
 * measurements never leave it except in the answer to the person who sent them.
 *
 * A future model can replace `recommendSize` and keep the same input and output.
 */
export const MEASUREMENT_KEYS = ['chest', 'bust', 'waist', 'hip', 'shoulder', 'neck', 'inseam', 'height', 'weight'];
export const BODY_MEASUREMENTS = MEASUREMENT_KEYS.filter((k) => k !== 'height' && k !== 'weight');
export const LENGTH_UNITS = ['cm', 'in'];
export const WEIGHT_UNITS = ['kg', 'lb'];
export const FIT_PREFERENCES = ['slim', 'regular', 'relaxed', 'oversized'];

/** The fit preference moves the girth measurements by this fraction of the CHART'S OWN step between sizes. */
export const FIT_SHIFT = { slim: -0.35, regular: 0, relaxed: 0.5, oversized: 1 };
const GIRTHS = new Set(['chest', 'bust', 'waist', 'hip']);
const WEIGHTS = { chest: 1, bust: 1, waist: 1, hip: 1, shoulder: 0.7, neck: 0.7, inseam: 0.7, height: 0.35, weight: 0.25 };
/** Scores closer than this (in size steps) mean the customer is between two sizes. */
const CLOSE = 0.15;

export const CM_PER_INCH = 2.54;
export const KG_PER_LB = 0.45359237;
export const convertLength = (v, from, to) => (from === to ? v : from === 'in' ? v * CM_PER_INCH : v / CM_PER_INCH);
export const toKg = (v, unit) => (unit === 'lb' ? v * KG_PER_LB : v);

/** Plausible human values in cm (weight in kg). Anything outside is a typing mistake, not a body. */
export const LIMITS = {
  chest: [40, 200], bust: [40, 200], waist: [35, 200], hip: [40, 210], shoulder: [20, 80], neck: [20, 70], inseam: [30, 120], height: [90, 250], weight: [25, 300],
};

/**
 * Validates the raw input and converts it to the chart's units. Returns { values } or { errors: [{ field, message }] }.
 * Error messages never repeat what was typed.
 */
export function normaliseMeasurements(input, { lengthUnit, weightUnit, chartUnit }) {
  const values = {};
  const errors = [];
  for (const [key, raw] of Object.entries(input ?? {})) {
    if (raw === null || raw === undefined) continue;
    if (!MEASUREMENT_KEYS.includes(key)) { errors.push({ field: 'measurements', message: 'Unknown measurement' }); continue; }
    const field = `measurements.${key}`;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) { errors.push({ field, message: `Enter your ${key} as a number` }); continue; }
    const metric = key === 'weight' ? toKg(raw, weightUnit) : convertLength(raw, lengthUnit, 'cm');
    const [lo, hi] = LIMITS[key];
    if (metric < lo || metric > hi) { errors.push({ field, message: `Check your ${key}: that value looks wrong for the unit you chose` }); continue; }
    values[key] = key === 'weight' ? metric : convertLength(metric, 'cm', chartUnit);
  }
  return errors.length ? { errors } : { values };
}

const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const midpoint = (r) => (r.min + r.max) / 2;
const gapTo = (v, r) => (v < r.min ? r.min - v : v > r.max ? v - r.max : 0);
const norm = (s) => String(s).trim().toLowerCase();

/** The typical distance between neighbouring sizes for one measurement, taken from the chart itself. */
function stepFor(sizes, key) {
  const diffs = sizes.slice(1).map((s, i) => Math.abs(midpoint(s.ranges[key]) - midpoint(sizes[i].ranges[key]))).filter((d) => d > 0);
  return median(diffs) || median(sizes.map((s) => s.ranges[key].max - s.ranges[key].min).filter((w) => w > 0)) || 1;
}

function scoreSizes(sizes, keys, values, steps, shift) {
  return sizes.map((size, index) => {
    let total = 0; let weight = 0; let worstBodyGap = 0;
    for (const key of keys) {
      const v = values[key] + (GIRTHS.has(key) ? shift * steps[key] : 0);
      const gap = gapTo(v, size.ranges[key]) / steps[key];
      const off = Math.abs(v - midpoint(size.ranges[key])) / steps[key];
      total += WEIGHTS[key] * (gap + 0.1 * off);
      weight += WEIGHTS[key];
      if (BODY_MEASUREMENTS.includes(key)) worstBodyGap = Math.max(worstBodyGap, gap);
    }
    return { label: size.label, index, score: total / weight, worstBodyGap };
  });
}

/** Lowest score wins; on an exact tie a slim preference takes the smaller size and every other preference the roomier one. */
const rank = (scored, fit) => [...scored].sort((a, b) => (Math.abs(a.score - b.score) > 1e-9 ? a.score - b.score : fit === 'slim' ? a.index - b.index : b.index - a.index));

const list = (keys) => (keys.length < 2 ? keys.join('') : `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}`);

/**
 * @param chart         { measurements: [{key, required}], sizes: [{label, ranges}], fits }
 * @param values        measurements already in the chart's units (see normaliseMeasurements)
 * @param fit           one of FIT_PREFERENCES
 * @param offeredSizes  the size labels the product is sold in
 * @param isAvailable   (label) => boolean. Yes/no only; no stock number ever enters the engine.
 */
export function recommendSize({ chart, values, fit = 'regular', offeredSizes, isAvailable = () => true }) {
  const offered = new Map(offeredSizes.map((s) => [norm(s), s]));
  const sizes = chart.sizes.filter((s) => offered.has(norm(s.label))).map((s) => ({ label: offered.get(norm(s.label)), ranges: s.ranges }));
  if (!sizes.length) return { status: 'no_chart' };

  const used = chart.measurements.map((m) => m.key).filter((k) => values[k] !== undefined && sizes.every((s) => s.ranges[k]));
  const body = chart.measurements.map((m) => m.key).filter((k) => BODY_MEASUREMENTS.includes(k));
  const flagged = chart.measurements.filter((m) => m.required && BODY_MEASUREMENTS.includes(m.key)).map((m) => m.key);
  const keys = flagged.length ? flagged : body;
  const missing = keys.filter((k) => !used.includes(k));
  const base = { fit, missing, confidence: 'insufficient' };
  if (!keys.some((k) => used.includes(k))) return { ...base, status: 'insufficient_data', reason: `Add your ${list(keys)} to get a recommendation. Height and weight alone are not enough.` };

  const steps = Object.fromEntries(used.map((k) => [k, stepFor(sizes, k)]));
  const usedBody = used.filter((k) => BODY_MEASUREMENTS.includes(k));
  const outside = usedBody.filter((k) => values[k] < Math.min(...sizes.map((s) => s.ranges[k].min)) - steps[k] || values[k] > Math.max(...sizes.map((s) => s.ranges[k].max)) + steps[k]);
  if (outside.length) return { ...base, status: 'out_of_range', reason: `Your ${list(outside)} is outside this size chart, so we can't recommend a size. Please check the chart or your measurement.` };

  const [best, second] = rank(scoreSizes(sizes, used, values, steps, FIT_SHIFT[fit]), fit);
  if (best.worstBodyGap > 1.5) return { ...base, status: 'out_of_range', reason: 'Your measurements point to very different sizes, so we can\'t recommend one. Please compare them with the size chart.' };

  // Which size each body measurement would pick on its own: a wide spread means the measurements disagree.
  const picks = usedBody.map((k) => rank(scoreSizes(sizes, [k], values, steps, FIT_SHIFT[fit]), fit)[0].index);
  const spread = Math.max(...picks) - Math.min(...picks);
  const close = Boolean(second) && second.score - best.score < CLOSE;
  const confidence = best.worstBodyGap > 0.5 || spread >= 2 ? 'low' : missing.length || best.worstBodyGap > 0 || spread === 1 || close ? 'medium' : 'high';

  const chosen = sizes[best.index];
  const matched = used.map((key) => {
    const v = values[key]; const r = chosen.ranges[key];
    return { key, position: v < r.min ? 'below' : v > r.max ? 'above' : 'within' };
  });
  const regularSize = fit === 'regular' ? best.label : rank(scoreSizes(sizes, used, values, steps, 0), 'regular')[0].label;

  // An alternative is offered only when it also suits the measurements: never just because it happens to be in stock.
  const available = isAvailable(best.label);
  let alternative = null;
  const suitable = rank(scoreSizes(sizes, used, values, steps, FIT_SHIFT[fit]), fit).filter((s) => s.label !== best.label && s.worstBodyGap <= 0.5 && isAvailable(s.label));
  if (!available && suitable.length) alternative = { size: suitable[0].label, reason: `${best.label} is your best match but it is out of stock. ${suitable[0].label} is available and is the closest ${suitable[0].index > best.index ? 'larger (roomier)' : 'smaller (closer)'} option.` };
  else if (available && close && suitable.some((s) => s.label === second.label)) alternative = { size: second.label, reason: `You are between sizes. ${second.label} would be ${second.index > best.index ? 'roomier' : 'closer-fitting'}.` };

  const reason = `Based on your ${list(used)}, ${best.label} is the closest match in this size chart.`;
  const fitNote = fit === 'regular' ? 'Chosen for a regular fit.'
    : regularSize === best.label ? `For a ${fit} fit this is still the best size; ${fit === 'slim' ? 'a smaller one' : 'a larger one'} would not suit your measurements as well.`
      : `Adjusted for a ${fit} fit. For a regular fit we would suggest ${regularSize}.`;
  return { status: 'recommended', size: best.label, confidence, fit, fitNote, regularSize, reason, matched, missing, available, alternative };
}
