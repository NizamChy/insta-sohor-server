// One-off: gives blog-era posts and saved copies a `text` field. Old fields are kept.
// Usage: npx tsx scripts/migrate-posts.ts <database> [--write]
import "dotenv/config";
import { MongoClient } from "mongodb";
import type { PostDoc } from "../src/db/types";
import { postText } from "../src/modules/posts/posts.text";

async function main() {
  const [name, flag] = process.argv.slice(2);
  if (!name) throw new Error("Give the database name");
  const client = new MongoClient(process.env.MONGODB_URI!);
  try {
    for (const collection of ["posts", "wishlist"]) {
      const docs = client.db(name).collection<PostDoc>(collection);
      const old = await docs.find({ text: { $exists: false } }).toArray();
      if (flag === "--write") {
        for (const doc of old) await docs.updateOne({ _id: doc._id }, { $set: { text: postText(doc) } });
      }
      console.log(collection, flag === "--write" ? "converted" : "to convert", old.length);
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
