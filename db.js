// Where the data lives, decided by environment variables.
function connectionUri(env) {
  return (
    env.MONGODB_URI ||
    `mongodb+srv://${encodeURIComponent(env.DB_USER)}:${encodeURIComponent(env.DB_PASS)}@cluster0.9s9fb7y.mongodb.net/?retryWrites=true&w=majority`
  );
}

// DB_NAME set: one database for the whole app. Unset: the original three.
function collections(client, env) {
  const name = env.DB_NAME;
  const at = (db, collection) => client.db(db).collection(collection);
  return {
    posts: name ? at(name, "posts") : at("blogPostsDB", "allposts"),
    comments: name ? at(name, "comments") : at("commentDB", "comment"),
    wishlist: name ? at(name, "wishlist") : at("wishlistDB", "wishlist"),
    limits: name ? at(name, "ratelimits") : at("blogPostsDB", "ratelimits"),
  };
}

module.exports = { connectionUri, collections };
