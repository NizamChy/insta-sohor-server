import type { ObjectId } from "mongodb";
import type { Collections } from "../../db/collections";
import type { PostDoc } from "../../db/types";

export function wishlistRepository(wishlist: Collections["wishlist"]) {
  return {
    listFor: (ownerEmail: string) => wishlist.find({ ownerEmail }).toArray(),
    save: (ownerEmail: string, ownerUid: string, postId: string, post: Omit<PostDoc, "_id">) =>
      wishlist.updateOne(
        { ownerEmail, postId },
        { $setOnInsert: { ...post, ownerUid, addedAt: new Date() } },
        { upsert: true },
      ),
    remove: (_id: ObjectId, ownerEmail: string) => wishlist.deleteOne({ _id, ownerEmail }),
    updateForPost: (postId: string, fields: Partial<PostDoc>) =>
      wishlist.updateMany({ postId }, { $set: fields }),
    removeForPost: (postId: string) => wishlist.deleteMany({ postId }),
  };
}

export type WishlistRepository = ReturnType<typeof wishlistRepository>;
