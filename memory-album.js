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
  const memoryPhotoAlbumButtonSelector='[data-action="chat-overlay"][data-kind="album"]',memoryPhotoUnreadStorageKey=()=> 'poyozz-memory-photo-unread:'+String(currentUser()?.uid||'');
  function setMemoryPhotoAlbumUnread(unread=true){
    try{localStorage[unread?'setItem':'removeItem'](memoryPhotoUnreadStorageKey(),'1');}catch(_){}
    document.querySelectorAll(memoryPhotoAlbumButtonSelector).forEach(button=>{
      button.toggleAttribute('data-memory-photo-unread',unread);
      let dot=button.querySelector('.memory-photo-unread-dot'),hint=button.querySelector('.memory-photo-unread-hint');
      if(unread){
        if(!dot){dot=document.createElement('span');dot.className='memory-photo-unread-dot';dot.setAttribute('aria-hidden','true');button.appendChild(dot);}
        if(!hint){hint=document.createElement('span');hint.className='memory-photo-unread-hint';hint.textContent='前往此處確認圖片生成';button.appendChild(hint);}
      }else{dot?.remove();hint?.remove();}
    });
  }
  function clearMemoryPhotoAlbumUnread(){setMemoryPhotoAlbumUnread(false);}
  function syncMemoryPhotoAlbumUnread(){try{setMemoryPhotoAlbumUnread(localStorage.getItem(memoryPhotoUnreadStorageKey())==='1');}catch(_){setMemoryPhotoAlbumUnread(false);}}
  document.addEventListener('click',event=>{if(event.target.closest(memoryPhotoAlbumButtonSelector))clearMemoryPhotoAlbumUnread();},true);
  if(document.body&&typeof MutationObserver!=='undefined')new MutationObserver(syncMemoryPhotoAlbumUnread).observe(document.body,{childList:true,subtree:true});
  syncMemoryPhotoAlbumUnread();
  function memoryPhotoPendingCardMarkup(requestId){return '<article class="memory-photo-generating-card" data-memory-photo-pending="'+e(requestId)+'"><div class="memory-photo-generating-frame" aria-label="圖片生成中"><div class="memory-photo-generating-orbit">✦</div><div class="memory-photo-generating-spark">✧</div><strong>AI 正在繪製</strong><div class="memory-photo-generating-meter"><span data-memory-photo-progress-bar style="width:0%"></span></div><span class="memory-photo-generating-percent" data-memory-photo-progress>0%</span></div><div class="memory-photo-generating-details"><strong>正在生成回憶相片</strong><span class="small muted" data-memory-photo-stage>正在排隊，請稍候…</span><span class="small muted">完成後會自動出現在這裡</span></div></article>';}
  const activeMemoryPhotoPolls=new Map();
  async function watchMemoryPhotoGeneration(type,chatId,requestId,mount){
    const uid=currentUser()?.uid,key=memoryPhotoPendingKey(type,chatId,uid);if(!uid||!mount||activeMemoryPhotoPolls.has(requestId))return;
    const startedKey=key+':started-at';let startedAt=0;try{startedAt=Number(localStorage.getItem(startedKey))||0;}catch(_){}if(!startedAt){startedAt=Date.now();try{localStorage.setItem(startedKey,String(startedAt));}catch(_){}}
    const pollTask=(async()=>{const client=window.mySupabase;if(!client)return;for(let poll=0;poll<225;poll++){
      if(!mount.isConnected||currentUser()?.uid!==uid)break;
      const card=mount.querySelector('[data-memory-photo-pending="'+requestId+'"]');if(!card)break;
      let statusData=null;try{const {data,error:statusError}=await client.functions.invoke('memory-album-r2',{body:{action:'status',request_id:requestId}});if(statusError){if([401,403].includes(Number(statusError.context?.status)))throw statusError;if(Number(statusError.context?.status)===404){try{localStorage.removeItem(key);localStorage.removeItem(startedKey);}catch(_){}card.classList.add('is-failed');card.querySelector('[data-memory-photo-stage]').textContent='找不到這筆生成工作，請重新拍照。';return;}throw statusError;}statusData=data;}catch(error){if([401,403].includes(Number(error?.context?.status))){const stage=card.querySelector('[data-memory-photo-stage]');if(stage)stage.textContent='登入狀態需要重新確認；工作仍保留，請重新登入後再開啟相簿。';break;}console.warn('回憶相片背景狀態查詢稍後重試',error?.message);}
      if(!mount.isConnected||currentUser()?.uid!==uid)break;
      if(statusData?.status==='succeeded'&&statusData?.photo?.id){
        const bar=card.querySelector('[data-memory-photo-progress-bar]'),label=card.querySelector('[data-memory-photo-progress]'),stage=card.querySelector('[data-memory-photo-stage]');if(bar)bar.style.width='100%';if(label)label.textContent='100%';if(stage)stage.textContent='生成完成，正在加入相簿…';await new Promise(resolve=>setTimeout(resolve,800));
        try{localStorage.removeItem(key);localStorage.removeItem(startedKey);}catch(_){}
        card.remove();try{await refreshWalletBalance();}catch(_){}await loadAlbum(type,chatId);toast('回憶相片已生成，請在相簿中查看。');return;
      }
      if(statusData?.status==='failed'){
        try{localStorage.removeItem(key);localStorage.removeItem(startedKey);}catch(_){}
        const reason=statusData.error_code||'生成失敗';card.classList.add('is-failed');card.querySelector('.memory-photo-generating-frame').innerHTML='<strong>生成未完成</strong><span>✕</span>';
        card.querySelector('[data-memory-photo-stage]').textContent='生成失敗：'+reason+'；鑽石將依系統流程退還。';card.querySelector('[data-memory-photo-progress]').textContent='失敗';card.querySelector('[data-memory-photo-progress-bar]').style.width='100%';try{await refreshWalletBalance();}catch(_){}return;
      }
      const elapsed=Math.max(0,Date.now()-startedAt),progress=Math.min(95,Math.floor(95*(1-Math.exp(-elapsed/180000))));
      const bar=card.querySelector('[data-memory-photo-progress-bar]'),label=card.querySelector('[data-memory-photo-progress]'),stage=card.querySelector('[data-memory-photo-stage]');if(bar)bar.style.width=progress+'%';if(label)label.textContent=progress+'%';
      if(stage)stage.textContent=statusData?.model_index===1?'正在切換備援圖片模型…':statusData?.status==='queued'?'已排入生成佇列，正在等待處理…':'正在生成圖片，請稍候…';
      await new Promise(resolve=>setTimeout(resolve,4000));
    }})();
    activeMemoryPhotoPolls.set(requestId,pollTask);try{await pollTask;}finally{activeMemoryPhotoPolls.delete(requestId);}
  }
  async function loadAlbum(type,chatId,options={}) {const mount=$('memoryAlbumItems'),client=window.mySupabase,uid=currentUser()?.uid;if(!mount)return;if(!client||!uid){mount.innerHTML='<div class="empty">請先登入，才能查看與保存回憶相片。</div>';return;}const key=type+':'+chatId;let pager=getAlbumPageState(key);if(!options.loadMore||!pager){pager=window.PoyozzListPagination.createState('memoryPhotos',{ids:new Set()});rememberAlbumPageState(key,pager);mount.innerHTML='';}if(pager.loading||!pager.hasMore)return;const requestId=pager.beginRequest();try{const {data:{user},error:authError}=await client.auth.getUser();if(!pager.isRequestCurrent(requestId))return;if(authError||!user||user.id!==uid||currentUser()?.uid!==uid)throw new Error('登入狀態驗證失敗，請重新登入。');const pageSize=window.PoyozzListPagination?.pageSize('memoryPhotos')||10;const {data,error}=await client.from('chat_memory_photos').select('id,owner_id,chat_type,session_id,group_id,storage_path,caption,created_at,expires_at').eq('owner_id',user.id).eq('chat_type',type).eq(type==='single'?'session_id':'group_id',chatId).eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).order('id',{ascending:false}).range(pager.offset,pager.offset+pageSize-1);if(error)throw error;if(!pager.isRequestCurrent(requestId)||!mount.isConnected||currentUser()?.uid!==uid)return;const rows=(data||[]).filter(photo=>!pager.ids.has(photo.id));let signedUrls=[];try{signedUrls=await memoryPhotoSignedUrlManager.getMany(rows.map(photo=>uid+':'+photo.storage_path),{context:{uid}});}catch(signedError){console.warn('相簿簽名網址批次載入失敗',signedError?.message);}if(!pager.isRequestCurrent(requestId)||!mount.isConnected||currentUser()?.uid!==uid)return;const cards=rows.map((photo,index)=>{const imageUrl=signedUrls[index]||'';pager.ids.add(photo.id);const thumbnail=imageUrl?'<button type="button" class="memory-photo-thumb" data-action="memory-photo-open" data-id="'+e(photo.id)+'" aria-label="開啟相片"><img src="'+e(imageUrl)+'" alt="'+e(photo.caption||'回憶相片')+'" loading="lazy"></button>':'<div class="memory-photo-thumb" style="display:grid;place-items:center;color:var(--muted);font-size:11px;padding:6px;text-align:center">圖片檔案遺失<br>仍可刪除紀錄</div>';return {cached:{url:imageUrl,photo},html:'<article class="memory-photo-row">'+thumbnail+'<div class="memory-photo-details"><div class="memory-photo-title-edit"><strong>'+e(photo.caption||'回憶快照')+'</strong>'+(imageUrl?'<button type="button" class="ghost memory-photo-icon" data-action="memory-photo-edit" data-id="'+e(photo.id)+'" aria-label="修改標題" title="修改標題">✎</button>':'')+'</div><span class="small muted">'+e(dateLabel(photo.created_at))+'</span><span class="memory-photo-expiry">到期日：'+e(dateLabel(photo.expires_at))+'</span></div>'+'<div class="memory-photo-actions"><button type="button" class="ghost memory-photo-icon" data-action="memory-photo-delete" data-id="'+e(photo.id)+'" aria-label="刪除相片" title="刪除相片">🗑</button></div></article>'};});if(!pager.isRequestCurrent(requestId)||!mount.isConnected||currentUser()?.uid!==uid)return;const html=cards.map(card=>card.html).join('');if(html){mount.insertAdjacentHTML('beforeend',html);const renderedRows=mount.querySelectorAll('.memory-photo-row');cards.forEach((card,index)=>urlCache.set(renderedRows[renderedRows.length-cards.length+index],card.cached));}pager.offset+=(data||[]).length;pager.hasMore=(data||[]).length===pageSize;mount.querySelector('[data-memory-photos-more]')?.remove();if(pager.hasMore)mount.insertAdjacentHTML('beforeend','<button type="button" class="button secondary" data-memory-photos-more data-album-type="'+e(type)+'" data-album-id="'+e(chatId)+'">載入更多相片</button>');else if(!pager.ids.size)mount.innerHTML='<div class="empty">目前還沒有任何圖片哦</div>';const pendingKey=memoryPhotoPendingKey(type,chatId,uid);let pendingId='';try{pendingId=localStorage.getItem(pendingKey)||'';}catch(_){}if(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pendingId)){mount.querySelector('.empty')?.remove();if(!mount.querySelector('[data-memory-photo-pending="'+pendingId+'"]'))mount.insertAdjacentHTML('beforeend',memoryPhotoPendingCardMarkup(pendingId));void watchMemoryPhotoGeneration(type,chatId,pendingId,mount);}}catch(err){if(!pager.isRequestCurrent(requestId))return;console.error('讀取回憶相簿失敗',err);mount.querySelector('[data-memory-photos-more]')?.remove();if(!pager.ids.size)mount.innerHTML='<div class="empty">相簿讀取失敗：'+e(err.message||'請稍後重試。')+'</div>';else mount.insertAdjacentHTML('beforeend','<div class="empty">載入更多相片失敗，請稍後再試。</div>');}finally{if(pager.isRequestCurrent(requestId))pager.loading=false;}}
  async function applySingleMemoryPhotoBackground(session,panel){
    const client=window.mySupabase,uid=currentUser()?.uid;
    const match=String(session?.background||'').match(/^memory-photo:([0-9a-f-]{36})$/i);
    if(!client||!uid||!match||session.cloudOwnerUid!==uid){panel.style.setProperty('--chat-photo','none');return;}
    try{
      const {data:photo,error}=await client.from('chat_memory_photos').select('id,storage_path')
        .eq('id',match[1]).eq('owner_id',uid).eq('chat_type','single').eq('session_id',session.id)
        .eq('status','active').is('deleted_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
      if(error)throw error;
      if(!photo){session.background='none';persist();panel.style.setProperty('--chat-photo','none');return;}
      const signedUrl=await getMemoryPhotoSignedUrl(photo.storage_path);
      if(!signedUrl)throw new Error('無法取得背景圖片。');
      if(currentSession()?.id===session.id)panel.style.setProperty('--chat-photo','url('+JSON.stringify(signedUrl)+')');
    }catch(err){console.error('讀取單聊相簿背景失敗',err);panel.style.setProperty('--chat-photo','none');}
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
          '<div class="memory-photo-actions"><button type="button" class="ghost memory-photo-icon" data-action="memory-photo-download-all" aria-label="下載相片">⬇</button></div></article>'};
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
    const button=event.target.closest('[data-action="memory-photo-open-all"],[data-action="memory-photo-download-all"]');if(!button)return;
    const row=button.closest('[data-memory-all-photo]'),cached=row&&urlCache.get(row);if(!cached?.url){toast('圖片目前無法讀取。');return;}
    if(button.dataset.action==='memory-photo-download-all')void downloadCompressedMemoryPhoto(cached);
    else{
      const viewer=document.createElement('div');viewer.className='memory-viewer';viewer.innerHTML='<img src="'+e(cached.url)+'" alt="回憶相片"><div class="memory-viewer-controls visible"><button type="button" data-all-viewer-download>⬇</button><button type="button" data-all-viewer-close>✕</button></div>';
      viewer.querySelector('[data-all-viewer-close]').addEventListener('click',()=>viewer.remove());
      viewer.querySelector('[data-all-viewer-download]').addEventListener('click',()=>downloadCompressedMemoryPhoto(cached));
      viewer.addEventListener('click',ev=>{if(ev.target===viewer)viewer.remove();});document.body.appendChild(viewer);
    }
  });

  if(route.page==='conversation'&&String(currentSession()?.background||'').startsWith('memory-photo:')){
    const panel=$('view').querySelector('.chat-main');if(panel)void applySingleMemoryPhotoBackground(currentSession(),panel);
  }
  async function downloadCompressedMemoryPhoto(cached){
    let objectUrl='';
    try{
      let url=cached.url,response=await fetch(url);
      if(!response.ok){invalidateMemoryPhotoSignedUrl(cached.photo.storage_path,cached.photo.owner_id);url=await getMemoryPhotoSignedUrl(cached.photo.storage_path);if(!url)throw new Error('下載連結失效。');response=await fetch(url);}
      if(!response.ok)throw new Error('下載連結已失效，請重新開啟相簿後再試。');
      const sourceBlob=await response.blob(),compressor=window.PoyozzImageCompression;
      if(!compressor?.compress)throw new Error('圖片壓縮功能尚未載入，請重新整理後再試。');
      const sourceExtension=(cached.photo.storage_path.split('.').pop()||'png').toLowerCase();
      const sourceType=sourceBlob.type||({'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp'})[sourceExtension]||'image/png';
      if(!['image/png','image/jpeg','image/webp'].includes(sourceType))throw new Error('圖片格式不受支援，無法壓縮下載。');
      const sourceFile=new File([sourceBlob],'poyozz-memory-source.'+sourceExtension,{type:sourceType});
      const optimized=await compressor.compress(sourceFile,{maxEdge:2048,targetBytes:500*1024,maxOutputBytes:1024*1024,minScale:.4,scaleFactor:.9,formats:[{type:'image/webp',qualities:[.92,.88,.84,.80,.76,.72]},{type:'image/jpeg',qualities:[.90,.86,.82,.78,.74],background:'#fff'}],tooLargeError:'圖片壓縮後仍超過 1 MB，請稍後重試。'});
      objectUrl=URL.createObjectURL(optimized.blob);
      const extension=optimized.mimeType==='image/jpeg'?'jpg':optimized.mimeType==='image/png'?'png':'webp';
      const link=document.createElement('a');link.href=objectUrl;link.download=(cached.photo.caption||'poyozz-memory')+'.'+extension;document.body.appendChild(link);link.click();link.remove();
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
    const button=event.target.closest('[data-action="memory-photo-open"],[data-action="memory-photo-open-all"],[data-action="memory-photo-download"],[data-action="memory-photo-download-all"],[data-action="memory-photo-background"],[data-action="memory-photo-edit"],[data-action="memory-photo-delete"],[data-action="memory-photo-save-title"],[data-action="memory-photo-cancel-title"]');
    if(!button)return;
    const rawAction=button.dataset.action;
    const action=rawAction==='memory-photo-open-all'?'memory-photo-open':rawAction==='memory-photo-download-all'?'memory-photo-download':rawAction;
    const row=button.closest('.memory-photo-row');
    const cached=row&&urlCache.get(row);
    if(!cached){toast('相簿資料已更新，請重新開啟相簿後再試。');return;}
    if(!cached.url && action!=='memory-photo-delete'){toast('圖片檔案目前無法讀取，仍可刪除這筆相簿紀錄。');return;}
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
      viewer=document.createElement('div');viewer.className='memory-viewer';viewer.innerHTML='<img src="'+e(cached.url)+'" alt="回憶相片" data-memory-viewer-image><div class="memory-viewer-controls"><button type="button" data-action="memory-viewer-download" aria-label="下載回憶相片" title="下載">⬇</button><button type="button" data-action="memory-viewer-close" aria-label="關閉" title="關閉">✕</button></div>';
      viewer.addEventListener('click',ev=>{if(ev.target===viewer){viewer.remove();return;}if(ev.target.matches('[data-memory-viewer-image]'))viewer.querySelector('.memory-viewer-controls')?.classList.toggle('visible');});
      viewer.querySelector('[data-action="memory-viewer-close"]').addEventListener('click',()=>viewer.remove());viewer.querySelector('[data-action="memory-viewer-download"]').addEventListener('click',()=>downloadCompressedMemoryPhoto(cached));document.body.appendChild(viewer);return;
    }else{
      const ext=(cached.photo.storage_path.split('.').pop()||'jpg').replace(/[^a-z0-9]/gi,'')||'jpg';
      try {
        const response=await fetch(cached.url);
        if(!response.ok)throw new Error('下載連結已失效，請重新開啟相簿。');
        const blob=await response.blob(),objectUrl=URL.createObjectURL(blob);
        const a=document.createElement('a');a.href=objectUrl;a.download=(cached.photo.caption||'personax-memory')+'.'+ext;
        document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);
      } catch(error) { toast('下載失敗：'+(error.message||'請重新開啟相簿後再試。')); }
    }
  });

  function captureDialogMarkup(roles,accountAvatar,isSingle){
    const cards=roles.map((role,index)=>'<button type="button" class="memory-capture-role" data-capture-role="'+index+'" '+(isSingle?'data-fixed="true"':'')+' aria-pressed="true">'+(role.image?'<img src="'+e(role.image)+'" alt="'+e(role.name)+'">':'<span class="memory-capture-upload">＋</span>')+'<span>'+e(role.name||'角色')+'</span></button>').join('');
    const avatar=accountAvatar?'<div class="memory-capture-avatar-preview"><img src="'+e(accountAvatar)+'" alt="" aria-hidden="true"><button type="button" class="memory-capture-avatar-remove" data-capture-avatar-remove aria-label="移除頭像" title="移除頭像">×</button></div><span class="memory-capture-avatar-label">你的頭像</span>':'<label class="memory-capture-upload memory-capture-avatar-upload" for="memoryCaptureAvatarFile">＋</label><span class="memory-capture-avatar-label">上傳頭像</span>';
    return '<dialog class="memory-photo-capture-dialog" id="memoryPhotoCaptureDialog" data-chat-type="" data-chat-id=""><div class="row between"><div><h2 style="margin:0">拍照</h2><p class="small muted">將目前的畫面保留下來吧。</p></div><button type="button" data-capture-close aria-label="關閉">✕</button></div><section class="stack"><strong>目前人物</strong><div class="memory-capture-role-grid">'+cards+'</div></section><section class="stack"><strong>USER 頭像（可選）</strong><div class="memory-capture-avatar" id="memoryCaptureAvatar">'+avatar+'</div><input id="memoryCaptureAvatarFile" type="file" accept="image/png,image/jpeg,image/webp" hidden><p class="small muted">可移除或上傳不同頭像，僅用於這次拍照。</p></section><section class="stack"><strong>描述一下產生的場景</strong><label class="memory-capture-mode"><input type="radio" name="memoryCaptureMode" value="story" checked>依照現有故事段落進行產出</label><label class="memory-capture-mode"><input type="radio" name="memoryCaptureMode" value="custom">自訂場景構圖</label><textarea id="memoryCaptureDescription" maxlength="1200" placeholder="描述想要的場景、人物互動、表情、服裝與構圖…" disabled></textarea></section><p class="small muted">小提醒：圖片會保存在回憶相簿內，最多保存 90 天，請及時下載。</p><div class="memory-capture-actions"><button type="button" data-capture-close>再想想</button><button type="button" class="primary" data-action="memory-photo-generate-submit">生成　💎 20</button></div><p class="small muted" data-capture-status role="status" aria-live="polite"></p></dialog>';
  }
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-action="memory-photo-capture"]');if(!button)return;
    let roles=[];try{roles=JSON.parse(button.dataset.roles||'[]');}catch(_){}
    if(!roles.length){toast('無法讀取聊天室人物，請重新開啟聊天室。');return;}
    document.getElementById('memoryPhotoCaptureDialog')?.remove();
    let accountAvatar=button.dataset.userAvatar||'';if(!accountAvatar&&window.mySupabase&&currentUser()?.uid){const {data:profile}=await window.mySupabase.from('profiles').select('avatar_url').eq('id',currentUser().uid).maybeSingle();accountAvatar=profile?.avatar_url||'';}
    document.body.insertAdjacentHTML('beforeend',captureDialogMarkup(roles,accountAvatar,button.dataset.chatType==='single'));
    const dialog=document.getElementById('memoryPhotoCaptureDialog');dialog.dataset.chatType=button.dataset.chatType;dialog.dataset.chatId=button.dataset.chatId;dialog.dataset.roles=JSON.stringify(roles);
    dialog.dataset.pendingKey='poyozz-memory-photo-pending:'+String(currentUser()?.uid||'')+':'+dialog.dataset.chatType+':'+dialog.dataset.chatId;
    const pendingRequestId=(()=>{try{return localStorage.getItem(dialog.dataset.pendingKey)||'';}catch(_){return '';}})();
    if(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pendingRequestId)){
      dialog.dataset.generationRequestId=pendingRequestId;
      dialog.querySelector('[data-action="memory-photo-generate-submit"]').textContent='查詢生成狀態';
      dialog.querySelector('[data-capture-status]').textContent='這個聊天室已有一筆拍照工作，請繼續查詢原工作；目前表單選項不會改變已送出的內容。';
      dialog.querySelectorAll('[data-capture-role],#memoryCaptureAvatarFile,[data-capture-avatar-remove],input[name="memoryCaptureMode"],#memoryCaptureDescription').forEach(node=>node.disabled=true);
    }else if(pendingRequestId){try{localStorage.removeItem(dialog.dataset.pendingKey);}catch(_){}}
    dialog.showModal();
    dialog.querySelectorAll('[data-capture-close]').forEach(node=>node.addEventListener('click',()=>dialog.close()));
    dialog.querySelectorAll('[data-capture-role]').forEach(node=>node.addEventListener('click',()=>{if(node.dataset.fixed==='true')return;const off=node.classList.toggle('is-muted');node.setAttribute('aria-pressed',String(!off));}));
    dialog.querySelectorAll('input[name="memoryCaptureMode"]').forEach(node=>node.addEventListener('change',()=>{const custom=dialog.querySelector('[name="memoryCaptureMode"]:checked')?.value==='custom';dialog.querySelector('#memoryCaptureDescription').disabled=!custom;}));
    const clearCapturePreview=()=>{const previous=dialog.dataset.capturePreviewUrl;if(previous){URL.revokeObjectURL(previous);delete dialog.dataset.capturePreviewUrl;}};
    const bindRemove=()=>dialog.querySelector('[data-capture-avatar-remove]')?.addEventListener('click',()=>{clearCapturePreview();dialog.querySelector('#memoryCaptureAvatar').innerHTML='<label class="memory-capture-upload memory-capture-avatar-upload" for="memoryCaptureAvatarFile">＋</label><span class="memory-capture-avatar-label">上傳頭像</span>';dialog.querySelector('#memoryCaptureAvatarFile').value='';});
    dialog.addEventListener('close',clearCapturePreview,{once:true});
    bindRemove();
    dialog.querySelector('#memoryCaptureAvatarFile')?.addEventListener('change',ev=>{const file=ev.target.files?.[0];if(!file)return;if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>2*1024*1024){toast('頭像參考圖請使用 PNG、JPG 或 WebP，且原始檔不可超過 2 MB，系統會自動壓縮至 700 KB 內再提供給 AI。');ev.target.value='';return;}clearCapturePreview();const url=URL.createObjectURL(file);dialog.dataset.capturePreviewUrl=url;dialog.querySelector('#memoryCaptureAvatar').innerHTML='<div class="memory-capture-avatar-preview"><img src="'+url+'" alt="" aria-hidden="true"><button type="button" class="memory-capture-avatar-remove" data-capture-avatar-remove aria-label="移除頭像" title="移除頭像">×</button></div><span class="memory-capture-avatar-label">這次使用的頭像</span>';bindRemove();});
  });
  function setPendingMemoryPhotoRequest(dialog,requestId){
    dialog.dataset.generationRequestId=requestId;
    try{if(dialog.dataset.pendingKey)localStorage.setItem(dialog.dataset.pendingKey,requestId);}catch(_){}
    dialog.querySelectorAll('[data-capture-role],#memoryCaptureAvatarFile,[data-capture-avatar-remove],input[name="memoryCaptureMode"],#memoryCaptureDescription').forEach(node=>node.disabled=true);
  }
  function clearPendingMemoryPhotoRequest(dialog){
    dialog.dataset.generationRequestId='';
    try{if(dialog.dataset.pendingKey)localStorage.removeItem(dialog.dataset.pendingKey);}catch(_){}
    dialog.querySelectorAll('[data-capture-role],#memoryCaptureAvatarFile,[data-capture-avatar-remove],input[name="memoryCaptureMode"]').forEach(node=>node.disabled=false);
    const custom=dialog.querySelector('[name="memoryCaptureMode"]:checked')?.value==='custom';
    const description=dialog.querySelector('#memoryCaptureDescription');if(description)description.disabled=!custom;
  }
  async function readCaptureReference(dialog){
    const file=dialog.querySelector('#memoryCaptureAvatarFile')?.files?.[0];
    if(file){const compressor=window.PoyozzImageCompression;if(!compressor?.compress)throw new Error('圖片壓縮功能尚未載入，請重新整理後再試。');const optimized=await compressor.compress(file,{maxEdge:1024,targetBytes:700*1024,maxOutputBytes:700*1024,minScale:.2,scaleFactor:.8,formats:[{type:'image/webp',qualities:[.86,.80,.74,.68,.62,.56,.50,.44,.38,.32,.26,.20]},{type:'image/jpeg',qualities:[.86,.80,.74,.68,.62,.56,.50,.44,.38,.32,.26,.20],background:'#fff'}],tooLargeError:'圖片已嘗試降低尺寸與品質，但仍無法壓縮至 700 KB，請換一張圖片或重新截圖。'});return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(new Error('頭像讀取失敗'));reader.readAsDataURL(optimized.blob);});}
    const image=dialog.querySelector('#memoryCaptureAvatar img');
    return image?.src||'';
  }
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-action="memory-photo-generate-submit"]');if(!button)return;
    const dialog=button.closest('#memoryPhotoCaptureDialog');if(!dialog||button.disabled)return;
    const type=dialog.dataset.chatType,chatId=dialog.dataset.chatId,client=window.mySupabase,uid=currentUser()?.uid;
    const selected=[...dialog.querySelectorAll('[data-capture-role][aria-pressed="true"]')].map(node=>Number(node.dataset.captureRole)).filter(Number.isInteger);
    const roles=JSON.parse(dialog.dataset.roles||'[]');
    const mode=dialog.querySelector('[name="memoryCaptureMode"]:checked')?.value||'story';
    const customScene=mode==='custom'?dialog.querySelector('#memoryCaptureDescription').value.trim():'';
    const requestId=dialog.dataset.generationRequestId||'';
    if(!requestId&&!selected.length){toast('請至少選擇一位要入鏡的角色。');return;}
    if(!requestId&&mode==='custom'&&!customScene){toast('請先描述想要的場景構圖。');return;}
    if(!client||!uid||!chatId){toast('請先登入並開啟有效的聊天。');return;}
    // Close the capture surface before compression or network work so the UI responds instantly.
    dialog.close();
    let reference='';if(!requestId){try{reference=await readCaptureReference(dialog);}catch(error){toast(error.message);return;}}
    const selectedIds=selected.map(index=>roles[index]?.id).filter(Boolean);
    if(!requestId&&selectedIds.length!==selected.length){toast('人物資料不完整，請重新開啟拍照視窗。');return;}
    button.disabled=true;button.textContent='正在送出…';dialog.querySelector('[data-capture-status]').textContent='正在建立圖片生成工作。';
    try{
      let activeRequestId=requestId;
      if(!activeRequestId){
        activeRequestId=crypto.randomUUID();setPendingMemoryPhotoRequest(dialog,activeRequestId);
        const {data:startData,error:startError}=await client.functions.invoke('memory-album-r2',{body:{action:'start',chat_type:type,chat_id:chatId,request_id:activeRequestId,selected_character_ids:selectedIds,custom_scene:customScene,user_reference:reference}});
        if(startError){if([400,402,403,404].includes(Number(startError.context?.status)))clearPendingMemoryPhotoRequest(dialog);throw startError;}
        if(!startData?.request_id||!['queued','processing','succeeded'].includes(startData.status)){clearPendingMemoryPhotoRequest(dialog);throw new Error(startData?.error||'無法建立圖片生成工作。');}
        const pendingKey=memoryPhotoPendingKey(type,chatId,uid);try{localStorage.setItem(pendingKey+':started-at',String(Date.now()));}catch(_){}
      }
      setMemoryPhotoAlbumUnread();
      void refreshWalletBalance().catch(walletRefreshError=>console.warn('已保留拍照鑽石，錢包畫面稍後更新',walletRefreshError));
    }catch(error){
      console.error('AI 回憶相片生成工作建立失敗',error);let rawMessage=error?.context?.json?.error||error?.message||'';
      if(typeof error?.context?.json==='function'){try{const payload=await error.context.json();rawMessage=payload?.error||rawMessage;}catch(_){}}
      try{await refreshWalletBalance();}catch(walletRefreshError){console.warn('拍照後錢包餘額同步稍後重試',walletRefreshError);}
      const message=rawMessage==='unauthorized'?'登入狀態需要重新確認，請重新登入後再試。':rawMessage==='account_deletion_pending'?'帳號刪除程序進行中，目前無法拍照。':rawMessage.includes('insufficient')?'鑽石不足，請先儲值。':rawMessage.includes('not_enough_story_context')?'目前故事內容還不夠，請先進行幾輪對話再拍照。':rawMessage||'建立生成工作失敗，請稍後再試。';
      toast(message);
    }finally{if(button.isConnected){button.disabled=false;button.textContent=dialog.dataset.generationRequestId?'前往相簿查看進度':'生成　💎 20';}}
  });

})();
