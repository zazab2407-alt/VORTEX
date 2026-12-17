// 2026-12-13: records the owner's explicit statement that the three approved fallback photos are licensed for use in the store.
// Only the owner's own words are recorded; no generator, model, date or terms are invented.
import { readFileSync, writeFileSync } from 'node:fs';
const LEDGER = 'server/src/seed/fallbackLedger.json';
const data = JSON.parse(readFileSync(LEDGER, 'utf8'));
for (const slug of ['current-swim-shorts', 'pace-running-tights', 'hydra-shaker-bottle']) {
  const r = data.records.find((x) => x.slug === slug);
  if (r.status !== 'approved') throw new Error(slug + ' is not approved');
  r.licence = 'Owner statement (2026-12-13): the owner states this image is licensed for use in the VORTEX store. AI-generated, supplied by the owner. The generator and its terms are not recorded here.';
  r.licenceConfirmedByOwner = '2026-12-13';
}
writeFileSync(LEDGER, JSON.stringify(data, null, 2) + '\n');
console.log('ledger updated');
