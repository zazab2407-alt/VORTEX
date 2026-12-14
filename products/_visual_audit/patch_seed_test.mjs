// Patch server/tests/seed.test.mjs: the 22 owner-supplied AI photos are recorded as Google Gemini (owner statement), not OpenAI.
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/server/tests/seed.test.mjs';
let t = readFileSync(F, 'utf8');
const rep = (a, b) => { if (!t.includes(a)) throw new Error('not found: ' + a.slice(0, 80)); t = t.replace(a, b); };
rep("an AI-generated image under the OpenAI Terms of Use, accepted ONLY with the owner's recorded commercial-use confirmation (decision 2026-12-05, reaffirmed 2026-12-07; see handoff/IMAGE_LICENSES.md).",
    "an AI-generated image made with Google Gemini, accepted ONLY with the owner's recorded statement that commercial use is covered (owner statements of 2026-12-05 and 2026-12-13; see handoff/IMAGE_LICENSES.md).");
rep("const OWNER_CONFIRMED = /^OpenAI Terms of Use \\(commercial use confirmed by owner, \\d{4}-\\d{2}-\\d{2}\\)$/;",
    "const OWNER_CONFIRMED = /^Google Gemini generated image \\(owner states commercial use is covered, \\d{4}-\\d{2}-\\d{2}\\)$/;");
rep("r.sourcePage === 'https://openai.com/policies/terms-of-use/' && r.licenceUrl === r.sourcePage", "r.sourcePage === 'https://policies.google.com/terms' && r.licenceUrl === r.sourcePage");
rep("/confirmed commercial use/.test(r.licenceText || '') && /Generated with ChatGPT/.test(r.artist || '')", "/covers commercial use/.test(r.licenceText || '') && /Generated with Google Gemini/.test(r.artist || '')");
rep("use the OpenAI terms'", "use the Gemini owner statement'");
writeFileSync(F, t);
console.log('patched');
