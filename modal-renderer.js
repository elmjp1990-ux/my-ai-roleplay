/* POYOZZ modal content renderer. State and actions stay owned by the main app. */
(function installPoyozzModalRenderer(global) {
  'use strict';

function render(o, dependencies) {
    const { currentSession, currentUser, showDialog, loadEncounterScheduleTestTools, openInsufficientFundsDialog, availableExploreTags, validCharacterTag, exploreTags, refreshExploreTagPicker, availableCharacterTags, route, draftTags, refreshCustomTagPicker, setProfileImage, safeImage, NAME_HELP, state, e, formatAccountDeletionDeadline, formatAccountDeletionPeriod, walletLedgerLoadError, timeText, $, visit, groupPrototype, toast, personaPickerSelection, groupPersonaPickerSelection, key, loadGroupDiaryMemories, isLatestEditableChatMessage, formatMessage, renderArchives, renderArchive } = dependencies;
  const s = currentSession();
  const u = currentUser();
  switch(o.name) {
    case 'environment':
      showDialog('測試環境，非正式網頁',`
        <p>此網站目前使用測試環境資料，請勿輸入真正機密或真實付款資訊。</p>
        <p class="muted">鑽石與銀幣為測試資料，不代表正式付費資產。</p>
        <section class="panel stack" id="encounterScheduleTestTools" style="margin:10px 0;padding:12px" hidden>
          <strong>相遇模式｜AI 行程與場景整理</strong>
          <p class="small muted">整理目前所有符合資格的公開角色行程，並建立／更新共同行程場景。</p>
          <p class="small muted" id="encounterScheduleTestStatus">正在確認是否為允許的測試環境…</p>
          <div class="stack" style="margin:10px 0;padding:12px;border:1px solid var(--border);border-radius:12px">
            <strong>第一步｜角色資料整理</strong>
            <p class="small muted" style="margin:0">上方顯示最近一次已保存的角色資料供檢查；下一位待生成角色另行標示。檢視既有資料不會呼叫 AI，也不會改動任何內容。</p>
            <p class="small muted" id="characterProfileTestStatus" style="margin:0">正在確認角色資料狀態…</p>
            <div id="characterProfilePreview" class="stack"></div>
            <button type="button" data-action="organize-character-profile" disabled>AI 整理下一位角色資料</button>
          </div>
          <div class="stack" style="margin:10px 0;padding:12px;border:1px solid var(--border);border-radius:12px">
            <strong>第二步｜行程與場景生成</strong>
            <p class="small muted" style="margin:0">以下先顯示最近一次已保存角色的行程供檢查。生成按鈕只會處理佇列中下一位角色，且需先完成該角色的第一步；不會重生上方已完成角色。</p>
            <div id="encounterScheduleExistingPreview" class="stack"></div>
            <button type="button" data-action="organize-encounter-schedules" disabled>AI 生成下一位角色行程與場景</button>
          </div>
          <div class="stack" style="margin:10px 0">
            <strong>待核對工作</strong>
            <div id="encounterScheduleReconciliationItems" class="stack"></div>
          </div>
          <div class="stack" style="margin:10px 0">
            <strong>未知世界觀｜待人工審核</strong>
            <div id="encounterScheduleManualReviewItems" class="stack"></div>
          </div>
          <div class="row wrap">
            <button type="button" data-action="load-encounter-schedule-repairs">查看失敗 AI 原始回覆</button>
          </div>
          <div id="encounterScheduleRepairOutputs" class="stack" style="margin-top:12px"></div>
          <p class="small muted">第一步角色資料整理與第二步行程生成會分別產生 AI 服務呼叫成本，但不扣玩家銀幣或鑽石；不會觸發相遇對話。每次各處理一位，失敗紀錄不會自動重試。正式環境不提供此工具。</p>
        </section>`);
      void loadEncounterScheduleTestTools();
      break;
    case 'wallet-insufficient':
      openInsufficientFundsDialog('single');
      break;
    case 'login':
      showDialog('登入 POYOZZ',`
        <button onclick="loginWithGoogle()" class="primary" style="width:100%">Google登入</button>
        <p class="small muted" style="margin:14px 0 0;text-align:center;line-height:1.8">
          本服務僅供年滿 18 歲之使用者使用。註冊或登入 POYOZZ，即代表您確認已年滿 18 歲，並同意
          <a href="./policy-center.html#terms" target="_blank" rel="noopener">《使用者服務條款》</a>及
          <a href="./policy-center.html#privacy" target="_blank" rel="noopener">《隱私權政策》</a>。
        </p>`);
      break;
      break;
    case 'tags':
      if (o.mode === 'explore') {
        const tagOptions = availableExploreTags()
          .filter(validCharacterTag)
          .sort((a,b) => a.localeCompare(b, 'zh-Hant'));
        showDialog('標籤篩選',`
          <form data-form="tags" class="tag-picker explore-tag-picker">
            <label class="field tag-picker-search-field">
              <input name="exploreTagSearch" type="search" maxlength="10" placeholder="搜尋現有標籤" autocomplete="off" aria-label="搜尋現有標籤">
            </label>
            <div id="exploreTagResults" class="tag-picker-chips" aria-live="polite"></div>
            <div id="exploreTagList" class="tag-picker-options" aria-hidden="true">
              ${tagOptions.map(t => `<input type="checkbox" name="tag" value="${e(t)}" ${exploreTags.includes(t) ? 'checked' : ''}>`).join('')}
            </div>
            <div class="tag-picker-selected-heading"><span>已選擇標籤</span><strong id="exploreTagCount">[${exploreTags.length}]</strong></div>
            <div id="exploreTagSelected" class="tag-picker-chips tag-picker-selected"></div>
            <p id="exploreTagEmpty" class="small muted" hidden>目前沒有符合的公開標籤。</p>
            <button class="primary tag-picker-apply" style="margin-top:18px;width:100%">套用</button>
          </form>`);
        refreshExploreTagPicker();
      } else {
        const tagOptions = [...new Set([...availableCharacterTags(route.id||null), ...draftTags])]
          .filter(validCharacterTag)
          .sort((a,b) => a.localeCompare(b, 'zh-Hant'));
        showDialog('角色標籤',`
          <form data-form="tags" class="tag-picker">
            <label class="field tag-picker-search-field">
              <div class="tag-picker-input-row">
                <input name="tagSearch" type="search" maxlength="10" placeholder="輸入標籤關鍵字" autocomplete="off" aria-label="搜尋或新增角色標籤">
                <button type="button" class="tag-picker-add" data-action="add-custom-tag" hidden>新增</button>
              </div>
              <small>最多10字</small>
            </label>
            <div id="customTagResults" class="tag-picker-chips" aria-live="polite"></div>
            <div id="customTagList" class="tag-picker-options" aria-hidden="true">
              ${tagOptions.map(t => `<input type="checkbox" name="tag" value="${e(t)}" ${draftTags.includes(t) ? 'checked' : ''}>`).join('')}
            </div>
            <div class="tag-picker-selected-heading"><span>已選擇標籤</span><strong id="customTagCount">[${draftTags.length}/5]</strong></div>
            <div id="customTagSelected" class="tag-picker-chips tag-picker-selected"></div>
            <button class="primary tag-picker-apply" style="margin-top:18px;width:100%">套用</button>
          </form>`);
        refreshCustomTagPicker();
      }
      break;
    case 'delete-character':
      showDialog('刪除角色',`
        <form data-form="delete-character">
          <label class="field"><span>請輸入「Delete」確認</span>
            <input name="confirm" required autocomplete="off"></label>
          <button class="danger">確認刪除角色（下架）</button>
        </form>`);
      break;
    case 'edit-profile':
      setProfileImage(u.avatar || '');
      showDialog('編輯個人資料',`<form data-form="profile"><div class="field"><span>主頭像</span><div class="row" style="align-items:center;gap:12px"><img id="profileImagePreview" src="${e(safeImage(u.avatar))}" alt="目前頭像" class="avatar" style="width:72px;height:72px;${safeImage(u.avatar) ? '' : 'display:none'}"><span class="small muted">預設使用 Google 頭像，可在此更換。</span></div><input id="profileImage" type="file" accept="image/png,image/jpeg,image/webp"><small class="muted">原始檔上限 2 MB；自動裁切縮放至 256×256，維持目前 120 KB 壓縮目標後再儲存。</small></div><label class="field"><span>暱稱</span><input name="nickname" required maxlength="25" value="${e(u.nickname)}"><small>${NAME_HELP}</small></label><label class="field"><span>帳號簡介</span><textarea name="bio" maxlength="500">${e(u.bio || '')}</textarea><small>最多 500 字。</small></label><button class="primary">儲存修改</button></form>`);
      break;
    case 'theme-setting':
      showDialog('版面顏色',`<form data-form="theme-setting" class="stack"><label class="row" style="justify-content:flex-start;gap:10px;padding:12px;border:1px solid var(--border);border-radius:12px;cursor:pointer"><input name="theme" type="radio" value="night" style="width:18px;height:18px;flex:0 0 18px" ${state.theme !== 'day' ? 'checked' : ''}><span><strong>黑夜</strong><small class="muted" style="display:block">深色背景，適合夜間使用</small></span></label><label class="row" style="justify-content:flex-start;gap:10px;padding:12px;border:1px solid var(--border);border-radius:12px;cursor:pointer"><input name="theme" type="radio" value="day" style="width:18px;height:18px;flex:0 0 18px" ${state.theme === 'day' ? 'checked' : ''}><span><strong>白天</strong><small class="muted" style="display:block">明亮背景，適合日間使用</small></span></label><p class="small muted">選擇後會套用至整個網站。</p><button class="primary">儲存版面</button></form>`);
      break;
    case 'birthdate':
      showDialog('出生日期',`<form data-form="birthdate"><label class="field"><span>出生日期（年月日）</span><input name="birthdate" type="date" max="${new Date().toISOString().slice(0,10)}" value="${e(u.birthdate || '')}" ${u.birthdate ? 'disabled' : ''}></label><p class="small muted">儲存後不可以修改生日，請確認好再儲存。若填寫錯誤，請聯絡客服協助處理。</p><button class="primary" ${u.birthdate ? 'disabled' : ''}>儲存日期</button></form>`);
      break;
    case 'personas': {
      const personas = Array.isArray(u.personas) ? u.personas : [];
      const editing = personas.find(p => p.id === o.editId);
      showDialog('人設管理',`<form data-form="personas" class="stack"><input type="hidden" name="personaId" value="${e(editing?.id || '')}"><label class="field"><span>人設名稱</span><input name="personaName" maxlength="25" required value="${e(editing?.name || '')}"><small>最多 25 字。</small></label><label class="field"><span>人設內容</span><textarea name="personaText" maxlength="1000" required>${e(editing?.text || '')}</textarea><small>最多 1000 字。</small></label><div class="row wrap"><button class="primary" ${!editing && personas.length >= 30 ? 'disabled' : ''}>${editing ? '儲存修改' : `新增人設（${personas.length}/30）`}</button>${editing ? '<button type="submit" name="saveDefault" value="1">設為預設</button>' : ''}</div></form><div class="ledger-scroll" style="height:min(300px,36dvh)">${personas.slice().sort((a,b)=>Number(!!b.isDefault)-Number(!!a.isDefault)).map(p => `
<article class="log-row" role="button" tabindex="0" data-action="persona-edit" data-id="${e(p.id)}" aria-label="選取人設：${e(p.name)}" style="cursor:pointer;border:1px solid ${editing?.id===p.id ? 'var(--primary)' : 'var(--border)'};border-radius:12px;padding:12px;margin-bottom:10px;background:${editing?.id===p.id ? 'var(--soft)' : 'var(--panel)'};transition:border-color .15s,background .15s">
${p.isDefault ? '<div class="small" style="color:var(--primary);font-weight:700;margin-bottom:6px">預設人設</div>' : ''}
<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0"><strong style="min-width:0;overflow-wrap:anywhere">${e(p.name)}</strong><button type="button" data-action="persona-delete" data-id="${e(p.id)}" aria-label="刪除人設：${e(p.name)}" title="刪除人設" style="flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:5px;border:0;background:transparent;color:#fff;border-radius:6px;cursor:pointer"><svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 10v6M14 10v6"/></svg></button></div>
<div class="small muted" style="white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;max-height:7.5em;overflow-y:auto;margin-top:8px;padding:7px 8px;border:1px solid var(--border);border-radius:8px;background:var(--input)">${e(p.text)}</div>
</article>`).join('') || '<div class="empty">尚未儲存人設。</div>'}</div>`);
      break;
    }
    case 'delete-account':
      showDialog('申請刪除帳號',`
        <form data-form="delete-account">
          <p>您確定要刪除帳號嗎？提交申請後，在接下來的待刪除期間內，您的帳號將會暫時無法使用。如果您改變主意，只需在截止日期前重新登入，即可隨時恢復帳號。</p>
          <label class="field"><span>請輸入「DELETE」確認</span>
            <input name="confirm" required autocomplete="off"></label>
          <button class="danger">申請刪除</button>
        </form>`);
      break;
    case 'account-deletion-pending': {
      const scheduled = formatAccountDeletionDeadline(o.scheduledFor || state.account?.deletionScheduledFor);
      const duration = formatAccountDeletionPeriod(
        o.requestedAt || state.account?.deletionRequestedAt,
        o.scheduledFor || state.account?.deletionScheduledFor
      );
      showDialog('帳號正在等待刪除',`
        <p>您已提出帳號刪除申請。在接下來的 ${e(duration)}內，您的帳號將暫停使用功能。若您改變主意，只需在 ${e(scheduled)} 前使用原本的 Google 帳號重新登入，即可取消申請並恢復帳號。</p>
        <p class="muted">待刪除期間內，帳號資料、角色、聊天紀錄、交易紀錄及錢包餘額不會因提出申請而立即刪除或變更。</p>
        <form data-form="cancel-account-deletion">
          <button class="primary">取消刪除，恢復帳號</button>
        </form>
        <p class="muted small" style="margin-top:8px">關閉此視窗不會取消刪除申請；你仍可在後端設定的期限內重新開啟此視窗並取消申請。</p>`);
      break;
    }
    case 'shop':
      showDialog('購買鑽石',`
        <div class="tabs">
          <button class="tab ${o.tab !== 'diamond' ? 'active' : ''}" data-action="shop-tab" data-value="monthly">包月計畫</button>
          <button class="tab ${o.tab === 'diamond' ? 'active' : ''}" data-action="shop-tab" data-value="diamond">鑽石商城</button>
        </div>
        <div class="empty" style="margin-top:18px">
          ${o.tab === 'diamond' ? '鑽石商城' : '包月計畫'}內容預留<br>方案與付款功能尚未開放。
        </div>`);
      break;
    case 'ledger': {
      const currency = o.currency || 'diamond';
      const kind = o.kind || 'all';
      const walletLogs = state.ledger.filter(l => l.currency === currency && (kind === 'all' || (kind === 'gain' && Number(l.change) > 0) || (kind === 'spend' && Number(l.change) < 0)));
      const purchaseLogs = currency === 'diamond' && kind !== 'spend' ? (state.purchases || []).map(p => ({...p, reason: '購買紀錄 · ' + (p.title || '方案'), at: p.at || Date.now(), isPurchase: true, change: null, balance: p.status || '紀錄'})) : [];
      const logs = [...walletLogs, ...purchaseLogs];
      const listMarkup = walletLedgerLoadError === currency ? `<div class="empty">雲端交易紀錄暫時無法讀取，請重新載入。</div><button style="width:100%;margin-top:12px" data-action="ledger-retry" data-value="${e(currency)}">重新載入</button>` : (logs.slice().reverse().map(l => `<article class="log-row"><div class="row between" style="gap:10px"><strong>${e(l.reason)}</strong>${l.isPurchase ? `<strong>${e(l.status || '已記錄')}</strong>` : `<strong>${Number(l.change) >= 0 ? '+' : ''}${e(l.change)}</strong>`}</div><p class="small muted" style="margin:6px 0">${e(timeText(l.at))}${l.isPurchase ? '' : ' · 餘額 ' + e(l.balance)}</p></article>`).join('') || '<div class="empty">目前沒有紀錄。</div>');
      showDialog('交易紀錄',`<div class="tabs"><button class="tab ${currency === 'diamond' ? 'active' : ''}" data-action="ledger-tab" data-value="diamond">鑽石</button><button class="tab ${currency === 'silver' ? 'active' : ''}" data-action="ledger-tab" data-value="silver">銀幣</button></div><div class="tabs" style="margin-top:10px"><button class="tab ${kind === 'all' ? 'active' : ''}" data-action="ledger-filter" data-value="all">全部</button><button class="tab ${kind === 'gain' ? 'active' : ''}" data-action="ledger-filter" data-value="gain">獲得</button><button class="tab ${kind === 'spend' ? 'active' : ''}" data-action="ledger-filter" data-value="spend">花費</button></div><div class="ledger-scroll">${listMarkup}</div>`);
      $('modal').style.height='min(590px,82dvh)'; $('modal').style.overflowY='hidden';
      break;
    }
    case 'purchases':
      showDialog('購買紀錄',`
        ${state.purchases.map(p => `<article class="log-row"><strong>${e(p.title)}</strong>
          <p class="small muted">${e(timeText(p.at))} · ${e(p.status)}</p></article>`).join('') ||
        '<div class="empty">尚無購買紀錄。</div>'}`);
      break;
    case 'list-menu':
      showDialog('聊天列表',`
        <button style="width:100%" data-action="group">＋ 創建群組</button>
        <button style="width:100%;margin-top:12px" data-action="nav" data-page="chat">查看全部對話</button>`);
      break;
    case 'group':
      visit('group');
      break;
    case 'session-menu': {
      const selected=state.sessions[o.id]||s;
      if(!selected)return;
      showDialog('刪除',`<p>此操作無法復原，確認要刪除聊天室嗎？如果有回憶相簿也會一併刪除哦。</p><div class="row end" style="gap:8px;margin-top:16px"><button type="button" data-action="back">取消</button><button type="button" class="danger" data-action="remove-session" data-id="${e(selected.id)}">確認刪除</button></div>`);
      break;
    }
    case 'chat-settings': {
      const selected = state.sessions[o.id] || s;
      if (!selected) return;
      showDialog('管理對話',`
        <div class="stack">
          <button class="primary" style="width:100%" data-action="new-conversation" data-id="${e(selected.id)}">開始新對話</button>
          <button style="width:100%" data-action="archives" data-id="${e(selected.id)}">選擇舊的回憶／歷史對話</button>
          <label class="field"><span>聊天背景</span>
            <select id="backgroundSetting" data-session-id="${e(selected.id)}">
              <option value="avatar" ${selected.background === 'avatar' || !String(selected.background||'').startsWith('memory-photo:') && selected.background !== 'none' ? 'selected' : ''}>角色頭像</option>
              <option value="none" ${selected.background === 'none' ? 'selected' : ''}>無背景</option>
              ${String(selected.background||'').startsWith('memory-photo:') ? '<option value="'+e(selected.background)+'" selected>目前的回憶相片背景</option>' : ''}
            </select>
          </label>
          <button class="danger" style="width:100%" data-action="remove-session-confirm" data-id="${e(selected.id)}">刪除這段對話與回憶</button>
        </div>`);
      void (async()=>{
        const select=$('backgroundSetting'),client=window.mySupabase,uid=currentUser()?.uid;
        if(!select||!client||!uid||!selected.cloudOwned||selected.cloudOwnerUid!==uid)return;
        const {data,error}=await client.from('chat_memory_photos').select('id,caption').eq('owner_id',uid).eq('chat_type','single').eq('session_id',selected.id).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(window.PoyozzListPagination.pageSize('memoryPhotos'));
        if(error){console.warn('載入聊天背景選項失敗',error.message);return;}
        for(const photo of data||[]){const value='memory-photo:'+photo.id;let option=Array.from(select.options).find(item=>item.value===value);if(!option){option=document.createElement('option');option.value=value;option.textContent='回憶相片：'+(photo.caption||'回憶快照');select.appendChild(option);}if(selected.background===value)option.selected=true;}
        select.value=selected.background||'avatar';
      })();
      break;
    }
    case 'chat-settings': {
      const selected = state.sessions[o.id] || s;
      if (!selected) return;
      showDialog('管理對話',`
        <div class="stack">
          <button class="primary" style="width:100%" data-action="new-conversation" data-id="${e(selected.id)}">開始新對話</button>
          <button style="width:100%" data-action="archives" data-id="${e(selected.id)}">選擇舊的回憶／歷史對話</button>
          <label class="field"><span>聊天背景</span>
            <select id="backgroundSetting" data-session-id="${e(selected.id)}">
              <option value="avatar" ${selected.background === 'avatar' || !String(selected.background||'').startsWith('memory-photo:') && selected.background !== 'none' ? 'selected' : ''}>角色頭像</option>
              <option value="none" ${selected.background === 'none' ? 'selected' : ''}>無背景</option>
              ${String(selected.background||'').startsWith('memory-photo:') ? '<option value="'+e(selected.background)+'" selected>目前的回憶相片背景</option>' : ''}
            </select>
          </label>
          <button class="danger" style="width:100%" data-action="remove-session" data-id="${e(selected.id)}">刪除這段對話與回憶</button>
        </div>`);
      void (async()=>{
        const select=$('backgroundSetting'),client=window.mySupabase,uid=currentUser()?.uid;
        if(!select||!client||!uid||!selected.cloudOwned||selected.cloudOwnerUid!==uid)return;
        const {data,error}=await client.from('chat_memory_photos').select('id,caption').eq('owner_id',uid).eq('chat_type','single').eq('session_id',selected.id).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false});
        if(error){console.warn('載入聊天背景選項失敗',error.message);return;}
        for(const photo of data||[]){const value='memory-photo:'+photo.id;let option=Array.from(select.options).find(item=>item.value===value);if(!option){option=document.createElement('option');option.value=value;option.textContent='回憶相片：'+(photo.caption||'回憶快照');select.appendChild(option);}if(selected.background===value)option.selected=true;}
      })();
      break;
    }
    case 'persona-picker': {
      const personas=Array.isArray(state.account?.personas)?state.account.personas:(Array.isArray(currentUser()?.personas)?currentUser().personas:[]);
      const selectedId=personaPickerSelection;
      showDialog('人設管理',`<div class="stack"><p class="small muted">選擇要套用的人設，按「套用」後會帶入目前人設欄位；你仍可修改並儲存。此操作只會影響目前聊天。</p><button type="button" data-action="personas">人設管理／新增人設</button><div class="ledger-scroll" style="max-height:min(50dvh,420px)">${personas.slice().sort((a,b)=>Number(!!b.isDefault)-Number(!!a.isDefault)).map(p=>`<button type="button" data-action="persona-picker-select" data-id="${e(p.id)}" aria-pressed="${String(selectedId)===String(p.id)}" style="display:block;width:100%;text-align:left;margin:6px 0;padding:12px;border:${String(selectedId)===String(p.id)?'2px solid var(--primary)':'1px solid var(--border)'};border-radius:10px;background:${String(selectedId)===String(p.id)?'var(--soft)':'var(--panel)'}"><strong>${e(p.name)}</strong>${p.isDefault?'<span class="small" style="display:block;color:var(--primary)">預設人設</span>':''}<span class="small muted" style="display:block;white-space:pre-wrap;margin-top:5px">${e(p.text)}</span></button>`).join('')||'<div class="empty">目前沒有儲存的人設，請先新增。</div>'}</div><button type="button" class="persona-picker-apply" data-action="persona-picker-apply" ${selectedId==null?'disabled':''}>套用</button></div>`);
      break;
    }
    case 'group-persona-picker': {
      const personas=Array.isArray(state.account?.personas)?state.account.personas:(Array.isArray(currentUser()?.personas)?currentUser().personas:[]);
      const selectedId=groupPersonaPickerSelection;
      showDialog('人設管理',`<div class="stack"><p class="small muted">選擇要套用的人設，按「套用」後會帶入目前人設欄位；你仍可修改內容。預設人設僅顯示標籤，不會固定藍框。</p><button type="button" data-action="personas">人設管理／新增人設</button><div class="ledger-scroll" style="max-height:min(50dvh,420px)">${personas.slice().sort((a,b)=>Number(!!b.isDefault)-Number(!!a.isDefault)).map(p=>`<button type="button" data-action="group-persona-picker-select" data-id="${e(p.id)}" aria-pressed="${String(selectedId)===String(p.id)}" style="display:block;width:100%;text-align:left;margin:6px 0;padding:12px;border:${String(selectedId)===String(p.id)?'2px solid var(--primary)':'1px solid var(--border)'};border-radius:10px;background:${String(selectedId)===String(p.id)?'var(--soft)':'var(--panel)'}"><strong>${e(p.name)}</strong>${p.isDefault?'<span class="small" style="display:block;color:var(--primary)">預設人設</span>':''}<span class="small muted" style="display:block;white-space:pre-wrap;margin-top:5px">${e(p.text)}</span></button>`).join('')||'<div class="empty">目前沒有儲存的人設，請先新增。</div>'}</div><button type="button" class="persona-picker-apply" data-action="group-persona-picker-apply" ${selectedId==null?'disabled':''}>套用</button></div>`);
      break;
    }
    case 'group-persona-settings': {
      const group=groupPrototype.active;
      if(!group||route.page!=='group') { toast('請先開啟要管理的群組。'); break; }
      const personaDraft=Object.prototype.hasOwnProperty.call(o,'draftPlayerPersona')?String(o.draftPlayerPersona||''):(group.playerPersona||'');
      const selectedPersonaName=String(o.selectedPersonaName||'');
      showDialog('人設管理',`<form data-form="group-persona-settings" class="stack"><label class="field"><span>玩家角色名稱</span><input name="playerName" maxlength="80" required value="${e(group.playerName||'玩家')}"></label><label class="field"><span>目前使用的人設</span><textarea name="playerPersona" maxlength="3000">${e(personaDraft)}</textarea><small>最多 3000 字。這裡只會更新目前群組，不會修改原本人設。</small>${selectedPersonaName?'<p class="small" style="color:var(--primary)">已選擇「'+e(selectedPersonaName)+'」，請按「儲存並套用」確認保存。</p>':''}</label><div class="row wrap"><button type="button" data-action="group-persona-choose">從已儲存的人設套用</button><button type="submit" class="primary">儲存並套用</button></div></form>`);
      break;
    }
    case 'persona':
      if (!s) return;
      {
        const defaultPersona=(Array.isArray(currentUser()?.personas)?currentUser().personas:[]).find(item=>item.isDefault);
        // 未手動儲存的聊天永遠跟隨目前預設人設；手動儲存的聊天保留自己的內容。
        const hasCustomPersona=s.personaCustom === true || (s.personaCustom !== false && !!s.persona);
        const initialPersona=Object.prototype.hasOwnProperty.call(o,'draftPersona') ? String(o.draftPersona || '') : (hasCustomPersona ? (s.persona || '') : (defaultPersona?.text || ''));
        const initialPlayerName=String(s.playerName||currentUser()?.nickname||'玩家');
        showDialog('人設管理',`
          <form data-form="persona" class="stack">
            <label class="field"><span>玩家角色名稱</span><input name="playerName" maxlength="80" required value="${e(initialPlayerName)}"></label>
            <label class="field"><span>目前使用的人設</span><textarea name="persona" maxlength="3000">${e(initialPersona)}</textarea><small>最多 3000 字。這裡只會更新目前聊天，不會修改原本人設。</small>${o.selectedPersonaName?'<p class="small" style="color:var(--primary)">已選擇「'+e(o.selectedPersonaName)+'」，請按「儲存並套用」確認。</p>':''}</label>
            <div class="row wrap"><button type="button" data-action="persona-choose">從已儲存的人設套用</button><button type="submit" class="primary">儲存並套用</button></div>
          </form>`);
      }
      break;
    case 'archives':
      renderArchives(o.id);
      break;
    case 'archive':
      renderArchive(o.id,o.tab || 'messages');
      break;
    case 'rename-archive': {
      const item = state.sessions[o.id];
      if (!item) return;
      showDialog('編輯檔名',`
        <form data-form="rename">
          <label class="field"><span>檔名</span><input name="name" required value="${e(item.name)}">
            <small>${NAME_HELP}</small></label>
          <button class="primary">儲存</button>
        </form>`);
      break;
    }
    case 'edit-group-memory': {
      const memory=loadGroupDiaryMemories().find(item=>item.id===key);
      if(!memory||memory.important)break;
      showDialog('編輯群組日記', '<form data-form="group-memory" data-id="'+e(memory.id)+'"><textarea name="text" maxlength="10000">'+e(memory.text)+'</textarea><p class="small muted">內容清空後儲存，會刪除此則日記。</p><div class="row"><button type="button" data-action="back">取消</button><button class="primary">存檔</button></div></form>');
      break;
    }
    case 'edit-memory': {
      const m = s?.memories.find(m => m.id === o.id);
      if (!m || m.important) return;
      showDialog('編輯記憶',`
        <form data-form="memory">
          <textarea name="text" maxlength="10000">${e(m.text)}</textarea>
          <p class="small muted">內容清空後儲存，會刪除此筆記憶。</p>
          <div class="row"><button type="button" data-action="back">取消</button>
            <button class="primary">存檔</button></div>
        </form>`);
      break;
    }
    case 'edit-message': {
      const m = s?.messages.find(m => m.id === o.id);
      const latestEditableMessage=isLatestEditableChatMessage(s?.messages,m,'role',['user','assistant'],s?.cloudSearchJump);
      if (!m || !latestEditableMessage) return;
      showDialog('編輯最後一則訊息',`
        <form data-form="message-edit">
          <textarea name="text" required maxlength="10000">${e(m.text)}</textarea>
          <button class="primary" style="margin-top:15px">儲存</button>
        </form>`);
      break;
    }
    case 'comment-menu': {
      const c = (state.comments[route.id] || []).find(c => c.id === o.id);
      if (!c || c.deleted) return;
      showDialog('評論選項',c.authorId === u?.uid
        ? `<div class="stack"><button data-action="edit-comment" data-id="${e(c.id)}">修改</button>
          <button class="danger" data-action="delete-comment" data-id="${e(c.id)}">刪除</button></div>`
        : `<button data-action="report" data-kind="評論" data-id="${e(c.id)}">檢舉</button>`);
      break;
    }
    case 'edit-comment': {
      const c = (state.comments[route.id] || []).find(c => c.id === o.id);
      if (!c || c.authorId !== u?.uid || c.deleted) return;
      showDialog('修改評論',`
        <form data-form="comment-edit"><textarea name="text" required maxlength="2000">${e(c.text)}</textarea>
          <button class="primary" style="margin-top:15px">儲存</button></form>`);
      break;
    }
    case 'report':
      showDialog('檢舉／舉報',`
        <form data-form="report">
          <label class="field"><span>主要問題 *</span>
            <select name="category" required><option value="">請選擇</option>
              ${['血腥暴力','色情低俗','仇恨言論','侵害權益','對未成年人有害','自我傷害','其他']
                .map(t => `<option>${e(t)}</option>`).join('')}
            </select></label>
          <label class="field"><span>問題描述 *</span><textarea name="text" required maxlength="300"></textarea></label>
          <label class="field"><span>圖片，非必填</span><input name="image" type="file" accept="image/png,image/jpeg,image/webp"></label>
          <p class="small muted">對象：${e(o.kind)} · ${e(o.id)}</p>
          <button class="primary">檢查表單</button>
        </form>`);
      break;
    case 'bug':
      showDialog('BUG回報',`
        <form data-form="bug">
          <label class="field"><span>問題說明 *</span><textarea name="text" required maxlength="3000"></textarea></label>
          <label class="field"><span>截圖，非必填</span><input name="image" type="file" accept="image/png,image/jpeg,image/webp" data-max-bytes="15728640"><small>支援 PNG、JPG、WebP，單張檔案上限 15 MB。</small></label>
          <p class="small muted">請描述遇到的問題；如需附圖，請使用 15 MB 以下的 PNG、JPG 或 WebP。請勿附上密碼或其他機密資料。</p>
          <button class="primary">檢查表單</button>
        </form>`);
      break;
    case 'snapshot':
      toast('請從聊天室「＋」選擇拍照。');
      break;
    case 'translation':
      showDialog('評論翻譯','<p>翻譯服務尚未開放。</p>');
      break;
    case 'photo': {
      const photo = s?.album.find(p => p.id === o.id);
      if (!photo || !safeImage(photo.url)) return;
      showDialog('回憶快照',`<img src="${e(safeImage(photo.url))}" alt="回憶快照" style="width:100%;border-radius:14px">
        <p class="small muted">${e(timeText(photo.at))}</p>
        <button data-action="fullscreen">全螢幕</button>`);
      break;
    }
  }
}

  global.PoyozzModalRenderer = Object.freeze({ render });
})(window);
