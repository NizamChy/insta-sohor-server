import type { ObjectId } from "mongodb";

export interface PostDoc {
  _id?: ObjectId;
  title: string;
  image: string;
  category: string;
  descriptionSummary: string;
  descriptionDetail: string;
  name: string;
  userPhotoURL: string;
  userEmail: string;
  // Old posts keep their time as an ISO string, new ones as a date.
  timestamp: Date | string;
  updatedAt?: Date;
}

export interface CommentDoc {
  _id?: ObjectId;
  name: string;
  commenterEmail: string;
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
  postId: string;
  addedAt: Date;
}

export interface LimitDoc {
  _id: string;
  count: number;
  expiresAt: Date;
}
