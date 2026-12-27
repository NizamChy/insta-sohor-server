import "dotenv/config";

export const env = process.env;
export const port = env.PORT || 5000;
export const firebaseProjectId = env.FIREBASE_PROJECT_ID || "insta-sohor";

// Photo upload is switched on only when all three values are present.
const {
  CLOUDINARY_CLOUD_NAME: cloudName,
  CLOUDINARY_API_KEY: apiKey,
  CLOUDINARY_API_SECRET: apiSecret,
} = env;
export const cloudinary = cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : undefined;

export const ALLOWED_ORIGINS = [
  "https://insta-sohor.web.app",
  "https://insta-sohor.firebaseapp.com",
  "http://localhost:5173",
  "http://localhost:4173",
];
