# Insta Sohor — API

REST API for [Insta Sohor](https://insta-sohor.web.app): posts, comments and wishlists.

**Live:** https://insta-sohor-server.vercel.app · **Web client:** [insta-sohor-client](https://github.com/NizamChy/insta-sohor-client)

## Tech stack

Node.js 22, Express 4, MongoDB Atlas, `jose` for Firebase ID token verification, hosted on Vercel.

## Security model

- Reading posts and comments is public. Every write needs a Firebase ID token in `Authorization: Bearer <token>`.
- Writing posts and comments also needs a verified email.
- Ownership is checked on the server; author and time are set from the token, never from the request body.
- Owners' email addresses are never returned. Responses carry an `isMine` flag instead.
- Rate limits are stored in the database, so they hold across serverless instances.
- CORS allows only the app's own origins and local development.

## Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | — | Checks the database connection |
| GET | `/allposts` | optional | All posts; with `page`, `limit`, `category`, `search` returns `{ posts, total }`, newest first |
| GET | `/allposts/:id` | optional | One post |
| POST | `/allposts` | verified | Create a post |
| PUT | `/allposts/:id` | owner | Update a post |
| DELETE | `/allposts/:id` | owner | Delete a post with its comments and saved copies |
| GET | `/comment?postId=` | optional | Comments of a post |
| POST | `/comment` | verified | Comment on someone else's post (`postId`, `comment`) |
| DELETE | `/comment/:id` | owner | Delete your comment |
| GET | `/wishlist` | user | Your saved posts |
| POST | `/wishlist` | user | Save a post (`postId`) |
| DELETE | `/wishlist/:id` | owner | Remove a saved post |

A post needs `title` (200), `image` (2000), `category` (100), `descriptionSummary` (1000) and `descriptionDetail` (20000 characters at most). A comment may hold 2000 characters.

Errors come back as `{ "message": "..." }` with a matching status: 400, 401, 403, 404, 429 or 503.

## Getting started

```bash
git clone https://github.com/NizamChy/insta-sohor-server.git
cd insta-sohor-server
npm install
npm start          # http://localhost:5000
```

### Environment variables

Create a `.env` file (it is git-ignored):

| Name | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string |
| `DB_NAME` | Database that holds the app's collections |
| `FIREBASE_PROJECT_ID` | Optional. Firebase project whose tokens are accepted; defaults to `insta-sohor` |
| `PORT` | Optional. Defaults to `5000` |

## Tests

```bash
npm test
```

The tests use an in-memory stand-in for the database, so they need no network or credentials.

## Project structure

```
index.js      Starts the server and wires the dependencies
app.js        Routes, validation, access rules and error handling
auth.js       Firebase ID token verification
db.js         Connection string and collections
scripts/      One-time database migration (already run)
test/         API and database tests
```

## Deployment

Vercel deploys every push to `main`. Set the environment variables in the Vercel project settings.

## Author

[Nizam Chowdhury](https://github.com/NizamChy)
