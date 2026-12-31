'use strict';
(() => {
  const SUPABASE_URL = 'https://ouyewoagbmtqehbofrje.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_MyTDqAKNTkK4zo7eap8gZA_ZGozHRMd';
  const FUNCTION_URL = SUPABASE_URL + '/functions/v1/admin-context';
  const DATA_URL = SUPABASE_URL + '/functions/v1/admin-data';
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const views = ['loadingView','loginView','deniedView','errorView','dashboardView'];
  const $ = id => document.getElementById(id);
  const show = id => views.forEach(view => $(view).classList.toggle('hidden', view !== id));
  const roleNames = {
    super_admin: '超級管理員',
    operations_admin: '營運管理員',
    support_admin: '客服管理員',
    finance_admin: '財務管理員',
    technical_admin: '技術管理員'
  };
  const modules = [
    {key:'dashboard.read',title:'管理總覽',description:'管理中心入口、系統狀態與管理摘要。',symbol:'⌂'},
    {key:'automation.read',title:'自動化中心',description:'排程、角色訊息、任務佇列與執行紀錄。',symbol:'⟳'},
    {key:'ai.read',title:'AI 與成本',description:'模型用量、生成紀錄、Token 與成本追蹤。',symbol:'✧'},
    {key:'players.read',title:'玩家管理',description:'玩家帳號、狀態、回報與客服處理。',symbol:'♙'},
    {key:'chats.read',title:'聊天室診斷',description:'聊天室狀態、回合錯誤與生成失敗事件，不顯示對話正文。',symbol:'☷'},
    {key:'characters.read',title:'角色管理',description:'角色內容、作者、審核與生成狀態。',symbol:'♧'},
    {key:'payments.read',title:'付款管理',description:'付款訂單、交易狀態與退款作業。',symbol:'◇'},
    {key:'wallet.read',title:'錢包與鑽石',description:'鑽石、銀幣、異動紀錄與對帳。',symbol:'◈'},
    {key:'content.read',title:'內容管理',description:'公告、活動、條款與站內訊息。',symbol:'▤'},
    {key:'assets.read',title:'素材管理',description:'圖片、場景、角色素材與儲存空間。',symbol:'▧'},
    {key:'system.read',title:'系統設定',description:'服務設定、功能開關與環境資訊。',symbol:'⚙'},
    {key:'admin.memberships.read',title:'管理員與權限',description:'管理員帳號、角色分派與權限設定。',symbol:'♧'},
    {key:'audit.read',title:'操作稽核',description:'管理員登入、操作事件與安全紀錄。',symbol:'≋'}
  ];
  let activeContext = null;
  let currentUser = null;
  let authCheckRunning = false;

  function activateModule(permissionKey) {
    const selected = modules.find(item => item.key === permissionKey);
    if (!selected || !actionByPermission[permissionKey]) return;
    $('adminNav').querySelectorAll('[data-module]').forEach(item => {
      item.classList.toggle('active', item.dataset.module === permissionKey);
    });
    $('moduleGrid').querySelectorAll('[data-module]').forEach(item => {
      item.classList.toggle('selected', item.dataset.module === permissionKey);
      item.setAttribute('aria-pressed', item.dataset.module === permissionKey ? 'true' : 'false');
    });
    $('pageHeading').textContent = selected.title;
    loadModule(permissionKey);
    $('dataTitle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderModules(permissions) {
    const allowed = new Set(permissions || []);
    const visible = modules.filter(item => allowed.has(item.key));
    $('adminNav').innerHTML = visible.map((item,index) =>
      '<button class="nav-item'+(index===0?' active':'')+'" type="button" data-module="'+item.key+'"'+(actionByPermission[item.key]?'':' disabled title="此模組尚未接通"')+'><span class="nav-symbol">'+item.symbol+'</span><span>'+item.title+'</span></button>'
    ).join('');
    $('moduleGrid').innerHTML = visible.map(item => {
      const connected = Boolean(actionByPermission[item.key]);
      const card = '<div class="module-top"><span class="module-symbol">'+item.symbol+'</span><span class="module-status">'+(connected?'資料已接通':'建置中')+'</span></div><h3>'+item.title+'</h3><p>'+item.description+'</p>';
      return connected
        ? '<button class="module-card module-card-button" type="button" data-module="'+item.key+'" aria-pressed="false">'+card+'</button>'
        : '<article class="module-card module-card-pending" aria-disabled="true">'+card+'</article>';
    }).join('') || '<div class="module-card"><h3>目前沒有可顯示的管理模組</h3><p>請聯絡超級管理員確認授權。</p></div>';
    $('adminNav').querySelectorAll('[data-module]').forEach(button => button.addEventListener('click', () => activateModule(button.dataset.module)));
    $('moduleGrid').querySelectorAll('[data-module]').forEach(button => button.addEventListener('click', () => activateModule(button.dataset.module)));
  }

  function showDenied(user) {
    $('deniedEmail').textContent = user?.email || '已登入帳號';
    show('deniedView');
  }


  const escapeHtml = value => String(value ?? '—').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const actionByPermission = {
    'dashboard.read':'dashboard','players.read':'players','characters.read':'characters',
    'ai.read':'ai','wallet.read':'wallet','audit.read':'audit','admin.memberships.read':'memberships','automation.read':'automation','chats.read':'chats'
  };
  const tableState = new WeakMap();
  function renderDataset(container, rows, title) {
    const safeRows = Array.isArray(rows) ? rows : [];
    container.innerHTML = '';
    const toolbar = document.createElement('div');
    toolbar.className = 'admin-data-toolbar';
    toolbar.innerHTML = '<label class="admin-search-label">搜尋資料<input class="admin-search" type="search" placeholder="輸入名稱、ID、狀態或關鍵字"></label><div class="admin-data-actions"><span class="admin-row-count"></span><button class="secondary-button admin-export" type="button">匯出 CSV</button></div>';
    const tableWrap = document.createElement('div');
    tableWrap.className = 'admin-table-wrap';
    const pager = document.createElement('div');
    pager.className = 'admin-pager';
    pager.innerHTML = '<button class="secondary-button admin-prev" type="button">上一頁</button><span class="admin-page-label"></span><button class="secondary-button admin-next" type="button">下一頁</button>';
    container.append(toolbar, tableWrap, pager);
    const search = toolbar.querySelector('.admin-search');
    const count = toolbar.querySelector('.admin-row-count');
    const exportButton = toolbar.querySelector('.admin-export');
    const prev = pager.querySelector('.admin-prev');
    const next = pager.querySelector('.admin-next');
    const pageLabel = pager.querySelector('.admin-page-label');
    const pageSize = 20;
    let page = 0;
    let filtered = safeRows.slice();
    const columns = safeRows.length ? Object.keys(safeRows[0]) : [];
    const csvValue = value => {
      let text = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
      if (/^[=+@-]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    };
    const render = () => {
      const query = search.value.trim().toLocaleLowerCase();
      filtered = !query ? safeRows.slice() : safeRows.filter(row => JSON.stringify(row).toLocaleLowerCase().includes(query));
      const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
      page = Math.min(page, pageCount - 1);
      const visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
      count.textContent = filtered.length + ' 筆符合 · 共 ' + safeRows.length + ' 筆';
      pageLabel.textContent = '第 ' + (page + 1) + ' / ' + pageCount + ' 頁';
      prev.disabled = page <= 0;
      next.disabled = page >= pageCount - 1;
      if (!visible.length) {
        tableWrap.innerHTML = '<p class="muted">找不到符合條件的資料。</p>';
        return;
      }
      const head = columns.map(key => '<th scope="col">' + escapeHtml(key) + '</th>').join('');
      const body = visible.map(row => '<tr>' + columns.map(key => {
        const value = row[key];
        const display = value && typeof value === 'object' ? JSON.stringify(value) : value;
        return '<td>' + escapeHtml(display) + '</td>';
      }).join('') + '<td><details class="admin-row-detail"><summary>詳細</summary><pre>' + escapeHtml(JSON.stringify(row, null, 2)) + '</pre></details></td></tr>').join('');
      tableWrap.innerHTML = '<table class="admin-data-table"><thead><tr>' + head + '<th scope="col">檢視</th></tr></thead><tbody>' + body + '</tbody></table>';
    };
    search.addEventListener('input', () => { page = 0; render(); });
    prev.addEventListener('click', () => { page = Math.max(0, page - 1); render(); });
    next.addEventListener('click', () => { page += 1; render(); });
    exportButton.addEventListener('click', () => {
      const csv = [columns.map(csvValue).join(','), ...filtered.map(row => columns.map(key => csvValue(row[key])).join(','))].join('\r\n');
      const blob = new Blob(['\uFEFF' + csv], {type:'text/csv;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'poyozz-admin-' + String(title || 'data').replace(/[^\w\u4e00-\u9fff-]/g, '-') + '.csv';
      link.click();
      URL.revokeObjectURL(url);
    });
    render();
  }
  async function loadModule(permissionKey) {
    const action = actionByPermission[permissionKey] || 'dashboard';
    const title = modules.find(item=>item.key===permissionKey)?.title || '管理總覽';
    $('dataTitle').textContent = title + ' · 即時資料';
    $('dataStatus').textContent = '安全讀取中…';
    $('dataPanel').innerHTML = '<p class="muted">正在從 Supabase TEST 讀取資料，伺服器會再次檢查權限。</p>';
    try {
      const {data:{session}} = await client.auth.getSession();
      if (!session?.access_token) throw new Error('登入狀態已失效，請重新登入。');
      const response = await fetch(DATA_URL,{method:'POST',headers:{'Content-Type':'application/json','apikey':SUPABASE_PUBLISHABLE_KEY,'Authorization':'Bearer '+session.access_token},body:JSON.stringify({action})});
      const payload = await response.json().catch(()=>({}));
      if (response.status===401) { await refreshSession(); return; }
      if (response.status===403) throw new Error('目前帳號沒有此資料模組的讀取權限。');
      if (!response.ok) throw new Error(payload.error || '資料載入失敗（HTTP '+response.status+'）');
      if (action==='dashboard') {
        const labels={players:'玩家帳號',characters:'角色',chat_sessions:'聊天室',chat_messages:'訊息',ai_generations:'AI 生成紀錄',wallet_accounts:'錢包帳戶',proactive_jobs:'主動訊息任務'};
        $('dataPanel').innerHTML='<div class="summary-grid">'+Object.entries(payload.metrics||{}).map(([key,value])=>'<article class="summary-card glass"><span class="summary-label">'+escapeHtml(labels[key]||key)+'</span><strong>'+escapeHtml(value)+'</strong><small>TEST 資料庫即時統計</small></article>').join('')+'</div><p class="muted" style="margin-top:12px">更新時間：'+escapeHtml(payload.generated_at)+'</p>';
      } else if (action==='ai') {
        const summary = payload.summary || {};
        const money = value => '$' + Number(value || 0).toFixed(4);
        const stats = [
          ['近 14 日 AI 成本', money(summary.cost_usd), '依診斷紀錄 usage.cost 加總，美元'],
          ['生成次數', Number(summary.generation_count || 0).toLocaleString(), '最近 14 日紀錄'],
          ['Token 總量', Number(summary.total_tokens || 0).toLocaleString(), '輸入與輸出合計'],
          ['輸入 Token', Number(summary.prompt_tokens || 0).toLocaleString(), 'Prompt tokens'],
          ['輸出 Token', Number(summary.completion_tokens || 0).toLocaleString(), 'Completion tokens'],
          ['失敗紀錄', Number(summary.failed_count || 0).toLocaleString(), '依診斷狀態統計']
        ];
        $('dataPanel').innerHTML='<div class="summary-grid ai-cost-grid">'+stats.map(([label,value,note])=>'<article class="summary-card glass"><span class="summary-label">'+escapeHtml(label)+'</span><strong>'+escapeHtml(value)+'</strong><small>'+escapeHtml(note)+'</small></article>').join('')+'</div><h3 style="margin:22px 0 12px">最近 50 筆 AI 生成紀錄</h3><p class="muted">每筆紀錄包含模型、供應商、輸入／輸出 Token、成本及失敗原因。成本來源為 AI 診斷紀錄中的 usage.cost；未回報成本的紀錄不會自行估算。</p><div id="aiGenerationRows"></div>';
        renderDataset($('aiGenerationRows'),payload.rows,'ai-generations');
      } else if (action==='wallet') {
        $('dataPanel').innerHTML='<h3>錢包帳戶（最近 50）</h3><div id="walletAccounts"></div><h3 style="margin-top:22px">鑽石／銀幣異動（最近 50）</h3><div id="walletTransactions"></div><h3 style="margin-top:22px">測試購買請求</h3><div id="walletTestRequests"></div>';
        renderDataset($('walletAccounts'),payload.accounts,'wallet-accounts');
        renderDataset($('walletTransactions'),payload.transactions,'wallet-transactions');
        renderDataset($('walletTestRequests'),payload.test_requests,'wallet-test-requests');
      } else if (action==='automation') {
        $('dataPanel').innerHTML='<h3>主動訊息任務佇列（最近 50）</h3><div id="automationJobs"></div><h3 style="margin-top:22px">事件目錄</h3><div id="automationEvents"></div><h3 style="margin-top:22px">事件訊息範本</h3><div id="automationTemplates"></div><h3 style="margin-top:22px">好感度頻率設定</h3><div id="automationAffection"></div><h3 style="margin-top:22px">人格特質頻率設定</h3><div id="automationPersonality"></div>';
        renderDataset($('automationJobs'),payload.jobs,'automation-jobs');
        renderDataset($('automationEvents'),payload.events,'automation-events');
        renderDataset($('automationTemplates'),payload.templates,'automation-templates');
        renderDataset($('automationAffection'),payload.affection_frequency,'automation-affection');
        renderDataset($('automationPersonality'),payload.personality_frequency,'automation-personality');
      } else if (action==='chats') {
        $('dataPanel').innerHTML='<p class="muted">隱私保護：此模組只顯示聊天室中繼資料與錯誤事件，不讀取玩家與角色的對話正文。</p><h3>聊天室狀態（最近 50）</h3><div id="chatSessions"></div><h3 style="margin-top:22px">回合事件（最近 50）</h3><div id="chatTurnEvents"></div><h3 style="margin-top:22px">生成失敗事件（最近 50）</h3><div id="chatFailures"></div>';
        renderDataset($('chatSessions'),payload.sessions,'chat-sessions');
        renderDataset($('chatTurnEvents'),payload.turn_events,'chat-turn-events');
        renderDataset($('chatFailures'),payload.generation_failures,'chat-generation-failures');
      } else {
        renderDataset($('dataPanel'),payload.rows,title);
      }
      $('dataStatus').textContent = action === 'ai'
        ? '近 14 日 '+Number(payload.summary?.generation_count || 0).toLocaleString()+' 筆 · 顯示最近 '+(payload.rows?.length || 0)+' 筆'
        : '已載入 · '+(payload.rows?.length ?? payload.accounts?.length ?? payload.sessions?.length ?? '統計完成');
    } catch(error) {
      $('dataPanel').innerHTML='<p style="color:#a44b42">'+escapeHtml(error?.message||'讀取失敗')+'</p><p class="muted">不會在前端繞過權限或直接讀取受保護資料。</p>';
      $('dataStatus').textContent='讀取失敗';
    }
  }

  async function verifyAdmin(session) {
    if (!session?.access_token) { show('loginView'); return; }
    if (authCheckRunning) return;
    authCheckRunning = true;
    show('loadingView');
    try {
      const response = await fetch(FUNCTION_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_PUBLISHABLE_KEY,
          'Authorization': 'Bearer ' + session.access_token
        },
        body: '{}'
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) { show('loginView'); return; }
      if (response.status === 403) { showDenied(session.user); return; }
      if (!response.ok || payload.is_admin !== true) {
        throw new Error(payload.error || '管理員驗證服務暫時無法使用（HTTP '+response.status+'）');
      }
      activeContext = payload;
      currentUser = session.user;
      const roleName = roleNames[payload.role_key] || payload.role_key || '管理員';
      $('accountEmail').textContent = session.user.email || '已登入帳號';
      $('accountRole').textContent = roleName;
      $('accountAvatar').textContent = (session.user.email || 'P').slice(0,1).toUpperCase();
      $('roleValue').textContent = roleName;
      $('permissionCount').textContent = String(Array.isArray(payload.permissions) ? payload.permissions.length : 0);
      renderModules(payload.permissions);
      show('dashboardView');
      loadModule('dashboard.read');
    } catch (error) {
      console.error('[POYOZZ Admin] 權限驗證失敗', error);
      $('errorMessage').textContent = error?.message || '請確認網路連線後重試。';
      show('errorView');
    } finally {
      authCheckRunning = false;
    }
  }

  async function refreshSession() {
    show('loadingView');
    const {data,error} = await client.auth.getSession();
    if (error) {
      $('errorMessage').textContent = '無法讀取登入狀態：' + error.message;
      show('errorView');
      return;
    }
    await verifyAdmin(data.session);
  }

  $('googleLogin').addEventListener('click', async () => {
    $('googleLogin').disabled = true;
    $('loginMessage').textContent = '正在前往 Google 登入…';
    const {error} = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + '/admin' }
    });
    if (error) {
      $('loginMessage').textContent = '登入啟動失敗：' + error.message;
      $('googleLogin').disabled = false;
    }
  });
  $('deniedSignOut').addEventListener('click', async () => {
    await client.auth.signOut();
    show('loginView');
  });
  $('signOut').addEventListener('click', async () => {
    await client.auth.signOut();
    show('loginView');
  });
  $('retryAuth').addEventListener('click', refreshSession);
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
      queueMicrotask(() => verifyAdmin(session));
    } else if (event === 'SIGNED_OUT') {
      activeContext = null;
      currentUser = null;
      show('loginView');
    }
  });
  refreshSession();
})();
 + Number(value || 0).toFixed(4);
        const stats = [
          ['近 14 日 AI 成本', money(summary.cost_usd), '依診斷紀錄 usage.cost 加總，美元'],
          ['生成次數', Number(summary.generation_count || 0).toLocaleString(), '最近 14 日紀錄'],
          ['Token 總量', Number(summary.total_tokens || 0).toLocaleString(), '輸入與輸出合計'],
          ['輸入 Token', Number(summary.prompt_tokens || 0).toLocaleString(), 'Prompt tokens'],
          ['輸出 Token', Number(summary.completion_tokens || 0).toLocaleString(), 'Completion tokens'],
          ['失敗紀錄', Number(summary.failed_count || 0).toLocaleString(), '依診斷狀態統計']
        ];
        $('dataPanel').innerHTML='<div class="summary-grid ai-cost-grid">'+stats.map(([label,value,note])=>'<article class="summary-card glass"><span class="summary-label">'+escapeHtml(label)+'</span><strong>'+escapeHtml(value)+'</strong><small>'+escapeHtml(note)+'</small></article>').join('')+'</div><h3 style="margin:22px 0 12px">最近 50 筆 AI 生成紀錄</h3><p class="muted">每筆紀錄包含模型、供應商、輸入／輸出 Token、成本及失敗原因。成本來源為 AI 診斷紀錄中的 usage.cost；未回報成本的紀錄不會自行估算。</p><div id="aiGenerationRows"></div>';
        renderDataset($('aiGenerationRows'),payload.rows,'ai-generations');
      } else if (action==='wallet') {
        $('dataPanel').innerHTML='<h3>錢包帳戶（最近 50）</h3><div id="walletAccounts"></div><h3 style="margin-top:22px">鑽石／銀幣異動（最近 50）</h3><div id="walletTransactions"></div><h3 style="margin-top:22px">測試購買請求</h3><div id="walletTestRequests"></div>';
        renderDataset($('walletAccounts'),payload.accounts,'wallet-accounts');
        renderDataset($('walletTransactions'),payload.transactions,'wallet-transactions');
        renderDataset($('walletTestRequests'),payload.test_requests,'wallet-test-requests');
      } else if (action==='automation') {
        $('dataPanel').innerHTML='<h3>主動訊息任務佇列（最近 50）</h3><div id="automationJobs"></div><h3 style="margin-top:22px">事件目錄</h3><div id="automationEvents"></div><h3 style="margin-top:22px">事件訊息範本</h3><div id="automationTemplates"></div><h3 style="margin-top:22px">好感度頻率設定</h3><div id="automationAffection"></div><h3 style="margin-top:22px">人格特質頻率設定</h3><div id="automationPersonality"></div>';
        renderDataset($('automationJobs'),payload.jobs,'automation-jobs');
        renderDataset($('automationEvents'),payload.events,'automation-events');
        renderDataset($('automationTemplates'),payload.templates,'automation-templates');
        renderDataset($('automationAffection'),payload.affection_frequency,'automation-affection');
        renderDataset($('automationPersonality'),payload.personality_frequency,'automation-personality');
      } else if (action==='chats') {
        $('dataPanel').innerHTML='<p class="muted">隱私保護：此模組只顯示聊天室中繼資料與錯誤事件，不讀取玩家與角色的對話正文。</p><h3>聊天室狀態（最近 50）</h3><div id="chatSessions"></div><h3 style="margin-top:22px">回合事件（最近 50）</h3><div id="chatTurnEvents"></div><h3 style="margin-top:22px">生成失敗事件（最近 50）</h3><div id="chatFailures"></div>';
        renderDataset($('chatSessions'),payload.sessions,'chat-sessions');
        renderDataset($('chatTurnEvents'),payload.turn_events,'chat-turn-events');
        renderDataset($('chatFailures'),payload.generation_failures,'chat-generation-failures');
      } else {
        renderDataset($('dataPanel'),payload.rows,title);
      }
      $('dataStatus').textContent='已載入 · '+(payload.rows?.length ?? payload.accounts?.length ?? '統計完成');
    } catch(error) {
      $('dataPanel').innerHTML='<p style="color:#a44b42">'+escapeHtml(error?.message||'讀取失敗')+'</p><p class="muted">不會在前端繞過權限或直接讀取受保護資料。</p>';
      $('dataStatus').textContent='讀取失敗';
    }
  }

  async function verifyAdmin(session) {
    if (!session?.access_token) { show('loginView'); return; }
    if (authCheckRunning) return;
    authCheckRunning = true;
    show('loadingView');
    try {
      const response = await fetch(FUNCTION_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_PUBLISHABLE_KEY,
          'Authorization': 'Bearer ' + session.access_token
        },
        body: '{}'
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) { show('loginView'); return; }
      if (response.status === 403) { showDenied(session.user); return; }
      if (!response.ok || payload.is_admin !== true) {
        throw new Error(payload.error || '管理員驗證服務暫時無法使用（HTTP '+response.status+'）');
      }
      activeContext = payload;
      currentUser = session.user;
      const roleName = roleNames[payload.role_key] || payload.role_key || '管理員';
      $('accountEmail').textContent = session.user.email || '已登入帳號';
      $('accountRole').textContent = roleName;
      $('accountAvatar').textContent = (session.user.email || 'P').slice(0,1).toUpperCase();
      $('roleValue').textContent = roleName;
      $('permissionCount').textContent = String(Array.isArray(payload.permissions) ? payload.permissions.length : 0);
      renderModules(payload.permissions);
      show('dashboardView');
      loadModule('dashboard.read');
    } catch (error) {
      console.error('[POYOZZ Admin] 權限驗證失敗', error);
      $('errorMessage').textContent = error?.message || '請確認網路連線後重試。';
      show('errorView');
    } finally {
      authCheckRunning = false;
    }
  }

  async function refreshSession() {
    show('loadingView');
    const {data,error} = await client.auth.getSession();
    if (error) {
      $('errorMessage').textContent = '無法讀取登入狀態：' + error.message;
      show('errorView');
      return;
    }
    await verifyAdmin(data.session);
  }

  $('googleLogin').addEventListener('click', async () => {
    $('googleLogin').disabled = true;
    $('loginMessage').textContent = '正在前往 Google 登入…';
    const {error} = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + '/admin' }
    });
    if (error) {
      $('loginMessage').textContent = '登入啟動失敗：' + error.message;
      $('googleLogin').disabled = false;
    }
  });
  $('deniedSignOut').addEventListener('click', async () => {
    await client.auth.signOut();
    show('loginView');
  });
  $('signOut').addEventListener('click', async () => {
    await client.auth.signOut();
    show('loginView');
  });
  $('retryAuth').addEventListener('click', refreshSession);
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
      queueMicrotask(() => verifyAdmin(session));
    } else if (event === 'SIGNED_OUT') {
      activeContext = null;
      currentUser = null;
      show('loginView');
    }
  });
  refreshSession();
})();
