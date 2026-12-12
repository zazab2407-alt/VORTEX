// One-off review record, 2026-12-07: updates server/src/seed/fallbackLedger.json after the visual review of the owner's new fallback photos.
// Kept in _review as the audit trail. Run from F:\vortex:  node products/_review/update_ledger_2026-12-07.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const LEDGER = 'server/src/seed/fallbackLedger.json';
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const data = JSON.parse(readFileSync(LEDGER, 'utf8'));
const rec = (slug) => data.records.find((r) => r.slug === slug);

const SOURCE = 'AI-generated product image supplied by the VORTEX owner (generator tool not recorded)';
const LICENCE = 'Owner-supplied AI-generated image (owner confirmed it is AI-generated, 2026-12-07). Not a photograph of a real product. The generator\'s commercial-use terms are not recorded here: the owner must confirm them.';
const REVIEWED = '2026-12-07';

// 1. cadence-crop-tee: the owner's new photo had been recorded as the product's PLACEHOLDER (and had overwritten placeholders/cadence-crop-tee.webp).
//    The original branded placeholder was restored from git HEAD; the photo is reviewed as a photo and blocked (colour does not match).
const cadence = rec('cadence-crop-tee');
cadence.sha256 = sha('client/public/images/products/fallback/cadence-crop-tee.webp');
cadence.status = 'blocked';
cadence.reason = 'AI-generated photo of a PINK crop tee with the word CADENCE on the chest. The catalogue offers white and olive only, so it does not show this product\'s colours.';
cadence.placeholderSha256 = sha('client/public/images/products/placeholders/cadence-crop-tee.webp');
cadence.reviewedAt = REVIEWED;

// 2. Approved after a full-size visual check against name, description, category and catalogue colours.
const approvals = {
  'current-swim-shorts': 'Navy swim shorts with drawcord and contrast piping. Navy is a catalogue colour; the tonal CURRENT mark is the product name, no third-party logo. 896x1200.',
  'hydra-shaker-bottle': 'Black shaker with flip-top lid and loop. Black is a catalogue colour; HYDRA is the product name, no third-party logo. Landscape 1376x768: shown whole, never cropped.',
  'pace-running-tights': 'Black high-waist running tights with reflective piping. Black is a catalogue colour; the PACE mark is the product name, no third-party logo. 896x1200.',
};
for (const [slug, reason] of Object.entries(approvals)) {
  const r = rec(slug);
  r.sha256 = sha(`client/public/images/products/fallback/${slug}.webp`);
  r.status = 'approved';
  r.reason = reason;
  r.source = SOURCE;
  r.licence = LICENCE;
  r.aiGenerated = true;
  r.reviewedAt = REVIEWED;
}

// 3. Re-confirmed as blocked after viewing the full-size file again (reasons unchanged except the added date).
for (const slug of ['balance-pilates-bodysuit', 'lagoon-two-piece-set', 'riptide-training-swim-trunks', 'tide-racerback-swimsuit']) {
  rec(slug).reviewedAt = REVIEWED;
}
rec('riptide-training-swim-trunks').reason = 'AI-generated photo of navy trunks with teal side stripes. The catalogue offers black, orange and grey only.';
rec('lagoon-two-piece-set').reason = 'AI-generated photo of a teal top and full-length teal leggings. The catalogue offers navy and sand, and the description says high-rise bottoms for swimming.';
rec('tide-racerback-swimsuit').reason = 'Navy swimsuit with a large wave emblem and the TIDE logotype. It looks like a third-party brand mark and does not match the plain chlorine-resistant swimsuit described. Not cleared for use.';

writeFileSync(LEDGER, JSON.stringify(data, null, 2) + '\n');
console.log('ledger updated');
