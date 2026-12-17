// Production-mode checks against a real API process started with NODE_ENV=production (isolated DB).
const API = process.env.API || 'http://localhost:5098';
const ORIGIN = 'https://localhost:5174'; // rehearsal origin (ALLOW_LOCAL_REHEARSAL=1): stands in for the real https store address
const out = [];
const ok = (name, pass, extra = '') => { out.push(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`); };
const H = { 'content-type': 'application/json', 'x-requested-with': 'vortex-web', origin: ORIGIN };

let r = await fetch(API + '/api/health'); const hb = await r.json();
ok('health endpoint answers 200 and reports the database', r.status === 200 && hb.db === 'connected', JSON.stringify(hb));
const sec = r.headers;
ok('HSTS sent in production', /max-age=\d+/.test(sec.get('strict-transport-security') || ''), sec.get('strict-transport-security'));
ok('no X-Powered-By', !sec.get('x-powered-by'));
ok('nosniff + frame deny + no-referrer', sec.get('x-content-type-options') === 'nosniff' && /deny/i.test(sec.get('x-frame-options') || '') && sec.get('referrer-policy') === 'no-referrer');
ok('strict CSP on the API', /default-src 'none'/.test(sec.get('content-security-policy') || ''));

// CORS: the documented origin is allowed with credentials, another origin is not.
r = await fetch(API + '/api/products?limit=1', { headers: { origin: ORIGIN } });
ok('allowed origin gets CORS + credentials', r.headers.get('access-control-allow-origin') === ORIGIN && r.headers.get('access-control-allow-credentials') === 'true', r.headers.get('access-control-allow-origin'));
r = await fetch(API + '/api/products?limit=1', { headers: { origin: 'https://evil.invalid' } });
ok('unknown origin gets NO CORS header', !r.headers.get('access-control-allow-origin'));
r = await fetch(API + '/api/auth/login', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-requested-with' } });
ok('preflight from the allowed origin succeeds', r.status < 300 && r.headers.get('access-control-allow-origin') === ORIGIN, 'status ' + r.status);

// CSRF guard: a state-changing call from a disallowed origin is refused.
r = await fetch(API + '/api/auth/login', { method: 'POST', headers: { ...H, origin: 'https://evil.invalid' }, body: JSON.stringify({ email: 'perf-user@example.test', password: 'Perf-User-Pass-2026!x' }) });
ok('login from a disallowed origin is refused', r.status === 403, 'status ' + r.status);

// Login cookie flags under production assumptions.
r = await fetch(API + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email: 'perf-user@example.test', password: 'Perf-User-Pass-2026!x' }) });
const sc = r.headers.get('set-cookie') || '';
ok('login succeeds', r.status === 200, 'status ' + r.status);
ok('cookie is HttpOnly', /HttpOnly/i.test(sc));
ok('cookie is Secure in production', /;\s*Secure/i.test(sc));
ok('cookie has SameSite', /SameSite=(Lax|Strict|None)/i.test(sc), (sc.match(/SameSite=\w+/i) || [''])[0]);
const body = await r.text();
ok('login body does not contain the token or password hash', !/eyJ[A-Za-z0-9_-]{15,}\./.test(body) && !/\$2[aby]\$/.test(body));

// Error handling does not leak internals.
r = await fetch(API + '/api/products/%7B%24ne%3Anull%7D', { headers: { origin: ORIGIN } });
const eb = await r.text();
ok('bad request errors carry no stack trace or file paths', !/at .*\.js:\d+|node_modules|F:\\|C:\\/.test(eb), `status ${r.status}`);
r = await fetch(API + '/api/does-not-exist', { headers: { origin: ORIGIN } });
const nb = await r.text();
ok('unknown API route is a clean 404 JSON', r.status === 404 && !/at .*\.js:\d+/.test(nb));

// Compression: public catalogue is compressed, session routes are not.
r = await fetch(API + '/api/products?limit=50', { headers: { 'accept-encoding': 'gzip', origin: ORIGIN } });
ok('public catalogue JSON is compressed', /gzip|br/.test(r.headers.get('content-encoding') || ''), r.headers.get('content-encoding'));
r = await fetch(API + '/api/auth/me', { headers: { 'accept-encoding': 'gzip', origin: ORIGIN } });
ok('session routes are never compressed', !r.headers.get('content-encoding'), 'status ' + r.status);
console.log(out.join('\n'));
process.exit(out.some((l) => l.startsWith('FAIL')) ? 1 : 0);

