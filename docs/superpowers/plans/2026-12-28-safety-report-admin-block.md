# Insta Sohor dhap 5 — Report, Admin moderation, Block — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users report posts/comments/profiles, give the owner an admin moderation page to act on reports, and let users mutually block each other — before opening the app to outside users.

**Architecture:** Server is Express 5 + raw MongoDB driver, assembled by `createApp(deps)` (dependency injection). New `reports` module and `admin` module follow the existing `routes → service → repository → schema` pattern; block reuses the follow-graph shape on `UserDoc`. Admin is an env allowlist (`ADMIN_UIDS`) checked by a new `admin` guard. Client is React + Vite + React Query; new `reports` and `moderation` features plus a `BlockButton`, wired into existing `PostCard`, `CommentItem`, `UserPage`, `Navbar`, and the router.

**Tech Stack:** Server: Express 5, `mongodb` driver, `zod@4`, `jose`, `node --test` with in-memory `fakeCollection`. Client: React 18, Vite 6, TanStack React Query, React Hook Form + Zod, Radix UI (`dropdown-menu`, `alert-dialog`), `sonner`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-safety-report-admin-block-design.md`

## Global Constraints

- Free plans only; no new paid service.
- Server uses the **raw MongoDB driver**, not Mongoose. New collections are added to the `Collections` interface and the `collections()` factory (`name ? at(name, "reports") : at("blogPostsDB", "reports")`).
- **No email/uid ever leaves the server.** All client-facing responses follow the existing "strip identifiers, add booleans" convention (`publicDoc` / `owns`). A client never sees a uid; user-target report and block are addressed by **username**, resolved to uid server-side.
- New write routes use `auth` + `verified` guards and a DB-backed `limit(name, max, windowMs)` throttle. Admin routes use `auth` + `admin`.
- Admin is designated only by `ADMIN_UIDS` (comma-separated Firebase uids). For testability, `createApp` reads `deps.adminUids: string[]`; `src/index.ts` passes the parsed `ADMIN_UIDS` env. Only the boolean `isAdmin` is ever sent to a client.
- UI copy in English, matching the current app. Reuse existing UI components (`dropdown-menu`, `alert-dialog`, `confirm-dialog`, `button`, `sonner`).
- Block is **mutual invisibility**, enforced server-side. Moderation reads **bypass** the hidden-set filter.

## Review Focus

- **Admin guard rejects non-admins and anonymous callers on every `/admin` endpoint** — a verified non-admin and a tokenless request must both get 403/401, not data. (Task 1, Task 4 tests.)
- **Self-report / self-block rejected** — reporting or blocking your own post/comment/profile returns 4xx, not a stored row. (Task 3, Task 7 tests.)
- **Duplicate report is idempotent** — the same reporter reporting the same target twice while a report is `open` does not create a second row. (Task 3 test.)
- **Admin delete cleans storage against the author, not the admin** — deleting a reported post as admin frees the author's Cloudinary image (asserted via the fake cloudinary `destroyed` list) and does not 403 on ownership. (Task 4 test.)
- **A blocked user is filtered from every read path, both directions** — all-feed, following-feed, search, post detail, user-posts, comments, and public profile each hide a user the viewer blocked AND a user who blocked the viewer; logged-out browsing is unchanged. (Task 8, Task 9 tests.)

---

## Task 1: Admin notion — `ADMIN_UIDS`, `admin` guard, `me.isAdmin` (server)

**Files:**
- Modify: `src/config/env.ts` (parse `ADMIN_UIDS`)
- Modify: `src/middleware/auth.ts` (add `admin` guard)
- Modify: `src/app.ts` (pass `deps.adminUids` into `authMiddleware`; hand admin uids to `usersService`)
- Modify: `src/index.ts` (pass parsed env `ADMIN_UIDS` as `adminUids`)
- Modify: `src/modules/users/users.service.ts` (`me()` returns `isAdmin`)
- Test: `test/admin.test.js` (new)

**Interfaces:**
- Produces: `authMiddleware(verifyToken, adminUids?: string[])` now returns `{ auth, optionalAuth, verified, admin }`; `admin: RequestHandler` → 403 unless `req.user?.uid ∈ adminUids`. `createApp` accepts `deps.adminUids?: string[]`. `GET /me` response gains `isAdmin: boolean`.

- [ ] **Step 1: Write the failing test** in `test/admin.test.js`. Set up `createApp` with `adminUids: ["uid-alice"]` (copy the `beforeEach` harness from `test/app.test.js`, adding `adminUids`).

```js
test("me reports admin status from the allowlist", async () => {
  assert.equal((await call("GET", "/me", { as: "alice" })).body.isAdmin, true);
  assert.equal((await call("GET", "/me", { as: "bob" })).body.isAdmin, false);
});
```

- [ ] **Step 2: Run to verify it fails.** Run: `npm test`. Expected: FAIL (`isAdmin` undefined).
- [ ] **Step 3:** In `src/config/env.ts` add `export const ADMIN_UIDS = (env.ADMIN_UIDS || "").split(",").map(s => s.trim()).filter(Boolean);`. In `src/middleware/auth.ts` change the signature to `authMiddleware(verifyToken, adminUids: string[] = [])` and add `const admin: RequestHandler = (req,_res,next) => { if (!req.user || !adminUids.includes(req.user.uid)) throw new HttpError(403, "Admins only"); next(); };` returned alongside the others. In `src/app.ts`, `authMiddleware(deps.verifyToken, deps.adminUids ?? [])` and pass `deps.adminUids ?? []` to `usersService`. In `src/index.ts`, include `adminUids: ADMIN_UIDS` in deps. In `users.service.ts`, make `me()` return `{ ...profile(user), isAdmin: adminUids.includes(user.uid) }` (thread `adminUids` into `usersService`).
- [ ] **Step 4: Run to verify it passes.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "Jobs/Insta: admin allowlist guard and me.isAdmin"` *(use a descriptive message; keep the repo's style)*.

---

## Task 2: Reports collection, types, schema, repository (server)

**Files:**
- Modify: `src/db/types.ts` (add `ReportDoc`)
- Modify: `src/db/collections.ts` (add `reports` to interface + factory)
- Create: `src/modules/reports/reports.schema.ts`
- Create: `src/modules/reports/reports.repository.ts`
- Test: covered via Task 3 (repository exercised through the route)

**Interfaces:**
- Produces: `ReportDoc` (see spec §B). `reportSchema` (zod) validating `{ targetType: "post"|"comment"|"user", targetId: string, reason: "spam"|"harassment"|"nudity"|"other", note?: string (<=500) }`. `reportsRepository(col)` → `{ findOpen(reporterUid, targetType, targetId), create(doc), openGroupedByTarget(), markActioned(targetType, targetId, adminUid), dismiss(id, adminUid) }`.

- [ ] **Step 1:** Add `ReportDoc` to `src/db/types.ts` with fields from spec §B (`reporterUid, targetType, targetId, reason, note?, status, createdAt, resolvedAt?, resolvedBy?`).
- [ ] **Step 2:** Add `reports: Collection<ReportDoc>` to `Collections` and `reports: name ? at(name, "reports") : at("blogPostsDB", "reports")` to the factory. Add `reports: fakeCollection()` to every test harness `db` object (`test/app.test.js`, `test/admin.test.js`, and any new test file's `beforeEach`).
- [ ] **Step 3:** Write `reports.schema.ts` with `reportSchema` (zod) per the Interfaces block.
- [ ] **Step 4:** Write `reports.repository.ts` exposing the methods above. `openGroupedByTarget()` groups `status:"open"` rows by `(targetType, targetId)` → `{ targetType, targetId, count, reasons: string[], reportIds: string[], firstAt, lastAt }`, newest-last-report first (aggregate or in-memory group; `fakeCollection` supports `find().toArray()` — group in JS).
- [ ] **Step 5: Commit.**

---

## Task 3: Report creation route — `POST /reports` (server)

**Files:**
- Create: `src/modules/reports/reports.service.ts`
- Create: `src/modules/reports/reports.routes.ts`
- Modify: `src/app.ts` (mount `app.use("/reports", reportsRoutes(reportsService(...), guards, limit))`)
- Test: `test/reports.test.js` (new)

**Interfaces:**
- Consumes: `reportsRepository` (Task 2), `postsService`/`commentsService` lookups and `usersService.byUsername` for target validation.
- Produces: `POST /reports` (`auth`+`verified`, `limit("report", 20, 600000)`), body `reportSchema`. Validates target exists; for `targetType:"user"`, `targetId` arrives as a **username** and is resolved to the target's uid before storing. Rejects self-report (reporter owns the post/comment, or is the target user). Idempotent: if `findOpen` returns a row, return it instead of inserting. Response `{ ok: true }`.

- [ ] **Step 1: Write failing tests** in `test/reports.test.js`:

```js
test("a verified user can report another user's post", async () => {
  const id = await createPost("alice");
  const res = await call("POST", "/reports", { as: "bob", body: { targetType: "post", targetId: id, reason: "spam" } });
  assert.equal(res.status, 201); assert.equal(res.body.ok, true);
});
test("reporting your own post is rejected", async () => {
  const id = await createPost("alice");
  assert.equal((await call("POST", "/reports", { as: "alice", body: { targetType: "post", targetId: id, reason: "spam" } })).status, 400);
});
test("reporting the same target twice while open does not duplicate", async () => {
  const id = await createPost("alice");
  const body = { targetType: "post", targetId: id, reason: "spam" };
  await call("POST", "/reports", { as: "bob", body });
  await call("POST", "/reports", { as: "bob", body });
  // asserted via the admin list in Task 4: count stays 1
});
test("reporting a non-existent post 404s", async () => {
  assert.equal((await call("POST", "/reports", { as: "bob", body: { targetType: "post", targetId: new ObjectId().toString(), reason: "spam" } })).status, 404);
});
```

- [ ] **Step 2: Run to verify fail.** Run: `npm test`. Expected: FAIL (route 404s / not mounted).
- [ ] **Step 3:** Implement `reports.service.ts` (`report(input, user)` doing validate → resolve username→uid for user targets → self-check → dedupe → create) and `reports.routes.ts` (one `POST /`), then mount in `app.ts` with the `limit`. Return 201 `{ ok: true }`.
- [ ] **Step 4: Run to verify pass.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.**

---

## Task 4: Admin moderation — grouped list, dismiss, privileged delete (server)

**Files:**
- Create: `src/modules/admin/admin.service.ts`
- Create: `src/modules/admin/admin.routes.ts`
- Modify: `src/modules/posts/posts.service.ts` (factor a privileged delete)
- Modify: `src/modules/comments/comments.service.ts` (factor a privileged delete)
- Modify: `src/app.ts` (mount `app.use("/admin", adminRoutes(adminService(...), guards))`)
- Test: `test/admin.test.js` (extend)

**Interfaces:**
- Consumes: `reportsRepository`, `postsService`, `commentsService`, `usersService`, `authorsService` (for previews).
- Produces:
  - `GET /admin/reports?status=open` (`auth`+`admin`) → `{ targets: [{ targetType, targetId, count, reasons, preview, reportIds }] }`, previews built from **unfiltered** reads (ignore the block hidden-set). Preview shape: post → `{ text, image, author }`; comment → `{ comment, author }`; user → `{ username, name, photo }`.
  - `POST /admin/reports/:id/dismiss` (`auth`+`admin`) → marks that report `dismissed`.
  - `DELETE /admin/reports/:targetType/:targetId/content` (`auth`+`admin`) → for `post`/`comment`, calls the **privileged delete** (below) then `markActioned`; for `user`, 400 "Use dismiss for a reported profile".
  - `postsService.removeAsAdmin(id)` and `commentsService.removeAsAdmin(id)`: the existing cascade WITHOUT the `own()` ownership check, and with the photo discard keyed off the **post author's `authorUid`** (not the caller), so the author's Cloudinary image is freed. Refactor the current `remove()` to share the cascade with `removeAsAdmin()`.

- [ ] **Step 1: Write failing tests** (extend `test/admin.test.js`, `adminUids:["uid-alice"]`):

```js
test("admin endpoints reject non-admins and anonymous", async () => {
  for (const as of [undefined, "bob"]) {
    const r = await call("GET", "/admin/reports", as ? { as } : {});
    assert.ok(r.status === 401 || r.status === 403);
  }
});
test("grouped list collapses duplicate reports to one target with count", async () => {
  const id = await createPost("bob");
  const body = { targetType: "post", targetId: id, reason: "spam" };
  await call("POST", "/reports", { as: "carol-verified-or-other", body }); // use an existing verified reporter
  const list = (await call("GET", "/admin/reports", { as: "alice" })).body.targets;
  assert.equal(list.length, 1); assert.equal(list[0].count >= 1, true); assert.ok(list[0].preview.text !== undefined);
});
test("admin delete removes the post, frees the author's image, and 200s", async () => {
  const id = await createPost("bob"); // bob is the author; alice is admin
  // give the post an image via the create path used elsewhere, or assert destroyed on a post that has one
  const r = await call("DELETE", `/admin/reports/post/${id}/content`, { as: "alice" });
  assert.equal(r.status, 200);
  assert.equal((await call("GET", `/allposts/${id}`)).status, 404);
  // if the post had an image: assert destroyed includes the author's public_id
});
test("deleting a reported user target is refused (use dismiss)", async () => {
  assert.equal((await call("DELETE", `/admin/reports/user/uid-bob/content`, { as: "alice" })).status, 400);
});
```

*(Adjust reporter identity to a verified non-owner that exists in the harness `users` map; add one if needed.)*

- [ ] **Step 2: Run to verify fail.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3:** Refactor `posts.service.ts` to extract the cascade into a shared helper and add `removeAsAdmin(id)` (no ownership check; `discard(post.image, post.authorUid)`); same for `comments.service.ts`. Implement `admin.service.ts` + `admin.routes.ts`; mount in `app.ts`.
- [ ] **Step 4: Run to verify pass.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.**

---

## Task 5: Client — report feature + triggers (client repo)

**Files (in `insta-sohor-client`):**
- Create: `src/features/reports/api.ts`, `src/features/reports/queries.ts`, `src/features/reports/ReportDialog.tsx`
- Modify: `src/features/posts/PostCard.tsx` (⋯ menu → Report post, when `!post.isMine`)
- Modify: `src/features/comments/CommentItem.tsx` (⋯ → Report comment, when `!comment.isMine`)
- Modify: `src/features/profile/UserPage.tsx` (Report user, when `!isMe`)
- Test: follow the repo's existing vitest + Testing Library component-test pattern

**Interfaces:**
- Consumes: `api<T>` from `src/lib/api.ts`.
- Produces: `reportTarget(input: { targetType: "post"|"comment"|"user"; targetId: string; reason: Reason; note?: string }): Promise<{ ok: true }>` → `POST /reports`. `useReport()` React Query mutation (toast on success/error via `sonner`). `<ReportDialog targetType targetId trigger />` — reason radio group (spam/harassment/nudity/other) + optional note, submits via `useReport`.

- [ ] **Step 1: Write a failing component test** for `ReportDialog`: opening it, selecting a reason, submitting calls `reportTarget` with the given `targetType`/`targetId`/`reason` and shows a success toast (mock the api module). Name: `report dialog submits the chosen reason`.
- [ ] **Step 2: Run to verify fail.** Run: `npm test` (client). Expected: FAIL.
- [ ] **Step 3:** Implement `api.ts`, `queries.ts`, `ReportDialog.tsx` (Radix `alert-dialog`/`dialog` + `button` + radios). Wire a `dropdown-menu` "⋯" with a "Report post" item into `PostCard`'s header (guard `!post.isMine`); a "Report comment" item into `CommentItem` (guard `!comment.isMine`); a "Report user" control into `UserPage` (guard `!isMe`). For user targets, pass `targetId = username`.
- [ ] **Step 4: Run to verify pass.** Run: `npm test` (client). Expected: PASS. Also `npm run typecheck`.
- [ ] **Step 5: Commit** (client repo).

---

## Task 6: Client — admin moderation page + navbar + `me.isAdmin` (client repo)

**Files (in `insta-sohor-client`):**
- Create: `src/features/moderation/api.ts`, `src/features/moderation/queries.ts`, `src/features/moderation/AdminPage.tsx`
- Modify: `src/app/router.tsx` (add `privatePage` route `/admin`)
- Modify: `src/components/Navbar.tsx` (account dropdown shows "Admin" when `me.isAdmin`)
- Modify: the `me` query/type (wherever `GET /me` is typed) to include `isAdmin: boolean`
- Test: existing client test pattern

**Interfaces:**
- Consumes: `me.isAdmin`, admin endpoints from Task 4.
- Produces: `listReports()`, `dismissReport(id)`, `deleteReportedContent(targetType, targetId)` in `moderation/api.ts`; matching React Query hooks. `AdminPage` renders grouped targets with preview, reason chips, count, and actions: **Delete content** (post/comment, via `confirm-dialog`) + **Dismiss**; user targets show a profile link + "ban comes later" note. Page also guards on `me.isAdmin` client-side (server is the real gate).

- [ ] **Step 1: Write a failing test**: `AdminPage` renders a post target's preview and, on "Delete content" confirm, calls `deleteReportedContent("post", id)` (mock api). Name: `admin page deletes a reported post on confirm`.
- [ ] **Step 2: Run to verify fail.** Expected: FAIL.
- [ ] **Step 3:** Add `isAdmin` to the me type; implement moderation `api.ts`/`queries.ts`/`AdminPage.tsx`; add the `/admin` `privatePage` route; add the Navbar "Admin" link gated on `me.isAdmin`.
- [ ] **Step 4: Run to verify pass.** Run: `npm test` + `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

---

## Task 7: Block — repository, `UserDoc.blocking`, block routes, mutual unfollow (server)

**Files:**
- Modify: `src/db/types.ts` (`blocking?: string[]` on `UserDoc`)
- Modify: `src/modules/users/users.repository.ts` (`block`, `unblock`, `blockedByOrBlocking`)
- Modify: `src/modules/users/users.service.ts` (`setBlock(username, block, user)` → mutual unfollow)
- Modify: `src/modules/users/users.routes.ts` (`PUT`/`DELETE /users/:username/block`)
- Test: `test/block.test.js` (new)

**Interfaces:**
- Produces: `usersRepository.block(uid, targetUid)` (`$addToSet blocking`), `unblock(uid, targetUid)` (`$pull`), `blockedByOrBlocking(uid): Promise<string[]>` (union of `(await findByUid(uid))?.blocking ?? []` and the uids from `find({ blocking: uid })`). `PUT/DELETE /users/:username/block` (`auth`+`verified`), rejecting self-block; on block, also `unfollow(me, target)` and `unfollow(target, me)`. Response `{ blocking: boolean }`.

- [ ] **Step 1: Write failing tests** in `test/block.test.js`:

```js
test("blocking rejects blocking yourself", async () => {
  await call("GET", "/me", { as: "alice" }); // ensure profile
  // alice's own username — set one first via PATCH /me, then:
  // assert.equal((await call("PUT", `/users/${aliceUsername}/block`)).status, 400)
});
test("blocking removes any follow in both directions", async () => {
  // alice follows bob and bob follows alice (set usernames + follow), then alice blocks bob
  // assert alice.following has no bob and bob.following has no alice
});
test("block then unblock toggles state", async () => {
  // PUT block -> { blocking: true }; DELETE -> { blocking: false }
});
```

*(Set usernames via `PATCH /me` and follows via the existing `/users/:username/follow` routes in setup.)*

- [ ] **Step 2: Run to verify fail.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3:** Add `blocking?` to `UserDoc`; implement repository methods; `setBlock` in the service (resolve username→uid, self-check, block/unblock, mutual unfollow); add the two routes.
- [ ] **Step 4: Run to verify pass.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.**

---

## Task 8: Block enforcement — posts feeds, detail, user posts (server)

**Files:**
- Modify: `src/modules/posts/posts.service.ts` (apply hidden-set `$nin` on `authorUid`)
- Modify: `src/app.ts` if a `hidden(uid)` callback needs wiring (mirror the `followedBy` closure)
- Test: `test/block.test.js` (extend)

**Interfaces:**
- Consumes: `usersRepository.blockedByOrBlocking` via a `hidden = (uid) => blockedByOrBlocking(uid)` closure passed into `postsService` (mirror how `followedBy` is passed).
- Produces: `GET /allposts` (all, `?feed=following`, `search`), `GET /allposts/:id`, `GET /users/:username/posts` all exclude posts whose `authorUid` is in the viewer's hidden set. Logged-out viewers (no `req.user`) have an empty hidden set — unchanged behavior.

- [ ] **Step 1: Write failing tests** (extend `test/block.test.js`):

```js
test("a blocked author's posts vanish from the all-posts feed for both sides", async () => {
  // bob posts; alice blocks bob
  // alice's GET /allposts omits bob's post; bob's GET /allposts omits alice's posts too (mutual)
});
test("a blocked author's single post 404s for the blocker", async () => {
  // alice GET /allposts/<bobPostId> -> 404 after blocking bob
});
test("logged-out feed still shows everyone", async () => {
  // no auth -> bob's post present even though alice blocked him
});
```

- [ ] **Step 2: Run to verify fail.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3:** Thread a `hidden(uid)` closure into `postsService`; compute the viewer's hidden set in the list/detail/user-posts paths and add `authorUid: { $nin: hidden }` (and 404 the detail when the author is hidden). Keep it empty for anonymous viewers.
- [ ] **Step 4: Run to verify pass.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.**

---

## Task 9: Block enforcement — comments, public profile, interaction guards (server)

**Files:**
- Modify: `src/modules/comments/comments.service.ts` (filter hidden authors from list; block interaction)
- Modify: `src/modules/users/users.service.ts` (`publicProfile` returns a blocked state; follow rejects a hidden target)
- Test: `test/block.test.js` (extend)

**Interfaces:**
- Produces: `GET /comment?postId=` omits comments whose `authorUid` is hidden for the viewer. `GET /users/:username` returns `{ blocked: true }` (identifier-free) instead of the full profile when the target is in the viewer's hidden set. `PUT /users/:username/follow` and the like/comment writes reject a hidden target (400/404).

- [ ] **Step 1: Write failing tests** (extend `test/block.test.js`):

```js
test("blocked author's comments are hidden from the blocker", async () => {
  // bob comments on a post; after alice blocks bob, alice's GET /comment?postId= omits it
});
test("a blocked user's public profile returns a blocked state", async () => {
  // alice GET /users/<bobUsername> -> body.blocked === true, no posts
});
test("you cannot follow someone you've blocked", async () => {
  // alice blocks bob, then PUT follow -> 4xx
});
```

- [ ] **Step 2: Run to verify fail.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3:** Filter hidden authors in `comments.service` list; in `publicProfile`, short-circuit to `{ blocked: true }` when hidden; reject follow/like/comment against a hidden target.
- [ ] **Step 4: Run to verify pass.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.**

---

## Task 10: Client — block button + blocked profile state (client repo)

**Files (in `insta-sohor-client`):**
- Create: `src/features/profile/BlockButton.tsx`
- Modify: `src/features/profile/api.ts`, `src/features/profile/queries.ts` (block/unblock)
- Modify: `src/features/profile/UserPage.tsx` (BlockButton next to Follow; render blocked state)
- Modify: the public-profile type to allow `{ blocked: true }`
- Test: existing client test pattern

**Interfaces:**
- Consumes: `PUT/DELETE /users/:username/block`, the `{ blocked: true }` profile response.
- Produces: `blockUser(username)`, `unblockUser(username)` in `profile/api.ts`; `useBlock`/`useUnblock` hooks invalidating the feed and this profile's queries. `<BlockButton username blocking />` with a confirm step before blocking. `UserPage`: when the profile response is `{ blocked: true }`, show "You blocked this user — Unblock" instead of posts.

- [ ] **Step 1: Write a failing test**: clicking Block on `UserPage` (confirm) calls `blockUser(username)` and the view switches to the blocked state (mock api). Name: `blocking a user from their profile shows the blocked state`.
- [ ] **Step 2: Run to verify fail.** Expected: FAIL.
- [ ] **Step 3:** Implement `BlockButton`, profile `api`/`queries` block/unblock, the blocked-state rendering, and the type change.
- [ ] **Step 4: Run to verify pass.** Run: `npm test` + `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

---

## Notes for the executor

- Two repos: Tasks 1–4 and 7–9 are in `insta-sohor-server`; Tasks 5, 6, 10 are in `insta-sohor-client`. Commit in the repo each task touches.
- Server tests: copy the `beforeEach` harness from `test/app.test.js`; **add `reports: fakeCollection()` to every `db` object and `adminUids` where admin behavior is tested**. The `as` token equals the user key in the `users` map; add verified non-owner reporters to that map as needed.
- Keep responses identifier-free; when in doubt, mirror `publicDoc`.
- `ADMIN_UIDS` in Vercel env is a deploy-time security-config step the owner authorizes separately (not part of these commits).
- Release per the standing Insta Sohor deploy permission: push, PR, merge on green CI, deploy, then report. Data deletion/migrations/security-config still need a separate ask.
