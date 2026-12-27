// Signs a direct browser upload, so the API secret stays on the server.
import { createHash } from "node:crypto";

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

const avatarId = (uid: string) => `insta-sohor/avatars/${uid}`;

export function avatarUpload({ cloudName, apiKey, apiSecret }: CloudinaryConfig, uid: string) {
  const signed = {
    allowed_formats: "jpg,png,webp",
    overwrite: "true",
    public_id: avatarId(uid),
    timestamp: String(Math.floor(Date.now() / 1000)),
    transformation: "c_fill,g_auto,h_400,w_400",
  };
  const text = Object.entries(signed)
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join("&");
  const signature = createHash("sha1")
    .update(text + apiSecret)
    .digest("hex");
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
    fields: { ...signed, api_key: apiKey, signature },
  };
}

export function isOwnAvatar({ cloudName }: CloudinaryConfig, uid: string, url: string) {
  const base = `https://res.cloudinary.com/${cloudName}/image/upload/`;
  if (!url.startsWith(base)) return false;
  const [version, ...path] = url.slice(base.length).split("/");
  return /^v\d+$/.test(version) && path.join("/").replace(/\.(jpg|png|webp)$/, "") === avatarId(uid);
}
