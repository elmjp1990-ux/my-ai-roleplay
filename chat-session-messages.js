const activeChatTurnSessionIds = new Set();

async function loadCloudSessionMessages(sessionId, options = {}) {
  const client = window.mySupabase, userId = currentUser()?.uid;
  const session = state.sessions?.[sessionId];
  if (!client || !userId || !session?.cloudOwned || session.cloudOwnerUid !== userId) return false;
  if (readDeletedChatTombstones(userId).sessions[sessionId]) return false;
  if (!activeChatTurnSessionIds.has(sessionId)) session.activeTurnInFlight=false;
  if (session.cloudMessagesLoading || (!options.older && session.cloudMessagesLoaded && options.refresh !== true)) return true;
  const older = options.older === true, messagesNode = $('messages');
  const previousAnchor = older ? captureChatScrollAnchor(messagesNode) : null;
  session.cloudMessagesLoading = true; session.cloudMessagesError = ''; session.cloudMessagesErrorOlder=false;
  if (route.page === 'conversation' && route.id === sessionId) renderMessages(false);
  try {
    const verifiedUser=options.verifiedUser?.id===userId && currentUser()?.uid===userId
      ? options.verifiedUser
      : await getVerifiedAuthUser(userId);
    if(!verifiedUser||currentUser()?.uid!==userId)throw new Error('登入狀態已變更，請重新登入。');
    const snapshotRequested=!older&&session.cloudCharacterSnapshotLoaded!==true;
    const sessionColumns=older
      ? 'id,user_id,character_id,chat_mode,status'
      : ['id,user_id,character_id,chat_mode,status','session_data','updated_at',...(snapshotRequested?['character_snapshot']:[])].join(',');
    let sessionRowQuery=client.from('chat_sessions')
      .select(sessionColumns)
      .eq('id', sessionId).eq('user_id', userId).is('deleted_at', null);
    const { data: row, error: sessionError } = await sessionRowQuery.maybeSingle();
    if (sessionError) throw new Error(sessionError.message);
    if (!row || row.character_id !== session.characterId || (row.character_snapshot?.id && row.character_snapshot.id !== row.character_id)) {
      throw new Error('找不到這段聊天室，或角色資料已變更。');
    }
    if (readDeletedChatTombstones(userId).sessions[sessionId] || currentUser()?.uid !== userId) {
      session.cloudMessagesLoading=false;
      return false;
    }
    const data = row.session_data && typeof row.session_data === 'object' ? row.session_data : {};
    if(!older){
      session.cloudUpdatedAt=row.updated_at||session.cloudUpdatedAt||null;
      session.name=data.name||session.name||'';
      session.archived=data.archived===true||row.status==='archived';
      session.archivedAt=Number(data.archivedAt)||session.archivedAt||null;
      session.hidden=data.hidden===true; session.pinned=data.pinned===true;
      session.persona=data.persona||session.persona||'';
    }
    if(!older){
      session.personaCustom=data.personaCustom===true||(data.personaCustom!==false&&!!session.persona);
      session.suggestions=data.suggestions!==false; session.background=data.background||session.background||'avatar';
      session.memories=Array.isArray(data.memories)?data.memories:(session.memories||[]);
      session.album=Array.isArray(data.album)?data.album:(session.album||[]);
    }
    if(!older){
      session.chatMode=row.chat_mode||session.chatMode||null;
      session.encounterMetadata=data.encounter&&typeof data.encounter==='object'&&!Array.isArray(data.encounter)?data.encounter:session.encounterMetadata||null;
      session.encounterMode=row.chat_mode==='encounter'||data.encounterMode===true||
        (!!data.encounter&&typeof data.encounter==='object'&&!Array.isArray(data.encounter));
      // The database chat_mode column is authoritative for legacy sessions whose
      // session_data.storyMode marker may be stale or explicitly false.
      session.storyMode=row.chat_mode!==null&&row.chat_mode!==undefined
        ? row.chat_mode==='story'
        : data.storyMode===true;
      session.storyWorldState=data.storyWorldState&&typeof data.storyWorldState==='object'?data.storyWorldState:session.storyWorldState||null;
      session.encounterPlace=typeof data.encounterPlace==='string'?data.encounterPlace:session.encounterPlace||null;
      session.encounterDay=typeof data.encounterDay==='string'?data.encounterDay:session.encounterDay||null;
      session.pendingTurn=data.pendingTurn&&isUuid(data.pendingTurn.turnId)&&isUuid(data.pendingTurn.userMessageId)&&isUuid(data.pendingTurn.assistantMessageId)
        ? {turnId:data.pendingTurn.turnId,userMessageId:data.pendingTurn.userMessageId,assistantMessageId:data.pendingTurn.assistantMessageId,createdAt:Number(data.pendingTurn.createdAt)||Date.now()}
        : null;
      session.initialOpeningMessage=data.openingMessage&&String(data.openingMessage.text||'').trim()
        ? {text:String(data.openingMessage.text),at:Number(data.openingMessage.at)||Date.now()} : session.initialOpeningMessage||null;
      session.initialSuggestedReplies=Array.isArray(data.initialSuggestedReplies)
        ? data.initialSuggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3)
        : session.initialSuggestedReplies||[];
      session.cloudRoleplayMeta=data.roleplayMeta&&typeof data.roleplayMeta==='object'?data.roleplayMeta:{};
      session.cloudSessionDataLoaded=true;
      if(session.cloudHasUserMessage==null&&typeof data.hasUserMessage==='boolean')session.cloudHasUserMessage=data.hasUserMessage;
    }
    if(snapshotRequested){
      if(row.character_snapshot&&typeof row.character_snapshot==='object'){
        const rawSnapshot=row.character_snapshot;
        const {
          privateInfo:_legacyPrivateInfo,
          personalityProfile:_legacyPersonalityProfile,
          private_info:_legacyPrivateInfoSnakeCase,
          personality_profile:_legacyPersonalityProfileSnakeCase,
          ...safeSnapshot
        }=rawSnapshot;
        session.cloudCharacterSnapshot=safeSnapshot;
      }
      session.cloudCharacterSnapshotLoaded=true;
      session.cloudSnapshotNeedsRepair=!row.character_snapshot?.id;
    }
    const roleplayMeta=session.cloudRoleplayMeta||{};
    const pageSize=window.PoyozzListPagination?.pageSize('messages')||5;
    let messageQuery=client.from('chat_messages').select('id,session_id,role,content,created_at,suggested_replies')
      .eq('session_id',sessionId).is('deleted_at',null)
      .order('created_at',{ascending:false}).order('id',{ascending:false});
    if(older){
      const cursor=session.cloudOldestMessageCursor;
      if(!cursor?.createdAt||!cursor?.id){
        session.cloudHasMoreMessages=false;session.cloudMessagesLoading=false;renderMessages(false);return true;
      }
      messageQuery=messageQuery.or('created_at.lt.'+cursor.createdAt+',and(created_at.eq.'+cursor.createdAt+',id.lt.'+cursor.id+')');
    }
    const {data:rows,error:messageError}=await messageQuery.limit(pageSize);
    if(messageError)throw new Error(messageError.message);
    if(readDeletedChatTombstones(userId).sessions[sessionId]||currentUser()?.uid!==userId){
      session.cloudMessagesLoading=false;
      return false;
    }
    const cloudMessages=(rows||[]).slice().reverse().map(message=>{
      const normalized={id:message.id,role:message.role==='user'?'user':'assistant',text:message.content||'',at:message.created_at?new Date(message.created_at).getTime():Date.now(),cloudSynced:true};
      const persistedSuggestions=Array.isArray(message.suggested_replies)?message.suggested_replies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3):[];
      const metadata=roleplayMeta[message.id];
      if(metadata&&typeof metadata==='object'){
        const {displaySegments:_staleDisplaySegments,...safeMetadata}=metadata;
        Object.assign(normalized,safeMetadata);
      }
      // The per-message database column is authoritative, including an empty array
      // after the player removes every suggestion; stale metadata must never restore them.
      if(Array.isArray(message.suggested_replies))normalized.suggestedReplies=persistedSuggestions;
      return normalized;
    });
    const pendingMessageIds=new Set([session.pendingTurn?.userMessageId,session.pendingTurn?.assistantMessageId].filter(Boolean));
    const currentPageIds=new Set(cloudMessages.map(message=>message.id));
    const cachedMessages=older?(session.messages||[]):(session.messages||[]).filter(message=>
      currentPageIds.has(message.id)||pendingMessageIds.has(message.id)||message.localOnly===true||
      message.cloudSynced===false||message.syncPending===true
    );
    const merged=new Map(cachedMessages.map(message=>[message.id,message]));
    for(const message of cloudMessages)merged.set(message.id,{...(merged.get(message.id)||{}),...message});
    session.messages=[...merged.values()].sort((a,b)=>(Number(a.at)||0)-(Number(b.at)||0)||String(a.id).localeCompare(String(b.id)));
    // Restore the suggestion set attached to the newest assistant turn first.
    // session_data remains a backward-compatible fallback for older sessions.
    const latestAssistantMessage=[...session.messages].reverse().find(message=>
      message.role==='assistant'&&Array.isArray(message.suggestedReplies)
    );
    if(latestAssistantMessage){
      // An empty per-message array is authoritative; do not resurrect stale session-level choices.
      session.suggestedReplies=latestAssistantMessage.suggestedReplies.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3);
    }else{
      const fallbackSuggestions=Array.isArray(data.suggestedReplies)?data.suggestedReplies:[];
      session.suggestedReplies=fallbackSuggestions.map(value=>String(value||'').trim()).filter(Boolean).slice(0,3);
    }
    // The synthetic opening row is derived from the authoritative cloud openingMessage.
    // Never retain its local cached copy: its stable ID would otherwise block replacement
    // when an author edits the opening before the player sends the first message.
    const opening=session.initialOpeningMessage;
    if(opening){
      const openingId='opening-'+sessionId;
      const openingAlreadyStored=session.messages.some(message=>
        message.id!==openingId&&message.role==='assistant'&&message.text===opening.text&&
        Math.abs((Number(message.at)||0)-(Number(opening.at)||0))<=120000
      );
      if(openingAlreadyStored){
        session.messages=session.messages.filter(message=>message.id!==openingId);
      }else if(!session.messages.some(message=>message.id===openingId)){
        session.messages.unshift({id:openingId,role:'assistant',text:opening.text,at:Number(opening.at)||Date.now()});
      }
      // The opening is a pinned, synthetic first row, not a timestamped chat message.
      // Older-page merges sort real messages by created_at and must never move it
      // into the middle of the transcript.
      const syntheticOpening=session.messages.find(message=>message.id===openingId);
      if(syntheticOpening){
        session.messages=[syntheticOpening,...session.messages.filter(message=>message.id!==openingId)];
      }
    }
    const newest=cloudMessages.at(-1);
    if(!older){
      const newestAssistant=[...cloudMessages].reverse().find(message=>message.role==='assistant');
      if(newestAssistant)session.lastAssistantMessageAt=Number(newestAssistant.at)||0;
      if(newest){session.lastMessagePreview=String(newest.text||'').slice(0,180);session.lastMessageAt=newest.at;}
      else{session.lastMessagePreview=String(data.lastMessagePreview||session.lastMessagePreview||'');session.lastMessageAt=Number(data.lastMessageAt||session.lastMessageAt||0);}
    }
    if(cloudMessages.some(message=>message.role==='user'&&String(message.text||'').trim()))session.cloudHasUserMessage=true;
    else if(typeof data.hasUserMessage==='boolean')session.cloudHasUserMessage=data.hasUserMessage;
    if(rows?.length){const oldest=rows[rows.length-1];session.cloudOldestMessageCursor={createdAt:oldest.created_at,id:oldest.id};}
    session.cloudHasMoreMessages=(rows||[]).length===pageSize;
    // A pending marker is valid only while its exact player message exists in
    // the hydrated transcript. Old/orphaned markers can survive an interrupted
    // save and otherwise leave a newly opened chat stuck in the typing state.
    const pendingUserMessageId=session.pendingTurn?.userMessageId;
    const pendingAssistantMessageId=session.pendingTurn?.assistantMessageId;
    const hasPendingUserMessage=!!pendingUserMessageId&&session.messages.some(message=>
      message.id===pendingUserMessageId&&message.role==='user'&&String(message.text||'').trim()
    );
    const hasSettledPendingAssistant=!!pendingAssistantMessageId&&session.messages.some(message=>
      message.id===pendingAssistantMessageId&&message.role==='assistant'&&String(message.text||'').trim()
    );
    const clearedOrphanedPendingTurn=!!session.pendingTurn&&(!hasPendingUserMessage||hasSettledPendingAssistant);
    if(clearedOrphanedPendingTurn)delete session.pendingTurn;
    session.cloudMessagesLoaded=true;session.cloudMessagesLoading=false;session.cloudMessagesError='';session.cloudMessagesErrorOlder=false;
    persist();
    if(clearedOrphanedPendingTurn)void saveChatSessionSafely(session);
    if(route.page==='conversation'&&route.id===sessionId){
      // Start recovery before any UI rendering. A renderer exception must never
      // prevent a persisted turn from reaching the idempotent chat-turn endpoint.
      if(!older && session.pendingTurn && hasPendingUserMessage && !session.activeTurnInFlight &&
          currentUser()?.uid===userId && !clearedOrphanedPendingTurn){
        void runPendingChatTurn(session);
      }
      if(snapshotRequested)renderConversation();
      else renderMessages(!older);
      if(!older){
        const suggestionHost=$('conversationSuggestions');
        if(suggestionHost)suggestionHost.innerHTML=conversationSuggestionsHTML(session);
      }
      if(older&&$('messages'))requestAnimationFrame(()=>{
        if(route.page==='conversation'&&route.id===sessionId&&state.sessions?.[sessionId]===session&&currentUser()?.uid===userId)restoreChatScrollAnchor($('messages'),previousAnchor);
      });
    }
    return true;
  }catch(error){
    session.cloudMessagesLoading=false;session.cloudMessagesError=error?.message||'聊天訊息載入失敗。';session.cloudMessagesErrorOlder=older;
    if(route.page==='conversation'&&route.id===sessionId)renderMessages(false);
    console.error('單一聊天室訊息載入失敗：',error);return false;
  }
}
