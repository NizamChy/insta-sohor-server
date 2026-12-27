const test = require("node:test");
const assert = require("node:assert");
const { connectionUri, collections } = require("../db");
const { toNewShape } = require("../scripts/migrate");

const fakeClient = { db: (db) => ({ collection: (name) => `${db}.${name}` }) };

test("without DB_NAME the old three databases are used", () => {
  assert.deepStrictEqual(collections(fakeClient, {}), {
    posts: "blogPostsDB.allposts",
    comments: "commentDB.comment",
    wishlist: "wishlistDB.wishlist",
    limits: "blogPostsDB.ratelimits",
  });
});

test("with DB_NAME everything lives in that one database", () => {
  assert.deepStrictEqual(collections(fakeClient, { DB_NAME: "instasohor" }), {
    posts: "instasohor.posts",
    comments: "instasohor.comments",
    wishlist: "instasohor.wishlist",
    limits: "instasohor.ratelimits",
  });
});

test("MONGODB_URI wins over DB_USER and DB_PASS", () => {
  assert.strictEqual(connectionUri({ MONGODB_URI: "mongodb://new", DB_USER: "a", DB_PASS: "b" }), "mongodb://new");
  assert.match(connectionUri({ DB_USER: "a@b", DB_PASS: "p:w" }), /^mongodb\+srv:\/\/a%40b:p%3Aw@cluster0\./);
});

test("migration turns text timestamps into dates and keeps the id", () => {
  const doc = { _id: "x", title: "t", timestamp: "2023-11-01T10:00:00.000Z" };
  const moved = toNewShape(doc);
  assert.strictEqual(moved._id, "x");
  assert.ok(moved.timestamp instanceof Date);
  assert.strictEqual(moved.timestamp.toISOString(), doc.timestamp);
});

test("migration leaves unreadable or missing timestamps alone", () => {
  assert.strictEqual(toNewShape({ timestamp: "soon" }).timestamp, "soon");
  assert.ok(!("timestamp" in toNewShape({ title: "t" })));
});
