# User Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in user find other users by username or display name from a navbar search box and open their profiles.

**Architecture:** Server adds `GET /users?q=` (repository → service → route) returning the public profile shape, block-filtered and paginated, using an escaped case-insensitive `$regex` over `username` and `name`. Client adds a `search` feature (fetch + `useQuery` hook) and a `NavbarSearch` dropdown. No new DB index (regex scan is fine at current scale).

**Tech Stack:** Server — Express 5, raw MongoDB driver, `node:test` + `test/fakeCollection.js`. Client — React 18, Vite, TanStack React Query, Firebase Auth, vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-user-search-design.md`

## Global Constraints
- Only the public profile shape leaves the server: `{ username, name, photo, bio, createdAt }`. Never `email` or `uid`.
- Search is signed-in only: route behind `auth` + a `limit("userSearch", …)` rate-limit.
- Reuse the post-search escaping verbatim: `term.trim().slice(0, 200).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")`, then `{ $regex: literal, $options: "i" }` (`posts.service.ts:25-29`).
- Minimum query length is **2** trimmed characters; below it, return `{ users: [], total: 0 }` without querying.
- Default limit **10**, max **20**; page via the existing `wholeNumber` helper (`lib/http.ts`).
- Block filtering is both-directional via `blockedByOrBlocking(uid)` (`users.repository.ts:40-44`); the searcher is excluded from their own results.
- Only users with a username are returned (`username: { $type: "string" }`) — this also excludes unverified accounts.
- Client tests are logic/mutation-layer only (no jsdom / Testing Library): test fetch + hook, not the dropdown DOM.
- Branch from `main`. Commits/branch/PR text in plain English only.

## Review Focus
- **Regex metacharacters in `q`** (`.*`, `(`, `[`): must be escaped to literal, never crash or match-all — US2 test asserts a metachar term matches literally, not everything.
- **Short / empty / whitespace-only `q`**: returns empty without touching the DB — US2 test asserts no query runs and result is empty for `" "` and `"a"`.
- **Blocked in either direction**: excluded from results — US1 test (repo) and US3 test (route) assert a blocked-both-ways user does not appear.
- **Username-less / unverified docs**: excluded by `$type:"string"` — US1 test asserts a doc with no `username` never matches.
- **Self**: the searcher never appears in their own results — US1 + US3 tests assert the viewer's own uid is excluded.

## File Structure
- Server create: none (all additions land in existing files).
- Server modify: `test/fakeCollection.js` (US1), `src/modules/users/users.repository.ts` (US1), `src/modules/users/users.service.ts` (US2), `src/modules/users/users.routes.ts` (US3), `src/middleware/rateLimit.ts` usage only (US3, no edit if `limit` is generic).
- Server test: `test/userSearch.test.js` (US1–US3), plus `$or`/`$type` cases in the existing fake's test if one exists, else inline in `test/userSearch.test.js`.
- Client create: `src/features/search/api.ts`, `src/features/search/queries.ts`, `src/components/layout/NavbarSearch.tsx`, `src/features/search/userSearch.test.ts` (US4).
- Client modify: `src/components/layout/Navbar.tsx` (US5).

---

## Task US1: Repository search + fake `$or`/`$type` support

**Files:**
- Modify: `test/fakeCollection.js`, `src/modules/users/users.repository.ts`
- Test: `test/userSearch.test.js`

**Interfaces:**
- Consumes: `Collections["users"]`, `UserDoc`.
- Produces: `usersRepository(...).searchByUsernameOrName({ pattern, hidden, viewerUid, skip, limit }): Promise<{ found: UserDoc[]; total: number }>` where `pattern` is the already-escaped literal. Filter: `{ username: { $type: "string" }, $or: [ { username: { $regex: pattern, $options: "i" } }, { name: { $regex: pattern, $options: "i" } } ], uid: { $nin: [...hidden, viewerUid] } }`, sorted `{ username: 1 }`, with `skip`/`limit`, and `total` from `countDocuments` of the same filter.

- [ ] **Step 1: Extend the fake** — in `test/fakeCollection.js`, add matcher support for `$or` (an array of sub-filters; a doc matches if ANY sub-filter matches) and `$type: "string"` (field value is a string). Keep existing `$regex`/`$options`/`$in`/`$nin`/`sort`/`skip`/`limit` behavior.

- [ ] **Step 2: Write the failing tests** in `test/userSearch.test.js` (repo-level, using the fake):

```
test "searchUsers matches on username and on name": seed alice(username:"alice",name:"Alice A"), bob(username:"bob",name:"Bobby"), carol(no username). pattern "bob" → [bob]; pattern "alice" → [alice]; pattern "bob" also matches a doc whose NAME contains bob.
test "searchUsers excludes username-less docs": pattern matching carol's name returns [] because carol has no username ($type).
test "searchUsers excludes hidden uids and the viewer": hidden:[bob.uid], viewerUid:alice.uid, pattern "" matching all → excludes bob and alice.
test "searchUsers paginates and reports total": seed 3 matches, limit 2 skip 0 → found.length 2, total 3.
```

- [ ] **Step 3: Run tests, verify they fail** — `node --import tsx --test test/userSearch.test.js`. Expected: FAIL (method undefined / fake lacks `$or`).

- [ ] **Step 4: Implement** `searchByUsernameOrName(opts)` in `users.repository.ts` per the Produces signature.

- [ ] **Step 5: Run tests, verify pass.**

- [ ] **Step 6: Commit** (`git add test/fakeCollection.js src/modules/users/users.repository.ts test/userSearch.test.js`).

---

## Task US2: `usersService.searchUsers`

**Files:**
- Modify: `src/modules/users/users.service.ts`
- Test: `test/userSearch.test.js` (extend)

**Interfaces:**
- Consumes: US1 `usersRepository.searchByUsernameOrName`, `blockedByOrBlocking` (`users.repository.ts:40`), the existing public-profile mapper (`users.service.ts:15-21`), `wholeNumber` (`lib/http.ts`).
- Produces: `usersService(...).searchUsers(viewer: AuthUser & { uid: string }, query: { q?: unknown; page?: unknown; limit?: unknown }): Promise<{ users: PublicProfile[]; total: number }>`. Trims `q`; if `< 2` chars returns `{ users: [], total: 0 }` without calling the repo. Escapes with the shared literal rule. Computes `hidden = blockedByOrBlocking(viewer.uid)`. `page = wholeNumber(query.page, 1, 10000)`, `limit = wholeNumber(query.limit, 10, 20)`, `skip = (page-1)*limit`. Maps each `found` doc with the public mapper. Returns `{ users, total }`.

- [ ] **Step 1: Write the failing tests** (service-level, fake-backed; inject a stub/real repo):

```
test "searchUsers returns empty and does not query for short input": q "a" and q " " → {users:[],total:0}; assert repo.searchByUsernameOrName was NOT called (spy).
test "searchUsers escapes regex metacharacters": seed user name "a.b" and user name "axb". q "a.b" → matches only "a.b", not "axb".
test "searchUsers excludes blocked-both-ways and self": alice blocks bob; q matching all verified users → users excludes bob and alice; emits public shape only (no email, no uid).
test "searchUsers caps and reports total": seed 15 matches, default limit → users.length 10, total 15.
```

- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** `searchUsers` per Produces. Build the escaped literal once; pass to repo as `pattern`.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

---

## Task US3: `GET /users?q=` route + rate limit

**Files:**
- Modify: `src/modules/users/users.routes.ts`
- Test: `test/userSearch.test.js` (extend, integration via `createApp`/`call`)

**Interfaces:**
- Consumes: US2 `usersService.searchUsers`, `auth` + `limit` middleware (`middleware/auth.ts`, `middleware/rateLimit.ts`), `currentUser(req)`.
- Produces: `GET /users?q=&page=&limit=` on `usersRoutes.get("/")`, behind `[auth, limit("userSearch", <max>, <windowMs>)]`. Handler: `res.json(await users.searchUsers(currentUser(req), req.query))`. 200 `{ users, total }`. No new path collides with `/users/:username`.

- [ ] **Step 1: Write the failing integration tests** (mirror the existing `createApp`/`call` harness, tokens alice/bob verified, carol unverified):

```
test "GET /users?q= returns matching verified users as alice": bob has username → results include bob (public shape), 200 {users,total}.
test "GET /users requires auth": no token → 401.
test "GET /users excludes the caller and blocked users": alice blocks bob; q matching all → neither alice nor bob present.
test "GET /users omits username-less/unverified accounts": carol (no username) never appears.
```

- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** the route. Pick `max`/`windowMs` consistent with other limited actions (e.g. 60/60000); the implementer may align to an existing limiter's numbers.
- [ ] **Step 4: Run the whole server suite** — `node --import tsx --test test/*.test.js`. Expected: all pass (no collision with `/:username`).
- [ ] **Step 5: Commit.**

---

## Task US4: Client fetch + `useUserSearch` hook

**Files:**
- Create: `src/features/search/api.ts`, `src/features/search/queries.ts`, `src/features/search/userSearch.test.ts`

**Interfaces:**
- Consumes: `api` (`@/lib/api`), `useAuth`/viewer-uid pattern and `keepPreviousData` as used by `usePostList` (`features/posts/queries.ts`).
- Produces:
  - `fetchUserSearch(q: string, page = 1): Promise<{ users: PublicUser[]; total: number }>` → `api(\`/users?\${new URLSearchParams({ q, page: String(page) })}\`)`. `PublicUser = { username: string; name: string; photo?: string; bio?: string; createdAt: string }` (reuse the existing profile type if one matches).
  - `useUserSearch(q: string)` → `useQuery({ queryKey: ["users","search", viewer, q], queryFn: () => fetchUserSearch(q), enabled: q.trim().length >= 2, placeholderData: keepPreviousData })`, `viewer = uid ?? "guest"`.

- [ ] **Step 1: Write the failing tests** (`userSearch.test.ts`, logic-only; mock `@/lib/api`):

```
test "useUserSearch is disabled below 2 chars": render the hook with q "a" via a real QueryClient; assert fetchUserSearch/api is never called.
test "useUserSearch fetches with q and page when enabled": q "bob" → api called once with a path containing q=bob and page=1.
test "fetchUserSearch encodes the query string": q "a b&c" → api path is URL-encoded.
```
Mirror the existing hook test style (real `QueryClient`, mocked `@/lib/api`); if the repo tests hooks via a helper, reuse it.

- [ ] **Step 2: Run, verify fail** — `npx vitest run src/features/search/userSearch.test.ts`.
- [ ] **Step 3: Implement** `api.ts` and `queries.ts`.
- [ ] **Step 4: Run, verify pass**, plus `npx tsc --noEmit`.
- [ ] **Step 5: Commit.**

---

## Task US5: `NavbarSearch` dropdown + navbar wiring

**Files:**
- Create: `src/components/layout/NavbarSearch.tsx`
- Modify: `src/components/layout/Navbar.tsx`

**Interfaces:**
- Consumes: US4 `useUserSearch`, `useDebounced` (`@/lib/useDebounced`, 300ms), `Input` (`components/ui/field.tsx`), `Avatar` (`components/ui/avatar.tsx`), `Link` to `/u/:username`.
- Produces: `NavbarSearch` component rendering a `type="search"` input; `const debounced = useDebounced(term.trim(), 300); const { data, isFetching } = useUserSearch(debounced);` and a results dropdown of rows (`<Avatar src={photo} name={name} /> {name} @{username}`), each `<Link to={\`/u/\${username}\`}>`. States: idle (`debounced.length < 2`), loading, no-results (`data.users.length === 0`), results. Closes on select, outside-click, and Esc. Placed in `Navbar.tsx` between the logo and the right-hand controls on desktop, and reachable on mobile (menu entry or expanding icon), clearly distinct from the feed's post-search box.

- [ ] **Step 1:** Build `NavbarSearch.tsx` per Produces (UI; logic already tested in US4). Use existing UI primitives; no new design system.
- [ ] **Step 2:** Wire it into `Navbar.tsx` at the placement above.
- [ ] **Step 3: Verify** — `npx tsc --noEmit`, `npx vitest run` (all green), `npm run build`. Manually confirm the dropdown renders and a row navigates to the profile (note: manual, not automated — logic layer is covered by US4).
- [ ] **Step 4: Commit.**

---

## Notes for the executor
- Two repos: US1–US3 in `insta-sohor-server`, US4–US5 in `insta-sohor-client`. Server first (the client hook needs the endpoint live to smoke-test).
- Release per the standing Insta Sohor deploy permission (push/PR, then report) — do **not** merge the PRs.
- account-deletion (open PRs #9/#10) also touches the users module; this plan only adds to it, so conflicts are trivial. If account-deletion merges first, rebase.
