// 2026-12-07: licence record for the extra Hydra photo (orange), copied unchanged from products/products/ai/hydra-shaker-bottle.webp.
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'server/src/seed/demoImages.json';
const data = JSON.parse(readFileSync(F, 'utf8'));
const file = '/images/products/demo/hydra-shaker-bottle-orange.webp';
if (!data.records.some((r) => r.file === file)) {
  data.records.push({
    kind: 'product-photo',
    photo: 'hydra-shaker-bottle-orange',
    file,
    sourceTitle: 'AI-generated product image (from the owner\'s products/ai folder; generator tool not recorded)',
    sourcePage: 'owner-supplied file (no public source page)',
    artist: 'AI-generated, supplied by the VORTEX owner',
    artistFromMetadata: null,
    licence: 'Owner-supplied AI-generated image (owner confirmed AI-generated; commercial-use terms of the generator not recorded)',
    licenceText: 'AI-generated, not a photograph of a real product. The owner confirmed it is AI-generated. The generator and its terms are not recorded here: the owner must confirm commercial use. Orange is a catalogue colour of Hydra Shaker Bottle.',
    licenceUrl: '',
    originalPixels: 'unknown',
    modified: 'None. Copied unchanged (980x1225) from products/products/ai/hydra-shaker-bottle.webp.',
    usedBy: ['hydra-shaker-bottle'],
  });
}
writeFileSync(F, JSON.stringify(data, null, 2) + '\n');
console.log('records:', data.records.length);
