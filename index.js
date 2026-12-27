const { MongoClient, ServerApiVersion } = require("mongodb");
require("dotenv").config();
const { createApp } = require("./app");
const { verifyToken } = require("./auth");

const port = process.env.PORT || 5000;

const uri =
  process.env.MONGODB_URI ||
  `mongodb+srv://${encodeURIComponent(process.env.DB_USER)}:${encodeURIComponent(process.env.DB_PASS)}@cluster0.9s9fb7y.mongodb.net/?retryWrites=true&w=majority`;

// The client connects on the first query, so a database outage never stops the server starting.
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
  // Fail with a readable error before Vercel times the request out.
  serverSelectionTimeoutMS: 8000,
});

const app = createApp({
  posts: client.db("blogPostsDB").collection("allposts"),
  comments: client.db("commentDB").collection("comment"),
  wishlist: client.db("wishlistDB").collection("wishlist"),
  limits: client.db("blogPostsDB").collection("ratelimits"),
  ping: () => client.db("admin").command({ ping: 1 }),
  verifyToken,
});

app.listen(port, () => {
  console.log(`Insta Sohor server is running on port: ${port}`);
});

module.exports = app;
