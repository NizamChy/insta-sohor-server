import { Router, type Request, type Response } from "express";
import { currentUser, type Guards } from "../../middleware/auth";
import type { AdminService } from "./admin.service";

export function adminRoutes(service: AdminService, { auth, admin }: Guards) {
  const router = Router();
  const only = [auth, admin];

  router.get("/reports", only, async (_req: Request, res: Response) => {
    res.send(await service.openReports());
  });

  router.post("/reports/:id/dismiss", only, async (req: Request, res: Response) => {
    await service.dismiss(req.params.id, currentUser(req).uid);
    res.send({ ok: true });
  });

  router.delete("/reports/:targetType/:targetId/content", only, async (req: Request, res: Response) => {
    await service.deleteContent(
      String(req.params.targetType),
      String(req.params.targetId),
      currentUser(req).uid,
    );
    res.send({ ok: true });
  });

  return router;
}
