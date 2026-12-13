// Deletes ONE duplicate product in "vortex_playground": slug urban-classic-bomber-jacket, and only if it is inactive.
// DRY_RUN=true: only prints the checks and the backup JSON. Otherwise deletes that single document.
// Does not touch the active copy (urban-classic-bomber-jacket-2), other products, or uploaded image files.
const DRY = typeof DRY_RUN !== 'undefined' && DRY_RUN === true;
const vdb = db.getSiblingDB('vortex_playground');
const doc = vdb.products.findOne({ slug: 'urban-classic-bomber-jacket' });
if (!doc) { print('not found: nothing to do'); }
else if (doc.isActive !== false) { print('REFUSED: the product is active, not the hidden duplicate'); }
else {
  const refs = vdb.orders.countDocuments({ 'items.product': doc._id }) + vdb.orders.countDocuments({ 'items.productId': doc._id }) + vdb.orders.countDocuments({ 'items.slug': doc.slug });
  print('orders referencing it: ' + refs);
  print('BACKUP_JSON_START');
  print(JSON.stringify(doc));
  print('BACKUP_JSON_END');
  if (refs > 0) { print('REFUSED: orders reference this product; not deleting'); }
  else if (DRY) { print('dry run: nothing deleted'); }
  else {
    const res = vdb.products.deleteOne({ _id: doc._id, slug: 'urban-classic-bomber-jacket', isActive: false });
    print('deleted: ' + res.deletedCount);
  }
}
print('active copy present: ' + vdb.products.countDocuments({ slug: 'urban-classic-bomber-jacket-2', isActive: true }));
print('products now: ' + vdb.products.countDocuments({}));
