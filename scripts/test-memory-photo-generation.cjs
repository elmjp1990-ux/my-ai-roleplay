const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../memory-photo-generation.js');

function makeCard() {
  const values = {
    '[data-memory-photo-progress-bar]': { style: {} },
    '[data-memory-photo-progress]': { textContent: '' },
    '[data-memory-photo-stage]': { textContent: '' },
    '.memory-photo-generating-frame': { innerHTML: '' },
    '.memory-photo-generating-details': { innerHTML: '' },
  };
  return {
    values,
    dataset: {},
    classes: [],
    removed: false,
    classList: { add(value) { this.owner.classes.push(value); }, owner: null },
    querySelector(selector) { return values[selector] || null; },
    remove() { this.removed = true; },
  };
}

function setup(statusData, invokeOverride = null) {
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
  const card = makeCard();
  card.classList.owner = card;
  const mount = { isConnected: true, querySelector: () => card };
  const calls = { invoke: 0, balance: 0, albums: 0, messages: [], warnings: [] };
  const generation = create({
    currentUser: () => ({ uid: 'user-1' }),
    getClient: () => ({ functions: { invoke: invokeOverride || (async () => { calls.invoke++; return { data: statusData, error: null }; }) } }),
    pendingKey: () => 'pending-key',
    escapeHtml: value => String(value),
    refreshWalletBalance: async () => { calls.balance++; },
    loadAlbum: async () => { calls.albums++; },
    toast: value => calls.messages.push(value),
    now: () => 1000,
    delay: async () => {},
    warn: (...args) => calls.warnings.push(args),
  });
  global.localStorage = storage;
  return { generation, card, mount, calls, values };
}

test('renders the pending card with the request id escaped by the caller', () => {
  const { generation } = setup({ status: 'queued' });
  const html = generation.pendingCardMarkup('request-1');
  assert.match(html, /data-memory-photo-pending="request-1"/);
  assert.match(html, /data-memory-photo-progress-bar/);
  assert.match(html, /正在排隊，請稍候/);
});

test('successful generation clears pending state, refreshes wallet and reloads album', async () => {
  const { generation, card, mount, calls, values } = setup({ status: 'succeeded', photo: { id: 'photo-1' } });
  values.set('pending-key', 'request-1');
  await generation.watch('single', 'chat-1', 'request-1', mount);
  assert.equal(card.removed, true);
  assert.equal(calls.balance, 1);
  assert.equal(calls.albums, 1);
  assert.deepEqual(calls.messages, ['回憶相片已生成，請在相簿中查看。']);
  assert.equal(values.has('pending-key'), false);
  assert.equal(values.has('pending-key:started-at'), false);
});

test('failed generation preserves the failure reason and refreshes wallet once', async () => {
  const { generation, card, mount, calls } = setup({ status: 'failed', error_code: 'provider_timeout', charge_status: 'refunded', payment_method: 'diamonds' });
  await generation.watch('group', 'group-1', 'request-2', mount);
  assert.ok(card.classes.includes('is-failed'));
  assert.match(card.values['.memory-photo-generating-details'].innerHTML, /網路連線異常|圖片生成伺服器暫時發生問題|圖片生成未完成/);
  assert.match(card.values['.memory-photo-generating-details'].innerHTML, /20 顆鑽石已退還/);
  assert.match(card.values['.memory-photo-generating-details'].innerHTML, /memory-photo-failed-delete/);
  assert.equal(card.dataset.chatType, 'group');
  assert.equal(card.dataset.chatId, 'group-1');
  assert.equal(card.values['[data-memory-photo-progress]'].textContent, '失敗');
  assert.equal(calls.balance, 1);
  assert.equal(calls.albums, 0);
});

test('does not start duplicate polls for the same request', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { generation, mount, calls } = setup(null, async () => {
    calls.invoke++;
    await gate;
    return { data: { status: 'failed' }, error: null };
  });
  const pending = generation.watch('single', 'chat-1', 'request-3', mount);
  await Promise.resolve();
  const duplicate = generation.watch('single', 'chat-1', 'request-3', mount);
  await duplicate;
  assert.equal(calls.invoke, 1);
  release();
  await pending;
  assert.equal(calls.invoke, 1);
});

test('treats an early status 404 as pending and keeps polling until the real result arrives', async () => {
  let attempt = 0;
  const { generation, card, mount, calls, values } = setup(null, async () => {
    calls.invoke++;
    attempt++;
    if (attempt === 1) return { data: null, error: { context: { status: 404 } } };
    return { data: { status: 'failed', error_code: 'provider_rejected', charge_status: 'refunded', payment_method: 'voucher' }, error: null };
  });
  values.set('pending-key', 'request-early-404');
  await generation.watch('single', 'chat-1', 'request-early-404', mount);
  assert.equal(attempt, 2);
  assert.ok(card.classes.includes('is-failed'));
  assert.match(card.values['.memory-photo-generating-details'].innerHTML, /圖片生成未完成/);
  assert.match(card.values['.memory-photo-generating-details'].innerHTML, /1 張圖片生成券已退還/);
  assert.equal(values.get('pending-key'), 'request-early-404');
  assert.equal(card.removed, false);
});
