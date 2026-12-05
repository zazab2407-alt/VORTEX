// Builds one VORTEX-branded fallback image per product: client/public/images/products/fallback/<slug>.webp   node scripts/build-fallbacks.mjs
//
// A fallback is shown by the storefront only when a product's own photo fails to load. It is an illustration of the product
// type (a tee, a mat, a bottle...) with the product name and a "photo coming soon" label, so it can never be mistaken for a
// product photograph. It reads the catalogue only (no database) and writes only its own files, so it is safe to re-run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import sharp from 'sharp';
import { PRODUCTS, slugOf } from '../src/seed/catalog.js';

const OUT = fileURLToPath(new URL('../../client/public/images/products/fallback/', import.meta.url));
const W = 1000, H = 1250; // 4:5, the shape of every product card

// Line drawings on a 200x200 grid. One entry per kind of product.
const GLYPHS = {
  tee: 'M62 36 L90 28 Q100 46 110 28 L138 36 L170 70 L150 92 L138 82 L138 172 L62 172 L62 82 L50 92 L30 70 Z',
  croptee: 'M64 50 L90 42 Q100 58 110 42 L136 50 L168 82 L150 102 L138 92 L138 126 L62 126 L62 92 L50 102 L32 82 Z',
  tank: 'M70 28 L86 28 Q100 66 114 28 L130 28 L138 66 L138 172 L62 172 L62 66 Z',
  shorts: 'M54 50 H146 L154 150 H108 L100 96 L92 150 H46 Z',
  swimshorts: 'M54 62 H146 L152 132 H108 L100 104 L92 132 H48 Z M54 74 H146',
  pants: 'M62 30 H138 L148 172 H112 L100 92 L88 172 H52 Z M62 44 H138',
  widepants: 'M62 30 H138 L164 172 H108 L100 84 L92 172 H36 Z M62 44 H138',
  leggings: 'M66 30 H134 L126 172 H108 L100 82 L92 172 H74 Z M66 44 H134',
  hoodie: 'M64 56 L40 150 L58 158 L74 102 L74 172 L126 172 L126 102 L142 158 L160 150 L136 56 Q100 18 64 56 Z M78 50 Q100 88 122 50 M82 142 H118 L114 164 H86 Z',
  jacket: 'M64 54 L40 150 L58 158 L74 102 L74 172 L126 172 L126 102 L142 158 L160 150 L136 54 Q100 26 64 54 Z M100 46 V172 M80 112 H90 M110 112 H120',
  crewneck: 'M70 36 L40 150 L58 158 L74 98 L74 172 L126 172 L126 98 L142 158 L160 150 L130 36 Q100 62 70 36 Z M74 150 H126',
  pullover: 'M70 36 L40 150 L58 158 L74 98 L74 172 L126 172 L126 98 L142 158 L160 150 L130 36 Q100 62 70 36 Z M100 52 V96',
  bra: 'M64 28 L76 28 L80 62 Q100 82 120 62 L124 28 L136 28 L142 92 Q100 132 58 92 Z',
  longbra: 'M64 28 L76 28 L80 62 Q100 82 120 62 L124 28 L136 28 L142 150 H58 Z M58 110 H142',
  swimsuit: 'M70 28 L82 28 L86 70 Q100 90 114 70 L118 28 L130 28 L138 92 Q124 122 130 168 H70 Q76 122 62 92 Z',
  twopiece: 'M56 36 L100 36 L78 86 Z M100 36 L144 36 L122 86 Z M62 122 H138 L112 164 H88 Z',
  swimcap: 'M48 124 Q46 42 100 42 Q154 42 152 124 Q100 142 48 124 Z M70 60 Q100 74 130 60',
  towel: 'M38 52 H162 V150 H38 Z M38 72 H162 M38 130 H162 M52 150 V164 M72 150 V164 M92 150 V164 M112 150 V164 M132 150 V164 M148 150 V164',
  cap: 'M44 112 Q44 50 100 50 Q154 50 154 112 Z M154 104 Q192 106 186 124 Q160 122 124 114 M100 50 V112',
  bottle: 'M80 34 H120 V52 H128 V172 H72 V52 H80 Z M72 52 H128 M72 82 H128 M88 104 H112 M88 124 H112 M88 144 H112',
  duffel: 'M30 84 Q30 62 52 62 H148 Q170 62 170 84 V140 Q170 158 148 158 H52 Q30 158 30 140 Z M70 62 Q70 30 100 30 Q130 30 130 62 M30 108 H170 M84 108 V132 H116 V108',
  gloves: 'M64 104 V62 Q64 54 71 54 Q78 54 78 62 V86 V46 Q78 38 85 38 Q92 38 92 46 V86 V42 Q92 34 99 34 Q106 34 106 42 V90 V52 Q106 44 113 44 Q120 44 120 52 V112 L132 98 Q139 92 145 98 Q150 104 144 111 L118 152 Q106 168 88 168 Q64 168 64 132 Z M66 140 H112',
  mat: 'M62 70 H152 M62 150 H152 M152 70 A14 40 0 0 1 152 150 M62 70 A14 40 0 0 0 62 150 A14 40 0 0 0 62 70 M62 90 A6 20 0 0 0 62 130',
  bands: 'M44 60 H156 A14 14 0 0 1 156 88 H44 A14 14 0 0 1 44 60 Z M44 94 H156 A14 14 0 0 1 156 122 H44 A14 14 0 0 1 44 94 Z M44 128 H156 A14 14 0 0 1 156 156 H44 A14 14 0 0 1 44 128 Z',
  socks: 'M66 30 H110 V98 L142 120 Q162 136 150 158 Q138 174 116 162 L70 132 Z M66 52 H110 M72 122 L100 138',
  vest: 'M64 28 L84 28 Q100 70 116 28 L136 28 L144 172 H56 Z M100 60 V172 M58 104 H142 M57 138 H143',
  belt: 'M16 92 Q100 62 184 92 V118 Q100 88 16 118 Z M68 98 H132 V140 Q100 152 68 140 Z M68 114 H132 M100 98 V114',
  bodysuit: 'M72 28 L84 28 Q100 58 116 28 L128 28 L132 92 L122 122 Q130 144 120 166 H80 Q70 144 78 122 L68 92 Z',
  jumpsuit: 'M70 28 L82 28 Q100 58 118 28 L130 28 L134 84 L122 92 L150 172 H112 L100 110 L88 172 H50 L78 92 L66 84 Z M70 92 H130',
};
const GLYPH_BY_SLUG = {
  'apex-performance-tee': 'tee', 'surge-training-shorts': 'shorts', 'titan-compression-tank': 'tank', 'momentum-tech-hoodie': 'hoodie',
  'velocity-joggers': 'pants', 'stealth-windrunner-jacket': 'jacket', 'aura-seamless-sports-bra': 'bra', 'flux-high-waist-leggings': 'leggings',
  'pulse-cropped-hoodie': 'hoodie', 'nova-training-shorts': 'shorts', 'elevate-longline-bra': 'longbra', 'drift-oversized-tee': 'tee',
  'core-duffel-bag': 'duffel', 'grip-training-gloves': 'gloves', 'vortex-pro-cap': 'cap', 'hydra-shaker-bottle': 'bottle',
  'tide-racerback-swimsuit': 'swimsuit', 'current-swim-shorts': 'swimshorts', 'riptide-training-swim-trunks': 'swimshorts', 'pacific-swim-cap': 'swimcap',
  'lagoon-two-piece-set': 'twopiece', 'dryline-swim-towel': 'towel', 'sprint-split-shorts': 'shorts', 'stride-singlet': 'tank',
  'aero-half-zip-pullover': 'pullover', 'lumen-reflective-vest': 'vest', 'trail-runner-belt': 'belt', 'cadence-crop-tee': 'croptee',
  'pace-running-tights': 'leggings', 'zephyr-running-jacket': 'jacket', 'insight-running-socks-3-pack': 'socks', 'lotus-wide-leg-pants': 'widepants',
  'serene-yoga-top': 'tank', 'balance-pilates-bodysuit': 'bodysuit', 'flow-studio-jumpsuit': 'jumpsuit', 'grounding-yoga-mat': 'mat',
  'stretch-band-set': 'bands', 'calm-oversized-crewneck': 'crewneck', 'pose-lightweight-joggers': 'pants', 'ease-mobility-shorts': 'shorts',
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Split a product name into at most two lines of roughly equal length. */
function wrap(name) {
  const words = name.toUpperCase().split(/\s+/);
  if (name.length <= 17) return [words.join(' ')];
  let best = [name.toUpperCase(), ''], gap = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    if (Math.abs(a.length - b.length) < gap) { gap = Math.abs(a.length - b.length); best = [a, b]; }
  }
  return best;
}

function svgFor(product) {
  const slug = slugOf(product.name);
  const glyph = GLYPHS[GLYPH_BY_SLUG[slug]];
  const lines = wrap(product.name);
  const size = lines.some((l) => l.length > 14) ? 84 : 96;
  const nameY = 860, font = `'Barlow Condensed','Arial Narrow',Impact,sans-serif`;
  const text = lines.map((l, i) => `<text x="80" y="${nameY + i * (size + 6)}" font-family="${font}" font-weight="800" font-size="${size}" fill="#fff" letter-spacing="2">${esc(l)}</text>`).join('');
  const labelY = nameY + lines.length * (size + 6) + 22;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#262626"/><stop offset="1" stop-color="#0a0a0a"/></linearGradient></defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<polygon points="${W},0 ${W},330 ${W - 330},0" fill="#FF5A1F" opacity=".9"/>
<polygon points="0,${H} 0,${H - 150} 150,${H}" fill="#FF5A1F" opacity=".35"/>
<text x="80" y="118" font-family="${font}" font-weight="800" font-size="46" fill="#fff" fill-opacity=".55" letter-spacing="14">VORTEX</text>
<g transform="translate(180 200) scale(3.2)" fill="#FF5A1F" fill-opacity=".14" stroke="#fff" stroke-opacity=".92" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"><path d="${glyph}"/></g>
${text}
<text x="80" y="${labelY}" font-family="${font}" font-weight="700" font-size="34" fill="#FF5A1F" letter-spacing="6">${esc(product.category.toUpperCase())}</text>
<rect x="80" y="${labelY + 30}" width="600" height="56" rx="28" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>
<text x="380" y="${labelY + 67}" text-anchor="middle" font-family="${font}" font-weight="700" font-size="26" fill="#fff" fill-opacity=".8" letter-spacing="4">PRODUCT PHOTO COMING SOON</text>
</svg>`;
}

mkdirSync(OUT, { recursive: true });
const missing = PRODUCTS.map((p) => slugOf(p.name)).filter((s) => !GLYPHS[GLYPH_BY_SLUG[s]]);
if (missing.length) { console.error('No glyph for: ' + missing.join(', ')); process.exit(1); }
let total = 0;
for (const product of PRODUCTS) {
  const buf = await sharp(Buffer.from(svgFor(product))).webp({ quality: 82, effort: 5 }).toBuffer();
  writeFileSync(join(OUT, `${slugOf(product.name)}.webp`), buf);
  total += buf.length;
}
console.log(`Wrote ${PRODUCTS.length} fallbacks to ${OUT} (${(total / 1024).toFixed(0)} KB total)`);
