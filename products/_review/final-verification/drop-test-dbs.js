// Drops ONLY the two disposable databases created for this verification run. Refuses anything not named vortex_test_*.
const names = ['vortex_test_browser', 'vortex_test_finalverify'];
for (const name of names) {
  if (!name.startsWith('vortex_test_') || name === 'vortex' || name === 'vortex_playground') throw new Error('refused ' + name);
  const d = db.getSiblingDB(name);
  d.dropDatabase();
  print('dropped ' + name);
}
print('databases now: ' + db.adminCommand({ listDatabases: 1 }).databases.map((d) => d.name).join(', '));
