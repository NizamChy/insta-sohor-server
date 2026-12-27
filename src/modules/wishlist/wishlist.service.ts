import type { AuthUser } from "../../lib/auth";
import { HttpError, toId } from "../../lib/http";
import { publicDoc } from "../../lib/publicDoc";
import { shaped, type PostsService } from "../posts/posts.service";
import type { Authors } from "../users/authors";
import type { WishlistRepository } from "./wishlist.repository";

type Owner = AuthUser & { email: string };

export function wishlistService(wishlist: WishlistRepository, posts: PostsService, authors: Authors) {
  return {
    // A saved copy also carries the author's email, so both are removed.
    async list(user: Owner) {
      const saved = await authors(await wishlist.listFor(user.email), "userPhotoURL");
      return saved.map((item) => publicDoc(shaped(item), user));
    },
    async add(postId: unknown, user: Owner) {
      const { _id, likes, ...post } = await posts.find(postId);
      const result = await wishlist.save(user.email, user.uid, String(_id), post);
      return result.upsertedId ? { insertedId: result.upsertedId } : { alreadyAdded: true };
    },
    async remove(id: unknown, user: Owner) {
      const result = await wishlist.remove(toId(id), user.email);
      if (!result.deletedCount) throw new HttpError(404, "Not in your wishlist");
      return result;
    },
  };
}

export type WishlistService = ReturnType<typeof wishlistService>;
