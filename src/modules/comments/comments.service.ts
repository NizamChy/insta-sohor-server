import type { AuthUser } from "../../lib/auth";
import { HttpError, toId } from "../../lib/http";
import { owns, publicDoc } from "../../lib/publicDoc";
import { excerpt, postText } from "../posts/posts.text";
import type { PostsService } from "../posts/posts.service";
import type { Authors } from "../users/authors";
import type { CommentsRepository } from "./comments.repository";

type Owner = AuthUser & { email: string };

export function commentsService(
  comments: CommentsRepository,
  posts: PostsService,
  authors: Authors,
  hidden: (uid: string) => Promise<string[]>,
) {
  // Authors this viewer must not see: blocked by them, or blocking them.
  const hiddenFrom = async (user?: AuthUser): Promise<string[]> => (user ? hidden(user.uid) : []);

  return {
    async list(postId: unknown, user?: AuthUser) {
      const found = await comments.list(typeof postId === "string" ? postId : undefined);
      const blocked = await hiddenFrom(user);
      const visible = found.filter((comment) => !blocked.includes(comment.authorUid ?? ""));
      return (await authors(visible, "photo")).map((comment) => publicDoc(comment, user));
    },
    async create(postId: unknown, text: string, user: Owner) {
      const post = await posts.find(postId);
      // The same answer as a missing post, so a block is not announced.
      if ((await hiddenFrom(user)).includes(post.authorUid ?? "")) {
        throw new HttpError(404, "Post not found");
      }
      const doc = {
        name: user.name || user.email,
        commenterEmail: user.email,
        authorUid: user.uid,
        photo: user.picture || "",
        comment: text,
        postId: String(post._id),
        postTitle: excerpt(postText(post)),
        postImage: post.image,
        timestamp: new Date(),
      };
      const result = await comments.insert(doc);
      const [shown] = await authors([{ ...doc, _id: result.insertedId }], "photo");
      return { ...result, comment: publicDoc(shown, user) };
    },
    async remove(id: unknown, user: Owner) {
      const _id = toId(id);
      const comment = await comments.findById(_id);
      if (!comment) throw new HttpError(404, "Comment not found");
      // A post's author may remove any comment on it.
      if (!owns(comment, user) && !owns(await posts.find(comment.postId), user)) {
        throw new HttpError(403, "This is not your comment");
      }
      return comments.remove(_id);
    },
    // Ownership is not checked: the owner uses this to act on a report.
    async removeAsAdmin(id: unknown) {
      const _id = toId(id);
      const comment = await comments.findById(_id);
      if (!comment) throw new HttpError(404, "Comment not found");
      return comments.remove(_id);
    },
  };
}

export type CommentsService = ReturnType<typeof commentsService>;
