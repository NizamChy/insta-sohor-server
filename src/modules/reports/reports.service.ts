import type { ReportDoc } from "../../db/types";
import type { AuthUser } from "../../lib/auth";
import { HttpError, toId } from "../../lib/http";
import { owns } from "../../lib/publicDoc";
import type { CommentsRepository } from "../comments/comments.repository";
import type { PostsService } from "../posts/posts.service";
import type { UsersService } from "../users/users.service";
import type { ReportsRepository } from "./reports.repository";
import type { ReportInput } from "./reports.schema";

type Owner = AuthUser & { email: string };

export function reportsService(
  reports: ReportsRepository,
  posts: PostsService,
  comments: CommentsRepository,
  users: UsersService,
) {
  // The id to store for the reported thing, and whether it is the reporter's own.
  const target = async (type: ReportDoc["targetType"], id: string, user: Owner) => {
    if (type === "user") {
      const { uid } = await users.byUsername(id);
      return { targetId: uid, own: uid === user.uid };
    }
    const found = type === "post" ? await posts.find(id) : await comments.findById(toId(id));
    if (!found) throw new HttpError(404, "Comment not found");
    return { targetId: String(found._id), own: owns(found, user) };
  };

  return {
    async report({ targetType, targetId: given, reason, note }: ReportInput, user: Owner) {
      const { targetId, own } = await target(targetType, given, user);
      if (own) throw new HttpError(400, "You can't report yourself");
      const open = await reports.findOpen(user.uid, targetType, targetId);
      if (open) return open;
      return reports.create({
        reporterUid: user.uid,
        targetType,
        targetId,
        reason,
        ...(note ? { note } : {}),
        status: "open",
        createdAt: new Date(),
      });
    },
  };
}

export type ReportsService = ReturnType<typeof reportsService>;
