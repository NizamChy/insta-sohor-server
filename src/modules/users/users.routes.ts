import { Router, type Request, type Response } from "express";
import { HttpError, parse } from "../../lib/http";
import { currentUser, type Guards } from "../../middleware/auth";
import { MINUTE, type Limit } from "../../middleware/rateLimit";
import type { PostsService } from "../posts/posts.service";
import { basicsSchema, present, profileSchema } from "./users.schema";
import type { UsersService } from "./users.service";

export function meRoutes(service: UsersService, { auth, verified }: Guards, limit: Limit) {
  const router = Router();
  const write = [auth, verified, limit("profile", 20, 10 * MINUTE)];

  router.get("/", auth, async (req, res) => {
    res.send(await service.me(currentUser(req)));
  });

  router.patch("/", write, async (req: Request, res: Response) => {
    res.send(await service.update(parse(profileSchema, present(req.body)), currentUser(req)));
  });

  router.delete("/", write, async (req: Request, res: Response) => {
    const user = currentUser(req);
    // Deletion matches documents by email, and an empty one would match other people's.
    if (!user.email) throw new HttpError(401, "Your account has no email");
    await service.deleteAccount(user);
    res.send({ ok: true });
  });

  // Open to unverified accounts, so a name and photo can be chosen while signing up.
  const signup = [auth, limit("signup", 10, 10 * MINUTE)];

  router.put("/basics", signup, async (req: Request, res: Response) => {
    res.send(await service.update(parse(basicsSchema, present(req.body)), currentUser(req)));
  });

  router.post("/avatar/signature", signup, async (req: Request, res: Response) => {
    res.send(service.avatarSignature(currentUser(req)));
  });

  return router;
}

export function usersRoutes(
  service: UsersService,
  posts: PostsService,
  { auth, optionalAuth, verified }: Guards,
  limit: Limit,
) {
  const router = Router();
  const follow = [auth, verified, limit("follow", 60, 10 * MINUTE)];

  const search = [auth, limit("userSearch", 60, MINUTE)];

  router.get("/", search, async (req: Request, res: Response) => {
    res.send(await service.searchUsers(currentUser(req), req.query));
  });

  router.put("/:username/follow", follow, async (req: Request, res: Response) => {
    res.send(await service.setFollow(String(req.params.username), true, currentUser(req)));
  });

  router.delete("/:username/follow", follow, async (req: Request, res: Response) => {
    res.send(await service.setFollow(String(req.params.username), false, currentUser(req)));
  });

  const block = [auth, verified, limit("block", 30, 10 * MINUTE)];

  router.put("/:username/block", block, async (req: Request, res: Response) => {
    res.send(await service.setBlock(String(req.params.username), true, currentUser(req)));
  });

  router.delete("/:username/block", block, async (req: Request, res: Response) => {
    res.send(await service.setBlock(String(req.params.username), false, currentUser(req)));
  });

  router.get("/:username", optionalAuth, async (req, res) => {
    res.send(await service.publicProfile(String(req.params.username), req.user));
  });

  router.get("/:username/posts", optionalAuth, async (req, res) => {
    const author = await service.byUsername(String(req.params.username));
    res.send(await posts.listByAuthor(author.uid, req.query, req.user));
  });

  return router;
}
