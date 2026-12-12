// 2026-12-07 (second pass): the Hydra orange record must follow the existing AI-image policy exactly (server/tests/seed.test.mjs accepts only
// open-licence Commons records or the OpenAI-terms record with the owner's dated confirmation). The file comes from the owner's products/ai folder,
// the batch of AI-generated images covered by the owner's 2026-12-05 confirmation and 2026-12-07 reaffirmation.
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'server/src/seed/demoImages.json';
const data = JSON.parse(readFileSync(F, 'utf8'));
const r = data.records.find((x) => x.file === '/images/products/demo/hydra-shaker-bottle-orange.webp');
Object.assign(r, {
  sourceTitle: 'AI-generated product image (ChatGPT / OpenAI image generation)',
  sourcePage: 'https://openai.com/policies/terms-of-use/',
  artist: 'Generated with ChatGPT by the VORTEX owner',
  licence: 'OpenAI Terms of Use (commercial use confirmed by owner, 2026-12-05)',
  licenceText: 'Generated with ChatGPT. Not a photograph of a real product. Owner checked OpenAI\'s Terms of Use on 2026-12-05 and confirmed commercial use. The developer did not verify the terms independently. Re-check if the terms change. This file comes from the owner\'s products/ai folder (the batch the owner confirmed); its individual generation record is not kept.',
  licenceUrl: 'https://openai.com/policies/terms-of-use/',
  modified: 'None. Copied unchanged (980x1225) from products/products/ai/hydra-shaker-bottle.webp. Orange is a catalogue colour of Hydra Shaker Bottle; shown after the primary black photo.',
});
writeFileSync(F, JSON.stringify(data, null, 2) + '\n');
console.log('ok');
