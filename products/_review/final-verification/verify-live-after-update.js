// READ-ONLY verification of the live database "vortex" after the image update.
const vdb = db.getSiblingDB('vortex');
print('products total: ' + vdb.products.countDocuments({}));
print('active: ' + vdb.products.countDocuments({ isActive: true, deletedAt: null }));
print('products still holding an external image link: ' + vdb.products.countDocuments({ images: { $elemMatch: { $regex: '^https?://' } } }));
print('products whose image is now a local placeholder: ' + vdb.products.countDocuments({ images: { $elemMatch: { $regex: '^/images/products/placeholders/' } } }));
const cats = new Set(vdb.categories.find({}).toArray().map((c) => String(c._id)));
print('products linked to an existing category: ' + vdb.products.find({}).toArray().filter((p) => cats.has(String(p.category))).length);
