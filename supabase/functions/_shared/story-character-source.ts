export type StoryCharacterRow = Record<string, unknown>;

export type StoryCharacterSource = {
  character: StoryCharacterRow;
  isAuthor: boolean;
  usingSnapshot: boolean;
};

/**
 * Every existing session follows the same publication boundary: while the
 * character is public, all players (including its author) read the latest live
 * author configuration. Once hidden, private, unpublished, or deleted, the
 * session is frozen to its creation snapshot. This prevents an unpublished
 * revision from leaking into an already-running conversation.
 */
export function resolveStoryCharacterSource(
  liveCharacter: StoryCharacterRow | null,
  snapshot: StoryCharacterRow,
  userId: string,
): StoryCharacterSource {
  const snapshotAuthorId = typeof snapshot.authorId === "string" ? snapshot.authorId : "";
  const liveAuthorId = typeof liveCharacter?.author_id === "string" ? liveCharacter.author_id : "";
  const isAuthor = liveCharacter ? liveAuthorId === userId : snapshotAuthorId === userId;
  const isPrivateOrDeleted = Boolean(liveCharacter) && (
    liveCharacter!.deleted_at !== null && liveCharacter!.deleted_at !== undefined
    || liveCharacter!.visibility !== "public"
  );
  const usingSnapshot = !liveCharacter || isPrivateOrDeleted;
  return {
    character: usingSnapshot ? snapshot : liveCharacter!,
    isAuthor,
    usingSnapshot,
  };
}
