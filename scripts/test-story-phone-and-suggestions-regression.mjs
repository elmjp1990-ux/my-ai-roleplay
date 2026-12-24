import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const html = readFileSync("index.html", "utf8") + "\n" + readFileSync("app.js", "utf8") + "\n" + readFileSync("chat-session-messages.js", "utf8");
const app = readFileSync("app.js", "utf8");
const chatMessages = readFileSync("chat-session-messages.js", "utf8");
const chatSync = readFileSync("chat-session-sync.js", "utf8");
const storySession = readFileSync("supabase/functions/story-session/index.ts", "utf8");
const phone = readFileSync("phone-modal.js", "utf8");
const chatFormatSpec = readFileSync("docs/CHAT_FORMATTING_SPEC.md", "utf8");
const css = readFileSync("poyozz-ui.css", "utf8");
const shellCss = readFileSync("index-shell.css", "utf8");
const edge = readFileSync("supabase/functions/chat-turn/index.ts", "utf8");
const groupEdge = readFileSync("supabase/functions/group-chat-turn/index.ts", "utf8");
assert.match(edge, /遊戲內時間與場景一致性/);
assert.match(edge, /不得讀取、參考、換算或套用任何現實時鐘/);
assert.doesNotMatch(edge, /故事建立時間：.*session\.created_at/);
assert.match(edge, /13:00 就是下午一點/);
const env = readFileSync("supabase/functions/_shared/story-turn-envelope.ts", "utf8");
const groupEnvelope = readFileSync("supabase/functions/_shared/group-turn-envelope.ts", "utf8");
const groupEnvelopeTests = readFileSync("supabase/functions/_shared/group-turn-envelope.test.ts", "utf8");
const phoneStatePreservationMigration = readFileSync("supabase/migrations/20261206115631_preserve_story_phone_state_on_omitted_metadata.sql", "utf8");
const phoneInitialMigration = readFileSync("supabase/migrations/20261217090000_story_phone_initial_snapshot.sql", "utf8");
const phoneMigration = readFileSync("supabase/migrations/20261110120000_story_phone_state_and_memory_summary_read.sql", "utf8");
const stablePhoneIdentityMigration = readFileSync("supabase/migrations/20261207090000_story_phone_stable_field_identity.sql", "utf8");
const atomicGroupSuggestionMigration = readFileSync("supabase/migrations/20261207110000_group_turn_atomic_suggestions.sql", "utf8");
const phoneFields = readFileSync("supabase/functions/_shared/story-phone-fields.ts", "utf8");
const phoneEditor = readFileSync("city-map.js", "utf8");
const worldMigration = readFileSync("supabase/migrations/20261110235500_story_world_state_contextual_time_location.sql", "utf8");
const suggestionMigration = readFileSync("supabase/migrations/20261111100000_story_suggested_replies_persistence.sql", "utf8");
const eightFieldMigration = readFileSync("supabase/migrations/20261106140000_expand_story_phone_events_to_five_fields.sql", "utf8");
const affinityMigration = readFileSync("supabase/migrations/20261106090000_story_turn_affinity_and_phone_events.sql", "utf8");
const memoryImportanceMigration = readFileSync("supabase/migrations/20261110205546_story_memory_summary_important_toggle.sql", "utf8");
const memoryEditMigration = readFileSync("supabase/migrations/20261111143000_story_memory_summary_edit.sql", "utf8");
const memoryBlankMigration = readFileSync("supabase/migrations/20261111144500_story_memory_summary_blank_state.sql", "utf8");

assert.ok(phone.includes("const [stateResult,worldStateResult,summaryResult]=await Promise.all(["));
assert.match(phone, /get_story_world_state/);
assert.doesNotMatch(phone, /get_story_phone_events|eventsResult/,
  'Story Phone must not fetch or render historical event records');
assert.match(phone, /if\(stateResult\.error\)[\s\S]*?else storyPhoneStates=/,
  'phone state snapshots must be kept when the world-state RPC fails');
assert.match(phone, /phoneReadErrors\.join\('；'\)/,
  'phone section failures must be reported independently instead of discarding all data');
assert.match(shellCss, /\.roleplay-segment\.is-character \{ max-width:min\(20em,100%\); \}/,
  'spoken dialogue containers must allow 18 full-width Chinese characters after bubble padding');
assert.doesNotMatch(shellCss, /\.roleplay-segment\.is-character,\.roleplay-segment\.is-action \{ width:100%; max-width:100%; \}/,
  'dialogue and narration must not be collapsed into one shared width rule');
assert.match(css,/\.message:has\(\.roleplay-segment\.is-action\)/,
  'mobile narration alone must expand to the full chat panel');
assert.match(css,/\.roleplay-segment\.is-character/,'ordinary character dialogue must retain its independent bubble width');
assert.match(chatFormatSpec,/手機版不再固定字數或 25em[\s\S]{0,80}自適應聊天室面板可用寬度/,
  'locked chat format spec must preserve adaptive full-width mobile narration rather than a fixed character count');
assert.match(shellCss,/max-width:min\(25em,100%\)/,'star-wrapped narration must retain its independent 25 CJK character line width');
assert.match(shellCss,/max-width:min\(20em,100%\)/,'dialogue bubbles must wrap at about 18 full-width Chinese characters');
assert.match(html, /select\('id,session_id,role,content,created_at,suggested_replies'\)/);
assert.match(html, /message\.suggested_replies/);
assert.match(html, /result\.suggestedReplies\).*result\.suggested_replies/s);
assert.match(html, /function conversationSuggestionsHTML\(s\)/);
assert.match(storySession, /get_character_ai_profile_for_chat/, "Story bootstrap must read the generated starter on the trusted server");
assert.match(storySession, /initialStarter\?\.openingMessage/, "Generated opening must be used as fallback when no authored Story opening exists");
assert.match(storySession, /chooseInitialSuggestedReplies\(initialStarter\?\.suggestedReplies \|\| \[\]\)/, "Initial suggestions must be sampled once from the generated set");
assert.match(storySession, /initialSuggestedReplies/, "Three initial suggestions must persist in existing session_data");
assert.match(storySession, /refreshedSession[\s\S]*?return json\(\{ session: refreshedSession/, "Story bootstrap must return the session after initial suggestions are persisted");
assert.match(app, /initialSuggestedReplies:Array\.isArray\(payload\.session\.session_data\?\.initialSuggestedReplies\)/, "New Story local state must hydrate initial suggestions before its first autosave");
assert.match(app, /suggestions:true/, "New Story sessions must display the generated initial suggestions by default");
assert.match(chatMessages, /session\.initialSuggestedReplies=Array\.isArray\(data\.initialSuggestedReplies\)/, "Initial suggestions must hydrate from cloud session metadata");
assert.match(chatSync, /session_initial_suggested_replies:session_data->initialSuggestedReplies/, "Chat-list hydration must preserve initial suggestions before message hydration");
assert.match(app, /initialSuggestedReplies:Array\.isArray\(s\.initialSuggestedReplies\)/, "Session autosave must preserve the initial suggestion set");
assert.match(app, /initialReplies=!hasPlayerMessage&&s\.storyMode===true/, "Initial Story suggestions must appear before the first player message");
assert.match(html,/function parseRoleplaySegments\(raw, roles = \[\], options = \{\}\)/,
  'single and group chat must share the supplementary-speaker parser');
assert.match(html,/options\.allowActiveAlias && roles\.length === 1/,
  'only explicitly prefixed player-authored aliases may map to the active character');
assert.ok(html.includes("const isNpcSpeaker = /^(?:我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|你姊|我弟|你弟|弟弟|我妹|你妹|妹妹|同事|同學|朋友|室友|主管|老闆|店員|服務生|醫生|護士|警察|司機|路人|客人|老師|同伴)$/u.test(speakerName);"),
  'explicit family/NPC labels must be excluded from active-character alias fallback');
assert.doesNotMatch(html,/options\.defaultRole/,
  "unprefixed legacy AI content must not inherit the message author's avatar");
const parserStart=html.indexOf("function parseRoleplaySegments(raw, roles = [], options = {}) {");
const parserEnd=html.indexOf("\nfunction renderCharacterSpeechSegments",parserStart);
assert.ok(parserStart>=0&&parserEnd>parserStart,"Roleplay parser source must remain extractable for behavioral regression tests");
const parserContext={};
vm.runInNewContext(html.slice(parserStart,parserEnd),parserContext);
const roleplayRole={id:"jiang",name:"江辰遠",image:"https://example.invalid/jiang.webp"};
const parsedSpeakerRegression=parserContext.parseRoleplaySegments(
  "*他聽見大門轉動的聲音。*\n你哥:喲，我們家大設計師又來當免費維修工了？\n*江辰遠頭也沒抬。*\n你妹的電腦，我不修誰修？\n江辰遠:我來處理。\n*他說完這話，才抬起頭。*",
  [roleplayRole],
  {allowUnknownSpeakers:true}
).map(segment=>({kind:segment.kind,speakerName:segment.speakerName,text:segment.text}));
assert.deepEqual(JSON.parse(JSON.stringify(parsedSpeakerRegression)),[
  {kind:"narration",speakerName:"",text:"*他聽見大門轉動的聲音。*"},
  {kind:"temporary",speakerName:"你哥",text:"喲，我們家大設計師又來當免費維修工了？"},
  {kind:"narration",speakerName:"",text:"*江辰遠頭也沒抬。*"},
  {kind:"plain",speakerName:"",text:"你妹的電腦，我不修誰修？"},
  {kind:"character",speakerName:"江辰遠",text:"我來處理。"},
  {kind:"narration",speakerName:"",text:"*他說完這話，才抬起頭。*"}
],"Only named dialogue gets a speaker avatar; standalone actions never inherit speakers and legacy dialogue stays a plain bubble.");
const nestedNpcRegression=parserContext.parseRoleplaySegments(
  "江辰遠：我哥：我先走了。",
  [roleplayRole],
  {allowUnknownSpeakers:true}
).map(segment=>({kind:segment.kind,speakerName:segment.speakerName,characterId:segment.characterId,avatar:segment.avatar,text:segment.text}));
assert.deepEqual(JSON.parse(JSON.stringify(nestedNpcRegression)),[
  {kind:"temporary",speakerName:"我哥",characterId:null,avatar:"",text:"我先走了。"}
],"A nested NPC label must override a redundant active-character prefix and never inherit that character's avatar.");
const playerNpcPrefixRegression=parserContext.parseRoleplaySegments(
  "我哥:這句是哥哥說的，不是江辰遠。\n江辰遠:我來處理。",
  [roleplayRole],
  {allowActiveAlias:true,allowUnknownSpeakers:false}
).map(segment=>({kind:segment.kind,speakerName:segment.speakerName,characterId:segment.characterId,avatar:segment.avatar,text:segment.text}));
assert.deepEqual(JSON.parse(JSON.stringify(playerNpcPrefixRegression)),[
  {kind:"temporary",speakerName:"我哥",characterId:null,avatar:"",text:"這句是哥哥說的，不是江辰遠。"},
  {kind:"character",speakerName:"江辰遠",characterId:"jiang",avatar:"https://example.invalid/jiang.webp",text:"我來處理。"}
],"Player-authored 我哥： dialogue must render as a supplementary NPC with no active-character avatar, while the actual character prefix keeps its avatar.");
assert.match(html,/options\.allowUnknownSpeakers/,
  'AI-prefixed supplementary names without a leading colon must still become independent speakers');
assert.match(html,/temporary-speaker-avatar/,'unregistered speakers must receive their own deterministic fallback avatar');
assert.match(shellCss,/temporary-speaker-avatar/,'supplementary-speaker avatars must have a distinct visual frame');
assert.ok(html.includes('<details class="suggestions-panel"${replies.length>0?\' open\':\'\'}>'),
  'valid generated suggestions must automatically expand instead of remaining hidden in a collapsed panel');
assert.match(html, /replies\.length>0\?' open':''/);
assert.match(html, /則可選・點選卡片即可帶入/ ,
  'the composer must visibly tell players how many suggestions are available');
assert.match(html, /const hasPlayerMessage=typeof s\?\.hasUserMessageOverride==='boolean'\?s\.hasUserMessageOverride:hasUserMessage\(s\)/,
  'shared suggestion renderer must accept the authoritative group player-turn state');
assert.match(html, /hasUserMessageOverride:g\.turn>0/,
  'group chat must pass its real player-turn count instead of placeholder messages');
assert.match(html,/parseRoleplaySegments\(displayContent,roleplayRoles,\{isUser,allowUnknownSpeakers:!isUser&&!isSystem,playerNames:currentPlayerSpeakerNames\(\)\}\)/,
  'group AI speeches must retain their roster speaker while supplementary names become temporary speakers');
assert.match(html,/parseRoleplaySegments\(displayText, roles, \{isUser:user,allowUnknownSpeakers:!user,playerNames:currentPlayerSpeakerNames\(\)\}\)/,
  'single AI speeches must not assign unknown supplementary speakers the active character avatar');
assert.match(html,/const previousText=m\.text, wasEdited=!!m\.edited, previousDisplaySegments=m\.displaySegments/);
assert.match(html,/m\.text=text;m\.edited=true;[\s\S]*?delete m\.displaySegments/,
  'editing a player message must invalidate any in-memory display cache');
assert.match(html,/const segments = parseRoleplaySegments\(displayText, roles, \{isUser:user,allowUnknownSpeakers:!user,playerNames:currentPlayerSpeakerNames\(\)\}\)/,
  'single-chat display must always parse the current raw message instead of rendering cached segments');
assert.doesNotMatch(html,/m\.displaySegments\.map\(segment/,
  'legacy displaySegments must never override the latest edited raw message');
assert.match(html,/const \{displaySegments:_staleDisplaySegments,\.\.\.safeMetadata\}=metadata/,
  'cloud history hydration must discard legacy parsed display caches');
assert.match(html,/const \{displaySegments:_staleDisplaySegments,\.\.\.safeMetadata\}=metadata&&typeof metadata==='object'\?metadata:\{\}/,
  'session metadata writes must strip legacy parsed display caches');
assert.doesNotMatch(html,/displaySegments:message\.displaySegments/,
  'new session metadata must not persist derived display segments');
assert.match(html,/if\(previousDisplaySegments===undefined\) delete m\.displaySegments;[\s\S]*?else m\.displaySegments=previousDisplaySegments/,
  'a failed local save must restore the previous cached display segments together with the original text');
assert.match(html, /\[\.\.\.\(s\.messages\|\|\[\]\)\]\.reverse\(\)\.find/);
assert.match(html, /suggestionHost\.innerHTML=conversationSuggestionsHTML\(session\)/);
assert.match(html, /id="conversationSuggestions"/);
assert.doesNotMatch(html, /SWEET DIARY · LONG-TERM MEMORY/);
assert.doesNotMatch(html, /每累積 5 個已結算故事回合，AI 會整理一次長期劇情摘要/);
assert.doesNotMatch(html, /AI 劇情回憶摘要 · 第 /);
assert.doesNotMatch(html, /勾選「重大記憶」即可珍藏這段回憶/);

// Story Phone is an author-configurable (up to eight fields) latest-state panel with no history timeline.
assert.match(phone, /const extraStoryStates=!isGroup&&session\?\.storyMode\?\[\]:storyPhoneStates\.filter/);
assert.match(phone, /const storyEventHTML=''/);
assert.doesNotMatch(html, /storyPhoneEvents\.filter/);
assert.match(phone, /const noticeContentHTML=\[configuredNoticeHTML,storyStateHTML\]/,
  'Story Phone renders configured latest-state rows only');
assert.match(phone, /const configuredFieldIndexes=new Set\(configuredPhonePrompts\.slice\(0,configuredFieldLimit\)/);

// Cloud Story phone UI must use the authoritative per-field snapshots/events, not stale
// session_data phoneNotifications that can make the same field appear to jump backwards.
assert.match(phone,/session\?\.storyMode&&session\?\.cloudOwned\s*\?\[\]/,
  'cloud Story phones must not mix legacy session phone snapshots into current state');
assert.match(phone,/body:String\(validState\?\.body\|\|generatedNotice\?\.body\|\|/s,
  'the current field-indexed phone state must take precedence over legacy notice snapshots');
// A settled assistant row is authoritative proof that the pending turn completed.
assert.match(html,/hasSettledPendingAssistant[\s\S]*?clearedOrphanedPendingTurn=!!session\.pendingTurn&&\(!hasPendingUserMessage\|\|hasSettledPendingAssistant\)/,
  'hydrating the settled assistant message must clear its stale pending-turn marker');
assert.match(html,/setTimeout\(\(\)=>\{timedOut=true;resolve\(\);\},70000\)/,
  'a stalled invoke must stop showing the active reply animation after the bounded wait');

// Per-message persisted suggestions override stale session metadata on reload.
assert.match(html, /s\.suggestions=savedData\.suggestions!==false/,
  'the persisted suggestion visibility toggle must be restored before rendering the composer');
assert.ok(html.includes("const persistedSuggestions=Array.isArray(message.suggested_replies)?message.suggested_replies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3):[];"),
  'cloud history hydration must preserve only non-empty suggestions');
assert.ok(html.includes("if(Array.isArray(message.suggested_replies))normalized.suggestedReplies=persistedSuggestions;"),
  'the per-message suggestion column must remain authoritative without compacting slots');
assert.ok(html.includes("const validResponseSuggestions=responseSuggestions.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3);"),
  'Story responses must keep only valid, non-empty suggestions without blank padding');

// Refresh Story relationship state once through renderConversation after settlement.
assert.match(app, /render\(\);[\s\S]*?const storyPhoneWasOpen=!!document\.querySelector\('\.phone-modal-backdrop'\);[\s\S]*?storyPhoneRuntimeCache\.delete\(String\(user\.uid\|\|''\)\+':'\+s\.id\);/,
  'Story turn settlement must invalidate the phone snapshot after rendering the committed assistant reply.');
assert.match(app, /const storyPhoneWasOpen=!!document\.querySelector\('\.phone-modal-backdrop'\);[\s\S]*?storyPhoneRuntimeCache\.delete\(String\(user\.uid\|\|''\)\+':'\+s\.id\);[\s\S]*?if\(storyPhoneWasOpen\) await renderPhoneModal\(\)/,
  'An already-open Story Phone must refresh from the committed database clock immediately after an AI turn settles.');
assert.doesNotMatch(html, /await loadStoryRelationshipState\(s\)/,
  "settled Story turns must not issue a duplicate relationship RPC");
assert.match(html, /function renderConversation\(\)[\s\S]*?if\s*\(s\.storyMode\)\s*void loadStoryRelationshipState\(s\)/);
assert.match(html, /get_relationship_status/);

// World state is generated in the same Story call, persisted after settlement,
// and read back through an owner-scoped RPC.
assert.match(edge, /story_world_states"\)\.upsert/);
assert.match(edge, /apply_story_turn_evaluation/);
assert.match(worldMigration, /get_story_world_state/);
assert.match(worldMigration, /Story owners can read their world state/);

// Affinity is queued from the model's per-turn result and applied only after settlement.
assert.match(edge, /p_affinity_delta: turnEnvelope\.affinity_delta/);
assert.match(edge, /affinity_delta 必須是 -3 到 3 的整數，而且每回合都要重新評估/);
assert.match(affinityMigration, /v_affinity := GREATEST\(-100, LEAST\(100, v_state\.affinity \+ v_eval\.affinity_delta\)\)/);
assert.match(phoneMigration, /turn_count_since_summary = mod\(turn_count_since_summary \+ 1, 5\)/);
assert.match(phoneStatePreservationMigration, /IF jsonb_array_length\(v_eval\.phone_events\) > 0 THEN[\s\S]*?DELETE FROM public\.story_phone_states/);
assert.match(phoneStatePreservationMigration, /WITH latest_meaningful AS/);
assert.match(phoneStatePreservationMigration, /IF jsonb_array_length\(v_eval\.phone_events\) > 0 THEN\s+DELETE FROM public\.story_phone_states\s+WHERE session_id = v_eval\.session_id/);

// The eight author-defined phone fields fit both the DB event index and payload limits.
assert.match(eightFieldMigration, /jsonb_array_length\(COALESCE\(p_phone_events,/);
assert.match(eightFieldMigration, /event_index BETWEEN 0 AND 7/); // DB range supports all eight author-defined fields.
assert.match(edge, /最多 8 筆；不得自行改成公版五欄/);
assert.match(edge, /每個設定欄位恰好一筆，數量與順序完全一致/);

// Every non-empty current suggestion wins; only empty slots use the latest earlier AI values.
// never manufacture suggestions from narration or generic templates, and record stale turns.
assert.match(edge, /suggested_replies 每回合必須提供 3 則/);
assert.match(edge, /phone_events.*field_id.*field_index/s, 'Single Story model output must carry the stable field id as well as the current order');
assert.match(edge, /recentSuggestedReplies/);
assert.match(edge, /findLatestValidRoleplaySuggestions/);
assert.match(edge, /previousSuggestedReplies: previousAiSuggestions/);
assert.match(edge, /suggested_replies_source/);
assert.match(edge, /story_chat_suggestions_not_fresh/);
assert.match(edge, /suggested_replies: turnEnvelope\.suggested_replies/);
const assistantPersistenceCheck = edge.slice(edge.indexOf("const assistantRow = {"), edge.indexOf("// Queue structured side effects before settlement"));
assert.match(assistantPersistenceCheck, /String\(possibleReply\.content\) !== turnEnvelope\.reply/);
assert.doesNotMatch(assistantPersistenceCheck, /String\(possibleReply\.content\) !== providerResult\.text/);
assert.doesNotMatch(edge, /shouldContinueShortRoleplayReply|continueShortReply|continuationRequest/,
  'Single Story turn must not issue a second AI call to extend a short reply');
assert.doesNotMatch(groupEdge, /shouldContinueShortRoleplayReply|continueShortReply|continuationRequest/,
  'Group Story turn must use the same one-call generation policy');
assert.match(edge, /evaluationQueuePayload/);
assert.match(edge, /queue_story_turn_evaluation", evaluationQueuePayload/);
assert.match(edge, /applyRetry = await admin\.rpc\("apply_story_turn_evaluation"/);
assert.match(edge, /phoneUpdateStatus/);
assert.match(groupEdge, /p_suggested_replies: suggestedReplies/);
assert.match(groupEdge, /group_chat_turn_completion_ack_recovered/);
assert.match(groupEdge, /turnCheck\.data\?\.status === "completed"/);
assert.match(groupEdge, /chargeCheck\.data\?\.status === "settled"/);
assert.match(groupEdge, /recoveredSavedMessages = messageCheck\.data/);
assert.doesNotMatch(groupEdge, /suggestionSaveError/);
assert.match(env, /resolveRoleplaySuggestions/);
assert.match(env, /previousSuggestedReplies/);
assert.match(env, /output_contract_valid/);
assert.doesNotMatch(env, /buildFallbackSuggestedReplies|ensureThreeDistinctRoleplaySuggestions/);
assert.match(env, /extractStoryJsonObject/);
assert.match(env, /recoveredObject/);
assert.match(groupEnvelope, /parseGroupSuggestedRepliesDetailed/);
assert.match(groupEnvelope, /root\.suggestedReplies/);
assert.match(groupEnvelope, /root\.suggestions/);
assert.match(groupEdge, /parseGroupSuggestedRepliesDetailed\(provider\.result\.text, previousAiGroupSuggestions\)/);
assert.match(groupEdge, /previousSuggestionsResult/);
assert.match(groupEdge, /previousAiGroupSuggestions/);
assert.match(groupEdge, /suggested_replies_source/);
assert.match(groupEdge, /group_chat_turn_suggestions_not_fresh/);
assert.match(groupEdge, /最近已顯示的建議回覆（只供避重複，不可照抄或只換同義詞）/);
assert.match(groupEdge, /suggested_replies 必須恰好提供 3 則非空/);
assert.doesNotMatch(groupEdge, /fillMissingGroupSuggestedReplies/);
assert.match(groupEnvelopeTests, /preserve non-empty current slots and backfill only empty slots/);
assert.match(atomicGroupSuggestionMigration, /jsonb_array_length\(p_suggested_replies\) > 3/);
assert.match(atomicGroupSuggestionMigration, /<> jsonb_array_length\(p_suggested_replies\)/);
assert.match(atomicGroupSuggestionMigration, /complete_group_chat_turn\(uuid, uuid, jsonb, jsonb\)/);
assert.match(app, /validResponseSuggestions=responseSuggestions\.map/);
assert.match(app, /filter\(Boolean\)\.slice\(0,3\)/);
assert.doesNotMatch(app, /Array\.from\(\{length:3\}/);
assert.match(app, /latestAssistantMessage/);
assert.match(chatMessages, /empty per-message array is authoritative/);
assert.doesNotMatch(chatMessages, /Array\.from\(\{length:3\}/);
assert.match(edge, /suggested_replies: turnEnvelope\.suggested_replies/);
// Legacy raw quote memories are excluded from Story prompts; only AI summaries
// explicitly marked important are promoted into the long-term MEMORY slot from the retained summary rows.
assert.match(edge, /\.select\("batch_number,summary,story_timeline,processed_at,created_at,important"\)/);
assert.match(edge, /sessionData\.memories = memoryContext\.importantMemories/);
assert.match(edge, /sessionData\.memory = \[\]/);
assert.match(edge, /legacy quote cards are never injected/);
assert.match(edge, /select\("id,content,suggested_replies"\)/);
assert.match(suggestionMigration, /ADD COLUMN IF NOT EXISTS suggested_replies jsonb/);
assert.match(suggestionMigration, /jsonb_array_length\(suggested_replies\) <= 3/);

// Story long-term memory shows only AI-generated summaries, with timestamps
// and a persisted, owner-checked important-memory toggle; raw quote cards stay hidden.
assert.match(html, /get_story_memory_summaries/);
assert.match(html, /data-story-memory-batch/);
assert.match(html, /set_story_memory_summary_important/);
assert.match(html, /data-action="edit-story-memory"/);
assert.match(html, /data-form="story-memory-edit"/);
assert.match(html, /data-action="cancel-story-memory-edit"/);
assert.match(html, /update_story_memory_summary/);
assert.match(edge, /\.not\("summary", "is", null\)/);
assert.match(memoryEditMigration, /CREATE OR REPLACE FUNCTION public\.update_story_memory_summary/);
assert.match(memoryEditMigration, /v_summary text := NULLIF\(btrim\(COALESCE\(p_summary, ''\)\), ''\)/);
assert.match(memoryEditMigration, /important = CASE WHEN v_summary IS NULL THEN false ELSE u\.important END/);
assert.match(memoryEditMigration, /s\.user_id = \(SELECT auth\.uid\(\)\)/);
assert.match(memoryEditMigration, /GRANT EXECUTE ON FUNCTION public\.update_story_memory_summary/);
assert.match(memoryBlankMigration, /btrim\(u\.summary\) <> ''/);
assert.match(memoryBlankMigration, /SET summary = COALESCE\(v_summary, ''\)/);
assert.match(memoryBlankMigration, /important = CASE WHEN v_summary IS NULL THEN false ELSE u\.important END/);
assert.match(edge, /\.neq\("summary", ""\)/);
assert.match(html, /maxlength="100" aria-label="編輯回憶內容"/);
assert.match(memoryBlankMigration, /btrim\(u\.summary\) <> ''/);
assert.match(memoryBlankMigration, /SET summary = COALESCE\(v_summary, ''\)/);
assert.match(memoryBlankMigration, /important = CASE WHEN v_summary IS NULL THEN false ELSE u\.important END/);
assert.match(edge, /\.neq\("summary", ""\)/);
assert.match(html, /s\.storyMode \? '' : \(\(s\.memories\|\|\[\]\)\.map/);
assert.doesNotMatch(html, /系統會保存玩家原話與相關角色回應/);
assert.match(memoryImportanceMigration, /ADD COLUMN IF NOT EXISTS important boolean NOT NULL DEFAULT false/);
assert.match(memoryImportanceMigration, /s\.user_id = \(SELECT auth\.uid\(\)\)/);
assert.match(memoryImportanceMigration, /s\.chat_mode = 'story'/);
assert.match(memoryImportanceMigration, /GRANT EXECUTE ON FUNCTION public\.set_story_memory_summary_important/);
assert.match((await readFileSync("supabase/functions/_shared/story-memory-summary.ts", "utf8")), /Boolean\(str\(item\.summary\)\)/);
assert.match((await readFileSync("supabase/functions/_shared/story-memory-summary.ts", "utf8")), /rows\.length === 0 \? str\(sessionData\.summary\) : ""/);
console.log("Story phone, world-state, affinity, suggestions, and editable AI-summary memory checks passed.");


const groupPersonaReadStart=html.indexOf('function groupReadStep()');
const groupPersonaReadEnd=html.indexOf('async function groupNext()',groupPersonaReadStart);
assert.ok(groupPersonaReadStart>=0&&groupPersonaReadEnd>groupPersonaReadStart,'Group creation persona read path must remain identifiable');
const groupPersonaRead=html.slice(groupPersonaReadStart,groupPersonaReadEnd);
assert.match(groupPersonaRead,/g\.draft\.playerPersona=\$\('groupPlayerPersona'\)\?\.value\|\|''/,'Group creation must preserve the exact manually entered persona');
assert.doesNotMatch(groupPersonaRead,/if\(!g\.draft\.playerPersona\)\s*g\.draft\.playerPersona=state\.account\?\.bio/,'Group creation must not silently replace an empty group persona with account bio');
assert.match(html,/id="groupPlayerPersona"[^>]*>[\s\S]*?<\/textarea>/,'Group creation must retain a dedicated editable group-persona field');
assert.match(html,/e\(g\.draft\.playerPersona\|\|''\)/,'Group creation must not implicitly hydrate an account-level persona into the group field');
assert.doesNotMatch(html,/e\(g\.draft\.playerPersona\|\|state\.account\?\.bio\|\|''\)/,'Saved account personas must not be applied implicitly during group creation');
const groupCreateStart=html.indexOf('async function groupCreate()');
const groupCreateEnd=html.indexOf('function groupBack()',groupCreateStart);
const groupCreateSource=html.slice(groupCreateStart,groupCreateEnd);
assert.match(groupCreateSource,/playerPersonaForSave=String\(g\.draft\.playerPersona\?\?''\)/,'Group creation must freeze the exact manually entered persona before asynchronous creation');
assert.match(groupCreateSource,/player_persona:playerPersonaForSave/,'Group creation must persist the frozen persona value');
assert.match(groupCreateSource,/updated\.player_persona!==playerPersonaForSave/,'Group creation must read back and verify the exact frozen persona');
assert.match(html,/const selected=presets\.find\(item=>String\(item\.id\)===String\(groupPersonaPickerSelection\)\)/,'A saved persona may only be applied after an explicit picker selection');
assert.match(html,/if\(!selected\)\{toast\('請先選擇一組人設。'\)/,'The saved-persona picker must not auto-select the default preset');
assert.match(readFileSync('supabase/functions/_shared/roleplay-response-guidelines.ts','utf8'),/至少 600 個中文字元/,'Single and group main replies must explicitly target at least 600 Chinese characters');
assert.match(env,/resolveRoleplaySuggestions\(rawSuggestions, options\.previousSuggestedReplies\)/,'Single Story must use fresh AI suggestions or the previous valid AI set');
assert.match(groupEnvelope,/resolveRoleplaySuggestions\(suggestions, previousSuggestions\)/,'Group chat must use fresh AI suggestions or the previous valid AI set');
assert.match(groupEnvelope,/stablePrior/,'Group phone state must resolve by persistent field_id before legacy title matching');
assert.match(storySession, /persistInitialStoryPhoneState[\s\S]*?ignoreDuplicates: true/, "Initial phone content must initialize missing stable-field snapshots without overwriting existing player state");
assert.match(storySession, /phoneContent\[index\]\?\.field_id !== field\.id/, "Initial phone state must fail closed when generated field IDs or order do not match the author configuration");
assert.match(phoneInitialMigration, /ALTER COLUMN source_turn_id DROP NOT NULL/, "Initial phone snapshots must not fabricate a turn-charge reference");
assert.match(phoneFields,/const idIndex = state\?\.field_id[\s\S]*?matchingTitleIndex/,'Single Story phone state must resolve by persistent field_id before title fallback');
assert.match(phoneEditor,/phoneFieldId/,'Author editor must preserve the same field id when a title or order changes');
assert.match(stablePhoneIdentityMigration,/ADD COLUMN IF NOT EXISTS field_id text/,'Story phone state rows must persist a stable field id');
assert.match(stablePhoneIdentityMigration,/field_id = EXCLUDED\.field_id/,'Story phone upserts must persist the configured stable field id');
assert.match(stablePhoneIdentityMigration,/IF jsonb_array_length\(v_eval\.phone_events\) > 0 THEN[\s\S]*?DELETE FROM public\.story_phone_states/,'Omitted phone metadata must preserve existing snapshots');
assert.match(atomicGroupSuggestionMigration,/p_suggested_replies jsonb/,'Group suggestions must be accepted by the atomic completion RPC');
assert.match(atomicGroupSuggestionMigration,/suggested_replies = p_suggested_replies/,'Group suggestions must be committed in the same transaction as speeches and phone snapshots');
console.log('Group persona creation preserves manual text; saved presets require explicit selection and Apply.');
