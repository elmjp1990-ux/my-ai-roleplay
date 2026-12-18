/* Background polling for generated memory photos. Album rendering stays in memory-album.js. */
(function installPoyozzMemoryPhotoGeneration(global) {
  'use strict';
  function create(dependencies = {}) {
    const {currentUser,getClient,pendingKey,escapeHtml:e,refreshWalletBalance,loadAlbum,toast}=dependencies;
    const memoryPhotoPendingKey=pendingKey;
  function memoryPhotoPendingCardMarkup(requestId){return '<article class="memory-photo-generating-card" data-memory-photo-pending="'+e(requestId)+'"><div class="memory-photo-generating-frame" aria-label="圖片生成中"><div class="memory-photo-generating-orbit">✦</div><div class="memory-photo-generating-spark">✧</div><strong>AI 正在繪製</strong><div class="memory-photo-generating-meter"><span data-memory-photo-progress-bar style="width:0%"></span></div><span class="memory-photo-generating-percent" data-memory-photo-progress>0%</span></div><div class="memory-photo-generating-details"><strong>正在生成回憶相片</strong><span class="small muted" data-memory-photo-stage>正在排隊，請稍候…</span><span class="small muted">完成後會自動出現在這裡</span></div></article>';}
  const activeMemoryPhotoPolls=new Map();
  if(global.document&&!global.__poyozzMemoryPhotoFailedDeleteBound){
    global.__poyozzMemoryPhotoFailedDeleteBound=true;
    global.document.addEventListener('click',event=>{
      const button=event.target.closest('[data-action="memory-photo-failed-delete"]');
      if(!button)return;
      const card=button.closest('[data-memory-photo-pending]');
      const requestId=card?.getAttribute('data-memory-photo-pending');
      const type=card?.dataset.chatType,chatId=card?.dataset.chatId,uid=currentUser()?.uid;
      if(!requestId)return;
      button.disabled=true;
      void (async()=>{
        try{
          const {data,error}=await window.mySupabase.functions.invoke('memory-album-r2',{body:{action:'delete_failed',request_id:requestId}});
          if(error||!data?.deleted)throw error||new Error(data?.error||'failed_job_delete_failed');
          if(type&&chatId&&uid){
            const key=memoryPhotoPendingKey(type,chatId,uid);
            try{
              if(global.localStorage.getItem(key)===requestId)global.localStorage.removeItem(key);
              global.localStorage.removeItem(key+':started-at');
              global.localStorage.removeItem(key+':payment-method:'+requestId);
            }catch(_){}
          }
          card.remove();
        }catch(error){
          button.disabled=false;
          toast('目前無法刪除這筆失敗紀錄，請稍後再試。');
          console.warn('刪除失敗的回憶相片工作紀錄失敗',error?.message);
        }
      })();
    });
  }
  async function watchMemoryPhotoGeneration(type,chatId,requestId,mount){
    const uid=currentUser()?.uid,key=memoryPhotoPendingKey(type,chatId,uid);if(!uid||!mount||activeMemoryPhotoPolls.has(requestId))return;
    const startedKey=key+':started-at',paymentMethodKey=key+':payment-method:'+requestId;let startedAt=0;try{startedAt=Number(localStorage.getItem(startedKey))||0;}catch(_){}if(!startedAt){startedAt=Date.now();try{localStorage.setItem(startedKey,String(startedAt));}catch(_){}}
    const pollTask=(async()=>{const client=getClient();if(!client)return;for(let poll=0;poll<225;poll++){
      if(!mount.isConnected||currentUser()?.uid!==uid)break;
      const card=mount.querySelector('[data-memory-photo-pending="'+requestId+'"]');if(!card)break;
      let statusData=null;try{const {data,error:statusError}=await client.functions.invoke('memory-album-r2',{body:{action:'status',request_id:requestId}});if(statusError){const httpStatus=Number(statusError.context?.status);let errorPayload=null;try{if(statusError.context&&typeof statusError.context.clone==='function')errorPayload=await statusError.context.clone().json();}catch(_){}if([401,403].includes(httpStatus))throw statusError;if(httpStatus===404&&errorPayload?.error==='generation_job_not_found'){try{if(localStorage.getItem(key)===requestId){localStorage.removeItem(key);localStorage.removeItem(startedKey);}localStorage.removeItem(paymentMethodKey);}catch(_){}const stage=card.querySelector('[data-memory-photo-stage]');if(stage)stage.textContent='正在同步最新生成狀態，請稍候…';await new Promise(resolve=>setTimeout(resolve,500));card.remove();await loadAlbum(type,chatId);return;}if(httpStatus===404){console.warn('回憶相片狀態服務回傳非工作不存在的 404，保留工作並重試',errorPayload?.error||'unknown_404');}else throw statusError;}else statusData=data;}catch(error){if([401,403].includes(Number(error?.context?.status))){const stage=card.querySelector('[data-memory-photo-stage]');if(stage)stage.textContent='登入狀態需要重新確認；工作仍保留，請重新登入後再開啟相簿。';break;}console.warn('回憶相片背景狀態查詢稍後重試',error?.message);}
      if(!mount.isConnected||currentUser()?.uid!==uid)break;
      if(statusData?.status==='succeeded'&&statusData?.photo?.id){
        const bar=card.querySelector('[data-memory-photo-progress-bar]'),label=card.querySelector('[data-memory-photo-progress]'),stage=card.querySelector('[data-memory-photo-stage]');if(bar)bar.style.width='100%';if(label)label.textContent='100%';if(stage)stage.textContent='生成完成，正在加入相簿…';await new Promise(resolve=>setTimeout(resolve,800));
        try{localStorage.removeItem(key);localStorage.removeItem(startedKey);localStorage.removeItem(paymentMethodKey);}catch(_){}
        card.remove();try{await refreshWalletBalance();}catch(_){}await loadAlbum(type,chatId);toast('回憶相片已生成，請在相簿中查看。');return;
      }
      if(statusData?.status==='failed'){
        let paymentMethod=statusData.payment_method||'';try{paymentMethod=paymentMethod||localStorage.getItem(paymentMethodKey)||'';}catch(_){}
        try{localStorage.removeItem(startedKey);}catch(_){}
        const rawReason=String(statusData.error_code||'生成失敗');
        const policyRejected=/image_provider_error:400:.*(filtered|content management policy|safety system)/i.test(rawReason);
        const networkFailure=/(network|fetch failed|connection|timeout|timed out|連線)/i.test(rawReason);
        const serverFailure=/(internal_server_error|server_error|5\\d\\d|service_unavailable)/i.test(rawReason);
        const modelFailure=rawReason.startsWith('image_models_exhausted:')||rawReason.startsWith('image_provider_error:');
        const reason=policyRejected?'因安全規範無法生成該圖片，請嘗試修改場景或提示詞。':networkFailure?'網路連線異常，暫時無法完成生成，請確認網路後再試。':serverFailure?'圖片生成伺服器暫時發生問題，請稍後再試。':modelFailure?'圖片模型暫時無法完成生成，請稍後再試。':'圖片生成未完成，請稍後再試；若持續發生，請聯絡客服。';
        const refundMessage=statusData.charge_status==='refunded'?(paymentMethod==='voucher'?'本次使用的 1 張圖片生成券已退還。':paymentMethod==='diamonds'?'本次使用的 20 顆鑽石已退還。':'本次使用的鑽石或圖片生成券已退還。'):'本次生成未完成，資源退款處理中，請稍後重新整理確認。';
        if(card && card.dataset){
          card.dataset.chatType=type;card.dataset.chatId=chatId;
          card.classList.add('is-failed');const frame=card.querySelector('.memory-photo-generating-frame');if(frame)frame.innerHTML='<strong>生成未完成</strong><span>✕</span>';
        }
        const details=card?.querySelector('.memory-photo-generating-details');
        if(details)details.innerHTML='<strong>生成未完成</strong><span class="small muted" data-memory-photo-stage>'+e(reason)+'</span><span class="small muted">'+e(refundMessage)+'</span>'+(statusData.charge_status==='refunded'?'<button type="button" class="button secondary" data-action="memory-photo-failed-delete">刪除</button>':'<span class="small muted">退款確認後即可刪除</span>');
        const progressLabel=card?.querySelector('[data-memory-photo-progress]'),progressBar=card?.querySelector('[data-memory-photo-progress-bar]');if(progressLabel)progressLabel.textContent='失敗';if(progressBar)progressBar.style.width='100%';try{await refreshWalletBalance();}catch(_){}return;
      }
      const elapsed=Math.max(0,Date.now()-startedAt),progress=Math.min(95,Math.floor(95*(1-Math.exp(-elapsed/180000))));
      const bar=card.querySelector('[data-memory-photo-progress-bar]'),label=card.querySelector('[data-memory-photo-progress]'),stage=card.querySelector('[data-memory-photo-stage]');if(bar)bar.style.width=progress+'%';if(label)label.textContent=progress+'%';
      if(stage)stage.textContent=statusData?.model_index===1?'正在切換備援圖片模型…':statusData?.status==='queued'?'已排入生成佇列，正在等待處理…':'正在生成圖片，請稍候…';
      await new Promise(resolve=>setTimeout(resolve,4000));
    }})();
    activeMemoryPhotoPolls.set(requestId,pollTask);try{await pollTask;}finally{activeMemoryPhotoPolls.delete(requestId);}
  }

    return Object.freeze({pendingCardMarkup:memoryPhotoPendingCardMarkup,watch:watchMemoryPhotoGeneration});
  }
  const api=Object.freeze({create});
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(global)global.PoyozzMemoryPhotoGeneration=api;
})(typeof window!=='undefined'?window:globalThis);
