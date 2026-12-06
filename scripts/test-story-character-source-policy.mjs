import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync("supabase/functions/_shared/story-character-source.ts", "utf8");
const single = fs.readFileSync("supabase/functions/chat-turn/index.ts", "utf8");
const group = fs.readFileSync("supabase/functions/group-chat-turn/index.ts", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const appSource = html + "\n" + fs.readFileSync("app.js", "utf8");
const phone = fs.readFileSync("phone-modal.js", "utf8");

assert.match(source, /liveCharacter \? liveAuthorId === userId : snapshotAuthorId === userId/,
  "Author identity must use the current character ownership row whenever it exists");
assert.match(source, /const usingSnapshot = !liveCharacter || isPrivateOrDeleted/,
  "Every existing session, including the author’s, must switch to the creation snapshot after private/deleted status");
assert.match(single, /visibility,deleted_at/,
  "Single Story must fetch current visibility and deletion state before selecting live data or snapshot");
assert.match(single, /resolveStoryCharacterSource\(liveCharacter, snapshot, userId\)/,
  "Single Story must apply the shared owner-aware character source policy");
assert.match(single, /const authorId = characterSource\.isAuthor && !characterSource\.usingSnapshot[\s\S]*?: "";/,
  "Single Story must load private author settings only for the actual character author");
assert.doesNotMatch(single, /character\.phone_settings \?\? snapshot\.phoneSettings/,
  "Single Story must not silently fall back to stale snapshot phone settings when the live row exists");
assert.match(group, /visibility,deleted_at/,
  "Group Story must fetch current visibility and deletion state");
assert.match(group, /resolveStoryCharacterSource\(liveCharacter, snapshot, user\.id\)/,
  "Group Story must apply the same owner-aware character source policy");
assert.match(group, /const privateInfo = characterSource\.isAuthor && !characterSource\.usingSnapshot \? \(privateRows\.get\(characterId\) \|\| \{\}\) : \{\}/,
  "Group Story must not expose author-only private settings to non-authors");
assert.match(group, /if \(!source\.isAuthor \|\| source\.usingSnapshot \|\| !isUuid\(characterId\)/,
  "Group Story must not load the author's derived private profile for non-authors");
assert.match(appSource, /select\('id,author_id,avatar_url,phone_settings,visibility,deleted_at'\)/,
  "Group phone hydration must know the character's current owner and visibility");
assert.match(appSource, /useSnapshotForNonAuthor=!characterRow\.id\|\|characterRow\.visibility!=='public'\|\|Boolean\(characterRow\.deleted_at\)/,
  "All group phone panels must use the existing snapshot after privacy/deletion");
assert.match(phone, /const visibleFound=member\.useSnapshotForNonAuthor\|\|!found\|\|found\.visibility!=='public'\|\|Boolean\(found\.deleted_at\)\?null:found/,
  "Cached character cards must never override the snapshot for hidden/private/deleted group members");
assert.match(phone, /session\?\.storyMode&&session\?\.cloudOwned\s*\?\(sessionRole\.phoneSettings\|\|sessionRole\.phone_settings\|\|\{\}\)/,
  "Cloud Story Phone must begin from the session snapshot and only replace it when the character is public");
assert.match(phone, /const canUseLive=live&&!live\.deleted_at&&live\.visibility==='public'/,
  "Phone modal must freeze both author and player views to the snapshot after a character becomes private or deleted");
assert.doesNotMatch(phone, /live\.author_id===uid\|\|\(!live\.deleted_at&&live\.visibility==='public'\)/,
  "Author ownership must not bypass the public snapshot boundary for existing sessions");

console.log("Story character source policy enforces live-public versus frozen-snapshot behavior for all sessions.");
