export type StoryCharacterRow = Record<string, unknown>;

export type StoryCharacterSource = {
  character: StoryCharacterRow;
  isAuthor: boolean;
  usingSnapshot: boolean;
};

/**
 * Authors always use the latest retained character row, including after making
 * the character private or soft-deleting it. Other players may use the live row
 * only while it remains public; private/deleted characters are frozen to the
 * snapshot already attached to that player's chat session.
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
  const usingSnapshot = !liveCharacter || (!isAuthor && isPrivateOrDeleted);
  return {
    character: usingSnapshot ? snapshot : liveCharacter!,
    isAuthor,
    usingSnapshot,
  };
}
