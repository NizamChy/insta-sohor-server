const { MongoClient, ServerApiVersion } = require("mongodb");
require("dotenv").config();
const { createApp } = require("./app");
const { verifyToken } = require("./auth");
const { connectionUri, collections } = require("./db");

const port = process.env.PORT || 5000;

// The client connects on the first query, so a database outage never stops the server starting.
const client = new MongoClient(connectionUri(process.env), {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
  // Fail with a readable error before Vercel times the request out.
  serverSelectionTimeoutMS: 8000,
});

const app = createApp({
  ...collections(client, process.env),
  ping: () => client.db("admin").command({ ping: 1 }),
  verifyToken,
});

app.listen(port, () => {
  console.log(`Insta Sohor server is running on port: ${port}`);
});

module.exports = app;
