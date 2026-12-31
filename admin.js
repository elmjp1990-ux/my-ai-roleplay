'use strict';
(() => {
  const SUPABASE_URL = 'https://ouyewoagbmtqehbofrje.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_MyTDqAKNTkK4zo7eap8gZA_ZGozHRMd';
  const FUNCTION_URL = SUPABASE_URL + '/functions/v1/admin-context';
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

  function renderModules(permissions) {
    const allowed = new Set(permissions || []);
    const visible = modules.filter(item => allowed.has(item.key));
    $('adminNav').innerHTML = visible.map((item,index) =>
      '<button class="nav-item'+(index===0?' active':'')+'" type="button" data-module="'+item.key+'"><span class="nav-symbol">'+item.symbol+'</span><span>'+item.title+'</span></button>'
    ).join('');
    $('moduleGrid').innerHTML = visible.map(item =>
      '<article class="module-card"><div class="module-top"><span class="module-symbol">'+item.symbol+'</span><span class="module-status">建置中</span></div><h3>'+item.title+'</h3><p>'+item.description+'</p></article>'
    ).join('') || '<div class="module-card"><h3>目前沒有可顯示的管理模組</h3><p>請聯絡超級管理員確認授權。</p></div>';
    $('adminNav').querySelectorAll('[data-module]').forEach(button => button.addEventListener('click', () => {
      $('adminNav').querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item === button));
      const selected = modules.find(item => item.key === button.dataset.module);
      $('pageHeading').textContent = selected?.title || '管理總覽';
      const target = $('moduleGrid').querySelectorAll('.module-card');
      target.forEach(card => card.classList.toggle('selected', card.querySelector('h3')?.textContent === selected?.title));
      $('welcomeRow')?.scrollIntoView?.({behavior:'smooth',block:'start'});
    }));
  }

  function showDenied(user) {
    $('deniedEmail').textContent = user?.email || '已登入帳號';
    show('deniedView');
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
