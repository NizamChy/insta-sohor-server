// Signs direct browser uploads, so the API secret stays on the server.
import { createHash, randomUUID } from "node:crypto";

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  // Replaced in tests.
  fetch?: typeof fetch;
}

export const avatarId = (uid: string) => `insta-sohor/avatars/${uid}`;
export const postPhotoFolder = (uid: string) => `insta-sohor/posts/${uid}/`;

const sign = (params: Record<string, string>, secret: string) => {
  const text = Object.entries(params)
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join("&");
  return createHash("sha1")
    .update(text + secret)
    .digest("hex");
};

const now = () => String(Math.floor(Date.now() / 1000));
const api = (cloudName: string) => `https://api.cloudinary.com/v1_1/${cloudName}/image`;

function upload(config: CloudinaryConfig, publicId: string, transformation: string) {
  const signed = {
    allowed_formats: "jpg,png,webp",
    overwrite: "true",
    public_id: publicId,
    timestamp: now(),
    transformation,
  };
  return {
    uploadUrl: `${api(config.cloudName)}/upload`,
    fields: { ...signed, api_key: config.apiKey, signature: sign(signed, config.apiSecret) },
  };
}

export const avatarUpload = (config: CloudinaryConfig, uid: string) =>
  upload(config, avatarId(uid), "c_fill,g_auto,h_400,w_400");

export const postPhotoUpload = (config: CloudinaryConfig, uid: string) =>
  upload(config, postPhotoFolder(uid) + randomUUID(), "c_limit,h_1600,w_1600");

// The public id of an address in our own cloud, or null for any other address.
export function publicId({ cloudName }: CloudinaryConfig, url: string) {
  const base = `https://res.cloudinary.com/${cloudName}/image/upload/`;
  if (!url.startsWith(base)) return null;
  const [version, ...path] = url.slice(base.length).split("/");
  if (!/^v\d+$/.test(version)) return null;
  const id = path.join("/").replace(/\.(jpg|png|webp)$/, "");
  return /^[\w/-]+$/.test(id) ? id : null;
}

export async function destroyImage(config: CloudinaryConfig, id: string) {
  const signed = { invalidate: "true", public_id: id, timestamp: now() };
  const body = new URLSearchParams({
    ...signed,
    api_key: config.apiKey,
    signature: sign(signed, config.apiSecret),
  });
  const response = await (config.fetch ?? fetch)(`${api(config.cloudName)}/destroy`, {
    method: "POST",
    body,
  });
  if (!response.ok) throw new Error(`Cloudinary refused to delete ${id}: ${response.status}`);
}
