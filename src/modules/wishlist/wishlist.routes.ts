import { Router, type Request, type Response } from "express";
import { currentUser, type Guards } from "../../middleware/auth";
import { MINUTE, type Limit } from "../../middleware/rateLimit";
import type { WishlistService } from "./wishlist.service";

export function wishlistRoutes(service: WishlistService, { auth }: Guards, limit: Limit) {
  const router = Router();
  const write = [auth, limit("wishlist", 60, 10 * MINUTE)];

  router.get("/", auth, async (req, res) => {
    res.send(await service.list(currentUser(req)));
  });

  router.post("/", write, async (req: Request, res: Response) => {
    res.send(await service.add(req.body?.postId, currentUser(req)));
  });

  router.delete("/:id", write, async (req: Request, res: Response) => {
    res.send(await service.remove(req.params.id, currentUser(req)));
  });

  return router;
}
