import { Router, type Request, type Response } from "express";
import { parse, wholeNumber } from "../../lib/http";
import { currentUser, type Guards } from "../../middleware/auth";
import { MINUTE, type Limit } from "../../middleware/rateLimit";
import { postSchema } from "./posts.schema";
import type { PostsService } from "./posts.service";

export function postsRoutes(service: PostsService, { auth, optionalAuth, verified }: Guards, limit: Limit) {
  const router = Router();
  const write = [auth, verified, limit("post", 20, 60 * MINUTE)];

  const like = [auth, verified, limit("like", 120, 10 * MINUTE)];

  router.get("/", optionalAuth, async (req, res) => {
    if (req.query.page === undefined) {
      res.send(await service.listAll(req.user));
      return;
    }
    const page = wholeNumber(req.query.page, 1, 10000);
    const size = wholeNumber(req.query.limit, 9, 50);
    res.send(await service.listPage(req.query, page, size, req.user));
  });

  router.get("/:id", optionalAuth, async (req, res) => {
    res.send(await service.get(req.params.id, req.user));
  });

  router.post(
    "/photo/signature",
    [auth, verified, limit("photo", 30, 60 * MINUTE)],
    async (req: Request, res: Response) => {
      res.send(service.photoSignature(currentUser(req)));
    },
  );

  router.post("/", write, async (req: Request, res: Response) => {
    res.send(await service.create(parse(postSchema, req.body), currentUser(req)));
  });

  router.put("/:id", write, async (req: Request, res: Response) => {
    // The body is checked only once the post is known to be the caller's.
    res.send(await service.update(req.params.id, () => parse(postSchema, req.body), currentUser(req)));
  });

  router.delete("/:id", write, async (req: Request, res: Response) => {
    res.send(await service.remove(req.params.id, currentUser(req)));
  });

  router.put("/:id/like", like, async (req: Request, res: Response) => {
    res.send(await service.setLike(req.params.id, true, currentUser(req)));
  });

  router.delete("/:id/like", like, async (req: Request, res: Response) => {
    res.send(await service.setLike(req.params.id, false, currentUser(req)));
  });

  return router;
}
