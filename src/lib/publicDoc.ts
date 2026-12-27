import type { AuthUser } from "./auth";

interface Owned {
  userEmail?: string;
  commenterEmail?: string;
  ownerEmail?: string;
  authorUid?: string;
  ownerUid?: string;
}

// A saved copy belongs to whoever saved it. Otherwise the uid decides, and the email until there is one.
export const owns = (document: Owned, user?: AuthUser) => {
  if (!user?.email) return false;
  if (document.ownerEmail !== undefined) return user.email === document.ownerEmail;
  if (document.authorUid) return user.uid === document.authorUid;
  return user.email === (document.commenterEmail ?? document.userEmail);
};

// Emails and uids identify owners in the database but never leave the server.
export const publicDoc = <T extends Owned>(document: T, user?: AuthUser) => {
  const { userEmail, commenterEmail, ownerEmail, authorUid, ownerUid, ...doc } = document;
  return {
    ...doc,
    isMine: owns(document, user),
  };
};
