# Account Deletion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in user permanently delete their account and all their data from a new Settings page.

**Architecture:** Server exposes `DELETE /me` that hard-deletes everything keyed to the user's uid/email and scrubs their uid from other users' and posts' arrays; the browser removes the Firebase login (re-auth + `deleteUser`) since the server has no Admin SDK. Two repos: `insta-sohor-server` (S-tasks), `insta-sohor-client` (C-tasks).

**Tech Stack:** Express 5 + raw MongoDB driver + `jose`; React 18 + Vite + TanStack React Query + Firebase Auth.

**Spec:** `docs/superpowers/specs/2026-12-28-account-deletion-design.md` (in insta-sohor-server)

## Global Constraints

- Server has **NO Firebase Admin SDK** — it can delete data but never the Firebase login. Do not add one.
- Identity is the Firebase `uid`; some legacy docs are keyed only by **email** (`userEmail`, `commenterEmail`, `ownerEmail`). Deletion must match both uid and email, but must not over-delete (see Review Focus).
- **Hard delete only** — no soft-delete, no deactivate, no anonymization / "[deleted]" placeholders.
- Server tests: `node --test` style under `test/*.test.js` (CommonJS, `node:test` + `node:assert/strict`), using `test/fakeCollection.js`; integration tests build `createApp({...db, ping, verifyToken})` and use the `call(method, path, {as, body})` helper with tokens `alice`/`bob` (verified) and `carol` (`emailVerified:false`).
- Client tests: **logic / mutation layer only — no jsdom, no Testing Library** (Ruling D from the prior phase). Test pure helpers and React Query mutations with mocked `@/lib/api`, `firebase/auth`, `sonner`, and auth context; never render components.
- Git: branch, commit messages and PR title in **plain English** — no romanized Bengali. Branch: `account-deletion`.

## Review Focus

- **Email-only legacy content:** a user with old posts/comments/wishlist saves keyed by email (not uid) — deletion must remove those too, matching on both `uid` and `email`.
- **Over-deletion guard:** wishlist deletion must match the *saver* fields (`ownerUid`/`ownerEmail`) only; matching `authorUid`/`userEmail` would delete other people's saves of this user's posts.
- **Dangling reports:** reports whose `targetId` is a post/comment that gets deleted must be removed, or the admin queue shows unresolvable groups.
- **Re-auth edge cases:** re-auth cancelled or blocked → nothing is deleted; `deleteUser` failing *after* the server wipe → clear message, and the orphaned login re-creates an empty profile on next sign-in (acceptable).
- **Guarded endpoint:** `DELETE /me` must reject an unverified user (`carol`) and a request with no token.

---

## File Structure

**insta-sohor-server**
- Modify `src/modules/posts/posts.repository.ts` — add `pullLikeFromAll(uid)`.
- Modify `src/modules/users/users.repository.ts` — add `pullUserRefs(uid)`.
- Modify `src/modules/reports/reports.repository.ts` — add `removeForAccount({uid, postIds, commentIds})`.
- Modify `src/modules/posts/posts.service.ts` — add public `removeAllByAuthor({uid, email})` wrapping the existing private `cascade`.
- Modify `src/modules/users/users.service.ts` — add `deleteAccount(user)`; widen its `Documents` pick to include `reports`; accept `postsService` + `reportStore`.
- Modify `src/app.ts` — build `reportStore` before `users`; inject `posts` + `reportStore` into `usersService`.
- Modify `src/modules/users/users.routes.ts` (`meRoutes`) — add `DELETE /me`.
- Test: `test/accountDeletion.test.js` (integration), extend `test/db.test.js` (repo primitives).

**insta-sohor-client**
- Create `src/features/settings/reauth.ts` — `reauthMethodFor(user)`, `canConfirmDelete(...)`.
- Create `src/features/settings/api.ts` — `deleteMe()`.
- Create `src/features/settings/queries.ts` — `useDeleteAccount()` mutation.
- Create `src/features/settings/DeleteAccountDialog.tsx`, `SettingsPage.tsx`.
- Modify `src/app/router.tsx` — private `/settings` route.
- Modify `src/components/layout/Navbar.tsx` — Settings entry in the account menu.
- Test: `src/features/settings/reauth.test.ts`, `src/features/settings/deleteAccount.test.ts`.

---

## Task S1: New deletion repo primitives

**Files:**
- Modify: `src/modules/posts/posts.repository.ts`, `src/modules/users/users.repository.ts`, `src/modules/reports/reports.repository.ts`
- Test: `test/db.test.js` (extend)

**Interfaces:**
- Produces:
  - `postsRepository(posts).pullLikeFromAll(uid: string): Promise<void>` — `updateMany({}, { $pull: { likes: uid } })`.
  - `usersRepository(users).pullUserRefs(uid: string): Promise<void>` — `updateMany({}, { $pull: { following: uid, blocking: uid } })`.
  - `reportsRepository(reports).removeForAccount({ uid, postIds, commentIds }: { uid: string; postIds: string[]; commentIds: string[] }): Promise<void>` — `deleteMany({ $or: [ {reporterUid: uid}, {targetType:"user", targetId: uid}, {targetId: {$in: [...postIds, ...commentIds]}} ] })`.

- [ ] **Step 1: Write failing tests** in `test/db.test.js`, one per method, over `fakeCollection()`:
  - `pullLikeFromAll`: seed posts with `likes:["u1","u2"]` and `likes:["u2"]`; after `pullLikeFromAll("u2")`, no post's `likes` contains `u2`.
  - `pullUserRefs`: seed users with `following:["u2"]`/`blocking:["u2"]` and an unrelated user; after `pullUserRefs("u2")`, no user references `u2` in either array.
  - `removeForAccount`: seed reports — one `reporterUid:"u2"`, one `{targetType:"user", targetId:"u2"}`, one `{targetType:"post", targetId:"p1"}`, one unrelated; after `removeForAccount({uid:"u2", postIds:["p1"], commentIds:[]})`, only the unrelated report remains.
- [ ] **Step 2: Run tests, verify they fail** (methods undefined). Run: `node --import tsx --test test/db.test.js`
- [ ] **Step 3: Implement** the three methods with the `updateMany`/`deleteMany` bodies above.
- [ ] **Step 4: Run tests, verify pass.**
- [ ] **Step 5: Commit** — "add repo primitives for account deletion".

---

## Task S2: `postsService.removeAllByAuthor`

**Files:**
- Modify: `src/modules/posts/posts.service.ts`
- Test: `test/accountDeletion.test.js` (create; this task adds the posts-cascade case)

**Interfaces:**
- Consumes: the existing private `cascade(post, photoUid)` (posts.service.ts:~105) which removes the post, its comments (`comments.removeForPost`), wishlist copies (`wishlist.removeForPost`), and its Cloudinary image.
- Produces: `postsService(...).removeAllByAuthor({ uid, email }: { uid: string; email: string }): Promise<{ postIds: string[] }>` — finds posts where `authorUid === uid` OR `userEmail === email`, runs `cascade` on each, returns the deleted posts' `_id` strings.

- [ ] **Step 1: Write failing test** in `test/accountDeletion.test.js` using `createApp` + `call`: alice creates 2 posts; bob comments on one and saves one to wishlist. Call the posts service path that deletes alice's posts (exercised in S4 via `DELETE /me`; for this task, assert via a direct unit harness constructing `postsService` with fake collections + a fake cloudinary recording `discard` calls). After `removeAllByAuthor({uid: alice.uid, email: alice.email})`: alice's posts gone, bob's comment on them gone, bob's wishlist copy gone, cloudinary `discard` called once per image, return value lists both post ids.
- [ ] **Step 2: Run, verify fail.** Run: `node --import tsx --test test/accountDeletion.test.js`
- [ ] **Step 3: Implement** `removeAllByAuthor` — `posts.find` by `{ $or: [{authorUid: uid}, {userEmail: email}] }`, map to cascade calls, collect ids.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** — "add postsService.removeAllByAuthor cascade".

---

## Task S3: `usersService.deleteAccount` + app wiring

**Files:**
- Modify: `src/modules/users/users.service.ts`, `src/app.ts`
- Test: `test/accountDeletion.test.js` (extend)

**Interfaces:**
- Consumes: `postsService.removeAllByAuthor` (S2), `postsRepository.pullLikeFromAll` + `usersRepository.pullUserRefs` + `reportsRepository.removeForAccount` (S1), existing `userStore.remove(uid)` / `findByEmail` / `findUnclaimed`.
- Produces: `usersService(...).deleteAccount(user: { uid: string; email: string }): Promise<void>`.
- `usersService` constructor gains two params: the `postsService` and the `reportStore` (reportsRepository). Its internal `Documents` type widens from `Pick<Collections,"posts"|"comments"|"wishlist">` to also include `"reports"` (already present on the passed `deps`).
- `app.ts`: move `reportStore = reportsRepository(deps.reports)` above the `users = usersService(...)` line, and pass `posts` (the postsService built at the earlier line) and `reportStore` into `usersService`.

`deleteAccount(user)` order (compute id sets before deleting):
1. `postIds` = ids of posts where `authorUid === uid` OR `userEmail === email`.
2. `commentIds` = ids of comments where `postId ∈ postIds` OR `authorUid === uid` OR `commenterEmail === email`.
3. `postsService.removeAllByAuthor({uid, email})` (cascades own posts + their comments/wishlist copies + images).
4. delete remaining own comments: `comments.deleteMany({ $or:[{authorUid:uid},{commenterEmail:email}] })`.
5. delete own wishlist saves: `wishlist.deleteMany({ $or:[{ownerUid:uid},{ownerEmail:email}] })`.
6. `reportStore.removeForAccount({uid, postIds, commentIds})`.
7. `postsRepo.pullLikeFromAll(uid)` and `userStore.pullUserRefs(uid)`.
8. remove the user doc(s): `userStore.remove(uid)` and any email/unclaimed doc found via `findByEmail(email)`/`findUnclaimed(email)`.

- [ ] **Step 1: Write failing integration test** in `test/accountDeletion.test.js` (createApp + call): seed alice (verified) with a post, a comment on bob's post, a wishlist save; bob follows and blocks alice and likes alice's post; a report filed by alice, a report targeting alice (`targetType:"user"`), and a report targeting alice's post. Invoke `deleteAccount` for alice (direct service call in this task). Assert: alice's post/comment/wishlist-save and user doc gone; bob's `following`/`blocking` no longer list alice; bob's post `likes` no longer list alice; all three reports gone; bob's own data intact.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** `deleteAccount` + the constructor/`Documents` changes + the `app.ts` wiring/reorder.
- [ ] **Step 4: Run full server suite, verify pass.** Run: `node --import tsx --test "test/*.test.js"` (app.ts reorder must not break existing tests).
- [ ] **Step 5: Commit** — "add usersService.deleteAccount and wire it".

---

## Task S4: `DELETE /me` route

**Files:**
- Modify: `src/modules/users/users.routes.ts` (`meRoutes`)
- Test: `test/accountDeletion.test.js` (extend)

**Interfaces:**
- Consumes: `verified` guard, `currentUser(req)`, `usersService.deleteAccount`.
- Produces: `DELETE /me` → calls `deleteAccount(currentUser(req))`, responds `204` (or `{ ok: true }` 200 — match the repo's existing success convention for mutations).

- [ ] **Step 1: Write failing tests** (createApp + call): `call("DELETE","/me",{as:"alice"})` → success and alice's data gone end-to-end (reuse the S3 fixture through the route); `call("DELETE","/me",{as:"carol"})` → 403 (unverified); `call("DELETE","/me")` with no token → 401.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** the route (`router.delete("/", verified, handler)` within `meRoutes`).
- [ ] **Step 4: Run full server suite, verify pass.**
- [ ] **Step 5: Commit** — "add DELETE /me account-deletion route".

---

## Task S5: Delete the user's avatar image (added mid-execution)

Added by controller ruling: the feature's promise is "all of their data is removed," but `deleteAccount` deleted post images and never the user's Cloudinary **avatar** (`insta-sohor/avatars/<uid>`), leaving their face reachable at a predictable URL. The S4 reviewer independently rated this Important-for-the-feature. This task closes that gap.

**Files:**
- Modify: `src/modules/users/users.service.ts` (`deleteAccount`)
- Test: `test/accountDeletion.test.js` (extend)

**Interfaces:**
- Consumes: `avatarId(uid)` and `destroyImage(config, id)` from `src/lib/cloudinary.ts` (already imported in `users.service.ts`), and the service's existing optional `cloudinary` config.
- Produces: no new exported interface — `deleteAccount(user)` additionally removes the avatar.

- [ ] **Step 1: Write failing test** — extend the S3/S4 fixtures so the fake cloudinary records `destroy`/discard targets; after `deleteAccount` (or `DELETE /me`) for alice, assert the fake cloudinary was asked to destroy `avatarId(alice.uid)` (`insta-sohor/avatars/<uid>`). Mirror how the existing posts-image discard is asserted.
- [ ] **Step 2: Run, verify fail** (avatar not destroyed). Run: `node --import tsx --test test/accountDeletion.test.js`
- [ ] **Step 3: Implement** — at the end of `deleteAccount` (after the user doc removal), best-effort destroy the avatar: when `cloudinary` is configured, `await destroyImage(cloudinary, avatarId(uid)).catch((e) => console.error(e))`. Match the lenient, error-swallowing style of `posts.service.ts`'s `discard` (never let a cloudinary failure abort the deletion; skip silently when cloudinary is not configured). Target `avatarId(uid)` unconditionally — Cloudinary returns "not found" harmlessly if the user never set a custom avatar.
- [ ] **Step 4: Run full server suite, verify pass.** Run: `node --import tsx --test "test/*.test.js"`
- [ ] **Step 5: Commit** — "delete the user's avatar image on account deletion".

---

## Task C1: Client re-auth + confirm helpers

**Files:**
- Create: `src/features/settings/reauth.ts`
- Test: `src/features/settings/reauth.test.ts`

**Interfaces:**
- Produces:
  - `reauthMethodFor(user: User): "google" | "password" | "other"` — reads `user.providerData[].providerId` (`google.com` → `"google"`, `password` → `"password"`, else `"other"`).
  - `canConfirmDelete(input: { phrase: string; method: "google"|"password"|"other"; password: string }): boolean` — true only when `phrase.trim() === "delete"` AND (method !== "password" OR `password.length > 0`).

- [ ] **Step 1: Write failing tests** in `reauth.test.ts`: `reauthMethodFor` returns `"google"` for `providerData:[{providerId:"google.com"}]`, `"password"` for `[{providerId:"password"}]`, `"other"` for an unknown/empty provider. `canConfirmDelete`: false when phrase ≠ "delete"; true for google with phrase "delete" and empty password; false for password method with empty password; true for password method with phrase "delete" and a non-empty password.
- [ ] **Step 2: Run, verify fail.** Run: `npx vitest run src/features/settings/reauth.test.ts`
- [ ] **Step 3: Implement** the two pure functions.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** — "add account-deletion reauth and confirm helpers".

---

## Task C2: `deleteMe` API + `useDeleteAccount` mutation

**Files:**
- Create: `src/features/settings/api.ts`, `src/features/settings/queries.ts`
- Test: `src/features/settings/deleteAccount.test.ts`

**Interfaces:**
- Consumes: `api` (`@/lib/api`, Bearer-attaching client), `reauthMethodFor` (C1), `auth` singleton (`@/lib/firebase`), `firebase/auth` (`reauthenticateWithPopup`, `GoogleAuthProvider`, `reauthenticateWithCredential`, `EmailAuthProvider`, `deleteUser`), the auth context (`logOut`), and the `QueryClient`.
- Produces:
  - `deleteMe(): Promise<void>` in `api.ts` → `api("/me", { method: "DELETE" })`.
  - `useDeleteAccount()` in `queries.ts` → a mutation whose `mutationFn(args: { password?: string })` runs, in order: (1) re-auth per `reauthMethodFor(user)` — google: `reauthenticateWithPopup(user, new GoogleAuthProvider())`; password: `reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, args.password))`; (2) `deleteMe()`; (3) `deleteUser(user)`; (4) `logOut()` + `queryClient.removeQueries({ queryKey: ["private"] })` + `queryClient.clear()`. On settled, navigate home (expose via callback/return so the page handles routing).

- [ ] **Step 1: Write failing mutation tests** in `deleteAccount.test.ts`, mirroring `src/features/profile/block.test.ts` (drive with `MutationObserver`, real `QueryClient`, mocked `@/lib/api`, `firebase/auth`, `sonner`, and a stub `user`/`logOut`):
  - Google user: asserts call order — `reauthenticateWithPopup` → `api` called with `("/me", {method:"DELETE"})` → `deleteUser` → `logOut` + `removeQueries(["private"])`. `reauthenticateWithCredential` not called.
  - Password user (with a password arg): asserts `reauthenticateWithCredential` with `EmailAuthProvider.credential(email, password)` is used instead of the popup, then the same `deleteMe`/`deleteUser`/cleanup chain.
  - Re-auth rejects → `api`/`deleteUser` never called, mutation errors (nothing deleted).
- [ ] **Step 2: Run, verify fail.** Run: `npx vitest run src/features/settings/deleteAccount.test.ts`
- [ ] **Step 3: Implement** `deleteMe` and the mutation.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** — "add account-deletion API and mutation".

---

## Task C3: Settings page, delete dialog, route, nav

**Files:**
- Create: `src/features/settings/DeleteAccountDialog.tsx`, `src/features/settings/SettingsPage.tsx`
- Modify: `src/app/router.tsx`, `src/components/layout/Navbar.tsx`
- (No new unit test — tested logic lives in C1/C2; verify by typecheck + build.)

**Interfaces:**
- Consumes: `useAuth` (for the `User` + `reauthMethodFor`), `canConfirmDelete` (C1), `useDeleteAccount` (C2), `components/ui/confirm-dialog` pattern + `button` `destructive` variant, `useNavigate`.
- Produces: `/settings` private route; a **Settings** `NavLink` in the Navbar account dropdown (next to Profile); `SettingsPage` with a "Delete account" section; `DeleteAccountDialog` with a type-"delete" input, a password field shown only when `reauthMethodFor(user) === "password"`, and a destructive confirm button gated by `canConfirmDelete`, which calls the C2 mutation and navigates home on success. Surface clear error copy when re-auth is cancelled or deletion fails after the data wipe.

- [ ] **Step 1: Build** `DeleteAccountDialog` (type-to-confirm + conditional password field + gated button) wired to `useDeleteAccount`.
- [ ] **Step 2: Build** `SettingsPage` hosting the Delete-account section (leave an obvious disabled "Privacy" header stub as the home for the later phase).
- [ ] **Step 3: Add** the `privatePage("/settings", () => import("@/features/settings/SettingsPage"))` route and the Navbar **Settings** entry.
- [ ] **Step 4: Verify** — `npx tsc --noEmit` and `npx vitest run` clean; `npm run build` succeeds.
- [ ] **Step 5: Commit** — "add Settings page with delete-account flow".

---

## Notes for the executor

- Two repos: S1–S4 in `insta-sohor-server`, C1–C3 in `insta-sohor-client`. Do the server first (the client's `DELETE /me` depends on it being live).
- Release per the standing Insta Sohor deploy permission (push/PR/merge on green CI/deploy, then report). Do **not** run data migrations. Setting env/config is a separate owner ask (none needed here).
- Branch, commits, and PR text in plain English only.
