const { connectDB, disconnectDB } = await import('file:///F:/vortex/server/src/config/db.js');
const { User } = await import('file:///F:/vortex/server/src/models/index.js');
await connectDB();
if (!(await User.findOne({ email: 'perf-user@example.test' }))) await User.create({ name: 'Perf User', email: 'perf-user@example.test', password: 'Perf-User-Pass-2026!x' });
await disconnectDB();
