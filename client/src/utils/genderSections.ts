import type { Gender, Product } from '../types';

/**
 * The products shown under one gender heading (Men, Women or Unisex): that gender only. A Unisex product is listed under Unisex and
 * nowhere else; it is never added to the Men or Women lists. Keep this the single place that decides it.
 */
export function productsOfGender(products: Product[], gender: Gender): Product[] {
  return products.filter((p) => p.gender === gender);
}
