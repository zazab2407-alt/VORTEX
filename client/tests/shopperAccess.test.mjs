// Admin/customer separation in the storefront: admins lose purchase features, customers keep all of them.
// Uses the same pure helper the pages use (client/src/utils/shopperAccess.ts). Node runs the .ts file directly.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { canShop, tabsForRole, ADMIN_SHOPPING_NOTICE } from '../src/utils/shopperAccess.ts';

const TABS = [{ id: 'profile' }, { id: 'orders' }, { id: 'password' }];
const ids = (tabs) => tabs.map((t) => t.id);

describe('canShop', () => {
  test('admins cannot shop', () => assert.equal(canShop('admin'), false));
  test('customers can shop', () => assert.equal(canShop('customer'), true));
  test('guests (no user) can shop', () => {
    assert.equal(canShop(undefined), true); assert.equal(canShop(null), true);
  });
  test('the notice explains the restriction', () => assert.match(ADMIN_SHOPPING_NOTICE, /cannot shop/));
});

describe('account tabs by role', () => {
  test('customers keep My orders, Profile and Password', () => {
    assert.deepEqual(ids(tabsForRole(TABS, 'customer')), ['profile', 'orders', 'password']);
  });
  test('admins lose My orders but keep Profile and Password', () => {
    assert.deepEqual(ids(tabsForRole(TABS, 'admin')), ['profile', 'password']);
  });
  test('the input list is not mutated', () => {
    tabsForRole(TABS, 'admin'); assert.equal(TABS.length, 3);
  });
});
