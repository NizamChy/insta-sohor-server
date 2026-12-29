// Types and stand-ins shared by the API tests.
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import type { AuthUser } from "../src/lib/auth";
import type { CloudinaryConfig } from "../src/lib/cloudinary";
import { fakeCollection } from "./fakeCollection";

export type Tokens = Record<string, AuthUser>;

export interface CallOptions {
  as?: string;
  body?: unknown;
  origin?: string;
}

export const fakeDb = () => ({
  posts: fakeCollection(),
  comments: fakeCollection(),
  wishlist: fakeCollection(),
  limits: fakeCollection(),
  users: fakeCollection(),
  reports: fakeCollection(),
});

export type FakeDb = ReturnType<typeof fakeDb>;

// Records the public id of every image the app asks Cloudinary to delete.
export const fakeCloudinary = (destroyed: string[]): CloudinaryConfig => ({
  cloudName: "demo",
  apiKey: "key",
  apiSecret: "shh",
  fetch: async (_url, init) => {
    destroyed.push(String((init?.body as URLSearchParams).get("public_id")));
    return new Response();
  },
});

export const verifyWith = (tokens: Tokens) => async (token: string) => {
  if (!tokens[token]) throw new Error("bad token");
  return tokens[token];
};

export const listen = (app: Express) =>
  new Promise<{ server: Server; base: string }>((resolve) => {
    const server = app.listen(0, () =>
      resolve({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    );
  });
