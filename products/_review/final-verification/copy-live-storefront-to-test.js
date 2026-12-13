// Copies ONLY the storefront collections (products, categories, reviews, coupons) from the live "vortex" database into a
// disposable "vortex_test_livecopy". The source is read with find() only. The destination must be named vortex_test_*.
// Users, orders, sessions and other personal records are deliberately NOT copied.
const DEST = 'vortex_test_livecopy';
if (!DEST.startsWith('vortex_test_') || DEST === 'vortex' || DEST === 'vortex_playground') throw new Error('refused ' + DEST);
const src = db.getSiblingDB('vortex');
const dst = db.getSiblingDB(DEST);
dst.dropDatabase();
for (const name of ['categories', 'products', 'reviews', 'coupons']) {
  const docs = src.getCollection(name).find({}).toArray();
  if (docs.length) dst.getCollection(name).insertMany(docs);
  print(name + ': copied ' + docs.length);
}
print('destination collections: ' + dst.getCollectionNames().join(', '));
