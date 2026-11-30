import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validationResult } from 'express-validator';
import Product from '../src/models/Product.js';
import { productBody } from '../src/validators/productValidators.js';
import { serializeProduct } from '../src/utils/serializers.js';

const categoryId = '64b000000000000000000001';
const validProduct = () => ({
  name: 'Training Tee',
  description: 'A lightweight tee for daily training sessions.',
  price: 300,
  images: ['/images/tee.jpg'],
  category: categoryId,
  gender: 'men',
  sizes: ['M', 'L'],
  colors: [{ name: 'Black', hex: '#000000' }],
});

async function runValidators(body) {
  const req = { body };
  for (const chain of productBody()) await chain.run(req);
  return validationResult(req);
}

test('sizeGuide defaults to an empty string on the model', () => {
  const p = new Product({ ...validProduct(), slug: 'training-tee' });
  assert.equal(p.sizeGuide, '');
  assert.equal(p.validateSync(), undefined);
});

test('sizeGuide is trimmed and stored as text', () => {
  const p = new Product({ ...validProduct(), sizeGuide: '  M: chest 96-100 cm  ' });
  assert.equal(p.sizeGuide, 'M: chest 96-100 cm');
});

test('sizeGuide longer than 2000 characters is rejected by the model', () => {
  const p = new Product({ ...validProduct(), sizeGuide: 'a'.repeat(2001) });
  assert.ok(p.validateSync()?.errors?.sizeGuide, 'expected a sizeGuide validation error');
});

test('validator accepts a size guide up to 2000 characters', async () => {
  const result = await runValidators({ ...validProduct(), sizeGuide: 'a'.repeat(2000) });
  const fields = result.array().map((e) => e.path);
  assert.ok(!fields.includes('sizeGuide'));
});

test('validator rejects a size guide longer than 2000 characters', async () => {
  const result = await runValidators({ ...validProduct(), sizeGuide: 'a'.repeat(2001) });
  const fields = result.array().map((e) => e.path);
  assert.ok(fields.includes('sizeGuide'));
});

test('validator accepts a missing size guide and null', async () => {
  const without = await runValidators(validProduct());
  assert.ok(!without.array().some((e) => e.path === 'sizeGuide'));
  const withNull = await runValidators({ ...validProduct(), sizeGuide: null });
  assert.ok(!withNull.array().some((e) => e.path === 'sizeGuide'));
});

test('serializer returns sizeGuide, or an empty string when none is stored', () => {
  const withGuide = serializeProduct({
    _id: '64b000000000000000000002', slug: 'tee', name: 'Tee', description: 'x'.repeat(10), price: 300,
    images: ['/images/tee.jpg'], category: categoryId, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }],
    variants: [], sizeGuide: 'M: chest 96-100 cm', createdAt: new Date(),
  });
  assert.equal(withGuide.sizeGuide, 'M: chest 96-100 cm');

  const without = serializeProduct({
    _id: '64b000000000000000000003', slug: 'tee2', name: 'Tee', description: 'x'.repeat(10), price: 300,
    images: ['/images/tee.jpg'], category: categoryId, gender: 'men', sizes: ['M'], colors: [{ name: 'Black', hex: '#000000' }],
    variants: [], createdAt: new Date(),
  });
  assert.equal(without.sizeGuide, '');
});
