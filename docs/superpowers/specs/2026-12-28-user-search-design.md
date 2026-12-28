# User Search — Design (dhap 7)

**Status:** approved 2026-12-28.

## Intent / why
Insta Sohor is a social app; its graph only grows if people can find each other. Today there is no way to look up another user — you can only reach a profile by clicking an author on a post. User search closes that gap: a signed-in user types a name or handle and opens the matching profile (and from there, follows). This is dhap 7, after account-deletion (dhap 6, in review).

## Goals
- A signed-in user can search other users by **username** or **display name** and open their profile.
- Results appear as a **live, debounced dropdown** from a search box in the navbar; each row links to `/u/:username`.
- Blocking is respected in **both** directions; the searcher never appears in their own results.
- Only users with an openable profile (a set `username`) are returned.

## Non-goals
- Post search (already exists at `GET /allposts?search=`).
- Relevance ranking, fuzzy/typo tolerance, or `$text`/full-text infrastructure.
- Guest/anonymous search.
- A dedicated full-page results view — dropdown only for v1 (a `/search` page is a possible fast-follow).
- Acting (follow/block) from the dropdown — rows only navigate to the profile.

## Anti-goals (failure even if it "works")
- Surfacing unverified or profile-less accounts (they have no page to open).
- Letting a blocked user and their blocker find each other while signed in.
- Leaking `email` or `uid` — only the public profile shape leaves the server.
- A search that is a cheap scraping vector or a visibly slow full scan.

## Constraints (from the code)
- Server: Express 5 + raw MongoDB driver, **no Firebase Admin SDK**. No text index or `name` index exists; v1 uses an escaped, case-insensitive `$regex` (acceptable at current scale). Reuse the post-search escaping (`posts.service.ts` `postFilter`: trim, cap length, escape regex metachars).
- Public profile shape only: `{ username, name, photo, bio, createdAt }` (`users.service.ts`).
- The rate limiter keys on `currentUser(req).email`, so it only works **after `auth`** → search is signed-in-only, which also lets us rate-limit it.
- `name` defaults to the email local part, but the public profile page already shows `name`, so matching `name` in search exposes nothing that isn't already public. Matching both fields is safe.
- Test fake `test/fakeCollection.js` supports `$regex/$in/$nin/sort/skip/limit` but **not `$or` or `$type`** → it must be extended.
- Client tests are logic/mutation-layer only (no jsdom / Testing Library) → test the fetch + query hook, not the dropdown DOM.
- Branch from current `main`. The open account-deletion PRs (#9 server / #10 client) also touch the users module, but search only **adds** a repository method + route + client feature, so conflicts are trivial; rebase if account-deletion lands first.

## Approaches considered
1. **Navbar inline dropdown (chosen).** Instagram-like, immediate, fits the app's social feel. Costs a bit more client UI (popover, outside-click/Esc, states).
2. Dedicated `/search` page reached from a navbar icon. Simpler and rock-solid, but an extra click and less live. Deferred as a possible fast-follow.
3. Fetch a user list and filter client-side. Rejected — does not scale and exposes the whole directory.

## Decided design

### Server
- Route: `usersRoutes.get("/")` → **`GET /users?q=&page=&limit=`**, mounted at `/users` (no collision with `/users/:username`). Middleware: **`auth`** + a new **`limit("userSearch", …)`** rate-limit. (`verified` is not required to read; any signed-in user may search.)
- Validation: trim `q`; if it is shorter than the **minimum (2 chars)** return an empty result without querying; cap length at 50; escape regex metacharacters; build a case-insensitive `$regex`.
- Query filter:
  `{ username: { $type: "string" }, $or: [ { username: rx }, { name: rx } ], uid: { $nin: [ ...hidden, viewer.uid ] } }`
  where `hidden = blockedByOrBlocking(viewer.uid)` (both directions).
- Paging via the existing `wholeNumber` helpers; small default **limit 10, max 20**. Sort `username` ascending (stable, simple). Response `{ users: PublicProfile[], total }` using the existing public mapper.
- New repository method on `users.repository` (e.g. `searchByUsernameOrName({ rx, hidden, viewerUid, skip, limit })`) returning the page and a `countDocuments`.
- New service method `searchUsers(viewer, q, page, limit)` that composes the hidden set and maps to the public shape.
- Extend `test/fakeCollection.js` to support `$or` (array of sub-filters, OR) and `$type: "string"`.

### Client
- New feature `src/features/search/`: `fetchUserSearch(q, page?)` (in `api.ts`, using `URLSearchParams` + the `api` helper) and `useUserSearch(q)` (in `queries.ts`): `useQuery`, **enabled only when the trimmed term ≥ 2 chars**, key `["users","search", viewer, q]`, `placeholderData` to keep the last results while typing.
- `NavbarSearch` component: an `<Input type="search">` in the navbar; `useDebounced(term.trim(), 300)` feeds `useUserSearch`; a results dropdown of rows (`<Avatar src={photo} name={name} />` + `name` + `@username`) each wrapped in `<Link to={/u/${username}}>`. States: idle (<2 chars), loading, no-results, results. Closes on select, outside-click, and Esc.
- Placement: in the navbar between the logo and the right-hand controls on desktop; a compact entry in the mobile menu (or an icon that expands). Label it clearly so it is not confused with the feed's post-search box.

## Left to the builder
- Exact copy for the idle / no-results states.
- Optional keyboard arrow-key navigation of the dropdown (not required for v1).
- Dropdown visual styling within the existing UI primitives.
- Final tie-break ordering if two usernames sort equally (any stable order is fine).
