import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
import { avatarId } from "../src/lib/cloudinary";
import { commentsRepository } from "../src/modules/comments/comments.repository";
import { postsRepository } from "../src/modules/posts/posts.repository";
import { postsService } from "../src/modules/posts/posts.service";
import { reportsRepository } from "../src/modules/reports/reports.repository";
import { usersRepository } from "../src/modules/users/users.repository";
import { usersService } from "../src/modules/users/users.service";
import { wishlistRepository } from "../src/modules/wishlist/wishlist.repository";
import { type Doc, type FakeCollection } from "./fakeCollection";
import {
  fakeCloudinary,
  fakeDb,
  listen,
  verifyWith,
  type CallOptions,
  type FakeDb,
  type Tokens,
} from "./harness";

const alice = { uid: "uid-alice", email: "alice@example.test" };
const bob = { uid: "uid-bob", email: "bob@example.test" };

const photo = (uid: string, name: string) =>
  `https://res.cloudinary.com/demo/image/upload/v1/insta-sohor/posts/${uid}/${name}.jpg`;

// The posts service over in-memory collections, with every Cloudinary delete recorded.
const postsHarness = () => {
  const db = fakeDb();
  const discarded: string[] = [];
  const cloudinary = fakeCloudinary(discarded);
  const service = postsService(
    postsRepository(db.posts),
    commentsRepository(db.comments),
    wishlistRepository(db.wishlist),
    async (docs) => docs,
    async () => [],
    async () => [],
    cloudinary,
  );
  return { db, discarded, cloudinary, service };
};

const insert = async (collection: FakeCollection, doc: Doc) =>
  String((await collection.insertOne(doc)).insertedId);

test("removeAllByAuthor deletes a user's posts with everything hanging off them", async () => {
  const { db, discarded, service } = postsHarness();
  // Written under an address she no longer uses, so only the uid says whose it is.
  const first = await insert(db.posts, {
    authorUid: alice.uid,
    userEmail: "old@example.test",
    image: photo(alice.uid, "one"),
  });
  // Written before posts carried a uid, so only the email says whose it is.
  const legacy = await insert(db.posts, { userEmail: alice.email, image: photo(alice.uid, "two") });
  const kept = await insert(db.posts, {
    authorUid: bob.uid,
    userEmail: bob.email,
    image: photo(bob.uid, "three"),
  });
  await insert(db.comments, { postId: first, authorUid: bob.uid });
  await insert(db.comments, { postId: kept, authorUid: bob.uid });
  await insert(db.wishlist, { postId: legacy, ownerUid: bob.uid, ownerEmail: bob.email });
  await insert(db.wishlist, { postId: kept, ownerUid: bob.uid, ownerEmail: bob.email });

  const result = await service.removeAllByAuthor(alice);

  assert.deepEqual([...result.postIds].sort(), [first, legacy].sort());
  assert.deepEqual(
    db.posts.docs.map((post) => String(post._id)),
    [kept],
  );
  assert.deepEqual(
    db.comments.docs.map((comment) => comment.postId),
    [kept],
  );
  assert.deepEqual(
    db.wishlist.docs.map((saved) => saved.postId),
    [kept],
  );
  assert.deepEqual(discarded.sort(), [
    `insta-sohor/posts/${alice.uid}/one`,
    `insta-sohor/posts/${alice.uid}/two`,
  ]);
});

// The users service over the same collections the posts service writes to.
const accountHarness = () => {
  const { db, discarded, cloudinary, service: posts } = postsHarness();
  const service = usersService(
    usersRepository(db.users),
    db,
    posts,
    reportsRepository(db.reports),
    cloudinary,
  );
  return { db, discarded, posts, service };
};

// Everything of Alice's, mixed in with things that must outlive her account.
const seedAccounts = async (db: FakeDb) => {
  await insert(db.users, { uid: alice.uid, email: alice.email });
  // A profile made for her address that her account never took over.
  await insert(db.users, { uid: "unclaimed:alice", email: alice.email });
  await insert(db.users, {
    uid: bob.uid,
    email: bob.email,
    following: [alice.uid, "uid-dan"],
    blocking: [alice.uid],
  });

  const hers = await insert(db.posts, {
    authorUid: alice.uid,
    userEmail: alice.email,
    image: photo(alice.uid, "one"),
  });
  const his = await insert(db.posts, {
    authorUid: bob.uid,
    userEmail: bob.email,
    image: "",
    likes: [alice.uid, bob.uid],
  });

  // Bob's comment goes with her post; hers on his post go by uid or, on old ones, by email.
  const under = await insert(db.comments, { postId: hers, authorUid: bob.uid, commenterEmail: bob.email });
  const byUid = await insert(db.comments, {
    postId: his,
    authorUid: alice.uid,
    commenterEmail: "old@example.test",
  });
  const byEmail = await insert(db.comments, { postId: his, commenterEmail: alice.email });
  const hisComment = await insert(db.comments, {
    postId: his,
    authorUid: bob.uid,
    commenterEmail: bob.email,
  });

  await insert(db.wishlist, { postId: his, ownerUid: alice.uid, ownerEmail: "old@example.test" });
  await insert(db.wishlist, { postId: his, ownerEmail: alice.email });
  // Bob's save that names her as the author is still Bob's.
  const hisSave = await insert(db.wishlist, {
    postId: "gone",
    ownerUid: bob.uid,
    ownerEmail: bob.email,
    authorUid: alice.uid,
    userEmail: alice.email,
  });

  const report = (reporterUid: string, targetType: string, targetId: string) =>
    insert(db.reports, { reporterUid, targetType, targetId });
  await report(alice.uid, "post", his);
  await report(bob.uid, "user", alice.uid);
  await report(bob.uid, "post", hers);
  await report("uid-dan", "comment", under);
  await report("uid-dan", "comment", byUid);
  await report("uid-dan", "comment", byEmail);
  const unrelated = await report("uid-dan", "comment", hisComment);
  return { his, hisComment, hisSave, unrelated };
};

const assertOnlyAliceGone = (
  db: FakeDb,
  discarded: string[],
  { his, hisComment, hisSave, unrelated }: Awaited<ReturnType<typeof seedAccounts>>,
) => {
  const ids = (collection: FakeCollection) => collection.docs.map((doc) => String(doc._id));
  assert.deepEqual(ids(db.posts), [his]);
  assert.deepEqual(ids(db.comments), [hisComment]);
  assert.deepEqual(ids(db.wishlist), [hisSave]);
  assert.deepEqual(ids(db.reports), [unrelated]);
  assert.deepEqual(
    db.users.docs.map((user) => user.uid),
    [bob.uid],
  );

  const [bobAccount] = db.users.docs;
  assert.deepEqual(bobAccount.following, ["uid-dan"]);
  assert(!bobAccount.blocking.includes(alice.uid));
  assert.deepEqual(db.posts.docs[0].likes, [bob.uid]);
  // Her post photo, then her face.
  assert.deepEqual(discarded, [`insta-sohor/posts/${alice.uid}/one`, avatarId(alice.uid)]);
};

test("deleteAccount removes everything that is the user's and nothing else", async () => {
  const { db, discarded, service } = accountHarness();
  const survivors = await seedAccounts(db);

  await service.deleteAccount(alice);

  assertOnlyAliceGone(db, discarded, survivors);
});

test("deleteAccount retried after failing partway still clears the reports", async () => {
  const { db, discarded, posts, service } = accountHarness();
  const survivors = await seedAccounts(db);
  const { removeAllByAuthor } = posts;
  // The posts go, and with them any way to find what was reported, then the call fails.
  posts.removeAllByAuthor = async (author) => {
    posts.removeAllByAuthor = removeAllByAuthor;
    await removeAllByAuthor(author);
    throw new Error("connection lost");
  };

  await assert.rejects(service.deleteAccount(alice), /connection lost/);
  await service.deleteAccount(alice);

  assertOnlyAliceGone(db, discarded, survivors);
});

// The whole app over the same fixture, with tokens for the route's three kinds of caller.
const tokens: Tokens = {
  alice: { ...alice, emailVerified: true },
  carol: { uid: "uid-carol", email: "carol@example.test", emailVerified: false },
  // Proven, but with no address to match documents by.
  nobody: { uid: alice.uid, email: "", emailVerified: true },
};

const withApp = async (t: TestContext) => {
  const db = fakeDb();
  const discarded: string[] = [];
  const app = createApp({
    ...db,
    ping: async () => {},
    verifyToken: verifyWith(tokens),
    cloudinary: fakeCloudinary(discarded),
  });
  const { server, base } = await listen(app);
  t.after(() => server.close());
  const call = async (method: string, path: string, { as }: CallOptions = {}) => {
    const headers: Record<string, string> = as ? { authorization: `Bearer ${as}` } : {};
    const res = await fetch(base + path, { method, headers });
    return { status: res.status, body: await res.json() };
  };
  return { db, discarded, call };
};

test("DELETE /me removes the caller's account and nothing else", async (t) => {
  const { db, discarded, call } = await withApp(t);
  const survivors = await seedAccounts(db);

  const res = await call("DELETE", "/me", { as: "alice" });

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  assertOnlyAliceGone(db, discarded, survivors);
});

test("DELETE /me deletes nothing for a caller who may not use it", async (t) => {
  const { db, discarded, call } = await withApp(t);
  await seedAccounts(db);
  await insert(db.users, { uid: "uid-carol", email: "carol@example.test" });
  const everything = () =>
    structuredClone(
      [db.users, db.posts, db.comments, db.wishlist, db.reports].map((collection) =>
        collection.docs.map((doc) => ({ ...doc, _id: String(doc._id) })),
      ),
    );
  const before = everything();

  assert.equal((await call("DELETE", "/me", { as: "carol" })).status, 403);
  assert.equal((await call("DELETE", "/me")).status, 401);
  assert.equal((await call("DELETE", "/me", { as: "nobody" })).status, 401);

  assert.deepEqual(everything(), before);
  assert.deepEqual(discarded, []);
});
