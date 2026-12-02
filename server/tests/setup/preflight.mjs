// Runs once before `npm test` (npm "pretest"). Database suites need a throwaway MongoDB; without one they would skip
// silently and a green run would mean much less than it looks. This makes that impossible to miss.
//   MONGO_TEST_URI=mongodb://127.0.0.1:27017/vortex_test   (every DB suite gets its own vortex_test_<name> database)
//   REQUIRE_DB_TESTS=1                                    (CI: refuse to run at all without a database)
const uri = process.env.MONGO_TEST_URI;
const bar = '='.repeat(78);

if (process.env.PLAYGROUND_TEST_URI) {
  console.warn('[tests] PLAYGROUND_TEST_URI is no longer used: every database suite now uses MONGO_TEST_URI. Remove it from your environment.');
}
if (!uri) {
  const msg = [
    bar,
    'MONGO_TEST_URI is NOT set: every DATABASE test suite will be SKIPPED.',
    'Only the pure unit tests will run, so a green result does NOT mean the API works.',
    'Start a throwaway MongoDB and set, for example:',
    '  MONGO_TEST_URI=mongodb://127.0.0.1:27017/vortex_test',
    bar,
  ].join('\n');
  if (process.env.REQUIRE_DB_TESTS === '1') { console.error(msg.replace('will be SKIPPED', 'cannot run (REQUIRE_DB_TESTS=1)')); process.exit(1); }
  console.warn(msg);
}
