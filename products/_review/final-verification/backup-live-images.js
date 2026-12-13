// READ-ONLY backup of the image fields of every product in the live database "vortex". Prints JSON lines; nothing is written to the database.
const rows = db.getSiblingDB('vortex').products.find({}, { slug: 1, images: 1 }).toArray();
print(JSON.stringify(rows.map((r) => ({ _id: String(r._id), slug: r.slug, images: r.images || [] })), null, 2));
