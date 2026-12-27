import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { parse } from "../../lib/http";
import { requiredText } from "../../lib/validation";
import { currentUser, type Guards } from "../../middleware/auth";
import { MINUTE, type Limit } from "../../middleware/rateLimit";
import type { CommentsService } from "./comments.service";

const commentSchema = z.object({ comment: requiredText("comment", 2000), postId: z.unknown() });

export function commentsRoutes(
  service: CommentsService,
  { auth, optionalAuth, verified }: Guards,
  limit: Limit,
) {
  const router = Router();
  const write = [auth, verified, limit("comment", 20, 10 * MINUTE)];

  router.get("/", optionalAuth, async (req, res) => {
    res.send(await service.list(req.query.postId, req.user));
  });

  router.post("/", write, async (req: Request, res: Response) => {
    const { postId, comment } = parse(commentSchema, req.body);
    res.send(await service.create(postId, comment, currentUser(req)));
  });

  router.delete("/:id", write, async (req: Request, res: Response) => {
    res.send(await service.remove(req.params.id, currentUser(req)));
  });

  return router;
}
