const test = require("node:test");
const assert = require("node:assert");
const { connectionUri, collections } = require("../src/db/collections");

const fakeClient = { db: (db) => ({ collection: (name) => `${db}.${name}` }) };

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
  assert.strictEqual(connectionUri({ MONGODB_URI: "mongodb://new", DB_USER: "a", DB_PASS: "b" }), "mongodb://new");
  assert.match(connectionUri({ DB_USER: "a@b", DB_PASS: "p:w" }), /^mongodb\+srv:\/\/a%40b:p%3Aw@cluster0\./);
});
