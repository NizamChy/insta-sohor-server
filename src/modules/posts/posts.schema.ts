import { z } from "zod";

// Anything that is not a string counts as empty.
const optionalText = (max: number, message: string) =>
  z.preprocess((value) => (typeof value === "string" ? value.trim() : ""), z.string().max(max, message));

export const postSchema = z
  .object({
    text: optionalText(5000, "text is too long"),
    image: optionalText(2000, "image is too long"),
  })
  .refine((post) => post.text || post.image, "Write something or add a photo");

export type PostInput = z.output<typeof postSchema>;

export interface PostQuery {
  search?: unknown;
  feed?: unknown;
}
