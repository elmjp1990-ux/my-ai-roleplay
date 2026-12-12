import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const appSource = html + '\n' + fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('../index-shell.css', import.meta.url), 'utf8');
const pagination = fs.readFileSync(new URL('../list-pagination.js', import.meta.url), 'utf8');
const presetSource = fs.readFileSync(new URL('../group-opening-presets.js', import.meta.url), 'utf8');

const window = {};
vm.runInNewContext(presetSource, { window, Object });
const presets = window.PoyozzGroupOpeningPresets;

assert.equal(presets.length, 100, 'exactly 100 static group opening presets must be available');
assert.equal(new Set(presets.map(item => item.id)).size, 100, 'preset IDs must be unique');
assert.ok(presets.every(item => item.title && item.category && item.text), 'every preset needs a category, title, and text');
assert.match(appSource, /\.\/group-opening-presets\.js/, 'preset asset must be loaded by the page');
assert.match(appSource, /data-action="group-inspiration">✨ AI靈感/, 'group inspiration must be a one-click AI-style button');
assert.match(appSource, /Math\.random\(\)/, 'group inspiration must randomly apply a preset without showing a selection dialog');
assert.match(appSource, /function groupOpeningRoleIntro\(members,userName\)/, 'group inspiration must use a dedicated natural-opening helper');
assert.match(appSource, /oneRoleOpeners=\[/, 'single-role inspiration must have varied opening styles');
assert.match(appSource, /twoRoleOpeners=\[/, 'two-role inspiration must have varied opening styles');
assert.match(appSource, /threeRoleOpeners=\[/, 'three-role inspiration must have varied opening styles');
assert.match(appSource, /groupOpeningRoleIntro\(members,userName\)/, 'inspiration must select a natural opener based on formal member count');
assert.doesNotMatch(presetSource, /fetch\s*\(|createSignedUrl|supabase|openrouter/i, 'preset asset must not make network or AI requests');

assert.match(pagination, /groupCharacterPicker:10/, 'group character picker page size must remain ten');
assert.match(appSource, /載入更多公開角色（每次 10 位）/, 'group picker must disclose its ten-item page size');
assert.match(appSource, /function groupCharacterPickerAvatar\(character\)/, 'group picker must render a safe initial fallback when an avatar URL is missing');
assert.match(appSource, /loadCharacterPrimaryIllustrationAssets\(missingImageItems\.map\(character=>character\.id\)\)/, 'group picker must hydrate only missing primary portraits with signed URLs');
const pickerAvatarStart=appSource.indexOf('function groupCharacterPickerAvatar(character)');
const pickerAvatarEnd=appSource.indexOf('function groupRenderCharacterResults()',pickerAvatarStart);
assert.notEqual(pickerAvatarStart,-1,'group picker avatar renderer must exist');
assert.ok(pickerAvatarEnd>pickerAvatarStart);
assert.match(appSource.slice(pickerAvatarStart,pickerAvatarEnd),/characterAvatarMarkup\(character/,
  'group picker must use the shared character avatar renderer with stable character identity');
assert.match(appSource,/data-character-avatar-id=.*e\(characterId\)/,
  'shared avatar markup must retain character IDs for failed-image recovery');
assert.match(appSource,/image\.dataset\.characterAvatarId\)void recoverCharacterAvatarImage\(image\)/,
  'broken group-picker images must use the shared signed-URL recovery handler');
assert.match(appSource,/loadCharacterPrimaryIllustrationAssets\(\[image\.dataset\.characterAvatarId\]\)/,
  'shared avatar recovery must retry the canonical signed primary illustration before showing initials');

assert.match(appSource, /let groupCharacterIntroExpandedId = null/, 'character introductions must start collapsed');
assert.match(appSource, /data-action="group-toggle-character-intro"/, 'character name must expose an intro toggle');
assert.ok(appSource.includes("group-character-intro '+(expanded?'':'hidden')+'"), 'character intro must be hidden until expanded');

assert.match(appSource, /value="__player_custom__"/, 'group world choices must include player-defined background');
assert.match(appSource, /id="groupWorldBackground" maxlength="3000" data-count-for="groupWorldBackground"/, 'the single group background field must be limited to 3000 characters and counted');
assert.doesNotMatch(appSource, /groupCustomWorldBackground/, 'group background must not render a second custom textarea');
assert.match(appSource, /清空下方背景框/, 'custom world option must clear the shared background field');
assert.match(appSource, /worldCharacterIdForSave=g\.draft\.worldCharacterId==='__player_custom__'\?null:g\.draft\.worldCharacterId/, 'custom world must be normalized before the asynchronous group create flow');
assert.match(appSource, /world_character_id:worldCharacterIdForSave/, 'custom world must save without a character foreign-key reference');
assert.match(appSource, /if\(g\.draft\.world\.length>3000\)return '群組背景最多 3000 字。'/, 'all group background text must be validated at 3000 characters');

assert.match(appSource, /data-chat-list-pin="single"/, 'single-chat pin must have a dedicated isolated target');
assert.match(appSource, /data-chat-list-pin="group"/, 'group-chat pin must have a dedicated isolated target');
assert.match(appSource, /function chatHasUnreadAssistantMessage\(lastAssistantAt,lastReadAt\)/,'Single and group chat lists must share one unread predicate');
assert.match(appSource, /const hasUnread=chatHasUnreadAssistantMessage\(s\.lastAssistantMessageAt,s\.lastReadAt\)/,'Single chat must use the shared unread predicate');
assert.match(appSource, /chatHasUnreadAssistantMessage\(groupPreviewLastAssistantAt\(item\.preview\),groupChatReadAt\(currentUser\(\)\?\.uid,group\.id\)\)/,'Group chat must use the same unread predicate with its read watermark');
assert.match(appSource, /markGroupChatRead\(group\.id(?:,[^)]+)?\)/,'Opening a group must mark its current history as read, including the server-timestamp watermark');
assert.match(appSource, /chat-unread-pill">新訊息/,'Group unread state must use the same visual badge as single chat');
assert.match(appSource, /\[data-chat-list-pin\][\s\S]{0,420}stopImmediatePropagation\(\)/, 'both pin clicks must be isolated before delete/menu delegation');
const pinHelper = appSource.slice(appSource.indexOf('async function toggleChatSessionPin'), appSource.indexOf('/* Isolate chat-list pin clicks'));
assert.ok(pinHelper.includes('item.pinned=!previousPinned'), 'pin helper must toggle the pinned state');
assert.ok(!pinHelper.includes('confirmChatMessageDeletion'), 'pin helper must never request message deletion confirmation');
assert.doesNotMatch(pinHelper, /cloudRow\.updated_at!==expectedUpdatedAt/, 'pin sync must compare against the freshly-read cloud version, not stale local metadata');

const groupTurn = fs.readFileSync(new URL('../supabase/functions/group-chat-turn/index.ts', import.meta.url), 'utf8');
assert.ok(appSource.includes("const initialOpening=String(initialScene?.description||'').trim()"), 'group chat must read the saved initial scene description');
assert.ok(appSource.includes('const initialOpeningRow=initialOpening && !g.historyHasMore'), 'group chat must render the original opening before the earliest loaded messages, not above a recent partial page');
assert.match(appSource,/function groupOpeningDraftKey\(/,'group opening draft must have an account-scoped recovery key');
assert.match(appSource,/localStorage\.setItem\(key,JSON\.stringify\(\{text,savedAt:Date\.now\(\)\}\)\)/,'group opening draft must be persisted while typing and survive app switching');
assert.match(appSource,/document\.addEventListener\('visibilitychange'/,'group opening draft must be synchronized when the app is backgrounded');
assert.match(appSource,/初始開場情境最多 1000 字/,'group opening scene must be limited to 1000 characters');
assert.match(appSource,/renderGroupOpeningContent\(initialOpening,roleplayRoles\)/,'opening text must parse star narration and speaker prefixes');
const groupConversation=appSource.slice(appSource.indexOf('function renderGroupConversation()'),appSource.indexOf('async function groupOpen('));
assert.doesNotMatch(groupConversation,/avatar-fallback">序|message-name">初始開場情境/,'group initial opening must not render an avatar or title/name frame');
assert.match(appSource,/function conversationTypingIndicatorHTML\(\)/,'group and single chat must share the same reply animation');
assert.match(appSource,/loadCharacterPrimaryIllustrationAssets\(missingImageItems\.map\(character=>character\.id\)\)/,'group picker must pass only missing character IDs to the shared primary-illustration batch loader');
assert.match(appSource,/characterIllustrationSignedUrlManager\.get\(row\.storage_path\)/,'a failed batch of portrait URLs must fall back to each individual character image');
assert.match(appSource,/maxlength="2000" data-max-count="1000"/,'group initial opening textarea must enforce a 1000-codepoint maximum while allowing surrogate pairs');
assert.ok(appSource.includes('const messageRows=groupHistoryControl+initialOpeningRow+g.messages.map'), 'the group history control and opening display must be prepended in order without inserting duplicate chat messages');
assert.ok(appSource.includes("if(!typedContent && !(g.messages||[]).length)"), 'empty first send must not start a paid AI turn');
assert.match(appSource, /const turnId=turnResult\.turnId;[\s\S]{0,300}g\.pendingRequest=null;/,'A server-confirmed completed turn must clear the composer before secondary reads');
assert.match(appSource, /latestGroupTurn\?\.status==='completed'[\s\S]{0,220}g\.pendingRequest=null/,'Reopening a group must reconcile a pending request already completed by the server');
assert.match(appSource, /latestAssistantMessage=\[\.\.\.newMessages\]\.reverse\(\)\.find\(message=>message\.type==='character'\)/,'A completed group AI reply must refresh the same chat-list preview used for unread state');
assert.ok(appSource.includes("本群組每次對話 '+(groupPrototype.draft.memberIds.length*3)+' 鑽石（每加一位角色3鑽石）。"), 'group picker must show the requested per-turn cost wording beside its diamond icon');
assert.ok(styles.includes('padding:17px 12px')&&styles.includes('min-height:88px'), 'chat-list cards must be visibly enlarged, not only slightly spaced');
assert.ok(styles.includes('grid-template-columns:280px minmax(0,1fr)'), 'desktop chat list column must be widened');
const groupCreateStart = appSource.indexOf('async function groupCreate()');
const groupCreateEnd = appSource.indexOf('\nfunction groupBack()', groupCreateStart);
const groupCreateSource = appSource.slice(groupCreateStart, groupCreateEnd);
for (const forbidden of ['functions.invoke', 'group-chat-turn', 'walletPreflight', 'reserve_group_chat_turn']) {
  assert.ok(!groupCreateSource.includes(forbidden), 'group creation must not call AI or reserve wallet funds: ' + forbidden);
}
assert.ok(groupTurn.includes('const initialOpeningContext = (sceneResult.data || []).map'), 'group AI must load original scene descriptions');
assert.ok(groupTurn.includes('serializeGroupPhoneUpdatesForRpc') && groupTurn.includes('story_world_state'), 'group AI must persist phone data using the RPC contract and return game world state');
assert.ok(groupTurn.includes('不可讀取、推測或使用系統現在時間'), 'group AI game time must never be derived from real device time');
assert.ok(groupTurn.includes('全群組唯一虛構時鐘') && groupTurn.includes('13:00 是午後'), 'group AI must preserve one continuous fictional clock and match scene descriptions to it');
const groupMigration=fs.readFileSync(new URL('../supabase/migrations/20261116064526_group_story_world_state_and_opening_limit.sql',import.meta.url),'utf8');
assert.match(groupMigration,/chat_group_scenes_description_max_1000/,'database group scene constraint must enforce the 1000-character opening limit');
assert.match(groupMigration,/CREATE OR REPLACE FUNCTION public\.get_active_character_tags/,'unused tags must be checked against authoritative active-character usage');
assert.ok(groupTurn.includes('【玩家設定的初始開場情境】'), 'group AI system prompt must include the original opening context');
assert.ok(groupTurn.includes('AI 只在玩家送出第一則訊息後才回覆'), 'group AI prompt must only respond after the player sends a message');

console.log('Group creation UI, 10-item pagination, static inspiration, chat-list pin isolation, and free initial group opening checks passed.');
