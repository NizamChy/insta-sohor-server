import type { Collection, Document, MongoClient } from "mongodb";
import type { CommentDoc, LimitDoc, PostDoc, ReportDoc, UserDoc, WishlistDoc } from "./types";

export interface Collections {
  posts: Collection<PostDoc>;
  comments: Collection<CommentDoc>;
  wishlist: Collection<WishlistDoc>;
  limits: Collection<LimitDoc>;
  users: Collection<UserDoc>;
  reports: Collection<ReportDoc>;
}

type Env = Record<string, string | undefined>;

// Where the data lives, decided by environment variables.
export function connectionUri(env: Env): string {
  return (
    env.MONGODB_URI ||
    `mongodb+srv://${encodeURIComponent(env.DB_USER!)}:${encodeURIComponent(env.DB_PASS!)}@cluster0.9s9fb7y.mongodb.net/?retryWrites=true&w=majority`
  );
}

// DB_NAME set: one database for the whole app. Unset: the original three.
export function collections(client: MongoClient, env: Env): Collections {
  const name = env.DB_NAME;
  const at = <T extends Document>(db: string, collection: string) => client.db(db).collection<T>(collection);
  return {
    posts: name ? at(name, "posts") : at("blogPostsDB", "allposts"),
    comments: name ? at(name, "comments") : at("commentDB", "comment"),
    wishlist: name ? at(name, "wishlist") : at("wishlistDB", "wishlist"),
    limits: name ? at(name, "ratelimits") : at("blogPostsDB", "ratelimits"),
    users: name ? at(name, "users") : at("blogPostsDB", "users"),
    reports: name ? at(name, "reports") : at("blogPostsDB", "reports"),
  };
}
