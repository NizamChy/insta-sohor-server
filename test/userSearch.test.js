const { test } = require("node:test");
const assert = require("node:assert/strict");
const { usersRepository } = require("../src/modules/users/users.repository");
const { usersService } = require("../src/modules/users/users.service");
const { fakeCollection } = require("./fakeCollection");

const user = (username, name, extra = {}) => ({
  uid: `uid-${username ?? name}`,
  email: `${username ?? name}@example.test`,
  ...(username && { username }),
  name,
  photo: "",
  bio: "",
  createdAt: new Date(),
  ...extra,
});

const repositoryWith = async (...docs) => {
  const collection = fakeCollection();
  for (const doc of docs) await collection.insertOne(doc);
  return usersRepository(collection);
};

const search = (repository, pattern, opts = {}) =>
  repository.searchByUsernameOrName({
    pattern,
    hidden: [],
    viewerUid: "uid-viewer",
    skip: 0,
    limit: 10,
    ...opts,
  });

const usernames = ({ found }) => found.map((doc) => doc.username);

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

const viewer = { uid: "uid-alice" };

const serviceWith = async (...docs) => usersService(await repositoryWith(...docs), {});

test("searchUsers returns empty and does not query for short input", async (t) => {
  const repository = await repositoryWith(user("alice", "Alice"), user("bob", "Bob"));
  const query = t.mock.method(repository, "searchByUsernameOrName");
  const service = usersService(repository, {});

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
  const find = (query) => service.searchUsers(viewer, { q: "sam", ...query });

  const first = await find({});
  assert.equal(first.users.length, 10);
  assert.equal(first.total, 25);
  assert.equal((await find({ limit: "100" })).users.length, 20);
  assert.equal((await find({ page: "3" })).users[0].username, "sam20");
});
