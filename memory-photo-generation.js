/* Background polling for generated memory photos. Album rendering stays in memory-album.js. */
(function installPoyozzMemoryPhotoGeneration(global) {
  'use strict';

  function create(dependencies = {}) {
    const {
      currentUser = () => null,
      getClient = () => null,
      pendingKey = () => '',
      escapeHtml = value => String(value ?? ''),
      refreshWalletBalance = async () => {},
      loadAlbum = async () => {},
      toast = () => {},
      now = () => Date.now(),
      delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
      warn = (...args) => console.warn(...args),
    } = dependencies;
    const activePolls = new Map();

    function pendingCardMarkup(requestId) {
      return '<article class="memory-photo-generating-card" data-memory-photo-pending="' + escapeHtml(requestId) + '"><div class="memory-photo-generating-frame" aria-label="圖片生成中"><div class="memory-photo-generating-orbit">✦</div><div class="memory-photo-generating-spark">✧</div><strong>AI 正在繪製</strong><div class="memory-photo-generating-meter"><span data-memory-photo-progress-bar style="width:0%"></span></div><span class="memory-photo-generating-percent" data-memory-photo-progress>0%</span></div><div class="memory-photo-generating-details"><strong>正在生成回憶相片</strong><span class="small muted" data-memory-photo-stage>正在排隊，請稍候…</span><span class="small muted">完成後會自動出現在這裡</span></div></article>';
    }

    async function watch(type, chatId, requestId, mount) {
      const uid = currentUser()?.uid;
      const key = pendingKey(type, chatId, uid);
      if (!uid || !mount || activePolls.has(requestId)) return;
      const storage = global?.localStorage;
      const startedKey = key + ':started-at';
      let startedAt = 0;
      try { startedAt = Number(storage?.getItem(startedKey)) || 0; } catch (_) {}
      if (!startedAt) {
        startedAt = now();
        try { storage?.setItem(startedKey, String(startedAt)); } catch (_) {}
      }

      const pollTask = (async () => {
        const client = getClient();
        if (!client) return;
        for (let poll = 0; poll < 225; poll++) {
          if (!mount.isConnected || currentUser()?.uid !== uid) break;
          const card = mount.querySelector('[data-memory-photo-pending="' + requestId + '"]');
          if (!card) break;
          let statusData = null;
          try {
            const { data, error: statusError } = await client.functions.invoke('memory-album-r2', {
              body: { action: 'status', request_id: requestId },
            });
            if (statusError) {
              if ([401, 403].includes(Number(statusError.context?.status))) throw statusError;
              if (Number(statusError.context?.status) === 404) {
                try { storage?.removeItem(key); storage?.removeItem(startedKey); } catch (_) {}
                card.classList.add('is-failed');
                card.querySelector('[data-memory-photo-stage]').textContent = '找不到這筆生成工作，請重新拍照。';
                return;
              }
              throw statusError;
            }
            statusData = data;
          } catch (error) {
            if ([401, 403].includes(Number(error?.context?.status))) {
              const stage = card.querySelector('[data-memory-photo-stage]');
              if (stage) stage.textContent = '登入狀態需要重新確認；工作仍保留，請重新登入後再開啟相簿。';
              break;
            }
            warn('回憶相片背景狀態查詢稍後重試', error?.message);
          }
          if (!mount.isConnected || currentUser()?.uid !== uid) break;
          if (statusData?.status === 'succeeded' && statusData?.photo?.id) {
            const bar = card.querySelector('[data-memory-photo-progress-bar]');
            const label = card.querySelector('[data-memory-photo-progress]');
            const stage = card.querySelector('[data-memory-photo-stage]');
            if (bar) bar.style.width = '100%';
            if (label) label.textContent = '100%';
            if (stage) stage.textContent = '生成完成，正在加入相簿…';
            await delay(800);
            try { storage?.removeItem(key); storage?.removeItem(startedKey); } catch (_) {}
            card.remove();
            try { await refreshWalletBalance(); } catch (_) {}
            await loadAlbum(type, chatId);
            toast('回憶相片已生成，請在相簿中查看。');
            return;
          }
          if (statusData?.status === 'failed') {
            try { storage?.removeItem(key); storage?.removeItem(startedKey); } catch (_) {}
            const reason = statusData.error_code || '生成失敗';
            card.classList.add('is-failed');
            card.querySelector('.memory-photo-generating-frame').innerHTML = '<strong>生成未完成</strong><span>✕</span>';
            card.querySelector('[data-memory-photo-stage]').textContent = '生成失敗：' + reason + '；鑽石將依系統流程退還。';
            card.querySelector('[data-memory-photo-progress]').textContent = '失敗';
            card.querySelector('[data-memory-photo-progress-bar]').style.width = '100%';
            try { await refreshWalletBalance(); } catch (_) {}
            return;
          }
          const elapsed = Math.max(0, now() - startedAt);
          const progress = Math.min(95, Math.floor(95 * (1 - Math.exp(-elapsed / 180000))));
          const bar = card.querySelector('[data-memory-photo-progress-bar]');
          const label = card.querySelector('[data-memory-photo-progress]');
          const stage = card.querySelector('[data-memory-photo-stage]');
          if (bar) bar.style.width = progress + '%';
          if (label) label.textContent = progress + '%';
          if (stage) stage.textContent = statusData?.model_index === 1
            ? '正在切換備援圖片模型…'
            : statusData?.status === 'queued' ? '已排入生成佇列，正在等待處理…' : '正在生成圖片，請稍候…';
          await delay(4000);
        }
      })();
      activePolls.set(requestId, pollTask);
      try { await pollTask; } finally { activePolls.delete(requestId); }
    }

    return Object.freeze({ pendingCardMarkup, watch });
  }

  const api = Object.freeze({ create });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.PoyozzMemoryPhotoGeneration = api;
})(typeof window !== 'undefined' ? window : globalThis);
