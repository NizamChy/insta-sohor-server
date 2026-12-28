# Account Deletion — Design

**Date:** 2026-12-28
**Status:** Draft for approval
**Repos:** insta-sohor-server (Express 5 + raw Mongo + `jose`, no Firebase Admin SDK), insta-sohor-client (React 18 + Vite + React Query, Firebase Auth)

## Intent / why

Before Insta Sohor opens to outside users, a person must be able to permanently delete their account and all of their data. The safety features (report/admin/block) were the gate for *other* people's protection; account deletion is the gate for a user's own control over their data. This is a trust and readiness baseline, not an engagement feature.

## Goals

- A signed-in user can permanently delete their account from a new **Settings** page, behind an explicit, irreversible confirmation.
- **All of their data is removed server-side**:
  - Their own posts (and each post's Cloudinary image), comments, and wishlist saves.
  - Their user / profile document.
  - Their `uid` scrubbed from every *other* document: other posts' `likes[]`, other users' `following[]` and `blocking[]`.
  - Reports they filed (`reporterUid === uid`), reports about them as a user (`targetType === "user" && targetId === uid`), and open reports pointing at the posts/comments being deleted (so the admin queue is left with no dangling groups).
  - Legacy documents they own that are keyed only by **email** (not uid) are removed too.
- Their **Firebase login is removed client-side** (re-auth + `deleteUser`), since the server cannot.
- The flow is clear that deletion is permanent and cannot be undone.

## Non-goals / anti-goals

- **Not** a "deactivate" / soft-delete / grace-period. Hard delete only.
- **Not** anonymization — we do **not** keep posts/comments as "[deleted]". Everything the user authored is removed.
- **Not** private-account / follower-approval / per-post visibility privacy. That is a separate, larger future phase; this phase only builds the Settings page that such controls would later live in.
- **Not** server-side Firebase login deletion (would require adding a Firebase Admin service-account secret — out of scope).

## Constraints

- Server verifies Firebase ID tokens via `jose`; identity is the Firebase `uid`; there is **no Firebase Admin SDK**, so the server can delete data but not the login.
- Some legacy docs are keyed by **email**, not uid (old unclaimed content, wishlist saves by `ownerEmail`).
- Deleting a Firebase login requires a *recent* sign-in, so the client must `reauthenticateWithPopup(Google)` immediately before `deleteUser`.
- Client private data is namespaced under React Query key `["private", ...]`; logout already does `removeQueries({ queryKey: ["private"] })`.

## Approaches considered

- **(A) Server cascade via `DELETE /me` + client re-auth & `deleteUser`.** — **Chosen.** The only architecture that fits the no-Admin-SDK reality: the server owns the data wipe, the browser owns the login removal.
- **(B) Soft-delete / mark-deleted and hide everywhere.** Rejected: leaves the data and login in place (not a real "delete my data"), and adds a deleted-visibility filter to every read path — more risk, less honest.
- **(C) Add a Firebase Admin service account so the server deletes the login too.** Rejected: introduces a new high-value secret and server dependency for a one-call benefit the client already covers.

## The decided how

### Order of operations (client, on confirm)
1. **Re-authenticate, method chosen by the account's provider** (Firebase requires a recent login before `deleteUser`):
   - Google accounts → `reauthenticateWithPopup(google)`. The popup is **forced for this one action even on the production/redirect build** (`useRedirectSignIn` is true on the hosted domains): `reauthenticateWithRedirect` navigates the page away and would abort the rest of the sequence, so a one-off popup is the right call here.
   - Email/password accounts → `reauthenticateWithCredential(EmailAuthProvider.credential(email, password))`, with the current password collected in the delete dialog.
2. `DELETE /me` — server wipes all data (below), while the ID token is still valid.
3. `deleteUser(currentUser)` — remove the Firebase login.
4. `signOut` + redirect to home; clear all React Query caches.

If step 3 fails after step 2, the login is orphaned but data-less; a later sign-in just creates a fresh empty profile via the existing `ensure` path — acceptable, and we surface a clear message. If step 1 is cancelled/blocked, nothing is deleted.

### Server
New `DELETE /me` route (verified guard) on `meRoutes` → `usersService.deleteAccount(user)`. `deleteAccount` runs, in order:

1. **Own posts, with full cascade.** `postsService` (built at `app.ts:48`, before `users` at `:57`) gains a public `removeAllByAuthor({ uid, email })` that runs its existing private `cascade` per owned post — removing each post's Cloudinary image and other people's comments/wishlist-copies of it. `usersService` is injected with `postsService` (or just that method) so image/related cleanup is correct, not a raw `deleteMany` that would leak them.
2. **Own comments** — `authorUid === uid` or `commenterEmail === email`.
3. **Own wishlist saves** — the *saver* fields only: `ownerUid === uid` or `ownerEmail === email` (NOT `authorUid`/`userEmail`, which would hit other people's saves of this user's posts — those are handled by step 1's cascade).
4. **Reports** — delete where `reporterUid === uid`, or (`targetType === "user"` and `targetId === uid`), or `targetId` is in the set of post/comment ids deleted in steps 1–2 (clears dangling admin-queue groups).
5. **Scrub the uid from everyone else** — a new `usersRepository` method `$pull`s the uid from all users' `following[]` and `blocking[]` (`updateMany`; a pure remove, unlike `moveFollowers` which add-to-sets a target), and a new `postsRepository` method `$pull`s it from all posts' `likes[]`.
6. **The user doc** — `remove(uid)`, plus any email-keyed/unclaimed doc via `findByEmail`/`findUnclaimed`.

Wiring: `usersService`'s internal `Documents` pick widens to include `reports` (already reachable — the service is handed the whole `deps`); `postsService.removeAllByAuthor` is injected; the two `$pull` methods are new (one in `usersRepository`, one in `postsRepository`).

### Client
- New private route `/settings` + a **Settings** entry in the account dropdown (next to Profile).
- Settings page hosts a **Delete account** section → a **type-to-confirm** dialog. The shared `components/ui/confirm-dialog` has no text input, so this phase either extends it to support an optional confirm-phrase input with a gated destructive action, or adds a dedicated `DeleteAccountDialog`. For email/password accounts the dialog also collects the current password (for step-1 re-auth).
- `profile/api.ts` gains `deleteMe()` → `DELETE /me`; a `queries.ts` mutation runs the order-of-operations above and clears caches on success.

### Tests
- Server: a delete-cascade test mirroring `test/block.test.js` — asserts the user's own posts/comments/wishlist saves and user doc are gone, the uid is pulled from other users' `following`/`blocking` and other posts' `likes`, and reports by them, about them, and pointing at their deleted posts/comments are all removed.
- Client: a mutation test mirroring `src/features/profile/block.test.ts` — asserts `DELETE /me` is called and the right caches are cleared, covering both re-auth branches (Google popup and password credential); Firebase `reauthenticate*`/`deleteUser` are mocked.

## Left to the builder

- Exact Settings page layout and copy; the confirm phrase (e.g. type `delete` vs. type the username).
- Error wording when the re-auth popup is cancelled, or `deleteUser` fails after the data wipe.
- Whether the Settings page should pre-stub a disabled "Privacy" section header so the later phase has an obvious home (leave room, don't build controls).
- Whether to delete reports *about* the user via hard delete or mark resolved (both are moot once the account is gone; builder picks the simpler).
