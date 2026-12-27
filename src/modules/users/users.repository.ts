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
    findUnclaimed: (email: string) => users.findOne({ email, uid: { $regex: `^${UNCLAIMED}` } }),
    remove: (uid: string) => users.deleteOne({ uid }),
    async moveFollowers(from: string, to: string) {
      await users.updateMany({ following: from }, { $addToSet: { following: to } });
      await users.updateMany({ following: from }, { $pull: { following: from } });
    },
    countFollowers: (uid: string) => users.countDocuments({ following: uid }),
    moveToUid: (email: string, uid: string) => users.updateOne({ email }, { $set: { uid } }),
  };
}

export type UsersRepository = ReturnType<typeof usersRepository>;
