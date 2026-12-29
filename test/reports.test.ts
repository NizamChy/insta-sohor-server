import { test, beforeEach, afterEach } from "node:test";
import type { Server } from "node:http";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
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
};

const draft = { text: "Title" };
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

const report = (as: string | undefined, targetType: string, targetId: string, extra: object = {}) =>
  call("POST", "/reports", { as, body: { targetType, targetId, reason: "spam", ...extra } });

const createComment = async (as: string, postId: string) =>
  (await call("POST", "/comment", { as, body: { postId, comment: "Nice" } })).body.insertedId;

// A profile, with its username, is what a user report points at.
const takeName = async (as: string) => {
  await call("GET", "/me", { as });
  db.users.docs.find((user) => user.uid === users[as].uid)!.username = as;
};

test("a verified user can report another user's post", async () => {
  const id = await createPost("alice");
  const res = await report("bob", "post", id, { note: " ads " });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, { ok: true });
  const [stored] = db.reports.docs;
  assert.equal(stored.reporterUid, "uid-bob");
  assert.equal(stored.targetType, "post");
  assert.equal(stored.targetId, id);
  assert.equal(stored.reason, "spam");
  assert.equal(stored.note, "ads");
  assert.equal(stored.status, "open");
  assert.ok(stored.createdAt instanceof Date);
});

test("reporting your own post is rejected", async () => {
  const id = await createPost("alice");
  assert.equal((await report("alice", "post", id)).status, 400);
  assert.equal(db.reports.docs.length, 0);
});

test("reporting the same target twice while open does not duplicate", async () => {
  const id = await createPost("alice");
  assert.equal((await report("bob", "post", id)).status, 201);
  const again = await report("bob", "post", id);
  assert.equal(again.status, 201);
  assert.deepEqual(again.body, { ok: true });
  assert.equal(db.reports.docs.length, 1);
});

test("reporting a non-existent post or comment 404s", async () => {
  for (const type of ["post", "comment"]) {
    assert.equal((await report("bob", type, new ObjectId().toString())).status, 404, type);
  }
  assert.equal(db.reports.docs.length, 0);
});

test("a comment can be reported, but not by its writer", async () => {
  const id = await createComment("alice", await createPost("alice"));
  assert.equal((await report("alice", "comment", id)).status, 400);
  assert.equal((await report("bob", "comment", id)).status, 201);
  assert.deepEqual(
    db.reports.docs.map((r) => [r.targetType, r.targetId]),
    [["comment", id]],
  );
});

test("a user is reported by username and stored by uid, once", async () => {
  await takeName("alice");
  assert.equal((await report("bob", "user", "Alice")).status, 201);
  assert.equal((await report("bob", "user", "alice")).status, 201);
  assert.deepEqual(
    db.reports.docs.map((r) => r.targetId),
    ["uid-alice"],
  );
});

test("reporting yourself or an unknown username is rejected", async () => {
  await takeName("alice");
  assert.equal((await report("alice", "user", "alice")).status, 400);
  assert.equal((await report("bob", "user", "nobody")).status, 404);
  assert.equal(db.reports.docs.length, 0);
});

test("reporting needs a verified login and a valid body", async () => {
  const id = await createPost("alice");
  assert.equal((await report(undefined, "post", id)).status, 401);
  assert.equal((await report("carol", "post", id)).status, 403);
  assert.equal((await report("bob", "post", id, { reason: "boring" })).status, 400);
  assert.equal(db.reports.docs.length, 0);
});
