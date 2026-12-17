// Turns the rarely-first-visited storefront pages into lazy chunks (home, shop and product pages stay in the entry bundle: they are what people land on).
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/client/src/App.tsx';
let t = readFileSync(F, 'utf8');
const lazyPages = ['Cart', 'Wishlist', 'Checkout', 'OrderConfirmation', 'OrderDetail', 'TrackOrder', 'Login', 'Register', 'ForgotPassword', 'ResetPassword', 'VerifyEmail', 'Account', 'NotFound', 'Faq', 'Contact', 'Privacy', 'Returns', 'Credits'];
const nl = t.includes('\r\n') ? '\r\n' : '\n';
const removed = [];
for (const p of lazyPages) {
  const line = `import ${p} from './pages/${p}';`;
  if (!t.includes(line)) throw new Error('missing import ' + p);
  t = t.replace(line + nl, '');
  removed.push(p);
}
const block = [
  '// Storefront pages that are not the usual landing pages load on demand (code splitting): a first visit to the home, shop or product page',
  '// no longer downloads checkout, account, login or policy code. The Suspense in <Root> shows the spinner while a chunk loads.',
  ...removed.map((p) => `const ${p} = lazy(() => import('./pages/${p}'));`),
  '',
].join(nl);
const anchor = "// The admin area is loaded only when an admin opens it, so shoppers never download it";
if (!t.includes(anchor)) throw new Error('anchor missing');
t = t.replace(anchor, block + nl + anchor);
writeFileSync(F, t);
console.log('lazy:', removed.length);
