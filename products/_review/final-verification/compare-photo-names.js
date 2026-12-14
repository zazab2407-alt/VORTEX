// READ-ONLY comparison: product names from the photo folder (passed in as NAMES) vs products already in "vortex_playground". No writes.
const names = NAMES;
const vdb = db.getSiblingDB('vortex_playground');
const have = new Set(vdb.products.find({}, { slug: 1, name: 1 }).toArray().flatMap((p) => [p.slug, p.name.toLowerCase()]));
const slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const missing = [];
for (const n of names) {
  const base = n.replace(/\.(webp|jfif|png)$/i, '').replace(/2$|-sm2?$|-sm$/i, '').trim();
  if (!have.has(slugOf(base)) && !have.has(base.toLowerCase())) missing.push(base);
}
print('photo names: ' + names.length + ' | not yet in the admin database: ' + missing.length);
print(JSON.stringify([...new Set(missing)]));
