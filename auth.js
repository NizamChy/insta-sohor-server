// Checks a Firebase ID token against Google's public keys; no service account needed.
const { createRemoteJWKSet, jwtVerify } = require("jose");

const projectId = process.env.FIREBASE_PROJECT_ID || "insta-sohor";

const keys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

async function verifyToken(token) {
  const { payload } = await jwtVerify(token, keys, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
    algorithms: ["RS256"],
  });
  // Email sign-ups are not verified, so identity is the account's email as Firebase holds it.
  return { email: payload.email, name: payload.name, picture: payload.picture };
}

module.exports = { verifyToken };
