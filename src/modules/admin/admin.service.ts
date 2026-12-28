import type { CommentDoc, PostDoc, ReportDoc } from "../../db/types";
import { HttpError, toId } from "../../lib/http";
import type { CommentsRepository } from "../comments/comments.repository";
import type { CommentsService } from "../comments/comments.service";
import type { PostsService } from "../posts/posts.service";
import { postText } from "../posts/posts.text";
import type { Authors } from "../users/authors";
import type { ReportsRepository } from "../reports/reports.repository";

type TargetType = ReportDoc["targetType"];

// Previews read the reported target directly, never through a viewer's hidden-set, so
// moderation always sees the real content even once block filtering lands.
export function adminService(
  reports: ReportsRepository,
  posts: PostsService,
  comments: CommentsService,
  commentDocs: CommentsRepository,
  authors: Authors,
) {
  // Name, username and photo come from the author's profile, falling back to the fields
  // stored on the document itself. A uid or email is never part of a preview.
  const authorOf = async (doc: PostDoc | CommentDoc, storedPhoto: string) => {
    const [shown] = await authors([doc], "photo");
    return {
      name: shown.name,
      username: ("authorUsername" in shown && shown.authorUsername) || null,
      photo: ("photo" in shown && shown.photo) || storedPhoto,
    };
  };

  const postPreview = async (id: string) => {
    const post = await posts.find(id).catch(() => null);
    if (!post) return null;
    return { text: postText(post), image: post.image, author: await authorOf(post, post.userPhotoURL) };
  };

  const commentPreview = async (id: string) => {
    const comment = await commentDocs.findById(toId(id)).catch(() => null);
    if (!comment) return null;
    return { comment: comment.comment, author: await authorOf(comment, comment.photo) };
  };

  // The group stores the reported user's uid; the preview turns it into a safe profile.
  const userPreview = async (uid: string) => {
    const [shown] = await authors([{ authorUid: uid }], "photo");
    if (!("name" in shown)) return null;
    return {
      username: ("authorUsername" in shown && shown.authorUsername) || null,
      name: shown.name,
      photo: ("photo" in shown && shown.photo) || "",
    };
  };

  const previewFor = (type: TargetType, id: string) =>
    type === "post" ? postPreview(id) : type === "comment" ? commentPreview(id) : userPreview(id);

  return {
    async openReports() {
      const groups = await reports.openGroupedByTarget();
      const targets = await Promise.all(
        groups.map(async (group) => {
          const preview = await previewFor(group.targetType, group.targetId);
          // A user target is addressed by username; its raw uid never leaves the server.
          const targetId =
            group.targetType === "user"
              ? (preview && "username" in preview && preview.username) || null
              : group.targetId;
          return {
            targetType: group.targetType,
            targetId,
            count: group.count,
            reasons: group.reasons,
            preview,
            reportIds: group.reportIds,
          };
        }),
      );
      return { targets };
    },

    async dismiss(id: unknown, adminUid: string) {
      await reports.dismiss(toId(id), adminUid);
    },

    async deleteContent(targetType: string, targetId: string, adminUid: string) {
      if (targetType === "user") throw new HttpError(400, "Use dismiss for a reported profile");
      if (targetType === "post") await posts.removeAsAdmin(targetId);
      else if (targetType === "comment") await comments.removeAsAdmin(targetId);
      else throw new HttpError(400, "Unknown target type");
      await reports.markActioned(targetType as TargetType, targetId, adminUid);
    },
  };
}

export type AdminService = ReturnType<typeof adminService>;
