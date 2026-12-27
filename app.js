const express = require("express");
const cors = require("cors");
const { ObjectId } = require("mongodb");

const ALLOWED_ORIGINS = [
  "https://insta-sohor.web.app",
  "https://insta-sohor.firebaseapp.com",
  "http://localhost:5173",
  "http://localhost:4173",
];

const POST_FIELDS = {
  title: 200,
  image: 2000,
  category: 100,
  descriptionSummary: 1000,
  descriptionDetail: 20000,
};

const MINUTE = 60 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Express 4 does not catch rejected promises, so every async handler goes through this.
const handle = (fn) => (req, res, next) => fn(req, res).catch(next);

const toId = (value) => {
  if (!ObjectId.isValid(value) || String(value).length !== 24) {
    throw new HttpError(400, "Invalid id");
  }
  return new ObjectId(value);
};

const text = (value, field, max) => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) throw new HttpError(400, `${field} is required`);
  if (trimmed.length > max) throw new HttpError(400, `${field} is too long`);
  return trimmed;
};

const postFields = (body = {}) =>
  Object.fromEntries(
    Object.entries(POST_FIELDS).map(([field, max]) => [field, text(body[field], field, max)])
  );

// Only plain strings reach the query, and search text is escaped before it becomes a pattern.
const postFilter = ({ category, search }) => {
  const filter = {};
  if (typeof category === "string" && category && category !== "All") filter.category = category;
  if (typeof search === "string" && search.trim()) {
    const literal = search.trim().slice(0, 200).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.title = { $regex: literal, $options: "i" };
  }
  return filter;
};

const wholeNumber = (value, fallback, max) => {
  const n = Number.parseInt(value, 10);
  return n >= 1 ? Math.min(n, max) : fallback;
};

// Emails identify owners in the database but never leave the server.
const publicDoc = ({ userEmail, commenterEmail, ownerEmail, ...doc }, user) => ({
  ...doc,
  isMine: Boolean(user?.email) && user.email === (ownerEmail ?? commenterEmail ?? userEmail),
});

function createApp({ posts, comments, wishlist, limits, ping, verifyToken }) {
  const app = express();
  app.use(cors({ origin: ALLOWED_ORIGINS }));
  app.use(express.json({ limit: "100kb" }));

  const auth = async (req, res, next) => {
    const [scheme, token] = (req.headers.authorization || "").split(" ");
    if (scheme !== "Bearer" || !token) return next(new HttpError(401, "Please log in"));
    try {
      req.user = await verifyToken(token);
    } catch {
      return next(new HttpError(401, "Please log in again"));
    }
    if (!req.user.email) return next(new HttpError(401, "Your account has no email"));
    next();
  };

  // Reading is public; a valid token only adds the isMine flags.
  const optionalAuth = async (req, res, next) => {
    const [scheme, token] = (req.headers.authorization || "").split(" ");
    if (scheme === "Bearer" && token) req.user = await verifyToken(token).catch(() => undefined);
    next();
  };

  // Anyone can register any address, so writing under an email needs it to be proven.
  const verified = (req, res, next) =>
    next(req.user.emailVerified ? undefined : new HttpError(403, "Please verify your email first"));

  // Counted in the database because serverless instances do not share memory.
  let expiryIndex;
  const limit = (name, max, windowMs) => (req, res, next) => {
    const count = async () => {
      expiryIndex ??= limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch((error) => {
        expiryIndex = undefined;
        console.error(error);
      });
      await expiryIndex;
      const window = Math.floor(Date.now() / windowMs);
      const used = await limits.findOneAndUpdate(
        { _id: `${name}:${req.user.email}:${window}` },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * windowMs) } },
        { upsert: true, returnDocument: "after" }
      );
      if (used.count > max) throw new HttpError(429, "Too many requests, please try again later");
    };
    count().then(() => next(), next);
  };

  const postWrite = [auth, verified, limit("post", 20, 60 * MINUTE)];
  const commentWrite = [auth, verified, limit("comment", 20, 10 * MINUTE)];
  const wishlistWrite = [auth, limit("wishlist", 60, 10 * MINUTE)];

  const findPost = async (id) => {
    const post = await posts.findOne({ _id: toId(id) });
    if (!post) throw new HttpError(404, "Post not found");
    return post;
  };

  const ownPost = async (req) => {
    const post = await findPost(req.params.id);
    if (post.userEmail !== req.user.email) throw new HttpError(403, "This is not your post");
    return post;
  };

  app.get("/", (req, res) => res.send("Insta Sohor server is running"));

  // Reads the database, so a scheduled ping here also keeps the free Atlas cluster active.
  app.get("/health", handle(async (req, res) => {
    await ping();
    res.send({ ok: true });
  }));

  app.get("/allposts", optionalAuth, handle(async (req, res) => {
    const visible = (list) => list.map((post) => publicDoc(post, req.user));
    if (req.query.page === undefined) return res.send(visible(await posts.find().toArray()));

    const page = wholeNumber(req.query.page, 1, 10000);
    const limit = wholeNumber(req.query.limit, 9, 50);
    const filter = postFilter(req.query);
    const [found, total] = await Promise.all([
      posts.find(filter).sort({ timestamp: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      posts.countDocuments(filter),
    ]);
    res.send({ posts: visible(found), total });
  }));

  app.get("/allposts/:id", optionalAuth, handle(async (req, res) => {
    res.send(publicDoc(await findPost(req.params.id), req.user));
  }));

  app.post("/allposts", postWrite, handle(async (req, res) => {
    const post = {
      ...postFields(req.body),
      name: req.user.name || req.user.email,
      userPhotoURL: req.user.picture || "",
      userEmail: req.user.email,
      timestamp: new Date(),
    };
    res.send(await posts.insertOne(post));
  }));

  app.put("/allposts/:id", postWrite, handle(async (req, res) => {
    const post = await ownPost(req);
    const fields = { ...postFields(req.body), updatedAt: new Date() };
    res.send(await posts.updateOne({ _id: post._id }, { $set: fields }));
  }));

  app.delete("/allposts/:id", postWrite, handle(async (req, res) => {
    const post = await ownPost(req);
    const result = await posts.deleteOne({ _id: post._id });
    await comments.deleteMany({ postId: String(post._id) });
    await wishlist.deleteMany({ postId: String(post._id) });
    res.send(result);
  }));

  app.get("/comment", optionalAuth, handle(async (req, res) => {
    const { postId } = req.query;
    const query = typeof postId === "string" ? { postId } : {};
    const found = await comments.find(query).toArray();
    res.send(found.map((comment) => publicDoc(comment, req.user)));
  }));

  app.post("/comment", commentWrite, handle(async (req, res) => {
    const comment = text(req.body?.comment, "comment", 2000);
    const post = await findPost(req.body?.postId);
    if (post.userEmail === req.user.email) {
      throw new HttpError(403, "Author can't comment on their own blog");
    }
    const doc = {
      name: req.user.name || req.user.email,
      commenterEmail: req.user.email,
      photo: req.user.picture || "",
      comment,
      postId: String(post._id),
      postTitle: post.title,
      postImage: post.image,
      timestamp: new Date(),
    };
    const result = await comments.insertOne(doc);
    res.send({ ...result, comment: publicDoc({ ...doc, _id: result.insertedId }, req.user) });
  }));

  app.delete("/comment/:id", commentWrite, handle(async (req, res) => {
    const _id = toId(req.params.id);
    const comment = await comments.findOne({ _id });
    if (!comment) throw new HttpError(404, "Comment not found");
    if (comment.commenterEmail !== req.user.email) {
      throw new HttpError(403, "This is not your comment");
    }
    res.send(await comments.deleteOne({ _id }));
  }));

  app.get("/wishlist", auth, handle(async (req, res) => {
    const saved = await wishlist.find({ ownerEmail: req.user.email }).toArray();
    // A saved copy also carries the author's email, so both are removed.
    res.send(saved.map((item) => publicDoc(item, req.user)));
  }));

  app.post("/wishlist", wishlistWrite, handle(async (req, res) => {
    const { _id, ...post } = await findPost(req.body?.postId);
    const result = await wishlist.updateOne(
      { ownerEmail: req.user.email, postId: String(_id) },
      { $setOnInsert: { ...post, addedAt: new Date() } },
      { upsert: true }
    );
    res.send(result.upsertedId ? { insertedId: result.upsertedId } : { alreadyAdded: true });
  }));

  app.delete("/wishlist/:id", wishlistWrite, handle(async (req, res) => {
    const result = await wishlist.deleteOne({ _id: toId(req.params.id), ownerEmail: req.user.email });
    if (!result.deletedCount) throw new HttpError(404, "Not in your wishlist");
    res.send(result);
  }));

  app.use((req, res) => res.status(404).send({ message: "Not found" }));

  app.use((error, req, res, next) => {
    // body-parser errors carry their own 4xx status; anything else is the database.
    const status = error.status || 503;
    if (status >= 500) console.error(error);
    res.status(status).send({
      message: status >= 500 ? "The database is not reachable right now" : error.message,
    });
  });

  return app;
}

module.exports = { createApp };
