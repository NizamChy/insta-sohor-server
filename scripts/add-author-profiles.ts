// One-off: gives authors of old posts a profile, so their name opens a page and they can be followed.
// Usage: npx tsx scripts/add-author-profiles.ts <database> [--write]
import "dotenv/config";
import { MongoClient } from "mongodb";
import type { CommentDoc, PostDoc, UserDoc } from "../src/db/types";
import { unclaimedUid, usernameFor } from "../src/modules/users/users.unclaimed";

async function main() {
  const [name, flag] = process.argv.slice(2);
  if (!name) throw new Error("Give the database name");
  const client = new MongoClient(process.env.MONGODB_URI!);
  try {
    const db = client.db(name);
    const users = db.collection<UserDoc>("users");
    const posts = db.collection<PostDoc>("posts");
    const comments = db.collection<CommentDoc>("comments");
    const known = await users.find().toArray();
    const taken = new Set(known.flatMap((user) => (user.username ? [user.username] : [])));

    const orphans = await posts.find({ authorUid: { $exists: false } }).toArray();
    const byEmail = new Map(orphans.map((post) => [post.userEmail, post]));
    for (const [email, post] of byEmail) {
      if (!email || known.some((user) => user.email === email)) continue;
      const uid = unclaimedUid();
      const username = usernameFor(post.name, taken);
      taken.add(username);
      if (flag === "--write") {
        await users.insertOne({
          uid,
          email,
          username,
          name: post.name.slice(0, 50),
          photo: post.userPhotoURL || "",
          bio: "",
          createdAt: new Date(),
        });
        await posts.updateMany({ userEmail: email }, { $set: { authorUid: uid } });
        await comments.updateMany({ commenterEmail: email }, { $set: { authorUid: uid } });
      }
      console.log(flag === "--write" ? "made" : "to make", `@${username}`);
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
