import cors from "cors";
import express from "express";
import { ALLOWED_ORIGINS } from "./config/env";
import type { Collections } from "./db/collections";
import type { VerifyToken } from "./lib/auth";
import { authMiddleware } from "./middleware/auth";
import { errorHandler, notFound } from "./middleware/errors";
import { rateLimiter } from "./middleware/rateLimit";
import type { CloudinaryConfig } from "./lib/cloudinary";
import { authorsService } from "./modules/users/authors";
import { usersRepository } from "./modules/users/users.repository";
import { meRoutes, usersRoutes } from "./modules/users/users.routes";
import { usersService } from "./modules/users/users.service";
import { adminRoutes } from "./modules/admin/admin.routes";
import { adminService } from "./modules/admin/admin.service";
import { commentsRepository } from "./modules/comments/comments.repository";
import { commentsRoutes } from "./modules/comments/comments.routes";
import { commentsService } from "./modules/comments/comments.service";
import { healthRoutes } from "./modules/health/health.routes";
import { postsRepository } from "./modules/posts/posts.repository";
import { postsRoutes } from "./modules/posts/posts.routes";
import { postsService } from "./modules/posts/posts.service";
import { reportsRepository } from "./modules/reports/reports.repository";
import { reportsRoutes } from "./modules/reports/reports.routes";
import { reportsService } from "./modules/reports/reports.service";
import { wishlistRepository } from "./modules/wishlist/wishlist.repository";
import { wishlistRoutes } from "./modules/wishlist/wishlist.routes";
import { wishlistService } from "./modules/wishlist/wishlist.service";

export interface Dependencies extends Collections {
  ping: () => Promise<unknown>;
  verifyToken: VerifyToken;
  cloudinary?: CloudinaryConfig;
  adminUids?: string[];
}

export function createApp(deps: Dependencies) {
  const adminUids = deps.adminUids ?? [];
  const guards = authMiddleware(deps.verifyToken, adminUids);
  const limit = rateLimiter(deps.limits);

  const comments = commentsRepository(deps.comments);
  const wishlist = wishlistRepository(deps.wishlist);
  const userStore = usersRepository(deps.users);
  const authors = authorsService(userStore);
  const followedBy = async (uid: string) => (await userStore.findByUid(uid))?.following ?? [];
  const hidden = (uid: string) => userStore.blockedByOrBlocking(uid);
  const posts = postsService(
    postsRepository(deps.posts),
    comments,
    wishlist,
    authors,
    followedBy,
    hidden,
    deps.cloudinary,
  );
  const reportStore = reportsRepository(deps.reports);
  const users = usersService(userStore, deps, posts, reportStore, deps.cloudinary, adminUids);

  const app = express();
  app.use(cors({ origin: ALLOWED_ORIGINS }));
  app.use(express.json({ limit: "100kb" }));

  const commentsSvc = commentsService(comments, posts, authors, hidden);

  app.use(healthRoutes(deps.ping));
  app.use("/allposts", postsRoutes(posts, guards, limit));
  app.use("/comment", commentsRoutes(commentsSvc, guards, limit));
  app.use("/wishlist", wishlistRoutes(wishlistService(wishlist, posts, authors, hidden), guards, limit));

  app.use("/me", meRoutes(users, guards, limit));
  app.use("/users", usersRoutes(users, posts, guards, limit));

  const reports = reportsService(reportStore, posts, comments, users);
  app.use("/reports", reportsRoutes(reports, guards, limit));

  const admin = adminService(reportStore, posts, commentsSvc, comments, authors);
  app.use("/admin", adminRoutes(admin, guards));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
