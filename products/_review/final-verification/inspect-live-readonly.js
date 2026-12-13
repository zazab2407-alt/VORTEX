// READ-ONLY: list every image path stored on live products in database "vortex". find() only, no writes.
const vdb = db.getSiblingDB('vortex');
const rows = vdb.products.find({}, { slug: 1, images: 1, isActive: 1, deletedAt: 1 }).toArray();
print('products: ' + rows.length + ' (active: ' + rows.filter((r) => r.isActive && !r.deletedAt).length + ')');
for (const r of rows) {
  print(JSON.stringify({ slug: r.slug, images: r.images || [] }));
}
