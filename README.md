# Insta Sohor — API

REST API for [Insta Sohor](https://insta-sohor.web.app): profiles, posts, comments, follows, wishlists, people search, reports and blocking.

**Live:** https://insta-sohor-server.vercel.app · **Web client:** [insta-sohor-client](https://github.com/NizamChy/insta-sohor-client)

## Tech stack

Node.js 22, TypeScript, Express 5, Zod, MongoDB Atlas, `jose` for Firebase ID token verification, hosted on Vercel.

## Security model

- Reading posts and comments is public. Every write needs a Firebase ID token in `Authorization: Bearer <token>`.
- Writing posts and comments also needs a verified email.
- Ownership is checked on the server by Firebase uid; author and time are set from the token, never from the request body.
- Avatars are uploaded straight to Cloudinary with a server signature; the API secret never reaches the browser.
- Moderation endpoints answer only to the Firebase uids listed in `ADMIN_UIDS`.
- A block works both ways and is enforced on the server while signed in: posts, comments, profiles and search results are hidden from both people.
- Owners' email addresses are never returned. Responses carry an `isMine` flag instead.
- Rate limits are stored in the database, so they hold across serverless instances.
- CORS allows only the app's own origins and local development.

## Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | — | Checks the database connection |
| GET | `/allposts` | optional | All posts; with `page`, `limit`, `search` returns `{ posts, total }`, newest first |
| GET | `/allposts/:id` | optional | One post |
| POST | `/allposts` | verified | Create a post (`text`, `image` or both) |
| POST | `/allposts/photo/signature` | verified | Signed Cloudinary upload for a post photo |
| PUT | `/allposts/:id` | owner | Update a post |
| PUT, DELETE | `/allposts/:id/like` | verified | Like or unlike a post |
| DELETE | `/allposts/:id` | owner | Delete a post with its comments, saved copies and photo |
| GET | `/comment?postId=` | optional | Comments of a post |
| POST | `/comment` | verified | Comment on a post (`postId`, `comment`) |
| DELETE | `/comment/:id` | owner | Delete your comment, or any comment on your post |
| GET | `/me` | user | Your profile, created on first call |
| PATCH | `/me` | verified | Change `username`, `name`, `bio` or `photo` |
| POST | `/me/avatar/signature` | verified | Signed Cloudinary upload for your avatar |
| PUT | `/me/basics` | user | Set `name` and `photo` while signing up |
| DELETE | `/me` | verified | Delete your account data: profile, posts, comments, saved posts, reports and photos |
| GET | `/users?q=` | user | Search people by username or name (2 characters at least); returns `{ users, total }`, paged with `page` and `limit` |
| GET | `/users/:username` | optional | Public profile |
| GET | `/users/:username/posts` | optional | That person's posts, paged |
| PUT, DELETE | `/users/:username/follow` | verified | Follow or unfollow a person |
| PUT, DELETE | `/users/:username/block` | verified | Block or unblock a person; blocking also removes follows both ways |
| GET | `/wishlist` | user | Your saved posts |
| POST | `/wishlist` | user | Save a post (`postId`) |
| DELETE | `/wishlist/:id` | owner | Remove a saved post |
| POST | `/reports` | verified | Report a post, comment or person (`targetType`, `targetId`, `reason`, optional `note`) |
| GET | `/admin/reports` | admin | Open reports, grouped by what was reported |
| POST | `/admin/reports/:id/dismiss` | admin | Dismiss a report |
| DELETE | `/admin/reports/:targetType/:targetId/content` | admin | Delete the reported post or comment |

`GET /allposts?page=1&feed=following` needs a login and returns only posts by people you follow.

A post needs `text` (5000 characters at most) or a photo uploaded by its author. A comment may hold 2000 characters.

A report's `targetType` is `post`, `comment` or `user` (then `targetId` is the username), and its `reason` is `spam`, `harassment`, `nudity` or `other`.

`DELETE /me` removes the data only. The client deletes the Firebase login itself, after asking the person to sign in again.

Errors come back as `{ "message": "..." }` with a matching status: 400, 401, 403, 404, 409, 429, 501 or 503.

## Getting started

```bash
git clone https://github.com/NizamChy/insta-sohor-server.git
cd insta-sohor-server
npm install
npm run dev        # http://localhost:5000, restarts on changes
```

### Environment variables

Create a `.env` file (it is git-ignored):

| Name | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string |
| `DB_NAME` | Database that holds the app's collections |
| `FIREBASE_PROJECT_ID` | Optional. Firebase project whose tokens are accepted; defaults to `insta-sohor` |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Optional. Without all three, photo upload is off |
| `ADMIN_UIDS` | Optional. Comma-separated Firebase uids of the admins; without it nobody can open the moderation page |
| `PORT` | Optional. Defaults to `5000` |

## Data migration

Posts written while the site was a blog are converted with `npx tsx scripts/migrate-posts.ts <database>` (add `--write` to apply). Old fields are kept.

## Checks

```bash
npm test              # API tests with an in-memory database: no network or credentials needed
npm run typecheck
npm run lint
npm run format:check
```

GitHub Actions runs all of them on every pull request and push to `main`.

## Project structure

```
src/
├── index.ts        Starts the server and wires the dependencies
├── app.ts          Builds the Express app
├── config/         Environment and allowed origins
├── db/             Connection, collections and document types
├── lib/            Token verification, errors, validation helpers
├── middleware/     Login guards, rate limit, error handling
└── modules/        One folder per feature: routes → service → repository
test/               API and database tests
```

## Deployment

Vercel deploys every push to `main`. Set the environment variables in the Vercel project settings.

## Roadmap

Live today:

- Profiles, photo and text posts, likes, comments, follow and a Following feed
- **Safety:** report posts, comments and profiles; a moderation page for the admin; block people
- **Account:** delete your own account with everything in it
- **Finding people:** search by name or username

Planned next, in this order:

1. **Privacy policy and terms:** public pages, linked from the footer and the sign-up form.
2. **Follow from a post:** a follow button next to the author's name, without opening the profile.
3. **Notifications:** likes, comments and new followers.

Later, not scheduled yet:

- Private accounts, with follow requests to approve
- Suspend or ban an account from the moderation page
- A full results page for people search

## Author

[Nizam Chowdhury](https://github.com/NizamChy)
