# Insta Sohor — API

REST API for [Insta Sohor](https://insta-sohor.web.app): profiles, posts, comments and wishlists.

**Live:** https://insta-sohor-server.vercel.app · **Web client:** [insta-sohor-client](https://github.com/NizamChy/insta-sohor-client)

## Tech stack

Node.js 22, TypeScript, Express 5, Zod, MongoDB Atlas, `jose` for Firebase ID token verification, hosted on Vercel.

## Security model

- Reading posts and comments is public. Every write needs a Firebase ID token in `Authorization: Bearer <token>`.
- Writing posts and comments also needs a verified email.
- Ownership is checked on the server by Firebase uid; author and time are set from the token, never from the request body.
- Avatars are uploaded straight to Cloudinary with a server signature; the API secret never reaches the browser.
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
| PUT, DELETE | `/users/:username/follow` | verified | Follow or unfollow a person |
| DELETE | `/comment/:id` | owner | Delete your comment, or any comment on your post |
| GET | `/me` | user | Your profile, created on first call |
| PATCH | `/me` | verified | Change `username`, `name`, `bio` or `photo` |
| POST | `/me/avatar/signature` | verified | Signed Cloudinary upload for your avatar |
| PUT | `/me/basics` | user | Set `name` and `photo` while signing up |
| GET | `/users/:username` | optional | Public profile |
| GET | `/users/:username/posts` | optional | That person's posts, paged |
| GET | `/wishlist` | user | Your saved posts |
| POST | `/wishlist` | user | Save a post (`postId`) |
| DELETE | `/wishlist/:id` | owner | Remove a saved post |

`GET /allposts?page=1&feed=following` needs a login and returns only posts by people you follow.

A post needs `text` (5000 characters at most) or a photo uploaded by its author. A comment may hold 2000 characters.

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

Live today: profiles, photo and text posts, likes, comments, follow and a Following feed.

Planned next, in this order:

1. **Safety:** report posts, comments and profiles; a moderation page for the admin; block people.
2. **Privacy and account:** privacy policy and terms; delete your own account with everything in it.
3. **Finding people:** search by name or username; follow straight from a post.
4. **Notifications:** likes, comments and new followers.

## Author

[Nizam Chowdhury](https://github.com/NizamChy)
