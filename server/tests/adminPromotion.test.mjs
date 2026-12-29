// Promotion must never reactivate an account (applyAdmin). Runs on an isolated vortex_test_* database.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupApi } from './helpers.mjs';

let t; let applyAdmin;
const dbDescribe = process.env.MONGO_TEST_URI ? describe : describe.skip;

before(async () => {
  if (!process.env.MONGO_TEST_URI) return;
  t = await setupApi('adminpromo');
  ({ applyAdmin } = await import('../src/seed/adminAccount.js'));
});
after(async () => { if (t) await t.close(); });

dbDescribe('promotion does not silently reactivate an account', () => {
  test('a deactivated customer becomes an admin role but stays deactivated, and is reported as inactive', async () => {
    await t.models.User.create({ name: 'Dormant Customer', email: 'dormant@x.test', password: 'Customer-pass-123', role: 'customer', isActive: false });
    const r = await applyAdmin(t.models.User, { email: 'dormant@x.test' });
    assert.equal(r.action, 'promoted');
    assert.equal(r.inactive, true, 'the caller is told the account is deactivated');
    const u = await t.models.User.findOne({ email: 'dormant@x.test' }).lean();
    assert.equal(u.role, 'admin');
    assert.equal(u.isActive, false, 'not reactivated');
  });
  test('an active customer is promoted and stays active', async () => {
    await t.models.User.create({ name: 'Active Customer', email: 'active@x.test', password: 'Customer-pass-456', role: 'customer', isActive: true });
    const r = await applyAdmin(t.models.User, { email: 'active@x.test' });
    assert.equal(r.inactive, false);
    const u = await t.models.User.findOne({ email: 'active@x.test' }).lean();
    assert.equal(u.role, 'admin');
    assert.equal(u.isActive, true);
  });
  test('a deactivated admin is still not reactivated by a password reset (existing behaviour, re-checked)', async () => {
    await t.models.User.create({ name: 'Old Admin 2', email: 'old2@x.test', password: 'Old-admin-pass-1', role: 'admin', isActive: false });
    const r = await applyAdmin(t.models.User, { email: 'old2@x.test', password: 'New-admin-pass-2', resetPassword: true });
    assert.equal(r.inactive, true);
    assert.equal((await t.models.User.findOne({ email: 'old2@x.test' }).lean()).isActive, false);
  });
});
