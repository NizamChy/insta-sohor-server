import { z } from "zod";

// Anything that is not a string counts as missing.
export const requiredText = (field: string, max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" ? value.trim() : ""),
    z.string().min(1, `${field} is required`).max(max, `${field} is too long`),
  );
