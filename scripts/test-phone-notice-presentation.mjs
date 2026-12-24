import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8') + '\n' + fs.readFileSync('app.js', 'utf8') + '\n' + fs.readFileSync('chat-session-messages.js', 'utf8');
const phone = fs.readFileSync('phone-modal.js', 'utf8');
const uiStyles = fs.readFileSync('poyozz-ui.css', 'utf8') + '\n' + fs.readFileSync('phone-ui.css', 'utf8');
const shellStyles = fs.readFileSync('index-shell.css', 'utf8');
const cityMap = fs.readFileSync('city-map.js', 'utf8');
const editorCloud = fs.readFileSync('character-editor-cloud.js', 'utf8');
const phoneStateMigration = fs.readFileSync('supabase/migrations/20261110120000_story_phone_state_and_memory_summary_read.sql', 'utf8');
const storyPrompt = fs.readFileSync('supabase/functions/chat-turn/index.ts', 'utf8');
const groupTurnSource = fs.readFileSync('supabase/functions/group-chat-turn/index.ts', 'utf8');
const memorySummaryWorker = fs.readFileSync('supabase/functions/_shared/story-memory-summary.ts', 'utf8');
const chatReadMigration = fs.readFileSync('supabase/migrations/20261116130000_mark_chat_session_read_and_story_chat_paging.sql', 'utf8');

const creatorEditorStart = html.indexOf('function renderPhoneSettingsFields(character, savedDraft) {');
const creatorEditorEnd = html.indexOf('function saveEditorDraft()', creatorEditorStart);
assert.ok(creatorEditorStart >= 0 && creatorEditorEnd > creatorEditorStart, 'Character creator phone notice editor must exist');
const creatorEditorBlock = html.slice(creatorEditorStart, creatorEditorEnd);
assert.match(creatorEditorBlock, /最多 8 則，至少保留 1 則/, 'Character creators must retain their custom one-to-eight notice configuration');
assert.match(creatorEditorBlock, /data-phone-setting-action="add"/, 'Character creator must expose an add-notice control');
assert.match(creatorEditorBlock, /data-phone-setting-action="remove"/, 'Character creator must expose a remove-notice control');
assert.match(creatorEditorBlock, /visibleRows\.map\(\(row,index\)/, 'Character creator must render the saved custom rows rather than a fixed five-field template');
assert.match(cityMap, /\.slice\(0,8\)\.map\(item =>/, 'Character notice normalization must preserve up to eight custom rows');
assert.match(cityMap, /form\.querySelectorAll\('\[data-phone-setting-row\]'\)\.length/, 'Character notice saving must follow the number of editable rows');
assert.match(html, /normalizePhoneSettingsForPersistence/, 'Cloud character saves must preserve structured phone field IDs');
assert.match(html, /source\.slice\(0, 8\)/, 'Cloud character saves must persist up to eight custom notice rows');

const generatedStart = phone.indexOf('  // Creator notice prompts guide AI generation only; never render raw instructions to players.');
const generatedEnd = phone.indexOf('  const phoneHeader=', generatedStart);

assert.ok(generatedStart >= 0 && generatedEnd > generatedStart, 'Phone notification rendering block must exist');
const phoneBlock = phone.slice(generatedStart, generatedEnd);

assert.match(phoneBlock, /const noticeSources=isGroup/);
assert.match(phoneBlock, /storyWorldState=\{\.\.\.storyWorldState,\.\.\.cached\.worldState\}/,
  'The latest phone cache snapshot must override stale session metadata when the cache is still fresh.');
assert.match(phoneBlock,/let storyWorldState=isGroup/,'group and single phone must read the same in-world state shape');
assert.ok(phoneBlock.includes('const initialStoryTime=Date.now()'),'single and group phones must initially show the current real-world time when AI time is absent');
assert.ok(phoneBlock.includes('storyWorldState.storyTime||storyWorldState.story_time||initialStoryTimeText'),'AI-provided in-world time must take precedence over the temporary real-time fallback');
assert.doesNotMatch(phoneBlock,/timeText\(item\.created_at/,'phone notifications must not render real database timestamps');
assert.match(groupTurnSource,/serializeGroupPhoneUpdatesForRpc/,'group phone updates must be serialized to SQL RPC snake_case field names');
assert.match(groupTurnSource,/story_world_state/,'group director must persist shared in-world time and location');
assert.match(groupTurnSource,/不可讀取、推測或使用系統現在時間/,'group director must never substitute current device/system time');
assert.doesNotMatch(phoneBlock, /const notices=savedNotices;/,
  'phone rows must be composed only after configured labels and AI snapshots are joined');
assert.match(phoneBlock, /const configuredFieldLimit=8;/,
  'Single and group phones both support up to eight author-configured fields');
assert.ok(phoneBlock.includes('const authorPhonePrompts='), 'Story Phone must read the author-configured notice rows');
assert.match(phoneBlock, /const configuredPhonePrompts=authorPhonePrompts\.length\?authorPhonePrompts:storyPhoneFieldTitles;/,
  'Story Phone must use defaults only when no author rows were configured');
assert.match(phoneBlock, /const configuredRows=configuredPhonePrompts\.slice\(0,configuredFieldLimit\)\.map/,
  'configured phone labels must always render as primary rows in single and group phones');
assert.match(phoneBlock, /storyPhoneStates\.find\(item=>configuredPhoneFieldIds\[index\]&&item\.field_id===configuredPhoneFieldIds\[index\]\)\|\|storyPhoneStates\.find\(item=>phoneConfiguredTitleMatches\(row,item\.title\)\)/,
  'AI-generated phone state must follow the same configured field when the author reorders rows');
assert.match(phoneBlock, /const validState=state&&String\(state\.body\|\|\x27\x27\)\.trim\(\)\?state:null/,
  'only a non-empty state for the current configured title may be displayed');
assert.match(phoneBlock, /rawTitle\.includes\('\{USER\}'\)/,
  "Story Phone must match configured {USER} rows even when the stored title contains the player display name");
assert.match(phoneBlock, /const resolvePhoneFieldTitle=value=>replaceRoleplayVariables/,
  'configured {CHAR}/{USER} placeholders must be resolved before matching generated group phone titles');
assert.ok(phoneBlock.includes("replace(/\\s+/g,'').trim().toLocaleLowerCase()"),
  'Phone title matching must normalize real whitespace so old and current labels do not duplicate');
assert.match(phoneBlock, /const generatedNotice=noticeByTitle\.get\(titleKey\)/,
  'configured phone rows must join generated notifications by canonical title');
assert.match(phoneBlock, /const configuredTitles=new Set\(configuredRows\.map\(item=>phoneTitleKey\(item\.title\)\)\)/,
  'configured title deduplication must use the same canonical key as generated notifications');
assert.match(phoneBlock, /!configuredTitles\.has\(phoneTitleKey\(resolvePhoneFieldTitle\(item\?\.title\|\|''\)\)\)/,
  'generated notifications already represented by configured fields must not render twice');
assert.match(phoneBlock, /validState\?\.body\|\|generatedNotice\?\.body\|\|'目前尚未有更新'/,
  'configured cloud Story rows must show the latest valid field-indexed state before any fallback');
assert.match(phoneBlock, /const savedNotices=\[\.\.\.noticeByTitle\.values\(\)\]/);
assert.match(phoneBlock, /const noticeLines=notices\.map/);
assert.match(phoneBlock, /get_story_phone_state/, 'Story phone must load current configured field state separately');
assert.doesNotMatch(phoneBlock, /get_story_phone_events/, 'Story phone must not load or display a historical event timeline');
assert.match(phoneBlock, /storyStateHTML/, 'Story phone must render current field snapshots in a dedicated section');
assert.match(phoneBlock, /const noticeContentHTML=/, 'Phone notifications and genuine Story events must share one notification section');
assert.doesNotMatch(phoneBlock, /📨 故事新通知/, 'Phone must not render a duplicate Story notification heading');
assert.doesNotMatch(phoneBlock, /storyEventHTML\.map/, 'Story phone must not render historical event rows');
assert.match(phoneStateMigration, /CREATE TABLE IF NOT EXISTS public\.story_phone_states/);
assert.match(phoneStateMigration, /ON CONFLICT \(session_id, field_index\) DO UPDATE/);
assert.match(phoneStateMigration, /IS DISTINCT FROM EXCLUDED\.body/,
  'Unchanged phone field values must not be refreshed on every turn');
assert.match(phoneStateMigration, /e\.event_type <> 'notification'/,
  'Replaceable status snapshots must be hidden from historical event output');
assert.match(storyPrompt, /phone_events 是每回合必要欄位，不得整個省略/);
assert.match(storyPrompt, /event_type 一律使用 notification/);
assert.match(storyPrompt, /不得建立訊息、社群貼文、未接來電、語音留言等歷史事件/);
assert.match(storyPrompt, /沒有新資訊時原樣延續/);
assert.match(phoneBlock, /目前還沒有新的通知/);
assert.match(phoneBlock, /configuredPhonePrompts\.slice\(0,configuredFieldLimit\)\.map/,'Single/group phone must always include configured display labels without exposing AI instructions');
assert.match(phoneBlock, /目前尚未有更新/,'Creator instructions must never be displayed as notification body text');
assert.match(phoneBlock, /const noticeContentHTML=\[configuredNoticeHTML,storyStateHTML\]/,
  'configured rows must appear before state snapshots and historical events');
assert.match(phoneBlock, /phoneReadErrors/, 'a failed optional phone RPC must not clear successful phone sections');
assert.match(phoneBlock, /cached\.phoneReadError/, 'per-section phone read errors must survive the short-lived cache');
assert.match(phoneBlock, /const safePhoneRpc=async\(name,args\)/, 'phone RPCs must be awaited through a rejection-safe helper because Supabase builders are thenables');
assert.match(phoneBlock, /catch\(error\)\{return \{data:null,error\};\}/, 'one rejected phone RPC must be isolated from the other reads');
assert.doesNotMatch(phoneBlock, /client\.rpc\([^\n]+\)\.catch\(/, 'do not call catch directly on Supabase thenable query builders');
assert.doesNotMatch(phoneBlock, /body:String\(row\)|body:row/,'Raw creator instructions must never be rendered as player-facing notification bodies');

assert.ok(html.includes('session.storyWorldState'), 'Phone must read the latest saved story-world state');
assert.ok(html.includes('故事時間尚未確認'), 'Unknown story time must remain explicitly unknown rather than use a hard-coded clock');
assert.ok(!html.includes('星期五　🕧 19:30'), 'Phone must not show a hard-coded fictional time');
assert.ok(uiStyles.includes('overflow-y:auto;overflow-x:hidden'), 'Phone content body must scroll independently in the extracted UI stylesheet');
assert.match(uiStyles, /\.phone-device-head\{[^}]*flex-shrink:0/);
assert.match(uiStyles, /\.phone-member-switch\{[^}]*flex-shrink:0/);
assert.match(uiStyles, /\.phone-bar\{[^}]*flex-shrink:0/);
assert.match(uiStyles, /\.phone-close-row\{[^}]*flex-shrink:0/,
  'Phone header, member switch, bar, and close control must remain fixed');
assert.match(uiStyles, /\.phone-modal-backdrop\{[^}]*overscroll-behavior:contain/,
  'phone surface must contain touch overscroll');
assert.match(phone, /data-phone-action="close">關閉<\/button>/,
  'phone close control must be labeled 關閉 rather than 完成');
assert.match(html, /function ensurePhoneModalHistoryGuard\(\)/,
  'opening the phone must add a history guard against browser-back gestures');
assert.match(html, /function closePhoneModalWithButton\(modal\)/,
  'the phone must release its history guard only through the explicit close control');
assert.match(html, /if\(document\.querySelector\('\.phone-modal-backdrop'\)\)/,
  'popstate must keep the chat route while the phone panel remains open');
assert.match(phone, /if\(event\.target===modal\)return/,
  'tapping the backdrop must not dismiss the phone panel');
assert.ok(!html.includes('.phone-notice-list{max-height:'), 'Phone must not trap scrolling in a nested notice list');
assert.ok(html.includes('function firstSpokenDialoguePreview('), 'Chat preview must parse spoken dialogue separately from narration');
assert.match(html, /storyPhoneRuntimeCache\.delete\(String\(user\.uid\)\+'\:'\+session\.id\);[\s\S]*?await loadStoryMemorySummary\(session\);[\s\S]*?await renderPhoneModal\(\)/,
  'deleting/editing a Story diary entry must invalidate cached phone memory and refresh an open phone panel');
assert.ok(html.includes('角色暫時沒有對白'), 'Narration-only replies must use the no-dialogue fallback');
assert.ok(html.includes('function latestChatMessagePreview('), 'Chat preview must select the latest message from either speaker');
assert.match(html, /latestAssistantSuggestionMessage/,
  'Cloud roleplay metadata must identify the latest assistant message with suggestions');
assert.match(html, /message === latestAssistantSuggestionMessage/,
  'Cloud roleplay metadata must persist suggestions on the exact latest assistant message');
assert.match(html, /latestAssistantMessage/,
  'Cloud hydration must restore suggestions from the latest assistant turn before session fallback');
assert.match(html, /suggestedReplies:message\.suggestedReplies\.map/);
assert.match(html, /filter\(Boolean\)\.slice\(0,3\)/,
  'Assistant-turn suggestion metadata must keep only non-empty options');
assert.ok(html.includes('const preview=latestChatMessagePreview(s)'), 'Single-chat list must use the latest message from either speaker');
assert.ok(html.includes('firstSpokenDialoguePreview(item.preview.content)'), 'Group previews must also strip narration');
assert.ok((html.includes('if(s.activeTurnInFlight)') || html.includes('if (s.activeTurnInFlight)') || html.includes('if(s.pendingTurn)') ) && html.includes('正在回覆'), 'Transient active turn must display a character reply indicator');
assert.ok(html.includes('typing-dots') && shellStyles.includes('.typing-dots i{') && shellStyles.includes('@keyframes po-typing'), 'Reply indicator must animate its ellipsis');
assert.ok(!html.includes('🟢'), 'Reply indicator must not add a redundant green status dot');

assert.ok(html.includes("return value||'你有新訊息'"), 'Narration-only assistant replies must show the new-message fallback');
assert.ok(html.includes("const cloudPreview=String(session?.lastMessagePreview||'').trim()"),
  'Single-chat list must use the cloud latest-message preview before opening a room');
assert.ok(!html.includes('點擊載入最近訊息'), 'Chat list must not ask users to click to load the latest message');
assert.ok(html.includes('lastAssistantMessageAt') && html.includes('lastReadAt'), 'Unread state must track assistant messages and read watermark');
assert.ok(html.includes('chat-unread-pill') && html.includes('新訊息'), 'Unread sessions must show the compact new-message pill');
assert.match(html,/await markCloudChatSessionRead\(latest\)/,'Opening a conversation must use the narrow read-watermark RPC rather than a full optimistic session save');
assert.match(chatReadMigration,/CREATE OR REPLACE FUNCTION public\.mark_chat_session_read/);
assert.doesNotMatch(chatReadMigration,/SET updated_at\s*=/,'Read watermarks must not change the chat-session version timestamp');
assert.ok(html.includes("if(route.page==='conversation'&&route.id===s.id)s.lastReadAt=assistantAt"),
  'Assistant replies received while their conversation is open must be marked read');

const chatEntriesBlock=html.slice(html.indexOf('function chatEntries()'),html.indexOf('function chatListHTML()'));
assert.ok(chatEntriesBlock.includes('const lastAt=s.lastMessageAt||s.updatedAt||s.messages?.at(-1)?.at||s.startedAt'), 'Chat list must derive lastAt from the session and never reference an undefined last variable');
assert.ok(!chatEntriesBlock.includes('last?.at'), 'Chat list must not reference an undefined last variable');

console.log('Phone notification UI hides creator prompts and renders generated notices only.');

assert.match(cityMap, /const normalizePhoneNoticeRows/);
assert.match(cityMap, /\.slice\(0,8\)\.map\(item =>/);
assert.match(creatorEditorBlock, /phoneDisplay/);
assert.match(creatorEditorBlock, /phoneInstruction/);
assert.match(creatorEditorBlock, /phoneFieldId/, 'Each author-defined phone field must retain a stable id when edited or reordered');
assert.match(html, /normalizePhoneSettingsForPersistence/);
assert.match(html, /id: id\.slice\(0, 120\), display, instruction/);
assert.doesNotMatch(html, /noticePrompts:\(Array\.isArray\(character\.phoneSettings\.noticePrompts\)[\s\S]{0,220}map\(x=>String\(x\)/,
  'Saving a character must not stringify structured phone fields into [object Object] and discard their IDs');
assert.match(html, /encounterScheduleDescription:String\(values\.get\('encounterScheduleDescription'\) \|\| ''\)/,
  'Editor draft must retain the schedule field');
assert.match(html, /scheduleField\.dataset\.scheduleHydrated !== 'true'/,
  'Saving must wait for schedule hydration instead of deleting an unread existing value');
assert.match(html, /character-editor-cloud\.js/,'The authoritative editor hydration module must be loaded before the app script');
assert.match(html, /verifiedPrivateInfo/,
  'Private personality and private-info fields must be read back after save');
assert.match(editorCloud, /const refreshOwnedCharacterForEditor = async/,
  'Opening an existing role must fetch the authoritative cloud record directly before rendering editable fields');
assert.match(editorCloud, /character_private_info'[\s\S]*?\.eq\('character_id',characterId\)\.eq\('author_id',uid\)/,
  'Editor hydration must read private personality and private notes using the verified owner identity');
assert.match(editorCloud, /character_stories'[\s\S]*?\.eq\('character_id',characterId\)[\s\S]*?\.limit\(1\)\.maybeSingle\(\)/,
  'Editor hydration must fetch the latest saved opening message directly for the selected character');
assert.match(editorCloud, /正在讀取角色雲端設定/,
  'Editor must not show empty fields while the authoritative cloud settings are still loading');
assert.match(editorCloud, /角色設定暫時無法載入/,
  'A cloud hydration failure must be explicit and must not silently present blank settings as valid data');
assert.match(editorCloud, /createEditorCloudRefreshController/,
  'Editor cloud hydration must reject stale async responses after navigation');
assert.match(editorCloud, /state\.requestId===requestId/,
  'Only the latest editor hydration request may replace the selected role data');
assert.match(html, /expectedPhonePrompts/,
  'Phone settings must be verified against the saved database row');

console.log('Character editor preserves author-defined phone settings.');

assert.match(phoneBlock, /const configuredFieldLimit=8;/,
  'Story and group phones must support up to eight author-defined fields');
assert.match(phoneBlock, /configuredPhonePrompts\.slice\(0,configuredFieldLimit\)/,
  'Story Phone must render only the bounded presentation fields');
assert.ok(html.includes("primaryIllustrationName:f.get('primaryIllustrationName')"),
  'Primary illustration name must be included in the persisted personality profile');
assert.ok(html.includes('draftIllustrations=draftIllustrations.slice(0,5).map'),
  'Gallery names typed in the form must be copied to the objects passed to cloud sync');
assert.ok(html.includes('立繪名稱寫入後無法回讀'),
  'Gallery illustration names must be verified after database updates');
assert.ok(html.includes('主要立繪名稱未成功保存'),
  'Primary illustration name must be verified after database updates');
assert.ok(html.includes("replace(/^#+/u,'' )") || html.includes("replace(/^#+/u,'')"),
  'Leading hash characters must be stripped before storing tags');
assert.ok(html.includes('normalizeCharacterTagsForRead'),
  'Legacy tags must be normalized on cloud read as well as save');

console.log('Character editor: dynamic phone rows, illustration-name round-trip, and hashtag normalization checks passed.');

const saveStart = html.indexOf('async function saveSupabaseCharacter');
const saveEnd = html.indexOf('const stablePersonaJson', saveStart);
assert.ok(saveStart >= 0 && saveEnd > saveStart, 'Character cloud-save flow must remain identifiable');
const saveFlow = html.slice(saveStart, saveEnd);
const coreUtils = fs.readFileSync('core-utils.js', 'utf8');
assert.match(saveFlow, /classifyCharacterProfileChanges/,
  'Character save must delegate deterministic AI-impact classification to the shared pure helper');
assert.match(saveFlow, /aiOrganizationDecision/,
  'The save result must expose the deterministic AI organization decision');
assert.match(saveFlow, /aiOrganizationDecision\.requiresDerivedRefresh === true/,
  'The save flow must queue derived refresh only when the shared classifier says source content changed');
assert.match(saveFlow, /enqueue_character_profile_organization/,
  'Character save must enqueue the idempotent profile refresh instead of calling the model inline');
assert.match(saveFlow, /existingPrivateProfileError/,
  'Save must read the previous author-only personality profile before classifying changes');
assert.match(saveFlow, /verifiedPrivateInfo/,
  'Private personality and private-info fields must be read back after save');
assert.doesNotMatch(saveFlow, /chat\.completions|fetch\(.*openrouter/i,
  'Character save classification must not call the AI provider directly');

assert.match(coreUtils, /function classifyCharacterProfileChanges/,
  'Shared core utilities must own the field-level AI-impact classifier');
assert.match(coreUtils, /const changed = \(a, b\) => JSON\.stringify\(stable\(a\)\) !== JSON\.stringify\(stable\(b\)\)/,
  'Field comparison must normalize object key order before detecting changes');
assert.match(coreUtils, /const compareSource = \(key, a, b\)/,
  'Source fields must distinguish content changes from format-only changes');
assert.match(coreUtils, /const fields = \['coreTraits','values','speechStyle','behaviorRules','likes','dislikes','boundaries','relationshipPacing','occupation'\]/,
  'Personality source fields must be diffed individually');
assert.match(coreUtils, /compareSource\('phone_settings'/,
  'Author-defined phone fields must trigger regeneration of the field-addressed initial phone starter');
assert.match(coreUtils, /compare\(nonAi, 'personality_profile\.primaryIllustrationName'/,
  'Illustration naming must remain display metadata, not a personality refresh trigger');
assert.match(coreUtils, /requiresDerivedRefresh: refresh, shouldCallModel: false/,
  'The classifier must queue only when meaningful AI source changes and never call the model during save');
assert.match(coreUtils, /model: 'deepseek\/deepseek-v4-flash-20260423'/,
  'Character data organization must retain the confirmed conversation model');
assert.match(coreUtils, /new_character_source_fields_available/);
assert.match(coreUtils, /new_character_ai_source_present/);
assert.match(coreUtils, /openingMessagePolicy: 'runtime_only_no_profile_refresh'/,
  'Opening message edits must remain runtime-only and not rebuild the derived profile');
assert.match(coreUtils, /runtimeAiChangedFields: runtime\.map/);
assert.match(coreUtils, /nonAiChangedFields: nonAi\.map/);
assert.match(coreUtils, /changedFields: ai\.map/);



assert.match(phoneBlock, /get_story_world_state/, 'Story phone must read the persisted contextual time and location');
assert.match(phoneBlock, /依開場情境推定中/, 'Story phone must show a contextual initial location fallback');
assert.match(phoneBlock, /initialStoryTimeText/, 'Story phone must show the temporary current-time fallback before the first AI turn');


// PR #256 regression coverage: preserve runtime state and use a neutral graphite phone surface.
assert.match(phoneBlock, /noticeSources=isGroup/);
assert.match(phoneBlock, /noticeByTitle/);
assert.match(phoneBlock, /Object\.values\(worldStateResult\.data\)\.some/);
assert.match(uiStyles, /\.phone-screen \{[\s\S]*?linear-gradient\(155deg,#252a31 0%,#15191e 54%,#0c0f13 100%\)/);
assert.match(uiStyles, /phone-notification-card \{[^}]*background:rgba\(155,162,172/);
console.log('PR #256 phone state preservation and graphite iPhone styling checks passed.');

assert.match(phoneBlock,/const savedNotices=\[\.\.\.noticeByTitle\.values\(\)\]/);
assert.match(html,/get_group_memory_summaries/,'Group Sweet Diary must read persisted AI summaries');
assert.match(groupTurnSource,/processDueGroupMemorySummary/,'Group turns must invoke the shared five-turn AI summary pipeline');
assert.match(memorySummaryWorker,/export async function processDueGroupMemorySummary/,'The shared worker must implement group summaries');
assert.doesNotMatch(html,/每 5 個已完成的群組回合，由 AI 整理一則/,'Group diary must not show internal batch progress or length hints');
assert.match(html,/把重要的瞬間，好好收藏/,'Group diary heading must match single Story');
assert.match(html,/目前還沒有日記產生，再多多聊天對話吧/,'Group diary uses the same no-entry message as single Story');
assert.ok(phone.includes('function phoneNoticeIconPresentation(value)'), 'configured phone notice title prefixes must select their own icon');
assert.ok(phone.includes("const icon=match?.[0]||'🔔'"), 'missing author icon must fall back to the bell');
assert.ok(html.includes('storyPhoneRuntimeCache.delete(String(user.uid)'), 'Story summary edit must use the scoped user id and refresh immediately');


const phoneDedupStart=phone.indexOf('const phoneContentKeys=');
const phoneDedupEnd=phone.indexOf('function phoneNoticeIconPresentation',phoneDedupStart);
assert.ok(phoneDedupStart>=0&&phoneDedupEnd>phoneDedupStart,'Phone content deduplication must be part of the phone rendering path');
const phoneDedup=phone.slice(phoneDedupStart,phoneDedupEnd);
assert.match(phoneDedup,/normalize\('NFKC'\)/,'Phone content identity must normalize Unicode variants');
assert.ok(phoneDedup.includes("replace(/\\s+/g,' ')"),'Phone content identity must collapse actual whitespace');
assert.match(phoneDedup,/keys\.push\('body:'\+normalizedBody\)/,'Phone rows with alternate titles must still deduplicate identical meaningful bodies');
assert.match(phoneDedup,/const hasRenderedPhoneContent=/,'Phone rows must use one shared cross-source deduplication helper');
assert.match(phoneDedup,/extraStoryStates=[\s\S]*?storyPhoneStates\.filter[\s\S]*?hasRenderedPhoneContent/,'Non-Story phone state snapshots must not repeat configured notification content');
assert.doesNotMatch(phoneDedup,/storyPhoneEvents\.filter/,'Phone UI must not render historical phone events');
console.log('Five-field Story Phone status-only regression checks passed.');


const editorForm = html.slice(html.indexOf('data-form="character"'), html.indexOf('function saveEditorDraft()'));
assert.match(editorForm, /name="intro" required data-max-count="2000"/);
assert.match(editorForm, /name="opening" required data-max-count="1000"/);
assert.match(editorForm, /name="personalityDescription" data-max-count="15000"/);
assert.match(editorForm, /data-count-for="personalityDescription">0\/15000/);
assert.match(editorForm, /name="personalityLikes" data-max-count="500"/);
assert.match(editorForm, /name="personalityDislikes" data-max-count="500"/);
assert.match(editorForm, /name="encounterScheduleDescription" data-max-count="500"/);
assert.match(editorForm, /name="privateInfo" data-max-count="10000"/);
assert.doesNotMatch(creatorEditorBlock, /name="phoneDisplay[\\s\\S]{0,80}maxlength/);
assert.doesNotMatch(creatorEditorBlock, /name="phoneInstruction[\\s\\S]{0,80}maxlength/);
assert.doesNotMatch(cityMap, /display:String\\(item\\.display\\?\\?item\\.name\\?\\?\x27\x27\\)\\.trim\\(\\)\\.slice/);
assert.doesNotMatch(cityMap, /instruction:String\\(item\\.instruction\\?\\?item\\.prompt\\?\\?\x27\x27\\)\\.trim\\(\\)\\.slice/);
assert.match(html, /已超過上限，請刪減字數/);
