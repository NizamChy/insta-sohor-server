// Copies the data from the old shared cluster into Insta Sohor's own database.
//   node scripts/migrate.js           shows what would be copied
//   node scripts/migrate.js --apply   copies it
// Reads DB_USER and DB_PASS (old cluster), MONGODB_URI and DB_NAME (new one).
// The old data is only read. Do not run --apply again once the site uses the
// new database: it would put the old versions back over newer edits.
const { MongoClient } = require("mongodb");
const { connectionUri, collections } = require("../db");

function toNewShape(doc) {
  if (typeof doc.timestamp !== "string") return doc;
  const date = new Date(doc.timestamp);
  return Number.isNaN(date.getTime()) ? doc : { ...doc, timestamp: date };
}

async function main() {
  require("dotenv").config();
  const { DB_USER, DB_PASS, MONGODB_URI, DB_NAME } = process.env;
  if (!DB_USER || !DB_PASS || !MONGODB_URI || !DB_NAME) {
    throw new Error("Set DB_USER, DB_PASS, MONGODB_URI and DB_NAME in .env first.");
  }
  const apply = process.argv.includes("--apply");
  const oldClient = new MongoClient(connectionUri({ DB_USER, DB_PASS }), { serverSelectionTimeoutMS: 15000 });
  const newClient = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  try {
    const from = collections(oldClient, {});
    const to = collections(newClient, { DB_NAME });
    for (const key of ["posts", "comments", "wishlist"]) {
      const docs = await from[key].find().toArray();
      if (apply) {
        for (const doc of docs) {
          await to[key].replaceOne({ _id: doc._id }, toNewShape(doc), { upsert: true });
        }
      }
      const there = await to[key].countDocuments();
      console.log(`${key}: old ${docs.length}, new ${there}`);
      if (apply && there !== docs.length) process.exitCode = 1;
    }
    console.log(apply ? "Copy finished." : "Nothing was written. Add --apply to copy.");
  } finally {
    await Promise.all([oldClient.close(), newClient.close()]);
  }
}

if (require.main === module) {
  main().catch((error) => {
    // Never let a connection string reach the screen.
    console.error(`${error.name}: ${error.message.replace(/\/\/[^@\s]*@/g, "//***@")}`);
    process.exitCode = 1;
  });
}

module.exports = { toNewShape };
