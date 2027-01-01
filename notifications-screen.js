/* POYOZZ notifications screen presentation.
 * Notification persistence and read actions remain owned by the main application.
 */
(function installPoyozzNotifications(global) {
  'use strict';

  let pager = { filterKey: null, tab: 'activity', limit: 10, observer: null };

  function destroy() {
    pager.observer?.disconnect();
    pager.observer = null;
  }

  function render(dependencies) {
    const { route, state, $, e, timeText, PoyozzListPagination } = dependencies;
    const unread = route.unread;
    const tab = route.noticeTab === 'system' ? 'system' : 'activity';
    const filterKey = (unread ? 'unread:' : 'all:') + tab;
    if (pager.filterKey !== filterKey) {
      destroy();
      pager = {
        filterKey,
        tab,
        limit: PoyozzListPagination?.pageSize('notifications') || 10,
        observer: null
      };
    }
    const allItems = state.notifications.filter(item => !unread || !item.read);
    const filtered = allItems.filter(item => tab === 'activity' ? item.itemType === 'activity' : item.itemType !== 'activity');
    const list = filtered.slice(0, pager.limit);
    const activityCount = state.notifications.filter(item => item.itemType === 'activity' && !item.read).length;
    const systemCount = state.notifications.filter(item => item.itemType !== 'activity' && !item.read).length;
    const renderItems = items => items.map(item => `<article class="notice">
        <div class="row between"><h3 style="margin:0">${item.read ? '' : '<span class="notice-new-badge">NEW</span> '}${e(item.title)}</h3>
          ${!item.read ? `<button data-action="read-notice" data-id="${e(item.id)}">標記已讀</button>` : '<span class="small muted">已讀</span>'}</div>
        <p class="muted" style="margin:12px 0">${e(item.body)}</p>
        ${item.cta_url && (item.cta_url.startsWith("/") || item.cta_url.startsWith("https://")) ? '<a class="secondary" href="'+e(item.cta_url)+'" rel="noopener noreferrer">'+e(item.cta_text || '查看內容')+' →</a>' : ''}
        <span class="small muted">${e(timeText(item.at))}</span>
      </article>`).join('');
    $('view').innerHTML = `<div class="stack">
      <div class="row between"><h1 style="margin:0">系統通知</h1>
        <button data-action="read-all">全部已讀</button></div>
      <div class="tabs notice-category-tabs">
        <button class="tab ${tab === 'activity' ? 'active' : ''}" data-action="notice-tab" data-value="activity">最新活動${activityCount ? ` (${activityCount})` : ''}</button>
        <button class="tab ${tab === 'system' ? 'active' : ''}" data-action="notice-tab" data-value="system">系統公告${systemCount ? ` (${systemCount})` : ''}</button>
      </div>
      <section class="notice-group">${renderItems(list) || (tab === 'activity' ? '<div class="empty">目前沒有新活動。</div>' : '<div class="empty">目前沒有新公告。</div>')}</section>
      ${filtered.length > pager.limit ? '<div id="notificationsSentinel" class="small muted" style="text-align:center;padding:16px">向下滑動載入更多通知…</div>' : ''}
    </div>`;
    destroy();
    const sentinel = $('notificationsSentinel');
    if (sentinel) pager.observer = PoyozzListPagination?.observeEnd(sentinel, () => {
      if (route.page !== 'notifications') return;
      pager.limit += PoyozzListPagination?.pageSize('notifications') || 10;
      render(dependencies);
    });
  }

  global.PoyozzNotifications = Object.freeze({ render, destroy });
})(window);
