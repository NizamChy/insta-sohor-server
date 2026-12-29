import { test, beforeEach, afterEach } from "node:test";
import type { Server } from "node:http";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { createApp } from "../src/app";
import { usernameFor } from "../src/modules/users/users.unclaimed";
import type { Doc, FakeCollection } from "./fakeCollection";
import {
  fakeCloudinary,
  fakeDb,
  listen,
  verifyWith,
  type CallOptions,
  type FakeDb,
  type Tokens,
} from "./harness";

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

const draft = { text: "Title" };
const photo = (uid: string, name = "p1") =>
  `https://res.cloudinary.com/demo/image/upload/v1/insta-sohor/posts/${uid}/${name}.jpg`;
let destroyed: string[];

let server: Server;
let base: string;
let db: FakeDb;

beforeEach(async () => {
  destroyed = [];
  db = fakeDb();
  const app = createApp({
    ...db,
    cloudinary: fakeCloudinary(destroyed),
    ping: async () => {},
    verifyToken: verifyWith(users),
  });
  ({ server, base } = await listen(app));
});

afterEach(() => server.close());

const call = async (method: string, path: string, { as, body, origin }: CallOptions = {}) => {
  const headers: Record<string, string> = {};
  if (as) headers.authorization = `Bearer ${as}`;
  if (body) headers["content-type"] = "application/json";
  if (origin) headers.origin = origin;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};

const createPost = async (as = "alice") =>
  (await call("POST", "/allposts", { as, body: draft })).body.insertedId;

test("every write and the wishlist need a valid login", async () => {
  const id = new ObjectId().toString();
  const routes = [
    ["POST", "/allposts"],
    ["PUT", `/allposts/${id}`],
    ["DELETE", `/allposts/${id}`],
    ["POST", "/comment"],
    ["DELETE", `/comment/${id}`],
    ["GET", "/wishlist"],
    ["POST", "/wishlist"],
    ["DELETE", `/wishlist/${id}`],
  ];
  for (const [method, path] of routes) {
    assert.equal((await call(method, path)).status, 401, `${method} ${path}`);
    assert.equal((await call(method, path, { as: "mallory" })).status, 401, `${method} ${path}`);
  }
});

test("post author and time come from the server, not the request body", async () => {
  await call("POST", "/allposts", {
    as: "alice",
    body: { ...draft, userEmail: "bob@example.test", timestamp: "2000-01-01", admin: true },
  });
  const [post] = db.posts.docs;
  assert.equal(post.userEmail, "alice@example.test");
  assert.equal(post.name, "Alice");
  assert.ok(post.timestamp > new Date("2020-01-01"));
  assert.equal(post.admin, undefined);
});

test("a post with a missing field is rejected", async () => {
  const res = await call("POST", "/allposts", { as: "alice", body: { text: "  " } });
  assert.equal(res.status, 400);
  assert.equal(db.posts.docs.length, 0);
});

test("only the owner can edit a post, and the edit keeps author and time", async () => {
  const id = await createPost();
  const before = { ...db.posts.docs[0] };

  const stolen = await call("PUT", `/allposts/${id}`, { as: "bob", body: { ...draft, text: "Mine" } });
  assert.equal(stolen.status, 403);
  assert.equal(db.posts.docs[0].text, "Title");

  const edited = await call("PUT", `/allposts/${id}`, { as: "alice", body: { ...draft, text: "New" } });
  assert.equal(edited.status, 200);
  assert.equal(db.posts.docs[0].text, "New");
  assert.equal(db.posts.docs[0].userEmail, before.userEmail);
  assert.deepEqual(db.posts.docs[0].timestamp, before.timestamp);
});

test("editing an unknown id creates nothing", async () => {
  const res = await call("PUT", `/allposts/${new ObjectId()}`, { as: "alice", body: draft });
  assert.equal(res.status, 404);
  assert.equal(db.posts.docs.length, 0);
});

test("a malformed id answers 400 instead of hanging", async () => {
  assert.equal((await call("GET", "/allposts/abc")).status, 400);
});

test("deleting a post also removes its comments and wishlist entries", async () => {
  const id = await createPost();
  await call("POST", "/comment", { as: "bob", body: { postId: id, comment: "Nice" } });
  await call("POST", "/wishlist", { as: "bob", body: { postId: id } });

  assert.equal((await call("DELETE", `/allposts/${id}`, { as: "bob" })).status, 403);
  assert.equal((await call("DELETE", `/allposts/${id}`, { as: "alice" })).body.deletedCount, 1);
  assert.equal(db.comments.docs.length, 0);
  assert.equal(db.wishlist.docs.length, 0);
});

test("comments: also on own post, not empty, filtered by post, deleted by writer", async () => {
  const id = await createPost();
  const other = await createPost();
  assert.equal(
    (await call("POST", "/comment", { as: "bob", body: { postId: id, comment: " " } })).status,
    400,
  );

  const made = await call("POST", "/comment", { as: "bob", body: { postId: id, comment: "Nice" } });
  assert.equal(made.body.comment.isMine, true);
  assert.equal(db.comments.docs[0].commenterEmail, "bob@example.test");
  await call("POST", "/comment", { as: "bob", body: { postId: other, comment: "Other" } });
  assert.equal((await call("GET", `/comment?postId=${id}`)).body.length, 1);
  assert.equal((await call("GET", "/comment")).body.length, 2);

  const commentId = made.body.insertedId;
  assert.equal((await call("DELETE", `/comment/${commentId}`, { as: "bob" })).body.deletedCount, 1);
});

test("each user has a private wishlist without duplicates", async () => {
  const id = await createPost();
  const first = await call("POST", "/wishlist", { as: "bob", body: { postId: id } });
  assert.ok(first.body.insertedId);
  const again = await call("POST", "/wishlist", { as: "bob", body: { postId: id } });
  assert.equal(again.status, 200);
  assert.equal(again.body.alreadyAdded, true);

  assert.equal((await call("GET", "/wishlist", { as: "alice" })).body.length, 0);
  const [item] = (await call("GET", "/wishlist", { as: "bob" })).body;
  assert.equal(item.postId, id);
  assert.equal(item.text, "Title");

  assert.equal((await call("DELETE", `/wishlist/${item._id}`, { as: "alice" })).status, 404);
  assert.equal((await call("DELETE", `/wishlist/${item._id}`, { as: "bob" })).body.deletedCount, 1);
});

test("no response carries an email; isMine tells the owner instead", async () => {
  const id = await createPost();
  await call("POST", "/comment", { as: "bob", body: { postId: id, comment: "Nice" } });
  await call("POST", "/wishlist", { as: "bob", body: { postId: id } });

  for (const as of [undefined, "alice", "bob", "mallory"]) {
    for (const path of ["/allposts", `/allposts/${id}`, "/comment"]) {
      const res = await call("GET", path, { as });
      assert.equal(res.status, 200, path);
      assert.doesNotMatch(JSON.stringify(res.body), /@example/, `${path} as ${as}`);
    }
  }
  assert.doesNotMatch(JSON.stringify((await call("GET", "/wishlist", { as: "bob" })).body), /@example/);

  assert.equal((await call("GET", `/allposts/${id}`, { as: "alice" })).body.isMine, true);
  assert.equal((await call("GET", `/allposts/${id}`, { as: "bob" })).body.isMine, false);
  assert.equal((await call("GET", "/comment", { as: "bob" })).body[0].isMine, true);
  assert.equal((await call("GET", "/comment")).body[0].isMine, false);
});

test("an unverified email cannot write posts or comments, but can read and save", async () => {
  const id = await createPost();
  const writes: [method: string, path: string, body?: object][] = [
    ["POST", "/allposts", draft],
    ["PUT", `/allposts/${id}`, draft],
    ["DELETE", `/allposts/${id}`],
    ["POST", "/comment", { postId: id, comment: "Hi" }],
    ["DELETE", `/comment/${new ObjectId()}`],
  ];
  for (const [method, path, body] of writes) {
    const res = await call(method, path, { as: "carol", body });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.match(res.body.message, /verify your email/i);
  }
  assert.equal(db.posts.docs.length, 1);
  assert.equal((await call("GET", `/allposts/${id}`, { as: "carol" })).status, 200);
  assert.equal((await call("POST", "/wishlist", { as: "carol", body: { postId: id } })).status, 200);
});

test("too many writes from one account answer 429 without touching others", async () => {
  const id = await createPost();
  const comment = (as: string) => call("POST", "/comment", { as, body: { postId: id, comment: "x" } });
  for (let i = 0; i < 20; i++) assert.equal((await comment("bob")).status, 200, `comment ${i + 1}`);
  const blocked = await comment("bob");
  assert.equal(blocked.status, 429);
  assert.equal(db.comments.docs.length, 20);
  assert.equal((await call("POST", "/wishlist", { as: "bob", body: { postId: id } })).status, 200);
  assert.equal((await createPost("bob")) !== undefined, true);
});

test("a page of posts comes newest first with the total, filtered on the server", async () => {
  // Old posts keep their time as an ISO string, new ones as a date.
  const post = (text: string, timestamp: string | Date) =>
    db.posts.insertOne({ text, timestamp, userEmail: "alice@example.test" });
  await post("Old river", "2023-01-01T00:00:00.000Z");
  await post("Older hill", "2022-01-01T00:00:00.000Z");
  await post("New RIVER (2)", new Date("2025-01-01"));
  const texts = async (query: string) => {
    const { body } = await call("GET", `/allposts?${query}`, { as: "alice" });
    assert.doesNotMatch(JSON.stringify(body), /@example/);
    return [body.total, body.posts.map((p: Doc) => p.text)];
  };

  assert.deepEqual(await texts("page=1&limit=2"), [3, ["New RIVER (2)", "Old river"]]);
  assert.deepEqual(await texts("page=2&limit=2"), [3, ["Older hill"]]);
  assert.deepEqual(await texts("page=1&search=river"), [2, ["New RIVER (2)", "Old river"]]);
  // Search text is plain text, never a pattern.
  assert.deepEqual(await texts("page=1&search=(2)"), [1, ["New RIVER (2)"]]);
  assert.deepEqual(await texts("page=1&search=.*"), [0, []]);
  assert.deepEqual(await texts("page=-4&limit=abc&search[$ne]=x"), [
    3,
    ["New RIVER (2)", "Old river", "Older hill"],
  ]);
  // Without a page the whole list still comes back, as before.
  assert.equal((await call("GET", "/allposts")).body.length, 3);
});

test("a database failure answers 503 on data routes and health", async () => {
  server.close();
  const down = async () => {
    throw new Error("db down");
  };
  const broken = { find: () => ({ toArray: down }) } as unknown as FakeCollection;
  const app = createApp({
    posts: broken,
    comments: broken,
    wishlist: broken,
    limits: broken,
    users: broken,
    reports: broken,
    ping: down,
    verifyToken: down,
  });
  ({ server, base } = await listen(app));
  assert.equal((await call("GET", "/allposts")).status, 503);
  assert.equal((await call("GET", "/health")).status, 503);
});

test("only the site's own origins are allowed by CORS", async () => {
  const good = await call("GET", "/allposts", { origin: "https://insta-sohor.web.app" });
  assert.equal(good.headers.get("access-control-allow-origin"), "https://insta-sohor.web.app");
  const bad = await call("GET", "/allposts", { origin: "https://evil.example" });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
});

test("first /me creates a profile and claims old documents of a verified email", async () => {
  await db.posts.insertOne({ title: "Old", userEmail: "alice@example.test", name: "Old name" });
  await db.comments.insertOne({ comment: "c", commenterEmail: "alice@example.test", name: "Old name" });
  await db.wishlist.insertOne({ ownerEmail: "alice@example.test", userEmail: "bob@example.test" });

  const me = await call("GET", "/me", { as: "alice" });
  assert.equal(me.status, 200);
  assert.deepEqual([me.body.name, me.body.username, me.body.photo], ["Alice", null, "a.png"]);
  assert.doesNotMatch(JSON.stringify(me.body), /@example|uid-/);
  await call("GET", "/me", { as: "alice" });
  assert.equal(db.users.docs.length, 1);
  assert.equal(db.posts.docs[0].authorUid, "uid-alice");
  assert.equal(db.comments.docs[0].authorUid, "uid-alice");
  assert.equal(db.wishlist.docs[0].ownerUid, "uid-alice");
  assert.equal(db.wishlist.docs[0].authorUid, undefined);
});

test("an unverified account claims nothing and cannot change a profile", async () => {
  await db.posts.insertOne({ userEmail: "carol@example.test" });
  assert.equal((await call("GET", "/me", { as: "carol" })).status, 200);
  assert.equal(db.posts.docs[0].authorUid, undefined);
  assert.equal((await call("PATCH", "/me", { as: "carol", body: { username: "carol" } })).status, 403);
});

test("usernames are validated, lowercased and unique", async () => {
  const patch = (as: string, body: object) => call("PATCH", "/me", { as, body });
  for (const username of ["ab", "a b c", "x".repeat(21), "admin"]) {
    assert.equal((await patch("alice", { username })).status, 400, username);
  }
  assert.equal((await patch("alice", { username: "Alice_1" })).body.username, "alice_1");
  assert.equal((await patch("bob", { username: "ALICE_1" })).status, 409);
  assert.equal((await patch("alice", { bio: "x".repeat(161) })).status, 400);
});

test("posts and comments show the current profile name and username", async () => {
  const id = await createPost();
  await call("POST", "/comment", { as: "bob", body: { postId: id, comment: "Hi" } });
  await call("PATCH", "/me", { as: "alice", body: { username: "alice", name: "Alice New" } });
  await call("PATCH", "/me", { as: "bob", body: { name: "Bobby" } });

  const post = (await call("GET", `/allposts/${id}`)).body;
  assert.deepEqual([post.name, post.authorUsername, post.authorUid], ["Alice New", "alice", undefined]);
  assert.equal((await call("GET", "/comment")).body[0].name, "Bobby");

  const profile = await call("GET", "/users/Alice", { as: "alice" });
  assert.deepEqual([profile.body.username, profile.body.isMe], ["alice", true]);
  assert.doesNotMatch(JSON.stringify(profile.body), /@example|uid-/);
  const posts = await call("GET", "/users/alice/posts");
  assert.deepEqual([posts.body.total, posts.body.posts[0].name], [1, "Alice New"]);
  assert.equal((await call("GET", "/users/nobody")).status, 404);
});

test("ownership follows the uid once a document has one", async () => {
  await db.posts.insertOne({ title: "t", userEmail: "bob@example.test", authorUid: "uid-alice" });
  const id = String(db.posts.docs[0]._id);
  assert.equal((await call("DELETE", `/allposts/${id}`, { as: "bob" })).status, 403);
  assert.equal((await call("DELETE", `/allposts/${id}`, { as: "alice" })).status, 200);
});

test("avatar upload is signed for the caller only and only that photo is accepted", async () => {
  const res = await call("POST", "/me/avatar/signature", { as: "alice" });
  assert.equal(res.status, 200);
  assert.equal(res.body.uploadUrl, "https://api.cloudinary.com/v1_1/demo/image/upload");
  assert.equal(res.body.fields.public_id, "insta-sohor/avatars/uid-alice");
  const { signature, api_key, ...signed } = res.body.fields;
  const text = Object.keys(signed)
    .sort()
    .map((k) => `${k}=${signed[k]}`)
    .join("&");
  assert.equal(
    signature,
    createHash("sha1")
      .update(text + "shh")
      .digest("hex"),
  );
  assert.doesNotMatch(JSON.stringify(res.body), /shh/);

  const url = (uid: string) =>
    `https://res.cloudinary.com/demo/image/upload/v1/insta-sohor/avatars/${uid}.jpg`;
  const patch = (photo: string) => call("PATCH", "/me", { as: "alice", body: { photo } });
  assert.equal((await patch(url("uid-bob"))).status, 400);
  assert.equal((await patch("https://evil.example/x.jpg")).status, 400);
  assert.equal((await patch(url("uid-alice"))).body.photo, url("uid-alice"));
});

test("a post needs text or the caller's own uploaded photo", async () => {
  const send = (body: object) => call("POST", "/allposts", { as: "alice", body });
  assert.equal((await send({})).status, 400);
  assert.equal((await send({ text: "x".repeat(5001) })).status, 400);
  assert.equal((await send({ image: "https://evil.example/x.jpg" })).status, 400);
  assert.equal((await send({ image: photo("uid-bob") })).status, 400);
  assert.equal((await send({ image: photo("uid-alice") })).status, 200);
});

test("a photo is deleted once no post uses it, and saved copies follow an edit", async () => {
  const image = photo("uid-alice");
  const create = async () =>
    (await call("POST", "/allposts", { as: "alice", body: { image } })).body.insertedId;
  const [first, second] = [await create(), await create()];
  await call("POST", "/wishlist", { as: "bob", body: { postId: first } });

  await call("DELETE", `/allposts/${second}`, { as: "alice" });
  assert.deepEqual(destroyed, []);
  const edit = await call("PUT", `/allposts/${first}`, { as: "alice", body: { text: "No photo now" } });
  assert.equal(edit.status, 200);
  assert.deepEqual(destroyed, ["insta-sohor/posts/uid-alice/p1"]);
  assert.deepEqual([db.wishlist.docs[0].text, db.wishlist.docs[0].image], ["No photo now", ""]);
});

test("a blog-era post reads as one text and keeps its old picture when edited", async () => {
  await db.posts.insertOne({
    title: "Lake",
    category: "Nature",
    descriptionSummary: "Blue",
    descriptionDetail: "A long story",
    image: "https://i.ibb.co/old.jpg",
    userEmail: "alice@example.test",
    timestamp: new Date(),
  });
  const id = String(db.posts.docs[0]._id);
  const shown = (await call("GET", `/allposts/${id}`)).body;
  assert.equal(shown.text, "Lake\n\nBlue\n\nA long story");
  assert.deepEqual([shown.title, shown.category, shown.descriptionDetail], [undefined, undefined, undefined]);
  const edit = await call("PUT", `/allposts/${id}`, {
    as: "alice",
    body: { text: "New", image: "https://i.ibb.co/old.jpg" },
  });
  assert.equal(edit.status, 200);
});

test("a new account can set its name and photo before verifying, but nothing else", async () => {
  const url = "https://res.cloudinary.com/demo/image/upload/v1/insta-sohor/avatars/uid-carol.jpg";
  assert.equal((await call("POST", "/me/avatar/signature", { as: "carol" })).status, 200);
  const res = await call("PUT", "/me/basics", {
    as: "carol",
    body: { name: "Carol B", photo: url, username: "carolb" },
  });
  assert.deepEqual([res.body.name, res.body.photo, res.body.username], ["Carol B", url, null]);
});

test("a like counts once per account, can be taken back, and never shows who liked", async () => {
  const id = await createPost("alice");
  const like = (method: string, as?: string) => call(method, `/allposts/${id}/like`, { as });

  assert.equal((await like("PUT")).status, 401);
  assert.equal((await like("PUT", "carol")).status, 403);
  await like("PUT", "bob");
  assert.deepEqual((await like("PUT", "bob")).body, { likeCount: 1, likedByMe: true });
  assert.deepEqual((await like("PUT", "alice")).body, { likeCount: 2, likedByMe: true });
  assert.deepEqual((await like("DELETE", "alice")).body, { likeCount: 1, likedByMe: false });

  const seen = (await call("GET", `/allposts/${id}`, { as: "bob" })).body;
  assert.equal(seen.likeCount, 1);
  assert.equal(seen.likedByMe, true);
  assert.equal(seen.likes, undefined);
  const guest = (await call("GET", "/allposts?page=1")).body.posts[0];
  assert.equal(guest.likedByMe, false);
  assert.equal(guest.likes, undefined);

  await call("POST", "/wishlist", { as: "alice", body: { postId: id } });
  assert.equal(db.wishlist.docs[0].likes, undefined);

  const unknown = new ObjectId().toString();
  assert.equal((await call("PUT", `/allposts/${unknown}/like`, { as: "bob" })).status, 404);
});

test("the author can comment on their own post, and posts carry the comment count", async () => {
  const id = await createPost("alice");
  for (const as of ["alice", "bob"]) {
    const res = await call("POST", "/comment", { as, body: { postId: id, comment: "Hi" } });
    assert.equal(res.status, 200);
  }
  assert.equal((await call("GET", `/allposts/${id}`)).body.commentCount, 2);
  assert.equal((await call("GET", "/allposts?page=1")).body.posts[0].commentCount, 2);
});

test("the post's author can delete anyone's comment on it, but a third account cannot", async () => {
  const id = await createPost("bob");
  const comment = async () =>
    (await call("POST", "/comment", { as: "alice", body: { postId: id, comment: "Hi" } })).body.insertedId;
  const remove = async (commentId: string, as: string) =>
    (await call("DELETE", `/comment/${commentId}`, { as })).status;

  assert.equal(await remove(await comment(), "bob"), 200);
  users.dave = { uid: "uid-dave", email: "dave@example.test", name: "Dave", emailVerified: true };
  assert.equal(await remove(await comment(), "dave"), 403);
  delete users.dave;
});

const makeProfile = async (as: string, username: string) => {
  await call("GET", "/me", { as });
  await call("PATCH", "/me", { as, body: { username } });
};

test("follow and unfollow change the counts once, and never for yourself", async () => {
  await makeProfile("alice", "alice_a");
  await makeProfile("bob", "bob_b");
  const follow = (method: string, name: string, as?: string) => call(method, `/users/${name}/follow`, { as });

  assert.equal((await follow("PUT", "bob_b")).status, 401);
  assert.equal((await follow("PUT", "bob_b", "carol")).status, 403);
  assert.equal((await follow("PUT", "alice_a", "alice")).status, 400);
  assert.equal((await follow("PUT", "nobody", "alice")).status, 404);
  await follow("PUT", "bob_b", "alice");
  assert.deepEqual((await follow("PUT", "bob_b", "alice")).body, { followerCount: 1, isFollowing: true });

  const bob = (await call("GET", "/users/bob_b", { as: "alice" })).body;
  assert.equal(bob.followerCount, 1);
  assert.equal(bob.followingCount, 0);
  assert.equal(bob.isFollowing, true);
  assert.equal(bob.following, undefined);
  assert.equal((await call("GET", "/users/alice_a")).body.followingCount, 1);
  assert.equal((await call("GET", "/users/bob_b")).body.isFollowing, false);

  assert.deepEqual((await follow("DELETE", "bob_b", "alice")).body, { followerCount: 0, isFollowing: false });
});

test("the following feed holds only posts of followed people", async () => {
  await makeProfile("alice", "alice_a");
  await makeProfile("bob", "bob_b");
  await createPost("alice");
  const bobs = await createPost("bob");
  const feed = (as?: string) => call("GET", "/allposts?page=1&feed=following", { as });

  assert.equal((await feed()).status, 401);
  assert.deepEqual((await feed("alice")).body, { posts: [], total: 0 });
  await call("PUT", "/users/bob_b/follow", { as: "alice" });
  const { posts, total } = (await feed("alice")).body;
  assert.equal(total, 1);
  assert.equal(posts[0]._id, bobs);
  assert.equal((await call("GET", "/allposts?page=1", { as: "alice" })).body.total, 2);
});

const oldAuthor = async () => {
  await db.users.insertOne({
    uid: "unclaimed:abc",
    email: "alice@example.test",
    username: "alice_old",
    name: "Alice",
    photo: "",
    bio: "",
  });
  await db.posts.insertOne({
    text: "old",
    image: "",
    name: "Alice",
    userEmail: "alice@example.test",
    authorUid: "unclaimed:abc",
    timestamp: new Date(),
  });
  await makeProfile("bob", "bob_b");
  await call("PUT", "/users/alice_old/follow", { as: "bob" });
};
const takenOver = async () => {
  assert.equal(db.users.docs.filter((u) => u.email === "alice@example.test").length, 1);
  assert.equal(db.posts.docs[0].authorUid, "uid-alice");
  const page = (await call("GET", "/users/alice_old", { as: "bob" })).body;
  assert.deepEqual([page.followerCount, page.isFollowing], [1, true]);
};

test("an old author can be followed, and signing in takes over the profile and followers", async () => {
  await oldAuthor();
  assert.equal((await call("GET", "/me", { as: "alice" })).body.username, "alice_old");
  await takenOver();
});

test("an account made before verifying still takes over the old profile once verified", async () => {
  await oldAuthor();
  users.alice.emailVerified = false;
  await call("GET", "/me", { as: "alice" });
  users.alice.emailVerified = true;
  assert.equal((await call("GET", "/me", { as: "alice" })).body.username, "alice_old");
  await takenOver();
});

test("a username for an old author comes from the name and stays unique", () => {
  assert.equal(usernameFor("Sanjana Rifa", new Set()), "sanjana_rifa");
  assert.equal(usernameFor("Sanjana Rifa", new Set(["sanjana_rifa"])), "sanjana_rifa_2");
  assert.equal(usernameFor("!!", new Set()), "user");
  assert.equal(usernameFor("Admin", new Set()), "admin_2");
});
