# Insta Sohor — dhap 5: Report, Admin moderation, Block (design)

Date: 2026-12-28
Status: approved (2026-12-28). Admin designation via `ADMIN_UIDS` env confirmed; setting it in
Vercel env is a security-config step the owner will authorize separately at deploy time.
Repos touched: `insta-sohor-server` (Express + raw MongoDB driver), `insta-sohor-client` (React + Vite + React Query)

## Intent and why

dhap 1–4 are live (profiles, photo/text posts, likes/comments, follow). Before the app is
opened to outside users it needs basic safety. Without it, inviting strangers is unsafe.
This phase delivers three things:

1. **Report** — any logged-in, email-verified user can report a post, a comment, or a user
   profile, giving a reason and an optional note.
2. **Admin moderation** — the owner (sole admin) gets a page listing open reports with a
   preview of the reported thing, and can delete the content or dismiss the report.
3. **Block** — a user can block/unblock another user. A block is **mutual invisibility**:
   neither sees the other's posts, comments, or profile, and any follow between them is removed.

## Goals

- Report a post / comment / profile with reason (`spam` | `harassment` | `nudity` | `other`)
  + optional free-text note. Report writes are rate-limited.
- Admin-only moderation page at `/admin`: list open reports (grouped by target), preview the
  target, act on it (delete content / dismiss). Admin link appears in the Navbar only for the admin.
- Block / unblock another user from their profile page. Mutual invisibility enforced
  **server-side** (not just hidden in the UI): blocked users' content is filtered out of feeds,
  search, post detail, a user's post list, comment lists, and the public profile. Any follow in
  either direction is removed on block.
- No reporter identity, email, or uid ever leaves the server (keep the existing
  `publicDoc` "strip identifiers, add booleans" convention).

## Non-goals (this phase)

- Ban / suspend / warn a user, or delete a whole user's account/content in bulk. (Future phase.)
- Multiple admins or any role-management UI. (Env allowlist now.)
- Appeals, user-visible report history/status, email or push notifications about reports.
- Privacy settings page and self-service account delete — that is **dhap 6**, separate.

## Anti-goals (would make this a failure even if it "works")

- Leaking who reported whom, or any email/uid, to a client.
- A block that is only cosmetic (content still reachable via API or another route).
- The `/admin` page or its endpoints being reachable by a non-admin.

## Constraints

- Free plans only (Vercel + Firebase Hosting + Atlas). No new paid service.
- Server: Express 5, **raw MongoDB driver (no Mongoose)**, Firebase ID-token verification via
  `jose` (no Firebase Admin SDK, no service account). DI style (`createApp(deps)`).
- Reuse existing building blocks: module pattern (`*.routes` → `*.service` → `*.repository`
  → `*.schema`), `owns()` / `publicDoc()` helpers, DB-backed `rateLimiter`
  (`limit(name, max, windowMs)`), and the follow graph as the structural template for blocking.
- Client: React Query + existing UI (`dropdown-menu`, `confirm-dialog`, `alert-dialog`), one
  `api.ts` + `queries.ts` per feature. UI copy in English, matching the current app.

## Approaches considered

Three real forks; the chosen option is marked. All confirmed with the owner on 2026-12-28.

1. **Admin designation**
   - (A, chosen) **Env allowlist** `ADMIN_UIDS` (comma-separated Firebase uids) + a new `admin`
     guard. No DB role, no management UI. The owner is the only admin.
   - (B) `isAdmin` field on `UserDoc` + a management surface. More code now; only needed when
     there will be several admins. Rejected for this phase; easy to migrate to later.

2. **Report target scope**
   - (A, chosen) Support **all three targets** (post, comment, profile) now. The data model is
     the same; only the UI trigger differs by three places.
   - (B) Posts only, add the rest later. Rejected — comments and profiles are just as abusable
     and the extra cost is small.

3. **Block depth**
   - (A, chosen) **Mutual invisibility** (Instagram-style): both directions hidden, follow removed.
     This is the actual safety protection.
   - (B) One-way mute (I stop seeing them; they still see me). Rejected — weaker protection.

## Design detail

### A. Admin notion (server + client)

- `src/config/env.ts`: add `export const ADMIN_UIDS = (env.ADMIN_UIDS || "").split(",").map(s => s.trim()).filter(Boolean);`
- `src/middleware/auth.ts`: add a fourth guard built the same closure way. Because it needs the
  allowlist, either read `ADMIN_UIDS` directly in the module, or pass it into `authMiddleware`.
  Chosen: pass `adminUids: string[]` into `authMiddleware(verifyToken, adminUids)` and return an
  extra `admin` guard that requires `req.user` present **and** `req.user.uid ∈ adminUids`, else
  `403`. `admin` is used **after** `auth` in admin routes.
- `me` response gains `isAdmin: boolean`: in `usersService`, `me()` returns
  `{ ...profile(user), isAdmin: adminUids.includes(user.uid) }`. The allowlist reaches the service
  via `deps`/closure (see wiring). The raw uid list itself is never sent — only the boolean.
- Client: `me` query type gains `isAdmin`. Navbar shows an "Admin" link when `me.isAdmin`.

### B. Reports feature (server)

- New collection `reports`. Extend `Collections` in `src/db/collections.ts` and the factory
  (`name ? at(name, "reports") : at("blogPostsDB", "reports")`), plus `ReportDoc` in `db/types.ts`:

  ```ts
  ReportDoc {
    _id?: ObjectId;
    reporterUid: string;
    targetType: "post" | "comment" | "user";
    targetId: string;              // post/comment ObjectId as string, or target user's uid
    reason: "spam" | "harassment" | "nudity" | "other";
    note?: string;                 // optional, <= 500 chars
    status: "open" | "actioned" | "dismissed";
    createdAt: Date;
    resolvedAt?: Date;
    resolvedBy?: string;           // admin uid
  }
  ```

- New module `src/modules/reports/` (routes / service / repository / schema), wired in `app.ts`.
- Routes:
  - `POST /reports` — `auth` + `verified`. Body `{ targetType, targetId, reason, note? }` (zod).
    Validates the target exists. **A client never sees any uid** (`publicProfile()` does not
    expose it), so for `targetType: "user"` the client sends the **username**, and the server
    resolves it to the uid, which is what `targetId` stores; dedupe normalizes on that uid.
    Rejects self-report of own content/profile. **Dedupe:** if the same reporter already has an `open`
    report on the same target, return the existing one (idempotent) rather than inserting a
    duplicate. Rate-limited `limit("report", 20, 10 * 60_000)` (builder may tune numbers).
    Response: `{ ok: true }` (no identifiers).
  - Admin endpoints live under the users/admin area and use `auth` + `admin`:
    - `GET /admin/reports?status=open` — returns reports **grouped by target**: one row per
      `(targetType, targetId)` with `{ targetType, targetId, count, reasons[], preview, reportIds[] }`,
      where `preview` is a safe `publicDoc`-style snapshot (post text/image + author display name;
      comment text + author; or profile username/name/photo). Open reports first, newest first.
    - `POST /admin/reports/:id/dismiss` — set that report `dismissed` (+ `resolvedAt/By`). A
      "dismiss target" convenience may dismiss all open reports for a target (builder's call).
    - `DELETE /admin/reports/:targetType/:targetId/content` — admin deletes the reported
      **content** (post or comment), then marks that target's open reports `actioned`.
      **For `targetType: "user"` there is no content delete in this phase** — a user report can
      only be dismissed (ban is a future phase); the admin UI shows a profile link and a note to
      that effect.

  **Builder call — admin delete must NOT reuse the owner-gated delete as-is** (resolved from the
  builder check). The existing `posts.service.remove()` goes through `own()`, which throws
  `403 "This is not your post"` for any non-author, and the admin is never the author. Also the
  cascade's image cleanup (`discard(post.image, user.uid)` → `isOwnPhoto(url, user.uid)`) keys off
  the **acting** user's Cloudinary folder, so running it as the admin would orphan the author's
  image (a silent free-tier leak). Therefore: factor the cascade (delete post + its comments +
  wishlist copies + photo; or delete a single comment) into a **privileged delete** that skips the
  ownership check, and key the photo discard off the **content author's `authorUid`**, not the
  admin's uid. Intent: admin delete bypasses ownership, storage is still cleaned.

  **Builder call — moderation reads bypass the block/hidden filter** (resolved from the builder
  check). The grouped-report list, the target preview, and the admin delete must read the reported
  target **directly and unfiltered**, NOT through the viewer-hidden query paths from section C.
  Otherwise an admin who happens to block a reported user could not see or act on the report.
  Moderation is the one place the hidden set is intentionally ignored.

### C. Block feature (server)

- Add `blocking?: string[]` to `UserDoc` (uids this account blocks). "Who blocks me" is derived
  by query, mirroring how followers are counted (`find({ blocking: myUid })`), so no second array.
- `usersRepository`: add `block(uid, targetUid)` (`$addToSet`), `unblock(uid, targetUid)` (`$pull`),
  and `blockedByOrBlocking(uid)` → the union set of uids I block ∪ uids who block me (one query
  for each side; returns `string[]`). Consider an index on `blocking`.
- Routes (in `usersRoutes`): `PUT /users/:username/block`, `DELETE /users/:username/block` —
  `auth` + `verified`. The route keys on **username** (client never sees uid); the server resolves
  it to the uid stored in `blocking[]`. Rejects self-block. **On block:** also remove any follow in both
  directions (`unfollow(me, target)` and `unfollow(target, me)`), i.e. mutual unfollow.
- **Enforcement (mutual invisibility).** Compute the hidden-uid set for the current viewer once
  per request and apply it:
  - Posts: `GET /allposts` (all, `?feed=following`, and `search`), `GET /allposts/:id`
    (hide → 404 if author hidden), `GET /users/:username/posts` — add `authorUid: { $nin: hidden }`
    to the query (and 404 the profile itself if the profile owner is hidden, below).
  - Comments: `GET /comment?postId=` — filter out comments whose `authorUid ∈ hidden`.
  - Profile: `GET /users/:username` — if the target is in the viewer's hidden set, return a
    minimal "blocked" state (e.g. 404 or `{ blocked: true }`) instead of the full profile; posts
    list likewise hidden.
  - Interactions: block overrides follow/like/comment — a verified user cannot follow, like, or
    comment on a hidden user's content (server rejects; UI won't offer it).
  - Unauthenticated / `optionalAuth` requests have no viewer, so `hidden` is empty — public
    browsing is unchanged for logged-out visitors (acceptable: a block protects between accounts).
  - Perf note: one extra `users.find({ blocking: myUid })` per authenticated request at this
    scale is fine; `blocking` is indexed.

### D. Client

- `src/features/reports/`: `api.ts` (`reportTarget`), `queries.ts` (`useReport` mutation), and a
  `ReportDialog` (reason radio group + optional note, using `alert-dialog`/`dialog` + `sonner`
  toast on success). Triggers:
  - `PostCard` header `⋯` `dropdown-menu` → "Report post" (shown when `!post.isMine`).
  - `CommentItem` `⋯` → "Report comment" (shown when `!comment.isMine`).
  - `UserPage` → "Report user" in a menu next to Follow/Block (shown when `!isMe`).
- `src/features/moderation/`: `AdminPage.tsx` at `/admin` (`privatePage`, and the page also
  checks `me.isAdmin` client-side; the server is the real gate). Lists grouped reports with
  target preview, reason chips, count, and action buttons: **Delete content** (post/comment only,
  via `confirm-dialog`) and **Dismiss**. User-target rows show a profile link + "ban comes later"
  note. React Query mutations invalidate the report list and relevant feeds.
  Navbar account dropdown gains an "Admin" link gated on `me.isAdmin`.
- Block: `BlockButton.tsx` on `UserPage` next to `FollowButton` (confirm before blocking).
  `profile/api.ts` + `queries.ts` gain `block`/`unblock`. On success, invalidate feed + this
  profile's queries. A profile the viewer has blocked shows a "You blocked this user — Unblock"
  state instead of posts.
- `me` query type gains `isAdmin`.

### Wiring (server, `src/app.ts`)

- `authMiddleware(deps.verifyToken, ADMIN_UIDS)` → now also returns `admin`.
- `usersService(...)` receives `ADMIN_UIDS` (via `deps` or an extra arg) so `me()` can set `isAdmin`,
  and `block`/`unblock` + hidden-set logic live in it (or a thin `blocksService`), with
  `usersRepository` extended.
- New `reportsService(reportsRepository(deps.reports), posts, comments, users, authors)` mounted:
  `app.use("/reports", reportsRoutes(reportsService, guards, limit))` and the admin report
  endpoints mounted under an admin-guarded router (e.g. `app.use("/admin", adminRoutes(...))`).
- `src/index.ts` passes the real `reports` collection into `collections(...)` automatically once
  the factory includes it; ensure `ADMIN_UIDS` is set in Vercel env.

## What is left to the builder (minor calls, noted as decided)

- Exact rate-limit numbers for `POST /reports`.
- Exact "blocked profile" response shape (404 vs `{ blocked: true }`) — pick whichever the client
  renders most cleanly; keep it identifier-free.
- Whether admin "dismiss" acts per-report or per-target (prefer a per-target convenience).
- Index creation for `reports` (e.g. on `status`, `targetId`) and `users.blocking`.
- Precise English microcopy for buttons, dialogs, and empty states — match the current app.
- Tests: follow the existing in-memory-DB `node --test` pattern on the server and vitest on the
  client; cover report create + dedupe, admin guard (403 for non-admin), block mutual-unfollow,
  and that hidden content is filtered from each feed path.

## Build order (within dhap 5)

1. Report + Admin moderation page together (one is useless without the other).
2. Block (independent; mutual-invisibility filtering is the bulk of the work).

Released per the standing Insta Sohor deploy permission: push, PR, merge on green CI, deploy, then
report. Data deletion, migrations, and security-config changes still need a separate ask.
