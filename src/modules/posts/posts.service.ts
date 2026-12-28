import type { Filter } from "mongodb";
import type { PostDoc } from "../../db/types";
import type { AuthUser } from "../../lib/auth";
import {
  destroyImage,
  postPhotoFolder,
  postPhotoUpload,
  publicId,
  type CloudinaryConfig,
} from "../../lib/cloudinary";
import { HttpError, toId, wholeNumber } from "../../lib/http";
import { owns, publicDoc } from "../../lib/publicDoc";
import type { CommentsRepository } from "../comments/comments.repository";
import type { Authors } from "../users/authors";
import type { WishlistRepository } from "../wishlist/wishlist.repository";
import type { PostsRepository } from "./posts.repository";
import type { PostInput, PostQuery } from "./posts.schema";
import { postText } from "./posts.text";

type Owner = AuthUser & { email: string };

// Only plain strings reach the query, and search text is escaped before it becomes a pattern.
const postFilter = ({ search }: PostQuery): Filter<PostDoc> => {
  if (typeof search !== "string" || !search.trim()) return {};
  const literal = search
    .trim()
    .slice(0, 200)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return { text: { $regex: literal, $options: "i" } };
};

// Blog-era fields stay in the database but are no longer sent, and neither is who liked.
export const shaped = <T extends PostDoc>(post: T) => {
  const { title, category, descriptionSummary, descriptionDetail, likes, ...rest } = post;
  return { ...rest, text: postText(post) };
};

export function postsService(
  posts: PostsRepository,
  comments: CommentsRepository,
  wishlist: WishlistRepository,
  authors: Authors,
  followedBy: (uid: string) => Promise<string[]>,
  hidden: (uid: string) => Promise<string[]>,
  cloudinary?: CloudinaryConfig,
) {
  const likeState = (likes: string[] = [], user?: AuthUser) => ({
    likeCount: likes.length,
    likedByMe: Boolean(user && likes.includes(user.uid)),
  });
  const show = async (found: PostDoc[], user?: AuthUser) => {
    const counts = await comments.countByPost(found.map((post) => String(post._id)));
    return (await authors(found, "userPhotoURL")).map((post) => ({
      ...publicDoc(shaped(post), user),
      ...likeState(post.likes, user),
      commentCount: counts.get(String(post._id)) ?? 0,
    }));
  };
  // Authors this viewer must not see: blocked by them, or blocking them.
  const hiddenFrom = async (user?: AuthUser): Promise<string[]> => (user ? hidden(user.uid) : []);
  // Narrows any author condition already on the filter, so both have to hold.
  const visible = async (filter: Filter<PostDoc>, user?: AuthUser): Promise<Filter<PostDoc>> => {
    const blocked = await hiddenFrom(user);
    if (!blocked.length) return filter;
    return { ...filter, authorUid: { ...(filter.authorUid as object), $nin: blocked } };
  };

  const paged = async (filter: Filter<PostDoc>, page: number, limit: number, user?: AuthUser) => {
    const { found, total } = await posts.page(await visible(filter, user), page, limit);
    return { posts: await show(found, user), total };
  };

  const find = async (id: unknown) => {
    const post = await posts.findById(toId(id));
    if (!post) throw new HttpError(404, "Post not found");
    return post;
  };

  const own = async (id: unknown, user: Owner) => {
    const post = await find(id);
    if (!owns(post, user)) throw new HttpError(403, "This is not your post");
    return post;
  };

  const storage = () => {
    if (!cloudinary) throw new HttpError(501, "Photo upload is not set up");
    return cloudinary;
  };

  const isOwnPhoto = (url: string, uid: string) =>
    Boolean(publicId(storage(), url)?.startsWith(postPhotoFolder(uid)));

  const checkPhoto = (url: string, user: Owner) => {
    if (url && !isOwnPhoto(url, user.uid)) throw new HttpError(400, "Upload the photo first");
  };

  // Frees storage once no post shows the photo. A failure never undoes the user's change.
  const discard = async (url: string, uid: string) => {
    if (!cloudinary || !url || !isOwnPhoto(url, uid) || (await posts.countWithImage(url))) return;
    await destroyImage(cloudinary, publicId(cloudinary, url)!).catch((error) => console.error(error));
  };

  // Delete the post and everything hanging off it. The photo is freed against
  // `photoUid`'s folder, so an admin acting on a report still frees the author's image.
  const cascade = async (post: PostDoc, photoUid: string) => {
    const result = await posts.remove(post._id!);
    await comments.removeForPost(String(post._id));
    await wishlist.removeForPost(String(post._id));
    await discard(post.image, photoUid);
    return result;
  };

  return {
    find,
    async listAll(user?: AuthUser) {
      return show(await posts.all(await visible({}, user)), user);
    },
    async listPage(query: PostQuery, page: number, limit: number, user?: AuthUser) {
      const filter = postFilter(query);
      if (query.feed === "following") {
        if (!user) throw new HttpError(401, "Log in to see who you follow");
        filter.authorUid = { $in: await followedBy(user.uid) };
      }
      return paged(filter, page, limit, user);
    },
    async get(id: unknown, user?: AuthUser) {
      const post = await find(id);
      // The same answer as a missing post, so a block is not announced.
      if ((await hiddenFrom(user)).includes(post.authorUid ?? "")) throw new HttpError(404, "Post not found");
      return (await show([post], user))[0];
    },
    listByAuthor(authorUid: string, query: { page?: unknown; limit?: unknown }, user?: AuthUser) {
      const page = wholeNumber(query.page, 1, 10000);
      // An operator, not a bare value, so the hidden set can be added beside it.
      return paged({ authorUid: { $in: [authorUid] } }, page, wholeNumber(query.limit, 9, 50), user);
    },
    create(input: PostInput, user: Owner) {
      checkPhoto(input.image, user);
      return posts.insert({
        ...input,
        name: user.name || user.email.split("@")[0],
        userPhotoURL: user.picture || "",
        userEmail: user.email,
        authorUid: user.uid,
        timestamp: new Date(),
      });
    },
    async update(id: unknown, input: () => PostInput, user: Owner) {
      const post = await own(id, user);
      const changes = input();
      const before = post.image;
      // The photo a post already has stays allowed, wherever it is hosted.
      if (changes.image !== before) checkPhoto(changes.image, user);
      const result = await posts.update(post._id, { ...changes, updatedAt: new Date() });
      await wishlist.updateForPost(String(post._id), changes);
      if (changes.image !== before) await discard(before, user.uid);
      return result;
    },
    async remove(id: unknown, user: Owner) {
      return cascade(await own(id, user), user.uid);
    },
    // Ownership is not checked: the owner uses this to act on a report. The photo is
    // freed against the post author's own folder, never the acting admin's.
    async removeAsAdmin(id: unknown) {
      const post = await find(id);
      return cascade(post, post.authorUid ?? "");
    },
    // For account deletion. Older posts carry only an email, so either one marks a post as theirs.
    // One at a time, so a photo two posts share is freed after the last of them.
    async removeAllByAuthor({ uid, email }: { uid: string; email: string }) {
      const found = await posts.all({ $or: [{ authorUid: uid }, { userEmail: email }] });
      for (const post of found) await cascade(post, uid);
      return { postIds: found.map((post) => String(post._id)) };
    },
    async setLike(id: unknown, liked: boolean, user: Owner) {
      const { _id, authorUid } = await find(id);
      // The same answer as a missing post. Unliking always works.
      if (liked && (await hiddenFrom(user)).includes(authorUid ?? "")) {
        throw new HttpError(404, "Post not found");
      }
      await (liked ? posts.like(_id, user.uid) : posts.unlike(_id, user.uid));
      return likeState((await find(id)).likes, user);
    },
    photoSignature(user: Owner) {
      return postPhotoUpload(storage(), user.uid);
    },
  };
}

export type PostsService = ReturnType<typeof postsService>;
