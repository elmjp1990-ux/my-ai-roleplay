/* POYOZZ Story Phone renderer. The app shell owns state and service dependencies. */
(function installPoyozzPhoneModal(global) {
  'use strict';

  async function renderPhoneModal(dependencies) {
    const { ensurePoyozzPhoneStyles, toast, route, currentSession, groupPrototype, currentUser, state, sessionCharacter, replaceRoleplayVariables, isUuid, storyPhoneRuntimeCache, loadGroupMemorySummaries, countChars, normalizeStoryMemorySummaryText, groupMemorySummaryErrors, memorySize, formatStoryWorldTime, e, closePhoneModalWithButton, ensurePhoneModalHistoryGuard } = dependencies;

  if (!await ensurePoyozzPhoneStyles()) {
    toast('手機樣式載入失敗，請重新開啟手機。');
    return;
  }
  document.querySelectorAll('.phone-modal-backdrop').forEach(node=>node.remove());
  const isGroup=route.page==='group',session=isGroup?null:currentSession(),group=isGroup?groupPrototype.active:null;
  if(isGroup&&!group){toast('請先開啟群組聊天。');return;} if(!isGroup&&!session){toast('請先開啟聊天。');return;}
  const uid=currentUser()?.uid||'guest',ownerId=isGroup?(group.id||route.id):(session.id||route.id);
  const storageKey='personax-phone-state-v1:'+uid+':'+ownerId;
  let phoneState={selectedCharacterId:''};
  try {const saved=JSON.parse(localStorage.getItem(storageKey)||'{}');if(saved&&typeof saved==='object')phoneState={...saved};}catch(_){}
  const savePhoneState=()=>{try{localStorage.setItem(storageKey,JSON.stringify(phoneState));}catch(_){}};
  let members=isGroup?(Array.isArray(group.members)?group.members:[]).map(member=>{
    const characterId=member.characterId||member.character_id||member.id;
    const found=state.characters.find(item=>String(item.id)===String(characterId));
    const visibleFound=member.useSnapshotForNonAuthor||!found||found.visibility!=='public'||Boolean(found.deleted_at)?null:found;
    const memberPhoneSettings=member.phoneSettings||member.phone_settings||{};
    const foundPhoneSettings=visibleFound?.phoneSettings||visibleFound?.phone_settings||{};
    const phoneSettings=Object.keys(memberPhoneSettings).length?memberPhoneSettings:foundPhoneSettings;
    const memberNotices=Array.isArray(member.phoneNotifications)?member.phoneNotifications:[];
    const phoneNotifications=memberNotices;
    return {...member,...(visibleFound||{}),id:characterId,name:visibleFound?.name||member.name||'角色',phoneSettings,phoneNotifications};
  }):[];
  let groupPhoneReadError='';
  if(isGroup&&window.mySupabase&&isUuid(group.id)){
    try{
      const client=window.mySupabase;
      const {data:{user},error:authError}=await client.auth.getUser();
      if(authError||!user||user.id!==uid)throw new Error('登入狀態已變更，請重新開啟群組。');
      // Existing conversations follow live settings only while the character remains
      // public. Once hidden, private, unpublished, or deleted, every participant
      // (including the author) keeps the session's frozen snapshot.
      const memberIds=members.map(member=>String(member.id||member.characterId||member.character_id||'')).filter(isUuid);
      if(memberIds.length){
        const liveResult=await client.from('characters')
          .select('id,author_id,name,phone_settings,visibility,deleted_at')
          .in('id',memberIds);
        if(!liveResult.error){
          const liveById=new Map((Array.isArray(liveResult.data)?liveResult.data:[]).map(row=>[String(row.id),row]));
          members=members.map(member=>{
            const live=liveById.get(String(member.id||member.characterId||member.character_id||''));
            const canUseLive=live&&!live.deleted_at&&live.visibility==='public';
            return canUseLive?{...member,name:live.name||member.name,phoneSettings:live.phone_settings||{}}:member;
          });
        }
      }
      const {data,error}=await client.from('chat_group_members')
        .select('character_id,phone_notifications')
        .eq('group_id',group.id);
      if(error)throw error;
      const storedByCharacter=new Map((Array.isArray(data)?data:[]).map(row=>[
        String(row.character_id||''),
        Array.isArray(row.phone_notifications)?row.phone_notifications:[]
      ]));
      members=members.map(member=>{
        const characterId=String(member.characterId||member.character_id||member.id||'');
        const stored=storedByCharacter.get(characterId);
        const phoneNotifications=stored||member.phoneNotifications||[];
        const activeMember=(group.members||[]).find(item=>String(item.characterId||item.character_id||item.id||'')===characterId);
        if(activeMember)activeMember.phoneNotifications=phoneNotifications;
        return {...member,phoneNotifications};
      });
    }catch(error){
      groupPhoneReadError=String(error?.message||'群組手機通知同步失敗');
      console.warn('群組手機通知讀取失敗：',groupPhoneReadError);
      toast('群組手機通知暫時無法同步，顯示的是上次已載入的資料。');
    }
  }
  let character;
  if(isGroup){
    if(!members.length){toast('這個群組沒有可切換的角色。');return;}
    if(!members.some(member=>String(member.id)===String(phoneState.selectedCharacterId)))phoneState.selectedCharacterId=String(members[0].id);
    character=members.find(member=>String(member.id)===String(phoneState.selectedCharacterId))||members[0];
    phoneState.selectedCharacterId=String(character.id);savePhoneState();
  }else{
    const sessionRole=sessionCharacter(session)||{};
    const savedRole=state.characters.find(item=>String(item.id)===String(session.characterId||sessionRole.id));
    character={...savedRole,...sessionRole,phoneSettings:isGroup
      ?(sessionRole.phoneSettings||sessionRole.phone_settings||{})
      :(session?.storyMode&&session?.cloudOwned
        ?(sessionRole.phoneSettings||sessionRole.phone_settings||{})
        :(savedRole?.phoneSettings||savedRole?.phone_settings||sessionRole.phoneSettings||sessionRole.phone_settings||{}))};
    // Local character cards can be stale after an author edits phone fields.
    // Refresh only publicly visible fields. Private/deleted characters use the
    // session snapshot for everyone, including the author.
    if(window.mySupabase&&isUuid(character.id)){
      try{
        const client=window.mySupabase;
        const {data:{user},error:authError}=await client.auth.getUser();
        if(!authError&&user?.id===uid){
          const {data:live,error}=await client.from('characters')
            .select('id,author_id,name,phone_settings,visibility,deleted_at')
            .eq('id',character.id).maybeSingle();
          if(!error&&live&&!live.deleted_at&&live.visibility==='public'){
            character={...character,name:live.name||character.name,phoneSettings:live.phone_settings||{}};
          }
        }
      }catch(error){
        console.warn('Story Phone 最新角色欄位讀取失敗，暫用已載入設定：',String(error?.message||error));
      }
    }
  }
  // Creator notice prompts guide AI generation only; never render raw instructions to players.
  // Resolve {CHAR}/{USER} before matching so the configured row and its AI snapshot
  // share one canonical title instead of rendering an empty row plus a duplicate.
  const phonePlayerName=group?.playerName||session?.playerName||'你';
  const resolvePhoneFieldTitle=value=>replaceRoleplayVariables(String(value||'').split('|')[0].trim(),phonePlayerName,character.name||'角色').replace(/\s+/g,' ').trim();
  const phoneTitleKey=value=>String(value||'')
    .replaceAll(phonePlayerName,'{USER}')
    .replaceAll('你','{USER}')
    .replaceAll('妳','{USER}')
    .replaceAll(character.name?character.name:'\u0000','{CHAR}')
    .normalize('NFKC').replace(/\s+/g,'').trim().toLocaleLowerCase();
  const phoneConfiguredTitleMatches=(configuredRow,savedTitle)=>{
    const rawTitle=String(configuredRow||'').split('|')[0].trim();
    const normalize=value=>String(value||'').normalize('NFKC').replace(/\s+/g,'').trim().toLocaleLowerCase();
    if(rawTitle.includes('{USER}')){
      const [prefix,suffix]=rawTitle.split('{USER}');
      const saved=normalize(savedTitle);
      return saved.startsWith(normalize(prefix))&&saved.endsWith(normalize(suffix));
    }
    const expected=resolvePhoneFieldTitle(rawTitle);
    return phoneTitleKey(resolvePhoneFieldTitle(savedTitle||''))===phoneTitleKey(expected);
  };
  const noticeSources=isGroup
    ?[character.phoneNotifications]
    :session?.storyMode&&session?.cloudOwned
      ?[]
      :[session.phoneNotifications,character.phoneNotifications,session.phoneNotificationsByCharacter?.[String(character.id)]];
  const noticeByTitle=new Map();
  noticeSources.filter(Array.isArray).flat().filter(Boolean).forEach((item,index)=>{
    const title=typeof item==='string'?'':resolvePhoneFieldTitle(item?.title);
    const key=title?phoneTitleKey(title):('notice-'+index+'-'+String(typeof item==='string'?item:item?.body||''));
    if(!noticeByTitle.has(key))noticeByTitle.set(key,item);
    else if(title&&typeof item==='object'&&String(item.body||'').trim()){
      const previous=noticeByTitle.get(key);
      noticeByTitle.set(key,{...previous,...item,body:String(item.body||previous?.body||'')});
    }
  });
  const savedNotices=[...noticeByTitle.values()].slice(0,8);
  const storyPhoneFieldTitles=[
    "💭 {CHAR}目前的想法",
    "📨 最近收到的訊息",
    "👔 {CHAR}衣著/姿勢",
    "👗 {USER}衣著/姿勢",
    "🗒️ {CHAR}代辦事項"
  ];
  const rawAuthorPhoneRows=(Array.isArray(character.phoneSettings?.noticePrompts)
    ?character.phoneSettings.noticePrompts
    :Array.isArray(character.phoneSettings?.notices)?character.phoneSettings.notices:[]).slice(0,8);
  const authorPhoneRows=rawAuthorPhoneRows.map((row,index)=>({
    id:row&&typeof row==='object'?String(row.id??row.field_id??''):'',
    prompt:row&&typeof row==='object'
      ?String(row.display??row.name??'').trim()+(String(row.instruction??row.prompt??'').trim()?' | '+String(row.instruction??row.prompt??'').trim():'')
      :String(row||'')
  })).filter(row=>row.prompt.split('|')[0].trim());
  const authorPhonePrompts=authorPhoneRows.map(row=>row.prompt);
  const configuredPhonePrompts=authorPhonePrompts.length?authorPhonePrompts:storyPhoneFieldTitles;
  const configuredPhoneFieldIds=authorPhonePrompts.length?authorPhoneRows.map((row,index)=>row.id||'legacy-'+index):storyPhoneFieldTitles.map((_,index)=>'default-'+index);
  const configuredFieldLimit=8;
  let storyPhoneEvents=[];
  let storyPhoneStates=[];
  let storyMemorySummaries=null;
  let storyWorldState=isGroup
    ?(group.storyWorldState&&typeof group.storyWorldState==='object'?group.storyWorldState:{})
    :session.storyWorldState&&typeof session.storyWorldState==='object'?session.storyWorldState:{};
  let storyPhoneEventsError='';
  let storyMemorySummaryError='';
  if(!isGroup && session.storyMode && session.cloudOwned && session.cloudOwnerUid===uid && isUuid(session.id)){
    const client=window.mySupabase;
    try{
      const {data:authData,error:authError}=await client.auth.getUser();
      if(authError||authData?.user?.id!==uid)throw new Error('登入狀態已變更，請重新開啟聊天室。');
      const cacheKey=String(uid)+':'+session.id;
      const cached=storyPhoneRuntimeCache.get(cacheKey);
      const cacheIsFresh=Number.isFinite(cached?.fetchedAt)&&Date.now()-cached.fetchedAt<15000;
      if(cacheIsFresh){
        storyPhoneEvents=Array.isArray(cached.events)?cached.events:[];
        storyPhoneStates=Array.isArray(cached.states)?cached.states:[];
        storyMemorySummaries=Array.isArray(cached.summaries)?cached.summaries:null;
        storyMemorySummaryError=String(cached.summaryError||'');
        storyPhoneEventsError=String(cached.phoneReadError||'');
        if(cached.worldState&&typeof cached.worldState==='object'&&Object.values(cached.worldState).some(value=>String(value??'').trim())){
          storyWorldState={...storyWorldState,...cached.worldState};
        }
      }else{
        const safePhoneRpc=async(name,args)=>{
          try{return await client.rpc(name,args);}
          catch(error){return {data:null,error};}
        };
        const [stateResult,worldStateResult,summaryResult]=await Promise.all([
          safePhoneRpc('get_story_phone_state',{p_session_id:session.id}),
          safePhoneRpc('get_story_world_state',{p_session_id:session.id}),
          safePhoneRpc('get_story_memory_summaries',{p_session_id:session.id})
        ]);
        storyMemorySummaryError=summaryResult.error?String(summaryResult.error.message||'讀取 AI 回憶摘要失敗'):'';
        storyMemorySummaries=summaryResult.error?[]:(Array.isArray(summaryResult.data)?summaryResult.data:[]);
        const phoneReadErrors=[];
        if(stateResult.error)phoneReadErrors.push('手機狀態：'+String(stateResult.error.message||'讀取失敗'));
        else storyPhoneStates=Array.isArray(stateResult.data)?stateResult.data:[];
        if(worldStateResult.error)phoneReadErrors.push('故事時間地點：'+String(worldStateResult.error.message||'讀取失敗'));
        else if(worldStateResult.data&&typeof worldStateResult.data==='object'&&Object.values(worldStateResult.data).some(value=>String(value??'').trim())){
          storyWorldState={...storyWorldState,...worldStateResult.data};
          session.storyWorldState=storyWorldState;
        }
        storyPhoneEventsError=phoneReadErrors.join('；');
        storyPhoneRuntimeCache.set(cacheKey,{fetchedAt:Date.now(),events:storyPhoneEvents,states:storyPhoneStates,summaries:storyMemorySummaries,summaryError:storyMemorySummaryError,worldState:storyWorldState,phoneReadError:storyPhoneEventsError});
        if(storyPhoneRuntimeCache.size>100){
          const oldestKey=storyPhoneRuntimeCache.keys().next().value;
          if(oldestKey!==cacheKey)storyPhoneRuntimeCache.delete(oldestKey);
        }
      }
    }catch(error){
      storyPhoneEventsError=String(error?.message||'讀取故事手機通知失敗');
      if(storyMemorySummaries===null)storyMemorySummaryError=String(error?.message||'讀取 AI 回憶摘要失敗');
      console.warn('讀取 Story 手機狀態／事件失敗：',storyPhoneEventsError);
    }
    if(storyMemorySummaries===null&&!storyMemorySummaryError){
      try{
        const {data,error}=await client.rpc('get_story_memory_summaries',{p_session_id:session.id});
        if(error)throw error;
        storyMemorySummaries=Array.isArray(data)?data:[];
        const cacheKey=String(uid)+':'+session.id;
        const cached=storyPhoneRuntimeCache.get(cacheKey);
        if(cached)storyPhoneRuntimeCache.set(cacheKey,{...cached,summaries:storyMemorySummaries,summaryError:''});
      }catch(error){
        storyMemorySummaryError=String(error?.message||'讀取 AI 回憶摘要失敗');
      }
    }
  }
  // Author-configured phone fields are the primary rows for both single and group phones.
  // Current AI snapshots match by field_index; unmatched states and historical events follow.

  const groupMemorySummaries=isGroup?await loadGroupMemorySummaries(group.id,true):[];
  const diaryList=isGroup?[]:(session.memories||[]);
  const usesCloudStoryMemory=!isGroup&&session.storyMode&&session.cloudOwned;
  const storySummaryChars=Array.isArray(storyMemorySummaries)?storyMemorySummaries.reduce((total,item)=>total+countChars(normalizeStoryMemorySummaryText(item.summary||'')),0):0;
  const groupSummaryChars=Array.isArray(groupMemorySummaries)?groupMemorySummaries.reduce((total,item)=>total+countChars(normalizeStoryMemorySummaryText(item.summary||'')),0):0;
  const diaryChars=usesCloudStoryMemory
    ?(storyMemorySummaryError||!Array.isArray(storyMemorySummaries)?null:storySummaryChars)
    :isGroup?(groupMemorySummaryErrors.has(group.id)?null:groupSummaryChars)
    :(Array.isArray(diaryList)?memorySize(diaryList):0);
  const capacity=10000,battery=diaryChars===null?null:Math.max(0,Math.min(100,Math.round((1-Math.min(diaryChars,capacity)/capacity)*100))),warning=battery!==null&&battery<=20,batteryColor=battery===null?'#9ca3af':warning?'#8d9299':'#c1c5cb';
  const initialStoryTime=Date.now();
  const initialDate=initialStoryTime?new Date(initialStoryTime):null;
  const initialStoryTimeText=initialDate?initialDate.getFullYear()+'-'+String(initialDate.getMonth()+1).padStart(2,'0')+'-'+String(initialDate.getDate()).padStart(2,'0')+'T'+String(initialDate.getHours()).padStart(2,'0')+':'+String(initialDate.getMinutes()).padStart(2,'0'):'';
  const storyTimeLabel=formatStoryWorldTime(storyWorldState.storyTime||storyWorldState.story_time||initialStoryTimeText);
  const initialGroupScene=(group?.scenes||[]).find(item=>Number(item.position||1)===1)||(group?.scenes||[])[0];
  const openingContext=[isGroup?initialGroupScene?.description:'',!isGroup?session?.initialOpeningMessage?.text:'',character.opening,character.intro,character.style].filter(Boolean).join(' ');
  const openingLocationMatch=openingContext.match(/(?:目前在|此刻在|位於|來到|身處|地點[：:是]?|場景[：:是]?)([^，。！？；;\\n]{2,40})/);
  const inferredOpeningLocation=openingLocationMatch?.[1]?.trim().replace(/[。！？；;]+$/,'')||'';
  const storyLocationLabel=String(storyWorldState.storyLocation||storyWorldState.story_location||(!isGroup?session?.encounterPlace:'')||inferredOpeningLocation).trim().slice(0,120)||'依開場情境推定中';
  const title=(character.name||group?.name||'角色')+' 的手機';
  const configuredTitleKeys=new Set();
  const configuredRows=configuredPhonePrompts.slice(0,configuredFieldLimit).map((row,index)=>{
    const title=resolvePhoneFieldTitle(row);
    const titleKey=phoneTitleKey(title);
    if(!title||configuredTitleKeys.has(titleKey))return null;
    configuredTitleKeys.add(titleKey);
    const state=storyPhoneStates.find(item=>configuredPhoneFieldIds[index]&&item.field_id===configuredPhoneFieldIds[index])||storyPhoneStates.find(item=>phoneConfiguredTitleMatches(row,item.title));
    const validState=state&&String(state.body||'').trim()?state:null;
    const generatedNotice=noticeByTitle.get(titleKey);
    return {title,body:String(validState?.body||generatedNotice?.body||'目前尚未有更新')};
  }).filter(Boolean);
  const configuredTitles=new Set(configuredRows.map(item=>phoneTitleKey(item.title)));
  const extraGeneratedNotices=!isGroup&&session?.storyMode?[]:savedNotices.filter(item=>typeof item==='string'||!configuredTitles.has(phoneTitleKey(resolvePhoneFieldTitle(item?.title||''))));
  const configuredFieldIndexes=new Set(configuredPhonePrompts.slice(0,configuredFieldLimit).map((row,index)=>String(row||'').split('|')[0].trim()?index:null).filter(index=>index!==null));
  // Normalize once and suppress duplicate information across configured notices,
  // generated notices, state snapshots, and event history. Generic empty-state text
  // is keyed with its title so unrelated fields remain visible.
  const phoneContentKeys=(title,body)=>{
    const normalizedTitle=phoneTitleKey(title);
    const normalizedBody=String(body||'').normalize('NFKC').replace(/\s+/g,' ').trim().toLocaleLowerCase();
    if(!normalizedTitle&&!normalizedBody)return [];
    const keys=[normalizedTitle+'|'+normalizedBody];
    if(normalizedBody&&!['目前尚未有更新','目前沒有更新','尚無更新'].includes(normalizedBody))keys.push('body:'+normalizedBody);
    return keys;
  };
  const renderedPhoneContentKeys=new Set();
  const hasRenderedPhoneContent=(title,body)=>phoneContentKeys(title,body).some(key=>renderedPhoneContentKeys.has(key));
  const rememberPhoneContent=(title,body)=>phoneContentKeys(title,body).forEach(key=>renderedPhoneContentKeys.add(key));
  const notices=[];
  for(const item of [...configuredRows,...extraGeneratedNotices]){
    const title=typeof item==='string'?character.name:item?.title;
    const body=typeof item==='string'?item:item?.body;
    const titleKey=phoneTitleKey(title);
    if((titleKey&&notices.some(existing=>phoneTitleKey(typeof existing==='string'?character.name:existing?.title)===titleKey))||hasRenderedPhoneContent(title,body))continue;
    notices.push(item);
    rememberPhoneContent(title,body);
    if(notices.length>=8)break;
  }
  const noticeLines=notices.map(item=>typeof item==='string'?item.trim():String(item?.body||'').trim()).filter(Boolean);
  const remainingAfterNotices=Math.max(0,8-notices.length);
  const extraStoryStates=!isGroup&&session?.storyMode?[]:storyPhoneStates.filter(item=>!configuredFieldIndexes.has(Number(item.field_index))).filter(item=>{
    if(hasRenderedPhoneContent(item.title,item.body))return false;
    rememberPhoneContent(item.title,item.body);
    return true;
  }).slice(0,remainingAfterNotices);
  const storyEventsToShow=[];
  function phoneNoticeIconPresentation(value) {
    const raw=String(value||'').trim();
    const match=raw.match(/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\uFE0E|\u200D|\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier})*/u);
    const icon=match?.[0]||'🔔';
    const title=match?raw.slice(match[0].length).trim():raw;
    return {icon,title:title||raw};
  }
  const configuredNoticeHTML=notices.map(item=>{
    const rawTitle=typeof item==='string'?(character.name||'角色通知'):String(item?.title||character.name||'角色通知');
    const resolvedTitle=replaceRoleplayVariables(rawTitle,group?.playerName||session?.playerName||'你',character.name||'角色');
    const {icon,title}=phoneNoticeIconPresentation(resolvedTitle);
    const body=typeof item==='string'?item:String(item?.body||'');
    return '<article class="phone-notification-card"><span class="phone-app-icon">'+e(icon)+'</span><div class="phone-notification-copy"><div class="phone-notification-meta"><span>'+e(title)+'</span><span>通知</span></div><p>'+e(body)+'</p></div></article>';
  }).join('');
  const storyStateHTML=extraStoryStates.map(item=>
    '<article class="phone-notification-card"><span class="phone-app-icon">📱</span><div class="phone-notification-copy"><div class="phone-notification-meta"><span>手機狀態</span><span>剛剛</span></div><strong>'+e(item.title||'')+'</strong><p>'+e(item.body||'')+'</p></div></article>'
  ).join('');
  // Story Phone is a five-row latest-state panel; historical event timelines are not rendered.
  const storyEventHTML='';
  const noticeContentHTML=[configuredNoticeHTML,storyStateHTML].filter(Boolean).join('');
  const noticeHTML=noticeContentHTML||((isGroup?groupPhoneReadError:storyPhoneEventsError)?'<div class="phone-notification-empty">目前無法同步手機通知，請稍後重新開啟手機。</div>':'<div class="phone-notification-empty">目前還沒有新的通知</div>');
  const phoneHeader=isGroup
    ? '<div class="phone-device-head phone-device-head--group"><div class="phone-member-switch"><button type="button" data-phone-action="prev" aria-label="上一位群組成員">‹</button><span class="phone-member-name">'+e(character.name)+'</span><button type="button" data-phone-action="next" aria-label="下一位群組成員">›</button><span class="phone-member-phone-label">的手機</span></div><span class="phone-device-caption">STORY PHONE</span></div>'
    : '<div class="phone-device-head"><span>'+e(title)+'</span><span class="phone-device-caption">STORY PHONE</span></div>';
  const [storyDateDisplay,storyClockDisplay]=String(storyTimeLabel).split('　');
  const phoneClock=storyClockDisplay||'--:--';
  const modal=document.createElement('div');modal.className='phone-modal-backdrop';modal.setAttribute('role','presentation');
  modal.innerHTML='<section class="phone-device phone-device--ios" role="dialog" aria-modal="true" aria-label="'+e(title)+'"><div class="phone-screen">'+
    '<div class="phone-statusbar"><span>'+e(phoneClock)+'</span><span class="phone-status-icons" aria-label="行動網路與電量"><i></i><i></i><i></i><span>⌁</span><span class="phone-battery" style="color:'+batteryColor+'" aria-label="'+(battery===null?'回憶容量暫時無法讀取':'剩餘回憶容量 '+battery+'%')+'"><span>'+(battery===null?'--':battery+'%')+'</span><span class="phone-battery-shape"><span class="phone-battery-fill" style="display:block;width:'+(battery===null?0:battery)+'%"></span></span></span></span></div>'+
    phoneHeader+
    '<div class="phone-content"><div class="phone-lockscreen"><div class="phone-lockscreen-date">'+e(storyDateDisplay||'故事時間')+'</div><div class="phone-lockscreen-clock">'+e(phoneClock)+'</div><div class="phone-lockscreen-location">⌖　'+e(storyLocationLabel)+'</div></div>'+
    '<section class="phone-notices '+(warning?'phone-warning':'')+'">'+(warning?'<div class="phone-memory-warning">回憶空間即將用盡，整理甜蜜日記可釋放容量</div>':'')+
    '<div class="phone-notice-heading"><strong>通知</strong><span>'+(noticeContentHTML?String(Math.min(8,notices.length+extraStoryStates.length))+' 項':'通知中心')+'</span></div><div class="phone-notice-list">'+noticeHTML+'</div></section>'+
    '<p class="phone-memory-caption">'+(diaryChars===null?'甜蜜日記容量暫時無法同步':('甜蜜日記　'+Math.min(diaryChars,capacity).toLocaleString()+' / '+capacity.toLocaleString()+' 字 · 剩餘 '+(battery===null?'--':battery+'%')) )+'</p></div>'+
    '<div class="phone-home-indicator"></div><div class="phone-close-row"><button type="button" data-phone-action="close">關閉</button></div></div></section>';
  modal.addEventListener('click',event=>{
    if(event.target===modal)return;
    const button=event.target.closest('[data-phone-action]');if(!button)return;
    const action=button.dataset.phoneAction;
    if(action==='close'){savePhoneState();closePhoneModalWithButton(modal);return;}
    if(action==='prev'||action==='next'){
      if(!isGroup||!members.length)return;
      const i=Math.max(0,members.findIndex(member=>String(member.id)===String(phoneState.selectedCharacterId)));
      phoneState.selectedCharacterId=String(members[(i+(action==='next'?1:members.length-1))%members.length].id);savePhoneState();renderPhoneModal(dependencies);return;
    }
  });
  ensurePhoneModalHistoryGuard();
  document.body.appendChild(modal);modal.querySelector('[data-phone-action="close"]')?.focus();
  }

  global.PoyozzPhoneModal = Object.freeze({ render: renderPhoneModal });
})(window);
