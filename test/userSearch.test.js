const { test } = require("node:test");
const assert = require("node:assert/strict");
const { usersRepository } = require("../src/modules/users/users.repository");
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
