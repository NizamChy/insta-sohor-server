import type { ObjectId } from "mongodb";
import type { Collections } from "../../db/collections";
import type { ReportDoc } from "../../db/types";

type TargetType = ReportDoc["targetType"];

export interface ReportGroup {
  targetType: TargetType;
  targetId: string;
  count: number;
  reasons: ReportDoc["reason"][];
  reportIds: string[];
  firstAt: Date;
  lastAt: Date;
}

export function reportsRepository(reports: Collections["reports"]) {
  const resolved = (status: "actioned" | "dismissed", adminUid: string) => ({
    $set: { status, resolvedAt: new Date(), resolvedBy: adminUid },
  });
  return {
    findOpen: (reporterUid: string, targetType: TargetType, targetId: string) =>
      reports.findOne({ reporterUid, targetType, targetId, status: "open" }),
    create: (doc: ReportDoc) => reports.insertOne(doc),
    // One entry per reported thing, the most recently reported first.
    async openGroupedByTarget(): Promise<ReportGroup[]> {
      const open = await reports.find({ status: "open" }).sort({ createdAt: 1 }).toArray();
      const groups = new Map<string, ReportGroup>();
      for (const { _id, targetType, targetId, reason, createdAt } of open) {
        const key = `${targetType}:${targetId}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            targetType,
            targetId,
            count: 0,
            reasons: [],
            reportIds: [],
            firstAt: createdAt,
            lastAt: createdAt,
          };
          groups.set(key, group);
        }
        group.count++;
        if (!group.reasons.includes(reason)) group.reasons.push(reason);
        group.reportIds.push(String(_id));
        group.lastAt = createdAt;
      }
      return [...groups.values()].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
    },
    markActioned: (targetType: TargetType, targetId: string, adminUid: string) =>
      reports.updateMany({ targetType, targetId, status: "open" }, resolved("actioned", adminUid)),
    dismiss: (_id: ObjectId, adminUid: string) =>
      reports.updateOne({ _id, status: "open" }, resolved("dismissed", adminUid)),
    async removeForAccount({
      uid,
      postIds,
      commentIds,
    }: {
      uid: string;
      postIds: string[];
      commentIds: string[];
    }) {
      await reports.deleteMany({
        $or: [
          { reporterUid: uid },
          { targetType: "user", targetId: uid },
          { targetId: { $in: [...postIds, ...commentIds] } },
        ],
      });
    },
  };
}

export type ReportsRepository = ReturnType<typeof reportsRepository>;
