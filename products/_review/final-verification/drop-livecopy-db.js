const name = 'vortex_test_livecopy';
if (!name.startsWith('vortex_test_') || name === 'vortex' || name === 'vortex_playground') throw new Error('refused ' + name);
db.getSiblingDB(name).dropDatabase();
print('dropped ' + name);
print('databases now: ' + db.adminCommand({ listDatabases: 1 }).databases.map((d) => d.name).join(', '));
