// Replaces EXTERNAL image links (http/https) in the LIVE database "vortex" with each product's own local placeholder.
// Only the "images" field of products that contain an external link is changed. Nothing else is touched (no timestamps, no other fields).
// Run with DRY_RUN=1 first to see the count; without it, the update is applied.
const DRY = typeof DRY_RUN !== 'undefined' && DRY_RUN;
const products = db.getSiblingDB('vortex').products;
const targets = products.find({ images: { $elemMatch: { $regex: '^https?://' } } }, { slug: 1, images: 1 }).toArray();
print('products with an external image link: ' + targets.length);
let changed = 0;
for (const p of targets) {
  const next = [`/images/products/placeholders/${p.slug}.webp`];
  print((DRY ? 'would set ' : 'set ') + p.slug + ' -> ' + next[0]);
  if (!DRY) {
    const res = products.updateOne({ _id: p._id, images: { $elemMatch: { $regex: '^https?://' } } }, { $set: { images: next } });
    changed += res.modifiedCount;
  }
}
print(DRY ? 'dry run: nothing written' : 'modified: ' + changed);
