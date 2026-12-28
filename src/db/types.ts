import type { ObjectId } from "mongodb";

export interface PostDoc {
  _id?: ObjectId;
  text?: string;
  image: string;
  // Only on posts written while the site was a blog.
  title?: string;
  category?: string;
  descriptionSummary?: string;
  descriptionDetail?: string;
  name: string;
  userPhotoURL: string;
  userEmail: string;
  authorUid?: string;
  // Old posts keep their time as an ISO string, new ones as a date.
  timestamp: Date | string;
  updatedAt?: Date;
  // The uids of the accounts that liked the post. Only the count leaves the server.
  likes?: string[];
}

export interface CommentDoc {
  _id?: ObjectId;
  name: string;
  commenterEmail: string;
  authorUid?: string;
  photo: string;
  comment: string;
  postId: string;
  postTitle: string;
  postImage: string;
  timestamp: Date | string;
}

// A saved copy of a post.
export interface WishlistDoc extends PostDoc {
  ownerEmail: string;
  ownerUid?: string;
  postId: string;
  addedAt: Date;
}

export interface LimitDoc {
  _id: string;
  count: number;
  expiresAt: Date;
}

export interface UserDoc {
  _id?: ObjectId;
  uid: string;
  email: string;
  username?: string;
  name: string;
  photo: string;
  bio: string;
  createdAt: Date;
  updatedAt?: Date;
  // Set once the documents written under this email have been given the uid.
  claimedAt?: Date;
  // The uids of the people this account follows.
  following?: string[];
  // The uids of the people this account blocks.
  blocking?: string[];
}

export interface ReportDoc {
  _id?: ObjectId;
  reporterUid: string;
  targetType: "post" | "comment" | "user";
  // The post or comment id, or the reported user's uid.
  targetId: string;
  reason: "spam" | "harassment" | "nudity" | "other";
  note?: string;
  status: "open" | "actioned" | "dismissed";
  createdAt: Date;
  resolvedAt?: Date;
  // The admin's uid.
  resolvedBy?: string;
}
