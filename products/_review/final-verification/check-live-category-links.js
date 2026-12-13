// READ-ONLY on live database "vortex": does every product point at a category that exists? find() only.
const vdb = db.getSiblingDB('vortex');
const cats = vdb.categories.find({}, { name: 1, slug: 1, isActive: 1 }).toArray();
const catIds = new Set(cats.map((c) => String(c._id)));
print('categories: ' + cats.map((c) => c.name + (c.isActive === false ? ' (hidden)' : '')).join(', '));
const prods = vdb.products.find({}, { name: 1, slug: 1, category: 1, isActive: 1, deletedAt: 1 }).toArray();
let linked = 0;
for (const p of prods) {
  const ok = p.category && catIds.has(String(p.category));
  if (ok) linked++; else print('UNLINKED: ' + p.slug + ' | category value=' + JSON.stringify(p.category) + ' | active=' + p.isActive + ' deleted=' + !!p.deletedAt);
}
print('products: ' + prods.length + ', linked to an existing category: ' + linked);
