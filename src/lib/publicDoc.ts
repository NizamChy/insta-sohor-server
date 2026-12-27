import type { AuthUser } from "./auth";

interface Owned {
  userEmail?: string;
  commenterEmail?: string;
  ownerEmail?: string;
}

// Emails identify owners in the database but never leave the server.
export const publicDoc = <T extends Owned>(document: T, user?: AuthUser) => {
  const { userEmail, commenterEmail, ownerEmail, ...doc } = document;
  return {
    ...doc,
    isMine: Boolean(user?.email) && user!.email === (ownerEmail ?? commenterEmail ?? userEmail),
  };
};
