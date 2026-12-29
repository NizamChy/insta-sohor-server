import { test, beforeEach, afterEach } from "node:test";
import type { Server } from "node:http";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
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
  dave: { uid: "uid-dave", email: "dave@example.test", name: "Dave", picture: "d.png", emailVerified: true },
  erin: { uid: "uid-erin", email: "erin@example.test", name: "Erin", picture: "e.png", emailVerified: true },
};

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
    adminUids: ["uid-alice"],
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
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};

const createPost = async (as: string, body: object = { text: "Title" }) =>
  (await call("POST", "/allposts", { as, body })).body.insertedId;

// A cloudinary address inside the author's own folder, so the server will free it.
const authorImage = (uid: string, name = "pic") =>
  `https://res.cloudinary.com/demo/image/upload/v1/insta-sohor/posts/${uid}/${name}.png`;

const createComment = async (as: string, postId: string) =>
  (await call("POST", "/comment", { as, body: { postId, comment: "Nice" } })).body.insertedId;

const report = (as: string | undefined, targetType: string, targetId: string, extra: object = {}) =>
  call("POST", "/reports", { as, body: { targetType, targetId, reason: "spam", ...extra } });

// Give a user a username by touching /me, as a user report points at a profile.
const takeName = async (as: string) => {
  await call("GET", "/me", { as });
  db.users.docs.find((user) => user.uid === users[as].uid)!.username = as;
};

test("me reports admin status from the allowlist", async () => {
  assert.equal((await call("GET", "/me", { as: "alice" })).body.isAdmin, true);
  assert.equal((await call("GET", "/me", { as: "bob" })).body.isAdmin, false);
});

test("admin endpoints reject non-admins and anonymous", async () => {
  assert.equal((await call("GET", "/admin/reports")).status, 401);
  assert.equal((await call("GET", "/admin/reports", { as: "bob" })).status, 403);
  assert.equal((await call("POST", "/admin/reports/anything/dismiss", { as: "bob" })).status, 403);
  assert.equal((await call("DELETE", "/admin/reports/post/anything/content", { as: "bob" })).status, 403);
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
