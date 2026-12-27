import type { ObjectId } from "mongodb";
import type { Collections } from "../../db/collections";
import type { CommentDoc } from "../../db/types";

export function commentsRepository(comments: Collections["comments"]) {
  return {
    list: (postId?: string) => comments.find(postId === undefined ? {} : { postId }).toArray(),
    async countByPost(postIds: string[]) {
      const found = await comments
        .find({ postId: { $in: postIds } }, { projection: { postId: 1 } })
        .toArray();
      const counts = new Map<string, number>();
      for (const { postId } of found) counts.set(postId, (counts.get(postId) ?? 0) + 1);
      return counts;
    },
    findById: (_id: ObjectId) => comments.findOne({ _id }),
    insert: (comment: CommentDoc) => comments.insertOne(comment),
    remove: (_id: ObjectId) => comments.deleteOne({ _id }),
    removeForPost: (postId: string) => comments.deleteMany({ postId }),
  };
}

export type CommentsRepository = ReturnType<typeof commentsRepository>;
