import type { Filter } from "mongodb";
import type { PostDoc } from "../../db/types";
import type { AuthUser } from "../../lib/auth";
import { HttpError, toId } from "../../lib/http";
import { publicDoc } from "../../lib/publicDoc";
import type { CommentsRepository } from "../comments/comments.repository";
import type { WishlistRepository } from "../wishlist/wishlist.repository";
import type { PostsRepository } from "./posts.repository";
import type { PostInput, PostQuery } from "./posts.schema";

type Owner = AuthUser & { email: string };

// Only plain strings reach the query, and search text is escaped before it becomes a pattern.
const postFilter = ({ category, search }: PostQuery): Filter<PostDoc> => {
  const filter: Filter<PostDoc> = {};
  if (typeof category === "string" && category && category !== "All") filter.category = category;
  if (typeof search === "string" && search.trim()) {
    const literal = search
      .trim()
      .slice(0, 200)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.title = { $regex: literal, $options: "i" };
  }
  return filter;
};

export function postsService(
  posts: PostsRepository,
  comments: CommentsRepository,
  wishlist: WishlistRepository,
) {
  const find = async (id: unknown) => {
    const post = await posts.findById(toId(id));
    if (!post) throw new HttpError(404, "Post not found");
    return post;
  };

  const own = async (id: unknown, user: Owner) => {
    const post = await find(id);
    if (post.userEmail !== user.email) throw new HttpError(403, "This is not your post");
    return post;
  };

  return {
    find,
    async listAll(user?: AuthUser) {
      return (await posts.all()).map((post) => publicDoc(post, user));
    },
    async listPage(query: PostQuery, page: number, limit: number, user?: AuthUser) {
      const { found, total } = await posts.page(postFilter(query), page, limit);
      return { posts: found.map((post) => publicDoc(post, user)), total };
    },
    async get(id: unknown, user?: AuthUser) {
      return publicDoc(await find(id), user);
    },
    create(input: PostInput, user: Owner) {
      return posts.insert({
        ...input,
        name: user.name || user.email,
        userPhotoURL: user.picture || "",
        userEmail: user.email,
        timestamp: new Date(),
      });
    },
    async update(id: unknown, input: () => PostInput, user: Owner) {
      const post = await own(id, user);
      return posts.update(post._id, { ...input(), updatedAt: new Date() });
    },
    async remove(id: unknown, user: Owner) {
      const post = await own(id, user);
      const result = await posts.remove(post._id);
      await comments.removeForPost(String(post._id));
      await wishlist.removeForPost(String(post._id));
      return result;
    },
  };
}

export type PostsService = ReturnType<typeof postsService>;
