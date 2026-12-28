import type { Collections } from "../../db/collections";
import type { UserDoc } from "../../db/types";
import { UNCLAIMED } from "./users.unclaimed";

export function usersRepository(users: Collections["users"]) {
  let indexes: Promise<unknown> | undefined;
  const ready = async () => {
    indexes ??= Promise.all([
      users.createIndex({ uid: 1 }, { unique: true }),
      users.createIndex(
        { username: 1 },
        { unique: true, partialFilterExpression: { username: { $type: "string" } } },
      ),
      users.createIndex({ blocking: 1 }),
    ]).catch((error) => {
      indexes = undefined;
      throw error;
    });
    await indexes;
  };

  return {
    findByUid: (uid: string) => users.findOne({ uid }),
    findByUids: (uids: string[]) => users.find({ uid: { $in: uids } }).toArray(),
    findByEmail: (email: string) => users.findOne({ email }),
    findByUsername: (username: string) => users.findOne({ username }),
    async create(user: UserDoc) {
      await ready();
      await users.updateOne({ uid: user.uid }, { $setOnInsert: user }, { upsert: true });
    },
    async update(uid: string, fields: Partial<UserDoc>) {
      await ready();
      await users.updateOne({ uid }, { $set: fields });
    },
    follow: (uid: string, other: string) => users.updateOne({ uid }, { $addToSet: { following: other } }),
    unfollow: (uid: string, other: string) => users.updateOne({ uid }, { $pull: { following: other } }),
    block: (uid: string, other: string) => users.updateOne({ uid }, { $addToSet: { blocking: other } }),
    unblock: (uid: string, other: string) => users.updateOne({ uid }, { $pull: { blocking: other } }),
    // Blocking hides both ways: whom this account blocks, and who blocks it.
    async blockedByOrBlocking(uid: string) {
      const own = (await users.findOne({ uid }))?.blocking ?? [];
      const blockers = await users.find({ blocking: uid }).toArray();
      return [...new Set([...own, ...blockers.map((user) => user.uid)])];
    },
    // `pattern` must already be escaped. Accounts without a username are never listed.
    async searchByUsernameOrName(opts: {
      pattern: string;
      hidden: string[];
      viewerUid: string;
      skip: number;
      limit: number;
    }) {
      const match = { $regex: opts.pattern, $options: "i" };
      const filter = {
        username: { $type: "string" as const },
        $or: [{ username: match }, { name: match }],
        uid: { $nin: [...opts.hidden, opts.viewerUid] },
      };
      const [found, total] = await Promise.all([
        users.find(filter).sort({ username: 1 }).skip(opts.skip).limit(opts.limit).toArray(),
        users.countDocuments(filter),
      ]);
      return { found, total };
    },
    findUnclaimed: (email: string) => users.findOne({ email, uid: { $regex: `^${UNCLAIMED}` } }),
    remove: (uid: string) => users.deleteOne({ uid }),
    async pullUserRefs(uid: string) {
      await users.updateMany({}, { $pull: { following: uid, blocking: uid } });
    },
    async moveFollowers(from: string, to: string) {
      await users.updateMany({ following: from }, { $addToSet: { following: to } });
      await users.updateMany({ following: from }, { $pull: { following: from } });
      // Blocks on the old uid must keep holding under the new one.
      await users.updateMany({ blocking: from }, { $addToSet: { blocking: to } });
      await users.updateMany({ blocking: from }, { $pull: { blocking: from } });
    },
    countFollowers: (uid: string) => users.countDocuments({ following: uid }),
    moveToUid: (email: string, uid: string) => users.updateOne({ email }, { $set: { uid } }),
  };
}

export type UsersRepository = ReturnType<typeof usersRepository>;
