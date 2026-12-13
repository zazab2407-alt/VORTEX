// Sets an order's total in the DISPOSABLE vortex_test_ui database (test data only, so amounts match the report's example).
process.env.VORTEX_SKIP_DOTENV = '1';
import { createRequire } from 'node:module';
const req = createRequire('file:///F:/vortex/server/package.json');
const mongoose = req('mongoose');
const [id, total] = process.argv.slice(2);
if (!id || !total) throw new Error('usage: set-total.mjs <orderId> <total>');
await mongoose.connect('mongodb://127.0.0.1:27110/vortex_test_ui');
if (mongoose.connection.name !== 'vortex_test_ui') throw new Error('refusing: wrong database');
const r = await mongoose.connection.collection('orders').updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { total: Number(total) } });
console.log(JSON.stringify({ matched: r.matchedCount, modified: r.modifiedCount }));
await mongoose.disconnect();
