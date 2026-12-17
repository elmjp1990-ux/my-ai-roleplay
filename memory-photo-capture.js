(function(global){
  'use strict';
  function install({setUnread=()=>{},clearUnread=()=>{}}={}){
    const memoryPhotoPendingKey=(type,chatId,uid)=>'poyozz-memory-photo-pending:'+String(uid||'')+':'+type+':'+chatId;
      function captureDialogMarkup(roles,accountAvatar,isSingle,voucherCount=0){
        const cards=roles.map((role,index)=>'<button type="button" class="memory-capture-role" data-capture-role="'+index+'" '+(isSingle?'data-fixed="true"':'')+' aria-pressed="true">'+(role.image?'<img src="'+e(role.image)+'" alt="'+e(role.name)+'">':'<span class="memory-capture-upload">＋</span>')+'<span>'+e(role.name||'角色')+'</span></button>').join('');
        const avatar=accountAvatar?'<div class="memory-capture-avatar-preview"><img src="'+e(accountAvatar)+'" alt="" aria-hidden="true"><button type="button" class="memory-capture-avatar-remove" data-capture-avatar-remove aria-label="移除頭像" title="移除頭像">×</button></div><span class="memory-capture-avatar-label">你的頭像</span>':'<label class="memory-capture-upload memory-capture-avatar-upload" for="memoryCaptureAvatarFile">＋</label><span class="memory-capture-avatar-label">上傳頭像</span>';
        return '<dialog class="memory-photo-capture-dialog" id="memoryPhotoCaptureDialog" data-chat-type="" data-chat-id=""><div class="row between"><div><h2 style="margin:0">拍照</h2><p class="small muted">將目前的畫面保留下來吧。</p></div><button type="button" data-capture-close aria-label="關閉">✕</button></div><section class="stack"><strong>目前人物</strong><div class="memory-capture-role-grid">'+cards+'</div></section><section class="stack"><strong>USER 頭像（可選）</strong><div class="memory-capture-avatar" id="memoryCaptureAvatar">'+avatar+'</div><input id="memoryCaptureAvatarFile" type="file" accept="image/png,image/jpeg,image/webp" hidden><p class="small muted">可移除或上傳不同頭像，僅用於這次拍照。</p></section><section class="stack"><strong>描述一下產生的場景</strong><label class="memory-capture-mode"><input type="radio" name="memoryCaptureMode" value="story" checked>依照現有故事段落進行產出</label><label class="memory-capture-mode"><input type="radio" name="memoryCaptureMode" value="custom">自訂場景構圖</label><textarea id="memoryCaptureDescription" maxlength="1200" placeholder="描述想要的場景、人物互動、表情、服裝與構圖…" disabled></textarea></section><p class="small muted">有圖片生成券會優先使用圖片生成券，無券時才會消耗鑽石。</p><p class="small muted">小提醒：圖片會保存在回憶相簿內，最多保存 90 天，請及時下載。</p><div class="memory-capture-actions"><button type="button" data-capture-close>再想想</button><button type="button" class="primary" data-action="memory-photo-generate-submit">'+(Number(voucherCount)>0?'生成　🎟️ 1 / 擁有 '+Math.max(0,Number(voucherCount)||0):'生成　💎 20')+'</button></div><p class="small muted" data-capture-status role="status" aria-live="polite"></p></dialog>';
      }
      document.addEventListener('click',async event=>{
        const button=event.target.closest('[data-action="memory-photo-capture"]');if(!button)return;
        let roles=[];try{roles=JSON.parse(button.dataset.roles||'[]');}catch(_){}
        if(!roles.length){toast('無法讀取聊天室人物，請重新開啟聊天室。');return;}
        document.getElementById('memoryPhotoCaptureDialog')?.remove();
        let accountAvatar=button.dataset.userAvatar||'';if(!accountAvatar&&window.mySupabase&&currentUser()?.uid){const {data:profile}=await window.mySupabase.from('profiles').select('avatar_url').eq('id',currentUser().uid).maybeSingle();accountAvatar=profile?.avatar_url||'';}
        document.body.insertAdjacentHTML('beforeend',captureDialogMarkup(roles,accountAvatar,button.dataset.chatType==='single',Number(currentUser()?.imageGenerationVouchers||0)));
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
        const captureStatus=dialog.querySelector('[data-capture-status]');
        const showCaptureValidation=(message,target)=>{if(captureStatus){captureStatus.textContent=message;captureStatus.classList.add('is-validation-error');captureStatus.setAttribute('role','alert');captureStatus.setAttribute('aria-live','assertive');captureStatus.hidden=false;}target?.focus();captureStatus?.scrollIntoView({block:'nearest',behavior:'smooth'});};
        if(captureStatus){captureStatus.textContent='';captureStatus.classList.remove('is-validation-error');captureStatus.setAttribute('role','status');captureStatus.setAttribute('aria-live','polite');}
        if(!requestId&&!selected.length){showCaptureValidation('請至少選擇一位要入鏡的角色。',dialog.querySelector('[data-capture-role]'));return;}
        if(!requestId&&mode==='custom'&&!customScene){showCaptureValidation('請先描述想要的場景構圖，再開始生成。',dialog.querySelector('#memoryCaptureDescription'));return;}
        if(!client||!uid||!chatId){toast('請先登入並開啟有效的聊天。');return;}
        const selectedIds=selected.map(index=>roles[index]?.id).filter(Boolean);
        if(!requestId&&selectedIds.length!==selected.length){toast('人物資料不完整，請重新開啟拍照視窗。');return;}
        // Show the album cue immediately on the user's confirmed Generate click,
        // before image compression or any network request can introduce latency.
        setUnread();
        dialog.close();
        let reference='';if(!requestId){try{reference=await readCaptureReference(dialog);}catch(error){clearUnread();toast(error.message);return;}}
        button.disabled=true;button.textContent='正在送出…';dialog.querySelector('[data-capture-status]').textContent='正在建立圖片生成工作。';
        try{
          let activeRequestId=requestId,startData=null;
          if(!activeRequestId){
            activeRequestId=crypto.randomUUID();setPendingMemoryPhotoRequest(dialog,activeRequestId);
            const {data,error:startError}=await client.functions.invoke('memory-album-r2',{body:{action:'start',chat_type:type,chat_id:chatId,request_id:activeRequestId,selected_character_ids:selectedIds,custom_scene:customScene,user_reference:reference}});
            startData=data;
            if(startError){if([400,402,403,404].includes(Number(startError.context?.status)))clearPendingMemoryPhotoRequest(dialog);throw startError;}
            if(!startData?.request_id||!['queued','processing','succeeded'].includes(startData.status)){clearPendingMemoryPhotoRequest(dialog);throw new Error(startData?.error||'無法建立圖片生成工作。');}
            const pendingKey=memoryPhotoPendingKey(type,chatId,uid);try{localStorage.setItem(pendingKey+':started-at',String(Date.now()));if(['voucher','diamonds'].includes(startData.payment_method))localStorage.setItem(pendingKey+':payment-method:'+activeRequestId,startData.payment_method);}catch(_){}
          }
          void refreshWalletBalance().catch(walletRefreshError=>console.warn('拍照扣款後錢包畫面稍後更新',walletRefreshError));
        }catch(error){
          // Keep the cue for an ambiguous transport failure when the request ID
          // remains pending; the server may already have accepted and charged it.
          if(!dialog.dataset.generationRequestId)clearUnread();
          console.error('AI 回憶相片生成工作建立失敗',error);let rawMessage=error?.context?.json?.error||error?.message||'';
          if(typeof error?.context?.json==='function'){try{const payload=await error.context.json();rawMessage=payload?.error||rawMessage;}catch(_){}}
          try{await refreshWalletBalance();}catch(walletRefreshError){console.warn('拍照後錢包餘額同步稍後重試',walletRefreshError);}
          const message=rawMessage==='unauthorized'?'登入狀態需要重新確認，請重新登入後再試。':rawMessage==='account_deletion_pending'?'帳號刪除程序進行中，目前無法拍照。':rawMessage.includes('insufficient')?'目前沒有圖片生成券，且鑽石不足，請先儲值或取得圖片生成券。':rawMessage.includes('not_enough_story_context')?'目前故事內容還不夠，請先進行幾輪對話再拍照。':rawMessage||'建立生成工作失敗，請稍後再試。';
          toast(message);
        }finally{if(button.isConnected){button.disabled=false;button.textContent=dialog.dataset.generationRequestId?'前往相簿查看進度':(Number(currentUser()?.imageGenerationVouchers||0)>0?'生成　🎟️ 1 / 擁有 '+Math.max(0,Number(currentUser()?.imageGenerationVouchers)||0):'生成　💎 20');}}
      });
  }
  global.PoyozzMemoryPhotoCapture={install};
})(window);
