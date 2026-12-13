// READ-ONLY: list collections and document counts in the live database "vortex". No writes.
const src = db.getSiblingDB('vortex');
for (const name of src.getCollectionNames().sort()) {
  print(name + ': ' + src.getCollection(name).countDocuments({}));
}
