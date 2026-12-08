import fs from 'node:fs';
import assert from 'node:assert/strict';

const html = fs.readFileSync('index.html', 'utf8') + '\n' + fs.readFileSync('app.js', 'utf8');
const styles = fs.readFileSync('index-shell.css', 'utf8');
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
assert.match(nav, /99 則以上未讀訊息/);
assert.ok(html.includes('nav-unread-badge'));
assert.ok(html.includes("page === 'chat' ? '<span class=\"nav-icon-wrap\">'+ICON.chat+chatNavUnreadBadge()+'</span>' : ICON["));
assert.ok(styles.includes('.nav-icon-wrap{position:relative'));
assert.doesNotMatch(html, /\\\\n\\.nav-btn/);

const send = between('async function groupSendTurn() {', 'async function groupRefreshList()');
assert.match(send, /g\.groupPreviews\[activeGroupId\]=\{group_id:activeGroupId/);
assert.match(send, /refreshChatEntryList\(\);\s*renderShell\(\);/);


const groupOpen = html.slice(html.indexOf('async function groupOpen('), html.indexOf('async function groupRefreshList()'));
assert.match(groupOpen, /const latestReadAt=messages\.reduce\([\s\S]{0,220}Date\.parse\(message\.createdAt\|\|''\)/, 'Group read watermark must include the newest server timestamp to tolerate client clock skew');
const groupSend = html.slice(html.indexOf('async function groupSendTurn()'), html.indexOf('async function groupRefreshList()'));
assert.match(groupSend, /if\(route\.page==='group'&&route\.id===activeGroupId&&g\.active\?\.id===activeGroupId\)\{\s*renderGroupConversation\(\);/, 'A completed background group turn must not force the player back into that group');
assert.match(styles, /background-position:center 18%/, 'Chat portrait backgrounds must bias the crop toward faces');
assert.doesNotMatch(styles, /body\.group-chat-page \.sidebar\s*\{\s*display:none/, 'Desktop group chat must keep the five-button sidebar visible');
assert.match(styles, /body\.group-chat-page:not\(:has\(\.group-wizard\)\) \.chat-layout \{ height:100%;/, 'Desktop group chat must use the shared three-column application shell');

const readState = html.slice(html.indexOf('function markGroupChatRead('), html.indexOf('function groupPreviewLastAssistantAt('));
assert.match(readState, /mark_my_group_chat_read/, 'Opening a group must persist its read watermark to Supabase');
assert.match(readState, /p_read_at:new Date\(Math\.min\(next,Date\.now\(\)\)\)\.toISOString\(\)/, 'Client read timestamps must be clamped before cloud sync');
const hydrate = html.slice(html.indexOf('async function groupHydrateListRows('), html.indexOf('async function groupLoadList('));
assert.match(hydrate, /get_my_group_chat_read_states/, 'Group list hydration must restore cloud read watermarks');
assert.match(hydrate, /localReadAt>cloudReadAt/, 'Existing local read watermarks must be migrated without losing older read history');
assert.match(hydrate, /p_read_at:new Date\(Math\.min\(localReadAt,Date\.now\(\)\)\)\.toISOString\(\)/, 'Legacy migration must preserve the exact local read watermark');
console.log('Chat unread badge, cloud group read state, and group reply refresh contracts passed.');
