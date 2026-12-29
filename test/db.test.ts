import test from "node:test";
import assert from "node:assert";
import type { MongoClient } from "mongodb";
import { connectionUri, collections } from "../src/db/collections";
import { postsRepository } from "../src/modules/posts/posts.repository";
import { usersRepository } from "../src/modules/users/users.repository";
import { reportsRepository } from "../src/modules/reports/reports.repository";
import { fakeCollection } from "./fakeCollection";

const fakeClient = {
  db: (db: string) => ({ collection: (name: string) => `${db}.${name}` }),
} as unknown as MongoClient;

test("without DB_NAME the old three databases are used", () => {
  assert.deepStrictEqual(collections(fakeClient, {}), {
    posts: "blogPostsDB.allposts",
    comments: "commentDB.comment",
    wishlist: "wishlistDB.wishlist",
    limits: "blogPostsDB.ratelimits",
    users: "blogPostsDB.users",
    reports: "blogPostsDB.reports",
  });
});

test("with DB_NAME everything lives in that one database", () => {
  assert.deepStrictEqual(collections(fakeClient, { DB_NAME: "instasohor" }), {
    posts: "instasohor.posts",
    comments: "instasohor.comments",
    wishlist: "instasohor.wishlist",
    limits: "instasohor.ratelimits",
    users: "instasohor.users",
    reports: "instasohor.reports",
  });
});

test("MONGODB_URI wins over DB_USER and DB_PASS", () => {
  assert.strictEqual(
    connectionUri({ MONGODB_URI: "mongodb://new", DB_USER: "a", DB_PASS: "b" }),
    "mongodb://new",
  );
  assert.match(connectionUri({ DB_USER: "a@b", DB_PASS: "p:w" }), /^mongodb\+srv:\/\/a%40b:p%3Aw@cluster0\./);
});

test("pullLikeFromAll removes a user's like from every post", async () => {
  const posts = fakeCollection();
  await posts.insertOne({ likes: ["u1", "u2"] });
  await posts.insertOne({ likes: ["u2"] });

  await postsRepository(posts).pullLikeFromAll("u2");

  assert.deepStrictEqual(
    posts.docs.map((post) => post.likes),
    [["u1"], []],
  );
});

test("pullUserRefs removes a user from everyone's following and blocking", async () => {
  const users = fakeCollection();
  await users.insertOne({ uid: "u1", following: ["u2", "u3"], blocking: ["u2"] });
  await users.insertOne({ uid: "u3", following: ["u1"], blocking: ["u2", "u4"] });

  await usersRepository(users).pullUserRefs("u2");

  assert.deepStrictEqual(
    users.docs.map(({ following, blocking }) => ({ following, blocking })),
    [
      { following: ["u3"], blocking: [] },
      { following: ["u1"], blocking: ["u4"] },
    ],
  );
});

test("removeForAccount deletes reports by, about, or on the content of an account", async () => {
  const reports = fakeCollection();
  await reports.insertOne({ reporterUid: "u2", targetType: "post", targetId: "p9" });
  await reports.insertOne({ reporterUid: "u1", targetType: "user", targetId: "u2" });
  await reports.insertOne({ reporterUid: "u1", targetType: "post", targetId: "p1" });
  await reports.insertOne({ reporterUid: "u1", targetType: "comment", targetId: "c1" });
  await reports.insertOne({ reporterUid: "u1", targetType: "user", targetId: "u3" });

  await reportsRepository(reports).removeForAccount({ uid: "u2", postIds: ["p1"], commentIds: ["c1"] });

  assert.deepStrictEqual(
    reports.docs.map((report) => report.targetId),
    ["u3"],
  );
});
