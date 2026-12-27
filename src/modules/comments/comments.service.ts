import type { AuthUser } from "../../lib/auth";
import { HttpError, toId } from "../../lib/http";
import { publicDoc } from "../../lib/publicDoc";
import type { PostsService } from "../posts/posts.service";
import type { CommentsRepository } from "./comments.repository";

type Owner = AuthUser & { email: string };

export function commentsService(comments: CommentsRepository, posts: PostsService) {
  return {
    async list(postId: unknown, user?: AuthUser) {
      const found = await comments.list(typeof postId === "string" ? postId : undefined);
      return found.map((comment) => publicDoc(comment, user));
    },
    async create(postId: unknown, text: string, user: Owner) {
      const post = await posts.find(postId);
      if (post.userEmail === user.email) {
        throw new HttpError(403, "Author can't comment on their own blog");
      }
      const doc = {
        name: user.name || user.email,
        commenterEmail: user.email,
        photo: user.picture || "",
        comment: text,
        postId: String(post._id),
        postTitle: post.title,
        postImage: post.image,
        timestamp: new Date(),
      };
      const result = await comments.insert(doc);
      return { ...result, comment: publicDoc({ ...doc, _id: result.insertedId }, user) };
    },
    async remove(id: unknown, user: Owner) {
      const _id = toId(id);
      const comment = await comments.findById(_id);
      if (!comment) throw new HttpError(404, "Comment not found");
      if (comment.commenterEmail !== user.email) throw new HttpError(403, "This is not your comment");
      return comments.remove(_id);
    },
  };
}

export type CommentsService = ReturnType<typeof commentsService>;
