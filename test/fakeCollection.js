// In-memory stand-in for the few MongoDB collection methods the app uses.
const { ObjectId } = require("mongodb");

const matches = (doc, query) =>
  Object.entries(query).every(([key, value]) => String(doc[key]) === String(value));

function fakeCollection() {
  const docs = [];
  const remove = (query, limit) => {
    let deletedCount = 0;
    for (let i = docs.length - 1; i >= 0 && deletedCount < limit; i--) {
      if (matches(docs[i], query)) {
        docs.splice(i, 1);
        deletedCount++;
      }
    }
    return { deletedCount };
  };
  const insert = (doc) => {
    const _id = new ObjectId();
    docs.push({ _id, ...doc });
    return _id;
  };
  return {
    docs,
    find: (query = {}) => ({ toArray: async () => docs.filter((d) => matches(d, query)) }),
    findOne: async (query) => docs.find((d) => matches(d, query)) ?? null,
    insertOne: async (doc) => ({ acknowledged: true, insertedId: insert(doc) }),
    updateOne: async (query, update, options = {}) => {
      const doc = docs.find((d) => matches(d, query));
      if (doc) {
        Object.assign(doc, update.$set);
        return { matchedCount: 1, modifiedCount: update.$set ? 1 : 0, upsertedId: null };
      }
      const upsertedId = options.upsert ? insert({ ...query, ...update.$set, ...update.$setOnInsert }) : null;
      return { matchedCount: 0, modifiedCount: 0, upsertedId };
    },
    findOneAndUpdate: async (query, update, options = {}) => {
      let doc = docs.find((d) => matches(d, query));
      if (!doc && options.upsert) {
        insert({ ...query, ...update.$setOnInsert });
        doc = docs[docs.length - 1];
      }
      if (doc) for (const [key, by] of Object.entries(update.$inc ?? {})) doc[key] = (doc[key] ?? 0) + by;
      return doc ?? null;
    },
    createIndex: async () => "index",
    deleteOne: async (query) => remove(query, 1),
    deleteMany: async (query) => remove(query, Infinity),
  };
}

module.exports = { fakeCollection };
