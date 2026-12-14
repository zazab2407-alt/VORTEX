// Production-config check. Runs the server's own parseSettings() with NODE_ENV=production and ONLY the variables listed here.
// Reads no .env file and prints no secret values: only the names of problems the server reports.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const mod = await import(pathToFileURL(path.resolve('F:/vortex/server/src/config/settings.js')).href);
const env = {
  NODE_ENV: 'production',
  CLIENT_URL: 'https://vortex.example.com',
  STORE_EMAIL: 'shop@example.com',
  MONGO_URI: 'mongodb+srv://user:pass@cluster0.example.net/vortex_playground',
  JWT_SECRET: 'x'.repeat(64),
};
const { settings, errors, warnings } = mod.parseSettings(env);
console.log('ERRORS (server refuses to start):');
errors.forEach((e) => console.log('  - ' + e));
console.log('WARNINGS:');
warnings.forEach((w) => console.log('  - ' + w));
console.log('CHECKED VARIABLES present in server/.env.example:');
