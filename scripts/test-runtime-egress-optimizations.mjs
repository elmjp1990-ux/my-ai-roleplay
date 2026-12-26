import assert from "node:assert/strict";
import fs from "node:fs";

const html=fs.readFileSync("index.html","utf8")+"\n"+fs.readFileSync("app.js","utf8")+"\n"+fs.readFileSync("chat-session-messages.js","utf8");
const modalRenderer=fs.readFileSync("modal-renderer.js","utf8");
const uiCss=fs.readFileSync("poyozz-ui.css","utf8");
const between=(start,end)=>{
  const from=html.indexOf(start),to=html.indexOf(end,from+start.length);
  assert.notEqual(from,-1,"missing source block: "+start);
  assert.notEqual(to,-1,"missing end marker: "+end);
  return html.slice(from,to);
};

const turn=between("async function executePendingChatTurn(s)","function toast(text)");
assert.doesNotMatch(turn,/await loadStoryRelationshipState\(s\)/,
  "settled Story turns must not fetch relationship state a second time after render");
assert.match(turn,/storyPhoneRuntimeCache\.delete\(String\(user\.uid\|\|''\)\+':'\+s\.id\)/,
  "a settled Story turn must invalidate the in-memory phone state cache");

const conversation=between("function renderConversation()","function formatMessage");
assert.match(conversation,/if \(s\.storyMode\) void loadStoryRelationshipState\(s\)/,
  "the relationship meter must still refresh through the normal render path");

const groupOpen=between("async function groupOpen(groupId)","async function openGroupBackgroundSettings");
assert.match(groupOpen,/const groupListWasLoaded=g\.groupsLoaded===true/);
assert.match(groupOpen,/if\(groupListWasLoaded\)\{/);
assert.match(groupOpen,/g\.groupMembers\[group\.id\]/);
assert.match(groupOpen,/archived_at/);
assert.match(groupOpen,/if\(group\.archived_at\)/,
  "opening an archived group must not reinsert it into the visible list");
assert.match(groupOpen,/from\('chat_group_members'\)\.select\('id,group_id,character_id,position,scene_id,character_snapshot,phone_notifications'\)/,
  "group hydration must read the canonical persisted phone column directly");
assert.match(groupOpen,/const phoneNotifications=Array\.isArray\(m\.phone_notifications\)\?m\.phone_notifications:\[\]/,
  "group phone state must come only from the persisted member column");
assert.doesNotMatch(groupOpen,/snapshot\.phoneNotifications/,
  "legacy character snapshot phone fallback must be removed");
assert.doesNotMatch(groupOpen,/void groupLoadList\(true\)/,
  "opening a group must not force a full group-list/member/preview reload");

assert.match(groupOpen,/\.order\('created_at',\{ascending:false\}\).*\.limit\(window\.PoyozzListPagination\.pageSize\('messages'\)\)/,
  "opening a group must fetch only the newest five-message page in reverse chronological query order");
assert.doesNotMatch(groupOpen,/\.limit\(50\)/,
  "group initial history must not fetch fifty messages");
assert.match(groupOpen,/oldestInitialMessage=initialMessageRows\.at\(-1\)/,
  "the first page must retain a stable cursor at its oldest fetched row");
const singleHistory=fs.readFileSync("chat-session-messages.js","utf8");
assert.match(singleHistory,/pageSize\('messages'\)\|\|5/,
  "single Story and Encounter chats must initially hydrate only five messages per request");
assert.match(singleHistory,/\.limit\(pageSize\)/,
  "single Story and Encounter chat pagination must apply the shared five-message page size");
assert.match(singleHistory,/session\.encounterMode/,
  "the shared single-chat history loader must retain Encounter metadata handling");
assert.doesNotMatch(singleHistory,/\.limit\(50\)|pageSize=50/,
  "single and Encounter chat history must not regress to large initial pages");
const groupHistory=between("async function groupLoadOlderMessages()","async function openGroupBackgroundSettings");
const searchJump=between("async function jumpToChatSearchHit(button)","async function returnChatToLatest(kind)");
assert.equal((searchJump.match(/\.limit\(2\)/g)||[]).length,4,
  "single and group search jumps must load only two neighboring messages on each side of the target");
assert.ok(groupHistory.includes("const oldest=page.at(-1);"),
  "the next cursor must use the oldest row in the descending page to avoid skipping messages");
assert.match(groupHistory,/\.or\(olderFilter\)/,
  "older pages must use a keyset cursor instead of offset pagination");
assert.match(groupHistory,/\.order\('id',\{ascending:false\}\)\.limit\(window\.PoyozzListPagination\.pageSize\('messages'\)\)/,
  "older pages must use a deterministic tie-breaker and the shared five-message page size");
assert.doesNotMatch(groupHistory,/\.limit\(50\)/,
  "older group history must also remain limited to five messages per request");
assert.match(groupHistory,/existing=new Set/,
  "overlapping page results must not duplicate already loaded messages");
assert.match(groupHistory,/historyScrollAnchor=before/,
  "loading older messages must preserve the reader's scroll position");
assert.match(html,/data-chat-history-action="older"/,
  "the group conversation must expose the shared explicit older-history button");
assert.doesNotMatch(html,/groupMessages\.addEventListener\('click'/,
  "group history must not retain a separate per-render click handler");
assert.match(html,/document\.addEventListener\('click',[\s\S]{0,450}data-chat-history-action[\s\S]{0,450}groupLoadOlderMessages/,
  "single and group history must share one stable click delegate");
assert.match(groupHistory,/oldestLoaded=\(g\.messages\|\|\[\]\)\.find/,
  "group pagination must recover the cursor from the oldest loaded message when needed");
assert.doesNotMatch(html,/group-history-load-older/,
  "the group-only history action must be removed");

const groupSend=between("async function groupSendTurn()","async function groupRefreshList()");
assert.match(groupSend,/functions\.invoke\('group-chat-turn'/,"group sends must use the server-authoritative AI Edge Function");
assert.match(groupSend,/requestKey,content/,"group sends must reuse a stable idempotency key and exact message content");
assert.match(groupSend,/\.eq\('turn_id',turnId\)/,
  "after sending, only the persisted turn's messages may be fetched");
assert.doesNotMatch(groupSend,/\.eq\('group_id',activeGroupId\)\.is\('deleted_at',null\)\s*\.order\('created_at'/,
  "after sending, the client must not refetch the full group history");
assert.match(groupSend,/existingMessageIds/,"idempotent retries must not append duplicate local messages");
assert.match(groupSend,/responseBody\?\.status==='refunded'[\s\S]*await refreshWalletBalance\(\)[\s\S]*g\.pendingRequest=null/,
  "a lost refund response followed by an idempotent retry must refresh the wallet and release the pending request key");
assert.match(groupSend,/responseBody\?\.status==='content_rejected'/,
  "a retried content rejection must be presented as refunded instead of a generic failure");
assert.match(groupSend,/g\.messages=\[\.\.\.\(g\.messages\|\|\[\]\),\.\.\.newMessages\.filter/,
  "new turn messages must append to the existing complete history");

const phone=fs.readFileSync("phone-modal.js","utf8");
assert.match(phone,/async function renderPhoneModal\(dependencies\)/,
  "Story phone rendering must live in its extracted runtime module");
assert.match(phone,/cacheIsFresh/);
assert.match(phone,/Date\.now\(\)-cached\.fetchedAt<15000/);
assert.match(phone,/storyPhoneRuntimeCache\.get\(cacheKey\)/);
assert.match(phone,/storyPhoneRuntimeCache\.set\(cacheKey/);
assert.match(phone,/storyPhoneRuntimeCache\.size>100/);


const profileSave=between("async function saveSupabaseProfile(account)","async function savePersonaPresets(account)");
assert.match(profileSave,/rpc\('save_my_profile'/);
assert.match(profileSave,/rpc\('get_my_private_profile_data'/,
  "profile save must retain owner-scoped private-field verification");
assert.match(profileSave,/stablePersonaJson\(privateData\.persona_presets/);
const personaSave=between("async function savePersonaPresets(account)","async function loginWithGoogle()");
assert.match(personaSave,/await saveSupabaseProfile\(account\)/);
assert.doesNotMatch(personaSave,/\.rpc\(/,
  "persona save must not repeat the private-profile verification RPC already performed by saveSupabaseProfile");

const illustrations=between("async function syncCharacterIllustrations(character,userId)","async function ");
assert.match(illustrations,/oldGalleryById=new Map\(oldGallery\.map\(row=>\[row\.id,row\]\)\)/,
  "illustration sync must reuse the already-loaded gallery metadata for change detection");
assert.match(illustrations,/insertedGallery\.includes\(item\.id\)\|\|replacedGallery\.some\(change=>change\.row\.id===item\.id\)\s*\|\|\(previous&&String\(previous\.display_name\|\|''\)===expectedName\)/,
  "new rows and unchanged labels must not trigger redundant UPDATE requests");
assert.match(illustrations,/expectedGalleryNames=new Map/,
  "persisted gallery labels must still be verified after synchronization");

const authCoalescer=between("const verifiedAuthUserInflight = new Map()","async function loadSupabaseCharacters(user,options={})");
assert.match(authCoalescer,/client\.auth\.getUser\(\)/,
  "concurrent login hydration must still verify the current user with Supabase");
assert.match(authCoalescer,/verifiedAuthUserInflight\.get\(expectedUid\)/,
  "concurrent auth verification for the same UID must share the in-flight request");
assert.match(authCoalescer,/verifiedAuthUserInflight\.delete\(expectedUid\)/,
  "auth verification must not be cached after the request settles");
const ownerLoader=between("async function loadSupabaseCharacters(user,options={})","async function getCharacterIllustrationSignedUrl");
assert.match(ownerLoader,/getVerifiedAuthUser\(user\.id\)/,
  "owner character hydration must use the shared verified-auth request");
const cloudSessions=fs.readFileSync("chat-session-sync.js","utf8");
assert.match(cloudSessions,/getVerifiedAuthUser\(user\.id\)/,
  "chat session hydration must use the shared verified-auth request");
assert.doesNotMatch(ownerLoader,/client\.auth\.getUser\(\)/,
  "owner hydration must not issue its own duplicate auth verification");
assert.doesNotMatch(cloudSessions,/client\.auth\.getUser\(\)/,
  "chat hydration must not issue its own duplicate auth verification");
assert.match(cloudSessions,/pageSize\('chatSessions'\)/,
  "single chat list pages must use the shared ten-row page size");
assert.match(cloudSessions,/\.eq\('session_data->>pinned','true'\)/,
  "the missing-RPC fallback must retain pinned-only single-chat filtering");
assert.match(cloudSessions,/rpc\('get_story_chat_sessions_page'/,
  "normal operation must deduplicate the latest active Story session per character on the server");
assert.match(cloudSessions,/session_data->>pinned\.eq\.false,session_data->>pinned\.is\.null/,
  "the single chat page query must exclude pinned sessions");
assert.match(cloudSessions,/rpc\('get_story_chat_sessions_page'/,
  "single chat list pages must use server-side latest-session-per-character pagination");
assert.match(cloudSessions,/p_pinned:pinned,p_offset:offset,p_limit:pageSize\+1/,
  "story chat pagination must use bounded one-row-lookahead RPC requests");
assert.match(cloudSessions,/\.range\(offset,offset\+pageSize\)/,
  "the missing-RPC compatibility fallback must remain bounded");
assert.match(cloudSessions,/if \(!onlySessionId && !pagedList\)/,
  "loading another single-chat page must not evict sessions already loaded from prior pages");
assert.match(html,/loadCloudChatSessions\(currentUser\(\),\{loadMore:true\}\)/,
  "the shared chat-list sentinel must request the next single-chat page");
assert.match(html,/canLoadSessions=chatSessionListPager\.initialLoaded&&chatSessionListPager\.hasMore/,
  "the chat list must keep a continuation sentinel while single-chat pages remain");
assert.match(cloudSessions,/session_last_assistant_message_at:session_data->>lastAssistantMessageAt/,
  "paged session metadata must still include the unread indicator timestamp");
assert.match(cloudSessions,/session_last_read_at:session_data->>lastReadAt/,
  "paged session metadata must still include the read cursor");
assert.match(cloudSessions,/const listSessionSelect=\[/,
  "chat list hydration must use a dedicated compact field projection");
const compactChatListProjection=cloudSessions.slice(cloudSessions.indexOf("const listSessionSelect=["),cloudSessions.indexOf("const sessionSelect=",cloudSessions.indexOf("const listSessionSelect=[")));
assert.doesNotMatch(compactChatListProjection,/session_story_world_state|session_opening_message|session_pending_turn|session_persona/,
  "chat list pages must not transfer story-world state, full opening messages, persona or pending-turn payloads");
assert.match(cloudSessions,/pagedList\?listSessionSelect:fullSessionSelect/,
  "full session metadata must remain available for direct session hydration only");

assert.match(cloudSessions,/pager\.pinnedLoaded=true[\s\S]*pager\.initialLoaded=true/,
  "the pinned set and first unpinned page must be marked loaded only after both queries succeed");
assert.match(cloudSessions,/if \(pagedList && route\.page === 'chat'\) render\(\)/,
  "a completed page must refresh the visible chat list and its continuation sentinel");



const chatAuthorProfiles=between("async function loadChatSessionAuthorProfiles(uid, authorIds)", "async function loadCloudChatSessions");
assert.match(chatAuthorProfiles,/publicAuthorProfileLoaded\.add\(profile\.id\)/,
  "chat-list profile hydration must populate the shared loaded-profile cache to avoid refetching the same author on detail navigation");


const groupEdge=fs.readFileSync("supabase/functions/group-chat-turn/index.ts","utf8");
const groupMigration=fs.readFileSync("supabase/migrations/20261114180000_group_ai_single_orchestrator.sql","utf8");
const sharedOpenRouter=fs.readFileSync("supabase/functions/_shared/openrouter-chat-completions.ts","utf8");
const singleEdge=fs.readFileSync("supabase/functions/chat-turn/index.ts","utf8");
const singleEnvelope=fs.readFileSync("supabase/functions/_shared/story-turn-envelope.ts","utf8");
const sharedRoleplayGuidelines=fs.readFileSync("supabase/functions/_shared/roleplay-response-guidelines.ts","utf8");
const groupEnvelope=fs.readFileSync("supabase/functions/_shared/group-turn-envelope.ts","utf8");
assert.match(sharedOpenRouter,/deepseek\/deepseek-v4-flash-20260423/,"single and group chat must share the approved DeepSeek V4 Flash model");
assert.match(groupEdge,/parseGroupTurnEnvelopeDetailed\(provider\.result\.text, speakers, asText\(group\.player_name\)/,"group output parsing must use the actual player name for configured phone-field titles");
assert.match(groupEdge,/phone_updates 必須完整遵守上方唯一資料契約/,"group phone metadata must follow the one canonical schema");
assert.match(groupEdge,/群組建議回覆｜每回合必填/,"group suggestions must be mandatory every turn");
assert.match(groupEdge,/phone_updates、story_world_state、suggested_replies 都是必填欄位/,"group metadata must be required rather than optional");
assert.match(groupEdge,/故事世界狀態唯一資料契約/,"group turns must require the shared canonical story world-state schema");
assert.match(groupEdge,/story_world_state 必須完整遵守上方唯一資料契約，不可省略/,"group world state must not be treated as optional metadata");
assert.match(groupEnvelope,/asText\(rawWorldState\.story_time\)/,"group parser must read the canonical story_time field");
assert.doesNotMatch(groupEnvelope,/rawWorldState\.time|rawWorldState\.location/,"group parser must not retain legacy world-state aliases");
assert.match(singleEdge,/failureStage: "envelope_validation", failureCode: "invalid_story_envelope"/,"invalid single-chat JSON envelopes must be rejected before persistence");
assert.match(singleEnvelope,/if \(!reply\) return \{ \.\.\.fallback, reply: "" \}/,"a JSON control object without reply must never be surfaced as dialogue");
assert.match(singleEnvelope,/extractExplicitPlayerAppearance/,"single-chat phone state must derive player outfit only from explicit current-message evidence");
assert.match(singleEnvelope,/index === explicitPlayerAppearanceIndex && explicitPlayerAppearance/,"explicit player outfit evidence must update the author-configured player appearance field even when model phone_events are omitted");
assert.match(singleEdge,/phone_events 是每回合必要欄位，不得整個省略/,"single-chat prompt must require the full Story Phone state payload on every turn");
assert.match(singleEdge,/最多 8 筆；不得自行改成公版五欄/,"single-chat Story Phone must follow author-defined fields rather than a fixed template");
assert.doesNotMatch(singleEdge,/responseFormat: \\{ type: "json_object" \\}/,"single roleplay generation must not send JSON mode because DeepInfra returned the format descriptor as dialogue");
assert.doesNotMatch(groupEdge,/responseFormat: \\{ type: "json_object" \\}/,"group roleplay generation must use the same prompt-driven JSON transport as single chat");
assert.match(groupEnvelope,/fallbackNotifications/,"missing group phone fields must preserve prior state or use safe defaults");
assert.match(groupEnvelope,/Array\.isArray\(row\.notifications\)/,"group phone parsing must accept only the canonical notifications array");
assert.doesNotMatch(groupEnvelope,/row\.updates|row\.notice|notice_title|notice_body/,"legacy group phone payload aliases must be removed");
assert.match(groupEdge,/【手機通知唯一資料契約】phone_updates 必須使用唯一固定格式/,"the model prompt must explicitly require the canonical group phone payload");
assert.ok(groupEdge.includes("每一則都必須由「一段玩家可執行的動作」加上「一段玩家實際會說出口的對白」組成"),"each group suggestion must pair a player action with spoken dialogue");
assert.match(groupEnvelope,/buildStoryPhonePrompts\(raw\)/, "group phone parsing must share the single-chat field defaults");
assert.match(groupEnvelope,/configuredPrompts\(speaker\)\.map/, "group phone fields must retain author-defined ordering");
assert.match(singleEdge,/buildRoleplayResponseGuidelines\("single"\)/,"single chat must use the canonical shared roleplay response contract");
assert.match(groupEdge,/buildRoleplayResponseGuidelines\("group"\)/,"group chat must use the same canonical roleplay response contract");
assert.match(sharedRoleplayGuidelines,/至少 600 個中文字元/,"the shared long-reply target must be at least 600 Chinese characters");
assert.doesNotMatch(sharedRoleplayGuidelines,/POYOZZ_ROLEPLAY_MAX_COMPLETION_TOKENS/,"the shared writing contract must not define an application completion-token cap");
assert.doesNotMatch(singleEdge,/maxTokens\s*:/,"single chat must not pass an application-level completion-token cap");
assert.doesNotMatch(groupEdge,/maxTokens\s*:/,"group chat must not pass an application-level completion-token cap");
assert.match(sharedRoleplayGuidelines,/不可在 600 字前草率結束/,"normal roleplay turns must not end before 600 Chinese characters");
assert.match(sharedRoleplayGuidelines,/一段動作／敘事 → 一段角色對白/,"roleplay output must alternate action narration and character dialogue in paired paragraphs");
assert.match(sharedRoleplayGuidelines,/篇幅是必須遵守的生成要求/,"short but usable replies must still be persisted without length-based rejection");
assert.match(sharedRoleplayGuidelines,/不得用字數不足作為拒絕/,"short but usable replies must never be rejected for length");
assert.match(sharedOpenRouter,/body\.max_tokens = Math\.floor\(Number\(options\.maxTokens\)\)/,"OpenRouter must apply only the optional output-token ceiling");
assert.doesNotMatch(sharedOpenRouter,/min_tokens|minimum_tokens/,"the shared generation request must not set a minimum output-token requirement");
assert.match(sharedRoleplayGuidelines,/主動敘事與事件推進/,"the shared response contract must include proactive story progression");
assert.match(groupEdge,/requestOpenRouterChatCompletion\(/,"group chat must reuse the shared OpenRouter client");
assert.match(sharedOpenRouter,/buildOpenRouterProviderOptions\(/,"all chat modes must share the approved no-training provider allowlist");
assert.match(sharedOpenRouter,/AbortController/,"the shared provider request must retain a bounded timeout");
assert.match(groupEdge,/findPrivateContextLeak/,"group output must pass private-context leak screening");
assert.match(groupEdge,/requestOpenRouterChatCompletion\(/,"group turns must call the shared provider request helper");
assert.match(groupMigration,/reserve_group_chat_turn/);
assert.match(groupMigration,/complete_group_chat_turn/);
assert.match(groupMigration,/refund_group_chat_turn/);
assert.match(groupMigration,/status IN \('reserved', 'settled', 'refunded'\)/);
assert.match(groupMigration,/GRANT EXECUTE ON FUNCTION public\.reserve_group_chat_turn[\s\S]*TO service_role/);
assert.match(groupMigration,/g\.deleted_at IS NULL/,
  "new group reservations must reject soft-deleted groups while holding the parent lock");
assert.match(groupEdge,/\.is\("deleted_at", null\)/,
  "the Edge Function must not load context from a group deleted after reservation");
const completeRpc=groupMigration.slice(groupMigration.indexOf("CREATE OR REPLACE FUNCTION public.complete_group_chat_turn"),groupMigration.indexOf("CREATE OR REPLACE FUNCTION public.refund_group_chat_turn"));
assert.match(completeRpc,/SELECT g\.deleted_at INTO v_group_deleted_at[\s\S]*FOR UPDATE[\s\S]*group_deleted_during_generation/,
  "completion must lock the parent and reject writes when deletion won the generation race");
const refundRpc=groupMigration.slice(groupMigration.indexOf("CREATE OR REPLACE FUNCTION public.refund_group_chat_turn"),groupMigration.indexOf("REVOKE ALL ON FUNCTION public.reserve_group_chat_turn"));
assert.match(refundRpc,/FROM public\.chat_groups g WHERE g\.id = v_group_id FOR UPDATE/,
  "refund must use parent-first locking while remaining available for soft-deleted groups");
assert.match(groupMigration,/wallet_transactions_group_turn_idempotency_uidx/,
  "group charge/refund ledger entries must have a unique per-turn operation/currency guard");
assert.match(groupEdge,/const TIMEOUT_MS = 55_000/,
  "group AI generation must have a fixed 55-second server-side deadline");
assert.match(groupEdge,/errorName === "AbortError"[\s\S]*refund\(admin, user\.id, turnId, "provider_timeout"\)[\s\S]*status: refunded\.confirmed \? "timed_out" : "needs_reconciliation"/,
  "a confirmed server-side AI timeout must refund the reserved player charge");
assert.match(groupSend,/groupTurnFailureMessage\(turnResult\)/,
  "group send must route every confirmed failure through the shared user-facing message mapper");
assert.match(html,/function groupTurnFailureMessage\(result\)[\s\S]*provider_timeout_watchdog[\s\S]*費用已全額退還，沒有扣款/,
  "players must be told clearly that a timed-out group request was refunded");
assert.match(groupMigration,/v_cost := v_member_count \* 3/,
  "group price must remain 3 credits per character");
assert.match(groupMigration,/v_silver := LEAST\(COALESCE\(v_wallet\.silver_coins, 0\), v_cost\)/,
  "silver coins must be consumed before diamonds");
assert.match(groupMigration,/v_diamonds := v_cost - v_silver/,
  "diamonds must cover only the remaining group-turn cost");
assert.match(groupMigration,/v_charge\.status = 'refunded'[\s\S]*RETURN QUERY SELECT 'refunded'/,
  "repeating a refund must return the prior refund without crediting the wallet again");
assert.match(groupMigration,/v_charge\.status = 'settled' OR v_turn\.status = 'completed'[\s\S]*completed_group_turn_cannot_be_refunded/,
  "a settled/completed turn must never be refundable");
assert.match(groupMigration,/SET status = 'settled'[\s\S]*WHERE group_turn_id = p_turn_id AND status = 'reserved'/,
  "settlement must transition only a reserved charge");
assert.doesNotMatch(html,/append_chat_group_mock_turn/,"frontend must no longer call the deterministic mock RPC");
assert.match(html,/group_chat_turn_charge: '群組聊天回覆扣款'/,"wallet history must label group turn charges");
assert.match(html,/group_chat_turn_refund: '群組聊天失敗退款'/,"wallet history must label group turn refunds");

const groupListHydration=between("async function groupHydrateListRows(groups)","async function groupLoadList(force=false,loadMore=false)");
assert.match(groupListHydration,/rpc\(\s*'get_my_group_list_previews'/,'group list must batch latest-message previews through one RPC per page');
assert.doesNotMatch(groupListHydration,/chat_group_messages/,'group list must not issue one latest-message query per group');
assert.match(groupListHydration,/for\(let i=0;i<groupIds\.length;i\+=10\)/,'group list must split pinned and regular pages into at-most-ten-ID preview batches');
const groupPreviewMigration=fs.readFileSync('supabase/migrations/20261114230000_batch_group_list_previews.sql','utf8');
assert.match(groupPreviewMigration,/cardinality\(p_group_ids\) NOT BETWEEN 1 AND 10/,'group preview RPC must reject unbounded ID arrays');
assert.match(groupPreviewMigration,/g\.owner_id = auth\.uid\(\)/,'group preview RPC must scope results to the authenticated owner');
assert.match(groupPreviewMigration,/CROSS JOIN LATERAL/,'group preview RPC must perform a bounded latest-message lookup per group');
assert.match(groupPreviewMigration,/ORDER BY m\.created_at DESC, m\.sequence_no DESC[\s\S]*LIMIT 1/,'group preview RPC must fetch only the newest message per group');
assert.match(groupPreviewMigration,/SECURITY INVOKER/,'group preview RPC must preserve caller RLS');
assert.match(fs.readFileSync('.github/workflows/group-chat-transaction-tests.yml','utf8'),/group-chat-list-preview-scenarios\.sql/,'group preview RPC SQL behavior must run in CI');
const groupList=between("async function groupLoadList(force=false,loadMore=false)","async function groupOpen(groupId)");
assert.match(groupList,/pageSize\('groupSessions'\)/,
  "group chat lists must use the shared ten-row page size");
assert.match(groupList,/\.eq\('pinned',true\)/,
  "pinned groups must load independently from the unpinned ten-row page");
assert.match(groupList,/pinned\.eq\.false,pinned\.is\.null/,
  "the paginated group query must exclude pinned rows");
assert.match(groupList,/\.range\(g\.groupListOffset,g\.groupListOffset\+pageSize\)/,
  "group list pages must be fetched by the backend in bounded ranges");
assert.match(groupList,/groupHydrateListRows\(newRows\)/,
  "member, avatar and preview hydration must be restricted to newly loaded groups");
assert.match(groupList,/g\.groupListHasMore=rawCurrentPage\.length>pageSize/,
  "group list continuation must stop when the backend returns a short page");
assert.match(groupList,/mergeUnique\(g\.groups,newRows,group=>group\.id\)/,
  "group list continuation must append without duplicating already loaded groups");
assert.match(html,/chatListSentinel/);
assert.match(html,/groupLoadList\(false,true\)/,
  "the group list sentinel must request the next page");

const authorProfileModule=fs.readFileSync("author-profile.js","utf8");
const followedAuthorsPaginationSource=fs.readFileSync("followed-authors.js","utf8");
const authorLatestLoader=between("async function loadPublicAuthorLatestCharacters","let publicCharactersLoadPromise");
const followedAuthorBatchMigration=fs.readFileSync('supabase/migrations/20261115090000_batch_followed_author_latest_characters.sql','utf8');
assert.match(authorProfileModule,/loadAuthorCharacterPage\(authorId,\s*page\.offset\)/,
  "author profile presentation must delegate each page to the app-owned data loader");
assert.match(html,/async function loadPublicAuthorCharacterPage\(authorId,offset=0\)/,
  "author profile character data must be loaded through the app data layer");
assert.match(html,/\.range\(offset,offset\+pageSize-1\)/,
  "author profile data must use bounded twenty-row backend pages");
assert.match(authorProfileModule,/PoyozzListPagination\.observeEnd/,
  "author profile lists must use the shared scroll pagination observer");
assert.match(followedAuthorsPaginationSource,/loadPublicAuthorLatestCharacters\(pageAuthorIds\)/,
  "followed-author presentation must delegate latest-character hydration to the app data layer");
assert.match(html,/async function loadPublicAuthorLatestCharacters\(authorIds=\[\]\)/,
  "followed-author latest characters must use a centralized app-owned query");
assert.match(authorLatestLoader,/get_public_author_latest_characters/,
  "followed-author cards must use the bounded batch RPC");
assert.match(authorLatestLoader,/rows\.slice\(0,4\)\.map\(mapPublicCharacterRow\)/,
  "followed-author cards must render only four of the five fetched previews");
assert.match(authorLatestLoader,/hasMore:rows\.length>4/,
  "the fifth row must be used only to determine whether MORE is available");
assert.doesNotMatch(followedAuthorsPaginationSource,/await loadPublicSupabaseCharacters\(\)/,
  "followed-author cards must not trigger a full public-character catalogue fetch");
const paginationModule=fs.readFileSync("list-pagination.js","utf8");
assert.match(paginationModule,/explore:\s*20/);
assert.match(paginationModule,/authorCharacters:\s*10/);
assert.match(paginationModule,/chatSessions:\s*10/);
assert.match(paginationModule,/groupSessions:\s*10/);
assert.match(paginationModule,/encounterMemories:\s*10/);
assert.match(paginationModule,/messages:\s*5/);
assert.match(paginationModule,/function observeEnd/);
const exploreLoader=between("async function loadPublicCharacterRows(offset=0)","// Concurrent login hydrators");
assert.match(html,/publicCharacterPageSize = window\.PoyozzListPagination\.pageSize\('explore'\)/,
  "Explore must use the shared twenty-character page size");
assert.match(exploreLoader,/\.range\(offset,offset\+publicCharacterPageSize-1\)/,
  "Explore public characters must be fetched from Supabase in bounded backend pages");
assert.match(exploreLoader,/mergeUnique\(state\.characters,publicCharacters,character=>character\.id\)/,
  "Explore continuation must append newly fetched characters without duplicating loaded rows");
assert.match(exploreLoader,/window\.loadNextPublicCharacterPage/,
  "Explore must expose a dedicated next-page loader");
assert.match(exploreLoader,/if\(characterId\)[\s\S]*?\.eq\('id',characterId\)/,
  "direct public-character links must hydrate their exact character without scanning the catalogue");
assert.match(html,/loadPublicCharacterById=characterId=>loadPublicSupabaseCharacters\(\{characterId\}\)/,
  "the direct character hydrator must be available to detail and group routes");
const detailPage=between("function renderDetail()","function renderAuthor()");
assert.match(detailPage,/window\.loadPublicCharacterById\(characterId\)/,
  "a directly opened public character detail page must fetch its own row when it is not in the current Explore page");
assert.match(html,/await window\.loadPublicCharacterById\(characterId\)/,
  "opening a public character from a group must hydrate that exact character instead of resetting Explore to page one");

const exploreGrid=between("function renderGrid({append=false}={})","async function loadPublicCharacterPrimaryIllustration");
assert.match(exploreGrid,/list\.slice\(0,limit\)/,
  "Explore must cap visible character cards to the current twenty-item display page");
assert.match(exploreGrid,/pageSize\('explore'\)/,
  "Explore scroll continuation must advance by twenty visible cards");
assert.match(exploreGrid,/PoyozzListPagination\.observeEnd/,
  "Explore must use the shared IntersectionObserver lifecycle rather than a separate observer implementation");

assert.match(exploreGrid,/window\.loadNextPublicCharacterPage\(\)/,
  "Explore must fetch another backend page when the loaded rows are exhausted");
assert.match(exploreGrid,/characterVideoObserver\.unobserve\(previousVideo\)/,
  "Explore pagination must preserve the existing video-node reuse behavior");

const encounterMemory=between("function loadEncounterMemoryList(panel,session)","async function loadEncounterMemoryPage(list,session,pager)");
assert.ok(encounterMemory.includes("pager.historyPerson={id:session.characterId"),
  "Encounter Diary must initialize the same canonical session-history source as City Encounter History");
const encounterListPage=between("async function loadEncounterMemoryPage(list,session,pager)","let encounterMemoryDetailPager");
assert.ok(encounterListPage.includes("historyApi.loadCloudHistory(person,currentUser,client,{append})"),
  "Encounter Diary must use the exact same cloud-session loader and eligibility filters as City Encounter History");
assert.ok(encounterListPage.includes("historyApi.previewText(record)"),
  "both Encounter views must use the same fifty-character preview text");
assert.ok(encounterListPage.includes("preview.length>=50"),
  "Encounter Diary previews must be limited to fifty characters");
const encounterDetail=between("function renderEncounterMemoryDetailDialog()","function renderChatSettingsOverlay");
assert.match(encounterDetail,/const pageSize=10/);
assert.match(encounterDetail,/observeEnd\(nextSentinel/);
assert.match(encounterDetail,/pager\.source==='diary'/);
assert.match(encounterDetail,/\.limit\(10\)/,
  "Encounter message and diary details must fetch only ten records per page");
assert.doesNotMatch(encounterDetail,/載入更早的 5 則訊息/);


console.log("Story relationship RPC dedupe, illustration write dedupe, group list refresh avoidance, incremental group-turn loading, phone-state cache, shared login auth verification, and author-profile hydration reuse checks passed.");


// Exercise the five-message pagination contract against a deterministic 1,000-row fixture.
// This mirrors the database's DESC ordering and the three-part keyset predicate.
const makeUuid=n=>'00000000-0000-4000-8000-'+n.toString(16).padStart(12,'0');
const fixture=Array.from({length:1000},(_,index)=>({
  id:makeUuid(index+1),
  // Deliberately create timestamp ties and repeated per-turn sequence numbers.
  created_at:new Date(Date.UTC(2026,10,1,0,0,Math.floor(index/7))).toISOString(),
  sequence_no:index%4,
  turn_id:'turn-'+Math.floor(index/4),
  ordinal:index
}));
const compareDesc=(a,b)=>
  b.created_at.localeCompare(a.created_at) ||
  b.sequence_no-a.sequence_no ||
  b.id.localeCompare(a.id);
const isOlderThan=(row,cursor)=>
  row.created_at<cursor.created_at ||
  (row.created_at===cursor.created_at && row.sequence_no<cursor.sequence_no) ||
  (row.created_at===cursor.created_at && row.sequence_no===cursor.sequence_no && row.id<cursor.id);
const orderedFixture=[...fixture].sort(compareDesc);
let cursor=orderedFixture[4];
let paged=orderedFixture.slice(0,5);
let pageCount=1;
while(paged.length<fixture.length && pageCount<210) {
  const page=orderedFixture.filter(row=>isOlderThan(row,cursor)).slice(0,5);
  assert.ok(page.length>0,'pagination must continue until the oldest row');
  cursor=page.at(-1);
  paged.push(...page);
  pageCount++;
}
assert.equal(pageCount,200,'1,000 rows at 5 per page must require exactly 200 pages');
assert.equal(paged.length,1000,'all fixture rows must be returned');
assert.equal(new Set(paged.map(row=>row.id)).size,1000,'keyset pages must not duplicate rows');
assert.deepEqual(paged.map(row=>row.id),orderedFixture.map(row=>row.id),
  'keyset pages must preserve deterministic newest-to-oldest database order');
assert.ok(orderedFixture.some((row,index)=>index>0 &&
  row.created_at===orderedFixture[index-1].created_at &&
  row.sequence_no===orderedFixture[index-1].sequence_no),
  'fixture must exercise the UUID tie-breaker for equal timestamp and sequence values');
const firstTwoPages=paged.slice(0,10);
const overlappingNextPage=[...paged.slice(5,10),...paged.slice(10,15)];
const uniqueMerged=[...new Map([...firstTwoPages,...overlappingNextPage].map(row=>[row.id,row])).values()];
assert.equal(uniqueMerged.length,15,'client-side merge must deduplicate overlapping five-message pages');

assert.match(groupHistory,/requestId!==g\.openRequestId\|\|g\.active\?\.id!==groupId\|\|currentUser\(\)\?\.uid!==uid/,
  'an older-page response must be discarded after group/account switching');
assert.match(groupHistory,/g\.historyError=groupFriendlyError\(error\)/,
  'older-page failures must remain retryable and visible rather than corrupting history');
const groupRenderer=between('function renderGroupConversation()','let groupBackgroundTimer=null');
const singleRenderer=between('function renderMessages(scroll = true)','if(s.activeTurnInFlight)');
assert.match(groupRenderer,/const outerAvatar=isSystem \? '<span class="avatar avatar-fallback">系<\/span>' : '';/,
  'group messages may render a system avatar, but must not create a separate player avatar');
assert.doesNotMatch(groupRenderer,/avatar-fallback player-avatar/,
  'group player messages must not create an outer “you” avatar');
assert.doesNotMatch(singleRenderer,/outerAvatar/,
  'single chat player messages must not allocate or render a redundant outer avatar');
const copyHelper=between('async function copyChatMessageContent(content)','function isLatestEditableChatMessage(');
assert.match(copyHelper,/navigator\.clipboard\.writeText\(text\)/);
assert.match(copyHelper,/showDialog\('複製訊息'/);
assert.match(html,/case 'copy-message':[\s\S]*copyChatMessageContent\(m\.text\)/);
assert.match(html,/case 'copy-group-message':[\s\S]*copyChatMessageContent\(message\.content\)/);
assert.match(html,/function confirmChatMessageDeletion\(\)[\s\S]*return confirm\('確定刪除此訊息？此操作無法復原。'\)/);
assert.match(html,/if \(!s \|\| !message \|\| !confirmChatMessageDeletion\(\)\) break/);
assert.match(html,/if \(action !== 'delete-group-message'\) return;[\s\S]*if \(!confirmChatMessageDeletion\(\)\) return;/);
assert.doesNotMatch(html,/confirm-delete-group-message/,
  'group delete confirmation must use the same single-chat confirmation flow instead of a duplicate modal');
assert.equal((html.match(/confirmChatMessageDeletion\(\)/g)||[]).length,3,
  'single and group delete handlers must share one confirmation helper');
const latestEditHelper=between('function isLatestEditableChatMessage(','function renderMessageActionBar(');
assert.match(latestEditHelper,/allowedTypes\.includes\(message\[typeField\]\)/);
assert.match(latestEditHelper,/messages\.filter\(item=>item\[typeField\]===message\[typeField\]\)\.at\(-1\)/);
assert.match(groupRenderer,/isLatestEditableChatMessage\(g\.messages,m,'type',\['user','character'\],g\.searchJump\)/);
assert.match(singleRenderer,/isLatestEditableChatMessage\(s\.messages,m,'role',\['user','assistant'\],s\.cloudSearchJump\)/);
assert.equal(((html+modalRenderer).match(/isLatestEditableChatMessage\(/g)||[]).length,7,
  'single and group render/edit handlers must share the same latest-message eligibility rule');
const messageActionHelper=between('function renderMessageActionBar(','function roleplaySegmentHTML(');
assert.match(messageActionHelper,/message-action-bar/);
assert.match(messageActionHelper,/copyAction/);
assert.match(messageActionHelper,/deleteAction/);
assert.match(messageActionHelper,/reportKind/);
assert.match(messageActionHelper,/editAction/);
assert.match(groupRenderer,/renderMessageActionBar\(\{[\s\S]*copy-group-message[\s\S]*delete-group-message[\s\S]*edit-group-message/);
assert.match(singleRenderer,/renderMessageActionBar\(\{[\s\S]*copy-message[\s\S]*delete-message[\s\S]*edit-message/,
  'single and group chats must share one message-action UI renderer while retaining their distinct action handlers');
assert.equal(((groupRenderer+singleRenderer).match(/message-action-bar" aria-label="訊息操作"/g)||[]).length,0,
  'message-action markup must not be duplicated in the two chat renderers');
assert.doesNotMatch(html,/body\.group-chat-page body\.group-chat-page \.composer/,
  'the invalid nested-body group composer selector must be removed');
assert.doesNotMatch(html,/\.message\.user\s*>\s*\.avatar/,
  'the obsolete CSS rule hiding redundant outer player avatars must be removed');
assert.doesNotMatch(html,/body\.group-chat-page \.message-content/,
  'group chat must inherit the single-chat message-content sizing rule');
assert.doesNotMatch(uiCss,/body\.group-chat-page \.message-content/,
  'the shared stylesheet must not redefine message-content sizing for group chat');
assert.match(groupRenderer,/roleplaySegmentHTML\(segment,\{summonedByPlayer\}\)/);
assert.match(singleRenderer,/roleplaySegmentHTML\(segment, \{summonedByPlayer\}\)/,
  'single and group chat must share the same roleplay segment renderer rather than duplicate avatar logic');
const scrollAnchorHelper=between('function captureChatScrollAnchor(pane)','const chatSessionSaveQueue =');
assert.match(scrollAnchorHelper,/pane\.scrollTop=anchor\.scrollTop\+Math\.max\(0,pane\.scrollHeight-anchor\.scrollHeight\)/,
  'prepending older messages must compensate for added content height when the original anchor is unavailable');
assert.match(groupRenderer,/restoreChatScrollAnchor\(groupMessages,anchor\)/,
  'group history rendering must restore the saved visible-message anchor after prepending older messages');
assert.match(groupRenderer,/if\(groupMessages\.isConnected&&route\.page==='group'/,
  'scroll restoration must not touch a detached message pane');


// Group transaction recovery / watchdog static contract checks.
assert.match(groupMigration,/CREATE OR REPLACE FUNCTION public\.expire_group_chat_turn\([\s\S]*?RETURNS TABLE\(status text, balance_silver integer, balance_diamonds integer\)/,
  "a per-turn database expiration primitive must return the authoritative refund state and balances");
const expireRpc=groupMigration.slice(groupMigration.indexOf("CREATE OR REPLACE FUNCTION public.expire_group_chat_turn"),groupMigration.indexOf("CREATE OR REPLACE FUNCTION public.run_group_chat_turn_watchdog"));
assert.match(expireRpc,/FROM public\.chat_groups g WHERE g\.id = v_group_id FOR UPDATE[\s\S]*FROM public\.chat_group_turns t[\s\S]*FOR UPDATE[\s\S]*FROM public\.chat_group_turn_charges c[\s\S]*FOR UPDATE[\s\S]*FROM public\.wallet_accounts w[\s\S]*FOR UPDATE/,
  "timeout recovery must lock parent -> turn -> charge -> wallet in the global order");
assert.match(expireRpc,/clock_timestamp\(\) < v_turn\.processing_started_at \+ interval '55 seconds'/,
  "watchdog must re-check the 55-second deadline after acquiring locks");
assert.match(expireRpc,/status = 'refunded'[\s\S]*failure_code = 'provider_timeout_watchdog'/,
  "watchdog must atomically mark the charge refunded and persist a recoverable timeout reason");
assert.match(expireRpc,/silver_coins = w\.silver_coins \+ v_charge\.silver_charged[\s\S]*diamonds = w\.diamonds \+ v_charge\.diamonds_charged/,
  "watchdog must restore the exact originally reserved currency split");
assert.match(groupMigration,/CREATE OR REPLACE FUNCTION public\.run_group_chat_turn_watchdog\(p_batch_size integer DEFAULT 100\)/,
  "a bounded database-side watchdog batch must exist");
assert.match(groupMigration,/CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog[\s\S]*cron\.schedule\([\s\S]*'\* \* \* \* \*'[\s\S]*public\.run_group_chat_turn_watchdog\(100\)/,
  "the database watchdog must be scheduled independently every minute");
assert.match(groupMigration,/public\.expire_group_chat_turn\(v_expired\.user_id, v_expired\.id\)/,
  "new reservations after reload must first expire abandoned turns that crossed the deadline");
assert.match(groupMigration,/SET processing_started_at = COALESCE\(processing_started_at, created_at, now\(\)\)[\s\S]*WHERE status = 'processing' AND processing_started_at IS NULL/,
  "legacy processing turns must receive a start timestamp so the watchdog can recover them");
assert.match(completeRpc,/clock_timestamp\(\) >= v_turn\.processing_started_at \+ interval '55 seconds'[\s\S]*group_turn_deadline_exceeded/,
  "completion must reject replies that lose the deadline race after acquiring transaction locks");
assert.match(groupEdge,/admin\.rpc\("expire_group_chat_turn"/,
  "same-key retries must proactively recover an expired processing turn without waiting for cron");
assert.match(groupEdge,/provider_timeout_watchdog/,
  "idempotent retries must preserve the watchdog timeout outcome");
assert.ok(groupEdge.includes('const CLEANUP_RESERVE_MS = 12_000') && groupEdge.includes('const processingDeadlineAt = Date.now() + TIMEOUT_MS - CLEANUP_RESERVE_MS'),
  "context loading must reserve time for the atomic refund path before the 55-second watchdog");
assert.match(groupEdge,/const providerTimeoutMs = processingDeadlineAt - Date\.now\(\)[\s\S]*timeoutMs: providerTimeoutMs/,
  "provider timeout must use only the remaining turn budget rather than restarting a fresh 55 seconds");
assert.match(groupMigration,/poyozz-group-watchdog-cron-history-cleanup[\s\S]*interval '7 days'/,
  "the cron run-history cleanup must prevent unbounded pg_cron diagnostics growth");
assert.match(groupEdge,/group_turn_deadline_exceeded[\s\S]*status: refunded\.confirmed \? "timed_out"/,
  "completion losing the deadline race must refund and report a timeout");
assert.match(groupSend,/responseBody\?\.status==='timed_out'[\s\S]*pendingRequest=null/,
  "the client must clear the old idempotency key only after a confirmed timeout refund");

console.log('Group watchdog, deadline race, abandoned-request recovery, idempotent timeout status, and exact-currency refund checks passed.');

console.log('Group history fixture passed: 1,000 rows, 200 pages of five, timestamp/sequence ties, UUID cursor tie-break, no gaps or duplicates, overlapping-page dedupe, group-switch guards, and scroll anchoring.');

const groupPhoneMigration = fs.readFileSync('supabase/migrations/20261114180000_group_ai_single_orchestrator.sql', 'utf8');
const groupMemoryMigration = fs.readFileSync('supabase/migrations/20261116120000_group_memory_summaries.sql', 'utf8');
const chatReadMigration = fs.readFileSync('supabase/migrations/20261116130000_mark_chat_session_read_and_story_chat_paging.sql', 'utf8');
assert.match(groupMemoryMigration,/chat_group_memory_summaries/);
assert.match(groupMemoryMigration,/UPDATE public\.chat_group_members[\s\S]*phone_notifications/,
  "the phone migration must backfill legacy group notification snapshots into the durable member column");
assert.match(groupMemoryMigration,/get_group_memory_summaries/);
assert.match(chatReadMigration,/get_story_chat_sessions_page/);
assert.match(chatReadMigration,/DISTINCT ON \(character_key\)/);
assert.match(chatReadMigration,/mark_chat_session_read/);

const groupPhoneFunction = fs.readFileSync('supabase/functions/group-chat-turn/index.ts', 'utf8');
const groupPhoneParser = fs.readFileSync('supabase/functions/_shared/group-turn-envelope.ts', 'utf8');
const groupPhoneUI = fs.readFileSync('phone-modal.js', 'utf8');
const groupPhoneShell = fs.readFileSync('index.html', 'utf8') + '\n' + fs.readFileSync('app.js', 'utf8');
const groupPhoneStyles = fs.readFileSync('poyozz-ui.css', 'utf8');
assert.match(groupPhoneMigration, /ADD COLUMN IF NOT EXISTS phone_notifications jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
assert.match(groupPhoneMigration, /p_phone_updates jsonb/);
assert.match(groupPhoneMigration, /SET phone_notifications = v_phone_notifications/);
assert.match(groupPhoneMigration, /GRANT EXECUTE ON FUNCTION public\.complete_group_chat_turn\(uuid, uuid, jsonb, jsonb\) TO service_role/);
assert.match(groupPhoneFunction, /parseGroupTurnEnvelope/);
assert.match(groupPhoneFunction, /phone_settings/);
assert.match(groupPhoneFunction, /serializeGroupPhoneUpdatesForRpc\(parsed\.phoneUpdates\)/);
assert.match(groupPhoneFunction, /p_phone_updates: phoneUpdatesForRpc/);
assert.match(groupPhoneFunction, /phone_updates: parsed\.phoneUpdates/);
assert.match(groupPhoneParser, /filterGroupPhoneNotificationsToConfiguredFields[\s\S]*previous\.find[\s\S]*normalizePhoneTitle/, "group phone state must be matched by the latest configured title, not array position");
assert.match(groupPhoneUI,/select\('character_id,phone_notifications'\)/,"opening a group phone must reload the authoritative persisted notification state");
assert.match(groupPhoneUI,/noticeSources=isGroup[\s\S]*?\?\[character\.phoneNotifications\]/,"group phone rendering must use only the active member's canonical notification state");
assert.doesNotMatch(groupPhoneUI,/group\.phoneNotificationsByCharacter/,"group phone UI must not maintain a duplicate notification cache");
assert.match(groupPhoneUI, /phone-device-head--group/);
assert.doesNotMatch(groupPhoneShell,/loadGroupMembersWithPhoneNotifications/,
  "legacy schema-cache fallback loader must be removed after the phone column migration");
assert.match(groupPhoneShell,/from\('chat_group_members'\)\.select\('id,group_id,character_id,position,scene_id,character_snapshot,phone_notifications'\)/,
  "group opening must read the canonical persisted member phone column directly");
assert.match(groupPhoneShell,/const phoneNotifications=Array\.isArray\(m\.phone_notifications\)\?m\.phone_notifications:\[\]/,
  "group member phone state must have one database-backed source without snapshot fallback");
assert.ok(groupPhoneUI.includes('const initialStoryTime=Date.now()'),
  'single and group phones must use current real-world time only as a temporary fallback');
assert.ok(groupPhoneUI.includes('storyWorldState.storyTime||storyWorldState.story_time||initialStoryTimeText'),
  'AI-provided in-world time must replace the temporary real-time fallback');
assert.match(groupPhoneUI, /phoneHeader\+/);
assert.match(groupPhoneStyles, /phone-device-head--group \.phone-member-switch/);

const followedAuthorsPageTestSource2026=fs.readFileSync('followed-authors.js','utf8');
const sharedPaginationSource=fs.readFileSync('list-pagination.js','utf8');
assert.match(sharedPaginationSource,/followedAuthors:\s*10/,
  "followed-author pagination must use the shared ten-row page size");
assert.match(followedAuthorsPageTestSource2026,/createState\('followedAuthors'/,
  "followed-author pager state must use the shared pagination module");
assert.match(followedAuthorsPageTestSource2026,/\.from\('author_follows'\)\.select\('author_id,created_at'\)/,
  "followed authors must be selected from the server-side relation without requesting an exact total");
assert.doesNotMatch(followedAuthorsPageTestSource2026,/count:\s*['"]exact['"]/,
  "followed-author list pages must not calculate an exact count");
assert.match(followedAuthorsPageTestSource2026,/\.range\(current\.offset,current\.offset\+current\.pageSize-1\)/,
  "followed authors must be fetched in ten-row backend pages");
assert.match(followedAuthorsPageTestSource2026,/loadPublicAuthorLatestCharacters\(pageAuthorIds\)/,
  "latest character previews must only hydrate for the currently loaded author page");
assert.match(followedAuthorsPageTestSource2026,/PoyozzListPagination\.observeEnd/,
  "followed-author list must fetch the next page when the player scrolls to the end");
assert.match(followedAuthorsPageTestSource2026,/insertAdjacentHTML\('beforeend',html\)/,
  "next followed-author pages must append without replacing the already rendered authors");
assert.doesNotMatch(followedAuthorsPageTestSource2026,/\.from\('author_follows'\)[\s\S]*?\.order\('created_at',[\s\S]*?\.in\('id',authorIds\)/,
  "followed-author initial load must not fetch the complete followed-author list");


const paginationSizes=sharedPaginationSource.slice(sharedPaginationSource.indexOf('const PAGE_SIZES'),sharedPaginationSource.indexOf('});',sharedPaginationSource.indexOf('const PAGE_SIZES'))+3);
for(const listName of ['authorCharacters','chatSessions','groupSessions','followedAuthors','encounterMemories','ownedCharacters','favorites','notifications','characterComments','memoryPhotos']){
  assert.match(paginationSizes,new RegExp(listName+':\s*10'),listName+' must use ten-row pages');
}
assert.match(paginationSizes,/explore:\s*20/,'Explore must preserve its twenty-character page size');
assert.match(html,/let limit = window\.PoyozzListPagination\?\.pageSize\('explore'\)\|\|20;/,'Explore must initially render twenty roles, not ten');
assert.match(paginationSizes,/messages:\s*5/,'single, Encounter, and group chat history must preserve five-message pages');
assert.match(paginationSizes,/chatSearch:\s*10/,'Chat search results must use ten-row pages');
assert.match(html,/const CHAT_SEARCH_PAGE_SIZE=window\.PoyozzListPagination\?\.pageSize\('chatSearch'\)\|\|10;/,'Chat search must use the shared ten-row page size');
const ownerListSource=fs.readFileSync('index.html','utf8')+'\n'+fs.readFileSync('app.js','utf8');
const ownedCharacterPageLoaderSource=ownerListSource.slice(ownerListSource.indexOf('async function loadSupabaseCharacters(user'),ownerListSource.indexOf('const characterIllustrationSignedUrlManager'));
assert.match(ownedCharacterPageLoaderSource,/\.range\(pager\.offset,pager\.offset\+pageSize-1\)/,
  'owned character details must be fetched in bounded server-side pages');
assert.match(ownedCharacterPageLoaderSource,/\.in\('id',batch\)/,
  'owned-character migration reconciliation must compare only local IDs in bounded batches');

assert.doesNotMatch(ownedCharacterPageLoaderSource,/saveSupabaseCharacter\(character,user\.id\)/,
  'login hydration must never upsert a stale local character snapshot into Supabase');
assert.match(ownedCharacterPageLoaderSource,/missingStoryRpc/,
  'a missing latest-owned-story RPC must not abort cloud character hydration');
const groupPreviewStart=ownerListSource.indexOf('async function groupHydrateListRows(groups)');
const groupPreviewEnd=ownerListSource.indexOf('async function groupLoadList',groupPreviewStart);
assert.ok(groupPreviewStart>=0&&groupPreviewEnd>groupPreviewStart,'group list hydration must remain identifiable');
const groupPreviewSource=ownerListSource.slice(groupPreviewStart,groupPreviewEnd);
assert.match(groupPreviewSource,/missingPreviewRpc/,
  'a missing group preview RPC must not prevent group rows from loading');

assert.doesNotMatch(ownedCharacterPageLoaderSource,/\.select\('id'\)\.eq\('author_id',user\.id\);/,
  'owned-character migration must not scan every cloud character ID');
assert.match(ownedCharacterPageLoaderSource,/loadMore\s*&&\s*!pager\.hasMore/,
  'owned character list must stop requesting pages after the last page');
assert.match(ownerListSource,/ownedCharactersSentinel[\s\S]*observeEnd/,
  'owned character list must load more on scroll');
const cityMapSource=fs.readFileSync('city-map.js','utf8');
assert.match(paginationSizes,/citySceneCharacters:\s*10/,'each Encounter scene must load ten candidate characters per page');
assert.match(paginationSizes,/groupCharacterPicker:\s*10/,'Group creation character picker must use ten-row pages');
assert.match(html,/async function groupLoadCharacterPickerPage/);
assert.match(html,/pageSize\('groupCharacterPicker'\)/);
assert.match(html,/group-character-load-more/);
assert.doesNotMatch(html,/ordered=\[\.\.\.byRecent,[\s\S]{0,100}\.slice\(0,500\)/,'Group character picker must not cap a client-side full list at 500 rows');
assert.match(ownerListSource,/async function loadCityCharacterPage\(offset=0\)/);
assert.match(ownerListSource,/pageSize\('citySceneCharacters'\)/);
assert.match(ownerListSource,/\.range\(offset,offset\+pageSize-1\)/);
assert.match(cityMapSource,/loadCityCharacterPage\(pager\.offset\)/);
assert.match(cityMapSource,/city-people-load-more/);
assert.doesNotMatch(cityMapSource,/Promise\.all\(\(Array\.isArray\(state\.characters\)/,
  'opening a scene must not hydrate schedules for every character already in client state');
const encounterMemoryDetailStart=html.indexOf('async function openEncounterMemoryDetail(button)');
const encounterMemoryDetailEnd=html.indexOf('\nfunction ',encounterMemoryDetailStart+10);
assert.ok(encounterMemoryDetailStart>=0&&encounterMemoryDetailEnd>encounterMemoryDetailStart,'Encounter memory detail loader must remain identifiable');
const encounterMemoryDetailSource=html.slice(encounterMemoryDetailStart,encounterMemoryDetailEnd);
assert.match(encounterMemoryDetailSource,/const pageSize=10/,'Encounter memory transcript must use ten-message pages');
assert.match(encounterMemoryDetailSource,/\.limit\(pageSize\)/,'Encounter memory transcript query must be bounded');
assert.match(html,/data-encounter-memory-detail-sentinel="true"/,'Encounter memory transcript must expose a scroll sentinel');
assert.match(html,/observeEnd\(nextSentinel/,'Encounter memory transcript must load older pages when scrolled to the end');
assert.match(html,/async function loadEncounterMemoryDetailOlder\(\)/,'Encounter memory transcript must support loading older pages');
const exploreLatestSource=html.slice(html.indexOf('function exploreList()'),html.indexOf('function card('));
assert.doesNotMatch(exploreLatestSource,/\.slice\(0,50\)/,'Explore latest must not truncate the 20-row server-paged stream at 50 candidates');
const memoryAlbumSource=fs.readFileSync('memory-album.js','utf8');
assert.match(memoryAlbumSource,/pageSize\('memoryPhotos'\)/);
assert.match(memoryAlbumSource,/\.range\(pager\.offset,pager\.offset\+pageSize-1\)/,
  'memory album must query only the current ten-photo page');
assert.match(memoryAlbumSource,/insertAdjacentHTML\('beforeend',html\)/,
  'memory album pages must append without replacing earlier photos');
const commentPageMigration=fs.readFileSync('supabase/migrations/20261114130000_add_bounded_character_comment_reads.sql','utf8');
assert.match(commentPageMigration,/get_character_comments_safe_page/);
assert.match(commentPageMigration,/private\.comment_is_whisper_thread\(cm\.id\)/);
assert.match(commentPageMigration,/private\.current_user_is_adult\(\)/);
assert.match(commentPageMigration,/LIMIT GREATEST\(1, LEAST\(COALESCE\(p_limit, 10\), 10\)\)/);
assert.match(ownerListSource,/rpc\('get_character_comments_safe_page'/);
assert.match(ownerListSource,/data-action="comments-load-more"/);
assert.match(ownerListSource,/pageSize\('characterComments'\)/);
assert.match(ownerListSource,/\.range\(g\.groupPinnedOffset,g\.groupPinnedOffset\+pageSize\)/,
  'pinned group chats must be bounded and paged in ten-row batches');

assert.match(groupOpen,/\.limit\(window\.PoyozzListPagination\.pageSize\('messages'\)\)/,"group initial history must use the shared five-message page size");
assert.match(groupHistory,/\.limit\(window\.PoyozzListPagination\.pageSize\('messages'\)\)/,"group older history must use the shared five-message page size");
assert.match(cloudSessions,/p_pinned:pinned,p_offset:offset,p_limit:pageSize\+1/,"single pinned chats must use the same one-row-lookahead RPC as regular chats");
assert.ok(html.includes("groupPinnedOffset+pageSize"),"group pinned chats must use one-row lookahead while keeping ten visible rows");
assert.match(html,/chat_memory_photos[\s\S]{0,500}\.limit\(window\.PoyozzListPagination\.pageSize\('memoryPhotos'\)/,"group background photo picker must use the shared ten-photo page size");

const favoritesLoader=ownerListSource.slice(ownerListSource.indexOf('async function renderFavorites({loadMore=false}={})'),ownerListSource.indexOf('/* Characters */',ownerListSource.indexOf('async function renderFavorites({loadMore=false}={})')));
assert.match(favoritesLoader,/pageSize\('favorites'\)/);
assert.match(favoritesLoader,/\.in\('id',validIds\)/,'favorite characters must hydrate only the current ten favorite IDs');
assert.match(ownerListSource,/favoriteCharactersSentinel[\s\S]*observeEnd/);

const notificationsModuleSource=fs.readFileSync("notifications-screen.js","utf8");
assert.match(notificationsModuleSource,/notificationsSentinel[\s\S]*observeEnd/,'system notifications must reveal ten rows at a time');
assert.match(notificationsModuleSource,/pageSize\('notifications'\)/);

const primaryIllustrationLoader=between("async function loadCharacterPrimaryIllustrationAssets","async function loadCharacterIllustrationAssets");
assert.ok(primaryIllustrationLoader.includes("characterIllustrationSignedUrlManager.getMany"));
assert.ok(primaryIllustrationLoader.includes("await Promise.all(missingRows.map(async row=>"),
  "missing primary portraits must retry concurrently after the batch signer fails");
const primaryRowsMapping=primaryIllustrationLoader.slice(primaryIllustrationLoader.indexOf("for(const row of rows)"));
assert.ok(!primaryRowsMapping.includes("await characterIllustrationSignedUrlManager.get("),
  "primary portrait result mapping must not sign Storage objects sequentially");
const galleryIllustrationLoader=between("async function loadCharacterIllustrationAssets","// Encounter scenes fetch");
assert.ok(galleryIllustrationLoader.includes("characterIllustrationSignedUrlManager.getMany"));
assert.ok(!galleryIllustrationLoader.includes("for(const row of rows)"));
const ownedCharacterLoader=between("async function loadSupabaseCharacters(user,options={})","function ");
assert.ok(ownedCharacterLoader.includes("get_latest_owned_character_stories"));
assert.ok(ownedCharacterLoader.includes(".from('character_stories')"), 'missing batch RPC must fall back to the owner-visible story table');
assert.match(ownedCharacterLoader,/limit\(fallbackLimit\)/, 'story fallback must remain row-bounded');
assert.match(ownedCharacterLoader,/fallbackLimit=Math\.min\(50,Math\.max\(10,ids\.length\*3\)\)/, 'story fallback must cap rows for a ten-character page');

assert.ok(!authorLatestLoader.includes("count:'exact'"));
assert.ok(authorLatestLoader.includes("get_public_author_latest_characters"));
assert.ok(!authorLatestLoader.includes(".from('characters')"));
assert.match(followedAuthorBatchMigration,/row_number\(\) OVER/i);
assert.match(followedAuthorBatchMigration,/SECURITY INVOKER/);
assert.match(followedAuthorBatchMigration,/cardinality\(p_author_ids\) BETWEEN 1 AND 10/);
const startChatLoader=between("async function startChat(characterId)","function visibleSessions()");
assert.ok(startChatLoader.includes("getVerifiedAuthUser(userId)"));
assert.ok(!startChatLoader.includes("auth?.getUser"));
const notificationRenderer=fs.readFileSync("notifications-screen.js","utf8");
assert.ok(notificationRenderer.includes("state.notifications.filter"));
assert.ok(notificationRenderer.includes("filtered.slice(0, pager.limit)"));
assert.ok(!notificationRenderer.includes(".from(")&&!notificationRenderer.includes(".rpc("),
  "system notifications are local-state-only; the current ten-item reveal is not backend pagination");

const startChatQuery=between("async function startChat(characterId)","function visibleSessions()");
assert.ok(startChatQuery.includes("find_existing_story_chat_session"));
assert.ok(!startChatQuery.includes(".from('chat_sessions')"));
assert.ok(!startChatQuery.includes(".from('chat_messages')"));
assert.ok(html.includes("options?.verifiedUser?.id===user.id"));
assert.match(ownerLoader,/const loadMore=options\?\.loadMore===true/,
  "owner hydration must read loadMore and verifiedUser from the same options object");
assert.match(ownerLoader,/options\?\.verifiedUser\?\.id===user\.id/,
  "owner hydration must not reference an undeclared options variable");
assert.match(html,/const recentCharacterIds=\[\.\.\.new Set\(recentSessionCharacters\.map\(session=>session\.id\)\)\]\.slice\(0,10\)/,
  "group picker must hydrate a bounded set of recent-chat character IDs independently of the visible page");
assert.match(html,/\.in\('id',missingRecentIds\)\.eq\('visibility','public'\)/,
  "recent-chat group candidates must still be verified as public cloud characters");
const groupPickerLoader=between("async function groupLoadCharacterPickerPage","function groupCharacterPickerAvatar");
assert.match(groupPickerLoader,/missingImageItems=items\.filter\(character=>!safeImage\(character\.image\|\|character\.avatar_url\)\)/,
  "group picker must only request portrait metadata for cards without a usable image URL");
assert.match(groupPickerLoader,/loadCharacterPrimaryIllustrationAssets\(missingImageItems\.map\(character=>character\.id\)\)/,
  "group picker image hydration must be bounded to the current page");
assert.match(groupPickerLoader,/catch\(imageError\)/,
  "an optional image metadata failure must not block the group character list");
assert.match(html,/id="groupWorldBackground" maxlength="3000"/,
  "group world background must use one editable 3000-character field");
assert.doesNotMatch(html,/groupCustomWorldBackground/,
  "group creation must not render or read a second custom-background textarea");
assert.match(html,/data-action="group-inspiration">✨ AI靈感/,
  "group opening inspiration control must be labeled AI inspiration");
assert.match(html,/replace\(\/\\\{\(CHAR1\|CHAR2\|CHAR3\|USER\|VILLAIN\|NPC\)\\\}\/g/,
  "AI inspiration templates must replace character, player and NPC placeholders");
assert.match(html,/usedInspirationIds/,
  "AI inspiration must avoid repeating templates within one group creation draft");
const groupOpeningPresetsSource=fs.readFileSync('group-opening-presets.js','utf8');
assert.equal((groupOpeningPresetsSource.match(/\['[^']+','/g)||[]).length,100,
  "the static group inspiration library must retain exactly 100 scenario templates");
assert.match(html,/function groupOpeningRoleIntro\(members,userName\)/,
  "random group inspiration must use a natural, role-count-aware opening helper");
assert.match(html,/oneRoleOpeners=\[/);
assert.match(html,/twoRoleOpeners=\[/);
assert.match(html,/threeRoleOpeners=\[/);
assert.ok(html.includes("options.verifiedUser?.id===userId"));

const boundedCommentMigration=fs.readFileSync('supabase/migrations/20261114130000_add_bounded_character_comment_reads.sql','utf8');
assert.match(boundedCommentMigration,/get_character_comments_safe_page/);
assert.match(boundedCommentMigration,/SECURITY DEFINER/);
assert.match(boundedCommentMigration,/private\.comment_is_whisper_thread/);
assert.match(boundedCommentMigration,/LIMIT GREATEST\(1, LEAST\(COALESCE\(p_limit, 10\), 10\)\)/);
assert.match(boundedCommentMigration,/REVOKE ALL ON FUNCTION public\.get_character_comments_safe_page/);
assert.match(boundedCommentMigration,/GRANT EXECUTE ON FUNCTION public\.get_character_comments_safe_page/);

const queryOptimizationMigration=fs.readFileSync('supabase/migrations/20261114200000_batch_character_story_and_encounter_schedule_reads.sql','utf8');
assert.match(queryOptimizationMigration,/DISTINCT ON \(s\.character_id\)/);
assert.match(queryOptimizationMigration,/cardinality\(p_character_ids\) BETWEEN 1 AND 10/);
assert.match(queryOptimizationMigration,/find_existing_story_chat_session/);
assert.match(queryOptimizationMigration,/SECURITY INVOKER/);
assert.match(queryOptimizationMigration,/get_encounter_character_schedules/);
assert.match(queryOptimizationMigration,/SECURITY DEFINER/);


const cloudSessionLoader=fs.readFileSync("chat-session-sync.js","utf8");
assert.ok(cloudSessionLoader.includes("options.verifiedUser?.id===user.id"));
assert.ok(cloudSessionLoader.includes("currentUser()?.uid!==user.id"));

const followedAuthorsSource=fs.readFileSync("followed-authors.js","utf8");
assert.doesNotMatch(followedAuthorsSource,/count:\s*['"]exact['"]/,"followed-author pages must not calculate an exact total count");

const paginationHelper = fs.readFileSync('list-pagination.js','utf8');
assert.match(paginationHelper,/function createState\(kind, initial = \{\}\)/,'shared pagination state must accept module-specific fields');
assert.doesNotMatch(paginationHelper,/legacyOffset|legacyHasMore|buffer: \[\]/,'shared pagination state must not retain unused legacy fields');
assert.match(fs.readFileSync('memory-album.js','utf8'),/createState\('memoryPhotos'/,'memory album must reuse shared pagination state');
const authorProfilePagerSource = fs.readFileSync('author-profile.js','utf8');
assert.match(authorProfilePagerSource,/createState\('authorCharacters'/,'author profile must reuse shared pagination state');
assert.match(authorProfilePagerSource,/page\.observer\?\.disconnect\(\)/,'author profile rerenders must disconnect stale observers');
assert.match(authorProfilePagerSource,/route\.page !== 'author' \|\| route\.id !== authorId/,'author profile load-more must ignore stale routes');
const followedAuthorModule = fs.readFileSync('followed-authors.js','utf8');
assert.match(followedAuthorModule,/createState\('followedAuthors'/,'followed authors must reuse shared pagination state');
assert.doesNotMatch(followedAuthorModule,/renderGeneration|current\.total/,'followed-author unused pager state must stay removed');
assert.ok(!fs.existsSync('supabase/functions/_shared/group-speaker-output.ts'),'superseded group speaker parser must remain removed');


const appIndexSource=fs.readFileSync('index.html','utf8')+'\n'+fs.readFileSync('app.js','utf8');
for(const [name,kind] of [['groupCharacterPickerPager','groupCharacterPicker'],['favoriteListPager','favorites'],['ownedCharacterPager','ownedCharacters']]) {
  assert.ok(appIndexSource.includes(`let ${name}=window.PoyozzListPagination.createState('${kind}'`), name + ' must use the shared pagination state');
}
assert.match(appIndexSource,/groupCharacterPickerPager=window\.PoyozzListPagination\.createState\('groupCharacterPicker'/,'group picker resets must use shared pagination state');
assert.match(appIndexSource,/favoriteListPager=window\.PoyozzListPagination\.createState\('favorites'/,'favorite pager resets must use shared pagination state');
assert.match(appIndexSource,/ownedCharacterPager=window\.PoyozzListPagination\.createState\('ownedCharacters'/,'owned-character pager resets must use shared pagination state');
assert.match(appIndexSource,/encounterMemoryDetailPager=window\.PoyozzListPagination\.createState\('messages'/,'Encounter transcript must reuse shared five-message pager state');


// PR #256: pagination must observe the actual scrollable ancestor and preserve chat-list end state.
const paginationSource=fs.readFileSync("list-pagination.js","utf8");
assert.match(html,/loadCloudChatSessions\(owner,\{onlySessionId:sessionId,listPage:false\}\)/);
assert.match(html,/if\(route\?\.overlay\)[\s\S]*?delete next\.overlay;[\s\S]*?go\(next,true\)/);
assert.match(html,/已經滑到底了/);
assert.ok(html.includes("root:scrollRoot||null,rootMargin:'0px'"),"chat-list pagination must use its actual scroll container and trigger only at the end");
assert.match(paginationSource,/function observeEnd[\s\S]*?for\(let p=node\.parentElement/);
const groupTurnSource=fs.readFileSync("supabase/functions/group-chat-turn/index.ts","utf8");
const memorySummaryWorker=fs.readFileSync("supabase/functions/_shared/story-memory-summary.ts","utf8");
assert.match(html,/get_group_memory_summaries/);
assert.match(groupTurnSource,/processDueGroupMemorySummary/);
assert.match(memorySummaryWorker,/export async function processDueGroupMemorySummary/);
assert.match(memorySummaryWorker,/SUMMARY_INTERVAL = 5/);
assert.match(html,/return loadGroupDiaryMemories\(group\.id\)\.filter\(memory=>!memory\.deleted&&\(!memory\.autoGenerated\|\|memory\.important\)\)/);
assert.doesNotMatch(html,/每 5 次玩家發言建立一則群組日記摘錄/);

assert.match(html,/for\(let attempt=0;attempt<2;attempt\+\+\)/,'chat pin sync retries once after an optimistic conflict while re-reading session_data');
assert.match(html,/data-chat-list-pin="single"/,'single-chat pin action must be isolated from the delete/menu router');

 
const avatarMarkup=between("function characterAvatarMarkup(character,options={})","function normalizeCharacterTag(value)");
assert.match(avatarMarkup,/data-character-avatar-id/);
assert.match(avatarMarkup,/data-character-avatar-fallback-class/);
const groupListAvatarHydration=between("async function groupHydrateListRows(groups)","async function groupLoadList");
assert.match(groupListAvatarHydration,/loadCharacterPrimaryIllustrationAssets\(missingAvatarIds\)/,
  "group list avatars with no legacy avatar_url must use the shared batched primary-illustration loader");
assert.match(groupListAvatarHydration,/characterId:row\.character_id/);
const chatEntries=between("function chatEntries()","function chatListHTML()");
assert.match(chatEntries,/characterAvatarMarkup\(member/,
  "group chat list must render avatars through the shared character avatar renderer");
assert.match(chatEntries,/characterAvatarMarkup\(c\)/,
  "single chat list must render avatars through the shared character avatar renderer");
const avatarRecovery=between("async function recoverCharacterAvatarImage(image)","async function loadCityCharacterPage");
assert.match(avatarRecovery,/loadCharacterPrimaryIllustrationAssets\(\[image\.dataset\.characterAvatarId\]\)/,
  "failed role portraits must retry the primary illustration through the shared batch loader");
assert.match(avatarRecovery,/image\.replaceWith\(fallback\)/,
  "a failed role portrait must become a stable name fallback instead of remaining a dark broken image");
assert.match(avatarRecovery,/image\.dataset\.characterAvatarId\|\|image\.dataset\.characterPrimaryIllustration/,
  "the generic low-opacity image handler must not dim failed character avatars");


// PR #277 follow-up: historical Encounter diary details must paginate independently of the currently open chat.
const encounterMemoryListSource=between("function loadEncounterMemoryList(panel,session)","async function loadEncounterMemoryPage(list,session,pager)");
assert.ok(encounterMemoryListSource.includes("pager.historyPerson={id:session.characterId"),
  "Encounter Diary must use the same canonical session source as City Encounter History");
const encounterDetailPagerSource=between("async function loadEncounterMemoryDetailOlder()","async function openEncounterMemoryDetail(button)");
assert.ok(!encounterDetailPagerSource.includes("currentSession()?.id!==pager.sessionId"),
  "opening an older Encounter diary must not disable its load-more path just because another chat is currently open");
assert.ok(encounterDetailPagerSource.includes("uid!==pager.uid"),
  "historical Encounter pagination must remain bound to the owning account");
assert.ok(encounterDetailPagerSource.includes(".or('chat_mode.eq.encounter,session_data->>encounterMode.eq.true')"),
  "legacy Encounter sessions must pass the same ownership check as current Encounter sessions");
assert.ok(appIndexSource.includes("modal.dataset.encounterMemoryDialog==='true'||modal.dataset.chatPendingDialog==='true'){modal.close();return;}"),
  "closing an Encounter diary detail must close only the detail dialog, not navigate to Chat Features");
assert.ok(appIndexSource.includes("encounterDiaryDisplayText(entry.content||'')"),
  "the internal discovery sentinel must be rendered as player-facing text in diary details");
