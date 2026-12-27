import { z } from "zod";
import { requiredText } from "../../lib/validation";

export const postSchema = z.object({
  title: requiredText("title", 200),
  image: requiredText("image", 2000),
  category: requiredText("category", 100),
  descriptionSummary: requiredText("descriptionSummary", 1000),
  descriptionDetail: requiredText("descriptionDetail", 20000),
});

export type PostInput = z.output<typeof postSchema>;

export interface PostQuery {
  category?: unknown;
  search?: unknown;
}
