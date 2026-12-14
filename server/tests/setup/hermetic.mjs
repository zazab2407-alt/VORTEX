// Preloaded into EVERY test process (node --import). Makes the suite independent of the machine it runs on:
//  - server/.env is never read (see VORTEX_SKIP_DOTENV in src/config/env.js);
//  - mail, contact and limiter settings that may exist in the developer's shell are removed, so every test starts from the
//    documented defaults. A test that needs one of them sets it itself.
process.env.VORTEX_SKIP_DOTENV = '1';
for (const k of ['NODE_ENV', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'CONTACT_TO', 'API_RATE_LIMIT', 'TRUST_PROXY']) delete process.env[k];
