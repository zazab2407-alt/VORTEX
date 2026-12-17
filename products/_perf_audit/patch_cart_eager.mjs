import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/client/src/App.tsx';
let t = readFileSync(F, 'utf8');
const nl = t.includes('\r\n') ? '\r\n' : '\n';
const lazyLine = "const Cart = lazy(() => import('./pages/Cart'));";
if (!t.includes(lazyLine)) throw new Error('cart lazy line missing');
t = t.replace(lazyLine + nl, '');
// eager import next to Home
const anchor = "import Home from './pages/Home';";
if (!t.includes(anchor)) throw new Error('Home import missing');
t = t.replace(anchor, anchor + nl + "import Cart from './pages/Cart'; // eager: shoppers often land on the cart directly, and a lazy cart made the footer jump (layout shift) on a cold load");
const pf = "() => import('./pages/Cart'), ";
if (!t.includes(pf)) throw new Error('prefetch entry missing');
t = t.replace(pf, '');
writeFileSync(F, t);
console.log('ok');
