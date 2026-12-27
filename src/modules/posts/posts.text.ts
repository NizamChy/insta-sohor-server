import type { PostDoc } from "../../db/types";

type Legacy = Pick<PostDoc, "text" | "title" | "descriptionSummary" | "descriptionDetail">;

// Posts written as blog entries are read as one text: title, summary and story, without repeats.
export function postText({ text, title, descriptionSummary, descriptionDetail }: Legacy) {
  if (text !== undefined) return text;
  const detail = descriptionDetail?.trim() ?? "";
  const parts = [title, descriptionSummary]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part && !detail.startsWith(part));
  return [...parts, detail].filter(Boolean).join("\n\n");
}

export const excerpt = (text: string) => text.split("\n")[0].slice(0, 80);
