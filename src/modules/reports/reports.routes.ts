import { Router, type Request, type Response } from "express";
import { parse } from "../../lib/http";
import { currentUser, type Guards } from "../../middleware/auth";
import { MINUTE, type Limit } from "../../middleware/rateLimit";
import { reportSchema } from "./reports.schema";
import type { ReportsService } from "./reports.service";

export function reportsRoutes(service: ReportsService, { auth, verified }: Guards, limit: Limit) {
  const router = Router();
  const write = [auth, verified, limit("report", 20, 10 * MINUTE)];

  router.post("/", write, async (req: Request, res: Response) => {
    await service.report(parse(reportSchema, req.body), currentUser(req));
    res.status(201).send({ ok: true });
  });

  return router;
}
