/* Character avatar video compression, visibility-aware loading and lifecycle. */
async function compressCharacterAvatarVideo(file){
  if(!file||!['video/mp4','video/webm','video/quicktime'].includes(file.type))throw new Error('影片格式僅支援 MP4、WebM 或 MOV。');
  if(file.size>15*1024*1024)throw new Error('影片原始檔不可超過 15 MB。');
  const sourceUrl=URL.createObjectURL(file);
  const video=document.createElement('video');
  video.muted=true;video.defaultMuted=true;video.playsInline=true;video.preload='metadata';
  let stream=null,recorder=null,frameId=0,timeoutId=0;
  try{
    video.src=sourceUrl;
    const metadata=await new Promise((resolve,reject)=>{
      video.onloadedmetadata=()=>resolve({duration:video.duration,width:video.videoWidth,height:video.videoHeight});
      video.onerror=()=>reject(new Error('無法讀取影片，請確認檔案格式。'));
    });
    if(!Number.isFinite(metadata.duration)||metadata.duration<=0||metadata.duration>10)throw new Error('影片長度需在 10 秒內。');
    if(!metadata.width||!metadata.height)throw new Error('影片尺寸無效，請重新選擇。');
    const maxEdge=Math.max(metadata.width,metadata.height);
    // Small, already web-ready clips do not need a lossy second encode.
    if(file.size<=1536*1024&&maxEdge<=960)return file;
    if(typeof MediaRecorder==='undefined'||typeof MediaRecorder.isTypeSupported!=='function'||typeof HTMLCanvasElement.prototype.captureStream!=='function'){
      throw new Error('目前瀏覽器不支援影片自動壓縮；請先將影片轉為 960px 以下、2 MB 內的 MP4 或 WebM 再上傳。');
    }
    const mimeType=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/mp4']
      .find(type=>MediaRecorder.isTypeSupported(type));
    if(!mimeType)throw new Error('目前瀏覽器沒有可用的影片壓縮格式；請先轉為 960px 以下、2 MB 內的 MP4 或 WebM。');
    const scale=Math.min(1,960/maxEdge);
    const width=Math.max(2,Math.round(metadata.width*scale/2)*2);
    const height=Math.max(2,Math.round(metadata.height*scale/2)*2);
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw new Error('目前裝置無法建立影片壓縮畫面。');
    ctx.fillStyle='#000';ctx.fillRect(0,0,width,height);
    stream=canvas.captureStream(24);
    // Character-card videos are always muted by the player; encode only the
    // visual track instead of uploading audio that the product never plays.
    recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:650000});
    const chunks=[];
    const finished=new Promise((resolve,reject)=>{
      recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
      recorder.onerror=()=>reject(new Error('影片壓縮失敗，請重新選擇影片。'));
      recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||mimeType}));
    });
    const stop=()=>{if(recorder&&recorder.state!=='inactive')recorder.stop();};
    const drawFrame=()=>{
      if(video.readyState>=2)ctx.drawImage(video,0,0,width,height);
      if(!video.ended&&recorder.state==='recording')frameId=requestAnimationFrame(drawFrame);
    };
    video.addEventListener('ended',stop,{once:true});
    recorder.start(250);
    await video.play();
    drawFrame();
    timeoutId=setTimeout(()=>stop(),Math.ceil((metadata.duration+3)*1000));
    const blob=await finished;
    if(!blob.size)throw new Error('影片壓縮沒有產生有效檔案。');
    if(blob.size>2*1024*1024)throw new Error('影片壓縮後仍超過 2 MB，請改用較短或較低解析度的影片。');
    if(blob.size>=file.size)throw new Error('影片原檔已比壓縮結果更小，請改用 2 MB 以下、960px 以下的影片。');
    const type=blob.type.split(';')[0];
    const extension=type==='video/mp4'?'mp4':type==='video/webm'?'webm':'';
    if(!extension)throw new Error('瀏覽器輸出的影片格式不受支援。');
    return new File([blob],(file.name.replace(/\.[^.]+$/,'')||'character-video')+'.'+extension,{type,lastModified:Date.now()});
  }finally{
    if(timeoutId)clearTimeout(timeoutId);
    if(frameId)cancelAnimationFrame(frameId);
    if(recorder&&recorder.state!=='inactive'){try{recorder.stop();}catch(_){}}
    video.pause();video.removeAttribute('src');video.load();
    if(stream)stream.getTracks().forEach(track=>track.stop());
    URL.revokeObjectURL(sourceUrl);
  }
}
async function uploadCharacterAvatarVideo(file,userId,characterId){
  const client=window.mySupabase;
  if(!client||!userId||!characterId)throw new Error('請先登入再上傳角色影片。');
  if(file.size>15*1024*1024)throw new Error('影片不可超過 15 MB。');
  const optimized=await compressCharacterAvatarVideo(file);
  if(optimized.size>2*1024*1024)throw new Error('角色影片壓縮後不可超過 2 MB。');
  const ext=({'video/mp4':'mp4','video/webm':'webm'})[optimized.type];
  if(!ext)throw new Error('影片壓縮格式僅支援 MP4 或 WebM。');
  const path=userId+'/'+characterId+'/'+id()+'.'+ext;
  const {error}=await client.storage.from('character-avatar-videos').upload(path,optimized,{upsert:false,contentType:optimized.type,cacheControl:'3600'});
  if(error)throw new Error('角色影片上傳失敗：'+error.message);
  return path;
}
// Visible character videos share the same bounded cache and in-flight deduplication.
const characterVideoSignedUrlManager=window.PoyozzSignedUrlManager.create({
  cacheTtlMs:270000,refreshSkewMs:30000,maxEntries:100,
  createSignedUrl:async path=>{
    const {data,error}=await window.mySupabase.storage.from('character-avatar-videos').createSignedUrl(path,300);
    if(error||!data?.signedUrl)throw new Error(error?.message||'無法取得角色影片網址');
    return data.signedUrl;
  }
});
let characterVideoObserver = null;
const characterVideoLoaders = new WeakMap();
const characterVideoVisibilityTimers = new WeakMap();
const CHARACTER_VIDEO_VISIBILITY_DELAY_MS = 500;
function clearCharacterVideoVisibilityTimer(video){
  const timer=characterVideoVisibilityTimers.get(video);
  if(timer!=null){
    clearTimeout(timer);
    characterVideoVisibilityTimers.delete(video);
  }
}
function isCharacterVideoMeaningfullyVisible(video){
  if(!video)return false;
  const rect=video.getBoundingClientRect();
  const width=Math.max(0,Math.min(rect.right,window.innerWidth)-Math.max(rect.left,0));
  const height=Math.max(0,Math.min(rect.bottom,window.innerHeight)-Math.max(rect.top,0));
  const totalArea=Math.max(1,rect.width*rect.height);
  return (width*height)/totalArea>=0.35;
}
function scheduleCharacterVideoLoad(video){
  if(!video||video.dataset.videoHydrated==='true'||video.dataset.videoHydrated==='loading'||characterVideoVisibilityTimers.has(video))return;
  video.dataset.videoVisibilityEligible='true';
  const timer=setTimeout(()=>{
    characterVideoVisibilityTimers.delete(video);
    if(!video.isConnected||document.hidden||video.dataset.videoVisibilityEligible!=='true'
      ||!isCharacterVideoMeaningfullyVisible(video))return;
    const load=characterVideoLoaders.get(video);
    if(load)void load();
  },CHARACTER_VIDEO_VISIBILITY_DELAY_MS);
  characterVideoVisibilityTimers.set(video,timer);
}
async function getCharacterVideoSignedUrl(path){
  return characterVideoSignedUrlManager.get(path);
}
function pauseCharacterVideo(video){
  if(!video)return;
  // Pause playback without changing preload or detaching src. Changing preload
  // while a media resource is attached can restart its fetch from byte zero.
  video.pause();
}
function releaseCharacterVideo(video){
  if(!video)return;
  clearCharacterVideoVisibilityTimer(video);
  video.dataset.videoVisibilityEligible='false';
  // Release the resource only when the page is leaving, not during ordinary scrolling.
  video.pause();
  video.removeAttribute('src');
  video.preload='none';
  video.load();
  video.dataset.videoHydrated='false';
  video.dataset.videoObservePending='false';
}
function hydrateCharacterVideo(video){
  const path=video?.dataset?.characterVideo;
  if(!path||!window.mySupabase||video.dataset.videoFailed==='true'||video.dataset.videoHydrated==='true'||video.dataset.videoHydrated==='loading'||video.dataset.videoObservePending==='true')return;
  // 列表中的影片只在實際可視範圍內取得 Signed URL 並下載。
  video.controls=false;
  video.removeAttribute('controls');
  video.muted=true;
  video.defaultMuted=true;
  video.volume=0;
  video.preload='none';
  video.removeAttribute('autoplay');
  if(video.dataset.muteLock!=='true'){
    video.dataset.muteLock='true';
    video.addEventListener('volumechange',()=>{
      if(!video.muted||video.volume!==0){video.muted=true;video.volume=0;}
    });
  }
  if(video.dataset.videoErrorHandler!=='true'){
    video.dataset.videoErrorHandler='true';
    video.addEventListener('error',()=>{
      // 不在錯誤事件中自動重試，避免壞檔或網路錯誤形成請求迴圈。
      pauseCharacterVideo(video);
      video.dataset.videoFailed='true';
    });
  }
  const load=async()=>{
    if(video.dataset.videoHydrated==='true'||video.dataset.videoHydrated==='loading'||!video.isConnected)return;
    video.dataset.videoObservePending='false';
    video.dataset.videoHydrated='loading';
    try{
      const signedUrl=await getCharacterVideoSignedUrl(path);
      // A slow signing request must not attach a media URL after the user has left
      // the 35% visibility threshold or switched tabs while it was pending.
      if(!video.isConnected||document.hidden||video.dataset.videoVisibilityEligible!=='true'
        ||!isCharacterVideoMeaningfullyVisible(video)){
        video.dataset.videoHydrated='false';
        return;
      }
      // Set preload before src. Assigning src starts media loading automatically;
      // calling load() again here restarts the same full-range MP4 request.
      video.preload='metadata';
      video.src=signedUrl;
      video.dataset.videoHydrated='true';
      video.play().catch(()=>{});
    }catch(error){
      video.dataset.videoHydrated='false';
      console.warn('角色影片載入失敗',error);
    }
  };
  characterVideoLoaders.set(video,load);
  if('IntersectionObserver' in window){
    if(!characterVideoObserver)characterVideoObserver=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const target=entry.target;
        if(!target?.isConnected)continue;
        // Start only when a meaningful portion of the card is visible.
        // Pause as soon as it becomes mostly off-screen; keep src attached to avoid
        // forcing a fresh media request when the user scrolls back.
        if(entry.isIntersecting&&!document.hidden&&entry.intersectionRatio>=0.35){
          target.dataset.videoVisibilityEligible='true';
          if(target.dataset.videoHydrated==='true'){if(target.paused)target.play().catch(()=>{});}
          else scheduleCharacterVideoLoad(target);
        }else{
          target.dataset.videoVisibilityEligible='false';
          clearCharacterVideoVisibilityTimer(target);
          if(target.dataset.videoHydrated==='true'&&entry.intersectionRatio<0.15){
            pauseCharacterVideo(target);
          }
        }
      }
    },{rootMargin:'0px',threshold:[0,0.15,0.35]});
    video.dataset.videoObservePending='true';
    characterVideoObserver.observe(video);
  }else if(!document.hidden&&isCharacterVideoMeaningfullyVisible(video)){
    scheduleCharacterVideoLoad(video);
  }
}
// Stop all character media when the tab is backgrounded. Re-observe on return so
// only clips actually inside the viewport are fetched and played again.
document.addEventListener('visibilitychange',()=>{
  const videos=document.querySelectorAll('video[data-character-video]');
  if(document.hidden){
    videos.forEach(video=>{
      video.dataset.videoVisibilityEligible='false';
      clearCharacterVideoVisibilityTimer(video);
      pauseCharacterVideo(video);
    });
  }else{
    videos.forEach(video=>{
      if(characterVideoObserver){
        characterVideoObserver.unobserve(video);
        characterVideoObserver.observe(video);
      }
    });
  }
});
window.addEventListener('pagehide',()=>{
  document.querySelectorAll('video[data-character-video]').forEach(releaseCharacterVideo);
});
// pagehide may enter the browser back-forward cache instead of destroying the document.
// Re-arm lazy loading on restore because pagehide deliberately detached every media src.
window.addEventListener('pageshow',()=>{
  document.querySelectorAll('video[data-character-video]').forEach(video=>{
    characterVideoObserver?.unobserve(video);
    video.dataset.videoObservePending='false';
    void hydrateCharacterVideo(video);
  });
});
