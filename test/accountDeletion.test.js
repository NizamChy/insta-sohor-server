const { test } = require("node:test");
const assert = require("node:assert/strict");
const { commentsRepository } = require("../src/modules/comments/comments.repository");
const { postsRepository } = require("../src/modules/posts/posts.repository");
const { postsService } = require("../src/modules/posts/posts.service");
const { reportsRepository } = require("../src/modules/reports/reports.repository");
const { usersRepository } = require("../src/modules/users/users.repository");
const { usersService } = require("../src/modules/users/users.service");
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

// The users service over the same collections the posts service writes to.
const accountHarness = () => {
  const { db, discarded, service: posts } = postsHarness();
  db.users = fakeCollection();
  db.reports = fakeCollection();
  const service = usersService(usersRepository(db.users), db, posts, reportsRepository(db.reports));
  return { db, discarded, service };
};

test("deleteAccount removes everything that is the user's and nothing else", async () => {
  const { db, discarded, service } = accountHarness();
  await insert(db.users, { uid: alice.uid, email: alice.email });
  // A profile made for her address that her account never took over.
  await insert(db.users, { uid: "unclaimed:alice", email: alice.email });
  await insert(db.users, { uid: bob.uid, email: bob.email, following: [alice.uid, "uid-dan"], blocking: [alice.uid] });

  const hers = await insert(db.posts, { authorUid: alice.uid, userEmail: alice.email, image: photo(alice.uid, "one") });
  const his = await insert(db.posts, { authorUid: bob.uid, userEmail: bob.email, image: "", likes: [alice.uid, bob.uid] });

  // Bob's comment goes with her post; hers on his post go by uid or, on old ones, by email.
  const under = await insert(db.comments, { postId: hers, authorUid: bob.uid, commenterEmail: bob.email });
  const byUid = await insert(db.comments, { postId: his, authorUid: alice.uid, commenterEmail: "old@example.test" });
  const byEmail = await insert(db.comments, { postId: his, commenterEmail: alice.email });
  const hisComment = await insert(db.comments, { postId: his, authorUid: bob.uid, commenterEmail: bob.email });

  await insert(db.wishlist, { postId: his, ownerUid: alice.uid, ownerEmail: "old@example.test" });
  await insert(db.wishlist, { postId: his, ownerEmail: alice.email });
  // Bob's save that names her as the author is still Bob's.
  const hisSave = await insert(db.wishlist, {
    postId: "gone", ownerUid: bob.uid, ownerEmail: bob.email, authorUid: alice.uid, userEmail: alice.email,
  });

  const report = (reporterUid, targetType, targetId) => insert(db.reports, { reporterUid, targetType, targetId });
  await report(alice.uid, "post", his);
  await report(bob.uid, "user", alice.uid);
  await report(bob.uid, "post", hers);
  await report("uid-dan", "comment", under);
  await report("uid-dan", "comment", byUid);
  await report("uid-dan", "comment", byEmail);
  const unrelated = await report("uid-dan", "comment", hisComment);

  await service.deleteAccount(alice);

  const ids = (collection) => collection.docs.map((doc) => String(doc._id));
  assert.deepEqual(ids(db.posts), [his]);
  assert.deepEqual(ids(db.comments), [hisComment]);
  assert.deepEqual(ids(db.wishlist), [hisSave]);
  assert.deepEqual(ids(db.reports), [unrelated]);
  assert.deepEqual(db.users.docs.map((user) => user.uid), [bob.uid]);

  const [bobAccount] = db.users.docs;
  assert.deepEqual(bobAccount.following, ["uid-dan"]);
  assert(!bobAccount.blocking.includes(alice.uid));
  assert.deepEqual(db.posts.docs[0].likes, [bob.uid]);
  assert.deepEqual(discarded, [`insta-sohor/posts/${alice.uid}/one`]);
});
