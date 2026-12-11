import assert from "node:assert/strict";
import fs from "node:fs";

const frontend = fs.readFileSync("index.html", "utf8") + "\n" + fs.readFileSync("app.js", "utf8");
assert.doesNotMatch(frontend, /isPreviewDeployment|enterPreviewTestMode|測試登入（僅本機介面）|不建立帳號、不連線雲端/,
  "temporary preview-only test login must not remain in the production UI source");
const between = (start, end) => {
  const from = frontend.indexOf(start);
  const to = frontend.indexOf(end, from + start.length);
  assert.notEqual(from, -1, "missing source block: " + start);
  assert.notEqual(to, -1, "missing end marker: " + end);
  return frontend.slice(from, to);
};

const cacheCompaction = between("function compactCloudSessionForLocalStorage(session)", "function compactLocalStateForQuota");
assert.match(cacheCompaction, /slice\(-5\)/);
assert.match(cacheCompaction, /pendingIds/);
assert.match(cacheCompaction, /message\.localOnly===true/);
assert.match(cacheCompaction, /!isUuid\(message\.id\)/);
assert.match(cacheCompaction, /cloudSessionDataLoaded:false/);
assert.match(cacheCompaction, /cloudMessagesLoaded:false/);
assert.match(cacheCompaction, /cloudMessagesErrorOlder:false/);
assert.match(cacheCompaction, /cloudRoleplayMeta/);
const cacheRestore = between("function restoreSessionsForUser(uid)", "function isolateSessionsForUser");
assert.match(cacheRestore, /compactCloudSessionForLocalStorage\(session\)/,
  "restored cloud chats must be compacted before the first conversation render");
const cacheWriter = between("function cacheSessionsForUser(uid)", "function restoreSessionsForUser");
assert.match(cacheWriter, /compactSessionsForLocalStorage/);
const persistWriter = between("function persist()", "const CHAT_HISTORY_CACHE_COMPACTION_KEY");
assert.match(persistWriter, /compactLocalStateForStorage/);
const upgradeMigration = between("const CHAT_HISTORY_CACHE_COMPACTION_KEY", "// 僅在網址明確帶上");
assert.match(upgradeMigration, /state\.sessions=compactSessionsForLocalStorage/);
assert.match(persistWriter, /compactLocalStateForQuota\(baseSnapshot\)/);

const sessionSync = fs.readFileSync("chat-session-sync.js", "utf8");
assert.match(sessionSync, /from\(['"]chat_messages['"]\)/,
  "only legacy false markers are checked with a bounded owner-RLS query returning session IDs, not message content");
assert.match(sessionSync, /falseMarkerSessionIds/);
assert.match(sessionSync, /\.select\('session_id'\)/);
assert.match(sessionSync, /\.limit\(500\)/);
const listSelectStart = sessionSync.indexOf("const listSessionSelect=[");
const listSelectEnd = sessionSync.indexOf("].join(',');", listSelectStart);
assert.ok(listSelectStart >= 0 && listSelectEnd > listSelectStart);
const listSelect = sessionSync.slice(listSelectStart, listSelectEnd);
assert.ok(listSelect.includes('session_background:session_data->>background'),
  'chat-list hydration must fetch the saved background before its first conversation render');
assert.ok(sessionSync.includes("background:row.session_background || existing?.background || 'avatar'"),
  'the hydrated saved background must take precedence over the local fallback');
assert.match(sessionSync, /session_name:session_data->>name/);
assert.match(sessionSync, /session_last_message_preview:session_data->>lastMessagePreview/);
assert.match(sessionSync, /session_has_user_message:session_data->>hasUserMessage/);
assert.match(sessionSync, /existingHasPlayerMessage/);
assert.match(sessionSync, /parseBool\(marker\)\|\|existingHasPlayerMessage/);
assert.match(sessionSync, /confirmedUserMessageSessionIds\.has\(row\.id\)/);
assert.match(sessionSync, /session_pending_turn:session_data->pendingTurn/);
assert.doesNotMatch(sessionSync, /existing\?\.pendingTurn/);
assert.match(sessionSync, /session_archived_at:session_data->>archivedAt/);
assert.match(sessionSync, /onlySessionId/);
assert.match(sessionSync, /void loadChatSessionAuthorProfiles\(user\.id, snapshotAuthorIds\)/,
  "public author profiles must not block chat-list hydration");
assert.doesNotMatch(sessionSync, /await client\.from\(['"]public_profiles['"]\)/,
  "chat-list hydration must not await public profile rows");
assert.match(sessionSync, /readDeletedChatTombstones/);
assert.match(sessionSync, /character_snapshot_author_id:character_snapshot->>authorId/);
assert.match(sessionSync, /character_snapshot_opening:character_snapshot->>opening/);
assert.doesNotMatch(sessionSync, /'character_snapshot'/, "chat-list hydration must not fetch the full image-heavy snapshot");
assert.match(sessionSync, /cloudSnapshotNeedsRepair:!row\.character_snapshot_id/);
assert.match(sessionSync, /compactCloudSessionForLocalStorage\(state\.sessions\[row\.id\]\)/);
assert.doesNotMatch(sessionSync, /state\.characters\.push\(\{\.\.\.snapshot/ ,
  "chat-only snapshots must never be inserted into the public character catalogue");
assert.doesNotMatch(sessionSync, /visibility:snapshot\.visibility/,
  "a session snapshot must never overwrite the live character visibility");
assert.match(sessionSync, /cloudSnapshotOnly === true/,
  "stale synthetic snapshot characters must be removed instead of shadowing published roles");

const startChatRefresh = between("async function startChat(characterId)", "function visibleSessions");
assert.match(startChatRefresh, /client\.functions\.invoke\('story-session'/,
  "reopening an unstarted Story session must ask the server to refresh its current public snapshot");
assert.match(startChatRefresh, /loadCloudSessionMessages\(existingSessionId,\{verifiedUser,refresh:true\}\)/,
  "reopening a Story session must reload the refreshed opening before rendering");

const hasUserHelper = between("function hasUserMessage(session)", "function sessionTitle");
assert.match(hasUserHelper, /if\(session\?\.cloudHasUserMessage===true\)return true/);
assert.match(hasUserHelper, /if\(session\?\.cloudHasUserMessage===false\)return false/);
assert.ok(hasUserHelper.indexOf("cloudHasUserMessage===true") < hasUserHelper.indexOf("messages||[]"),
  "persisted marker should avoid scanning the entire transcript for chat-list rendering");

const storySessionEdge = fs.readFileSync("supabase/functions/story-session/index.ts", "utf8");
assert.equal((storySessionEdge.match(/\.order\("created_at", \{ ascending: false \}\)\s*\.order\("id", \{ ascending: false \}\)/g)||[]).length,2,
  "both Story opening reads must deterministically break created_at ties by descending story ID");

const messageLoader = fs.readFileSync("chat-session-messages.js", "utf8");
assert.match(messageLoader, /options\.refresh !== true/,
  "an explicit refresh must bypass the already-loaded short circuit");
assert.ok(messageLoader.includes("getVerifiedAuthUser(userId)"));
assert.ok(messageLoader.includes("options.verifiedUser"));
assert.match(messageLoader, /snapshotRequested=!older&&session\.cloudCharacterSnapshotLoaded!==true/);
assert.match(messageLoader, /\.\.\.\(snapshotRequested\?\['character_snapshot'\]:\[\]\)/);
assert.match(messageLoader, /session\.cloudCharacterSnapshotLoaded=true/);
assert.match(messageLoader, /session\.cloudSnapshotNeedsRepair=!row\.character_snapshot\?\.id/);
assert.match(messageLoader, /cloudSynced:true/,
  "messages fetched from Supabase must be marked as already synchronized");
assert.match(messageLoader, /\.eq\('id', sessionId\)\.eq\('user_id', userId\)\.is\('deleted_at', null\)/);
assert.match(messageLoader, /\.eq\('session_id',sessionId\)\.is\('deleted_at',null\)/);
assert.match(messageLoader, /pageSize\('messages'\)\|\|5/);
assert.match(messageLoader, /messageQuery\.limit\(pageSize\)/);
assert.match(messageLoader, /session\.cloudMessagesErrorOlder=older/);
assert.match(messageLoader, /session\.cloudMessagesErrorOlder=false/);
assert.match(messageLoader, /cloudOldestMessageCursor/);
assert.match(messageLoader, /const currentPageIds=new Set\(cloudMessages\.map\(message=>message\.id\)\)/);
assert.match(messageLoader, /cachedMessages=older\?\(session\.messages\|\|\[\]\):/);
assert.match(messageLoader, /currentPageIds\.has\(message\.id\)/,
  "initial refresh must discard stale cached cloud messages outside the newest five-row page");
assert.match(messageLoader, /created_at\.lt\./);
assert.match(messageLoader, /roleplayMeta/);
assert.match(messageLoader, /data\.memories/);
assert.match(messageLoader, /data\.album/);
assert.match(messageLoader, /session\.pendingTurn=data\.pendingTurn/);
assert.doesNotMatch(messageLoader, /session\.pendingTurn\|\|null/);
assert.match(messageLoader, /initialOpeningMessage/);
assert.match(messageLoader, /openingAlreadyStored/);
const openingCacheMerge = messageLoader.slice(messageLoader.indexOf('const cachedMessages='), messageLoader.indexOf('const merged=new Map', messageLoader.indexOf('const cachedMessages=')));
assert.doesNotMatch(openingCacheMerge, /message\.id\s*===\s*['"]opening-/,
  'synthetic opening rows must be rebuilt from cloud session_data, never retained from stale local cache');
assert.match(messageLoader, /synthetic opening row is derived from the authoritative cloud openingMessage/);
assert.match(messageLoader, /const syntheticOpening=session\.messages\.find\(message=>message\.id===openingId\)/,
  "the synthetic opening must remain pinned before all timestamp-sorted chat messages after every older-page merge");
assert.match(messageLoader, /session\.messages=\[syntheticOpening,\.\.\.session\.messages\.filter\(message=>message\.id!==openingId\)\]/);
assert.match(messageLoader, /cloudSessionDataLoaded=true/);
assert.match(frontend, /startsWith\('opening-'\).*getBoundingClientRect/s,
  "scroll anchoring must use a real chat message rather than the synthetic opening row");
assert.match(frontend, /const initialOpeningRow=initialOpening && !g\.historyHasMore/,
  "group opening must appear only after all older message pages are loaded, below the external history bar");
assert.match(messageLoader, /readDeletedChatTombstones/);
assert.match(messageLoader, /session\.cloudMessagesLoading=false/);

const startChat = between("async function startChat(characterId)", "function visibleSessions");
assert.match(startChat, /rpc\('find_existing_story_chat_session'/);
const storyStartFallback = between("async function findExistingStoryChatSessionFallback", "function isMissingRpcSchemaCacheError");
assert.match(storyStartFallback, /data\.archived!==true/ ,
  "the bounded fallback must never reuse an archived Story session");
assert.match(storyStartFallback, /row\.status!=='archived'/ ,
  "the bounded fallback must exclude rows archived by status as well as session metadata");
assert.match(storyStartFallback, /chat_mode,status,session_data/ ,
  "the bounded fallback must fetch the authoritative archive status");
assert.match(startChat, /onlySessionId:existingSessionId/);
assert.match(startChat, /loadCloudSessionMessages\(existingSessionId,\{verifiedUser,refresh:true\}\)/);
assert.doesNotMatch(startChat, /\.from\('chat_sessions'\)|\.from\('chat_messages'\)/);
assert.doesNotMatch(startChat, /await loadCloudChatSessions\(\{ id:userId \}\);/);

const localSend = between("if (!window.mySupabase || !isUuid(s.characterId) || !isUuid(s.id))", "if (!walletPreflight('single'))");
assert.match(localSend, /s\.cloudHasUserMessage=true/);

const visible = between("function visibleSessions()", "function chatListDate");
assert.match(visible, /cloudHasUserMessage\s*==\s*null/,
  "legacy chat rows without the new marker must remain discoverable");
assert.match(visible, /lastMessageAt\|\|b\.updatedAt/);

const chatData = between("function chatSessionData(s)", "async function saveChatSessionToCloud");
assert.match(chatData, /hasUserMessage:s\.cloudHasUserMessage===true/);
assert.match(chatData, /s\.cloudHasUserMessage===null \? null : false/);
assert.match(chatData, /s\.cloudRoleplayMeta/);

const saveSession = between("async function saveChatSessionToCloud(s, options = {})", "  const row = {");
const saveSessionBody = between("async function saveChatSessionToCloud(s, options = {})", "async function loadChatSessionAuthorProfiles");
assert.match(saveSession, /cloudSessionDataLoaded/);
assert.match(saveSession, /savedData\.memories/);
assert.match(saveSession, /savedData\.album/);
assert.match(saveSession, /savedData\.roleplayMeta/);
assert.match(saveSession, /existingData\.pendingTurn/);
assert.match(saveSession, /existingData\.openingMessage/);
assert.match(saveSession, /existing\.data\.chat_mode==='encounter'/);
assert.match(saveSession, /existing\.data\.status==='archived'/);
assert.match(saveSession, /const currentRowFields=\[/);
assert.match(saveSession, /s\.cloudCharacterSnapshotLoaded===true\?\[\]:\['character_snapshot'\]/);
assert.match(saveSession, /s\.cloudSessionDataLoaded\?\[\]:\['session_data'\]/);
assert.match(saveSessionBody, /if \(!s\.cloudOwned \|\| s\.cloudSnapshotNeedsRepair===true \|\| !priorSnapshot\.id\) row\.character_snapshot=snapshot/);
assert.doesNotMatch(saveSession, /character_snapshot:snapshot, session_data:/);
assert.match(saveSessionBody, /m\.cloudSynced !== true/,
  "saving a chat must not upsert player messages already persisted in Supabase");
assert.match(saveSessionBody, /message\.cloudSynced=true/,
  "successfully upserted player messages must be marked as synchronized");
assert.match(chatData, /lastMessagePreview/);
assert.match(chatData, /lastMessageAt/);
const safeSaver = between("async function saveChatSessionSafely(s)", "async function refreshWalletBalance");
assert.match(safeSaver, /syncedUserMessageIds/,
  "serialized saves must propagate successful message sync markers to the live session");

const searchJump = between("async function jumpToChatSearchHit(button)", "async function returnChatToLatest(kind)");
assert.equal((searchJump.match(/\.limit\(2\)/g)||[]).length,4,
  "single and group search jumps must load only two neighboring messages on each side of the target");
assert.match(searchJump, /s\.cloudHasMoreMessages=\(b\.data\|\|\[\]\)\.length===2/);
assert.match(searchJump, /groupPrototype\.historyHasMore=\(b\.data\|\|\[\]\)\.length===2/);

const renderConversation = between("function renderConversation()", "function formatMessage");
assert.match(renderConversation, /data-chat-history-action/);
assert.match(renderConversation, /lastRenderedConversationId !== s\.id/);
assert.match(renderConversation, /isConversationEntry\|\|!s\.cloudMessagesLoaded/);
assert.match(renderConversation, /loadCloudSessionMessages\(s\.id,\{refresh:true\}\)/,
  "entering a cached conversation must refresh cloud messages once, without refreshing on every rerender");
assert.match(renderConversation, /refresh:button\.dataset\.chatHistoryAction==='retry'/,
  "the retry control must be able to retry a previously loaded session");
const renderMessages = between("function renderMessages(scroll = true)", "function memorySize");
assert.ok(renderMessages.includes("$('messages').innerHTML = historyControl + s.messages"),
  "the history control must be rendered as the first in-flow row of the scrollable transcript");
assert.match(renderMessages, /s\.cloudOwned && \(!s\.cloudMessagesLoaded \|\| s\.cloudMessagesLoading \|\| s\.cloudHasMoreMessages\) && m\.id === 'opening-' \+ s\.id/,
  "the synthetic opening must stay hidden until every older single-chat page has loaded");
assert.doesNotMatch(renderMessages, /chatHistoryTopbar|position:sticky|data-history-top-control/,
  "single-chat pagination must be the first in-flow row of the scrollable transcript, not a fixed header");
const groupHistory = between("async function groupLoadOlderMessages()", "async function openGroupBackgroundSettings");
const renderGroup = between("function renderGroupConversation()", "let groupBackgroundTimer");
assert.match(renderGroup, /const messageRows=groupHistoryControl\+initialOpeningRow\+g\.messages/);
assert.match(renderGroup, /initialOpening && !g\.historyHasMore/,
  "the group opening must remain hidden until all older group pages have loaded");
assert.match(renderGroup, /data-chat-history-action="older"/,
  "group history must use the same explicit click-to-load control as single chat");
assert.doesNotMatch(renderGroup, /groupMessages\.addEventListener\('click'/,
  "group history must not keep a separate per-render click handler");
assert.match(html, /document\.addEventListener\('click',[\s\S]{0,450}data-chat-history-action[\s\S]{0,450}groupLoadOlderMessages/,
  "single and group history controls must use one stable document-level click delegate");
assert.match(groupHistory, /oldestLoaded=\(g\.messages\|\|\[\]\)\.find/,
  "group history must recover its cursor from the oldest loaded row instead of silently returning");
assert.doesNotMatch(groupHistory, /historyLoading\|\|!cursor\)return/,
  "a missing group cursor must be surfaced instead of leaving a dead button");
assert.doesNotMatch(renderGroup, /data-action="group-history-load-older"/,
  "the separate group-only history action must be removed");
assert.doesNotMatch(renderConversation, /chat-history-topbar|chatHistoryTopbar/);
assert.doesNotMatch(renderConversation, /historyMessages\.addEventListener\('click'/);
assert.match(renderConversation, /History pagination clicks are handled once by the shared document-level delegate/);
assert.match(renderMessages, /s\.cloudMessagesErrorOlder\?'older':'retry'/,
  "a failed older page must retry the same cursor instead of refreshing the newest page");
assert.match(renderMessages, /重新載入/);
assert.match(renderMessages, /messageInput\.disabled=true/);
assert.match(renderMessages, /sendButton\.disabled=sending\|\|loadingHistory/);

const groupOpen = between("async function groupOpen(groupId)", "async function groupLoadOlderMessages");
assert.doesNotMatch(groupOpen, /syncGroupDiaryCloud|ensureGroupDiaryCloudSynced/,
  "opening a group chat must not download the full legacy diary payload");
assert.match(groupOpen, /groupDiaryCloudReady\.delete\(groupId\)/,
  "reopening a group should refresh the diary on its next explicit open");
const groupDiaryOverlay = between("function renderGroupChatOverlay(kind)", "function renderGroupStatusShell(");
assert.match(groupDiaryOverlay, /ensureGroupDiaryCloudSynced\(group\.id\)/,
  "the legacy group diary should synchronize only when its overlay is opened");
assert.match(groupDiaryOverlay, /groupDiaryCloudReady\.get\(group\.id\)/,
  "a synchronized group diary must not be downloaded again on repeated overlay renders");
const groupDiarySync = between("async function syncGroupDiaryCloud(groupId)", "function ensureGroupDiaryCloudSynced");
assert.match(groupDiarySync, /select\('group_id,owner_id,memories,updated_at'\)/,
  "the full diary payload remains available for the diary's explicit sync path");

console.log("Chat lazy hydration, single-session loading, pagination, and legacy safety checks passed.");

const storyStart = between("async function findExistingStoryChatSessionFallback", "function visibleSessions");
assert.match(storyStart,/\.eq\('user_id',userId\)/);
assert.match(storyStart,/\.eq\('character_id',characterId\)/);
assert.match(storyStart,/\.is\('deleted_at',null\)/);
assert.match(storyStart,/\.limit\(10\)/);
assert.match(storyStart,/\.limit\(500\)/);
assert.match(storyStart,/function isMissingRpcSchemaCacheError/);


const backgroundPicker = frontend.slice(frontend.indexOf('function renderChatSettingsOverlay'), frontend.indexOf('function groupDiaryStorageKey'));
assert.ok(frontend.includes("awaitingAuthoritativeBackground=s.cloudOwned===true&&s.cloudSessionDataLoaded!==true"),
  "cloud-owned chats must not flash a stale avatar before authoritative session data loads");
assert.ok(frontend.includes("selectedBackground==='none'||selectedBackground.startsWith('memory-photo:')||awaitingAuthoritativeBackground"),
  "saved memory-photo backgrounds must remain hidden until their signed URL is ready");
assert.ok(backgroundPicker.includes(".eq('chat_type','group')") && backgroundPicker.includes(".eq('group_id',ctx.id)"),
  "group background picker must query photos for the active group");
assert.ok(backgroundPicker.includes("memoryPhotoSignedUrlManager.getMany"),
  "group background thumbnails must use the shared signed URL manager");
assert.ok(!backgroundPicker.includes("ctx.group.memoryPhotos||[]"),
  "group picker must not depend on an unhydrated in-memory photo list");
