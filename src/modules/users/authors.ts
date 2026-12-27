import type { UsersRepository } from "./users.repository";

interface Authored {
  authorUid?: string;
}

// Names and photos come from the profile, so a change shows on everything a person wrote.
export function authorsService(users: UsersRepository) {
  return async <T extends Authored>(docs: T[], photoField: "userPhotoURL" | "photo") => {
    const uids = [...new Set(docs.flatMap((doc) => (doc.authorUid ? [doc.authorUid] : [])))];
    if (!uids.length) return docs;
    const profiles = new Map((await users.findByUids(uids)).map((user) => [user.uid, user]));
    return docs.map((doc) => {
      const author = profiles.get(doc.authorUid ?? "");
      if (!author) return doc;
      return {
        ...doc,
        name: author.name,
        [photoField]: author.photo,
        ...(author.username && { authorUsername: author.username }),
      };
    });
  };
}

export type Authors = ReturnType<typeof authorsService>;
