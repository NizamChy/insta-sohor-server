import "dotenv/config";

export const env = process.env;
export const port = env.PORT || 5000;
export const firebaseProjectId = env.FIREBASE_PROJECT_ID || "insta-sohor";

export const ALLOWED_ORIGINS = [
  "https://insta-sohor.web.app",
  "https://insta-sohor.firebaseapp.com",
  "http://localhost:5173",
  "http://localhost:4173",
];
