(function(){
  const urlCache=new WeakMap();
  const dateLabel=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'日期不明':d.toLocaleDateString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit'});};
  function albumMount(type,id){
    return '<section class="memory-album-stack" data-memory-album-type="'+e(type)+'" data-memory-album-id="'+e(id)+'">'+
      '<div id="memoryAlbumItems" class="memory-album-items"><div class="empty">正在讀取回憶相簿…</div></div></section>';
  }
  const albumPageStates=new Map(),MAX_ALBUM_PAGE_STATES=8;
  function getAlbumPageState(key){const pager=albumPageStates.get(key);if(pager){albumPageStates.delete(key);albumPageStates.set(key,pager);}return pager||null;}
  function rememberAlbumPageState(key,pager){albumPageStates.delete(key);albumPageStates.set(key,pager);while(albumPageStates.size>MAX_ALBUM_PAGE_STATES){const oldest=albumPageStates.keys().next().value;albumPageStates.get(oldest)?.dispose();albumPageStates.delete(oldest);}}
  function memoryPhotoPendingKey(type,chatId,uid=currentUser()?.uid){return 'poyozz-memory-photo-pending:'+String(uid||'')+':'+type+':'+chatId;}
  const memoryPhotoAlbumButtonSelector='[data-action="chat-overlay"][data-kind="album"]',memoryPhotoAlbumAnchorSelector='.memory-photo-album-anchor',memoryPhotoUnreadStorageKey=()=> 'poyozz-memory-photo-unread:'+String(currentUser()?.uid||'');
  let memoryPhotoNoticeChangedAt=0,memoryPhotoNoticeWrite=Promise.resolve(),memoryPhotoNoticeWriteVersion=0;
  let memoryPhotoNoticeHintSequence=0;
  function positionMemoryPhotoAlbumHint(button,hint){
    if(!button?.isConnected||!hint?.isConnected)return;
    const rect=button.getBoundingClientRect();
    const width=hint.offsetWidth||220;
    const center=rect.left+rect.width/2;
    const left=Math.max(8,Math.min(window.innerWidth-width-8,center-width/2));
    hint.style.left=left+"px";
    hint.style.top=Math.max(8,rect.bottom+12)+"px";
    hint.style.setProperty("--memory-photo-pointer-offset",Math.max(10,Math.min(width-10,center-left))+"px");
  }
  function renderMemoryPhotoAlbumUnread(unread){
    document.querySelectorAll(memoryPhotoAlbumButtonSelector).forEach(button=>{
      button.toggleAttribute('data-memory-photo-unread',unread);
      let dot=button.querySelector('.memory-photo-unread-dot');
      let hintId=button.dataset.memoryPhotoHintId||'';
      let hint=hintId?document.querySelector('[data-memory-photo-hint-for="'+hintId+'"]'):null;
      if(unread){
        if(!dot){dot=document.createElement('span');dot.className='memory-photo-unread-dot';dot.setAttribute('aria-hidden','true');button.appendChild(dot);}
        if(!hint){
          hintId='memory-photo-hint-'+(++memoryPhotoNoticeHintSequence);
          button.dataset.memoryPhotoHintId=hintId;
          hint=document.createElement('span');
          hint.className='memory-photo-unread-hint';
          hint.dataset.memoryPhotoHintFor=hintId;
          hint.textContent='前往此處確認圖片生成';
          hint.setAttribute('role','status');
          document.body.appendChild(hint);
        }
        positionMemoryPhotoAlbumHint(button,hint);
      }else{
        dot?.remove();
        hint?.remove();
        delete button.dataset.memoryPhotoHintId;
      }
    });
  }
  function repositionMemoryPhotoAlbumHints(){
    document.querySelectorAll(memoryPhotoAlbumButtonSelector+'[data-memory-photo-hint-id]').forEach(button=>{
      const hint=document.querySelector('[data-memory-photo-hint-for="'+button.dataset.memoryPhotoHintId+'"]');
      positionMemoryPhotoAlbumHint(button,hint);
    });
  }
  window.addEventListener('resize',repositionMemoryPhotoAlbumHints,{passive:true});
  window.addEventListener('scroll',repositionMemoryPhotoAlbumHints,{passive:true,capture:true});
  function setMemoryPhotoAlbumUnread(unread=true){
    memoryPhotoNoticeChangedAt=Date.now();
    try{localStorage[unread?'setItem':'removeItem'](memoryPhotoUnreadStorageKey(),'1');}catch(_){}
    renderMemoryPhotoAlbumUnread(unread);
  }
  function persistMemoryPhotoAlbumUnread(unread){
    const uid=currentUser()?.uid,client=window.mySupabase;if(!uid||!client)return Promise.resolve();
    memoryPhotoNoticeWriteVersion+=1;
    memoryPhotoNoticeWrite=memoryPhotoNoticeWrite.catch(()=>{}).then(async()=>{
      if(currentUser()?.uid!==uid)return;
      const {error}=await client.from('memory_photo_album_notice_state').upsert({owner_id:uid,unread:!!unread,updated_at:new Date().toISOString()},{onConflict:'owner_id'});
      if(error)throw error;
    }).catch(error=>console.warn('回憶相簿提示雲端同步失敗',error.message));
    return memoryPhotoNoticeWrite;
  }
  async function refreshMemoryPhotoAlbumUnread(){
    const uid=currentUser()?.uid,client=window.mySupabase;if(!uid||!client)return;
    const writeVersion=memoryPhotoNoticeWriteVersion;
    try{
      await memoryPhotoNoticeWrite;
      if(currentUser()?.uid!==uid||writeVersion!==memoryPhotoNoticeWriteVersion)return;
      const {data,error}=await client.from('memory_photo_album_notice_state').select('unread').eq('owner_id',uid).maybeSingle();
      if(error)throw error;
      if(currentUser()?.uid!==uid||writeVersion!==memoryPhotoNoticeWriteVersion||Date.now()-memoryPhotoNoticeChangedAt<2500)return;
      setMemoryPhotoAlbumUnread(data?.unread===true);
    }catch(error){console.warn('讀取回憶相簿提示同步狀態失敗',error.message);}
  }
  function clearMemoryPhotoAlbumUnread(){setMemoryPhotoAlbumUnread(false);void persistMemoryPhotoAlbumUnread(false);}
  function syncMemoryPhotoAlbumUnread(){try{renderMemoryPhotoAlbumUnread(localStorage.getItem(memoryPhotoUnreadStorageKey())==='1');}catch(_){renderMemoryPhotoAlbumUnread(false);}}
  document.addEventListener('click',event=>{if(event.target.closest(memoryPhotoAlbumButtonSelector))clearMemoryPhotoAlbumUnread();},true);
  if(document.body&&typeof MutationObserver!=='undefined')new MutationObserver(syncMemoryPhotoAlbumUnread).observe(document.body,{childList:true,subtree:true});
  syncMemoryPhotoAlbumUnread();
  void refreshMemoryPhotoAlbumUnread();
  window.addEventListener('focus',()=>void refreshMemoryPhotoAlbumUnread());
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void refreshMemoryPhotoAlbumUnread();});
  window.setInterval(()=>{if(document.visibilityState!=='hidden')void refreshMemoryPhotoAlbumUnread();},15000);
  const memoryPhotoGeneration=window.PoyozzMemoryPhotoGeneration.create({
    currentUser,
    getClient:()=>window.mySupabase,
    pendingKey:memoryPhotoPendingKey,
    escapeHtml:e,
    refreshWalletBalance,
    loadAlbum:(type,chatId)=>loadAlbum(type,chatId),
    toast,
  });
  const memoryPhotoPendingCardMarkup=requestId=>memoryPhotoGeneration.pendingCardMarkup(requestId);
  const watchMemoryPhotoGeneration=(...args)=>memoryPhotoGeneration.watch(...args);
  async function loadAlbum(type,chatId,options={}) {const mount=$('memoryAlbumItems'),client=window.mySupabase,uid=currentUser()?.uid;if(!mount)return;if(!client||!uid){mount.innerHTML='<div class="empty">請先登入，才能查看與保存回憶相片。</div>';return;}const key=type+':'+chatId;let pager=getAlbumPageState(key);if(!options.loadMore||!pager){pager=window.PoyozzListPagination.createState('memoryPhotos',{ids:new Set()});rememberAlbumPageState(key,pager);mount.innerHTML='';}if(pager.loading||!pager.hasMore)return;const requestId=pager.beginRequest();try{const {data:{user},error:authError}=await client.auth.getUser();if(!pager.isRequestCurrent(requestId))return;if(authError||!user||user.id!==uid||currentUser()?.uid!==uid)throw new Error('登入狀態驗證失敗，請重新登入。');const pageSize=window.PoyozzListPagination?.pageSize('memoryPhotos')||10;const {data,error}=await client.from('chat_memory_photos').select('id,owner_id,chat_type,session_id,group_id,storage_path,caption,created_at,expires_at').eq('owner_id',user.id).eq('chat_type',type).eq(type==='single'?'session_id':'group_id',chatId).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).order('id',{ascending:false}).range(pager.offset,pager.offset+pageSize-1);if(error)throw error;if(!pager.isRequestCurrent(requestId)||!mount.isConnected||currentUser()?.uid!==uid)return;const rows=(data||[]).filter(photo=>!pager.ids.has(photo.id));let signedUrls=[];try{signedUrls=await memoryPhotoSignedUrlManager.getMany(rows.map(photo=>uid+':'+photo.storage_path),{context:{uid}});}catch(signedError){console.warn('相簿簽名網址批次載入失敗',signedError?.message);}if(!pager.isRequestCurrent(requestId)||!mount.isConnected||currentUser()?.uid!==uid)return;const cards=rows.map((photo,index)=>{const imageUrl=signedUrls[index]||'';pager.ids.add(photo.id);const thumbnail=imageUrl?'<button type="button" class="memory-photo-thumb" data-action="memory-photo-open" data-id="'+e(photo.id)+'" aria-label="開啟相片"><img src="'+e(imageUrl)+'" alt="'+e(photo.caption||'回憶相片')+'" loading="lazy"></button>':'<div class="memory-photo-thumb" style="display:grid;place-items:center;color:var(--muted);font-size:11px;padding:6px;text-align:center">圖片檔案遺失<br>仍可刪除紀錄</div>';return {cached:{url:imageUrl,photo},html:'<article class="memory-photo-row">'+thumbnail+'<div class="memory-photo-details"><div class="memory-photo-title-edit"><strong>'+e(photo.caption||'回憶快照')+'</strong>'+(imageUrl?'<button type="button" class="ghost memory-photo-icon" data-action="memory-photo-edit" data-id="'+e(photo.id)+'" aria-label="修改標題" title="修改標題">✎</button>':'')+'</div><span class="small muted">'+e(dateLabel(photo.created_at))+'</span><span class="memory-photo-expiry">到期日：'+e(dateLabel(photo.expires_at))+'</span></div>'+'<div class="memory-photo-actions">'+(imageUrl?'<button type="button" class="ghost memory-photo-icon" data-action="memory-photo-share" data-id="'+e(photo.id)+'" aria-label="分享相片" title="分享並加上 POYOZZ 標誌"><svg class="poyozz-share-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/></svg></button>':'')+'<button type="button" class="ghost memory-photo-icon" data-action="memory-photo-delete" data-id="'+e(photo.id)+'" aria-label="刪除相片" title="刪除相片">🗑</button></div></article>'};});if(!pager.isRequestCurrent(requestId)||!mount.isConnected||currentUser()?.uid!==uid)return;const html=cards.map(card=>card.html).join('');if(html){mount.insertAdjacentHTML('beforeend',html);const renderedRows=mount.querySelectorAll('.memory-photo-row');cards.forEach((card,index)=>urlCache.set(renderedRows[renderedRows.length-cards.length+index],card.cached));}pager.offset+=(data||[]).length;pager.hasMore=(data||[]).length===pageSize;mount.querySelector('[data-memory-photos-more]')?.remove();if(pager.hasMore)mount.insertAdjacentHTML('beforeend','<button type="button" class="button secondary" data-memory-photos-more data-album-type="'+e(type)+'" data-album-id="'+e(chatId)+'">載入更多相片</button>');else if(!pager.ids.size)mount.innerHTML='<div class="empty">目前還沒有任何圖片哦</div>';const pendingKey=memoryPhotoPendingKey(type,chatId,uid);let pendingId='';try{pendingId=localStorage.getItem(pendingKey)||'';}catch(_){}if(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pendingId)){mount.querySelector('.empty')?.remove();if(!mount.querySelector('[data-memory-photo-pending="'+pendingId+'"]'))mount.insertAdjacentHTML('beforeend',memoryPhotoPendingCardMarkup(pendingId));void watchMemoryPhotoGeneration(type,chatId,pendingId,mount);}const {data:failedData,error:failedError}=await client.functions.invoke('memory-album-r2',{body:{action:'list_failed',chat_type:type,chat_id:chatId}});if(failedError)throw failedError;const failedJobs=Array.isArray(failedData?.jobs)?failedData.jobs:[];if(failedJobs.length){mount.querySelector('.empty')?.remove();const existing=new Set(Array.from(mount.querySelectorAll('[data-memory-photo-pending]')).map(node=>node.getAttribute('data-memory-photo-pending')));for(const job of failedJobs){if(existing.has(job.request_id))continue;const method=job.payment_method;const refund=job.charge_status==='refunded'?(method==='voucher'?'本次使用的 1 張圖片生成券已退還。':method==='diamonds'?'本次使用的 20 顆鑽石已退還。':'本次使用的鑽石或圖片生成券已退還。'):'退款狀態確認中，請稍候重新整理。';const raw=String(job.error_code||'');const policy=/image_provider_error:400:.*(filtered|content management policy|safety system)/i.test(raw);const network=/(network|fetch failed|connection|timeout|timed out|連線)/i.test(raw);const server=/(internal_server_error|server_error|5\\d\\d|service_unavailable)/i.test(raw);const reason=policy?'因安全規範無法生成該圖片，請嘗試修改場景或提示詞。':network?'網路連線異常，暫時無法完成生成，請確認網路後再試。':server?'圖片生成伺服器暫時發生問題，請稍後再試。':raw.startsWith('image_provider_error:')||raw.startsWith('image_models_exhausted:')?'圖片模型暫時無法完成生成，請稍後再試。':'圖片生成未完成，請稍後再試；若持續發生，請聯絡客服。';const html='<article class="memory-photo-generating-card is-failed" data-memory-photo-pending="'+e(job.request_id)+'" data-chat-type="'+e(type)+'" data-chat-id="'+e(chatId)+'"><div class="memory-photo-generating-frame"><strong>生成未完成</strong><span>✕</span></div><div class="memory-photo-generating-details"><strong>生成未完成</strong><span class="small muted">'+e(reason)+'</span><span class="small muted">'+e(refund)+'</span>'+(job.charge_status==='refunded'?'<button type="button" class="button secondary" data-action="memory-photo-failed-delete">刪除</button>':'<span class="small muted">退款確認後即可刪除</span>')+'</div></article>';mount.insertAdjacentHTML('beforeend',html);}}}catch(err){if(!pager.isRequestCurrent(requestId))return;console.error('讀取回憶相簿失敗',err);mount.querySelector('[data-memory-photos-more]')?.remove();const hasGenerationCards=!!mount.querySelector('[data-memory-photo-pending]');if(!pager.ids.size&&!hasGenerationCards)mount.innerHTML='<div class="empty">相簿讀取失敗：'+e(err.message||'請稍後重試。')+'</div>';else{mount.querySelector('.empty')?.remove();if(!mount.querySelector('[data-memory-photos-load-error]'))mount.insertAdjacentHTML('beforeend','<div class="empty" data-memory-photos-load-error>相簿部分資料暫時無法更新，生成中的圖片仍會保留，請稍後重試。</div>');}}finally{if(pager.isRequestCurrent(requestId))pager.loading=false;}}
  const singleBackgroundRequests=new WeakMap();
  async function applySingleMemoryPhotoBackground(session,panel){
    const client=window.mySupabase,uid=currentUser()?.uid;
    const match=String(session?.background||'').match(/^memory-photo:([0-9a-f-]{36})$/i);
    if(!match)return;
    const photoId=match[1],requestId=(singleBackgroundRequests.get(panel)||0)+1;
    singleBackgroundRequests.set(panel,requestId);
    const isCurrentRequest=()=>singleBackgroundRequests.get(panel)===requestId
      &&panel.isConnected
      &&route.page==='conversation'
      &&currentSession()?.id===session.id
      &&String(session.background||'')==='memory-photo:'+photoId
      &&$('view')?.querySelector('.chat-main')===panel;
    if(!client||!uid||session.cloudOwnerUid!==uid){if(isCurrentRequest())panel.style.setProperty('--chat-photo','none');return;}
    try{
      const {data:photo,error}=await client.from('chat_memory_photos').select('id,storage_path')
        .eq('id',photoId).eq('owner_id',uid).eq('chat_type','single').eq('session_id',session.id)
        .eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
      if(!isCurrentRequest())return;
      if(error)throw error;
      if(!photo){session.background='none';persist();panel.style.setProperty('--chat-photo','none');return;}
      const signedUrl=await getMemoryPhotoSignedUrl(photo.storage_path);
      if(!isCurrentRequest())return;
      if(!signedUrl)throw new Error('無法取得背景圖片。');
      panel.style.setProperty('--chat-photo','url('+JSON.stringify(signedUrl)+')');
    }catch(err){if(!isCurrentRequest())return;console.error('讀取單聊相簿背景失敗',err);panel.style.setProperty('--chat-photo','none');}
  }
  async function applyGroupMemoryPhotoBackground(group,panel){
    const client=window.mySupabase,uid=currentUser()?.uid,photoId=group?.backgroundMemoryPhotoId;
    if(!client||!uid||!photoId||groupPrototype.active?.id!==group.id){panel.style.setProperty('--chat-photo','none');return;}
    try{
      const {data:photo,error}=await client.from('chat_memory_photos').select('id,storage_path')
        .eq('id',photoId).eq('owner_id',uid).eq('chat_type','group').eq('group_id',group.id)
        .eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
      if(error)throw error;
      if(!photo){
        panel.style.setProperty('--chat-photo','none');
        const {data:cleared,error:clearError}=await client.from('chat_groups')
          .update({background_mode:'none',background_memory_photo_id:null,updated_at:new Date().toISOString()})
          .eq('id',group.id).eq('owner_id',uid).eq('background_mode','memory').eq('background_memory_photo_id',photoId)
          .select('id').maybeSingle();
        if(clearError)console.warn('失效群組背景已回退畫面，但資料庫設定清理失敗',clearError.message);
        if(cleared&&groupPrototype.active?.id===group.id){group.backgroundMode='none';group.backgroundMemoryPhotoId=null;}
        return;
      }
      const signedUrl=await getMemoryPhotoSignedUrl(photo.storage_path);
      if(!signedUrl)throw new Error('無法取得群組背景圖片。');
      if(groupPrototype.active?.id===group.id)panel.style.setProperty('--chat-photo','url('+JSON.stringify(signedUrl)+')');
    }catch(err){console.error('讀取群組相簿背景失敗',err);panel.style.setProperty('--chat-photo','none');}
  }
  window.applySingleMemoryPhotoBackground=applySingleMemoryPhotoBackground;
  window.applyGroupMemoryPhotoBackground=applyGroupMemoryPhotoBackground;
  const chatRenderLifecycle=window.PoyozzChatRenderLifecycle;
  if(chatRenderLifecycle){
    chatRenderLifecycle.register('afterSingleConversation','memory-album.single-background',({session,panel})=>{
      const targetSession=session||currentSession(),targetPanel=panel||$('view').querySelector('.chat-main');
      if(targetPanel&&String(targetSession?.background||'').startsWith('memory-photo:'))void applySingleMemoryPhotoBackground(targetSession,targetPanel);
    });
    chatRenderLifecycle.register('afterGroupConversation','memory-album.group-background',({group,panel})=>{
      const targetGroup=group||groupPrototype.active,targetPanel=panel||$('view').querySelector('.chat-main');
      if(!targetPanel)return;
      if(targetGroup?.backgroundMode==='memory'&&targetGroup.backgroundMemoryPhotoId)void applyGroupMemoryPhotoBackground(targetGroup,targetPanel);
      else if((targetGroup?.backgroundMode||'avatar')==='none')targetPanel.style.setProperty('--chat-photo','none');
      else applyGroupChatBackground();
    });
    chatRenderLifecycle.register('renderSingleOverlay','memory-album.single-overlay',({kind,session,panel})=>{
      if(kind!=='album')return false;
      const targetSession=session||currentSession(),targetPanel=panel||$('view').querySelector('.chat-main');
      if(!targetSession||!targetPanel)return false;
      targetPanel.querySelectorAll('.chat-overlay').forEach(node=>node.remove());
      const overlay=document.createElement('section');overlay.className='chat-overlay';overlay.setAttribute('aria-label','回憶相簿');
      overlay.innerHTML='<div class="overlay-heading"><button class="ghost" data-action="back" aria-label="返回">'+ICON.back+'</button><div><h2>回憶相簿</h2><p class="small muted" style="margin:0">回憶相片將保存 90 天，請記得及時下載保存哦。</p></div></div>'+albumMount('single',targetSession.id);
      targetPanel.appendChild(overlay);
      void loadAlbum('single',targetSession.id);
      return true;
    });
    chatRenderLifecycle.register('renderGroupOverlay','memory-album.group-overlay',({kind,group,panel})=>{
      if(kind!=='album')return false;
      const targetGroup=group||groupPrototype.active,targetPanel=panel||$('view').querySelector('.chat-main');
      if(!targetGroup||!targetPanel)return false;
      targetPanel.querySelectorAll('.chat-overlay').forEach(node=>node.remove());
      const overlay=document.createElement('section');overlay.className='chat-overlay';overlay.setAttribute('aria-label','群組回憶相簿');
      overlay.innerHTML='<div class="overlay-heading"><button class="ghost" data-action="back" aria-label="返回">'+ICON.back+'</button><div><h2>回憶相簿</h2><p class="small muted" style="margin:0">回憶相片將保存 90 天，請記得及時下載保存哦。</p></div></div>'+albumMount('group',targetGroup.id);
      targetPanel.appendChild(overlay);
      void loadAlbum('group',targetGroup.id);
      return true;
    });
  }
  renderChatAlbumPage=function(){
    $('view').innerHTML='<div class="stack form-width"><div class="row between" style="align-items:center;gap:12px"><h1 style="margin:4px 0 0">回憶相簿</h1><button type="button" data-action="nav" data-page="chat">返回聊天</button></div><p class="small muted">彙整所有單人與群組聊天室的回憶相片；每張圖片最多保存 90 天，請及時下載。</p><section class="memory-album-stack"><div id="memoryAlbumAllItems" class="memory-album-items"><div class="empty">正在讀取所有回憶相片…</div></div></section></div>';
    void loadAllMemoryPhotos();
  };
  let memoryAllOffset=0,memoryAllLoading=false;
  async function loadAllMemoryPhotos(options={}){
    const mount=$('memoryAlbumAllItems'),client=window.mySupabase,uid=currentUser()?.uid;if(!mount||memoryAllLoading)return;
    if(!client||!uid){mount.innerHTML='<div class="empty">請先登入，才能查看回憶相簿。</div>';return;}
    const loadMore=!!options.loadMore;if(!loadMore){memoryAllOffset=0;mount.innerHTML='<div class="empty">正在讀取所有回憶相片…</div>';}
    memoryAllLoading=true;mount.querySelector('[data-memory-all-more]')?.remove();
    try{
      const {data:{user},error:authError}=await client.auth.getUser();if(authError||!user||user.id!==uid)throw new Error('登入狀態驗證失敗');
      // The signing Edge Function deliberately caps each request at 20 paths.
      const pageSize=20;
      const {data:photos,error}=await client.from('chat_memory_photos').select('id,owner_id,chat_type,session_id,group_id,storage_path,caption,created_at,expires_at')
        .eq('owner_id',uid).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString())
        .order('created_at',{ascending:false}).order('id',{ascending:false}).range(memoryAllOffset,memoryAllOffset+pageSize-1);
      if(error)throw error;if(!mount.isConnected||currentUser()?.uid!==uid)return;
      if(!loadMore&&!photos?.length){mount.innerHTML='<div class="empty">目前還沒有任何回憶相片哦。</div>';return;}
      const sessionIds=[...new Set((photos||[]).filter(p=>p.chat_type==='single').map(p=>p.session_id).filter(Boolean))];
      const groupIds=[...new Set((photos||[]).filter(p=>p.chat_type==='group').map(p=>p.group_id).filter(Boolean))];
      const [sessions,groups]=await Promise.all([
        sessionIds.length?client.from('chat_sessions').select('id,character_name,character_snapshot').eq('user_id',uid).in('id',sessionIds):Promise.resolve({data:[],error:null}),
        groupIds.length?client.from('chat_groups').select('id,name').eq('owner_id',uid).in('id',groupIds):Promise.resolve({data:[],error:null})
      ]);
      if(sessions.error||groups.error)throw new Error('聊天室名稱讀取失敗');
      const sessionMap=new Map((sessions.data||[]).map(row=>[row.id,(String(row.character_name||'').trim().slice(0,80)||String(row.character_snapshot?.name||'').trim().slice(0,80)||'單人聊天室')]));
      const groupMap=new Map((groups.data||[]).map(row=>[row.id,String(row.name||'').trim().slice(0,80)||'群組聊天室']));
      const signed=await memoryPhotoSignedUrlManager.getMany((photos||[]).map(p=>uid+':'+p.storage_path),{context:{uid}});
      if(!mount.isConnected||currentUser()?.uid!==uid)return;
      const rows=(photos||[]).map((photo,index)=>{
        const url=signed[index]||'',chatName=photo.chat_type==='single'?sessionMap.get(photo.session_id)||'單人聊天室':groupMap.get(photo.group_id)||'群組聊天室';
        return {photo,url,html:'<article class="memory-photo-row" data-memory-all-photo="'+e(photo.id)+'">'+
          (url?'<button type="button" class="memory-photo-thumb" data-action="memory-photo-open-all" aria-label="開啟相片"><img src="'+e(url)+'" alt="'+e(photo.caption||'回憶相片')+'" loading="lazy"></button>':'<div class="memory-photo-thumb">圖片暫時無法讀取</div>')+
          '<div class="memory-photo-details"><strong>'+e(photo.caption||'回憶快照')+'</strong><span class="small muted">'+e(chatName)+' · '+e(dateLabel(photo.created_at))+'</span><span class="memory-photo-expiry">到期日：'+e(dateLabel(photo.expires_at))+'</span></div>'+
          '<div class="memory-photo-actions"><button type="button" class="ghost memory-photo-icon" data-action="memory-photo-download-all" aria-label="下載相片">⬇</button>'+(url?'<button type="button" class="ghost memory-photo-icon" data-action="memory-photo-share-all" aria-label="分享相片" title="分享並加上 POYOZZ 標誌"><svg class="poyozz-share-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/></svg></button>':'')+'</div></article>'};
      });
      if(!loadMore)mount.innerHTML='';
      mount.insertAdjacentHTML('beforeend',rows.map(row=>row.html).join(''));
      const rendered=[...mount.querySelectorAll('[data-memory-all-photo]')].slice(-rows.length);
      rows.forEach((row,index)=>urlCache.set(rendered[index],{url:row.url,photo:row.photo}));
      memoryAllOffset+=(photos||[]).length;
      if((photos||[]).length===pageSize)mount.insertAdjacentHTML('beforeend','<button type="button" class="button secondary" data-memory-all-more>載入更多相片</button>');
      else if(!memoryAllOffset)mount.innerHTML='<div class="empty">目前還沒有任何回憶相片哦。</div>';
    }catch(error){console.error('讀取總回憶相簿失敗',error);if(!loadMore)mount.innerHTML='<div class="empty">相簿讀取失敗：'+e(error.message||'請稍後再試')+'</div>';else mount.insertAdjacentHTML('beforeend','<div class="empty">載入更多相片失敗，請稍後再試。</div>');}
    finally{memoryAllLoading=false;}
  }

  document.addEventListener('click',event=>{
    const more=event.target.closest('[data-memory-all-more]');if(!more)return;
    more.disabled=true;void loadAllMemoryPhotos({loadMore:true});
  });

  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-action="memory-photo-open-all"],[data-action="memory-photo-download-all"],[data-action="memory-photo-share-all"]');if(!button)return;
    const row=button.closest('[data-memory-all-photo]'),cached=row&&urlCache.get(row);if(!cached?.url){toast('圖片目前無法讀取。');return;}
    if(button.dataset.action==='memory-photo-download-all')void downloadCompressedMemoryPhoto(cached);
    else if(button.dataset.action==='memory-photo-share-all')void shareWatermarkedMemoryPhoto(cached);
    else{
      const viewer=document.createElement('div');viewer.className='memory-viewer';viewer.innerHTML='<img src="'+e(cached.url)+'" alt="回憶相片"><div class="memory-viewer-controls visible"><button type="button" data-all-viewer-download aria-label="下載回憶相片" title="下載">⬇</button><button type="button" data-all-viewer-share aria-label="分享回憶相片" title="分享並加上 POYOZZ 標誌"><svg class="poyozz-share-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/></svg></button><button type="button" data-all-viewer-close aria-label="關閉">✕</button></div>';
      viewer.querySelector('[data-all-viewer-close]').addEventListener('click',()=>viewer.remove());
      viewer.querySelector('[data-all-viewer-download]').addEventListener('click',()=>downloadCompressedMemoryPhoto(cached));
      viewer.querySelector('[data-all-viewer-share]').addEventListener('click',()=>shareWatermarkedMemoryPhoto(cached));
      viewer.addEventListener('click',ev=>{if(ev.target===viewer)viewer.remove();});document.body.appendChild(viewer);
    }
  });

  if(route.page==='conversation'&&String(currentSession()?.background||'').startsWith('memory-photo:')){
    const panel=$('view').querySelector('.chat-main');if(panel)void applySingleMemoryPhotoBackground(currentSession(),panel);
  }
  function memoryPhotoFilename(photo){
    const title=String(photo?.caption||'回憶快照').trim().replace(/[\\/:*?"<>|]/g,'_').slice(0,70)||'回憶快照';
    const date=new Date(photo?.created_at||Date.now());
    const stamp=Number.isFinite(date.getTime())?date.toISOString().slice(0,19).replace(/[T:-]/g,''):'';
    return title+(stamp?'_'+stamp:'_'+Date.now());
  }
  async function fetchMemoryPhotoDownloadBlob(cached){
    const client=window.mySupabase;
    if(!client||!cached?.photo?.id)throw new Error('請先登入後再下載相片。');
    const {data:{session},error:sessionError}=await client.auth.getSession();
    if(sessionError||!session?.access_token)throw new Error('登入狀態已失效，請重新登入後再試。');
    const response=await fetch(SUPABASE_URL+'/functions/v1/memory-album-r2',{
      method:'POST',
      headers:{'Authorization':'Bearer '+session.access_token,'apikey':SUPABASE_ANON_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({action:'download',photo_id:cached.photo.id})
    });
    if(!response.ok){
      let detail='圖片下載服務暫時無法讀取檔案。';
      try{const payload=await response.json();if(payload?.error==='photo_file_unavailable')detail='圖片檔案目前無法讀取，請稍後再試。';}catch(_){}
      throw new Error(detail);
    }
    return await response.blob();
  }
  async function createPoyozzWatermarkedPhotoBlob(cached){
    const source=await fetchMemoryPhotoDownloadBlob(cached);
    if(!/^image\/(png|jpe?g|webp)$/i.test(source.type||''))throw new Error('目前圖片格式不支援分享。');
    const bitmap=await createImageBitmap(source),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('無法處理圖片，請稍後再試。');ctx.drawImage(bitmap,0,0);bitmap.close?.();
    const scale=Math.max(1,canvas.width/1080),footerHeight=Math.round(170*scale),pad=Math.round(42*scale),logoSize=Math.round(44*scale);
    const shade=ctx.createLinearGradient(0,canvas.height-footerHeight*1.8,0,canvas.height);shade.addColorStop(0,'rgba(25,18,16,0)');shade.addColorStop(1,'rgba(25,18,16,.78)');ctx.fillStyle=shade;ctx.fillRect(0,canvas.height-footerHeight*1.8,canvas.width,footerHeight*1.8);
    try{const logo=new Image();logo.src='./LOGO_WEBICON.webp';await logo.decode();ctx.drawImage(logo,pad,canvas.height-footerHeight+Math.round(18*scale),logoSize,logoSize);}catch(_){}
    ctx.font='700 '+Math.round(32*scale)+'px system-ui, sans-serif';ctx.fillStyle='#fff';ctx.textBaseline='middle';ctx.textAlign='left';ctx.fillText('POYOZZ',pad+logoSize+Math.round(16*scale),canvas.height-footerHeight+Math.round(40*scale));
    ctx.font='500 '+Math.round(24*scale)+'px system-ui, sans-serif';ctx.fillStyle='rgba(255,255,255,.92)';ctx.fillText('遇見你的心動角色',pad,canvas.height-Math.round(34*scale));
    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('圖片浮水印製作失敗。')),'image/png'));
  }
  async function shareWatermarkedMemoryPhoto(cached){
    try{const blob=await createPoyozzWatermarkedPhotoBlob(cached),file=new File([blob],memoryPhotoFilename(cached.photo)+'.png',{type:'image/png'});
      if(navigator.share&&typeof navigator.canShare==='function'&&navigator.canShare({files:[file]}))await navigator.share({title:'POYOZZ 回憶相片',text:'分享我的 POYOZZ 回憶',files:[file]});
      else{const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=memoryPhotoFilename(cached.photo)+'.png';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);toast('已下載加上 POYOZZ 標誌的分享圖片；此瀏覽器不支援直接分享圖片。');}
    }catch(error){if(error?.name!=='AbortError')toast('分享圖片失敗：'+(error.message||'請稍後再試。'));}
  }
  async function downloadCompressedMemoryPhoto(cached){
    let objectUrl='';
    try{
      const sourceBlob=await fetchMemoryPhotoDownloadBlob(cached),compressor=window.PoyozzImageCompression;
      if(!compressor?.compress)throw new Error('圖片壓縮功能尚未載入，請重新整理後再試。');
      const sourceExtension=(cached.photo.storage_path.split('.').pop()||'png').toLowerCase();
      const sourceType=sourceBlob.type||({'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp'})[sourceExtension]||'image/png';
      if(!['image/png','image/jpeg','image/webp'].includes(sourceType))throw new Error('圖片格式不受支援，無法壓縮下載。');
      const sourceFile=new File([sourceBlob],'poyozz-memory-source.'+sourceExtension,{type:sourceType});
      const optimized=await compressor.compress(sourceFile,{maxEdge:2048,targetBytes:500*1024,maxOutputBytes:1024*1024,minScale:.4,scaleFactor:.9,formats:[{type:'image/webp',qualities:[.92,.88,.84,.80,.76,.72]},{type:'image/jpeg',qualities:[.90,.86,.82,.78,.74],background:'#fff'}],tooLargeError:'圖片壓縮後仍超過 1 MB，請稍後重試。'});
      objectUrl=URL.createObjectURL(optimized.blob);
      const extension=optimized.mimeType==='image/jpeg'?'jpg':optimized.mimeType==='image/png'?'png':'webp';
      const link=document.createElement('a');link.href=objectUrl;link.download=memoryPhotoFilename(cached.photo)+'.'+extension;document.body.appendChild(link);link.click();link.remove();
    }catch(error){toast('下載失敗：'+(error.message||'請重新開啟相簿後再試。'));}
    finally{if(objectUrl)setTimeout(()=>URL.revokeObjectURL(objectUrl),1500);}
  }
document.addEventListener('click',event=>{
    const more=event.target.closest('[data-memory-photos-more]');
    if(!more)return;
    more.disabled=true;
    void loadAlbum(more.dataset.albumType,more.dataset.albumId,{loadMore:true});
  });
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-action="memory-photo-open"],[data-action="memory-photo-download"],[data-action="memory-photo-share"],[data-action="memory-photo-background"],[data-action="memory-photo-edit"],[data-action="memory-photo-delete"],[data-action="memory-photo-save-title"],[data-action="memory-photo-cancel-title"]');
    if(!button)return;
    const rawAction=button.dataset.action;
    const action=rawAction==='memory-photo-open-all'?'memory-photo-open':rawAction==='memory-photo-download-all'?'memory-photo-download':rawAction;
    const row=button.closest('.memory-photo-row');
    const cached=row&&urlCache.get(row);
    if(!cached){toast('相簿資料已更新，請重新開啟相簿後再試。');return;}
    if(!cached.url && action!=='memory-photo-delete'){toast('圖片檔案目前無法讀取，仍可刪除這筆相簿紀錄。');return;}
    if(button.dataset.action==='memory-photo-share'){void shareWatermarkedMemoryPhoto(cached);return;}
    if(button.dataset.action==='memory-photo-edit'){
      const row=button.closest('.memory-photo-row'),details=row?.querySelector('.memory-photo-details');if(!details)return;const photo=cached.photo;
      details.innerHTML='<div class="memory-photo-title-edit"><input class="field" maxlength="80" value="'+e(photo.caption||'')+'" aria-label="相片標題" data-memory-title-input="'+e(photo.id)+'"><button type="button" class="ghost memory-photo-icon" data-action="memory-photo-save-title" data-id="'+e(photo.id)+'" title="儲存">✓</button><button type="button" class="ghost memory-photo-icon" data-action="memory-photo-cancel-title" data-id="'+e(photo.id)+'" title="取消">✕</button></div><span class="small muted">'+e(dateLabel(photo.created_at))+'</span><span class="memory-photo-expiry">到期日：'+e(dateLabel(photo.expires_at))+'</span>';details.querySelector('input')?.focus();return;
    }
    if(button.dataset.action==='memory-photo-cancel-title'){void loadAlbum(cached.photo.chat_type,cached.photo.session_id||cached.photo.group_id);return;}
    if(button.dataset.action==='memory-photo-save-title'){
      const value=button.closest('.memory-photo-row')?.querySelector('[data-memory-title-input]')?.value.trim();if(!value){toast('請輸入相片名稱。');return;}
      const client=window.mySupabase;const {data:{user},error:authError}=await client.auth.getUser();if(authError||!user||user.id!==cached.photo.owner_id){toast('請確認登入帳號。');return;}
      const {data,error}=await client.from('chat_memory_photos').update({caption:value.slice(0,80)}).eq('id',cached.photo.id).eq('owner_id',user.id).select('id,caption').maybeSingle();
      if(error||!data){toast('標題儲存失敗：'+(error?.message||'資料庫未確認更新。'));return;}cached.photo.caption=data.caption;toast('相片名稱已更新。');void loadAlbum(cached.photo.chat_type,cached.photo.session_id||cached.photo.group_id);return;
    }
    if(button.dataset.action==='memory-photo-delete'){
      if(!confirm('刪除後不可復原哦，確認要刪除嗎?'))return;const client=window.mySupabase,uid=currentUser()?.uid,photo=cached.photo;if(!client||uid!==photo.owner_id){toast('請確認登入帳號。');return;}
      const {data:deleted,error}=await client.rpc('soft_delete_chat_memory_photo',{p_photo_id:photo.id});
      if(error){console.error('相簿刪除 RPC 失敗',error);toast('刪除失敗：'+error.message);return;}
      invalidateMemoryPhotoSignedUrl(photo.storage_path,uid);
      const {error:removeError}=await client.functions.invoke('memory-album-r2',{body:{action:'delete',photo_id:photo.id}});if(removeError)console.warn('相片已移出相簿，R2 檔案清理將由背景工作重試',removeError.message);
      invalidateMemoryPhotoSignedUrl(photo.storage_path,uid);
      if(photo.chat_type==='single'){const session=state.sessions[photo.session_id];if(session?.background==='memory-photo:'+photo.id){session.background='none';persist();}}
      else{
        const group=groupPrototype.active;
        if(group?.backgroundMemoryPhotoId===photo.id){
          group.backgroundMode='none';group.backgroundMemoryPhotoId=null;applyGroupChatBackground();
        }
        const {error:backgroundClearError}=await client.from('chat_groups')
          .update({background_mode:'none',background_memory_photo_id:null,updated_at:new Date().toISOString()})
          .eq('id',photo.group_id).eq('owner_id',uid).eq('background_mode','memory').eq('background_memory_photo_id',photo.id);
        if(backgroundClearError)console.warn('相片已刪除，但群組背景設定清理失敗',backgroundClearError.message);
      }
      toast('回憶相片已刪除。');void loadAlbum(photo.chat_type,photo.session_id||photo.group_id);return;
    }
    if(button.dataset.action==='memory-photo-background'){
      const photo=cached.photo,client=window.mySupabase,uid=currentUser()?.uid;
      if(!client||!uid||photo.owner_id!==uid){toast('請確認登入帳號與相片擁有者一致。');return;}
      try{
        if(photo.chat_type==='single'){
          const session=state.sessions[photo.session_id];
          if(!session||!session.cloudOwned||session.cloudOwnerUid!==uid){toast('這不是目前帳號擁有的已同步聊天。');return;}
          const previous=session.background;session.background='memory-photo:'+photo.id;
          if(!persist()){session.background=previous;return;}
          const synced=await saveChatSessionSafely(session);
          if(!synced){session.background=previous;persist();render();toast('背景同步失敗，已還原原設定。');return;}
          render();toast('已將這張回憶相片設為聊天背景。');
        }else{
          const group=groupPrototype.active;
          if(!group||group.id!==photo.group_id){toast('請先開啟這張照片所屬的群組。');return;}
          const {data,error}=await client.from('chat_groups').update({background_mode:'memory',background_memory_photo_id:photo.id,updated_at:new Date().toISOString()})
            .eq('id',group.id).eq('owner_id',uid).select('id').maybeSingle();
          if(error||!data)throw error||new Error('資料庫未確認群組背景已儲存。');
          group.memoryPhotos=Array.isArray(group.memoryPhotos)?group.memoryPhotos.filter(item=>item.id!==photo.id):[];group.memoryPhotos.unshift({...photo,image_url:cached.url});group.backgroundMode='memory';group.backgroundMemoryPhotoId=photo.id;render();toast('已將這張回憶相片設為群組背景。');
        }
      }catch(err){console.error('設定回憶相片背景失敗',err);toast('背景設定失敗：'+(err.message||'請稍後再試。'));}
      return;
    }
    if(action==='memory-photo-open'){
      let viewer=document.querySelector('.memory-viewer');if(viewer){viewer.remove();return;}
      viewer=document.createElement('div');viewer.className='memory-viewer';viewer.innerHTML='<img src="'+e(cached.url)+'" alt="回憶相片" data-memory-viewer-image><div class="memory-viewer-controls"><button type="button" data-action="memory-viewer-download" aria-label="下載回憶相片" title="下載">⬇</button><button type="button" data-action="memory-viewer-share" aria-label="分享回憶相片" title="分享並加上 POYOZZ 標誌"><svg class="poyozz-share-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/></svg></button><button type="button" data-action="memory-viewer-close" aria-label="關閉" title="關閉">✕</button></div>';
      viewer.addEventListener('click',ev=>{if(ev.target===viewer){viewer.remove();return;}if(ev.target.matches('[data-memory-viewer-image]'))viewer.querySelector('.memory-viewer-controls')?.classList.toggle('visible');});
      viewer.querySelector('[data-action="memory-viewer-close"]').addEventListener('click',()=>viewer.remove());viewer.querySelector('[data-action="memory-viewer-download"]').addEventListener('click',()=>downloadCompressedMemoryPhoto(cached));viewer.querySelector('[data-action="memory-viewer-share"]').addEventListener('click',()=>shareWatermarkedMemoryPhoto(cached));document.body.appendChild(viewer);return;
    }else{
      const ext=(cached.photo.storage_path.split('.').pop()||'jpg').replace(/[^a-z0-9]/gi,'')||'jpg';
      try {
        const blob=await fetchMemoryPhotoDownloadBlob(cached),objectUrl=URL.createObjectURL(blob);
        const a=document.createElement('a');a.href=objectUrl;a.download=memoryPhotoFilename(cached.photo)+'.'+ext;
        document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);
      } catch(error) { toast('下載失敗：'+(error.message||'請重新開啟相簿後再試。')); }
    }
  });

  window.PoyozzMemoryPhotoCapture?.install({setUnread:()=>{setMemoryPhotoAlbumUnread(true);void persistMemoryPhotoAlbumUnread(true);},clearUnread:clearMemoryPhotoAlbumUnread});

})();
