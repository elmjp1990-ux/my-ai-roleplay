import fs from 'node:fs';
import assert from 'node:assert/strict';

const html = fs.readFileSync('index.html', 'utf8') + '\n' + fs.readFileSync('app.js', 'utf8');
const styles = fs.readFileSync('index-shell.css', 'utf8');
const shopStyles = fs.readFileSync('store-shop.css', 'utf8');
const between = (start, end) => {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'Missing section ' + start);
  return html.slice(a, b);
};

const nav = between('function chatNavUnreadCount(){', 'function renderShell() {');
assert.match(nav, /chatHasUnreadAssistantMessage/);
assert.match(nav, /groupPreviewLastAssistantAt/);
assert.match(nav, /groupChatReadAt/);
assert.match(nav, /count>=99\?'99\+'/);
const readManager=between("const GROUP_CHAT_READ_AT_KEY_PREFIX=", "function groupPreviewLastAssistantAt");
assert.match(readManager,/CHAT_CONVERSATION_READ_STATE_CACHE/);
assert.match(readManager,/mark_chat_conversation_read/,'Single and group reads must share one cloud write RPC');
assert.match(readManager,/get_my_chat_conversation_read_states/,'Group list hydration must restore cloud read watermarks');
assert.match(readManager,/if\(session&&\(Number\(session\.lastReadAt\)\|\|0\)!==effectiveReadAt\)\{[\s\S]*?session\.lastReadAt=effectiveReadAt/,'Cloud-confirmed single-chat read watermarks must update the session snapshot used by unread badges');
assert.match(html,/await loadChatConversationReadStates\('single',sessionIds,uid\)/,'Cloud session hydration must load single-chat read watermarks before unread badges are refreshed');
assert.match(readManager,/const effectiveReadAt=Math\.max\(safeCloudAt,safeCachedAt,safeSessionAt\)/,'Single-chat read hydration must reconcile cloud, cache, and session watermarks safely');
assert.match(readManager,/from\('chat_messages'\)/,'Single-chat read hydration must validate watermarks against persisted assistant messages');
assert.match(readManager,/\.select\('session_id,created_at'\)/,'Single-chat read hydration must fetch authoritative message timestamps');
assert.match(readManager,/\.eq\('session_id',sessionId\)[\s\S]*?\.limit\(1\)[\s\S]*?\.maybeSingle\(\)/,'Each session must fetch its own latest assistant reply so long histories cannot hide sessions behind the API row cap');
assert.match(readManager,/latestAssistantById\.get\(id\)/,'Persisted latest assistant timestamps must take precedence over stale session metadata');
assert.match(readManager,/if\(session&&persistedAssistantAt>0&&metadataAssistantAt!==persistedAssistantAt\)\{[\s\S]*?session\.lastAssistantMessageAt=persistedAssistantAt/,'Hydration must repair stale assistant timestamp metadata before unread badges are rendered');
assert.match(readManager,/localStorage\.removeItem/,'Legacy group read values must be removed only after cloud migration');
assert.match(readManager,/legacyAt<=latestAssistantAt/,'Legacy group watermarks must be bounded by a real assistant message');
assert.match(readManager,/const next=Math\.max\(chatConversationReadAt\(uid,'group',groupId\),Number\(readAt\)\|\|0\)/,'Group reads must not use the device wall clock');
assert.doesNotMatch(readManager,/markGroupChatRead\(groupId,readAt=Date\.now\(\)/,'Group read defaults must not use Date.now');
assert.match(html,/loadChatConversationReadStates\('group',groupIds/,'Group list hydration must load shared read states');
const groupList=between('async function groupLoadList(', 'async function groupOpen(');
assert.ok(groupList.indexOf('renderShell();')>groupList.indexOf('refreshChatEntryList();'),'Cloud read-state hydration must refresh the shared navigation badge');
assert.match(html,/await markGroupChatRead\(group\.id,latestReadAt,user\.id\)/,'Opening a group must await shared cloud read confirmation');
const readMigration=fs.readFileSync('supabase/migrations/20261208140000_unified_chat_read_states.sql','utf8');
assert.match(readMigration,/CREATE TABLE IF NOT EXISTS public\.chat_conversation_read_states/);
assert.match(readMigration,/INSERT INTO public\.chat_conversation_read_states[\s\S]*?session_data->>'lastReadAt'/,'Existing single-chat watermarks must be migrated');
assert.match(readMigration,/mark_chat_session_read[\s\S]*?mark_chat_conversation_read\('single'/,'The old single RPC must delegate to the shared implementation');
assert.match(readMigration,/g\.owner_id = v_user_id/,'Group read-state writes must verify group ownership');

assert.match(nav, /99 則以上未讀訊息/);
assert.ok(html.includes('nav-unread-badge'));
assert.ok(html.includes("page === 'chat' ? '<span class=\"nav-icon-wrap\">'+ICON.chat+chatNavUnreadBadge()+'</span>' : ICON["));
assert.ok(styles.includes('.nav-icon-wrap{position:relative'));
assert.doesNotMatch(html, /\\\\n\\.nav-btn/);

const send = between('async function groupSendTurn() {', 'async function groupRefreshList()');
assert.match(send, /g\.groupPreviews\[activeGroupId\]=\{group_id:activeGroupId/);
assert.match(send, /refreshChatEntryList\(\);\s*renderShell\(\);/,
  'A completed group AI reply must immediately refresh chat-list and navigation unread indicators');
const singleTurn=between('async function executePendingChatTurn(s)', 'function toast(text)');
assert.match(singleTurn, /s\.lastAssistantMessageAt=assistantAt/);
assert.match(singleTurn, /s\.lastMessageAt=assistantAt[\s\S]*?s\.lastMessagePreview=String\(reply\.content\)\.slice\(0,180\)/,
  'A completed single-chat AI reply must update its list sort timestamp and preview immediately');
assert.match(singleTurn, /refreshChatEntryList\(\);\s*renderShell\(\);\s*render\(\);/,
  'A completed single-chat AI reply must refresh unread indicators even after navigating away during generation');
assert.match(send, /refreshChatEntryList\(\);\s*renderShell\(\);/);


const groupOpen = html.slice(html.indexOf('async function groupOpen('), html.indexOf('async function groupRefreshList()'));
const singleRead=between('async function markCloudChatSessionRead(', 'async function refreshWalletBalance()');
assert.match(singleRead,/from\('chat_messages'\)/,'Single-chat read must resolve its authoritative timestamp from persisted messages when session metadata is missing or stale');
assert.match(singleRead,/\.eq\('role','assistant'\)/,'Single-chat read must only use assistant messages as its read watermark');
assert.match(singleRead,/\.order\('created_at',\{ascending:false\}\)/,'Single-chat read must select the newest persisted assistant message');
assert.match(singleRead,/session\.lastAssistantMessageAt=readAt/,'The recovered authoritative assistant timestamp must repair the in-memory session snapshot');
assert.match(singleRead,/await markChatConversationRead\('single',session\.id,readAt,user\.uid\)/,'Recovered timestamp must still use the owner-scoped shared read-state RPC');
assert.doesNotMatch(singleRead,/Date\.now\(\)/,'Single-chat read watermark must not use device wall-clock time');
const cloudSearch=fs.readFileSync('chat-session-sync.js','utf8');
assert.match(cloudSearch,/options\.searchQuery/,'Chat list search must request cloud results beyond the currently hydrated page');
assert.match(cloudSearch,/session_data->>name\.ilike\./,'Cloud search must include the user-visible custom session name');
assert.match(cloudSearch,/character_name\.ilike\./,'Cloud search must include the character name');
assert.match(cloudSearch,/\.limit\(50\)/,'Cloud search results must remain bounded');
assert.match(html,/loadCloudChatSessions\(user,\{searchQuery:query\}\)/,'Chat search input must trigger owner-scoped cloud search after debounce');
assert.match(cloudSearch,/if\(!searchQuery\)pager\.loading=true/,'Search requests must not block or corrupt the normal chat pagination cursor');
const conversationEntry=between('if(isConversationEntry){', "$('view').innerHTML = ");
assert.match(conversationEntry,/owner\?\.uid&&isUuid\(sessionId\)&&window\.mySupabase/,'Single-chat entry must hydrate cloud ownership even when local session metadata is stale');
assert.match(conversationEntry,/if\(latest\.cloudOwned&&latest\.cloudOwnerUid===owner\.uid\)[\s\S]*?await markCloudChatSessionRead\(latest\)/,'Hydrated cloud-owned sessions must confirm read state through the owner-scoped RPC');
const walletLedger=between('async function loadWalletLedger(currency)', '/* Modal content */');
assert.match(walletLedger,/\.eq\('biz_type', 'diamond_first_purchase_bonus'\)/,'First-purchase eligibility must query lifetime bonus rows independently of the 100-row wallet ledger');
assert.match(walletLedger,/walletRows = \[\.\.\.walletRows, \.\.\.\(firstPurchaseRows \|\| \[\]\)\.filter/,'First-purchase rows must be merged into the ledger eligibility source');
assert.match(groupOpen, /const latestReadAt=messages\.reduce\([\s\S]{0,220}Date\.parse\(message\.createdAt\|\|''\)[\s\S]{0,40},0\)/, 'Group read watermark must use the newest server-created assistant timestamp, not the device clock');
const groupReadExpression=groupOpen.match(/const latestReadAt=messages\.reduce\([^;]+;/)?.[0]||'';
assert.ok(groupReadExpression&&!groupReadExpression.includes('Date.now'),'Group opening must never advance its read watermark beyond the newest assistant message');
const groupSend = html.slice(html.indexOf('async function groupSendTurn()'), html.indexOf('async function groupRefreshList()'));
assert.match(groupSend, /if\(route\.page==='group'&&route\.id===activeGroupId&&g\.active\?\.id===activeGroupId\)\{\s*renderGroupConversation\(\);/, 'A completed background group turn must not force the player back into that group');
assert.match(styles, /background-position:center 18%/, 'Chat portrait backgrounds must bias the crop toward faces');
assert.match(shopStyles, /\.store-crystal-package \.store-package-buy\s*\{[\s\S]*?border:1px solid/, 'All six diamond packages must share the same purchase-button border rule');
assert.doesNotMatch(shopStyles, /\.store-crystal-package\.store-package-small\s*\{[^}]*border-color:/, 'The small package must not have a one-off card border');
assert.equal([...shopStyles.matchAll(/\.store-crystal-package\.store-package-small\s*\{([^}]*)\}/g)].length, 1, 'The small package should have only one artwork rule, not duplicate one-off style rules');
assert.doesNotMatch(shopStyles, /\.store-crystal-package\.store-package-small::before|\.store-package-small::before/, 'The small package must not suppress a card overlay independently');
assert.doesNotMatch(shopStyles, /\.store-package-featured\s*\{/, 'No diamond package should receive a one-off featured card treatment');
assert.doesNotMatch(html, /i===5\?' store-package-featured'/, 'The final package must use the same shared card structure as the other five');
for (const artwork of ['small','basic','light','delight','premium','luxury']) {
  assert.match(shopStyles, new RegExp('\\.store-crystal-package\\.store-package-'+artwork+'\\s*\\{[^}]*background-image:'), 'Each package must retain its own artwork: '+artwork);
}
assert.doesNotMatch(styles, /body\.group-chat-page \.sidebar\s*\{\s*display:none/, 'Desktop group chat must keep the five-button sidebar visible');
assert.match(styles, /body\.group-chat-page:not\(:has\(\.group-wizard\)\) \.chat-layout \{ height:100%;/, 'Desktop group chat must use the shared three-column application shell');

console.log('Chat unread badge, cloud group read state, and group reply refresh contracts passed.');
