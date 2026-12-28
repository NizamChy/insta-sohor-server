const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createApp } = require("../src/app");
const { fakeCollection } = require("./fakeCollection");

const users = {
  alice: { uid: "uid-alice", email: "alice@example.test", name: "Alice", picture: "a.png", emailVerified: true },
  bob: { uid: "uid-bob", email: "bob@example.test", name: "Bob", picture: "b.png", emailVerified: true },
  carol: { uid: "uid-carol", email: "carol@example.test", name: "Carol", picture: "c.png", emailVerified: false },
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

test("me reports admin status from the allowlist", async () => {
  assert.equal((await call("GET", "/me", { as: "alice" })).body.isAdmin, true);
  assert.equal((await call("GET", "/me", { as: "bob" })).body.isAdmin, false);
});
