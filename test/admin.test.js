const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createApp } = require("../src/app");
const { fakeCollection } = require("./fakeCollection");

const users = {
  alice: { uid: "uid-alice", email: "alice@example.test", name: "Alice", picture: "a.png", emailVerified: true },
  bob: { uid: "uid-bob", email: "bob@example.test", name: "Bob", picture: "b.png", emailVerified: true },
  carol: { uid: "uid-carol", email: "carol@example.test", name: "Carol", picture: "c.png", emailVerified: false },
  dave: { uid: "uid-dave", email: "dave@example.test", name: "Dave", picture: "d.png", emailVerified: true },
  erin: { uid: "uid-erin", email: "erin@example.test", name: "Erin", picture: "e.png", emailVerified: true },
};

let destroyed;

let server, base, db;

beforeEach(async () => {
  destroyed = [];
  db = { posts: fakeCollection(), comments: fakeCollection(), wishlist: fakeCollection(), limits: fakeCollection(), users: fakeCollection(), reports: fakeCollection() };
  const app = createApp({
    ...db,
    cloudinary: {
      cloudName: "demo", apiKey: "key", apiSecret: "shh",
      fetch: async (url, { body }) => (destroyed.push(body.get("public_id")), { ok: true }),
    },
    ping: async () => {},
    verifyToken: async (token) => {
      if (!users[token]) throw new Error("bad token");
      return users[token];
    },
    adminUids: ["uid-alice"],
  });
  await new Promise((resolve) => (server = app.listen(0, resolve)));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => server.close());

const call = async (method, path, { as, body } = {}) => {
  const headers = {};
  if (as) headers.authorization = `Bearer ${as}`;
  if (body) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};

const createPost = async (as, body = { text: "Title" }) =>
  (await call("POST", "/allposts", { as, body })).body.insertedId;

// A cloudinary address inside the author's own folder, so the server will free it.
const authorImage = (uid, name = "pic") =>
  `https://res.cloudinary.com/demo/image/upload/v1/insta-sohor/posts/${uid}/${name}.png`;

const createComment = async (as, postId) =>
  (await call("POST", "/comment", { as, body: { postId, comment: "Nice" } })).body.insertedId;

const report = (as, targetType, targetId, extra = {}) =>
  call("POST", "/reports", { as, body: { targetType, targetId, reason: "spam", ...extra } });

// Give a user a username by touching /me, as a user report points at a profile.
const takeName = async (as) => {
  await call("GET", "/me", { as });
  db.users.docs.find((user) => user.uid === users[as].uid).username = as;
};

test("me reports admin status from the allowlist", async () => {
  assert.equal((await call("GET", "/me", { as: "alice" })).body.isAdmin, true);
  assert.equal((await call("GET", "/me", { as: "bob" })).body.isAdmin, false);
});

test("admin endpoints reject non-admins and anonymous", async () => {
  assert.equal((await call("GET", "/admin/reports")).status, 401);
  assert.equal((await call("GET", "/admin/reports", { as: "bob" })).status, 403);
  assert.equal((await call("POST", "/admin/reports/anything/dismiss", { as: "bob" })).status, 403);
  assert.equal(
    (await call("DELETE", "/admin/reports/post/anything/content", { as: "bob" })).status,
    403,
  );
});

test("grouped list collapses duplicate reports to one target with a safe preview", async () => {
  const id = await createPost("bob");
  assert.equal((await report("dave", "post", id)).status, 201);
  assert.equal((await report("erin", "post", id, { reason: "nudity" })).status, 201);

  const { targets } = (await call("GET", "/admin/reports", { as: "alice" })).body;
  assert.equal(targets.length, 1);
  const [t] = targets;
  assert.equal(t.targetType, "post");
  assert.equal(t.targetId, id);
  assert.equal(t.count, 2);
  assert.deepEqual([...t.reasons].sort(), ["nudity", "spam"]);
  assert.equal(t.reportIds.length, 2);
  assert.equal(t.preview.text, "Title");
  // The preview must not leak the author's uid or email.
  assert.ok(!JSON.stringify(t).includes("uid-bob"));
  assert.ok(!JSON.stringify(t).includes("bob@example.test"));
});

test("a user target is listed by username, never by uid", async () => {
  await takeName("bob");
  assert.equal((await report("dave", "user", "bob")).status, 201);

  const [t] = (await call("GET", "/admin/reports", { as: "alice" })).body.targets;
  assert.equal(t.targetType, "user");
  assert.equal(t.targetId, "bob");
  assert.deepEqual(t.preview, { username: "bob", name: "Bob", photo: "b.png" });
  assert.ok(!JSON.stringify(t).includes("uid-bob"));
});

test("admin delete removes the post, frees the author's image, and 200s", async () => {
  const id = await createPost("bob", { text: "Spam", image: authorImage("uid-bob") });
  await report("dave", "post", id);

  const r = await call("DELETE", `/admin/reports/post/${id}/content`, { as: "alice" });
  assert.equal(r.status, 200);
  assert.equal((await call("GET", `/allposts/${id}`)).status, 404);
  // Keyed off the author's folder, not the acting admin's.
  assert.deepEqual(destroyed, ["insta-sohor/posts/uid-bob/pic"]);
  // The report is resolved, so it no longer shows up open.
  assert.equal((await call("GET", "/admin/reports", { as: "alice" })).body.targets.length, 0);
  assert.equal(db.reports.docs[0].status, "actioned");
  assert.equal(db.reports.docs[0].resolvedBy, "uid-alice");
});

test("admin delete removes a reported comment", async () => {
  const postId = await createPost("bob");
  const id = await createComment("dave", postId);
  await report("erin", "comment", id);

  const r = await call("DELETE", `/admin/reports/comment/${id}/content`, { as: "alice" });
  assert.equal(r.status, 200);
  assert.equal(db.comments.docs.length, 0);
  assert.equal(db.reports.docs[0].status, "actioned");
});

test("deleting a reported user target is refused (use dismiss)", async () => {
  await takeName("bob");
  await report("dave", "user", "bob");
  const r = await call("DELETE", `/admin/reports/user/uid-bob/content`, { as: "alice" });
  assert.equal(r.status, 400);
  assert.equal(db.reports.docs[0].status, "open");
});

test("dismiss marks a single report dismissed, not the whole target", async () => {
  const id = await createPost("bob");
  await report("dave", "post", id);
  await report("erin", "post", id);
  const reportId = (await call("GET", "/admin/reports", { as: "alice" })).body.targets[0].reportIds[0];

  const r = await call("POST", `/admin/reports/${reportId}/dismiss`, { as: "alice" });
  assert.equal(r.status, 200);
  const dismissed = db.reports.docs.filter((d) => d.status === "dismissed");
  assert.equal(dismissed.length, 1);
  assert.equal(dismissed[0].resolvedBy, "uid-alice");
  // The other report of the same target is still open.
  assert.equal(db.reports.docs.filter((d) => d.status === "open").length, 1);
});
