import type { ObjectId } from "mongodb";
import type { Collections } from "../../db/collections";
import type { CommentDoc } from "../../db/types";

export function commentsRepository(comments: Collections["comments"]) {
  return {
    list: (postId?: string) => comments.find(postId === undefined ? {} : { postId }).toArray(),
    findById: (_id: ObjectId) => comments.findOne({ _id }),
    insert: (comment: CommentDoc) => comments.insertOne(comment),
    remove: (_id: ObjectId) => comments.deleteOne({ _id }),
    removeForPost: (postId: string) => comments.deleteMany({ postId }),
  };
}

export type CommentsRepository = ReturnType<typeof commentsRepository>;
