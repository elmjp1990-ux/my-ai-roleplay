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
    $('adminNav').querySelectorAll('[data-module]').forEach(button => button.addEventListener('click', () => activateModule(button.dataset.module)));
  }

  function showDenied(user) {
    $('deniedEmail').textContent = user?.email || '已登入帳號';
    show('deniedView');
  }


  const escapeHtml = value => String(value ?? '—').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const actionByPermission = {
    'dashboard.read':'dashboard','players.read':'players','characters.read':'characters',
    'ai.read':'ai','wallet.read':'wallet','audit.read':'audit','admin.memberships.read':'memberships','automation.read':'automation','chats.read':'chats','payments.read':'payments','content.read':'content','assets.read':'assets','system.read':'system'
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
  function renderTabbedDatasets(container, sections) {
    container.innerHTML = '<div class="inner-tabs" role="tablist" aria-label="資料分類">' + sections.map((section,index) => '<button class="inner-tab'+(index===0?' active':'')+'" type="button" role="tab" aria-selected="'+(index===0?'true':'false')+'" data-tab-index="'+index+'">'+section.label+'</button>').join('') + '</div><div class="inner-tab-panels">'+sections.map((section,index) => '<section class="inner-tab-panel" role="tabpanel"'+(index===0?'':' hidden')+'></section>').join('')+'</div>';
    const panels = container.querySelectorAll('.inner-tab-panel');
    sections.forEach((section,index) => { if(typeof section.render==='function') section.render(panels[index]); else renderDataset(panels[index],section.rows,section.name); });
    container.querySelectorAll('.inner-tab').forEach(button => button.addEventListener('click',() => {
      const selected = Number(button.dataset.tabIndex);
      container.querySelectorAll('.inner-tab').forEach((tab,i) => { const active=i===selected; tab.classList.toggle('active',active); tab.setAttribute('aria-selected',active?'true':'false'); });
      panels.forEach((panel,i) => { panel.hidden=i!==selected; });
    }));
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
      } else if (action==='players') {
        $('dataPanel').innerHTML='<p class="muted">玩家帳號與成功建立的登入 Session 分開檢視。登入事件包含時間、IP、User-Agent；密碼錯誤等未建立 Session 的登入失敗不會出現在這份紀錄。</p><div id="playerTabs"></div>';
        renderTabbedDatasets($('playerTabs'),[{label:'玩家帳號',rows:payload.rows,name:'player-accounts'},{label:'登入紀錄',rows:payload.login_events,name:'player-login-events'}]);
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
      } else if (action==='payments') {
        const daily = payload.daily_test_summary || [];
        $('dataPanel').innerHTML='<p class="muted">目前統計的是 TEST 測試購買請求，不代表已付款或實際營收。正式營收需接通金流付款成功回調後才會計算。</p><div class="summary-grid ai-cost-grid">'+[
          ['測試請求筆數',daily.reduce((sum,row)=>sum+Number(row.request_count||0),0).toLocaleString()],
          ['測試請求人數（每日去重後加總）',daily.reduce((sum,row)=>sum+Number(row.unique_players||0),0).toLocaleString()],
          ['測試請求金額', 'NT$ '+daily.reduce((sum,row)=>sum+Number(row.requested_amount_twd||0),0).toLocaleString()]
        ].map(([label,value])=>'<article class="summary-card glass"><span class="summary-label">'+escapeHtml(label)+'</span><strong>'+escapeHtml(value)+'</strong><small>非實際收款數據</small></article>').join('')+'</div><div id="paymentTabs"></div>';
        renderTabbedDatasets($('paymentTabs'),[{label:'每日測試請求統計',rows:daily,name:'payment-daily-test-summary'},{label:'測試購買請求',rows:payload.test_purchase_requests,name:'payment-test-requests'},{label:'測試購買設定',rows:payload.test_settings,name:'payment-test-settings'}]);
      } else if (action==='content') {
        const canManageContent=(activeContext?.permissions||[]).includes('content.manage');
        const items=payload.site_content_items||[];const targetPlayers=payload.target_players||[];const targetPlayerById=new Map(targetPlayers.map(player=>[player.id,player]));for(const item of items){for(const id of item.target_user_ids||[]){if(!targetPlayerById.has(id)){const player={id,handle:id,nickname:'既有指定玩家'};targetPlayers.push(player);targetPlayerById.set(id,player);}}}
        const renderContentManager=panel=>{
          panel.innerHTML='<div class="content-manager"><div class="content-editor glass"><div class="section-heading" style="margin:0 0 14px"><div><p class="eyebrow">SITE CONTENT CONTROL</p><h3>內容管理</h3></div><span class="section-note">Banner 與系統公告分開管理</span></div><p class="muted">探索頁 Banner 與玩家收到的系統公告使用獨立頁籤及清單，新增、編輯時會自動套用目前頁籤的內容類型。</p><div class="inner-tabs" id="siteContentTypeTabs"><button type="button" class="inner-tab active" data-content-kind="banner">探索 Banner／活動</button><button type="button" class="inner-tab" data-content-kind="announcement">系統公告</button></div><div class="content-form-grid"><label>標題<input id="contentTitle" class="admin-search" maxlength="120" placeholder="輸入標題"></label><label class="content-wide">內文／副標題<textarea id="contentBody" class="admin-search" rows="4" maxlength="5000" placeholder="輸入公告或活動說明"></textarea></label><label class="content-wide" id="contentImageField">圖片網址（Banner／活動可用）<input id="contentImage" class="admin-search" type="url" placeholder="https://..."></label><label id="contentCtaField">按鈕文字<input id="contentCta" class="admin-search" maxlength="40" placeholder="例如：開始探索"></label><label id="contentUrlField">按鈕連結<input id="contentUrl" class="admin-search" type="url" placeholder="/explore"></label><label>顯示對象<select id="contentTarget" class="admin-search"><option value="all">所有玩家</option><option value="selected">指定玩家</option></select></label><label id="contentTargetField" class="content-wide">指定玩家（可複選，最多載入最新 500 位）<input id="contentTargetSearch" class="admin-search" type="search" placeholder="搜尋玩家暱稱或帳號"><select id="contentTargetIds" class="admin-search" multiple size="6"></select><small class="muted">按住 Ctrl（Mac 為 Command）可複選；搜尋不會清除已選取的玩家。</small></label><label>狀態<select id="contentStatus" class="admin-search"><option value="draft">草稿（不公開）</option><option value="published">發布（依排程時間顯示）</option></select></label><label>開始刊登時間（台灣時間，發布必填）<input id="contentStartsAt" class="admin-search" type="datetime-local"></label><label>結束刊登時間／自動下架時間（台灣時間，選填）<input id="contentEndsAt" class="admin-search" type="datetime-local"></label><label>排序<input id="contentOrder" class="admin-search" type="number" value="0"></label><input id="contentEditId" type="hidden"></div><div class="content-editor-actions"><button id="contentReset" type="button" class="secondary-button">清空／新增</button><button id="contentSave" type="button" class="primary-button" '+(canManageContent?'':'disabled title="目前帳號只有內容檢視權限"')+'>儲存內容</button><span id="contentSaveStatus" class="muted" aria-live="polite"></span></div></div><div class="section-heading"><div><p class="eyebrow">CONTENT LIBRARY</p><h3 id="siteContentListTitle">探索 Banner／活動清單</h3></div><span class="section-note" id="siteContentCount"></span></div><div id="siteContentRows"></div></div>';
          const byId=id=>$(id);
          let activeKind='banner';
          let editingItemType=null;
          const matchesKind=item=>activeKind==='announcement'?item.item_type==='system_announcement':item.item_type==='explore_banner'||item.item_type==='activity';
          const currentItems=()=>items.filter(matchesKind);
          const toLocalDateTime=value=>{if(!value)return '';const date=new Date(value);if(Number.isNaN(date.getTime()))return '';const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);const part=type=>parts.find(item=>item.type===type)?.value||'';return part('year')+'-'+part('month')+'-'+part('day')+'T'+part('hour')+':'+part('minute');};const reset=()=>{editingItemType=null;['contentEditId','contentTitle','contentBody','contentImage','contentCta','contentUrl','contentStartsAt','contentEndsAt'].forEach(id=>byId(id).value='');Array.from(byId('contentTargetIds').options).forEach(option=>option.selected=false);byId('contentTarget').value='all';byId('contentTargetSearch').value='';Array.from(byId('contentTargetIds').options).forEach(option=>option.hidden=false);byId('contentTargetField').style.display='none';byId('contentStatus').value='draft';byId('contentOrder').value='0';byId('contentSaveStatus').textContent='新增草稿模式';};
          const fill=item=>{editingItemType=item.item_type;byId('contentEditId').value=item.id;byId('contentTitle').value=item.title||'';byId('contentBody').value=item.body||'';byId('contentImage').value=item.image_url||'';byId('contentCta').value=item.cta_text||'';byId('contentUrl').value=item.cta_url||'';byId('contentTarget').value=item.target_type||'all';byId('contentTargetField').style.display=byId('contentTarget').value==='selected'?'':'none';const selectedIds=new Set(item.target_user_ids||[]);Array.from(byId('contentTargetIds').options).forEach(option=>option.selected=selectedIds.has(option.value));byId('contentStatus').value=item.status==='published'?'published':'draft';byId('contentStartsAt').value=toLocalDateTime(item.starts_at);byId('contentEndsAt').value=toLocalDateTime(item.ends_at);byId('contentOrder').value=item.display_order||0;byId('contentSaveStatus').textContent='正在編輯：'+item.title;panel.querySelector('.content-editor').scrollIntoView({behavior:'smooth',block:'start'});};
          const renderList=()=>{
            const selected=currentItems();
            byId('siteContentListTitle').textContent=activeKind==='announcement'?'系統公告清單':'探索 Banner／活動清單';
            byId('siteContentCount').textContent=selected.length+' 筆內容';
            byId('contentImageField').style.display=activeKind==='announcement'?'none':'';
            byId('contentCtaField').style.display=activeKind==='announcement'?'none':'';
            byId('contentUrlField').style.display=activeKind==='announcement'?'none':'';byId('contentTargetField').style.display=byId('contentTarget').value==='selected'?'':'none';
            const rows=panel.querySelector('#siteContentRows');
            if(selected.length){const formatSchedule=value=>value?new Date(value).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'未設定';const publicationState=item=>{if(item.status!=='published')return item.status==='archived'?'已封存':'草稿';const now=Date.now(),start=item.starts_at?Date.parse(item.starts_at):null,end=item.ends_at?Date.parse(item.ends_at):null;if(start!==null&&start>now)return '待刊登';if(end!==null&&end<now)return '已下架';return '刊登中';};renderDataset(rows,selected.map(x=>({id:x.id,type:x.item_type,title:x.title,status:publicationState(x),target:x.target_type,starts_at:formatSchedule(x.starts_at),ends_at:formatSchedule(x.ends_at),updated_at:x.updated_at,body:x.body,image_url:x.image_url})),'site-content-'+activeKind);rows.querySelectorAll('tbody tr').forEach(tr=>{const btn=document.createElement('button');btn.className='secondary-button';btn.type='button';btn.textContent='編輯';btn.style.cssText='width:auto;min-height:30px;padding:0 10px';btn.addEventListener('click',()=>{const rowId=tr.cells[0]?.textContent?.trim();const item=selected.find(entry=>String(entry.id)===rowId);if(item)fill(item);});tr.lastElementChild.append(btn);});}
            else rows.innerHTML=activeKind==='announcement'?'<p class="muted">目前沒有系統公告。這裡只顯示系統公告，不會混入探索 Banner 或活動。</p>':'<p class="muted">目前沒有探索 Banner／活動。這裡只顯示 Banner 與活動內容，不會混入系統公告。</p>';
          };
          const setKind=kind=>{activeKind=kind;panel.querySelectorAll('[data-content-kind]').forEach(button=>button.classList.toggle('active',button.dataset.contentKind===kind));reset();renderList();};
          panel.querySelectorAll('[data-content-kind]').forEach(button=>button.addEventListener('click',()=>setKind(button.dataset.contentKind)));
          byId('contentReset').addEventListener('click',reset);
          byId('contentSave').addEventListener('click',async()=>{
            const status=byId('contentStatus').value;
            if(status==='published'&&!window.confirm('確定發布這筆內容？玩家端會依開始／結束刊登時間自動顯示與下架。'))return;
            const targetIds=Array.from(byId('contentTargetIds').selectedOptions).map(option=>option.value);if(byId('contentTarget').value==='selected'&&!targetIds.length){byId('contentSaveStatus').textContent='請至少選擇一位指定玩家。';byId('contentTargetIds').focus();return;}if(targetIds.length>500){byId('contentSaveStatus').textContent='指定玩家最多 500 位。';return;}const startsValue=byId('contentStartsAt').value,endsValue=byId('contentEndsAt').value;const startsAt=startsValue?new Date(startsValue+':00+08:00'):null,endsAt=endsValue?new Date(endsValue+':00+08:00'):null;if(status==='published'&&!startsValue){byId('contentSaveStatus').textContent='發布內容必須設定開始刊登時間。';byId('contentStartsAt').focus();return;}if(startsAt&&Number.isNaN(startsAt.getTime())){byId('contentSaveStatus').textContent='開始刊登時間格式錯誤。';return;}if(endsAt&&Number.isNaN(endsAt.getTime())){byId('contentSaveStatus').textContent='結束刊登時間格式錯誤。';return;}if(startsAt&&endsAt&&endsAt<=startsAt){byId('contentSaveStatus').textContent='結束刊登時間必須晚於開始刊登時間。';return;}
            const item={id:byId('contentEditId').value||undefined,item_type:editingItemType||(activeKind==='announcement'?'system_announcement':'explore_banner'),title:byId('contentTitle').value,body:byId('contentBody').value,image_url:activeKind==='announcement'?'':byId('contentImage').value,cta_text:activeKind==='announcement'?'':byId('contentCta').value,cta_url:activeKind==='announcement'?'':byId('contentUrl').value,target_type:byId('contentTarget').value,target_user_ids:targetIds,status,starts_at:startsAt?startsAt.toISOString():null,ends_at:endsAt?endsAt.toISOString():null,display_order:Number(byId('contentOrder').value)||0};
            const statusBox=byId('contentSaveStatus'),button=byId('contentSave');button.disabled=true;statusBox.textContent='儲存中…';
            try{const {data:{session}}=await client.auth.getSession();const response=await fetch(DATA_URL,{method:'POST',headers:{'Content-Type':'application/json','apikey':SUPABASE_PUBLISHABLE_KEY,'Authorization':'Bearer '+session.access_token},body:JSON.stringify({action:'content_save',item})});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'儲存失敗');statusBox.textContent=status==='published'?'已發布':'草稿已儲存';loadModule('content.read');}catch(error){statusBox.textContent=error.message||'儲存失敗';}finally{button.disabled=false;}
          });
          const playerSelect=byId('contentTargetIds');playerSelect.innerHTML=targetPlayers.map(player=>'<option value="'+escapeHtml(player.id)+'">'+escapeHtml((player.nickname||player.handle||'未命名玩家')+' · '+(player.handle||player.id))+'</option>').join('');byId('contentTarget').addEventListener('change',()=>{byId('contentTargetField').style.display=byId('contentTarget').value==='selected'?'':'none';});byId('contentTargetSearch').addEventListener('input',()=>{const query=byId('contentTargetSearch').value.trim().toLocaleLowerCase();Array.from(playerSelect.options).forEach(option=>{option.hidden=!!query&&!option.textContent.toLocaleLowerCase().includes(query);});});
          renderList();
        };
        $('dataPanel').innerHTML='<p class="muted">公告、探索 Banner 與活動集中在同一個內容管理頁籤；事件目錄及主動訊息範本仍保留原有檢視功能。</p><div id="contentTabs"></div>';
        renderTabbedDatasets($('contentTabs'),[{label:'公告與探索 Banner',render:renderContentManager},{label:'事件目錄',rows:payload.event_catalog,name:'content-event-catalog'},{label:'訊息範本',rows:payload.message_templates,name:'content-message-templates'}]);
      } else if (action==='assets') {
        const imageUrl=SUPABASE_URL+'/functions/v1/admin-image-studio';
        const {data:{session:imageSession}}=await client.auth.getSession();
        const imageHeaders={'Content-Type':'application/json','apikey':SUPABASE_PUBLISHABLE_KEY,'Authorization':'Bearer '+imageSession.access_token};
        const imageResponse=await fetch(imageUrl,{method:'POST',headers:imageHeaders,body:JSON.stringify({action:'list'})});
        const studio=await imageResponse.json().catch(()=>({}));
        if(!imageResponse.ok)throw new Error(studio.error||'圖片工作台載入失敗');
        const templates=studio.templates||[], history=studio.history||[], canManageAssets=(activeContext?.permissions||[]).includes('assets.manage');
        const purposeNames={encounter_scene:'相遇場景',character_intro:'角色簡介',event_banner:'活動 Banner',character_portrait:'角色圖片',custom:'自訂'};
        const renderImageStudio=panel=>{panel.innerHTML='<div class="image-studio"><div class="glass" style="padding:18px;border-radius:15px;margin-bottom:16px"><p class="eyebrow">POYOZZ IMAGE STUDIO</p><h3 style="margin:4px 0 12px">圖片生成工作台</h3><p class="muted">模型供應商：'+escapeHtml(studio.provider||'OpenRouter')+'　·　生成模型路由：'+escapeHtml((studio.models||[]).join(' → '))+'</p><div id="imageTemplateButtons" style="display:flex;flex-wrap:wrap;gap:8px;margin:14px 0">'+templates.filter(t=>t.is_enabled).map(t=>'<button type="button" class="secondary-button" style="width:auto;padding:8px 12px" data-template="'+escapeHtml(t.template_key)+'">'+escapeHtml(t.display_name)+'</button>').join('')+'</div><label style="display:block;font-size:12px;margin:12px 0 6px">圖片提示詞（可自由修改）</label><textarea id="imagePrompt" '+(canManageAssets?'':'readonly')+' rows="11" style="width:100%;box-sizing:border-box;padding:14px;border:1px solid var(--line);border-radius:12px;background:#fff;color:var(--ink);font:inherit;line-height:1.7" placeholder="選擇預設提示詞，或直接輸入完整提示詞"></textarea><div id="templateEditor" style="display:none;margin-top:10px"><button id="saveImageTemplate" '+(canManageAssets?'':'disabled')+' type="button" class="secondary-button" style="width:auto">儲存目前模板修改</button><span id="templateSaveStatus" class="muted" style="margin-left:8px"></span></div><div style="display:flex;flex-wrap:wrap;gap:14px;align-items:end;margin-top:14px"><label style="font-size:12px">圖片用途<select id="imagePurpose" class="admin-search"><option value="encounter_scene">相遇場景</option><option value="character_intro">角色簡介</option><option value="event_banner">活動 Banner</option><option value="character_portrait">角色圖片</option><option value="custom">自訂</option></select></label><label style="font-size:12px">比例<select id="imageRatio" class="admin-search"><option>1:1</option><option selected>3:4</option><option>4:3</option><option>9:16</option><option>16:9</option><option>2:3</option><option>3:2</option><option value="custom">自訂尺寸</option></select></label><label id="imageCustomSize" style="display:none;font-size:12px">自訂寬 × 高<div style="display:flex;gap:6px"><input id="imageWidth" class="admin-search" type="number" min="256" max="4096" value="1024" style="width:100px"><input id="imageHeight" class="admin-search" type="number" min="256" max="4096" value="1536" style="width:100px"></div></label><button id="generateAdminImage" '+(canManageAssets?'':'disabled title="目前帳號只有素材檢視權限"')+' type="button" class="primary-button" style="width:auto;padding:0 24px">生成圖片</button></div><p class="muted" style="font-size:11px;margin-top:8px">自訂尺寸會依 GPT Image 尺寸規格直接送出實際像素；寬高須為 16 的倍數、256–4096 px，長短邊比例最多 3:1。</p><p id="imageGenerationStatus" class="muted" aria-live="polite" style="margin-top:12px"></p></div><div class="section-heading"><div><p class="eyebrow">GENERATION HISTORY</p><h3>生成紀錄</h3></div><span class="section-note">每張圖片獨立記錄成本與時間</span></div><div id="imageHistory" class="summary-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))"></div></div>';
        const promptBox=$('imagePrompt'), statusBox=$('imageGenerationStatus');
        let selectedTemplate=null;
        const renderHistory=items=>{$('imageHistory').innerHTML=items.map(item=>'<article class="summary-card glass" style="min-height:0;padding:12px"><div style="height:190px;border-radius:10px;overflow:hidden;background:#eee">'+(item.image_url?'<img src="'+escapeHtml(item.image_url)+'" alt="生成圖片" style="width:100%;height:100%;object-fit:cover">':'<div style="padding:20px">生成失敗</div>')+'</div><strong style="font-size:13px;margin:10px 0 4px">'+escapeHtml(purposeNames[item.purpose]||item.purpose)+'</strong><small>模型：'+escapeHtml(item.model)+'</small><small>花費：'+(item.cost_usd==null?'待確認':'$'+Number(item.cost_usd).toFixed(6)+' USD')+'</small><small>生成時間：'+escapeHtml(item.created_at||'')+'</small><small>尺寸比例：'+escapeHtml(item.aspect_ratio||'')+(item.width&&item.height?'（'+item.width+' × '+item.height+'）':'')+'</small><small>生成耗時：'+(item.duration_ms==null?'未提供':(Number(item.duration_ms)/1000).toFixed(1)+' 秒')+'</small><small>狀態：'+escapeHtml(item.status||'')+'</small><details style="margin-top:8px"><summary style="cursor:pointer;font-size:12px">查看提示詞</summary><p style="white-space:pre-wrap;font-size:11px;line-height:1.5">'+escapeHtml(item.prompt_text||'')+'</p></details></article>').join('')||'<p class="muted">尚無生成紀錄。</p>'};
        renderHistory(history);
        $('imageTemplateButtons').querySelectorAll('[data-template]').forEach(button=>button.addEventListener('click',()=>{selectedTemplate=templates.find(t=>t.template_key===button.dataset.template)||null;promptBox.value=selectedTemplate?.prompt_text||'';$('imagePurpose').value=selectedTemplate?.template_key||'custom';$('templateEditor').style.display=selectedTemplate?'block':'none';$('templateSaveStatus').textContent='修改後可儲存為新的預設模板。'}));
        $('imageRatio').addEventListener('change',()=>{$('imageCustomSize').style.display=$('imageRatio').value==='custom'?'block':'none'});
        $('saveImageTemplate').addEventListener('click',async()=>{if(!selectedTemplate)return;const result=await fetch(imageUrl,{method:'POST',headers:imageHeaders,body:JSON.stringify({action:'save_template',template_key:selectedTemplate.template_key,prompt_text:promptBox.value})});const saved=await result.json().catch(()=>({}));$('templateSaveStatus').textContent=result.ok?'模板已儲存 · v'+saved.version:'儲存失敗';});
        $('generateAdminImage').addEventListener('click',async()=>{const button=$('generateAdminImage');if(!promptBox.value.trim()){statusBox.textContent='請先輸入提示詞。';return}button.disabled=true;statusBox.textContent='正在呼叫圖片模型，請稍候…';try{const ratio=$('imageRatio').value;const body={action:'generate',purpose:$('imagePurpose').value,prompt_text:promptBox.value,aspect_ratio:ratio};if(ratio==='custom'){body.width=Number($('imageWidth').value);body.height=Number($('imageHeight').value)}const result=await fetch(imageUrl,{method:'POST',headers:imageHeaders,body:JSON.stringify(body)});const data=await result.json().catch(()=>({}));if(!result.ok)throw new Error(data.error||'生成失敗');statusBox.textContent='生成完成 · '+data.model+' · '+(data.cost_usd==null?'成本待確認':'$'+Number(data.cost_usd).toFixed(6)+' USD');const refreshed=await fetch(imageUrl,{method:'POST',headers:imageHeaders,body:JSON.stringify({action:'list'})});const next=await refreshed.json();renderHistory(next.history||[])}catch(error){statusBox.textContent=error.message||'生成失敗'}finally{button.disabled=false}});
        };
        $('dataPanel').innerHTML='<p class="muted">素材清理與生成圖片分開管理；玩家私有圖片不會在此公開。</p><div id="assetTabs"></div>';
        renderTabbedDatasets($('assetTabs'),[
          {label:'角色素材清理',rows:payload.character_cleanup_jobs,name:'asset-character-cleanup'},
          {label:'聊天儲存刪除',rows:payload.chat_storage_jobs,name:'asset-chat-storage'},
          {label:'圖片生成工作台',render:renderImageStudio}
        ]);
            } else if (action==='system') {
        $('dataPanel').innerHTML='<p class="muted">系統設定目前為唯讀檢視；尚未開放直接修改服務設定或功能開關。</p><div id="systemTabs"></div>';
        renderTabbedDatasets($('systemTabs'),[{label:'每日簽到',rows:payload.daily_checkin,name:'system-daily-checkin'},{label:'測試購買',rows:payload.test_purchase,name:'system-test-purchase'},{label:'帳號刪除保護',rows:payload.account_deletion,name:'system-account-deletion'}]);
      } else if (action==='wallet') {
        $('dataPanel').innerHTML='<p class="muted">錢包帳戶及異動已附上玩家暱稱／帳號，搜尋可輸入玩家 ID、暱稱或帳號。此頁目前唯讀，不會直接修改餘額。</p><div id="walletTabs"></div>';
        renderTabbedDatasets($('walletTabs'),[{label:'錢包帳戶',rows:payload.accounts,name:'wallet-accounts'},{label:'鑽石／銀幣收入支出',rows:payload.transactions,name:'wallet-transactions'},{label:'測試儲值請求',rows:payload.test_requests,name:'wallet-test-requests'}]);
      } else if (action==='automation') {
        $('dataPanel').innerHTML='<div id="automationTabs"></div>';
        renderTabbedDatasets($('automationTabs'),[{label:'任務佇列',rows:payload.jobs,name:'automation-jobs'},{label:'事件目錄',rows:payload.events,name:'automation-events'},{label:'訊息範本',rows:payload.templates,name:'automation-templates'},{label:'好感度頻率',rows:payload.affection_frequency,name:'automation-affection'},{label:'人格頻率',rows:payload.personality_frequency,name:'automation-personality'}]);
      } else if (action==='chats') {
        $('dataPanel').innerHTML='<p class="muted">隱私保護：此模組只顯示聊天室中繼資料與錯誤事件，不讀取玩家與角色的對話正文。</p><div id="chatTabs"></div>';
        renderTabbedDatasets($('chatTabs'),[{label:'聊天室狀態',rows:payload.sessions,name:'chat-sessions'},{label:'回合事件',rows:payload.turn_events,name:'chat-turn-events'},{label:'生成失敗',rows:payload.generation_failures,name:'chat-generation-failures'}]);
      } else {
        renderDataset($('dataPanel'),payload.rows,title);
      }
      $('dataStatus').textContent = action === 'ai'
        ? '近 14 日 '+Number(payload.summary?.generation_count || 0).toLocaleString()+' 筆 · 顯示最近 '+(payload.rows?.length || 0)+' 筆'
        : action === 'payments'
          ? '已載入 · '+(payload.test_purchase_requests?.length || 0)+' 筆測試請求（非實際收款）'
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
})()
