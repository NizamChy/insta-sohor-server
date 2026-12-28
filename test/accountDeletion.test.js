const { test } = require("node:test");
const assert = require("node:assert/strict");
const { commentsRepository } = require("../src/modules/comments/comments.repository");
const { postsRepository } = require("../src/modules/posts/posts.repository");
const { postsService } = require("../src/modules/posts/posts.service");
const { wishlistRepository } = require("../src/modules/wishlist/wishlist.repository");
const { fakeCollection } = require("./fakeCollection");

const alice = { uid: "uid-alice", email: "alice@example.test" };
const bob = { uid: "uid-bob", email: "bob@example.test" };

const photo = (uid, name) => `https://res.cloudinary.com/demo/image/upload/v1/insta-sohor/posts/${uid}/${name}.jpg`;

// The posts service over in-memory collections, with every Cloudinary delete recorded.
const postsHarness = () => {
  const db = { posts: fakeCollection(), comments: fakeCollection(), wishlist: fakeCollection() };
  const discarded = [];
  const cloudinary = {
    cloudName: "demo",
    apiKey: "key",
    apiSecret: "secret",
    fetch: async (url, { body }) => {
      discarded.push(body.get("public_id"));
      return { ok: true };
    },
  };
  const service = postsService(
    postsRepository(db.posts),
    commentsRepository(db.comments),
    wishlistRepository(db.wishlist),
    async (docs) => docs,
    async () => [],
    async () => [],
    cloudinary,
  );
  return { db, discarded, service };
};

const insert = async (collection, doc) => String((await collection.insertOne(doc)).insertedId);

test("removeAllByAuthor deletes a user's posts with everything hanging off them", async () => {
  const { db, discarded, service } = postsHarness();
  // Written under an address she no longer uses, so only the uid says whose it is.
  const first = await insert(db.posts, { authorUid: alice.uid, userEmail: "old@example.test", image: photo(alice.uid, "one") });
  // Written before posts carried a uid, so only the email says whose it is.
  const legacy = await insert(db.posts, { userEmail: alice.email, image: photo(alice.uid, "two") });
  const kept = await insert(db.posts, { authorUid: bob.uid, userEmail: bob.email, image: photo(bob.uid, "three") });
  await insert(db.comments, { postId: first, authorUid: bob.uid });
  await insert(db.comments, { postId: kept, authorUid: bob.uid });
  await insert(db.wishlist, { postId: legacy, ownerUid: bob.uid, ownerEmail: bob.email });
  await insert(db.wishlist, { postId: kept, ownerUid: bob.uid, ownerEmail: bob.email });

  const result = await service.removeAllByAuthor(alice);

  assert.deepEqual([...result.postIds].sort(), [first, legacy].sort());
  assert.deepEqual(db.posts.docs.map((post) => String(post._id)), [kept]);
  assert.deepEqual(db.comments.docs.map((comment) => comment.postId), [kept]);
  assert.deepEqual(db.wishlist.docs.map((saved) => saved.postId), [kept]);
  assert.deepEqual(discarded.sort(), [`insta-sohor/posts/${alice.uid}/one`, `insta-sohor/posts/${alice.uid}/two`]);
});
