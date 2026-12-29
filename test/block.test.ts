import { test, beforeEach, afterEach } from "node:test";
import type { Server } from "node:http";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
import { usersRepository } from "../src/modules/users/users.repository";
import { fakeCollection, type Doc } from "./fakeCollection";
import { fakeDb, listen, verifyWith, type CallOptions, type FakeDb, type Tokens } from "./harness";

const users: Tokens = {
  alice: {
    uid: "uid-alice",
    email: "alice@example.test",
    name: "Alice",
    picture: "a.png",
    emailVerified: true,
  },
  bob: { uid: "uid-bob", email: "bob@example.test", name: "Bob", picture: "b.png", emailVerified: true },
  carol: {
    uid: "uid-carol",
    email: "carol@example.test",
    name: "Carol",
    picture: "c.png",
    emailVerified: false,
  },
};

let server: Server;
let base: string;
let db: FakeDb;

beforeEach(async () => {
  db = fakeDb();
  const app = createApp({
    ...db,
    ping: async () => {},
    verifyToken: verifyWith(users),
  });
  ({ server, base } = await listen(app));
});

afterEach(() => server.close());

const call = async (method: string, path: string, { as, body }: CallOptions = {}) => {
  const headers: Record<string, string> = {};
  if (as) headers.authorization = `Bearer ${as}`;
  if (body) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

const takeName = async (as: string) => {
  await call("GET", "/me", { as });
  assert.equal((await call("PATCH", "/me", { as, body: { username: as } })).status, 200);
};

const account = (name: string) => db.users.docs.find((user) => user.uid === users[name].uid)!;

test("blocking rejects blocking yourself", async () => {
  await takeName("alice");
  assert.equal((await call("PUT", "/users/alice/block", { as: "alice" })).status, 400);
  assert.equal(account("alice").blocking, undefined);
});

test("blocking removes any follow in both directions", async () => {
  await takeName("alice");
  await takeName("bob");
  await call("PUT", "/users/bob/follow", { as: "alice" });
  await call("PUT", "/users/alice/follow", { as: "bob" });
  assert.deepEqual(account("alice").following, ["uid-bob"]);
  assert.deepEqual(account("bob").following, ["uid-alice"]);

  assert.equal((await call("PUT", "/users/bob/block", { as: "alice" })).status, 200);
  assert.deepEqual(account("alice").following, []);
  assert.deepEqual(account("bob").following, []);
});

test("block then unblock toggles state", async () => {
  await takeName("bob");
  const blocked = await call("PUT", "/users/bob/block", { as: "alice" });
  assert.deepEqual(blocked.body, { blocking: true });
  await call("PUT", "/users/bob/block", { as: "alice" });
  assert.deepEqual(account("alice").blocking, ["uid-bob"]);
  const unblocked = await call("DELETE", "/users/bob/block", { as: "alice" });
  assert.deepEqual(unblocked.body, { blocking: false });
  assert.deepEqual(account("alice").blocking, []);
});

test("blocking needs a verified login and an existing user", async () => {
  await takeName("bob");
  assert.equal((await call("PUT", "/users/bob/block")).status, 401);
  assert.equal((await call("PUT", "/users/bob/block", { as: "carol" })).status, 403);
  assert.equal((await call("DELETE", "/users/bob/block", { as: "carol" })).status, 403);
  assert.equal((await call("PUT", "/users/nobody/block", { as: "alice" })).status, 404);
});

test("the hidden set is everyone I block and everyone who blocks me, once each", async () => {
  const store = fakeCollection();
  await store.insertOne({ uid: "me", blocking: ["a", "b"] });
  await store.insertOne({ uid: "b", blocking: ["me"] });
  await store.insertOne({ uid: "c", blocking: ["me"] });
  await store.insertOne({ uid: "d" });
  const repository = usersRepository(store);
  assert.deepEqual((await repository.blockedByOrBlocking("me")).sort(), ["a", "b", "c"]);
  assert.deepEqual(await repository.blockedByOrBlocking("d"), []);
});

// A profile made for an email before its owner ever signed in.
const unclaimed = (name: string) =>
  db.users.insertOne({
    uid: `unclaimed:${name}`,
    email: users[name].email,
    username: name,
    name: users[name].name,
    photo: "",
    bio: "",
    createdAt: new Date(),
  });

const assertStillBlocked = async () => {
  assert.deepEqual(account("alice").blocking, ["uid-bob"]);
  const repository = usersRepository(db.users);
  assert.deepEqual(await repository.blockedByOrBlocking("uid-alice"), ["uid-bob"]);
  assert.deepEqual(await repository.blockedByOrBlocking("uid-bob"), ["uid-alice"]);
};

test("a block on an unclaimed profile follows its owner's first sign-in", async () => {
  await unclaimed("bob");
  assert.equal((await call("PUT", "/users/bob/block", { as: "alice" })).status, 200);
  assert.deepEqual(account("alice").blocking, ["unclaimed:bob"]);

  await call("GET", "/me", { as: "bob" });
  await assertStillBlocked();
});

test("a block on an unclaimed profile survives it being absorbed into an existing account", async () => {
  await unclaimed("bob");
  await call("PUT", "/users/bob/block", { as: "alice" });
  // Bob's own profile already exists, from before the address was verified.
  await db.users.insertOne({
    uid: "uid-bob",
    email: users.bob.email,
    name: "Bob",
    photo: "",
    bio: "",
    createdAt: new Date(),
  });

  await call("GET", "/me", { as: "bob" });
  await assertStillBlocked();
});

const post = async (as: string, text: string) => {
  const res = await call("POST", "/allposts", { as, body: { text } });
  assert.equal(res.status, 200);
  return res.body.insertedId;
};

// The unpaged list is a bare array; every paged one wraps it.
const texts = async (path: string, as?: string) => {
  const res = await call("GET", path, { as });
  assert.equal(res.status, 200);
  return (res.body.posts ?? res.body).map((item: Doc) => item.text).sort();
};

// One post each, then Alice blocks Bob.
const aliceBlocksBob = async () => {
  await takeName("alice");
  await takeName("bob");
  const ids = { alice: await post("alice", "from alice"), bob: await post("bob", "from bob") };
  assert.equal((await call("PUT", "/users/bob/block", { as: "alice" })).status, 200);
  return ids;
};

test("a blocked author's posts vanish from the all-posts feed for both sides", async () => {
  await aliceBlocksBob();
  for (const path of ["/allposts", "/allposts?page=1", "/allposts?page=1&search=from"]) {
    assert.deepEqual(await texts(path, "alice"), ["from alice"], path);
    assert.deepEqual(await texts(path, "bob"), ["from bob"], path);
  }
  assert.equal((await call("GET", "/allposts?page=1", { as: "alice" })).body.total, 1);
  assert.deepEqual(await texts("/users/bob/posts", "alice"), []);
  assert.deepEqual(await texts("/users/alice/posts", "bob"), []);
  assert.deepEqual(await texts("/users/alice/posts", "alice"), ["from alice"]);

  // A follow that outlived the block must not bring the posts back.
  account("alice").following = ["uid-bob", "uid-alice"];
  account("bob").following = ["uid-alice", "uid-bob"];
  assert.deepEqual(await texts("/allposts?page=1&feed=following", "alice"), ["from alice"]);
  assert.deepEqual(await texts("/allposts?page=1&feed=following", "bob"), ["from bob"]);
});

test("a blocked author's single post 404s for the blocker", async () => {
  const ids = await aliceBlocksBob();
  assert.equal((await call("GET", `/allposts/${ids.bob}`, { as: "alice" })).status, 404);
  assert.equal((await call("GET", `/allposts/${ids.alice}`, { as: "bob" })).status, 404);
  assert.equal((await call("GET", `/allposts/${ids.alice}`, { as: "alice" })).status, 200);
});

test("logged-out feed still shows everyone", async () => {
  const ids = await aliceBlocksBob();
  const both = ["from alice", "from bob"];
  assert.deepEqual(await texts("/allposts"), both);
  assert.deepEqual(await texts("/allposts?page=1"), both);
  assert.deepEqual(await texts("/users/bob/posts"), ["from bob"]);
  assert.equal((await call("GET", `/allposts/${ids.bob}`)).status, 200);
});

const comment = (as: string, postId: string, text: string) =>
  call("POST", "/comment", { as, body: { postId, comment: text } });

const commentTexts = async (postId: string, as?: string) => {
  const res = await call("GET", `/comment?postId=${postId}`, { as });
  assert.equal(res.status, 200);
  return res.body.map((item: Doc) => item.comment).sort();
};

test("blocked author's comments are hidden from the blocker", async () => {
  await takeName("alice");
  await takeName("bob");
  const id = await post("alice", "from alice");
  await comment("alice", id, "by alice");
  await comment("bob", id, "by bob");
  assert.equal((await call("PUT", "/users/bob/block", { as: "alice" })).status, 200);

  assert.deepEqual(await commentTexts(id, "alice"), ["by alice"]);
  // Mutual: the blocked side does not see the blocker's comments either.
  assert.deepEqual(await commentTexts(id, "bob"), ["by bob"]);
  assert.deepEqual(await commentTexts(id), ["by alice", "by bob"]);
});

test("a blocked user's public profile returns a blocked state", async () => {
  await aliceBlocksBob();
  for (const [path, as] of [
    ["/users/bob", "alice"],
    ["/users/alice", "bob"],
  ]) {
    const res = await call("GET", path, { as });
    assert.equal(res.status, 200, path);
    assert.equal(res.body.blocked, true, path);
    // Only the one who did the blocking is told so, and nothing else either way.
    assert.deepEqual(res.body, { blocked: true, blockedByMe: as === "alice" }, path);
  }
  const anonymous = await call("GET", "/users/bob");
  assert.equal(anonymous.body.username, "bob");
  assert.equal(anonymous.body.blocked, undefined);
});

test("you cannot follow someone you've blocked", async () => {
  await aliceBlocksBob();
  assert.equal((await call("PUT", "/users/bob/follow", { as: "alice" })).status, 404);
  assert.equal((await call("PUT", "/users/alice/follow", { as: "bob" })).status, 404);
  assert.deepEqual(account("alice").following, []);
  assert.deepEqual(account("bob").following ?? [], []);
  assert.equal((await call("DELETE", "/users/bob/follow", { as: "alice" })).status, 200);
});

test("you cannot like a blocked author's post", async () => {
  const ids = await aliceBlocksBob();
  const like = (method: string, id: string, as: string) => call(method, `/allposts/${id}/like`, { as });
  assert.equal((await like("PUT", ids.bob, "alice")).status, 404);
  assert.equal((await like("PUT", ids.alice, "bob")).status, 404);
  for (const stored of db.posts.docs) assert.deepEqual(stored.likes ?? [], []);
  assert.equal((await like("DELETE", ids.bob, "alice")).status, 200);
  assert.equal((await like("PUT", ids.alice, "alice")).status, 200);
});

test("you cannot comment on a blocked author's post", async () => {
  const ids = await aliceBlocksBob();
  assert.equal((await comment("alice", ids.bob, "hi")).status, 404);
  assert.equal((await comment("bob", ids.alice, "hi")).status, 404);
  assert.equal(db.comments.docs.length, 0);
  assert.equal((await comment("alice", ids.alice, "hi")).status, 200);
});

const save = (as: string, postId: string) => call("POST", "/wishlist", { as, body: { postId } });

test("a blocked author's saved post is hidden from the wishlist, both directions", async () => {
  await takeName("alice");
  await takeName("bob");
  const ids = { alice: await post("alice", "from alice"), bob: await post("bob", "from bob") };
  for (const as of ["alice", "bob"]) {
    assert.equal((await save(as, ids.alice)).status, 200);
    assert.equal((await save(as, ids.bob)).status, 200);
  }
  assert.equal((await call("PUT", "/users/bob/block", { as: "alice" })).status, 200);

  assert.deepEqual(await texts("/wishlist", "alice"), ["from alice"]);
  assert.deepEqual(await texts("/wishlist", "bob"), ["from bob"]);
});

test("you cannot save a blocked author's post", async () => {
  const ids = await aliceBlocksBob();
  assert.equal((await save("alice", ids.bob)).status, 404);
  assert.equal((await save("bob", ids.alice)).status, 404);
  assert.equal(db.wishlist.docs.length, 0);
  assert.equal((await save("alice", ids.alice)).status, 200);
});
