import type { WithId } from "mongodb";
import type { Collections } from "../../db/collections";
import type { UserDoc } from "../../db/types";
import type { AuthUser } from "../../lib/auth";
import { avatarId, avatarUpload, destroyImage, publicId, type CloudinaryConfig } from "../../lib/cloudinary";
import { HttpError, wholeNumber } from "../../lib/http";
import { postsRepository } from "../posts/posts.repository";
import type { PostsService } from "../posts/posts.service";
import type { ReportsRepository } from "../reports/reports.repository";
import type { ProfileInput } from "./users.schema";
import type { UsersRepository } from "./users.repository";

type Owner = AuthUser & { email: string };
type Documents = Pick<Collections, "posts" | "comments" | "wishlist" | "reports">;

const taken = () => new HttpError(409, "This username is taken");

const profile = (user: UserDoc) => ({
  username: user.username ?? null,
  name: user.name,
  photo: user.photo,
  bio: user.bio,
  createdAt: user.createdAt,
});

export function usersService(
  users: UsersRepository,
  docs: Documents,
  posts: PostsService,
  reports: ReportsRepository,
  cloudinary?: CloudinaryConfig,
  adminUids: string[] = [],
) {
  // Documents written before profiles existed only know an email; a proven email takes them over.
  const claim = async ({ uid, email }: Owner) => {
    await docs.posts.updateMany({ userEmail: email }, { $set: { authorUid: uid } });
    await docs.comments.updateMany({ commenterEmail: email }, { $set: { authorUid: uid } });
    await docs.wishlist.updateMany({ ownerEmail: email }, { $set: { ownerUid: uid } });
    await docs.wishlist.updateMany({ userEmail: email }, { $set: { authorUid: uid } });
  };

  // A profile made for this email before the account signed in now becomes the account's own.
  const absorb = async (user: Owner, own: WithId<UserDoc>) => {
    const old = await users.findUnclaimed(user.email);
    if (!old || old.uid === own.uid) return own;
    await users.moveFollowers(old.uid, user.uid);
    await users.remove(old.uid);
    if (old.username && !own.username) await users.update(user.uid, { username: old.username });
    return (await users.findByUid(user.uid))!;
  };

  const ensure = async (user: Owner) => {
    let found = await users.findByUid(user.uid);
    // The same proven address under a new Firebase account keeps its profile.
    const earlier = !found && user.emailVerified ? await users.findByEmail(user.email) : null;
    if (earlier) {
      const before = earlier.uid;
      await users.moveToUid(user.email, user.uid);
      await users.moveFollowers(before, user.uid);
      await claim(user);
      found = await users.findByUid(user.uid);
    }
    if (!found) {
      await users.create({
        uid: user.uid,
        email: user.email,
        name: (user.name || user.email.split("@")[0]).slice(0, 50),
        photo: user.picture || "",
        bio: "",
        createdAt: new Date(),
      });
      found = (await users.findByUid(user.uid))!;
    }
    if (user.emailVerified && !found.claimedAt) {
      found = await absorb(user, found);
      await claim(user);
      const claimedAt = new Date();
      await users.update(user.uid, { claimedAt });
      found = { ...found, claimedAt };
    }
    return found;
  };

  const byUsername = async (username: string) => {
    const user = await users.findByUsername(username.toLowerCase());
    if (!user) throw new HttpError(404, "User not found");
    return user;
  };

  const storage = () => {
    if (!cloudinary) throw new HttpError(501, "Photo upload is not set up");
    return cloudinary;
  };

  const followState = async (target: UserDoc, viewerUid?: string) => {
    const viewer = viewerUid ? await users.findByUid(viewerUid) : null;
    return {
      followerCount: await users.countFollowers(target.uid),
      isFollowing: Boolean(viewer?.following?.includes(target.uid)),
    };
  };

  return {
    byUsername,
    async setFollow(username: string, follow: boolean, user: Owner) {
      const target = await byUsername(username);
      if (target.uid === user.uid) throw new HttpError(400, "You can't follow yourself");
      await ensure(user);
      // The same answer as a missing user. Unfollowing always works.
      if (follow && (await users.blockedByOrBlocking(user.uid)).includes(target.uid)) {
        throw new HttpError(404, "User not found");
      }
      await (follow ? users.follow(user.uid, target.uid) : users.unfollow(user.uid, target.uid));
      return followState(target, user.uid);
    },
    async setBlock(username: string, block: boolean, user: Owner) {
      const target = await byUsername(username);
      if (target.uid === user.uid) throw new HttpError(400, "You can't block yourself");
      await ensure(user);
      if (block) {
        await users.block(user.uid, target.uid);
        await users.unfollow(user.uid, target.uid);
        await users.unfollow(target.uid, user.uid);
      } else {
        await users.unblock(user.uid, target.uid);
      }
      return { blocking: block };
    },
    async me(user: Owner) {
      return { ...profile(await ensure(user)), isAdmin: adminUids.includes(user.uid) };
    },
    async update(input: ProfileInput, user: Owner) {
      await ensure(user);
      if (input.photo !== undefined && publicId(storage(), input.photo) !== avatarId(user.uid)) {
        throw new HttpError(400, "Upload the photo first");
      }
      if (input.username) {
        const holder = await users.findByUsername(input.username);
        if (holder && holder.uid !== user.uid) throw taken();
      }
      await users.update(user.uid, { ...input, updatedAt: new Date() }).catch((error) => {
        // Two people asking for one name at once: the unique index decides.
        throw error.code === 11000 ? taken() : error;
      });
      return profile((await users.findByUid(user.uid))!);
    },
    async publicProfile(username: string, viewer?: AuthUser) {
      const user = await byUsername(username);
      // Nothing that identifies either side, whoever did the blocking.
      if (viewer && (await users.blockedByOrBlocking(viewer.uid)).includes(user.uid)) {
        // Only the viewer's own block can be undone by them, so say whether this is one.
        const mine = (await users.findByUid(viewer.uid))?.blocking ?? [];
        return { blocked: true, blockedByMe: mine.includes(user.uid) };
      }
      return {
        ...profile(user),
        isMe: viewer?.uid === user.uid,
        followingCount: user.following?.length ?? 0,
        ...(await followState(user, viewer?.uid)),
      };
    },
    // For good. Older documents carry only an email, so each step matches either.
    async deleteAccount({ uid, email }: { uid: string; email: string }) {
      // Both sets are read first: the reports about these outlive them otherwise.
      const postIds = (
        await docs.posts.find({ $or: [{ authorUid: uid }, { userEmail: email }] }).toArray()
      ).map((post) => String(post._id));
      const commentIds = (
        await docs.comments
          .find({ $or: [{ postId: { $in: postIds } }, { authorUid: uid }, { commenterEmail: email }] })
          .toArray()
      ).map((comment) => String(comment._id));
      // Before anything they point at: a retry could no longer work out these ids.
      await reports.removeForAccount({ uid, postIds, commentIds });
      await posts.removeAllByAuthor({ uid, email });
      await docs.comments.deleteMany({ $or: [{ authorUid: uid }, { commenterEmail: email }] });
      // Only what they saved. What others saved of theirs went with the posts.
      await docs.wishlist.deleteMany({ $or: [{ ownerUid: uid }, { ownerEmail: email }] });
      await postsRepository(docs.posts).pullLikeFromAll(uid);
      await users.pullUserRefs(uid);
      // The profile goes last, with any other made for the same address.
      await users.remove(uid);
      for (let left; (left = await users.findByEmail(email));) await users.remove(left.uid);
      // Their face sits at a guessable address. A failure never undoes the deletion.
      if (cloudinary) await destroyImage(cloudinary, avatarId(uid)).catch((error) => console.error(error));
    },
    async searchUsers(viewer: AuthUser, query: { q?: unknown; page?: unknown; limit?: unknown }) {
      const term = typeof query.q === "string" ? query.q.trim() : "";
      if (term.length < 2) return { users: [], total: 0 };
      // Escaped like post search, so the text is only ever matched literally.
      const pattern = term.slice(0, 200).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const page = wholeNumber(query.page, 1, 10000);
      const limit = wholeNumber(query.limit, 10, 20);
      const { found, total } = await users.searchByUsernameOrName({
        pattern,
        hidden: await users.blockedByOrBlocking(viewer.uid),
        viewerUid: viewer.uid,
        skip: (page - 1) * limit,
        limit,
      });
      return { users: found.map(profile), total };
    },
    avatarSignature(user: Owner) {
      return avatarUpload(storage(), user.uid);
    },
  };
}

export type UsersService = ReturnType<typeof usersService>;
