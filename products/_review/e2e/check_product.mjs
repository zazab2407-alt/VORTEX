const API = 'http://localhost:5055/api';
const login = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'vortex-web' }, body: JSON.stringify({ email: 'visual-check@example.test', password: 'VisualCheck-2026-ok' }) });
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const id = '6b1c75dcd66cdffe84d03095';
const r = await fetch(`${API}/admin/products/${id}`, { headers: { Cookie: cookie, 'X-Requested-With': 'vortex-web' } });
const j = await r.json();
console.log(JSON.stringify({ status: r.status, images: j.data?.images, slug: j.data?.slug }, null, 1));
