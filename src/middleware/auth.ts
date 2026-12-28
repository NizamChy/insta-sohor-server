import type { Request, RequestHandler } from "express";
import type { AuthUser, VerifyToken } from "../lib/auth";
import { HttpError } from "../lib/http";

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
  }
}

const bearer = (req: Request) => {
  const [scheme, token] = (req.headers.authorization || "").split(" ");
  return scheme === "Bearer" ? token : undefined;
};

// Use after `auth`, which guarantees a user with an email.
export const currentUser = (req: Request) => req.user as AuthUser & { email: string };

export function authMiddleware(verifyToken: VerifyToken, adminUids: string[] = []) {
  const auth: RequestHandler = async (req, _res, next) => {
    const token = bearer(req);
    if (!token) throw new HttpError(401, "Please log in");
    req.user = await verifyToken(token).catch(() => {
      throw new HttpError(401, "Please log in again");
    });
    if (!req.user.email) throw new HttpError(401, "Your account has no email");
    next();
  };

  // Reading is public; a valid token only adds the isMine flags.
  const optionalAuth: RequestHandler = async (req, _res, next) => {
    const token = bearer(req);
    if (token) req.user = await verifyToken(token).catch(() => undefined);
    next();
  };

  // Anyone can register any address, so writing under an email needs it to be proven.
  const verified: RequestHandler = (req, _res, next) => {
    if (!req.user?.emailVerified) throw new HttpError(403, "Please verify your email first");
    next();
  };

  // Use after `auth`.
  const admin: RequestHandler = (req, _res, next) => {
    if (!req.user || !adminUids.includes(req.user.uid)) throw new HttpError(403, "Admins only");
    next();
  };

  return { auth, optionalAuth, verified, admin };
}

export type Guards = ReturnType<typeof authMiddleware>;
