import { z } from "zod";

export const reportSchema = z.object({
  targetType: z.enum(["post", "comment", "user"]),
  // A post or comment id; for a user report, the username.
  targetId: z.string().trim().min(1, "targetId is required").max(100, "targetId is too long"),
  reason: z.enum(["spam", "harassment", "nudity", "other"]),
  note: z.string().trim().max(500, "note is too long").optional(),
});

export type ReportInput = z.output<typeof reportSchema>;
