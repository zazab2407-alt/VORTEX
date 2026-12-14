const { connectDB, disconnectDB } = await import('file:///F:/vortex/server/src/config/db.js');
const { User } = await import('file:///F:/vortex/server/src/models/index.js');
const mongoose = (await import('file:///F:/vortex/server/node_modules/mongoose/index.js')).default;
await connectDB();
if (mongoose.connection.name !== 'vortex_test_visual_audit') throw new Error('wrong db ' + mongoose.connection.name);
const email = 'audit-customer@example.test';
if (!(await User.findOne({ email }))) await User.create({ name: 'Audit Customer', email, password: 'Audit-Customer-Pass-2026!x' });
console.log('customer exists in', mongoose.connection.name);
await disconnectDB();
