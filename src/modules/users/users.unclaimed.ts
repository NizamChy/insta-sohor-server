import { randomBytes } from "node:crypto";
import { profileSchema } from "./users.schema";

// A profile made for an author who has not signed in since profiles came.
// The account takes it over once it proves the same email.
export const UNCLAIMED = "unclaimed:";

export const unclaimedUid = () => `${UNCLAIMED}${randomBytes(12).toString("hex")}`;

// A free username made from the person's name, never from the email.
export function usernameFor(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 17) || "user";
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}_${n}`;
    if (!taken.has(candidate) && profileSchema.shape.username.safeParse(candidate).success) return candidate;
  }
}
