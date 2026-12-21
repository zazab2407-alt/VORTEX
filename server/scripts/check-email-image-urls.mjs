// Read-only check of the image addresses an order e-mail links to, run against the REAL deployed site.
//   node scripts/check-email-image-urls.mjs <image-url> [<image-url> ...]
// Copy the addresses from the e-mail (right-click the picture, "Copy image address"). For each one it makes an anonymous GET, like a
// mail provider's image proxy does, and reports the status, the content type and the real file signature. Exit code 1 if any fails.
// It sends no cookies and writes nothing. It does not prove how Gmail or any other client shows the e-mail; only a real send does.
const urls = process.argv.slice(2);
if (!urls.length) { console.error('Usage: node scripts/check-email-image-urls.mjs <image-url> [<image-url> ...]'); process.exit(2); }

const SIGNATURES = [['jpeg', [0xff, 0xd8, 0xff]], ['png', [0x89, 0x50, 0x4e, 0x47]], ['gif', [0x47, 0x49, 0x46, 0x38]]];
const kind = (b) => {
  const hit = SIGNATURES.find(([, sig]) => sig.every((v, i) => b[i] === v));
  if (hit) return hit[0];
  return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : 'unknown';
};

let failed = 0;
for (const raw of urls) {
  const problems = [];
  let line;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') problems.push('not https');
    if (/^(localhost|127\.|10\.|192\.168\.|\[)/i.test(u.hostname) || !u.hostname.includes('.')) problems.push('not a public host');
    const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'vortex-email-image-check' } });
    const bytes = Buffer.from(await r.arrayBuffer());
    const type = (r.headers.get('content-type') ?? '').split(';')[0].trim();
    const real = kind(bytes);
    if (r.status !== 200) problems.push(`status ${r.status}`);
    if (!type.startsWith('image/')) problems.push(`content-type "${type || 'none'}" is not an image`);
    if (real === 'unknown') problems.push('bytes are not a recognised image');
    if (real === 'webp') problems.push('WebP: some mail clients cannot show it');
    line = `${r.status} ${type || '-'} ${real} ${bytes.length}B`;
  } catch (e) { problems.push(`request failed: ${e.cause?.code ?? e.message}`); line = 'no response'; }
  if (problems.length) failed += 1;
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${raw}\n     ${line}${problems.length ? `  <- ${problems.join('; ')}` : ''}`);
}
console.log(failed ? `${failed} of ${urls.length} address(es) have a problem` : `all ${urls.length} address(es) served an image`);
process.exit(failed ? 1 : 0);
