import cors from "cors";
import express from "express";
import { ALLOWED_ORIGINS } from "./config/env";
import type { Collections } from "./db/collections";
import type { VerifyToken } from "./lib/auth";
import { authMiddleware } from "./middleware/auth";
import { errorHandler, notFound } from "./middleware/errors";
import { rateLimiter } from "./middleware/rateLimit";
import { commentsRepository } from "./modules/comments/comments.repository";
import { commentsRoutes } from "./modules/comments/comments.routes";
import { commentsService } from "./modules/comments/comments.service";
import { healthRoutes } from "./modules/health/health.routes";
import { postsRepository } from "./modules/posts/posts.repository";
import { postsRoutes } from "./modules/posts/posts.routes";
import { postsService } from "./modules/posts/posts.service";
import { wishlistRepository } from "./modules/wishlist/wishlist.repository";
import { wishlistRoutes } from "./modules/wishlist/wishlist.routes";
import { wishlistService } from "./modules/wishlist/wishlist.service";

export interface Dependencies extends Collections {
  ping: () => Promise<unknown>;
  verifyToken: VerifyToken;
}

export function createApp(deps: Dependencies) {
  const guards = authMiddleware(deps.verifyToken);
  const limit = rateLimiter(deps.limits);

  const comments = commentsRepository(deps.comments);
  const wishlist = wishlistRepository(deps.wishlist);
  const posts = postsService(postsRepository(deps.posts), comments, wishlist);

  const app = express();
  app.use(cors({ origin: ALLOWED_ORIGINS }));
  app.use(express.json({ limit: "100kb" }));

  app.use(healthRoutes(deps.ping));
  app.use("/allposts", postsRoutes(posts, guards, limit));
  app.use("/comment", commentsRoutes(commentsService(comments, posts), guards, limit));
  app.use("/wishlist", wishlistRoutes(wishlistService(wishlist, posts), guards, limit));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
