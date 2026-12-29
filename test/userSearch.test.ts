import { test, describe, beforeEach, afterEach } from "node:test";
import type { Server } from "node:http";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
import { usersRepository, type UsersRepository } from "../src/modules/users/users.repository";
import { usersService } from "../src/modules/users/users.service";
import { fakeCollection, type Doc } from "./fakeCollection";
import { fakeDb, listen, verifyWith, type CallOptions, type FakeDb, type Tokens } from "./harness";

const user = (username: string | undefined, name: string, extra: Doc = {}) => ({
  uid: `uid-${username ?? name}`,
  email: `${username ?? name}@example.test`,
  ...(username && { username }),
  name,
  photo: "",
  bio: "",
  createdAt: new Date(),
  ...extra,
});

const repositoryWith = async (...docs: Doc[]) => {
  const collection = fakeCollection();
  for (const doc of docs) await collection.insertOne(doc);
  return usersRepository(collection);
};

const search = (
  repository: UsersRepository,
  pattern: string,
  opts: Partial<Parameters<UsersRepository["searchByUsernameOrName"]>[0]> = {},
) =>
  repository.searchByUsernameOrName({
    pattern,
    hidden: [],
    viewerUid: "uid-viewer",
    skip: 0,
    limit: 10,
    ...opts,
  });

const usernames = ({ found }: { found: Doc[] }) => found.map((doc) => doc.username);

test("searchUsers matches on username and on name", async () => {
  const repository = await repositoryWith(
    user("robert", "Big Bob"),
    user("bob", "Bobby"),
    user("alice", "Alice A"),
    user(undefined, "Carol"),
  );

  assert.deepEqual(usernames(await search(repository, "alice")), ["alice"]);
  assert.deepEqual(usernames(await search(repository, "ROBERT")), ["robert"]);
  // "bob" is in one username and in another account's name only; sorted by username.
  assert.deepEqual(usernames(await search(repository, "bob")), ["bob", "robert"]);
});

test("searchUsers excludes username-less docs", async () => {
  const repository = await repositoryWith(user(undefined, "Carol"));

  assert.deepEqual(await search(repository, "carol"), { found: [], total: 0 });
});

test("searchUsers excludes hidden uids and the viewer", async () => {
  const repository = await repositoryWith(user("alice", "Alice"), user("bob", "Bob"), user("dave", "Dave"));

  const result = await search(repository, "", { hidden: ["uid-bob"], viewerUid: "uid-alice" });

  assert.deepEqual(usernames(result), ["dave"]);
  assert.equal(result.total, 1);
});

test("searchUsers leaves out accounts blocked in either direction", async () => {
  const repository = await repositoryWith(
    user("alice", "Alice", { blocking: ["uid-bob"] }),
    user("bob", "Bob"),
    user("carol", "Carol", { blocking: ["uid-alice"] }),
    user("dave", "Dave"),
  );
  const hidden = await repository.blockedByOrBlocking("uid-alice");

  const result = await search(repository, "", { hidden, viewerUid: "uid-alice" });

  assert.deepEqual(usernames(result), ["dave"]);
});

test("searchUsers paginates and reports total", async () => {
  const repository = await repositoryWith(user("sam3", "Sam"), user("sam1", "Sam"), user("sam2", "Sam"));

  const first = await search(repository, "sam", { limit: 2 });
  const second = await search(repository, "sam", { skip: 2, limit: 2 });

  assert.deepEqual(usernames(first), ["sam1", "sam2"]);
  assert.equal(first.total, 3);
  assert.deepEqual(usernames(second), ["sam3"]);
  assert.equal(second.total, 3);
});

const viewer = { uid: "uid-alice", emailVerified: true };

// Search only reads users, so the service gets nothing else to work with.
const searchService = (repository: UsersRepository) =>
  usersService(repository, {} as never, {} as never, {} as never);

const serviceWith = async (...docs: Doc[]) => searchService(await repositoryWith(...docs));

test("searchUsers returns empty and does not query for short input", async (t) => {
  const repository = await repositoryWith(user("alice", "Alice"), user("bob", "Bob"));
  const query = t.mock.method(repository, "searchByUsernameOrName");
  const service = searchService(repository);

  for (const q of ["a", " ", " a ", "", undefined, ["ab", "cd"]]) {
    assert.deepEqual(await service.searchUsers(viewer, { q }), { users: [], total: 0 });
  }
  assert.equal(query.mock.callCount(), 0);
});

test("searchUsers escapes regex metacharacters", async () => {
  const service = await serviceWith(user("dotted", "a.b"), user("plain", "axb"));

  const result = await service.searchUsers(viewer, { q: " a.b " });

  assert.deepEqual(
    result.users.map((found) => found.username),
    ["dotted"],
  );
  assert.deepEqual(await service.searchUsers(viewer, { q: ".*" }), { users: [], total: 0 });
  assert.deepEqual(await service.searchUsers(viewer, { q: "([" }), { users: [], total: 0 });
});

test("searchUsers excludes blocked-both-ways and self, in the public shape only", async () => {
  const createdAt = new Date();
  const service = await serviceWith(
    user("alice", "Sam", { blocking: ["uid-bob"] }),
    user("bob", "Sam"),
    user("carol", "Sam", { blocking: ["uid-alice"] }),
    user("dave", "Sam", { createdAt }),
  );

  assert.deepEqual(await service.searchUsers(viewer, { q: "sam" }), {
    users: [{ username: "dave", name: "Sam", photo: "", bio: "", createdAt }],
    total: 1,
  });
});

test("searchUsers caps and reports total", async () => {
  const docs = Array.from({ length: 25 }, (_, i) => user(`sam${String(i).padStart(2, "0")}`, "Sam"));
  const service = await serviceWith(...docs);
  const find = (query: object) => service.searchUsers(viewer, { q: "sam", ...query });

  const first = await find({});
  assert.equal(first.users.length, 10);
  assert.equal(first.total, 25);
  assert.equal((await find({ limit: "100" })).users.length, 20);
  assert.equal((await find({ page: "3" })).users[0].username, "sam20");
});

describe("GET /users?q=", () => {
  const tokens: Tokens = {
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
      verifyToken: verifyWith(tokens),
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

  test("returns matching users in the public shape only", async () => {
    await takeName("alice");
    await takeName("bob");

    const { status, body } = await call("GET", "/users?q=bob", { as: "alice" });

    assert.equal(status, 200);
    assert.equal(body.total, 1);
    assert.equal(body.users[0].username, "bob");
    assert.deepEqual(Object.keys(body.users[0]).sort(), ["bio", "createdAt", "name", "photo", "username"]);
  });

  test("requires auth", async () => {
    assert.equal((await call("GET", "/users?q=bob")).status, 401);
  });

  test("excludes the caller and blocked users", async () => {
    await takeName("alice");
    await takeName("bob");
    // A third match, so that an empty result cannot pass this test.
    await db.users.insertOne(user("dave", "Sam"));
    for (const account of db.users.docs) account.name = "Sam";
    assert.equal((await call("PUT", "/users/bob/block", { as: "alice" })).status, 200);

    const { body } = await call("GET", "/users?q=sam", { as: "alice" });

    assert.deepEqual(
      body.users.map((found: Doc) => found.username),
      ["dave"],
    );
    assert.equal(body.total, 1);
  });

  test("omits username-less unverified accounts", async () => {
    await takeName("alice");
    assert.equal((await call("GET", "/me", { as: "carol" })).status, 200);
    assert.ok(db.users.docs.some((account) => account.uid === "uid-carol"));

    const { status, body } = await call("GET", "/users?q=carol", { as: "alice" });

    assert.equal(status, 200);
    assert.deepEqual(body, { users: [], total: 0 });
  });

  test("is rate limited", async () => {
    for (let i = 0; i < 60; i++) await call("GET", "/users?q=bob", { as: "alice" });

    assert.equal((await call("GET", "/users?q=bob", { as: "alice" })).status, 429);
  });
});
