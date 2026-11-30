import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGO_URI ||= 'mongodb://127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-123';

const { visibleFilter } = await import('../src/services/visibility.js');
const { buildFilter } = await import('../src/utils/productQuery.js');

test('public filters exclude hidden categories; admin filters do not', () => {
  assert.deepEqual(visibleFilter([]), { isActive: true });
  assert.deepEqual(visibleFilter(['a']), { isActive: true, category: { $nin: ['a'] } });
  assert.deepEqual(buildFilter({}, { hiddenCategoryIds: ['a'] }), { $and: [{ isActive: true }, { category: { $nin: ['a'] } }] });
  assert.deepEqual(buildFilter({}, { includeInactive: true, hiddenCategoryIds: ['a'] }), {});
});

test('asking for a hidden category by id still excludes it', () => {
  const filter = buildFilter({}, { categoryId: 'a', hiddenCategoryIds: ['a'] });
  assert.deepEqual(filter.$and, [{ isActive: true }, { category: { $nin: ['a'] } }, { category: 'a' }]);
});
