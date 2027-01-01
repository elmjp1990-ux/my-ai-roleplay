
'use strict';

  const runtimeConfig = window.POYOZZ_RUNTIME_CONFIG;
  if (!runtimeConfig?.supabaseUrl || !runtimeConfig?.supabasePublishableKey) {
    throw new Error('POYOZZ runtime environment is not configured.');
  }
  const SUPABASE_URL = runtimeConfig.supabaseUrl;
  const SUPABASE_ANON_KEY = runtimeConfig.supabasePublishableKey;
  window.POYOZZ_ENVIRONMENT = runtimeConfig.environment;

  if (!window.mySupabase) {
    window.mySupabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }

  /*
   * Supabase Auth 與 PersonaX 本機 UI 狀態的唯一同步入口。
   * 不直接改 DOM，也絕對不刪除 #modal。
   */
  const USER_SESSIONS_KEY_PREFIX = 'personax-chat-sessions-v1:';
  const USER_DELETED_CHAT_TOMBSTONES_KEY_PREFIX = 'personax-deleted-chat-tombstones-v1:';

  // Local tombstones prevent a stale in-flight cloud sync or another tab from
  // rehydrating a chat after the server has accepted its deletion.
  function readDeletedChatTombstones(uid) {
    if (!uid) return {sessions:{},groups:{}};
    try {
      const value = JSON.parse(localStorage.getItem(USER_DELETED_CHAT_TOMBSTONES_KEY_PREFIX + uid) || '{}');
      const clean = {sessions:{},groups:{}};
      for (const kind of ['sessions','groups']) {
        const source = value?.[kind] && typeof value[kind] === 'object' ? value[kind] : {};
        for (const [id, at] of Object.entries(source)) {
          if (isUuid(id) && Number.isFinite(Number(at)) && Number(at) > 0) clean[kind][id] = Number(at);
        }
      }
      return clean;
    } catch (_) {
      return {sessions:{},groups:{}};
    }
  }

  function markDeletedChatTombstone(uid, kind, resourceId) {
    if (!uid || !['sessions','groups'].includes(kind) || !isUuid(resourceId)) return false;
    try {
      const tombstones = readDeletedChatTombstones(uid);
      tombstones[kind][resourceId] = Date.now();
      localStorage.setItem(USER_DELETED_CHAT_TOMBSTONES_KEY_PREFIX + uid, JSON.stringify(tombstones));
      return true;
    } catch (error) {
      console.warn('刪除聊天室的本機同步標記保存失敗：', error);
      return false;
    }
  }

  function filterDeletedChatSessions(uid, sessions) {
    const deleted = readDeletedChatTombstones(uid).sessions;
    return Object.fromEntries(Object.entries(sessions || {}).filter(([id]) => !deleted[id]));
  }

  function cacheSessionsForUser(uid) {
    if (!uid || typeof state === 'undefined') return;
    try {
      localStorage.setItem(USER_SESSIONS_KEY_PREFIX + uid, JSON.stringify(compactSessionsForLocalStorage(state.sessions || {})));
    } catch (error) {
      console.warn('聊天本機備份失敗：', error);
    }
  }

  function restoreSessionsForUser(uid) {
    if (!uid) return {};
    try {
      const saved = JSON.parse(localStorage.getItem(USER_SESSIONS_KEY_PREFIX + uid) || '{}');
      return saved && typeof saved === 'object' && !Array.isArray(saved)
        ? Object.fromEntries(Object.entries(filterDeletedChatSessions(uid, saved)).map(([id, session]) =>
            [id, compactCloudSessionForLocalStorage(session)]
          ))
        : {};
    } catch (_) {
      return {};
    }
  }

  function isolateSessionsForUser(nextUid) {
    const previousUid = state.account?.uid || null;
    if (previousUid === nextUid && nextUid) return;

    // 先把上一個帳號的聊天存入該 UID 專屬的本機區域，再切換到新帳號的聊天。
    if (previousUid) cacheSessionsForUser(previousUid);
    state.sessions = nextUid ? restoreSessionsForUser(nextUid) : {};
    // 舊聊天可能附帶只為該帳號載入的私密角色快照，不可留給下一個帳號。
    state.characters = state.characters.filter(character =>
      !character.cloudSnapshotOnly &&
      (character.visibility !== 'private' || character.authorId === nextUid)
    );
    if (route?.page === 'conversation') route = {page:'home'};
  }

  function syncSupabaseUser(user) {
    if (typeof state === 'undefined') {
      window.__pendingSupabaseUser = user || null;
      return;
    }

    if (!user) {
      isolateSessionsForUser(null);
      pendingDeletionWalletSyncUid = null;
      state.signedIn = false;
      state.account = null;
      persist();
      void loadPublicSupabaseCharacters();
      if (route?.page !== 'citymap') render();
      else refreshCityMapWalletHeader();
      return;
    }

    isolateSessionsForUser(user.id);
    const metadata = user.user_metadata || {};
    const previous =
      state.account?.uid === user.id ? state.account : {};
    const wasPendingDeletion = previous.accountDeletionPending === true;
    const nickname =
      metadata.full_name ||
      metadata.name ||
      metadata.user_name ||
      user.email?.split('@')[0] ||
      'PersonaX 使用者';

    // profiles.avatar_url 才是使用者在 PersonaX 編輯後的主頭像來源。
    // OAuth metadata 可能仍保留 Google 舊頭像，不能在登入初始 render 覆蓋已同步的頭像。
    // 登入初始階段不顯示 OAuth 的 Google 頭像，也不信任舊快取作為最新頭像。
    // 先用預設字母頭像，等 profiles.avatar_url 讀回後再顯示 PersonaX 主頭像。
    const avatarUrl = '';

    state.account = {
      ...previous,
      uid: user.id,
      nickname,
      email: user.email || previous.email || '',
      avatar: avatarUrl,
      profileReady: false,
      bio: previous.bio || '',
      diamonds: Number(
        metadata.diamonds ??
        previous.diamonds ??
        0
      ),
      silver: Number(
        metadata.silver ??
        previous.silver ??
        0
      ),
      imageGenerationVouchers: previous.uid === user.id ? Number(previous.imageGenerationVouchers || 0) : 0,
      // Membership is server-authoritative; never trust OAuth/user metadata.
      member: 'free'
    };
    state.signedIn = true;

    // 本機記錄為待刪除時，先暫緩顯示狀態視窗，等資料庫確認並讀完真實錢包。
    if (wasPendingDeletion) pendingDeletionWalletSyncUid = user.id;

    persist();
    // 真實會員資料與錢包由資料庫載入；不可把 user_metadata 當成正式餘額。
    void loadSupabaseProfileAndWallet(user);
    void loadPublicSupabaseCharacters();
    void loadSupabaseCharacters(user);
      void loadCloudChatSessions(user);

    // OAuth 返回後，不要把使用者留在登入遮罩；回到登入前想去的頁面。
    const next = localStorage.getItem('personaX_login_next');
    localStorage.removeItem('personaX_login_next');

    if (next) {
      try {
        const parsed = JSON.parse(next);
        if (parsed && parsed.page) {
          go(parsed, true);
          return;
        }
      } catch (_) {}
    }

    // 若目前還停在登入遮罩，直接關閉它；否則只重新渲染帳號區。
    if (route?.overlay?.name === 'login') {
      const cleanRoute = {...route};
      delete cleanRoute.overlay;
      go(cleanRoute, true);
    } else {
      if (route?.page !== 'citymap') render();
    }
  }

  // 從 Supabase Database 讀取真正的會員資料與錢包餘額。
  // 表名與欄位依目前提供的資料庫截圖：profiles / wallet_accounts。
  async function loadSupabaseProfileAndWallet(user, throwOnError = false) {
    if (!user?.id || !window.mySupabase) return;
    const client = window.mySupabase;

    let syncStage = '檢查帳號狀態';
    try {
      // 先檢查後端帳號刪除期限；待刪除帳號只能取消申請，不能繼續使用功能。
      const { data: deletionData, error: deletionError } = await client.rpc(
        'get_account_deletion_status'
      );
      if (deletionError) throw new Error('讀取帳號刪除狀態失敗：' + deletionError.message);
      const deletionStatus = Array.isArray(deletionData) ? deletionData[0] : deletionData;
      if (deletionStatus?.is_pending) {
        if (state.account?.uid !== user.id) return;

        // 待刪除帳號仍讀取既有錢包餘額；只 SELECT，不初始化或補發銀幣。
        const { data: pendingWallet, error: pendingWalletError } = await client
          .from('wallet_accounts')
          .select('diamonds, silver_coins')
          .eq('user_id', user.id)
          .maybeSingle();

        state.account = {
          ...state.account,
          accountDeletionPending: true,
          deletionRequestedAt: deletionStatus.requested_at || state.account.deletionRequestedAt || null,
          deletionScheduledFor: deletionStatus.scheduled_for
        };
        if (!pendingWalletError && pendingWallet) {
          // 先取得資料庫餘額，才允許 render() 顯示待刪除狀態視窗。
          pendingDeletionWalletSyncUid = null;
        }
        if (pendingWalletError) {
          console.error('讀取待刪除帳號錢包失敗：', pendingWalletError);
          toast('帳號仍在待刪除狀態，但錢包餘額讀取失敗；尚未修改或補發銀幣。');
        } else if (pendingWallet) {
          state.account.diamonds = Number(pendingWallet.diamonds ?? 0);
          state.account.silver = Number(pendingWallet.silver_coins ?? 0);
        } else {
          console.warn('待刪除帳號找不到既有 wallet_accounts 資料；未自動建立錢包。');
          toast('找不到此帳號的既有錢包資料，系統沒有自動補發銀幣。');
        }

        state.signedIn = true;
        persist();
        if (route?.page !== 'citymap') render();
        else refreshCityMapWalletHeader();
        if (!state.account.accountDeletionModalDismissed &&
            route?.overlay?.name !== 'account-deletion-pending') {
          openModal('account-deletion-pending', {
            requestedAt: deletionStatus.requested_at || state.account.deletionRequestedAt,
            scheduledFor: deletionStatus.scheduled_for
          });
        }
        return;
      }
      if (state.account?.uid === user.id) {
        delete state.account.accountDeletionPending;
        delete state.account.deletionScheduledFor;
      }
      // 資料庫確認帳號不在待刪除期後，解除視窗等待；正常錢包同步完成後才會重新 render。
      if (pendingDeletionWalletSyncUid === user.id) {
        pendingDeletionWalletSyncUid = null;
      }

      syncStage = '讀取公開會員資料';
      let { data: profile, error: profileError } = await client
        .from('profiles')
        .select('id, handle, nickname, avatar_url, bio, follower_count')
        .eq('id', user.id)
        .maybeSingle();

      if (profileError) throw new Error('讀取 profiles 失敗：' + profileError.message);

      if (!profile) {
        syncStage = '建立會員資料';
        const metadata = user.user_metadata || {};
        const baseName = metadata.full_name || metadata.name ||
          metadata.user_name || user.email?.split('@')[0] || 'PersonaX 使用者';
        const handle = 'user_' + user.id.replace(/-/g, '').slice(0, 12);
        const result = await client.rpc('save_my_profile', {
          p_handle: handle,
          p_nickname: String(baseName).slice(0, 25),
          p_avatar_url: metadata.avatar_url || metadata.picture || null,
          p_bio: '',
          p_birthdate: null,
          p_persona_presets: []
        });
        if (result.error) throw new Error('建立 profiles 失敗：' + result.error.message);
        profile = result.data;
      }

      // 私密欄位只透過依 auth.uid() 限定的 RPC 讀取，避免公開 profiles 查詢暴露生日／人設。
      syncStage = '讀取個人專屬資料';
      const { data: privateProfileData, error: privateProfileError } = await client.rpc(
        'get_my_private_profile_data'
      );
      if (privateProfileError) {
        throw new Error('讀取個人專屬資料失敗：' + privateProfileError.message);
      }
      const privateProfile = privateProfileData && typeof privateProfileData === 'object'
        ? privateProfileData : {};

      // 安全初始化：由資料庫依 auth.uid() 建立新錢包（0 鑽石、100 銀幣），
      // 舊會員則保留原餘額。前端不再直接 INSERT/UPSERT wallet_accounts。
      syncStage = '初始化錢包';
      const { data: walletData, error: walletError } = await client.rpc(
        'ensure_wallet_account'
      );
      if (walletError) {
        throw new Error(
          '初始化錢包失敗：' + walletError.message +
          '。請確認已在 Supabase 建立 public.ensure_wallet_account() 函式。'
        );
      }

      const walletRow = Array.isArray(walletData) ? walletData[0] : walletData;
      if (!walletRow || walletRow.diamonds == null || walletRow.silver_coins == null) {
        throw new Error('錢包初始化函式沒有回傳有效的鑽石與銀幣餘額。');
      }
      let imageGenerationVouchers = Number(state.account?.imageGenerationVouchers || 0);
      const { data: imageVoucherBalance, error: imageVoucherBalanceError } = await client.rpc(
        'get_my_image_generation_voucher_balance'
      );
      if (imageVoucherBalanceError) {
        console.warn('圖片生成券餘額同步失敗：', imageVoucherBalanceError.message);
      } else {
        imageGenerationVouchers = Math.max(0, Number(imageVoucherBalance || 0));
      }

      const { data: topupTotalRow, error: topupTotalError } = await client
        .from('user_topup_totals')
        .select('total_twd')
        .eq('user_id', user.id)
        .maybeSingle();
      if (topupTotalError) throw new Error('讀取累積儲值金額失敗：' + topupTotalError.message);

      // 避免較早發出的請求覆蓋另一個已登入帳號。
      syncStage = '更新登入狀態';
      if (state.account?.uid !== user.id) return;
      state.account = {
        ...state.account,
        nickname: profile.nickname || state.account.nickname,
        handle: profile.handle || '',
        avatar: profile.avatar_url || '',
        profileReady: true,
        bio: profile.bio || '',
        member: privateProfile.membership_tier === 'monthly' &&
          (!privateProfile.membership_expires_at || new Date(privateProfile.membership_expires_at).getTime() > Date.now())
          ? 'monthly' : 'free',
        membershipExpiresAt: privateProfile.membership_expires_at || '',
        birthdate: privateProfile.birthdate || '',
        personas: Array.isArray(privateProfile.persona_presets) ? privateProfile.persona_presets : [],
        diamonds: Number(walletRow.diamonds ?? 0),
        silver: Number(walletRow.silver_coins ?? 0),
        imageGenerationVouchers,
        totalTopupTwd: Number(topupTotalRow?.total_twd || 0)
      };
      state.signedIn = true;
      persist();
      if (route?.page !== 'citymap') render();
      else refreshCityMapWalletHeader();
    } catch (error) {
      console.error('PersonaX 資料庫同步失敗（階段：' + syncStage + '）：', error);
      // 取消申請後的刷新由呼叫端顯示專屬訊息；一般登入流程仍使用原本提示。
      if (throwOnError) throw error;
      if (state.account?.uid === user.id) {
        const detail = String(error?.message || '未知錯誤').replace(/\s+/g, ' ').slice(0, 180);
        toast('已登入，但同步在「' + syncStage + '」階段失敗：' + detail);
      }
    }
  }

  // 探索頁公開角色獨立於登入帳號載入，訪客也能看見。
  // 每次登入／登出都以雲端公開清單為準，避免沿用前一個帳號的過期本機資料。
  const publicCharacterPageSize = window.PoyozzListPagination.pageSize('explore');
  let publicCharacterRowsCache = new Map();
  let publicCharacterRowsCacheAt = 0;
  let publicCharacterRowsCacheVersion = 0;
  let publicCharacterRowsInflight = new Map();
  let publicCharacterListPager = {
    ...window.PoyozzListPagination.createState('explore'),
    ownerUid:null
  };
  function invalidatePublicCharacterRowsCache() {
    publicCharacterRowsCacheVersion += 1;
    publicCharacterRowsCache.clear();
    publicCharacterRowsCacheAt = 0;
    publicCharacterRowsInflight.clear();
    publicCharacterListPager.observer?.disconnect();
    gridObserver?.disconnect();
    publicCharacterListPager = {
      ...window.PoyozzListPagination.createState('explore'),
      ownerUid:state.account?.uid||null
    };
    window.__poyozzExploreHasMore = true;
  }
  async function loadPublicCharacterRows(offset=0) {
    const client = window.mySupabase;
    if (!client) return [];
    const version = publicCharacterRowsCacheVersion;
    const querySignature=JSON.stringify({
      filter,popularPeriod,search:search.trim(),exploreTags:[...exploreTags].sort(),
      ownerUid:state.account?.uid||null
    });
    const cacheKey=querySignature+':'+String(offset);
    if(publicCharacterRowsCacheAt&&Date.now()-publicCharacterRowsCacheAt<30000&&publicCharacterRowsCache.has(cacheKey)){
      return publicCharacterRowsCache.get(cacheKey);
    }
    if(publicCharacterRowsInflight.has(cacheKey))return publicCharacterRowsInflight.get(cacheKey);
    const request=(async()=>{
      const columns='id, author_id, creator_display_name, account_is_archived, name, gender, age, avatar_url, avatar_video_path, is_nsfw, visibility, review_status, intro, race, style, tags, created_at, first_published_at, latest_eligible';
      const legacyColumns='id, author_id, name, gender, age, avatar_url, avatar_video_path, is_nsfw, visibility, review_status, intro, race, style, tags, created_at, first_published_at, latest_eligible';
      const archiveColumnsMissing=error=>/creator_display_name|account_is_archived/i.test(String(error?.message||''));
      let rows=[];
      if(filter==='popular'){
        const {data:ranked,error:rankingError}=await client.rpc('get_public_character_leaderboard',{
          p_period:popularPeriod,
          p_limit:publicCharacterPageSize,
          p_offset:offset,
          p_tags:exploreTags.length?exploreTags:null,
          p_search:search.trim()||null
        });
        if(rankingError)throw new Error('讀取熱門排行失敗：'+rankingError.message);
        const ranking=Array.isArray(ranked)?ranked:[];
        const ids=ranking.map(row=>row.character_id).filter(isUuid);
        for(const row of ranking){
          if(!isUuid(row.character_id))continue;
          const count=Number(row.turn_count);
          if(!Number.isSafeInteger(count)||count<0)continue;
          if(popularPeriod==='all')characterTurnCountCache.set(row.character_id,count);
          else characterPeriodTurnCountCache.set(popularPeriod+':'+row.character_id,count);
        }
        if(ids.length){
          const fetchByColumns=(selectColumns,includeArchiveProjection=true)=>{
            let query=client.from('characters').select(selectColumns)
              .in('id',ids).eq('visibility','public').is('deleted_at',null);
            // Legacy projection fallback relies on the public RLS policy, which
            // already excludes archived accounts; do not filter on the missing column.
            if(includeArchiveProjection)query=query.eq('account_is_archived',false);
            return query;
          };
          let result=await fetchByColumns(columns);
          if(result.error&&archiveColumnsMissing(result.error))result=await fetchByColumns(legacyColumns,false);
          const {data,error}=result;
          if(error)throw new Error(error.message);
          const byId=new Map((Array.isArray(data)?data:[]).map(row=>[row.id,row]));
          rows=ids.map(id=>byId.get(id)).filter(Boolean);
        }
      } else {
        const fetchPage=(selectColumns,includeArchiveProjection=true)=>{
          let query=client.from('characters').select(selectColumns)
            .eq('visibility','public').is('deleted_at',null);
          // The legacy projection is safe because public RLS excludes archived
          // accounts; avoid referencing the unavailable generated projection.
          if(includeArchiveProjection)query=query.eq('account_is_archived',false);
          if(filter==='male'||filter==='female')query=query.eq('gender',filter);
          if(filter==='latest'){
            const latestSince=new Date(Date.now()-DAY).toISOString();
            query=query.gte('first_published_at',latestSince);
          }
          if(exploreTags.length)query=query.filter('tags','cs',JSON.stringify(exploreTags));
          return query.order('first_published_at',{ascending:false,nullsFirst:false})
            .order('id',{ascending:false}).range(offset,offset+publicCharacterPageSize-1);
        };
        let result=await fetchPage(columns);
        if(result.error&&archiveColumnsMissing(result.error))result=await fetchPage(legacyColumns,false);
        const {data,error}=result;
        if(error)throw new Error(error.message);
        rows=Array.isArray(data)?data:[];
      }
      if(version===publicCharacterRowsCacheVersion){
        publicCharacterRowsCache.set(cacheKey,rows);
        publicCharacterRowsCacheAt=Date.now();
      }
      return rows;
    })();
    publicCharacterRowsInflight.set(cacheKey,request);
    try{return await request;}
    finally{if(publicCharacterRowsInflight.get(cacheKey)===request)publicCharacterRowsInflight.delete(cacheKey);}
  }
  function mapPublicCharacterRow(row){
          const cachedPublic=state.characters.find(character=>character.id===row.id&&character.cloudPublic===true);
          const ownerLocal=state.characters.find(character=>character.id===row.id&&character.authorId===row.author_id&&character.authorId===state.account?.uid);
          return {
            id:row.id,name:row.name||'未命名角色',gender:row.gender||'ambiguous',
            age:row.age==null?'':String(row.age),
            image:ownerLocal?.image||cachedPublic?.image||row.avatar_url||'',
            primaryIllustrationPath:ownerLocal?.primaryIllustrationPath||cachedPublic?.primaryIllustrationPath||'',
            galleryIllustrations:ownerLocal?.galleryIllustrations||cachedPublic?.galleryIllustrations||[],
            publicIllustrationsLoaded:ownerLocal?.publicIllustrationsLoaded===true||cachedPublic?.publicIllustrationsLoaded===true,
            avatarVideoPath:row.avatar_video_path||'',visibility:'public',
            reviewStatus:row.review_status,intro:row.intro||'',
            worldBackground:ownerLocal?.worldBackground||ownerLocal?.world||cachedPublic?.worldBackground||cachedPublic?.world||row.intro||'',
            opening:ownerLocal?.opening||cachedPublic?.opening||'',race:row.race||'',
            privateInfo:'',style:row.style||'',personalityProfile:normalizePersonalityProfile({}),
            ...((ownerLocal&&Object.prototype.hasOwnProperty.call(ownerLocal,'phoneSettings'))||(cachedPublic&&Object.prototype.hasOwnProperty.call(cachedPublic,'phoneSettings'))?{phoneSettings:ownerLocal?.phoneSettings??cachedPublic?.phoneSettings??{}}:{}),
            ...((ownerLocal&&Object.prototype.hasOwnProperty.call(ownerLocal,'nsfwWorkplaceWarning'))||(cachedPublic&&Object.prototype.hasOwnProperty.call(cachedPublic,'nsfwWorkplaceWarning'))?{nsfwWorkplaceWarning:(ownerLocal?.nsfwWorkplaceWarning??cachedPublic?.nsfwWorkplaceWarning)===true}:{}),
            isNSFW:row.is_nsfw===true,tags:normalizeCharacterTagsForRead(row.tags),
            authorId:row.author_id,creatorDisplayName:row.creator_display_name||'',accountArchivedAt:row.account_is_archived===true,owner:state.account?.uid===row.author_id,
            chats:'0',users:null,createdAt:row.created_at?new Date(row.created_at).getTime():0,
            firstPublishedAt:row.first_published_at?new Date(row.first_published_at).getTime():null,
            latestEligible:row.latest_eligible!==false,rightsConfirmed:false,cloudPublic:true
          };
  }
  window.mapPublicCharacterRow=mapPublicCharacterRow;
  async function loadPublicAuthorCharacterPage(authorId,offset=0){
    const client=window.mySupabase;
    if(!client||!isUuid(authorId))return {items:[],hasMore:false};
    const pageSize=window.PoyozzListPagination.pageSize('authorCharacters');
    const selectAuthorPage=selectColumns=>client.from('characters')
      .select(selectColumns)
      .eq('author_id',authorId).eq('visibility','public').eq('account_is_archived',false).is('deleted_at',null)
      .order('first_published_at',{ascending:false,nullsFirst:false})
      .order('id',{ascending:false}).range(offset,offset+pageSize-1);
    const modernColumns='id,author_id,creator_display_name,account_is_archived,name,gender,age,avatar_url,avatar_video_path,is_nsfw,visibility,review_status,intro,race,style,tags,created_at,first_published_at,latest_eligible';
    const legacyColumns='id,author_id,name,gender,age,avatar_url,avatar_video_path,is_nsfw,visibility,review_status,intro,race,style,tags,created_at,first_published_at,latest_eligible';
    let result=await selectAuthorPage(modernColumns);
    if(result.error&&/creator_display_name|account_is_archived/i.test(String(result.error.message||'')))result=await selectAuthorPage(legacyColumns);
    const {data,error}=result;
    if(error)throw new Error(error.message);
    const rows=Array.isArray(data)?data:[];
    const items=rows.map(mapPublicCharacterRow);
    state.characters=window.PoyozzListPagination.mergeUnique(state.characters,items,character=>character.id);
    return {items,hasMore:rows.length===pageSize};
  }
  async function loadPublicAuthorLatestCharacters(authorIds=[]){
    const client=window.mySupabase,result=new Map();
    const ids=[...new Set((authorIds||[]).filter(Boolean))];
    if(!client||!ids.length)return result;
    for(let offset=0;offset<ids.length;offset+=10){
      const batch=ids.slice(offset,offset+10);
      const {data,error}=await client.rpc('get_public_author_latest_characters',{p_author_ids:batch});
      if(error)throw new Error('讀取作者最新公開角色失敗：'+error.message);
      const grouped=new Map();
      for(const row of data||[]){
        if(!row.author_id||!row.character_data)continue;
        const rows=grouped.get(row.author_id)||[];
        rows.push(row.character_data);grouped.set(row.author_id,rows);
      }
      for(const authorId of batch){
        const rows=grouped.get(authorId)||[];
        const items=rows.slice(0,4).map(mapPublicCharacterRow);
        state.characters=window.PoyozzListPagination.mergeUnique(state.characters,items,character=>character.id);
        result.set(authorId,{items,hasMore:rows.length>4});
      }
    }
    return result;
  }
  let publicCharactersLoadPromise = null;
  function loadPublicSupabaseCharacters(options={}) {
    const loadMore=options.loadMore===true;
    const characterId=options.characterId||null;
    if(characterId)return loadPublicSupabaseCharactersImpl({characterId});
    if(publicCharactersLoadPromise)return publicCharactersLoadPromise;
    publicCharactersLoadPromise=loadPublicSupabaseCharactersImpl({loadMore})
      .finally(()=>{publicCharactersLoadPromise=null;});
    return publicCharactersLoadPromise;
  }
  async function loadPublicSupabaseCharactersImpl({loadMore=false,characterId=null}={}) {
    const client=window.mySupabase;
    if(!client)return;
    const pager=publicCharacterListPager;
    if(!characterId&&(pager.loading||(loadMore&&!pager.hasMore)))return;
    if(!characterId&&!loadMore){
      pager.observer?.disconnect();
      pager.offset=0;pager.hasMore=true;pager.loading=false;
      pager.ownerUid=state.account?.uid||null;
      publicCharacterRowsCache.clear();
      publicCharacterRowsCacheAt=0;
    }
    if(!characterId){pager.loading=true;window.__poyozzExploreLoading=true;}
    try{
      const rowsVersion=publicCharacterRowsCacheVersion;
      const pageOffset=loadMore?pager.offset:0;
      let rows=[];
      if(characterId){
        const {data,error}=await client.from('characters')
          .select('id, author_id, name, gender, age, avatar_url, avatar_video_path, is_nsfw, visibility, review_status, intro, race, style, tags, created_at, first_published_at, latest_eligible')
          .eq('id',characterId).eq('visibility','public').is('deleted_at',null).maybeSingle();
        if(error)throw new Error(error.message);
        if(data)rows=[data];
      }else rows=await loadPublicCharacterRows(pageOffset);
      if(!characterId&&rowsVersion!==publicCharacterRowsCacheVersion){
        window.__poyozzExploreLoading=false;
        return loadPublicSupabaseCharactersImpl({loadMore:false});
      }
      const publicCharacters=(rows||[]).map(mapPublicCharacterRow);
      const publicIds=new Set(publicCharacters.map(character=>character.id));
      const currentUid=state.account?.uid||null;
      if(characterId){
        state.characters=window.PoyozzListPagination.mergeUnique(state.characters,publicCharacters,character=>character.id);
      }else if(!loadMore){
        const keepLocal=state.characters.filter(character=>
          String(character.id).startsWith('seed-')||
          (!!currentUid&&character.authorId===currentUid&&!character.deletedAt)
        );
        state.characters=[...publicCharacters,...keepLocal.filter(character=>!publicIds.has(character.id))];
      }else{
        state.characters=window.PoyozzListPagination.mergeUnique(state.characters,publicCharacters,character=>character.id);
        state.characters=state.characters.map(existing=>{
          const refreshed=publicCharacters.find(character=>character.id===existing.id);
          return refreshed?{...existing,...refreshed}:existing;
        });
      }
      if(!characterId){
        pager.offset+=rows.length;
        pager.hasMore=rows.length===publicCharacterPageSize;
        pager.loading=false;
        window.__poyozzExploreHasMore=pager.hasMore;
        window.__poyozzExploreLoading=false;
      }
      persist();
      if(route?.page!=='citymap')render();
    }catch(error){
      if(!characterId){pager.loading=false;window.__poyozzExploreLoading=false;}
      console.error('公開角色載入失敗：',error);
      if(state.account?.uid)toast('公開角色載入失敗：'+error.message);
    }
  }
  window.loadNextPublicCharacterPage=()=>loadPublicSupabaseCharacters({loadMore:true});
  window.loadPublicCharacterById=characterId=>loadPublicSupabaseCharacters({characterId});
  window.__poyozzExploreHasMore=true;
  window.__poyozzExploreLoading=false;

  // Concurrent login hydrators share one server-verified auth lookup per UID.
  // This map only coalesces in-flight checks; it never caches auth beyond the request.
  const verifiedAuthUserInflight = new Map();
  function getVerifiedAuthUser(expectedUid) {
    const client=window.mySupabase;
    if(!client||!expectedUid)return Promise.resolve(null);
    const existing=verifiedAuthUserInflight.get(expectedUid);
    if(existing)return existing;
    const request=client.auth.getUser().then(({data,error})=>{
      if(error||data?.user?.id!==expectedUid)return null;
      return data.user;
    }).catch(()=>null).finally(()=>{
      if(verifiedAuthUserInflight.get(expectedUid)===request)verifiedAuthUserInflight.delete(expectedUid);
    });
    verifiedAuthUserInflight.set(expectedUid,request);
    return request;
  }

  async function loadSupabaseCharacters(user,options={}) {
    const loadMore=options?.loadMore===true;
    const client = window.mySupabase;
    if (!client || !user?.id) return;
    try {
      const verifiedUser = options?.verifiedUser?.id===user.id && currentUser()?.uid===user.id
      ? options.verifiedUser
      : await getVerifiedAuthUser(user.id);
      if (!verifiedUser) return;

      const pageSize=window.PoyozzListPagination?.pageSize('ownedCharacters')||10;
      if(!ownedCharacterPager||ownedCharacterPager.uid!==user.id){
        ownedCharacterPager=window.PoyozzListPagination.createState('ownedCharacters',{uid:user.id,cloudIds:new Set()});
      }
      const pager=ownedCharacterPager;
      if(pager.loading|| (loadMore&&!pager.hasMore))return;
      pager.loading=true;
      let rows=[];
      let localOnlyCharacterCount=0;
      let deletedCharacterIds=new Set(pager.deletedIds||[]);
      // Keep the authoritative tombstone set on the pager so later pages cannot
      // re-merge a stale local copy after the first page has hidden a deleted role.
      if(!loadMore){
        const deletedResult=await client.from('characters').select('id')
          .eq('author_id',user.id).not('deleted_at','is',null).limit(1000);
        if(deletedResult.error)throw new Error('核對已刪除角色失敗，為避免舊角色重新出現，請稍後重新載入：'+deletedResult.error.message);
        deletedCharacterIds=new Set((deletedResult.data||[]).map(row=>row.id).filter(Boolean));
        pager.deletedIds=deletedCharacterIds;
        if(deletedCharacterIds.size){
          const beforeCount=state.characters.length;
          state.characters=state.characters.filter(character=>
            !(character.authorId===user.id&&deletedCharacterIds.has(character.id))
          );
          if(state.characters.length!==beforeCount)persist();
        }
        // 保留舊角色同步狀態的 bounded ID 比對，但登入時絕不寫入角色資料。
        // 軟刪除 ID 已排除；其餘本機-only 角色仍保留，等待作者確認後手動儲存。
        const localOwned=state.characters.filter(c=>c.authorId===user.id&&c.id&&!c.deletedAt);
        const localIds=localOwned.map(character=>character.id).filter(isUuid);
        const existingLocalIds=new Set();
        try{
          for(let start=0;start<localIds.length;start+=pageSize){
            const batch=localIds.slice(start,start+pageSize);
            const existingResult=await client.from('characters').select('id')
              .eq('author_id',user.id).in('id',batch).is('deleted_at',null);
            if(existingResult.error)throw existingResult.error;
            for(const row of existingResult.data||[])existingLocalIds.add(row.id);
          }
          localOnlyCharacterCount=localOwned.filter(character=>!existingLocalIds.has(character.id)).length;
        }catch(reconcileError){
          console.warn('舊版角色同步狀態比對失敗；略過本機待同步提示。',reconcileError);
        }
      }
      // 登入階段只讀取未刪除的雲端角色；不會把本機快照自動寫回 Supabase。
      const pageResult=await client.from('characters')
        .select('id, author_id, name, gender, age, avatar_url, avatar_video_path, is_nsfw, visibility, review_status, intro, race, style, tags, worldview_tags, phone_settings, nsfw_workplace_warning, created_at, first_published_at, latest_eligible, rights_confirmed, deleted_at, deletion_reason')
        .eq('author_id',user.id).is('deleted_at',null)
        .order('created_at',{ascending:false}).order('id',{ascending:false})
        .range(pager.offset,pager.offset+pageSize-1);
      if(pageResult.error)throw new Error('讀取雲端角色失敗：'+pageResult.error.message);
      rows=pageResult.data||[];
      if(state.account?.uid!==user.id)return;
      const ids=(rows||[]).map(row=>row.id);
      // 隱藏設定只從作者專用資料表讀取，不再從公開 characters 資料列取得。
      const privateInfoById = new Map();
      if (ids.length) {
        const privateInfoResult = await client.from('character_private_info')
          .select('character_id, private_info, personality_profile')
          .eq('author_id', user.id)
          .in('character_id', ids);
        if (privateInfoResult.error) {
          throw new Error('讀取角色隱藏設定失敗：' + privateInfoResult.error.message);
        }
        for (const item of privateInfoResult.data || []) {
          privateInfoById.set(item.character_id, { privateInfo: item.private_info || '', personalityProfile: item.personality_profile || {} });
        }
      }
      // 私密角色不會經過公開角色載入器；在作者自己的角色載入流程也補齊作者 profile。
      const authorIds = [...new Set((rows || []).map(row => row.author_id).filter(Boolean))];
      if (authorIds.length) {
        const profileResult = await client.from('public_profiles')
          .select('id, handle, nickname, avatar_url, bio, follower_count')
          .in('id', authorIds);
        if (profileResult.error) {
          console.warn('私密角色作者資料載入失敗：', profileResult.error.message);
        } else {
          for (const profile of profileResult.data || []) {
            state.authors[profile.id] = {
              uid:profile.id, handle:profile.handle || '',
              nickname:profile.nickname || profile.handle || 'PersonaX 使用者',
              avatar:profile.avatar_url || '', bio:profile.bio || '',
              fans:Number(profile.follower_count || 0)
            };
          }
        }
      }
      let stories = [];
      if (ids.length) {
        const result = await client.rpc('get_latest_owned_character_stories', {
          p_character_ids: ids
        });
        if (result.error) {
          const message=String(result.error.message||'');
          const missingStoryRpc=result.error.code==='PGRST202' ||
            (/schema cache/i.test(message) && message.includes('get_latest_owned_character_stories'));
          if (!missingStoryRpc) throw new Error('讀取雲端角色最新故事失敗：' + result.error.message);
          // 舊版／尚未套用 migration 的資料庫沒有批次 RPC 時，以 owner RLS 直接補讀
          // 每頁最多 10 個角色的最新開場白；只取必要欄位並限制回傳列數。
          console.warn('批次故事 RPC 尚未部署，改用有界限的角色開場白查詢。',result.error);
          const fallbackLimit=Math.min(50,Math.max(10,ids.length*3));
          const fallbackResult=await client.from('character_stories')
            .select('id,character_id,opening_message,visibility,created_at')
            .in('character_id',ids)
            .order('created_at',{ascending:false})
            .order('id',{ascending:false})
            .limit(fallbackLimit);
          if(fallbackResult.error)throw new Error('讀取雲端角色開場白失敗：'+fallbackResult.error.message);
          stories=fallbackResult.data||[];
        } else {
          stories = result.data || [];
        }
      }
      const latestStory = new Map();
      for (const story of stories) {
        if (!latestStory.has(story.character_id)) latestStory.set(story.character_id, story);
      }
      if (state.account?.uid !== user.id) return;
      const localOwnedForMerge = state.characters.filter(c => c.authorId === user.id && !deletedCharacterIds.has(c.id));
      // 登入時只載入每個自有角色的主立繪；附加立繪留到編輯器／相遇畫面再取用。
      const ownerPrimaryIllustrations = await loadCharacterPrimaryIllustrationAssets(ids,user.id);
      void retryCharacterIllustrationCleanup(user.id);
      // 主要立繪查詢期間可能發生登出或切換帳號；舊帳號請求不得覆寫新帳號角色狀態。
      if (state.account?.uid !== user.id) return;
      const cloudCharacters = (rows || []).filter(row => !row.deleted_at).map(row => {
        const local = localOwnedForMerge.find(c => c.id === row.id) || {};
        const story = latestStory.get(row.id);
        return {
          ...local,
          id: row.id,
          name: row.name || local.name || '未命名角色',
          gender: row.gender || local.gender || 'ambiguous',
          // Cloud age is authoritative; never resurrect a stale local age when the
          // database value is intentionally empty.
          age: row.age == null ? '' : String(row.age),
          image: ownerPrimaryIllustrations.get(row.id)?.primary?.src || row.avatar_url || local.image || '',
          primaryIllustrationPath:ownerPrimaryIllustrations.get(row.id)?.primary?.path || local.primaryIllustrationPath || '',
          galleryIllustrations:local.galleryIllustrations || [],
          avatarVideoPath:row.avatar_video_path || local.avatarVideoPath || '',
          visibility: row.visibility || 'private',
          intro: row.intro ?? local.intro ?? '',
          opening: story?.opening_message ?? local.opening ?? '',
          race: row.race ?? local.race ?? '',
          privateInfo: privateInfoById.get(row.id)?.privateInfo ?? local.privateInfo ?? '',
          style: row.style ?? local.style ?? '',
          personalityProfile: normalizePersonalityProfile(privateInfoById.get(row.id)?.personalityProfile ?? local.personalityProfile),
          phoneSettings:row.phone_settings && typeof row.phone_settings==='object' ? row.phone_settings : (local.phoneSettings || {}),
          nsfwWorkplaceWarning:row.nsfw_workplace_warning === true,
          tags: normalizeCharacterTagsForRead(Array.isArray(row.tags) ? row.tags : (local.tags || [])),
          worldviewTags: window.PoyozzCityMap.normalizeWorldviewTags(Array.isArray(row.worldview_tags) ? row.worldview_tags : local.worldviewTags),
          authorId: row.author_id,
          owner: true,
          chats: local.chats || '0',
          users: local.users ?? null,
          createdAt: row.created_at ? new Date(row.created_at).getTime() : (local.createdAt || Date.now()),
          firstPublishedAt: row.first_published_at ? new Date(row.first_published_at).getTime() : null,
          latestEligible: row.latest_eligible !== false,
          rightsConfirmed: row.rights_confirmed === true
        };
      });
      const mergedCharacters=new Map(state.characters.filter(character=>
        !(character.authorId===user.id&&deletedCharacterIds.has(character.id))
      ).map(character=>[character.id,character]));
      for(const character of cloudCharacters)mergedCharacters.set(character.id,character);
      state.characters=[...mergedCharacters.values()];
      pager.offset+=(rows||[]).length;
      pager.hasMore=(rows||[]).length===pageSize;
      pager.loading=false;
      persist();
      if(route.page==='create'||!loadMore)render();
      if(localOnlyCharacterCount>0){
        toast('偵測到 '+localOnlyCharacterCount+' 個尚未同步的本機角色；為保護雲端資料，登入時不會自動上傳，請確認內容後再到編輯器手動儲存。');
      }
    } catch (error) {
      if(ownedCharacterPager?.uid===user.id)ownedCharacterPager.loading=false;
      console.error('PersonaX 雲端角色載入失敗：', error);
      if (state.account?.uid === user.id) {
        toast('登入成功，但雲端角色載入失敗：' + error.message);
      }
    }
  }

const characterIllustrationSignedUrlManager = window.PoyozzSignedUrlManager.create({
  cacheTtlMs:3300000,refreshSkewMs:60000,maxEntries:500,
  createSignedUrl:async path=>{
    const {data,error}=await window.mySupabase.storage.from('character-illustrations').createSignedUrl(path,3600);
    if(error||!data?.signedUrl)throw new Error(error?.message||'無法取得角色立繪網址');
    return data.signedUrl;
  },
  createSignedUrls:async paths=>{
    const {data,error}=await window.mySupabase.storage.from('character-illustrations').createSignedUrls(paths,3600);
    if(error)throw error;
    return Object.fromEntries((data||[]).filter(row=>row.signedUrl).map(row=>[row.path,row.signedUrl]));
  }
});
async function getCharacterIllustrationSignedUrl(storagePath,options={}) {
  return characterIllustrationSignedUrlManager.get(storagePath,{forceRefresh:options?.forceRefresh===true});
}
const memoryPhotoSignedUrlManager = window.PoyozzSignedUrlManager.create({
  cacheTtlMs:240000,refreshSkewMs:15000,maxEntries:250,
  isCurrent:context=>(currentUser()?.uid||null)===(context?.uid||null),
  createSignedUrl:async(key,context)=>{
    const prefix=String(context.uid)+':',path=key.slice(prefix.length);
    const {data,error}=await window.mySupabase.functions.invoke('memory-album-r2',{
      body:{action:'sign',storage_paths:[path]}
    });
    const signedUrl=data?.urls?.[path];
    if(error||!signedUrl)throw new Error(error?.message||'無法取得回憶相片網址');
    return signedUrl;
  },
  createSignedUrls:async(keys,context)=>{
    const prefix=String(context.uid)+':',paths=keys.map(key=>key.slice(prefix.length));
    const {data,error}=await window.mySupabase.functions.invoke('memory-album-r2',{
      body:{action:'sign',storage_paths:paths}
    });
    if(error)throw error;
    const urls=data?.urls||{};
    return Object.fromEntries(paths.filter(path=>urls[path]).map(path=>[prefix+path,urls[path]]));
  }
});
async function getMemoryPhotoSignedUrl(storagePath) {
  const uid=currentUser()?.uid||null;
  if(!window.mySupabase||!uid||!storagePath)return null;
  return memoryPhotoSignedUrlManager.get(uid+':'+storagePath,{context:{uid}});
}
function invalidateMemoryPhotoSignedUrl(storagePath,uid=currentUser()?.uid||null) {
  if(uid&&storagePath)memoryPhotoSignedUrlManager.invalidate(uid+':'+storagePath);
}


const characterIllustrationMetadataInflight = new Map();
async function loadCharacterPrimaryIllustrationAssets(characterIds, scopeUserId=null) {
  const client=window.mySupabase;
  const ids=[...new Set((characterIds||[]).filter(Boolean))].sort();
  const result=new Map();
  if(!client||!ids.length)return result;
  const scope=scopeUserId||'public';
  const key='primary:'+scope+':'+ids.join(',');
  let rowsPromise=characterIllustrationMetadataInflight.get(key);
  if(!rowsPromise){
    rowsPromise=client.from('character_illustrations')
      .select('id, character_id, storage_path, sort_order, display_name')
      .in('character_id',ids)
      .eq('asset_type','primary')
      .order('sort_order',{ascending:true})
      .then(({data,error})=>{
        if(error)throw new Error('讀取角色主要立繪資料失敗：'+error.message);
        return data||[];
      });
    characterIllustrationMetadataInflight.set(key,rowsPromise);
  }
  let rows;
  try{rows=await rowsPromise;}finally{
    if(characterIllustrationMetadataInflight.get(key)===rowsPromise)characterIllustrationMetadataInflight.delete(key);
  }
  const paths=rows.map(row=>row.storage_path);
  const signedUrlByPath=new Map();
  try{
    const signedUrls=await characterIllustrationSignedUrlManager.getMany(paths);
    paths.forEach((path,index)=>{if(signedUrls[index])signedUrlByPath.set(path,signedUrls[index]);});
  }catch(error){
    console.warn('角色立繪批次簽名網址失敗，改為逐張補取',error?.message);
  }
  const missingRows=rows.filter(row=>!signedUrlByPath.has(row.storage_path));
  await Promise.all(missingRows.map(async row=>{
    try{
      const signedUrl=await characterIllustrationSignedUrlManager.get(row.storage_path);
      if(signedUrl)signedUrlByPath.set(row.storage_path,signedUrl);
    }catch(error){
      console.warn('單張角色立繪簽名網址失敗',row.character_id,error?.message);
    }
  }));
  for(const row of rows){
    const signedUrl=signedUrlByPath.get(row.storage_path);
    if(!signedUrl)continue;
    result.set(row.character_id,{
      primary:{id:row.id,path:row.storage_path,src:signedUrl,sortOrder:row.sort_order,name:row.display_name||''},
      gallery:[]
    });
  }
  return result;
}

async function hydrateCharacterAvatarFallbacks(root=$('view')) {
  if(!root?.querySelectorAll)return;
  const fallbacks=[...root.querySelectorAll('span[data-character-avatar-id]:not([data-character-avatar-hydration])')];
  if(!fallbacks.length)return;
  const byId=new Map();
  for(const fallback of fallbacks){
    const id=fallback.dataset.characterAvatarId;
    if(!isUuid(id))continue;
    fallback.dataset.characterAvatarHydration='pending';
    const rows=byId.get(id)||[];
    rows.push(fallback);byId.set(id,rows);
  }
  if(!byId.size)return;
  try{
    const assets=await loadCharacterPrimaryIllustrationAssets([...byId.keys()]);
    for(const [id,nodes] of byId){
      const primary=assets.get(id)?.primary;
      for(const fallback of nodes){
        if(!fallback.isConnected)continue;
        if(!primary?.src){fallback.dataset.characterAvatarHydration='unavailable';continue;}
        const image=document.createElement('img');
        image.className=fallback.dataset.characterAvatarImageClass||'avatar';
        image.src=primary.src;image.alt='';image.loading='lazy';image.decoding='async';
        image.dataset.characterAvatarId=id;
        image.dataset.characterAvatarPath=primary.path||fallback.dataset.characterAvatarPath||'';
        image.dataset.characterAvatarFallback=fallback.dataset.characterAvatarFallback||'角';
        image.dataset.characterAvatarFallbackClass=fallback.dataset.characterAvatarFallbackClass||'avatar avatar-fallback';
        image.dataset.characterAvatarFallbackStyle=fallback.dataset.characterAvatarFallbackStyle||'';
        image.dataset.characterAvatarImageClass=image.className;
        fallback.replaceWith(image);
      }
    }
  }catch(error){
    for(const nodes of byId.values())for(const fallback of nodes){
      if(fallback.isConnected)fallback.dataset.characterAvatarHydration='unavailable';
    }
    console.warn('角色頭像補載失敗，保留名稱圖示：',error?.message||error);
  }
}

async function loadCharacterIllustrationAssets(characterIds, cleanupUserId=null) {
  const client=window.mySupabase;
  const ids=[...new Set((characterIds||[]).filter(Boolean))].sort();
  const result=new Map();
  if(!client||!ids.length)return result;
  if(cleanupUserId)await retryCharacterIllustrationCleanup(cleanupUserId);
  const scope=cleanupUserId||'public';
  const key=scope+':'+ids.join(',');
  let rowsPromise=characterIllustrationMetadataInflight.get(key);
  if(!rowsPromise){
    rowsPromise=client.from('character_illustrations')
      .select('id, character_id, storage_path, asset_type, sort_order, display_name')
      .in('character_id',ids)
      .order('sort_order',{ascending:true})
      .then(({data,error})=>{
        if(error)throw new Error('讀取角色立繪資料失敗：'+error.message);
        return data||[];
      });
    characterIllustrationMetadataInflight.set(key,rowsPromise);
  }
  let rows;
  try{rows=await rowsPromise;}finally{
    if(characterIllustrationMetadataInflight.get(key)===rowsPromise)characterIllustrationMetadataInflight.delete(key);
  }
  let signedUrls=[];
  try{signedUrls=await characterIllustrationSignedUrlManager.getMany(rows.map(row=>row.storage_path));}
  catch(error){console.warn('角色立繪簽名網址批次載入失敗',error?.message);}
  const signedAssets=rows.map((row,index)=>signedUrls[index]?{row,signedUrl:signedUrls[index]}:null);
  for(const entry of signedAssets){
    if(!entry)continue;
    const {row,signedUrl}=entry;
    const list=result.get(row.character_id)||{primary:null,gallery:[]};
    const asset={id:row.id,path:row.storage_path,src:signedUrl,sortOrder:row.sort_order,name:row.display_name||''};
    if(row.asset_type==='primary')list.primary=asset;
    else list.gallery.push(asset);
    result.set(row.character_id,list);
  }
  return result;
}

// Encounter scenes fetch only the first gallery sprite actually displayed.
// Do not sign the primary image or every unused gallery item just to render one sprite.
const encounterGalleryIllustrationCache = new Map();
const encounterGalleryIllustrationInflight = new Map();
function applyEncounterGalleryIllustration(characterId,asset,replaceSelected=false) {
  if(!asset)return;
  let changed=false;
  const apply=target=>{
    if(!target)return;
    const current=Array.isArray(target.galleryIllustrations)?target.galleryIllustrations:[];
    const exists=current.some(item=>item?.id===asset.id);
    if(replaceSelected){
      if(current.length!==1||current[0]?.id!==asset.id){target.galleryIllustrations=[asset];changed=true;}
    }else if(!exists&&!current.length){
      target.galleryIllustrations=[asset];changed=true;
    }
  };
  const current=state.characters.find(character=>character.id===characterId);
  apply(current);
  const session=currentSession();
  if(session?.characterId===characterId)apply(session.cloudCharacterSnapshot);
  if(changed)persist();
}
async function hydrateEncounterGalleryIllustration(characterId,illustrationId=null) {
  const client=window.mySupabase;
  if(!client||!characterId)return null;
  const requestUid=currentUser()?.uid||null;
  const selectedId=isUuid(illustrationId)?illustrationId:null;
  const key=(requestUid||'public')+':'+characterId+':'+(selectedId||'first');
  const cached=encounterGalleryIllustrationCache.get(key);
  if(cached?.asset){
    const src=await getCharacterIllustrationSignedUrl(cached.asset.path);
    const asset={...cached.asset,src};
    applyEncounterGalleryIllustration(characterId,asset,!!selectedId);
    return asset;
  }
  if(cached&&!cached.asset&&cached.checkedAt>Date.now()-30000)return null;
  if(encounterGalleryIllustrationInflight.has(key))return encounterGalleryIllustrationInflight.get(key);
  const request=(async()=>{
    let query=client.from('character_illustrations')
      .select('id,character_id,storage_path,sort_order,display_name')
      .eq('character_id',characterId)
      .eq('asset_type','gallery');
    if(selectedId)query=query.eq('id',selectedId);
    else query=query.order('sort_order',{ascending:true});
    const {data:row,error}=await query.limit(1).maybeSingle();
    if(error)throw new Error('讀取相遇立繪資料失敗：'+error.message);
    if((currentUser()?.uid||null)!==requestUid)return null;
    if(!row){
      encounterGalleryIllustrationCache.set(key,{asset:null,checkedAt:Date.now()});
      return null;
    }
    const src=await getCharacterIllustrationSignedUrl(row.storage_path);
    if((currentUser()?.uid||null)!==requestUid)return null;
    const asset={id:row.id,path:row.storage_path,src,sortOrder:row.sort_order,name:row.display_name||''};
    encounterGalleryIllustrationCache.set(key,{asset:{...asset,src:''},checkedAt:Date.now()});
    applyEncounterGalleryIllustration(characterId,asset,!!selectedId);
    return asset;
  })();
  encounterGalleryIllustrationInflight.set(key,request);
  try{return await request;}finally{
    if(encounterGalleryIllustrationInflight.get(key)===request)encounterGalleryIllustrationInflight.delete(key);
  }
}
async function refreshCharacterIllustrationSignedUrl(storagePath) {
  const client=window.mySupabase;
  if(!client||typeof storagePath!=='string'||!storagePath)return null;
  try{return await getCharacterIllustrationSignedUrl(storagePath,{forceRefresh:true});}
  catch(error){throw new Error('角色立繪簽名網址更新失敗：'+(error?.message||'missing_signed_url'));}
}
if(!window.__characterIllustrationRefreshHandlerInstalled){
  window.__characterIllustrationRefreshHandlerInstalled=true;
  document.addEventListener('error',event=>{
    const image=event.target;
    if(!(image instanceof HTMLImageElement)||!image.dataset.characterIllustrationPath)return;
    if(image.dataset.refreshingSignedUrl==='true'||image.dataset.signedUrlRefreshAttempted==='true')return;
    image.dataset.refreshingSignedUrl='true';
    image.dataset.signedUrlRefreshAttempted='true';
    refreshCharacterIllustrationSignedUrl(image.dataset.characterIllustrationPath).then(url=>{
      if(image.isConnected&&url)image.src=url;
    }).catch(error=>{
      console.warn('角色立繪網址更新失敗：',error?.message||error);
      image.dataset.signedUrlRefreshAttempted='false';
    }).finally(()=>{
      image.dataset.refreshingSignedUrl='false';
    });
  },true);
  document.addEventListener('load',event=>{
    const image=event.target;
    if(image instanceof HTMLImageElement&&image.dataset.characterIllustrationPath){
      image.dataset.signedUrlRefreshAttempted='false';
    }
  },true);
}

async function enqueueCharacterIllustrationCleanup(storagePath,userId) {
  const client=window.mySupabase;
  if(!client||!userId||typeof storagePath!=='string')throw new Error('無法建立角色立繪清理紀錄。');
  const parts=storagePath.split('/');
  const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(parts.length!==3||parts[0]!==userId||!uuidPattern.test(parts[1])||!uuidPattern.test(parts[2].replace(/\.(jpg|jpeg|png|webp)$/i,''))) {
    throw new Error('角色立繪清理路徑驗證失敗。');
  }
  const {data,error}=await client.from('character_illustration_cleanup_jobs')
    .upsert({author_id:userId,storage_path:storagePath},{onConflict:'author_id,storage_path'})
    .select('id,attempts').single();
  if(error||!data?.id)throw new Error('建立角色立繪清理紀錄失敗：'+(error?.message||'missing_job'));
  return data;
}
async function cancelCharacterIllustrationCleanupJob(jobId,userId) {
  if(!jobId)return;
  const client=window.mySupabase;
  const {error}=await client.from('character_illustration_cleanup_jobs').delete()
    .eq('id',jobId).eq('author_id',userId);
  if(error)console.warn('取消暫存的立繪清理工作失敗：',error.message);
}
async function processCharacterIllustrationCleanupJob(job,userId) {
  const client=window.mySupabase;
  const {data:canRemove,error:referenceError}=await client.rpc('can_process_character_illustration_cleanup',{
    p_job_id:job.id,p_user_id:userId,p_storage_path:job.storage_path
  });
  if(referenceError||canRemove!==true) {
    const reason=referenceError?.message||'帳號狀態或角色素材引用尚未允許清理';
    const {error:updateError}=await client.from('character_illustration_cleanup_jobs')
      .update({attempts:Number(job.attempts||0)+1,last_error:String(reason).slice(0,500),updated_at:new Date().toISOString()})
      .eq('id',job.id).eq('author_id',userId);
    if(updateError)console.warn('立繪清理保護紀錄更新失敗：',updateError.message);
    return false;
  }
  const {error:storageError}=await client.storage.from('character-illustrations').remove([job.storage_path]);
  if(storageError) {
    const {error:updateError}=await client.from('character_illustration_cleanup_jobs')
      .update({attempts:Number(job.attempts||0)+1,last_error:String(storageError.message||'Storage remove failed').slice(0,500),updated_at:new Date().toISOString()})
      .eq('id',job.id).eq('author_id',userId);
    if(updateError)console.warn('立繪清理失敗紀錄更新失敗：',updateError.message);
    console.warn('角色立繪檔案清理待重試：',storageError.message);
    return false;
  }
  const {error:deleteError}=await client.from('character_illustration_cleanup_jobs').delete()
    .eq('id',job.id).eq('author_id',userId);
  if(deleteError) {
    console.warn('已移除立繪檔案，但清理工作紀錄刪除失敗，將於下次重試：',deleteError.message);
    return false;
  }
  return true;
}
async function cleanupCharacterIllustrationUploads(paths,userId) {
  for(const storagePath of paths||[]) {
    try {
      const job=await enqueueCharacterIllustrationCleanup(storagePath,userId);
      await processCharacterIllustrationCleanupJob(job,userId);
    } catch(error) {
      console.warn('新上傳立繪回滾清理未能排入重試佇列：',error?.message||error);
    }
  }
}
const characterIllustrationCleanupRetryInflight = new Map();
function retryCharacterIllustrationCleanup(userId) {
  const client=window.mySupabase;
  if(!client||!userId)return Promise.resolve({processed:0,failed:0});
  if(characterIllustrationCleanupRetryInflight.has(userId))return characterIllustrationCleanupRetryInflight.get(userId);
  const request=(async()=>{
    const {data:jobs,error}=await client.from('character_illustration_cleanup_jobs')
      .select('id,storage_path,attempts').eq('author_id',userId).order('created_at',{ascending:true}).limit(50);
    if(error) {
      console.warn('讀取待重試的角色立繪清理工作失敗：',error.message);
      return {processed:0,failed:0};
    }
    let processed=0,failed=0;
    for(const job of jobs||[]) {
      const ok=await processCharacterIllustrationCleanupJob(job,userId);
      if(ok)processed++;else failed++;
    }
    return {processed,failed};
  })();
  characterIllustrationCleanupRetryInflight.set(userId,request);
  return request.finally(()=>characterIllustrationCleanupRetryInflight.delete(userId));
}

async function uploadCharacterIllustrationDataUrl(dataUrl,userId,characterId) {
  const client=window.mySupabase;
  if(!client||!userId||!characterId)throw new Error('無法確認角色立繪的雲端上傳權限。');
  if(typeof dataUrl!=='string'||!/^data:image\/(png|jpeg|webp);base64,/i.test(dataUrl))throw new Error('角色立繪資料格式不正確，請重新選圖。');
  const response=await fetch(dataUrl);
  const blob=await response.blob();
  if(!['image/png','image/jpeg','image/webp'].includes(blob.type))throw new Error('角色立繪只支援 PNG、JPG 或 WebP。');
  if(blob.size>1*1024*1024)throw new Error('壓縮後的角色立繪不可超過 1 MB。');
  const ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'})[blob.type];
  const path=userId+'/'+characterId+'/'+id()+'.'+ext;
  const {error}=await client.storage.from('character-illustrations').upload(path,blob,{upsert:false,contentType:blob.type,cacheControl:'3600'});
  if(error)throw new Error('角色立繪上傳失敗：'+error.message);
  return path;
}
function planCharacterIllustrationGallerySync(oldGallery,draftItems) {
  const desiredExistingIds=new Set((draftItems||[])
    .filter(item=>item&&typeof item==='object'&&item.id&&item.path)
    .map(item=>item.id));
  const retainedRows=(oldGallery||[]).filter(row=>desiredExistingIds.has(row.id));
  const obsoleteRows=(oldGallery||[]).filter(row=>!desiredExistingIds.has(row.id));
  const usedSlots=new Set(retainedRows.map(row=>Number(row.sort_order)));
  const obsoleteBySlot=new Map(obsoleteRows.map(row=>[Number(row.sort_order),row]));
  const additions=[];
  const retainedItems=[];
  for(const item of draftItems||[]){
    if(item&&typeof item==='object'&&item.id&&item.path){
      retainedItems.push({...item,name:String(item.name||'').trim().slice(0,40)});
      continue;
    }
    const src=typeof item==='string'?item:item?.src;
    if(!/^data:image\//i.test(String(src||'')))continue;
    const freeSlot=[1,2,3,4,5].find(slot=>!usedSlots.has(slot));
    if(!freeSlot)throw new Error('其他角色立繪最多保留 5 張。');
    usedSlots.add(freeSlot);
    additions.push({
      src,
      sortOrder:freeSlot,
      name:String(item?.name||'').trim().slice(0,40),
      reusableRow:obsoleteBySlot.get(freeSlot)||null
    });
  }
  return {desiredExistingIds,retainedRows,obsoleteRows,additions,retainedItems};
}

async function syncCharacterIllustrations(character,userId) {
  const client=window.mySupabase;
  if(!client||!userId||!character?.id)throw new Error('無法確認角色立繪同步權限。');
  const {data:existing,error:readError}=await client.from('character_illustrations')
    .select('id, storage_path, asset_type, sort_order, display_name')
    .eq('character_id',character.id).eq('author_id',userId);
  if(readError)throw new Error('讀取既有立繪失敗：'+readError.message);
  const oldPrimary=(existing||[]).find(row=>row.asset_type==='primary')||null;
  const oldGallery=(existing||[]).filter(row=>row.asset_type==='gallery');
  const oldGalleryById=new Map(oldGallery.map(row=>[row.id,row]));
  const uploadedPrimary=[];
  const uploadedGallery=[];
  const insertedGallery=[];
  const replacedGallery=[];
  let nextPrimaryPath=draftPrimaryIllustrationPath||'';
  const nextGallery=[];
  await retryCharacterIllustrationCleanup(userId);

  const rollbackGalleryChanges=async()=>{
    let safeToRemoveUploads=true;
    for(const change of [...replacedGallery].reverse()){
      const {error}=await client.from('character_illustrations')
        .update({
          storage_path:change.row.storage_path,
          sort_order:change.row.sort_order,
          display_name:change.row.display_name||'',
          updated_at:new Date().toISOString()
        }).eq('id',change.row.id).eq('author_id',userId);
      if(error){
        safeToRemoveUploads=false;
        console.warn('回復舊附加立繪資料失敗，保留新上傳檔案避免素材斷鏈：',error.message);
      }
    }
    if(insertedGallery.length){
      const {error}=await client.from('character_illustrations').delete()
        .in('id',insertedGallery).eq('author_id',userId);
      if(error){
        safeToRemoveUploads=false;
        console.warn('回滾新增附加立繪資料失敗，保留新上傳檔案避免素材斷鏈：',error.message);
      }
    }
    if(safeToRemoveUploads&&uploadedGallery.length){
      await cleanupCharacterIllustrationUploads(uploadedGallery,userId);
    }
    return safeToRemoveUploads;
  };
  const rollbackUncommittedChanges=async()=>{
    const safe=await rollbackGalleryChanges();
    if(safe&&uploadedPrimary.length)await cleanupCharacterIllustrationUploads(uploadedPrimary,userId);
  };

  try{
    if(!character.avatarVideoPath&&/^data:image\//i.test(String(draftImage||''))&&(!oldPrimary||draftPrimaryIllustrationPath!==oldPrimary.storage_path)){
      nextPrimaryPath=await uploadCharacterIllustrationDataUrl(draftImage,userId,character.id);
      uploadedPrimary.push(nextPrimaryPath);
    }
    if(character.avatarVideoPath)nextPrimaryPath='';

    const galleryPlan=planCharacterIllustrationGallerySync(oldGallery,draftIllustrations);
    nextGallery.push(...galleryPlan.retainedItems);

    // Upload every replacement/new gallery object before touching any gallery metadata.
    for(const addition of galleryPlan.additions){
      addition.path=await uploadCharacterIllustrationDataUrl(addition.src,userId,character.id);
      uploadedGallery.push(addition.path);
    }

    // Reuse an obsolete row occupying the target slot; this avoids colliding with
    // the unique (character_id, sort_order) index while keeping the old file intact.
    for(const addition of galleryPlan.additions){
      if(addition.reusableRow){
        const {error}=await client.from('character_illustrations')
          .update({
            storage_path:addition.path,
            asset_type:'gallery',
            sort_order:addition.sortOrder,
            display_name:addition.name,
            updated_at:new Date().toISOString()
          }).eq('id',addition.reusableRow.id).eq('author_id',userId);
        if(error)throw new Error('儲存附加立繪資料失敗：'+error.message);
        replacedGallery.push({row:addition.reusableRow,newPath:addition.path});
        nextGallery.push({
          id:addition.reusableRow.id,
          path:addition.path,
          src:addition.src,
          sortOrder:addition.sortOrder,
          name:addition.name
        });
      }else{
        const {data,error}=await client.from('character_illustrations')
          .insert({
            character_id:character.id,
            author_id:userId,
            storage_path:addition.path,
            asset_type:'gallery',
            sort_order:addition.sortOrder,
            display_name:addition.name
          }).select('id').single();
        if(error)throw new Error('儲存附加立繪資料失敗：'+error.message);
        insertedGallery.push(data.id);
        nextGallery.push({
          id:data.id,
          path:addition.path,
          src:addition.src,
          sortOrder:addition.sortOrder,
          name:addition.name
        });
      }
    }
  }catch(error){
    await rollbackUncommittedChanges();
    throw error;
  }

  // Persist labels for retained gallery assets as well as newly inserted ones.
  // Reused rows already received their new label in the metadata update above.
  for(const item of nextGallery){
    if(!item?.id)continue;
    const expectedName=String(item.name||'').trim().slice(0,40);
    const previous=oldGalleryById.get(item.id);
    if(insertedGallery.includes(item.id)||replacedGallery.some(change=>change.row.id===item.id)
      ||(previous&&String(previous.display_name||'')===expectedName))continue;
    const {error}=await client.from('character_illustrations')
      .update({display_name:expectedName,updated_at:new Date().toISOString()})
      .eq('id',item.id).eq('author_id',userId);
    if(error){
      await rollbackUncommittedChanges();
      throw new Error('更新立繪名稱失敗：'+error.message);
    }
  }

  // Only replace the primary row after every new gallery asset has uploaded successfully.
  if(nextPrimaryPath){
    if(oldPrimary){
      let oldPrimaryCleanupJob;
      if(oldPrimary.storage_path!==nextPrimaryPath){
        try{oldPrimaryCleanupJob=await enqueueCharacterIllustrationCleanup(oldPrimary.storage_path,userId);}
        catch(error){
          await rollbackUncommittedChanges();
          throw new Error('無法建立舊主要角色圖的清理紀錄：'+error.message);
        }
      }
      const {error}=await client.from('character_illustrations')
        .update({storage_path:nextPrimaryPath,sort_order:0,display_name:String(character.primaryIllustrationName||character.personalityProfile?.primaryIllustrationName||'').trim().slice(0,40),updated_at:new Date().toISOString()})
        .eq('id',oldPrimary.id).eq('author_id',userId);
      if(error){
        if(oldPrimaryCleanupJob)await cancelCharacterIllustrationCleanupJob(oldPrimaryCleanupJob.id,userId);
        await rollbackUncommittedChanges();
        throw new Error('更新主要角色立繪資料失敗：'+error.message);
      }
      if(oldPrimaryCleanupJob)await processCharacterIllustrationCleanupJob(oldPrimaryCleanupJob,userId);
    }else{
      const {error}=await client.from('character_illustrations')
        .insert({character_id:character.id,author_id:userId,storage_path:nextPrimaryPath,asset_type:'primary',sort_order:0,display_name:String(character.primaryIllustrationName||character.personalityProfile?.primaryIllustrationName||'').trim().slice(0,40)});
      if(error){
        await rollbackUncommittedChanges();
        throw new Error('建立主要角色立繪資料失敗：'+error.message);
      }
    }
  }else if(oldPrimary){
    let oldPrimaryCleanupJob;
    try{oldPrimaryCleanupJob=await enqueueCharacterIllustrationCleanup(oldPrimary.storage_path,userId);}
    catch(error){
      await rollbackUncommittedChanges();
      throw new Error('無法建立舊主要角色圖的清理紀錄：'+error.message);
    }
    const {error}=await client.from('character_illustrations').delete().eq('id',oldPrimary.id).eq('author_id',userId);
    if(error){
      await cancelCharacterIllustrationCleanupJob(oldPrimaryCleanupJob.id,userId);
      await rollbackUncommittedChanges();
      throw new Error('移除舊主要立繪資料失敗：'+error.message);
    }
    await processCharacterIllustrationCleanupJob(oldPrimaryCleanupJob,userId);
  }

  if(!character.avatarVideoPath&&nextPrimaryPath){
    const {error:avatarClearError}=await client.from('characters').update({avatar_url:null}).eq('id',character.id).eq('author_id',userId);
    if(avatarClearError)console.warn('舊的內嵌圖片欄位尚未清除：',avatarClearError.message);
  }

  // Verify every persisted illustration label; a successful UPDATE with zero matched rows
  // must not be reported as a successful save.
  const expectedGalleryNames=new Map(nextGallery.filter(item=>item?.id).map(item=>[item.id,String(item.name||'').trim().slice(0,40)]));
  if(expectedGalleryNames.size){
    const {data:verifiedGallery,error:galleryVerifyError}=await client.from('character_illustrations')
      .select('id,display_name').eq('character_id',character.id).eq('author_id',userId).eq('asset_type','gallery');
    if(galleryVerifyError){
      await rollbackGalleryChanges();
      throw new Error('立繪名稱寫入後無法回讀：'+galleryVerifyError.message);
    }
    const savedNames=new Map((verifiedGallery||[]).map(item=>[item.id,String(item.display_name||'')]));
    for(const [assetId,expectedName] of expectedGalleryNames){
      if(savedNames.get(assetId)!==expectedName){
        await rollbackGalleryChanges();
        throw new Error('立繪名稱「'+expectedName+'」未成功保存，請重新儲存。');
      }
    }
  }
  const expectedPrimaryName=String(character.primaryIllustrationName||character.personalityProfile?.primaryIllustrationName||'').trim().slice(0,40);
  if(nextPrimaryPath){
    const {data:verifiedPrimary,error:primaryVerifyError}=await client.from('character_illustrations')
      .select('display_name').eq('character_id',character.id).eq('author_id',userId).eq('asset_type','primary').maybeSingle();
    if(primaryVerifyError){
      await rollbackGalleryChanges();
      throw new Error('主要立繪名稱寫入後無法回讀：'+primaryVerifyError.message);
    }
    if(!verifiedPrimary||String(verifiedPrimary.display_name||'')!==expectedPrimaryName){
      await rollbackGalleryChanges();
      throw new Error('主要立繪名稱未成功保存，請重新儲存。');
    }
  }

  // Old objects are queued only after the new gallery state has passed verification.
  for(const change of replacedGallery){
    try{
      const job=await enqueueCharacterIllustrationCleanup(change.row.storage_path,userId);
      await processCharacterIllustrationCleanupJob(job,userId);
    }catch(error){
      console.warn('舊附加立繪檔案尚未排入清理佇列：',error.message);
      toast('新立繪已保存，但部分舊立繪檔案尚未清理。');
    }
  }

  const keepIds=new Set(nextGallery.filter(item=>item.id).map(item=>item.id));
  const obsolete=oldGallery.filter(row=>!keepIds.has(row.id));
  if(obsolete.length){
    const cleanupJobs=[];
    try{
      for(const row of obsolete)cleanupJobs.push(await enqueueCharacterIllustrationCleanup(row.storage_path,userId));
    }catch(error){
      for(const job of cleanupJobs)await cancelCharacterIllustrationCleanupJob(job.id,userId);
      console.warn('舊附加立繪尚未移除：清理紀錄建立失敗，保留原始資料以避免孤兒檔案。',error.message);
      toast('部分舊立繪尚未完成移除，系統會保留原始檔案並於下次重試。');
    }
    if(cleanupJobs.length===obsolete.length){
      const {error}=await client.from('character_illustrations').delete().in('id',obsolete.map(row=>row.id)).eq('author_id',userId);
      if(error){
        for(const job of cleanupJobs)await cancelCharacterIllustrationCleanupJob(job.id,userId);
        console.warn('舊附加立繪 metadata 清理失敗：',error.message);
      }else{
        for(const job of cleanupJobs)await processCharacterIllustrationCleanupJob(job,userId);
      }
    }
  }

  nextGallery.sort((left,right)=>Number(left.sortOrder||0)-Number(right.sortOrder||0));
  draftPrimaryIllustrationPath=nextPrimaryPath;
  draftIllustrations=nextGallery;
  character.primaryIllustrationPath=nextPrimaryPath;
  character.galleryIllustrations=nextGallery.map(item=>({id:item.id,path:item.path,sortOrder:item.sortOrder,name:item.name||''}));
  encounterGalleryIllustrationCache.delete(userId+':'+character.id);
  encounterGalleryIllustrationCache.delete('public:'+character.id);
  return {primaryPath:nextPrimaryPath,gallery:nextGallery};
}

function characterTextLength(value) {
  const text=String(value??"");
  return typeof Intl!=="undefined"&&Intl.Segmenter
    ? [...new Intl.Segmenter("zh-Hant",{granularity:"grapheme"}).segment(text)].length
    : Array.from(text).length;
}

function normalizePersonalityProfile(value) {
  const source=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
  const fields=['coreTraits','values','speechStyle','behaviorRules','likes','dislikes','boundaries','relationshipPacing','occupation'];
  // Keep the complete draft here. Save validation must see over-limit input so it can
  // block the save without silently truncating the author's text.
  return {...Object.fromEntries(fields.map(key=>[key,String(source[key]??'').trim()])),primaryIllustrationName:String(source.primaryIllustrationName??'').trim().slice(0,40)};
}

async function saveEncounterScheduleDescription(characterId, userId, description) {
  const client = window.mySupabase;
  if (!client || !characterId || !userId) throw new Error('無法確認角色日程的雲端連線或角色所有權。');
  const text = String(description || '').trim();
  if (characterTextLength(text) > 500) throw new Error('角色日程超過 500 字，請刪減後再儲存。');
  if (!text) {
    const { error } = await client.from('character_schedule_descriptions')
      .delete().eq('character_id', characterId).eq('author_id', userId);
    if (error) throw new Error('清除角色日程描述失敗：' + error.message);
    const { data: remaining, error: verifyError } = await client.from('character_schedule_descriptions')
      .select('character_id').eq('character_id', characterId).eq('author_id', userId).maybeSingle();
    if (verifyError) throw new Error('清除日程後無法驗證：' + verifyError.message);
    if (remaining) throw new Error('日程清除未完成，請重新儲存。');
    return;
  }
  const { error } = await client.from('character_schedule_descriptions').upsert({
    character_id: characterId, author_id: userId, description: text,
    updated_at: new Date().toISOString()
  }, { onConflict: 'character_id' });
  if (error) throw new Error('角色已儲存，但日程描述同步失敗：' + error.message);
  const { data: saved, error: verifyError } = await client.from('character_schedule_descriptions')
    .select('description').eq('character_id', characterId).eq('author_id', userId).maybeSingle();
  if (verifyError) throw new Error('日程寫入後無法回讀：' + verifyError.message);
  if (String(saved?.description || '') !== text) throw new Error('第 9 項角色日程回讀結果與送出內容不一致，請重新儲存。');
}

async function loadEncounterScheduleDescriptionIntoEditor(characterId) {
  const client = window.mySupabase;
  const field = document.querySelector('form[data-form="character"] textarea[name="encounterScheduleDescription"]');
  const user = currentUser();
  if (!client || !user?.uid || !characterId || !field || field.dataset.scheduleHydrated === 'true') return;
  if (field.value.trim()) { field.dataset.scheduleHydrated = 'true'; return; }
  const { data, error } = await client.from('character_schedule_descriptions')
    .select('description')
    .eq('character_id', characterId)
    .eq('author_id', user.uid)
    .maybeSingle();
  if (error) throw new Error('讀取作者自己的角色日程描述失敗：' + error.message);
  if (field.isConnected) {
    if (!field.value.trim()) field.value = data?.description || '';
    field.dataset.scheduleHydrated = 'true';
  }
}

  const rowPhoneSettingsForDiff = value => value && typeof value === 'object'
    ? { noticePrompts: (Array.isArray(value.noticePrompts) ? value.noticePrompts : Array.isArray(value.notices) ? value.notices : []).slice(0, 8).map(item => item && typeof item === 'object' ? { id:String(item.id||item.field_id||''), display:String(item.display||item.name||''), instruction:String(item.instruction||item.prompt||'') } : String(item).slice(0, 230)) }
    : {};

  const normalizePhoneSettingsForPersistence = value => {
    const source = value && typeof value === 'object'
      ? (Array.isArray(value.noticePrompts) ? value.noticePrompts : Array.isArray(value.notices) ? value.notices : [])
      : [];
    const rows = source.slice(0, 8).map((item, index) => {
      let display = '', instruction = '', id = '';
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        display = String(item.display ?? item.name ?? '').trim();
        instruction = String(item.instruction ?? item.prompt ?? '').trim();
        id = String(item.id ?? item.field_id ?? '').trim();
      } else {
        const raw = String(item ?? '');
        const separator = raw.indexOf('|');
        display = (separator < 0 ? raw : raw.slice(0, separator)).trim();
        instruction = separator < 0 ? '' : raw.slice(separator + 1).trim();
      }
      if (!id) {
        const identity = display + '|' + instruction + '|' + index;
        let hash = 2166136261;
        for (let cursor = 0; cursor < identity.length; cursor += 1) hash = Math.imul(hash ^ identity.charCodeAt(cursor), 16777619);
        id = 'legacy-' + index + '-' + (hash >>> 0).toString(16);
      }
      return display || instruction ? { id: id.slice(0, 120), display, instruction } : null;
    }).filter(Boolean);
    return { noticePrompts: rows };
  };

async function saveSupabaseCharacter(character, expectedUserId) {
    const limits=[["公開介紹",character.intro,2000],["開場白",character.opening,1000],["角色人格設定",character.personalityProfile?.coreTraits,15000],["人格愛好喜歡",character.personalityProfile?.likes,500],["人格愛好不喜歡",character.personalityProfile?.dislikes,500],["日程",character.encounterScheduleDescription,500],["私密設定",character.privateInfo,10000]];
    const over=limits.filter(([,value,max])=>characterTextLength(value)>max).map(([label,,max])=>label+"（"+max+"字）");
    if(over.length)throw new Error("以下欄位超過字數上限，請刪減後再儲存："+over.join("、"));
    const client = window.mySupabase;
    if (!client || !expectedUserId) throw new Error('請先使用 Google 帳號登入，再儲存角色。');
    character.tags = validateCharacterTags(Array.isArray(character.tags) ? character.tags : []);
    character.worldviewTags = window.PoyozzCityMap.normalizeWorldviewTags(character.worldviewTags);

    // 先用登入者專屬 RPC 取得生日，避免未成年作者勾選 NSFW 後才收到泛用的 RLS 寫入錯誤。
    // 資料庫 INSERT／UPDATE 年齡政策仍是最終安全防線。
    if (character.isNSFW === true) {
      const { data: privateProfile, error: privateProfileError } = await client.rpc('get_my_private_profile_data');
      if (privateProfileError) throw new Error('讀取年齡資格失敗，請重新登入後再試。');
      const birthdate = String(privateProfile?.birthdate || '');
      const today = new Date();
      const cutoff = new Date(today.getFullYear() - 18, today.getMonth(), today.getDate());
      const cutoffDate = cutoff.getFullYear() + '-' + String(cutoff.getMonth()+1).padStart(2,'0') + '-' + String(cutoff.getDate()).padStart(2,'0');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate) || birthdate > cutoffDate) {
        throw new Error('[年齡未達許可] 此帳號未滿 18 歲或尚未完成生日驗證，無法建立或修改 NSFW 角色。');
      }
    }

    const { data: authResult, error: authError } = await client.auth.getUser();
    if (authError || authResult?.user?.id !== expectedUserId) {
      throw new Error('登入狀態驗證失敗，請重新登入後再儲存角色。');
    }

    const ageValue = String(character.age ?? '').trim();
    if (ageValue.length > 25) throw new Error('角色年齡描述最多 25 字。');
    // Character age is descriptive text (e.g.「28（實際 3000）」), not the
    // account-age eligibility value. Adult access is checked via profiles.birthdate.
    const age = ageValue || null;

    const nextVisibility = character.visibility === 'public' ? 'public' : 'private';
    // 公開必須由創作者明確勾選權利確認；私密草稿不會自動視為已確認。
    const rightsConfirmed = character.rightsConfirmed === true || character.rightsConfirmed === 'true';
    if (nextVisibility === 'public' && !rightsConfirmed) {
      throw new Error('公開角色前，請先勾選「我確認角色沒有侵犯智慧財產權、形象或其他任何權利。」');
    }
    // 先讀取既有上架紀錄，避免 upsert 把首次公開時間或資格重設。
    const { data: existingCharacter, error: existingCharacterError } = await client
      .from('characters')
      .select('name, intro, race, style, tags, phone_settings, visibility, first_published_at, latest_eligible, rights_confirmed, nsfw_workplace_warning, is_nsfw, deleted_at')
      .eq('id', character.id)
      .eq('author_id', expectedUserId)
      .maybeSingle();
    if (existingCharacterError) {
      throw new Error('讀取角色上架紀錄失敗：' + existingCharacterError.message);
    }
    if (existingCharacter?.deleted_at) {
      throw new Error('此角色已被刪除，不能重新公開或修改。若要創作新版本，請建立新角色。');
    }

    // 角色卡儲存先做確定性的欄位差異判斷；這裡只產生整理決策，不呼叫模型、不阻擋一般儲存。
    const { data: existingPrivateProfile, error: existingPrivateProfileError } = await client
      .from('character_private_info')
      .select('private_info, personality_profile')
      .eq('character_id', character.id)
      .eq('author_id', expectedUserId)
      .maybeSingle();
    if (existingPrivateProfileError) {
      throw new Error('讀取角色舊版隱藏設定失敗：' + existingPrivateProfileError.message);
    }

    const aiOrganizationDecision = window.PoyozzCoreUtils.classifyCharacterProfileChanges({
      existingCharacter, existingPrivateProfile, character,
      normalizePersonalityProfile, rowPhoneSettingsForDiff
    });

    const firstPublishedAt = existingCharacter?.first_published_at ||
      (nextVisibility === 'public' ? new Date().toISOString() : null);
    // 「最新角色」資格只看首次公開時間的 24 小時窗口。
    // 轉私密不重設首次公開時間；24 小時內重新公開仍可回到最新，超過期限則不可。
    const firstPublishedMs = firstPublishedAt ? new Date(firstPublishedAt).getTime() : NaN;
    const latestEligible = Number.isFinite(firstPublishedMs) &&
      Date.now() - firstPublishedMs >= 0 &&
      Date.now() - firstPublishedMs <= DAY;

    const row = {
      id: character.id,
      author_id: expectedUserId,
      name: String(character.name || '').trim(),
      title: null,
      gender: character.gender || null,
      age,
      avatar_url: character.primaryIllustrationPath ? null : (character.image || null),
      avatar_video_path: character.avatarVideoPath || null,
      visibility: nextVisibility,
      review_status: nextVisibility === 'public' ? 'approved' : 'draft',
      first_published_at: firstPublishedAt,
      latest_eligible: latestEligible,
      rights_confirmed: rightsConfirmed || existingCharacter?.rights_confirmed === true,
      intro: character.intro || '',
      race: character.race || '',
      style: character.style || '',
      phone_settings:normalizePhoneSettingsForPersistence(character.phoneSettings),
      nsfw_workplace_warning: character.nsfwWorkplaceWarning === true,
      is_nsfw: character.isNSFW === true,
      tags: Array.isArray(character.tags) ? character.tags : [],
      worldview_tags: character.worldviewTags
    };

    const { error: characterError } = await client
      .from('characters')
      .upsert(row, { onConflict: 'id' });
if (characterError) {
      throw new Error('角色資料寫入 Supabase 失敗：' + characterError.message);
    }
    invalidatePublicCharacterRowsCache();
    // 隱藏設定獨立儲存，characters 公開資料列永遠不包含 privateInfo。
    const { error: privateInfoError } = await client
      .from('character_private_info')
      .upsert({
        character_id: character.id,
        author_id: expectedUserId,
        private_info: String(character.privateInfo || ''),
        personality_profile: normalizePersonalityProfile(character.personalityProfile)
      }, { onConflict: 'character_id' });
    if (privateInfoError) {
      throw new Error('角色基本資料已寫入，但隱藏設定儲存失敗：' + privateInfoError.message);
    }
    const { data: verifiedPrivateInfo, error: privateInfoVerifyError } = await client
      .from('character_private_info')
      .select('private_info, personality_profile')
      .eq('character_id', character.id)
      .eq('author_id', expectedUserId)
      .maybeSingle();
    if (privateInfoVerifyError) throw new Error('角色隱藏設定寫入後無法回讀：' + privateInfoVerifyError.message);
    if (!verifiedPrivateInfo || String(verifiedPrivateInfo.private_info || '') !== String(character.privateInfo || '')
      || JSON.stringify(normalizePersonalityProfile(verifiedPrivateInfo.personality_profile)) !== JSON.stringify(normalizePersonalityProfile(character.personalityProfile))) {
      throw new Error('第 7、8、10 項角色設定回讀結果與送出內容不一致，為避免資料遺失，本次請重新儲存。');
    }
    // 重新讀取資料庫，避免 RLS／trigger／資料庫規則拒絕公開卻讓前端顯示成功。
    const { data: savedCharacter, error: verifyError } = await client
      .from('characters')
      .select('visibility, age, first_published_at, latest_eligible, rights_confirmed, nsfw_workplace_warning, deleted_at, phone_settings, worldview_tags')
      .eq('id', character.id)
      .eq('author_id', expectedUserId)
      .maybeSingle();
    if (verifyError) throw new Error('角色已送出寫入，但無法驗證資料庫結果：' + verifyError.message);
    if (!savedCharacter) throw new Error('角色寫入後查不到資料，請檢查 Supabase 權限設定。');
    if (savedCharacter.visibility !== nextVisibility) {
      throw new Error('資料庫中的角色狀態仍是「' + savedCharacter.visibility + '」，沒有成功改成「' + nextVisibility + '」。請檢查 Supabase RLS 政策或資料庫 trigger。');
    }
    if (String(savedCharacter.age ?? '') !== ageValue) {
      throw new Error('角色年齡回讀結果與送出內容不一致，為避免年齡資料遺失，本次請重新儲存。');
    }
    if (nextVisibility === 'public' && savedCharacter.rights_confirmed !== true) {
      throw new Error('資料庫尚未記錄權利確認，角色不能公開。');
    }
    if (savedCharacter.nsfw_workplace_warning !== (character.nsfwWorkplaceWarning === true)) {
      throw new Error('資料庫中的 NSFW 工作場所提醒未成功保存，請重試。');
    }
    if (JSON.stringify(savedCharacter.worldview_tags || []) !== JSON.stringify(row.worldview_tags || [])) {
      throw new Error('角色世界觀分類回讀結果與送出內容不一致，請重新儲存。');
    }
    const expectedPhonePrompts = Array.isArray(row.phone_settings?.noticePrompts) ? row.phone_settings.noticePrompts : [];
    const savedPhonePrompts = Array.isArray(savedCharacter.phone_settings?.noticePrompts) ? savedCharacter.phone_settings.noticePrompts : [];
    if (JSON.stringify(savedPhonePrompts) !== JSON.stringify(expectedPhonePrompts)) {
      throw new Error('手機設定回讀結果與送出內容不一致，請重新儲存。');
    }

    // Every save performs an idempotent freshness check. The database queues work only when
    // source content changed, the previous job failed, or the saved profile schema is outdated.
    // A current profile is reused; this RPC does not itself call an AI model.
    let profileQueueError = null;
    try {
      const { error: enqueueError } = await client.rpc('enqueue_character_profile_organization', {
        p_character_id: character.id,
        p_source_changed: aiOrganizationDecision.requiresDerivedRefresh === true
      });
      if (enqueueError) {
        profileQueueError = '角色已儲存，但 AI 角色資料整理尚未排入佇列：' + enqueueError.message;
        console.warn('character_profile_enqueue_failed', { code: enqueueError.code || 'enqueue_failed' });
      }
    } catch (enqueueError) {
      profileQueueError = '角色已儲存，但 AI 角色資料整理尚未排入佇列。';
      console.warn('character_profile_enqueue_failed');
    }

    // 每個角色先沿用最新的一筆故事；沒有故事時才新增，避免每次編輯都重複建立。
    const { data: existingStory, error: lookupError } = await client
      .from('character_stories')
      .select('id')
      .eq('character_id', character.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lookupError) {
      return { storyError: '角色已儲存，但讀取故事資料失敗：' + lookupError.message, profileQueueError };
    }

    const storyRow = {
      character_id: character.id,
      story_name: String(character.name || '角色') + '的故事',
      description: character.intro || '',
      opening_message: character.opening || '',
      visibility: character.visibility === 'public' ? 'public' : 'private'
    };

    let storyResult;
    if (existingStory?.id) {
      storyResult = await client
        .from('character_stories')
        .update(storyRow)
        .eq('id', existingStory.id);
    } else {
      storyResult = await client
        .from('character_stories')
        .insert(storyRow);
    }

    if (storyResult.error) {
      return { storyError: '角色已儲存，但開場故事儲存失敗：' + storyResult.error.message, profileQueueError };
    }

    return { storyError: null, profileQueueError, visibility: savedCharacter.visibility, rightsConfirmed: savedCharacter.rights_confirmed === true, firstPublishedAt: savedCharacter.first_published_at ? new Date(savedCharacter.first_published_at).getTime() : null, latestEligible: savedCharacter.latest_eligible !== false, aiOrganizationDecision };
  }

  const stablePersonaJson = value => JSON.stringify(value, (key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))) : item);

  async function saveSupabaseProfile(account) {
    if (!account?.uid || !window.mySupabase) throw new Error('無法確認登入帳號或 Supabase 連線。');
    const payload = {
      handle: account.handle || ('user_' + account.uid.replace(/-/g, '').slice(0, 12)),
      nickname: account.nickname,
      avatar_url: account.avatar || null,
      bio: account.bio || '',
      birthdate: account.birthdate || null,
      persona_presets: Array.isArray(account.personas) ? account.personas : []
    };
    // Profile writes go through an owner-checked RPC so private columns remain
    // unreadable through the Data API while the owner can still update them.
    const { data, error } = await window.mySupabase.rpc('save_my_profile', {
      p_handle: payload.handle,
      p_nickname: payload.nickname,
      p_avatar_url: payload.avatar_url,
      p_bio: payload.bio,
      p_birthdate: payload.birthdate,
      p_persona_presets: payload.persona_presets
    });
    if (error) throw new Error('儲存個人資料失敗：' + error.message);
    if (!data || data.id !== account.uid) throw new Error('雲端未確認儲存結果，請稍後重試。');
    const { data: privateData, error: privateError } = await window.mySupabase.rpc('get_my_private_profile_data');
    if (privateError) throw new Error('驗證個人專屬資料失敗：' + privateError.message);
    if (!privateData || String(privateData.birthdate || '') !== String(payload.birthdate || '')) throw new Error('雲端回讀的出生日期與送出內容不一致，請重新儲存。');
    if (stablePersonaJson(privateData.persona_presets || []) !== stablePersonaJson(payload.persona_presets)) throw new Error('雲端回讀的人設內容與送出內容不一致，請重新儲存。');
  }

  async function savePersonaPresets(account) {
    if (!account?.uid || !window.mySupabase) throw new Error('無法確認登入帳號或 Supabase 連線。');
    // Reuse that verified result instead of issuing a second identical private-profile RPC.
    await saveSupabaseProfile(account);
  }

  async function loginWithGoogle() {
    try {
      // OAuth 返回路徑只保存實際目的地，不可把登入遮罩本身一起保存，
      // 否則登入成功後會再次開啟同一個登入視窗。
      const { overlay: _loginOverlay, ...currentRoute } = route || {page:'citymap'};
      const requestedNext = route?.overlay?.next;
      const next = requestedNext?.page ? requestedNext : (currentRoute.page ? currentRoute : {page:'citymap'});
      localStorage.setItem('personaX_login_next', JSON.stringify(next));

      const { error } = await window.mySupabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          // 使用目前站台作為 OAuth callback；預設沿用 Google 已登入帳號，
          // 需要切換帳號時由使用者主動選擇，不強制每次登入都跳帳號選擇器。
          redirectTo: window.location.origin
        }
      });

      if (error) {
        localStorage.removeItem('personaX_login_next');
        console.error('Google 登入失敗：', error);
        alert('登入失敗：' + error.message);
      }
    } catch (error) {
      localStorage.removeItem('personaX_login_next');
      console.error('Google 登入例外：', error);
      alert('登入失敗，請稍後再試。');
    }
  }

  // 先以 getSession() 完成每次頁面載入的雲端資料初始化，再處理後續登入／登出事件。
  // 不可用 localStorage 的 signedIn 狀態跳過初始化：該狀態只是快取，不能代表本頁已載入雲端資料。
  // TOKEN_REFRESHED / USER_UPDATED 不重載整批資料，避免不必要的 PostgREST 請求。
  // readyState 防止腳本在 load 事件之後才執行時，初始化回呼永遠不會觸發。
  const bootstrapSupabaseAuth = async () => {
    try {
      if (!window.mySupabase?.auth) {
        render();
        return;
      }
      let authBootstrapped = false;
      window.mySupabase.auth.onAuthStateChange((event, session) => {
        if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
        if (!authBootstrapped) return;
        if (event === 'SIGNED_IN') {
          const nextUid = session?.user?.id || null;
          if (nextUid && state?.signedIn && state.account?.uid === nextUid) return;
          syncSupabaseUser(session?.user || null);
        } else if (event === 'SIGNED_OUT') {
          if (!state?.signedIn && !state?.account) return;
          syncSupabaseUser(null);
        }
      });

      const { data, error } = await window.mySupabase.auth.getSession();
      if (error) {
        console.error('Supabase Session 讀取失敗：', error);
        render();
        return;
      }
      authBootstrapped = true;
      syncSupabaseUser(data?.session?.user || null);
      // 首次啟動的預設路由是 citymap；syncSupabaseUser 為避免後續事件重繪地圖，
      // 會只更新地圖帳戶列。首次 hydration 仍必須完成一次完整 render，否則主畫面會空白。
      if (route?.page === 'citymap') render();
    } catch (error) {
      console.error('Supabase Auth 初始化失敗：', error);
      // 初始化任何非預期錯誤都必須解除空白首屏；後續可由使用者重新登入。
      render();
    }
  };
  if (document.readyState === 'complete') {
    void bootstrapSupabaseAuth();
  } else {
    window.addEventListener('load', bootstrapSupabaseAuth, { once: true });
  }


/* Local prototype. Never use local balances or IDs as server authorization. */
const STORE_KEY = 'personax-v3';
const OLD_KEY = 'personax-v2-demo';
const DAY = 86400000;

const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[char]));
const e = escapeHTML;
function replaceRoleplayVariables(value, userName = '你', charName = '角色') {
  return String(value ?? '').replace(/\{\s*(USER|CHAR)\s*\}/giu, (_, token) =>
    token.toUpperCase() === 'USER' ? String(userName || '你') : String(charName || '角色')
  );
}
const id = () => {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  // 舊版瀏覽器若沒有 randomUUID，也必須產生資料庫可接受的 UUID，
  // 否則聊天／訊息會被 isUuid() 靜默略過，無法同步到雲端。
  const bytes = new Uint8Array(16);
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' +
    hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
};
const { countChars, clone, isUuid } = window.PoyozzCoreUtils;

// Feature-only scripts are loaded on first use and shared across concurrent callers.
const runtimeModuleLoadPromises = new Map();
function loadRuntimeModule(src) {
  if (runtimeModuleLoadPromises.has(src)) return runtimeModuleLoadPromises.get(src);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.poyozzRuntimeModule = src;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      runtimeModuleLoadPromises.delete(src);
      reject(new Error('載入功能模組失敗：' + src));
    };
    document.head.appendChild(script);
  });
  runtimeModuleLoadPromises.set(src, promise);
  return promise;
}
const timeText = value => new Date(value).toLocaleString('zh-TW');

function currentUserCanViewNsfw() {
  const birthdate = String(state.account?.birthdate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate)) return false;
  const today = new Date();
  const cutoff = new Date(today.getFullYear() - 18, today.getMonth(), today.getDate());
  const cutoffDate = cutoff.getFullYear() + '-' + String(cutoff.getMonth()+1).padStart(2,'0') + '-' + String(cutoff.getDate()).padStart(2,'0');
  return birthdate <= cutoffDate;
}
function canViewCharacterNsfw(character) {
  if (character?.isNSFW !== true) return true;
  // 作者可管理自己的 NSFW 角色；其他人必須登入且通過成年資格。
  // cloudPublic 只代表資料來自公開目錄，絕不能視為已通過年齡驗證。
  const uid = currentUser()?.uid || null;
  if (uid && uid === character.authorId) return true;
  if (!uid) return false;
  return currentUserCanViewNsfw();
}
function availableExploreTags() {
  const tags = new Set();
  for (const character of (state.characters || [])) {
    if (!canViewCharacterNsfw(character) ||
        character.visibility !== 'public' || character.deletedAt ||
        character.cloudPublic === false || character.localOnly === true ||
        String(character.id || '').startsWith('seed-')) continue;
    for (const rawTag of (Array.isArray(character.tags) ? character.tags : [])) {
      const tag = normalizeCharacterTag(rawTag);
      if (validCharacterTag(tag)) tags.add(tag);
    }
  }
  return [...tags].sort((a,b) => a.localeCompare(b, 'zh-Hant'));
}
function availableCharacterTags(excludeCharacterId=null) {
  const tags=new Set(),uid=currentUser()?.uid||null;
  for(const character of state.characters||[]){
    if(!character||character.deletedAt||character.id===excludeCharacterId)continue;
    const isOwner=Boolean(uid&&character.authorId===uid);
    const isPublic=character.visibility==='public'&&character.cloudPublic!==false&&character.localOnly!==true;
    if(!isOwner&&!isPublic)continue;
    for(const rawTag of Array.isArray(character.tags)?character.tags:[]){
      const tag=normalizeCharacterTag(rawTag);
      if(validCharacterTag(tag))tags.add(tag);
    }
  }
  return [...tags].sort((a,b)=>a.localeCompare(b,'zh-Hant'));
}

/* Chinese, English, digits, spaces and basic punctuation, including fullwidth. */
function validName(value, minimum = 1) {
  const text = String(value).trim();
  return countChars(text) >= minimum && countChars(text) <= 25 &&
    /^[\p{Script=Han}A-Za-zＡ-Ｚａ-ｚ0-9０-９ \u3000_\uFF3F\-－:：()（）]+$/u.test(text);
}
const NAME_HELP = '最多25字，可用中文、英文、數字、空格及 -：()_，支援對應全型符號。';

const svg = (paths, extra = '') =>
  `<svg class="icon ${extra}" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;

const ICON = {
  home:svg('<circle cx="11" cy="11" r="7"></circle><path d="m16 16 5 5"></path>'),
  chat:svg('<path d="M21 11a9 9 0 0 1-9 9H4l-2 2V11a9 9 0 0 1 19 0Z"></path>','chat-nav-icon'),
  create:svg('<circle cx="9" cy="7" r="4"></circle><path d="M2 21v-2a7 7 0 0 1 12-5M18 13v8M14 17h8"></path>'),
  shop:svg('<path d="M3 9h18l-1.5 12h-15L3 9Z"></path><path d="M8 9V6a4 4 0 0 1 8 0v3"></path>'),
  profile:svg('<circle cx="12" cy="8" r="4"></circle><path d="M4 21v-2a8 8 0 0 1 16 0v2Z"></path>'),
  notifications:svg('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4"></path>'),
  favorites:svg('<path d="M12 21 3 12a5 5 0 0 1 9-6 5 5 0 0 1 9 6Z"></path>'),
  back:svg('<path d="m14 5-7 7 7 7"></path>'),
  forward:svg('<path d="m10 5 7 7-7 7"></path>'),
  album:svg('<rect x="3" y="4" width="18" height="16" rx="3"></rect><circle cx="8" cy="9" r="1.5"></circle><path d="m4 17 5-5 4 4 3-3 5 5"></path>'),
  diary:svg('<path d="M5 3h14v18H5zM3 7h4M3 12h4M3 17h4M10 8h5M10 12h5M10 16h3"></path>'),
  phone:svg('<rect x="6" y="2" width="12" height="20" rx="2"></rect><path d="M10 18h4"></path>'),
  search:svg('<circle cx="10.5" cy="10.5" r="6.5"></circle><path d="m16 16 4 4"></path>'),
  plus:svg('<path d="M12 5v14M5 12h14"></path>'),
  send:svg('<path d="m3 11 18-8-8 18-2.5-7.5L3 11Z"></path><path d="m10.5 13.5 4-4"></path>'),
  menu:svg('<path d="M4 6h16M4 12h16M4 18h16"></path>'),
  pin:svg('<path d="M9 3h6l-1 6 4 4v2H6v-2l4-4-1-6ZM12 15v7"></path>'),
  copy:svg('<rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"></path>'),
  trash:svg('<path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"></path>'),
  flag:svg('<path d="M5 21V4m0 0c5-4 9 4 14 0v11c-5 4-9-4-14 0"></path>'),
  edit:svg('<path d="m4 16.5-.8 4.3 4.3-.8L19 8.5 15.5 5 4 16.5Z"></path><path d="m13.8 6.7 3.5 3.5"></path>')
};

const LOGO_URL = './LOGO_WEBLOGO.webp';
document.querySelectorAll('.logo-img').forEach(img => img.src = LOGO_URL);

const seeds = [
 ['封以恆','male','33',['CEO','深情','掌控感'],'12.8萬','photo-1500648767791-00dcc994a43e','冷峻強勢的 CEO，只有在你面前會露出不為人知的溫柔。'],
 ['沈知言','male','29',['醫生','溫柔','日常'],'8.6萬','photo-1535713875002-d1d0cf377fde','總是耐心聽你說話的年輕醫生，平靜外表下藏著很深的在意。'],
 ['顧晚晴','female','27',['作家','知性','慢熱'],'6.2萬','photo-1494790108377-be9c29b29330','喜歡在深夜寫故事的作家，也許下一個故事主角就是你。'],
 ['林澈','male','25',['校園','陽光','戀愛'],'4.9萬','photo-1507003211169-0a1dd7228f2d','笑起來很有感染力的校園人氣人物，對你的反應總是特別明顯。'],
 ['蘇晚棠','female','31',['姐姐','成熟','療癒'],'3.7萬','photo-1544005313-94ddf0286df2','成熟可靠的姐姐系角色，擅長在你需要時給你剛剛好的陪伴。'],
 ['裴修然','male','35',['總裁','冷淡','反差'],'9.1萬','photo-1501196354995-cbb51c65aaea','看似拒人於千里之外，實際上只是不知道怎麼對你坦白。'],
 ['夏妍','female','24',['音樂','可愛','陪伴'],'2.8萬','photo-1488426862026-3ee34a7d66df','喜歡唱歌與分享生活的小太陽，和她聊天很容易忘記時間。'],
 ['周沉','male','30',['刑警','懸疑','保護'],'7.4萬','photo-1506794778202-cad84cf45f1d','沉默寡言的刑警，習慣把危險擋在你之前。']
];

function seedCharacters() {
  return seeds.map((r,i) => ({
    id:'seed-' + (i+1), name:r[0], gender:r[1], age:r[2], race:'人類',
    tags:r[3], chats:r[4], users:null,
    image:`https://images.unsplash.com/${r[5]}?auto=format&fit=crop&w=800&q=80`,
    intro:r[6],
    opening:`**${r[0]}抬起頭，看向你。**\n「你來了，今天想聊些什麼？」`,
    privateInfo:'', style:'', visibility:'public',
    authorId:'personax-studio', owner:false,
    createdAt:Date.now()-i*3600000
  }));
}

function freshState() {
  return {
    version:3,
    signedIn:false,
    account:null,
    theme:'night',
    characters:seedCharacters(),
    sessions:{},
    favorites:[],
    preferences:[],
    following:[],
    comments:{},
    authors:{
      'personax-studio':{
        uid:'personax-studio', nickname:'PersonaX工作室',
        bio:'在不同的故事中，探索不同的相遇。',
        avatar:'', fans:128
      }
    },
    ledger:[],
    purchases:[],
    notifications:[{
      id:id(), title:'歡迎來到 PersonaX',
      body:'開始探索角色，建立屬於你的故事。', read:false, at:Date.now()
    }]
  };
}

function cleanOldText(text) {
  return String(text ?? '').replace(
    /\s*［(?:固定示範回覆，非 AI 生成|空白送出的接續示範，非 AI 生成)］/g,''
  );
}

function migrateOld(old) {
  const next = freshState();
  if (!old || !Array.isArray(old.characters)) return next;

  next.account = old.user || null;
  next.signedIn = !!old.user;
  if (next.account) next.account.silver ??= 0;

  next.characters = old.characters.map(c => ({
    ...c,
    authorId:c.authorId || (c.owner ? 'demo-local-account' : 'personax-studio'),
    users:c.users ?? c.userCount ?? null
  }));
  next.authors = {...next.authors,...(old.authors || {})};
  next.comments = old.comments || {};
  next.favorites = old.favorites || [];
  next.preferences = old.preferences || [];
  next.following = old.following || [];

  for (const [characterId,chat] of Object.entries(old.chats || {})) {
    if (!next.characters.some(c => c.id === characterId)) continue;

    const sessionId = id();
    next.sessions[sessionId] = {
      id:sessionId, characterId,
      name:'', archived:false,
      hidden:!!chat.hidden, pinned:!!chat.pinned,
      persona:chat.persona || '',
      suggestions:chat.suggestions !== false,
      background:chat.settings?.background || 'avatar',
      startedAt:chat.startedAt || chat.messages?.[0]?.at || Date.now(),
      messages:(chat.messages || []).map(m => ({...m,text:cleanOldText(m.text)})),
      memories:chat.memories || [],
      album:chat.album || []
    };

    for (const archive of chat.archives || []) {
      const archiveId = id();
      next.sessions[archiveId] = {
        id:archiveId, characterId,
        name:[...String(archive.name || '舊的回憶')].slice(0,25).join(''),
        archived:true, hidden:false, pinned:false,
        persona:archive.persona || '',
        suggestions:true, background:chat.settings?.background || 'avatar',
        startedAt:archive.startedAt || Date.now(),
        archivedAt:archive.archivedAt || Date.now(),
        messages:(archive.messages || []).map(m => ({...m,text:cleanOldText(m.text)})),
        memories:archive.memories || [], album:archive.album || []
      };
    }
  }

  if (next.account) {
    next.ledger.push({
      id:id(), currency:'diamond',
      change:Number(next.account.diamonds || 0),
      balance:Number(next.account.diamonds || 0),
      reason:'轉入既有本機餘額', at:Date.now()
    });
  }
  return next;
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (saved?.version === 3 && Array.isArray(saved.characters) && saved.sessions) {
      const restored = {...freshState(),...saved};
      if (restored.account?.uid) restored.sessions = filterDeletedChatSessions(restored.account.uid, restored.sessions);
      return restored;
    }
    return migrateOld(JSON.parse(localStorage.getItem(OLD_KEY)));
  } catch (error) {
    console.warn(error);
    return freshState();
  }
}

let state = load();
let walletLedgerLoadError = '';

// 一次性清除舊版共用 localStorage 中無法確認所屬帳號的聊天，避免升級後仍顯示跨帳號紀錄。
// 已同步的正式聊天會在登入後依目前 UID 從 Supabase 重新載入。
const CHAT_ISOLATION_MIGRATION_KEY = 'personax-chat-isolation-v1';
try {
  if (localStorage.getItem(CHAT_ISOLATION_MIGRATION_KEY) !== 'done') {
    // 保留一份不會載入畫面的舊資料備份，避免未同步到雲端的聊天無法復原。
    if (Object.keys(state.sessions || {}).length) {
      localStorage.setItem('personax-chat-legacy-quarantine-v1', JSON.stringify(state.sessions));
    }
    state.sessions = {};
    state.characters = state.characters.filter(character =>
      !character.cloudSnapshotOnly && character.visibility !== 'private'
    );
    localStorage.setItem(CHAT_ISOLATION_MIGRATION_KEY, 'done');
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  }
} catch (error) {
  console.warn('聊天帳號隔離初始化失敗：', error);
}

// 重新載入時若本機記錄為待刪除，先等 Supabase 確認狀態及錢包餘額，再顯示狀態視窗。
let pendingDeletionWalletSyncUid =
  state.account?.accountDeletionPending && state.account?.uid
    ? state.account.uid
    : null;
let route = {page:'citymap'};
const GROUP_CONTINUE_SENTINEL = '（請接續目前的故事。）';
// Encounter continuation intentionally reuses the existing continuation marker.
// Keep blank-send behavior identical across single, group, and Encounter chats.
const ENCOUNTER_CONTINUE_SENTINEL = GROUP_CONTINUE_SENTINEL;
const ENCOUNTER_DISCOVERY_SENTINEL = '[POYOZZ_ENCOUNTER_DISCOVERY_EVENT]';
const encounterDiaryDisplayText = value => String(value||'').replaceAll(ENCOUNTER_DISCOVERY_SENTINEL,'等他發現你').replaceAll(GROUP_CONTINUE_SENTINEL,'').trim();
let personaPickerSelection = null;
let groupPersonaPickerSelection = null;
let newStorySetup = null;
let newStoryPersonaSelection = null;
let groupPrototype = {step:1,draft:{name:'',world:'',mode:'shared',scenes:[{name:'初始相遇',description:''}],memberIds:[],playerName:'',playerPersona:'',worldCharacterId:''},active:null,turn:0,messages:[],groups:[],groupPreviews:{},groupMembers:{},groupsLoaded:false,loadingGroups:false,loading:false,sending:false,pendingRequest:null,ownerUid:null,formError:'',loadError:'',openError:'',failedGroupId:null,openRequestId:0,groupListOffset:0,groupListHasMore:false,groupPinnedLoaded:false,groupPinnedOffset:0,groupPinnedHasMore:null,groupListObserver:null,historyCursor:null,historyHasMore:false,historyLoading:false,historyError:'',historyScrollAnchor:null};
let chatSessionListPager = {...window.PoyozzListPagination.createState('chatSessions'),ownerUid:null,pinnedLoaded:false,pinnedOffset:0,pinnedHasMore:null,initialLoaded:false};
let chatListPaginationObserver=null;
let search = '';
let filter = 'recommended';
let popularPeriod = 'all';
let exploreSearchTimer = null;
let exploreTags = [];
let limit = window.PoyozzListPagination?.pageSize('explore')||20;
let batch = 0;
let chatSearch = '';
let chatSearchExpanded = false;
let chatSearchCloudTimer=null;
let groupCharacterSearch = '';
let groupCharacterPickerPager=window.PoyozzListPagination.createState('groupCharacterPicker',{uid:null,request:0,items:[],initialized:false,error:''});
let groupCharacterPickerSearchTimer=null;
let groupExpandedMemberId = null;
let groupCharacterIntroExpandedId = null;
let hideList = false;
let banner = 0;
let draftCharacter = null;
let draftTags = [];
let draftImage = '';
let draftIllustrations = [];
let draftPrimaryIllustrationPath = '';
let editorIllustrationHydration = {characterId:null,status:'idle',promise:null,error:null};
let draftVideoFile = null;
let draftVideoPath = '';
let draftVideoPreviewUrl = '';
let profileImage = '';
let isCompressingCharacterImage = false;
let characterImageCompressionRequest = 0;
let replyId = null;
let replyDraftVariant = 0;
let toastTimer;
let gridObserver;

const drafts = {};
const currentUser = () => state.signedIn ? state.account : null;
const currentSession = () => state.sessions[route.id] || null;
const currentCharacter = () => state.characters.find(c => c.id === route.id);
const cloudSessionImageUrlCache = new Map();
const cloudSessionImageUrlInflight = new Map();
function sessionCharacter(s) {
  if (!s) return null;
  const found = s.forceCloudSnapshot ? null : state.characters.find(c =>
    c.id === s.characterId && !(c.cloudSnapshotOnly && s.cloudCharacterSnapshotLoaded===true)
  );
  if (found) {
    const snap=s.cloudCharacterSnapshot;
    const portraitPath=snap?.imagePath||snap?.primaryIllustrationPath||snap?.primary_illustration_path||
      found.imagePath||found.primaryIllustrationPath||found.primary_illustration_path||'';
    const uid=currentUser()?.uid||'';
    const cached=portraitPath&&uid&&s.id?cloudSessionImageUrlCache.get(uid+':'+s.id+':'+portraitPath):null;
    const cachedImage=cached&&cached.expiresAt>Date.now()?cached.url:'';
    const image=cachedImage||safeImage(found.image)||safeImage(found.avatar_url)||'';
    const deletedAt=snap?.deletedAt||found.deletedAt||null;
    return image===found.image&&found.deletedAt===deletedAt?found:{...found,image,deletedAt};
  }
  const snap = s.cloudCharacterSnapshot;
  if (!snap || snap.id !== s.characterId) return null;
  const uid=currentUser()?.uid||'';
  const portraitPath=snap.imagePath||snap.primaryIllustrationPath||snap.primary_illustration_path||'';
  const imageCacheKey=portraitPath&&uid&&s.id ? uid+':'+s.id+':'+portraitPath : '';
  const cachedImage=imageCacheKey ? cloudSessionImageUrlCache.get(imageCacheKey) : null;
  const hydratedImage=cachedImage&&cachedImage.expiresAt>Date.now()?cachedImage.url:'';
  const snapshotImage=safeImage(snap.image)||safeImage(snap.avatar_url)||'';
  return {...snap, image:hydratedImage || snapshotImage, id:s.characterId, name:snap.name || s.characterName || '角色',
    visibility:snap.visibility || 'private', reviewStatus:'draft',
    authorId:Object.prototype.hasOwnProperty.call(snap,'authorId') ? snap.authorId : '',
    creatorDisplayName:snap.creatorDisplayName || '',
    creatorHandleSnapshot:snap.creatorHandleSnapshot || '',
    accountArchivedAt:snap.accountArchivedAt || null,
    firstPublishedAt:snap.firstPublishedAt || null, deletedAt:snap.deletedAt || null,
    owner:false, cloudSnapshotOnly:true};
}
async function hydrateCloudSessionCharacterImage(s) {
  const snap=s?.cloudCharacterSnapshot;
  const uid=currentUser()?.uid||'';
  const liveCharacter=state.characters.find(character=>character.id===s.characterId);
  const path=snap?.imagePath||snap?.primaryIllustrationPath||snap?.primary_illustration_path||
    liveCharacter?.imagePath||liveCharacter?.primaryIllustrationPath||liveCharacter?.primary_illustration_path||'';
  if(!s?.cloudOwned||!uid||!path) return;
  const key=uid+':'+s.id+':'+path;
  const cached=cloudSessionImageUrlCache.get(key);
  if(cached&&cached.expiresAt>Date.now()) return;
  if(cloudSessionImageUrlInflight.has(key)) return cloudSessionImageUrlInflight.get(key);
  const request=(async()=>{
    const url=await getCharacterIllustrationSignedUrl(path,{forceRefresh:!!cached});
    const currentCharacter=state.characters.find(character=>character.id===s.characterId);
    const currentPath=s.cloudCharacterSnapshot?.imagePath||s.cloudCharacterSnapshot?.primaryIllustrationPath||s.cloudCharacterSnapshot?.primary_illustration_path||
      currentCharacter?.imagePath||currentCharacter?.primaryIllustrationPath||currentCharacter?.primary_illustration_path||'';
    if((currentUser()?.uid||'')!==uid||state.sessions?.[s.id]!==s||currentPath!==path)return;
    cloudSessionImageUrlCache.set(key,{url,expiresAt:Date.now()+55*60*1000});
    if(route.page==='chat'||(route.id===s.id&&(route.page==='conversation'||route.page==='session-detail')))render();
  })();
  cloudSessionImageUrlInflight.set(key,request);
  try{await request;}finally{if(cloudSessionImageUrlInflight.get(key)===request)cloudSessionImageUrlInflight.delete(key);}
}
function canAccessSessionCharacter(s,c) {
  const uid = currentUser()?.uid;
  const ownedCloudSession = !!s?.cloudOwned && !!uid && s.cloudOwnerUid === uid;
  const existingLocalSession = !!s?.id && !!uid && !s.cloudOwned &&
    state.sessions?.[s.id]?.characterId === s.characterId;
  return !!c && (accessible(c) || ownedCloudSession || existingLocalSession);
}
const isMobile = () => matchMedia('(max-width:767px)').matches;

let localStorageCompactMode = false;
let localStorageQuotaWarningShown = false;

function compactCloudSessionForLocalStorage(session) {
  if(!session?.cloudOwned||!session.cloudOwnerUid)return session;
  const messages=Array.isArray(session.messages)?session.messages:[];
  const pendingIds=new Set([
    session.pendingTurn?.userMessageId,
    session.pendingTurn?.assistantMessageId
  ].filter(Boolean));
  const kept=new Map(messages.slice(-5).map(message=>[message.id,message]));
  for(const message of messages){
    if(pendingIds.has(message.id)||message.id==='opening-'+session.id||
       !isUuid(message.id)||message.localOnly===true||message.cloudSynced===false||message.syncPending===true){
      kept.set(message.id,message);
    }
  }
  const {cloudRoleplayMeta:_cloudRoleplayMeta,...safeSession}=session;
  return {
    ...safeSession,
    activeTurnInFlight:false,
    messages:[...kept.values()].sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0)||String(a.id).localeCompare(String(b.id))),
    cloudSessionDataLoaded:false,cloudMessagesLoaded:false,
    cloudHasMoreMessages:false,cloudOldestMessageCursor:null,
    cloudMessagesLoading:false,cloudMessagesError:'',cloudMessagesErrorOlder:false
  };
}

function compactSessionsForLocalStorage(sessions) {
  return Object.fromEntries(Object.entries(sessions||{}).map(([key,session])=>
    [key,compactCloudSessionForLocalStorage(session)]
  ));
}

function compactLocalStateForStorage() {
  return {...state,sessions:compactSessionsForLocalStorage(state.sessions||{})};
}

function compactLocalStateForQuota(sourceState = state) {
  // Cloud-owned chats and cloud-backed character images have durable server
  // copies. Keep their text and relationship data locally, but avoid storing
  // duplicate embedded image payloads in localStorage.
  const characters = (sourceState.characters || []).map(character => {
    const cloudBacked = isUuid(character.id) &&
      (character.cloudSnapshotOnly === true || character.owner !== true);
    if (cloudBacked && typeof character.image === 'string' && /^data:image\//i.test(character.image)) {
      return {...character, image:''};
    }
    return character;
  });
  const sessions = Object.fromEntries(Object.entries(sourceState.sessions || {}).map(([key, session]) => {
    if (!session?.cloudOwned || !session.cloudCharacterSnapshot) return [key, session];
    const snapshot = session.cloudCharacterSnapshot;
    const compactSnapshot = typeof snapshot.image === 'string' && /^data:image\//i.test(snapshot.image)
      ? {...snapshot, image:''}
      : snapshot;
    return [key, compactSnapshot === snapshot ? session : {...session, cloudCharacterSnapshot:compactSnapshot}];
  }));
  return {...sourceState, characters, sessions};
}

function persist() {
  try {
    const baseSnapshot=compactLocalStateForStorage();
    const snapshot=localStorageCompactMode?compactLocalStateForQuota(baseSnapshot):baseSnapshot;
    localStorage.setItem(STORE_KEY,JSON.stringify(snapshot));
    return true;
  } catch (error) {
    const quotaExceeded = error?.name === 'QuotaExceededError' ||
      error?.code === 22 || error?.code === 1014;
    if (quotaExceeded && !localStorageCompactMode) {
      try {
        const compact = compactLocalStateForQuota(compactLocalStateForStorage());
        localStorage.setItem(STORE_KEY,JSON.stringify(compact));
        localStorageCompactMode = true;
        console.warn('本機儲存空間不足：已改用精簡快取，保留最近聊天訊息、待處理回合與雲端資料，並省略雲端已有的重複內嵌圖片。');
        return true;
      } catch (compactError) {
        console.warn('精簡本機快取仍無法保存：',compactError);
      }
    }
    console.warn('本機儲存失敗：',error);
    if (!localStorageQuotaWarningShown) {
      localStorageQuotaWarningShown = true;
      toast('瀏覽器本機快取空間不足；雲端聊天仍會照常同步，但部分離線快取可能無法保存。');
    }
    return false;
  }
}

// One-time rewrite of older local caches: cloud-owned histories are kept in Supabase
// and are rehydrated per conversation, so the local startup snapshot only needs a small tail.
const CHAT_HISTORY_CACHE_COMPACTION_KEY='personax-chat-history-cache-v1';
try {
  if(localStorage.getItem(CHAT_HISTORY_CACHE_COMPACTION_KEY)!=='done'){
    state.sessions=compactSessionsForLocalStorage(state.sessions||{});
    if(persist()){
      if(state.account?.uid)cacheSessionsForUser(state.account.uid);
      localStorage.setItem(CHAT_HISTORY_CACHE_COMPACTION_KEY,'done');
    }
  }
}catch(error){console.warn('聊天本機快取精簡初始化失敗：',error);}

// 僅在網址明確帶上 ?chatDataTest=1 時顯示無成本測試控制項。
const CHAT_DATA_TEST_MODE = new URLSearchParams(location.search).get('chatDataTest') === '1';

// Chat cloud persistence uses the shared, pure UUID validator from core-utils.js.
function chatSessionData(s) {
  const initialOpening = s.initialOpeningMessage ||
    (!s.cloudOwned && s.messages?.[0]?.role === 'assistant' ? s.messages[0] : null);
  const lastMessage = (s.messages || []).at(-1);
  const latestAssistantSuggestionMessage=[...(s.messages||[])].reverse().find(message=>
    message.role==='assistant'&&Array.isArray(message.suggestedReplies)
  );
  return {
    name:s.name || '', archived:!!s.archived, hidden:!!s.hidden,
    encounterMode:s.encounterMode === true, storyMode:s.storyMode === true,
    encounterPlace:typeof s.encounterPlace === 'string' ? s.encounterPlace : null,
    encounterDay:s.encounterDay || (s.startedAt ? new Date(s.startedAt).toLocaleDateString('en-CA') : null),
    encounterSummary:typeof s.encounterSummary==='string'?s.encounterSummary.slice(0,360):'',
    encounterEndedAt:Number(s.encounterEndedAt)||null,
    openingMessage:initialOpening && String(initialOpening.text || '').trim()
      ? {text:String(initialOpening.text),at:Number(initialOpening.at) || Date.now()} : null,
    encounterVisuals:s.encounterVisuals&&typeof s.encounterVisuals==='object'?{
      illustrationId:isUuid(s.encounterVisuals.illustrationId)?s.encounterVisuals.illustrationId:null,
      sceneBackgroundId:isUuid(s.encounterVisuals.sceneBackgroundId)?s.encounterVisuals.sceneBackgroundId:null,
      sceneBackgroundPath:typeof s.encounterVisuals.sceneBackgroundPath==='string'&&/^(\.\/|\/)[A-Za-z0-9_./-]+$/.test(s.encounterVisuals.sceneBackgroundPath)&&!s.encounterVisuals.sceneBackgroundPath.includes('..')?s.encounterVisuals.sceneBackgroundPath:'./encounter-default-scene.webp'
    }:null,
    pinned:!!s.pinned, persona:s.persona || '', personaCustom:s.personaCustom === true || (s.personaCustom !== false && !!s.persona),
    suggestions:s.suggestions !== false,
    suggestedReplies:Array.isArray(s.suggestedReplies) ? s.suggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3) : [],
    initialSuggestedReplies:Array.isArray(s.initialSuggestedReplies) ? s.initialSuggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3) : [],
    background:s.background || 'avatar',
    startedAt:s.startedAt || Date.now(), archivedAt:s.archivedAt || null,
    hasUserMessage:s.cloudHasUserMessage===true ||
      (s.messages||[]).some(message=>message.role==='user'&&String(message.text||'').trim())
        ? true : (s.cloudHasUserMessage===null ? null : false),
    lastMessagePreview:lastMessage ? String(lastMessage.text || '').slice(0,180) : String(s.lastMessagePreview || '').slice(0,180),
    lastMessageAt:Number(lastMessage?.at || s.lastMessageAt || 0) || null,
    lastAssistantMessageAt:Number(s.lastAssistantMessageAt||0)||null,
    lastReadAt:Number(s.lastReadAt||0)||null,
    memories:Array.isArray(s.memories) ? s.memories : [],
    album:Array.isArray(s.album) ? s.album : [],
    roleplayMeta:{
      // Strip legacy parsed display caches before carrying forward session metadata.
      ...Object.fromEntries(Object.entries(s.cloudRoleplayMeta && typeof s.cloudRoleplayMeta === 'object' ? s.cloudRoleplayMeta : {}).map(([messageId,metadata])=>{
        const {displaySegments:_staleDisplaySegments,...safeMetadata}=metadata&&typeof metadata==='object'?metadata:{};
        return [messageId,safeMetadata];
      })),
      ...Object.fromEntries((s.messages || [])
        .filter(message =>
          (message.role === 'user' && (message.aiTargetId || message.commandType)) ||
          (message.role === 'assistant' && message === latestAssistantSuggestionMessage)
        )
        .map(message => [message.id, {
          ...(message.role === 'user' ? {aiTargetId:message.aiTargetId || null,commandType:message.commandType || null} : {}),
          ...(message.role === 'assistant' ? {suggestedReplies:message.suggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3)} : {})
        }]))
    },
    pendingTurn:s.pendingTurn && isUuid(s.pendingTurn.turnId) && isUuid(s.pendingTurn.userMessageId) && isUuid(s.pendingTurn.assistantMessageId)
      ? {turnId:s.pendingTurn.turnId,userMessageId:s.pendingTurn.userMessageId,assistantMessageId:s.pendingTurn.assistantMessageId,createdAt:Number(s.pendingTurn.createdAt) || Date.now()}
      : null,
    // User-bypassed ambiguous turns remain visible to the client for audit/reconciliation.
    // Store IDs only; the authoritative wallet/provider outcome remains in backend records.
    unresolvedTurns:Array.isArray(s.unresolvedTurns)?s.unresolvedTurns.filter(turn=>
      isUuid(turn?.turnId)&&isUuid(turn?.userMessageId)&&isUuid(turn?.assistantMessageId)
    ).slice(-20).map(turn=>({
      turnId:turn.turnId,userMessageId:turn.userMessageId,assistantMessageId:turn.assistantMessageId,
      createdAt:Number(turn.createdAt)||Date.now(),bypassedAt:Number(turn.bypassedAt)||Date.now()
    })):[]
  };
}
async function saveChatSessionToCloud(s, options = {}) {
  const client = window.mySupabase;
  const localUser = currentUser();
  if (!client || !localUser?.uid || !s) return false;
  if (!isUuid(s.characterId) || !isUuid(s.id)) return false;
  if (s.cloudOwned && s.cloudOwnerUid === localUser.uid &&
      readDeletedChatTombstones(localUser.uid).sessions[s.id]) return false;
  // Generic blank chats remain local. Encounter and Story sessions are pre-created
  // by trusted Edge Functions, so their opening message and session metadata must sync
  // even before the player sends the first user message.
  const hasLocalPlayerMessage=(s.messages||[]).some(message=>message.role==='user'&&String(message.text||'').trim());
  const hasUserMessage=hasLocalPlayerMessage||s.cloudHasUserMessage===true||
    (s.cloudOwned===true&&s.cloudOwnerUid===localUser.uid&&s.cloudHasUserMessage==null);
  const canSavePrecreatedSession = s.cloudOwned === true && s.cloudOwnerUid === localUser.uid &&
    (s.encounterMode === true || s.storyMode === true);
  if (!hasUserMessage && !canSavePrecreatedSession) return false;
  const { data: authResult, error: authError } = await client.auth.getUser();
  if (authError || authResult?.user?.id !== localUser.uid) {
    throw new Error('登入狀態驗證失敗，聊天尚未同步。');
  }
  const character = state.characters.find(item => item.id === s.characterId) || null;
  let expectedUpdatedAt = null;
  if (s.cloudOwned && s.cloudOwnerUid === localUser.uid) {
    const currentRowFields=[
      ...(s.cloudCharacterSnapshotLoaded===true?[]:['character_snapshot']),
      ...(s.cloudSessionDataLoaded?[]:['session_data']),
      'updated_at'
    ].join(',');
    const currentRow = await client.from('chat_sessions')
      .select(currentRowFields)
      .eq('id',s.id).eq('user_id',localUser.uid).is('deleted_at',null).maybeSingle();
    if (currentRow.error) throw new Error('讀取既有聊天快照失敗：'+currentRow.error.message);
    if (!currentRow.data || readDeletedChatTombstones(localUser.uid).sessions[s.id]) return false;
    if (!currentRow.data.updated_at) throw new Error('既有聊天已不存在或無法取得版本，已停止同步。');
    if (!s.cloudUpdatedAt || !Number.isFinite(Date.parse(s.cloudUpdatedAt))) {
      throw new Error('這段聊天缺少同步版本資訊，為避免舊資料覆蓋雲端內容，請重新載入聊天後再試。');
    }
    expectedUpdatedAt = s.cloudUpdatedAt;
    if (currentRow.data.updated_at !== expectedUpdatedAt) {
      throw new Error('此聊天已在其他分頁或裝置更新，為避免覆蓋新內容，請重新載入最新聊天後再試。');
    }
    if(s.cloudCharacterSnapshotLoaded!==true){
      if(currentRow.data.character_snapshot&&typeof currentRow.data.character_snapshot==='object'){
        const rawCurrentSnapshot = currentRow.data.character_snapshot;
        const {
          privateInfo: _legacyCurrentPrivateInfo,
          personalityProfile: _legacyCurrentPersonalityProfile,
          private_info: _legacyCurrentPrivateInfoSnakeCase,
          personality_profile: _legacyCurrentPersonalityProfileSnakeCase,
          ...safeCurrentSnapshot
        } = rawCurrentSnapshot;
        s.cloudCharacterSnapshot = safeCurrentSnapshot;
      }
      s.cloudCharacterSnapshotLoaded=true;
      s.cloudSnapshotNeedsRepair=!currentRow.data.character_snapshot?.id;
    }
    if (!s.cloudSessionDataLoaded) {
      const savedData=currentRow.data.session_data&&typeof currentRow.data.session_data==='object'?currentRow.data.session_data:{};
      s.memories=Array.isArray(savedData.memories)?savedData.memories:[];
      s.album=Array.isArray(savedData.album)?savedData.album:[];
      // Restore the persisted toggle before rendering the suggestion panel; otherwise
      // a stale local default can hide valid per-message suggestions after reload.
      s.suggestions=savedData.suggestions!==false;
      s.suggestedReplies=Array.isArray(savedData.suggestedReplies)?savedData.suggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3):[];
      s.cloudRoleplayMeta=savedData.roleplayMeta&&typeof savedData.roleplayMeta==='object'?savedData.roleplayMeta:{};
      s.pendingTurn=savedData.pendingTurn&&isUuid(savedData.pendingTurn.turnId)&&isUuid(savedData.pendingTurn.userMessageId)&&isUuid(savedData.pendingTurn.assistantMessageId)
        ? {turnId:savedData.pendingTurn.turnId,userMessageId:savedData.pendingTurn.userMessageId,assistantMessageId:savedData.pendingTurn.assistantMessageId,createdAt:Number(savedData.pendingTurn.createdAt)||Date.now()}
        : null;
      s.unresolvedTurns=Array.isArray(savedData.unresolvedTurns)?savedData.unresolvedTurns.filter(turn=>
        isUuid(turn?.turnId)&&isUuid(turn?.userMessageId)&&isUuid(turn?.assistantMessageId)
      ).slice(-20):[];
      if(s.cloudHasUserMessage==null&&typeof savedData.hasUserMessage==='boolean')s.cloudHasUserMessage=savedData.hasUserMessage;
      s.cloudSessionDataLoaded=true;
    }
  }
  const priorSnapshot = s.cloudCharacterSnapshot && typeof s.cloudCharacterSnapshot === 'object'
    ? s.cloudCharacterSnapshot : {};
  if (priorSnapshot.id && priorSnapshot.id !== s.characterId) {
    throw new Error('既有聊天角色快照與角色 ID 不一致，已停止同步以避免覆寫錯誤角色資料。');
  }
  if (!character && (!s.cloudOwned || !priorSnapshot.id)) {
    throw new Error('找不到這段聊天所屬的正式角色或既有角色快照。');
  }
// 舊版快照可能曾含隱藏設定；同步前剔除 camelCase／snake_case 欄位，避免寫回玩家可讀的 chat_sessions。
  const {
    privateInfo: _legacyPrivateInfo,
    personalityProfile: _legacyPersonalityProfile,
    private_info: _legacyPrivateInfoSnakeCase,
    personality_profile: _legacyPersonalityProfileSnakeCase,
    ...safePriorSnapshot
  } = priorSnapshot;
  const snapshotAuthorId = Object.prototype.hasOwnProperty.call(priorSnapshot,'authorId') && priorSnapshot.authorId !== ''
    ? priorSnapshot.authorId
    : (character?.authorId ?? '');
  const snapshot = {
    ...safePriorSnapshot,
    id:s.characterId,
    name:character?.name || priorSnapshot.name || s.characterName || '角色',
    gender:character?.gender || priorSnapshot.gender || 'ambiguous',
    age:character?.age ?? priorSnapshot.age ?? '',
    image:priorSnapshot.imagePath ? '' : (character?.image || priorSnapshot.image || ''),
    intro:character?.intro ?? priorSnapshot.intro ?? '',
    opening:character?.opening ?? priorSnapshot.opening ?? '',
    race:character?.race ?? priorSnapshot.race ?? '',
    style:character?.style ?? priorSnapshot.style ?? '',
    phoneSettings:character?.phoneSettings ?? priorSnapshot.phoneSettings ?? {},
    tags:Array.isArray(character?.tags) ? character.tags : (Array.isArray(priorSnapshot.tags) ? priorSnapshot.tags : []),
    authorId:isUuid(snapshotAuthorId) ? snapshotAuthorId : '',
    creatorDisplayName:priorSnapshot.creatorDisplayName || character?.creatorDisplayName || '',
    creatorHandleSnapshot:priorSnapshot.creatorHandleSnapshot || character?.creatorHandleSnapshot || '',
    accountArchivedAt:priorSnapshot.accountArchivedAt ?? character?.accountArchivedAt ?? null,
    visibility:priorSnapshot.visibility || character?.visibility || 'private',
    firstPublishedAt:priorSnapshot.firstPublishedAt || character?.firstPublishedAt || null,
    deletedAt:priorSnapshot.deletedAt || character?.deletedAt || null
  };
  // 若本機未標記 cloudOwned，先確認這個 ID 是否已存在，避免對舊聊天誤做 INSERT。
  if (!s.cloudOwned) {
    const existing = await client.from('chat_sessions').select('id,character_snapshot,session_data,chat_mode,status,updated_at')
      .eq('id',s.id).eq('user_id',localUser.uid).is('deleted_at',null).maybeSingle();
    if (existing.error) throw new Error('檢查既有聊天失敗：'+existing.error.message);
    if (existing.data) {
      const existingSnapshot = existing.data.character_snapshot;
      if (existingSnapshot?.id && existingSnapshot.id !== s.characterId) {
        throw new Error('雲端既有聊天的角色快照與角色 ID 不一致，已停止同步以避免覆寫錯誤角色資料。');
      }
      if (!existing.data.updated_at) throw new Error('既有聊天缺少同步版本資訊，已停止同步。');
      expectedUpdatedAt = existing.data.updated_at;
      s.cloudUpdatedAt = existing.data.updated_at;
      s.cloudOwned = true;
      s.cloudOwnerUid = localUser.uid;
      const existingData=existing.data.session_data&&typeof existing.data.session_data==='object'?existing.data.session_data:{};
      s.memories=Array.isArray(existingData.memories)?existingData.memories:[];
      s.album=Array.isArray(existingData.album)?existingData.album:[];
      s.suggestedReplies=Array.isArray(existingData.suggestedReplies)?existingData.suggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3):[];
      s.cloudRoleplayMeta=existingData.roleplayMeta&&typeof existingData.roleplayMeta==='object'?existingData.roleplayMeta:{};
      s.encounterMode=existing.data.chat_mode==='encounter'||s.encounterMode===true;
      s.storyMode=existingData.storyMode===true||s.storyMode===true;
      if(existing.data.status==='archived'||existingData.archived===true)s.archived=true;
      if(!s.name&&existingData.name)s.name=existingData.name;
      if(!s.persona&&existingData.persona)s.persona=existingData.persona;
      if(!s.encounterPlace&&existingData.encounterPlace)s.encounterPlace=existingData.encounterPlace;
      if(!s.encounterVisuals&&existingData.encounterVisuals)s.encounterVisuals=existingData.encounterVisuals;
      if(!s.encounterDay&&existingData.encounterDay)s.encounterDay=existingData.encounterDay;
      if(typeof existingData.hasUserMessage==='boolean')s.cloudHasUserMessage=existingData.hasUserMessage;
      s.pendingTurn=existingData.pendingTurn&&isUuid(existingData.pendingTurn.turnId)&&isUuid(existingData.pendingTurn.userMessageId)&&isUuid(existingData.pendingTurn.assistantMessageId)
        ? {turnId:existingData.pendingTurn.turnId,userMessageId:existingData.pendingTurn.userMessageId,assistantMessageId:existingData.pendingTurn.assistantMessageId,createdAt:Number(existingData.pendingTurn.createdAt)||Date.now()}
        : null;
      if(!s.initialOpeningMessage&&existingData.openingMessage&&String(existingData.openingMessage.text||'').trim()){
        s.initialOpeningMessage={text:String(existingData.openingMessage.text),at:Number(existingData.openingMessage.at)||Date.now()};
      }
      if(!s.lastMessagePreview&&existingData.lastMessagePreview)s.lastMessagePreview=String(existingData.lastMessagePreview).slice(0,180);
      if(!s.lastMessageAt&&Number(existingData.lastMessageAt))s.lastMessageAt=Number(existingData.lastMessageAt);
      if(!s.archivedAt&&existingData.archivedAt)s.archivedAt=existingData.archivedAt;
      s.cloudSessionDataLoaded=true;
      const {
        privateInfo: _legacyExistingPrivateInfo,
        personalityProfile: _legacyExistingPersonalityProfile,
        private_info: _legacyExistingPrivateInfoSnakeCase,
        personality_profile: _legacyExistingPersonalityProfileSnakeCase,
        ...safeExistingSnapshot
      } = existingSnapshot || {};
      s.cloudCharacterSnapshot = existingSnapshot ? safeExistingSnapshot : snapshot;
      const canonical = s.cloudCharacterSnapshot;
      if (Object.prototype.hasOwnProperty.call(canonical,'authorId')) {
        snapshot.authorId = isUuid(canonical.authorId) ? canonical.authorId : '';
      }
      snapshot.creatorDisplayName = canonical.creatorDisplayName || snapshot.creatorDisplayName;
      snapshot.creatorHandleSnapshot = canonical.creatorHandleSnapshot || snapshot.creatorHandleSnapshot;
      snapshot.accountArchivedAt = canonical.accountArchivedAt ?? snapshot.accountArchivedAt;
      snapshot.visibility = canonical.visibility || snapshot.visibility;
      snapshot.firstPublishedAt = canonical.firstPublishedAt || snapshot.firstPublishedAt;
      snapshot.deletedAt = canonical.deletedAt || snapshot.deletedAt;
    }
  }
  const rowTimestamp = expectedUpdatedAt
    ? new Date(window.POYOZZMemoryCapture.nextSessionUpdatedAt(expectedUpdatedAt))
    : new Date();
  const row = {
    id:s.id, user_id:localUser.uid, character_id:s.characterId,
    character_name:snapshot.name,
    status:s.archived ? 'archived' : 'active',
    session_data:chatSessionData(s),
    updated_at:rowTimestamp.toISOString()
  };
  // Historical snapshots are immutable; only insert or repair a missing legacy snapshot.
  if (!s.cloudOwned || s.cloudSnapshotNeedsRepair===true || !priorSnapshot.id) row.character_snapshot=snapshot;
  let sessionWrite;
  if (s.cloudOwned && s.cloudOwnerUid === localUser.uid) {
    // 已存在的聊天使用 UPDATE；即使角色已下架，也可繼續保存原有劇情。
    sessionWrite = await client.from('chat_sessions').update(row)
      .eq('id', s.id).eq('user_id', localUser.uid).eq('updated_at', expectedUpdatedAt)
      .select('id,updated_at').maybeSingle();
  } else {
    // 新聊天只能在角色仍可建立新對話時 INSERT。
    if (character.deletedAt || (character.visibility !== 'public' && character.firstPublishedAt)) {
      throw new Error('此角色已被作者調整為私密或刪除狀態，不支持開啟新對話');
    }
    sessionWrite = await client.from('chat_sessions').insert(row).select('id,updated_at').maybeSingle();
  }
  if (sessionWrite.error) throw new Error('聊天基本資料同步失敗：'+sessionWrite.error.message);
  if (!sessionWrite.data?.id) {
    if (s.cloudOwned && s.cloudOwnerUid === localUser.uid) {
      throw new Error('此聊天已在其他分頁或裝置更新，或已被刪除；為避免覆蓋新內容，已停止同步。請重新載入最新聊天後再試。');
    }
    throw new Error('資料庫未確認聊天基本資料已寫入；本次不會標記同步成功。');
  }
  s.cloudUpdatedAt = sessionWrite.data.updated_at || row.updated_at;
  if (readDeletedChatTombstones(localUser.uid).sessions[s.id]) return false;
  s.cloudOwned = true;
  s.cloudOwnerUid = localUser.uid;
  s.cloudCharacterSnapshot = priorSnapshot.id ? priorSnapshot : snapshot;
  s.cloudCharacterSnapshotLoaded=true;
  s.cloudSnapshotNeedsRepair=false;
  // Client writes only player messages. Assistant rows are inserted by the trusted
  // chat-turn Edge Function; the database trigger intentionally rejects client writes.
  const messages = (s.messages || []).filter(m => m.role === 'user' && isUuid(m.id) && m.cloudSynced !== true).map(m => ({
    id:m.id, session_id:s.id, role:'user',
    content:String(m.text ?? ''), created_at:new Date(Number(m.at) || Date.now()).toISOString()
  }));
  if (messages.length) {
    if (readDeletedChatTombstones(localUser.uid).sessions[s.id]) return false;
    const { data: savedMessages, error: messageError } = await client.from('chat_messages')
      .upsert(messages,{onConflict:'id'}).select('id');
    if (messageError) throw new Error('聊天訊息同步失敗：'+messageError.message);
    if (!Array.isArray(savedMessages) || savedMessages.length !== messages.length) {
      throw new Error('資料庫回報的已儲存訊息數量不符；請重新整理確認，勿視為同步完成。');
    }
    const savedUserMessageIds=new Set(savedMessages.map(message=>message.id));
    for(const message of s.messages||[]){if(savedUserMessageIds.has(message.id))message.cloudSynced=true;}
    if (readDeletedChatTombstones(localUser.uid).sessions[s.id]) return false;
  }
  return true;
}
async function loadChatSessionAuthorProfiles(uid, authorIds) {
  const client=window.mySupabase;
  if(!client||!isUuid(uid)||currentUser()?.uid!==uid||!Array.isArray(authorIds))return;
  const validAuthorIds=[...new Set(authorIds.filter(isUuid))];
  if(!validAuthorIds.length)return;
  try{
    const result=await client.from('public_profiles')
      .select('id, handle, nickname, avatar_url, bio, follower_count').in('id',validAuthorIds);
    if(currentUser()?.uid!==uid)return;
    if(result.error){console.warn('既有聊天作者資料載入失敗：',result.error.message);return;}
    for(const profile of result.data||[]){
      if(!isUuid(profile.id))continue;
      state.authors[profile.id]={
        uid:profile.id,handle:profile.handle||'',
        nickname:profile.nickname||profile.handle||'PersonaX 使用者',
        avatar:profile.avatar_url||'',bio:profile.bio||'',fans:Number(profile.follower_count||0)
      };
      publicAuthorProfileLoaded.add(profile.id);
    }
  }catch(error){console.warn('既有聊天作者資料載入失敗：',error?.message||error);}
}

async function loadCloudChatSessions(user, options = {}) {
  const result=await window.PoyozzChatSessionSync.load(user, options, {
    currentUser,
    getVerifiedAuthUser,
    isUuid,
    chatSessionListPager,
    chatListPaginationObserver,
    state,
    route,
    readDeletedChatTombstones,
    persist,
    render,
    loadChatSessionAuthorProfiles,
    cacheSessionsForUser,
    compactCloudSessionForLocalStorage,
    go,
    toast
  });
  const uid=user?.id||user?.uid||currentUser()?.uid;
  const sessionIds=Object.values(state.sessions||{})
    .filter(session=>session.cloudOwned&&session.cloudOwnerUid===uid&&isUuid(session.id))
    .map(session=>session.id);
  if(uid&&sessionIds.length){
    try{await loadChatConversationReadStates('single',sessionIds,uid);}
    catch(error){console.warn('單人聊天室已讀狀態載入失敗，暫時沿用本機資料：',error?.message||error);}
    if(route.page==='chat'){
      refreshChatEntryList();
      renderShell();
    }
  }
  return result;
}
function captureChatScrollAnchor(pane) {
  if(!pane)return null;
  const paneRect=pane.getBoundingClientRect();
  const firstVisible=[...pane.querySelectorAll('[data-message]')].find(node=>
    !String(node.dataset.message||'').startsWith('opening-')&&node.getBoundingClientRect().bottom>paneRect.top+1
  );
  return firstVisible?{id:firstVisible.dataset.message,offset:firstVisible.getBoundingClientRect().top-paneRect.top,scrollTop:pane.scrollTop,scrollHeight:pane.scrollHeight}:{id:'',offset:0,scrollTop:pane.scrollTop,scrollHeight:pane.scrollHeight};
}
function restoreChatScrollAnchor(pane,anchor) {
  if(!pane||!anchor)return;
  const target=anchor.id?[...pane.querySelectorAll('[data-message]')].find(node=>node.dataset.message===anchor.id):null;
  if(target){
    const delta=target.getBoundingClientRect().top-pane.getBoundingClientRect().top-anchor.offset;
    pane.scrollTop+=delta;
  }else{
    pane.scrollTop=anchor.scrollTop+Math.max(0,pane.scrollHeight-anchor.scrollHeight);
  }
}
const chatSessionSaveQueue = window.POYOZZMemoryCapture?.createSerialQueue();
const memoryMutationTracker = window.POYOZZMemoryCapture?.createMemoryMutationTracker();

async function saveChatSessionSafely(s) {
  const requestedUid = currentUser()?.uid;
  const key = requestedUid && s?.id ? requestedUid + ':' + s.id : '';
  const snapshot = s ? clone(s) : s;
  const performSave = async () => {
    const uid = currentUser()?.uid;
    const latest = s?.id && state.sessions?.[s.id] ? state.sessions[s.id] : s;
    try {
      if (requestedUid && uid !== requestedUid) return false;
      // The queue may have waited behind an earlier successful save. Rebase only
      // the version token, not the call-time content snapshot, onto that saved row.
      if (snapshot) {
        Object.assign(snapshot, window.POYOZZMemoryCapture.rebaseSessionSaveVersion(snapshot, latest, uid));
      }
      if (latest?.cloudOwned && uid && latest.cloudOwnerUid === uid &&
          readDeletedChatTombstones(uid).sessions[latest.id]) return false;
      const saved = await saveChatSessionToCloud(snapshot);
      if (saved && s?.id) {
        const target = state.sessions?.[s.id] || s;
        target.cloudOwned = snapshot.cloudOwned;
        target.cloudOwnerUid = snapshot.cloudOwnerUid;
        target.cloudCharacterSnapshot = snapshot.cloudCharacterSnapshot;
        target.cloudUpdatedAt = snapshot.cloudUpdatedAt;
        const syncedUserMessageIds=new Set((snapshot.messages||[]).filter(message=>message.role==='user'&&message.cloudSynced===true).map(message=>message.id));
        if(syncedUserMessageIds.size)target.messages=(target.messages||[]).map(message=>syncedUserMessageIds.has(message.id)?{...message,cloudSynced:true}:message);
        memoryMutationTracker?.markSaved(s.id, snapshot.memories);
      }
      return saved;
    } catch (error) {
      // A row update can succeed before a later message upsert fails. Preserve
      // that confirmed version token so a safe retry does not remain permanently stale.
      if (snapshot?.cloudUpdatedAt && s?.id && snapshot.cloudOwned && snapshot.cloudOwnerUid === uid) {
        const target = state.sessions?.[s.id] || s;
        target.cloudOwned = true;
        target.cloudOwnerUid = uid;
        target.cloudUpdatedAt = snapshot.cloudUpdatedAt;
        target.cloudCharacterSnapshot = snapshot.cloudCharacterSnapshot;
      }
      if (latest?.cloudOwned && uid && latest.cloudOwnerUid === uid &&
          readDeletedChatTombstones(uid).sessions[latest.id]) return false;
      console.error('PersonaX 聊天同步失敗：',error);
      toast(error.message || '聊天已保存在本機，但雲端同步失敗。');
      return false;
    }
  };
  if (!key || !chatSessionSaveQueue) return performSave();
  return chatSessionSaveQueue(key, performSave);
}

async function markCloudChatSessionRead(session) {
  const user=currentUser(),client=window.mySupabase;
  if(!session?.cloudOwned||!user?.uid||session.cloudOwnerUid!==user.uid||!client||!isUuid(session.id))return false;
  // session_data is a cache; resolve the authoritative watermark from messages.
  const {data:latestAssistant,error}=await client.from('chat_messages')
    .select('created_at')
    .eq('session_id',session.id).eq('role','assistant').is('deleted_at',null)
    .order('created_at',{ascending:false}).order('id',{ascending:false})
    .limit(1).maybeSingle();
  if(error)throw error;
  if(!latestAssistant?.created_at||currentUser()?.uid!==user.uid)return false;
  const readAt=Date.parse(latestAssistant.created_at);
  if(!Number.isFinite(readAt)||readAt<=0)return false;
  session.lastAssistantMessageAt=readAt;
  await markChatConversationRead('single',session.id,readAt,user.uid);
  if(currentUser()?.uid!==user.uid)return false;
  session.lastReadAt=readAt;
  persist();
  if(route.page==='conversation'||route.page==='chat'){
    refreshChatEntryList();
    renderShell();
  }
  return true;
}

async function refreshWalletBalance() {
  const user = currentUser();
  if (!user || !window.mySupabase) return;
  const { data, error } = await window.mySupabase.rpc('ensure_wallet_account');
  if (error) {
    console.warn('聊天扣款後錢包餘額同步失敗：', error.message);
    return;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || state.account?.uid !== user.uid) return;
  state.account.diamonds = Number(row.diamonds ?? 0);
  state.account.silver = Number(row.silver_coins ?? 0);
  const { data: imageVoucherBalance, error: imageVoucherBalanceError } = await window.mySupabase.rpc(
    'get_my_image_generation_voucher_balance'
  );
  if (imageVoucherBalanceError) {
    console.warn('圖片生成券餘額同步失敗：', imageVoucherBalanceError.message);
  } else if (state.account?.uid === user.uid) {
    state.account.imageGenerationVouchers = Math.max(0, Number(imageVoucherBalance || 0));
  }
  persist();
  renderShell();
}

async function clearCloudPendingTurn(s) {
  const user = currentUser();
  if (!s || !user || !s.cloudOwned || s.cloudOwnerUid !== user.uid) return;
  const latest = state.sessions?.[s.id] || s;
  const saved = await saveChatSessionSafely(latest);
  if (!saved) console.warn('清除雲端待處理回合標記失敗：同步未獲資料庫確認。');
}

async function recoverSettledPendingChatTurn(s, turn) {
  const user=currentUser(),client=window.mySupabase;
  if(!s||!turn?.assistantMessageId||!user||!client||s.cloudOwnerUid!==user.uid)return false;
  try{
    const {data,error}=await client.from('chat_messages')
      .select('id,role,content,created_at,suggested_replies')
      .eq('id',turn.assistantMessageId).eq('session_id',s.id).maybeSingle();
    if(error)throw error;
    if(!data||data.role!=='assistant'||!String(data.content||'').trim())return false;
    const at=data.created_at?new Date(data.created_at).getTime():Date.now();
    const suggestions=Array.isArray(data.suggested_replies)
      ?data.suggested_replies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3):[];
    const existing=(s.messages||[]).find(message=>message.id===data.id);
    if(existing){
      existing.text=String(data.content);
      existing.at=at;
      existing.suggestedReplies=suggestions;
    }else{
      s.messages=[...(s.messages||[]),{id:data.id,role:'assistant',text:String(data.content),at,suggestedReplies:suggestions,cloudSynced:true}]
        .sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));
    }
    s.suggestedReplies=suggestions;
    s.lastAssistantMessageAt=at;
    if(s.pendingTurn?.turnId===turn.turnId)delete s.pendingTurn;
    persist();
    try{render();}catch(renderError){console.error('已完成回合的畫面同步失敗：',renderError);}
    await saveChatSessionSafely(s);
    await refreshWalletBalance();
    return true;
  }catch(error){
    console.warn('查詢已完成 AI 回合失敗，保留原回合供安全重試：',error?.message||error);
    return false;
  }
}

function showAmbiguousChatTurnDialog() {
  showDialog('回覆狀態確認中', `
    <div class="stack">
      <p>這次請求的處理結果尚未確認，AI 可能已完成生成，但系統還沒有取得可核對的回覆紀錄。</p>
      <p>系統已保留這次異常紀錄，避免重複生成或扣款。點擊「知道了」即可關閉提示並恢復聊天；這不代表舊回合已完成核對，系統仍會保留其紀錄供後續追蹤，也不會自動再次呼叫 AI。</p>
      <div class="row end"><button type="button" class="primary" data-action="chat-pending-unlock">知道了</button></div>
    </div>`);
}

async function unlockAmbiguousChatTurn(s) {
  const turn=s?.pendingTurn;
  const user=currentUser();
  if(!s||!turn||!user||!window.mySupabase||s.cloudOwnerUid!==user.uid){
    toast('目前無法安全解除這個回合，請重新載入聊天室後再試。');
    return false;
  }
  const previousPending=s.pendingTurn;
  const previousUnresolved=Array.isArray(s.unresolvedTurns)?s.unresolvedTurns.slice():[];
  s.unresolvedTurns=[...previousUnresolved,{
    turnId:turn.turnId,userMessageId:turn.userMessageId,assistantMessageId:turn.assistantMessageId,
    createdAt:Number(turn.createdAt)||Date.now(),bypassedAt:Date.now()
  }].slice(-20);
  delete s.pendingTurn;
  persist();
  const saved=await saveChatSessionSafely(s);
  if(!saved){
    s.pendingTurn=previousPending;
    s.unresolvedTurns=previousUnresolved;
    persist();
    renderMessages();
    toast('解除狀態尚未同步到雲端，為避免聊天狀態不一致，暫時沒有解鎖。請確認網路後再試。');
    return false;
  }
  $('modal')?.close();
  renderMessages();
  toast('已解除聊天室阻塞，可以繼續聊天。異常回合已保留追蹤，不會自動再次生成或重複扣款。');
  return true;
}

async function runPendingChatTurn(s) {
  const turn = s?.pendingTurn;
  if (!turn || s.activeTurnInFlight || !currentUser() || !window.mySupabase) return;
  // Persisted pendingTurn can survive reloads. Only this transient flag
  // indicates that this page is actively invoking the AI right now.
  s.activeTurnInFlight = true;
  activeChatTurnSessionIds.add(s.id);
  let timeoutId=null;
  let timedOut=false;
  try {
    if(await recoverSettledPendingChatTurn(s,turn))return;
    // Rendering is best-effort only. Even if the chat DOM or an extension
    // fails to repaint, the already-persisted turn must still be invoked.
    try { renderMessages(); }
    catch(renderError) { console.error('AI 回合啟動前聊天室重繪失敗，仍繼續呼叫 AI：',renderError); }
    const execution=executePendingChatTurn(s);
    await Promise.race([
      execution,
      new Promise(resolve=>{
        timeoutId=setTimeout(()=>{timedOut=true;resolve();},70000);
      })
    ]);
    if(timedOut&&s.pendingTurn?.turnId===turn.turnId){
      if(!(await recoverSettledPendingChatTurn(s,turn))){
        toast('這次回覆仍在確認中，已停止持續顯示回覆動畫。請稍後再確認；再次送出會沿用同一回合，不會新增扣款。');
      }
    }
  } catch(error) {
    if(await recoverSettledPendingChatTurn(s,turn))return;
    // A UI-side exception after persistence must not silently strand the turn.
    // Keep its stable IDs so hydration/retry can safely resume it.
    console.error('Story AI 回合執行中斷，已保留待續回合：',error);
    if(s.pendingTurn?.turnId===turn.turnId){
      persist();
      toast('訊息已保存，但回覆流程中斷；重新開啟聊天室後會接續確認同一回合，不會建立重複訊息。');
    }
  } finally {
    if(timeoutId!==null)clearTimeout(timeoutId);
    s.activeTurnInFlight = false;
    activeChatTurnSessionIds.delete(s.id);
    try { renderMessages(); }
    catch(renderError) { console.error('AI 回合結束後聊天室重繪失敗：',renderError); }
  }
}

async function executePendingChatTurn(s) {
  const turn = s?.pendingTurn;
  const user = currentUser();
  const client = window.mySupabase;
  if (!turn || !user || !client) return;

  let result = null;
  let invokeError = null;
  try {
    const endpointName = s.encounterMode ? 'encounter-turn' : 'chat-turn';
    const response = await client.functions.invoke(endpointName, {
      body: {
        turnId: turn.turnId,
        sessionId: s.id,
        userMessageId: turn.userMessageId,
        assistantMessageId: turn.assistantMessageId
      }
    });
    result = response.data;
    invokeError = response.error;
    if (invokeError && !result) {
      const context = invokeError.context;
      if (context && typeof context.json === 'function') {
        try { result = await context.json(); } catch (_) {}
      }
    }
  } catch (error) {
    invokeError = error;
  }

  if (result?.status === 'insufficient_funds' || result?.error === 'insufficient_funds') {
    // A failed wallet reservation must not leave a USER message that looks sent.
    s.messages = (s.messages || []).filter(message =>
      message.id !== turn.userMessageId && message.id !== turn.assistantMessageId
    );
    delete s.pendingTurn;
    persist();
    renderMessages();
    await saveChatSessionSafely(s);
    await clearCloudPendingTurn(s);
    await refreshWalletBalance();
    openInsufficientFundsDialog('single');
    return;
  }

  if (result?.status === 'cooldown') {
    delete s.pendingTurn;
    persist();
    renderMessages();
    await saveChatSessionSafely(s);
    await clearCloudPendingTurn(s);
    const seconds = Math.max(1, Number(result.retryAfterSeconds) || 60);
    const providerPaused = result.error === 'ai_provider_temporarily_unavailable';
    showDialog(providerPaused ? 'AI 服務暫時繁忙' : '請稍後再試', `
      <div class="stack">
        <p>${providerPaused ? '目前 AI 服務短時間內出現異常，系統已暫停新的生成請求。' : '連續生成失敗，系統已暫時限制重試，避免持續送出無效請求。'}</p>
        <p>請等待約 ${seconds} 秒後再試。本次沒有再次呼叫 AI，也沒有扣除銀幣或鑽石。</p>
        <div class="row end"><button class="primary" data-action="back">知道了</button></div>
      </div>`);
    return;
  }

  if (result?.status === 'content_rejected') {
    // The backend returns this state only after refund_chat_turn confirms the
    // exact original silver/diamond reservation has been restored.
    delete s.pendingTurn;
    persist();
    renderMessages();
    await saveChatSessionSafely(s);
    await clearCloudPendingTurn(s);
    await refreshWalletBalance();
    showDialog('本次生成未完成', `
      <div class="stack">
        <p>因內容限制因素，角色暫時無法生成回覆。</p>
        <p>本次生成失敗，未扣除銀幣或鑽石。請調整輸入內容後再試一次。</p>
        <div class="row end"><button class="primary" data-action="chat-refund-acknowledge">知道了</button></div>
      </div>`);
    return;
  }

  if (result?.status === 'provider_error_refunded') {
    delete s.pendingTurn;
    persist();
    renderMessages();
    await saveChatSessionSafely(s);
    await clearCloudPendingTurn(s);
    await refreshWalletBalance();
    showDialog('AI 服務暫時無法完成', `
      <div class="stack">
        <p>目前 AI 服務無法完成這次生成，本次未扣除銀幣或鑽石。</p>
        <p>你可以保留並修改原訊息，稍後再試。</p>
        <div class="row end"><button class="primary" data-action="chat-refund-acknowledge">知道了</button></div>
      </div>`);
    return;
  }

  if (
    result?.status === 'refunded' ||
    result?.error === 'assistant_persistence_failed' ||
    result?.error === 'turn_already_refunded'
  ) {
    delete s.pendingTurn;
    persist();
    renderMessages();
    await saveChatSessionSafely(s);
    await clearCloudPendingTurn(s);
    await refreshWalletBalance();
    showDialog('本次回覆未完成', `
      <div class="stack">
        <p>本次 AI 回覆未能成功送達，原回合預扣的銀幣／鑽石已退還。</p>
        <p>你可以修改原訊息，或稍後再傳送新的訊息。</p>
        <div class="row end"><button class="primary" data-action="chat-refund-acknowledge">知道了</button></div>
      </div>`);
    return;
  }

  if (
    result?.error === 'chat_session_character_id_invalid' ||
    result?.error === 'chat_session_character_snapshot_mismatch'
  ) {
    // These server-side identity guards run before reserve_chat_turn, so no
    // charge was reserved. Stop retrying this logical turn and preserve the
    // message for diagnosis instead of leaving a permanently pending spinner.
    delete s.pendingTurn;
    persist();
    renderMessages();
    await clearCloudPendingTurn(s);
    toast('聊天角色資料不一致，本回合尚未扣款。請重新整理聊天；若持續發生，請先不要重送並回報問題。');
    return;
  }

  if (
    result?.error === 'encounter_character_unavailable' ||
    result?.error === 'encounter_session_required'
  ) {
    s.messages = s.messages.filter(message => message.id !== turn.userMessageId && message.id !== turn.assistantMessageId);
    delete s.pendingTurn;
    persist();
    await clearCloudPendingTurn(s);
    renderMessages();
    toast(result.error === 'encounter_character_unavailable'
      ? '此角色目前不符合相遇模式使用條件，本回合尚未扣款。'
      : '相遇聊天室模式驗證失敗，本回合尚未扣款。');
    return;
  }

  if (result?.error === 'user_message_already_charged') {
    // A durable user message is globally limited to one wallet charge, even if a caller
    // tries a different turn ID. Stop this pending attempt without creating another charge.
    delete s.pendingTurn;
    persist();
    await clearCloudPendingTurn(s);
    renderMessages();
    toast('這則訊息已進入過扣款流程，為避免重複扣款已停止重送。請確認原回合狀態後再繼續。');
    return;
  }

  if (
    result?.error === 'user_message_not_found' ||
    result?.error === 'chat_session_not_owned_or_active' ||
    result?.error === 'account_not_active' ||
    result?.error === 'wallet_not_ready'
  ) {
    s.messages = s.messages.filter(message => message.id !== turn.userMessageId);
    delete s.pendingTurn;
    persist();
    await clearCloudPendingTurn(s);
    renderMessages();
    toast('這則訊息尚未進入扣款流程，請重新輸入後再送出。');
    return;
  }

  if (result?.status === 'needs_reconciliation') {
    // The provider may have completed even though the response or persistence acknowledgement was lost.
    // Keep the stable pending turn and never imply that retrying can safely generate a second reply.
    persist();
    showAmbiguousChatTurnDialog();
    return;
  }

  if (result?.status !== 'settled' || invokeError) {
    // Keep stable IDs locally. The next send action retries the same logical turn;
    // it must not append another user message or create another charge.
    persist();
    const detail=String(result?.message||result?.error||invokeError?.message||'回覆服務未回傳可確認的結果').replace(/\s+/g,' ').slice(0,180);
    const status=Number(invokeError?.context?.status||invokeError?.status||0);
    console.warn('聊天回合結果仍不明，保留原回合供核對：',detail,status);
    showAmbiguousChatTurnDialog();
    return;
  }

  const reply = result.assistantMessage;
  if (!reply?.id || !String(reply.content || '').trim()) {
    persist();
    showAmbiguousChatTurnDialog();
    return;
  }
  // A settled response must belong to the exact assistant message reserved for
  // this pending turn. Never attach an unrelated reply to the current chat.
  if (reply.id !== turn.assistantMessageId) {
    persist();
    console.error('聊天回覆 ID 與待處理回合不一致，已保留回合供查核。', {
      expected:turn.assistantMessageId,
      received:reply.id,
      sessionId:s.id
    });
    showAmbiguousChatTurnDialog();
    return;
  }

  if (result.story_world_state && typeof result.story_world_state === 'object') {
    s.storyWorldState = {
      storyTime: String(result.story_world_state.story_time || s.storyWorldState?.storyTime || ''),
      storyLocation: String(result.story_world_state.story_location || s.storyWorldState?.storyLocation || ''),
    };
  }
  if (s.encounterMode === true && typeof result.encounter?.storyTime === 'string' && result.encounter.storyTime) {
    s.storyWorldState = {
      ...(s.storyWorldState || {}),
      storyTime: result.encounter.storyTime,
    };
  }

  // The Encounter Edge Function updates session_data after settlement. Carry
  // its confirmed updated_at token forward so the next user turn does not fail
  // the optimistic-concurrency check against a server-side write we initiated.
  const encounterSessionUpdatedAt=result.encounter?.sessionUpdatedAt;
  if(s.encounterMode===true&&typeof encounterSessionUpdatedAt==='string'&&Number.isFinite(Date.parse(encounterSessionUpdatedAt))){
    s.cloudUpdatedAt=encounterSessionUpdatedAt;
    const currentSession=state.sessions?.[s.id];
    if(currentSession&&currentSession!==s)currentSession.cloudUpdatedAt=encounterSessionUpdatedAt;
  }

  if(result.encounter?.visuals&&s.encounterMode===true){
    const visual=result.encounter.visuals;
    s.encounterVisuals={
      illustrationId:isUuid(visual.illustrationId)?visual.illustrationId:null,
      sceneBackgroundId:isUuid(visual.sceneBackgroundId)?visual.sceneBackgroundId:null,
      sceneBackgroundPath:typeof visual.sceneBackgroundPath==='string'&&/^(\.\/|\/)[A-Za-z0-9_./-]+$/.test(visual.sceneBackgroundPath)&&!visual.sceneBackgroundPath.includes('..')
        ?visual.sceneBackgroundPath:'./encounter-default-scene.webp'
    };
    if(s.encounterVisuals.illustrationId){
      try{await hydrateEncounterGalleryIllustration(s.characterId,s.encounterVisuals.illustrationId);}
      catch(error){console.warn('AI 選定立繪同步失敗：',error?.message||error);}
    }
  }
  if(s.encounterMode===true&&result.encounter?.affinity){
    const affinityResult=result.encounter.affinity;
    if(Number.isInteger(affinityResult.affinity)&&affinityResult.affinity>=-100&&affinityResult.affinity<=100)s.encounterAffinity=affinityResult.affinity;
    if(typeof affinityResult.relationship_stage==='string')s.encounterRelationshipStage=affinityResult.relationship_stage;
    if(typeof affinityResult.relationship_status==='string')s.encounterRelationshipStatus=affinityResult.relationship_status;
  }
  if(s.encounterMode===true&&result.encounter?.relationshipInitialization){
    const status=result.encounter.relationshipInitialization.relationship_status;
    if(typeof status==='string'){
      s.encounterRelationshipStatus=status;
      const events=Array.isArray(s.encounterRelationshipEvents)?s.encounterRelationshipEvents:[];
      if(!events.length)events.push({event_type:'initial_context',relationship_status_after:status});
      s.encounterRelationshipEvents=events;
    }
  }
  const replyWasAdded = !s.messages.some(message => message.id === reply.id);
  const responseSuggestions=Array.isArray(result.suggestedReplies)?result.suggestedReplies:Array.isArray(result.suggested_replies)?result.suggested_replies:[];
  const validResponseSuggestions=responseSuggestions.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3);
  // Never substitute unrelated generic replies when contextual suggestions are absent.
  s.suggestedReplies=validResponseSuggestions;
  if (replyWasAdded) {
    const parsedAssistantAt=Date.parse(reply.created_at||reply.createdAt||'');
    const assistantAt=Number.isFinite(parsedAssistantAt)&&parsedAssistantAt>0?parsedAssistantAt:Date.now();
    s.messages.push({
      id:reply.id,
      role:'assistant',
      text:String(reply.content),
      suggestedReplies:s.suggestedReplies,
      at:assistantAt
    });
    s.lastAssistantMessageAt=assistantAt;
    s.lastMessageAt=assistantAt;
    s.lastMessagePreview=String(reply.content).slice(0,180);
    if(route.page==='conversation'&&route.id===s.id)s.lastReadAt=assistantAt;
  } else {
    const savedAssistant = s.messages.find(message=>message.id===reply.id);
    if (savedAssistant) {
      savedAssistant.suggestedReplies = s.suggestedReplies;
      s.lastAssistantMessageAt=Number(savedAssistant.at)||Number(s.lastAssistantMessageAt)||0;
      s.lastMessageAt=Math.max(Number(s.lastMessageAt)||0,Number(savedAssistant.at)||0);
      s.lastMessagePreview=String(savedAssistant.text||'').slice(0,180);
      if(route.page==='conversation'&&route.id===s.id)s.lastReadAt=s.lastAssistantMessageAt;
    }
  }
  delete s.pendingTurn;
  if (s.storyMode && (result.relationshipInitialization || result.relationshipMilestone)) {
    void loadStoryRelationshipState(s);
  }

  if (replyWasAdded) {
    const memoryText = window.POYOZZMemoryCapture?.buildPlayerMemoryExcerpt(
      s.messages,
      sessionCharacter(s)?.name || '角色',
    ) || '';
    if (memoryText) addMemory(s, memoryText);
  }

  persist();
  // Refresh both the chat-list pill and the primary navigation immediately.
  // This is required when the player has navigated to another page while AI
  // generation was in flight; render() alone may leave a mounted chat list stale.
  refreshChatEntryList();
  renderShell();
  render();
  const storyPhoneWasOpen=!!document.querySelector('.phone-modal-backdrop');
  if(s.storyMode){
    // A completed turn has already committed story_world_states on the server.
    // Invalidate the short-lived snapshot and refresh an already-open phone so
    // its lock-screen clock cannot remain on the pre-turn game time.
    storyPhoneRuntimeCache.delete(String(user.uid||'')+':'+s.id);
    if(storyPhoneWasOpen) await renderPhoneModal();
  }
  await refreshWalletBalance();

  // The server has already durably saved and settled the assistant reply.
  // A later session-metadata sync failure must never trigger a refund.
  const metadataSaved = await saveChatSessionSafely(s);
  const encounterMetadataSaved = s.encounterMode === true && result.encounter?.sessionMetadataSynced === true;
  if (!metadataSaved && !encounterMetadataSaved) {
    toast('回覆與扣款已完成，但聊天附加資料同步失敗；回覆不會因此重複扣款。');
  }
}

function toast(text) {
  clearTimeout(toastTimer);
  let notice = $('toast');
  const modal = $('modal');
  // showDialog() replaces modal.innerHTML; if the toast was previously moved
  // into the dialog, that replacement can detach #toast from the document.
  // Recreate it before checking its parent or displaying the notification.
  if (!notice) {
    notice = document.createElement('div');
    notice.id = 'toast';
    notice.className = 'hidden';
    notice.setAttribute('role', 'status');
  }
  if (modal?.open) {
    if (notice.parentElement !== modal) modal.appendChild(notice);
  } else if (notice.parentElement !== document.body) {
    document.body.appendChild(notice);
  }
  notice.textContent = text;
  notice.classList.remove('hidden');
  toastTimer = setTimeout(() => notice.classList.add('hidden'),3500);
}
function author(uid) {
  const profile = state.authors[uid] || null;
  if (state.account?.uid === uid) {
    return {
      ...state.account,
      ...(profile || {}),
      uid,
      nickname:profile?.nickname || state.account.nickname || state.account.name || 'PersonaX 使用者',
      bio:profile?.bio ?? state.account.bio ?? '',
      avatar:profile?.avatar || state.account.avatar || '',
      fans:profile?.fans || 0
    };
  }
  return profile || {
    uid, nickname:'故事創作者', bio:'', avatar:'', fans:0
  };
}
function avatar(user) {
  const image = safeImage(user?.avatar);
  return image
    ? `<img class="avatar" src="${e(image)}" alt="頭像">`
    : `<span class="avatar avatar-fallback">${e([...String(user?.nickname || 'P')][0])}</span>`;
}
function safeImage(value) {
  const text = String(value || '');
  if (/^data:image\/(?:png|jpeg|webp);base64,/.test(text)) return text;
  try {
    const url = new URL(text);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch (_) {}
  return '';
}
function characterIntroPlainText(value,userName='你',characterName='角色') {
  const parsed=new DOMParser().parseFromString(renderCharacterIntroHtml(value,userName,characterName),'text/html');
  parsed.body.querySelectorAll('img').forEach(image=>{
    image.replaceWith(document.createTextNode(image.alt||''));
  });
  return (parsed.body.textContent||'').replace(/\s+/g,' ').trim();
}
function renderCharacterIntroHtml(value,userName='你',characterName='角色') {
  const parsed=new DOMParser().parseFromString(String(value||''),'text/html');
  const allowed=new Set(['P','BR','STRONG','B','EM','I','U','S','UL','OL','LI','BLOCKQUOTE','H1','H2','H3','PRE','CODE','HR','DIV','SPAN','A','IMG']);
  const dangerous=new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','TEMPLATE','FORM','INPUT','BUTTON','VIDEO','AUDIO','SOURCE']);
  const root=document.createElement('div');
  const maxIntroImages=3;
  const maxIntroImageUrlLength=2048;
  let renderedIntroImages=0;
  const copy=(sourceNode,target)=>{
    for(const child of [...sourceNode.childNodes]){
      if(child.nodeType===Node.TEXT_NODE){
        target.appendChild(document.createTextNode(
          replaceRoleplayVariables(child.nodeValue||'',userName,characterName)
        ));
        continue;
      }
      if(child.nodeType!==Node.ELEMENT_NODE)continue;
      const tag=child.tagName;
      if(dangerous.has(tag))continue;
      if(!allowed.has(tag)){copy(child,target);continue;}
      if(tag==='IMG'){
        if(renderedIntroImages>=maxIntroImages)continue;
        const rawSrc=String(child.getAttribute('src')||'').trim();
        if(!rawSrc||rawSrc.length>maxIntroImageUrlLength)continue;
        let src='';
        try{const url=new URL(rawSrc);if(url.protocol==='https:'&&!url.username&&!url.password)src=url.href;}catch{}
        if(!src)continue;
        renderedIntroImages++;
        const image=document.createElement('img');
        image.src=src;
        image.alt=String(child.getAttribute('alt')||'').slice(0,200);
        image.loading='lazy';image.decoding='async';image.referrerPolicy='no-referrer';
        target.appendChild(image);
        continue;
      }
      const element=document.createElement(tag.toLowerCase());
      if(tag==='A'){
        try{
          const url=new URL(child.getAttribute('href')||'');
          if(url.protocol==='https:'&&!url.username&&!url.password){
            element.href=url.href;element.target='_blank';element.rel='noopener noreferrer';
          }
        }catch{}
      }
      copy(child,element);
      target.appendChild(element);
    }
  };
  copy(parsed.body,root);
  return root.innerHTML;
}
function characterAvatarMarkup(character,options={}) {
  const imageClass=options.imageClass||'avatar';
  const fallbackClass=options.fallbackClass||'avatar avatar-fallback';
  const style=options.style||'';
  const loading=options.loading==='eager'?'eager':'lazy';
  const characterId=String(character?.characterId||character?.id||'');
  const name=String(character?.name||character?.character_snapshot?.name||character?.characterSnapshot?.name||'角').trim();
  const initial=Array.from(name)[0]||'角';
  const imageCandidates=[
    character?.avatar_url,character?.avatarUrl,
    character?.character_snapshot?.avatar_url,character?.characterSnapshot?.avatar_url,
    character?.image,character?.character_snapshot?.image,character?.characterSnapshot?.image
  ];
  const image=imageCandidates.map(safeImage).find(Boolean)||'';
  const identity=isUuid(characterId)?' data-character-avatar-id="'+e(characterId)+'"':'';
  const portraitPath=String(character?.primaryIllustrationPath||character?.primary_illustration_path||character?.imagePath||
    character?.character_snapshot?.primaryIllustrationPath||character?.character_snapshot?.primary_illustration_path||
    character?.characterSnapshot?.primaryIllustrationPath||character?.characterSnapshot?.primary_illustration_path||'');
  const pathAttr=portraitPath?' data-character-avatar-path="'+e(portraitPath)+'"':'';
  const fallbackAttrs=' data-character-avatar-fallback="'+e(initial)+'" data-character-avatar-fallback-class="'+e(fallbackClass)+
    '" data-character-avatar-fallback-style="'+e(style)+'" data-character-avatar-image-class="'+e(imageClass)+'"';
  if(!image)return '<span class="'+e(fallbackClass)+'" aria-hidden="true"'+(style?' style="'+e(style)+'"':'')+
    identity+pathAttr+fallbackAttrs+'>'+e(initial)+'</span>';
  return '<img class="'+e(imageClass)+'" src="'+e(image)+'" alt="" loading="'+loading+'" decoding="async"'+identity+pathAttr+fallbackAttrs+'>';
}
function normalizeCharacterTag(value) {
  // UI 會自動加上 #，因此不把作者輸入的前綴存入資料庫。
  return String(value ?? '').trim().replace(/^#+/u,'').trim();
}
function tagButton(tag) {
  const normalized=normalizeCharacterTag(tag);
  return `<button class="tag" data-action="tag" data-tag="${e(normalized)}">#${e(normalized)}</button>`;
}
function selectedExploreTagButton(tag) {
  const normalized=normalizeCharacterTag(tag);
  return `<button type="button" class="tag selected-explore-tag" data-action="remove-explore-tag" data-tag="${e(normalized)}" aria-label="移除篩選標籤 ${e(normalized)}">#${e(normalized)} ×</button>`;
}
function draftTagButton(tag) {
  const normalized=normalizeCharacterTag(tag);
  return `<button type="button" class="tag" data-action="remove-draft-tag" data-tag="${e(normalized)}" aria-label="移除標籤 ${e(normalized)}">#${e(normalized)} ×</button>`;
}
function validCharacterTag(value) {
  const tag = normalizeCharacterTag(value);
  return countChars(tag) >= 2 && countChars(tag) <= 10;
}
function normalizeCharacterTagsForRead(tags) {
  if(!Array.isArray(tags))return [];
  return [...new Set(tags.map(normalizeCharacterTag).filter(validCharacterTag))].slice(0,5);
}
function validateCharacterTags(tags) {
  if (!Array.isArray(tags)) throw new Error('請使用自訂標籤。');
  const normalized = tags.map(normalizeCharacterTag);
  if (normalized.some(tag => !validCharacterTag(tag))) throw new Error('每個標籤需為2–10個字。');
  const unique=[...new Set(normalized)];
  if (unique.length > 5) throw new Error('角色最多新增5個標籤。');
  return unique;
}
function environment() {
  return `<button class="environment" data-action="environment">
    測試環境，非正式網頁
  </button>`;
}
function wallet() {
  const u = currentUser();
  return u ? `
    <button class="wallet-button" data-action="nav" data-page="profile"
            aria-label="個人帳號、鑽石及銀幣">
      <span class="wallet-diamond"><img class="poyozz-diamond-icon" src="https://images.weserv.nl/?url=https%3A%2F%2Fraw.githubusercontent.com%2Felmjp1990-ux%2Fmy-ai-roleplay%2Fmain%2F%25E7%25B4%25AB%25E7%25BE%2585%25E8%2598%25AD%25E5%25B9%25BB%25E5%25BD%25A9%25E9%2591%25BD%25E7%259F%25B3%25E6%25B0%25B4%25E6%2599%25B6.png&w=512&output=webp&q=82&maxage=1y" alt="" aria-hidden="true" width="20" height="20" loading="lazy" decoding="async"> ${Number(u.diamonds || 0).toLocaleString()}</span>
      <span class="wallet-silver"><img class="poyozz-silver-icon" src="https://images.weserv.nl/?url=https%3A%2F%2Fraw.githubusercontent.com%2Felmjp1990-ux%2Fmy-ai-roleplay%2Fmain%2Fsilver.png&w=64&output=webp&q=82&maxage=1y" alt="" aria-hidden="true" width="20" height="20" loading="lazy" decoding="async"> ${Number(u.silver || 0).toLocaleString()}</span>
      ${avatar(u)}
    </button>` : `
    <button class="primary small" data-action="login">登入／註冊</button>`;
}

function refreshCityMapWalletHeader() {
  if (route?.page !== 'citymap') return;
  const accountArea = $('accountArea');
  if (accountArea) accountArea.innerHTML = environment() + wallet();
}

/* History: each internal page gets an actual browser-history entry. */
function routeURL(r) {
  const url = new URL(location.href);
  let hash = r.page;
  if (r.id) hash += '/' + encodeURIComponent(r.id);
  if (r.tag) hash += '?tag=' + encodeURIComponent(r.tag);
  url.hash = hash;
  return url;
}
function parseRoute() {
  const raw = location.hash.slice(1);
  const [path,query] = raw.split('?');
  const [p,key] = path.split('/');
  let identifier;
  try { identifier = key ? decodeURIComponent(key) : undefined; }
  catch (_) { identifier = undefined; }
  return {
    page:p === 'character' ? 'detail' : (p || 'citymap'),
    ...(identifier ? {id:identifier} : {}),
    ...(query ? {tag:new URLSearchParams(query).get('tag')} : {})
  };
}
function captureDraft() {
  if (route.page === 'conversation' && $('messageInput')) {
    drafts[route.id] = $('messageInput').value;
  }
}
function go(next, replace = false) {
  captureDraft();
  if (JSON.stringify(route) === JSON.stringify(next)) return;
  const depth = history.state?.personax ? history.state.depth : 0;
  const snapshot = {personax:true,depth:replace ? depth : depth+1,route:next};
  if (replace) history.replaceState(snapshot,'',routeURL(next));
  else history.pushState(snapshot,'',routeURL(next));
  route = next;
  render();
  window.scrollTo(0,0);
}
function back() {
  if(route?.overlay){
    const next={...route};
    delete next.overlay;
    go(next,true);
    return;
  }
  if (history.state?.personax && history.state.depth > 0) history.back();
  else go({page:'home'},true);
}
function formatAccountDeletionPeriod(requestedAt, scheduledFor) {
  const start = new Date(requestedAt).getTime();
  const end = new Date(scheduledFor).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '後端設定的期限';
  const minutes = Math.ceil((end - start) / 60000);
  if (minutes >= 1440 && minutes % 1440 === 0) return `${minutes / 1440} 天`;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} 小時`;
  return `${minutes} 分鐘`;
}
function formatAccountDeletionDeadline(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '系統顯示的截止期限';
  return date.toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
}
function openModal(name, data = {}) {
  go({...route,overlay:{name,...data}},!!route.overlay);
}
function closeModal() { back(); }
function dismissPendingDeletionModal() {
  if (state.account?.accountDeletionPending) {
    state.account.accountDeletionModalDismissed = true;
    persist();
    go({page:'home'}, true);
  } else {
    back();
  }
}
window.addEventListener('popstate',event => {
  if(phoneModalClosingByButton){
    phoneModalClosingByButton=false;
    phoneModalHistoryBaseState=null;
    return;
  }
  if(document.querySelector('.phone-modal-backdrop')){
    const base=phoneModalHistoryBaseState&&typeof phoneModalHistoryBaseState==='object'?phoneModalHistoryBaseState:{};
    history.pushState({...base,personax:true,route:{...route},phoneModal:true},'',location.href);
    return;
  }
  captureDraft();
  route = event.state?.personax ? event.state.route : parseRoute();
  render();
});
$('modal').addEventListener('cancel',event => {
  if ($('modal').dataset.walletDialog === 'true' || $('modal').dataset.encounterLeaveDialog === 'true' || $('modal').dataset.storyStartDialog === 'true' || $('modal').dataset.encounterMemoryDialog === 'true' || $('modal').dataset.chatPendingDialog === 'true') {
    event.preventDefault();
    $('modal').close();
    return;
  }
  event.preventDefault();
  dismissPendingDeletionModal();
});
$('modal').addEventListener('click',event => {
  if (event.target !== $('modal')) return;
  const r = $('modal').getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right ||
      event.clientY < r.top || event.clientY > r.bottom) {
    if ($('modal').dataset.walletDialog === 'true' || $('modal').dataset.encounterLeaveDialog === 'true' || $('modal').dataset.storyStartDialog === 'true' || $('modal').dataset.encounterMemoryDialog === 'true' || $('modal').dataset.chatPendingDialog === 'true') $('modal').close();
    else dismissPendingDeletionModal();
  }
});
function showDialog(title,content) {
  let modal = $('modal');

  // 防呆：登入流程或第三方程式不得讓主要 dialog 永久消失。
  if (!modal) {
    modal = document.createElement('dialog');
    modal.id = 'modal';
    document.body.appendChild(modal);

    modal.addEventListener('cancel',event => {
      event.preventDefault();
      if(modal.dataset.encounterMemoryDialog==='true'||modal.dataset.chatPendingDialog==='true'){modal.close();return;}
      back();
    });

    modal.addEventListener('click',event => {
      if (event.target !== modal) return;
      const r = modal.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right ||
          event.clientY < r.top || event.clientY > r.bottom) {
        if(modal.dataset.encounterMemoryDialog==='true'||modal.dataset.chatPendingDialog==='true')modal.close();
        else back();
      }
    });
  }

  modal.style.height='';
  modal.style.overflowY='';
  const pendingDeletionDialog = route?.overlay?.name === 'account-deletion-pending' && title === '帳號正在等待刪除';
  const deleteConfirmDialog = title === '刪除';
  const encounterLeaveDialog = title === '離開相遇';
  const encounterMemoryDialog = title === '相遇日記';
  const chatPendingDialog = title === '回覆狀態確認中';
  const walletDialog = title === '我的資源' || title === '銀幣或鑽石不足' || title === '廣告功能尚未串接';
  const storyStartDialog = title === '選擇故事開始方式';
  modal.dataset.walletDialog = walletDialog ? 'true' : 'false';
  modal.dataset.storyStartDialog = storyStartDialog ? 'true' : 'false';
  modal.dataset.encounterLeaveDialog = encounterLeaveDialog ? 'true' : 'false';
  modal.dataset.encounterMemoryDialog = encounterMemoryDialog ? 'true' : 'false';
  modal.dataset.chatPendingDialog = chatPendingDialog ? 'true' : 'false';
  modal.innerHTML = `
    <div class="row between modal-heading">
      <h2>${e(title)}</h2>
      <button type="button" class="ghost modal-close-button" data-action="${walletDialog ? 'wallet-dialog-close' : encounterLeaveDialog ? 'encounter-dialog-dismiss' : encounterMemoryDialog ? 'encounter-memory-detail-dismiss' : pendingDeletionDialog ? 'pending-switch-account' : deleteConfirmDialog ? 'delete-dialog-back' : storyStartDialog ? 'story-start-dialog-close' : 'back'}"
              aria-label="${pendingDeletionDialog ? '登出並切換其他帳號' : '關閉'}"
              title="${pendingDeletionDialog ? '登出並切換其他帳號' : '關閉'}">✕</button>
    </div>${content}`;

  if(storyStartDialog){
    modal.querySelector('[data-action="story-start-dialog-close"]')?.addEventListener('click',()=>{
      if(modal.open)modal.close();
    },{once:true});
  }
  if (!modal.open) modal.showModal();
}
function requireLogin(next) {
  if (currentUser()) return true;
  openModal('login',{next});
  return false;
}
function visit(page,idValue) {
  const next = {page,...(idValue ? {id:idValue} : {})};
  if (!['home','detail','author','shop'].includes(page) && !currentUser()) {
    openModal('login',{next});
    return;
  }
  go(next);
}

function chatNavUnreadCount(){
  const sessions=Object.values(state.sessions||{}).filter(session=>{
    const character=sessionCharacter(session);
    return character&&!isEncounterChatSession(session)&&!session.archived&&
      hasUserMessage(session)&&chatHasUnreadAssistantMessage(session.lastAssistantMessageAt,session.lastReadAt);
  });
  const byCharacter=new Set();
  for(const session of sessions)byCharacter.add(session.characterId||sessionCharacter(session)?.id||session.id);
  let count=byCharacter.size;
  const uid=currentUser()?.uid;
  if(uid){
    for(const group of groupPrototype.groups||[]){
      const preview=groupPrototype.groupPreviews?.[group.id];
      if(chatHasUnreadAssistantMessage(groupPreviewLastAssistantAt(preview),groupChatReadAt(uid,group.id)))count++;
    }
  }
  return count;
}
function chatNavUnreadBadge(){
  const count=chatNavUnreadCount();
  if(!count)return '';
  return '<span class="nav-unread-badge'+(count>=99?' is-overflow':'')+'" aria-label="'+(count>=99?'99 則以上未讀訊息':count+' 筆未讀訊息')+'">'+(count>=99?'99+':count)+'</span>';
}
function renderShell() {
  const navPage = route.page === 'conversation' ? 'chat'
    : ['citymap','home','detail','session-detail'].includes(route.page) ? 'citymap'
    : ['editor','ai'].includes(route.page) ? 'create'
    : route.page === 'group' ? 'chat' : route.page;
  // 五大主入口固定順序：探索、創建、聊天、商店、我的。
  // 通知、收藏、群組仍保留既有次級頁面路徑，不再占用主導覽位置。
  const labels = [
    ['citymap','探索'],['create','創建'],['chat','聊天'],
    ['shop','商店'],['profile','我的']
  ];
  const html = labels.map(([page,label]) => `
    <button class="nav-btn ${navPage === page ? 'active' : ''}"
            data-action="nav" data-page="${page}">
      ${page === 'chat' ? '<span class="nav-icon-wrap">'+ICON.chat+chatNavUnreadBadge()+'</span>' : ICON[page === 'citymap' ? 'home' : page]}<span class="nav-label">${label}</span>
    </button>`).join('');
  $('desktopNav').innerHTML = html;
  $('mobileNav').innerHTML = html;

  const titles = {
    home:'探索角色',chat:'開始暢聊',conversation:'開始暢聊',group:'群組聊天',shop:'商店',
    create:'創建角色',editor:'編輯角色',ai:'AI 創建',
    notifications:'系統通知',favorites:'喜愛角色','followed-authors':'喜愛作者',album:'相簿總覽',
    profile:'個人帳號',author:'作者主頁',detail:'角色介紹',
    'session-detail':'角色介紹'
  };
  $('pageTitle').textContent = titles[route.page] || 'PersonaX';
  if (route.page === 'chat') {
    $('accountArea').innerHTML = `<div class="chat-top-actions">
      <button class="chat-top-action" type="button" data-action="chat-list-search-toggle" aria-label="搜尋聊天" title="搜尋" aria-expanded="${chatSearchExpanded}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="m16 16 4 4"></path></svg>
      </button>
      <button class="chat-top-action" type="button" data-action="chat-list-album" aria-label="相簿總覽" title="相簿">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"></rect><circle cx="8.5" cy="9" r="1.5"></circle><path d="m21 15-5-5L5 20"></path></svg>
      </button>
      <button class="chat-top-action" type="button" data-action="group-list" aria-label="建立群組" title="建立群組">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"></circle><path d="M3.5 19v-1.5a5.5 5.5 0 0 1 11 0V19"></path><path d="M16 5.5a3 3 0 0 1 0 5.8M17 14a4.5 4.5 0 0 1 3.5 4.4V19"></path></svg>
      </button>
    </div>`;
  } else {
    $('accountArea').innerHTML = environment() + wallet();
  }
  document.body.classList.toggle('day',state.theme === 'day');
  document.body.classList.toggle('chat-page',['chat','conversation'].includes(route.page));
  document.body.classList.toggle('conversation',route.page === 'conversation');
  document.body.classList.toggle('group-chat-page',route.page === 'group');
  document.querySelector('meta[name="theme-color"]').content =
    state.theme === 'day' ? '#f3f5fa' : '#090d16';
}

let lastRenderedConversationId = null;
const publicCharacterDetailLoads = new Set();

// Preserve character-card media across route-level rerenders (Create, Favorites,
// Author pages, etc.), not only Explore's renderGrid() updates.
function captureCharacterCardVideos(root){
  const videos=new Map();
  root?.querySelectorAll('article.card[data-character-card-id]').forEach(card=>{
    const video=card.querySelector('video[data-character-video]');
    if(video)videos.set(card.dataset.characterCardId,video);
  });
  return videos;
}
function restoreCharacterCardVideos(root,previousVideos){
  if(!previousVideos?.size)return;
  root?.querySelectorAll('article.card[data-character-card-id]').forEach(card=>{
    const id=card.dataset.characterCardId;
    const previousVideo=previousVideos.get(id);
    if(!previousVideo)return;
    const nextVideo=card.querySelector('video[data-character-video]');
    if(nextVideo&&previousVideo.dataset.characterVideo===nextVideo.dataset.characterVideo){
      if(nextVideo!==previousVideo)nextVideo.replaceWith(previousVideo);
      characterVideoObserver?.unobserve(previousVideo);
      characterVideoObserver?.observe(previousVideo);
      previousVideos.delete(id);
    }
  });
  previousVideos.forEach(video=>{
    characterVideoObserver?.unobserve(video);
    releaseCharacterVideo(video);
  });
  previousVideos.clear();
}

function render() {
  // Encounter fullscreen scroll locking must follow the active route, not a stale
  // session left in memory after navigating back to the city or traditional pages.
  if (route.page !== 'conversation') lastRenderedConversationId = null;
  const encounterRouteActive = route.page === 'conversation' && !!currentSession()?.encounterMode;
  document.body.classList.toggle('encounter-mode-active', encounterRouteActive);
  if ($('modal').open) $('modal').close();
  const allowed = ['citymap','home','detail','session-detail','author','chat','conversation','group','create',
    'editor','ai','notifications','favorites','followed-authors','shop','profile','tasks','album'];
  if (!allowed.includes(route.page)) route = {page:'home'};

  if (!['citymap','home','detail','author','shop'].includes(route.page) && !currentUser()) {
    route = {page:'home',overlay:{name:'login'}};
  }
  // 若狀態同步尚未完成，先移除可能殘留的待刪除視窗，避免舊餘額先出現。
  if (state.account?.uid &&
      pendingDeletionWalletSyncUid === state.account.uid &&
      route.overlay?.name === 'account-deletion-pending') {
    const cleanRoute = {...route};
    delete cleanRoute.overlay;
    route = cleanRoute;
  }

  // 待刪除帳號首次顯示狀態視窗；必須先確認資料庫狀態並載入既有錢包餘額。
  if (state.account?.accountDeletionPending &&
      pendingDeletionWalletSyncUid !== state.account.uid &&
      !state.account.accountDeletionModalDismissed &&
      route.overlay?.name !== 'account-deletion-pending') {
    route = {
      ...route,
      overlay: {
        name: 'account-deletion-pending',
        requestedAt: state.account.deletionRequestedAt,
        scheduledFor: state.account.deletionScheduledFor
      }
    };
  }
  const previousCardVideos=captureCharacterCardVideos($('view'));
  window.PoyozzListPagination?.beginScope?.(route.page+':'+(route.id||'')+':'+(currentUser()?.uid||''));
  // Release map-owned timers and global listeners before any route render.
  // The map view may be re-rendered without a full page reload.
  window.PoyozzCityMap?.destroy?.();
  // City-map-only visual treatment must not leak into traditional pages.
  if (route.page !== 'citymap') document.body.classList.remove('city-map-mode','city-map-mode-immersive');
  if (route.page !== 'notifications') window.PoyozzNotifications?.destroy();
  renderShell();
  switch(route.page) {
    case 'citymap':renderCityMapMVP();break;
    case 'home':document.body.classList.remove('city-map-mode','city-map-mode-immersive');renderHome();break;
    case 'detail':renderDetail();break;
    case 'session-detail':renderDetail();break;
    case 'author':renderAuthor();break;
    case 'chat':renderChatListPage();break;
    case 'conversation':renderConversation();break;
    case 'group':renderGroupPrototype();break;
    case 'create':renderCreate();break;
    case 'editor':renderEditor();break;
    case 'ai':renderAI();break;
    case 'notifications':renderNotifications();break;
    case 'tasks':renderHeartbeatTasksPage();break;
    case 'favorites':renderFavorites();break;
    case 'followed-authors':void renderFollowedAuthors();break;
    case 'shop':renderShop();break;
    case 'profile':renderProfile();break;
    case 'album':renderChatAlbumPage();break;
  }
  restoreCharacterCardVideos($('view'),previousCardVideos);
  void hydrateCharacterAvatarFallbacks($('view'));
  observePublicCharacterIllustrationCards($('view'));
  if (route.overlay) renderModal(route.overlay);
  updateCharacterCounters($('view'));
  // 公開卡片影片需取得私有儲存桶的短效簽名 URL，並在畫面渲染後啟動靜音循環播放。
  $('view')?.querySelectorAll('.card-image video[data-character-video]').forEach(video=>void hydrateCharacterVideo(video));
}

/* Explore */
// 探索 Banner 僅使用後台發布的資料；沒有資料時保持空白，不顯示內建預設內容。
let banners = [];
async function loadManagedExploreBanners() {
  try {
    const response = await fetch(SUPABASE_URL + '/functions/v1/site-content', {
      method: 'POST',
      headers: {'Content-Type':'application/json','apikey':SUPABASE_ANON_KEY},
      body: JSON.stringify({surface:'explore'})
    });
    if (!response.ok) throw new Error('site_content_http_' + response.status);
    const data = await response.json();
    const managed = (data.banners || []).filter(item => item && item.title);
    banners = managed.map(item => [item.title, item.body || '', item.image_url || '', item.cta_text || '開始探索', item.cta_url || '']);
    banner = 0;
    if (route.page === 'home') renderBanner();
  } catch (error) {
    banners = [];
    banner = 0;
    if (route.page === 'home') renderBanner();
    console.warn('探索 Banner 載入失敗，維持空白：', error?.message || error);
  }
}
function renderHome() {
  if (route.tag) {
    exploreTags = [route.tag];
    filter = 'recommended';
  }
  $('view').innerHTML = `
    <div class="stack">
      ${state.account?.accountDeletionPending ? `
        <section class="card" style="border:1px solid #d97706;padding:14px;margin-bottom:14px">
          <strong>帳號正在等待刪除</strong>
          <p class="muted small" style="margin:6px 0 10px">此帳號目前暫停使用功能。若要保留帳號與錢包餘額，請在後端設定的期限內取消刪除申請。</p>
          <button class="primary" data-action="pending-show-deletion-modal">查看狀態／取消刪除</button>
        </section>` : ''}
      <section class="hero" id="hero"></section>
      <div class="explore-utility-row" aria-label="探索工具">
        <button class="explore-utility" data-action="tags" data-mode="explore"># 標籤</button>
        <button class="explore-utility" data-action="toggle-search">⌕ 搜尋</button>
      </div>
      <div class="explore-shortcuts" aria-label="角色探索分類">
        <button class="explore-shortcut" data-action="filter" data-filter="recommended"><span class="shortcut-icon">✧</span><span>推薦</span></button>
        <button class="explore-shortcut" data-action="filter" data-filter="popular"><span class="shortcut-icon">↗</span><span>熱門</span></button>
        <button class="explore-shortcut" data-action="filter" data-filter="latest"><span class="shortcut-icon">◷</span><span>新登場</span></button>
        <button class="explore-shortcut" data-action="filter" data-filter="favorites"><span class="shortcut-icon">♡</span><span>喜愛</span></button>
      </div>
      <div class="popular-period-tabs hidden" id="popularPeriodTabs" aria-label="熱門排行期間">
        <button type="button" data-action="popular-period" data-period="all">一直以來</button>
        <button type="button" data-action="popular-period" data-period="month">本月最佳</button>
        <button type="button" data-action="popular-period" data-period="week">本週最佳</button>
      </div>
      <div class="toolbar explore-search-row hidden" id="exploreSearch">
        <input id="searchInput" placeholder="搜尋角色名稱或標籤…" value="${e(search)}" aria-label="搜尋角色名稱或標籤">
        <button data-action="clear-search" aria-label="清除搜尋">×</button>
      </div>
      <div class="row wrap" id="selectedTags"></div>
      <div id="characterGrid" class="grid"></div>
      <div id="moreArea" style="text-align:center"></div>
    </div>`;
  renderBanner();
  loadManagedExploreBanners();
  renderGrid();
}
function refreshExploreListing() {
  limit=window.PoyozzListPagination?.pageSize('explore')||20;
  invalidatePublicCharacterRowsCache();
  if(!window.mySupabase){renderGrid();return;}
  void loadPublicSupabaseCharacters().then(()=>{
    if(route?.page==='home')renderGrid();
  }).catch(error=>console.warn('探索清單更新失敗：',error?.message||error));
}
function renderBanner() {
  if (!$('hero')) return;
  const hero = $('hero');
  const item = banners[banner];
  if (!item) {
    hero.innerHTML = '';
    hero.style.backgroundImage = '';
    return;
  }
  hero.innerHTML = `
    <span class="badge" style="color:#c7d2fe;width:max-content">✦ 最新活動</span>
    <h1>${e(item[0])}</h1><p>${e(item[1])}</p>
    <div><button class="primary" data-action="banner-cta" data-url="${e(item[4] || '#explore-grid')}">${e(item[3] || '開始探索')} →</button></div>
    <div class="hero-controls">
      ${banners.map((_,i) => `<button class="hero-dot ${banner === i ? 'active' : ''}"
        data-action="banner" data-index="${i}" aria-label="活動${i+1}"></button>`).join('')}
    </div>`;
  const image = item[2];
  if (image && /^https:\/\//i.test(image)) $('hero').style.backgroundImage = 'linear-gradient(90deg,rgba(17,21,32,.9),rgba(17,21,32,.42)),url("' + image.replace(/["\\\\]/g,'') + '")';
}
setInterval(() => {
  if (banners.length > 1 && route.page === 'home' && !document.hidden && !route.overlay) {
    banner = (banner+1)%banners.length;
    renderBanner();
  }
},6000);

function exploreList() {
  // 探索頁只顯示正式雲端公開角色；內建 seed 展示資料與未同步的本機測試角色不在公開版面出現。
  let list = state.characters.filter(c =>
    canViewCharacterNsfw(c) &&
    c.visibility === 'public' &&
    !String(c.id).startsWith('seed-') &&
    c.cloudPublic !== false &&
    c.localOnly !== true
  );
  if (filter === 'latest') {
    // 內建展示用 seed 角色不是實際上架紀錄，永遠不可列入「最新角色」。
    // 其 createdAt 會在全新本機資料初始化時重新產生，不能用來判斷真正上架時間。
    list = list.filter(c => !String(c.id).startsWith('seed-') &&
      Number.isFinite(Number(c.firstPublishedAt ?? c.createdAt)) &&
      Date.now()-Number(c.firstPublishedAt ?? c.createdAt) >= 0 &&
      Date.now()-Number(c.firstPublishedAt ?? c.createdAt) <= DAY)
      .sort((a,b) => (b.firstPublishedAt ?? b.createdAt)-(a.firstPublishedAt ?? a.createdAt));
  } else if (filter === 'favorites') {
    list = list.filter(c => state.favorites.includes(c.id));
  } else if (filter === 'popular') {
    const count = character => popularPeriod === 'all'
      ? (characterTurnCountCache.get(character.id) ?? Number(character.chats || 0))
      : (characterPeriodTurnCountCache.get(popularPeriod + ':' + character.id) ?? 0);
    list.sort((a,b) => count(b)-count(a));
  } else if (['male','female'].includes(filter)) {
    list = list.filter(c => c.gender === filter);
  } else {
    const score = c => (c.tags || []).filter(t => state.preferences.includes(t)).length;
    list.sort((a,b) => score(b)-score(a));
    if (list.length) {
      const offset = batch%list.length;
      list = [...list.slice(offset),...list.slice(0,offset)];
    }
  }
  const q = search.trim().toLowerCase();
  return list.filter(c =>
    (!q || c.name.toLowerCase().includes(q) ||
      (c.tags || []).some(t => t.toLowerCase().includes(q))) &&
    exploreTags.every(t => (c.tags || []).includes(t))
  );
}
function card(c,owner = false) {
  const favorite = state.favorites.includes(c.id);
  const knownTurnCount = characterTurnCountCache.get(c.id);
  const initialTurnCount = Number.isSafeInteger(knownTurnCount) ? knownTurnCount : (Number(c.chats) || 0);
  return `
    <article class="card" data-character-card-id="${e(c.id)}">
      <div class="card-image">
        <button class="image-button" data-action="${c.aiGeneratedDraft?'edit-character':'detail'}" data-id="${e(c.id)}"
                aria-label="${c.aiGeneratedDraft?'查看並修改草稿':'查看'+e(c.name)}">
          ${c.avatarVideoPath ? `<video data-character-video="${e(c.avatarVideoPath)}" poster="${e(safeImage(c.image))}" autoplay muted loop playsinline preload="none" aria-label="${e(c.name)}影片預覽"></video>` : `<img src="${e(safeImage(c.image))}" ${c.primaryIllustrationPath ? 'data-character-illustration-path="'+e(c.primaryIllustrationPath)+'"' : ''} ${c.cloudPublic===true&&!c.owner&&c.publicIllustrationsLoaded!==true ? 'data-character-primary-illustration="'+e(c.id)+'"' : ''} alt="${e(c.name)}" loading="lazy">`}
        </button>
        ${c.deletedAt ? '' : `<span class="card-chat-count" data-character-turn-count="${e(c.id)}" aria-label="對話回合數 ${e(initialTurnCount)}" title="對話回合數">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-2 2v-9.5A7.5 7.5 0 0 1 10.5 4h2A7.5 7.5 0 0 1 20 11.5Z"/><circle cx="8" cy="12" r=".8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r=".8" fill="currentColor" stroke="none"/><circle cx="16" cy="12" r=".8" fill="currentColor" stroke="none"/></svg>
          <span>${e(initialTurnCount)}</span>
        </span>`}
        <button class="heart ${favorite ? 'on' : ''}" data-action="favorite"
                data-id="${e(c.id)}" aria-label="切換喜愛角色"
                aria-pressed="${favorite}">♥</button>
        ${c.aiGeneratedDraft?'<button class="card-chat" data-action="edit-character" data-id="'+e(c.id)+'">查看／修改草稿</button>':'<button class="card-chat" data-action="start-chat" data-id="'+e(c.id)+'">開始聊天</button>'}
      </div>
      <div class="card-body">
        <h3>${e(c.name)}</h3>
        <p class="card-intro">${e(characterIntroPlainText(c.intro,currentUser()?.nickname||'你',c.name))}</p>
        <div class="card-tags">${(c.tags || []).slice(0,5).map(tagButton).join('')}</div>
         ${c.isNSFW === true ? '<div class="nsfw-card-badge" aria-label="成人敏感內容，限 18 歲以上">18+ NSFW</div>' : ''}
        ${owner ? `
          <div class="owner-actions">
            <button data-action="visibility" data-id="${e(c.id)}" data-value="public"
                    class="${c.visibility === 'public' ? 'is-selected' : ''}" aria-pressed="${c.visibility === 'public'}">公開</button>
            <button data-action="visibility" data-id="${e(c.id)}" data-value="private"
                    class="${c.visibility === 'private' ? 'is-selected' : ''}" aria-pressed="${c.visibility === 'private'}">私密</button>
          </div>
          <div class="owner-actions">
            <button data-action="edit-character" data-id="${e(c.id)}">修改</button>
            <button class="danger" data-action="delete-character" data-id="${e(c.id)}">刪除</button>
          </div>` : ''}
      </div>
    </article>`;
}
function renderGrid({append=false}={}) {
  if(!$('characterGrid'))return;
  gridObserver?.disconnect();
  publicCharacterIllustrationObserver?.disconnect();
  const list=exploreList();
  const shown=list.slice(0,limit);
  const grid=$('characterGrid');
  // Keep existing hydrated video elements alive; replacing a video node can
  // trigger another full MP4 request even when its Storage path is unchanged.
  const existingVideosByCharacter=new Map();
  if(!append){
    grid.querySelectorAll(':scope > article.card').forEach(existingCard=>{
      const existingVideo=existingCard.querySelector('video[data-character-video]');
      if(existingVideo&&existingCard.dataset.characterCardId){
        existingVideosByCharacter.set(existingCard.dataset.characterCardId,existingVideo);
      }
    });
  }
  const existingCardCount=append?grid.querySelectorAll(':scope > article.card').length:0;
  const newCards=append&&existingCardCount>0?shown.slice(existingCardCount):shown;
  const cardMarkup=newCards.map(character=>card(character)).join('');
  if(append&&existingCardCount>0){
    if(cardMarkup)grid.insertAdjacentHTML('beforeend',cardMarkup);
  }else{
    grid.innerHTML=cardMarkup||'<div class="empty">目前還沒有符合條件的公開角色。稍後再來看看，或試試其他標籤。</div>';
    grid.querySelectorAll(':scope > article.card').forEach(nextCard=>{
      const previousVideo=existingVideosByCharacter.get(nextCard.dataset.characterCardId);
      const nextVideo=nextCard.querySelector('video[data-character-video]');
      if(previousVideo&&nextVideo&&previousVideo.dataset.characterVideo===nextVideo.dataset.characterVideo){
        nextVideo.replaceWith(previousVideo);
        if(characterVideoObserver){
          characterVideoObserver.unobserve(previousVideo);
          characterVideoObserver.observe(previousVideo);
        }
        existingVideosByCharacter.delete(nextCard.dataset.characterCardId);
      }
    });
    existingVideosByCharacter.forEach(video=>{
      characterVideoObserver?.unobserve(video);
      releaseCharacterVideo(video);
    });
  }
  grid.querySelectorAll('video[data-character-video]').forEach(video=>void hydrateCharacterVideo(video));
  observePublicCharacterIllustrationCards(grid);
  void loadCharacterTurnCounts(shown.map(character=>character.id));
  document.querySelectorAll('.explore-shortcut[data-filter]').forEach(button=>{
    button.classList.toggle('active',button.dataset.filter===filter);
  });
  document.querySelector('.explore-utility[data-action="tags"]')?.classList.toggle('active',exploreTags.length>0);
  document.querySelector('.explore-utility[data-action="toggle-search"]')?.classList.toggle('active',!!search||!!($('exploreSearch')&&!$('exploreSearch').classList.contains('hidden')));
  $('selectedTags').innerHTML=exploreTags.map(selectedExploreTagButton).join('');
  const popularTabs=$('popularPeriodTabs');
  if(popularTabs){
    popularTabs.classList.toggle('hidden',filter!=='popular');
    popularTabs.querySelectorAll('[data-action="popular-period"]').forEach(button=>{
      const active=button.dataset.period===popularPeriod;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
  }
  const sectionTitle=document.querySelector('.explore-section-heading h2');
  if(sectionTitle)sectionTitle.textContent=filter==='popular'?'熱門角色':filter==='favorites'?'喜愛的角色':filter==='latest'?'新登場角色':'為你推薦';

  const hasLoadedMore=list.length>shown.length;
  const hasServerMore=window.__poyozzExploreHasMore===true;
  $('moreArea').innerHTML=hasLoadedMore||hasServerMore
    ? '<div id="loadSentinel" class="small muted" style="padding:14px;text-align:center">繼續往下滑動，載入更多角色…</div>'
    : filter==='recommended'&&list.length
      ? '<button data-action="new-batch">換一批</button>'
      : '';
  if($('loadSentinel')){
    gridObserver=window.PoyozzListPagination.observeEnd($('loadSentinel'),()=>{
      const previousLimit=limit;
      limit=previousLimit+window.PoyozzListPagination.pageSize('explore');
      if(list.length>previousLimit){
        renderGrid({append:true});
      }else if(window.__poyozzExploreHasMore&&!window.__poyozzExploreLoading){
        void window.loadNextPublicCharacterPage();
      }else{
        renderGrid({append:true});
      }
    },{rootMargin:'220px 0px'});
  }
}

async function loadPublicCharacterPrimaryIllustration(characterId) {
  const client=window.mySupabase;
  if(!client||!characterId)return null;
  const {data,error}=await client.from('character_illustrations')
    .select('id,character_id,storage_path,sort_order,display_name')
    .eq('character_id',characterId)
    .eq('asset_type','primary')
    .order('sort_order',{ascending:true})
    .limit(1);
  if(error)throw new Error('讀取角色主立繪資料失敗：'+error.message);
  const row=data?.[0];
  if(!row?.storage_path)return null;
  const src=await getCharacterIllustrationSignedUrl(row.storage_path);
  return {id:row.id,path:row.storage_path,src,sortOrder:row.sort_order,name:row.display_name||''};
}
const publicCharacterIllustrationHydration = new Map();
const publicCharacterDetailMetadataInflight = new Map();
const publicCharacterDetailMetadataLoaded = new Set();
const publicAuthorProfileInflight = new Map();
const publicAuthorProfileLoaded = new Set();
async function hydratePublicAuthorProfile(authorId) {
  const client=window.mySupabase;
  if(!client||!authorId||publicAuthorProfileLoaded.has(authorId))return;
  if(publicAuthorProfileInflight.has(authorId))return publicAuthorProfileInflight.get(authorId);
  const request=(async()=>{
    const {data,error}=await client.from('public_profiles')
      .select('id,handle,nickname,avatar_url,bio,follower_count')
      .eq('id',authorId)
      .maybeSingle();
    if(error)throw error;
    publicAuthorProfileLoaded.add(authorId);
    if(!data){if(route?.page==='author'&&route.id===authorId)renderAuthor();return;}
    state.authors[authorId]={
      ...(state.authors[authorId]||{}),
      uid:data.id,handle:data.handle||'',
      nickname:data.nickname||data.handle||'PersonaX 使用者',
      avatar:data.avatar_url||'',bio:data.bio||'',
      fans:Number(data.follower_count||0)
    };
    persist();
    if(route?.page==='author'&&route.id===authorId)renderAuthor();
    if(route?.page==='detail'){
      const character=state.characters.find(item=>item.id===route.id);
      const authorNode=document.querySelector('[data-character-author-name]');
      if(character?.authorId===authorId&&authorNode)authorNode.textContent='BY @'+author(authorId).nickname;
    }
  })().catch(error=>{
    console.warn('作者公開資料延遲載入失敗：',error?.message||error);
  });
  publicAuthorProfileInflight.set(authorId,request);
  try{return await request;}finally{
    if(publicAuthorProfileInflight.get(authorId)===request)publicAuthorProfileInflight.delete(authorId);
  }
}
async function hydratePublicCharacterDetailMetadata(characterId) {
  const existing=state.characters.find(character=>character.id===characterId);
  const client=window.mySupabase;
  if(!existing||!client||publicCharacterDetailMetadataLoaded.has(characterId))return;
  if(publicCharacterDetailMetadataInflight.has(characterId))return publicCharacterDetailMetadataInflight.get(characterId);
  const request=(async()=>{
    const {data:characterData,error}=await client.from('characters')
      .select('phone_settings,nsfw_workplace_warning')
      .eq('id',characterId)
      .eq('visibility','public')
      .is('deleted_at',null)
      .maybeSingle();
    if(error)throw error;
    const current=state.characters.find(character=>character.id===characterId);
    if(!current)return;
    current.phoneSettings=characterData?.phone_settings&&typeof characterData.phone_settings==='object'
      ?characterData.phone_settings:{};
    current.nsfwWorkplaceWarning=characterData?.nsfw_workplace_warning===true;
    publicCharacterDetailMetadataLoaded.add(characterId);
    persist();
  })().catch(error=>{
    console.warn('角色詳細資料延遲載入失敗：',error?.message||error);
  });
  publicCharacterDetailMetadataInflight.set(characterId,request);
  try{return await request;}finally{
    if(publicCharacterDetailMetadataInflight.get(characterId)===request)publicCharacterDetailMetadataInflight.delete(characterId);
  }
}

async function hydratePublicCharacterIllustrations(characterId) {
  const existing=state.characters.find(character=>character.id===characterId);
  if(!existing||existing.publicIllustrationsLoaded===true)return;
  if(!window.mySupabase){
    schedulePublicCharacterIllustrationRetry(characterId);
    return;
  }
  if(publicCharacterIllustrationHydration.has(characterId))return publicCharacterIllustrationHydration.get(characterId);
  const request=(async()=>{
    const primary=await loadPublicCharacterPrimaryIllustration(characterId);
    const current=state.characters.find(character=>character.id===characterId);
    if(!current)return;
    if(primary){
      current.image=primary.src;
      current.primaryIllustrationPath=primary.path;
    }
    current.publicIllustrationsLoaded=true;
    persist();
    document.querySelectorAll('img[data-character-primary-illustration]').forEach(image=>{
      if(image.dataset.characterPrimaryIllustration!==characterId)return;
      if(primary?.path)image.dataset.characterIllustrationPath=primary.path;
      image.style.opacity='1';
      image.src=safeImage(current.image);
      image.removeAttribute('data-character-primary-illustration');
    });
    if(route?.page==='detail'&&route.id===characterId){
      const image=document.querySelector('.detail-portrait .detail-image');
      if(image){
        if(image.tagName==='IMG'){
          if(primary?.path)image.dataset.characterIllustrationPath=primary.path;
          image.src=safeImage(current.image);
        }else if(image.tagName==='VIDEO'){
          image.poster=safeImage(current.image);
        }
      }
    }
  })().catch(error=>{
    console.warn('角色詳情主立繪延遲載入失敗：',error?.message||error);
    schedulePublicCharacterIllustrationRetry(characterId);
  });
  publicCharacterIllustrationHydration.set(characterId,request);
  try{return await request;}finally{
    if(publicCharacterIllustrationHydration.get(characterId)===request)publicCharacterIllustrationHydration.delete(characterId);
  }
}

let publicCharacterIllustrationObserver=null;
function schedulePublicCharacterIllustrationRetry(characterId){
  document.querySelectorAll('img[data-character-primary-illustration]').forEach(image=>{
    if(image.dataset.characterPrimaryIllustration!==characterId)return;
    const attempts=Number(image.dataset.primaryIllustrationRetry||0);
    if(attempts>=3)return;
    image.dataset.primaryIllustrationRetry=String(attempts+1);
    setTimeout(()=>{
      if(image.isConnected)observePublicCharacterIllustrationCards(image.parentElement||document);
    },500*(attempts+1));
  });
}
function observePublicCharacterIllustrationCards(root) {
  if(!root)return;
  const images=root.querySelectorAll('img[data-character-primary-illustration]');
  if(!images.length)return;
  if(!('IntersectionObserver' in window)){
    images.forEach(image=>void hydratePublicCharacterIllustrations(image.dataset.characterPrimaryIllustration));
    return;
  }
  if(!publicCharacterIllustrationObserver){
    publicCharacterIllustrationObserver=new IntersectionObserver(entries=>{
      entries.forEach(entry=>{
        if(!entry.isIntersecting)return;
        const image=entry.target;
        publicCharacterIllustrationObserver.unobserve(image);
        void hydratePublicCharacterIllustrations(image.dataset.characterPrimaryIllustration);
      });
    },{rootMargin:'900px 0px'});
  }
  images.forEach(image=>publicCharacterIllustrationObserver.observe(image));
}

/* Detail, author and comments */
function accessible(c) {
  return !!c && canViewCharacterNsfw(c) && !c.deletedAt && (c.visibility === 'public' ||
    currentUser()?.uid === c.authorId);
}
function characterIsOffline(c) {
  return !c || !!c.deletedAt || !!c.accountArchivedAt || c.visibility !== 'public';
}
function renderDetail() {
  const view = $('view');
  // Keep the detail-page video node alive across same-character rerenders.
  // renderDetail() rebuilds #view.innerHTML, which otherwise creates a fresh
  // media element and downloads the same private MP4 again.
  const previousDetailVideo = view?.querySelector('.detail-portrait video[data-character-video]') || null;
  const session = route.page === 'session-detail' ? state.sessions[route.id] : null;
  const c = session ? sessionCharacter(session) : currentCharacter();
  const fromExistingSession = !!session && !!c &&
    canAccessSessionCharacter(session,c);
  if(!c&&route.page==='detail'&&route.id&&typeof window.loadPublicCharacterById==='function'){
    const characterId=route.id;
    if(!publicCharacterDetailLoads.has(characterId)){
      publicCharacterDetailLoads.add(characterId);
      view.innerHTML='<div class="empty">角色資料載入中…</div>';
      void window.loadPublicCharacterById(characterId).then(()=>{
        publicCharacterDetailLoads.delete(characterId);
        if(route.page==='detail'&&route.id===characterId)renderDetail();
      }).catch(error=>{
        console.warn('公開角色詳細資料載入失敗：',error?.message||error);
      }).finally(()=>publicCharacterDetailLoads.delete(characterId));
    }
    return;
  }
  if (!c || (!fromExistingSession && !accessible(c))) {
    if(previousDetailVideo){
      characterVideoObserver?.unobserve(previousDetailVideo);
      releaseCharacterVideo(previousDetailVideo);
    }
    view.innerHTML = '<div class="empty">此角色已被修改為私密或已被刪除。</div>';
    return;
  }
  if(session?.cloudOwned&&session.cloudCharacterSnapshot?.imagePath)void hydrateCloudSessionCharacterImage(session);
  const offline = characterIsOffline(c);
  // 作者正在查看自己建立的角色時，以已登入帳號的真實會員資料為後備，
  // 避免私密角色因 profiles RLS 或作者快取未載入而顯示「故事創作者」。
  const a = c.authorId ? ((c.owner || state.account?.uid === c.authorId)
    ? author(state.account?.uid || c.authorId)
    : author(c.authorId)) : null;
  const creatorAttribution = c.creatorDisplayName ||
    (c.creatorHandleSnapshot ? '@'+String(c.creatorHandleSnapshot).replace(/^@/,'') : '原作者');
  $('view').innerHTML = `
    <div class="stack">
      <button class="ghost" data-action="back">← 返回上一頁</button>
      ${offline ? '<div class="character-status-banner">● 此角色目前離線或已下架。你仍可查看這段既有聊天所保留的角色簡介，但不能開啟新對話。</div>' : ''}
      <div class="detail-layout">
        <div class="detail-portrait">
${c.avatarVideoPath ? `<video class="detail-image ${offline ? 'character-offline-image' : ''}" data-character-video="${e(c.avatarVideoPath)}" poster="${e(safeImage(c.image))}" autoplay muted loop playsinline aria-label="${e(c.name)} 的角色影片"></video>` : `<img class="detail-image ${offline ? 'character-offline-image' : ''}" src="${e(safeImage(c.image))}" ${(c.primaryIllustrationPath||c.imagePath) ? 'data-character-illustration-path="'+e(c.primaryIllustrationPath||c.imagePath)+'"' : ''} alt="${e(c.name)}">`}
          <div class="detail-portrait-meta">
            <h1>${e(c.name)}</h1>
            ${c.authorId ? `<button class="author-link" data-action="author" data-character-author-name data-id="${e(c.authorId)}">BY @${e(a.nickname)}</button>` : `<span class="small muted">BY ${e(creatorAttribution)}</span>`}
            ${c.deletedAt ? '' : `<div class="detail-chat-count" data-character-turn-count="${e(c.id)}" aria-label="對話回合數 ${e(c.chats || 0)}" title="對話回合數">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-2 2v-9.5A7.5 7.5 0 0 1 10.5 4h2A7.5 7.5 0 0 1 20 11.5Z"/><circle cx="8" cy="12" r=".8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r=".8" fill="currentColor" stroke="none"/><circle cx="16" cy="12" r=".8" fill="currentColor" stroke="none"/></svg>
              <span>${e(c.chats || 0)}</span>
            </div>`}
          </div>
        </div>
        <section class="panel stack">
          <p class="muted">${c.gender === 'male' ? '男' : c.gender === 'female' ? '女' : '模糊'}
            · ${e(c.age || '未設定')} 歲 · ${e(c.race || '未設定種族')}</p>
          <div><h3>角色介紹</h3><div class="prose character-public-intro">${renderCharacterIntroHtml(c.intro,currentUser()?.nickname||'你',c.name)}</div></div>
          <div class="row wrap">${(c.tags || []).map(tagButton).join('')}</div>
${offline
            ? '<div class="character-status-label"><span class="character-status-dot" style="position:static;background:#8993a4"></span>離線／已下架</div>'
            : `<div class="row wrap" data-character-actions>
                <button class="chat-cta" data-action="start-chat" data-id="${e(c.id)}">開始聊天</button>
                <button data-action="share" data-kind="detail" data-id="${e(c.id)}"><svg class="poyozz-share-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/></svg> 分享</button>
                <button data-action="favorite" data-id="${e(c.id)}">${state.favorites.includes(c.id) ? '♥ 已喜愛' : '♡ 喜愛'}</button>
                <button data-action="report" data-kind="角色" data-id="${e(c.id)}">⚑ 檢舉</button>
              </div>`}
          ${c.isNSFW === true ? '<div class="nsfw-card-badge nsfw-detail-badge" aria-label="成人敏感內容，限 18 歲以上">18+ NSFW</div>' : ''}
        </section>
      </div>
      ${offline || route.page === 'session-detail' ? '' : `<section class="panel">
        <h2>評論</h2>
        <div id="comments"></div>
        <div id="replyHint" class="small muted" style="margin-top:15px"></div>
        <form data-form="comment" style="margin-top:12px">
          <textarea name="text" maxlength="2000" required placeholder="輸入評論…"></textarea>
          <div class="row between wrap" style="margin-top:10px;gap:10px">
            <label class="whisper-option"><input type="checkbox" name="whisper" value="true"> <span>悄悄話</span> <small>僅你與角色作者可見</small></label>
            <span class="small muted">最多2000字</span>
            <button class="primary">送出</button>
          </div>
        </form>
      </section>`}
    </div>`;
  let detailVideo=view.querySelector('.detail-portrait video[data-character-video]');
  if(previousDetailVideo && detailVideo &&
     previousDetailVideo.dataset.characterVideo===detailVideo.dataset.characterVideo){
    detailVideo.replaceWith(previousDetailVideo);
    detailVideo=previousDetailVideo;
    if(characterVideoObserver){
      characterVideoObserver.unobserve(detailVideo);
      characterVideoObserver.observe(detailVideo);
    }
  }else if(previousDetailVideo){
    characterVideoObserver?.unobserve(previousDetailVideo);
    releaseCharacterVideo(previousDetailVideo);
  }
  if(detailVideo)void hydrateCharacterVideo(detailVideo);
  if(route.page==='detail'&&c.cloudPublic===true&&!c.owner){
    if(c.publicIllustrationsLoaded!==true)void hydratePublicCharacterIllustrations(c.id);
    void hydratePublicCharacterDetailMetadata(c.id);
    if(c.authorId)void hydratePublicAuthorProfile(c.authorId);
  }
  void loadCharacterTurnCounts([c.id]);
  if (!offline && route.page !== 'session-detail') {
    renderComments();
    if (window.mySupabase && c.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(c.id)) void loadCloudComments(c.id);
  }
}

async function loadCharacterTurnCounts(characterIds, forceRefresh = false) {
  const requestedIds = [...new Set((Array.isArray(characterIds) ? characterIds : [characterIds])
    .filter(isUuid))];
  // Group replies are saved asynchronously; wait for any older count request before
  // invalidating the cache, otherwise a stale response could overwrite the new count.
  if (forceRefresh) {
    const pending = requestedIds.map(id => characterTurnCountRequests.get(id)).filter(Boolean);
    if (pending.length) await Promise.all(pending.map(request => request.catch(() => {})));
    requestedIds.forEach(id => {
      characterTurnCountCache.delete(id);
      characterTurnCountAttempted.delete(id);
    });
  }
  const ids = requestedIds.filter(id => !characterTurnCountCache.has(id) && !characterTurnCountRequests.has(id) && !characterTurnCountAttempted.has(id));
  if (!ids.length || !window.mySupabase) {
    for (const id of (Array.isArray(characterIds) ? characterIds : [characterIds])) {
      if (characterTurnCountCache.has(id)) updateCharacterTurnCountElements(id, characterTurnCountCache.get(id));
    }
    return;
  }
  const requestKey = ids.join(',');
  const request = (async () => {
    const {data,error} = await window.mySupabase.rpc('get_character_turn_counts',{p_character_ids:ids});
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('角色回合統計回傳格式無效');
    // Mark every requested ID as attempted, including IDs intentionally omitted by RLS.
    // This prevents renderGrid() from repeatedly issuing the same RPC for omitted rows.
    ids.forEach(id => characterTurnCountAttempted.add(id));
    for (const row of data) {
      if (!isUuid(row.character_id)) continue;
      const count = Number(row.turn_count);
      if (!Number.isSafeInteger(count) || count < 0) continue;
      characterTurnCountCache.set(row.character_id,count);
      updateCharacterTurnCountElements(row.character_id,count);
    }
    // A successful RPC omits private characters not owned by this caller and all deleted
    // characters. Clear stale cached numbers and hide their count badges instead of showing 0.
    const returnedIds = new Set(data.filter(row => isUuid(row.character_id)).map(row => row.character_id));
    for (const id of ids) {
      if (returnedIds.has(id)) continue;
      characterTurnCountCache.delete(id);
      updateCharacterTurnCountElements(id,null);
    }
  })();
  ids.forEach(id => characterTurnCountRequests.set(id,request));
  try {
    await request;
  } catch (error) {
    // Avoid an automatic render/retry loop when the RPC is unavailable; a later explicit
    // refresh (forceRefresh) can retry these IDs.
    ids.forEach(id => characterTurnCountAttempted.add(id));
    // 統計載入失敗時保留現有數字，不留下「載入中」或額外統計列。
    console.warn('角色對話回合統計載入失敗：',error?.message || error);
  } finally {
    ids.forEach(id => characterTurnCountRequests.delete(id));
    // Popular ordering must use the authoritative turn-count RPC result, not the
    // possibly stale count embedded in the initially loaded character record.
    if(ids.length && route?.page==='home' && filter==='popular' && $('characterGrid')){
      renderGrid();
    }
  }
}
function updateCharacterTurnCountElements(characterId,count) {
  document.querySelectorAll('[data-character-turn-count]').forEach(element => {
    if (element.dataset.characterTurnCount !== characterId) return;
    if (count === null || count === undefined) {
      element.style.display = 'none';
      element.removeAttribute('aria-label');
      element.removeAttribute('title');
      return;
    }
    element.style.display = '';
    const number = element.querySelector('span');
    const formatted = count.toLocaleString('zh-TW');
    if (number && number.textContent !== formatted) number.textContent = formatted;
    element.setAttribute('aria-label','對話回合數 ' + formatted);
    element.setAttribute('title','對話回合數 ' + formatted);
  });
}

const CLOUD_COMMENT_CACHE_TTL_MS = 30_000;
const cloudCommentHydrationCache = new Map();
const cloudCommentHydrationInflight = new Map();
const cloudCommentLegacyRowsCache = new Map();
const cloudCommentPageStates = new Map();
function isMissingCommentPageRpc(error){
  const code=String(error?.code||'');
  const message=String(error?.message||'');
  return code==='42883'||code==='PGRST202'||
    /get_character_comments_safe_page.*(not found|schema cache)|could not find the function.*get_character_comments_safe_page/i.test(message);
}
async function loadCloudComments(characterId,{force=false,loadMore=false}={}) {
  const client=window.mySupabase;
  if(!client||!characterId)return;
  const requestUid=currentUser()?.uid||null;
  const cacheKey=(requestUid||'anonymous')+':'+characterId;
  let pager=cloudCommentPageStates.get(cacheKey);
  if(!loadMore&&(!pager||force)){
    pager={offset:0,hasMore:true,loading:false};
    cloudCommentPageStates.set(cacheKey,pager);
    if(force){state.comments[characterId]=[];cloudCommentHydrationCache.delete(cacheKey);cloudCommentLegacyRowsCache.delete(cacheKey);}
  }
  if(!pager||pager.loading||(!pager.hasMore&&loadMore))return;
  const cached=cloudCommentHydrationCache.get(cacheKey);
  if(!loadMore&&!force&&cached&&Date.now()-cached.loadedAt<CLOUD_COMMENT_CACHE_TTL_MS){
    state.comments[characterId]=cached.rows;
    if(route.page==='detail'&&route.id===characterId)renderComments();
    return;
  }
  if(cloudCommentHydrationInflight.has(cacheKey))return cloudCommentHydrationInflight.get(cacheKey);
  pager.loading=true;
  const request=(async()=>{
  try {
    const pageSize=window.PoyozzListPagination?.pageSize('characterComments')||10;
    const pageResult=await client.rpc('get_character_comments_safe_page',{
      p_character_id:characterId,p_limit:pageSize,p_offset:pager.offset
    });
    let safeRows;
    if(pageResult.error&&isMissingCommentPageRpc(pageResult.error)){
      // Older hosted databases may not yet have the bounded page RPC migration.
      // Fall back to the existing SECURITY DEFINER RPC and paginate its safe rows locally.
      let legacyCache=cloudCommentLegacyRowsCache.get(cacheKey);
      if(!legacyCache||Date.now()-legacyCache.loadedAt>=CLOUD_COMMENT_CACHE_TTL_MS){
        const {data:legacyRows,error:legacyError}=await client.rpc('get_character_comments_safe',{
          p_character_id:characterId
        });
        if(legacyError)throw legacyError;
        legacyCache={loadedAt:Date.now(),rows:Array.isArray(legacyRows)?legacyRows:[]};
        cloudCommentLegacyRowsCache.set(cacheKey,legacyCache);
      }
      safeRows=legacyCache.rows.slice(pager.offset,pager.offset+pageSize);
    }else{
      if(pageResult.error)throw pageResult.error;
      safeRows=Array.isArray(pageResult.data)?pageResult.data:[];
    }
    // Both safe RPCs preserve owner/public, NSFW and whisper-ancestry checks.
    const profileIds=[...new Set(safeRows.filter(row=>!row.is_redacted).map(row=>row.author_id).filter(Boolean))];
    if(profileIds.length){
      const {data:profiles,error:profilesError}=await client.from('public_profiles')
        .select('id,nickname,avatar_url,bio').in('id',profileIds);
      if(profilesError)console.warn('PersonaX 評論作者資料載入失敗：',profilesError);
      else (profiles||[]).forEach(profile=>{
        state.authors[profile.id]={
          ...(state.authors[profile.id]||{}),uid:profile.id,
          nickname:profile.nickname||state.authors[profile.id]?.nickname||'PersonaX 使用者',
          avatar:profile.avatar_url||state.authors[profile.id]?.avatar||'',
          bio:profile.bio||state.authors[profile.id]?.bio||''
        };
      });
    }
    const ids=safeRows.filter(row=>!row.is_redacted).map(row=>row.id);
    let likes=[];
    if(ids.length){
      const {data,error:likesError}=await client.from('character_comment_likes')
        .select('comment_id,user_id').in('comment_id',ids);
      if(likesError)throw likesError;
      likes= data||[];
    }
    const mapped=safeRows.map(row=>({
      id:row.id,authorId:row.author_id,text:row.content,parentId:row.parent_id,
      whisper:!!row.is_whisper,redacted:!!row.is_redacted,deleted:!!row.is_deleted,edited:row.updated_at!==row.created_at,
      at:Date.parse(row.created_at)||Date.now(),
      likes:likes.filter(item=>item.comment_id===row.id).map(item=>item.user_id),cloud:true
    }));
    if(currentUser()?.uid!==requestUid||route.page!=='detail'||route.id!==characterId)return;
    const existing=loadMore?(state.comments[characterId]||[]):[];
    state.comments[characterId]=window.PoyozzListPagination?.mergeUnique
      ? window.PoyozzListPagination.mergeUnique(existing,mapped,row=>row.id)
      : [...existing,...mapped.filter(row=>!existing.some(old=>old.id===row.id))];
    pager.offset+=safeRows.length;
    pager.hasMore=safeRows.length===pageSize;
    cloudCommentHydrationCache.set(cacheKey,{loadedAt:Date.now(),rows:state.comments[characterId]});
    renderComments();
  } catch(error) {
    console.error('PersonaX 雲端評論載入失敗：',error);
    const target=$('comments');
    if(target&&route.id===characterId)target.innerHTML='<div class="empty">雲端評論載入失敗，請重新整理或稍後再試。</div>';
  } finally {
    pager.loading=false;
    if(route.page==='detail'&&route.id===characterId)renderCommentLoadMoreButton();
  }
  })();
  cloudCommentHydrationInflight.set(cacheKey,request);
  try{return await request;}finally{
    if(cloudCommentHydrationInflight.get(cacheKey)===request)cloudCommentHydrationInflight.delete(cacheKey);
  }
}

document.addEventListener('click',async event=>{
  const select=event.target.closest('[data-ai-image-select]');
  const remove=event.target.closest('[data-ai-image-delete]');
  const preview=event.target.closest('[data-ai-image-preview]');
  if(!select&&!remove&&!preview)return;
  if(route.page!=='editor'||!draftCharacter?.aiGeneratedDraft||!Array.isArray(draftCharacter.aiGeneratedImages))return;
  const index=Number((select||remove||preview).dataset.aiImageSelect??(remove||preview).dataset.aiImageDelete??(preview).dataset.aiImagePreview);
  if(!Number.isInteger(index)||index<0||index>=draftCharacter.aiGeneratedImages.length)return;
  const images=draftCharacter.aiGeneratedImages;
  const item=images[index],url=String(item?.url||item?.src||'');
  if(select){
    draftImage=url;draftPrimaryIllustrationPath=String(item?.path||'');
    draftCharacter.image=draftImage;draftCharacter.primaryIllustrationPath=draftPrimaryIllustrationPath;
    images.forEach((image,i)=>image.isPrimary=i===index);
    saveEditorDraft();
    const gallery=$('aiGeneratedImagesGallery');if(gallery)gallery.innerHTML=renderAIGeneratedImagesGallery(images,draftImage);
    const previewImage=$('imagePreview'),placeholder=$('imageMissingPlaceholder');
    if(previewImage){previewImage.src=safeImage(draftImage);previewImage.classList.remove('hidden');}
    if(placeholder)placeholder.classList.add('hidden');
    toast('已設定主要角色圖片。');return;
  }
  if(remove){
    if(item?.path&&draftCharacter.id){
      const client=window.mySupabase,user=currentUser();
      if(!client||!user?.uid){toast('請登入後再刪除 AI 圖片。');return;}
      remove.disabled=true;
      try{
        const {data,error}=await client.functions.invoke('ai-character-image-delete',{body:{character_id:draftCharacter.id,image_path:item.path}});
        if(error||data?.deleted!==true)throw error||new Error(data?.error||'雲端圖片刪除未確認。');
      }catch(error){remove.disabled=false;toast('雲端圖片刪除失敗，圖片仍保留：'+String(error?.message||'請稍後再試'));return;}
    }
    if($('modal')?.open)$('modal').close();
    images.splice(index,1);
    if(url===draftImage){draftImage=images[0]?.url||'';draftPrimaryIllustrationPath=images[0]?.path||'';draftCharacter.image=draftImage;draftCharacter.primaryIllustrationPath=draftPrimaryIllustrationPath;images.forEach((image,i)=>image.isPrimary=i===0);}
    saveEditorDraft();
    const gallery=$('aiGeneratedImagesGallery');if(gallery)gallery.innerHTML=renderAIGeneratedImagesGallery(images,draftImage);
    const previewImage=$('imagePreview'),placeholder=$('imageMissingPlaceholder');
    if(draftImage&&previewImage){previewImage.src=safeImage(draftImage);previewImage.classList.remove('hidden');}
    else if(previewImage)previewImage.classList.add('hidden');
    if(placeholder)placeholder.classList.toggle('hidden',!!draftImage);
    toast('已移除這張 AI 生成圖片。');return;
  }
  showDialog('AI 角色圖片','<div class="ai-image-lightbox"><img src="'+e(safeImage(url))+'" alt="AI 生成角色圖片大圖"><div class="row between"><a class="button secondary" href="'+e(url)+'" download="poyozz-character-image-'+(index+1)+'.png" target="_blank" rel="noopener">下載圖片</a><button type="button" class="danger" data-ai-image-delete="'+index+'">🗑 刪除圖片</button></div></div>');
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-action="comments-load-more"]');
  if(!button)return;
  button.disabled=true;
  void loadCloudComments(route.id,{loadMore:true});
});
function renderCommentLoadMoreButton(){
  const uid=currentUser()?.uid||null;
  const pager=cloudCommentPageStates.get((uid||'anonymous')+':'+route.id);
  const mount=$('comments');
  mount?.querySelector('[data-action="comments-load-more"]')?.remove();
  if(mount&&pager?.hasMore&&!pager.loading){
    mount.insertAdjacentHTML('beforeend','<button type="button" class="button secondary" data-action="comments-load-more">載入更多評論</button>');
  }
}
function renderComments() {
  const requestedPage = route.page;
  const requestedId = route.id;
  const renderCommentsModule=window.PoyozzCommentRenderer?.render;
  if(typeof renderCommentsModule!=='function'){
    void loadRuntimeModule('./comment-renderer.js').then(()=>{
      if(route.page===requestedPage&&route.id===requestedId)renderComments();
    }).catch(error=>{
      console.error('POYOZZ comment renderer module is unavailable.',error);
      const target=$('comments');
      if(target)target.innerHTML='<div class="empty">評論暫時無法載入，請稍後再試。</div>';
    });
    return;
  }
  const result=renderCommentsModule({
    $,state,route,currentUser,currentCharacter,author,avatar,e,timeText,cloudCommentHydrationCache
  });
  renderCommentLoadMoreButton();
  return result;
}
async function refreshAuthorFollowState(authorId) {
  const user = currentUser();
  const client = window.mySupabase;
  if (!client || !user?.uid || !isUuid(user.uid) || !isUuid(authorId) || user.uid === authorId) return;
  try {
    const [followResult, profileResult, followerCountResult] = await Promise.all([
      client.from('author_follows').select('author_id')
        .eq('follower_id', user.uid).eq('author_id', authorId).maybeSingle(),
      publicAuthorProfileLoaded.has(authorId)
        ? Promise.resolve({data:null,error:null})
        : client.from('public_profiles').select('follower_count').eq('id', authorId).maybeSingle(),
      client.from('author_follows').select('author_id', {count:'exact', head:true})
        .eq('author_id', authorId)
    ]);
    if (followResult.error) throw followResult.error;
    if (profileResult.error) throw profileResult.error;
    if (followerCountResult.error) throw followerCountResult.error;
    const followerCount = Number.isFinite(followerCountResult.count)
      ? followerCountResult.count
      : Number(profileResult.data?.follower_count ?? state.authors[authorId]?.fans ?? 0);
    if (currentUser()?.uid !== user.uid || route.page !== 'author' || route.id !== authorId) return;

    const existingIndex = state.following.indexOf(authorId);
    if (followResult.data && existingIndex < 0) state.following.push(authorId);
    if (!followResult.data && existingIndex >= 0) state.following.splice(existingIndex, 1);
    state.authors[authorId] = {
      ...(state.authors[authorId] || {uid:authorId,nickname:'故事創作者',bio:'',avatar:''}),
      uid:authorId,
      fans:followerCount
    };
    persist();

    const count = document.getElementById('authorFollowerCount');
    if (count) count.textContent = '粉絲 ' + followerCount;
    const button = document.querySelector('[data-action="follow"][data-id="' + authorId + '"]');
    if (button) button.textContent = followResult.data ? '已追蹤' : '追蹤';
  } catch (error) {
    console.warn('作者追蹤狀態同步失敗：', error?.message || error);
  }
}

async function renderAuthor() {
  const requestedAuthorId = route.id;
  try {
    if (typeof window.PoyozzAuthorProfile?.render !== 'function') {
      await loadRuntimeModule('./author-profile.js');
    }
  } catch (error) {
    console.error('POYOZZ author-profile module is unavailable.', error);
    toast('作者頁暫時無法載入，請稍後再試。');
    return;
  }
  if (route.page !== 'author' || route.id !== requestedAuthorId) return;
  const renderAuthorModule = window.PoyozzAuthorProfile?.render;
  if (typeof renderAuthorModule !== 'function') return;
  return renderAuthorModule({
    route, state, currentUser, author, isUuid,
    getSupabaseClient:() => window.mySupabase,
    publicAuthorProfileLoaded, hydratePublicAuthorProfile,
    $, e, avatar, card, refreshAuthorFollowState,
    PoyozzListPagination:window.PoyozzListPagination,
    rerender:()=>render(),
    loadAuthorCharacterPage:loadPublicAuthorCharacterPage
  });
}async function renderFavorites({loadMore=false}={}){
  const uid=currentUser()?.uid||null;
  if(!loadMore||favoriteListPager.uid!==uid){
    favoriteListPager.observer?.disconnect();
    favoriteListPager=window.PoyozzListPagination.createState('favorites',{uid,hasMore:state.favorites.length>0});
  }
  const pager=favoriteListPager;
  if(pager.loading||(loadMore&&!pager.hasMore))return;
  const pageSize=window.PoyozzListPagination?.pageSize('favorites')||10;
  const pageIds=state.favorites.slice(pager.offset,pager.offset+pageSize);
  pager.loading=true;
  if(!loadMore)renderFavoriteList();
  try{
    const client=window.mySupabase;
    const validIds=pageIds.filter(isUuid);
    if(client&&uid&&validIds.length){
      const {data:{user},error:authError}=await client.auth.getUser();
      if(authError||!user||user.id!==uid||currentUser()?.uid!==uid)throw new Error('登入狀態已失效，請重新登入後查看喜愛角色。');
      const {data:rows,error}=await client.from('characters')
        .select('id,author_id,name,gender,age,avatar_url,avatar_video_path,is_nsfw,visibility,review_status,intro,race,style,tags,created_at,first_published_at,latest_eligible')
        .in('id',validIds).is('deleted_at',null);
      if(error)throw error;
      const mapped=(rows||[]).map(row=>({...mapPublicCharacterRow(row),visibility:row.visibility||'public',owner:row.author_id===uid}));
      const byId=new Map(mapped.map(character=>[character.id,character]));
      state.characters=window.PoyozzListPagination.mergeUnique(state.characters,mapped,character=>character.id)
        .map(character=>byId.has(character.id)?{...character,...byId.get(character.id)}:character);
    }
  }catch(error){
    console.error('載入喜愛角色分頁失敗：',error);
    if(!loadMore)toast('喜愛角色載入失敗，部分角色可能暫時無法顯示。');
  }finally{
    if(favoriteListPager===pager){
      pager.offset+=pageIds.length;
      pager.hasMore=pager.offset<state.favorites.length;
      pager.loading=false;
      if(route.page==='favorites')renderFavoriteList();
    }
  }
}

let favoriteListPager=window.PoyozzListPagination.createState('favorites',{uid:null});
function renderFavoriteList(){
  const visibleIds=state.favorites.slice(0,Math.max(10,favoriteListPager.offset));
  const list=visibleIds.map(id=>state.characters.find(character=>character.id===id)).filter(character=>character&&!character.deletedAt&&accessible(character));
  $('view').innerHTML=`<div class="stack"><h1>喜愛角色</h1>
    <div class="grid">${list.map(character=>card(character)).join('')||'<div class="empty">尚未收藏角色。</div>'}</div>
    ${favoriteListPager.hasMore?'<div id="favoriteCharactersSentinel" class="small muted" style="text-align:center;padding:16px">向下滑動載入更多喜愛角色…</div>':''}
  </div>`;
  void loadCharacterTurnCounts(list.map(character=>character.id));
  favoriteListPager.observer?.disconnect();
  const sentinel=$('favoriteCharactersSentinel');
  if(sentinel&&favoriteListPager.hasMore){
    favoriteListPager.observer=window.PoyozzListPagination?.observeEnd(sentinel,()=>{
      if(route.page==='favorites'&&!favoriteListPager.loading&&favoriteListPager.hasMore)void renderFavorites({loadMore:true});
    });
  }
}
async function renderFollowedAuthors() {
  try {
    if (typeof window.PoyozzFollowedAuthors?.render !== 'function') {
      await loadRuntimeModule('./followed-authors.js');
    }
  } catch (error) {
    console.error('POYOZZ followed-authors module is unavailable.', error);
    toast('喜愛作者暫時無法載入，請稍後再試。');
    return;
  }
  if (route.page !== 'followed-authors') return;
  const renderFollowedAuthorsModule = window.PoyozzFollowedAuthors?.render;
  if (typeof renderFollowedAuthorsModule !== 'function') return;
  return renderFollowedAuthorsModule({
    $, currentUser, getRoute:() => route, getSupabaseClient:() => window.mySupabase,
    isUuid, state, author, ICON, e, avatar, card, persist, toast,
    loadPublicAuthorLatestCharacters
  });
}

/* Characters */
let ownedCharacterPager=window.PoyozzListPagination.createState('ownedCharacters',{uid:null,cloudIds:new Set()});
let ownedCharacterListObserver=null;
let createVisibilityFilter = 'all';
const characterTurnCountCache = new Map();
const characterPeriodTurnCountCache = new Map();
const characterTurnCountRequests = new Map();
const characterTurnCountAttempted = new Set();
function creationTabs() {
  return `<div class="tabs">
    <button data-action="new-character">建立新角色</button>
    <button data-action="nav" data-page="ai">AI 創建</button>
    <button data-action="import">匯入 JSON</button>
  </div>`;
}
function owned(c) { return currentUser() && c?.authorId === currentUser().uid; }
function renderCreate() {
  const ownedCharacters = state.characters.filter(c => owned(c) && !c.deletedAt);
  const ownedPageLimit=ownedCharacterPager?.uid===currentUser()?.uid?Math.max(10,ownedCharacterPager.offset||0):10;
  const visibleCharacters = ownedCharacters.filter(c =>
    createVisibilityFilter === 'all' ||
    (createVisibilityFilter === 'public' ? c.visibility === 'public' : c.visibility !== 'public')
  ).slice(0,ownedPageLimit);
  $('view').innerHTML = `<div class="stack"><h1>創建角色</h1>${creationTabs()}
    <div class="row between wrap" style="align-items:center;gap:12px">
      <h2 style="margin:0">你的角色</h2>
      <div class="tabs" role="tablist" aria-label="角色權限篩選">
        <button class="tab ${createVisibilityFilter === 'all' ? 'active' : ''}" role="tab" aria-selected="${createVisibilityFilter === 'all'}" data-action="create-visibility" data-value="all">全部</button>
        <button class="tab ${createVisibilityFilter === 'public' ? 'active' : ''}" role="tab" aria-selected="${createVisibilityFilter === 'public'}" data-action="create-visibility" data-value="public">公開</button>
        <button class="tab ${createVisibilityFilter === 'private' ? 'active' : ''}" role="tab" aria-selected="${createVisibilityFilter === 'private'}" data-action="create-visibility" data-value="private">私密</button>
      </div>
    </div>
    <div class="grid">
      ${visibleCharacters.map(c => card(c,true)).join('') ||
      (createVisibilityFilter === 'public' ? '<div class="empty">目前沒有公開角色。</div>' : createVisibilityFilter === 'private' ? '<div class="empty">目前沒有私密角色。</div>' : '<div class="empty">尚未建立角色。</div>')}
    </div>
    ${ownedCharacterPager?.uid===currentUser()?.uid&&ownedCharacterPager.hasMore?'<div id="ownedCharactersSentinel" class="small muted" style="text-align:center;padding:16px">向下滑動載入更多角色…</div>':''}
    </div>`;
  void loadCharacterTurnCounts(visibleCharacters.map(c => c.id));
  ownedCharacterListObserver?.disconnect();
  const sentinel=$('ownedCharactersSentinel');
  if(sentinel&&ownedCharacterPager?.hasMore){
    ownedCharacterListObserver=window.PoyozzListPagination?.observeEnd(sentinel,()=>{
      if(ownedCharacterPager?.loading||!ownedCharacterPager?.hasMore)return;
      void loadSupabaseCharacters({id:currentUser()?.uid},{loadMore:true});
    });
  }
}
function editorDraftKey() {
  const uid = currentUser()?.uid;
  if (!uid) return null;
  return 'personax:character-editor-draft:' + uid + ':' + (route.id || 'new');
}
function readEditorDraft() {
  const key = editorDraftKey();
  if (!key) return null;
  for (const storage of [localStorage, sessionStorage]) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const value = JSON.parse(raw);
      if (value && typeof value === 'object' && value.savedAt && Date.now() - value.savedAt < 7 * 24 * 60 * 60 * 1000) return value;
    } catch (_) {}
  }
  return null;
}
function renderPhoneSettingsFields(character, savedDraft) {
  const draftPrompts = savedDraft?.phoneSettings?.noticePrompts;
  const legacyDraftPrompts = String(savedDraft?.phoneNotices || '').split(/\r?\n/).map(value=>value.trim()).filter(Boolean);
  const source = Array.isArray(draftPrompts) ? draftPrompts
    : legacyDraftPrompts.length ? legacyDraftPrompts
    : (Array.isArray(character.phoneSettings?.noticePrompts) ? character.phoneSettings.noticePrompts
      : Array.isArray(character.phoneSettings?.notices) ? character.phoneSettings.notices : []);
  const rows = window.PoyozzCityMap.normalizePhoneNoticeRows(source);
  const visibleRows = rows.length ? rows : [{display:'',instruction:''}];
  return '<div id="phoneSettingsEditor" class="stack" style="gap:10px">' +
    '<p class="small muted">每行設定 1 則手機通知：填寫「名稱」及「AI 內容生成指示」。可使用 {CHAR} 代表角色、{USER} 代表玩家；按「＋」新增、按「－」刪除，最多 8 則，至少保留 1 則。</p>' +
    '<div id="phoneSettingsRows" class="stack" style="gap:10px">' +
    visibleRows.map((row,index) =>
      '<div class="phone-setting-row stack" data-phone-setting-row style="gap:6px;padding:10px;border:1px solid var(--border);border-radius:12px">' +
        '<input type="hidden" name="phoneFieldId'+index+'" value="'+e(row.id)+'">' +
        '<label class="field"><span>名稱</span>' +
          '<input name="phoneDisplay'+index+'" value="'+e(row.display)+'" placeholder="例如：💭 {CHAR}目前的想法">' +
        '</label>' +
        '<label class="field"><span>AI 內容生成指示</span>' +
          '<textarea name="phoneInstruction'+index+'" rows="2" placeholder="輸入 AI 生成此通知內容的指示">'+e(row.instruction)+'</textarea>' +
        '</label>' +
        '<div class="row" style="justify-content:flex-end"><button type="button" class="secondary small" data-phone-setting-action="remove" '+(visibleRows.length<=1?'disabled':'')+'>－ 刪除</button></div>' +
      '</div>'
    ).join('') +
    '</div>' +
    '<div class="row" style="justify-content:flex-start"><button type="button" class="secondary small" data-phone-setting-action="add" '+(visibleRows.length>=8?'disabled':'')+'>＋ 新增通知</button><span class="small muted">'+visibleRows.length+'/8</span></div>' +
  '</div>';
}
function saveEditorDraft() {
  const form = $('view')?.querySelector('form[data-form="character"]');
  const key = editorDraftKey();
  if (!form || !key || form.dataset.submitting === 'true') return;
  const values = new FormData(form);
  const draft = {
    name:String(values.get('name') || ''),
    gender:String(values.get('gender') || 'ambiguous'),
    age:String(values.get('age') || ''),
    race:String(values.get('race') || ''),
    worldviewTags:window.PoyozzCityMap.readWorldviewTags(values),
    intro:String(values.get('intro') || ''),
    opening:String(values.get('opening') || ''),
    privateInfo:String(values.get('privateInfo') || ''),
    style:String(values.get('style') || ''),
    personalityProfile:normalizePersonalityProfile({
      primaryIllustrationName:values.get('primaryIllustrationName'),
      coreTraits:values.get('personalityDescription'), values:'', speechStyle:'', behaviorRules:'',
      likes:values.get('personalityLikes'), dislikes:values.get('personalityDislikes'),
      boundaries:'', relationshipPacing:''
    }),
    encounterScheduleDescription:String(values.get('encounterScheduleDescription') || ''),
    phoneSettings:{noticePrompts:window.PoyozzCityMap.readPhoneNoticeRows(form)},
    visibility:String(values.get('visibility') || 'private'),
    rightsConfirmed:values.get('rightsConfirmed') === 'on',
    isNSFW:values.get('isNSFW') === 'on',
    tags:[...draftTags],
    image:draftImage,
    aiGeneratedImages:draftCharacter?.aiGeneratedDraft&&Array.isArray(draftCharacter.aiGeneratedImages)?draftCharacter.aiGeneratedImages.slice(0,4):[],
    avatarVideoPath:draftVideoPath,
    illustrations:draftIllustrations.slice(0,5).map((item,index)=>({...((typeof item==='object'&&item)?item:{src:item}),name:String(form.querySelector('[data-illustration-name="'+index+'"]')?.value||'').slice(0,40)})),
    primaryIllustrationPath:draftPrimaryIllustrationPath,
    baseFingerprint:route.id ? window.PoyozzCityMap.editorCharacterFingerprint(draftCharacter) : '',
    savedAt:Date.now()
  };
  const serialized = JSON.stringify(draft);
  try {
    localStorage.setItem(key, serialized);
    try { sessionStorage.setItem(key, serialized); } catch (_) {}
  } catch (_) {
    // If the image exceeds storage quota, preserve all text fields and tags.
    try {
      delete draft.image;
      delete draft.illustrations;
      const textOnly = JSON.stringify(draft);
      localStorage.setItem(key, textOnly);
      try { sessionStorage.setItem(key, textOnly); } catch (_) {}
    } catch (_) {}
  }
}
function clearEditorDraft() {
  const key = editorDraftKey();
  if (!key) return;
  try { localStorage.removeItem(key); } catch (_) {}
  try { sessionStorage.removeItem(key); } catch (_) {}
}
const editorCloudRefreshController=window.PoyozzCharacterEditorCloud.createEditorCloudRefreshController({
  refresh:characterId=>window.PoyozzCharacterEditorCloud.refreshOwnedCharacterForEditor({
    characterId,client:window.mySupabase,currentUser,getVerifiedAuthUser,state,
    normalizePersonalityProfile,normalizeCharacterTagsForRead,persist
  }),
  isCurrent:characterId=>route.page==='editor'&&route.id===characterId,
  onReady:refreshed=>{draftCharacter=clone(refreshed);render();},
  onError:error=>{console.error('角色編輯器雲端資料刷新失敗：',error);render();}
});
function startEditor(c = null) {
  draftCharacter = c ? clone(c) : null;
  draftTags = normalizeCharacterTagsForRead(c?.tags || []);
  draftImage = c?.image || '';
  draftIllustrations = [];
  if(c?.aiGeneratedDraft&&Array.isArray(c.aiGeneratedImages))draftCharacter.aiGeneratedImages=clone(c.aiGeneratedImages);
  draftPrimaryIllustrationPath = '';
  editorIllustrationHydration = {characterId:c?.id||null,status:c?.aiGeneratedDraft?'loaded':'idle',promise:null,error:null};
  draftVideoFile = null;
  draftVideoPath = c?.avatarVideoPath || '';
  draftPrimaryIllustrationPath = c?.primaryIllustrationPath || '';
  if(draftVideoPreviewUrl){URL.revokeObjectURL(draftVideoPreviewUrl);draftVideoPreviewUrl='';}
  // AI-generated characters are local, unsaved drafts. Their UUID is reserved by
  // the creation endpoint but no `characters` row exists until the author saves.
  if(c?.id&&!c?.aiGeneratedDraft)editorCloudRefreshController.start(c.id);
  visit('editor',c?.id);
}
async function hydrateCharacterIllustrationsIntoEditor(characterId) {
  const client=window.mySupabase;
  const uid=currentUser()?.uid;
  if(!client||!uid||!characterId||!owned(state.characters.find(item=>item.id===characterId)))throw new Error('無法確認角色立繪載入權限，請重新登入後再試。');
  const assets=await loadCharacterIllustrationAssets([characterId]);
    if(route.page!=='editor'||route.id!==characterId)return;
    const current=assets.get(characterId)||{primary:null,gallery:[]};
    if(current.primary&&!/^data:image\//i.test(String(draftImage||''))){
      draftPrimaryIllustrationPath=current.primary.path;
      draftImage=current.primary.src;
      const preview=$('imagePreview');
      if(preview){preview.src=current.primary.src;preview.dataset.characterIllustrationPath=current.primary.path;preview.classList.remove('hidden');}
    }
    if(!draftIllustrations.length&&current.gallery.length){
      draftIllustrations=current.gallery.slice(0,5);
    }else if(draftIllustrations.length&&current.gallery.length){
      const refreshed=new Map(current.gallery.map(item=>[item.id,item]));
      draftIllustrations=draftIllustrations.map(item=>item&&typeof item==='object'&&item.id&&refreshed.has(item.id)
        ?{...item,...refreshed.get(item.id)}:item);
    }
    const gallery=$('characterIllustrationGallery');
    if(gallery)gallery.innerHTML=renderCharacterIllustrationGallery(draftIllustrations);
  saveEditorDraft();
}
function renderCharacterIllustrationGallery(items = []) {
  if (!Array.isArray(items) || !items.length) return '<p class="small muted">尚未加入其他立繪。</p>';
  return '<div class="character-illustration-grid">' + items.slice(0,5).map((item,index) => {
    const src = typeof item === 'string' ? item : item?.src || '';
    return '<div class="character-illustration-option">' +
      '<img src="' + e(safeImage(src)) + '"' + (item&&item.path?' data-character-illustration-path="'+e(item.path)+'"':'') + ' alt="附加立繪 ' + (index+1) + '">' +
      '<label class="field"><span>立繪名稱</span><input data-illustration-name="' + index + '" maxlength="40" placeholder="例如：開心、緊張" value="' + e(typeof item==='object'?(item.name||''):'') + '"></label>' +
      '<button type="button" class="small" data-action="remove-character-illustration" data-index="' + index + '" aria-label="移除第 ' + (index+1) + ' 張立繪">移除</button>' +
    '</div>';
  }).join('') + '</div>';
}

function renderAIGeneratedImagesGallery(items=[],primaryUrl=''){
  if(!Array.isArray(items)||!items.length)return '<div class="ai-generated-image-empty">尚未生成圖片</div>';
  return items.slice(0,4).map((item,index)=>{
    const src=safeImage(item?.url||item?.src||'');
    const selected=(item?.url||item?.src||'')===primaryUrl;
    return '<div class="ai-generated-image-tile '+(selected?'is-primary':'')+'">'+
      '<button type="button" class="ai-generated-image-preview" data-ai-image-preview="'+index+'" aria-label="展開圖片 '+(index+1)+'"><img src="'+e(src)+'" alt="AI 生成角色圖 '+(index+1)+'"></button>'+
      '<button type="button" class="ai-generated-image-delete" data-ai-image-delete="'+index+'" aria-label="刪除圖片 '+(index+1)+'">×</button>'+
      '<button type="button" class="ai-generated-image-select" data-ai-image-select="'+index+'" '+(selected?'disabled':'')+'>'+(selected?'主要角色圖':'設為主要圖')+'</button>'+
    '</div>';
  }).join('');
}
function renderEditor() {
  const routeCharacter=state.characters.find(c=>c.id===route.id)||draftCharacter;
  const isAiGeneratedDraft=routeCharacter?.aiGeneratedDraft===true;
  if(route.id&&!isAiGeneratedDraft){
    const cloudState=editorCloudRefreshController.getState();
    const cloudMarkup=cloudState.characterId===route.id
      ?window.PoyozzCharacterEditorCloud.renderEditorCloudStatus(cloudState,e):'';
    if(cloudMarkup){$('view').innerHTML=cloudMarkup;return;}
  }
  let savedDraft = readEditorDraft();
  const original = state.characters.find(c => c.id === route.id) || draftCharacter || {};
  if(route.id && original.id===route.id)draftCharacter=clone(original);
  if(route.id&&savedDraft){
    const reconciled=window.PoyozzCityMap.reconcileEditorDraft(original,savedDraft);
    if(reconciled.stale){clearEditorDraft();savedDraft=null;}else savedDraft=reconciled.draft;
  }
  const c = savedDraft ? {...original, ...savedDraft} : original;
  const phoneSettingsEditor = renderPhoneSettingsFields(c, savedDraft);
  if (savedDraft) {
    if(c.aiGeneratedDraft&&Array.isArray(savedDraft.aiGeneratedImages))draftCharacter.aiGeneratedImages=savedDraft.aiGeneratedImages.slice(0,4);
    draftTags = Array.isArray(savedDraft.tags) ? normalizeCharacterTagsForRead(savedDraft.tags) : draftTags;
    draftImage = savedDraft.image || draftImage || '';
    draftIllustrations = Array.isArray(savedDraft.illustrations) ? savedDraft.illustrations.slice(0,5) : draftIllustrations;
    draftPrimaryIllustrationPath = savedDraft.primaryIllustrationPath || draftPrimaryIllustrationPath || '';
    draftVideoPath = savedDraft.avatarVideoPath || draftVideoPath || '';
  }
  if (!draftCharacter && route.id) {
    draftCharacter = clone(original);
    if (!savedDraft) {
      draftTags = normalizeCharacterTagsForRead(original.tags || []);
      draftImage = original.image || '';
      draftVideoPath = original.avatarVideoPath || '';
    }
  }
  if (route.id && !owned(c)) {
    $('view').innerHTML = '<div class="empty">無法修改此角色。</div>';
    return;
  }
  if(savedDraft&&typeof savedDraft.isNSFW==='boolean')c.isNSFW=savedDraft.isNSFW;
  $('view').innerHTML = `
    <div class="stack">${creationTabs()}
      <form class="panel form-width" data-form="character">
        <h2>${route.id ? '修改角色' : '建立新角色'}</h2>
        <label class="field"><span>角色名字 *</span>
          <input name="name" required maxlength="25" value="${e(c.name || '')}">
          <small>最多 25 字，可用中文、英文、數字、空格及 -：()_，支援對應全型符號。建議使用清楚好辨識的角色名稱，避免填入聯絡方式或宣傳資訊。</small>
        </label>
        <div class="two-col">
          <label class="field"><span>性別 *</span><select name="gender">
            ${[['male','男'],['female','女'],['ambiguous','模糊']].map(([v,t]) =>
              `<option value="${v}" ${c.gender === v ? 'selected' : ''}>${t}</option>`).join('')}
          </select></label>
          <label class="field"><span>年齡</span><input name="age" type="text" maxlength="25" value="${e(c.age || '')}"></label>
        </div>
        <label class="field"><span>種族</span><input name="race" maxlength="50" value="${e(c.race || '')}"></label>
        ${window.PoyozzCityMap.renderWorldviewField(c)}
        <label class="field"><span>公開介紹 *</span><textarea name="intro" required data-max-count="2000" placeholder="可使用基本 HTML 排版，例如 <p>段落</p>、<strong>粗體</strong>、<a href=&quot;https://...&quot;>連結</a>、<img src=&quot;https://...&quot; alt=&quot;圖片說明&quot;>">${e(c.intro || '')}</textarea>
          <small>支援安全清理後的基本 HTML 與 HTTPS 外部圖片；不支援 JavaScript、iframe、內嵌樣式或外部影音。</small>
          <small class="char-counter" data-count-for="intro">0/2000</small></label>
        <label class="field"><span>開場白 * <details class="inline-help"><summary aria-label="開場白填寫說明" title="開場白填寫說明">?</summary><span>用 *動作* 表示場景描述；用 {USER} 帶入玩家名稱、{CHAR} 帶入角色名稱。</span></details></span><textarea name="opening" required data-max-count="1000">${e(c.opening || '')}</textarea>
          <small class="char-counter" data-count-for="opening">0/1000</small></label>
        <section class="memory-item stack" style="gap:12px"><strong>7. 角色人格設定</strong>
          <small>詳細描述角色的核心性格、價值觀與行動動機、說話方式、行為準則與反應習慣等內容；填寫越詳細，角色人格就越完整。</small>
          <label class="field"><span>角色人格設定</span><textarea name="personalityDescription" data-max-count="15000" placeholder="例如：描述角色的核心性格、重視的價值、做決定的動機、說話語氣、行為準則，以及面對不同情境時的反應習慣。">${e([c.personalityProfile?.coreTraits,c.personalityProfile?.values,c.personalityProfile?.speechStyle,c.personalityProfile?.behaviorRules,c.personalityProfile?.boundaries,c.personalityProfile?.relationshipPacing].filter(Boolean).join('\n'))}</textarea><small class="char-counter" data-count-for="personalityDescription">0/15000</small></label>
        </section>
        <section class="memory-item stack" style="gap:12px"><strong>8. 角色人格愛好</strong><small>描述角色喜歡與不喜歡的事物、活動及相處方式。</small><div class="two-col"><label class="field"><span>喜歡</span><textarea name="personalityLikes" data-max-count="500" placeholder="喜歡的事物、活動或相處方式">${e(c.personalityProfile?.likes || '')}</textarea><small class="char-counter" data-count-for="personalityLikes">0/500</small></label><label class="field"><span>不喜歡／雷點</span><textarea name="personalityDislikes" data-max-count="500" placeholder="討厭的事物或容易觸發的反應">${e(c.personalityProfile?.dislikes || '')}</textarea><small class="char-counter" data-count-for="personalityDislikes">0/500</small></label></div></section>
        <section class="memory-item stack" style="gap:10px">
          <strong>9. 角色日程</strong>
          <small>簡單描述角色平日、假日的生活作息、常去的地點，以及通常會進行的活動。可以自由描述，不需要填寫固定格式或精確時段。</small>
          <label class="field"><span>生活作息與日常活動</span><textarea name="encounterScheduleDescription" data-max-count="500" placeholder="例如：平日早上通常在公司上班，中午會到附近餐廳用餐。晚上偶爾去咖啡廳看書。週末比較自由，有時會到公園散步，或和朋友去酒吧。">${e(savedDraft?.encounterScheduleDescription ?? c.encounterScheduleDescription ?? '')}</textarea><small class="char-counter" data-count-for="encounterScheduleDescription">0/500</small></label>
        </section>
        <section class="memory-item stack" style="gap:12px">
          <strong>10. 角色私密設定</strong>
          <small>描寫角色私下的隱藏劇情、秘密、未公開背景或只有作者需要掌握的設定；此內容僅作者可查看，不會公開給一般玩家。</small>
          <label class="field"><span>私密設定</span><textarea name="privateInfo" data-max-count="10000" placeholder="描寫角色私下的隱藏劇情與秘密…">${e(c.privateInfo || '')}</textarea>
            <small class="char-counter" data-count-for="privateInfo">0/10000；僅作者可查看。</small>
          </label>
        </section>
        <section class="memory-item stack" style="gap:12px">
          <strong>11. 角色手機設定－手機通知揭露指示（每行 1 則，最多 8 則）</strong>
          <small>每行設定 1 則手機通知：填寫「名稱」及「AI 內容生成指示」。可使用 {CHAR} 代表角色、{USER} 代表玩家；按「＋」新增、按「－」刪除，最多 8 則，至少保留 1 則。</small>
          ${phoneSettingsEditor}
        </section>
        <section class="memory-item stack" style="gap:12px">
          <strong>上傳主要角色圖</strong>
          <label class="field"><span>角色主圖 *</span>
            <input id="characterImage" type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime"><input name="primaryIllustrationName" maxlength="40" placeholder="名稱，例如：主要角色" value="${e(c.personalityProfile?.primaryIllustrationName||'主要角色')}">
            <small>角色圖片原始檔上限 5 MB，壓縮目標 700 KB、硬上限 1 MB，長邊 1440px；也可上傳 10 秒內、15 MB 以下的 MP4、WebM 或 MOV 影片。若上傳影片，會自動使用影片封面作為主要角色圖。請確認你擁有素材使用權。</small>
          </label>
          <div id="imageMissingPlaceholder" class="${draftImage||draftPrimaryIllustrationPath||draftVideoPath ? "hidden" : ""}" role="img" aria-label="尚未上傳圖片" style="width:160px;height:220px;display:flex;align-items:center;justify-content:center;border-radius:13px;background:rgba(120,110,140,.10);color:var(--muted);filter:grayscale(1);opacity:.62;text-align:center;font-size:13px;margin-bottom:10px">尚未上傳圖片</div>
          <img id="imagePreview" ${draftImage ? `src="${e(safeImage(draftImage))}"` : ''}
               class="${draftImage && !draftVideoPath ? '' : 'hidden'}"
               alt="主要角色圖預覽" style="width:160px;max-height:240px;object-fit:contain;object-position:center;border-radius:13px;margin-bottom:10px;background:rgba(120,110,140,.08)">
          <video id="characterVideoPreview" class="${draftVideoPath ? '' : 'hidden'}" controls muted playsinline style="width:180px;max-height:240px;object-fit:contain;border-radius:13px;margin-bottom:18px;background:#000"></video>
          ${c.aiGeneratedDraft?`<div class="ai-generated-image-manager"><strong>AI 生成圖片（最多 4 張）</strong><p class="small muted">點圖片可展開檢視；選一張作為主要角色圖，其他圖片請按右上角紅色 × 移除。儲存時只能保留 1 張。</p><div id="aiGeneratedImagesGallery" class="ai-generated-images-grid">${renderAIGeneratedImagesGallery(c.aiGeneratedImages||[],draftImage)}</div></div>`:''}
        </section>
        <section class="memory-item stack" style="gap:12px">
          <strong>相遇模式立繪（最多 5 張）</strong>
          <label class="field"><span>場景立繪（最多 5 張）</span>
            <input id="characterIllustrations" type="file" accept="image/png,image/jpeg,image/webp" multiple>
            <small>每張立繪可填寫名稱，例如「開心」「緊張」。AI 會依照對話情境判斷是否使用合適的表情圖。建議使用白底或透明背景 PNG；最多 5 張，每張原始檔上限 5 MB，壓縮目標 700 KB、硬上限 1 MB。</small>
          </label>
          <div id="characterIllustrationGallery" class="character-illustration-gallery">${renderCharacterIllustrationGallery(draftIllustrations, draftImage)}</div>
        </section>
        <fieldset class="field character-visibility-field"><legend>角色權限</legend>
          <div class="character-visibility-choice" role="radiogroup" aria-label="選擇角色公開或私密狀態">
            <label class="character-visibility-option ${c.visibility !== 'public' ? 'is-selected' : ''}"><input type="radio" name="visibility" value="private" ${c.visibility !== 'public' ? 'checked' : ''}><span><strong>私密</strong><small>僅自己可見</small></span></label>
            <label class="character-visibility-option ${c.visibility === 'public' ? 'is-selected' : ''}"><input type="radio" name="visibility" value="public" ${c.visibility === 'public' ? 'checked' : ''}><span><strong>公開</strong><small>符合條件後可供其他玩家瀏覽</small></span></label>
          </div>
        </fieldset>
        <div class="field"><span>標籤，最多5個</span>
          <button type="button" data-action="tags" data-mode="character">添加標籤</button>
          <div id="formTags" class="row wrap" style="margin-top:10px">${draftTags.map(draftTagButton).join('')}</div>
        </div>
        <label class="check"><input name="rightsConfirmed" type="checkbox" required ${c.rightsConfirmed === true ? 'checked' : ''}>
          <span>我確認角色沒有侵犯智慧財產權、形象或其他任何權利。 <span aria-hidden="true" style="color:#ef4444;font-weight:800">*</span></span></label>
        <label class="check" style="margin-top:12px"><input name="isNSFW" type="checkbox" ${c.isNSFW === true ? 'checked' : ''}>
          <span>此角色含成人／敏感內容（NSFW，僅限 18 歲以上使用者）</span></label>
        <small class="muted" style="display:block;margin:6px 0 8px 27px;line-height:1.7">若角色內容包含成人或露骨性描寫，請務必標示 NSFW。系統會檢查公開介紹、開場白、私密資訊及對話風格；偵測到限制詞但尚未勾選時，會提醒你確認分類。</small>
        <button type="button" class="small" data-action="nsfw-term-manager" hidden style="margin:0 0 12px 27px">管理 NSFW 限制詞（管理員）</button>
        <div class="row" style="margin-top:22px">
          <button type="button" data-action="back">取消</button>
          <button class="primary">${route.id ? '儲存修改' : '創建角色'}</button>
        </div>
      </form>
    </div>`;
  if (route.id && !c.aiGeneratedDraft) {
    const scheduleField=$('view')?.querySelector('textarea[name="encounterScheduleDescription"]');
    if (scheduleField && savedDraft && Object.prototype.hasOwnProperty.call(savedDraft,'encounterScheduleDescription')) scheduleField.dataset.scheduleHydrated='true';
    else if (scheduleField) void loadEncounterScheduleDescriptionIntoEditor(route.id).catch(error=>{console.warn('角色日程載入失敗：',error);toast(error.message);});
  }
  if (route.id && !c.aiGeneratedDraft && (editorIllustrationHydration.characterId!==route.id || editorIllustrationHydration.status==='idle')) {
    const characterId=route.id;
    editorIllustrationHydration={characterId,status:'loading',promise:null,error:null};
    const promise=hydrateCharacterIllustrationsIntoEditor(characterId);
    editorIllustrationHydration.promise=promise;
    promise.then(()=>{
      if(editorIllustrationHydration.characterId===characterId)editorIllustrationHydration.status='loaded';
    }).catch(error=>{
      if(editorIllustrationHydration.characterId===characterId){editorIllustrationHydration.status='error';editorIllustrationHydration.error=error;}
      console.warn('角色立繪載入失敗：',error);
      toast('角色立繪載入失敗：'+error.message);
    });
  }
  if(draftVideoPath){const preview=$('characterVideoPreview');void getCharacterVideoSignedUrl(draftVideoPath).then(url=>{if(url&&preview?.isConnected){preview.src=url;preview.classList.remove('hidden');}}).catch(error=>console.warn('角色影片預覽網址載入失敗',error?.message));}
  void isNsfwTermsAdmin().then(isAdmin=>{const button=$('view')?.querySelector('[data-action="nsfw-term-manager"]');if(button&&isAdmin)button.hidden=false;});
  if(c.aiGeneratedDraft)void (async()=>{
    const matches=findNsfwTerms(c,await loadNsfwTerms());
    if(matches.length&&!c.isNSFW)showDialog('AI 草稿需要確認 NSFW 分級','<p>這份 AI 私密草稿包含可能屬於成人／敏感內容的限制詞：</p><p><strong>'+e(matches.slice(0,8).join('、'))+'</strong></p><p>請審閱內容；若確實屬於成人／敏感內容，請勾選 NSFW 分級後再儲存。</p><div class="row" style="justify-content:flex-end"><button type="button" data-action="nsfw-focus">前往勾選 NSFW</button><button type="button" data-action="dialog-close">稍後確認</button></div>');
  })();
}
function renderAI() {
  $('view').innerHTML = `<div class="stack">${creationTabs()}
    <form class="panel form-width" data-form="ai">
      <h2>AI 創建</h2>
      <label class="field"><span>角色名稱 *</span><input name="name" required>
        <small>${NAME_HELP}</small></label>
      <label class="field"><span>故事大綱 *</span>
        <textarea name="outline" required maxlength="3000" placeholder="描寫背景、人物與故事走向…"></textarea>
        <small class="char-counter" data-count-for="outline">0/3000</small>
      </label>
      <button type="button" data-action="tags" data-mode="character">添加標籤</button>
      <div id="formTags" class="row wrap" style="margin-top:10px">${draftTags.map(draftTagButton).join('')}</div>
      <label class="check" style="margin-top:18px">
        <input id="aiImages" type="checkbox">同時生成圖片
      </label>
      <label class="field hidden" id="aiImageCountArea" style="margin-top:15px"><span>圖片數量</span>
        <select id="aiImageCount"><option>1</option><option>2</option><option>3</option><option>4</option></select>
      </label>
      <p id="aiCost" class="muted small" style="margin-top:20px"></p>
      <div class="row">
        <button type="button" data-action="back">取消</button>
        <button class="primary" id="aiSubmit">確認生成</button>
      </div>
    </form></div>`;
  updateAICost();
}
function updateAICost() {
  if (!$('aiImages')) return;
  const enabled = $('aiImages').checked;
  $('aiImageCountArea').classList.toggle('hidden',!enabled);
  const cost = 30 + (enabled ? Number($('aiImageCount').value)*4 : 0);
  $('aiCost').textContent = `預計${cost}鑽石：角色30鑽石，每張圖片4鑽石。`;
  $('aiSubmit').disabled = Number(currentUser()?.diamonds || 0) < cost;
}
async function compressProfileImage(file) {
  const compressed=await compressUploadImage(file,{maxEdge:256,targetBytes:120*1024,maxInputBytes:2*1024*1024,inputTooLargeError:'玩家頭像原始檔不可超過 2 MB。',preserveAlpha:true});
  return compressed.dataUrl;
}

// IMG-01: compress user-selected upload images before they enter app state.
async function compressUploadImage(file, options = {}) {
  const allowedTypes=['image/png','image/jpeg','image/webp'];
  if (!file || !allowedTypes.includes(file.type)) throw Error('請選擇 PNG、JPG 或 WebP 圖片。');
  const maxInputBytes=Number(options.maxInputBytes)||15*1024*1024;
  if (file.size > maxInputBytes) throw Error(options.inputTooLargeError||('圖片原始檔不可超過 '+Math.round(maxInputBytes/1024/1024)+' MB。'));
  const preserveAlpha=!!options.preserveAlpha;
  const result=await window.PoyozzImageCompression.compress(file,{
    maxEdge:Number(options.maxEdge)||1440,
    targetBytes:Number(options.targetBytes)||500*1024,
    minScale:.35,
    scaleFactor:.85,
    maxOutputBytes:1*1024*1024,
    formats:preserveAlpha
      ?[{type:'image/webp',qualities:[0.86,0.78,0.70,0.62,0.54]},{type:'image/png',qualities:[1]}]
      :[{type:'image/webp',qualities:[0.84,0.76,0.68,0.60,0.52]},{type:'image/jpeg',qualities:[0.82,0.72,0.62,0.52],background:'#ffffff'}],
    tooLargeError:'圖片壓縮後仍過大，請改選較小的圖片。',
    decodeError:'無法讀取這張圖片，請換一張再試。',
    invalidDimensionsError:'圖片尺寸無效，請換一張再試。',
    contextError:'目前瀏覽器無法壓縮圖片。'
  });
  const dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('壓縮圖片讀取失敗，請再試一次。'));
    reader.readAsDataURL(result.blob);
  });
  return {...result,dataUrl};
}

/* Chat sessions: character identity stays separate from conversation identity. */
function newSession(character,options = {}) {
  // A server-created Story supplies its UUID. Use that exact ID as both the
  // object ID and state.sessions key; generating a second key makes the first
  // conversation render as missing until the next cloud hydration finishes.
  const sessionId = options.id || id();
  const session = {
    id:sessionId,characterId:character.id,name:'',
    archived:false,hidden:false,pinned:false,
    startedAt:Date.now(),persona:'',suggestions:false,background:'avatar',
    messages:[{id:id(),role:'assistant',text:character.opening,at:Date.now()}],
    memories:[],album:[],...options
  };
  state.sessions[sessionId] = session;
  return session;
}
function hasUserMessage(session) {
  if(session?.cloudHasUserMessage===true)return true;
  if(session?.cloudHasUserMessage===false)return false;
  return (session?.messages||[]).some(message=>
    message.role==='user'&&String(message.text||'').trim()
  );
}
// Older Encounter sessions created before the trusted chat_mode column may still
// carry their original server-written session_data.encounter object while the
// new column defaults to story. Treat that durable marker as Encounter too.
function isEncounterChatSession(session) {
  const data=session?.sessionData||session?.session_data||{};
  const encounterMetadata=session?.encounterMetadata||session?.encounter||data.encounter;
  const encounterPlace=session?.encounterPlace||data.encounterPlace;
  return session?.encounterMode===true || session?.chatMode==='encounter' || session?.chat_mode==='encounter' ||
    data.encounterMode===true || data.chatMode==='encounter' || data.chat_mode==='encounter' ||
    (typeof encounterPlace==='string' && encounterPlace.trim()!=='') ||
    (!!encounterMetadata && typeof encounterMetadata==='object' && !Array.isArray(encounterMetadata));
}
function sessionTitle(session) {
  return String(session?.name || sessionCharacter(session)?.name || session?.characterName || '角色').trim();
}
function uniqueSessionName(base,excludeId = '') {
  const used = new Set(Object.values(state.sessions)
    .filter(item => item.id !== excludeId)
    .map(sessionTitle));
  const clean = [...String(base || '回憶').trim()].slice(0,25).join('') || '回憶';
  if (!used.has(clean)) return clean;
  for (let n = 1; n < 10000; n++) {
    const suffix = '-'+n;
    const candidate = [...clean].slice(0,25-[...suffix].length).join('')+suffix;
    if (!used.has(candidate)) return candidate;
  }
  return [...clean].slice(0,20).join('')+'-'+Date.now().toString().slice(-4);
}
function newArchiveName(character,session) {
  const d = new Date(session.archivedAt || Date.now());
  const date = [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const characterName = character?.name || '角色';
  const used = new Set(Object.values(state.sessions)
    .filter(item => item.id !== session.id)
    .map(sessionTitle));
  for (let n = 0; n < 10000; n++) {
    const suffix = n ? '-'+n : '';
    const room = Math.max(1,25-[...date].length-1-[...suffix].length);
    const prefix = [...characterName].slice(0,room).join('');
    const candidate = prefix+'_'+date+suffix;
    if (!used.has(candidate)) return candidate;
  }
  return uniqueSessionName(characterName+'_'+date,session.id);
}
// Create a dedicated Encounter session through the trusted Edge Function.
// Do not use the generic chat_sessions INSERT path: it intentionally creates Story Mode.
async function createEncounterSession(character) {
  const encounterPlace = arguments.length > 1 ? arguments[1] : null;
  if (!character?.id || !isUuid(character.id)) {
    throw new Error('找不到有效的角色資料，無法開始相遇模式。');
  }
  if (!window.mySupabase?.auth || !window.mySupabase?.functions) {
    throw new Error('相遇模式服務尚未準備好，請稍後再試。');
  }
  const { data: authData, error: authError } = await window.mySupabase.auth.getUser();
  if (authError || !authData?.user?.id) {
    throw new Error('請先登入，再開始相遇模式。');
  }

  const sessionId = id();
  if (typeof encounterPlace !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(encounterPlace)) {
    throw new Error('請從城市地圖的有效地標進入相遇，才能確認角色目前是否在場。');
  }
  const { data, error } = await window.mySupabase.functions.invoke('encounter-session', {
    body: { characterId: character.id, sessionId, locationKey: encounterPlace }
  });
  if (error || !data?.session?.id ||
      data.session.user_id !== authData.user.id ||
      data.session.character_id !== character.id ||
      data.session.chat_mode !== 'encounter') {
    console.error('相遇聊天室建立失敗：', error || data);
    throw new Error(data?.error === 'character_unavailable_for_encounter'
      ? '此角色目前無法進入相遇模式。'
      : data?.error === 'character_not_at_this_location_now'
        ? '角色目前不在這個地標，請選擇角色實際出現的地點。'
        : data?.error === 'invalid_identifiers_or_location'
          ? '請從城市地圖的有效地標進入相遇。'
          : '相遇聊天室建立失敗，請稍後再試。');
  }

  const session = {
    id: data.session.id,
    characterId: character.id,
    name: '',
    archived: false,
    hidden: false,
    pinned: false,
    startedAt: Date.parse(data.session.created_at || '') || Date.now(),
    persona: '',
    suggestions: true,
    background: 'avatar',
    encounterMode: true,
    cloudHasUserMessage: false,
    encounterPlace: typeof encounterPlace === 'string' ? encounterPlace : null,
    encounterDay: new Date().toLocaleDateString('en-CA'),
    encounterVisuals: data.session.character_snapshot?.defaultVisuals || null,
    encounterAffinity: Number.isInteger(data.session.session_data?.encounter?.affinity)?data.session.session_data.encounter.affinity:0,
    encounterRelationshipStage: typeof data.session.session_data?.encounter?.relationshipStage==='string'?data.session.session_data.encounter.relationshipStage:'stranger',
    messages: [],
    memories: [],
    album: [],
    cloudOwned: true,
    cloudOwnerUid: authData.user.id,
    cloudCharacterSnapshot: data.session.character_snapshot || {},
    cloudCharacterSnapshotLoaded:true,
    cloudUpdatedAt: data.session.updated_at || null
  };
  state.sessions[session.id] = session;
  persist();
  if (data.reused === true) {
    await loadCloudChatSessions(authData.user, { onlySessionId: session.id, listPage: false });
    const hydrated = state.sessions[session.id];
    if (hydrated?.cloudOwned === true && hydrated?.cloudOwnerUid === authData.user.id) {
      return hydrated;
    }
  }
  return session;
}

// 暫時離開後，只有同一位角色、同一地標、同一個台灣本地日期的未結束相遇可續談。
async function setEncounterLifecycleState(sessionId, action) {
  if (!isUuid(sessionId) || !['pause','resume','end'].includes(action)) {
    throw new Error('相遇狀態資料無效，請重新整理後再試。');
  }
  const client = window.mySupabase;
  if (!client?.functions) throw new Error('相遇同步服務尚未準備好，請稍後再試。');
  const { data, error } = await client.functions.invoke('encounter-session-state', {
    body: { sessionId, action }
  });
  let payload = data;
  if (error && error.context && typeof error.context.json === 'function') {
    try { payload = await error.context.json(); } catch (_) {}
  }
  if (error || !payload?.encounter) {
    const code = payload?.error || '';
    const message = code === 'encounter_scene_expired_or_closed'
      ? '這次相遇的場景時間已結束，無法再暫停或接續。'
      : code === 'encounter_session_not_found'
        ? '找不到這次相遇紀錄，請重新整理城市地圖。'
        : '相遇狀態同步失敗，請稍後再試。';
    const failure = new Error(message);
    failure.code = code;
    throw failure;
  }
  return payload.encounter;
}

function showEncounterLeaveDialog(session) {
  if(!session?.encounterMode)return;
  showDialog('離開相遇',
    '<p class="small muted">選擇暫時離開，或結束這次相遇並整理相遇日記。</p>'+
    '<div class="stack" style="gap:10px;margin-top:14px">'+
    '<button type="button" class="profile-setting" data-action="encounter-temporary-leave" data-id="'+e(session.id)+'"><span><strong>暫時離開</strong><small>保留今天同一地標的相遇，稍後可以接續。</small></span><span>›</span></button>'+
    '<button type="button" class="profile-setting" data-action="encounter-end-confirm" data-id="'+e(session.id)+'"><span><strong>結束相遇</strong><small>結束本次相遇，整理好感度與相遇日記。</small></span><span>›</span></button>'+
    '</div>');
}

async function openNewStoryDialog(characterId, latest = null) {
  const character = state.characters.find(item => item.id === characterId);
  if (!accessible(character)) return toast('此角色目前無法開啟新故事。');
  const choices = (originMode, sourceId, label, note) => '<div class="stack" style="gap:6px"><div class="small muted">'+note+'</div>'+['shared','independent'].map(sync=>'<button type="button" class="profile-setting" data-action="story-start-mode" data-id="'+e(characterId)+'" data-value="'+originMode+'" data-source-encounter-session-id="'+e(sourceId||'')+'" data-affinity-mode="'+sync+'"><span><strong>'+label+'｜'+(sync==='shared'?'同步相遇好感度':'獨立故事好感度')+'</strong><small>'+(sync==='shared'?'與相遇共用累積；故事每回合也會更新相遇關係。':'只在此故事聊天室累積，不影響相遇或其他故事。')+'</small></span><span>›</span></button>').join('')+'</div>';
  newStorySetup={characterId,latestEncounter:latest||null,originMode:null,sourceEncounterSessionId:null,affinityMode:'shared'};
  newStoryPersonaSelection=null;
  showDialog('選擇故事開始方式', '<p class="small muted">先決定是否承接最近一次已結算的相遇，再選擇這段新聊天要使用的玩家人設。新故事會建立獨立聊天室，不會覆蓋封存的劇情。</p><div class="stack" style="gap:12px;margin-top:14px">'+(latest?.session_id?choices('encounter_snapshot',latest.session_id,'承接相遇','承接最近一次相遇：'+e(window.PoyozzAffinityUI?.labels?.[latest.relationship_stage]||'相遇日記')+'，並帶入已保存的關係記憶。'):'<div class="profile-setting" aria-disabled="true" style="opacity:.55;cursor:not-allowed"><span><strong>承接相遇</strong><small>目前沒有已結算的相遇紀錄，暫時無法承接。</small></span><span>—</span></div>')+choices('fresh_story',null,'開啟全新故事','從初次見面開始，初始好感度為 0。')+'</div>');
}

async function openNewStoryPersonaDialog(characterId, originMode, sourceEncounterSessionId, affinityMode) {
  const client=window.mySupabase;
  const uid=currentUser()?.uid;
  if(!client?.auth||!uid)throw new Error('請先登入，再選擇玩家人設。');
  const {data:authData,error:authError}=await client.auth.getUser();
  if(authError||authData?.user?.id!==uid)throw new Error('登入狀態已變更，請重新登入後再試。');
  const {data,error}=await client.rpc('get_my_private_profile_data');
  if(error)throw new Error('讀取已儲存的人設失敗：'+error.message);
  if(!data)throw new Error('找不到雲端人設資料，請重新載入後再試。');
  state.account.personas=Array.isArray(data.persona_presets)?data.persona_presets:[];
  newStorySetup={...(newStorySetup||{}),characterId,originMode,sourceEncounterSessionId:sourceEncounterSessionId||null,affinityMode:affinityMode==='independent'?'independent':'shared'};
  newStoryPersonaSelection=null;
  renderNewStoryPersonaDialog();
}

function renderNewStoryPersonaDialog() {
  if(!newStorySetup)return;
  const presets=Array.isArray(state.account?.personas)?state.account.personas:[];
  const option=(id,name,description,selected)=>'<button type="button" class="profile-setting '+(selected?'is-selected':'')+'" data-action="story-persona-select" data-id="'+e(id)+'" aria-pressed="'+(selected?'true':'false')+'"><span><strong>'+e(name)+'</strong><small>'+e(description)+'</small></span><span>'+(selected?'✓':'›')+'</span></button>';
  const items=option('','不使用人設','以玩家當下輸入的內容與角色互動。',newStoryPersonaSelection==='')+
    presets.map(persona=>option(persona.id,persona.name||'未命名人設',String(persona.text||'').slice(0,120),newStoryPersonaSelection===String(persona.id))).join('');
  showDialog('選擇玩家人設','<p class="small muted">這個選擇只套用在即將建立的新聊天，不會修改你已儲存的人設，也不會改動其他聊天室。</p><div class="stack" style="gap:8px;margin-top:12px">'+(items||'<div class="empty">目前沒有已儲存的人設。</div>')+'</div><button type="button" class="primary" data-action="story-persona-apply" style="width:100%;margin-top:16px" '+(newStoryPersonaSelection===null?'disabled':'')+'>確認並開始聊天</button>');
}

async function createStorySession(characterId, originMode, sourceEncounterSessionId = null, affinityMode = 'shared', personaText = '') {
  const character = state.characters.find(item => item.id === characterId);
  if (!accessible(character)) throw new Error('此角色目前無法開啟新故事。');
  const client = window.mySupabase;
  if (!client?.auth || !client?.functions) throw new Error('新故事服務尚未準備好，請稍後再試。');
  const { data: authData, error: authError } = await client.auth.getUser();
  if (authError || !authData?.user?.id) throw new Error('請先登入，再開啟新故事。');

  const sessionId = id();
  const { data, error } = await client.functions.invoke('story-session', {
    body: {
      characterId,
      sessionId,
      originMode,
      sourceEncounterSessionId,
      affinityMode
    }
  });
  let payload = data;
  if (error && error.context && typeof error.context.json === 'function') {
    try { payload = await error.context.json(); } catch (_) {}
  }
  if (
    error || !payload?.session?.id || payload.session.id !== sessionId ||
    payload.session.user_id !== authData.user.id ||
    payload.session.character_id !== characterId ||
    payload.session.chat_mode !== 'story' ||
    !payload.relationship?.relationship_stage
  ) {
    const code = payload?.error || '';
    throw new Error(code === 'encounter_not_settled'
      ? '這段相遇尚未完成結算，暫時無法承接。'
      : code === 'character_unavailable_for_story'
        ? '此角色目前無法開啟新故事。'
        : '新故事建立失敗，請稍後再試。');
  }

  const relationship = payload.relationship;
  const storySnapshot = payload.session.character_snapshot && typeof payload.session.character_snapshot === 'object'
    ? payload.session.character_snapshot : {};
  const openingText = String(storySnapshot.opening || character.opening || '').trim();
  const storyCharacter = { ...character, opening:openingText };
  const openingAt = Date.now();
  const session = newSession(storyCharacter, {
    id:sessionId,
    cloudOwned:true,
    cloudOwnerUid:authData.user.id,
    cloudCharacterSnapshot:storySnapshot,
    cloudCharacterSnapshotLoaded:true,
    initialOpeningMessage:openingText ? {text:openingText,at:openingAt} : null,
    initialSuggestedReplies:Array.isArray(payload.session.session_data?.initialSuggestedReplies)
      ? payload.session.session_data.initialSuggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3) : [],
    suggestions:true,
    cloudUpdatedAt:payload.session.updated_at || null,
    storyMode:true,
    storyAffinityMode:affinityMode,
    storyOriginMode:relationship.origin_mode,
    storySourceEncounterSessionId:relationship.source_encounter_session_id || null,
    storyAffinity:Number(relationship.affinity || 0),
    storyRelationshipStage:relationship.relationship_stage,
    storyRelationshipStatus:relationship.relationship_status || 'single',
    storyImportedMemories:Array.isArray(relationship.imported_memories) ? relationship.imported_memories : [],
    persona:String(personaText||'').trim(),
    personaCustom:!!String(personaText||'').trim()
  });
  session.hidden=false;
  persist();
  // The Edge Function has already created the trusted Story row. This sync stores
  // the local opening message and UI metadata; the database row remains authoritative.
  const saved = await saveChatSessionSafely(session);
  if (!saved) throw new Error('新故事已建立，但聊天室資料同步未完成；請勿重複建立，重新整理後再從「開始聊天」進入。');
  $('modal')?.close();
  go({page:'conversation',id:session.id});
  toast(originMode==='encounter_snapshot'?'已承接上次相遇，並建立獨立的新故事。':'已建立全新故事；原本聊天室不會被覆蓋。');
}

async function findExistingStoryChatSessionFallback(client,userId,characterId) {
  const {data:sessionRows,error:sessionError}=await client.from('chat_sessions')
    .select('id,updated_at,chat_mode,status,session_data')
    .eq('user_id',userId).eq('character_id',characterId).is('deleted_at',null)
    .order('updated_at',{ascending:false}).order('id',{ascending:false}).limit(10);
  if(sessionError)throw sessionError;
  const candidates=(sessionRows||[]).filter(row=>{
    const data=row.session_data&&typeof row.session_data==='object'&&!Array.isArray(row.session_data)?row.session_data:{};
    return row.chat_mode!=='encounter'&&
      row.status!=='archived'&&data.archived!==true&&
      !(data.encounter&&typeof data.encounter==='object'&&!Array.isArray(data.encounter))&&
      data.encounterMode!==true&&data.encounterMode!=='true'&&
      !String(data.encounterPlace||'').trim();
  });
  if(!candidates.length)return null;
  const candidateIds=candidates.map(row=>row.id);
  const {data:messageRows,error:messageError}=await client.from('chat_messages')
    .select('session_id,created_at,id').in('session_id',candidateIds)
    .eq('role','user').is('deleted_at',null)
    .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(500);
  if(messageError)throw messageError;
  const latestUserAt=new Map();
  for(const message of messageRows||[]){
    if(!latestUserAt.has(message.session_id))latestUserAt.set(message.session_id,Date.parse(message.created_at)||0);
  }
  candidates.sort((a,b)=>
    (latestUserAt.get(b.id)||0)-(latestUserAt.get(a.id)||0)||
    (Date.parse(b.updated_at)||0)-(Date.parse(a.updated_at)||0)||
    String(b.id).localeCompare(String(a.id))
  );
  return candidates[0]?.id||null;
}
function isMissingRpcSchemaCacheError(error,functionName) {
  const message=String(error?.message||'');
  return error?.code==='PGRST202'||(/schema cache/i.test(message)&&message.includes(functionName));
}

async function startChat(characterId) {
  const character = state.characters.find(item => item.id === characterId);
  if (!accessible(character)) return toast('此角色已被作者調整為私密或刪除狀態，不支持開啟新對話');
  if (!requireLogin({page:'detail',id:characterId})) return;
  const client = window.mySupabase;
  const userId = currentUser()?.uid;
  if (!client || !userId) return toast('登入狀態尚未確認，請重新登入後再試。');
  const verifiedUser = await getVerifiedAuthUser(userId);
  if (!verifiedUser) return toast('登入狀態尚未確認，請重新登入後再試。');
  try {
    // Prefer the owner-scoped RPC; only a schema-cache miss uses bounded reads protected by RLS.
    const existingResult=await client.rpc('find_existing_story_chat_session',{p_character_id:characterId});
    let existingRows=existingResult.data;
    if(existingResult.error){
      if(!isMissingRpcSchemaCacheError(existingResult.error,'find_existing_story_chat_session'))throw existingResult.error;
      console.warn('find_existing_story_chat_session 尚未部署，改用 owner-scoped bounded lookup。',existingResult.error);
      const fallbackSessionId=await findExistingStoryChatSessionFallback(client,userId,characterId);
      existingRows=fallbackSessionId?[{session_id:fallbackSessionId}]:[];
    }
    const existingSessionId=Array.isArray(existingRows)?existingRows[0]?.session_id:null;
    if(existingSessionId){
      await loadCloudChatSessions({id:userId},{onlySessionId:existingSessionId,verifiedUser});
      let existing=state.sessions[existingSessionId];
      if(!existing)throw new Error('找到既有聊天室，但載入聊天基本資料失敗。請重新整理後再試。');
      // 未開聊的 Story 必須在每次進入前重新向伺服器取得公開角色最新快照；
      // 已有訊息的對話則保留原快照，避免作者後續編輯改寫進行中的故事。
      if(existing.chatMode==='story'){
        const {data:refreshData,error:refreshError}=await client.functions.invoke('story-session',{
          body:{characterId,sessionId:existingSessionId,originMode:'fresh_story',sourceEncounterSessionId:null}
        });
        if(refreshError)throw new Error('更新尚未開始的角色快照失敗：'+refreshError.message);
        if(refreshData?.error)throw new Error('更新尚未開始的角色快照失敗：'+refreshData.error);
        await loadCloudChatSessions({id:userId},{onlySessionId:existingSessionId,verifiedUser});
        existing=state.sessions[existingSessionId];
        if(!existing)throw new Error('更新角色快照後找不到聊天室，請重新整理後再試。');
      }
      const loaded=await loadCloudSessionMessages(existingSessionId,{verifiedUser,refresh:true});
      if(!loaded)throw new Error('找到既有聊天室，但載入聊天內容失敗。請重新整理後再試。');
      existing.hidden=false;existing.archived=false;existing.archivedAt=null;
      persist();await saveChatSessionSafely(existing);
      go({page:'conversation',id:existing.id});return;
    }
    const { data: encounterRows, error: encounterError } = await client.rpc(
      'get_latest_settled_encounter_session', { p_character_id:characterId }
    );
    if (encounterError) throw encounterError;
    const latestEncounter = Array.isArray(encounterRows) ? encounterRows[0] : encounterRows;
    await openNewStoryDialog(characterId, latestEncounter || null);
  } catch (error) {
    console.error('開始聊天前檢查既有紀錄失敗：', error);
    toast(error?.message || '無法確認既有聊天紀錄，請稍後重試。');
  }
}
let chatListVisibleLimit=10;
function visibleSessions() {
  const q=chatSearch.trim().toLowerCase();
  const eligible=Object.values(state.sessions).filter(s=>{
    const c=sessionCharacter(s);
    const hasConversation=hasUserMessage(s)||(s.cloudOwned&&s.cloudHasUserMessage==null);
    return c&&!isEncounterChatSession(s)&&!s.archived&&hasConversation&&(!q||(s.name||c.name).toLowerCase().includes(q));
  });
  // Keep one ordinary Story room per character. Prefer the most recently active
  // room so the list matches startChat()'s existing-room lookup.
  eligible.sort((a,b)=>
    Number(b.lastMessageAt||b.updatedAt||b.messages?.at(-1)?.at||b.startedAt||0)-
    Number(a.lastMessageAt||a.updatedAt||a.messages?.at(-1)?.at||a.startedAt||0)
  );
  const seenCharacters=new Set();
  const unique=eligible.filter(session=>{
    const characterId=session.characterId||sessionCharacter(session)?.id||session.id;
    if(seenCharacters.has(characterId))return false;
    seenCharacters.add(characterId);
    return true;
  });
  return unique.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||
    (Number(b.lastMessageAt||b.updatedAt||b.messages?.at(-1)?.at||0)-Number(a.lastMessageAt||a.updatedAt||a.messages?.at(-1)?.at||0)));
}
function chatListDate(at) {
  const timestamp=Number(at||0);
  if(!timestamp) return '';
  if(Date.now()-timestamp<24*60*60*1000) return '今天';
  return new Date(timestamp).toLocaleDateString('zh-TW',{month:'numeric',day:'numeric'});
}
function readGroupPins() {
  const uid=currentUser()?.uid;
  if(!uid||groupPrototype.ownerUid!==uid) return [];
  return (groupPrototype.groups||[]).filter(group=>group.pinned===true).map(group=>group.id);
}
async function toggleGroupPin(groupId) {
  const uid=currentUser()?.uid;
  const client=window.mySupabase;
  if(!groupId||!uid||!client||groupPrototype.ownerUid!==uid) {
    toast('請重新登入並載入群組後，再變更置頂。');
    return;
  }
  const group=(groupPrototype.groups||[]).find(item=>item.id===groupId);
  if(!group) {
    toast('找不到此群組，請重新載入後再試。');
    return;
  }
  const previous=group.pinned===true;
  const next=!previous;
  // 先更新畫面，雲端失敗時回復；資料以 Supabase 為準，可跨裝置同步。
  group.pinned=next;
  render();
  try {
    const {data:authData,error:authError}=await client.auth.getUser();
    if(authError||authData?.user?.id!==uid||currentUser()?.uid!==uid) {
      throw new Error('登入狀態已變更，請重新登入後再試。');
    }
    const {data,error}=await client.from('chat_groups')
      .update({pinned:next})
      .eq('id',groupId).eq('owner_id',uid)
      .select('id,pinned').maybeSingle();
    if(error) throw error;
    if(!data||data.id!==groupId||data.pinned!==next) {
      throw new Error('雲端沒有確認群組置頂變更，請重新載入後再試。');
    }
    if(currentUser()?.uid!==uid) return;
    group.pinned=data.pinned;
    render();
  } catch(error) {
    if(currentUser()?.uid===uid) {
      group.pinned=previous;
      render();
      toast('群組置頂同步失敗，已還原原設定。');
    }
    console.error('群組置頂同步失敗：',error);
  }
}
function firstSpokenDialoguePreview(rawText) {
  const text=String(rawText||'');let outside='',inside=false;
  for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='*'&&text[i-1]!=='\\'&&text[i+1]!=='*'){inside=!inside;continue;}if(!inside)outside+=ch;}
  let value=outside.replace(/\s+/g,' ').trim();if(!value)return '角色暫時沒有對白';
  value=value.replace(/^[「『“”"＂]+/,'').trim();
  const sentence=value.match(/^(.+?[。！？!?…]+)(?:[」』”"＂])?/);
  if(sentence)value=sentence[1];else value=value.split(/[\r\n]/,1)[0].trim();
  value=value.replace(/[「『“”"＂]+$/,'').trim();return value||'你有新訊息';
}
function latestChatMessagePreview(session) {
  const latest=[...(session?.messages||[])].reverse().find(message=>String(message.text||'').trim());
  if(latest)return firstSpokenDialoguePreview(latest.text);
  const cloudPreview=String(session?.lastMessagePreview||'').trim();
  if(cloudPreview)return firstSpokenDialoguePreview(cloudPreview)||'你有新訊息';
  return '你有新訊息';
}
const GROUP_CHAT_READ_AT_KEY_PREFIX='poyozz:group-chat-read-at:v1:';
const CHAT_CONVERSATION_READ_STATE_CACHE=new Map();
function chatReadStateKey(uid,type,id){return uid+':'+type+':'+id;}
function chatHasUnreadAssistantMessage(lastAssistantAt,lastReadAt) {
  const receivedAt=Number(lastAssistantAt)||0,readAt=Number(lastReadAt)||0;
  // Database timestamps and client read watermarks can differ by 1 ms after
  // timestamp precision conversion. Treat that boundary as already read.
  return receivedAt>0&&receivedAt-readAt>1;
}
function legacyGroupChatReadAt(uid,groupId) {
  if(!uid||!groupId)return 0;
  try{return Math.max(0,Number(localStorage.getItem(GROUP_CHAT_READ_AT_KEY_PREFIX+uid+':'+groupId))||0);}
  catch(_){return 0;}
}
function chatConversationReadAt(uid,type,id,fallback=0) {
  if(!uid||!id)return Math.max(0,Number(fallback)||0);
  return Math.max(
    CHAT_CONVERSATION_READ_STATE_CACHE.get(chatReadStateKey(uid,type,id))||0,
    Number(fallback)||0
  );
}
async function markChatConversationRead(type,id,readAt,uid=currentUser()?.uid) {
  const client=window.mySupabase;
  if(!uid||!client||!isUuid(id)||!['single','group'].includes(type))return 0;
  const key=chatReadStateKey(uid,type,id);
  const previous=CHAT_CONVERSATION_READ_STATE_CACHE.get(key)||0;
  const requestedFromMessage=Number(readAt)||0;
  if(requestedFromMessage<=0)return previous;
  // A valid read watermark can never be newer than the latest assistant message.
  // Discard a stale future value left by older Date.now()-based clients.
  const safePrevious=previous>requestedFromMessage?0:previous;
  const requestedAt=Math.max(safePrevious,requestedFromMessage);
  CHAT_CONVERSATION_READ_STATE_CACHE.set(key,requestedAt);
  try{
    const {data,error}=await client.rpc('mark_chat_conversation_read',{
      p_conversation_type:type,p_conversation_id:id,p_read_at:requestedAt
    });
    if(error)throw error;
    const savedAt=Number(Array.isArray(data)?data[0]:data);
    if(!Number.isFinite(savedAt)||savedAt<=0)throw new Error('雲端未確認聊天室已讀狀態。');
    const confirmedAt=Math.min(savedAt,requestedAt);
    CHAT_CONVERSATION_READ_STATE_CACHE.set(key,confirmedAt);
    return confirmedAt;
  }catch(error){
    if(safePrevious)CHAT_CONVERSATION_READ_STATE_CACHE.set(key,safePrevious);
    else CHAT_CONVERSATION_READ_STATE_CACHE.delete(key);
    throw error;
  }
}
async function loadChatConversationReadStates(type,ids,uid=currentUser()?.uid) {
  const client=window.mySupabase;
  const conversationIds=[...new Set((ids||[]).filter(isUuid))];
  if(!uid||!client||!conversationIds.length||!['single','group'].includes(type))return;
  const {data,error}=await client.rpc('get_my_chat_conversation_read_states',{
    p_conversation_type:type,p_conversation_ids:conversationIds
  });
  if(error)throw error;
  const savedById=new Map((data||[]).map(row=>[row.conversation_id,Number(row.last_read_at)||0]));
  // session_data.lastAssistantMessageAt is only a cached summary and can be
  // absent or stale after older clients / partial writes. Validate read
  // watermarks against the actual persisted assistant messages instead.
  const latestAssistantById=new Map();
  if(type==='single'){
    // Query one latest row per session. A single multi-session query can hit
    // PostgREST's row cap and silently omit older sessions with long histories.
    const latestRows=await Promise.all(conversationIds.map(async sessionId=>{
      const {data:message,error:messageError}=await client.from('chat_messages')
        .select('session_id,created_at')
        .eq('session_id',sessionId)
        .eq('role','assistant')
        .is('deleted_at',null)
        .order('created_at',{ascending:false})
        .order('id',{ascending:false})
        .limit(1)
        .maybeSingle();
      if(messageError)throw messageError;
      return message;
    }));
    for(const message of latestRows){
      const timestamp=Date.parse(message?.created_at||'');
      if(message?.session_id&&Number.isFinite(timestamp)&&timestamp>0){
        latestAssistantById.set(message.session_id,timestamp);
      }
    }
  }
  let sessionReadStateChanged=false;
  for(const id of conversationIds){
    const key=chatReadStateKey(uid,type,id);
    const session=type==='single'?state.sessions?.[id]:null;
    const metadataAssistantAt=Number(session?.lastAssistantMessageAt)||0;
    const persistedAssistantAt=latestAssistantById.get(id)||0;
    const latestAssistantAt=type==='group'
      ?groupPreviewLastAssistantAt(groupPrototype.groupPreviews?.[id])
      :(persistedAssistantAt||metadataAssistantAt);
    if(session&&persistedAssistantAt>0&&metadataAssistantAt!==persistedAssistantAt){
      session.lastAssistantMessageAt=persistedAssistantAt;
      sessionReadStateChanged=true;
    }
    const cloudAt=savedById.get(id)||0;
    const cachedAt=CHAT_CONVERSATION_READ_STATE_CACHE.get(key)||0;
    // Future watermarks from old clients must not hide a newer assistant reply.
    const safeCloudAt=cloudAt>latestAssistantAt?0:cloudAt;
    const safeCachedAt=cachedAt>latestAssistantAt?0:cachedAt;
    const sessionReadAt=Number(session?.lastReadAt)||0;
    const safeSessionAt=sessionReadAt>latestAssistantAt?0:sessionReadAt;
    const effectiveReadAt=Math.max(safeCloudAt,safeCachedAt,safeSessionAt);
    CHAT_CONVERSATION_READ_STATE_CACHE.set(key,effectiveReadAt);
    if(session&&(Number(session.lastReadAt)||0)!==effectiveReadAt){
      session.lastReadAt=effectiveReadAt;
      sessionReadStateChanged=true;
    }
    // The single-chat list and navigation badge read session.lastReadAt directly.
    // Mirror the cloud-confirmed watermark into that same session snapshot so
    // a stale local copy cannot keep displaying an already-read notification.
  }
  if(sessionReadStateChanged){
    persist();
    cacheSessionsForUser(uid);
  }
  // Upgrade read watermarks written by older clients to localStorage. Keep the
  // legacy value until the shared cloud RPC confirms it has been migrated.
  if(type==='group'){
    for(const id of conversationIds){
      const legacyAt=legacyGroupChatReadAt(uid,id);
      if(!legacyAt)continue;
      const latestAssistantAt=groupPreviewLastAssistantAt(groupPrototype.groupPreviews?.[id]);
      const key=chatReadStateKey(uid,type,id);
      const cloudAt=CHAT_CONVERSATION_READ_STATE_CACHE.get(key)||0;
      // Older clients stored Date.now(), which could be ahead of server-created group messages.
      // Only migrate a legacy value that is bounded by the newest known assistant message.
      if(latestAssistantAt>0&&legacyAt<=latestAssistantAt&&legacyAt>cloudAt){
        try{await markChatConversationRead(type,id,legacyAt,uid);}
        catch(error){console.warn('舊版群組已讀狀態遷移暫時失敗：',error?.message||error);continue;}
      }
      try{localStorage.removeItem(GROUP_CHAT_READ_AT_KEY_PREFIX+uid+':'+id);}
      catch(error){console.warn('舊版群組已讀快取清理失敗：',error?.message||error);}
    }
  }
}
function groupChatReadAt(uid,groupId) {
  const latestAssistantAt=groupPreviewLastAssistantAt(groupPrototype.groupPreviews?.[groupId]);
  const legacyAt=legacyGroupChatReadAt(uid,groupId);
  const safeLegacyAt=latestAssistantAt>0&&legacyAt<=latestAssistantAt?legacyAt:0;
  return Math.max(chatConversationReadAt(uid,'group',groupId),safeLegacyAt);
}
async function markGroupChatRead(groupId,readAt=0,uid=currentUser()?.uid) {
  if(!uid||!groupId)return 0;
  const next=Math.max(chatConversationReadAt(uid,'group',groupId),Number(readAt)||0);
  if(next<=0)return 0;
  try{
    const savedAt=await markChatConversationRead('group',groupId,next,uid);
    try{localStorage.removeItem(GROUP_CHAT_READ_AT_KEY_PREFIX+uid+':'+groupId);}catch(_){}
    return savedAt;
  }catch(error){
    // A temporary offline fallback preserves this tab's read state; the shared
    // cloud watermark is retried the next time the group list is hydrated.
    try{localStorage.setItem(GROUP_CHAT_READ_AT_KEY_PREFIX+uid+':'+groupId,String(next));}
    catch(storageError){console.warn('群組已讀暫存失敗：',storageError?.message||storageError);}
    console.warn('群組已讀狀態雲端同步失敗：',error?.message||error);
    return next;
  }
}
function groupPreviewLastAssistantAt(preview) {
  if(!preview||preview.speaker_type==='user'||preview.speaker_type==='system')return 0;
  const parsed=Date.parse(preview.created_at||'');
  return Number.isFinite(parsed)?parsed:0;
}
function chatEntries() {
  const q=chatSearch.trim().toLocaleLowerCase();
  const items=visibleSessions().map(s=>({kind:'session',value:s,sortAt:Number(s.lastMessageAt||s.updatedAt||s.messages?.at(-1)?.at||s.startedAt||0),pinned:!!s.pinned}));
  const groupPinned=readGroupPins();
  const groupItems=(groupPrototype.groups||[]).filter(group=>{
    const preview=groupPrototype.groupPreviews?.[group.id];
    return !q||String(group.name||'').toLocaleLowerCase().includes(q)||String(preview?.content||'').toLocaleLowerCase().includes(q);
  }).map(group=>({kind:'group',value:group,preview:groupPrototype.groupPreviews?.[group.id]||null,
    sortAt:Date.parse(groupPrototype.groupPreviews?.[group.id]?.created_at||group.updated_at||group.created_at||'')||0,pinned:groupPinned.includes(group.id)}));
  items.push(...groupItems);items.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.sortAt-a.sortAt);
  if(currentUser()&&(!chatSessionListPager.initialLoaded||!groupPrototype.groupsLoaded))return '<div class="empty">正在同步單人與群組聊天室…</div>';
  items.splice(chatListVisibleLimit);
  const errorNotice=groupPrototype.loadError?'<div class="group-alert">'+e(groupPrototype.loadError)+'</div><button data-action="group-refresh-list">重新載入群組</button>':'';
  if(!items.length)return errorNotice||'<div class="empty">還沒有符合條件的對話。</div>';
  const rows=items.map(item=>{
    if(item.kind==='group'){
      const group=item.value,lastText=item.preview?.content?firstSpokenDialoguePreview(item.preview.content):'尚未開始對話';
      const lastAt=Date.parse(item.preview?.created_at||group.updated_at||group.created_at||'')||Date.now();
      const active=route.page==='group'&&groupPrototype.active?.id===group.id;
      const hasUnread=chatHasUnreadAssistantMessage(groupPreviewLastAssistantAt(item.preview),groupChatReadAt(currentUser()?.uid,group.id));
      const memberList=groupPrototype.groupMembers?.[group.id]||[];
      const avatarMarkup=memberList.slice(0,3).map(member=>{
        const offline=Boolean(member.deletedAt||member.deleted_at||member.character_snapshot?.deletedAt||member.characterSnapshot?.deletedAt);
        return '<span class="character-avatar-status '+(offline?'is-offline':'')+'" title="'+e((member.name||'角色')+(offline?'｜離線／已下架':'｜公開中'))+'">'+
          characterAvatarMarkup(member,{imageClass:'group-avatar-image',fallbackClass:'group-avatar-fallback'})+
          '<span class="character-status-dot" title="'+(offline?'離線／已下架':'公開中')+'"></span></span>';
      }).join('');
      const groupAvatar=avatarMarkup?'<span class="group-avatar-stack" aria-hidden="true">'+avatarMarkup+'</span>':'<span class="group-list-avatar" aria-hidden="true">群</span>';
      return `<div class="chat-entry group-chat-entry ${active?'active':''}">
        <button type="button" class="pin group-pin ${item.pinned?'on':''}" data-chat-list-pin="group" data-action="group-pin" data-id="${e(group.id)}" aria-label="${item.pinned?'取消群組置頂':'置頂群組'}" title="${item.pinned?'取消置頂':'置頂'}">${ICON.pin}</button>
        <button type="button" class="group-chat-open" data-action="group-open" data-id="${e(group.id)}" aria-label="開啟群組 ${e(group.name)}">${groupAvatar}
          <span class="group-chat-copy"><span class="group-chat-title-row"><strong class="group-chat-title">${e(group.name||'未命名群組')} <span class="small muted">· 群組</span></strong>${hasUnread?'<span class="chat-unread-pill">新訊息</span>':''}
          <span class="small muted group-chat-date">${chatListDate(lastAt)}</span></span><span class="small muted group-chat-preview" title="${e(lastText)}">${e(lastText)}</span></span>
        </button><button type="button" class="entry-menu group-entry-menu" data-action="group-entry-menu" data-id="${e(group.id)}" aria-label="刪除這段對話與回憶" title="刪除這段對話與回憶">⋯</button></div>`;
    }
    const s=item.value,c=sessionCharacter(s);if(!c)return '';
    if(s.cloudOwned)void hydrateCloudSessionCharacterImage(s);
    const preview=latestChatMessagePreview(s);
    const lastAt=s.lastMessageAt||s.updatedAt||s.messages?.at(-1)?.at||s.startedAt;
    const hasUnread=chatHasUnreadAssistantMessage(s.lastAssistantMessageAt,s.lastReadAt);
    return `<div class="chat-entry ${route.page==='conversation'&&route.id===s.id?'active':''}">
      <button type="button" class="pin ${s.pinned?'on':''}" data-chat-list-pin="single" data-action="pin" data-id="${e(s.id)}" aria-label="切換置頂">${ICON.pin}</button>
      <button class="ghost" style="padding:0" data-action="session-detail" data-id="${e(s.id)}" aria-label="查看${e(c.name)}角色簡介">
        <span class="character-avatar-status ${characterIsOffline(c)?'is-offline':''}">${characterAvatarMarkup(c)}
        <span class="character-status-dot" title="${characterIsOffline(c)?'角色離線／已下架':'角色公開中'}"></span></span>
      </button>
      <button class="select-chat" data-action="select-chat" data-id="${e(s.id)}">
        <div class="row between"><span class="chat-entry-name"><strong class="ellipsis">${e(s.name||c.name)}</strong>${hasUnread?'<span class="chat-unread-pill">新訊息</span>':''}</span><span class="small muted">${chatListDate(lastAt)}</span></div>
        <div class="ellipsis small muted">${e(preview)}</div>
      </button><button class="entry-menu" data-action="session-menu" data-id="${e(s.id)}" aria-label="刪除這段對話與回憶" title="刪除這段對話與回憶">⋯</button></div>`;
  }).join('')||'<div class="empty">還沒有符合條件的對話。</div>';
  return rows+errorNotice;
}
function chatListHTML() {
  return `<aside class="panel chat-list" aria-label="聊天清單">
    <div class="chat-list-search ${chatSearchExpanded ? '' : 'collapsed'}">
      <input id="chatSearch" type="search" value="${e(chatSearch)}" placeholder="搜尋角色或對話…" aria-label="搜尋已聊過的角色或對話" autocomplete="off">
    </div>
    <button class="chat-announcement" type="button" data-action="nav" data-page="notifications" aria-label="查看客服與系統公告">
      <span class="chat-announcement-mark" aria-hidden="true">▣</span>
      <span class="chat-announcement-copy"><strong>客服與系統公告</strong><span>查看平台通知與最新消息</span></span>
      <span class="small muted" aria-hidden="true">›</span>
    </button>
    <div class="chat-list-section"><span>最近對話</span><span>${(visibleSessions().length+(groupPrototype.groups||[]).length)||0}</span></div>
    <div id="chatEntries">${chatEntries()}</div>
  </aside>`;
}
function renderChatAlbumPage() {
  $('view').innerHTML = `<div class="stack form-width">
    <div class="row between" style="align-items:center;gap:12px">
      <div><div class="explore-eyebrow">PERSONAX</div><h1 style="margin:4px 0 0">相簿總覽</h1></div>
      <button type="button" data-action="nav" data-page="chat">返回聊天</button>
    </div>
    <section class="panel stack" style="gap:8px">
      <h2 style="margin:0">總相簿</h2>
      <p class="muted" style="margin:0">相簿總覽頁面尚未完成。本階段先建立入口與導覽，下一階段再整合各段聊天中儲存的圖片。</p>
    </section>
  </div>`;
}
async function ensureChatListsLoaded() {
  const user=currentUser();
  if(!user?.uid)return;
  const loads=[];
  if(!chatSessionListPager.initialLoaded&&!chatSessionListPager.loading)loads.push(loadCloudChatSessions(user));
  if(!groupPrototype.groupsLoaded&&!groupPrototype.loadingGroups)loads.push(groupLoadList());
  if(loads.length){
    const entries=$('chatEntries');
    if(entries&&!visibleSessions().length&&!(groupPrototype.groups||[]).length)entries.innerHTML='<div class="empty">正在同步單人與群組聊天室…</div>';
    await Promise.allSettled(loads);
  }
  if(route.page==='chat'){
    refreshChatEntryList();
    renderShell();
  }
}
function renderChatListPage() {
  chatListVisibleLimit=10;
  $('view').innerHTML = `<div class="chat-layout list-only">${chatListHTML()}</div>`;
  refreshChatEntryList();
  void ensureChatListsLoaded();
}
/* GROUP-01: Supabase-persisted group core with deterministic mock director; no AI or wallet calls. */
function groupAvailableCharacters() {
  // Group membership is limited to publicly visible, non-deleted characters.
  // Publishing does not require a separate review/approval workflow.
  return state.characters.filter(c =>
    isUuid(c.id) &&
    !c.deletedAt &&
    c.visibility === 'public'
  );
}
function groupSelectedCharacters() {
  return groupPrototype.draft.memberIds.map(id => groupAvailableCharacters().find(c => c.id === id)).filter(Boolean);
}
function groupRenderSteps() {
  const g=groupPrototype;
  const labels=['選擇角色','設立群組檔案'];
  return '<div class="group-steps">'+labels.map((x,i)=>'<div class="group-step '+(g.step===i+1?'active':'')+'">'+(i+1)+' · '+x+'</div>').join('')+'</div>';
}
function groupOpeningRoleIntro(members,userName){
  const names=members.map(member=>member.name);
  const rawPlayer=String(userName||'').trim();
  const player=!rawPlayer||rawPlayer==='玩家'?'你':rawPlayer;
  const oneRoleOpeners=[
    player+'本來只是想把今天的事處理完，'+names[0]+'卻在最意外的時刻出現在眼前。對方似乎有話想說，卻先被眼前的狀況打斷。',
    names[0]+'注意到'+player+'停下腳步，沒有急著追問，只是走近了一點：「需要幫忙嗎？」',
    '一件小小的意外讓'+player+'和'+names[0]+'暫時留在同一個地方，原本各自的行程也因此有了變化。',
    player+'收到一則沒有署名的訊息，抬起頭時，'+names[0]+'正站在不遠處，像是也在等一個答案。',
    '這一天看起來和平常沒什麼不同，直到'+names[0]+'把一樣東西放到'+player+'面前，問：「你知道這是誰留下的嗎？」',
    names[0]+'似乎猶豫了很久，最後還是走向'+player+'。看起來，這次不是一句普通的問候。'
  ];
  const twoRoleOpeners=[
    names[0]+'和'+names[1]+'正為同一件事爭論，兩人各有理由，誰也不肯先退讓；'+player+'剛好成了他們注意到的第三個人。',
    names[0]+'先向'+player+'打了招呼，'+names[1]+'卻在一旁露出意外的表情，像是這場碰面早有安排。',
    '一件突發的小事讓'+names[0]+'與'+names[1]+'暫時站在同一邊，'+player+'的出現，讓原本的計畫多了一個變數。',
    names[0]+'手上握著線索，'+names[1]+'似乎知道更多，兩人卻都沒有把話說完；直到'+player+'走近，他們才停下交談。',
    player+'原以為只是普通的碰面，沒想到'+names[0]+'和'+names[1]+'都認得自己，而且對今天的事各有不同說法。',
    names[0]+'看起來想開口，'+names[1]+'卻先一步把話題岔開。'+player+'很快發現，兩人似乎都隱瞞了一部分。'
  ];
  const threeRoleOpeners=[
    names[0]+'、'+names[1]+'與'+names[2]+'已經先到了一步，桌上的東西顯然和三人都有關；'+player+'一出現，他們才終於開始談正事。',
    '三個人，三種說法。'+names[0]+'、'+names[1]+'和'+names[2]+'對眼前的狀況各有判斷，而'+player+'手上的線索，可能正好能把它們串起來。',
    names[0]+'和'+names[1]+'似乎在等一個決定，'+names[2]+'卻已經準備採取行動；'+player+'來得正是時候，也可能打亂他們的安排。',
    '原本只是一次簡單的碰面，'+names[0]+'、'+names[1]+'和'+names[2]+'卻各自帶著不同目的前來；'+player+'加入後，事情才真正開始。',
    names[0]+'、'+names[1]+'與'+names[2]+'終於聚在同一個地方，卻沒有人願意先說明來意。'+player+'一到，沉默才被打破。',
    '有人先到、有人遲到，'+names[0]+'、'+names[1]+'和'+names[2]+'總算碰上了面；看起來，今天沒有人能輕易抽身。'
  ];
  const options=members.length===1?oneRoleOpeners:members.length===2?twoRoleOpeners:threeRoleOpeners;
  return options[Math.floor(Math.random()*options.length)];
}
function groupOpeningDraftKey(uid=currentUser()?.uid||null) {
  return uid?'personax:group-opening-draft:'+uid:null;
}
function groupOpeningCharacterCount(value) {
  return Array.from(String(value||'')).length;
}
function truncateGroupOpeningText(value,max=1000) {
  return Array.from(String(value||'')).slice(0,max).join('');
}
function saveGroupOpeningDraftText(value) {
  const g=groupPrototype,scene=g.draft.scenes[0]||{name:'初始相遇',description:''};
  const text=truncateGroupOpeningText(value,1000);
  g.draft.scenes=[{...scene,name:scene.name||'初始相遇',description:text}];
  const key=groupOpeningDraftKey();
  if(key)try{localStorage.setItem(key,JSON.stringify({text,savedAt:Date.now()}));}catch(_){}
  return text;
}
function syncGroupOpeningDraftFromField(field=$('groupSceneDesc0')) {
  if(!field)return;
  const text=saveGroupOpeningDraftText(field.value);
  if(field.value!==text)field.value=text;
  updateCharacterCounters(field.closest('form, .group-field')||document);
}
function restoreGroupOpeningDraft() {
  const g=groupPrototype,scene=g.draft.scenes[0]||{name:'初始相遇',description:''};
  if(String(scene.description||'').trim())return;
  const key=groupOpeningDraftKey();if(!key)return;
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    if(!saved||!saved.savedAt||Date.now()-Number(saved.savedAt)>24*60*60*1000){localStorage.removeItem(key);return;}
    const text=truncateGroupOpeningText(saved.text||'',1000);
    if(text)g.draft.scenes=[{...scene,description:text}];
  }catch(_){}
}
function clearGroupOpeningDraft() {
  const key=groupOpeningDraftKey();if(key)try{localStorage.removeItem(key);}catch(_){}
}
function groupRenderScenes() {
  const g=groupPrototype;
  restoreGroupOpeningDraft();
  const scene=g.draft.scenes[0]||{name:'初始相遇',description:''};
  const description=truncateGroupOpeningText(scene.description||'',1000);
  return '<div class="group-field"><span>初始開場情境</span><div class="group-scene-input-wrap"><textarea id="groupSceneDesc0" maxlength="2000" data-max-count="1000" data-count-for="groupSceneDesc0" placeholder="描寫時間、地點、角色如何相遇，以及故事此刻正在發生什麼。">'+e(description)+'</textarea><button type="button" class="group-inspiration" data-action="group-inspiration">✨ AI靈感</button></div><small class="group-scene-help char-counter" data-count-for="groupSceneDesc0">'+groupOpeningCharacterCount(description)+'/1000</small></div>';
}
async function groupLoadCharacterPickerPage({reset=false}={}){
  const user=currentUser(),client=window.mySupabase;
  if(!user?.uid||!client)return;
  if(reset||groupCharacterPickerPager.uid!==user.uid){
    const request=Number(groupCharacterPickerPager.request||0)+1;
    groupCharacterPickerPager=window.PoyozzListPagination.createState('groupCharacterPicker',{uid:user.uid,request,items:[],initialized:true,error:''});
  }
  const pager=groupCharacterPickerPager;
  if(pager.loading||!pager.hasMore)return;
  pager.loading=true;
  const request=pager.request;
  const results=$('groupCharacterResults');
  if(results)results.innerHTML=groupRenderCharacterResults();
  try{
    const pageSize=window.PoyozzListPagination.pageSize('groupCharacterPicker');
    const {data,error}=await client.from('characters')
      .select('id,author_id,name,gender,age,avatar_url,avatar_video_path,is_nsfw,visibility,review_status,intro,race,style,tags,created_at,first_published_at,latest_eligible')
      .eq('visibility','public').is('deleted_at',null)
      .order('first_published_at',{ascending:false,nullsFirst:false})
      .order('id',{ascending:false}).range(pager.offset,pager.offset+pageSize-1);
    if(error)throw error;
    if(currentUser()?.uid!==user.uid||groupCharacterPickerPager!==pager||pager.request!==request)return;
    const rows=Array.isArray(data)?data:[];
    let items=rows.map(mapPublicCharacterRow);
    const recentSessionCharacters=Object.values(state.sessions||{})
      .filter(session=>session&&!session.archived&&!session.hidden&&session.characterId)
      .map(session=>({id:session.characterId,at:Number(session.messages?.at(-1)?.at||session.startedAt||0)}))
      .filter(session=>isUuid(session.id))
      .sort((a,b)=>b.at-a.at);
    const recentCharacterIds=[...new Set(recentSessionCharacters.map(session=>session.id))].slice(0,10);
    const pageIds=new Set(items.map(character=>character.id));
    const missingRecentIds=recentCharacterIds.filter(id=>!pageIds.has(id));
    if(missingRecentIds.length){
      try{
        const recentResult=await client.from('characters')
          .select('id,author_id,name,gender,age,avatar_url,avatar_video_path,is_nsfw,visibility,review_status,intro,race,style,tags,created_at,first_published_at,latest_eligible')
          .in('id',missingRecentIds).eq('visibility','public').is('deleted_at',null);
        if(recentResult.error)throw recentResult.error;
        const recentItems=(recentResult.data||[]).map(mapPublicCharacterRow);
        items=window.PoyozzListPagination.mergeUnique(recentItems,items,character=>character.id);
      }catch(recentError){
        console.warn('最近聊天角色補充載入失敗；保留一般公開角色清單。',recentError);
      }
    }
    const missingImageItems=items.filter(character=>!safeImage(character.image||character.avatar_url));
    if(missingImageItems.length){
      try{
        const primaryAssets=await loadCharacterPrimaryIllustrationAssets(missingImageItems.map(character=>character.id));
        if(currentUser()?.uid!==user.uid||groupCharacterPickerPager!==pager||pager.request!==request)return;
        for(const character of missingImageItems){
          const primary=primaryAssets.get(character.id)?.primary;
          if(primary?.src){
            character.image=primary.src;
            character.primaryIllustrationPath=primary.path;
          }
        }
      }catch(imageError){
        console.warn('群組選角立繪載入失敗，改用角色名稱圖示。',imageError);
      }
    }
    pager.items=window.PoyozzListPagination.mergeUnique(pager.items,items,character=>character.id);
    state.characters=window.PoyozzListPagination.mergeUnique(state.characters,items,character=>character.id);
    pager.offset+=rows.length;
    pager.hasMore=rows.length===pageSize;
    pager.error='';
  }catch(error){
    if(groupCharacterPickerPager===pager){
      pager.error=error?.message||'公開角色載入失敗。';
      console.error('群組角色選擇清單載入失敗：',error);
    }
  }finally{
    if(groupCharacterPickerPager===pager){
      pager.loading=false;
      const target=$('groupCharacterResults');
      if(target)target.innerHTML=groupRenderCharacterResults();
    }
  }
}
function groupCharacterPickerAvatar(character){
  return characterAvatarMarkup(character,{imageClass:'avatar group-picker-avatar',fallbackClass:'avatar avatar-fallback',style:'width:46px;height:46px'});
}
function groupRenderCharacterResults() {
  const pager=groupCharacterPickerPager;
  const all=pager.uid===currentUser()?.uid?pager.items:[];
  const q=groupCharacterSearch.trim().toLocaleLowerCase();
  const matches=all.filter(c=>!q||String(c.name||'').toLocaleLowerCase().includes(q)||
    String(c.intro||'').toLocaleLowerCase().includes(q)||
    (c.tags||[]).some(tag=>String(tag).toLocaleLowerCase().includes(q)));
  const recentAt=new Map();
  for(const session of Object.values(state.sessions||{})) {
    if(!session||session.archived||!session.characterId) continue;
    const last=session.messages?.at(-1);
    const at=Number(last?.at||session.startedAt||0);
    if(at>0&&(!recentAt.has(session.characterId)||at>recentAt.get(session.characterId))) recentAt.set(session.characterId,at);
  }
  const byRecent=matches.filter(c=>recentAt.has(c.id)).sort((a,b)=>recentAt.get(b.id)-recentAt.get(a.id));
  const recentIds=new Set(byRecent.map(c=>c.id));
  const byFavorite=matches.filter(c=>!recentIds.has(c.id)&&state.favorites.includes(c.id));
  const favoriteIds=new Set(byFavorite.map(c=>c.id));
  const byPublic=matches.filter(c=>!recentIds.has(c.id)&&!favoriteIds.has(c.id));
  const ordered=[...byRecent,...byFavorite,...byPublic];
  const renderRows=rows=>rows.map(c=>{
    const expanded=groupCharacterIntroExpandedId===c.id;
    return '<div class="group-character-option"><label class="group-character-select"><input type="checkbox" data-action="group-toggle-character" data-id="'+e(c.id)+'" '+(groupPrototype.draft.memberIds.includes(c.id)?'checked':'')+' '+(groupPrototype.draft.memberIds.length>=3&&!groupPrototype.draft.memberIds.includes(c.id)?'disabled':'')+'>'+groupCharacterPickerAvatar(c)+'</label><div class="group-character-copy"><button type="button" class="group-character-intro-toggle" data-action="group-toggle-character-intro" data-id="'+e(c.id)+'" aria-expanded="'+expanded+'"><strong>'+e(c.name)+'</strong><span aria-hidden="true">'+(expanded?'收合 −':'介紹 +')+'</span></button><p class="group-character-intro '+(expanded?'':'hidden')+'">'+e(c.intro||'尚無角色介紹')+'</p></div></div>';
  }).join('');
  const section=(title,rows)=>rows.length?'<h3 class="group-character-section-title">'+e(title)+' ('+rows.length+')</h3><div class="group-character-grid">'+renderRows(rows)+'</div>':'';
  const empty=ordered.length?'':(pager.error?'<div class="group-alert">'+e(pager.error)+'</div>':pager.loading?'<div class="group-alert">正在載入公開角色…</div>':'<div class="group-alert">'+(q?'目前載入的角色中沒有符合搜尋條件的結果。可以載入更多搜尋結果。':'正在等待公開角色資料。')+'</div>');
  const more=pager.hasMore?'<button type="button" class="ghost" data-action="group-character-load-more" '+(pager.loading?'disabled':'')+'>'+(pager.loading?'載入中…':'載入更多公開角色（每次 10 位）')+'</button>':'';
  return '<div class="group-alert"><strong>已選 '+groupPrototype.draft.memberIds.length+' / 3 位角色</strong><br><img class="poyozz-diamond-icon" src="https://images.weserv.nl/?url=https%3A%2F%2Fraw.githubusercontent.com%2Felmjp1990-ux%2Fmy-ai-roleplay%2Fmain%2F%25E7%25B4%25AB%25E7%25BE%2585%25E8%2598%25AD%25E5%25B9%25BB%25E5%25BD%25A9%25E9%2591%25BD%25E7%259F%25B3%25E6%25B0%25B4%25E6%2599%25B6.png&w=512&output=webp&q=82&maxage=1y" alt="" aria-hidden="true" width="20" height="20" loading="lazy" decoding="async"> 本群組每次對話 '+(groupPrototype.draft.memberIds.length*3)+' 鑽石（每加一位角色3鑽石）。</div>'+empty+section('最近聊天',byRecent)+section('喜愛角色',byFavorite)+section('公開角色',byPublic)+more+'<p class="muted small">只能選擇公開的角色；每次載入 10 位，搜尋會比對已載入的角色。</p>';
}

function groupRenderCharacters() {
  const user=currentUser();
  if(user?.uid&&window.mySupabase&&groupCharacterPickerPager.uid!==user.uid){
    void groupLoadCharacterPickerPage({reset:true});
  }else if(user?.uid&&window.mySupabase&&!groupCharacterPickerPager.initialized){
    void groupLoadCharacterPickerPage({reset:true});
  }
  return '<div id="groupCharacterPicker"><label class="group-field"><span>搜尋角色名稱、介紹或標籤</span><input id="groupCharacterSearch" type="search" maxlength="100" value="'+e(groupCharacterSearch)+'" placeholder="輸入角色名稱…"></label><div id="groupCharacterResults">'+groupRenderCharacterResults()+'</div></div>';
}
function refreshChatEntryList() {
  const entries=$('chatEntries');
  if(!entries)return;
  chatListPaginationObserver?.disconnect();
  groupPrototype.groupListObserver?.disconnect();
  entries.innerHTML=chatEntries();
  void hydrateCharacterAvatarFallbacks(entries);
  const canLoadSessions=chatSessionListPager.initialLoaded&&chatSessionListPager.hasMore;
  const canLoadGroups=groupPrototype.groupsLoaded&&groupPrototype.groupListHasMore;
  if((canLoadSessions||canLoadGroups)&&!groupPrototype.loadingGroups&&!chatSessionListPager.loading){
    const sentinel=document.createElement('div');
    sentinel.dataset.chatListSentinel='true';
    sentinel.className='small muted';
    sentinel.style.cssText='padding:12px;text-align:center';
    sentinel.textContent='滑至列表底部載入更多對話…';
    entries.appendChild(sentinel);
    const scrollRoot=entries.closest('.chat-list');
    chatListPaginationObserver=window.PoyozzListPagination.observeEnd(sentinel,async()=>{
      const nextLoads=[];
      if(chatSessionListPager.initialLoaded&&chatSessionListPager.hasMore)nextLoads.push(loadCloudChatSessions(currentUser(),{loadMore:true}));
      if(groupPrototype.groupsLoaded&&groupPrototype.groupListHasMore)nextLoads.push(groupLoadList(false,true));
      if(nextLoads.length)await Promise.allSettled(nextLoads);
      chatListVisibleLimit+=10;
      refreshChatEntryList();
    },{root:scrollRoot||null,rootMargin:'0px'});
  }else if(chatSessionListPager.initialLoaded&&groupPrototype.groupsLoaded){
    const end=document.createElement('div');
    end.className='small muted';
    end.dataset.chatListEnd='true';
    end.style.cssText='padding:12px;text-align:center';
    end.textContent='已經滑到底了';
    entries.appendChild(end);
  }
}
function groupResetForAccount(uid) {
  const g=groupPrototype;
  if(g.ownerUid && g.ownerUid!==uid) {
    g.step=1;
    g.draft={name:'',world:'',mode:'shared',scenes:[{name:'初始相遇',description:''}],memberIds:[],playerName:'',playerPersona:'',worldCharacterId:''};
    g.active=null;g.turn=0;g.messages=[];g.groups=[];g.groupPreviews={};g.groupMembers={};g.groupsLoaded=false;g.groupListOffset=0;g.groupListHasMore=false;g.groupPinnedLoaded=false;g.groupPinnedOffset=0;g.groupPinnedHasMore=null;g.groupListObserver?.disconnect();
    g.loadingGroups=false;g.loading=false;g.sending=false;g.pendingRequest=null;
    g.formError='';g.loadError='';g.openError='';g.failedGroupId=null;g.ownerUid=null;
  }
}
function groupWithTimeout(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),milliseconds)})
  ]).finally(()=>clearTimeout(timer));
}
function groupTurnFailureMessage(result) {
  const code=String(result?.error||'');
  if(result?.status==='cooldown') {
    const seconds=Math.max(1,Number(result.retryAfterSeconds)||60);
    return code==='ai_provider_temporarily_unavailable'
      ? 'AI 服務短時間內異常，系統已暫停新的生成請求。請等待約 '+seconds+' 秒後再試；本次沒有再次呼叫 AI，也沒有扣點。'
      : '連續生成失敗，系統已暫時限制重試。請等待約 '+seconds+' 秒後再試；本次沒有再次呼叫 AI，也沒有扣點。';
  }
  if(code==='invalid_group_turn_envelope') return 'AI 已完成生成，但回覆格式未通過檢查；本回合費用已退還，你可以重新送出。';
  if(code==='provider_timeout'||code==='provider_timeout_watchdog') return '本次 AI 請求逾時，費用已全額退還，沒有扣款。請稍後重試。';
  if(code==='provider_outcome_unknown') return '本次 AI 回覆未能送達，原回合費用已退還。請稍後重新傳送訊息。';
  if(code==='content_rejected'||code==='private_context_output_blocked') return '這次 AI 回覆未能完成，費用已退還，請調整內容後重試。';
  if(code==='group_reply_persistence_failed') return 'AI 回覆未能成功保存，費用已退還。請重新送出。';
  return '這次 AI 服務未能完成，費用已退還，請重新送出。';
}
function groupFriendlyError(error) {
  const message=String(typeof error==='string'?error:(error?.message||''));
  if(message.includes('character_not_public_and_approved') || message.includes('character_not_public_or_unavailable')) return '群組只能加入已公開且未下架的角色，請重新選擇。';
  if(message.includes('character_not_accessible')) return '有角色目前不可使用，請重新選擇已公開且未下架的角色。';
  if(message.includes('invalid_group_name')||message.includes('chat_groups_name_max_25')) return '群組名稱需為 1–25 字。';
  if(message.includes('invalid_world_background')) return '世界背景超過允許長度。';
  if(message.includes('invalid_scenes')||message.includes('invalid_scene_payload')||message.includes('invalid_scene_position')) return '場景資料不完整或角色場景指派不正確，請檢查後重試。';
  if(message.includes('group_not_found_or_not_accessible')) return '找不到群組，或目前帳號沒有存取權限。';
  if(message.includes('idempotency_key_reused_with_different_content')) return '這次送出識別碼已對應其他內容，請重新送出。';
  if(message.includes('group_insufficient_funds')) return '群組聊天點數不足：每位角色每回合需 3 點，2 位角色需 6 點、3 位需 9 點。系統會優先扣銀幣，不足部分再扣鑽石。請先補充點數。';
  if(message.includes('invalid_message_content')) return '訊息需為 1–2000 字。';
  if(message.includes('authentication_required')||message.includes('JWT')||message.includes('登入狀態')) return '登入狀態已失效，請重新登入後再試。';
  return message||'操作失敗，請稍後再試。';
}
async function signCharacterSnapshotPortraits(members){
  const entries=(members||[]).map(member=>({
    id:member.characterId||member.character_id||'',
    path:member.primaryIllustrationPath||member.imagePath||member.primary_illustration_path||member.image_path||''
  })).filter(entry=>isUuid(entry.id)&&entry.path);
  const unique=[...new Map(entries.map(entry=>[entry.path,entry])).values()];
  if(!unique.length)return new Map();
  const urls=await characterIllustrationSignedUrlManager.getMany(unique.map(entry=>entry.path));
  const result=new Map();
  unique.forEach((entry,index)=>{
    if(urls[index])result.set(entry.id,{src:urls[index],path:entry.path});
  });
  return result;
}
async function groupHydrateListRows(groups){
  const g=groupPrototype,client=window.mySupabase;
  if(!groups.length)return;
  const groupIds=groups.map(group=>group.id);
  const {data:memberRows,error:memberError}=await client.from('chat_group_members')
    .select('group_id,character_id,position,character_snapshot').in('group_id',groupIds).order('position');
  if(memberError)throw memberError;
  const characterIds=[...new Set((memberRows||[]).map(row=>row.character_id).filter(isUuid))];
  const snapshotMembers=(memberRows||[]).map(row=>({
    characterId:row.character_id||row.character_snapshot?.id||'',
    primaryIllustrationPath:row.character_snapshot?.imagePath||row.character_snapshot?.primaryIllustrationPath||
      row.character_snapshot?.primary_illustration_path||row.character_snapshot?.image_path||''
  }));
  let snapshotPortraits=new Map();
  try{snapshotPortraits=await signCharacterSnapshotPortraits(snapshotMembers);}
  catch(error){console.warn('群組快照主立繪簽名網址載入失敗：',error?.message||error);}
  let avatars={};
  if(characterIds.length){
    const {data:characterRows,error:avatarError}=await client.from('characters')
      .select('id,avatar_url').in('id',characterIds);
    if(avatarError)console.warn('讀取群組列表角色頭像失敗：',avatarError.message);
    else avatars=Object.fromEntries((characterRows||[]).map(row=>[row.id,row.avatar_url||'']));
  }
  const missingAvatarIds=characterIds.filter(id=>!safeImage(avatars[id])&&
    !safeImage((memberRows||[]).find(row=>row.character_id===id)?.character_snapshot?.image)&&
    !safeImage(snapshotPortraits.get(id)?.src));
  const primaryAvatarById={};
  if(missingAvatarIds.length){
    try{
      const primaryAssets=await loadCharacterPrimaryIllustrationAssets(missingAvatarIds);
      for(const [characterId,assets] of primaryAssets)if(assets?.primary?.src)primaryAvatarById[characterId]=assets.primary;
    }catch(error){console.warn('群組列表主立繪批次載入失敗：',error?.message||error);}
  }
  for(const row of memberRows||[]){
    const members=g.groupMembers[row.group_id]||=[];
    if(!members.some(member=>member.characterId===row.character_id)){
      const snapshot=row.character_snapshot||{};
      const snapshotPortrait=snapshotPortraits.get(row.character_id);
      members.push({
        characterId:row.character_id||snapshot.id||'',
        name:snapshot.name||'角色',
        avatar_url:snapshot.image||snapshot.avatar_url||snapshot.avatarUrl||snapshotPortrait?.src||
          avatars[row.character_id]||primaryAvatarById[row.character_id]?.src||'',
        primaryIllustrationPath:snapshot.imagePath||snapshot.primaryIllustrationPath||
          snapshot.primary_illustration_path||snapshotPortrait?.path||primaryAvatarById[row.character_id]?.path||'',
        character_snapshot:snapshot
      });
    }
    g.groupMembers[row.group_id]=members;
  }
  // Each RPC accepts at most ten IDs; pinned and regular pages can total twenty.
  for(let i=0;i<groupIds.length;i+=10){
    const {data:previewRows,error:previewError}=await client.rpc(
      'get_my_group_list_previews',
      {p_group_ids:groupIds.slice(i,i+10)}
    );
    if(previewError){
      const message=String(previewError.message||'');
      const missingPreviewRpc=previewError.code==='PGRST202' ||
        (/schema cache/i.test(message) && message.includes('get_my_group_list_previews'));
      if(missingPreviewRpc){
        // Migration 尚未部署時仍顯示群組清單；只暫缺最後訊息預覽，不讓整頁列表失敗。
        console.warn('略過尚未部署的 get_my_group_list_previews RPC；群組仍會正常顯示。',previewError);
        break;
      }
      throw previewError;
    }
    for(const preview of previewRows||[])g.groupPreviews[preview.group_id]=preview;
  }
  try{await loadChatConversationReadStates('group',groupIds,currentUser()?.uid);}
  catch(error){console.warn('群組已讀狀態載入失敗，暫時沿用本機快取：',error?.message||error);}
}
async function groupLoadList(force=false,loadMore=false) {
  const g=groupPrototype;
  groupResetForAccount(currentUser()?.uid||null);
  if(g.loadingGroups||(!force&&!loadMore&&g.groupsLoaded)||(loadMore&&!g.groupListHasMore))return;
  if(force){
    g.groupListObserver?.disconnect();
    g.groups=[];g.groupPreviews={};g.groupMembers={};
    g.groupListOffset=0;g.groupListHasMore=false;g.groupPinnedLoaded=false;g.groupPinnedOffset=0;g.groupsLoaded=false;
  }
  g.loadingGroups=true;g.loadError='';
  if(!window.mySupabase){
    g.groupsLoaded=true;g.loadingGroups=false;g.loadError='Supabase 用戶端尚未載入。';
    refreshChatEntryList();return;
  }
  try{
    const {data:{user},error:authError}=await window.mySupabase.auth.getUser();
    if(authError||!user||user.id!==currentUser()?.uid){
      g.groupsLoaded=true;g.loadingGroups=false;g.loadError='請使用已連結 Supabase 的帳號登入，才能讀取或建立雲端群組。';
      if(route.page==='group'&&!g.active)render();
      refreshChatEntryList();return;
    }
    const client=window.mySupabase,pageSize=window.PoyozzListPagination.pageSize('groupSessions');
    let pinnedRows=[];
    if(g.groupPinnedHasMore!==false){
      const {data:pinnedPage,error:pinnedError}=await client.from('chat_groups')
        .select('id,name,world_background,scene_mode,created_at,updated_at,pinned')
        .eq('pinned',true).is('archived_at',null).is('deleted_at',null)
        .order('updated_at',{ascending:false}).order('id',{ascending:false})
        .range(g.groupPinnedOffset,g.groupPinnedOffset+pageSize);
      if(pinnedError)throw pinnedError;
      const pinnedPageRows=pinnedPage||[];
      g.groupPinnedHasMore=pinnedPageRows.length>pageSize;
      pinnedRows=pinnedPageRows.slice(0,pageSize);
    }
    const {data:pageRows,error:pageError}=await client.from('chat_groups')
      .select('id,name,world_background,scene_mode,created_at,updated_at,pinned')
      .or('pinned.eq.false,pinned.is.null').is('archived_at',null).is('deleted_at',null)
      .order('updated_at',{ascending:false}).order('id',{ascending:false})
      .range(g.groupListOffset,g.groupListOffset+pageSize);
    if(pageError)throw pageError;
    if(user.id!==currentUser()?.uid){groupResetForAccount(currentUser()?.uid||null);return;}
    const deletedGroupIds=readDeletedChatTombstones(user.id).groups;
    const rawCurrentPage=pageRows||[];
    const currentPage=rawCurrentPage.slice(0,pageSize);
    const existingIds=new Set((g.groups||[]).map(group=>group.id));
    const newRows=[...pinnedRows,...currentPage].filter(group=>!deletedGroupIds[group.id]&&!existingIds.has(group.id));
    if(newRows.length){
      await groupHydrateListRows(newRows);
      if(user.id!==currentUser()?.uid){groupResetForAccount(currentUser()?.uid||null);return;}
      g.groups=window.PoyozzListPagination.mergeUnique(g.groups,newRows,group=>group.id);
    }
    g.groupPinnedLoaded=true;
    g.groupPinnedOffset+=pinnedRows.length;
    g.groupListOffset+=currentPage.length;
    g.groupListHasMore=rawCurrentPage.length>pageSize||g.groupPinnedHasMore===true;
    const latestDeletedGroups=readDeletedChatTombstones(user.id).groups;
    g.groups=g.groups.filter(group=>!latestDeletedGroups[group.id]);
    const retainedIds=new Set(g.groups.map(group=>group.id));
    for(const groupId of Object.keys(g.groupPreviews))if(!retainedIds.has(groupId))delete g.groupPreviews[groupId];
    for(const groupId of Object.keys(g.groupMembers))if(!retainedIds.has(groupId))delete g.groupMembers[groupId];
    g.ownerUid=user.id;g.groupsLoaded=true;g.loadingGroups=false;g.loadError='';
  }catch(error){
    g.loadingGroups=false;g.loadError=groupFriendlyError(error)||'讀取群組清單失敗。';
  }
  if(route.page==='group'&&!g.active)render();
  refreshChatEntryList();
  // Cloud read-state hydration can change the cross-device unread badge.
  renderShell();
}
async function groupOpen(groupId) {
  const g=groupPrototype;
  groupResetForAccount(currentUser()?.uid||null);
  const groupListWasLoaded=g.groupsLoaded===true;
  const previousActiveId=g.active?.id||null;
  if(previousActiveId!==groupId){
    g.sending=false;
    if(g.pendingRequest?.groupId!==groupId)g.pendingRequest=null;
  }
  if(!isUuid(groupId)||!window.mySupabase) { g.loading=false;g.openError='群組識別碼無效或 Supabase 尚未載入。';g.failedGroupId=groupId;render();toast(g.openError);return; }
  // Keep the group ID in the URL so rerenders, auth refreshes, and post-send reloads
  // can recover the same group instead of silently falling back to the creation wizard.
  const requestId=g.openRequestId=(g.openRequestId||0)+1;
  groupDiaryCloudReady.delete(groupId);
  g.loading=true;g.formError='';g.openError='';g.failedGroupId=groupId;g.active=null;g.searchJump=false;
  if(route.page!=='group'||route.id!==groupId||route.overlay) go({page:'group',id:groupId});
  else render();
  try {
    const {data:{user},error:authError}=await window.mySupabase.auth.getUser();
    if(authError||!user||user.id!==currentUser()?.uid) throw new Error('請重新登入後再開啟群組。');
    g.ownerUid=user.id;
    let [groupRes,sceneRes,memberRes,messageRes,suggestionRes]=await groupWithTimeout(Promise.all([
      window.mySupabase.from('chat_groups').select('id,name,world_background,scene_mode,player_name,player_persona,world_character_id,background_mode,background_memory_photo_id,story_time,story_location,created_at,updated_at,archived_at').eq('id',groupId).single(),
      window.mySupabase.from('chat_group_scenes').select('id,group_id,name,description,position').eq('group_id',groupId).order('position'),
      window.mySupabase.from('chat_group_members').select('id,group_id,character_id,position,scene_id,character_snapshot,phone_notifications').eq('group_id',groupId).order('position'),
      window.mySupabase.from('chat_group_messages').select('id,group_id,scene_id,turn_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at').eq('group_id',groupId).is('deleted_at',null).order('created_at',{ascending:false}).order('sequence_no',{ascending:false}).order('id',{ascending:false}).limit(window.PoyozzListPagination.pageSize('messages')),
      window.mySupabase.from('chat_group_turns').select('id,status,failure_code,request_content,suggested_replies,created_at').eq('group_id',groupId).order('created_at',{ascending:false}).limit(1).maybeSingle()
    ]),15000,'群組資料讀取逾時，請檢查網路後重試。')
    if(requestId!==g.openRequestId) return;
    // The Preview can be opened before the additive game-clock migration is deployed.
    // Retry the group row without the two optional fields, rather than blocking chat loading.
    if(groupRes.error&&(groupRes.error.code==='42703'||/story_time|story_location/i.test(groupRes.error.message||''))){
      groupRes=await window.mySupabase.from('chat_groups')
        .select('id,name,world_background,scene_mode,player_name,player_persona,world_character_id,background_mode,background_memory_photo_id,created_at,updated_at,archived_at')
        .eq('id',groupId).single();
    }
    const error=groupRes.error||sceneRes.error||memberRes.error||messageRes.error;
    if(error) throw error;
    if(user.id!==currentUser()?.uid) throw new Error('帳號已切換，已停止顯示先前帳號的群組。');
    const group=groupRes.data, scenes=sceneRes.data||[], memberRows=memberRes.data||[];
    if(!group) throw new Error('找不到這個群組，或目前帳號沒有存取權限。');
    if(memberRows.length<1||memberRows.length>3) throw new Error('群組成員資料不完整，請重新整理或重新建立群組。');
    let characterById={};
    const characterIds=memberRows.map(m=>m.character_id).filter(isUuid);
    if(characterIds.length) {
      const characterRes=await window.mySupabase.from('characters').select('id,author_id,avatar_url,phone_settings,visibility,deleted_at').in('id',characterIds);
      if(!characterRes.error) characterById=Object.fromEntries((characterRes.data||[]).map(x=>[x.id,x]));
    }
    const members=memberRows.map(m=>{
      const snapshot=m.character_snapshot||{},characterId=m.character_id||null;
      const snapshotId=snapshot.id||characterId||null,displayId=characterId||snapshotId||m.id;
      const characterRow=characterById[characterId]||{};
      const isCharacterAuthor=characterRow.author_id===currentUser()?.uid;
      const useSnapshotForNonAuthor=!characterRow.id||characterRow.visibility!=='public'||Boolean(characterRow.deleted_at);
      const phoneSettings=useSnapshotForNonAuthor
        ?(snapshot.phoneSettings||snapshot.phone_settings||{})
        :(characterRow.phone_settings||snapshot.phoneSettings||snapshot.phone_settings||{});
      const phoneNotifications=Array.isArray(m.phone_notifications)?m.phone_notifications:[];
      return {...snapshot,id:displayId,characterId,characterSnapshotId:snapshotId,characterSnapshot:snapshot,displayId,
        avatar_url:snapshot.image||snapshot.avatar_url||snapshot.avatarUrl||snapshot.image_url||characterRow.avatar_url||'',
        primaryIllustrationPath:snapshot.imagePath||snapshot.primaryIllustrationPath||snapshot.primary_illustration_path||snapshot.image_path||'',
        phoneNotifications,phoneSettings,useSnapshotForNonAuthor,position:m.position,sceneId:m.scene_id,
        sceneName:scenes.find(s=>s.id===m.scene_id)?.name||'目前場景'};
    });
    groupExpandedMemberId=null;
    const initialMessageRows=messageRes.data||[];
    g.historyHasMore=initialMessageRows.length===window.PoyozzListPagination.pageSize('messages');
    const oldestInitialMessage=initialMessageRows.at(-1);
    g.historyCursor=oldestInitialMessage?{createdAt:oldestInitialMessage.created_at,sequenceNo:oldestInitialMessage.sequence_no,id:oldestInitialMessage.id}:null;
    g.historyLoading=false;g.historyError='';g.historyScrollAnchor=null;
    const messages=[...initialMessageRows].reverse().map(m=>{
      const speakerSnapshot=m.speaker_snapshot||{};
      const member=members.find(x=>x.characterId===m.character_id)||members.find(x=>x.characterSnapshotId===speakerSnapshot.id||x.id===speakerSnapshot.id);
      const scene=scenes.find(x=>x.id===m.scene_id);
      const type=m.speaker_type==='user'?'user':m.speaker_type==='system'?'system':'character';
      const speaker=type==='user'?'你':type==='system'?'系統':(speakerSnapshot.name||member?.name||'角色')+(scene?' · '+scene.name:'');
      return {id:m.id,type,speaker,characterId:m.character_id||null,speakerSnapshot,sceneId:m.scene_id||null,sceneName:scene?.name||'',sequenceNo:m.sequence_no,content:type==='user' && m.content===GROUP_CONTINUE_SENTINEL ? '' : m.content,createdAt:m.created_at};
    });
    const membersNeedingPortraits=members.filter(member=>!safeImage(member.avatar_url)&&isUuid(member.characterId));
    g.active={id:group.id,name:group.name,world:group.world_background,mode:group.scene_mode,playerName:group.player_name||'',playerPersona:group.player_persona||'',worldCharacterId:group.world_character_id||'',backgroundMode:group.background_mode||'avatar',backgroundMemoryPhotoId:group.background_memory_photo_id||null,storyWorldState:{storyTime:group.story_time||'',storyLocation:group.story_location||''},memoryPhotos:[],scenes,members,suggestedReplies:suggestionRes.data?.status==='completed'&&Array.isArray(suggestionRes.data?.suggested_replies)?suggestionRes.data.suggested_replies.slice(0,3):[]};
    const latestReadAt=messages.reduce((latest,message)=>message.type==='character'?Math.max(latest,Date.parse(message.createdAt||'')||0):latest,0);
    await markGroupChatRead(group.id,latestReadAt,user.id);
    g.messages=messages;g.turn=messages.filter(m=>m.type==='user').length;
    if(groupListWasLoaded){
      const existingIndex=g.groups.findIndex(item=>item.id===group.id);
      const listRow={id:group.id,name:group.name,world_background:group.world_background,scene_mode:group.scene_mode,created_at:group.created_at,updated_at:group.updated_at,pinned:existingIndex>=0?g.groups[existingIndex].pinned===true:false};
      if(group.archived_at){
        if(existingIndex>=0)g.groups.splice(existingIndex,1);
        if(g.groupMembers)delete g.groupMembers[group.id];
        if(g.groupPreviews)delete g.groupPreviews[group.id];
      }else{
        if(existingIndex>=0)g.groups[existingIndex]=listRow;else g.groups.unshift(listRow);
        g.groupMembers ||= {};
        g.groupPreviews ||= {};
        g.groupMembers[group.id]=members.map(member=>({characterId:member.characterId,name:member.name,avatar_url:member.avatar_url||member.image||'',primaryIllustrationPath:member.primaryIllustrationPath||'',deletedAt:member.deletedAt||null,character_snapshot:{id:member.characterId,name:member.name,avatar_url:member.avatar_url||member.image||'',primaryIllustrationPath:member.primaryIllustrationPath||'',deletedAt:member.deletedAt||null}}));
        const latestMessage=messages.at(-1);
        if(latestMessage)g.groupPreviews[group.id]={group_id:group.id,content:latestMessage.content||'',created_at:latestMessage.createdAt||'',speaker_type:latestMessage.type==='user'?'user':'character'};
        else delete g.groupPreviews[group.id];
      }
    }
    ensureGroupDiaryMemories();
    const latestGroupTurn=suggestionRes.data||null;
    if(g.pendingRequest?.groupId===group.id&&latestGroupTurn?.status==='completed'&&
      String(latestGroupTurn.request_content||'')===String(g.pendingRequest.content||''))g.pendingRequest=null;
    if(latestGroupTurn?.status==='failed'){
      const failureText=groupTurnFailureMessage({status:'refunded',error:latestGroupTurn.failure_code});
      const failedContent=String(latestGroupTurn.request_content||'').trim();
      g.formError=failureText+(failedContent?' 上次未完成的訊息：「'+failedContent.slice(0,120)+(failedContent.length>120?'…':'')+'」':'');
    }else if(latestGroupTurn?.status==='processing'){
      g.formError='上一個群組回合仍在處理中，請稍後重新開啟確認；暫時不要重複送出相同訊息。';
    }else{
      g.formError='';
    }
    g.sending=false;
    g.loading=false;g.openError='';g.failedGroupId=null;
    // Diary synchronization is non-blocking and remains account/group guarded.
    if(!groupListWasLoaded)g.groupsLoaded=false;
    render();
    // Private primary portraits are signed after the first paint; do not hold the chat
    // open spinner for one to three independent Storage URL requests.
    if(membersNeedingPortraits.length){
      void (async()=>{
        const snapshotPortraits=await signCharacterSnapshotPortraits(membersNeedingPortraits);
        const unresolved=membersNeedingPortraits.filter(member=>!snapshotPortraits.has(member.characterId));
        const assets=unresolved.length
          ? await loadCharacterPrimaryIllustrationAssets(unresolved.map(member=>member.characterId))
          : new Map();
        if(requestId!==g.openRequestId||currentUser()?.uid!==user.id||g.active?.id!==group.id)return;
        for(const member of membersNeedingPortraits){
          const snapshotPortrait=snapshotPortraits.get(member.characterId);
          const primary=snapshotPortrait||assets.get(member.characterId)?.primary;
          if(primary?.src){member.avatar_url=primary.src;member.image=primary.src;member.primaryIllustrationPath=primary.path;}
        }
        if(g.groupMembers)g.groupMembers[group.id]=members.map(member=>({characterId:member.characterId,name:member.name,avatar_url:member.avatar_url||member.image||'',primaryIllustrationPath:member.primaryIllustrationPath||'',character_snapshot:member.characterSnapshot||{}}));
        if(route.page==='group'&&route.id===group.id){
          const input=$('groupMessageInput'),draft=input?.value||'',hadFocus=!!input&&document.activeElement===input;
          renderGroupConversation();
          const nextInput=$('groupMessageInput');
          if(nextInput){nextInput.value=draft;nextInput.style.height='auto';nextInput.style.height=Math.min(nextInput.scrollHeight,144)+'px';if(hadFocus)nextInput.focus();}
        }
      })().catch(error=>console.warn('群組角色頭像批次載入失敗：',error?.message||error));
    }
  } catch(error) {
    if(requestId!==g.openRequestId) return;
    g.loading=false;g.active=null;g.openError=groupFriendlyError(error)||'開啟群組失敗。';g.failedGroupId=groupId;
    console.error('PersonaX 群組載入失敗：',error);
    render();
  }
}
async function groupLoadOlderMessages() {
  const g=groupPrototype,groupId=g.active?.id,uid=currentUser()?.uid;
  if(!groupId||!uid||!window.mySupabase||!g.historyHasMore||g.historyLoading)return;
  const oldestLoaded=(g.messages||[]).find(message=>message?.createdAt);
  const cursor=g.historyCursor||(
    oldestLoaded?{createdAt:oldestLoaded.createdAt,sequenceNo:oldestLoaded.sequenceNo,id:oldestLoaded.id}:null
  );
  if(!cursor){
    g.historyHasMore=false;
    g.historyError='目前無法定位較早的群組訊息，請重新開啟群組後再試。';
    renderGroupConversation();
    return;
  }
  const pane=$('groupMessages');
  if(!pane){
    g.historyError='聊天畫面尚未準備好，請稍後再試。';
    renderGroupConversation();
    return;
  }
  const requestId=g.openRequestId;
  const before=captureChatScrollAnchor(pane);
  g.historyLoading=true;g.historyError='';g.historyScrollAnchor=before;
  renderGroupConversation();
  try {
    const createdAt=String(cursor.createdAt||'');
    const sequenceNo=Number(cursor.sequenceNo);
    const messageId=String(cursor.id||'');
    if(!createdAt||!Number.isFinite(sequenceNo)||!isUuid(messageId))throw new Error('歷史訊息游標無效，請重新開啟群組。');
    const olderFilter='created_at.lt.'+createdAt+',and(created_at.eq.'+createdAt+',sequence_no.lt.'+sequenceNo+'),and(created_at.eq.'+createdAt+',sequence_no.eq.'+sequenceNo+',id.lt.'+messageId+')';
    const {data:rows,error}=await groupWithTimeout(
      window.mySupabase.from('chat_group_messages')
        .select('id,group_id,scene_id,turn_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at')
        .eq('group_id',groupId).is('deleted_at',null).or(olderFilter)
        .order('created_at',{ascending:false}).order('sequence_no',{ascending:false}).order('id',{ascending:false}).limit(window.PoyozzListPagination.pageSize('messages')),
      15000,'較早的群組訊息載入逾時，請稍後重試。'
    );
    if(requestId!==g.openRequestId||g.active?.id!==groupId||currentUser()?.uid!==uid)return;
    if(error)throw error;
    const page=rows||[];
    g.historyHasMore=page.length===window.PoyozzListPagination.pageSize('messages');
    if(page.length){
      const oldest=page.at(-1);
      g.historyCursor={createdAt:oldest.created_at,sequenceNo:oldest.sequence_no,id:oldest.id};
      const members=g.active.members||[],scenes=g.active.scenes||[];
      const mapped=[...page].reverse().map(m=>{
        const speakerSnapshot=m.speaker_snapshot||{};
        const member=members.find(x=>x.characterId===m.character_id)||members.find(x=>x.characterSnapshotId===speakerSnapshot.id||x.id===speakerSnapshot.id);
        const scene=scenes.find(x=>x.id===m.scene_id);
        const type=m.speaker_type==='user'?'user':m.speaker_type==='system'?'system':'character';
        const speaker=type==='user'?'你':type==='system'?'系統':(speakerSnapshot.name||member?.name||'角色')+(scene?' · '+scene.name:'');
        return {id:m.id,type,speaker,characterId:m.character_id||null,speakerSnapshot,sceneId:m.scene_id||null,sceneName:scene?.name||'',sequenceNo:m.sequence_no,content:type==='user'&&m.content===GROUP_CONTINUE_SENTINEL?'':m.content,createdAt:m.created_at};
      });
      const existing=new Set((g.messages||[]).map(message=>message.id));
      g.messages=[...mapped.filter(message=>!existing.has(message.id)),...(g.messages||[])];
    }
    g.historyScrollAnchor=before;
  } catch(error) {
    if(requestId!==g.openRequestId||g.active?.id!==groupId)return;
    g.historyError=groupFriendlyError(error)||'較早的群組訊息載入失敗，請重試。';g.historyScrollAnchor=before;
  } finally {
    if(requestId===g.openRequestId&&g.active?.id===groupId){
      g.historyLoading=false;
      renderGroupConversation();
    }
  }
}

async function openGroupBackgroundSettings() {
  const group=groupPrototype.active,client=window.mySupabase;
  if(!group||!client)return;
  try {
    const {data:{user},error:authError}=await client.auth.getUser();
    if(authError||!user||user.id!==currentUser()?.uid)throw new Error('登入狀態已失效，請重新登入。');
    const {data,error}=await client.from('chat_memory_photos')
      .select('id,owner_id,chat_type,group_id,storage_path,caption,created_at,expires_at')
      .eq('owner_id',user.id).eq('chat_type','group').eq('group_id',group.id)
      .eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString())
      .order('created_at',{ascending:false}).limit(window.PoyozzListPagination.pageSize('memoryPhotos'));
    if(error)throw error;
    const photoRows=data||[];let signedUrls=[];
    try{signedUrls=await memoryPhotoSignedUrlManager.getMany(photoRows.map(photo=>user.id+':'+photo.storage_path),{context:{uid:user.id}});}
    catch(error){console.warn('群組背景相片簽名網址批次載入失敗',error?.message);}
    group.memoryPhotos=photoRows.map((photo,index)=>({...photo,image_url:signedUrls[index]||''}));
    const photos=group.memoryPhotos,mode=group.backgroundMode||'avatar';
    showDialog('群組聊天背景',
      '<div class="stack">'+
      '<label class="field"><span>聊天背景</span><select id="groupBackgroundSetting">'+
      '<option value="avatar" '+(mode==='avatar'?'selected':'')+'>角色頭像（每 8 秒輪播）</option>'+
      '<option value="memory" '+(mode==='memory'?'selected':'')+(photos.length?'':' disabled')+'>群組回憶相片</option>'+
      '<option value="none" '+(mode==='none'?'selected':'')+'>無背景</option></select></label>'+
      '<label class="field"><span>選擇群組回憶相片</span><select id="groupMemoryPhotoSetting" '+(photos.length?'':'disabled')+'>'+
      (photos.map(photo=>'<option value="'+e(photo.id)+'" '+(photo.id===group.backgroundMemoryPhotoId?'selected':'')+'>'+e(photo.caption||'回憶相片')+'</option>').join('')||'<option value="">尚無群組回憶相片</option>')+
      '</select><small class="muted">只列出這個群組的有效相片；單人聊天的相片不會混入。</small></label>'+
      '<button type="button" data-action="group-album-open">管理群組回憶相簿／新增相片</button>'+
      '<button type="button" class="primary" style="width:100%" data-action="group-background-save">儲存聊天背景</button>'+
      '<p class="small muted">回憶相片上傳後可保存一年；相片刪除或到期後，背景應回到無背景。</p></div>');
  } catch(error) {
    console.error('載入群組背景設定失敗',error);
    toast(groupFriendlyError(error)||'載入群組背景設定失敗。');
  }
}
function renderGroupConversation() {
  const g=groupPrototype, group=g.active;
  if(!group) return;
  const avatarURL=value=>{const url=String(value||'').trim();return (/^https?:\/\//i.test(url)||/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(url))?url:'';};
  const memberAvatars=group.members.map(m=>{
    const characterId=String(m.characterId||m.id||'');
    const canLink=isUuid(characterId)&&!characterId.startsWith('seed-');
    const offline=Boolean(m.deletedAt||m.deleted_at||m.characterSnapshot?.deletedAt||m.character_snapshot?.deletedAt);
    const portrait='<span class="character-avatar-status '+(offline?'is-offline':'')+'" title="'+e((m.name||'角色')+(offline?'｜離線／已下架':'｜公開中'))+'">'+
      characterAvatarMarkup(m)+
      '<span class="character-status-dot" title="'+(offline?'離線／已下架':'公開中')+'"></span></span>';
    return canLink
      ? '<button type="button" class="group-member-avatar-link" data-action="group-member-detail" data-id="'+e(characterId)+'" aria-label="查看角色 '+e(m.name||'角色')+' 的角色卡" title="查看 '+e(m.name||'角色')+' 的角色卡">'+portrait+'</button>'
      : portrait;
  }).join('');
  const roleplayRoles=group.members.map(member=>({
    id:member.characterId || member.id,
    name:member.name,
    image:member.avatar_url || member.image || ''
  }));
  const initialScene=(group.scenes||[]).find(x=>Number(x.position||1)===1)||(group.scenes||[])[0];
  const initialOpening=String(initialScene?.description||'').trim();
  // The scene opening is independent of paginated chat_group_messages.
  // Show it only after every older message page has been exhausted.
  const initialOpeningRow=initialOpening && !g.historyHasMore
    ? '<div class="message group-opening-message"><div class="message-content">'+renderGroupOpeningContent(initialOpening,roleplayRoles)+'</div></div>'
    : '';
  const groupHistoryControl=(g.searchJump||g.historyHasMore||g.historyLoading||g.historyError)
    ? '<div class="chat-history-control">'+
      (g.searchJump?'<button type="button" class="ghost small" data-chat-search-return-latest="group">返回最新訊息</button>':'')+
      (g.historyLoading?'<span class="small muted" role="status">正在載入聊天紀錄…</span>':'')+
      (g.historyError?'<span class="small muted" role="status">'+e(g.historyError)+'</span> <button type="button" class="primary small history-load-button" data-chat-history-action="older">重試載入較早訊息</button>':'')+
      (!g.historyLoading&&!g.historyError&&g.historyHasMore?'<button type="button" class="primary small history-load-button" data-chat-history-action="older">載入更早的訊息</button>':'')+
      '</div>'
    : '';
  const messageRows=groupHistoryControl+initialOpeningRow+g.messages.map(m=>{
    const member=group.members.find(x=>m.characterId&&x.characterId===m.characterId) ||
      group.members.find(x=>m.speaker===x.name || String(m.speaker||'').startsWith((x.name||'')+' · '));
    const avatar=avatarURL(member?.avatar_url || member?.image);
    const isUser=m.type==='user', isSystem=m.type==='system';
    if (isUser && !String(m.content || '').trim()) return '';
    const who=isUser?'你':isSystem?'系統':(member?.name||m.speaker||'角色');
    // Group replies use m.content (not m.text), so they must be parsed here separately.
    // Otherwise “夜辰：...” stays plain text and never renders the character portrait.
    const displayContent=replaceRoleplayVariables(m.content || '',group.playerName || state.account?.nickname || '你',member?.name || '角色');
    const segments=!isSystem ? parseRoleplaySegments(displayContent,roleplayRoles,{isUser,allowUnknownSpeakers:!isUser&&!isSystem,playerNames:currentPlayerSpeakerNames()}) : [];
    const hasSpeaker=segments.some(segment=>segment.kind==='character'||segment.kind==='temporary');
    const summonedByPlayer=isUser && segments.some(segment=>segment.kind==='character');
    // Match single chat: player identity is rendered only inside roleplay segments when needed.
    const outerAvatar=isSystem ? '<span class="avatar avatar-fallback">系</span>' : '';
    const bodyHTML=hasSpeaker
      ? '<div class="roleplay-segments">'+segments.map(segment=>roleplaySegmentHTML(segment,{summonedByPlayer})).join('')+'</div>'
      : (!isSystem)
        ? '<div class="roleplay-segments">'+segments.map(segment=>roleplaySegmentHTML(segment)).join('')+'</div>'
        : '<div class="message-name">'+e(who)+'</div><div class="bubble">'+e(displayContent)+'</div>';
    const actionableGroupMessage=!isSystem&&['user','character'].includes(m.type);
    const latestEditableGroupMessage = actionableGroupMessage &&
      isLatestEditableChatMessage(g.messages,m,'type',['user','character'],g.searchJump);
    const actionButtons = actionableGroupMessage ? renderMessageActionBar({
      id:m.id,
      copyAction:'copy-group-message',
      deleteAction:'delete-group-message',
      reportKind:m.type==='character'?'AI訊息':'',
      editAction:'edit-group-message',
      canEdit:latestEditableGroupMessage
    }) : '';
    return '<div class="message '+(isUser?'user':'')+(hasSpeaker?' roleplay-prefixed-message':'')+'" data-message="'+e(m.id)+'">'+outerAvatar+
      '<div class="message-content">'+bodyHTML+actionButtons+'</div></div>';
  }).join('') || '<div class="empty">這段群組對話還沒有訊息，輸入第一句話開始故事。</div>';
  const typingHTML=g.sending?conversationTypingIndicatorHTML():'';
  const sceneNames=(group.scenes||[]).map(x=>x.name).filter(Boolean).join('、');
  $('view').innerHTML=`
    <div class="chat-layout ${hideList?'hide-list':''}">
      ${chatListHTML()}
      <section class="panel chat-main">
        <div class="chat-heading">
          <div class="row between">
            <div class="row grow" style="gap:7px;min-width:0">
              ${chatSidebarToggleButton('group-return-list')}
              <div class="row" style="gap:3px;flex:0 0 auto">${memberAvatars}</div>
              <div class="grow" style="min-width:0"><div class="chat-name ellipsis">${e(group.name)}</div><div class="small muted ellipsis">${group.members.length} 名角色 · ${e(sceneNames||'共同場景')}</div></div>
            </div>
            <div class="row" style="gap:1px">
              <button class="ghost" data-action="chat-overlay" data-kind="search" aria-label="搜尋過往聊天記錄">${ICON.search}</button>
              <button class="ghost" data-action="phone-open" aria-label="角色手機" title="角色手機">${ICON.phone}</button>
              <span class="memory-photo-album-anchor"><button class="ghost" data-action="chat-overlay" data-kind="album" aria-label="回憶相簿">${ICON.album}</button></span>
              <button class="ghost" data-action="chat-settings-menu" aria-label="聊天功能選單" title="聊天功能選單">${ICON.menu}</button>
            </div>
          </div>
        </div>
        <div class="messages" id="groupMessages">${messageRows}${typingHTML}</div>
        <form class="composer" data-form="group-message">
          ${conversationSuggestionsHTML({
            suggestions:groupPrototype.active?.suggestions!==false,
            hasUserMessageOverride:g.turn>0,
            messages:g.turn>0?[{role:'user'},{role:'assistant',suggestedReplies:group.suggestedReplies||[]}]:[],
            suggestedReplies:group.suggestedReplies||[]
          })}
          <div class="composer-input-row">
            <textarea id="groupMessageInput" name="text" maxlength="1000" rows="1" placeholder="留空發送，角色會繼續說下去" aria-label="輸入群組訊息" ${g.sending?'disabled':''}>${e(g.pendingRequest?.groupId===group.id && g.pendingRequest.content!==GROUP_CONTINUE_SENTINEL?g.pendingRequest.content:'')}</textarea>
          </div>
          <div class="composer-bottom-row">
            <div class="composer-bottom-left">
              <button type="button" class="composer-icon-button" data-action="toggle-chat-tools" aria-label="展開聊天功能" aria-expanded="false" title="更多功能">${ICON.plus}</button>
              <div class="chat-tools hidden" id="groupChatTools">
                <button type="button" data-action="memory-photo-capture" data-chat-type="group" data-chat-id="${e(group.id)}" data-roles="${e(JSON.stringify((group.members||[]).map(member=>({id:member.characterId||member.id,name:member.name,image:member.avatar_url||member.image||"",appearance:member.appearance||member.intro||""}))))}" data-user-avatar="${e(state.account?.avatar||"")}">📷 拍照</button>
                <button type="button" data-action="suggestions" aria-label="切換建議回覆" aria-pressed="${groupPrototype.active?.suggestions !== false ? 'true' : 'false'}"><span>建議回覆</span><span class="suggestion-toggle-track" aria-hidden="true"><span class="suggestion-toggle-thumb"></span></span><span class="suggestion-toggle-state">${groupPrototype.active?.suggestions !== false ? 'ON' : 'OFF'}</span></button>
              </div>
            </div>
            <div class="composer-bottom-right">
              <button type="button" class="composer-cost wallet-cost-button" data-action="wallet-cost-details" aria-label="查看本次預計扣款與持有資源" title="查看本次預計扣款與持有資源">${walletCostPreviewHTML(Math.max(1,(group.members||[]).length)*3)}</button>
              <button class="primary composer-send" type="button" data-action="group-send" aria-label="${g.sending?'停止生成':'送出群組訊息'}" title="${g.sending?'停止生成':'送出訊息'}" ${g.sending?'disabled':''}>${g.sending?'<span aria-hidden="true">■</span>':ICON.send}</button>
            </div>
          </div>
          <div class="small muted" role="status" aria-live="polite">${e(g.formError||'')}</div>
        </form>
      </section>
    </div>`;
  if (route.chatOverlay) renderGroupChatOverlay(route.chatOverlay);
  applyGroupChatBackground();
  window.PoyozzChatRenderLifecycle?.run('afterGroupConversation', { group, panel: $('view').querySelector('.chat-main') });
  // Keep the newest group messages in view when opening or re-rendering the chat.
  const groupMessages=$('groupMessages');
  if(groupMessages) {
    const anchor=g.historyScrollAnchor;
    g.historyScrollAnchor=null;
    if(anchor){
      const restore=()=>{if(groupMessages.isConnected&&route.page==='group'&&route.id===group.id&&groupPrototype.active?.id===group.id){restoreChatScrollAnchor(groupMessages,anchor);}};
      requestAnimationFrame(restore);
    }else if(!g.searchJump){
      const scrollToLatest=()=>{
        if(groupMessages.isConnected&&route.page==='group'&&route.id===group.id&&groupPrototype.active?.id===group.id&&!groupPrototype.historyLoading&&!groupPrototype.searchJump){
          groupMessages.scrollTop=groupMessages.scrollHeight;
        }
      };
      requestAnimationFrame(()=>{scrollToLatest();requestAnimationFrame(scrollToLatest);});
      setTimeout(scrollToLatest,80);
    }
  }
}
let groupBackgroundTimer=null;
function applyGroupChatBackground() {
  if(groupBackgroundTimer){clearInterval(groupBackgroundTimer);groupBackgroundTimer=null;}
  const group=groupPrototype.active,panel=$('view').querySelector('.chat-main');
  if(!group||!panel||route.page!=='group')return;
  const safeURL=value=>{const url=String(value||'').trim();return (/^https?:\/\//i.test(url)||/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(url))?url:'';};
  const mode=group.backgroundMode||'avatar';
  if(mode==='none'){panel.style.setProperty('--chat-photo','none');return;}
  if(mode==='memory'){
    const photo=(group.memoryPhotos||[]).find(p=>p.id===group.backgroundMemoryPhotoId);
    const url=safeURL(photo?.image_url);
    panel.style.setProperty('--chat-photo',url?'url('+JSON.stringify(url)+')':'none');return;
  }
  const members=group.members||[];let index=0;
  const setAvatar=()=>{if(!members.length){panel.style.setProperty('--chat-photo','none');return;}const member=members[index%members.length];const url=safeURL(member?.avatar_url||member?.character_snapshot?.avatar_url||member?.character_snapshot?.image||member?.image||member?.avatar);panel.style.setProperty('--chat-photo',url?'url('+JSON.stringify(url)+')':'none');index=(index+1)%members.length;};
  setAvatar();if(members.length>1)groupBackgroundTimer=setInterval(setAvatar,8000);
}

let chatBackgroundDraft=null;
function chatSettingsContext(isGroup){
  if(isGroup){const group=groupPrototype.active;return group?{isGroup:true,group,key:'group:'+group.id,id:group.id}:null;}
  const session=currentSession();return session?{isGroup:false,session,key:'single:'+session.id,id:session.id}:null;
}
function setChatOverlayRoute(next){
  route=next;
  const depth=history.state?.personax?history.state.depth:0;
  history.replaceState({personax:true,depth,route:next},'',routeURL(next));
  render();
  window.scrollTo(0,0);
}
function loadEncounterMemoryList(panel,session){
  const list=panel.querySelector('#encounterMemoryList');
  if(!list||!session?.encounterMode)return;
  const client=window.mySupabase;
  const uid=currentUser()?.uid;
  if(!client||!uid){list.innerHTML='<div class="empty">請先登入，才能查看你的相遇日記。</div>';return;}
  const pager=window.PoyozzListPagination.createState('encounterMemories');
  // Both Encounter views use the same session query and player-message eligibility rules.
  pager.historyPerson={id:session.characterId,encounterHistoryCloud:[],encounterHistoryOffset:0,encounterHistoryHasMore:true};
  pager.renderedCount=0;
  list._encounterPager=pager;
  if(!list.dataset.paginationBound){
    list.dataset.paginationBound='true';
    list.addEventListener('click',event=>{
      const retry=event.target.closest('[data-action="encounter-memory-retry"]');
      if(retry&&list._encounterPager)void loadEncounterMemoryPage(list,session,list._encounterPager);
    });
  }
  list.innerHTML='<div class="empty">正在整理你們的相遇日記…</div>';
  void loadEncounterMemoryPage(list,session,pager);
}
async function loadEncounterMemoryPage(list,session,pager){
  if(!list?.isConnected||pager.loading||(!pager.hasMore&&pager.renderedCount>0))return;
  const client=window.mySupabase,uid=currentUser()?.uid;
  if(!client||!uid||session?.cloudOwnerUid!==uid)return;
  pager.loading=true;
  try{
    if(typeof window.PoyozzEncounterHistory?.loadCloudHistory!=='function') {
      await loadRuntimeModule('./encounter-history.js');
    }
    const historyApi=window.PoyozzEncounterHistory;
    if(!historyApi?.loadCloudHistory)throw new Error('相遇紀錄模組尚未載入，請稍後重試。');
    const person=pager.historyPerson;
    const append=person.encounterHistoryLoaded===true;
    await historyApi.loadCloudHistory(person,currentUser,client,{append});
    if(!list.isConnected||currentUser()?.uid!==uid)return;
    const records=person.encounterHistoryCloud||[];
    const newRecords=records.slice(pager.renderedCount);
    const placeNames={airport:'機場',commercial:'商業大樓','night-bar':'夜間酒吧','live-house':'Live House／音樂酒吧',apartment:'308 公寓','department-store':'百貨公司',bookstore:'書店',cafe:'咖啡廳',park:'中央公園','shopping-street':'商店街','night-market':'夜市',restaurant:'餐廳',university:'大學',hospital:'醫院',gym:'健身房',cinema:'電影院',museum:'博物館',hotel:'飯店','train-station':'車站',library:'圖書館',theater:'劇院','art-gallery':'藝廊','community-center':'社區中心','music-studio':'音樂工作室',bakery:'麵包店','coworking-space':'共享辦公室'};
    const cards=newRecords.map(record=>{
      const at=record.startedAt||Date.now();
      const date=new Date(at).toLocaleString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
      const place=record.encounterPlace?(placeNames[record.encounterPlace]||record.encounterPlace):'地點資料未保存';
      const preview=historyApi.previewText(record);
      return '<button type="button" class="archive-card encounter-memory-card" data-action="encounter-memory-open" data-id="'+e(record.id)+'" data-place="'+e(place)+'"><span class="row between" style="gap:8px"><strong>相遇 · '+e(date)+'</strong><span class="small muted">相遇紀錄</span></span><span class="small muted encounter-memory-place">📍 '+e(place)+'</span><p class="encounter-memory-excerpt">'+e(preview)+(preview.length>=50?'…':'')+'</p><span class="small muted">點擊查看完整對話　›</span></button>';
    });
    pager.renderedCount=records.length;
    pager.hasMore=person.encounterHistoryHasMore===true;
    const markup=cards.join('');
    const empty=list.querySelector('.empty');
    if(empty)empty.remove();
    if(markup)list.insertAdjacentHTML('beforeend',markup);
    list.querySelector('[data-encounter-memory-sentinel]')?.remove();
    pager.observer?.disconnect();
    if(pager.hasMore){
      const sentinel=document.createElement('div');
      sentinel.dataset.encounterMemorySentinel='true';
      sentinel.className='small muted';
      sentinel.style.cssText='padding:12px;text-align:center';
      sentinel.textContent='繼續往下滑動，載入更早的相遇…';
      list.appendChild(sentinel);
      pager.observer=window.PoyozzListPagination.observeEnd(sentinel,()=>void loadEncounterMemoryPage(list,session,pager));
    }
    if(!list.querySelector('.encounter-memory-card')&&!pager.hasMore){
      list.innerHTML='<div class="empty"><p>這裡收藏你與'+e(sessionCharacter(session)?.name||'角色')+'的過往相遇</p><strong>你們的相遇，正等待被收藏</strong><p>完成相遇對話後，紀錄會同步顯示於相遇日記與相遇紀錄。</p></div>';
    }
  }catch(error){
    console.error('載入相遇日記失敗：',error);
    if(list.isConnected){
      list.querySelector('[data-encounter-memory-sentinel]')?.remove();
      list.insertAdjacentHTML('beforeend','<div class="empty">'+e(error?.message||'相遇日記載入失敗，請稍後重試。')+'<div style="margin-top:10px"><button type="button" data-action="encounter-memory-retry">重試</button></div></div>');
    }
  }finally{
    pager.loading=false;
  }
}
let encounterMemoryDetailPager=null;
function renderEncounterMemoryDetailDialog(){
  const pager=encounterMemoryDetailPager;
  if(!pager)return;
  const entries=pager.source==='diary'?(pager.entries||[]):(pager.messages||[]);
  const body=entries.map(entry=>{
    const isDiary=pager.source==='diary';
    const displayText=isDiary?entry.summary:encounterDiaryDisplayText(entry.content||'');
    const speaker=isDiary?'相遇摘要':entry.role==='user'?'你':pager.characterName;
    const stamp=(isDiary?entry.occurred_at:entry.created_at)?new Date(isDiary?entry.occurred_at:entry.created_at).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
    return '<article class="encounter-memory-message"><div class="row between"><strong>'+e(speaker)+'</strong><span class="small muted">'+e(stamp)+'</span></div><p>'+e(displayText)+'</p></article>';
  }).join('');
  const sentinel=pager.hasMore
    ?'<div data-encounter-memory-detail-sentinel="true" class="small muted" style="padding:12px;text-align:center">'+(pager.loading?'正在載入更早的紀錄…':'繼續往下滑動，載入更早的紀錄…')+'</div>'
    :'';
  const modal=$('modal');
  const previousScroll=modal?.scrollTop||0;
  showDialog('相遇日記','<div class="small muted encounter-memory-detail-place">📍 相遇地點：'+e(pager.placeLabel)+'</div><div class="encounter-memory-detail">'+(body||'<p class="muted">目前沒有可顯示的詳細對話內容。</p>')+sentinel+'</div>');
  const updatedModal=$('modal');
  if(updatedModal)updatedModal.scrollTop=previousScroll;
  pager.observer?.disconnect();
  const nextSentinel=updatedModal?.querySelector('[data-encounter-memory-detail-sentinel]');
  if(nextSentinel&&pager.hasMore){
    pager.observer=window.PoyozzListPagination.observeEnd(nextSentinel,()=>void loadEncounterMemoryDetailOlder(),{root:updatedModal,rootMargin:'180px 0px'});
  }
}
async function loadEncounterMemoryDetailOlder(){
  const pager=encounterMemoryDetailPager;
  const client=window.mySupabase,uid=currentUser()?.uid;
  if(!pager||pager.loading||!pager.hasMore||!pager.cursor||uid!==pager.uid||!client||!$('modal')?.open)return;
  pager.loading=true;renderEncounterMemoryDetailDialog();
  try{
    const {data:{user},error:authError}=await client.auth.getUser();
    if(authError||!user||user.id!==uid)throw new Error('登入狀態已失效，請重新登入。');
    const {data:ownedSession,error:sessionError}=await client.from('chat_sessions')
      .select('id,user_id,character_id,chat_mode,deleted_at').eq('id',pager.sessionId)
      .eq('user_id',uid).eq('character_id',pager.characterId).is('deleted_at',null)
      .or('chat_mode.eq.encounter,session_data->>encounterMode.eq.true').maybeSingle();
    if(sessionError)throw sessionError;
    if(!ownedSession)throw new Error('無法讀取這段相遇日記。');
    const pageSize=10;
    const cursor=pager.cursor;
    if(pager.source==='diary'){
      const {data:rows,error}=await client.from('encounter_diary')
        .select('id,summary,occurred_at').eq('user_id',uid).eq('character_id',pager.characterId)
        .eq('metadata->>session_id',pager.sessionId)
        .or('occurred_at.lt.'+cursor.occurred_at+',and(occurred_at.eq.'+cursor.occurred_at+',id.lt.'+cursor.id+')')
        .order('occurred_at',{ascending:false}).order('id',{ascending:false}).limit(pageSize);
      if(error)throw error;
      const descendingRows=Array.isArray(rows)?rows:[];
      const olderRows=[...descendingRows].reverse();
      if(currentUser()?.uid!==uid||encounterMemoryDetailPager!==pager)return;
      pager.entries=window.PoyozzListPagination.mergeUnique(olderRows,pager.entries,row=>row.id);
      pager.cursor=descendingRows.length?descendingRows[descendingRows.length-1]:pager.cursor;
      pager.hasMore=descendingRows.length===pageSize;
    }else{
      const {data:rows,error}=await client.from('chat_messages')
        .select('id,role,content,created_at').eq('session_id',pager.sessionId)
        .is('deleted_at',null)
        .or('created_at.lt.'+cursor.created_at+',and(created_at.eq.'+cursor.created_at+',id.lt.'+cursor.id+')')
        .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(pageSize);
      if(error)throw error;
      const descendingRows=Array.isArray(rows)?rows:[];
      const olderRows=[...descendingRows].reverse();
      if(currentUser()?.uid!==uid||encounterMemoryDetailPager!==pager)return;
      pager.messages=window.PoyozzListPagination.mergeUnique(olderRows,pager.messages,message=>message.id);
      pager.cursor=descendingRows.length?descendingRows[descendingRows.length-1]:pager.cursor;
      pager.hasMore=descendingRows.length===pageSize;
    }
  }catch(error){
    console.error('載入更早的相遇日記失敗：',error);
    toast(error?.message||'載入更早的相遇日記失敗，請稍後重試。');
  }finally{
    pager.loading=false;
    if(encounterMemoryDetailPager===pager&&$('modal')?.open)renderEncounterMemoryDetailDialog();
  }
}
async function openEncounterMemoryDetail(button){
  const session=currentSession();
  const client=window.mySupabase,uid=currentUser()?.uid;
  if(!session?.encounterMode||!client||!uid){toast('請從相遇模式登入後查看回憶。');return;}
  const sessionId=button.dataset.id;
  const memoryId=button.dataset.memoryId;
  try{
    const {data:{user},error:authError}=await client.auth.getUser();
    if(authError||!user||user.id!==uid||session.cloudOwnerUid!==uid)throw new Error('登入狀態已失效，請重新登入。');
    let messages=[];
    let hasMoreMessages=false;
    let messageCursor=null;
    if(isUuid(sessionId)){
      const {data:ownedSession,error:sessionError}=await client.from('chat_sessions')
        .select('id,user_id,character_id,chat_mode,encounter_mode:session_data->>encounterMode').eq('id',sessionId)
        .eq('user_id',uid).eq('character_id',session.characterId)
        .or('chat_mode.eq.encounter,session_data->>encounterMode.eq.true').maybeSingle();
      if(sessionError)throw sessionError;
      if(ownedSession){
        const pageSize=10;
        const {data:messageRows,error:messageError}=await client.from('chat_messages')
          .select('id,role,content,created_at').eq('session_id',sessionId)
          .is('deleted_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(pageSize);
        if(messageError)throw messageError;
        const descendingRows=Array.isArray(messageRows)?messageRows:[];
        messages=[...descendingRows].reverse();
        hasMoreMessages=descendingRows.length===pageSize;
        messageCursor=descendingRows.length?descendingRows[descendingRows.length-1]:null;
      }
    }
    const placeLabel=String(button.dataset.place||'地點資料未保存');
    if(messages.length){
      encounterMemoryDetailPager=window.PoyozzListPagination.createState('messages',{
        uid,sessionId,characterId:session.characterId,
        characterName:sessionCharacter(session)?.name||'角色',
        placeLabel,messages,hasMore:hasMoreMessages,cursor:messageCursor
      });
      renderEncounterMemoryDetailDialog();
      return;
    }
    let query=client.from('encounter_diary').select('id,summary,occurred_at')
      .eq('user_id',uid).eq('character_id',session.characterId);
    if(isUuid(sessionId))query=query.eq('metadata->>session_id',sessionId);
    else if(isUuid(memoryId))query=query.eq('id',memoryId);
    query=query.order('occurred_at',{ascending:false}).order('id',{ascending:false}).limit(10);
    const {data:diaries,error:diaryError}=await query;
    if(diaryError)throw diaryError;
    const descendingDiaries=Array.isArray(diaries)?diaries:[];
    if(isUuid(sessionId)){
      encounterMemoryDetailPager={
        source:'diary',uid,sessionId,characterId:session.characterId,
        placeLabel,entries:[...descendingDiaries].reverse(),
        hasMore:descendingDiaries.length===10,
        cursor:descendingDiaries.length?descendingDiaries[descendingDiaries.length-1]:null,
        loading:false
      };
      renderEncounterMemoryDetailDialog();
      return;
    }
    const body=[...descendingDiaries].reverse().map(row=>'<article class="encounter-memory-message"><div class="small muted">'+e(new Date(row.occurred_at||Date.now()).toLocaleString('zh-TW'))+'</div><p>'+e(row.summary||'')+'</p></article>').join('');
    encounterMemoryDetailPager=null;
    showDialog('相遇日記','<div class="small muted encounter-memory-detail-place">📍 相遇地點：'+e(placeLabel)+'</div><div class="encounter-memory-detail">'+(body||'<p class="muted">目前沒有可顯示的詳細對話內容。</p>')+'</div>');
  }catch(error){
    console.error('讀取相遇日記詳細內容失敗：',error);
    toast(error?.message||'相遇日記詳細內容載入失敗，請稍後重試。');
  }
}
function renderChatSettingsOverlay(panel,isGroup,kind){
  const ctx=chatSettingsContext(isGroup);if(!ctx||!panel)return;
  if(kind==='delete-confirm'){
    panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="刪除對話確認"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-back" aria-label="返回" title="返回">'+ICON.back+'</button><h2>刪除對話</h2></div><p>確定刪除此對話與回憶，刪除後無法復原哦。</p><div class="chat-settings-save-row"><button type="button" data-action="chat-settings-back">取消</button><button type="button" class="danger" data-action="'+(ctx.isGroup?'group-delete-confirm':'remove-session')+'" data-id="'+e(ctx.id)+'">確認刪除</button></div></section>');
    return;
  }
  if(kind==='manage-conversation'){
    if(ctx.isGroup)return;
    const isEncounter=!!ctx.session.encounterMode;
    if(isEncounter){
      panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="相遇日記"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-back" aria-label="返回聊天功能" title="返回聊天功能">'+ICON.back+'</button><h2>相遇日記</h2></div><p class="small muted">這裡收藏你與 '+e(sessionCharacter(ctx.session)?.name||'角色')+' 的過往相遇。每段相遇依時間整理，點選摘要即可閱讀完整對話；內容只屬於你，不會與故事模式記憶混合。</p><div id="encounterMemoryList" class="stack encounter-memory-list"><div class="empty">正在整理你們的相遇日記…</div></div></section>');
      void loadEncounterMemoryList(panel,ctx.session);
      return;
    }
    const archives=Object.values(state.sessions).filter(item=>item.characterId===ctx.session.characterId&&item.archived&&!isEncounterChatSession(item)).sort((a,b)=>(b.archivedAt||0)-(a.archivedAt||0));
    const archiveCards=archives.map(item=>{
      const messageCount=(item.messages||[]).filter(message=>message.role==='user'&&String(message.text||message.content||'').trim()).length;
      return '<article class="archive-card"><strong>'+e(item.name||sessionTitle(item))+'</strong><p class="small muted" style="margin:8px 0">'+e(timeText(item.archivedAt||item.startedAt))+'<br>玩家訊息 '+messageCount+' 筆 · 日記 '+item.memories.length+' 筆 · 相片 '+item.album.length+' 張</p><div class="row wrap"><button data-action="view-archive" data-id="'+e(item.id)+'">查看回憶</button><button data-action="resume-archive" data-id="'+e(item.id)+'">繼續聊天</button><button data-action="rename-archive" data-id="'+e(item.id)+'">編輯檔名</button></div></article>';
    }).join('');
    panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="管理對話"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-back" aria-label="返回聊天功能" title="返回聊天功能">'+ICON.back+'</button><h2>管理對話</h2></div><p class="small muted">開始新對話後，舊劇情會封存於下方；切換歷史時，當前對話會先封存。</p><div class="stack"><button type="button" class="primary" data-action="new-conversation" data-id="'+e(ctx.id)+'">開始新對話</button></div><h3 style="margin:18px 0 8px">舊的回憶</h3><div class="stack">'+(archiveCards||'<div class="empty">尚無封存對話；開始新對話後，舊劇情會顯示在這裡。</div>')+'</div></section>');
    return;
  }
  if(kind==='settings'){
    const encounterMode=!isGroup&&!!ctx.session.encounterMode;
    const items=encounterMode
      ?[['encounter-record','相遇日記','查看這個角色過往的相遇摘要，點選即可閱讀完整內容'],['persona','人設管理','設定此角色所有相遇共用的人設'],['encounter-dialogues','本次對話','查看目前這次相遇的完整對話'],]
      :[...(isGroup?[['group-info','群組資訊','群組成員、世界背景與場景']]:[]),['diary','甜蜜日記','回憶摘要與長期保存'],['background','聊天背景','無背景、角色圖片或回憶相片'],[isGroup?'group-persona':'persona','人設管理',isGroup?'管理並套用這個群組的玩家人設':'管理目前聊天使用的人設'],...(!isGroup?[['manage-conversation','管理對話','開始新對話或切換舊的回憶']]:[]),['delete','刪除對話','刪除這段對話與回憶']];
    panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="聊天功能選單"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-close" aria-label="返回聊天" title="返回聊天">'+ICON.back+'</button><h2>聊天功能</h2></div><div class="stack chat-settings-options">'+items.map(([action,title,desc])=>'<button type="button" class="profile-setting" data-action="chat-settings-option" data-option="'+e(action)+'"><span><strong>'+e(title)+'</strong><small>'+e(desc)+'</small></span><span>›</span></button>').join('')+'</div></section>');
    return;
  }
  const savedMode=ctx.isGroup?(ctx.group.backgroundMode||'avatar'):(String(ctx.session.background||'').startsWith('memory-photo:')?'memory':ctx.session.background==='none'?'none':'avatar');
  const savedPhotoId=ctx.isGroup?(ctx.group.backgroundMemoryPhotoId||''):(String(ctx.session.background||'').startsWith('memory-photo:')?ctx.session.background.slice('memory-photo:'.length):'');
  if(!chatBackgroundDraft||chatBackgroundDraft.key!==ctx.key)chatBackgroundDraft={key:ctx.key,isGroup,mode:savedMode,photoId:savedPhotoId,photos:[],loaded:false,loading:false};
  const draft=chatBackgroundDraft;
  const modeButton=(value,label,desc)=>'<button type="button" class="memory-item chat-background-mode '+(draft.mode===value?'is-selected':'')+'" data-action="chat-background-mode" data-value="'+value+'" aria-pressed="'+(draft.mode===value?'true':'false')+'"><div class="row between"><strong>'+label+'</strong><span>'+(draft.mode===value?'✓':'')+'</span></div><p class="small muted" style="margin:6px 0 0">'+desc+'</p></button>';
  const photoGrid=draft.mode==='memory'?'<section class="stack" style="gap:8px;margin-top:14px"><strong>選擇回憶相片</strong><div id="chatBackgroundPhotoGrid" class="album-grid">'+(draft.photos.length?draft.photos.map(p=>'<button type="button" class="photo-button '+(draft.photoId===p.id?'is-selected':'')+'" data-action="chat-background-select-photo" data-id="'+e(p.id)+'" aria-pressed="'+(draft.photoId===p.id?'true':'false')+'"><img src="'+e(p.url)+'" alt="'+e(p.caption||'回憶相片')+'"><span class="photo-date">'+e(p.caption||'回憶快照')+(draft.photoId===p.id?' · 已選擇':'')+'</span></button>').join(''):'<div class="empty">'+(draft.loading?'正在載入回憶相片…':e(draft.error||'目前沒有可使用的回憶相片，請先到回憶相簿確認。'))+'</div>')+'</div><p class="small muted">點選縮圖只會預覽選擇；按下方「保存」後才會更新雲端背景。</p></section>':'';
  panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="聊天背景設定"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-back" aria-label="返回聊天功能" title="返回聊天功能">'+ICON.back+'</button><h2>聊天背景</h2></div><p class="small muted">先選擇背景，再按「保存」套用；離開此頁不會儲存草稿。</p><div class="stack chat-background-options">'+modeButton('none','無背景','不顯示背景圖片')+modeButton('avatar','角色圖片',ctx.isGroup?'依序輪播群組角色圖片':'使用目前聊天角色的圖片')+modeButton('memory','回憶相片','從這段聊天專屬的回憶相簿選擇圖片')+'</div>'+photoGrid+'<div class="chat-settings-save-row"><button type="button" data-action="chat-background-cancel">取消</button><button type="button" class="primary" data-action="chat-background-save">保存背景</button></div></section>');
  if(draft.mode==='memory'&&!draft.loaded&&!draft.loading){
    draft.loading=true;
    void (async()=>{try{
      const client=window.mySupabase,uid=currentUser()?.uid;if(!client||!uid)throw new Error('請先登入。');
      let rows=[];
      if(ctx.isGroup){
        const {data,error}=await client.from('chat_memory_photos').select('id,caption,storage_path,created_at')
          .eq('owner_id',uid).eq('chat_type','group').eq('group_id',ctx.id)
          .eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString())
          .order('created_at',{ascending:false}).limit(window.PoyozzListPagination.pageSize('memoryPhotos'));
        if(error)throw error;
        const photos=data||[];let signedUrls=[];
        try{signedUrls=await memoryPhotoSignedUrlManager.getMany(photos.map(photo=>uid+':'+photo.storage_path),{context:{uid}});}
        catch(signedError){console.warn('群組背景相片簽名網址批次載入失敗',signedError?.message);}
        rows=photos.map((photo,index)=>signedUrls[index]?{id:photo.id,caption:photo.caption||'',url:signedUrls[index]}:null).filter(Boolean);
      }
      else{
        if(!ctx.session.cloudOwned||ctx.session.cloudOwnerUid!==uid)throw new Error('請先使用目前帳號擁有的雲端聊天。');
        const {data,error}=await client.from('chat_memory_photos').select('id,caption,storage_path,created_at').eq('owner_id',uid).eq('chat_type','single').eq('session_id',ctx.id).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(window.PoyozzListPagination.pageSize('memoryPhotos'));
        if(error)throw error;
        const photos=data||[];let signedUrls=[];
        try{signedUrls=await memoryPhotoSignedUrlManager.getMany(photos.map(p=>uid+':'+p.storage_path),{context:{uid}});}catch(_){}
        rows=photos.map((p,index)=>signedUrls[index]?{id:p.id,caption:p.caption||'',url:signedUrls[index]}:null).filter(Boolean);
      }
      if(chatBackgroundDraft?.key!==ctx.key)return;draft.photos=rows;draft.loaded=true;draft.loading=false;
      panel.querySelector('.chat-overlay')?.remove();renderChatSettingsOverlay(panel,isGroup,'settings-background');
    }catch(error){if(chatBackgroundDraft?.key!==ctx.key)return;draft.loaded=true;draft.loading=false;draft.photos=[];draft.error=error.message||'回憶相片載入失敗。';panel.querySelector('.chat-overlay')?.remove();renderChatSettingsOverlay(panel,isGroup,'settings-background');toast(draft.error);}})();
  }
}

function groupDiaryStorageKey(groupId=groupPrototype.active?.id) {
  const uid=currentUser()?.uid||'guest';return 'personax-group-diary-v1:'+uid+':'+String(groupId||'');
}
function readGroupDiaryLocalRecord(groupId) {
  try {const value=JSON.parse(localStorage.getItem(groupDiaryStorageKey(groupId))||'{}');return {memories:Array.isArray(value.memories)?value.memories:[],updatedAt:Number(value.updatedAt)||0};}
  catch(_){return {memories:[],updatedAt:0};}
}
function writeGroupDiaryLocalRecord(groupId,memories,updatedAt=Date.now()) {
  localStorage.setItem(groupDiaryStorageKey(groupId),JSON.stringify({memories,updatedAt}));
}
function loadGroupDiaryMemories(groupId=groupPrototype.active?.id) {
  if(!groupId)return [];
  return readGroupDiaryLocalRecord(groupId).memories;
}
const groupMemorySummaryCache=new Map();
const groupMemorySummaryErrors=new Map();
const groupMemorySummaryPolls=new Map();
async function loadGroupMemorySummaries(groupId,force=false) {
  const uid=currentUser()?.uid;
  if(!groupId||!uid||!window.mySupabase||groupPrototype.ownerUid!==uid)return [];
  if(!force&&groupMemorySummaryCache.has(groupId))return groupMemorySummaryCache.get(groupId);
  try{
    const {data,error}=await window.mySupabase.rpc('get_group_memory_summaries',{p_group_id:groupId});
    if(error)throw error;
    const rows=(Array.isArray(data)?data:[]).map(item=>({...item,summary:item.summary?normalizeStoryMemorySummaryText(item.summary):''}));
    groupMemorySummaryCache.set(groupId,rows);
    groupMemorySummaryErrors.delete(groupId);
    return rows;
  }catch(error){
    groupMemorySummaryErrors.set(groupId,String(error?.message||'group_memory_summary_unavailable'));
    return [];
  }
}
async function renderGroupMemorySummaries(groupId,force=false) {
  const target=document.getElementById('groupMemorySummary');
  if(!target||groupPrototype.active?.id!==groupId)return;
  const rows=await loadGroupMemorySummaries(groupId,force);
  if(!target.isConnected||groupPrototype.active?.id!==groupId)return;
  const summaries=rows.filter(item=>item.batch_number!==null&&item.batch_number!==undefined&&item.summary);
  const statusRow=rows[0]||{};
  const completedTurns=Number(statusRow.completed_turn_count)||0;
  const totalChars=summaries.reduce((total,item)=>total+countChars(item.summary),0);
  const count=document.getElementById('groupMemoryCount');
  if(count)count.textContent=totalChars.toLocaleString();
  const meter=document.getElementById('groupMemoryMeter');
  if(meter)meter.style.width=Math.min(100,totalChars/10000*100)+'%';
  const cards=summaries.map(item=>{
    const batch=Number(item.batch_number)||0,important=Boolean(item.important);
    return '<article class="memory-item diary-memory-card '+(important?'is-important':'')+'" data-group-ai-memory-card="'+batch+'"><div class="diary-memory-head"><div class="diary-memory-actions"><label class="diary-check"><input type="checkbox" data-group-ai-memory-batch="'+batch+'" '+(important?'checked':'')+'><span class="diary-heart">'+(important?'♥':'♡')+'</span><span>'+(important?'重大記憶':'設為重大記憶')+'</span></label><button type="button" class="diary-edit-icon" data-action="edit-group-ai-memory" data-id="'+batch+'" aria-label="編輯群組摘要" title="編輯群組摘要">✎</button></div><span class="diary-memory-date">'+e(timeText(item.memory_at||item.created_at))+'</span></div><p class="prose diary-memory-text">'+e(item.summary)+'</p><form class="diary-memory-edit-form hidden" data-form="group-ai-memory-edit" data-id="'+batch+'"><textarea name="text" maxlength="100" aria-label="編輯群組 AI 摘要">'+e(item.summary)+'</textarea><div class="diary-memory-edit-actions"><button type="button" data-action="cancel-group-ai-memory-edit" data-id="'+batch+'">取消</button><button type="submit" class="primary">儲存</button></div></form>'+(important?'<p class="small diary-lock-note">♥ 已珍藏，不會被自動清除</p>':'')+'</article>';
  }).join('');
  target.innerHTML=cards||'<p class="small muted">目前還沒有日記產生，再多多聊天對話吧！</p>';
  if(statusRow.generation_status==='processing'||statusRow.generation_status==='pending'){
    const attempts=groupMemorySummaryPolls.get(groupId)||0;
    if(attempts<6){groupMemorySummaryPolls.set(groupId,attempts+1);setTimeout(()=>void renderGroupMemorySummaries(groupId,true),4000);}
  }else groupMemorySummaryPolls.delete(groupId);
}

const groupDiaryCloudReady=new Map();
const groupDiaryCloudSyncs=new Map();
const groupDiaryCloudSaveTimers=new Map();
const groupDiaryCloudSaveChains=new Map();
function clearGroupDiaryLocalData(groupId,uid=currentUser()?.uid) {
  if(!groupId||!uid)return;
  try { localStorage.removeItem('personax-group-diary-v1:'+uid+':'+groupId); }
  catch(error) { console.warn('群組日記本機快取清除失敗：',error); }
  groupDiaryCloudReady.delete(groupId);
  groupDiaryCloudSyncs.delete(groupId);
  const timer=groupDiaryCloudSaveTimers.get(groupId);
  if(timer)clearTimeout(timer);
  groupDiaryCloudSaveTimers.delete(groupId);
  groupDiaryCloudSaveChains.delete(groupId);
}
async function syncGroupDiaryCloud(groupId) {
  const client=window.mySupabase,uid=currentUser()?.uid;
  if(!client||!groupId||!uid)throw new Error('登入後才能同步群組甜蜜日記。');
  if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return [];}
  const {data:{user},error:authError}=await client.auth.getUser();
  if(authError||!user||user.id!==uid)throw new Error('登入狀態已失效，請重新登入後同步日記。');
  const local=readGroupDiaryLocalRecord(groupId);
  const {data:cloud,error}=await client.from('chat_group_diary')
    .select('group_id,owner_id,memories,updated_at').eq('group_id',groupId).maybeSingle();
  if(error) {
    if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return [];}
    throw error;
  }
  if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return [];}
  if(cloud) {
    const cloudUpdatedAt=Date.parse(cloud.updated_at)||0;
    // Preserve a newer local edit (for example, one made while temporarily offline);
    // otherwise hydrate this device from the cloud copy.
    if(local.updatedAt>cloudUpdatedAt && local.memories.length) {
      await saveGroupDiaryCloudNow(groupId,local.memories,local.updatedAt,uid);
    } else {
      writeGroupDiaryLocalRecord(groupId,Array.isArray(cloud.memories)?cloud.memories:[],cloudUpdatedAt||Date.now());
    }
  } else {
    // First device to open an existing group migrates its local diary to the cloud.
    await saveGroupDiaryCloudNow(groupId,local.memories,local.updatedAt||Date.now(),uid);
  }
  groupDiaryCloudReady.set(groupId,true);
  return loadGroupDiaryMemories(groupId);
}
function ensureGroupDiaryCloudSynced(groupId) {
  if(groupDiaryCloudReady.get(groupId))return Promise.resolve(loadGroupDiaryMemories(groupId));
  const pending=groupDiaryCloudSyncs.get(groupId);
  if(pending)return pending;
  const task=syncGroupDiaryCloud(groupId).finally(()=>{
    if(groupDiaryCloudSyncs.get(groupId)===task)groupDiaryCloudSyncs.delete(groupId);
  });
  groupDiaryCloudSyncs.set(groupId,task);
  return task;
}
async function saveGroupDiaryCloudNow(groupId,memories,updatedAt,uid=currentUser()?.uid) {
  const client=window.mySupabase;
  if(!client||!uid)throw new Error('登入後才能同步群組甜蜜日記。');
  if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return;}
  const {error}=await client.from('chat_group_diary').upsert({
    group_id:groupId,owner_id:uid,memories,updated_at:new Date(Math.max(Number(updatedAt)||Date.now(),Date.now())).toISOString()
  },{onConflict:'group_id'});
  if(error) {
    if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return;}
    throw error;
  }
  if(readDeletedChatTombstones(uid).groups[groupId]) clearGroupDiaryLocalData(groupId,uid);
}
function queueGroupDiaryCloudSave(groupId) {
  const oldTimer=groupDiaryCloudSaveTimers.get(groupId);
  if(oldTimer)clearTimeout(oldTimer);
  const timer=setTimeout(()=>{
    groupDiaryCloudSaveTimers.delete(groupId);
    const previous=groupDiaryCloudSaveChains.get(groupId)||Promise.resolve();
    const next=previous.catch(()=>{}).then(async()=>{
      const uid=currentUser()?.uid;
      if(!uid||!window.mySupabase)throw new Error('登入後才能同步群組甜蜜日記。');
      if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return;}
      if(!groupDiaryCloudReady.get(groupId))await ensureGroupDiaryCloudSynced(groupId);
      if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return;}
      const local=readGroupDiaryLocalRecord(groupId);
      await saveGroupDiaryCloudNow(groupId,local.memories,local.updatedAt,uid);
      if(readDeletedChatTombstones(uid).groups[groupId]) {clearGroupDiaryLocalData(groupId,uid);return;}
      writeGroupDiaryLocalRecord(groupId,local.memories,Date.now());
    }).catch(error=>{
      if(readDeletedChatTombstones(currentUser()?.uid).groups[groupId]) {
        clearGroupDiaryLocalData(groupId,currentUser()?.uid);
        return;
      }
      console.error('群組甜蜜日記雲端同步失敗：',error);
      toast('日記已保存在此裝置，但雲端同步失敗；請確認網路後重新開啟群組重試。');
    });
    groupDiaryCloudSaveChains.set(groupId,next);
  },350);
  groupDiaryCloudSaveTimers.set(groupId,timer);
}
function saveGroupDiaryMemories(memories,groupId=groupPrototype.active?.id) {
  if(!groupId)return false;
  if(readDeletedChatTombstones(currentUser()?.uid).groups[groupId]) {clearGroupDiaryLocalData(groupId);return false;}
  try {
    writeGroupDiaryLocalRecord(groupId,memories,Date.now());
    queueGroupDiaryCloudSave(groupId);
    return true;
  } catch(_){toast('群組甜蜜日記儲存失敗，請檢查瀏覽器儲存空間。');return false;}
}
function ensureGroupDiaryMemories() {
  const group=groupPrototype.active;if(!group?.id)return [];
  // Legacy browser-generated transcript excerpts are no longer AI diary entries.
  // Keep only explicitly treasured legacy items; new summaries come from the server pipeline.
  return loadGroupDiaryMemories(group.id).filter(memory=>!memory.deleted&&(!memory.autoGenerated||memory.important));
}
function renderGroupChatOverlay(kind) {
  const group=groupPrototype.active;
  const panel=$('view').querySelector('.chat-main');
  if(!group||!panel) return;
  if(kind==='search')resetChatMessageSearchState();
  const lifecycle=window.PoyozzChatRenderLifecycle;
  if(lifecycle&&lifecycle.render('renderGroupOverlay',{kind,group,panel},()=>false).handled)return;
  if(kind==='settings'||kind==='settings-background'||kind==='delete-confirm'){renderChatSettingsOverlay(panel,true,kind);return;}
  if(kind==='group-info'){
    const group=groupPrototype.active,sceneLabel=id=>group.scenes.find(x=>x.id===id)?.name||'共用場景';
    const members=group.members.map(m=>{
      const avatar=safeImage(m.avatar_url||m.image);
      const image=avatar
        ? '<img class="avatar" style="width:44px;height:44px" src="'+e(avatar)+'" alt="">'
        : '<span class="avatar avatar-fallback" style="width:44px;height:44px">'+e(String(m.name||'角').trim().slice(0,1)||'角')+'</span>';
      const characterId=String(m.characterId||m.id||'');
      const canLink=isUuid(characterId)&&!String(characterId).startsWith('seed-');
      return '<article class="memory-item" style="display:flex;align-items:center;gap:12px">'+
        (canLink?'<button type="button" class="ghost" style="padding:0;border-radius:50%" data-action="group-member-detail" data-id="'+e(characterId)+'" aria-label="查看角色 '+e(m.name||'角色')+' 的公開角色卡">'+image+'</button>':image)+
        '<div class="grow" style="min-width:0">'+(canLink?'<button type="button" class="ghost" style="padding:0;text-align:left;font-weight:700" data-action="group-member-detail" data-id="'+e(characterId)+'">'+e(m.name||'角色')+'</button>':'<strong>'+e(m.name||'角色')+'</strong>')+
        '<p class="small muted" style="margin:4px 0 0">'+e(sceneLabel(m.sceneId))+'</p></div></article>';
    }).join('');
    const scenes=(group.scenes||[]).map(x=>'<article class="memory-item"><strong>'+e(x.name||'未命名場景')+'</strong><p style="white-space:pre-wrap">'+e(x.description||'尚未填寫場景描述。')+'</p></article>').join('');
    panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="群組資訊"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-back" aria-label="返回上一頁" title="返回上一頁">'+ICON.back+'</button><h2>群組資訊</h2></div><p><strong>群組名稱：</strong>'+e(group.name||'')+'</p><p><strong>世界背景</strong></p><article class="memory-item" style="white-space:pre-wrap">'+e(group.world||'尚未設定')+'</article><h3>參與角色（'+group.members.length+'/3）</h3>'+members+'<h3>場景設定</h3>'+scenes+'</section>');
    return;
  }
  if(kind==='diary'){
    const renderLegacyRows=()=>ensureGroupDiaryMemories().map(m=>'<article class="memory-item diary-memory-card '+(m.important?'is-important':'')+'"><div class="diary-memory-head"><label class="diary-check"><input type="checkbox" data-group-memory="'+e(m.id)+'" '+(m.important?'checked':'')+'><span class="diary-heart">'+(m.important?'♥':'♡')+'</span><span>舊版珍藏回憶</span></label><span class="diary-memory-date">'+e(timeText(m.at))+'</span></div><p class="prose diary-memory-text">'+e(m.text)+'</p><p class="small diary-lock-note">♥ 已珍藏的舊版回憶</p></article>').join('');
    const summary='<section class="diary-summary"><div class="diary-summary-head"><div><h3>把重要的瞬間，好好收藏</h3></div><div class="diary-count"><strong id="groupMemoryCount">0</strong><span>/ 10,000 字</span></div></div><div class="diary-meter"><span id="groupMemoryMeter" style="width:0%"></span></div></section><div id="groupMemorySummary" class="stack" style="gap:10px"><p class="small muted">正在載入 AI 回憶摘要…</p></div>';
    panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="甜蜜日記"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-back" aria-label="返回上一頁" title="返回上一頁">'+ICON.back+'</button><h2>甜蜜日記</h2></div>'+summary+'<div id="groupLegacyDiary">'+(renderLegacyRows()||'')+'</div></section>');
    if(!groupDiaryCloudReady.get(group.id)){
      void ensureGroupDiaryCloudSynced(group.id).then(()=>{
        if(groupPrototype.active?.id!==group.id||route.chatOverlay!=='diary')return;
        const legacyTarget=document.getElementById('groupLegacyDiary');
        if(legacyTarget)legacyTarget.innerHTML=renderLegacyRows();
      }).catch(syncError=>{
        console.error('群組甜蜜日記雲端同步載入失敗：',syncError);
        if(groupPrototype.active?.id===group.id&&route.chatOverlay==='diary')toast('日記同步暫時失敗，已保留本機資料；請稍後重試。');
      });
    }
    void renderGroupMemorySummaries(group.id,true);
    return;
  }
  const members=group.members||[];
  const imageURL=value=>{const url=String(value||'').trim();return (/^https?:\/\//i.test(url)||/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(url))?url:'';};
  const avatarCard=member=>{
    const src=imageURL(member.avatar_url);
    return '<article class="memory-item" style="display:flex;align-items:center;gap:12px">'+
      (src?'<img class="avatar" style="width:54px;height:54px" src="'+e(src)+'" alt="">':'<span class="avatar avatar-fallback">'+e(String(member.name||'角').slice(0,1))+'</span>')+
      '<strong>'+e(member.name||'角色')+'</strong></article>';
  };
  let content='';
  if(kind==='search') {
    const results=groupPrototype.messages||[];
    content='<label class="field"><span>搜尋目前群組的訊息</span><input id="chatMessageSearchInput" type="search" placeholder="輸入訊息關鍵字（至少 2 字）…" autocomplete="off"></label>'+
      '<div id="chatMessageSearchResults"><p class="small muted">輸入至少 2 個字，搜尋目前開啟的群組。</p></div>';
  } else {
    content='<p class="small muted">這裡顯示目前群組內角色的頭像。群組專屬回憶照片尚未有資料來源，因此不會把單人聊天的相簿誤顯示在群組中。</p>'+
      (members.map(avatarCard).join('')||'<div class="empty">目前沒有角色頭像。</div>');
  }
  panel.insertAdjacentHTML('beforeend','<section class="chat-overlay" aria-label="'+(kind==='search'?'搜尋群組聊天':'群組相簿')+'"><div class="overlay-heading"><button class="ghost" data-action="back" aria-label="返回">'+ICON.back+'</button><h2>'+(kind==='search'?'搜尋群組聊天':'群組相簿')+'</h2></div>'+content+'</section>');
}
function renderGroupStatusShell({title,message,error=false,groupId=''}) {
  const safeMessage=e(message||'');
  const actions=error
    ? '<button class="ghost" data-action="group-return-list">返回聊天列表</button><button class="primary" data-action="group-open" data-id="'+e(groupId||'')+'">重試載入</button>'
    : '';
  $('view').innerHTML='<div class="chat-layout '+(hideList?'hide-list':'')+'">'+chatListHTML()+
    '<section class="panel chat-main"><div class="chat-heading"><div class="row between">'+
    '<div class="row grow" style="gap:8px;min-width:0">'+chatSidebarToggleButton('group-return-list')+
    '<div class="grow" style="min-width:0"><div class="chat-name ellipsis">'+e(title||'群組聊天')+'</div><div class="small muted">群組對話</div></div></div></div></div>'+
    '<div class="messages"><div class="'+(error?'group-alert':'empty')+'" role="'+(error?'alert':'status')+'" aria-live="polite">'+safeMessage+'</div>'+
    (actions?'<div class="row wrap" style="padding:12px">'+actions+'</div>':'')+'</div>'+
    '<form class="composer" onsubmit="return false"><textarea disabled placeholder="'+(error?'請先解決載入問題':'正在載入群組對話…')+'" aria-label="群組訊息輸入"></textarea>'+
    '<div class="row between" style="margin-top:7px"><span class="small muted">'+(error?'目前無法送出訊息':'正在載入群組資料')+'</span><button class="primary" type="button" disabled>送出</button></div></form></section></div>';
}
function renderGroupPrototype() {
  if (window.matchMedia && window.matchMedia('(max-width: 767px)').matches) hideList = true;
  groupResetForAccount(currentUser()?.uid||null);
  const g=groupPrototype;
  // A group route is recoverable from its URL even after an incidental rerender.
  if(route.id && !g.loading && !g.active && !g.openError) {
    void groupOpen(route.id);
    return;
  }
  if(g.loading) {
    renderGroupStatusShell({title:g.active?.name||g.groups.find(x=>x.id===route.id)?.name||'群組聊天',message:'正在載入群組對話…'});
    return;
  }
  if(g.openError) {
    renderGroupStatusShell({title:g.groups.find(x=>x.id===(g.failedGroupId||route.id))?.name||'群組聊天',message:g.openError,error:true,groupId:g.failedGroupId||route.id||''});
    return;
  }
  if(g.active) { renderGroupConversation(); return; }
  let body='';
  if(g.step===1) {
    body='<h2>選擇角色</h2><p class="muted">最多選擇 3 位公開角色。</p>'+groupRenderCharacters();
  } else {
    const members=groupSelectedCharacters();
    const suggestedName=members.map(c=>c.name).join('、').slice(0,25);
    const nameValue=g.draft.name||suggestedName;
    const worldId=g.draft.worldCharacterId||members[0]?.id||'';
    const avatarPieces=members.map(c=>'<span title="'+e(c.name)+'" class="group-list-avatar" style="width:42px;height:42px;border-radius:50%;overflow:hidden">'+(safeImage(c.image||c.avatar_url)?'<img src="'+e(safeImage(c.image||c.avatar_url))+'" alt="" style="width:100%;height:100%;object-fit:cover">':e((c.name||'角').slice(0,1)))+'</span>').join('');
    const customWorldSelected=worldId==='__player_custom__';
    const selectedWorldCharacter=members.find(c=>c.id===worldId);
    const initialWorldText=customWorldSelected?(g.draft.world||''):(g.draft.world||selectedWorldCharacter?.worldBackground||selectedWorldCharacter?.world||selectedWorldCharacter?.intro||'');
    const worldChoices=members.map(c=>'<label class="group-character-option"><input type="radio" name="groupWorldCharacter" data-action="group-world-character" value="'+e(c.id)+'" '+(worldId===c.id?'checked':'')+'><img class="avatar" src="'+e(safeImage(c.image||c.avatar_url))+'" alt=""><span><strong>'+e(c.name)+'</strong><span class="muted small" style="display:block">帶入此角色的背景，可在下方編輯</span></span></label>').join('')+
      '<label class="group-character-option"><input type="radio" name="groupWorldCharacter" data-action="group-world-character" value="__player_custom__" '+(customWorldSelected?'checked':'')+'><span><strong>玩家自設</strong><span class="muted small" style="display:block">清空下方背景框，由玩家自行輸入</span></span></label>';
    body='<h2>設立群組檔案</h2>'+
      '<div class="group-panel" style="padding:12px;margin-bottom:16px"><div class="row" style="gap:8px;align-items:center">'+avatarPieces+'</div><p class="muted small" style="margin:8px 0 0">群組頭像依照已選角色組合顯示，現階段不可自行更換。</p></div>'+
      '<label class="group-field"><span>群組名稱（最多 25 字）</span><input id="groupNameInput" maxlength="25" value="'+e(nameValue)+'" placeholder="輸入群組名稱"></label>'+
      '<label class="group-field"><span>玩家角色名稱（提供給 AI）</span><input id="groupPlayerName" maxlength="80" value="'+e(g.draft.playerName||state.account?.nickname||"玩家")+'" placeholder="你的角色名稱"></label>'+
      '<div class="group-field"><span>玩家角色與人設</span><button type="button" data-action="group-persona-choose" style="width:100%;text-align:left;margin-bottom:8px">'+e(g.draft.personaPresetName||'從聊天室「人設管理」選擇人設')+'</button><textarea id="groupPlayerPersona" maxlength="3000" placeholder="描述你在這個故事中的身分、個性、背景與說話方式。">'+e(g.draft.playerPersona||'')+'</textarea><small class="muted">選擇後會帶入人設內容，仍可在此編輯；不會修改原本人設。</small></div>'+
      '<div class="group-field"><span>背景選擇</span><div class="group-character-grid">'+worldChoices+'</div><textarea id="groupWorldBackground" maxlength="3000" data-count-for="groupWorldBackground" placeholder="選擇角色會帶入角色背景；也可以選擇玩家自設後自行輸入。">'+e(initialWorldText.slice(0,3000))+'</textarea><small class="char-counter" data-count-for="groupWorldBackground">'+Array.from(initialWorldText.slice(0,3000)).length+'/3000</small></div>'+
      groupRenderScenes()+
      '<div class="group-field"><span>確認群組成員</span><div class="group-member-confirm-row">'+members.map(c=>'<button type="button" class="group-member-confirm-avatar" data-action="group-member-detail" data-id="'+e(c.id)+'" aria-label="查看 '+e(c.name)+' 的角色卡" title="'+e(c.name)+'"><img class="avatar" src="'+e(safeImage(c.image||c.avatar_url))+'" alt=""></button>').join('')+'</div></div>';
  }
  const topNext='<button type="button" class="ghost" data-action="back" aria-label="返回上一頁" title="返回上一頁">'+ICON.back+'</button>';
  $('view').innerHTML='<div class="group-wizard"><div class="row between wrap"><div class="group-wizard-title"><div class="row" style="align-items:center;gap:10px">'+topNext+'<h1 style="margin:0">建立群組聊天</h1></div><p class="muted">選擇角色後設定群組檔案</p></div></div>'+groupRenderSteps()+'<section class="group-panel">'+body+'<div id="groupFormError" class="error" role="alert" aria-live="polite">'+e(g.formError)+'</div><div class="group-actions"><button data-action="group-back" '+(g.step===1||g.loading?'disabled':'')+'>上一步</button><button class="primary" data-action="group-next" '+(g.loading?'disabled':'')+'>'+(g.loading?'正在建立…':g.step===2?'建立群組':'下一步')+'</button></div></section></div>';
}
function groupReadStep() {
  const g=groupPrototype;
  if(g.step===1) {
    const availableIds=new Set(groupAvailableCharacters().map(c=>c.id));
    g.draft.memberIds=[...new Set(g.draft.memberIds.filter(id=>availableIds.has(id)))];
    const members=groupSelectedCharacters();
    if(members.length<1||members.length>3) return '請選擇 1–3 位已公開且未下架的角色。';
    if(members.length!==g.draft.memberIds.length) return '角色清單已變更，請重新選擇角色。';
    if(!g.draft.name) g.draft.name=members.map(c=>c.name).join('、').slice(0,25);
    if(!g.draft.playerName) g.draft.playerName=state.account?.nickname||'玩家';
    if(!g.draft.worldCharacterId||!members.some(c=>c.id===g.draft.worldCharacterId)) g.draft.worldCharacterId=members[0].id;
  } else if(g.step===2) {
    const members=groupSelectedCharacters();
    g.draft.name=$('groupNameInput')?.value.trim()||'';
    g.draft.playerName=$('groupPlayerName')?.value.trim()||'';
    g.draft.playerPersona=$('groupPlayerPersona')?.value||'';
    g.draft.worldCharacterId=$('view').querySelector('input[name="groupWorldCharacter"]:checked')?.value||members[0]?.id||'';
    const worldCharacter=members.find(c=>c.id===g.draft.worldCharacterId);
    g.draft.world=String($('groupWorldBackground')?.value||'').slice(0,3000);
    const openingDescription=String($('groupSceneDesc0')?.value??g.draft.scenes[0]?.description??'');
    if(groupOpeningCharacterCount(openingDescription)>1000)return '初始開場情境最多 1000 字。';
    g.draft.scenes=[{name:$('groupSceneName0')?.value.trim()||'初始相遇',description:openingDescription}];
    saveGroupOpeningDraftText(openingDescription);
    if(!g.draft.name||g.draft.name.length>25) return '群組名稱需為 1–25 字。';
    if(!g.draft.playerName||g.draft.playerName.length>80) return '請填寫 1–80 字的玩家角色名稱。';
    if(g.draft.playerPersona.length>3000) return '玩家人設不可超過 3000 字。';
    if(g.draft.worldCharacterId==='__player_custom__'){
      if(!g.draft.world.trim())return '請填寫玩家自設的時空背景。';
    }else if(!worldCharacter)return '請選擇一位角色或玩家自設作為整體世界觀背景。';
    if(g.draft.world.length>3000)return '群組背景最多 3000 字。';
    if(g.draft.scenes[0].description.length>3000) return '初始開場情境最多 3000 字。';
  }
  return '';
}
async function groupNext() {
  const err=groupReadStep();
  if(err) {groupPrototype.formError=err;render();return;}
  groupPrototype.formError='';
  if(groupPrototype.step===1) {groupPrototype.step=2;render();return;}
  await groupCreate();
}
async function groupCreate() {
  const g=groupPrototype;
  if(g.loading) return;
  const err=groupReadStep();
  if(err) {g.formError=err;render();return;}
  if(!window.mySupabase) {g.formError='Supabase 用戶端尚未載入。';render();return;}
  g.loading=true;g.formError='';render();
  try {
    const {data:{user},error:authError}=await window.mySupabase.auth.getUser();
    if(authError||!user||user.id!==currentUser()?.uid) throw new Error('請使用已連結 Supabase 的帳號登入，才能建立雲端群組。');
    g.ownerUid=user.id;
    const members=groupSelectedCharacters();
    // Freeze the player identity exactly as entered in the wizard before async work begins.
    // Account-level presets are only copied into this field by an explicit picker Apply.
    const playerNameForSave=String(g.draft.playerName||'');
    const playerPersonaForSave=String(g.draft.playerPersona??'');
    const worldCharacterIdForSave=g.draft.worldCharacterId==='__player_custom__'?null:g.draft.worldCharacterId;
    const scenes=[{name:g.draft.scenes[0].name.trim(),description:truncateGroupOpeningText(g.draft.scenes[0].description||'',1000)}];
    const pMembers=members.map(m=>({character_id:m.id,scene_position:1}));
    const {data:groupId,error}=await groupWithTimeout(window.mySupabase.rpc('create_chat_group',{
      p_name:g.draft.name.trim(),p_world_background:g.draft.world,p_scene_mode:'shared',p_scenes:scenes,p_members:pMembers
    }),15000,'建立群組逾時，請重新載入群組清單確認是否已建立，避免重複建立。');
    if(error) throw error;
    const {data:updated,error:updateError}=await window.mySupabase.from('chat_groups')
      .update({player_name:playerNameForSave,player_persona:playerPersonaForSave,world_character_id:worldCharacterIdForSave,updated_at:new Date().toISOString()})
      .eq('id',groupId).eq('owner_id',user.id).select('id,player_name,player_persona,world_character_id').maybeSingle();
    if(updateError||!updated||updated.player_name!==playerNameForSave||updated.player_persona!==playerPersonaForSave||updated.world_character_id!==worldCharacterIdForSave) throw new Error('群組已建立，但雲端未能確認玩家人設與世界觀選擇完整保存。請重新開啟群組確認，勿重複建立。');
    g.loading=false;
    clearGroupOpeningDraft();
    await groupOpen(groupId);
  } catch(error) {
    g.loading=false;g.formError=groupFriendlyError(error)||'建立群組失敗。';render();
  }
}
function groupBack() { if(groupPrototype.active||groupPrototype.loading) return; if(groupPrototype.step>1){groupPrototype.step--;groupPrototype.formError='';render();} }
function groupToggleCharacter(idValue) {
  const g=groupPrototype;
  if(g.draft.memberIds.includes(idValue)) g.draft.memberIds=g.draft.memberIds.filter(x=>x!==idValue);
  else if(g.draft.memberIds.length<3) g.draft.memberIds.push(idValue);
  else toast('每個群組最多三名角色。');
  const members=groupSelectedCharacters();
  if(!g.draft.name||g.draft.name===g._suggestedName) g.draft.name=members.map(c=>c.name).join('、').slice(0,25);
  g._suggestedName=g.draft.name;
  if(!members.some(c=>c.id===g.draft.worldCharacterId)){
    g.draft.worldCharacterId=members[0]?.id||'';
    const selectedWorld=members[0];
    g.draft.world=String(selectedWorld?.worldBackground||selectedWorld?.world||selectedWorld?.intro||'').slice(0,3000);
  }
  g.formError='';render();
}
async function groupSendTurn() {
  const input=$('groupMessageInput');
  const typedContent=input?.value.trim() || '';
  const isContinueRequest=!typedContent;
  const content=typedContent || GROUP_CONTINUE_SENTINEL;
  const g=groupPrototype;
  if(g.sending) return;
  if(!typedContent && !(g.messages||[]).length) {
    g.formError='請先輸入第一句訊息，再開始群組 AI 對話。';
    render();
    return;
  }
  if(!walletPreflight('group')) return;
  if(!window.mySupabase) { g.formError='Supabase 用戶端尚未載入。';render();return; }
  if(!isContinueRequest) {
    const platformCommand=parsePlatformCommand(content);
    if(platformCommand.type==='platform') {
      if(platformCommand.name==='help') toast('群組語法：@角色 可指定 AI 優先回應；:人名:內容 指定玩家發言顯示；/help 查看平台指令。');
      else toast('尚未支援平台指令 /'+platformCommand.name+'；本次沒有保存訊息。');
      return;
    }
    const mention=parseMentionTarget(content,(g.active?.members||[]).map(member=>({id:member.characterId||member.id,name:member.name})));
    if(mention.mentioned&&!mention.valid) {g.formError=mention.reason+'，本次沒有保存訊息。';render();return;}
  }
  if(!g.active?.id) {g.formError='群組尚未保存，請重新開啟群組。';render();return;}
  if(!window.crypto?.randomUUID) {g.formError='此瀏覽器無法產生安全的回合識別碼，請更新瀏覽器後重試。';render();return;}
  const activeGroup=g.active,activeGroupId=activeGroup.id,requestUid=currentUser()?.uid;
  if(!requestUid||g.ownerUid!==requestUid){g.formError='群組擁有者驗證失敗，請重新開啟群組。';render();return;}
  if(!g.pendingRequest || g.pendingRequest.groupId!==activeGroupId || g.pendingRequest.content!==content) {
    g.pendingRequest={groupId:activeGroupId,content,requestKey:window.crypto.randomUUID()};
  }
  const requestKey=g.pendingRequest.requestKey;
  g.sending=true;g.formError='';render();
  try {
    const {data:{user},error:authError}=await window.mySupabase.auth.getUser();
    if(authError||!user||user.id!==requestUid||currentUser()?.uid!==requestUid) throw new Error('登入狀態已變更，請重新登入。');
    const groupResponse=await groupWithTimeout(window.mySupabase.functions.invoke('group-chat-turn',{
      body:{groupId:activeGroupId,requestKey,content}
    }),70000,'群組 AI 回覆逾時。請稍後重新開啟群組確認回合狀態；不要建立新的重複訊息。');
    let turnResult=groupResponse.data;
    if(groupResponse.error && !turnResult) {
      const context=groupResponse.error.context;
      if(context && typeof context.json==='function') {
        try { turnResult=await context.json(); } catch (_) {}
      }
    }
    if(groupResponse.error && !turnResult) throw groupResponse.error;
    if(turnResult?.status==='insufficient_funds') {
      await refreshWalletBalance();
      openInsufficientFundsDialog('group');
      g.sending=false;g.pendingRequest=null;g.formError='';
      renderGroupConversation();
      return;
    }
    if(turnResult?.status==='refunded'||turnResult?.status==='content_rejected'||turnResult?.status==='timed_out'||turnResult?.status==='cooldown') {
      await refreshWalletBalance();
      g.sending=false;g.pendingRequest=null;
      g.formError=groupTurnFailureMessage(turnResult);
      renderGroupConversation();
      return;
    }
    if(turnResult?.status!=='completed'||!turnResult?.turnId) {
      throw new Error('群組 AI 回合尚未確認完成，為避免重複扣款，請稍後重新開啟群組確認狀態。');
    }
    const turnId=turnResult.turnId;
    g.pendingRequest=null;
    // Refresh the visible wallet after the server confirms settlement.
    await refreshWalletBalance();
    if(currentUser()?.uid!==requestUid) return;
    // The Edge Function returns the durable turn ID, including on an idempotent retry.
    // Fetch only this turn's messages instead of retransmitting the group's full history.
    // Keep the same request key until this narrow read succeeds so retries cannot double-charge.
    const {data:rows,error:rowsError}=await groupWithTimeout(
      window.mySupabase.from('chat_group_messages')
        .select('id,group_id,scene_id,turn_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at')
        .eq('group_id',activeGroupId).eq('turn_id',turnId).is('deleted_at',null)
        .order('sequence_no',{ascending:true}),
      15000,'訊息已送出，但重新整理本回合訊息逾時。請稍後重新開啟群組確認。'
    );
    if(rowsError) throw rowsError;
    if(g.active!==activeGroup||g.active?.id!==activeGroupId||g.ownerUid!==requestUid||currentUser()?.uid!==requestUid) return;
    if(!rows?.length) throw new Error('群組回合已保存，但暫時讀取不到訊息。請稍後重新開啟群組確認。');
    const members=g.active.members||[], scenes=g.active.scenes||[];
    g.active.suggestionTurnId=turnId;
    g.active.suggestedReplies=Array.isArray(turnResult.suggested_replies)?turnResult.suggested_replies.slice(0,3):[];
    if(turnResult.story_world_state&&typeof turnResult.story_world_state==='object'){
      g.active.storyWorldState={
        ...(g.active.storyWorldState||{}),
        storyTime:String(turnResult.story_world_state.storyTime||g.active.storyWorldState?.storyTime||''),
        storyLocation:String(turnResult.story_world_state.storyLocation||g.active.storyWorldState?.storyLocation||'')
      };
    }
    if(Array.isArray(turnResult.phone_updates)){
      for(const update of turnResult.phone_updates){
        const target=members.find(member=>String(member.characterId||member.id)===String(update.characterId));
        if(target&&Array.isArray(update.notifications)){
          target.phoneNotifications=update.notifications;
        }
      }
    }
    const newMessages=rows.map(m=>{
      const speakerSnapshot=m.speaker_snapshot||{};
      const member=members.find(x=>x.characterId===m.character_id)||members.find(x=>x.characterSnapshotId===speakerSnapshot.id||x.id===speakerSnapshot.id);
      const scene=scenes.find(x=>x.id===m.scene_id);
      const type=m.speaker_type==='user'?'user':m.speaker_type==='system'?'system':'character';
      const speaker=type==='user'?'你':type==='system'?'系統':(speakerSnapshot.name||member?.name||'角色')+(scene?' · '+scene.name:'');
      return {id:m.id,type,speaker,characterId:m.character_id||null,speakerSnapshot,sceneId:m.scene_id||null,sceneName:scene?.name||'',content:type==='user' && m.content===GROUP_CONTINUE_SENTINEL ? '' : m.content,createdAt:m.created_at};
    });
    const existingMessageIds=new Set((g.messages||[]).map(message=>message.id));
    g.messages=[...(g.messages||[]),...newMessages.filter(message=>!existingMessageIds.has(message.id))];
    g.turn=g.messages.filter(m=>m.type==='user').length;
    const latestAssistantMessage=[...newMessages].reverse().find(message=>message.type==='character');
    if(latestAssistantMessage){
      g.groupPreviews ||= {};
      g.groupPreviews[activeGroupId]={group_id:activeGroupId,content:latestAssistantMessage.content||'',
        created_at:latestAssistantMessage.createdAt||new Date().toISOString(),speaker_type:'character'};
      const listedGroup=(g.groups||[]).find(group=>group.id===activeGroupId);
      if(listedGroup)listedGroup.updated_at=latestAssistantMessage.createdAt||new Date().toISOString();
      refreshChatEntryList();
      renderShell();
    }
    // Refresh cumulative character-card counts after a group turn has been saved.
    // The database RPC already includes group messages; invalidate the stale frontend cache.
    void loadCharacterTurnCounts(members.map(member=>member.characterId||member.id), true);
    ensureGroupDiaryMemories();
    g.sending=false;g.formError='';
    if(route.page==='group'&&route.id===activeGroupId&&g.active?.id===activeGroupId){
      renderGroupConversation();
    }else if(route.page==='chat'){
      refreshChatEntryList();
    }
    const sendButton=$('view')?.querySelector('[data-action="group-send"]');if(sendButton){sendButton.disabled=false;sendButton.innerHTML=ICON.send;sendButton.setAttribute('aria-label','送出群組訊息');sendButton.title='送出訊息';}
    const messagePane=$('groupMessages');
    if(messagePane) requestAnimationFrame(()=>{
      if(messagePane.isConnected&&route.page==='group'&&route.id===activeGroupId&&g.active?.id===activeGroupId){
        messagePane.scrollTop=messagePane.scrollHeight;
      }
    });
  } catch(error) {
    if(g.active!==activeGroup||g.active?.id!==activeGroupId||g.ownerUid!==requestUid||currentUser()?.uid!==requestUid)return;
    g.sending=false;
    let responseBody=null;
    try { if(error?.context?.clone) responseBody=await error.context.clone().json(); } catch (_) {}
    const rawError=String(error?.message||error||'');
    if(responseBody?.status==='refunded'||responseBody?.status==='content_rejected'||responseBody?.status==='timed_out'||responseBody?.error==='turn_already_refunded') {
      try { await refreshWalletBalance(); } catch (_) {}
      g.pendingRequest=null;
      g.formError=groupTurnFailureMessage(responseBody);
      renderGroupConversation();
      return;
    }
    if(responseBody?.status==='needs_reconciliation'||responseBody?.error==='group_turn_in_progress') {
      g.formError='上一個群組回合仍在確認中，為避免重複生成或扣款，暫時無法送出新回合。請稍後重新開啟群組確認。';
      renderGroupConversation();
      return;
    }
    if(rawError.includes('group_insufficient_funds')||rawError.includes('insufficient_funds')) {
      g.formError='';
      openInsufficientFundsDialog('group');
      renderGroupConversation();
      return;
    }
    g.formError=groupFriendlyError(error)||'訊息保存失敗，請重試。';render();
  }
}
async function groupRefreshList() { groupPrototype.groupsLoaded=false;await groupLoadList(true);if(route.page==='group'&&!groupPrototype.active)render(); }

  // Broadcast successful cloud-chat deletions to other tabs on this origin.
  // Server RLS remains authoritative; this only clears already-cached UI copies.
  window.addEventListener('storage', event => {
    const uid = currentUser()?.uid;
    if (!uid || event.key !== USER_DELETED_CHAT_TOMBSTONES_KEY_PREFIX + uid) return;
    const tombstones = readDeletedChatTombstones(uid);
    let sessionsChanged = false;
    for (const sessionId of Object.keys(tombstones.sessions)) {
      const cached = state.sessions?.[sessionId];
      if (cached?.cloudOwned && cached.cloudOwnerUid === uid) {
        delete state.sessions[sessionId];
        sessionsChanged = true;
      }
    }
    if (sessionsChanged) {
      persist();
      cacheSessionsForUser(uid);
    }
    const deletedGroupIds = new Set(Object.keys(tombstones.groups));
    groupPrototype.groups = (groupPrototype.groups || []).filter(group => !deletedGroupIds.has(group.id));
    for (const groupId of deletedGroupIds) {
      clearGroupDiaryLocalData(groupId,uid);
      delete groupPrototype.groupPreviews[groupId];
      delete groupPrototype.groupMembers[groupId];
      if (groupPrototype.active?.id === groupId && groupPrototype.ownerUid === uid) {
        groupPrototype.active = null;
        groupPrototype.messages = [];
        groupPrototype.pendingRequest = null;
        groupPrototype.loading = false;
      }
    }
    if (route.page === 'conversation' && tombstones.sessions[route.id]) go({page:'chat'});
    else if (route.page === 'group' && deletedGroupIds.has(route.id)) go({page:'chat'});
    else if (sessionsChanged || deletedGroupIds.size) render();
    refreshChatEntryList();
  });

let lastDeletedChatReconcileAt = 0;
async function reconcileDeletedCloudChatParents() {
  const uid = currentUser()?.uid;
  const client = window.mySupabase;
  if (!uid || !client || Date.now() - lastDeletedChatReconcileAt < 15000) return;
  lastDeletedChatReconcileAt = Date.now();
  try {
    const sessionIds = [...new Set(Object.values(state.sessions || {})
      .filter(session => session?.cloudOwned && session.cloudOwnerUid === uid)
      .map(session => session.id).filter(isUuid))];
    let activeSessionIds = new Set();
    for (let i = 0; i < sessionIds.length; i += 100) {
      const batch = sessionIds.slice(i, i + 100);
      const {data, error} = await client.from('chat_sessions')
        .select('id').eq('user_id', uid).in('id', batch).is('deleted_at', null);
      if (error) throw error;
      for (const row of data || []) activeSessionIds.add(row.id);
    }
    if (currentUser()?.uid !== uid) return;

    let sessionsChanged = false;
    for (const sessionId of sessionIds) {
      if (!activeSessionIds.has(sessionId)) {
        delete state.sessions[sessionId];
        sessionsChanged = true;
      }
    }
    if (sessionsChanged) {
      persist();
      cacheSessionsForUser(uid);
    }

    const groupIds = [...new Set([
      ...(groupPrototype.groups || []).map(group => group.id),
      groupPrototype.active?.id,
      route.page === 'group' ? route.id : null
    ].filter(isUuid))];
    let activeGroupIds = new Set();
    for (let i = 0; i < groupIds.length; i += 100) {
      const batch = groupIds.slice(i, i + 100);
      const {data, error} = await client.from('chat_groups')
        .select('id').in('id', batch);
      if (error) throw error;
      for (const row of data || []) activeGroupIds.add(row.id);
    }
    if (currentUser()?.uid !== uid) return;

    const removedGroupIds = groupIds.filter(groupId => !activeGroupIds.has(groupId));
    if (removedGroupIds.length) {
      const removed = new Set(removedGroupIds);
      groupPrototype.groups = (groupPrototype.groups || []).filter(group => !removed.has(group.id));
      for (const groupId of removedGroupIds) {
        clearGroupDiaryLocalData(groupId, uid);
        delete groupPrototype.groupPreviews[groupId];
        delete groupPrototype.groupMembers[groupId];
      }
      if (groupPrototype.active?.id && removed.has(groupPrototype.active.id)) {
        groupPrototype.active = null;
        groupPrototype.messages = [];
        groupPrototype.pendingRequest = null;
        groupPrototype.loading = false;
      }
    }

    if (route.page === 'conversation' && route.id && !state.sessions[route.id]) {
      go({page:'chat'});
      return;
    }
    if (route.page === 'group' && isUuid(route.id) && !activeGroupIds.has(route.id)) {
      go({page:'chat'});
      return;
    }
    if (sessionsChanged || removedGroupIds.length) {
      render();
      refreshChatEntryList();
    }
  } catch (error) {
    console.warn('跨裝置聊天室刪除狀態核對失敗：', error?.message || error);
  }
}

// No polling: reconcile only when a previously backgrounded tab becomes visible/focused.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void reconcileDeletedCloudChatParents();
});
window.addEventListener('focus', () => void reconcileDeletedCloudChatParents());

async function groupRename(groupId) {
  const g=groupPrototype;
  const target=g.groups.find(x=>x.id===groupId);
  if(!target||!window.mySupabase) { toast('找不到群組，請重新載入清單。');return; }
  const proposed=window.prompt('請輸入新的群組名稱（1–25 字）',target.name||'');
  if(proposed===null) return;
  const name=proposed.trim();
  if(!name||name.length>25) { toast('群組名稱需為 1–25 字。');return; }
  try {
    const {data:{user},error:authError}=await window.mySupabase.auth.getUser();
    if(authError||!user||user.id!==currentUser()?.uid) throw new Error('登入狀態已失效，請重新登入。');
    const {data,error}=await window.mySupabase.from('chat_groups').update({name,updated_at:new Date().toISOString()}).eq('id',groupId).eq('owner_id',user.id).is('archived_at',null).select('id');
    if(error) throw error;
    if(!data?.length) throw new Error('群組可能已封存，或目前帳號沒有操作權限。請重新載入清單。');
    await groupRefreshList();
    toast('群組已重新命名。');
  } catch(error) {
    toast(groupFriendlyError(error)||'重新命名失敗，請稍後重試。');
  }
}
async function groupArchive(groupId) {
  const g=groupPrototype;
  const target=g.groups.find(x=>x.id===groupId);
  if(!target||!window.mySupabase) { toast('找不到群組，請重新載入清單。');return; }
  if(!window.confirm('確定封存「'+target.name+'」？封存後會從目前群組清單隱藏，資料仍會保留。')) return;
  try {
    const {data:{user},error:authError}=await window.mySupabase.auth.getUser();
    if(authError||!user||user.id!==currentUser()?.uid) throw new Error('登入狀態已失效，請重新登入。');
    const {data,error}=await window.mySupabase.from('chat_groups').update({archived_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',groupId).eq('owner_id',user.id).is('archived_at',null).select('id');
    if(error) throw error;
    if(!data?.length) throw new Error('群組可能已封存，或目前帳號沒有操作權限。請重新載入清單。');
    if(g.active?.id===groupId) { g.active=null;g.messages=[];g.pendingRequest=null; }
    await groupRefreshList();
    toast('群組已封存；歷史資料仍保留。');
  } catch(error) {
    toast(groupFriendlyError(error)||'封存失敗，請稍後重試。');
  }
}
function groupList() { const g=groupPrototype;g.openRequestId=(g.openRequestId||0)+1;g.active=null;g.loading=false;g.sending=false;g.pendingRequest=null;g.openError='';g.failedGroupId=null;g.step=1;g.formError='';g.draft={name:'',world:'',mode:'shared',scenes:[{name:'初始相遇',description:''}],memberIds:[],playerName:state.account?.nickname||'玩家',playerPersona:state.account?.bio||'',worldCharacterId:''};groupCharacterSearch='';groupCharacterPickerPager=window.PoyozzListPagination.createState('groupCharacterPicker',{uid:null,request:groupCharacterPickerPager.request+1,items:[],initialized:false,error:''});if(route.page!=='group'||route.id||route.overlay) go({page:'group'}); else render(); }
function groupRestart() { groupList(); }
function chatSidebarToggleButton(mobileAction) {
  const isMobile=window.matchMedia && window.matchMedia('(max-width: 767px)').matches;
  const label=isMobile?'返回聊天列表':(hideList?'展開聊天列表':'收合聊天列表');
  const icon=isMobile?ICON.back:(hideList?ICON.forward:ICON.back);
  return `<button class="ghost" data-action="chat-sidebar-toggle" data-mobile-action="${mobileAction}" aria-label="${label}" title="${label}" aria-expanded="${hideList?'false':'true'}">${icon}</button>`;
}
window.PoyozzAffinityUI = window.PoyozzAffinityUI || {
  labels:{hostile:'敵對',dislike:'反感',wary:'戒備',first_meeting:'初次見面',acquaintance:'熟識',close:'親近',intimate:'親密',special:'特殊羈絆'},
  statusLabels:{unresolved:'',single:'',dating:'交往中',engaged:'未婚夫妻',married:'夫妻',divorced:'離異'},
  render(affinity,stage,variant='compact',relationshipStatus='single'){
    const label=this.labels[stage];
    const status=this.statusLabels[relationshipStatus]||'';
    const displayLabel=label+(status?'（'+status+'）':'');
    const score=Number(affinity);
    const tone=Number.isFinite(score)&&score<0?'is-negative':Number.isFinite(score)&&score>0?'is-positive':'is-neutral';
    const heartColor=tone==='is-negative'?'#b9a3d2':tone==='is-positive'?'#f4b9df':'#d8cde4';
    if(!label)return '<span class="poyozz-affinity-empty"><span class="poyozz-affinity-heart" aria-hidden="true" style="color:'+heartColor+'">♥</span><span>陌生人</span></span>';
    const statusMarkup=status?'<span class="poyozz-affinity-status" style="display:block;white-space:nowrap;text-align:center;font-size:.82em;line-height:1.15">（'+status+'）</span>':'';
    return '<span class="poyozz-affinity-ui '+variant+' '+tone+'" role="status" aria-label="好感度關係：'+displayLabel+'"><span class="poyozz-affinity-heart" aria-hidden="true">♥</span><span class="poyozz-affinity-label">'+label+statusMarkup+'</span></span>';
  }
};
async function loadStoryRelationshipState(session) {
  if (!session?.storyMode || !isUuid(session.id) || !window.mySupabase) return;
  const target = document.getElementById('storyRelationshipLabel');
  if (!target) return;
  try {
    const { data, error } = await window.mySupabase.rpc('get_relationship_status', {
      p_session_id: session.id
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) { target.remove(); return; }
    const affinity = Number(row.affinity);
    const label = window.PoyozzAffinityUI?.labels?.[row.relationship_stage];
    if (!Number.isInteger(affinity) || affinity < -100 || affinity > 100 || !label) {
      target.textContent = '關係資料待確認';
      return;
    }
    session.storyAffinity = affinity;
    session.storyRelationshipStage = row.relationship_stage;
    session.storyRelationshipEvents = Array.isArray(row.events) ? row.events : [];
    session.storyRelationshipResolved = String(row.relationship_status || 'single') !== 'single' || session.storyRelationshipEvents.length > 0;
    session.storyRelationshipStatus = session.storyRelationshipResolved ? (row.relationship_status || 'single') : 'unresolved';
    persist();
    target.innerHTML = window.PoyozzAffinityUI.render(affinity,row.relationship_stage,'story',session.storyRelationshipStatus);
  } catch (error) {
    console.warn('Story 關係狀態載入失敗：',error?.message||error);
    target.textContent = '關係資料暫時無法載入';
  }
}

function conversationSuggestionsHTML(s) {
  if(!s?.suggestions)return '';
  const hasPlayerMessage=typeof s?.hasUserMessageOverride==='boolean'?s.hasUserMessageOverride:hasUserMessage(s);
  const latestAssistantMessage=[...(s.messages||[])].reverse().find(message=>
    message.role==='assistant'&&Array.isArray(message.suggestedReplies)
  );
  const initialReplies=!hasPlayerMessage&&s.storyMode===true&&Array.isArray(s.initialSuggestedReplies)
    ?s.initialSuggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3):[];
  const replies=latestAssistantMessage
    ?latestAssistantMessage.suggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3)
    :(initialReplies.length?initialReplies:(Array.isArray(s.suggestedReplies)?s.suggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3):[]));
  return `<div class="suggestions">
    <details class="suggestions-panel"${replies.length>0?' open':''}>
      <summary>建議回覆 <span class="suggestions-count">${replies.length>0?`${replies.length} 則可選・點選卡片即可帶入`:'尚無建議回覆'}</span></summary>
      ${(!hasPlayerMessage&&s.encounterMode!==true&&initialReplies.length===0)||replies.length===0
        ? '<p class="suggestion-first-message-hint">本回合沒有建議回覆。</p>'
        : `<div class="suggestion-options" aria-label="選擇建議回覆">
            ${replies.map((_,index)=>`<button type="button" class="suggestion-light" data-action="suggestion-select" data-index="${index}" aria-label="第 ${index+1} 則建議" aria-pressed="${index===0?'true':'false'}"></button>`).join('')}
          </div>
          ${replies.map((reply,index)=>`<button type="button" class="suggestion-card${index===0?' active':''}" data-action="suggestion" data-index="${index}" data-text="${e(reply)}"><span class="suggestion-card-action">${e(reply)}</span></button>`).join('')}`}
    </details>
  </div>`;
}

function renderConversation() {
  const s = currentSession();
  if (s?.encounterMode === true && !window.PoyozzEncounterSceneLoaded && !window.PoyozzEncounterSceneLoadFailed) {
    if (!window.PoyozzEncounterSceneLoading) {
      window.PoyozzEncounterSceneLoading = loadRuntimeModule('./encounter-scene.js')
        .then(() => {
          window.PoyozzEncounterSceneLoaded = true;
          renderConversation();
        })
        .catch(error => {
          window.PoyozzEncounterSceneLoadFailed = true;
          console.error('相遇場景模組載入失敗：', error);
          toast('相遇場景暫時無法完整載入，請重新整理後再試。');
          renderConversation();
        })
        .finally(() => { window.PoyozzEncounterSceneLoading = null; });
    }
    return;
  }
  const c = sessionCharacter(s);
  const isConversationEntry = !!s && lastRenderedConversationId !== s.id;
  if (s) lastRenderedConversationId = s.id;
  // Search-result positioning is transient UI state. Clear stale state whenever
  // the player re-enters a conversation normally; a fresh search jump sets it again.
  if (isConversationEntry && s?.cloudSearchJump) s.cloudSearchJump = false;
  if (!s || !canAccessSessionCharacter(s,c)) {
    $('view').innerHTML = '<div class="empty">此對話不存在或無法存取。</div>';
    return;
  }
  if(s.cloudOwned)void hydrateCloudSessionCharacterImage(s);
  if(isConversationEntry){
    const sessionId=s.id,owner=currentUser();
    if(owner?.uid&&isUuid(sessionId)&&window.mySupabase){
      // A locally restored session may not yet carry cloudOwned metadata.
      // Hydrate first, then decide whether the read watermark needs a cloud write.
      void loadCloudChatSessions(owner,{onlySessionId:sessionId,listPage:false})
        .then(async()=>{
          const latest=state.sessions?.[sessionId];
          if(!latest||currentUser()?.uid!==owner.uid||route.page!=='conversation'||route.id!==sessionId)return;
          if(latest.cloudOwned&&latest.cloudOwnerUid===owner.uid){
            // Persist only after the owner-scoped RPC confirms the read watermark.
            await markCloudChatSessionRead(latest);
          }else{
            latest.lastReadAt=Number(latest.lastAssistantMessageAt)||0;
            persist();
          }
        })
        .catch(error=>console.warn('聊天室已讀狀態同步失敗：',error));
    }else{
      s.lastReadAt=Number(s.lastAssistantMessageAt)||0;
      persist();
    }
  }
  $('view').innerHTML = `
    <div class="chat-layout ${hideList ? 'hide-list' : ''}">
      ${chatListHTML()}
      <section class="panel chat-main">
        <div class="chat-heading">
          <div class="row between">
            <div class="row grow" style="gap:6px">
              ${chatSidebarToggleButton('chat-back')}
              <button class="ghost" data-action="session-detail" data-id="${e(s.id)}" style="padding:0"
                      aria-label="查看角色簡介">
                <span class="character-avatar-status ${characterIsOffline(c) ? 'is-offline' : ''}">
                  ${characterAvatarMarkup(c)}
                  <span class="character-status-dot" title="${characterIsOffline(c) ? '角色離線／已下架' : '角色公開中'}"></span>
                </span>
              </button>
              <div class="chat-identity-copy" style="display:flex;flex-direction:column;align-items:flex-start;min-width:0;gap:3px">
                <span class="chat-name ellipsis">${e(s.name || c.name)}</span>
                ${s.storyMode ? '<div id="storyRelationshipLabel" role="status">關係載入中</div>' : ''}
              </div>

            </div>
            <div class="row" style="gap:1px">
              <button class="ghost" data-action="chat-overlay" data-kind="search" aria-label="搜尋過往聊天記錄">${ICON.search}</button>
              <button class="ghost" data-action="phone-open" aria-label="角色手機" title="角色手機">${ICON.phone}</button>
              <span class="memory-photo-album-anchor"><button class="ghost" data-action="chat-overlay" data-kind="album" aria-label="回憶相簿">${ICON.album}</button></span>
              <button class="ghost" data-action="chat-settings-menu" aria-label="聊天功能選單" title="聊天功能選單">${ICON.menu}</button>
            </div>
          </div>
        </div>
        <div class="messages" id="messages"></div>
        <form class="composer" data-form="message">
          <div id="conversationSuggestions">${conversationSuggestionsHTML(s)}</div>
                    <div class="composer-input-row">
            <textarea id="messageInput" name="text" maxlength="1000" rows="1" placeholder="留空發送，角色會繼續說下去" aria-label="輸入對話">${e(drafts[s.id] || '')}</textarea>
          </div>
          <div class="composer-bottom-row">
            <div class="composer-bottom-left">
              <button type="button" class="composer-icon-button" data-action="toggle-chat-tools" aria-label="展開聊天功能" aria-expanded="false" title="更多功能">${ICON.plus}</button>
              <div class="chat-tools hidden" id="chatTools">
                <button type="button" data-action="memory-photo-capture" data-chat-type="single" data-chat-id="${e(s.id)}" data-roles="${e(JSON.stringify([{id:c.id,name:c.name,image:c.image||c.avatar_url||"",appearance:c.appearance||c.intro||""}]))}" data-user-avatar="${e(state.account?.avatar||"")}">📷 拍照</button>
                <button type="button" data-action="suggestions" aria-label="切換建議回覆" aria-pressed="${s.suggestions ? 'true' : 'false'}"><span>建議回覆</span><span class="suggestion-toggle-track" aria-hidden="true"><span class="suggestion-toggle-thumb"></span></span><span class="suggestion-toggle-state">${s.suggestions ? 'ON' : 'OFF'}</span></button>
              </div>
            </div>
            <div class="composer-bottom-right">
              <button type="button" class="composer-cost wallet-cost-button" data-action="wallet-cost-details" aria-label="查看本次預計扣款與持有資源" title="查看本次預計扣款與持有資源">${walletCostPreviewHTML(2)}</button>
              <button type="submit" class="primary composer-send" aria-label="送出或接續回應" title="送出">${ICON.send}</button>
            </div>
          </div>
        </form>
      </section>
    </div>`;
  const panel = $('view').querySelector('.chat-main');
  const selectedBackground=String(s.background||'avatar');
  // A saved memory photo is resolved asynchronously by memory-album.js.
  // Do not flash the character avatar while its signed URL is being loaded.
  const awaitingAuthoritativeBackground=s.cloudOwned===true&&s.cloudSessionDataLoaded!==true;
  const initialChatPhoto=selectedBackground==='none'||selectedBackground.startsWith('memory-photo:')||awaitingAuthoritativeBackground
    ? 'none'
    : `url(${JSON.stringify(safeImage(c.image))})`;
  panel.style.setProperty('--chat-photo',initialChatPhoto);
  // History pagination clicks are handled once by the shared document-level delegate.
  if(s.cloudOwned&&!s.cloudMessagesLoading&&(isConversationEntry||!s.cloudMessagesLoaded))void loadCloudSessionMessages(s.id,{refresh:true});
  renderMessages();
  if (s.storyMode) void loadStoryRelationshipState(s);

  if (route.chatOverlay) renderChatOverlay(route.chatOverlay);
  window.PoyozzChatRenderLifecycle?.run('afterSingleConversation', { session: s, panel });
}
function formatMessage(text) {
  // Single-asterisk narration may span multiple lines in character opening messages.
  return String(text).split(/(\*\*[\s\S]*?\*\*|\*(?!\*)[\s\S]+?\*(?!\*))/g).filter(Boolean).map(part => {
    const isDoubleNarration = part.startsWith('**') && part.endsWith('**') && part.length >= 4;
    const isSingleNarration = part.startsWith('*') && !part.startsWith('**') && part.endsWith('*') && !part.endsWith('**');
    if (isDoubleNarration) return `<em class="narration">${e(part.slice(2,-2))}</em>`;
    if (isSingleNarration) return `<em class="narration">${e(part.slice(1,-1))}</em>`;
    return part.trim() ? `<div class="bubble">${e(part.trim())}</div>` : '';
  }).join('');
}
function renderGroupOpeningContent(raw,roles=[]) {
  const segments=parseRoleplaySegments(String(raw||''),roles,{allowUnknownSpeakers:true,playerNames:currentPlayerSpeakerNames()});
  const content=segments.map(segment=>roleplaySegmentHTML(segment)).join('');
  return '<div class="group-opening-content">'+content+'</div>';
}
function conversationTypingIndicatorHTML() {
  return '<article class="message assistant-typing" role="status" aria-live="polite"><div class="message-content"><div class="typing-indicator"><span>對方正在回覆</span><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span></div></div></article>';
}
// **...** and *...* are narration markers. Legacy single-asterisk *...* narration remains supported.
// Roleplay speaker prefix display. The message author remains the authenticated player.
function currentPlayerSpeakerNames() {
  const account=currentUser()||{};
  return [...new Set([account.nickname,account.handle,account.displayName,account.name,'你']
    .map(value=>String(value||'').trim()).filter(Boolean))];
}
function parseRoleplaySegments(raw, roles = [], options = {}) {
  const text = String(raw ?? '');
  const segments = [];
  let foundPrefix = false;
  const lines = text.split(/\r?\n/u);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    // A single-star narration may intentionally span several paragraphs. Keep
    // the whole balanced block together instead of parsing each newline as speech.
    if (/^\s*\*(?!\*)/u.test(line) &&
        !/(^|[^*])\*(?!\*)/u.test(line.slice(line.search(/\*(?!\*)/u) + 1))) {
      const narrationLines = [line];
      let closingLine = -1;
      for (let scanIndex = lineIndex + 1; scanIndex < lines.length; scanIndex += 1) {
        if (/(^|[^*])\*(?!\*)\s*$/u.test(lines[scanIndex])) {
          closingLine = scanIndex;
          break;
        }
      }
      if (closingLine >= 0) {
        for (let scanIndex = lineIndex + 1; scanIndex <= closingLine; scanIndex += 1) {
          narrationLines.push(lines[scanIndex]);
        }
        segments.push({kind:'narration',speakerName:'',characterId:null,avatar:'',text:narrationLines.join('\n')});
        lineIndex = closingLine;
        continue;
      }
    }
    if (!line.trim()) continue;
    // Actions/narration are independent beats: they never inherit a speaker or avatar.
    if (/^\s*(?:\*(?!\*)[\s\S]+?\*(?!\*)|\*\*[\s\S]+?\*\*)\s*$/u.test(line)) {
      segments.push({kind:'narration',speakerName:'',characterId:null,avatar:'',text:line});
      continue;
    }
    const match = line.match(/^\s*([^:：\n]{1,40})[:：]\s*(.*)$/u);
    if (!match || !match[1].trim()) {
      // Legacy messages without an explicit speaker remain a plain bubble.
      // Do not infer the author from the previous line or attach a default avatar.
      segments.push({kind:options.isUser?'user':'plain',speakerName:'',characterId:null,avatar:'',text:line});
      continue;
    }
    const speakerName = match[1].trim();
    const playerNames = (Array.isArray(options.playerNames) ? options.playerNames : [])
      .map(name => String(name || '').trim()).filter(Boolean);
    if (playerNames.some(name => name.toLocaleLowerCase() === speakerName.toLocaleLowerCase())) {
      // A player's own identity is never a visible in-world speaker or NPC.
      segments.push({kind:'user',speakerName:'',characterId:null,avatar:'',text:match[2] || ''});
      continue;
    }
    const exact = roles.filter(role => String(role.name || '').trim() === speakerName);
    const spokenName = speakerName.replace(/\s*說$/u, '').trim();
    const spokenMatches = exact.length ? [] : roles.filter(role => String(role.name || '').trim() === spokenName);
    const role = exact.length === 1 ? exact[0] : spokenMatches.length === 1 ? spokenMatches[0] : null;
    // A player may address their active character by an alias; AI-authored
    // unknown names remain distinct supplementary speakers.
    // Explicit family/NPC labels are supplementary speakers, never aliases
    // for the active character. In player-authored messages the active-alias
    // fallback must not turn "我哥：" into the current character's avatar.
    const isNpcSpeaker = /^(?:我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|你姊|我弟|你弟|弟弟|我妹|你妹|妹妹|同事|同學|朋友|室友|主管|老闆|店員|服務生|醫生|護士|警察|司機|路人|客人|老師|同伴)$/u.test(speakerName);
    // In player-authored messages, an explicit but non-roster speaker label is
    // an NPC label, not an alias for the only active character. Otherwise
    // labels such as「同事：」inherit the character avatar in one-to-one chats.
    const activeAlias = !options.isUser && !role && !isNpcSpeaker && options.allowActiveAlias && roles.length === 1;
    const resolved = role || (activeAlias ? roles[0] : null);
    foundPrefix = true;
    const nestedNpc = resolved && String(match[2] || '').match(/^(我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|你姊|我弟|你弟|弟弟|我妹|你妹|妹妹)[:：]\s*(.*)$/u);
    if (nestedNpc) {
      // Recover old/history rows where the AI double-prefixed an NPC line.
      // The NPC remains a supplementary speaker and never inherits the active avatar.
      segments.push({kind:'temporary',speakerName:nestedNpc[1],characterId:null,avatar:'',text:nestedNpc[2] || ''});
      continue;
    }
    segments.push({
      kind:(isNpcSpeaker || (options.isUser && !role))?'temporary':(resolved?'character':(options.allowUnknownSpeakers?'temporary':(options.isUser?'user':'plain'))),
      speakerName:resolved?.name || speakerName,
      characterId:resolved?.id || null,
      avatar:resolved?.image || resolved?.avatar_url || '',
      text:match[2] || ''
    });
  }
  if (!segments.length) return [{kind:options.isUser?'user':'plain',speakerName:'',characterId:null,avatar:'',text}];
  return segments;
}
function renderCharacterSpeechSegments(raw, role = {}) {
  const name = String(role.name || '角色');
  const image = role.image || role.avatar_url || '';
  const avatar = image
    ? '<img class="avatar" src="' + e(safeImage(image)) + '" alt="">'
    : '<span class="avatar avatar-fallback">' + e([...name][0] || '角') + '</span>';
  const parts = String(raw || '').split(/(\*\*[\s\S]*?\*\*|\*(?!\*)[\s\S]+?\*(?!\*))/gu).filter(Boolean);
  return parts.map(part => {
    const isDoubleNarration = part.startsWith('**') && part.endsWith('**') && part.length >= 4;
    const isSingleNarration = part.startsWith('*') && !part.startsWith('**') && part.endsWith('*') && !part.endsWith('**');
    if (isDoubleNarration || isSingleNarration) {
      const narration = isDoubleNarration ? part.slice(2,-2) : part.slice(1,-1);
      return '<div class="roleplay-segment is-action"><div class="narration">' + e(narration) + '</div></div>';
    }
    return String(part).split(/\n+/u).map(line => line.trim()).filter(Boolean).map(line =>
      '<div class="roleplay-segment is-character"><div class="roleplay-segment-heading">' + avatar + '<span>' + e(name) + '</span></div>' + formatMessage(line) + '</div>'
    ).join('');
  }).join('');
}
function confirmChatMessageDeletion() {
  return confirm('確定刪除此訊息？此操作無法復原。');
}
async function copyChatMessageContent(content) {
  const text=String(content||'');
  if(navigator.clipboard&&isSecureContext){
    await navigator.clipboard.writeText(text);
    toast('已複製訊息。');
  }else{
    showDialog('複製訊息','<textarea readonly>'+e(text)+'</textarea>');
    $('modal').querySelector('textarea').select();
  }
}
function isLatestEditableChatMessage(messages,message,typeField,allowedTypes,blocked=false) {
  if(blocked||!message||!Array.isArray(messages)||!allowedTypes.includes(message[typeField]))return false;
  return messages.filter(item=>item[typeField]===message[typeField]).at(-1)?.id===message.id;
}
function renderMessageActionBar({id,copyAction,deleteAction,reportKind='',editAction,canEdit=false}) {
  const messageId=e(id);
  return '<div class="message-action-bar" aria-label="訊息操作">'+
    '<button type="button" class="message-action-icon" data-action="'+e(copyAction)+'" data-id="'+messageId+'" aria-label="複製" title="複製">'+ICON.copy+'</button>'+
    '<button type="button" class="message-action-icon" data-action="'+e(deleteAction)+'" data-id="'+messageId+'" aria-label="刪除" title="刪除">'+ICON.trash+'</button>'+
    (reportKind?'<button type="button" class="message-action-icon" data-action="report" data-kind="'+e(reportKind)+'" data-id="'+messageId+'" aria-label="舉報" title="舉報">'+ICON.flag+'</button>':'')+
    (canEdit?'<button type="button" class="message-action-icon" data-action="'+e(editAction)+'" data-id="'+messageId+'" aria-label="編輯" title="編輯">'+ICON.edit+'</button>':'')+
    '</div>';
}
function roleplaySegmentHTML(segment, options = {}) {
  if (segment.kind === 'narration') {
    const content=String(segment.text||'');
    return '<div class="roleplay-segment is-action"><div class="narration">'+formatMessage(content)+'</div></div>';
  }
  if (segment.kind === 'user') {
    const parts=String(segment.text || '').split(/(\*\*[\s\S]*?\*\*|\*(?!\*)[\s\S]+?\*(?!\*))/gu).filter(Boolean);
    return parts.map(part => {
      const isDoubleNarration=part.startsWith('**') && part.endsWith('**') && part.length>=4;
      const isSingleNarration=part.startsWith('*') && !part.startsWith('**') && part.endsWith('*') && !part.endsWith('**');
      if(isDoubleNarration||isSingleNarration){
        return '<div class="roleplay-segment is-action">'+formatMessage(part)+'</div>';
      }
      return '<div class="roleplay-segment is-player-speech">'+formatMessage(part)+'</div>';
    }).join('');
  }
  if (segment.kind === 'plain') return formatMessage(segment.text || '');
  const name = segment.speakerName;
  const temporaryHue = [...String(name || '?')].reduce((hash, char) => (hash * 31 + char.codePointAt(0)) >>> 0, 7) % 360;
  const characterAvatar = segment.kind !== 'user' && segment.avatar
    ? '<img class="avatar" src="' + e(safeImage(segment.avatar)) + '" alt="">'
    : '<span class="avatar avatar-fallback' + (segment.kind === 'user' ? ' player-avatar' : segment.kind === 'temporary' ? ' temporary-speaker-avatar' : '') + '"' + (segment.kind === 'temporary' ? ' style="--speaker-hue:' + temporaryHue + '" aria-label="補充角色預設頭像"' : '') + '>' + e(segment.kind === 'user' ? '你' : [...String(name || '?')][0] || '?') + '</span>';
  const typeClass = segment.kind === 'user' ? 'is-user' : segment.kind === 'character' ? 'is-character' : 'is-temporary';
  const parts = String(segment.text || '').split(/(\*(?!\*)[\s\S]+?\*(?!\*))/gu).filter(Boolean);
  return parts.map(part => {
    if (/^\*(?!\*)[\s\S]+?\*(?!\*)$/u.test(part)) {
      return '<div class="roleplay-segment is-action"><div class="narration">' + formatMessage(part) + '</div></div>';
    }
    return '<div class="roleplay-segment ' + typeClass + '"><div class="roleplay-segment-heading">' + characterAvatar + '<span>' + e(name) + '</span></div>' + formatMessage(part) + '</div>';
  }).join('');
}
// Chat syntax helpers are UI validation only; they do not invoke or route an AI model.
function parseMentionTarget(raw, roles = []) {
  const match = String(raw || '').match(/^@(.+?)(?:\s+|$)/u);
  if (!match) return {mentioned:false};
  const name = match[1].trim();
  const matches = roles.filter(role => String(role.name || '').trim() === name);
  if (matches.length === 1) return {mentioned:true,valid:true,name,characterId:matches[0].id || matches[0].characterId || null};
  return {mentioned:true,valid:false,name,reason:matches.length ? '同名角色無法唯一判定' : '找不到這位群組角色'};
}
function parsePlatformCommand(raw) {
  const match = String(raw || '').trim().match(/^\/([a-zA-Z][\w-]*)(?:\s+([\s\S]*))?$/u);
  return match ? {type:'platform',name:match[1].toLowerCase(),args:match[2] || ''} : {type:'none'};
}
function renderMessages(scroll = true) {
  if (!$('messages')) return;
  const s = currentSession();
  const c = sessionCharacter(s);
  if (!s || !c) return;
  const oldScroll = $('messages').scrollTop;
  const historyControl=s.cloudOwned
    ?((s.cloudSearchJump?'<div class="small muted" style="text-align:center;padding:6px">已定位到搜尋結果附近　<button type="button" class="ghost small" data-chat-search-return-latest="single">返回最新訊息</button></div>':'')+(s.cloudMessagesLoading?'<div class="small muted" style="text-align:center;padding:10px">正在載入聊天紀錄…</div>'
      :s.cloudMessagesError?'<div class="chat-history-control"><span>'+e(s.cloudMessagesError)+'</span> <button type="button" data-chat-history-action="'+(s.cloudMessagesErrorOlder?'older':'retry')+'">'+(s.cloudMessagesErrorOlder?'重試載入較早訊息':'重新載入')+'</button></div>'
      :s.cloudHasMoreMessages?'<div class="chat-history-control"><button type="button" class="primary small history-load-button" data-chat-history-action="older">載入更早的訊息</button></div>':''))
    :'';
  $('messages').innerHTML = historyControl + s.messages.filter(m =>
    !(s.cloudOwned && (!s.cloudMessagesLoaded || s.cloudMessagesLoading || s.cloudHasMoreMessages) && m.id === 'opening-' + s.id) &&
    !(m.role === 'user' && [GROUP_CONTINUE_SENTINEL, ENCOUNTER_DISCOVERY_SENTINEL].includes(String(m.text||'').trim()))
  ).map(m => {
    const user = m.role === 'user';
    const roles = [{id:c.id,name:c.name,image:c.image || c.avatar_url}];
    // Role prefixes can appear in AI replies as well as player-authored text.
    const displayText = replaceRoleplayVariables(m.text, currentUser()?.nickname || '你', c.name);
    // Always derive presentation from the authoritative raw message text.
    // displaySegments may survive in legacy session_data after an edit and must
    // never override newer chat_messages.content.
    const segments = parseRoleplaySegments(displayText, roles, {isUser:user,allowUnknownSpeakers:!user,playerNames:currentPlayerSpeakerNames()});
    const hasSpeaker = segments.some(segment => segment.kind === 'character' || segment.kind === 'temporary');
    const summonedByPlayer = user && segments.some(segment => segment.kind === 'character');
    const contentHTML = hasSpeaker || user
      ? '<div class="roleplay-segments">' + segments.map(segment => roleplaySegmentHTML(segment, {summonedByPlayer})).join('') + '</div>'
      : '<div class="roleplay-segments">' + segments.map(segment=>roleplaySegmentHTML(segment)).join('') + '</div>';
    const latestEditableMessage=isLatestEditableChatMessage(s.messages,m,'role',['user','assistant'],s.cloudSearchJump);
    const actionButtons=(m.role==='user'||m.role==='assistant')
      ? renderMessageActionBar({
          id:m.id,
          copyAction:'copy-message',
          deleteAction:'delete-message',
          reportKind:m.role==='assistant'?'AI訊息':'',
          editAction:'edit-message',
          canEdit:latestEditableMessage
        })
      : '';
    return `<article class="message ${user ? 'user' : ''} ${hasSpeaker && !user ? 'roleplay-prefixed-message' : ''}" data-message="${e(m.id)}">
      <div class="message-content">${contentHTML}${actionButtons}</div>
    </article>`;
  }).join('');
  if(s.activeTurnInFlight)$('messages').insertAdjacentHTML('beforeend',conversationTypingIndicatorHTML());
  $('messages').scrollTop = scroll ? $('messages').scrollHeight : oldScroll;
  const loadingHistory=!!(s.cloudOwned&&!s.cloudMessagesLoaded);
  const sendButton=$('view')?.querySelector('.chat-main .composer-send');
  if(sendButton){
    const sending=!!s?.activeTurnInFlight;
    sendButton.disabled=sending||loadingHistory;
    sendButton.innerHTML=sending?'<span aria-hidden="true">■</span>':ICON.send;
    sendButton.setAttribute('aria-label',sending?'訊息處理中':loadingHistory?'聊天紀錄載入中':'送出或接續回應');
    sendButton.title=sending?'訊息處理中':loadingHistory?'聊天紀錄載入中':'送出';
    sendButton.classList.toggle('is-sending',sending);
  }
  const messageInput=$('messageInput');
  if(messageInput&&loadingHistory){messageInput.disabled=true;messageInput.placeholder=s.cloudMessagesError?'聊天紀錄載入失敗，請重新載入':'正在載入聊天紀錄…';}
  else if(messageInput&&s.cloudOwned){messageInput.disabled=false;messageInput.placeholder='留空發送，角色會繼續說下去';}
  window.PoyozzChatRenderLifecycle?.run('afterMessages', { session: s, panel: $('view')?.querySelector('.chat-main') });
}
function memorySize(list) {
  return list.reduce((total,m) => total+countChars(m.text),0);
}
function addMemory(s,text) {
  const item = {id:id(),text,important:false,at:Date.now()};
  const result = window.POYOZZMemoryCapture?.appendMemoryWithLimit(s.memories,item,10000);
  if (!result?.added) {
    toast('重大記憶占滿容量，本次無法新增日記。');
    return;
  }
  s.memories = result.memories;
}

let chatMessageSearchState={key:'',query:'',offset:0,request:0,timer:null,loading:false,rows:[]};
let chatSearchJumpRequest=0;
const CHAT_SEARCH_PAGE_SIZE=window.PoyozzListPagination?.pageSize('chatSearch')||10;
function resetChatMessageSearchState(){
  if(chatMessageSearchState.timer)clearTimeout(chatMessageSearchState.timer);
  chatSearchJumpRequest++;
  chatMessageSearchState={key:'',query:'',offset:0,request:chatMessageSearchState.request+1,timer:null,loading:false,rows:[]};
}
function refreshOpenChatSearchAfterMutation(kind,id){
  if(route.chatOverlay!=='search')return;
  const ctx=currentChatSearchContext();
  if(!ctx||ctx.kind!==kind||ctx.id!==id)return;
  const query=String(chatMessageSearchState.query||$('chatMessageSearchInput')?.value||'').trim();
  if(query.length<2)return;
  if(chatMessageSearchState.timer)clearTimeout(chatMessageSearchState.timer);
  chatMessageSearchState.request++;
  chatMessageSearchState.loading=false;
  requestAnimationFrame(()=>void runChatMessageSearch(query,false));
}
function chatSearchSnippet(value,query){
  const text=String(value||'').replace(/\s+/gu,' ').trim(),q=String(query||'').trim();
  const index=text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());
  if(text.length<=150)return text;
  const start=Math.max(0,(index<0?0:index)-55);
  return (start?'…':'')+text.slice(start,start+150)+(start+150<text.length?'…':'');
}
function renderChatMessageSearchResults(rows=[],message='',hasMore=false){
  const list=rows.map(row=>'<button type="button" class="chat-search-result" data-chat-search-hit data-id="'+e(row.id)+'"><span class="row between"><strong>'+e(row.speaker||'角色')+'</strong><span class="small muted">'+e(row.stamp||'')+'</span></span><span class="chat-search-excerpt">'+e(chatSearchSnippet(row.content,row.query||''))+'</span></button>').join('');
  return (message?'<p class="small muted chat-search-status" role="status">'+e(message)+'</p>':'')+(list||(!message?'<div class="empty">沒有符合的訊息。</div>':''))+(hasMore?'<div class="chat-search-more"><button type="button" class="ghost small" data-chat-search-more>載入更多搜尋結果</button></div>':'');
}
function currentChatSearchContext(){
  if(route.page==='group')return groupPrototype.active?{kind:'group',id:groupPrototype.active.id,group:groupPrototype.active}:null;
  if(route.page==='conversation')return currentSession()?{kind:'single',id:currentSession().id,session:currentSession()}:null;
  return null;
}
async function runChatMessageSearch(query,append=false){
  const ctx=currentChatSearchContext(),node=$('chatMessageSearchResults'),q=String(query||'').trim();
  if(!ctx||!node)return;
  const key=ctx.kind+':'+ctx.id;
  if(chatMessageSearchState.key!==key||chatMessageSearchState.query!==q){
    chatMessageSearchState={key,query:q,offset:0,request:chatMessageSearchState.request+1,timer:null,loading:false,rows:[]};append=false;
  }
  if(q.length<2){chatMessageSearchState.rows=[];node.innerHTML=renderChatMessageSearchResults([],q?'請再輸入至少 2 個字。':'輸入至少 2 個字，搜尋目前開啟的聊天室。');return;}
  if(chatMessageSearchState.loading)return;
  const request=++chatMessageSearchState.request,offset=append?chatMessageSearchState.offset:0;
  chatMessageSearchState.loading=true;node.innerHTML=renderChatMessageSearchResults(chatMessageSearchState.rows,append?'正在載入更多結果…':'正在搜尋目前聊天室…');
  try{
    const client=window.mySupabase,uid=currentUser()?.uid;let rows=[];
    if(client&&uid&&isUuid(ctx.id)){
      const {data:{user},error:authError}=await client.auth.getUser();
      if(authError||user?.id!==uid||currentUser()?.uid!==uid)throw Error('登入狀態已變更，請重新登入。');
      const pattern='%'+q.replace(/[\\%_]/gu,'\\$&')+'%';
      if(ctx.kind==='single'){
        if(!ctx.session.cloudOwned||ctx.session.cloudOwnerUid!==uid||ctx.session.hidden||readDeletedChatTombstones(uid).sessions[ctx.id])throw Error('目前聊天室不可搜尋，請重新開啟後再試。');
        const {data,error}=await client.from('chat_messages').select('id,session_id,role,content,created_at')
          .eq('session_id',ctx.id).is('deleted_at',null).neq('content',ENCOUNTER_DISCOVERY_SENTINEL).neq('content',GROUP_CONTINUE_SENTINEL).ilike('content',pattern)
          .order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+CHAT_SEARCH_PAGE_SIZE-1);
        if(error)throw error;
        rows=(data||[]).map(r=>({...r,query:q,speaker:r.role==='user'?'你':sessionCharacter(ctx.session)?.name||'角色',stamp:new Date(r.created_at).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}));
      }else{
        if(groupPrototype.active?.id!==ctx.id||groupPrototype.ownerUid!==uid||readDeletedChatTombstones(uid).groups[ctx.id])throw Error('目前群組不可搜尋，請重新開啟後再試。');
        const {data,error}=await client.from('chat_group_messages').select('id,group_id,sequence_no,speaker_type,speaker_snapshot,content,created_at')
          .eq('group_id',ctx.id).is('deleted_at',null).ilike('content',pattern)
          .order('created_at',{ascending:false}).order('sequence_no',{ascending:false}).order('id',{ascending:false}).range(offset,offset+CHAT_SEARCH_PAGE_SIZE-1);
        if(error)throw error;
        rows=(data||[]).map(r=>({...r,query:q,speaker:r.speaker_type==='user'?'你':r.speaker_type==='system'?'系統':r.speaker_snapshot?.name||'角色',stamp:new Date(r.created_at).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}));
      }
    }else if(ctx.kind==='single'){
      rows=(ctx.session.messages||[]).filter(r=>![GROUP_CONTINUE_SENTINEL,ENCOUNTER_DISCOVERY_SENTINEL].includes(String(r.text||'').trim())&&String(r.text||'').toLocaleLowerCase().includes(q.toLocaleLowerCase())).slice().reverse().slice(offset,offset+CHAT_SEARCH_PAGE_SIZE)
        .map(r=>({id:r.id,query:q,content:r.text,speaker:r.role==='user'?'你':sessionCharacter(ctx.session)?.name||'角色',stamp:new Date(Number(r.at)||Date.now()).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}));
    }else{
      rows=(groupPrototype.messages||[]).filter(r=>String(r.content||'').toLocaleLowerCase().includes(q.toLocaleLowerCase())).slice().reverse().slice(offset,offset+CHAT_SEARCH_PAGE_SIZE)
        .map(r=>({id:r.id,query:q,content:r.content,speaker:r.speaker||'角色',stamp:r.createdAt||''}));
    }
    if(request!==chatMessageSearchState.request||currentChatSearchContext()?.kind!==ctx.kind||currentChatSearchContext()?.id!==ctx.id||$('chatMessageSearchInput')?.value.trim()!==q)return;
    chatMessageSearchState.rows=append?[...chatMessageSearchState.rows,...rows]:rows;
    chatMessageSearchState.offset=chatMessageSearchState.rows.length;
    node.innerHTML=renderChatMessageSearchResults(chatMessageSearchState.rows,'',rows.length===CHAT_SEARCH_PAGE_SIZE);
  }catch(error){if(request===chatMessageSearchState.request)node.innerHTML=renderChatMessageSearchResults(chatMessageSearchState.rows,error?.message||'搜尋失敗，請稍後重試。');}
  finally{if(request===chatMessageSearchState.request)chatMessageSearchState.loading=false;}
}
function closeChatSearchOverlay(){
  if(route.chatOverlay==='search'){
    const next={...route};delete next.chatOverlay;route=next;
    const depth=history.state?.personax?history.state.depth:0;
    history.replaceState({personax:true,depth,route:next},'',routeURL(next));
  }
  $('view').querySelector('.chat-main .chat-overlay')?.remove();
}
async function jumpToChatSearchHit(button){
  const ctx=currentChatSearchContext(),id=String(button.dataset.id||'');
  if(!ctx||!id)return;
  const request=++chatSearchJumpRequest;
  const client=window.mySupabase,uid=currentUser()?.uid;
  const isCurrent=()=>{const current=currentChatSearchContext();return request===chatSearchJumpRequest&&current?.kind===ctx.kind&&current?.id===ctx.id&&(ctx.kind==='single'?current.session===ctx.session:current.group===ctx.group)&&currentUser()?.uid===uid;};
  if(ctx.kind==='single'&&!ctx.session.cloudOwned){
    const n=[...($('messages')?.querySelectorAll('[data-message]')||[])].find(x=>x.dataset.message===id);
    if(n){closeChatSearchOverlay();n.scrollIntoView({behavior:'smooth',block:'center'});n.classList.add('search-hit-highlight');setTimeout(()=>n.classList.remove('search-hit-highlight'),1800);}else toast('這則訊息不在目前已載入的本機紀錄中。');return;
  }
  if(!client||!uid||!isUuid(id)){toast('目前無法連線或訊息識別碼無效，搜尋結果仍會保留。');return;}
  try{
    const {data:{user},error:authError}=await client.auth.getUser();
    if(authError||user?.id!==uid||currentUser()?.uid!==uid)throw Error('登入狀態已變更，請重新登入。');
    if(!isCurrent())return;
    if(ctx.kind==='single'){
      const s=ctx.session;if(s.cloudOwnerUid!==uid||s.hidden||readDeletedChatTombstones(uid).sessions[s.id])throw Error('目前聊天室不可存取。');
      const {data:t,error:te}=await client.from('chat_messages').select('id,session_id,role,content,created_at').eq('id',id).eq('session_id',s.id).is('deleted_at',null).maybeSingle();
      if(te)throw te;if(!t)throw Error('這則訊息已刪除或無法存取。');
      if(!isCurrent())return;
      const bf='created_at.lt.'+t.created_at+',and(created_at.eq.'+t.created_at+',id.lt.'+t.id+')';
      const af='created_at.gt.'+t.created_at+',and(created_at.eq.'+t.created_at+',id.gt.'+t.id+')';
      const [b,a]=await Promise.all([
        client.from('chat_messages').select('id,session_id,role,content,created_at').eq('session_id',s.id).is('deleted_at',null).or(bf).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(2),
        client.from('chat_messages').select('id,session_id,role,content,created_at').eq('session_id',s.id).is('deleted_at',null).or(af).order('created_at',{ascending:true}).order('id',{ascending:true}).limit(2)
      ]);
      if(b.error)throw b.error;if(a.error)throw a.error;
      if(!isCurrent())return;
      closeChatSearchOverlay();
      const all=[...(b.data||[]),t,...(a.data||[])].sort((x,y)=>String(x.created_at).localeCompare(String(y.created_at))||String(x.id).localeCompare(String(y.id)));
      s.messages=all.map(r=>({id:r.id,role:r.role==='user'?'user':'assistant',text:r.content||'',at:new Date(r.created_at).getTime(),cloudSynced:true}));
      const first=all[0];s.cloudOldestMessageCursor=first?{createdAt:first.created_at,id:first.id}:null;
      s.cloudHasMoreMessages=(b.data||[]).length===2;s.cloudMessagesLoaded=true;s.cloudSearchJump=true;
      renderMessages(false);
      requestAnimationFrame(()=>{const n=[...($('messages')?.querySelectorAll('[data-message]')||[])].find(x=>x.dataset.message===id);if(n){n.scrollIntoView({behavior:'smooth',block:'center'});n.classList.add('search-hit-highlight');setTimeout(()=>n.classList.remove('search-hit-highlight'),1800);}});
    }else{
      const g=ctx.group;if(g.id!==ctx.id||groupPrototype.ownerUid!==uid||readDeletedChatTombstones(uid).groups[g.id])return;
      const {data:t,error:te}=await client.from('chat_group_messages').select('id,group_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at').eq('id',id).eq('group_id',g.id).is('deleted_at',null).maybeSingle();
      if(te)throw te;if(!t)throw Error('這則群組訊息已刪除或無法存取。');
      if(!isCurrent())return;
      const bf='created_at.lt.'+t.created_at+',and(created_at.eq.'+t.created_at+',sequence_no.lt.'+t.sequence_no+'),and(created_at.eq.'+t.created_at+',sequence_no.eq.'+t.sequence_no+',id.lt.'+t.id+')';
      const af='created_at.gt.'+t.created_at+',and(created_at.eq.'+t.created_at+',sequence_no.gt.'+t.sequence_no+'),and(created_at.eq.'+t.created_at+',sequence_no.eq.'+t.sequence_no+',id.gt.'+t.id+')';
      const [b,a]=await Promise.all([
        client.from('chat_group_messages').select('id,group_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at').eq('group_id',g.id).is('deleted_at',null).or(bf).order('created_at',{ascending:false}).order('sequence_no',{ascending:false}).order('id',{ascending:false}).limit(2),
        client.from('chat_group_messages').select('id,group_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at').eq('group_id',g.id).is('deleted_at',null).or(af).order('created_at',{ascending:true}).order('sequence_no',{ascending:true}).order('id',{ascending:true}).limit(2)
      ]);
      if(b.error)throw b.error;if(a.error)throw a.error;if(!isCurrent())return;
      closeChatSearchOverlay();
      const all=[...(b.data||[]),t,...(a.data||[])].sort((x,y)=>String(x.created_at).localeCompare(String(y.created_at))||Number(x.sequence_no)-Number(y.sequence_no)||String(x.id).localeCompare(String(y.id)));
      g.messages=all.map(r=>{const snap=r.speaker_snapshot||{},m=g.members.find(x=>x.characterId===r.character_id)||g.members.find(x=>x.characterSnapshotId===snap.id||x.id===snap.id),type=r.speaker_type==='user'?'user':r.speaker_type==='system'?'system':'character';return {id:r.id,type,speaker:type==='user'?'你':type==='system'?'系統':snap.name||m?.name||'角色',characterId:r.character_id||null,speakerSnapshot:snap,content:type==='user'&&r.content===GROUP_CONTINUE_SENTINEL?'':r.content,createdAt:r.created_at};});
      const first=all[0];groupPrototype.historyCursor=first?{createdAt:first.created_at,sequenceNo:first.sequence_no,id:first.id}:null;
      groupPrototype.historyHasMore=(b.data||[]).length===2;groupPrototype.searchJump=true;groupPrototype.historyError='';groupPrototype.historyScrollAnchor=null;
      renderGroupConversation();
      requestAnimationFrame(()=>{const n=[...($('groupMessages')?.querySelectorAll('[data-message]')||[])].find(x=>x.dataset.message===id);if(n){n.scrollIntoView({behavior:'smooth',block:'center'});n.classList.add('search-hit-highlight');setTimeout(()=>n.classList.remove('search-hit-highlight'),1800);}});
    }
  }catch(error){if(request===chatSearchJumpRequest)toast(error?.message||'無法定位這則訊息。');}
}
async function returnChatToLatest(kind){
  if(kind==='single'){
    const s=currentSession(),uid=currentUser()?.uid;
    if(!s?.cloudOwned||s.cloudOwnerUid!==uid||!uid||s.hidden||readDeletedChatTombstones(uid).sessions[s.id])return;
    if(s.cloudMessagesLoading){toast('聊天紀錄仍在載入，請稍後再返回最新訊息。');return;}
    const previous=s.messages,pending=(s.messages||[]).filter(m=>m.cloudSynced!==true);
    s.messages=pending;s.cloudSearchJump=false;s.cloudMessagesLoaded=false;s.cloudOldestMessageCursor=null;s.cloudHasMoreMessages=false;
    const loaded=await loadCloudSessionMessages(s.id,{refresh:true});
    if(currentUser()?.uid!==uid||currentSession()?.id!==s.id)return;
    if(!loaded&&!readDeletedChatTombstones(uid).sessions[s.id]){
      s.messages=previous;s.cloudSearchJump=true;renderMessages(false);
      toast('最新訊息暫時無法載入，已保留目前搜尋定位。');
    }
  }else{
    const group=groupPrototype.active,uid=currentUser()?.uid;
    if(!group?.id||!uid||groupPrototype.ownerUid!==uid||readDeletedChatTombstones(uid).groups[group.id])return;
    if(groupPrototype.loading){toast('群組仍在載入，請稍後再返回最新訊息。');return;}
    await groupOpen(group.id);
  }
}

function formatStoryWorldTime(value) {
  const raw=String(value||'').trim();if(!raw)return '故事時間尚未確認';
  const match=raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if(match){
    const year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
    const date=new Date(Date.UTC(year,month-1,day));
    const dateLabel=date.toLocaleDateString('zh-TW',{weekday:'long',month:'numeric',day:'numeric',timeZone:'UTC'});
    return dateLabel+'　'+match[4]+':'+match[5];
  }
  const date=new Date(raw);if(!Number.isFinite(date.getTime()))return raw.slice(0,80);
  const dateLabel=date.toLocaleDateString('zh-TW',{weekday:'long',month:'numeric',day:'numeric'});
  const timeLabel=date.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
  return dateLabel+'　'+timeLabel;
}
const storyPhoneRuntimeCache = new Map();
let phoneModalHistoryGuard=false;
let phoneModalClosingByButton=false;
let phoneModalHistoryBaseState=null;
function ensurePhoneModalHistoryGuard(){
  if(phoneModalHistoryGuard)return;
  const base=history.state&&typeof history.state==='object'?{...history.state}:{};
  phoneModalHistoryBaseState=base;
  history.pushState({...base,personax:true,route:{...route},phoneModal:true},'',location.href);
  phoneModalHistoryGuard=true;
}
function closePhoneModalWithButton(modal){
  if(modal?.isConnected)modal.remove();
  if(!phoneModalHistoryGuard)return;
  phoneModalHistoryGuard=false;
  phoneModalClosingByButton=true;
  history.back();
}
async function renderPhoneModal() {
  try {
    await loadRuntimeModule('./phone-modal.js');
  } catch (error) {
    console.error('POYOZZ phone renderer failed to load.', error);
    toast('手機暫時無法載入，請重新整理後再試。');
    return;
  }
  const renderer = window.PoyozzPhoneModal;
  if (!renderer || typeof renderer.render !== 'function') {
    console.error('POYOZZ phone renderer is unavailable.');
    toast('手機暫時無法載入，請重新整理後再試。');
    return;
  }
  return renderer.render({
    ensurePoyozzPhoneStyles,
    toast,
    route,
    currentSession,
    groupPrototype,
    currentUser,
    state,
    sessionCharacter,
    replaceRoleplayVariables,
    isUuid,
    storyPhoneRuntimeCache,
    loadGroupMemorySummaries,
    countChars,
    normalizeStoryMemorySummaryText,
    groupMemorySummaryErrors,
    memorySize,
    formatStoryWorldTime,
    e,
    closePhoneModalWithButton,
    ensurePhoneModalHistoryGuard
  });
}
// Single and group diary editors follow the generated 30–100 character summary contract.
function normalizeStoryMemorySummaryText(value) {
  const text=String(value??'').replace(/\s+/g,' ').trim();
  const chars=Array.from(text);
  // Prompt length guidance must never hide an already-persisted valid summary.
  // Older batches can be shorter than 30 characters and still contain real memories.
  if(!chars.length)return '';
  if(chars.length<=100)return text;
  const clipped=chars.slice(0,100).join('');
  const sentenceEnd=Math.max(...['。','！','？','!','?'].map(mark=>clipped.lastIndexOf(mark)));
  return (sentenceEnd>=29?clipped.slice(0,sentenceEnd+1):clipped).trim();
}
async function loadStoryMemorySummary(session) {
  const target=document.getElementById('storyMemorySummary');
  const uid=currentUser()?.uid;
  if(!target||!session?.storyMode||!session.cloudOwned||session.cloudOwnerUid!==uid||!isUuid(session.id)||!window.mySupabase){
    if(target)target.innerHTML='<p class="small muted">此聊天室尚未同步到雲端，暫時無法讀取 AI 回憶摘要。</p>';
    return;
  }
  try{
    const {data:authData,error:authError}=await window.mySupabase.auth.getUser();
    if(authError||authData?.user?.id!==uid||currentUser()?.uid!==uid)throw new Error('登入狀態已變更');
    const {data,error}=await window.mySupabase.rpc('get_story_memory_summary',{p_session_id:session.id});
    if(error)throw error;
    if(currentUser()?.uid!==uid||!document.getElementById('storyMemorySummary'))return;
    const row=Array.isArray(data)?data[0]:data;
    if(!row){
      target.innerHTML='<p class="small muted">目前無法取得回憶摘要資料。</p>';
      return;
    }
    const status=String(row.generation_status||'collecting');
    const turns=Number(row.settled_turn_count)||0;
    const {data:summaryRows,error:summaryRowsError}=await window.mySupabase.rpc('get_story_memory_summaries',{p_session_id:session.id});
    if(summaryRowsError)throw summaryRowsError;
    if(currentUser()?.uid!==uid||!document.getElementById('storyMemorySummary'))return;
    const summaries=Array.isArray(summaryRows)?summaryRows.map(item=>({
      ...item,summary:normalizeStoryMemorySummaryText(item.summary||'')
    })):[];
    const totalChars=summaries.reduce((total,item)=>total+countChars(item.summary||''),0);
    const count=document.getElementById('storyMemoryCount');
    if(count)count.textContent=totalChars.toLocaleString();
    const meter=document.getElementById('storyMemoryMeter');
    if(meter)meter.style.width=Math.min(100,totalChars/10000*100)+'%';
    const cards=summaries.map(item=>{
      const important=Boolean(item.important);
      const batch=Number(item.batch_number)||0;
      return '<article class="memory-item diary-memory-card '+(important?'is-important':'')+'" data-story-memory-card="'+batch+'"><div class="diary-memory-head"><div class="diary-memory-actions"><label class="diary-check"><input type="checkbox" data-story-memory-batch="'+batch+'" '+(important?'checked':'')+'><span class="diary-heart">'+(important?'♥':'♡')+'</span><span>'+(important?'重大記憶':'設為重大記憶')+'</span></label><button type="button" class="diary-edit-icon" data-action="edit-story-memory" data-id="'+batch+'" aria-label="編輯回憶" title="編輯回憶">✎</button></div><span class="diary-memory-date">'+e(timeText(item.memory_at||item.created_at))+'</span></div><p class="prose diary-memory-text">'+e(item.summary||'')+'</p><form class="diary-memory-edit-form hidden" data-form="story-memory-edit" data-id="'+batch+'"><textarea name="text" maxlength="100" aria-label="編輯回憶內容">'+e(item.summary||'')+'</textarea><div class="diary-memory-edit-actions"><button type="button" data-action="cancel-story-memory-edit" data-id="'+batch+'">取消</button><button type="submit" class="primary">儲存</button></div></form>'+(important?'<p class="small diary-lock-note">♥ 已珍藏，不會被自動清除</p>':'')+'</article>';
    }).join('');
    if(cards){
      target.innerHTML=cards;
    }else{
      target.innerHTML='<p class="small muted">目前還沒有日記產生，再多多聊天對話吧！</p>';
    }
  }catch(error){
    if(document.getElementById('storyMemorySummary'))document.getElementById('storyMemorySummary').innerHTML='<p class="small muted">目前無法載入 AI 回憶摘要，請稍後重試。</p>';
    console.warn('載入 Story AI 回憶摘要失敗：',error?.message||error);
  }
}

function renderChatOverlay(kind) {
  const s = currentSession();
  const panel = $('view').querySelector('.chat-main');
  if (!s || !panel) return;
  if(kind==='search')resetChatMessageSearchState();
  const lifecycle = window.PoyozzChatRenderLifecycle;
  if (lifecycle && lifecycle.render('renderSingleOverlay', { kind, session: s, panel }, () => false).handled) return;
  if(kind==='settings'||kind==='settings-background'||kind==='delete-confirm'||kind==='manage-conversation'){renderChatSettingsOverlay(panel,false,kind);return;}
  if(kind==='encounter-dialogues'&&s.encounterMode){
    const characterName=sessionCharacter(s)?.name||'角色';
    const rows=(s.messages||[]).filter(message=>String(message.text||message.content||'').trim()).map(message=>{
      const speaker=message.role==='user'?'你':characterName;
      return '<article class="encounter-memory-message"><div class="row between"><strong>'+e(speaker)+'</strong><span class="small muted">'+e(timeText(message.at||message.created_at||0))+'</span></div><p>'+e(message.text||message.content||'')+'</p></article>';
    }).join('');
    panel.insertAdjacentHTML('beforeend','<section class="chat-overlay chat-settings-overlay" aria-label="本次對話紀錄"><div class="overlay-heading"><button class="ghost" data-action="chat-settings-back" aria-label="返回聊天功能" title="返回聊天功能">'+ICON.back+'</button><h2>本次對話</h2></div><p class="small muted">只顯示目前這次相遇的對話，不會混入其他相遇或故事模式。</p><div class="encounter-memory-detail">'+(rows||'<div class="empty">這次相遇還沒有對話內容。</div>')+'</div></section>');
    return;
  }
  const photos = s.album.filter(p => safeImage(p.url));
  const canTestCloudData = CHAT_DATA_TEST_MODE && s.cloudOwned &&
    currentUser()?.uid === s.cloudOwnerUid && hasUserMessage(s);
  const testBlockReason = !s.cloudOwned
    ? '目前聊天尚未確認為雲端同步聊天。請先使用已同步到雲端的聊天。'
    : currentUser()?.uid !== s.cloudOwnerUid
      ? '目前登入帳號不是這個雲端聊天的擁有者。'
      : !hasUserMessage(s)
        ? '這個聊天尚無玩家發送的訊息，請先送出一則訊息後再測試。'
        : '條件已符合，可以測試回憶與相簿同步。';
  const testControls = CHAT_DATA_TEST_MODE
    ? `<section class="panel stack" style="margin:10px 0;padding:12px">
        <strong>回憶／相簿同步測試工具</strong>
        <p class="small muted">${e(testBlockReason)}</p>
        <div class="row wrap">
          <button type="button" data-action="test-chat-memory" ${canTestCloudData ? '' : 'disabled'}>新增測試回憶</button>
          <button type="button" data-action="test-chat-photo" ${canTestCloudData ? '' : 'disabled'}>加入測試相片</button>
          <button type="button" data-action="clear-chat-test-data" ${canTestCloudData ? '' : 'disabled'}>清除測試資料</button>
        </div>
        <p class="small muted">測試模式：不呼叫 AI、不生圖、不扣鑽石或銀幣。這些按鈕只測試同步，不是下方相機圖示的產圖功能。</p>
      </section>
`
    : '';
  const content = kind === 'search'
    ? `<label class="field"><span>搜尋目前聊天室的訊息</span><input id="chatMessageSearchInput" type="search" placeholder="輸入訊息關鍵字（至少 2 字）…" autocomplete="off"></label>
      <div id="chatMessageSearchResults"><p class="small muted">輸入至少 2 個字，搜尋目前開啟的聊天室。</p></div>`
    : kind === 'diary'
      ? '<section class="diary-summary"><div class="diary-summary-head"><div><h3>把重要的瞬間，好好收藏</h3></div><div class="diary-count"><strong id="storyMemoryCount">'+(s.storyMode?'0':memorySize(s.memories)).toLocaleString()+'</strong><span>/ 10,000 字</span></div></div>'+(s.storyMode?'<div id="storyMemorySummary" class="memory-item" style="margin:12px 0;white-space:pre-wrap"><p class="small muted">正在載入 AI 回憶摘要…</p></div>':'')+'<div class="diary-meter"><span id="storyMemoryMeter" style="width:'+Math.min(100,(s.storyMode?0:memorySize(s.memories))/10000*100)+'%"></span></div></section>' +
        (s.storyMode ? '' : ((s.memories||[]).map(m => '<article class="memory-item diary-memory-card '+(m.important?'is-important':'')+'"><div class="diary-memory-head"><label class="diary-check"><input type="checkbox" data-memory="'+e(m.id)+'" '+(m.important?'checked':'')+'><span class="diary-heart">'+(m.important?'♥':'♡')+'</span><span>'+(m.important?'重大記憶':'設為重大記憶')+'</span></label><span class="diary-memory-date">'+e(timeText(m.at))+'</span></div><p class="prose diary-memory-text">'+e(m.text)+'</p>'+(m.important?'<p class="small diary-lock-note">♥ 已珍藏，不會被自動清除</p>':'<button type="button" class="diary-edit-button" data-action="edit-memory" data-id="'+e(m.id)+'">編輯這則回憶</button>')+'</article>').join('') || '<div class="empty diary-empty"><strong>你們的故事，正等待被收藏</strong><p>這裡會收藏整理後的回憶內容；累積 5 個已結算故事回合後，AI 會建立第一則摘要。</p></div>'))

    : `${testControls}<div class="album-grid">${photos.map(p => `
        <button class="photo-button" data-action="photo" data-id="${e(p.id)}">
          <img src="${e(safeImage(p.url))}" alt="回憶快照">
          <span class="photo-date">${p.testData ? '測試相片 · ' : ''}${e(timeText(p.at))}</span>
        </button>`).join('') || '<div class="empty">OH NO，你現在還沒有跟他有回憶哦。</div>'}
      </div>`;
  panel.insertAdjacentHTML('beforeend',`
    <section class="chat-overlay ${kind === 'diary' ? 'chat-settings-overlay' : ''}" aria-label="${kind === 'diary' ? '甜蜜日記' : kind === 'search' ? '搜尋過往聊天' : '回憶相簿'}">
      <div class="overlay-heading">
        <button class="ghost" data-action="${kind === 'diary' ? 'chat-settings-back' : 'back'}" aria-label="返回">${ICON.back}</button>
        <h2>${kind === 'diary' ? '甜蜜日記' : kind === 'search' ? '搜尋過往聊天' : '回憶相簿'}</h2>
      </div>${kind === 'album' ? '<div class="row wrap" style="margin-bottom:12px"><button type="button" data-action="persona">專屬人設設定</button><button type="button" data-action="chat-overlay" data-kind="diary">甜蜜日記</button></div>' : ''}${content}
    </section>`);
  if(kind==='diary'&&s.storyMode)void loadStoryMemorySummary(s);
}


function compactEncounterScheduleDescription(value){
  const original=String(value||'').trim();
  const count=text=>Array.from(text).length;
  if(count(original)>=10&&count(original)<=30)return original;
  const clauses=original.split(/[，,。；;：:]/).map(part=>part.trim()).filter(Boolean);
  let compact='';
  for(const clause of clauses){
    const candidate=compact?compact+'，'+clause:clause;
    if(count(candidate)>30)break;
    compact=candidate;
    if(count(compact)>=10)break;
  }
  if(count(compact)>=10){
    if(count(compact)<30&&!/[。！？!?]$/.test(compact))compact+='。';
    return compact;
  }
  const sliced=Array.from(original).slice(0,29).join('').replace(/[，,。；;：:]$/,'');
  return count(sliced)>=10?sliced+'。':original;
}

function classifyEncounterRepairSpace(activityValue,locationValue,requestedOutdoor){
  const activity=String(activityValue||'').normalize('NFKC');
  const location=String(locationValue||'').normalize('NFKC');
  if(/計程車|車內|車上|車廂|車裡|車中|搭車|乘車|駕車|開車|副駕|後座/.test(activity))return 'vehicle';
  if(/陽台/.test(activity)&&/抽菸|吸菸|抽煙/.test(activity))return 'indoor';
  if(/室內|家中|家裡|公寓裡|客戶家|客戶住處|修理電燈|組裝書架|搬家打包|除蟲|清理雜物|包廂|晚宴|家庭聚餐|吃午餐|吃早餐|吃晚餐|用餐|超商內|貨架前|店內|結帳|選購飲料|挑選飲料|購物/.test(activity))return 'indoor';
  if(/站在騎樓下|餐廳門口|店外|門外|外面等車|在門口|在街頭|街頭道別|街道上|站在路邊|在路邊|在街上|公園步道|戶外|沿著.{0,8}步道|下車後|走出車外|走出車門|下車道別|在路上散步/.test(activity))return 'outdoor';
  if(/^(客戶家|客戶住處|住所|住家|公寓|餐廳|餐館|小吃店|超商|便利商店|代辦所|公司|辦公室|咖啡廳|書店|百貨公司)$/i.test(location))return 'indoor';
  return requestedOutdoor?'outdoor':'indoor';
}

function autoCorrectEncounterScheduleOutput(rawText){
  const parsed=JSON.parse(String(rawText||''));
  if(!parsed||!Array.isArray(parsed.characters))throw new Error('行程 JSON 格式不正確');
  // Keep the repair fallback allowlist aligned with RAIN_FALLBACK_SCENE_KEYS
  // and the fixed scene catalog display names used by the schedule publisher.
  const fallbackLocations=new Set(['辦公大樓','機場','校園','百貨公司','中央醫院','夜間酒吧','展演空間','高級公寓','308公寓','便利商店','高級會所']);
  const locationAliases=new Map([
    ['livehouse','展演空間'],['live-house','展演空間'],['練團室','展演空間'],['展演廳','展演空間'],
    ['頂樓出租屋','308公寓'],['出租屋','308公寓'],['住所','308公寓'],
    ['公司','辦公大樓'],['辦公室','辦公大樓'],['酒吧','夜間酒吧'],['百貨','百貨公司'],
    ['學校','校園'],['大學','校園'],['醫院','中央醫院'],['便利店','便利商店'],
    ['路邊攤','商店街'],['小吃店','商店街'],['書店','商店街'],['咖啡廳','商店街'],['咖啡店','商店街'],['後巷','商店街']
  ]);
  const normalizeRepairLocation=value=>{
    const label=String(value||'').trim().normalize('NFKC');
    const compact=label.toLocaleLowerCase().replace(/\\s+/g,'');
    return locationAliases.get(compact)||label;
  };
  let changed=0;
  for(const character of parsed.characters){
    for(const dayType of ['weekday','holiday']){
      const blocks=character&&character.variants&&character.variants[dayType];
      if(!Array.isArray(blocks))continue;
      for(const block of blocks){
        for(const option of (Array.isArray(block&&block.options)?block.options:[])){
          const activity=String(option.activity||'').trim();
          const normalizedLocation=normalizeRepairLocation(option.location);
          if(normalizedLocation!==String(option.location||'').trim()){
            option.location=normalizedLocation;
            changed++;
          }
          const space=classifyEncounterRepairSpace(activity,option.location,option.is_outdoor===true);
          if(space==='vehicle'){
            if(/餐廳|小吃店/.test(String(option.location||''))){option.location='街頭';changed++;}
            const vehicleActivity='在計程車內送客戶回家，鬆開領口休息。';
            if(option.activity!==vehicleActivity){option.activity=vehicleActivity;changed++;}
          }else if(/客戶家|客戶住處/.test(String(option.location||''))&&/修理|組裝|搬家|打包|除蟲|清理/.test(activity)){
            const homeActivity=/搬家|打包/.test(activity)?'在客戶家協助搬家打包，整理物品。':/除蟲|清理/.test(activity)?'在客戶家協助除蟲並清理雜物。':'在客戶家修理電燈或組裝家具。';
            if(option.activity!==homeActivity){option.activity=homeActivity;changed++;}
          }else{
            const compactActivity=compactEncounterScheduleDescription(activity);
            if(compactActivity!==activity){option.activity=compactActivity;changed++;}
          }
          const shouldBeOutdoor=space==='outdoor';
          if(option.is_outdoor!==shouldBeOutdoor){option.is_outdoor=shouldBeOutdoor;changed++;}
          if(!shouldBeOutdoor){
            if(option.rain_fallback_location!==null||option.rain_fallback_activity!==null)changed++;
            option.rain_fallback_location=null;
            option.rain_fallback_activity=null;
          }else{
            const originalFallbackLocation=String(option.rain_fallback_location||'').trim();
            const fallbackLocation=normalizeRepairLocation(originalFallbackLocation);
            if(fallbackLocation!==originalFallbackLocation){
              option.rain_fallback_location=fallbackLocation;
              changed++;
            }
            const originalFallback=String(option.rain_fallback_activity||'');
            const fallbackActivity=compactEncounterScheduleDescription(originalFallback);
            if(!fallbackLocations.has(fallbackLocation)||Array.from(fallbackActivity).length<8||Array.from(fallbackActivity).length>30){
              option.rain_fallback_location='便利商店';
              option.rain_fallback_activity='改到便利商店內避雨，買杯熱飲休息。';
              changed++;
            }else if(fallbackActivity!==originalFallback){
              option.rain_fallback_activity=fallbackActivity;changed++;
            }
          }
        }
      }
    }
  }
  return {text:JSON.stringify(parsed,null,2),changed};
}

async function loadEncounterScheduleRepairOutputs(){
  const container=document.getElementById('encounterScheduleRepairOutputs');
  if(!container)return;
  container.textContent='正在讀取保留的 AI 原始回覆…';
  try{
    const {data,error}=await window.mySupabase.functions.invoke('encounter-schedule-organizer',{body:{mode:'repair_list'}});
    if(error)throw error;
    const outputs=Array.isArray(data?.outputs)?data.outputs:[];
    const history=Array.isArray(data?.published_history)?data.published_history:[];
    const historyHtml=history.length?'<section class="stack" style="padding:12px;border:1px solid var(--border);border-radius:12px"><strong>已自動放置｜待官方後台審核</strong><p class="small muted" style="margin:0">測試介面只顯示紀錄；不在作者端審核，也不標記完成。</p>'+history.map(item=>'<article class="stack" style="padding:10px;border:1px solid var(--border);border-radius:10px"><strong>'+e(item.character_name||'角色')+'</strong><span class="small muted">已自動放置 · 待官方後台審核</span><span class="small muted">'+(item.created_at?new Date(item.created_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'')+'</span></article>').join('')+'</section>':'';
    if(!outputs.length){
      container.innerHTML=historyHtml||'<p class="small muted">目前沒有可人工補正的失敗回覆。若失敗發生於原始回覆留存功能上線前，系統會保留失敗與用量紀錄，略過該角色，不會自動重試。</p>';
      return;
    }
    container.innerHTML=historyHtml+outputs.map(item=>{
      const outputId=e(item.id||'');
      const hasSavedRevision=typeof item.latest_revision_text==='string'&&item.latest_revision_text.length>0;
      const editorText=e(hasSavedRevision?item.latest_revision_text:item.raw_response_text||'');
      const revisionStatus=String(item.latest_revision_status||'');
      const needsReconciliation=item.job_status==='needs_reconciliation';
      const revisionLabel=needsReconciliation?'上次發布結果待核對；重新驗證後可再次嘗試發布':revisionStatus==='published'?'最近版本已發布':revisionStatus==='draft'?'已保存草稿，尚未發布':revisionStatus==='invalid'?'已保存上次修改（尚未通過驗證）':revisionStatus==='publish_failed'?'已保存上次修改（發布失敗）':hasSavedRevision?'已載入上次保存的修改':'目前顯示原始 AI 回覆';
      const errors=Array.isArray(item.validation_errors)?item.validation_errors.join('、'):'';
      const finish=e(item.finish_reason||'未提供');
      const model=e(item.response_model||item.requested_model||'未知模型');
      const status=e(item.failure_code||item.status||'待檢查');
      const created=item.created_at?new Date(item.created_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'';
      const truncation=item.raw_output_truncated||item.response_body_truncated?'（原始內容有截斷，請先確認內容是否完整）':'';
      return '<article class="panel stack" style="padding:12px">'+
        '<strong>'+e(item.character_name||'角色')+' · '+status+'</strong>'+
        '<p class="small muted">'+model+'｜finish_reason：'+finish+'｜HTTP '+Number(item.http_status||0)+'｜'+e(created)+truncation+'</p>'+
        (errors?'<p class="small muted">驗證問題：'+e(errors)+'</p>':'')+
        '<p class="small muted" data-encounter-repair-draft-status="'+outputId+'">'+e(revisionLabel)+'</p>'+
        '<textarea rows="12" maxlength="500000" data-encounter-repair-output="'+outputId+'" spellcheck="false" style="width:100%;font-family:monospace">'+editorText+'</textarea>'+
        '<p class="small muted">先「儲存修改」就會保存草稿；重新登入後會載入最近保存的版本。發布前仍會重新驗證，不會呼叫 AI。</p>'+
        '<div class="row wrap"><button type="button" data-action="save-encounter-schedule-repair-draft" data-output-id="'+outputId+'">儲存修改（不發布）</button><button type="button" data-action="auto-repair-encounter-schedule-output" data-output-id="'+outputId+'" '+(truncation?'disabled title="原始回覆不完整，不能自動修正"':'')+'>自動修正後發布</button><button type="button" data-action="repair-encounter-schedule-output" data-output-id="'+outputId+'">驗證目前文字並發布</button><button type="button" class="ghost" data-action="hide-encounter-schedule-output" data-output-id="'+outputId+'">從修復清單隱藏</button></div>'+
      '</article>';
    }).join('');
  }catch(error){
    container.textContent='目前無法讀取失敗回覆；請確認測試環境資料庫 migration 已套用。';
    console.warn('Encounter schedule repair list failed:',error?.message||error);
  }
}

function renderCharacterProfilePreview(profile, characterName, model) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return "";
  const labels = {
    identity_background: "身分與背景",
    core_personality: "核心個性",
    inner_motivations: "內在動機",
    emotional_response_patterns: "情緒反應",
    relationship_dynamics: "關係互動",
    behavior_and_agency: "行為與主動性",
    knowledge_boundaries: "知識界線",
    appearance_markers: "外觀特徵",
    speech_style: "說話風格",
    life_context: "生活脈絡",
    ooc_rules: "角色一致性規則",
    author_private_context: "作者私密補充"
  };
  const summaries = Object.entries(labels).map(([key, label]) => {
    const section = profile[key];
    if (!section || typeof section !== "object") return "";
    const items = Array.isArray(section.items) ? section.items
      : Array.isArray(section.tendencies) ? section.tendencies
      : Array.isArray(section.rules) ? section.rules : [];
    const content = items.map(item => typeof item === "string" ? item : item?.content || item?.rule || "")
      .filter(Boolean).slice(0, 12).map(item => '<li>'+e(item)+'</li>').join("");
    const nested = key === "life_context" && !items.length
      ? Object.entries(section).map(([subKey, subSection]) => {
          const subItems = Array.isArray(subSection?.items) ? subSection.items : [];
          return subItems.length ? '<li><strong>'+e(subKey)+'</strong>：'+subItems.map(item=>e(item?.content||"")).filter(Boolean).join("；")+'</li>' : "";
        }).join("")
      : "";
    const html = content || nested;
    return '<section style="padding:8px 0;border-bottom:1px solid var(--border)"><strong>'+e(label)+' · '+e(section.status||"")+'</strong>'+(html?'<ul class="small" style="margin:5px 0 0;padding-left:20px">'+html+'</ul>':'<p class="small muted" style="margin:4px 0 0">目前沒有可顯示的整理項目</p>')+'</section>';
  }).join("");
  const unknowns = Array.isArray(profile.unknowns) ? profile.unknowns : [];
  const conflicts = Array.isArray(profile.source_conflicts) ? profile.source_conflicts : [];
  const unknownMarkup = '<section style="padding:8px 0;border-bottom:1px solid var(--border)"><strong>待確認的未知資訊 · '+unknowns.length+'</strong>'+(unknowns.length?'<ul class="small" style="margin:5px 0 0;padding-left:20px">'+unknowns.map(item=>'<li>'+e(item)+'</li>').join('')+'</ul>':'<p class="small muted" style="margin:4px 0 0">沒有待確認的未知資訊</p>')+'</section>';
  const conflictMarkup = '<section style="padding:8px 0;border-bottom:1px solid var(--border)"><strong>來源衝突 · '+conflicts.length+'</strong>'+(conflicts.length?'<ul class="small" style="margin:5px 0 0;padding-left:20px">'+conflicts.map(item=>'<li><strong>'+e(item?.topic||"待釐清項目")+'</strong>：'+e(item?.description||"")+'</li>').join('')+'</ul>':'<p class="small muted" style="margin:4px 0 0">沒有發現來源衝突</p>')+'</section>';
  const insufficientReason = profile.ooc_rules?.insufficient_source_reason;
  const raw = e(JSON.stringify(profile, null, 2));
  return '<article class="panel stack" style="padding:12px;gap:8px"><div><strong>'+e(characterName||"角色")+'｜AI 角色資料整理結果</strong><p class="small muted" style="margin:4px 0 0">'+e(model||"DeepSeek V4 Flash 0423")+' · 已保存，可先檢查</p></div>'+summaries+unknownMarkup+conflictMarkup+(insufficientReason?'<p class="small muted">角色一致性規則資料不足：'+e(insufficientReason)+'</p>':'')+'<details><summary class="small">查看完整 JSON（含來源依據與待釐清項目）</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;font-size:11px">'+raw+'</pre></details></article>';
}

function renderExistingEncounterSchedules(rows, characterName, characterId) {
  const schedules = Array.isArray(rows) ? rows : [];
  if (!schedules.length) return '<p class="small muted">這位角色目前沒有可編輯的有效行程。</p>';
  const editable = schedules.map(row => ({
    id: row.id, weekday: row.weekday, day_type: row.day_type,
    start_time: row.start_time, end_time: row.end_time, location_key: row.location_key,
    location_description: row.location_description, activity: row.activity,
    scene_description: row.scene_description, priority: row.priority, is_active: row.is_active,
    source_type: row.source_type, variant_key: row.variant_key, variant_weight: row.variant_weight,
    special_event_key: row.special_event_key, encounter_greeting: row.encounter_greeting,
    is_outdoor: row.is_outdoor, rain_fallback_location_key: row.rain_fallback_location_key,
    rain_fallback_activity: row.rain_fallback_activity, rain_fallback_greeting: row.rain_fallback_greeting
  }));
  return '<section class="panel stack" style="padding:12px;gap:10px">' +
    '<strong>既有行程｜' + e(characterName || '角色') + '（JSON 可編輯）</strong>' +
    '<p class="small muted" style="margin:0">共 ' + schedules.length + ' 筆有效行程。可直接修改下方 JSON 後儲存；只更新有變動的行程，不呼叫 AI、不重建整份資料。每筆行程的 id 請保留。</p>' +
    '<textarea id="encounterExistingSchedulesJson" rows="18" spellcheck="false" style="width:100%;font-family:monospace;font-size:12px;white-space:pre;overflow:auto">' + e(JSON.stringify(editable, null, 2)) + '</textarea>' +
    '<div class="row wrap" style="justify-content:flex-end"><button type="button" data-action="save-existing-encounter-schedules" data-character-id="' + e(characterId || '') + '">儲存行程修改</button></div>' +
    '<p id="encounterExistingSchedulesSaveStatus" class="small muted" style="margin:0">純查看不會觸發 AI；儲存作者修改後，才會依來源變更規則重新整理。</p>' +
  '</section>';
}
async function loadEncounterScheduleTestTools(){
  const section=document.getElementById('encounterScheduleTestTools');
  if(!section)return;
  section.hidden=false;
  const status=section.querySelector('#encounterScheduleTestStatus');
  const button=section.querySelector('[data-action="organize-encounter-schedules"]');
  const profileButton=section.querySelector('[data-action="organize-character-profile"]');
  if(button){button.disabled=true;button.dataset.aiEnabled='false';button.dataset.profileReady='false';}
  if(profileButton){profileButton.disabled=true;profileButton.dataset.aiEnabled='false';}
  const client=window.mySupabase;
  if(!client){
    if(status)status.textContent='目前無法連線至測試服務。';
    return;
  }
  try{
    const {data,error}=await client.functions.invoke('encounter-schedule-organizer',{body:{mode:'status'}});
    if(!error&&data?.test_mode!==true){
      section.hidden=true;
      return;
    }
    section.hidden=false;
    if(error||data?.enabled!==true){
      if(status)status.textContent=currentUser()?.uid
        ?'測試模式已啟用，但目前無法確認帳號登入狀態；請重新登入後重試。'
        :'請先登入測試帳號；目前不會發出 AI 呼叫。';
      return;
    }
    const pending=Number(data.pending_character_count||0);
    const processing=Number(data.processing_character_count||0);
    const failed=Number(data.failed_character_count||0);
    const profileStatus=document.getElementById('characterProfileTestStatus');
    const profilePreview=document.getElementById('characterProfilePreview');
    let profileReady=false;
    let profileTargetAvailable=false;
    let profileJobStatus='unknown';
    let profileTargetName='';
    let profileAvailableAt=0;
    let profileStatusError=false;
    try{
      const {data:profileData,error:profileError}=await client.functions.invoke('character-profile-organization-worker',{body:{mode:'status'}});
      if(profileError||!profileData)throw profileError||new Error('profile_status_unavailable');
      profileReady=profileData.profile_ready===true;
      profileTargetAvailable=!!profileData.next_character_id;
      if(profileButton)profileButton.dataset.profileCharacterId=String(profileData.next_character_id||'');
      profileJobStatus=String(profileData.profile_job_status||'missing');
      profileTargetName=String(profileData.next_character_name||'角色');
      profileAvailableAt=profileData.profile_available_at?new Date(profileData.profile_available_at).getTime():0;
      const profileWaiting=profileAvailableAt>Date.now();
      const inspectionName=String(profileData.inspection_character_name||'');
      if(profileStatus)profileStatus.textContent=
        (inspectionName?'目前檢視：'+inspectionName+' 的既有角色資料（唯讀）。':'目前沒有已保存的角色資料可供檢視。')+
        (profileTargetAvailable?'｜下一位待生成：'+profileTargetName+'。':'｜目前沒有待生成行程的公開角色。')+
        (profileReady?' 下一位角色的資料也已整理完成，可檢查後進行第二步。':
          profileJobStatus==='processing'?' 下一位角色正在整理中。':
          profileJobStatus==='failed'?' 下一位角色上次整理失敗：'+String(profileData.profile_error_code||'unknown')+'。':
          profileWaiting?' 下一位角色稍後才可重試：'+new Date(profileAvailableAt).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):
          profileTargetAvailable?' 下一位角色尚未完成資料整理。':'');
      if(profilePreview)profilePreview.innerHTML=profileData.inspection_profile
        ?renderCharacterProfilePreview(profileData.inspection_profile,inspectionName,profileData.inspection_model)
        :'';
      const schedulePreview=document.getElementById('encounterScheduleExistingPreview');
      if(schedulePreview)schedulePreview.innerHTML=renderExistingEncounterSchedules(
        profileData.inspection_schedules, inspectionName, profileData.inspection_character_id
      );
      if(profileButton){
        const enabled=profileTargetAvailable&&!profileReady&&!profileWaiting&&profileJobStatus!=='processing';
        profileButton.dataset.aiEnabled=enabled?'true':'false';
        profileButton.dataset.profileRetry=profileJobStatus==='failed'?'true':'false';
        profileButton.textContent=!profileTargetAvailable
          ?'目前沒有待生成角色'
          :profileJobStatus==='failed'
            ?'手動重試下一位：'+profileTargetName
            :'AI 整理下一位角色資料：'+profileTargetName;
        profileButton.disabled=!enabled;
      }
      const scheduleButton=document.querySelector('[data-action="organize-encounter-schedules"]');
      if(scheduleButton)scheduleButton.textContent=profileTargetAvailable
        ?'AI 生成下一位角色行程與場景：'+profileTargetName
        :'目前沒有待生成角色';
      
    }catch(profileError){
      profileStatusError=true;
      if(profileStatus)profileStatus.textContent='角色資料狀態讀取失敗；為避免未整理就呼叫行程 AI，第二步已暫停。';
      if(profilePreview)profilePreview.innerHTML='';
      if(profileButton){profileButton.disabled=true;profileButton.dataset.aiEnabled='false';}
      console.warn('Character Profile manual status failed:',profileError?.message||profileError);
    }
    const reconciliation=Number(data.needs_reconciliation_count||0);
    const needsReview=Number(data.needs_review_character_count||0);
    const blocked=processing>0||reconciliation>0;
    const canRun=pending>0&&!blocked;
    const lastRun=data.last_batch_completed_at?new Date(data.last_batch_completed_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'尚未執行';
    const queueHint=blocked
      ?'目前暫停生成，請先確認處理中工作或待核對結果。'
      :pending>0
        ?'本次只處理待處理佇列中的下一位角色，每次一位。'+(failed>0?'；另有 '+failed+' 位失敗紀錄保留，不會自動重試。':'')
        :failed>0
          ?'目前沒有待處理角色；'+failed+' 位失敗紀錄已保留，不會自動重試。'
          :'目前沒有待處理角色。';
    if(status)status.textContent=data.status_available===false
      ?'測試環境已確認；目前無法讀取佇列狀態。'
      :'待處理：'+pending+' 位｜處理中：'+processing+' 位｜失敗：'+failed+' 位｜待核對：'+reconciliation+' 位｜待人工審核：'+needsReview+' 位｜'+
        queueHint+'｜上次成功完成：'+lastRun+(data.last_batch_status?'（'+data.last_batch_status+'）':'');
    if(button){
      const scheduleEnabled=canRun&&profileReady&&!profileStatusError;
      button.dataset.aiEnabled=scheduleEnabled?'true':'false';
      button.dataset.profileReady=profileReady?'true':'false';
      button.disabled=!scheduleEnabled;
    }
    const reconciliationContainer=document.getElementById('encounterScheduleReconciliationItems');
    if(reconciliationContainer){
      const items=Array.isArray(data.reconciliation_jobs)?data.reconciliation_jobs:[];
      reconciliationContainer.innerHTML=items.length?items.map(item=>{
        const batchId=e(item.batch_id||'');
        const characterId=e(item.character_id||'');
        const started=item.started_at?new Date(item.started_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'時間未提供';
        const code=e(item.failure_code||item.job_error_code||'unknown');
        return '<article class="panel stack" style="padding:12px">'+
          '<strong>'+e(item.character_name||'角色')+'｜待核對</strong>'+
          '<p class="small muted">批次時間：'+e(started)+'｜錯誤代碼：'+code+'｜已嘗試 '+Number(item.attempt_count||0)+' 次</p>'+
          '<p class="small">AI 供應商的請求結果目前無法確認；可能已完成，也可能已產生供應商費用。此操作只會將工作標記為終止失敗，不會重試 AI，也不會刪除原批次或用量紀錄。</p>'+
          '<div class="row wrap"><button type="button" data-action="resolve-encounter-schedule-reconciliation" data-batch-id="'+batchId+'" data-character-id="'+characterId+'">確認終止此待核對工作</button></div>'+
        '</article>';
      }).join(''):'<p class="small muted">目前沒有待核對工作。</p>';
    }
    const reviewContainer=document.getElementById('encounterScheduleManualReviewItems');
    if(reviewContainer){
      const items=Array.isArray(data.manual_review_jobs)?data.manual_review_jobs:[];
      reviewContainer.innerHTML=items.length?items.map(item=>{
        const name=e(item.character_name||'角色');
        const reason=e(item.reason||'worldview_manual_review_required');
        const updated=item.updated_at?new Date(item.updated_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'時間未提供';
        return '<article class="panel stack" style="padding:12px">'+
          '<strong>'+name+'｜待人工審核</strong>'+
          '<p class="small muted">原因：'+reason+'｜保留時間：'+e(updated)+'</p>'+
          '<p class="small">行程會先依角色設定自動生成並發布；低信心舊角色會列在此處供日後人工核對，核對不會阻擋行程先行出現。</p>'+
          '<div class="row wrap"><button type="button" data-action="worldview-review-decision" data-character-id="'+e(item.character_id||'')+'" data-decision="modern_map_compatible">判定為現代地圖適用</button><button type="button" class="ghost" data-action="worldview-review-decision" data-character-id="'+e(item.character_id||'')+'" data-decision="not_applicable">判定不適用（保留既有資料）</button></div>'+
        '</article>';
      }).join(''):'<p class="small muted">目前沒有待人工審核的未知世界觀角色。</p>';
    }
    void loadEncounterScheduleRepairOutputs();
  }catch(error){
    section.hidden=true;
    if(button){button.disabled=true;button.dataset.aiEnabled='false';}
    console.warn('Encounter schedule test status failed:',error?.message||error);
  }
}

document.addEventListener('click',async event=>{
  const saveSchedulesButton=event.target.closest('[data-action="save-existing-encounter-schedules"]');
  if(saveSchedulesButton){
    event.preventDefault();
    const characterId=String(saveSchedulesButton.dataset.characterId||'');
    const editor=document.getElementById('encounterExistingSchedulesJson');
    const status=document.getElementById('encounterExistingSchedulesSaveStatus');
    if(!characterId||!editor||!window.mySupabase)return;
    let edited;
    try{
      edited=JSON.parse(editor.value);
      if(!Array.isArray(edited))throw new Error('JSON 必須是陣列');
      if(!edited.length)throw new Error('至少保留一筆行程，避免誤刪整份行程表');
      if(edited.length>500)throw new Error('單份行程最多 500 筆');
      if(edited.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw new Error('每筆行程都必須是物件');
    }catch(error){
      if(status)status.textContent='JSON 格式或資料錯誤：'+(error?.message||'請檢查內容');
      return;
    }
    saveSchedulesButton.disabled=true;
    if(status)status.textContent='正在驗證並安全儲存行程（包含新增、修改與移除）…';
    try{
      const {data,error}=await window.mySupabase.rpc('replace_character_schedules_from_editor',{
        p_character_id:characterId,
        p_rows:edited
      });
      if(error)throw error;
      const result=data&&typeof data==='object'?data:{};
      if(status)status.textContent='儲存完成：更新 '+Number(result.updated||0)+' 筆、新增 '+Number(result.inserted||0)+' 筆、移除 '+Number(result.deleted||0)+' 筆。正在重新讀取確認…';
      await loadEncounterScheduleTestTools();
      if(status)status.textContent='行程已儲存並重新讀取確認；既有行程 ID 已保留，新增行程由資料庫建立 ID，移除的行程已實際刪除。';
    }catch(error){
      if(status)status.textContent='儲存失敗：'+(error?.message||'請稍後重試');
    }finally{
      saveSchedulesButton.disabled=false;
    }
    return;
  }
  const profileButton=event.target.closest('[data-action="organize-character-profile"]');
  if(profileButton){
    event.preventDefault();
    if(profileButton.dataset.aiEnabled!=='true'||profileButton.disabled)return;
    const retryFailed=profileButton.dataset.profileRetry==='true';
    const confirmMessage=retryFailed
      ?'上次 AI 整理結果不確定（provider_outcome_unknown）。再次執行可能造成前次已完成的模型請求重複計費。是否明確重新整理目前角色？不扣玩家銀幣或鑽石。'
      :'將使用 AI 整理目前下一位待生成行程角色的資料，會產生模型服務成本，但不扣玩家銀幣或鑽石。每次只處理一位；完成後先檢查結果，再決定是否執行行程生成。要繼續嗎？';
    if(!window.confirm(confirmMessage))return;
    profileButton.disabled=true;
    const profileStatus=document.getElementById('characterProfileTestStatus');
    if(profileStatus)profileStatus.textContent=retryFailed?'正在明確重新排入失敗角色並重新整理…':'正在整理下一位角色資料，請稍候…';
    try{
      if(retryFailed){
        const characterId=String(profileButton.dataset.profileCharacterId||'');
        if(!characterId)throw new Error('profile_retry_character_missing');
        const {data:enqueueData,error:enqueueError}=await window.mySupabase.rpc('enqueue_character_profile_organization',{p_character_id:characterId});
        if(enqueueError)throw enqueueError;
        if(!enqueueData||!['pending','processing','completed'].includes(String(enqueueData.status||'')))throw new Error('profile_retry_enqueue_not_confirmed');
      }
      const {data,error}=await window.mySupabase.functions.invoke('character-profile-organization-worker',{body:{mode:'manual'}});
      if(error)throw error;
      if(data?.status==='completed'){
        toast('角色資料整理完成，已保存。請先檢查整理結果，再按第二步生成行程。');
      }else if(data?.status==='already_completed'){
        toast('這位角色的資料已整理完成，沒有再次呼叫 AI。');
      }else if(data?.status==='failed'){
        toast('角色資料整理失敗：'+String(data.error_code||'unknown')+'；失敗紀錄已保留，未自動重試。');
      }else{
        toast('角色資料整理狀態：'+String(data?.status||data?.error||'未知狀態'));
      }
      await loadEncounterScheduleTestTools();
    }catch(error){
      toast('角色資料整理未完成；請查看後端診斷，系統不會自動重試。');
      console.warn('Character Profile manual trigger failed:',error?.message||error);
      await loadEncounterScheduleTestTools();
    }finally{
      const current=document.querySelector('#encounterScheduleTestTools [data-action="organize-character-profile"]');
      if(current)current.disabled=current.dataset.aiEnabled!=='true';
    }
    return;
  }
  const worldviewButton=event.target.closest('[data-action="worldview-review-decision"]');
  if(worldviewButton){
    event.preventDefault();
    const characterId=String(worldviewButton.dataset.characterId||'');
    const decision=String(worldviewButton.dataset.decision||'');
    const modernDecision=decision==='modern_map_compatible';
    const confirmText=modernDecision
      ?'請確認：此角色確實適用現代地圖。確認後只會加入待生成佇列，不會立即呼叫 AI；之後執行排程工作時才可能產生 AI 成本。'
      :'請確認：此角色不適用現代地圖。確認後會結束人工審核，並保留既有行程與招呼池，不會刪除資料。';
    if(!characterId||!['modern_map_compatible','not_applicable'].includes(decision)||!window.confirm(confirmText))return;
    worldviewButton.disabled=true;
    try{
      const {data,error}=await window.mySupabase.rpc('review_encounter_schedule_worldview',{
        p_character_id:characterId,
        p_decision:decision
      });
      if(error)throw error;
      if(data?.ai_invoked!==false)throw new Error('review_rpc_result_invalid');
      toast(modernDecision?'已確認現代地圖適用，角色已加入待生成佇列；尚未呼叫 AI。':'已完成不適用判定，既有行程與招呼池均保留。');
      await loadEncounterScheduleTestTools();
    }catch(error){
      toast('人工審核保存失敗；原待審核狀態會保留。');
      console.warn('Encounter worldview review failed:',error?.message||error);
    }finally{
      worldviewButton.disabled=false;
    }
    return;
  }
  const reconcileButton=event.target.closest('[data-action="resolve-encounter-schedule-reconciliation"]');
  if(reconcileButton){
    event.preventDefault();
    if(!window.confirm('請確認：無法判定先前 AI 請求是否已完成或計費。確認後只會將這筆工作標記為終止失敗，不會再次呼叫 AI；原批次與用量紀錄會保留。若之後重新生成，會是新的 AI 請求並可能再次產生成本。要繼續嗎？'))return;
    reconcileButton.disabled=true;
    try{
      const {data,error}=await window.mySupabase.functions.invoke('encounter-schedule-organizer',{
        body:{mode:'reconcile_confirm',batch_id:reconcileButton.dataset.batchId,character_id:reconcileButton.dataset.characterId}
      });
      if(error)throw error;
      if(data?.status==='resolved_without_retry'){
        toast('待核對工作已標記為終止失敗；沒有重試 AI，原紀錄已保留。');
        await loadEncounterScheduleTestTools();
      }else{
        toast('待核對工作尚未完成處理：'+String(data?.error||data?.status||'未知狀態'));
      }
    }catch(error){
      toast('待核對工作處理失敗；原安全鎖仍會保留。');
      console.warn('Encounter schedule reconciliation failed:',error?.message||error);
    }finally{
      reconcileButton.disabled=false;
    }
    return;
  }
  const button=event.target.closest('[data-action="organize-encounter-schedules"]');
  if(!button)return;
  if(button.dataset.aiEnabled!=='true'||button.disabled)return;
  event.preventDefault();
  button.disabled=true;
  const status=document.getElementById('encounterScheduleTestStatus');
  if(status)status.textContent='正在整理公開角色行程，請稍候…';
  try{
    const {data:authData,error:authError}=await window.mySupabase.auth.getSession();
    const accessToken=authData?.session?.access_token;
    if(authError||!accessToken)throw new Error('unauthorized');
    const response=await fetch('/api/encounter-schedule-organizer',{
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+accessToken},
      body:JSON.stringify({mode:'manual'})
    });
    const data=await response.json().catch(()=>({error:'invalid_response'}));
    if(!response.ok||data?.error||Number(data?.http_status)>=400)throw new Error(String(data?.error||'schedule_request_failed'));
    const state=String(data?.status||'unknown');
    if(state==='completed'||state==='partial'){
      window.PoyozzCityMap?.refreshScenes?.();
      window.PoyozzCityMap?.refreshSchedules?.();
      const sceneStatus=data.scene_publish_status==='failed'?'；場景文案更新失敗，請檢查後端記錄':data.scene_publish_status==='partial'?'；有 '+Number(data.skipped_scene_count||0)+' 個場景因資格或地圖名額限制未發布':'；場景資料更新 '+Number(data.published_scene_count||0)+' 個';
      const retryStatus=state==='partial'?'；另有 '+Number(data.failed_character_count||0)+' 位角色保留待重試':'';
      toast('本次待整理 '+Number(data.queued_character_count||0)+' 位；已完成 '+Number(data.published_character_count||0)+' 位，無匹配地點 '+Number(data.unplaced_character_count||0)+' 位'+retryStatus+sceneStatus+'。');
    }
    else if(state==='no_pending_jobs')toast('目前沒有待整理的公開角色行程。');
    else if(state==='waiting_threshold'||state==='cooldown')toast('目前無法執行整理：'+state);
    else toast('行程整理結果：'+state);
    await loadEncounterScheduleTestTools();
  }catch(error){
    toast('行程整理失敗，待處理資料會保留；請稍後再試。');
    console.warn('Encounter schedule test trigger failed:',error);
  }finally{
    const current=document.querySelector('#encounterScheduleTestTools [data-action="organize-encounter-schedules"]');
    if(current)current.disabled=current.dataset.aiEnabled!=='true';
  }
});


document.addEventListener('input',event=>{
  const textarea=event.target.closest('[data-encounter-repair-output]');
  if(!textarea)return;
  const outputId=textarea.getAttribute('data-encounter-repair-output')||'';
  const status=document.querySelector('[data-encounter-repair-draft-status="'+outputId+'"]');
  if(status)status.textContent='有尚未保存的修改';
});

document.addEventListener('click',async event=>{
  const loadButton=event.target.closest('[data-action="load-encounter-schedule-repairs"]');
  if(loadButton){
    event.preventDefault();
    await loadEncounterScheduleRepairOutputs();
    return;
  }
  const saveDraftButton=event.target.closest('[data-action="save-encounter-schedule-repair-draft"]');
  if(saveDraftButton){
    event.preventDefault();
    const outputId=saveDraftButton.dataset.outputId||'';
    const textarea=document.querySelector('[data-encounter-repair-output="'+outputId+'"]');
    if(!textarea||textarea.value.trim().length<2)return toast('請先輸入要保存的完整行程內容。');
    saveDraftButton.disabled=true;
    try{
      const {data,error}=await window.mySupabase.functions.invoke('encounter-schedule-organizer',{
        body:{mode:'repair_draft',output_id:outputId,corrected_response:textarea.value}
      });
      if(error)throw error;
      if(data?.status!=='draft_saved'||data?.ai_called!==false||data?.published!==false)throw new Error('repair_draft_save_result_invalid');
      const status=document.querySelector('[data-encounter-repair-draft-status="'+outputId+'"]');
      if(status)status.textContent='已保存草稿（尚未發布）'+(data.saved_at?' · '+new Date(data.saved_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'');
      toast('修改已保存。重新登入後會載入這份草稿；目前尚未發布，也沒有呼叫 AI。');
    }catch(error){
      toast('草稿保存失敗；目前文字仍留在畫面，請勿關閉頁面。');
      console.warn('Encounter schedule repair draft save failed:',error?.message||error);
    }finally{saveDraftButton.disabled=false;}
    return;
  }
  const autoRepairButton=event.target.closest('[data-action="auto-repair-encounter-schedule-output"]');
  if(autoRepairButton){
    event.preventDefault();
    const outputId=autoRepairButton.dataset.outputId||'';
    const textarea=document.querySelector('[data-encounter-repair-output="'+outputId+'"]');
    if(!textarea||!textarea.value.trim())return toast('找不到完整的原始行程內容。');
    let corrected;
    try{corrected=autoCorrectEncounterScheduleOutput(textarea.value);}
    catch(error){return toast(error&&error.message?error.message:'無法解析原始行程。');}
    if(!window.confirm('將依 POYOZZ 空間規則自動修正室內／戶外／車內判斷、地點與超長描述，保留時段、選項與權重，然後立即驗證並發布？不會呼叫 AI。'))return;
    autoRepairButton.disabled=true;
    textarea.value=corrected.text;
    try{
      const {data,error}=await window.mySupabase.functions.invoke('encounter-schedule-organizer',{
        body:{mode:'repair',output_id:outputId,corrected_response:corrected.text}
      });
      if(error&&data&&data.status!=='validation_failed')throw error;
      if(data&&data.status==='validation_failed'){
        toast('自動修正後仍有驗證問題：'+(data.validation_errors||[]).join('、')+'；修正版已保留在文字框，可再人工調整。');
      }else if(data&&data.status==='completed'){
        toast('顧言行程已自動修正並發布；未重新呼叫 AI。');
        window.PoyozzCityMap?.refreshScenes?.();
        window.PoyozzCityMap?.refreshSchedules?.();
        await loadEncounterScheduleRepairOutputs();
        await loadEncounterScheduleTestTools();
      }else{
        toast('自動修正結果：'+String(data&& (data.error||data.status)||'未知狀態'));
      }
    }catch(error){
      toast('自動修正發布未完成；原始 AI 回覆仍完整保留。');
      console.warn('Encounter schedule auto-repair failed:',error&&error.message?error.message:error);
    }finally{autoRepairButton.disabled=false;}
    return;
  }
  const hideButton=event.target.closest('[data-action="hide-encounter-schedule-output"]');
  if(hideButton){
    event.preventDefault();
    const outputId=hideButton.dataset.outputId||'';
    if(!outputId||!window.confirm('只會將這筆原始回覆從修復清單隱藏；原始 AI 回覆與所有修正版本仍會保留，不會刪除資料，也不會呼叫 AI。要繼續嗎？'))return;
    hideButton.disabled=true;
    try{
      const {data,error}=await window.mySupabase.functions.invoke('encounter-schedule-organizer',{body:{mode:'repair_hide',output_id:outputId}});
      if(error)throw error;
      if(data?.status!=='hidden'||data?.ai_called!==false||data?.original_preserved!==true)throw new Error('repair_hide_result_invalid');
      toast('已從修復清單隱藏；原始回覆與修正歷程仍保留，沒有呼叫 AI。');
      await loadEncounterScheduleRepairOutputs();
    }catch(error){
      toast('隱藏失敗；原始回覆與修正歷程均未刪除。');
      console.warn('Encounter schedule repair hide failed:',error?.message||error);
    }finally{ hideButton.disabled=false; }
    return;
  }
  const repairButton=event.target.closest('[data-action="repair-encounter-schedule-output"]');
  if(!repairButton)return;
  event.preventDefault();
  const outputId=repairButton.dataset.outputId||'';
  const textarea=document.querySelector('[data-encounter-repair-output="'+outputId+'"]');
  if(!textarea||!textarea.value.trim())return toast('請先填入完整的 JSON 修正版。');
  if(!window.confirm('將直接驗證文字框目前的內容；不會自動改字。通過後立即發布，不會呼叫 AI，原始 AI 回覆仍會保留。'))return;
  repairButton.disabled=true;
  try{
    const {data,error}=await window.mySupabase.functions.invoke('encounter-schedule-organizer',{
      body:{mode:'repair',output_id:outputId,corrected_response:textarea.value}
    });
    if(error&&data?.status!=='validation_failed')throw error;
    if(data?.status==='validation_failed'){
      toast('修正版尚未通過檢查：'+(data.validation_errors||[]).join('、'));
    }else if(data?.status==='completed'){
      toast('人工補正已通過驗證並發布；沒有再次呼叫 AI。');
      window.PoyozzCityMap?.refreshScenes?.();
      window.PoyozzCityMap?.refreshSchedules?.();
      await loadEncounterScheduleRepairOutputs();
      await loadEncounterScheduleTestTools();
    }else{
      toast('人工補正結果：'+String(data?.error||data?.status||'未知狀態'));
    }
  }catch(error){
    toast('人工補正未完成；原始 AI 回覆仍會保留。');
    console.warn('Encounter schedule manual repair failed:',error?.message||error);
  }finally{
    repairButton.disabled=false;
  }
});

/* One cumulative top-up membership ladder shared by Shop and MY profile. */
const POYOZZ_TOPUP_MEMBER_TIERS=[
  {level:0,name:'星塵會員',threshold:0},
  {level:1,name:'白銀會員',threshold:5000},
  {level:2,name:'黃金會員',threshold:20000},
  {level:3,name:'白金會員',threshold:80000},
  {level:4,name:'鑽石會員',threshold:180000},
  {level:5,name:'星耀會員',threshold:300000}
];
function getTopupMembershipTier(totalTwd){
  const total=Math.max(0,Number(totalTwd)||0);
  return POYOZZ_TOPUP_MEMBER_TIERS.reduce((current,item)=>total>=item.threshold?item:current,POYOZZ_TOPUP_MEMBER_TIERS[0]);
}

function renderTopupMembershipCard(totalTwd,monthlyStatus='',showHistory=true){
  const topupTotal=Math.max(0,Number(totalTwd)||0);
  const tier=getTopupMembershipTier(topupTotal);
  const tierNext=POYOZZ_TOPUP_MEMBER_TIERS[tier.level+1]||null;
  const progress=tierNext?Math.max(0,Math.min(100,(topupTotal-tier.threshold)/(tierNext.threshold-tier.threshold)*100)):100;
  const tierProgressLabel=tierNext?Math.min(topupTotal,tierNext.threshold).toLocaleString()+' / '+tierNext.threshold.toLocaleString():topupTotal.toLocaleString()+' / 300,000';
  return '<section class="store-member-level-card store-member-level-lv'+tier.level+'"><div class="store-member-top"><div><small>MEMBER LEVEL</small><h2>'+tier.name+'</h2></div><div class="store-member-level-number">Lv'+tier.level+'</div></div><div class="store-member-progress-track"><div class="store-member-progress-fill" style="width:'+progress.toFixed(2)+'%"></div></div><div class="store-member-progress-caption"><strong>'+tierProgressLabel+'</strong><span>'+(tierNext?'Lv'+tierNext.level+' · '+tierNext.name:'MAX LEVEL')+'</span></div><div class="store-member-total"><span>累積儲值</span><strong>NT$'+topupTotal.toLocaleString()+'</strong></div>'+(monthlyStatus?'<div class="store-member-monthly-status">'+e(monthlyStatus)+'</div>':'')+(showHistory?'<button class="store-history-link store-member-history" data-action="ledger">儲值紀錄　↗</button>':'')+'</section>';
}
/* Account */
let poyozzShopStylesReady = false;
let poyozzShopStylesPromise = null;
function ensurePoyozzShopStyles() {
  if (poyozzShopStylesReady) return Promise.resolve(true);
  if (poyozzShopStylesPromise) return poyozzShopStylesPromise;
  poyozzShopStylesPromise = new Promise(resolve => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = './store-shop.css';
    link.onload = () => { poyozzShopStylesReady = true; resolve(true); };
    link.onerror = () => { poyozzShopStylesPromise = null; resolve(false); };
    document.head.appendChild(link);
  });
  return poyozzShopStylesPromise;
}
let poyozzPhoneStylesReady = false;
let poyozzPhoneStylesPromise = null;
function ensurePoyozzPhoneStyles() {
  if (poyozzPhoneStylesReady) return Promise.resolve(true);
  if (poyozzPhoneStylesPromise) return poyozzPhoneStylesPromise;
  poyozzPhoneStylesPromise = new Promise(resolve => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = './phone-ui.css';
    link.onload = () => { poyozzPhoneStylesReady = true; resolve(true); };
    link.onerror = () => { poyozzPhoneStylesPromise = null; resolve(false); };
    document.head.appendChild(link);
  });
  return poyozzPhoneStylesPromise;
}
function renderShop() {
  if (!poyozzShopStylesReady) {
    $('view').innerHTML = '<div class="empty">正在載入商城…</div>';
    void ensurePoyozzShopStyles().then(loaded => {
      if (route?.page !== 'shop') return;
      if (loaded) {
        renderShop();
        return;
      }
      $('view').innerHTML = '<div class="empty">商城樣式載入失敗，請重新嘗試。<button id="retryShopStyles" type="button">重新載入</button></div>';
      $('retryShopStyles')?.addEventListener('click', () => renderShop(), { once: true });
    });
    return;
  }
  const u=currentUser();
  if(u?.uid&&window.mySupabase&&window.__poyozzShopBonusLedgerUid!==u.uid){window.__poyozzShopBonusLedgerUid=u.uid;void loadWalletLedger('diamond').then(ok=>{if(ok&&state.account?.uid===u.uid&&route.page==='shop')renderShop();else if(!ok)window.__poyozzShopBonusLedgerUid=null;});}
  const diamonds=Number(u?.diamonds||0).toLocaleString();
  const topupTotal=Math.max(0,Number(u?.totalTopupTwd||0));
  const membershipCard=renderTopupMembershipCard(topupTotal,'',Boolean(u));
  const packs=[{code:'twd_60',amount:200,price:60},{code:'twd_150',amount:525,price:150},{code:'twd_290',amount:1050,price:290},{code:'twd_850',amount:3200,price:850},{code:'twd_1390',amount:5400,price:1390},{code:'twd_2690',amount:11000,price:2690}];
  $('view').innerHTML='<div class="stack store-page store-night-page" style="gap:22px">'+'<section class="store-night-hero store-shop-hero"><div class="store-night-hero-copy"><h1>POYOZZ SHOP</h1><p class="store-shop-tagline"><span>讓心動不再受限</span><span>延續每一個專屬的秘密對話</span></p></div></section>'+membershipCard+(!u?'<p class="store-guest-note">登入後即可查看個人累積儲值與會員進度；購買鑽石及月費方案需先登入。</p>':'')+'<section><div class="store-section-heading store-package-heading"><div><small>DIAMOND SUPPLY</small><h2>鑽石儲值</h2></div></div><div class="store-package-grid">'+packs.map((item,i)=>{const first=!u||!state.ledger.some(x=>x.currency==='diamond'&&x.reason==='首儲優惠贈鑽'&&x.referenceId===item.code);const bonus=Math.round(item.amount*.3);const packageNames=['小資鑽石包','基本鑽石包','輕量鑽石包','暢享鑽石包','尊享鑽石包','豪華鑽石包'];const packageArtworkClasses=['store-package-small','store-package-basic','store-package-light','store-package-delight','store-package-premium','store-package-luxury'];return '<article class="store-crystal-package'+(packageArtworkClasses[i]?' '+packageArtworkClasses[i]:'')+'"><div class="store-package-topline"><span>'+packageNames[i]+'</span>'+'<b class="store-package-first-badge store-first-bonus-circle'+(first?'':' store-package-first-badge-hidden')+'">First 30% bonus</b>'+'</div>'+'<div class="store-package-diamond-count"><strong>'+item.amount.toLocaleString()+'</strong><span>鑽石</span></div>'+'<div class="store-package-bonus-line'+(first?'':' store-package-bonus-muted')+'">'+(first?'首次贈 <strong>+'+bonus.toLocaleString()+'</strong> · 總計 '+(item.amount+bonus).toLocaleString()+' 鑽':'　')+'</div>'+'<div class="store-package-bottom"><strong>NT$'+item.price.toLocaleString()+'</strong><button type="button" class="store-package-buy" data-action="test-diamond-package" data-id="'+item.code+'">'+(u?'購買':'登入後購買')+'</button></div></article>';}).join('')+'</div><p class="store-package-footnote">首儲優惠依每個儲值級距分別計算；月費會員同樣享有符合資格的首儲贈鑽。</p></section><section class="store-policy-area" aria-label="商店服務與交易說明" style="padding:16px 18px;border:1px solid var(--border);border-radius:16px;background:var(--panel);text-align:center"><p class="small" style="margin:0;line-height:1.8;color:var(--muted)">購買前請詳細閱讀<a href="./policy-center.html#refunds" target="_blank" rel="noopener">取消、退貨與退款</a>政策，點擊「購買」即表示您<strong>已閱讀、瞭解並同意接受本政策之所有內容。</strong></p></section></div>';
}
function renderProfile() {
  const u = currentUser();
  const monthlyStatus=u.member==='monthly'&&u.membershipExpiresAt?'月費啟用中：'+new Date(u.membershipExpiresAt).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'})+' 到期':'';
  $('view').innerHTML = `<div class="stack form-width profile-page" style="gap:16px">
    <div class="row between" style="align-items:flex-start"><div><div class="explore-eyebrow">PERSONAX</div><h1 style="margin:4px 0 0">帳號管理</h1></div><span class="small muted">測試環境，非正式網頁</span></div>
    <section class="panel stack" style="gap:14px"><div class="profile-account-header"><div class="row" style="align-items:center;min-width:0;gap:12px">${avatar(u)}<div style="min-width:0;padding-right:56px"><div class="small muted">個人帳號</div><h2 style="margin:3px 0;overflow-wrap:anywhere">${e(u.nickname)}</h2><button class="author-link" data-action="author" data-id="${e(u.uid)}">@${e(u.nickname)}</button><p class="small muted" style="margin:6px 0;overflow-wrap:anywhere">UID：${e(u.uid)}</p></div></div><button class="profile-edit-button" data-action="edit-profile">⚙ 編輯</button></div><div><h3 style="margin-bottom:4px">帳號簡介</h3><p class="prose muted bio-scroll" style="margin:0">${e(u.bio || '尚未填寫')}</p></div></section>

    <section class="panel stack" id="daily-checkin-card" style="gap:12px;min-height:190px">${getDailyCheckinStatusCache(state.account?.uid)?.data ? renderDailyCheckinMarkup(getDailyCheckinStatusCache(state.account?.uid).data) : '<div class="row between" style="align-items:center;gap:8px"><h2 style="margin:0">每日簽到</h2><span class="small muted" style="white-space:nowrap">讀取中…</span></div><div aria-hidden="true" style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px">'+Array.from({length:7},()=>'<div style="height:56px;border:1px solid var(--border);border-radius:10px;opacity:.35"></div>').join('')+'</div><button type="button" disabled aria-disabled="true" style="width:100%;min-height:44px;opacity:.55">讀取簽到狀態…</button><p class="small muted" style="margin:0">每日於台灣時間 00:00 更新簽到日。</p>'}</section>
    <section class="panel stack heartbeat-daily-preview" aria-labelledby="heartbeat-daily-title" style="gap:12px">
      <div class="row between" style="align-items:center;gap:10px">
        <div><div class="explore-eyebrow">HEARTBEAT JOURNEY</div><h2 id="heartbeat-daily-title" style="margin:3px 0 0">心動日常</h2></div>
        <span class="small muted">任務中心</span>
      </div>
      <p class="small muted" style="margin:0">完成每日互動、每週挑戰，累積專屬銀幣獎勵與永久成就。</p>
      <div class="row between" style="align-items:center;gap:8px"><strong>今日任務進度</strong><span class="small muted" data-heartbeat-preview-count style="color:#a78bfa">讀取中…</span></div>
      <div role="progressbar" data-heartbeat-preview-progress aria-label="今日任務進度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" style="height:7px;border-radius:99px;background:var(--panel2);overflow:hidden"><div data-heartbeat-preview-fill style="width:0;height:100%;border-radius:99px;background:#a78bfa"></div></div>
      <button type="button" class="primary" data-action="heartbeat-tasks" style="width:100%;min-height:44px">查看全部任務　›</button>
    </section>
    <section class="panel stack profile-wallet-panel" style="gap:12px">${renderTopupMembershipCard(u.totalTopupTwd,monthlyStatus)}<div class="row between"><span>鑽石數量</span><strong><img class="poyozz-diamond-icon" src="https://images.weserv.nl/?url=https%3A%2F%2Fraw.githubusercontent.com%2Felmjp1990-ux%2Fmy-ai-roleplay%2Fmain%2F%25E7%25B4%25AB%25E7%25BE%2585%25E8%2598%25AD%25E5%25B9%25BB%25E5%25BD%25A9%25E9%2591%25BD%25E7%259F%25B3%25E6%25B0%25B4%25E6%2599%25B6.png&w=512&output=webp&q=82&maxage=1y" alt="" aria-hidden="true" width="20" height="20" loading="lazy" decoding="async"> ${Number(u.diamonds || 0).toLocaleString()}</strong></div><div class="row between"><span>銀幣數量</span><strong><img class="poyozz-silver-icon" src="https://images.weserv.nl/?url=https%3A%2F%2Fraw.githubusercontent.com%2Felmjp1990-ux%2Fmy-ai-roleplay%2Fmain%2Fsilver.png&w=64&output=webp&q=82&maxage=1y" alt="" aria-hidden="true" width="20" height="20" loading="lazy" decoding="async"> ${Number(u.silver || 0).toLocaleString()}</strong></div><button data-action="ledger" style="width:100%">花費日誌與交易紀錄</button></section>
    <section class="stack" style="gap:0"><button class="profile-setting" data-action="personas"><span><strong>人設管理</strong><small></small></span><span>›</span></button><button class="profile-setting" data-action="nav" data-page="followed-authors" aria-label="查看喜愛作者"><span><strong>喜愛作者</strong><small>查看追蹤的作者與最新角色</small></span><span>›</span></button><button class="profile-setting" data-action="theme-setting"><span><strong>版面顏色</strong><small>目前：${state.theme === 'day' ? '白天' : '黑夜'}</small></span><span>›</span></button><button class="profile-setting" data-action="birthdate"><span><strong>出生日期</strong><small>${e(u.birthdate || '尚未設定')}</small></span><span>›</span></button><button class="profile-setting" data-action="bug"><span><strong>BUG 回報</strong><small>回報網站問題</small></span><span>›</span></button><div style="padding:16px 0 8px"><button data-action="logout" class="primary" style="width:100%;min-height:46px">登出帳號</button><p style="margin:14px 0 0;text-align:center"><button type="button" data-action="delete-account" style="border:0;background:transparent;padding:6px 10px;color:var(--muted);font-size:12px;text-decoration:underline;text-underline-offset:3px">刪除帳號</button></p></div></section>
  </div>`;
  void refreshDailyCheckinCard();
  void refreshHeartbeatTaskProgress({silent:true});
}
function getHeartbeatTaskProgressCache(uid) {
  const cache=window.heartbeatTaskProgressCache;
  return cache?.uid===uid&&cache.data ? cache.data : null;
}
function updateHeartbeatTaskPreview(progress) {
  const card=document.querySelector('.heartbeat-daily-preview');
  if(!card)return;
  const count=card.querySelector('[data-heartbeat-preview-count]');
  const bar=card.querySelector('[data-heartbeat-preview-progress]');
  const fill=card.querySelector('[data-heartbeat-preview-fill]');
  const completed=Math.max(0,Number(progress?.daily_completed_count)||0);
  const total=Math.max(1,Number(progress?.daily_total)||3);
  const percent=Math.max(0,Math.min(100,Number(progress?.daily_progress_percent)||0));
  if(count)count.textContent=progress?completed+'/'+total+' 項完成':'讀取中…';
  if(bar)bar.setAttribute('aria-valuenow',String(percent));
  if(fill)fill.style.width=percent+'%';
}
async function refreshHeartbeatTaskProgress(options={}) {
  const uid=currentUser()?.uid;
  const client=window.mySupabase;
  if(!uid||!client||uid==='demo-local-account')return null;
  const cached=getHeartbeatTaskProgressCache(uid);
  const cachedAt=Number(window.heartbeatTaskProgressCache?.cachedAt)||0;
  if(cached&&!options.force&&Date.now()-cachedAt<30000){updateHeartbeatTaskPreview(cached);return cached;}
  if(window.heartbeatTaskProgressRequest?.uid===uid)return window.heartbeatTaskProgressRequest.promise;
  const promise=(async()=>{
    const {data,error}=await client.rpc('get_heartbeat_task_progress');
    if(error)throw error;
    if(currentUser()?.uid!==uid)return null;
    if(!data||!Array.isArray(data.tasks))throw new Error('任務進度資料格式不正確');
    window.heartbeatTaskProgressCache={uid,data,cachedAt:Date.now()};
    updateHeartbeatTaskPreview(data);
    if(route?.page==='tasks')renderHeartbeatTasksPage({skipRefresh:true});
    return data;
  })();
  window.heartbeatTaskProgressRequest={uid,promise};
  try{return await promise;}
  catch(error){
    console.error('心動日常進度讀取失敗：',error);
    if(route?.page==='tasks'){
      const target=$('heartbeat-task-status');
      if(target)target.textContent='任務進度暫時無法載入，請稍後重試。';
    }
    if(!options.silent)toast('心動日常進度讀取失敗，請稍後再試。');
    return null;
  }finally{
    if(window.heartbeatTaskProgressRequest?.promise===promise)window.heartbeatTaskProgressRequest=null;
  }
}
function renderHeartbeatTasksPage(options={}) {
  const uid=currentUser()?.uid;
  const progress=getHeartbeatTaskProgressCache(uid);
  const tasks=Array.isArray(progress?.tasks)?progress.tasks:[];
  const periodOrder=['daily','weekly','permanent'];
  const sectionInfo={
    daily:{title:'每日任務',description:'每日台灣時間 00:00 重置'},
    weekly:{title:'每週挑戰',description:'每週一台灣時間 00:00 重置'},
    permanent:{title:'永久成就',description:'達成後可領取一次性獎勵'}
  };
  const rows=(period)=>tasks.filter(task=>task.period===period).sort((a,b)=>Number(a.claimed===true)-Number(b.claimed===true)).map(task=>{
    const target=Math.max(1,Number(task.target)||1);
    const value=Math.max(0,Number(task.progress)||0);
    const percent=Math.max(0,Math.min(100,Math.round(value/target*100)));
    const status=task.enabled===false?'分享功能尚未開放':
      task.claimed?'已領取':task.claimable?'完成！可領取':value+'/'+target+' · 進行中';
    const action=task.claimable
      ? '<button type="button" class="primary" data-action="heartbeat-claim-task" data-id="'+e(task.id)+'" style="min-height:36px;padding:7px 14px;white-space:nowrap">領取</button>'
      : task.claimed?'<span class="small muted">已領取</span>':
        task.enabled===false?'<span class="small muted">尚未開放</span>':'<span class="small muted" style="color:#a78bfa">'+e(status)+'</span>';
    const taskTitle=String(task.title||'任務').replace(/AI 聊天/g,'角色聊天');
    const taskDescription=task.id==='daily_share'?'任意分享 1 次':String(task.description||'').replace(/AI 聊天/g,'角色聊天');
    return '<article class="panel heartbeat-task-item" style="padding:13px 14px;display:grid;gap:8px">'+
      '<div class="row between" style="gap:10px;align-items:center"><strong>'+e(taskTitle)+'</strong><span class="heartbeat-reward-amount" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;color:#a78bfa"><img src="https://images.weserv.nl/?url=https%3A%2F%2Fraw.githubusercontent.com%2Felmjp1990-ux%2Fmy-ai-roleplay%2Fmain%2Fsilver.png&w=64&output=webp&q=82&maxage=1y" alt="" aria-hidden="true" width="19" height="19" style="width:19px;height:19px;object-fit:contain"><span style="font-size:12px;font-weight:600;letter-spacing:.2px">×'+Number(task.reward||0)+'</span></span></div>'+
      '<p class="small muted" style="margin:0">'+e(taskDescription)+'</p>'+
      '<div class="row between" style="gap:8px;align-items:center"><span class="small muted" style="color:#a78bfa">'+e(status)+'</span>'+action+'</div>'+
      '<div role="progressbar" aria-label="'+e(task.title||'任務')+'進度" aria-valuemin="0" aria-valuemax="'+target+'" aria-valuenow="'+Math.min(value,target)+'" style="height:6px;border-radius:99px;background:var(--panel2);overflow:hidden"><div style="width:'+percent+'%;height:100%;border-radius:99px;background:#a78bfa"></div></div>'+
      '</article>';
  }).join('');
  const completed=Math.max(0,Number(progress?.daily_completed_count)||0);
  const total=Math.max(1,Number(progress?.daily_total)||3);
  const percent=Math.max(0,Math.min(100,Number(progress?.daily_progress_percent)||0));
  const sections=periodOrder.map(period=>{
    const info=sectionInfo[period];
    const content=progress?rows(period):'<article class="panel small muted" style="padding:16px">正在同步任務進度…</article>';
    return '<section class="stack" style="gap:10px"><div class="row between" style="align-items:flex-end;gap:10px"><div><h2 style="margin:0">'+info.title+'</h2><p class="small muted" style="margin:3px 0 0">'+info.description+'</p></div></div>'+(content||'<p class="small muted">目前沒有可顯示的任務。</p>')+'</section>';
  }).join('');
  $('view').innerHTML='<div class="stack form-width" style="gap:16px">'+
    '<div class="row" style="align-items:flex-start;gap:10px">'+
      '<button type="button" class="ghost" data-action="nav" data-page="profile" aria-label="返回我的" title="返回我的" style="flex:0 0 auto;padding:6px 8px;min-height:36px;margin-top:1px">'+ICON.back+'</button>'+
      '<div class="stack" style="gap:3px;min-width:0"><div class="explore-eyebrow">HEARTBEAT JOURNEY</div><h1 style="margin:0">心動日常</h1><p class="small muted" style="margin:0">每天一點陪伴，累積每一份心意。</p></div>'+
    '</div>'+
    '<section class="panel stack" style="gap:8px"><div class="row between"><strong>今日任務進度</strong><strong style="color:#a78bfa">'+completed+'/'+total+'</strong></div><div role="progressbar" aria-label="今日任務完成比例" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+percent+'" style="height:8px;border-radius:99px;background:var(--panel2);overflow:hidden"><div style="width:'+percent+'%;height:100%;border-radius:99px;background:#a78bfa"></div></div><span id="heartbeat-task-status" class="small muted">'+(progress?'已同步最新進度':'正在同步任務進度…')+'</span></section>'+
    sections+
    '<p class="small muted" style="margin:0">任務進度由伺服器紀錄的聊天、留言、相遇、分享操作與公開角色紀錄計算。</p></div>';
  if(!options.skipRefresh)void refreshHeartbeatTaskProgress({silent:true,force:true});
}
function getDailyCheckinStatusCache(uid) {
  if(!uid)return null;
  const memoryCache=window.dailyCheckinStatusCache;
  if(memoryCache?.uid===uid&&memoryCache.data)return memoryCache;
  try{
    const cached=JSON.parse(localStorage.getItem('poyozz:daily-checkin:v1:'+uid)||'null');
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    if(cached?.uid===uid&&cached?.data&&cached.data.today===today){window.dailyCheckinStatusCache=cached;return cached;}
  }catch(_){}
  return null;
}
function saveDailyCheckinStatusCache(uid,data) {
  if(!uid||!data)return;
  const cache={uid,data,cachedAt:Date.now()};
  window.dailyCheckinStatusCache=cache;
  try{localStorage.setItem('poyozz:daily-checkin:v1:'+uid,JSON.stringify(cache));}catch(_){}
}
function renderDailyCheckinMarkup(status) {
  const day = Math.max(1, Math.min(7, Number(status.cycle_day) || 1));
  const claimed = status.claimed_today === true;
  const reward = Math.max(1, Number(status.reward) || 10);
  const enabled = status.enabled !== false;
  const doneCount = claimed ? day : day - 1;
  const days = Array.from({length:7},(_,i)=>{
    const completed = i < doneCount;
    const todayDone = claimed && i === day - 1;
    const active = !claimed && i === day - 1;
    const style = completed || todayDone
      ? 'border:1px solid #54b58b80;background:#54b58b18;color:#73d3a5'
      : active ? 'border:1px solid #c4a36a;background:#c4a36a18;color:var(--text)'
      : 'border:1px solid var(--border);background:transparent;color:var(--muted)';
    const rewardDisplay = completed || todayDone ? '✓' : '<span style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;line-height:1"><img src="https://images.weserv.nl/?url=https%3A%2F%2Fraw.githubusercontent.com%2Felmjp1990-ux%2Fmy-ai-roleplay%2Fmain%2Fsilver.png&w=64&output=webp&q=82&maxage=1y" alt="" aria-hidden="true" width="18" height="18" style="display:block;width:18px;height:18px;object-fit:contain"><span style="display:block;font-size:11px;font-weight:600;letter-spacing:.2px;line-height:14px">×'+reward+'</span></span>';
    return '<div style="min-width:0;min-height:52px;box-sizing:border-box;text-align:center;padding:8px 1px;border-radius:10px;'+style+'"><div style="font-size:11px">第'+(i+1)+'天</div><div style="min-height:34px;display:flex;align-items:center;justify-content:center;margin-top:3px">'+rewardDisplay+'</div></div>';
  }).join('');
  const buttonLabel = !enabled ? '簽到暫停中' : claimed ? '今日已簽到' : '簽到領取 +' + reward + ' 銀幣';
  return '<div class="row between" style="align-items:center;gap:8px"><h2 style="margin:0">每日簽到</h2><span class="small muted" style="white-space:nowrap">第 '+day+'/7 天</span></div><div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px">'+days+'</div><button data-action="daily-checkin" '+(!enabled || claimed ? 'disabled aria-disabled="true"' : 'class="primary"')+' style="width:100%;min-height:44px">'+buttonLabel+'</button><p class="small muted" style="margin:0">每日於台灣時間 00:00 更新簽到日。</p>';
}
function scheduleDailyCheckinMidnightRefresh() {
  if (window.dailyCheckinMidnightTimer) clearTimeout(window.dailyCheckinMidnightTimer);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const part = Object.fromEntries(parts.map(p => [p.type,p.value]));
    const nextTaipeiMidnight = Date.UTC(Number(part.year), Number(part.month)-1, Number(part.day)+1) - 8*60*60*1000;
    const delay = Math.max(1000, nextTaipeiMidnight - Date.now() + 1200);
    window.dailyCheckinMidnightTimer = setTimeout(() => { void refreshDailyCheckinCard(); }, delay);
  } catch (error) { console.warn('無法排定台灣時間簽到更新：', error); }
}
async function refreshDailyCheckinCard() {
  scheduleDailyCheckinMidnightRefresh();
  if (window.dailyCheckinStatusPromise) return window.dailyCheckinStatusPromise;
  window.dailyCheckinStatusPromise = (async () => {
    const card = $('daily-checkin-card');
    if (!card) return;
    const uid = state.account?.uid;
    const cachedCheckin=getDailyCheckinStatusCache(uid);
    if(cachedCheckin?.data)card.innerHTML=renderDailyCheckinMarkup(cachedCheckin.data);
    if (!window.mySupabase || !uid || uid === 'demo-local-account') {
      card.innerHTML = '<div class="row between"><h2 style="margin:0">每日簽到</h2><span class="small muted">7 天循環</span></div><p class="small muted" style="margin:0">雲端簽到尚未連線，請使用已登入的測試帳號。</p>';
      return;
    }
    if (state.account?.accountDeletionPending) {
      card.innerHTML = '<h2 style="margin:0">每日簽到</h2><p class="small muted" style="margin:0">帳號刪除申請處理期間無法簽到。</p>';
      return;
    }
    const {data,error}=await window.mySupabase.rpc('get_daily_checkin_status');
    if (error) {
      console.error('每日簽到狀態讀取失敗：',error);
      if (!(window.dailyCheckinStatusCache?.uid === uid && window.dailyCheckinStatusCache?.data)) {
        card.innerHTML = '<h2 style="margin:0">每日簽到</h2><p class="small muted" style="margin:0">簽到狀態暫時無法讀取，請稍後重新整理。</p>';
      }
      return;
    }
    if (state.account?.uid !== uid) return;
    saveDailyCheckinStatusCache(uid,data||{});
    const currentCard = $('daily-checkin-card');
    if (currentCard) currentCard.innerHTML=renderDailyCheckinMarkup(data || {});
  })().finally(() => { window.dailyCheckinStatusPromise = null; });
  return window.dailyCheckinStatusPromise;
}
async function renderNotifications() {
  try {
    if (typeof window.PoyozzNotifications?.render !== 'function') {
      await loadRuntimeModule('./notifications-screen.js');
    }
  } catch (error) {
    console.error('POYOZZ notifications module is unavailable.', error);
    toast('系統通知暫時無法載入，請稍後再試。');
    return;
  }
  if (route.page !== 'notifications') return;
  const renderer = window.PoyozzNotifications?.render;
  if (typeof renderer !== 'function') return;
  // Pull server-published announcements for the authenticated player.
  try {
    const {data:{session}} = await window.mySupabase?.auth.getSession() || {data:{session:null}};
    if (session?.access_token) {
      const response = await fetch(SUPABASE_URL + '/functions/v1/site-content', {
        method:'POST',
        headers:{'Content-Type':'application/json','apikey':SUPABASE_ANON_KEY,'Authorization':'Bearer '+session.access_token},
        body:JSON.stringify({action:'list'})
      });
      if (response.ok) {
        const payload = await response.json();
        const noticeItems = (payload.announcements || []).map(item => ({
          id:'site-content:'+item.id, siteContentId:item.id, cloud:true,
          title:item.title, body:item.body, itemType:item.itemType||item.item_type||'system_announcement', at:item.at ? Date.parse(item.at) : Date.now(),
          read:item.read===true, cta_text:item.cta_text||'', cta_url:item.cta_url||''
        }));
        const bannerItems = (payload.banners || []).map(item => ({
          id:'site-banner:'+item.id, siteContentId:item.id, cloud:true,
          title:item.title, body:item.body||'', itemType:'activity', at:item.at ? Date.parse(item.at) : Date.now(),
          read:item.read===true, cta_text:item.cta_text||'', cta_url:item.cta_url||'', image_url:item.image_url||''
        }));
        const cloudItems = [...noticeItems, ...bannerItems];
        const localItems = (state.notifications || []).filter(item => !item.cloud);
        state.notifications = [...cloudItems, ...localItems].sort((a,b)=>(Number(b.at)||0)-(Number(a.at)||0));
      }
    }
  } catch (error) {
    console.warn('伺服器公告暫時無法同步，保留本機通知：',error?.message||error);
  }
  return renderer({
    route, state, $, e, timeText,
    PoyozzListPagination: window.PoyozzListPagination
  });
}

/* Cloud wallet ledger: read the authoritative transaction journal from Supabase. */
async function loadWalletLedger(currency) {
  walletLedgerLoadError = '';
  const uid = state.account?.uid;
  const client = window.mySupabase;
  if (!uid || !client) return false;

  const { data, error } = await client
    .from('wallet_transactions')
    .select('id, currency_type, amount, biz_type, reference_id, created_at')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    console.error('讀取錢包花費日誌失敗：', error);
    walletLedgerLoadError = currency;
    toast('花費日誌讀取失敗，請稍後再試。');
    return false;
  }

  // First-purchase eligibility is lifetime-per-package, so its evidence must
  // not disappear when ordinary wallet activity pushes it beyond the 100-row
  // ledger window. Fetch those durable bonus rows independently.
  let walletRows = data || [];
  if (currency !== 'silver') {
    const { data: firstPurchaseRows, error: firstPurchaseError } = await client
      .from('wallet_transactions')
      .select('id, currency_type, amount, biz_type, reference_id, created_at')
      .eq('user_id', uid)
      .eq('currency_type', 'diamonds')
      .eq('biz_type', 'diamond_first_purchase_bonus');
    if (firstPurchaseError) {
      console.error('讀取各級距首儲紀錄失敗：', firstPurchaseError);
      walletLedgerLoadError = currency;
      return false;
    }
    const knownIds = new Set(walletRows.map(row => row.id));
    walletRows = [...walletRows, ...(firstPurchaseRows || []).filter(row => !knownIds.has(row.id))];
  }

  // Resolve a chat charge/refund to the character through the secure, user-scoped RPC.
  const { data: roleNameRows, error: roleNameError } = await client.rpc('get_my_wallet_transaction_character_names');
  if (roleNameError) console.warn('讀取交易對應角色名稱失敗：', roleNameError.message);
  const roleNames = new Map((roleNameRows || []).map(item => [item.reference_id, item.character_name]));
  const { data: photoChatRows, error: photoChatError } = await client.rpc('get_my_memory_photo_transaction_chat_names');
  if (photoChatError) console.warn('讀取拍照交易聊天室名稱失敗：', photoChatError.message);
  const photoChatNames = new Map((photoChatRows || []).map(item => [item.reference_id, item.chat_name]));
  // Heartbeat reward transactions store the task ID as reference_id; resolve it
  // against the authenticated user's task catalog so the ledger shows a name.
  let heartbeatTaskNames = new Map();
  if (currency === 'silver' && walletRows.some(row => row.biz_type === 'heartbeat_task_reward')) {
    const { data: heartbeatProgress, error: heartbeatProgressError } = await client.rpc('get_heartbeat_task_progress');
    if (heartbeatProgressError) console.warn('讀取心動日常任務名稱失敗：', heartbeatProgressError.message);
    heartbeatTaskNames = new Map((heartbeatProgress?.tasks || []).map(task => [String(task.id), String(task.title || '心動日常任務')]));
  }

  const selectedType = currency === 'silver' ? 'silver_coins' : 'diamonds';
  let runningBalance = Number(currency === 'silver'
    ? state.account.silver : state.account.diamonds) || 0;
  const rows = walletRows.filter(row => row.currency_type === selectedType);
  const mappedNewestFirst = rows.map(row => {
    const amount = Number(row.amount) || 0;
    const entry = {
      id: row.id,
      currency: row.currency_type === 'silver_coins' ? 'silver' : 'diamond',
      change: amount,
      reason: (() => {
        const baseReason = ({
          signup_bonus: '註冊贈送',
          chat_turn_charge: '聊天回覆扣款',
          chat_turn_refund: '聊天失敗退款',
          group_chat_turn_charge: '群組聊天回覆扣款',
          group_chat_turn_refund: '群組聊天失敗退款',
          memory_photo_generation_charge: '生成拍照',
          memory_photo_generation_refund: '生成拍照失敗退款',
          daily_checkin: '每日簽到',
          reward_ad: '觀看獎勵廣告',
          purchase: '購買',
          test_diamond_purchase: '鑽石儲值',
          diamond_first_purchase_bonus: '首儲優惠贈鑽',
          heartbeat_task_reward: heartbeatTaskNames.get(String(row.reference_id || '')) ? '心動日常｜' + heartbeatTaskNames.get(String(row.reference_id || '')) : '心動日常任務獎勵',
          admin_adjustment: '餘額調整'
        })[row.biz_type] || row.biz_type || '錢包交易';
        const characterName = roleNames.get(row.reference_id);
        const photoChatName = photoChatNames.get(row.reference_id);
        if (photoChatName && ['memory_photo_generation_charge', 'memory_photo_generation_refund'].includes(row.biz_type)) {
          return baseReason + '－' + photoChatName;
        }
        return characterName && ['chat_turn_charge', 'chat_turn_refund'].includes(row.biz_type)
          ? baseReason + ' · ' + characterName
          : baseReason;
      })(),
      at: Date.parse(row.created_at) || Date.now(),
      balance: runningBalance,
      referenceId: row.reference_id || null
    };
    runningBalance -= amount;
    return entry;
  });
  state.ledger = [
    ...state.ledger.filter(entry => entry.currency !== (currency === 'silver' ? 'silver' : 'diamond')),
    ...mappedNewestFirst.reverse()
  ];
  return true;
}

/* Modal content */
function renderModal(o) {
  const renderer = window.PoyozzModalRenderer;
  if (!renderer || typeof renderer.render !== 'function') {
    console.error('POYOZZ modal renderer is unavailable.');
    toast('視窗暫時無法載入，請重新整理後再試。');
    return;
  }
  return renderer.render(o, {
    currentSession, currentUser, showDialog, loadEncounterScheduleTestTools,
    openInsufficientFundsDialog, availableExploreTags, validCharacterTag, exploreTags,
    refreshExploreTagPicker, availableCharacterTags, route, draftTags,
    refreshCustomTagPicker, setProfileImage: value => { profileImage = value; },
    safeImage, NAME_HELP, state, e, formatAccountDeletionDeadline,
    formatAccountDeletionPeriod, walletLedgerLoadError, timeText, $, visit,
    groupPrototype, toast, personaPickerSelection, groupPersonaPickerSelection,
    key: o?.id || null, loadGroupDiaryMemories, isLatestEditableChatMessage, formatMessage,
    renderArchives, renderArchive
  });
}
async function renderArchives(sessionId) {
  const s = (sessionId && state.sessions[sessionId]) || currentSession();
  if (!s) return;
  const userId = currentUser()?.uid;
  const client = window.mySupabase;
  if (s.cloudOwned && s.cloudOwnerUid === userId && client) {
    try {
      // Local state only contains the pages the user has visited. Fetch every
      // archived Story session from the owner-scoped cloud collection first.
      const { data: archivedRows, error } = await client.from('chat_sessions')
        .select('id')
        .eq('user_id', userId).eq('character_id', s.characterId)
        .eq('chat_mode', 'story').is('deleted_at', null)
        .or('status.eq.archived,session_data->>archived.eq.true')
        .order('updated_at', { ascending: false }).limit(200);
      if (error) throw error;
      for (const row of archivedRows || []) {
        if (!row?.id) continue;
        await loadCloudChatSessions({ id: userId }, { onlySessionId: row.id, listPage: false });
        const archivedSession = state.sessions[row.id];
        if (archivedSession?.cloudOwned && archivedSession.cloudOwnerUid === userId && !archivedSession.cloudMessagesLoaded) {
          await loadCloudSessionMessages(row.id, { refresh: true });
        }
      }
    } catch (error) {
      console.warn('雲端封存對話清單載入失敗：', error?.message || error);
      showDialog('舊的回憶', '<div class="empty">雲端封存紀錄暫時無法載入，請稍後重試。<br>目前不會只顯示不完整的本機清單。</div>');
      return;
    }
  }
  const list = Object.values(state.sessions).filter(item =>
    item.characterId === s.characterId && item.archived
  ).sort((a,b) => (b.archivedAt || 0)-(a.archivedAt || 0));
  showDialog('舊的回憶',`
    ${list.map(item => `<article class="archive-card">
      <strong>${e(item.name)}</strong>
      <p class="small muted" style="margin:8px 0">
        ${e(timeText(item.archivedAt || item.startedAt))}<br>
        玩家訊息 ${item.messages.filter(message => message.role === 'user' && String(message.text || '').trim()).length} 筆 · 日記 ${item.memories.length} 筆 · 相片 ${item.album.length} 張
      </p>
      <div class="row wrap">
        <button data-action="view-archive" data-id="${e(item.id)}">查看回憶</button>
        <button data-action="resume-archive" data-id="${e(item.id)}">繼續聊天</button>
        <button data-action="rename-archive" data-id="${e(item.id)}">編輯檔名</button>
      </div>
    </article>`).join('') || '<div class="empty">尚未封存回憶。</div>'}`);
}
function renderArchive(sessionId,tab) {
  const item = state.sessions[sessionId];
  if (!item) return;
  let content;
  if (tab === 'messages') {
    content = item.messages.map(m => `<article style="margin-bottom:18px">
      <strong>${m.role === 'user' ? '你' : '角色'}</strong>${formatMessage(m.text)}
    </article>`).join('');
  } else if (tab === 'memories') {
    content = item.memories.map(m =>
      `<article class="memory-item">${m.important ? '♥ 重大記憶' : ''}
        <p class="prose">${e(m.text)}</p></article>`).join('');
  } else {
    content = item.album.filter(p => safeImage(p.url)).map(p =>
      `<article class="memory-item"><img src="${e(safeImage(p.url))}" alt="回憶快照">
        <p class="small muted">${e(timeText(p.at))}</p></article>`).join('');
  }
  showDialog(item.name || '舊的回憶',`
    <div class="tabs" style="margin-bottom:15px">
      ${[['messages','對話'],['memories','甜蜜日記'],['album','回憶相簿']].map(([key,label]) =>
        `<button class="tab ${tab === key ? 'active' : ''}" data-action="archive-tab"
          data-id="${e(sessionId)}" data-value="${key}">${label}</button>`).join('')}
    </div>
    <div style="max-height:55dvh;overflow-y:auto">${content || '<div class="empty">沒有資料。</div>'}</div>
    <div class="row wrap" style="margin-top:15px">
      <button data-action="archives">返回回憶列表</button>
      <button class="primary" data-action="resume-archive" data-id="${e(sessionId)}">繼續聊天</button>
    </div>`);
}

/* Keep the suggestion hint in sync with the native details open/closed state. */
document.addEventListener('toggle', event => {
  const panel = event.target;
  if (!(panel instanceof HTMLDetailsElement) || !panel.classList.contains('suggestions-panel')) return;
  const hint = panel.querySelector('.suggestions-count');
  if (!hint) return;
  hint.textContent = panel.open ? (hint.dataset.expanded || '滑動或點選燈號可切換') : (hint.dataset.collapsed || '點擊可展開');
}, true);

/* Swipe single/group suggestions; preserve vertical scroll across rerenders. */
(function installSuggestionSwipe(){
  let gesture = null;
  let suppressClickUntil = 0;
  let lastSwipeAt = 0;
  const findCard = target => target instanceof Element ? target.closest('.suggestion-card') : null;
  const begin = (panel, x, y, kind, id) => {
    if (!panel || !panel.open) return;
    gesture = { panel, startX:x, startY:y, kind, id };
  };
  const finish = (x, y, kind, id, event) => {
    if (!gesture || gesture.kind !== kind || (id != null && gesture.id !== id)) return;
    const current = gesture;
    gesture = null;
    const dx = x - current.startX;
    const dy = y - current.startY;
    if (Math.abs(dx) < 32 || Math.abs(dx) < Math.abs(dy) * 1.15) return;
    const cards = Array.from(current.panel.querySelectorAll('.suggestion-card'));
    if (cards.length < 2) return;
    const activeIndex = cards.findIndex(card => card.classList.contains('active'));
    if (activeIndex < 0) return;
    const nextIndex = Math.max(0, Math.min(cards.length - 1, activeIndex + (dx < 0 ? 1 : -1)));
    if (nextIndex === activeIndex) return;
    current.panel.querySelectorAll('.suggestion-card').forEach((card, index) => card.classList.toggle('active', index === nextIndex));
    current.panel.querySelectorAll('.suggestion-light').forEach((light, index) => light.setAttribute('aria-pressed', String(index === nextIndex)));
    lastSwipeAt = Date.now();
    suppressClickUntil = lastSwipeAt + 500;
    if (event && event.cancelable) event.preventDefault();
  };
  document.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    const card = findCard(event.target);
    begin(card?.closest('.suggestions-panel'), event.clientX, event.clientY, 'mouse', event.pointerId);
  }, {passive:true});
  document.addEventListener('pointerup', event => {
    if (event.pointerType !== 'mouse') return;
    finish(event.clientX, event.clientY, 'mouse', event.pointerId, event);
  }, {passive:false});
  document.addEventListener('pointercancel', event => {
    if (gesture?.kind === 'mouse' && gesture.id === event.pointerId) gesture = null;
  }, {passive:true});
  document.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) { gesture = null; return; }
    const card = findCard(event.target);
    begin(card?.closest('.suggestions-panel'), event.touches[0].clientX, event.touches[0].clientY, 'touch', 0);
  }, {passive:true});
  document.addEventListener('touchend', event => {
    if (!gesture || gesture.kind !== 'touch' || !event.changedTouches.length) return;
    const touch = event.changedTouches[0];
    finish(touch.clientX, touch.clientY, 'touch', 0, event);
  }, {passive:false});
  document.addEventListener('touchcancel', () => {
    if (gesture?.kind === 'touch') gesture = null;
  }, {passive:true});
  document.addEventListener('click', event => {
    if (Date.now() > suppressClickUntil) return;
    const target = findCard(event.target);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    suppressClickUntil = 0;
  }, true);
})();
 
/* Capture group-open clicks before delegated handlers; prevent double-open. */
document.addEventListener('click', event => {
  const target = event.target instanceof Element
    ? event.target.closest('[data-action="group-open"]')
    : null;
  if (!target || target.disabled) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  const groupId = target.dataset.id;
  if (!groupId) {
    toast('這個群組缺少識別碼，請重新載入群組清單。');
    return;
  }
  void groupOpen(groupId);
}, true);


/* CHAT SEARCH: intercept scoped search controls before the general action router. */
document.addEventListener('click',async event=>{
  const hit=event.target instanceof Element?event.target.closest('[data-chat-search-hit]'):null;
  const more=event.target instanceof Element?event.target.closest('[data-chat-search-more]'):null;
  const latest=event.target instanceof Element?event.target.closest('[data-chat-search-return-latest]'):null;
  if(!hit&&!more&&!latest)return;
  event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
  if(hit){await jumpToChatSearchHit(hit);return;}
  if(more){await runChatMessageSearch(chatMessageSearchState.query,true);return;}
  await returnChatToLatest(latest.dataset.chatSearchReturnLatest);
},true);

async function toggleChatSessionPin(sessionId) {
  const key=sessionId;
  const item = state.sessions[key];
        if (!item) return;
        const previousPinned=!!item.pinned;
        captureDraft();
        item.pinned=!previousPinned;
        if (!persist()) {
          item.pinned=previousPinned;
          return;
        }
        if (item.cloudOwned && currentUser()?.uid===item.cloudOwnerUid && hasUserMessage(item)) {
          try {
            const client=window.mySupabase;
            const uid=currentUser()?.uid;
            if (!client || !uid || uid!==item.cloudOwnerUid) {
              throw new Error('登入狀態已變更，請重新整理後再試。');
            }
            // 置頂只需更新 session_data.pinned；不要重傳訊息，避免無關的訊息同步失敗阻擋置頂。
            let updatedRow=null;
            // Each retry re-reads session_data so unrelated chat metadata is never overwritten.
            for(let attempt=0;attempt<2;attempt++){
              const {data:cloudRow,error:readError}=await client.from('chat_sessions')
                .select('session_data,updated_at').eq('id',item.id).eq('user_id',uid).maybeSingle();
              if(readError)throw new Error(readError.message);
              if(!cloudRow)throw new Error('找不到這筆雲端聊天紀錄。');
              const currentData=cloudRow.session_data&&typeof cloudRow.session_data==='object'?cloudRow.session_data:{};
              const expectedUpdatedAt=cloudRow.updated_at;
              if(!expectedUpdatedAt)throw new Error('雲端聊天版本資訊缺失，請重新載入後再設定置頂。');
              const nextUpdatedAt=window.POYOZZMemoryCapture.nextSessionUpdatedAt(expectedUpdatedAt);
              const {data:row,error:updateError}=await client.from('chat_sessions')
                .update({session_data:{...currentData,pinned:!!item.pinned},updated_at:nextUpdatedAt})
                .eq('id',item.id).eq('user_id',uid).eq('updated_at',expectedUpdatedAt).select('id,updated_at').maybeSingle();
              if(updateError)throw new Error(updateError.message);
              if(row?.id){updatedRow=row;break;}
            }
            if(!updatedRow?.id)throw new Error('聊天已在其他分頁或裝置更新，請重新載入後再設定置頂。');
            item.cloudUpdatedAt=updatedRow.updated_at||item.cloudUpdatedAt;
          } catch (error) {
            console.error('PersonaX 單人聊天置頂同步失敗：',error);
            item.pinned=previousPinned;
            persist();render();
            toast('聊天置頂同步失敗，已還原原設定。');
            return;
          }
        }
        render();return;
}

/* Isolate chat-list pin clicks before delete/menu delegation. */
document.addEventListener('click',event=>{
  const origin=event.target instanceof Element?event.target:event.target?.parentElement;
  const button=origin?.closest('[data-chat-list-pin]');
  if(!button||button.disabled)return;
  const action=button.dataset.action;
  if(action!=='pin'&&action!=='group-pin')return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  const id=button.dataset.id||'';
  if(action==='group-pin')void toggleGroupPin(id);
  else void toggleChatSessionPin(id);
},true);

/* Capture group-message menu/delete clicks before ancestor handlers. */
document.addEventListener('click', async event => {
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!target || target.disabled) return;
  const action = target.dataset.action;
  if (action !== 'delete-group-message') return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  const id = target.dataset.id || '';
  try {
    if(groupPrototype.searchJump){
      toast('請先返回最新訊息，再操作群組訊息。');
      return;
    }
    if (state.account?.accountDeletionPending) {
      toast('此帳號正在等待刪除，目前暫停使用功能。你可以取消刪除申請以恢復帳號。');
      return;
    }
    if (!confirmChatMessageDeletion()) return;
    const group = groupPrototype.active;
    const message = groupPrototype.messages.find(item => item.id === id);
    const user = currentUser(), client = window.mySupabase;
    if (!group || !message || !['user','character'].includes(message.type)) {
      toast('找不到可刪除的群組訊息，請重新開啟群組後再試。');
      return;
    }
    if (!user?.uid || !client || !isUuid(group.id) || !isUuid(message.id)) {
      toast('群組尚未連結有效的雲端資料，無法刪除訊息。');
      return;
    }
    target.disabled = true;
    const deletedAt = new Date().toISOString();
    const {data,error} = await client.from('chat_group_messages').update({deleted_at:deletedAt})
      .eq('id',message.id).eq('group_id',group.id).is('deleted_at',null).select('id').maybeSingle();
    if (error) throw new Error('群組訊息刪除同步失敗：'+error.message);
    if (!data) throw new Error('雲端未確認這則訊息的刪除狀態，請重新載入後再試。');
    if(groupPrototype.active!==group||groupPrototype.active?.id!==group.id||currentUser()?.uid!==user.uid)return;
    groupPrototype.messages = groupPrototype.messages.filter(item => item.id !== message.id);
    $('modal')?.close();
    renderGroupConversation();
    refreshOpenChatSearchAfterMutation('group',group.id);
    toast('群組訊息已刪除。');
  } catch (error) {
    console.error('群組訊息操作失敗：', error);
    toast(error?.message || '群組訊息操作失敗，請稍後再試。');
  } finally {
    if (target.isConnected) target.disabled = false;
  }
}, true);

/* Homepage explore tag picker: search/select existing public tags only; never creates tags. */
function refreshExploreTagPicker() {
  const modal=$('modal');
  const input=modal?.querySelector('input[name="exploreTagSearch"]');
  const options=modal?.querySelector('#exploreTagList');
  const results=modal?.querySelector('#exploreTagResults');
  const selectedArea=modal?.querySelector('#exploreTagSelected');
  const count=modal?.querySelector('#exploreTagCount');
  const empty=modal?.querySelector('#exploreTagEmpty');
  if(!input||!options||!results||!selectedArea||!count||!empty)return;
  const query=String(input.value||'').trim().toLocaleLowerCase('zh-Hant');
  const checkboxes=[...options.querySelectorAll('input[name="tag"]')];
  const matches=checkboxes.filter(item=>!query||item.value.toLocaleLowerCase('zh-Hant').includes(query));
  results.innerHTML=matches.map(item=>`<button type="button" class="tag-picker-chip ${item.checked?'selected':''}" data-action="toggle-explore-tag" data-tag="${e(item.value)}" aria-pressed="${item.checked}">${e(item.value)}${item.checked?' ✓':''}</button>`).join('');
  empty.hidden=matches.length>0;
  const chosen=checkboxes.filter(item=>item.checked);
  count.textContent='['+chosen.length+']';
  selectedArea.innerHTML=chosen.map(item=>`<button type="button" class="tag-picker-chip selected" data-action="toggle-explore-tag" data-tag="${e(item.value)}" aria-label="取消選擇 ${e(item.value)}">${e(item.value)} ×</button>`).join('') || '<span class="small muted">尚未選擇標籤</span>';
}
function updateCharacterCounters(root=document) {
  root.querySelectorAll('.char-counter[data-count-for]').forEach(counter => {
    const name=counter.dataset.countFor;
    const field=(name==='groupSceneDesc0'||name==='groupWorldBackground') ? root.querySelector('#'+name) : root.querySelector('[name="'+name+'"]');
    if(!field) return;
    const max=Number(field.dataset.maxCount)||(field.maxLength > 0 ? field.maxLength : 3000);
    const actualCount=name==='groupSceneDesc0'?groupOpeningCharacterCount(field.value):(typeof Intl!=='undefined'&&Intl.Segmenter?[...new Intl.Segmenter('zh-Hant',{granularity:'grapheme'}).segment(field.value)].length:Array.from(field.value).length);
    const overLimit=actualCount>max;
    counter.textContent=actualCount+'/'+max+(overLimit?'，已超過上限，請刪減字數':name==='privateInfo'?'，僅作者可查看':'');
    counter.style.color=overLimit?'#dc2626':'';
    counter.setAttribute('aria-live','polite');
  });
}
document.addEventListener('input', event => {
  const field=event.target;
  if(field?.id==='groupSceneDesc0')syncGroupOpeningDraftFromField(field);
  if(field.matches('textarea[data-count-for]')) updateCharacterCounters(field.closest('form, .group-field') || document);
  else if(field.matches('form[data-form="character"] textarea, form[data-form="ai"] textarea')) updateCharacterCounters(field.closest('form'));
});
const persistGroupOpeningDraftOnHide=()=>{const field=$('groupSceneDesc0');if(field)syncGroupOpeningDraftFromField(field);};
document.addEventListener('visibilitychange',()=>{if(document.hidden)persistGroupOpeningDraftOnHide();});
window.addEventListener('pagehide',persistGroupOpeningDraftOnHide);
document.addEventListener('input', event => {
  const input=event.target;
  if(input instanceof HTMLInputElement && input.name==='exploreTagSearch' && input.closest('.explore-tag-picker')) refreshExploreTagPicker();
});
document.addEventListener('click', event => {
  const button=event.target.closest('[data-action="toggle-explore-tag"]');
  if(!button)return;
  const options=$('modal')?.querySelector('#exploreTagList');
  const input=options&&[...options.querySelectorAll('input[name="tag"]')].find(item=>item.value===button.dataset.tag);
  if(!input)return;
  input.checked=!input.checked;
  refreshExploreTagPicker();
});

/* Shared character-tag picker adapter. */
async function refreshCustomTagPicker() {
  try {
    await loadRuntimeModule('./custom-tag-picker.js');
  } catch (error) {
    console.error('載入角色標籤選擇器失敗：', error);
    toast('角色標籤選擇器載入失敗，請稍後再試。');
    return;
  }
  const picker = window.PoyozzCustomTagPicker;
  if (typeof picker?.render !== 'function' || typeof picker?.bind !== 'function') {
    console.error('POYOZZ custom-tag-picker module is unavailable.');
    return;
  }
  const excludeCharacterId=route.id||null;
  const baseDependencies={ $, e, validCharacterTag, toast, isTagInUse:()=>true };
  // Bind immediately so the picker remains interactive while the small usage RPC loads.
  picker.bind(baseDependencies);
  let usedTags=null;
  try{
    const {data,error}=await window.mySupabase.rpc('get_active_character_tags',{
      p_exclude_character_id:excludeCharacterId
    });
    if(error)throw error;
    usedTags=new Set((Array.isArray(data)?data:[]).map(normalizeCharacterTag).filter(validCharacterTag));
  }catch(error){
    console.warn('角色標籤使用狀態讀取失敗，暫不清除標籤',error?.message);
  }
  const isTagInUse=usedTags?tag=>usedTags.has(normalizeCharacterTag(tag)):()=>true;
  const dependencies={...baseDependencies,isTagInUse};
  picker.bind(dependencies);
  return picker.render(dependencies);
}

/* Delegated click actions */
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-chat-history-action]');
  if(!button)return;
  event.preventDefault();
  event.stopPropagation();
  if(route.page==='group'){
    if(button.dataset.chatHistoryAction==='older')void groupLoadOlderMessages();
    return;
  }
  if(route.page==='conversation'){
    const session=currentSession();
    if(!session)return;
    void loadCloudSessionMessages(session.id,{
      older:button.dataset.chatHistoryAction==='older',
      refresh:button.dataset.chatHistoryAction==='retry'
    });
  }
},true);

document.addEventListener('click',async event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) {
    const message = event.target.closest('[data-message]');
    if (message && !event.target.closest('a,button,input,textarea,select,[contenteditable="true"]')) {
      const wasSelected=message.classList.contains('selected');
      document.querySelectorAll('.message.selected').forEach(item => item.classList.remove('selected'));
      if(!wasSelected) message.classList.add('selected');
    }
    return;
  }
  const action = button.dataset.action;
  const key = button.dataset.id;
  const s = (key && state.sessions[key]) || currentSession();

  if (state.account?.accountDeletionPending &&
      !['home','pending-dismiss-deletion-modal','pending-show-deletion-modal','cancel-account-deletion','logout','pending-switch-account'].includes(action)) {
    toast('此帳號正在等待刪除，目前暫停使用功能。你可以取消刪除申請以恢復帳號。');
    return;
  }

  try {
    switch(action) {
      case 'home':go({page:'citymap'});break;
      case 'phone-open':renderPhoneModal();break;
      case 'phone-close':closePhoneModalWithButton(document.querySelector('.phone-modal-backdrop'));break;
      case 'group-next':groupNext();break;
      case 'group-inspiration': {
        if (!window.PoyozzGroupOpeningPresets) {
          button.disabled = true;
          try {
            await loadRuntimeModule('./group-opening-presets.js');
          } catch (error) {
            console.error('載入群組靈感範本失敗：', error);
            toast('AI 靈感範本載入失敗，請稍後再試。');
            break;
          } finally {
            if (button.isConnected) button.disabled = false;
          }
        }
        const presets=window.PoyozzGroupOpeningPresets||[];
        if(!presets.length){toast('AI靈感範本尚未載入，請重新整理後再試。');break;}
        const g=groupPrototype,members=groupSelectedCharacters();
        const used=new Set(g.draft.usedInspirationIds||[]);
        let available=presets.filter(item=>!used.has(String(item.id)));
        if(!available.length){used.clear();available=presets.slice();}
        const preset=available[Math.floor(Math.random()*available.length)];
        if(!preset){toast('目前沒有可用的靈感範本。');break;}
        used.add(String(preset.id));g.draft.usedInspirationIds=[...used];
        const userName=String($('groupPlayerName')?.value||g.draft.playerName||state.account?.nickname||'玩家').trim()||'玩家';
        const names=[members[0]?.name||'一位主角',members[1]?.name||'一位神祕的轉學生',members[2]?.name||'一名來歷不明的陌生人'];
        const replacements={CHAR1:names[0],CHAR2:names[1],CHAR3:names[2],USER:userName,VILLAIN:'神祕的反派',NPC:'一位路人'};
        const templateText=String(preset.text||'').replace(/\{(CHAR1|CHAR2|CHAR3|USER|VILLAIN|NPC)\}/g,(_,key)=>replacements[key]||'');
        const roleIntro=groupOpeningRoleIntro(members,userName);
        const hasRolePlaceholders=/\{(CHAR1|CHAR2|CHAR3|USER)\}/.test(String(preset.text||''));
        const text=(hasRolePlaceholders?templateText:roleIntro+'\n\n'+templateText);
        const scene=$('groupSceneDesc0');
        if(scene){scene.value=truncateGroupOpeningText(text,1000);scene.dispatchEvent(new Event('input',{bubbles:true}));}
        break;
      }
      case 'chat-settings-menu': { const next={...route,chatOverlay:'settings'};delete next.overlay;go(next);break; }
      case 'chat-settings-option': {
        const option=button.dataset.option;
        if(option==='encounter-record'){const next={...route,chatOverlay:'manage-conversation'};delete next.overlay;go(next);break;}
        if(option==='encounter-dialogues'){const next={...route,chatOverlay:'encounter-dialogues'};delete next.overlay;go(next);break;}
        if(option==='background'){chatBackgroundDraft=null;const next={...route,chatOverlay:'settings-background'};delete next.overlay;go(next);break;}
        if(option==='diary'){const next={...route,chatOverlay:'diary'};delete next.overlay;go(next);break;}
        if(option==='group-info'){const next={...route,chatOverlay:'group-info'};delete next.overlay;go(next);break;}
        if(option==='persona'){personaPickerSelection=null;openModal('persona');break;}
        if(option==='group-persona'){openModal('group-persona-settings');break;}
        if(option==='manage-conversation'){const next={...route,chatOverlay:'manage-conversation'};delete next.overlay;go(next);break;}
        if(option==='delete'){const next={...route,chatOverlay:'delete-confirm'};delete next.overlay;go(next);break;}
        break;
      }
      case 'encounter-memory-open': { await openEncounterMemoryDetail(button);break; }
      case 'encounter-memory-load-older': { await loadEncounterMemoryDetailOlder();break; }
      case 'encounter-dialog-dismiss': { $('modal')?.close(); break; }
      case 'encounter-memory-detail-dismiss': { $('modal')?.close(); break; }
      case 'encounter-temporary-leave': {
        const session=state.sessions[key];if(!session?.encounterMode)break;
        captureDraft();
        const previous={archived:session.archived,archivedAt:session.archivedAt,temporarilyLeftAt:session.encounterTemporarilyLeftAt};
        try{
          await setEncounterLifecycleState(session.id,'pause');
          session.archived=false;session.archivedAt=null;session.encounterTemporarilyLeftAt=Date.now();
          if(!persist())throw new Error('本機聊天狀態無法保存。');
          // Lifecycle metadata is persisted by encounter-session-state; avoid a
          // second chat snapshot write that can fail on pending-message races.
        }catch(error){
          session.archived=previous.archived;session.archivedAt=previous.archivedAt;session.encounterTemporarilyLeftAt=previous.temporarilyLeftAt;
          persist();
          if(error?.code!=='encounter_scene_expired_or_closed'){
            try{await setEncounterLifecycleState(session.id,'resume');}catch(rollbackError){console.warn('相遇 pause rollback 失敗：',rollbackError);}
          }
          console.error('暫時離開同步失敗：',error);
          toast(error?.message||'暫時離開失敗，請稍後再試。');
          break;
        }
        $('modal')?.close();hideList=false;go({page:'citymap'});toast('已暫時離開，今天仍可從同一地標接續相遇。');break;
      }
      case 'encounter-end-confirm': {
        const session=state.sessions[key]||currentSession();if(!session?.encounterMode)break;
        const messages=session.messages||[];
        if(!messages.some(m=>m.role==='user'&&String(m.text||m.content||'').trim())){
          try{
            const lifecycle=await setEncounterLifecycleState(session.id,'end');
            delete state.sessions[session.id];
            if(!persist()){
              state.sessions[session.id]=session;
              throw new Error('本機聊天狀態無法保存。');
            }
            $('modal')?.close();hideList=false;go({page:'citymap'});
            toast(lifecycle?.status==='cancelled'
              ? '本次相遇已結束；因沒有互動，未建立好感度或相遇日記。'
              : '本次相遇已結束，系統正在確認互動紀錄。');
          }catch(error){
            console.error('空白相遇結束失敗：',error);
            toast(error?.message||'結束相遇失敗，請稍後再試。');
          }
          break;
        }
        const lastCharacter=messages.filter(m=>m.role!=='user'&&String(m.text||m.content||'').trim()).slice(-1)[0];
        const isEncounterSystemMessage=message=>['[POYOZZ_ENCOUNTER_DISCOVERY_EVENT]','（請接續目前的故事。）'].includes(String(message?.text||message?.content||'').trim());
         const lastUser=messages.filter(m=>m.role==='user'&&String(m.text||m.content||'').trim()&&!isEncounterSystemMessage(m)).slice(-1)[0];
        const previous={archived:session.archived,archivedAt:session.archivedAt,endedAt:session.encounterEndedAt,
          temporarilyLeftAt:session.encounterTemporarilyLeftAt,name:session.name,summary:session.encounterSummary};
        const summaryParts=[];
        if(lastUser)summaryParts.push('你說：「'+String(lastUser.text||lastUser.content).trim().slice(0,70)+'」。');
         else if(messages.some(m=>m.role==='user'&&isEncounterSystemMessage(m)))summaryParts.push('你選擇讓角色主動發現你。');
        if(lastCharacter)summaryParts.push((sessionCharacter(session)?.name||'角色')+'回應：「'+String(lastCharacter.text||lastCharacter.content).trim().slice(0,90)+'」。');
        session.encounterSummary=summaryParts.join(' ').slice(0,360)||'這次相遇留下了一段尚待整理的回憶。';
        session.encounterEndedAt=Date.now();session.archived=true;session.archivedAt=session.encounterEndedAt;
        session.encounterTemporarilyLeftAt=null;
        session.name='相遇紀錄 · '+timeText(session.encounterEndedAt);
        if(!persist())break;
        try{
          const saved=await saveChatSessionSafely(session);
          if(saved!==true)throw new Error('雲端未確認儲存結果。');
        }catch(error){
          console.error('結束相遇同步失敗：',error);
          session.archived=previous.archived;session.archivedAt=previous.archivedAt;session.encounterEndedAt=previous.endedAt;
          session.encounterTemporarilyLeftAt=previous.temporarilyLeftAt;session.name=previous.name;session.encounterSummary=previous.summary;
          persist();
          toast('相遇日記尚未成功保存到雲端，請稍後再試。');break;
        }

        let settlementQueued=false;
        let settlementError=null;
        try{
          await setEncounterLifecycleState(session.id,'end');
          settlementQueued=true;
        }catch(error){
          if(error?.code==='encounter_scene_expired_or_closed')settlementQueued=true;
          else{
            settlementError=error;
            // A lost response may hide a successful state transition; retrying is safe and idempotent.
            try{await setEncounterLifecycleState(session.id,'end');settlementQueued=true;settlementError=null;}
            catch(retryError){settlementError=retryError;}
          }
        }
        if(settlementError)console.warn('相遇已保存，但提早結算排程尚未確認；原排程到期時仍會再次入列：',settlementError);
        $('modal')?.close();hideList=false;go({page:'citymap'});
        toast(settlementQueued
          ? '本次相遇已結束並保存，正在整理好感度與關係回憶。'
          : '本次相遇已結束並保存；結算排程暫時未確認，系統會於原定場景結束時再次處理。');
        break;
      }
      case 'chat-settings-back': {
        const next={...route,chatOverlay:'settings'};delete next.overlay;
        setChatOverlayRoute(next);break;
      }
      case 'chat-settings-close': {
        const next={...route};delete next.chatOverlay;delete next.overlay;
        setChatOverlayRoute(next);break;
      }
      case 'chat-background-mode': {if(chatBackgroundDraft&&['none','avatar','memory'].includes(button.dataset.value)){chatBackgroundDraft.mode=button.dataset.value;if(chatBackgroundDraft.mode==='memory'){chatBackgroundDraft.loaded=false;chatBackgroundDraft.error='';}render();}break;}
      case 'chat-background-select-photo': {if(chatBackgroundDraft&&chatBackgroundDraft.photos.some(p=>p.id===key)){chatBackgroundDraft.photoId=key;render();}break;}
      case 'chat-background-cancel': {
        chatBackgroundDraft=null;
        const next={...route,chatOverlay:'settings'};delete next.overlay;
        setChatOverlayRoute(next);break;
      }
      case 'group-open':groupOpen(key);break;
      case 'group-settings': {
        if(!isUuid(key))break;
        if(groupPrototype.active?.id!==key)await groupOpen(key);
        if(groupPrototype.active?.id===key)await openGroupBackgroundSettings();
        break;
      }
      case 'chat-background-save': {
        const ctx=chatSettingsContext(route.page==='group'),draft=chatBackgroundDraft,client=window.mySupabase;
        if(!ctx||!draft||draft.key!==ctx.key){toast('背景草稿已失效，請重新開啟設定。');break;}
        const mode=draft.mode,photoId=draft.photoId;
        if(mode==='memory'&&!draft.photos.some(p=>p.id===photoId&&p.url)){toast('請先選擇一張可讀取的回憶相片。');break;}
        try{
          let user=null;
          if(ctx.isGroup||ctx.session.cloudOwned){
            if(!client)throw new Error('登入服務尚未準備好。');
            const auth=await client.auth.getUser();user=auth.data?.user;
            if(auth.error||!user||user.id!==currentUser()?.uid)throw new Error('登入狀態已失效，請重新登入。');
          }
          if(ctx.isGroup){
            const {data,error}=await client.from('chat_groups').update({background_mode:mode,background_memory_photo_id:mode==='memory'?photoId:null,updated_at:new Date().toISOString()}).eq('id',ctx.id).eq('owner_id',user.id).select('id').maybeSingle();
            if(error||!data)throw error||new Error('資料庫未確認背景設定已儲存。');
            ctx.group.backgroundMode=mode;ctx.group.backgroundMemoryPhotoId=mode==='memory'?photoId:null;applyGroupChatBackground();
          }else{
            const session=ctx.session,nextBackground=mode==='memory'?'memory-photo:'+photoId:mode;
            if(session.cloudOwned&&session.cloudOwnerUid===user.id){
              if(mode==='memory'){
                const {data:photo,error:photoError}=await client.from('chat_memory_photos').select('id').eq('id',photoId).eq('owner_id',user.id).eq('chat_type','single').eq('session_id',session.id).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
                if(photoError||!photo)throw photoError||new Error('這張回憶相片已刪除或到期，請重新選擇。');
              }
              const {data:row,error:readError}=await client.from('chat_sessions').select('session_data,updated_at').eq('id',session.id).eq('user_id',user.id).maybeSingle();
              if(readError||!row)throw readError||new Error('讀取聊天設定失敗。');
              const expectedUpdatedAt=session.cloudUpdatedAt;
              if(!expectedUpdatedAt||row.updated_at!==expectedUpdatedAt)throw new Error('聊天版本已變更或遺失，請重新載入後再設定背景。');
              const nextData={...(row.session_data||{}),background:nextBackground};
              const nextUpdatedAt=window.POYOZZMemoryCapture.nextSessionUpdatedAt(expectedUpdatedAt);
              const {data:saved,error:saveError}=await client.from('chat_sessions').update({session_data:nextData,updated_at:nextUpdatedAt}).eq('id',session.id).eq('user_id',user.id).eq('updated_at',expectedUpdatedAt).select('id,updated_at').maybeSingle();
              if(saveError||!saved)throw saveError||new Error('聊天已在其他分頁或裝置更新，請重新載入後再設定背景。');
              session.cloudUpdatedAt=saved.updated_at||session.cloudUpdatedAt;
            }
            const previous=session.background;session.background=nextBackground;
            if(!persist()){session.background=previous;throw new Error('本機設定保存失敗。');}
            const chatPanel=$('view').querySelector('.chat-main');
            if(chatPanel&&route.id===session.id){
              if(mode==='none')chatPanel.style.setProperty('--chat-photo','none');
              else if(mode==='avatar')chatPanel.style.setProperty('--chat-photo','url('+JSON.stringify(safeImage(sessionCharacter(session)?.image))+')');
              else void window.applySingleMemoryPhotoBackground?.(session,chatPanel);
            }
          }
          chatBackgroundDraft=null;const next={...route};delete next.chatOverlay;delete next.overlay;go(next);toast('聊天背景已保存。');
        }catch(error){console.error('聊天背景保存失敗',error);toast(groupFriendlyError(error)||error.message||'背景保存失敗，原設定未變更。');}
        break;
      }
      case 'group-background-save': {toast('請從統一的聊天功能選單設定背景。');break;}
      case 'group-album-open': {
        const next={...route,chatOverlay:'album'};delete next.overlay;go(next);break;
      }
      case 'chat-sidebar-toggle': {
        const activeEncounter=currentSession();
        if(activeEncounter?.encounterMode===true){showEncounterLeaveDialog(activeEncounter);break;}
        if(window.matchMedia && window.matchMedia('(max-width: 767px)').matches) {
          if(button.dataset.mobileAction==='group-return-list') { hideList=false;groupPrototype.active=null;go({page:'chat'}); }
          else { captureDraft();hideList=false;go({page:'chat'}); }
          break;
        }
        hideList=!hideList;
        const layout=button.closest('.chat-layout');
        if(layout) layout.classList.toggle('hide-list',hideList);
        const label=hideList?'展開聊天列表':'收合聊天列表';
        button.innerHTML=hideList?ICON.forward:ICON.back;
        button.setAttribute('aria-label',label);button.title=label;button.setAttribute('aria-expanded',String(!hideList));
        break;
      }
      case 'group-return-list':hideList=false;groupPrototype.active=null;go({page:'chat'});break;
      case 'group-member-detail': {
        const characterId=key;
        const group=groupPrototype.active;
        const member=group?.members?.find(item=>String(item.characterId||item.id||'')===characterId) || groupSelectedCharacters().find(item=>String(item.id)===characterId);
        if(!isUuid(characterId)||!member){toast('找不到這個群組成員的既有角色資料。');break;}
        const client=window.mySupabase;
        let publicCharacter=false;
        if(client&&currentUser()?.uid){
          try{
            const {data:{user},error:authError}=await client.auth.getUser();
            if(!authError&&user&&user.id===currentUser().uid){
              const {data:row,error}=await client.from('characters')
                .select('id,visibility,review_status,deleted_at,latest_eligible')
                .eq('id',characterId).maybeSingle();
              publicCharacter=!error&&!!row&&row.visibility==='public'&&!row.deleted_at;
            }
          }catch(error){console.warn('確認群組角色公開狀態失敗，改顯示既有快照。',error);}
        }
        if(publicCharacter){
          await window.loadPublicCharacterById(characterId);
          const character=state.characters.find(item=>String(item.id)===characterId);
          if(character&&accessible(character)&&character.visibility==='public'){
            visit('detail',characterId);
            break;
          }
        }
        // 角色私密、刪除或目前無法公開讀取時，僅顯示群組建立時保存的角色快照。
        // 僅白名單欄位可進入既有單人離線角色卡呈現，避免攜帶隱藏設定。
        const source=member.characterSnapshot&&typeof member.characterSnapshot==='object'
          ? member.characterSnapshot : member;
        const snapshot={
          id:characterId,
          name:String(source.name||member.name||'角色'),
          image:String(source.image||source.avatar_url||member.avatar_url||''),
          avatar_url:String(source.avatar_url||member.avatar_url||''),
          gender:String(source.gender||'ambiguous'),
          age:source.age??'',
          intro:String(source.intro||''),
          opening:String(source.opening||''),
          race:String(source.race||''),
          style:String(source.style||''),
          tags:Array.isArray(source.tags)?source.tags:[],
          authorId:String(source.authorId||source.author_id||''),
          visibility:'private',
          deletedAt:source.deletedAt||source.deleted_at||'offline',
          firstPublishedAt:source.firstPublishedAt||source.first_published_at||null
        };
        const snapshotSessionId='group-offline-snapshot-'+characterId;
        state.sessions[snapshotSessionId]={
          id:snapshotSessionId,characterId,characterName:snapshot.name,
          cloudCharacterSnapshot:snapshot,forceCloudSnapshot:true,
          messages:[],memories:[],album:[],startedAt:Date.now()
        };
        go({page:'session-detail',id:snapshotSessionId});
        break;
      }
      case 'group-info': {
        const group=groupPrototype.active;
        if(!group) break;
        const sceneLabel=sceneId=>group.scenes.find(scene=>scene.id===sceneId)?.name||'共用場景';
        const memberRows=group.members.map(member=>{
          const avatar=safeImage(member.avatar_url||member.image||member.character_snapshot?.avatar_url||member.character_snapshot?.image);
          const image=avatar
            ? '<img class="avatar" src="'+e(avatar)+'" alt="">'
            : '<span class="avatar avatar-fallback">'+e(String(member.name||'角').slice(0,1))+'</span>';
          return '<div class="row" style="gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid var(--line)"><button type="button" class="group-member-avatar-link" data-action="group-member-detail" data-id="'+e(member.characterId||member.id||'')+'" aria-label="查看'+e(member.name||'角色')+'角色卡">'+image+'</button>'+
            '<div class="grow" style="min-width:0"><strong>'+e(member.name||'角色')+'</strong><div class="small muted">'+e(sceneLabel(member.sceneId))+'</div></div></div>';
        }).join('');
        const scenes=(group.scenes||[]).map(scene=>'<div class="group-panel" style="padding:10px;margin:8px 0"><strong>'+e(scene.name||'未命名場景')+'</strong>'+
          (scene.description?'<p style="white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0">'+e(scene.description)+'</p>':'<p class="small muted" style="margin:6px 0 0">尚未填寫場景描述。</p>')+'</div>').join('');
        showDialog('群組資訊','<div class="stack"><p><strong>群組名稱：</strong>'+e(group.name||'')+'</p>'+
          '<p><strong>初始開場情境：</strong></p><div class="group-panel" style="padding:10px;white-space:pre-wrap;overflow-wrap:anywhere">'+e((group.scenes||[]).map(scene=>scene.description).filter(Boolean).join('\n\n')||'尚未設定')+'</div>'+
          '<div><strong>參與角色（'+group.members.length+'/3）</strong>'+memberRows+'</div>'+
          '<div><strong>場景設定</strong>'+scenes+'</div>'+
          '<div><strong>玩家角色</strong><p style="margin:6px 0"><strong>'+e(group.playerName||'玩家')+'</strong></p><div class="group-panel" style="padding:10px;white-space:pre-wrap;overflow-wrap:anywhere">'+e(group.playerPersona||'尚未設定玩家人設。')+'</div></div>'+
          '<p class="muted small">群組對話獨立保存；目前為測試模式，AI 尚未串接且不會扣款。</p></div>');
        break;
      }
      case 'group-rename':groupRename(key);break;
      case 'group-archive':groupArchive(key);break;
      case 'group-refresh-list':groupRefreshList();break;
      case 'group-list':groupList();break;
      case 'chat-list-search-toggle': {
        chatSearchExpanded = !chatSearchExpanded;
        if (!chatSearchExpanded) chatSearch = '';
        render();
        if (chatSearchExpanded) $('chatSearch')?.focus();
        break;
      }
      case 'group-back':groupBack();break;
      case 'group-toggle-character':groupToggleCharacter(key);break;
      case 'group-character-load-more': { void groupLoadCharacterPickerPage();break; }
      case 'group-world-character': {
        const g=groupPrototype;
        g.draft.worldCharacterId=button.value||button.dataset.value||'';
        const custom=g.draft.worldCharacterId==='__player_custom__';
        const selected=groupSelectedCharacters().find(c=>c.id===g.draft.worldCharacterId);
        const background=$('groupWorldBackground');
        if(background){
          background.value=custom?'':String(selected?.worldBackground||selected?.world||selected?.intro||'').slice(0,3000);
          background.dispatchEvent(new Event('input',{bubbles:true}));
          background.focus();
        }
        break;
      }
      case 'group-toggle-character-intro':
        groupCharacterIntroExpandedId=groupCharacterIntroExpandedId===key?null:key;
        render();
        break;
      case 'group-opening-preset': {
        if (!window.PoyozzGroupOpeningPresets) {
          try {
            await loadRuntimeModule('./group-opening-presets.js');
          } catch (error) {
            console.error('載入群組開場範本失敗：', error);
            toast('群組開場範本載入失敗，請稍後再試。');
            break;
          }
        }
        const preset=(window.PoyozzGroupOpeningPresets||[]).find(item=>String(item.id)===String(key));
        if(!preset){toast('找不到這組開場模式，請重新開啟靈感選單。');break;}
        const scene=$('groupSceneDesc0');
        if(scene){
          scene.value=preset.text;
          scene.dispatchEvent(new Event('input',{bubbles:true}));
          $('modal')?.close();
          toast('已套用「'+preset.title+'」，可再依照角色與故事調整。');
        }
        break;
      }
      case 'group-create':groupCreate();break;
      case 'group-send':groupSendTurn();break;
      case 'edit-group-message': {
        const message=groupPrototype.messages.find(item=>item.id===key);
        if(!isLatestEditableChatMessage(groupPrototype.messages,message,'type',['user','character'],groupPrototype.searchJump)) break;
        showDialog('編輯最後一則訊息','<form data-form="group-message-edit" data-id="'+e(message.id)+'"><textarea name="text" required maxlength="10000">'+e(message.content||'')+'</textarea><button class="primary" style="margin-top:15px">儲存</button></form>');
        break;
      }
      case 'group-toggle-member':groupExpandedMemberId=groupExpandedMemberId===key?null:key;render();break;
      case 'group-restart':groupRestart();break;
      case 'nav': {
        if(button.dataset.page==='citymap'){
          go({page:route.page==='citymap'?'home':'citymap'});
          break;
        }
        visit(button.dataset.page);
        break;
      }
      case 'create-visibility':
        createVisibilityFilter = ['all','public','private'].includes(button.dataset.value) ? button.dataset.value : 'all';
        renderCreate();
        break;
      case 'story-start-dialog-close': {
        $('modal')?.close();
        break;
      }
      case 'chat-pending-unlock': {
        await unlockAmbiguousChatTurn(s);
        break;
      }
      case 'chat-refund-acknowledge': {
        $('modal')?.close();
        break;
      }
      case 'delete-dialog-back': {
        $('modal')?.close();
        if (route.page === 'conversation' || route.page === 'group') go({page:'chat'});
        break;
      }
      case 'back': {
        const activeEncounter=currentSession();
        if(route.page==='conversation'&&activeEncounter?.encounterMode===true&&!route.overlay){showEncounterLeaveDialog(activeEncounter);break;}
        back();break;
      }
      case 'collapse':document.body.classList.toggle('collapsed');break;
      case 'environment':openModal('environment');break;
      case 'login':openModal('login');break;
      case 'local-login': {
        const next = route.overlay?.next || {page:'home'};
        if (!state.account) {
          state.account = {
            uid:'demo-local-account',nickname:'故事旅人',bio:'',
            avatar:'',diamonds:1250,silver:0,member:'free'
          };
          state.ledger.push({
            id:id(),currency:'diamond',change:1250,balance:1250,
            reason:'測試環境初始額度',at:Date.now()
          });
        }
        state.account.silver ??= 0;
        state.signedIn = true;
        persist();
        go(next,true);
        break;
      }
      case 'pending-dismiss-deletion-modal': {
        dismissPendingDeletionModal();
        break;
      }
      case 'pending-show-deletion-modal': {
        openModal('account-deletion-pending', {
          requestedAt: state.account?.deletionRequestedAt,
          scheduledFor: state.account?.deletionScheduledFor
        });
        break;
      }
      case 'logout':
      case 'pending-switch-account': {
        if (!window.mySupabase?.auth) return toast('登入服務尚未準備好，請稍後再試。');
        const { error } = await window.mySupabase.auth.signOut();
        if (error) {
          console.error('登出失敗：', error);
          return toast('登出失敗：' + error.message);
        }
        cacheSessionsForUser(state.account?.uid);
        state.signedIn = false;
        state.account = null;
        state.sessions = {};
        state.characters = state.characters.filter(character =>
          !character.cloudSnapshotOnly && character.visibility !== 'private'
        );
        persist();
        // 登出後回到新版大地圖，避免落回舊版探索首頁。
        go({page:'citymap'}, true);
        if (action === 'pending-switch-account') openModal('login');
        break;
      }
      case 'detail':visit('detail',key);break;
      case 'session-detail': {
        const item=state.sessions[key];
        const character=sessionCharacter(item);
        if (!item || !character || !canAccessSessionCharacter(item,character)) {
          toast('找不到這段聊天的角色簡介。');
          break;
        }
        go({page:'session-detail',id:key});
        break;
      }
      case 'author':visit('author',key);break;
      case 'start-chat':startChat(key);break;
      case 'start-new-story': { await openNewStoryDialog(key); break; }
      case 'story-start-mode': {
        const characterId=key;
        const mode=button.dataset.value;
        const sourceId=button.dataset.sourceEncounterSessionId||null;
        if(!['fresh_story','encounter_snapshot'].includes(mode))break;
        const affinityMode=button.dataset.affinityMode==='independent'?'independent':'shared';
        if(mode==='encounter_snapshot'&&!isUuid(sourceId)){toast('找不到可承接的相遇紀錄。');break;}
        try{await openNewStoryPersonaDialog(characterId,mode,sourceId,affinityMode);}
        catch(error){console.error('載入新聊天人設失敗：',error);toast(error?.message||'無法載入玩家人設，請稍後再試。');}
        break;
      }
      case 'story-persona-select': {
        if(!newStorySetup)break;
        newStoryPersonaSelection=String(key||'');
        renderNewStoryPersonaDialog();
        break;
      }
      case 'story-persona-apply': {
        if(!newStorySetup||newStoryPersonaSelection===null)break;
        const presets=Array.isArray(state.account?.personas)?state.account.personas:[];
        const selected=presets.find(item=>String(item.id)===newStoryPersonaSelection);
        if(newStoryPersonaSelection&&!selected){toast('找不到已選的人設，請重新選擇。');break;}
        const setup={...newStorySetup};
        const personaText=selected?String(selected.text||''):'';
        try{
          await createStorySession(setup.characterId,setup.originMode,setup.sourceEncounterSessionId,setup.affinityMode,personaText);
          newStorySetup=null;newStoryPersonaSelection=null;
        }catch(error){console.error('建立新故事失敗：',error);toast(error?.message||'新故事建立失敗，請稍後再試。');}
        break;
      }
      case 'start-encounter': {
        const character = state.characters.find(item => item.id === key);
        if (!character || !accessible(character)) { toast('此角色目前無法開始相遇模式。'); break; }
        if (!requireLogin({page:route.page,id:key})) break;
        // Encounter must begin from a real city landmark so the backend can
        // verify the character's active schedule and snapshot its end time.
        go({page:'citymap'});
        toast('請在城市地圖選擇角色目前所在的地標，再開始相遇。');
        break;
      }
      case 'test-diamond-package': {
        if (!requireLogin({page:route.page,id:route.id})) break;
        const user = currentUser();
        const client = window.mySupabase;
        if (!client || !isUuid(user?.uid)) {
          throw new Error('請先登入帳號，再進行購買。');
        }
        const {data:authData,error:authError}=await client.auth.getUser();
        if (authError || authData?.user?.id !== user.uid) {
          throw new Error('目前登入狀態與雲端帳號不一致，請重新登入後再試。');
        }
        const packageCode = String(key || '');
        if (!/^twd_(60|150|290|850|1390|2690)$/.test(packageCode)) {
          throw new Error('找不到這個鑽石方案，請重新整理商店。');
        }
        button.disabled = true;
        button.textContent = '處理中…';
        try {
          const requestStorageKey = 'poyozz:test-diamond-purchase:' + user.uid + ':' + packageCode;
          let requestId = localStorage.getItem(requestStorageKey);
          if (!requestId) {
            requestId = crypto.randomUUID();
            localStorage.setItem(requestStorageKey, requestId);
          }
          const {data,error}=await client.rpc('test_purchase_diamond_package',{
            p_package_code:packageCode,
            p_request_id:requestId
          });
          if (error) throw new Error('目前無法完成購買，請稍後再試。');
          const result=Array.isArray(data)?data[0]:data;
          if (!result || result.status !== 'granted') throw new Error('目前無法確認入帳結果，請稍後查看錢包紀錄。');
          state.account.diamonds=Number(result.diamonds ?? state.account.diamonds ?? 0);
          if(!result.replayed)state.account.totalTopupTwd=Number(state.account.totalTopupTwd||0)+Number(result.price_twd||0);
          localStorage.removeItem(requestStorageKey);
          await loadWalletLedger('diamond');
          persist();
          render();
          const bonus=Number(result.bonus_diamonds||0);
          toast(bonus>0
            ? `已入帳：基本 ${Number(result.base_diamonds||0)} 鑽石，首儲贈送 ${bonus} 鑽石。`
            : `已入帳：基本 ${Number(result.base_diamonds||0)} 鑽石。`);
        } catch(error) {
          button.disabled = false;
          button.textContent = '購買';
          throw error;
        }
        break;
      }
      case 'favorite': {
        if (!requireLogin({page:route.page,id:route.id})) break;
        const i = state.favorites.indexOf(key);
        if (i<0) state.favorites.push(key); else state.favorites.splice(i,1);
        persist();render();break;
      }
      case 'follow': {
        if (!requireLogin({page:'author',id:key})) break;
        const user = currentUser();
        const client = window.mySupabase;
        if (client && user?.uid && isUuid(user.uid) && isUuid(key)) {
          const {data:authData,error:authError}=await client.auth.getUser();
          if (authError || authData?.user?.id !== user.uid) {
            throw new Error('目前登入狀態與雲端帳號不一致，請登出後重新以 Google 帳號登入，再試一次追蹤。');
          }
          const alreadyFollowing = state.following.includes(key);
          if (alreadyFollowing) {
            const {error} = await client.from('author_follows').delete()
              .eq('follower_id', user.uid).eq('author_id', key);
            if (error) throw new Error('取消追蹤失敗：' + error.message);
          } else {
            const {error} = await client.from('author_follows').insert({
              follower_id:user.uid, author_id:key
            });
            if (error && error.code !== '23505') throw new Error('追蹤作者失敗：' + error.message);
          }
          await refreshAuthorFollowState(key);
        } else {
          if (window.mySupabase && user?.uid !== 'demo-local-account' && !isUuid(user?.uid)) {
            throw new Error('無法確認雲端登入身分，請重新登入後再追蹤作者。');
          }
          const i = state.following.indexOf(key);
          if (i < 0) {
            state.following.push(key);
            state.authors[key] = {...(state.authors[key] || {uid:key,nickname:'故事創作者',bio:'',avatar:'',fans:0}),fans:Number(state.authors[key]?.fans || 0)+1};
          } else {
            state.following.splice(i,1);
            state.authors[key] = {...(state.authors[key] || {uid:key,nickname:'故事創作者',bio:'',avatar:'',fans:0}),fans:Math.max(0,Number(state.authors[key]?.fans || 0)-1)};
          }
        }
        persist();render();break;
      }
      case 'tag':
        search = '';filter = 'recommended';limit = window.PoyozzListPagination.pageSize('explore');
        exploreTags = [button.dataset.tag];
        state.preferences = [...new Set([...state.preferences,button.dataset.tag])];
        persist();
        go({page:'home',tag:button.dataset.tag});
        break;
      case 'remove-explore-tag':
        exploreTags=exploreTags.filter(tag=>tag!==button.dataset.tag);
        if(route.tag){const next={...route};delete next.tag;go(next,true);}
        renderGrid();
        refreshExploreListing();
        break;
      case 'popular-period':
        if(!['all','month','week'].includes(button.dataset.period))break;
        popularPeriod=button.dataset.period;
        characterPeriodTurnCountCache.clear();
        renderGrid();
        refreshExploreListing();
        break;
      case 'filter':
        filter = button.dataset.filter;limit = 20;
        exploreTags = [];
        if (route.tag) {
          const next = {...route};delete next.tag;
          go(next,true);
        } else renderHome();
        refreshExploreListing();
        break;
      case 'toggle-search': {
        const searchRow = $('exploreSearch');
        if (searchRow) searchRow.classList.toggle('hidden');
        if (searchRow && !searchRow.classList.contains('hidden')) $('searchInput')?.focus();
        break;
      }
      case 'clear-search':
        search='';renderHome();$('exploreSearch')?.classList.remove('hidden');$('searchInput')?.focus();
        if(filter==='popular')refreshExploreListing();
        break;
      case 'clear-filter':
        search='';exploreTags=[];limit=window.PoyozzListPagination.pageSize('explore');
        go({page:'home'},true);
        renderHome();
        refreshExploreListing();
        break;
      case 'banner':banner=Number(button.dataset.index);renderBanner();break;
      case 'banner-cta':{const target=button.dataset.url||'#explore-grid';if(target.startsWith('/')||target.startsWith('#')){if(target.startsWith('#'))$('characterGrid')?.scrollIntoView({behavior:'smooth'});else location.assign(target)}else{try{const u=new URL(target,location.origin);if(u.protocol==='https:')location.assign(u.href)}catch{}}break;}
      case 'scroll-grid':$('characterGrid')?.scrollIntoView({behavior:'smooth'});break;
      case 'load-more':limit+=window.PoyozzListPagination.pageSize('explore');renderGrid({append:true});break;
      case 'new-batch':batch+=7;limit=20;renderGrid();break;
      case 'tags':openModal('tags',{mode:button.dataset.mode});break;
      case 'add-custom-tag': {
        const input=$('modal').querySelector('input[name="tagSearch"]');
        const list=$('modal').querySelector('#customTagList');
        if (!input || !list) break;
        const value=normalizeCharacterTag(input.value);
        if (!validCharacterTag(value)) { toast('每個標籤需為2–10個字。'); input.focus(); break; }
        const options=[...list.querySelectorAll('input[name="tag"]')];
        const existing=options.find(item=>item.value===value);
        const checked=options.filter(item=>item.checked);
        if (existing) {
          if (!existing.checked && checked.length>=5) { toast('角色最多選擇5個標籤。'); break; }
          existing.checked=true;
        } else {
          if (checked.length>=5) { toast('角色最多選擇5個標籤。'); break; }
          const checkbox=document.createElement('input');
          checkbox.type='checkbox';checkbox.name='tag';checkbox.value=value;checkbox.checked=true;
          list.appendChild(checkbox);
        }
        input.value='';
        refreshCustomTagPicker();
        input.focus();
        break;
      }
      case 'remove-draft-tag': {
        const index=draftTags.indexOf(key);
        if (index>=0) draftTags.splice(index,1);
        if (route.page==='editor') renderEditor();
        else if (route.page==='ai') renderAI();
        break;
      }
      case 'new-character':draftCharacter=null;draftTags=[];draftImage='';visit('editor');break;
      case 'edit-character': {
        const c = state.characters.find(c => c.id === key);
        if (owned(c)) startEditor(c);
        break;
      }
      case 'retry-editor-cloud': editorCloudRefreshController.start(route.id);render();break;
      case 'visibility': {
        const c = state.characters.find(c => c.id === key);
        if (!owned(c)) break;
        const user = currentUser();
        const nextVisibility = button.dataset.value;
        if (nextVisibility === 'public' && c.rightsConfirmed !== true) {
          startEditor(c);
          toast('請先在角色編輯頁勾選權利確認，再儲存並公開角色。');
          break;
        }
        if (!user?.uid || !window.mySupabase) {
          throw new Error('請先登入並連接 Supabase，再修改角色公開狀態。');
        }
        // 使用 upsert，而不是單純 UPDATE：本機草稿／匯入角色可能尚未有雲端資料列。
        const saveResult = await saveSupabaseCharacter({...c, visibility: nextVisibility}, user.uid);
        if (saveResult.storyError) throw new Error(saveResult.storyError);
        c.visibility = saveResult.visibility;
        const { error: snapshotSyncError } = await window.mySupabase.rpc(
          'sync_character_chat_snapshot',{p_character_id:c.id}
        );
        if (snapshotSyncError) throw new Error('角色狀態已儲存，但舊聊天狀態同步失敗：'+snapshotSyncError.message);
        c.rightsConfirmed = saveResult.rightsConfirmed;
        c.firstPublishedAt = saveResult.firstPublishedAt;
        c.latestEligible = saveResult.latestEligible;
        persist();render();
        toast(nextVisibility === 'public' ? '角色已設為公開並同步到雲端。' : '角色已設為私密，雲端資料已同步。');
        break;
      }
      case 'delete-character':openModal('delete-character',{id:key});break;
      case 'import':$('jsonFile').click();break;
      case 'select-chat': {
        const item = state.sessions[key];
        if (!item || !canAccessSessionCharacter(item,sessionCharacter(item))) break;
        item.hidden=false;persist();
        go({page:'conversation',id:key});
        break;
      }
      case 'group-pin': {
        toggleGroupPin(key);
        break;
      }
      case 'pin': { await toggleChatSessionPin(key);break; }
      case 'chat-back': {
        const encounterSession=currentSession();
        if(encounterSession?.encounterMode){showEncounterLeaveDialog(encounterSession);break;}
        // 聊天標題列的返回鍵固定回到聊天列表，不使用 history.back。
        captureDraft();hideList=false;go({page:'chat'});break;
      }
      case 'chat-overlay': {
        const next={...route,chatOverlay:button.dataset.kind};
        delete next.overlay;
        go(next);
        break;
      }
      case 'chat-list-album': {
        go({page:'album'});
        break;
      }
      case 'list-menu':openModal('list-menu');break;
      case 'group':go({page:'group'});break;
      case 'session-menu':openModal('session-menu',{id:key});break;
      case 'group-open-from-menu': {
        $('modal')?.close();
        await groupOpen(key);
        break;
      }
      case 'group-entry-menu': {
        const group=(groupPrototype.groups||[]).find(item=>item.id===key);
        if(!group) { toast('找不到這個群組，請重新載入清單。'); break; }
        showDialog('刪除', '<p>此操作無法復原，確認要刪除聊天室嗎？如果有回憶相簿也會一併刪除哦。</p><div class="row end" style="gap:8px;margin-top:16px"><button type="button" data-action="back">取消</button><button type="button" class="danger" data-action="group-delete" data-id="'+e(group.id)+'">確認刪除</button></div>');
        break;
      }
      case 'group-delete-confirm': {
        const group=(groupPrototype.groups||[]).find(item=>item.id===key);
        if(!group) { toast('找不到這個群組，請重新載入清單。'); break; }
        showDialog('刪除', '<p>此操作無法復原，確認要刪除聊天室嗎？如果有回憶相簿也會一併刪除哦。</p><div class="row end" style="gap:8px;margin-top:16px"><button type="button" data-action="back">取消</button><button type="button" class="danger" data-action="group-delete" data-id="'+e(group.id)+'">確認刪除</button></div>');
        break;
      }
      case 'group-delete': {
        const groupId=key,g=groupPrototype,client=window.mySupabase,uid=currentUser()?.uid;
        const group=(g.groups||[]).find(item=>item.id===groupId);
        if(!group||!client||!uid||g.ownerUid!==uid) { toast('請重新載入群組並確認登入狀態後再刪除。'); break; }
        try {
          const {data:{user},error:authError}=await client.auth.getUser();
          if(authError||user?.id!==uid) throw new Error('登入狀態已失效，請重新登入。');
          const {error:deleteError}=await client.rpc('delete_chat_group_with_related_data',{p_group_id:groupId});
          if(deleteError) throw new Error('群組與關聯資料刪除失敗：'+deleteError.message);
          markDeletedChatTombstone(uid,'groups',groupId);
          clearGroupDiaryLocalData(groupId,uid);
          g.groups=(g.groups||[]).filter(item=>item.id!==groupId);
          delete g.groupPreviews[groupId];
          delete g.groupMembers[groupId];
          if(g.active?.id===groupId) { g.active=null;g.messages=[];g.pendingRequest=null;g.loading=false; }
          $('modal')?.close();
          await groupRefreshList();
          if(route.page==='group'&&route.id===groupId) go({page:'chat'});
        } catch(error) { toast(error?.message||'群組刪除失敗，請稍後重試。'); }
        break;
      }
      case 'remove-session-confirm': {
        const item=state.sessions[key];
        if(!item)break;
        showDialog('刪除','<p>此操作無法復原，確認要刪除聊天室嗎？如果有回憶相簿也會一併刪除哦。</p><div class="row end" style="gap:8px;margin-top:16px"><button type="button" data-action="delete-dialog-back">取消</button><button type="button" class="danger" data-action="remove-session" data-id="'+e(item.id)+'">確認刪除</button></div>');
        break;
      }
      case 'remove-session': {
        const item=state.sessions[key];
        if (!item) break;
        const uid=currentUser()?.uid;
        if (item.cloudOwned && uid && item.cloudOwnerUid === uid && window.mySupabase) {
          const client=window.mySupabase;
          const {error:deleteError}=await client.rpc('delete_chat_session_content',{p_session_id:key});
          if(deleteError) throw new Error('對話與回憶刪除失敗：'+deleteError.message);
          markDeletedChatTombstone(uid,'sessions',key);
        }
        // 本機介面立即移除；雲端只標記刪除並排入 30 天清除佇列，期間不直接刪除 Storage 檔案。
        delete state.sessions[key];
        persist();
        if(uid) cacheSessionsForUser(uid);
        if (route.id === key) go({page:'chat'});
        else closeModal();
        break;
      }
      case 'chat-settings':openModal('chat-settings',{id:key});break;
      case 'draft-reply': {
        if (!s || !currentUser()) return toast('請先登入，再使用回覆草稿功能。');
        replyDraftVariant = 0;
        const samples = [
          '我愣了一下，仔細看了看你的神情，原本想說的話又吞回去，最後還是鼓起勇氣望向你。\n\n「你這麼說……是想知道我的真心話嗎？」',
          '我下意識地避開你的目光，指尖不自在地輕輕摩挲，沉默片刻後才重新看向你，語氣裡多了幾分認真。\n\n「那你呢？你心裡真正的想法是什麼？」',
          '我先是怔住，隨後慢慢放鬆緊繃的肩膀，試著從你的表情裡確認這不是玩笑，才小聲地開口。\n\n「如果我說我有一點在意你，你會怎麼回答？」'
        ];
        showDialog('AI 輔助 USER 回覆草稿', `
          <p class="muted">草稿約 50～100 字，可直接修改動作、表情、反應與台詞。</p>
          <div class="reply-draft-notice" role="status">目前 AI 服務尚未正式串接，這裡先提供測試範例來驗證「編輯後再送出」流程；不會在產生草稿時建立訊息或扣款。</div>
          <label class="field" for="replyDraftEditor"><span>你的回覆草稿</span>
            <textarea id="replyDraftEditor" class="reply-draft-editor" maxlength="3000">${e(samples[replyDraftVariant])}</textarea>
          </label>
          <div class="row wrap" style="justify-content:flex-end;gap:8px">
            <button type="button" data-action="draft-reply-close">取消</button>
            <button type="button" data-action="draft-reply-regenerate">換一版範例</button>
            <button type="button" data-action="draft-reply-use">放入輸入框</button>
            <button type="button" class="primary" data-action="draft-reply-send">確認並送出</button>
          </div>
        `);
        break;
      }
      case 'draft-reply-regenerate': {
        const samples = [
          '我愣了一下，仔細看了看你的神情，原本想說的話又吞回去，最後還是鼓起勇氣望向你。\n\n「你這麼說……是想知道我的真心話嗎？」',
          '我下意識地避開你的目光，指尖不自在地輕輕摩挲，沉默片刻後才重新看向你，語氣裡多了幾分認真。\n\n「那你呢？你心裡真正的想法是什麼？」',
          '我先是怔住，隨後慢慢放鬆緊繃的肩膀，試著從你的表情裡確認這不是玩笑，才小聲地開口。\n\n「如果我說我有一點在意你，你會怎麼回答？」'
        ];
        replyDraftVariant = (replyDraftVariant + 1) % samples.length;
        const editor = $('replyDraftEditor');
        if (editor) editor.value = samples[replyDraftVariant];
        break;
      }
      case 'draft-reply-close': {
        $('modal')?.close();
        break;
      }
      case 'draft-reply-use':
      case 'draft-reply-send': {
        const draft = String($('replyDraftEditor')?.value || '').trim();
        if (!draft) return toast('請先填寫回覆草稿。');
        const input = $('messageInput');
        const form = $('view').querySelector('form[data-form="message"]');
        if (!input || !form || !s) {
          $('modal')?.close();
          return toast('找不到目前的聊天輸入框，請重新開啟草稿。');
        }
        input.value = draft;
        drafts[s.id] = draft;
        $('modal')?.close();
        if (action === 'draft-reply-send') {
          form.requestSubmit();
        } else {
          input.focus();
          toast('草稿已放入輸入框；修改後按送出才會建立 USER 訊息。');
        }
        break;
      }
      case 'suggestion-select': {
        const panel = button.closest('.suggestions-panel');
        const index = Number(button.dataset.index);
        if (!panel || !Number.isInteger(index)) break;
        panel.querySelectorAll('.suggestion-card').forEach((card, i) => card.classList.toggle('active', i === index));
        panel.querySelectorAll('.suggestion-light').forEach((light, i) => light.setAttribute('aria-pressed', String(i === index)));
        break;
      }
      case 'suggestion': {
        const isGroupRoute = route.page === 'group';
        const input = isGroupRoute ? $('groupMessageInput') : $('messageInput');
        const nextText = String(button.dataset.text || '');
        const existingText = String(input?.value || '').trim();
        if (existingText && !confirm('輸入框已有內容。要以這個建議回覆取代目前文字嗎？')) break;
        if (input) {
          input.value = nextText;
          if (!isGroupRoute) drafts[route.id] = nextText;
          input.focus();
          input.dispatchEvent(new Event('input', {bubbles:true}));
          /* 不顯示帶入建議回覆的額外提示，避免干擾聊天。 */
        }
        break;
      }
      case 'suggestions': {
        if (route.page === 'group' && groupPrototype.active) {
          const groupInput = $('groupMessageInput');
          const typed = String(groupInput?.value || '');
          groupPrototype.active.suggestions = groupPrototype.active.suggestions === false;
          render();
          const nextInput = $('groupMessageInput');
          if (nextInput) {
            nextInput.value = typed;
            nextInput.style.height = 'auto';
            nextInput.style.height = Math.min(nextInput.scrollHeight,144)+'px';
          }
          break;
        }
        if (!s) break;
        captureDraft();s.suggestions=!s.suggestions;
        persist();render();break;
      }
      case 'toggle-chat-tools': {
        const toolsPanel=$('chatTools') || $('groupChatTools');
        const toggle=$('view').querySelector('[data-action="toggle-chat-tools"]');
        if (toolsPanel && toggle) {
          const isHidden=toolsPanel.classList.toggle('hidden');
          toggle.setAttribute('aria-expanded',String(!isHidden));
          toggle.setAttribute('aria-label',isHidden?'展開聊天功能':'收合聊天功能');
        }
        break;
      }
      case 'snapshot':openModal('snapshot');break;
      case 'persona':openModal('persona');break;
      case 'archives':openModal('archives',{id:key});break;
      case 'new-conversation': {
        let c=sessionCharacter(s);
        if (!s || !c) break;
        if (s.cloudOwned && currentUser()?.uid && window.mySupabase) {
          const { data: sessionRow, error: sessionReadError } = await window.mySupabase
            .from('chat_sessions').select('character_snapshot')
            .eq('id',s.id).eq('user_id',currentUser().uid).maybeSingle();
          if (sessionReadError) throw new Error('確認角色狀態失敗：'+sessionReadError.message);
          const snapshot=sessionRow?.character_snapshot;
          if (snapshot && typeof snapshot === 'object') {
            s.cloudCharacterSnapshot=snapshot;
            const live=state.characters.find(item=>item.id===s.characterId);
            if (live) {
              live.visibility=snapshot.visibility || live.visibility;
              live.firstPublishedAt=snapshot.firstPublishedAt || live.firstPublishedAt || null;
              live.deletedAt=snapshot.deletedAt || live.deletedAt || null;
              if (live.deletedAt) state.characters=state.characters.filter(item=>item.id!==live.id);
            }
            c=sessionCharacter(s);
          }
        }
        if (c.deletedAt || (c.visibility !== 'public' && (!owned(c) || c.firstPublishedAt))) {
          // 先關閉設定對話框；原生 dialog 位於 top layer，單純提高 toast 的 z-index 仍可能被遮住。
          const cleanRoute={...route};
          delete cleanRoute.overlay;
          go(cleanRoute,true);
          toast('此角色已被作者調整為私密或刪除狀態，不支持開啟新對話');
          break;
        }
        if (!confirm('封存目前劇情並開始全新聊天？接下來會重新選擇是否承接相遇，以及要使用的玩家人設。')) break;
        const client=window.mySupabase;
        const uid=currentUser()?.uid;
        if(!client||!uid)throw new Error('登入狀態尚未確認，請重新登入後再試。');
        const {data:encounterRows,error:encounterError}=await client.rpc('get_latest_settled_encounter_session',{p_character_id:c.id});
        if(encounterError)throw new Error('確認最近一次相遇紀錄失敗：'+encounterError.message);
        const latestEncounter=Array.isArray(encounterRows)?encounterRows[0]:encounterRows;
        const snapshot=clone(state);
        s.archivedAt=Date.now();
        s.name=uniqueSessionName(s.name || newArchiveName(c,s),s.id);
        s.archived=true;
        if (!persist()) {state=snapshot;break;}
        if(s.cloudOwned){
          const archivedSaved=await saveChatSessionSafely(s);
          if(!archivedSaved)throw new Error('舊對話已封存，但雲端尚未確認保存；請重新整理確認後再開始新聊天。');
        }
        await openNewStoryDialog(c.id,latestEncounter||null);
        break;
      }
      case 'resume-chat': {
        const item=state.sessions[key];
        if (!item || !canAccessSessionCharacter(item,sessionCharacter(item))) break;
        go({page:'conversation',id:item.id});
        break;
      }
      case 'view-archive':openModal('archive',{id:key});break;
      case 'archive-tab':openModal('archive',{id:key,tab:button.dataset.value});break;
      case 'rename-archive':openModal('rename-archive',{id:key});break;
      case 'resume-archive': {
        const item=state.sessions[key];
        if (!item || !canAccessSessionCharacter(item,sessionCharacter(item))) break;
        if (!confirm('恢復這段回憶？目前進行中的對話會先封存，這段歷史將接替聊天列表中的角色項目。')) break;
        const snapshot=clone(state);
        const active=Object.values(state.sessions).filter(candidate=>candidate.id!==item.id&&candidate.characterId===item.characterId&&!candidate.archived&&!isEncounterChatSession(candidate))
          .sort((a,b)=>(b.messages?.at(-1)?.at||b.startedAt||0)-(a.messages?.at(-1)?.at||a.startedAt||0))[0];
        if(active) {
          active.archivedAt=Date.now();
          active.name=uniqueSessionName(active.name||newArchiveName(sessionCharacter(active),active),active.id);
          active.archived=true;
          if(active.cloudOwned&&hasUserMessage(active)) await saveChatSessionSafely(active);
        }
        item.name=uniqueSessionName(item.name||sessionTitle(item),item.id);
        item.archived=false;item.hidden=false;
        if(!persist()){state=snapshot;break;}
        if(hasUserMessage(item)) await saveChatSessionSafely(item);
        go({page:'conversation',id:item.id});
        break;
      }
      case 'edit-group-ai-memory': {
        const batch=Number(key),card=document.querySelector('[data-group-ai-memory-card="'+String(key).replace(/[^0-9]/g,'')+'"]');
        if(!Number.isInteger(batch)||batch<1||!card)break;
        const textNode=card.querySelector('.diary-memory-text'),form=card.querySelector('.diary-memory-edit-form');
        if(textNode&&form){textNode.classList.add('hidden');form.classList.remove('hidden');card.querySelector('.diary-edit-icon')?.classList.add('hidden');form.querySelector('textarea')?.focus();}
        break;
      }
      case 'cancel-group-ai-memory-edit': {
        const card=document.querySelector('[data-group-ai-memory-card="'+String(key).replace(/[^0-9]/g,'')+'"]');
        if(!card)break;
        card.querySelector('.diary-memory-edit-form')?.classList.add('hidden');
        card.querySelector('.diary-memory-text')?.classList.remove('hidden');
        card.querySelector('.diary-edit-icon')?.classList.remove('hidden');
        break;
      }
      case 'edit-story-memory': {
        const card=document.querySelector('[data-story-memory-card="'+String(key).replace(/[^0-9]/g,'')+'"]');
        if(!card)break;
        const textNode=card.querySelector('.diary-memory-text'),form=card.querySelector('.diary-memory-edit-form');
        if(textNode&&form){textNode.classList.add('hidden');form.classList.remove('hidden');card.querySelector('.diary-edit-icon')?.classList.add('hidden');form.querySelector('textarea')?.focus();}
        break;
      }
      case 'cancel-story-memory-edit': {
        const card=document.querySelector('[data-story-memory-card="'+String(key).replace(/[^0-9]/g,'')+'"]');
        if(!card)break;
        card.querySelector('.diary-memory-edit-form')?.classList.add('hidden');
        card.querySelector('.diary-memory-text')?.classList.remove('hidden');
        card.querySelector('.diary-edit-icon')?.classList.remove('hidden');
        break;
      }
      case 'edit-memory':openModal('edit-memory',{id:key});break;
      case 'edit-message':openModal('edit-message',{id:key});break;
      case 'copy-message': {
        const m=s?.messages.find(m=>m.id===key);
        if (!m) break;
        await copyChatMessageContent(m.text);
        break;
      }
      case 'delete-message': {
        const message = s?.messages.find(m=>m.id===key);
        if (!s || !message || !confirmChatMessageDeletion()) break;
        // 雲端聊天先將訊息標記為軟刪除，確認成功後才移除本機副本，
        // 避免重新載入時該訊息又從 chat_messages 出現。
        if (s.cloudOwned && currentUser()?.uid === s.cloudOwnerUid && window.mySupabase && isUuid(message.id)) {
          const deletedAt = new Date().toISOString();
          const { data, error } = await window.mySupabase.from('chat_messages')
            .update({deleted_at:deletedAt})
            .eq('id',message.id).eq('session_id',s.id).is('deleted_at',null)
            .select('id').maybeSingle();
          if (error) throw new Error('訊息刪除同步失敗：' + error.message);
          if (!data) throw new Error('雲端未確認這則訊息的刪除狀態；訊息仍保留，請重新整理後再試。');
        }
        s.messages=s.messages.filter(m=>m.id!==key);
        if (!persist()) {
          s.messages.push(message);
          s.messages.sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0));
          // 若本機保存失敗，嘗試撤回剛才的雲端軟刪除，避免兩端狀態不一致。
          if (s.cloudOwned && currentUser()?.uid === s.cloudOwnerUid && window.mySupabase && isUuid(message.id)) {
            const { error: rollbackError } = await window.mySupabase.from('chat_messages')
              .update({deleted_at:null})
              .eq('id',message.id).eq('session_id',s.id).eq('deleted_at',deletedAt);
            if (rollbackError) console.error('訊息刪除回復同步失敗：',rollbackError.message);
          }
          break;
        }
        closeModal();
        if(currentSession()===s){renderMessages();refreshOpenChatSearchAfterMutation('single',s.id);}
        break;
      }
      case 'photo':openModal('photo',{id:key});break;
      case 'test-chat-memory':
      case 'test-chat-photo':
      case 'clear-chat-test-data': {
        if (!CHAT_DATA_TEST_MODE || !s || !s.cloudOwned ||
            currentUser()?.uid !== s.cloudOwnerUid || !hasUserMessage(s)) {
          return toast('測試工具只適用於已同步且由目前帳號擁有的聊天。');
        }
        const previousMemories=clone(s.memories);
        const previousAlbum=clone(s.album);
        if (action === 'test-chat-memory') {
          const text='[測試資料] PersonaX 回憶同步測試：新增、重新載入與跨裝置保存。';
          if (memorySize(s.memories)+countChars(text)>10000) {
            return toast('日記容量不足，請先清除部分非重大記憶。');
          }
          s.memories.push({id:id(),text,important:false,at:Date.now(),testData:true});
        } else if (action === 'test-chat-photo') {
          const character=sessionCharacter(s);
          const url=safeImage(character?.image);
          if (!url) return toast('目前角色沒有可用的安全圖片網址，無法建立相簿測試項目。');
          s.album.push({id:id(),url,at:Date.now(),testData:true});
        } else {
          s.memories=s.memories.filter(item=>!item.testData);
          s.album=s.album.filter(item=>!item.testData);
        }
        if (!persist()) {
          s.memories=previousMemories;s.album=previousAlbum;
          return;
        }
        const synced=await saveChatSessionSafely(s);
        if (!synced) {
          s.memories=previousMemories;s.album=previousAlbum;
          persist();render();
          toast('測試資料同步失敗，已還原本機內容。');
          break;
        }
        render();
        toast(action==='clear-chat-test-data' ? '測試資料已清除並同步。' :
          '測試資料已寫入雲端；可重新整理後確認是否仍存在。');
        break;
      }
      case 'fullscreen':
        await $('modal').querySelector('img')?.requestFullscreen?.();break;
      case 'heartbeat-tasks':
        go({page:'tasks'});
        break;
      case 'heartbeat-claim-task': {
        const taskId=button.dataset.id;
        const uid=state.account?.uid;
        if(!uid||!window.mySupabase||!taskId){toast('請先登入後再領取任務獎勵。');break;}
        button.disabled=true;
        const {data,error}=await window.mySupabase.rpc('claim_heartbeat_task',{p_task_id:taskId});
        if(error){
          console.error('心動日常獎勵領取失敗：',error);
          toast(error.message?.includes('task_not_completed')?'任務尚未完成，暫時無法領取。':'獎勵領取失敗，請稍後再試。');
          button.disabled=false;
          break;
        }
        const result=Array.isArray(data)?data[0]:data;
        if(result?.status==='granted'){
          state.account.silver=Number(result.silver_balance??state.account.silver??0);
          persist();
          renderShell();
          toast('領取成功，獲得 '+Number(result.reward||0)+' 銀幣！');
          await loadWalletLedger('silver');
        }else{
          toast('這項任務獎勵已經領取過了。');
        }
        await refreshHeartbeatTaskProgress({force:true,silent:true});
        if(route?.page==='tasks')renderHeartbeatTasksPage({skipRefresh:true});
        break;
      }
      case 'daily-checkin': {
        if (!window.mySupabase || !state.account?.uid || state.account.uid === 'demo-local-account') {
          toast('請先登入已連線的測試帳號，再進行每日簽到。');
          break;
        }
        if (state.account?.accountDeletionPending) {
          toast('帳號刪除申請處理期間無法簽到。');
          break;
        }
        const {data,error}=await window.mySupabase.rpc('claim_daily_checkin');
        if (error) {
          console.error('每日簽到失敗：',error);
          toast(error.message?.includes('account deletion pending') ? '帳號刪除申請處理期間無法簽到。' : '簽到失敗，請稍後再試。');
          break;
        }
        const result=Array.isArray(data)?data[0]:data;
        if (!result) {
          toast('簽到結果讀取失敗，請稍後再試。');
          break;
        }
        state.account.silver=Number(result.silver_balance ?? state.account.silver ?? 0);
        const checkinUid=state.account.uid;
        const previousCheckin=window.dailyCheckinStatusCache?.uid===checkinUid?window.dailyCheckinStatusCache.data:{};
        const nextCheckin={...previousCheckin,today:result.today||previousCheckin.today,cycle_day:Number(result.cycle_day)||previousCheckin.cycle_day||1,claimed_today:true,reward:Number(result.reward)||previousCheckin.reward||10,enabled:true,silver_balance:state.account.silver};
        saveDailyCheckinStatusCache(checkinUid,nextCheckin);
        persist();
        render();
        void loadWalletLedger('silver').then(()=>{
          if(currentUser()?.uid===checkinUid&&route.page==='profile')render();
        }).catch(error=>console.warn('簽到後交易日誌背景同步失敗：',error));
        toast(result.granted ? '簽到成功，獲得 '+Number(result.reward)+' 銀幣！' : '今天已經簽到過了，銀幣不會重複發放。');
        break;
      }
      case 'edit-profile':profileImage=currentUser()?.avatar || '';openModal('edit-profile');break;
      case 'shop':openModal('shop',{tab:'monthly'});break;
      case 'shop-tab':openModal('shop',{tab:button.dataset.value});break;
      case 'ledger': {
        await loadWalletLedger('diamond');
        openModal('ledger',{currency:'diamond'});
        break;
      }
      case 'ledger-tab': {
        const currency = button.dataset.value;
        await loadWalletLedger(currency);
        openModal('ledger',{currency,kind:route.overlay?.kind || 'all'});
        break;
      }
      case 'ledger-filter': {
        const kind = ['all','gain','spend'].includes(button.dataset.value) ? button.dataset.value : 'all';
        openModal('ledger',{currency:route.overlay?.currency || 'diamond',kind});
        break;
      }
      case 'personas': {
        if (state.account?.uid && window.mySupabase) {
          try {
            const {data,error}=await window.mySupabase.rpc('get_my_private_profile_data');
            if(error) throw error;
            if(!data) throw new Error('找不到雲端人設資料。');
            state.account.personas=Array.isArray(data.persona_presets)?data.persona_presets:[];
            persist();
          } catch(error) { toast('讀取雲端人設失敗：'+(error.message||'請稍後再試。')); break; }
        }
        openModal('personas');break;
      }
      case 'theme-setting':openModal('theme-setting');break;
      case 'birthdate':openModal('birthdate');break;
      case 'persona-edit':openModal('personas',{editId:key});break;
      case 'persona-choose':personaPickerSelection=null;openModal('persona-picker');break;
      case 'group-persona-choose':groupPersonaPickerSelection=null;openModal('group-persona-picker');break;
      case 'persona-picker-select': {
        if (!key) { toast('找不到這組人設，請重新整理後再試。'); break; }
        personaPickerSelection=key;
        render();
        break;
      }
      case 'group-persona-picker-select': {
        if (!key) { toast('找不到這組人設，請重新整理後再試。'); break; }
        groupPersonaPickerSelection=key;
        // The picker overlay is already active. openModal() would not change the route,
        // so render directly to refresh the blue selection frame and enable Apply.
        render();
        break;
      }
      case 'persona-picker-apply': {
        const presets=Array.isArray(state.account?.personas)?state.account.personas:(Array.isArray(currentUser()?.personas)?currentUser().personas:[]);
        const selected=presets.find(item=>String(item.id)===String(personaPickerSelection));
        if(!selected){toast('找不到已選的人設，請重新選擇。');break;}
        // Match group behavior: return to the single-chat editor with the chosen text prefilled;
        // do not clear the selected draft until the editor has been opened.
        openModal('persona',{draftPersona:String(selected.text||''),selectedPersonaName:String(selected.name||'')});
        personaPickerSelection=null;
        break;
      }
      case 'group-persona-picker-apply': {
        const presets=Array.isArray(state.account?.personas)?state.account.personas:(Array.isArray(currentUser()?.personas)?currentUser().personas:[]);
        const selected=presets.find(item=>String(item.id)===String(groupPersonaPickerSelection));
        if(!selected){toast('請先選擇一組人設。');break;}
        groupPersonaPickerSelection=null;
        if(route.page==='group'&&groupPrototype.active) openModal('group-persona-settings',{draftPlayerPersona:String(selected.text||''),selectedPersonaName:selected.name});
        else {
          groupPrototype.draft.personaPresetId=selected.id;
          groupPrototype.draft.personaPresetName=selected.name;
          groupPrototype.draft.playerPersona=String(selected.text||'');
          const nextRoute={...route};delete nextRoute.overlay;go(nextRoute,true);render();
        }
        break;
      }
      case 'group-persona-select': {
        const selected=(Array.isArray(currentUser()?.personas)?currentUser().personas:[]).find(item=>String(item.id)===String(key));
        if(!selected){toast('找不到這組人設，請重新整理。');break;}
        if(route.page==='group'&&groupPrototype.active){
          const personaText=String(selected.text||'');
          // Keep the chosen preset in the group settings form first; the explicit
          // Save & Apply action performs the database write and read-back verification.
          openModal('group-persona-settings',{draftPlayerPersona:personaText,selectedPersonaName:selected.name});
          break;
        }
        groupPrototype.draft.personaPresetId=selected.id;
        groupPrototype.draft.personaPresetName=selected.name;
        groupPrototype.draft.playerPersona=String(selected.text||'');
        const nextRoute={...route};delete nextRoute.overlay;go(nextRoute,true);render();
        break;
      }
      case 'persona-select': {
        const selected=(Array.isArray(currentUser()?.personas)?currentUser().personas:[]).find(item=>item.id===key);
        if(!selected) { toast('找不到這組人設，請重新整理。'); break; }
        openModal('persona',{draftPersona:selected.text,selectedPersonaName:selected.name});
        break;
      }
      case 'persona-delete': {
        const list=Array.isArray(state.account?.personas) ? state.account.personas : [];
        const index=list.findIndex(item=>item.id===key);
        if(index<0 || !confirm('確定刪除此組人設？')) break;
        const previous=clone(list);list.splice(index,1);if(!list.some(item=>item.isDefault)&&list.length)list[0].isDefault=true;state.account.personas=list;persist();try { if(!window.mySupabase?.auth)throw new Error('請先登入。');const {data,error}=await window.mySupabase.auth.getUser();if(error||data?.user?.id!==state.account?.uid)throw new Error('登入狀態驗證失敗，請重新登入。');await savePersonaPresets(state.account);route.overlay={name:'personas'};render();toast('儲存成功');}catch(error){state.account.personas=previous;persist();openModal('personas');toast('人設刪除未能同步：'+(error.message||'請稍後再試。'));}break;
      }


      case 'ledger-retry': {
        const currency = button.dataset.value === 'silver' ? 'silver' : 'diamond';
        await loadWalletLedger(currency);
        openModal('ledger',{currency});
        break;
      }
      case 'purchases':openModal('purchases');break;
      case 'delete-account':openModal('delete-account');break;
      case 'bug':openModal('bug');break;
      case 'read-all': {
        const cloudItems=(state.notifications||[]).filter(n=>n.cloud&&n.siteContentId);
        state.notifications.forEach(n=>n.read=true);
        persist();
        if(cloudItems.length){
          try{const {data:{session}}=await window.mySupabase.auth.getSession();if(session?.access_token)await fetch(SUPABASE_URL+'/functions/v1/site-content',{method:'POST',headers:{'Content-Type':'application/json','apikey':SUPABASE_ANON_KEY,'Authorization':'Bearer '+session.access_token},body:JSON.stringify({action:'mark_all_read'})});}catch(error){console.warn('公告已讀狀態同步失敗：',error);}
        }
        render();break;
      }
      case 'read-notice': {
        const n=state.notifications.find(n=>n.id===key);
        if (n) {
          n.read=true;
          if(n.cloud&&n.siteContentId){
            try{const {data:{session}}=await window.mySupabase.auth.getSession();if(session?.access_token)await fetch(SUPABASE_URL+'/functions/v1/site-content',{method:'POST',headers:{'Content-Type':'application/json','apikey':SUPABASE_ANON_KEY,'Authorization':'Bearer '+session.access_token},body:JSON.stringify({action:'mark_read',content_id:n.siteContentId})});}catch(error){console.warn('公告已讀狀態同步失敗：',error);}
          }
        }
        persist();render();break;
      }
      case 'notice-tab':
        go({page:'notifications',noticeTab:button.dataset.value==='system'?'system':'activity',unread:route.unread},true);break;
      case 'reply': {
        const c=(state.comments[route.id] || []).find(c=>c.id===key);
        if (!c || c.deleted) break;
        replyId=key;
        $('replyHint').innerHTML=`回覆 @${e(author(c.authorId).nickname)}
          <button data-action="cancel-reply">取消</button>`;
        $('view').querySelector('form[data-form="comment"] textarea').focus();
        break;
      }
      case 'cancel-reply':replyId=null;$('replyHint').textContent='';break;
      case 'comment-like': {
        if (!requireLogin({page:'detail',id:route.id})) break;
        const c=(state.comments[route.id]||[]).find(c=>c.id===key);
        if(!c||c.deleted)break;
        if(!c.cloud||!window.mySupabase)return toast('此評論尚未同步到雲端。');
        const uid=currentUser().uid;
        const {data:existing,error:findError}=await window.mySupabase.from('character_comment_likes').select('comment_id').eq('comment_id',c.id).eq('user_id',uid).maybeSingle();
        if(findError)throw findError;
        const result=existing
          ?await window.mySupabase.from('character_comment_likes').delete().eq('comment_id',c.id).eq('user_id',uid)
          :await window.mySupabase.from('character_comment_likes').insert({comment_id:c.id,user_id:uid});
        if(result.error)throw new Error('評論愛心更新失敗：'+result.error.message);
        await loadCloudComments(route.id);break;
      }
      case 'comment-menu':openModal('comment-menu',{id:key});break;
      case 'edit-comment':openModal('edit-comment',{id:key});break;
      case 'delete-comment': {
        const c=(state.comments[route.id] || []).find(c=>c.id===key);
        if (!c || c.authorId!==currentUser()?.uid || !confirm('確定刪除此評論？')) break;
        if (c.cloud && window.mySupabase) {
          const {error}=await window.mySupabase.from('character_comments').update({is_deleted:true,updated_at:new Date().toISOString()}).eq('id',c.id).eq('author_id',currentUser().uid);
          if(error)throw new Error('評論刪除失敗：'+error.message);
          await loadCloudComments(route.id);closeModal();break;
        }
        c.deleted=true;c.text='';c.likes=[];
        persist();closeModal();break;
      }
      case 'translation':openModal('translation');break;
      case 'report':
        if (!requireLogin({page:route.page,id:route.id})) break;
        openModal('report',{id:key,kind:button.dataset.kind});break;
      case 'share': {
        const kind=button.dataset.kind;
        const character=kind==='detail'?state.characters.find(item=>item.id===key):null;
        if (kind==='detail' && character?.visibility!=='public') return toast('私密角色不能公開分享。');
        const url=routeURL({page:kind,id:key}).href;
        if(kind==='detail'&&character){void openCharacterShareChooser(character,url);break;}
        const uid=state.account?.uid;
        const client=window.mySupabase;
        if(!uid||!client||uid==='demo-local-account'){toast('請先登入後再分享。');break;}
        if(state.account?.accountDeletionPending){toast('帳號刪除申請處理期間無法分享。');break;}
        if(typeof navigator.share!=='function'){toast('目前裝置不支援系統分享選單，請使用支援分享功能的瀏覽器。');break;}
        // Web Share API does not expose which target was selected. Wait for the
        // browser to be backgrounded and then resumed after a third-party handoff.
        // The chooser itself resolving is NOT sufficient (e.g. Copy / Cancel).
        let hiddenAt=0;
        let externalReturn=false;
        let resolveExternalReturn;
        const externalReturnSignal=new Promise(resolve=>{resolveExternalReturn=resolve;});
        const onShareVisibilityChange=()=>{
          if(document.visibilityState==='hidden'){
            hiddenAt=Date.now();
          }else if(hiddenAt){
            const awayDuration=Date.now()-hiddenAt;
            hiddenAt=0;
            if(awayDuration>=1500){
              externalReturn=true;
              resolveExternalReturn(true);
            }
          }
        };
        document.addEventListener('visibilitychange',onShareVisibilityChange);
        let shareResolved=false;
        try{
          await navigator.share({title:character?.name||'POYOZZ 角色',text:'分享我在 POYOZZ 遇見的角色',url});
          shareResolved=true;
        }catch(shareError){
          if(shareError?.name!=='AbortError'){
            console.error('系統分享選單開啟失敗：',shareError);
            toast('無法開啟系統分享選單，請稍後再試。');
          }
        }
        if(!shareResolved){
          document.removeEventListener('visibilitychange',onShareVisibilityChange);
          break;
        }
        // Some mobile browsers resolve navigator.share before the selected app
        // finishes its handoff. Keep listening until the user returns or timeout.
        if(!externalReturn){
          await Promise.race([
            externalReturnSignal,
            new Promise(resolve=>setTimeout(resolve,5*60*1000))
          ]);
        }
        document.removeEventListener('visibilitychange',onShareVisibilityChange);
        if(!externalReturn){
          // Intentionally stay silent: opening/copying/cancelling the chooser
          // must not show a misleading failure toast or award task progress.
          break;
        }
        try{
          const {data,error}=await client.rpc('record_heartbeat_daily_share',{p_platform:'system_share'});
          if(error)throw error;
          const result=Array.isArray(data)?data[0]:data;
          await refreshHeartbeatTaskProgress({force:true,silent:true});
          if(route?.page==='tasks')renderHeartbeatTasksPage({skipRefresh:true});
          if(result?.status!=='already_recorded')toast('已完成分享，可領取今日銀幣獎勵！');
        }catch(error){
          console.error('系統分享任務紀錄失敗：',error);
          toast(error?.message||'分享紀錄失敗，請稍後再試。');
        }
        break;
      }
    }
  } catch(error) {
    if (error.name !== 'AbortError') toast(error.message || '操作未完成。');
  }
});


async function createCharacterShareCard(character, format, url) {
  const width=1080,height=format==='hero'?1350:1080;
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('無法製作分享圖片。');
  const gradient=ctx.createLinearGradient(0,0,0,height);gradient.addColorStop(0,'#f4e8dc');gradient.addColorStop(1,'#d8c0aa');ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height);
  let imageUrl=character.image||character.avatarUrl||'';
  let illustrationPath=character.primaryIllustrationPath||character.imagePath||'';
  if(!imageUrl&&illustrationPath){
    try{imageUrl=await getCharacterIllustrationSignedUrl(illustrationPath);}
    catch(error){console.warn('角色分享圖片簽名網址取得失敗：',error?.message||error);}
  }
  if(!imageUrl&&character.cloudPublic===true&&character.id){
    await hydratePublicCharacterIllustrations(character.id);
    const latest=state.characters.find(item=>item.id===character.id)||character;
    imageUrl=latest.image||latest.avatarUrl||'';
    illustrationPath=latest.primaryIllustrationPath||latest.imagePath||illustrationPath;
    if(!imageUrl&&illustrationPath)imageUrl=await getCharacterIllustrationSignedUrl(illustrationPath);
  }
  if(imageUrl){
    const image=new Image();image.crossOrigin='anonymous';image.src=imageUrl;
    try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('角色圖片載入失敗'));});}
    catch(firstError){
      if(!illustrationPath)throw new Error('角色圖片載入失敗，請稍後重試。');
      image.src=await getCharacterIllustrationSignedUrl(illustrationPath,{forceRefresh:true});
      await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('角色圖片更新失敗，請稍後重試。'));});
    }
    if(format==='hero'){
      const scale=Math.max(width/image.width,height/image.height),sw=width/scale,sh=height/scale,sx=(image.width-sw)/2,sy=(image.height-sh)/2;
      ctx.drawImage(image,sx,sy,sw,sh,0,0,width,height);
      const shade=ctx.createLinearGradient(0,height*.38,0,height);shade.addColorStop(0,'rgba(25,18,16,0)');shade.addColorStop(1,'rgba(25,18,16,.86)');ctx.fillStyle=shade;ctx.fillRect(0,0,width,height);
      ctx.textAlign='left';ctx.fillStyle='#fff';ctx.shadowColor='rgba(0,0,0,.28)';ctx.shadowBlur=12;
      ctx.font='700 76px system-ui,sans-serif';ctx.fillText(String(character.name||'角色').slice(0,24),72,height-310,930);
      ctx.font='400 34px system-ui,sans-serif';const intro=String(character.intro||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,76);wrapCanvasText(ctx,intro,72,height-220,900,52,3);
      ctx.shadowBlur=0;
    }else{
      ctx.fillStyle='rgba(255,255,255,.78)';ctx.fillRect(0,0,width,height);
      const size=format==='avatar'?720:620,x=(width-size)/2,y=70;
      ctx.save();ctx.beginPath();ctx.roundRect(x,y,size,size,36);ctx.clip();
      const scale=Math.max(size/image.width,size/image.height),sw=size/scale,sh=size/scale;ctx.drawImage(image,(image.width-sw)/2,(image.height-sh)/2,sw,sh,x,y,size,size);ctx.restore();
      ctx.fillStyle='#5f493b';ctx.textAlign='center';ctx.font='700 64px system-ui,sans-serif';ctx.fillText(String(character.name||'角色').slice(0,24),width/2,880);
      if(format==='portrait'){
        ctx.font='400 30px system-ui,sans-serif';wrapCanvasText(ctx,String(character.intro||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,90),120,940,840,44,2);
      }else{ctx.font='400 30px system-ui,sans-serif';ctx.fillText('在 POYOZZ 遇見',width/2,960);}
    }
  }else{
    ctx.fillStyle='#6f5135';ctx.textAlign='center';ctx.font='700 72px system-ui,sans-serif';ctx.fillText(String(character.name||'POYOZZ 角色'),width/2,420);
    ctx.font='36px system-ui,sans-serif';wrapCanvasText(ctx,String(character.intro||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,100),100,510,880,52,4);
  }
  const logo=new Image();logo.src='./LOGO_WEBICON.webp';
  try{await logo.decode();ctx.drawImage(logo,width-126,height-126,62,62);}catch(_){}
  ctx.font='600 30px system-ui,sans-serif';ctx.textAlign='right';ctx.fillStyle=format==='hero'?'#fff':'#76583e';ctx.fillText('POYOZZ',width-145,height-82);
  ctx.font='24px system-ui,sans-serif';ctx.textAlign='center';ctx.fillStyle=format==='hero'?'rgba(255,255,255,.9)':'#8a7767';ctx.fillText('遇見你的心動角色',width/2,height-34);
  return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('分享圖片產生失敗。')),'image/png'));
}
function wrapCanvasText(ctx,text,x,y,maxWidth,lineHeight,maxLines){
  const words=Array.from(String(text||''));let line='',lines=0;
  for(const char of words){const next=line+char;if(ctx.measureText(next).width>maxWidth&&line){ctx.fillText(line,x,y+lines*lineHeight);line=char;lines++;if(lines>=maxLines)return;}else line=next;}
  if(line&&lines<maxLines)ctx.fillText(line,x,y+lines*lineHeight);
}
function beginCharacterShareTaskTracking(){
  const uid=state.account?.uid,client=window.mySupabase;
  if(!uid||!client||uid==='demo-local-account'||state.account?.accountDeletionPending)return ()=>{};
  let hiddenAt=0,externalReturn=false,resolveExternalReturn,settled=false,timeoutId=0;
  const externalReturnSignal=new Promise(resolve=>{resolveExternalReturn=resolve;});
  const cleanup=()=>{
    document.removeEventListener('visibilitychange',onVisibilityChange);
    if(timeoutId)clearTimeout(timeoutId);
  };
  const recordShare=async()=>{
    try{
      const {data,error}=await client.rpc('record_heartbeat_daily_share',{p_platform:'system_share'});
      if(error)throw error;
      const result=Array.isArray(data)?data[0]:data;
      await refreshHeartbeatTaskProgress({force:true,silent:true});
      if(route?.page==='tasks')renderHeartbeatTasksPage({skipRefresh:true});
      if(result?.status!=='already_recorded')toast('已完成分享，可領取今日銀幣獎勵！');
    }catch(error){console.error('系統分享任務紀錄失敗：',error);toast(error?.message||'分享紀錄失敗，請稍後再試。');}
  };
  const onVisibilityChange=()=>{
    if(document.visibilityState==='hidden')hiddenAt=Date.now();
    else if(hiddenAt){
      const awayDuration=Date.now()-hiddenAt;hiddenAt=0;
      if(awayDuration>=1500){externalReturn=true;resolveExternalReturn(true);}
    }
  };
  document.addEventListener('visibilitychange',onVisibilityChange);
  return shareResolved=>{
    if(!shareResolved){settled=true;cleanup();return;}
    const finish=()=>{
      if(settled)return;
      settled=true;cleanup();
      if(externalReturn)void recordShare();
    };
    if(externalReturn){finish();return;}
    timeoutId=setTimeout(finish,5*60*1000);
    externalReturnSignal.then(finish);
  };
}

async function openCharacterShareChooser(character,url){
  // 點擊分享入口後，直接生成並顯示實際大圖預覽；不再先要求玩家選「大圖」。
  try{
    const blob=await createCharacterShareCard(character,'hero',url);
    const previewUrl=URL.createObjectURL(blob);
    const shareUrl='https://my-ai-roleplay.vercel.app/?utm_source=chatgpt.com#detail/'+encodeURIComponent(character.id);
    const shareText=['我在 POYOZZ 遇見了「'+(character.name||'一個角色')+'」！','','POYOZZ｜遇見你的心動角色 '+shareUrl].join('\n');
    showDialog('分享角色',`
      <div style="max-width:420px;margin:0 auto;text-align:center">
        <img src="${previewUrl}" alt="角色大圖分享預覽" style="display:block;width:100%;max-height:65vh;object-fit:contain;border-radius:14px">
        <p class="small muted">點擊分享即可使用這張大圖；也可以下載圖片或分享文字。</p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
          <button type="button" class="button secondary" data-character-share-download>下載圖片</button>
          <button type="button" class="button secondary" data-character-share-text>文字分享</button>
          <button type="button" class="button primary" data-character-share-send>分享圖片</button>
        </div>
      </div>`);
    const modal=$('modal');
    modal?.querySelector('[data-character-share-download]')?.addEventListener('click',()=>{
      const a=document.createElement('a');a.href=previewUrl;a.download='POYOZZ-'+String(character.name||'character').replace(/[^\\w\\u4e00-\\u9fff-]/g,'_')+'.png';document.body.appendChild(a);a.click();a.remove();toast('大圖分享圖片已下載。');
    });
    modal?.querySelector('[data-character-share-text]')?.addEventListener('click',async()=>{
      try{
        if(navigator.share){const finishTracking=beginCharacterShareTaskTracking();let shared=false;try{await navigator.share({title:character.name||'POYOZZ 角色',text:shareText});shared=true;}finally{finishTracking(shared);}}
        else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(shareText);toast('角色分享文字已複製。');}
        else throw new Error('此瀏覽器不支援分享或複製。');
      }catch(error){if(error?.name!=='AbortError')toast('文字分享未完成：'+(error.message||'請稍後再試。'));}
    });
    modal?.querySelector('[data-character-share-send]')?.addEventListener('click',async()=>{
      const file=new File([blob],'POYOZZ-character.png',{type:'image/png'});
      try{
        if(navigator.share&&typeof navigator.canShare==='function'&&navigator.canShare({files:[file]})){
          const finishTracking=beginCharacterShareTaskTracking();let shared=false;try{await navigator.share({title:character.name||'POYOZZ 角色',text:'我在 POYOZZ 遇見了這個角色！',url,files:[file]});shared=true;}finally{await finishTracking(shared);}
        }else{
          const a=document.createElement('a');a.href=previewUrl;a.download='POYOZZ-'+String(character.name||'character').replace(/[^\\w\\u4e00-\\u9fff-]/g,'_')+'.png';document.body.appendChild(a);a.click();a.remove();toast('此瀏覽器不支援直接分享圖片，已下載分享圖。');
        }
        modal?.close?.();
      }catch(error){if(error?.name!=='AbortError')toast('分享未完成：'+(error.message||'請稍後再試。'));}
    });
  }catch(error){toast('分享預覽產生失敗：'+(error.message||'請稍後再試。'));}
}

/* Form submissions */
const DEFAULT_NSFW_TERMS=['18禁','成人','成人內容','成人向','成人情節','性愛','性行為','性暗示','性幻想','性器','性器官','性描寫','露骨','露骨性','情色','色情','色情內容','性交','做愛','約炮','口交','肛交','自慰','手淫','高潮','裸露','裸身','裸體','全裸','露點','乳房','乳頭','陰莖','陰道','性奴','性侵','強姦','亂倫','猥褻','淫亂','NSFW'];
let cachedNsfwTerms=null;
async function loadNsfwTerms(){
  if(cachedNsfwTerms)return cachedNsfwTerms;
  const client=window.mySupabase;
  if(!client)return DEFAULT_NSFW_TERMS;
  let databaseTerms=[];
  if(client){
    try{
      const {data,error}=await client.from('content_restriction_terms').select('term').eq('is_active',true);
      if(error)throw error;
      databaseTerms=(data||[]).map(row=>String(row.term||'').trim()).filter(Boolean);
    }catch(error){
      console.warn('限制詞清單載入失敗，仍使用內建限制詞。',error.message);
    }
  }
  // 管理員自訂詞只會補充，不會覆蓋內建詞；避免資料表有少數詞時漏掉常見敏感詞。
  cachedNsfwTerms=[...new Set([...DEFAULT_NSFW_TERMS,...databaseTerms].map(term=>String(term).normalize('NFKC').trim()).filter(Boolean))];
  return cachedNsfwTerms;
}
function findNsfwTerms(character,terms){
  const normalize=value=>String(value||'').normalize('NFKC').toLocaleLowerCase('zh-Hant');
  // 移除中英文字間常見空白與標點的影響，避免「成 人」「性-描寫」等寫法繞過基本字串偵測。
  const text=normalize([character.name,character.intro,character.opening,character.privateInfo,character.style].filter(Boolean).join('\n'))
    .replace(/[\s\p{P}\p{S}]+/gu,'');
  return [...new Set(terms.map(normalize).filter(Boolean))].filter(term=>text.includes(term.replace(/[\s\p{P}\p{S}]+/gu,'')));
}
function focusNsfwCheckbox(){
  const input=$('view')?.querySelector('input[name="isNSFW"]');
  if(!input)return;
  input.scrollIntoView({behavior:'smooth',block:'center'});input.focus({preventScroll:true});
  input.closest('label')?.classList.add('nsfw-attention');
  setTimeout(()=>input.closest('label')?.classList.remove('nsfw-attention'),2200);
}

async function isNsfwTermsAdmin(){
  const client=window.mySupabase;
  if(!client)return false;
  const {data,error}=await client.auth.getSession();
  return !error&&data?.session?.user?.app_metadata?.role==='admin';
}
async function refreshNsfwTermManager(){
  const client=window.mySupabase;
  const {data:sessionData}=await client.auth.getSession();
  const user=sessionData?.session?.user;
  if(!user||user.app_metadata?.role!=='admin'){toast('此功能僅限管理員使用。');$('modal')?.close();return;}
  const {data,error}=await client.from('content_restriction_terms').select('id,term,is_active').order('term');
  if(error){toast('限制詞清單讀取失敗：'+error.message);return;}
  const rows=(data||[]).map(row=>'<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--border);gap:12px"><span class="'+(row.is_active?'':'muted')+'">'+e(row.term)+(row.is_active?'':'（已停用）')+'</span><button type="button" data-action="nsfw-term-toggle" data-id="'+e(row.id)+'" data-active="'+(row.is_active?'true':'false')+'">'+(row.is_active?'停用':'啟用')+'</button></div>').join('');
  showDialog('NSFW 限制詞管理','<p class="small muted">新增或停用詞彙後，建立角色與 AI 私密草稿審閱時會使用最新清單。限制詞只觸發提醒，不會自動判定角色必然屬於 NSFW。</p><form id="nsfwTermAddForm" class="row" style="gap:8px"><input name="term" maxlength="80" placeholder="輸入要新增的限制詞" required><button type="submit" class="primary">新增</button></form><div style="max-height:42vh;overflow:auto;margin-top:12px">'+(rows||'<p class="muted">目前沒有詞彙。</p>')+'</div>');
}
document.addEventListener('click',async event=>{
  const manager=event.target.closest('[data-action="nsfw-term-manager"]');
  if(manager){if(!(await isNsfwTermsAdmin())){toast('此功能僅限管理員使用。');return;}await refreshNsfwTermManager();return;}
  const toggle=event.target.closest('[data-action="nsfw-term-toggle"]');
  if(toggle){
    if(!(await isNsfwTermsAdmin())){toast('此功能僅限管理員使用。');return;}
    const active=toggle.dataset.active!=='true';
    const {error}=await window.mySupabase.from('content_restriction_terms').update({is_active:active,updated_at:new Date().toISOString()}).eq('id',toggle.dataset.id);
    if(error){toast('更新限制詞失敗：'+error.message);return;}
    await refreshNsfwTermManager();return;
  }
});
document.addEventListener('submit',async event=>{
  const form=event.target.closest('#nsfwTermAddForm');
  if(!form)return;
  event.preventDefault();
  if(!(await isNsfwTermsAdmin())){toast('此功能僅限管理員使用。');return;}
  const term=String(new FormData(form).get('term')||'').trim();
  if(!term||term.length>80){toast('限制詞需為 1–80 字。');return;}
  const {data:sessionData}=await window.mySupabase.auth.getSession();
  const {error}=await window.mySupabase.from('content_restriction_terms').insert({term,is_active:true,created_by:sessionData?.session?.user?.id||null});
  if(error){toast(error.code==='23505'?'這個限制詞已存在。':'新增限制詞失敗：'+error.message);return;}
  await refreshNsfwTermManager();
});

document.addEventListener('submit',async event => {
  const form=event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  if (form.dataset.form === 'character' && isCompressingCharacterImage) {
    toast('角色圖片仍在壓縮，請稍候完成後再儲存。');
    return;
  }
  if (form.dataset.submitting === 'true') return;
  form.dataset.submitting = 'true';
  const submitButton = event.submitter || form.querySelector('button[type="submit"], button:not([type])');
  const originalButtonText = submitButton?.textContent || '';
  if (submitButton) { submitButton.disabled = true; submitButton.innerHTML = '<span aria-hidden="true">■</span>'; submitButton.setAttribute('aria-label','儲存中'); submitButton.title='儲存中'; }
  const f=new FormData(form);
  if (event.submitter?.name) f.set(event.submitter.name, event.submitter.value);
  const type=form.dataset.form;
  const o=route.overlay || {};
  const s=currentSession();
  // Dialogs opened through showDialog do not populate route.overlay; keep the
  // target message ID on the form itself so group edits can resolve it.
  const messageId=String(form.dataset.id || f.get('messageId') || o.id || '');
  let text=String(f.get('text') || '').trim();

  try {
    switch(type) {
      case 'character': {
        const user = currentUser();
        if(route.id){
          const hydration=editorIllustrationHydration;
          if(hydration.characterId!==route.id || hydration.status==='idle'){
            toast('角色立繪尚未載入完成，請重新開啟編輯頁面後再儲存。');
            return;
          }
          if(hydration.status==='loading' && hydration.promise) await hydration.promise;
          if(editorIllustrationHydration.characterId!==route.id || editorIllustrationHydration.status!=='loaded'){
            toast('角色立繪載入失敗，為避免誤刪既有圖片，本次未儲存。請重新載入編輯頁面再試一次。');
            return;
          }
        }
        if (!user?.uid || !window.mySupabase) {
          return toast('請先使用 Google 帳號登入，角色才會保存到雲端。');
        }
        const name=String(f.get('name')).trim();
        if (!validName(name)) return toast('角色名字不符合規則。'+NAME_HELP);
        if (!draftImage && !draftCharacter?.aiGeneratedDraft) return toast('請上傳角色頭像。');
        if(draftCharacter?.aiGeneratedDraft&&Array.isArray(draftCharacter.aiGeneratedImages)&&draftCharacter.aiGeneratedImages.length>1){
          showDialog('主要角色圖片尚未整理完成','<p>主要角色圖片目前只開放1張</p><p>請先選擇一張作為主要角色圖片，再移除其他圖片後重新儲存。</p><div class="row" style="justify-content:flex-end"><button type="button" data-action="dialog-close">返回修改</button></div>');
          return;
        }
        const intro=String(f.get('intro')).trim();
        const opening=String(f.get('opening')).trim();
        if (!intro || !opening) return toast('公開介紹與開場白不能留空。');
        const nsfwCandidate={name,intro,opening,privateInfo:String(f.get('privateInfo')||''),style:String(f.get('style')||'')};
        const matchedTerms=findNsfwTerms(nsfwCandidate,await loadNsfwTerms());
        if(matchedTerms.length&&f.get('isNSFW')!=='on'){
          showDialog('請確認角色的 NSFW 分級','<p>系統在角色內容中偵測到可能屬於成人／敏感內容</p><p>若內容確實涉及成人或露骨描寫，請勾選「此角色含成人／敏感內容（NSFW，僅限 18 歲以上使用者）」。若為一般語境或誤判，請修改內容後再儲存。</p><div class="row" style="justify-content:flex-end;margin-top:14px"><button type="button" data-action="nsfw-focus">返回勾選 NSFW</button><button type="button" data-action="dialog-close">我先修改內容</button></div>');
          return;
        }
        const old=state.characters.find(c=>c.id===route.id);
        if (old && !owned(old)) return;
        try { draftTags=validateCharacterTags(draftTags); }
        catch (error) { return toast(error.message); }
        const c={
          id:old?.id || (draftCharacter?.aiGeneratedDraft ? draftCharacter.id : id()),name,
          gender:String(f.get('gender')),age:String(f.get('age')).trim(),
          race:String(f.get('race')).trim(),
          worldviewTags:window.PoyozzCityMap.readWorldviewTags(f),
          intro,opening,
          privateInfo:String(f.get('privateInfo')).trim(),
          encounterScheduleDescription:String(f.get('encounterScheduleDescription') || '').trim(),
          style:String(f.get('style')).trim(),
          personalityProfile:normalizePersonalityProfile({
            primaryIllustrationName:f.get('primaryIllustrationName'),
            coreTraits:f.get('personalityDescription'), values:'', speechStyle:'', behaviorRules:'',
            likes:f.get('personalityLikes'), dislikes:f.get('personalityDislikes'),
            boundaries:'', relationshipPacing:''
          }),
          phoneSettings:{noticePrompts:window.PoyozzCityMap.readPhoneNoticeRows(form)},
          visibility:String(f.get('visibility')),image:draftImage,
          avatarVideoPath:draftVideoPath || '',
          isNSFW:f.get('isNSFW') === 'on',
          rightsConfirmed:f.get('rightsConfirmed') === 'on',
          nsfwWorkplaceWarning:false,
          tags:[...draftTags],authorId:user.uid,owner:true,
          chats:old?.chats || '0',users:old?.users ?? null,
          createdAt:old?.createdAt || Date.now()
        };
        c.primaryIllustrationName=String(f.get('primaryIllustrationName')||'').trim().slice(0,40);
        // 表單輸入的附加立繪名稱必須同步回待上傳／既有素材物件，否則雲端同步會拿到舊名稱。
        draftIllustrations=draftIllustrations.slice(0,5).map((item,index)=>({
          ...((typeof item==='object'&&item)?item:{src:item}),
          name:String(form.querySelector('[data-illustration-name="'+index+'"]')?.value||'').trim().slice(0,40)
        }));

        if(draftVideoFile)c.avatarVideoPath=await uploadCharacterAvatarVideo(draftVideoFile,user.uid,c.id);
        // 自然語言日程只做長度與登入者檢查，不要求作者提供任何機器格式。
        if(route.id){
          const scheduleField=form.querySelector('textarea[name="encounterScheduleDescription"]');
          if(scheduleField && scheduleField.dataset.scheduleHydrated !== 'true') await loadEncounterScheduleDescriptionIntoEditor(route.id);
          if(scheduleField) f.set('encounterScheduleDescription',scheduleField.value);
        }
        const scheduleDescription = String(f.get('encounterScheduleDescription') || '').trim();
        if (scheduleDescription.length > 20000) return toast('角色日程描述最多 20,000 字。');
        // 先寫入雲端；只有角色資料成功後才更新本機畫面狀態。
        c.primaryIllustrationPath=draftPrimaryIllustrationPath || '';
        const saveResult = await saveSupabaseCharacter(c, user.uid);
        await syncCharacterIllustrations(c,user.uid);
        // 日程原文存入獨立作者專用資料表，不會混入公開角色資料或公開日程解析器。
        await saveEncounterScheduleDescription(c.id, user.uid, scheduleDescription);
        c.encounterScheduleDescription = scheduleDescription;
        // 以資料庫確認的公開狀態為準，避免非同步雲端角色載入替換 state.characters
        // 後，indexOf(old) 回傳 -1，導致本機仍保留「私密」狀態而隱藏評論區。
        c.visibility = saveResult.visibility;
        c.rightsConfirmed = saveResult.rightsConfirmed;
        c.firstPublishedAt = saveResult.firstPublishedAt;
        c.latestEligible = saveResult.latestEligible;
        clearEditorDraft();
        const existingIndex = state.characters.findIndex(item => item.id === c.id);
        if (existingIndex >= 0) {
          state.characters[existingIndex] = {...state.characters[existingIndex], ...c};
        } else {
          state.characters.unshift(c);
        }
        persist();
        go({page:'create'});
        if (saveResult.storyError && saveResult.profileQueueError) toast(saveResult.storyError + '；' + saveResult.profileQueueError);
        else if (saveResult.storyError) toast(saveResult.storyError);
        else if (saveResult.profileQueueError) toast(saveResult.profileQueueError);
        else toast('角色與開場故事已儲存到雲端。');
        break;
      }
      case 'ai': {
        const name=String(f.get('name')).trim();
        const outline=String(f.get('outline')).trim();
        const generateImages=$('aiImages')?.checked===true;
        const imageCount=generateImages?Math.max(1,Math.min(4,Number($('aiImageCount')?.value)||1)):0;
        const cost=30+imageCount*4;
        if (!currentUser()?.uid || !window.mySupabase) return toast('請先登入 POYOZZ 帳號。');
        if (!validName(name)) return toast('角色名稱不符合規則。'+NAME_HELP);
        if (!outline) return toast('請輸入故事大綱。');
        if (Number(currentUser()?.diamonds||0)<cost) return toast('鑽石不足，請先補充鑽石。');
        try { draftTags=validateCharacterTags(draftTags); }
        catch (error) { return toast(error.message); }
        const submit=$('aiSubmit');if(submit){submit.disabled=true;submit.textContent='角色正在生成…';}
        const generationOverlay=document.createElement('div');generationOverlay.id='aiCharacterGenerationOverlay';generationOverlay.setAttribute('role','status');generationOverlay.setAttribute('aria-live','polite');
        generationOverlay.innerHTML='<div class="ai-generation-card"><div class="ai-generation-orbit"><span></span><span></span><span></span></div><strong>角色正在生成中</strong><p>請稍後回來查看</p><small>正在整理角色設定與圖片素材…</small></div>';
        generationOverlay.style.cssText='position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(10,12,20,.72);backdrop-filter:blur(8px);';
        document.body.appendChild(generationOverlay);
        const generationStyle=document.createElement('style');generationStyle.id='aiCharacterGenerationStyle';generationStyle.textContent='@keyframes poyozz-ai-orbit{to{transform:rotate(360deg)}}@keyframes poyozz-ai-pulse{50%{opacity:.35;transform:scale(.82)}}.ai-generation-card{width:min(360px,100%);padding:32px 24px;text-align:center;border:1px solid rgba(255,255,255,.2);border-radius:24px;background:linear-gradient(145deg,rgba(255,255,255,.14),rgba(255,255,255,.06));color:#fff;box-shadow:0 20px 70px rgba(0,0,0,.35)}.ai-generation-card strong{display:block;font-size:20px;margin:12px 0}.ai-generation-card p{margin:0 0 10px;font-size:16px}.ai-generation-card small{opacity:.72}.ai-generation-orbit{width:58px;height:58px;margin:0 auto 14px;border:2px solid rgba(255,255,255,.22);border-top-color:#e9c9f5;border-radius:50%;animation:poyozz-ai-orbit 1.4s linear infinite;position:relative}.ai-generation-orbit span{position:absolute;width:8px;height:8px;border-radius:50%;background:#f2d4ff;animation:poyozz-ai-pulse 1s ease-in-out infinite}.ai-generation-orbit span:nth-child(1){top:5px;left:8px}.ai-generation-orbit span:nth-child(2){right:3px;top:25px;animation-delay:.2s}.ai-generation-orbit span:nth-child(3){bottom:5px;left:24px;animation-delay:.4s}';
        document.head.appendChild(generationStyle);
        try{
          const {data,error}=await window.mySupabase.functions.invoke('ai-character-create',{body:{name,outline,tags:[...draftTags],generate_images:generateImages,image_count:imageCount}});
          if(error)throw new Error(data?.error||error.message||'AI 角色創作失敗。');
          if(!data?.character||typeof data.character!=='object')throw new Error('AI 回傳的角色資料不完整。');
          const generated=data.character;
          draftCharacter={
            id:data.character_id||id(),name:generated.name||name,gender:generated.gender||'ambiguous',age:generated.age||'',race:generated.race||'',
            worldviewTags:Array.isArray(generated.worldview_tags)?generated.worldview_tags:[],
            intro:generated.intro||'',opening:generated.opening||'',privateInfo:generated.private_info||outline,
            style:generated.style||'',tags:[...draftTags],personalityProfile:generated.personality_profile||{},
            encounterScheduleDescription:generated.encounter_schedule_description||'',
            phoneSettings:generated.phone_settings||{noticePrompts:[]},isNSFW:false,aiGeneratedDraft:true,
            image:'',authorId:currentUser().uid,owner:true,visibility:'private',rightsConfirmed:false,
            chats:'0',users:null,createdAt:Date.now()
          };
          draftImage='';draftVideoFile=null;draftVideoPath='';draftPrimaryIllustrationPath='';
          const generatedImages=Array.isArray(data.images)?data.images.slice(0,4).filter(item=>item&&typeof item.url==='string'&&typeof item.path==='string'):[];
          draftImage=generatedImages[0]?.url||'';draftPrimaryIllustrationPath=generatedImages[0]?.path||'';
          draftIllustrations=[];
          draftCharacter.aiGeneratedImages=generatedImages.map((item,index)=>({...item,index,isPrimary:index===0}));
          state.characters=state.characters.filter(character=>character.id!==draftCharacter.id);
          state.characters.unshift({...draftCharacter,image:draftImage,primaryIllustrationPath:draftPrimaryIllustrationPath,aiGeneratedImages:draftCharacter.aiGeneratedImages,visibility:'private',aiGeneratedDraft:true});
          persist();go({page:'create'});
          toast(data.image_generation_failed?'角色文字已生成；圖片生成失敗，圖片費用已退還。已保存為私密草稿，可稍後編輯補圖。':'AI 角色已生成，已放入創建角色列表並預設私密；點擊「修改」可檢查草稿與整理圖片。');
          void refreshWalletBalance();
        }catch(error){toast(error.message||'AI 角色創作失敗，請稍後再試。');}
        finally{generationOverlay.remove();generationStyle.remove();if(submit){submit.disabled=false;submit.textContent='確認生成';}updateAICost();}
        break;
      }
      case 'tags': {
        const chosen=f.getAll('tag').map(value => String(value).trim());
        if (o.mode==='explore') {
          exploreTags=chosen;
          state.preferences=[...new Set([...state.preferences,...chosen])];
          persist();
        } else {
          try { draftTags=validateCharacterTags(chosen); }
          catch (error) { return toast(error.message); }
          const live=$('view').querySelector('form[data-form="character"]');
          if (live) {
            const values=new FormData(live);
            draftCharacter={
              ...(draftCharacter || {}),
              ...Object.fromEntries(values),
              image:draftImage,tags:[...draftTags]
            };
            // Persist the selected tags before renderEditor merges the saved draft back in.
            saveEditorDraft();
          }
        }
        // Close picker deterministically so the old draft cannot overwrite selected tags.
        { const returnRoute={...route}; delete returnRoute.overlay; if(o.mode==='explore')delete returnRoute.tag; go(returnRoute,true); render(); }
        if(o.mode==='explore')refreshExploreListing();
        break;
      }
      case 'delete-character': {
        if (String(f.get('confirm'))!=='Delete') return toast('請輸入「Delete」。');
        const c=state.characters.find(c=>c.id===o.id);
        const user=currentUser();
        if (!owned(c) || !user?.uid || !window.mySupabase) return toast('請登入後再刪除角色。');
        const { data: authResult, error: authError } = await window.mySupabase.auth.getUser();
        if (authError || authResult?.user?.id !== user.uid) throw new Error('登入狀態驗證失敗，請重新登入。');
        const { data: deletedAt, error: deleteError } = await window.mySupabase
          .rpc('soft_delete_character',{p_character_id:c.id});
        if (deleteError) throw new Error('角色刪除失敗：'+deleteError.message);
        if (!deletedAt) throw new Error('資料庫未確認角色刪除成功，請重新整理後再試。');
        invalidatePublicCharacterRowsCache();
        c.visibility='private';c.deletedAt=deletedAt;c.deletionReason='author_deleted';
        for (const session of Object.values(state.sessions)) {
          if (session.characterId===c.id) {
const {
              privateInfo: _legacyPrivateInfo,
              personalityProfile: _legacyPersonalityProfile,
              private_info: _legacyPrivateInfoSnakeCase,
              personality_profile: _legacyPersonalityProfileSnakeCase,
              ...safeCloudSnapshot
            } = session.cloudCharacterSnapshot || {};
            session.cloudCharacterSnapshot={
              ...safeCloudSnapshot,
              id:c.id,name:c.name,gender:c.gender,age:c.age,image:c.image,intro:c.intro,
              opening:c.opening,
              race:c.race,style:c.style,tags:Array.isArray(c.tags)?c.tags:[],
              authorId:c.authorId,visibility:'private',
              firstPublishedAt:c.firstPublishedAt || session.cloudCharacterSnapshot?.firstPublishedAt || null,
              deletedAt
            };
          }
        }
        state.characters=state.characters.filter(item=>item.id!==c.id);
        state.favorites=state.favorites.filter(v=>v!==c.id);
        delete state.comments[c.id];
        persist();go({page:'create'},true);
        toast('角色已刪除');
        break;
      }
      case 'profile': {
        const name=String(f.get('nickname')).trim();
        if (!validName(name)) return toast('暱稱不符合規則。'+NAME_HELP);
        const previous={...state.account};
        state.account.nickname=name;
        const bio=String(f.get('bio') || '').trim();
        if(Array.from(bio).length>500) return toast('帳號簡介最多 500 字。');
        state.account.bio=bio;
        state.account.avatar=profileImage || state.account.avatar || '';
        persist();
        try {
          if (window.mySupabase?.auth) {
            const { data, error } = await window.mySupabase.auth.getUser();
            if (error || data?.user?.id !== state.account.uid) throw new Error('登入狀態驗證失敗，請重新登入。');
            await saveSupabaseProfile(state.account);
          }
          // 不依賴 history.back() 的非同步 popstate；直接移除編輯視窗並立即重繪主畫面，
          // 確保剛上傳的 PersonaX 頭像即時更新到右上角與個人帳號頁。
          const returnRoute = {...route};
          delete returnRoute.overlay;
          go(returnRoute, true);
          render();
          toast('個人資料與頭像已儲存並立即更新。');
        } catch (error) {
          state.account={...previous};persist();render();
          toast('個人資料未能同步：'+(error.message || '請稍後再試。'));
        }
        break;
      }
      case 'theme-setting': {
        state.theme=f.get('theme') === 'day' ? 'day' : 'night';persist();back();render();toast('版面顏色已更新。');break;
      }
      case 'birthdate': {
        const value=String(f.get('birthdate') || '');
        if(value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > new Date().toISOString().slice(0,10))) return toast('請選擇有效的出生日期。');
        const previousBirthdate=state.account.birthdate || '';
        if(previousBirthdate && value !== previousBirthdate) return toast('生日儲存後無法自行修改，請聯絡客服協助處理。');
        state.account.birthdate=value;
        persist();
        try {
          if (!window.mySupabase?.auth) throw new Error('請先登入 Google 帳號。');
          const {data,error}=await window.mySupabase.auth.getUser();
          if(error || data?.user?.id!==state.account?.uid) throw new Error('登入狀態驗證失敗，請重新登入。');
          await saveSupabaseProfile(state.account);
          back();render();toast('生日儲存成功。');
        } catch(error) {
          state.account.birthdate=previousBirthdate;persist();openModal('birthdate');
          toast('生日未能同步到雲端：'+(error.message || '請稍後再試。'));
        }
        break;
      }
      case 'personas': {
        const name=String(f.get('personaName') || '').trim(), value=String(f.get('personaText') || '').trim();
        if(!name || !value) return toast('請填寫人設名稱與內容。');
        if(Array.from(name).length>25) return toast('人設名稱最多 25 字。');
        if(Array.from(value).length>1000) return toast('人設內容最多 1000 字。');
        const previous=clone(Array.isArray(state.account.personas) ? state.account.personas : []);
        const list=clone(previous);
        const personaId=String(f.get('personaId') || '');
        if(personaId) {
          const existing=list.find(item=>item.id===personaId);
          if(!existing) return toast('找不到這組人設，請重新整理。');
          existing.name=name;existing.text=value;existing.updatedAt=Date.now();
          if(f.get('saveDefault') === '1') { list.forEach(item=>item.isDefault=false); existing.isDefault=true; existing.defaultAt=Date.now(); }
        } else {
          if(list.length>=30) return toast('最多只能儲存 30 組人設。');
          list.push({id:id(),name,text:value,createdAt:Date.now(),isDefault:false});
        }
        state.account.personas=list;
        if(!persist()) { state.account.personas=previous; return; }
        try {
          if (!window.mySupabase?.auth) throw new Error('請先使用 Google 帳號登入，才能將人設保存到雲端。');
          const {data,error}=await window.mySupabase.auth.getUser();
          if(error || data?.user?.id!==state.account?.uid) throw new Error('登入狀態驗證失敗，請重新登入。');
          await savePersonaPresets(state.account);
          route.overlay={name:'personas'};render();toast('儲存成功');
        } catch(error) {
          state.account.personas=previous;
          persist();openModal('personas');toast('人設未能同步到資料庫：'+(error.message||'請稍後再試。'));
        }
        break;
      }
      case 'delete-account': {
        if (String(f.get('confirm')).trim() !== 'DELETE') return toast('請輸入「DELETE」。');
        if (!state.account?.uid || !window.mySupabase) return toast('請先使用 Google 帳號登入。');
        if (!confirm('確定提出帳號刪除申請？申請後會暫停使用功能，您隨時可以在期限內恢復。')) return;
        const { data: authData, error: authError } = await window.mySupabase.auth.getUser();
        if (authError || authData?.user?.id !== state.account.uid) {
          return toast('登入狀態驗證失敗，請重新登入後再試。');
        }
        const { data, error } = await window.mySupabase.rpc('request_account_deletion');
        if (error) throw new Error('申請刪除失敗：' + error.message);
        const requestRow = Array.isArray(data) ? data[0] : data;
        state.account.accountDeletionPending = true;
        state.account.deletionRequestedAt = requestRow?.requested_at || new Date().toISOString();
        state.account.deletionScheduledFor = requestRow?.scheduled_for || null;
        persist();
        openModal('account-deletion-pending', {
          requestedAt: state.account.deletionRequestedAt,
          scheduledFor: state.account.deletionScheduledFor
        });
        toast('已提出刪除申請；目前不會刪除錢包或修改餘額。');
        break;
      }
      case 'cancel-account-deletion': {
        if (!state.account?.uid || !window.mySupabase) return toast('請先使用原 Google 帳號登入。');
        const { data: authData, error: authError } = await window.mySupabase.auth.getUser();
        if (authError || authData?.user?.id !== state.account.uid) {
          return toast('登入狀態驗證失敗，請重新登入後再試。');
        }
        const { error } = await window.mySupabase.rpc('cancel_account_deletion');
        if (error) throw new Error('取消刪除失敗：' + error.message);
        delete state.account.accountDeletionPending;
        delete state.account.deletionRequestedAt;
        delete state.account.deletionScheduledFor;
        delete state.account.accountDeletionModalDismissed;
        persist();
        go({page:'home'}, true);
        try {
          await loadSupabaseProfileAndWallet(authData.user, true);
        } catch (refreshError) {
          console.error('帳號已恢復，但個人資料／錢包重新載入失敗：', refreshError);
          toast('已取消刪除申請，但個人資料或錢包重新載入失敗。請重新整理頁面；目前不需要重新申請刪除。');
          break;
        }
        toast('已取消刪除申請，原帳號與錢包餘額已保留。');
        break;
      }
      case 'group-message': {
        await groupSendTurn();
        break;
      }
      case 'message': {
        // Defensive routing: if a group composer is present, never run single-chat
        // empty-message validation for its blank-send/continue action.
        if (route.page === 'group' || $('groupMessageInput')) {
          await groupSendTurn();
          break;
        }
        if (!s || !currentUser()) return;
        // Reuse the same turn IDs after an ambiguous response; never create a new
        // charge attempt until the prior turn has an authoritative outcome.
        if (s.pendingTurn) {
          await runPendingChatTurn(s);
          break;
        }
        if (!text.trim()) {
          // The first blank Encounter send must always be a discovery event.
          // An initial scene/opening payload is not a player turn; only a persisted
          // player message means the Encounter has already started.
          const encounterHasStarted = s.encounterMode && (s.messages || []).some(message =>
            message?.role === 'user' && String(message.text || message.content || '').trim()
          );
          text = s.encounterMode && !encounterHasStarted ? ENCOUNTER_DISCOVERY_SENTINEL : ENCOUNTER_CONTINUE_SENTINEL;
        }
        const platformCommand = parsePlatformCommand(text);
        if (platformCommand.type === 'platform') {
          if (platformCommand.name === 'help') {
            toast('PersonaX 語法：@角色 指定 AI 回覆；:人名:內容 指定玩家發言顯示；/help 查看平台指令。AI 尚未串接，指定角色目前只做語法驗證。');
          } else {
            toast('尚未支援平台指令 /' + platformCommand.name + '；本次沒有送出或扣款。');
          }
          break;
        }
        const currentCharacter = sessionCharacter(s);
        const availableRoles = [{id:currentCharacter?.id,name:currentCharacter?.name,image:currentCharacter?.image || currentCharacter?.avatar_url}].filter(role => role.id && role.name);
        const mention = parseMentionTarget(text, availableRoles);
        if (mention.mentioned && !mention.valid) {
          toast(mention.reason + '，請確認角色名稱；本次沒有送出或扣款。');
          break;
        }
        const displaySegments = parseRoleplaySegments(text, availableRoles, {isUser:true,playerNames:currentPlayerSpeakerNames()})
          .map(({avatar:_avatar,...segment})=>segment);
        const messageMeta = {
          displaySegments,
          aiTargetId:mention.mentioned && mention.valid ? mention.characterId : null,
          commandType:text.trim().startsWith('!') ? 'custom' : null
        };
        // Local seed/mock characters cannot be written to the UUID-constrained
        // cloud chat schema. Keep their test messages usable locally and never charge.
        if (!window.mySupabase || !isUuid(s.characterId) || !isUuid(s.id)) {
          s.messages.push({id:id(),role:'user',text,at:Date.now(),localOnly:true,...messageMeta});
          s.cloudHasUserMessage=true;
          drafts[s.id]='';
          if($('messageInput')) $('messageInput').value='';
          const saved=persist();
          renderMessages();
          toast(saved
            ? '訊息已保存在本機測試聊天；此角色尚未完成雲端聊天／AI 串接，本次不會扣款。'
            : '訊息無法保存，請檢查瀏覽器儲存空間。');
          break;
        }

        if (!walletPreflight('single')) break;
        const previousMessages = s.messages.slice();
        const previousMemories = (s.memories || []).map(memory => ({...memory}));
        const userMessage = {id:id(),role:'user',text,at:Date.now(),...messageMeta};
        s.messages.push(userMessage);
        s.cloudHasUserMessage=true;
        s.pendingTurn = {
          turnId:id(),
          userMessageId:userMessage.id,
          assistantMessageId:id(),
          createdAt:Date.now()
        };

        // First persist only the user message so a first-time local chat obtains
        // an owned cloud session before the trusted server reserves wallet funds.
        const userSaved = await saveChatSessionSafely(s);
        if (!userSaved) {
          s.messages = previousMessages;
          s.memories = previousMemories;
          delete s.pendingTurn;
          persist();
          await clearCloudPendingTurn(s);
          renderMessages();
          toast('訊息尚未保存到雲端，本次沒有扣款；請確認網路後再試。');
          break;
        }

        drafts[s.id]='';
        const messageInput=$('messageInput');
        if(messageInput) messageInput.value='';
        persist();
        // runPendingChatTurn owns its best-effort repaint and must start even
        // when the caller's message-list renderer is temporarily unavailable.
        await runPendingChatTurn(s);
        break;
      }
      case 'group-persona-settings': {
        const group=groupPrototype.active;
        const user=currentUser();
        const playerName=String(f.get('playerName')||'').trim();
        const playerPersona=String(f.get('playerPersona')||'');
        if(!group||route.page!=='group'||!user?.uid||!window.mySupabase) return toast('群組或登入狀態已失效，請重新開啟後再試。');
        if(!playerName||playerName.length>80) return toast('玩家角色名稱需為 1–80 字。');
        if(playerPersona.length>3000) return toast('玩家人設不可超過 3000 字。');
        const {data:{user:authUser},error:authError}=await window.mySupabase.auth.getUser();
        if(authError||authUser?.id!==user.uid) return toast('登入狀態驗證失敗，請重新登入。');
        const {data:updated,error:updateError}=await window.mySupabase.from('chat_groups').update({player_name:playerName,player_persona:playerPersona,updated_at:new Date().toISOString()}).eq('id',group.id).eq('owner_id',authUser.id).select('id,player_name,player_persona').maybeSingle();
        if(updateError||!updated||updated.player_name!==playerName||updated.player_persona!==playerPersona) return toast('群組人設未能保存，原設定未變更；請稍後重試。');
        group.playerName=updated.player_name||'';group.playerPersona=updated.player_persona||'';
        toast('已儲存並套用到目前群組。');
        back();render();
        break;
      }
      case 'persona': {
        if (!s) return;
        const playerName=String(f.get('playerName')||'').trim();
        if (!playerName||playerName.length>80) return toast('玩家角色名稱需為 1–80 字。');
        const previousPlayerName=s.playerName;
        const previousPersona=s.persona || '';
        const previousPersonaCustom=s.personaCustom === true;
        s.playerName=playerName;
        s.persona=String(f.get('persona'));
        s.personaCustom=true;
        if (!persist()) {
          s.playerName=previousPlayerName;
          s.persona=previousPersona;
          s.personaCustom=previousPersonaCustom;
          break;
        }
        if (s.cloudOwned && currentUser()?.uid===s.cloudOwnerUid) {
          const synced=await saveChatSessionSafely(s);
          if (!synced) {
            s.playerName=previousPlayerName;
            s.persona=previousPersona;
            s.personaCustom=previousPersonaCustom;
            persist();render();
            toast('人設同步失敗，已還原原設定。');
            break;
          }
        }
        toast('已儲存並套用到目前聊天。');
        if (Object.prototype.hasOwnProperty.call(o,'draftPersona')) { const cleanRoute={...route}; delete cleanRoute.overlay; go(cleanRoute,true); }
        else back();
        break;
      }
      case 'rename': {
        const item=state.sessions[o.id];
        const name=String(f.get('name')).trim();
        if (!item || !validName(name)) return toast('檔名不符合規則。'+NAME_HELP);
        const duplicate=Object.values(state.sessions).some(other =>
          other.id !== item.id && sessionTitle(other) === name
        );
        if (duplicate) return alert('這個檔名已被你自己的其他聊天或角色使用，請換一個名稱。');
        const previousName=item.name;
        item.name=name;
        if (!persist()) {
          item.name=previousName;
          break;
        }
        if (item.cloudOwned && currentUser()?.uid===item.cloudOwnerUid && hasUserMessage(item)) {
          const synced=await saveChatSessionSafely(item);
          if (!synced) {
            item.name=previousName;
            persist();render();
            toast('聊天名稱同步失敗，已還原原名稱。');
            break;
          }
        }
        openModal('archives');break;
      }
      case 'group-ai-memory-edit': {
        const group=groupPrototype.active,batch=Number(messageId),summaryText=String(f.get('text')||'').trim(),user=currentUser();
        if(!group?.id||!user?.uid||groupPrototype.ownerUid!==user.uid||!Number.isInteger(batch)||batch<1||!window.mySupabase)return toast('目前無法編輯群組摘要，請重新開啟群組日記。');
        if(summaryText&&Array.from(summaryText).length<50)return toast('摘要至少需要 50 個字；清空內容可刪除這則摘要。');
        if(Array.from(summaryText).length>150)return toast('群組 AI 摘要最多 150 個字。');
        const {data:authData,error:authError}=await window.mySupabase.auth.getUser();
        if(authError||authData?.user?.id!==user.uid||currentUser()?.uid!==user.uid)return toast('登入狀態驗證失敗，請重新登入。');
        const {data,error}=await window.mySupabase.rpc('update_group_memory_summary',{p_group_id:group.id,p_batch_number:batch,p_summary:summaryText});
        if(error||data!==true)throw error||new Error('資料庫未確認群組摘要更新。');
        $('modal')?.close();
        await renderGroupMemorySummaries(group.id,true);
        if(document.querySelector('.phone-modal-backdrop')&&route.page==='group')await renderPhoneModal();
        toast(summaryText?'群組摘要已儲存。':'已刪除這則群組摘要。');
        break;
      }
      case 'story-memory-edit': {
        const session=currentSession(),batch=Number(messageId),summaryText=String(f.get('text')||'').trim();
        const user=currentUser();
        if(!session?.storyMode||!session.cloudOwned||!user?.uid||!Number.isInteger(batch)||batch<1||!window.mySupabase)return toast('目前無法編輯這則故事回憶，請重新登入後再試。');
        if(summaryText.length>1000)return toast('單則回憶不可超過 1,000 字。');
        const {data:authData,error:authError}=await window.mySupabase.auth.getUser();
        if(authError||authData?.user?.id!==user.uid||currentUser()?.uid!==user.uid)return toast('登入狀態驗證失敗，請重新登入。');
        const {data,error}=await window.mySupabase.rpc('update_story_memory_summary',{p_session_id:session.id,p_batch_number:batch,p_summary:summaryText});
        if(error||data!==true)throw error||new Error('資料庫未確認更新，可能超過日記容量上限。');
        const card=document.querySelector('[data-story-memory-card="'+batch+'"]');
        if(card){
          const textNode=card.querySelector('.diary-memory-text');
          if(textNode)textNode.textContent=summaryText;
          card.querySelector('.diary-memory-edit-form')?.classList.add('hidden');
          card.querySelector('.diary-memory-text')?.classList.remove('hidden');
          card.querySelector('.diary-edit-icon')?.classList.remove('hidden');
        }
        storyPhoneRuntimeCache.delete(String(user.uid)+':'+session.id);
        await loadStoryMemorySummary(session);
        if(document.querySelector('.phone-modal-backdrop')&&route.page==='conversation'&&route.id===session.id)await renderPhoneModal();
        toast(summaryText?'回憶已儲存。':'已刪除這則回憶。');
        break;
      }
      case 'group-memory': {
        const group=groupPrototype.active,memories=loadGroupDiaryMemories();
        const memory=memories.find(item=>item.id===messageId);
        if(!group||!memory||memory.important)return;
        const previous=clone(memories);
        if(!text) {
          if(!confirm('內容為空，確定刪除此記憶？'))return;
          if(memory.autoGenerated){memory.deleted=true;memory.text='';}
          else {const index=memories.findIndex(item=>item.id===messageId);if(index>=0)memories.splice(index,1);}
        }else{
          if(memorySize(memories)-countChars(memory.text)+countChars(text)>10000)return toast('日記總長度不可超過10000字。');
          memory.text=text;memory.deleted=false;
        }
        if(!saveGroupDiaryMemories(memories,group.id)){saveGroupDiaryMemories(previous,group.id);return;}
        $('modal')?.close();renderGroupConversation();toast('群組日記已更新。');break;
      }
      case 'memory': {
        const m=s?.memories.find(m=>m.id===o.id);
        if (!m || m.important) return;
        const previousMemories=clone(s.memories);
        if (!text) {
          if (!confirm('內容為空，確定刪除此記憶？')) return;
          s.memories=s.memories.filter(m=>m.id!==o.id);
        } else {
          if (memorySize(s.memories)-countChars(m.text)+countChars(text)>10000) {
            return toast('日記總長度不可超過10000字。');
          }
          m.text=text;
        }
        const mutationVersion=memoryMutationTracker?.begin(s.id,previousMemories);
        if (!persist()) {
          s.memories=memoryMutationTracker?.rollback(s.id,mutationVersion) || previousMemories;
          return;
        }
        if (s.cloudOwned && currentUser()?.uid===s.cloudOwnerUid) {
          const synced=await saveChatSessionSafely(s);
          if (!synced) {
            const canRollback = !memoryMutationTracker || memoryMutationTracker.isCurrent(s.id,mutationVersion);
            if (canRollback) {
              s.memories = memoryMutationTracker?.rollback(s.id,mutationVersion) || previousMemories;
              persist();
              render();
              toast('回憶同步失敗，已還原至最後一次成功同步的內容；請確認網路後再試。');
              return;
            }
          }
        } else {
          memoryMutationTracker?.markSaved(s.id,s.memories);
        }
        back();break;
      }
      case 'message-edit': {
        const m=s?.messages.find(m=>m.id===o.id);
        const latestEditableMessage=isLatestEditableChatMessage(s?.messages,m,'role',['user','assistant'],s?.cloudSearchJump);
        if (!m || !latestEditableMessage) return;
        if (!text) return toast('訊息不可為空。');
        const previousText=m.text, wasEdited=!!m.edited, previousDisplaySegments=m.displaySegments;
        const client=window.mySupabase, user=currentUser();
        const isCloudMessage=!!(s.cloudOwned&&user?.uid===s.cloudOwnerUid&&client&&isUuid(m.id)&&isUuid(s.id));
        if(isCloudMessage) {
          const {data,error}=await client.from('chat_messages').update({content:text})
            .eq('id',m.id).eq('session_id',s.id).is('deleted_at',null).select('id').maybeSingle();
          if(error) throw new Error('訊息雲端更新失敗：'+error.message);
          if(!data) throw new Error('雲端未確認這則訊息的更新，原內容已保留。');
        }
        m.text=text;m.edited=true;
        // displaySegments are a cached parse of the previous raw text. Editing the
        // player's message must invalidate them so renderMessages reparses the new text.
        delete m.displaySegments;
        if (!persist()) {
          m.text=previousText;m.edited=wasEdited;
          if(previousDisplaySegments===undefined) delete m.displaySegments;
          else m.displaySegments=previousDisplaySegments;
          persist();
          if(isCloudMessage) await client.from('chat_messages').update({content:previousText}).eq('id',m.id).eq('session_id',s.id);
          break;
        }
        back();
        if(currentSession()===s){renderMessages();refreshOpenChatSearchAfterMutation('single',s.id);}
        toast('訊息已更新；未重新生成 AI，也未扣款。');
        break;
      }
      case 'copy-group-message': {
        const message=groupPrototype.messages.find(item=>item.id===key);
        if(!message) break;
        await copyChatMessageContent(message.content);
        break;
      }
      case 'group-message-edit': {
        const group=groupPrototype.active;
        const message=groupPrototype.messages.find(item=>item.id===messageId);
        const user=currentUser(), client=window.mySupabase;
        if(!group||!isLatestEditableChatMessage(groupPrototype.messages,message,'type',['user','character'],groupPrototype.searchJump)) {
          toast('請返回最新訊息後，再編輯群組訊息。');break;
        }
        if(!text) return toast('訊息不可為空。');
        if(!user?.uid||!client||!isUuid(group.id)||!isUuid(message.id)) throw new Error('群組尚未連結有效的雲端資料，無法更新訊息。');
        const {data,error}=await client.from('chat_group_messages').update({content:text})
          .eq('id',message.id).eq('group_id',group.id).select('id').maybeSingle();
        if(error) throw new Error('群組訊息雲端更新失敗：'+error.message);
        if(!data) throw new Error('雲端未確認這則群組訊息的更新，請重新載入後再試。');
        if(groupPrototype.active!==group||groupPrototype.active?.id!==group.id||currentUser()?.uid!==user.uid)return;
        message.content=text;message.edited=true;
        $('modal')?.close();
        renderGroupConversation();
        refreshOpenChatSearchAfterMutation('group',group.id);
        toast('群組訊息已更新；未重新生成 AI，也未扣款。');
        break;
      }
      case 'comment': {
        if (!requireLogin({page:'detail',id:route.id})) return;
        if (!text) return toast('請輸入評論。');
        if (!window.mySupabase || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(route.id)) return toast('此角色尚未連結雲端，評論無法跨帳號保存。');
        const parent=replyId?(state.comments[route.id]||[]).find(c=>c.id===replyId):null;
        const {error}=await window.mySupabase.from('character_comments').insert({
          character_id:route.id,author_id:currentUser().uid,content:text,parent_id:replyId,
          is_whisper:!!f.get('whisper')||!!parent?.whisper
        });
        if(error)throw new Error('評論雲端保存失敗：'+error.message);
        replyId=null;form.reset();$('replyHint').textContent='';
        await loadCloudComments(route.id);toast('評論已保存到雲端。');break;
      }
      case 'comment-edit': {
        const c=(state.comments[route.id]||[]).find(c=>c.id===o.id);
        if(!c||c.deleted||c.authorId!==currentUser()?.uid)return;
        if(!text)return toast('評論不可為空。');
        if(c.cloud&&window.mySupabase){
          const {error}=await window.mySupabase.from('character_comments').update({content:text,updated_at:new Date().toISOString()}).eq('id',c.id).eq('author_id',currentUser().uid);
          if(error)throw new Error('評論修改失敗：'+error.message);
          await loadCloudComments(route.id);back();break;
        }
        c.text=text;c.edited=true;persist();back();break;
      }
      case 'report':
      case 'bug': {
        if (!text) return toast('請填寫問題說明。');
        const file=f.get('image');
        if (file?.size && !['image/png','image/jpeg','image/webp'].includes(file.type)) {
          return toast('圖片格式需為PNG、JPG或WebP。');
        }
        toast('表單檢查通過。回報API尚未串接，本次沒有實際送出。');
        break;
      }
    }
  } catch(error) {
    if (type === 'cancel-account-deletion') {
      console.error('PersonaX 帳號復原失敗：', error);
      showDialog('復原帳號失敗', `
        <p>系統目前無法取消這筆刪除申請。</p>
        <div class="notice" role="alert" style="white-space:pre-wrap;overflow-wrap:anywhere">${e(error.message || '操作未完成，請稍後再試。')}</div>
        <p class="muted small">這個錯誤視窗會一直保留，直到你手動關閉。此訊息不代表帳號已刪除；請先不要重新申請刪除或修改資料庫。</p>
        <button class="primary" type="button" data-action="back">知道了</button>
      `);
    } else {
      toast(error.message || '儲存未完成。');
    }
  } finally {
    form.dataset.submitting = 'false';
    if (submitButton?.isConnected) {
      submitButton.disabled = false;
      if (type === 'message' && submitButton.classList.contains('composer-send')) {
        // SVG icons have no textContent; restore the actual send icon explicitly.
        submitButton.innerHTML = ICON.send;
        submitButton.setAttribute('aria-label','送出或接續回應');
        submitButton.title = '送出';
        submitButton.classList.remove('is-sending');
      } else {
        submitButton.textContent = originalButtonText;
      }
    }
  }
});

/* Inputs */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveEditorDraft();
});
window.addEventListener('pagehide', saveEditorDraft);
window.addEventListener('blur', saveEditorDraft);
document.addEventListener('input',event => {
  const target=event.target;
  if (target.closest('form[data-form="character"]')) saveEditorDraft();
  if (target.id==='searchInput') {
    search=target.value;limit=20;
    if(filter==='popular'){
      if(exploreSearchTimer)clearTimeout(exploreSearchTimer);
      exploreSearchTimer=setTimeout(()=>refreshExploreListing(),250);
    }else renderGrid();
  }
  if(target.id==='groupWorldBackground')groupPrototype.draft.world=target.value;
  if (target.id==='chatSearch') {
    chatSearch=target.value;
    chatListVisibleLimit=10;
    refreshChatEntryList();
    if(chatSearchCloudTimer)clearTimeout(chatSearchCloudTimer);
    const query=chatSearch.trim();
    if(query&&currentUser()?.uid){
      chatSearchCloudTimer=setTimeout(()=>{
        const user=currentUser();
        if(user?.uid&&route.page==='chat'&&chatSearch.trim()===query){
          void loadCloudChatSessions(user,{searchQuery:query});
        }
      },240);
    }
  }
  if(target.id==='chatMessageSearchInput'){
    if(chatMessageSearchState.timer)clearTimeout(chatMessageSearchState.timer);
    chatMessageSearchState.request++;
    chatMessageSearchState.loading=false;
    const query=target.value;
    chatMessageSearchState.timer=setTimeout(()=>void runChatMessageSearch(query,false),280);
  }
  if (target.id==='groupCharacterSearch') {
    groupCharacterSearch=target.value;
    if(groupCharacterPickerSearchTimer)clearTimeout(groupCharacterPickerSearchTimer);
    groupCharacterPickerSearchTimer=setTimeout(()=>void groupLoadCharacterPickerPage({reset:true}),220);
  }
  if (target.id==='messageInput') {
    drafts[route.id]=target.value;
    target.style.height='auto';
    target.style.height=Math.min(target.scrollHeight,144)+'px';
  }
  if (target.id==='groupMessageInput') {
    target.style.height='auto';
    target.style.height=Math.min(target.scrollHeight,144)+'px';
  }
});
document.addEventListener('keydown',event => {
  // Enter inserts a newline on desktop and mobile. Only an explicit
  // Ctrl/Cmd+Enter submits, preventing accidental sends while composing text.
  if (!['messageInput','groupMessageInput'].includes(event.target.id) ||
      event.key!=='Enter' || event.isComposing ||
      !(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  if(event.target.id==='groupMessageInput') void groupSendTurn();
  else event.target.form?.requestSubmit();
});
document.addEventListener('click', event => {
  const button=event.target.closest('[data-phone-setting-action]');
  if(!button)return;
  const editor=button.closest('#phoneSettingsEditor');
  const rowsNode=editor?.querySelector('#phoneSettingsRows');
  if(!editor||!rowsNode)return;
  const rows=[...rowsNode.querySelectorAll('[data-phone-setting-row]')].map((row,index)=>({
    id:String(row.querySelector('[name="phoneFieldId'+index+'"]')?.value||'').trim(),
    display:String(row.querySelector('[name="phoneDisplay'+index+'"]')?.value||'').trim(),
    instruction:String(row.querySelector('[name="phoneInstruction'+index+'"]')?.value||'').trim()
  }));
  const action=button.dataset.phoneSettingAction;
  if(action==='add'){
    if(rows.length>=8)return;
    rows.push({display:'',instruction:''});
  }else if(action==='remove'){
    if(rows.length<=1)return;
    const row=button.closest('[data-phone-setting-row]');
    const index=[...rowsNode.querySelectorAll('[data-phone-setting-row]')].indexOf(row);
    if(index<0)return;
    rows.splice(index,1);
  }else return;
  editor.outerHTML=renderPhoneSettingsFields({phoneSettings:{noticePrompts:rows}},null);
});
document.addEventListener('click',function(event){
  const remove=event.target.closest('[data-action="remove-character-illustration"]');
  if(!remove)return;
  const index=Number(remove.dataset.index);
  if(!Number.isInteger(index)||index<0||index>=draftIllustrations.length)return;
  draftIllustrations.splice(index,1);
  const gallery=$('characterIllustrationGallery');
  if(gallery)gallery.innerHTML=renderCharacterIllustrationGallery(draftIllustrations);
  saveEditorDraft();
  toast('已移除這張附加立繪；儲存角色後會同步更新雲端。');
});

document.addEventListener('change',async event => {
  const target=event.target;
  if (target.closest('form[data-form="character"]')) saveEditorDraft();
  if(target.name==='visibility'&&target.form?.dataset.form==='character'){
    target.closest('.character-visibility-choice')?.querySelectorAll('.character-visibility-option').forEach(option=>{
      option.classList.toggle('is-selected',option.querySelector('input[name="visibility"]')?.checked===true);
    });
  }
  try {
    if(target.id==='characterImage'){
      const file=target.files?.[0];if(!file)return;
      const requestId=++characterImageCompressionRequest;isCompressingCharacterImage=true;
      try{
        if(file.type.startsWith('video/')){
          if(file.size>15*1024*1024)throw new Error('角色影片原始檔不可超過 15 MB。');
          if(!['video/mp4','video/webm','video/quicktime'].includes(file.type))throw new Error('影片格式僅支援 MP4、WebM 或 MOV。');
          const url=URL.createObjectURL(file),probe=document.createElement('video');probe.preload='metadata';probe.muted=true;probe.src=url;
          const meta=await new Promise((resolve,reject)=>{probe.onloadedmetadata=()=>resolve({duration:probe.duration,width:probe.videoWidth,height:probe.videoHeight});probe.onerror=()=>reject(new Error('無法讀取影片，請確認格式正確。'));});
          if(requestId!==characterImageCompressionRequest){URL.revokeObjectURL(url);return;}
          if(!Number.isFinite(meta.duration)||meta.duration<=0||meta.duration>10){URL.revokeObjectURL(url);throw new Error('影片長度需在 10 秒內。');}
          if(!meta.width||!meta.height){URL.revokeObjectURL(url);throw new Error('影片尺寸無效，請換一個影片檔案。');}
          const frame=document.createElement('video');frame.preload='auto';frame.muted=true;frame.src=url;
          await new Promise((resolve,reject)=>{frame.onseeked=resolve;frame.onerror=()=>reject(new Error('無法擷取影片封面。'));frame.onloadeddata=()=>{frame.currentTime=Math.min(.1,meta.duration/2);};});
          if(requestId!==characterImageCompressionRequest){URL.revokeObjectURL(url);return;}
          const canvas=document.createElement('canvas');canvas.width=Math.min(1200,meta.width);canvas.height=Math.max(1,Math.round(canvas.width*meta.height/meta.width));
          const ctx=canvas.getContext('2d');if(!ctx)throw new Error('無法產生影片封面。');ctx.drawImage(frame,0,0,canvas.width,canvas.height);
          draftImage=canvas.toDataURL('image/jpeg',.82);draftVideoFile=file;draftVideoPath='';draftPrimaryIllustrationPath='';$('imageMissingPlaceholder')?.classList.add('hidden');
          if(draftVideoPreviewUrl)URL.revokeObjectURL(draftVideoPreviewUrl);draftVideoPreviewUrl=url;
          $('imagePreview').src=draftImage;$('imagePreview').classList.add('hidden');
          const preview=$('characterVideoPreview');preview.src=url;preview.classList.remove('hidden');
          toast('影片符合 10 秒與 15 MB 限制，已擷取角色卡封面。');saveEditorDraft();
        }else{
          if(file.size>5*1024*1024)throw new Error('角色立繪原始檔不可超過 5 MB。');
          if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('圖片格式僅支援 PNG、JPG 或 WebP。');
          if(draftVideoPreviewUrl){URL.revokeObjectURL(draftVideoPreviewUrl);draftVideoPreviewUrl='';}
          draftVideoFile=null;draftVideoPath='';draftPrimaryIllustrationPath='';
          const preview=$('characterVideoPreview');preview.removeAttribute('src');preview.classList.add('hidden');
          $('imagePreview').classList.remove('hidden');
          toast('正在壓縮角色圖片，請稍候…');
          const compressed=await compressUploadImage(file,{maxEdge:1440,targetBytes:700*1024,maxInputBytes:5*1024*1024,preserveAlpha:true});
          if(requestId!==characterImageCompressionRequest)return;
          draftImage=compressed.dataUrl;$('imagePreview').src=draftImage;$('imagePreview').classList.remove('hidden');$('imageMissingPlaceholder')?.classList.add('hidden');
          toast('角色頭像已自動壓縮。');saveEditorDraft();
        }
      }catch(error){if(requestId!==characterImageCompressionRequest)return;target.value='';throw error;}
      finally{if(requestId===characterImageCompressionRequest)isCompressingCharacterImage=false;}
    }
    if(target.id==='characterIllustrations'){
      const files=Array.from(target.files||[]);
      if(!files.length)return;
      if(draftIllustrations.length+files.length>5){target.value='';throw new Error('其他角色立繪最多保留 5 張。');}
      const supported=['image/png','image/jpeg','image/webp'];
      for(const file of files){
        if(file.size>5*1024*1024)throw new Error('每張附加立繪原始檔不可超過 5 MB。');
        if(!supported.includes(file.type))throw new Error('附加立繪僅支援 PNG、JPG 或 WebP。');
      }
      toast('正在處理附加立繪…');
      for(const file of files){
        const compressed=await compressUploadImage(file,{maxEdge:1440,targetBytes:700*1024,maxInputBytes:5*1024*1024,preserveAlpha:true});
        draftIllustrations.push({src:compressed.dataUrl,path:'',id:'',sortOrder:draftIllustrations.length});
      }
      const gallery=$('characterIllustrationGallery');
      if(gallery)gallery.innerHTML=renderCharacterIllustrationGallery(draftIllustrations);
      saveEditorDraft();
      target.value='';
      toast('已加入附加立繪預覽；儲存角色後會上傳至雲端。');
    }
    if (target.id==='profileImage') {
      if (!target.files?.[0]) return;
      profileImage=await compressProfileImage(target.files[0]);
      const preview=$('profileImagePreview');
      if (preview) { preview.src=profileImage; preview.style.display='block'; }
      toast('頭像已壓縮，儲存後套用。');
    }
    if (target.id==='backgroundSetting') {
      const s=(target.dataset.sessionId && state.sessions[target.dataset.sessionId]) || currentSession();
      if (s && /^memory-photo:[0-9a-f-]{36}$/i.test(target.value)) {
        const previousBackground=s.background||'avatar',photoId=target.value.slice('memory-photo:'.length),client=window.mySupabase,uid=currentUser()?.uid;
        try {
          if(!client||!uid||!s.cloudOwned||s.cloudOwnerUid!==uid)throw new Error('請先使用目前帳號擁有的已同步聊天。');
          const {data:photo,error:photoError}=await client.from('chat_memory_photos').select('id').eq('id',photoId).eq('owner_id',uid).eq('chat_type','single').eq('session_id',s.id).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
          if(photoError||!photo)throw photoError||new Error('找不到這張有效的回憶相片。');
          const {data:row,error:readError}=await client.from('chat_sessions').select('session_data,updated_at').eq('id',s.id).eq('user_id',uid).maybeSingle();
          if(readError||!row)throw readError||new Error('讀取聊天設定失敗。');
          const expectedUpdatedAt=s.cloudUpdatedAt;
          if(!expectedUpdatedAt||row.updated_at!==expectedUpdatedAt)throw new Error('聊天版本已變更或遺失，請重新載入後再設定背景。');
          const nextData={...(row.session_data||{}),background:target.value};
          const nextUpdatedAt=window.POYOZZMemoryCapture.nextSessionUpdatedAt(expectedUpdatedAt);
          const {data:saved,error:saveError}=await client.from('chat_sessions').update({session_data:nextData,updated_at:nextUpdatedAt}).eq('id',s.id).eq('user_id',uid).eq('updated_at',expectedUpdatedAt).select('id,updated_at').maybeSingle();
          if(saveError||!saved)throw saveError||new Error('聊天已在其他分頁或裝置更新，請重新載入後再設定背景。');
          s.cloudUpdatedAt=saved.updated_at||s.cloudUpdatedAt;
          s.background=target.value;persist();const panel=$('view').querySelector('.chat-main');if(panel)void window.applySingleMemoryPhotoBackground?.(s,panel);toast('已更新聊天背景。');
        } catch(err) {s.background=previousBackground;target.value=previousBackground;console.error('回憶相片背景設定失敗',err);toast('背景設定失敗：'+(err.message||'請稍後再試。')); }
      } else if (s && ['avatar','none'].includes(target.value)) {
        const previousBackground=s.background || 'avatar';
        s.background=target.value;
        if (!persist()) {
          s.background=previousBackground;
          target.value=previousBackground;
          return;
        }
        if (s.cloudOwned && currentUser()?.uid === s.cloudOwnerUid) {
          const synced=await saveChatSessionSafely(s);
          if (!synced) {
            s.background=previousBackground;
            persist();render();
            target.value=previousBackground;
            toast('聊天背景同步失敗，已還原原設定。');
            return;
          }
        }
        const panel=$('view').querySelector('.chat-main');
        if (panel && route.id === s.id) {
          panel.style.setProperty('--chat-photo',target.value==='none' ? 'none' :
            `url(${JSON.stringify(safeImage(sessionCharacter(s).image))})`);
        }
      }
    }
    if(target.dataset.groupMemory) {
      const memories=loadGroupDiaryMemories();
      const memory=memories.find(item=>item.id===target.dataset.groupMemory);
      if(memory) {const previous=memory.important;memory.important=target.checked;if(!saveGroupDiaryMemories(memories)){memory.important=previous;target.checked=previous;}else renderGroupConversation();}
    }
    if(target.dataset.groupAiMemoryBatch){
      const group=groupPrototype.active,uid=currentUser()?.uid,batch=Number(target.dataset.groupAiMemoryBatch),previous=!target.checked;
      if(!group?.id||!uid||groupPrototype.ownerUid!==uid||!Number.isInteger(batch)||batch<1||!window.mySupabase){target.checked=previous;toast('無法確認群組摘要的擁有權。');return;}
      try{
        const {data:authData,error:authError}=await window.mySupabase.auth.getUser();
        if(authError||authData?.user?.id!==uid||currentUser()?.uid!==uid)throw new Error('登入狀態已變更');
        const {data,error}=await window.mySupabase.rpc('set_group_memory_summary_important',{p_group_id:group.id,p_batch_number:batch,p_important:target.checked});
        if(error||data!==true)throw error||new Error('資料庫未確認重大記憶設定');
        await renderGroupMemorySummaries(group.id,true);
        if(document.querySelector('.phone-modal-backdrop')&&route.page==='group')await renderPhoneModal();
      }catch(error){target.checked=previous;toast('群組摘要設定同步失敗：'+String(error?.message||'請稍後再試'));}
    }
    if (target.dataset.storyMemoryBatch) {
      const session=currentSession(),uid=currentUser()?.uid,batch=Number(target.dataset.storyMemoryBatch),previous= !target.checked;
      if(!session?.storyMode||!session.cloudOwned||session.cloudOwnerUid!==uid||!isUuid(session.id)||!window.mySupabase||!Number.isInteger(batch)||batch<1){
        target.checked=previous;toast('無法確認這則回憶的擁有權，請重新開啟甜蜜日記。');return;
      }
      try{
        const {data:authData,error:authError}=await window.mySupabase.auth.getUser();
        if(authError||authData?.user?.id!==uid||currentUser()?.uid!==uid)throw new Error('登入狀態已變更');
        const {data,error}=await window.mySupabase.rpc('set_story_memory_summary_important',{p_session_id:session.id,p_batch_number:batch,p_important:target.checked});
        if(error||data!==true)throw error||new Error('資料庫未確認更新');
        const card=target.closest('.diary-memory-card');
        card?.classList.toggle('is-important',target.checked);
        const heart=card?.querySelector('.diary-heart');if(heart)heart.textContent=target.checked?'♥':'♡';
        const label=target.closest('.diary-check')?.querySelector('span:last-child');if(label)label.textContent=target.checked?'重大記憶':'設為重大記憶';
        let note=card?.querySelector('.diary-lock-note');
        if(target.checked&&!note){note=document.createElement('p');note.className='small diary-lock-note';note.textContent='♥ 已珍藏，不會被自動清除';card?.appendChild(note);}
        if(!target.checked)note?.remove();
      }catch(error){
        target.checked=previous;
        toast('重大記憶儲存失敗：'+(error?.message||'請稍後重試。'));
      }
      return;
    }
    if (target.dataset.memory) {
      const session=currentSession();
      const m=session?.memories.find(m=>m.id===target.dataset.memory);
      if (m) {
        const previousImportant=m.important;
        const mutationVersion=memoryMutationTracker?.begin(session.id,session.memories);
        m.important=target.checked;
        if (!persist()) {
          const restored = memoryMutationTracker?.rollback(session.id,mutationVersion);
          if (restored) session.memories=restored;
          else m.important=previousImportant;
          target.checked=previousImportant;
          render();
          return;
        }
        render();
        if (session.cloudOwned && currentUser()?.uid===session.cloudOwnerUid) {
          const synced=await saveChatSessionSafely(session);
          if (!synced) {
            const canRollback = !memoryMutationTracker || memoryMutationTracker.isCurrent(session.id,mutationVersion);
            if (canRollback) {
              const restored = memoryMutationTracker?.rollback(session.id,mutationVersion);
              if (restored) session.memories=restored;
              else m.important=previousImportant;
              persist();render();
              toast('重大記憶同步失敗，已還原至最後一次成功同步的設定。');
            }
          }
        } else {
          memoryMutationTracker?.markSaved(session.id,session.memories);
        }
      }
    }
    if (['aiImages','aiImageCount'].includes(target.id)) updateAICost();
    if (target.id==='jsonFile') await importCharacter(target.files[0]);
  } catch(error) {
    toast(error.message);
    if (target.type==='file') target.value='';
  }
});

async function importCharacter(file) {
  $('jsonFile').value='';
  if (!file || !currentUser()) return;
  if (file.size>2097152) throw Error('JSON最多2 MB。');
  const data=JSON.parse(await file.text());
  const name=String(data.name || '').trim();
  const intro=String(data.intro || '').trim();
  const opening=String(data.opening || '').trim();
  if (!validName(name)) throw Error('角色名稱不符合規則。'+NAME_HELP);
  if (!intro || intro.length>2000 || !opening || opening.length>3000) {
    throw Error('需有intro與opening，並符合2000／3000字上限。');
  }
  if (String(data.privateInfo || '').length>10000 || String(data.style || '').length>1000) {
    throw Error('私密資訊或風格超過長度限制。');
  }
  let image=safeImage(data.image);
  if (!image) throw Error('需提供有效的HTTPS或支援的圖片資料。');
  // Imported base64 images used to bypass the normal image compressor and could
  // be stored inline in characters.avatar_url. Compress and move them to Storage.
  let importedPrimaryDataUrl='';
  if(/^data:image\/(png|jpeg|webp);base64,/i.test(image)){
    const originalBlob=await (await fetch(image)).blob();
    const extension=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'})[originalBlob.type];
    if(!extension)throw Error('匯入角色圖片格式不受支援。');
    const importedFile=new File([originalBlob],'imported-character.'+extension,{type:originalBlob.type});
    const compressed=await compressUploadImage(importedFile,{maxEdge:1440,targetBytes:700*1024,maxInputBytes:5*1024*1024,preserveAlpha:true});
    importedPrimaryDataUrl=compressed.dataUrl;
    image='';
  }
  let tags=[];
  try { tags=validateCharacterTags(Array.isArray(data.tags) ? [...new Set(data.tags)] : []); }
  catch(error) { throw Error('匯入標籤格式不符：' + error.message); }
  const user = currentUser();
  if (!user?.uid || !window.mySupabase) {
    throw Error('請先使用 Google 帳號登入，角色才能儲存到雲端。');
  }
  const character = {
    id:id(),name,intro,opening,image,tags,
    gender:['male','female','ambiguous'].includes(data.gender) ? data.gender : 'ambiguous',
    age:String(data.age ?? '').trim().slice(0,25),
    race:String(data.race || '').slice(0,50),
    worldviewTags:window.PoyozzCityMap.normalizeWorldviewTags(data.worldviewTags),
    privateInfo:String(data.privateInfo || ''),style:String(data.style || ''),
    authorId:user.uid,owner:true,visibility:'private',rightsConfirmed:false,
    chats:'0',users:null,createdAt:Date.now()
  };
  // 匯入完成即建立雲端私密角色，不必先公開才上傳。
  const previousDraft={image:draftImage,illustrations:draftIllustrations,primaryPath:draftPrimaryIllustrationPath};
  try{
    const saveResult = await saveSupabaseCharacter(character, user.uid);
    if(importedPrimaryDataUrl){
      draftImage=importedPrimaryDataUrl;
      draftIllustrations=[];
      draftPrimaryIllustrationPath='';
      const synced=await syncCharacterIllustrations(character,user.uid);
      if(!synced.primaryPath)throw new Error('匯入圖片未能儲存至雲端素材庫。');
      character.image=await getCharacterIllustrationSignedUrl(synced.primaryPath);
    }
    state.characters.unshift(character);
    persist();go({page:'create'});
    if (saveResult.storyError && saveResult.profileQueueError) toast(saveResult.storyError + '；' + saveResult.profileQueueError);
    else if (saveResult.storyError) toast('角色已匯入雲端，但故事同步失敗：' + saveResult.storyError);
    else if (saveResult.profileQueueError) toast(saveResult.profileQueueError);
    else toast('角色已匯入雲端，預設為私密。');
  }finally{
    draftImage=previousDraft.image;
    draftIllustrations=previousDraft.illustrations;
    draftPrimaryIllustrationPath=previousDraft.primaryPath;
  }
}

/* Character avatars share one recovery path across single chats, group chats and pickers. */
async function recoverCharacterAvatarImage(image){
  if(!image?.isConnected)return;
  if(image.dataset.characterAvatarRetried==='true'){
    const fallback=document.createElement('span');
    fallback.className=image.dataset.characterAvatarFallbackClass||'avatar avatar-fallback';
    fallback.setAttribute('aria-hidden','true');
    fallback.style.cssText=image.dataset.characterAvatarFallbackStyle||'';
    fallback.textContent=image.dataset.characterAvatarFallback||'角';
    image.replaceWith(fallback);
    return;
  }
  image.dataset.characterAvatarRetried='true';
  let url='';
  const storagePath=image.dataset.characterAvatarPath||'';
  if(storagePath){
    try{url=await refreshCharacterIllustrationSignedUrl(storagePath)||'';}
    catch(error){console.warn('角色頭像網址更新失敗：',error?.message||error);}
  }
  if(!url&&isUuid(image.dataset.characterAvatarId||'')){
    try{
      const assets=await loadCharacterPrimaryIllustrationAssets([image.dataset.characterAvatarId]);
      url=assets.get(image.dataset.characterAvatarId)?.primary?.src||'';
    }catch(error){console.warn('角色主立繪備援載入失敗：',error?.message||error);}
  }
  if(image.isConnected&&url&&url!==image.src){image.src=url;return;}
  if(image.isConnected){
    const fallback=document.createElement('span');
    fallback.className=image.dataset.characterAvatarFallbackClass||'avatar avatar-fallback';
    fallback.setAttribute('aria-hidden','true');
    fallback.style.cssText=image.dataset.characterAvatarFallbackStyle||'';
    fallback.textContent=image.dataset.characterAvatarFallback||'角';
    image.replaceWith(fallback);
  }
}
document.addEventListener('error',event=>{
  const image=event.target;
  if(image instanceof HTMLImageElement&&image.dataset.characterAvatarId)void recoverCharacterAvatarImage(image);
},true);
/* Other non-avatar image failures retain the existing low-opacity loading treatment. */
document.addEventListener('error',event => {
  const image=event.target;
  if (!(image instanceof HTMLImageElement)) return;
  if (image.dataset.characterAvatarId||image.dataset.characterPrimaryIllustration||image.dataset.characterIllustrationPath) return;
  image.style.opacity='.15';
},true);
document.addEventListener('load',event => {
  const image=event.target;
  if (image instanceof HTMLImageElement && image.style.opacity==='.15') image.style.opacity='1';
},true);

async function loadCityCharacterPage(offset=0){
  const client=window.mySupabase;
  if(!client)return {items:[],hasMore:false};
  const pageSize=window.PoyozzListPagination.pageSize('citySceneCharacters');
  const {data,error}=await client.from('characters')
    .select('id,author_id,name,gender,age,avatar_url,avatar_video_path,is_nsfw,visibility,review_status,intro,race,style,tags,created_at,first_published_at,latest_eligible')
    .eq('visibility','public').is('deleted_at',null)
    .order('first_published_at',{ascending:false,nullsFirst:false})
    .order('id',{ascending:false}).range(offset,offset+pageSize-1);
  if(error)throw new Error('讀取場景公開角色失敗：'+error.message);
  const rows=Array.isArray(data)?data:[];
  const items=rows.map(mapPublicCharacterRow);
  state.characters=window.PoyozzListPagination.mergeUnique(state.characters,items,character=>character.id);
  return {items,hasMore:rows.length===pageSize};
}

async function loadCityCharacterSchedules(characterIds=[]){
  const client=window.mySupabase;
  const ids=[...new Set((characterIds||[]).filter(Boolean))].slice(0,10);
  const schedules=new Map();
  if(!client)throw new Error('城市角色行程服務尚未連線。');
  if(!ids.length)return schedules;
  const {data,error}=await client.rpc('get_encounter_character_schedules_with_scene',{p_character_ids:ids});
  if(error)throw new Error('讀取角色行程失敗：'+error.message);
  for(const row of Array.isArray(data)?data:[]){
    const rows=schedules.get(row.character_id)||[];
    rows.push(row);
    schedules.set(row.character_id,rows);
  }
  return schedules;
}

function renderCityMapMVP() {
  const renderCityMap = window.PoyozzCityMap?.render;
  if (typeof renderCityMap !== 'function') {
    console.error('POYOZZ city-map module is unavailable.');
    toast('城市地圖暫時無法載入，請重新整理後再試。');
    return;
  }
  return renderCityMap({
    ICON, chatNavUnreadBadge, $, state, accessible, escapeHTML, safeImage, characterAvatarMarkup, currentUser, toast, go, requireLogin,
    persist, hydratePublicCharacterIllustrations, characterVideoObserver,
    releaseCharacterVideo, hydrateCharacterVideo, loadCloudChatSessions,
    setEncounterLifecycleState, createEncounterSession,
    loadCityCharacterPage, loadCityCharacterSchedules
  });
}

/* Initialization */
route=parseRoute();
history.replaceState({personax:true,depth:0,route},'',routeURL(route));
persist();

// 首屏渲染延後到 Supabase getSession() 完成後，避免尚未恢復 OAuth session
// 就先把受保護頁面改成登入遮罩，造成「已登入卻又看到登入視窗」的閃現。
// Supabase Auth 的 load 事件會在此之後恢復真正的登入身分。
// 這裡不再另外建立第二套登入 UI，避免兩套狀態互相覆蓋。
if (window.__pendingSupabaseUser) {
  syncSupabaseUser(window.__pendingSupabaseUser);
  window.__pendingSupabaseUser = null;
}
