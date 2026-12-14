const { connectDB, disconnectDB } = await import('file:///F:/vortex/server/src/config/db.js');
const { seedCatalog } = await import('file:///F:/vortex/server/src/seed/seed.js');
const mongoose = (await import('file:///F:/vortex/server/node_modules/mongoose/index.js')).default;
await connectDB();
console.log('connected db =', mongoose.connection.name);
console.log(JSON.stringify(await seedCatalog({ log: console.log })));
await disconnectDB();
