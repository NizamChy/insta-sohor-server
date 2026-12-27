import { z } from "zod";
import { requiredText } from "../../lib/validation";

const RESERVED = [
  "admin",
  "api",
  "me",
  "login",
  "register",
  "settings",
  "support",
  "instasohor",
  "root",
  "help",
];

export const profileSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,20}$/, "Username needs 3 to 20 letters, numbers or _")
    .refine((name) => !RESERVED.includes(name), "This username is not available")
    .optional(),
  name: requiredText("name", 50).optional(),
  bio: z.string().trim().max(160, "bio is too long").optional(),
  photo: z.string().max(500).optional(),
});

// What may be set while signing up, before the email is verified.
export const basicsSchema = profileSchema.pick({ name: true, photo: true });

// An absent field must stay absent: requiredText would otherwise reject it.
export const present = (body: unknown) =>
  Object.fromEntries(Object.entries(Object(body)).filter(([, value]) => value !== undefined));

export type ProfileInput = z.output<typeof profileSchema>;
