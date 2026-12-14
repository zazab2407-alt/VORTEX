// READ-ONLY check of the admin-panel database "vortex_playground": counts, category links and image kinds. find()/count only. No writes.
const vdb = db.getSiblingDB('vortex_playground');
const cats = vdb.categories.find({}, { name: 1, isActive: 1 }).toArray();
const catIds = new Set(cats.map((c) => String(c._id)));
print('categories: ' + cats.map((c) => c.name + (c.isActive === false ? ' (hidden)' : '')).join(', '));
const prods = vdb.products.find({}, { name: 1, slug: 1, category: 1, price: 1, images: 1, sizes: 1, isActive: 1, deletedAt: 1, createdAt: 1 }).toArray();
print('products total: ' + prods.length + ' | active: ' + prods.filter((p) => p.isActive && !p.deletedAt).length);
let linked = 0;
const kinds = {};
for (const p of prods) {
  const ok = p.category && catIds.has(String(p.category));
  if (ok) linked++;
  const img = (p.images || [])[0] || 'NONE';
  const kind = /^https?:/.test(img) ? 'EXTERNAL' : img.startsWith('/images/products/placeholders/') ? 'placeholder' : img.startsWith('/uploads/') ? 'upload' : img.startsWith('/images/') ? 'local-other' : 'NONE';
  kinds[kind] = (kinds[kind] || 0) + 1;
  print(JSON.stringify({ slug: p.slug, price: p.price, linked: !!ok, image: kind, images: (p.images || []).length, sizes: (p.sizes || []).length, active: !!p.isActive, created: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : null }));
}
print('image kinds: ' + JSON.stringify(kinds));
print('linked to an existing category: ' + linked + ' of ' + prods.length);
