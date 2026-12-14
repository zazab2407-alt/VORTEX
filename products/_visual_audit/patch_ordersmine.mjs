// ordersMine.test.mjs: load the order controller only AFTER setupApi() has set MONGO_URI / JWT_SECRET.
// A static import ran src/config/env.js at module load, before those variables exist, and the process refused to start
// ("Missing required environment variable(s)"). setupApi imports app.js lazily for exactly this reason.
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'F:/vortex/server/tests/ordersMine.test.mjs';
let t = readFileSync(F, 'utf8');
const rep = (a, b) => { if (!t.includes(a)) throw new Error('not found: ' + a.slice(0, 80)); t = t.replace(a, b); };
rep("import { ORDERS_PER_PAGE } from '../src/controllers/orderController.js';\n", "");
rep("const COUNT = 2 * ORDERS_PER_PAGE + 3; // 23 with the current constants: two full pages and a short last page",
    "// Read from the real controller once setupApi() has set the environment (see before() below); 23 with the current constants: two full pages and a short last page.\nlet ORDERS_PER_PAGE; let COUNT;");
rep("    t = await setupApi('ordersMine'); const { Order } = t.models;",
    "    t = await setupApi('ordersMine'); const { Order } = t.models;\n    ({ ORDERS_PER_PAGE } = await import('../src/controllers/orderController.js')); COUNT = 2 * ORDERS_PER_PAGE + 3;");
writeFileSync(F, t);
console.log('patched');
