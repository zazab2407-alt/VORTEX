// FICTIONAL business details, for looking at the site on your own computer. None of this is real and none of it is a policy.
// They fill only settings that are empty, never in production, and never in tests. Real values in server/.env always win.
export const DEMO_VALUES = Object.freeze({
  STORE_EMAIL: 'demo@vortex.example', // ".example" is a reserved domain, so production refuses it
  STORE_PHONE: '+20 000 000 0000',
  STORE_ADDRESS: 'DEMO ADDRESS (not real), 1 Example Street, Cairo',
  RETURN_WINDOW_DAYS: '14',
});

export function withDemoValues(env) {
  if (env.NODE_ENV === 'production') return { env, used: [] };
  const used = Object.keys(DEMO_VALUES).filter((key) => !String(env[key] ?? '').trim());
  return { env: { ...env, ...Object.fromEntries(used.map((key) => [key, DEMO_VALUES[key]])) }, used };
}
