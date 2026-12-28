import type { Filter, ObjectId } from "mongodb";
import type { Collections } from "../../db/collections";
import type { PostDoc } from "../../db/types";

export function postsRepository(posts: Collections["posts"]) {
  return {
    all: (filter: Filter<PostDoc> = {}) => posts.find(filter).toArray(),
    findById: (_id: ObjectId) => posts.findOne({ _id }),
    async page(filter: Filter<PostDoc>, page: number, limit: number) {
      const [found, total] = await Promise.all([
        posts
          .find(filter)
          .sort({ timestamp: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .toArray(),
        posts.countDocuments(filter),
      ]);
      return { found, total };
    },
    countWithImage: (image: string) => posts.countDocuments({ image }),
    insert: (post: PostDoc) => posts.insertOne(post),
    update: (_id: ObjectId, fields: Partial<PostDoc>) => posts.updateOne({ _id }, { $set: fields }),
    like: (_id: ObjectId, uid: string) => posts.updateOne({ _id }, { $addToSet: { likes: uid } }),
    unlike: (_id: ObjectId, uid: string) => posts.updateOne({ _id }, { $pull: { likes: uid } }),
    async pullLikeFromAll(uid: string) {
      await posts.updateMany({}, { $pull: { likes: uid } });
    },
    remove: (_id: ObjectId) => posts.deleteOne({ _id }),
  };
}

export type PostsRepository = ReturnType<typeof postsRepository>;
