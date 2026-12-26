import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = fs.readFileSync(new URL('../chat-render-lifecycle.js', import.meta.url), 'utf8');

function createRegistry() {
  const errors = [];
  const window = {
    console: {
      error: (...args) => errors.push(args),
    },
  };
  vm.runInNewContext(source, { window, Map, Object, Number, TypeError });
  return { registry: window.PoyozzChatRenderLifecycle, errors };
}

test('registers hooks once per phase and stable key', () => {
  const { registry } = createRegistry();
  const calls = [];
  const first = registry.register('afterSingleConversation', 'memory-album', () => calls.push('first'));
  const duplicate = registry.register('afterSingleConversation', 'memory-album', () => calls.push('duplicate'));

  assert.equal(first.registered, true);
  assert.equal(duplicate.registered, false);
  assert.equal(registry.run('afterSingleConversation', {}).called, 1);
  assert.deepEqual(calls, ['first']);
});

test('runs hooks by descending priority and stable registration order', () => {
  const { registry } = createRegistry();
  const calls = [];
  registry.register('afterMessages', 'first', () => calls.push('first'));
  registry.register('afterMessages', 'high', () => calls.push('high'), { priority: 10 });
  registry.register('afterMessages', 'same-priority', () => calls.push('same-priority'), { priority: 10 });
  registry.register('afterMessages', 'low', () => calls.push('low'), { priority: -1 });

  registry.run('afterMessages', {});
  assert.deepEqual(calls, ['high', 'same-priority', 'first', 'low']);
});

test('isolates a failing hook and continues later hooks', () => {
  const { registry, errors } = createRegistry();
  const calls = [];
  registry.register('afterGroupConversation', 'broken', () => { throw new Error('expected test failure'); }, { priority: 2 });
  registry.register('afterGroupConversation', 'healthy', () => calls.push('healthy'));

  const result = registry.run('afterGroupConversation', {});
  assert.equal(result.errors, 1);
  assert.equal(result.called, 1);
  assert.deepEqual(calls, ['healthy']);
  assert.equal(errors.length, 1);
});

test('unsubscribe is idempotent and removes only its own registration', () => {
  const { registry } = createRegistry();
  let calls = 0;
  const subscription = registry.register('afterMessages', 'encounter', () => { calls += 1; });

  assert.equal(subscription.unsubscribe(), true);
  assert.equal(subscription.unsubscribe(), false);
  assert.equal(registry.run('afterMessages', {}).called, 0);
  assert.equal(calls, 0);
});

test('overlay renderer can claim a render and otherwise falls back to the base renderer', () => {
  const { registry } = createRegistry();
  const calls = [];
  registry.register('renderSingleOverlay', 'memory-album', (context) => {
    if (context.kind !== 'album') return false;
    calls.push('album');
    return true;
  });

  const handled = registry.render('renderSingleOverlay', { kind: 'album' }, () => calls.push('fallback'));
  assert.equal(handled.handled, true);
  assert.equal(handled.handler, 'memory-album');
  assert.deepEqual(calls, ['album']);

  const fallback = registry.render('renderSingleOverlay', { kind: 'search' }, () => {
    calls.push('fallback');
    return 'base-rendered';
  });
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.value, 'base-rendered');
  assert.deepEqual(calls, ['album', 'fallback']);
});

test('a failing overlay extension does not block the base renderer', () => {
  const { registry } = createRegistry();
  registry.register('renderGroupOverlay', 'broken-extension', () => {
    throw new Error('overlay extension failed');
  });

  let fallbackCalls = 0;
  const result = registry.render('renderGroupOverlay', { kind: 'album' }, () => {
    fallbackCalls += 1;
    return 'base';
  });

  assert.equal(result.fallback, true);
  assert.equal(result.value, 'base');
  assert.equal(fallbackCalls, 1);
});

const appHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') + '\n' + fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8') + '\n' + fs.readFileSync(new URL('../chat-session-messages.js', import.meta.url), 'utf8');
const memoryAlbum = fs.readFileSync(new URL('../memory-album.js', import.meta.url), 'utf8');
const encounterScene = fs.readFileSync(new URL('../encounter-scene.js', import.meta.url), 'utf8');
const roleplayGuidelines = fs.readFileSync(new URL('../supabase/functions/_shared/roleplay-response-guidelines.ts', import.meta.url), 'utf8');

test('ambiguous chat turns can be self-unlocked while retaining backend reconciliation IDs', () => {
  assert.match(appHtml,/async function unlockAmbiguousChatTurn\(s\)/);
  const unlockStart=appHtml.indexOf('async function unlockAmbiguousChatTurn(s)');
  const unlockEnd=appHtml.indexOf('async function runPendingChatTurn(s)',unlockStart);
  const unlockSource=appHtml.slice(unlockStart,unlockEnd);
  assert.match(unlockSource,/s\.unresolvedTurns=\[\.\.\.previousUnresolved/);
  assert.match(unlockSource,/delete s\.pendingTurn/);
  assert.match(unlockSource,/await saveChatSessionSafely\(s\)/);
  assert.match(unlockSource,/if\(!saved\)[\s\S]*?s\.pendingTurn=previousPending/);
  assert.match(appHtml,/unresolvedTurns:Array\.isArray\(s\.unresolvedTurns\)/);
  assert.match(appHtml,/s\.unresolvedTurns=Array\.isArray\(savedData\.unresolvedTurns\)/);
  const dialogStart=appHtml.indexOf('function showAmbiguousChatTurnDialog()');
  const dialogEnd=appHtml.indexOf('async function unlockAmbiguousChatTurn(s)',dialogStart);
  const dialogSource=appHtml.slice(dialogStart,dialogEnd);
  assert.match(dialogSource,/data-action="chat-pending-unlock">知道了/);
  assert.doesNotMatch(dialogSource,/reconciliation-dialog-close|稍後處理|先繼續聊天/);
  assert.match(appHtml,/case 'chat-pending-unlock':[\s\S]*?await unlockAmbiguousChatTurn\(s\)/);
  assert.match(appHtml,/const chatPendingDialog = title === '回覆狀態確認中'/);
  assert.match(appHtml,/modal\.dataset\.chatPendingDialog = chatPendingDialog \? 'true' : 'false'/);
  assert.match(appHtml,/dataset\.chatPendingDialog === 'true'\) \{[\s\S]*?\$\('modal'\)\.close\(\)/);
  assert.match(appHtml,/dataset\.chatPendingDialog === 'true'\) \$\('modal'\)\.close\(\)/);
  assert.match(appHtml,/modal\.dataset\.chatPendingDialog==='true'\)\{modal\.close\(\);return;\}/);
  assert.match(appHtml,/function showAmbiguousChatTurnDialog\(\)/);
  assert.match(appHtml,/if \(result\?\.status !== 'settled' \|\| invokeError\)[\s\S]*?showAmbiguousChatTurnDialog\(\)/);
  assert.match(appHtml,/if \(!reply\?\.id \|\| !String\(reply\.content \|\| ''\)\.trim\(\)\) \{[\s\S]*?showAmbiguousChatTurnDialog\(\)/);
  assert.match(unlockSource,/不會自動再次生成或重複扣款/);
  assert.match(appHtml,/data-action="chat-refund-acknowledge">知道了/);
  assert.match(appHtml,/case 'chat-refund-acknowledge':[\s\S]*?\$\('modal'\)\?\.close\(\)/);
});

test('persisted single-chat turns resume before UI rendering and remain independent of renderer failures', () => {
  const hydrationStart = appHtml.indexOf('// Start recovery before any UI rendering.');
  const conversationRender = appHtml.indexOf('if(snapshotRequested)renderConversation();', hydrationStart);
  assert.ok(hydrationStart >= 0 && conversationRender > hydrationStart);
  assert.ok(appHtml.includes('if(!older && session.pendingTurn && hasPendingUserMessage && !session.activeTurnInFlight'));
  assert.ok(appHtml.includes('void runPendingChatTurn(session)'));
  assert.ok(appHtml.includes('if (!turn || s.activeTurnInFlight || !currentUser() || !window.mySupabase) return;'));
  assert.match(appHtml,/const activeChatTurnSessionIds = new Set\(\)/);
  assert.match(appHtml,/if \(!activeChatTurnSessionIds\.has\(sessionId\)\) session\.activeTurnInFlight=false/);
  assert.match(appHtml,/activeTurnInFlight:false,/);
  assert.match(appHtml,/activeChatTurnSessionIds\.add\(s\.id\)/);
  assert.match(appHtml,/activeChatTurnSessionIds\.delete\(s\.id\)/);
  const recoveryStart=appHtml.indexOf('async function recoverSettledPendingChatTurn(s, turn)');
  const recoveryEnd=appHtml.indexOf('async function runPendingChatTurn(s)',recoveryStart);
  assert.ok(recoveryStart>=0&&recoveryEnd>recoveryStart,'settled-turn recovery helper must be defined before invoking the provider');
  const recoverySource=appHtml.slice(recoveryStart,recoveryEnd);
  assert.match(recoverySource,/\.eq\('id',turn\.assistantMessageId\)\.eq\('session_id',s\.id\)\.maybeSingle\(\)/);
  assert.match(recoverySource,/data\.role!=='assistant'/);
  assert.match(recoverySource,/if\(s\.pendingTurn\?\.turnId===turn\.turnId\)delete s\.pendingTurn/);
  assert.match(recoverySource,/await saveChatSessionSafely\(s\)/);
  const turnStart = appHtml.indexOf('async function runPendingChatTurn(s)');
  const turnEnd = appHtml.indexOf('async function executePendingChatTurn(s)', turnStart);
  const turnSource = appHtml.slice(turnStart, turnEnd);
  assert.ok(turnSource.indexOf('try {') < turnSource.indexOf('try { renderMessages(); }'));
  assert.ok(turnSource.indexOf('try { renderMessages(); }') < turnSource.indexOf('const execution=executePendingChatTurn(s);'));
  assert.match(turnSource, /catch\(renderError\)[\s\S]*?仍繼續呼叫 AI/);
  assert.match(turnSource, /catch\(renderError\)[\s\S]*?AI 回合結束後聊天室重繪失敗/);
  assert.ok(appHtml.includes('Story AI 回合執行中斷，已保留待續回合'));
  assert.ok(appHtml.includes('turnId: turn.turnId'));
  assert.match(appHtml, /persist\(\);\s*\/\/ runPendingChatTurn owns its best-effort repaint[\s\S]*?await runPendingChatTurn\(s\);/);
});

test('AI dialogue requires an explicit speaker prefix and never inherits an avatar', () => {
  const parserStart = appHtml.indexOf('function parseRoleplaySegments(');
  const parserEnd = appHtml.indexOf('function renderCharacterSpeechSegments', parserStart);
  assert.ok(parserStart >= 0 && parserEnd > parserStart);
  const parserSource = appHtml.slice(parserStart, parserEnd) + String.fromCharCode(10) + 'this.parseRoleplaySegments = parseRoleplaySegments;';
  const context = { String };
  vm.runInNewContext(parserSource, context);
  const roles = [{ id: 'main', name: '江辰遠', image: 'main.webp' }];
  const segments = context.parseRoleplaySegments(['你哥：喲……','*他抬起眼*','江辰遠：我來處理。'].join(String.fromCharCode(10)), roles, { allowUnknownSpeakers: true });
  assert.equal(segments[0].kind, 'temporary');
  assert.equal(segments[0].speakerName, '你哥');
  assert.equal(segments[1].kind, 'narration');
  assert.equal(segments[2].kind, 'character');
  assert.equal(segments[2].speakerName, '江辰遠');
  const legacy = context.parseRoleplaySegments('這是舊版未標示人名的對白。', roles, { allowUnknownSpeakers: true });
  assert.equal(legacy[0].kind, 'plain');
  assert.equal(legacy[0].avatar, '');
});

test('single, group and Encounter use explicit names; Encounter labels only prefixed speech', () => {
  assert.match(roleplayGuidelines, /每一句角色實際說出口的對白都必須獨立起行/);
  assert.match(appHtml, /segments\.map\(segment=>roleplaySegmentHTML\(segment\)\)/);
  assert.match(encounterScene, /const speakerPrefix=match\?match\[1\]\.trim\(\)\+'：':''/);
  assert.match(encounterScene, /formattedBeat\.hasSpeech&&formattedBeat\.speakerName/);
  assert.doesNotMatch(encounterScene, /formattedBeat\.hasSpeech\?'<span class="encounter-speaker-label">'+e\(speakerName\)/);
});


test('single chat does not flash the character avatar while a saved memory-photo background is resolving', () => {
  const renderStart=appHtml.indexOf('function renderConversation()');
  const renderEnd=appHtml.indexOf('function formatMessage(',renderStart);
  assert.ok(renderStart>=0&&renderEnd>renderStart);
  const renderSource=appHtml.slice(renderStart,renderEnd);
  assert.ok(renderSource.includes("const selectedBackground=String(s.background||'avatar');"));
  assert.ok(renderSource.includes("selectedBackground==='none'||selectedBackground.startsWith('memory-photo:')"));
  assert.ok(renderSource.includes("PoyozzChatRenderLifecycle?.run('afterSingleConversation'"));
});

test('memory album background integrations use registered lifecycle hooks, not render wrappers', () => {
  assert.match(memoryAlbum, /register\('afterSingleConversation',\s*'memory-album\.single-background'/);
  assert.match(memoryAlbum, /register\('afterGroupConversation',\s*'memory-album\.group-background'/);
  assert.doesNotMatch(appHtml, /const oldRenderConversation\s*=\s*renderConversation/);
  assert.doesNotMatch(appHtml, /const oldRenderGroupConversation\s*=\s*renderGroupConversation/);
});

test('single and group album overlays are dispatched through the lifecycle registry', () => {
  assert.match(memoryAlbum, /register\('renderSingleOverlay',\s*'memory-album\.single-overlay'/);
  assert.match(memoryAlbum, /register\('renderGroupOverlay',\s*'memory-album\.group-overlay'/);
  assert.match(appHtml, /lifecycle\.render\('renderSingleOverlay'/);
  assert.match(appHtml, /lifecycle\.render\('renderGroupOverlay'/);
  assert.doesNotMatch(appHtml, /const oldSingle\s*=\s*renderChatOverlay/);
  assert.doesNotMatch(appHtml, /const oldGroup\s*=\s*renderGroupChatOverlay/);
});

test('base conversation renderers dispatch lifecycle hooks after their existing render work', () => {
  assert.match(appHtml, /if \(route\.chatOverlay\) renderChatOverlay\(route\.chatOverlay\);\s*window\.PoyozzChatRenderLifecycle\?\.run\('afterSingleConversation'/);
  assert.match(appHtml, /applyGroupChatBackground\(\);\s*window\.PoyozzChatRenderLifecycle\?\.run\('afterGroupConversation'/);
});


test('encounter scene setup is registered as a conversation lifecycle hook', () => {
  assert.match(encounterScene, /register\('afterSingleConversation',\s*'encounter\.single-scene'/);
  assert.match(encounterScene, /register\('afterMessages',\s*'encounter\.progressive-dialogue'/);
  assert.match(encounterScene, /applyEncounterDialogue\(panel,session\)/);
  assert.match(appHtml, /function render\(\)[\s\S]*?classList\.toggle\('encounter-mode-active',\s*encounterRouteActive\)/);
});

test('base message renderer dispatches the afterMessages lifecycle phase', () => {
  assert.match(appHtml, /window\.PoyozzChatRenderLifecycle\?\.run\('afterMessages',\s*\{\s*session:\s*s,\s*panel:/);
});

test('encounter mode no longer wraps or replaces base render functions', () => {
  assert.doesNotMatch(appHtml, /const installEncounterRenderWrapper/);
  assert.doesNotMatch(appHtml, /const baseRenderConversation\s*=\s*renderConversation/);
  assert.doesNotMatch(appHtml, /const baseRenderMessages\s*=\s*renderMessages/);
  assert.doesNotMatch(appHtml, /renderConversation\s*=\s*wrappedRenderConversation/);
  assert.doesNotMatch(appHtml, /renderMessages\s*=\s*wrappedRenderMessages/);
});


const cityMap = fs.readFileSync(new URL('../city-map.js', import.meta.url), 'utf8');
const cityMapClock = fs.readFileSync(new URL('../city-map-clock.js', import.meta.url), 'utf8');

test('city map exposes teardown and releases its timer, listeners and videos', () => {
  assert.match(cityMap, /destroy:\s*destroyActiveMap/);
  assert.match(cityMap, /stopCityMapClock\(\)/);
  assert.match(cityMapClock, /clearInterval\(clock\)/);
  assert.match(cityMapClock, /removeEventListener\('visibilitychange',\s*onVisibilityChange\)/);
  assert.match(cityMap, /removeEventListener\('resize',\s*resizeHandler\)/);
  assert.match(cityMap, /characterVideoObserver\?\.unobserve\(video\)/);
  assert.match(cityMap, /releaseCharacterVideo\(video\)/);
  assert.match(cityMap, /locationModal\?\.remove\(\)/);
  assert.match(cityMap, /stage\.remove\(\)/);
  assert.match(appHtml, /const previousCardVideos[\s\S]*?window\.PoyozzCityMap\?\.destroy\?\.\(\);/);
});

test('memory album photo metadata is weakly held by mounted rows', () => {
  assert.match(memoryAlbum, /const urlCache\s*=\s*new WeakMap\(\)/);
  assert.match(memoryAlbum, /cards\.forEach\(\(card,index\)=>urlCache\.set\(renderedRows\[/);
  assert.match(memoryAlbum, /urlCache\.get\(row\)/);
  assert.doesNotMatch(memoryAlbum, /urlCache\.(?:set|get|delete)\(photo\.id/);
});

test('memory album pagination state uses a bounded LRU', () => {
  assert.match(memoryAlbum, /MAX_ALBUM_PAGE_STATES\s*=\s*8/);
  assert.match(memoryAlbum, /function getAlbumPageState\(key\)/);
  assert.match(memoryAlbum, /function rememberAlbumPageState\(key,pager\)/);
  assert.match(memoryAlbum, /while\(albumPageStates\.size>MAX_ALBUM_PAGE_STATES\)/);
  assert.match(memoryAlbum, /let pager=getAlbumPageState\(key\)/);
  assert.match(memoryAlbum, /rememberAlbumPageState\(key,pager\)/);
});


const paginationSource = fs.readFileSync(new URL('../list-pagination.js', import.meta.url), 'utf8');
test('pagination scope changes invalidate in-flight requests and disconnect observers', () => {
  const observers = [];
  class FakeIntersectionObserver {
    constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  }
  const window = {};
  vm.runInNewContext(paginationSource, { window, Map, Set, Object, Number, String, IntersectionObserver: FakeIntersectionObserver });
  const pagination = window.PoyozzListPagination;
  const state = pagination.createState('authorCharacters');
  const requestId = state.beginRequest();
  const observer = pagination.observeEnd({}, () => {});
  assert.equal(state.loading, true);
  assert.equal(state.isRequestCurrent(requestId), true);
  assert.equal(pagination.beginScope('author:one:user-a'), true);
  assert.equal(state.isRequestCurrent(requestId), false);
  assert.equal(state.loading, false);
  assert.equal(observer.disconnected, true);
  const disposable = pagination.createState('memoryPhotos');
  const disposableRequest = disposable.beginRequest();
  disposable.dispose();
  assert.equal(disposable.isRequestCurrent(disposableRequest), false);
  assert.equal(pagination.beginScope('author:one:user-a'), false);
  assert.equal(pagination.beginScope('author:two:user-a'), true);
});

test('author profile pagination cache is bounded and stale requests cannot append rows', () => {
  const authorProfile = fs.readFileSync(new URL('../author-profile.js', import.meta.url), 'utf8');
  assert.match(authorProfile, /MAX_AUTHOR_PAGES\s*=\s*8/);
  assert.match(authorProfile, /page\.beginRequest\(\)/);
  assert.match(authorProfile, /if \(!page\.isRequestCurrent\(requestId\)\) return/);
  assert.match(authorProfile, /authorPages\.get\(oldestId\)\?\.dispose\(\)/);
  assert.match(appHtml, /PoyozzListPagination\?\.beginScope\?\.\(route\.page\+':'/);
});

test('followed authors and memory albums guard every awaited page against route-scope invalidation', () => {
  const followedAuthors = fs.readFileSync(new URL('../followed-authors.js', import.meta.url), 'utf8');
  assert.match(followedAuthors, /current\.beginRequest\(\)/);
  assert.match(followedAuthors, /current\.isRequestCurrent\(requestId\)/);
  assert.match(memoryAlbum, /pager\.beginRequest\(\)/);
  assert.match(memoryAlbum, /pager\.isRequestCurrent\(requestId\)/);
  assert.match(memoryAlbum, /albumPageStates\.get\(oldest\)\?\.dispose\(\)/);
});
