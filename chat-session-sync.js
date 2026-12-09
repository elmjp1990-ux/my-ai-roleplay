/* POYOZZ cloud chat-session list hydration. The app shell owns state and UI services. */
(function installPoyozzChatSessionSync(global) {
  'use strict';

  async function load(user, options = {}, dependencies = {}) {
    const { currentUser, getVerifiedAuthUser, isUuid, chatSessionListPager, chatListPaginationObserver, state, route, readDeletedChatTombstones, persist, render, loadChatSessionAuthorProfiles, cacheSessionsForUser, compactCloudSessionForLocalStorage, go, toast } = dependencies;

  const client = window.mySupabase;
  if (!client || !user?.id) return;
  const onlySessionId = options.onlySessionId || null;
  const searchQuery=String(options.searchQuery||'').trim().slice(0,80);
  const syncStartedAt = Date.now();
  try {
    const verifiedUser = options.verifiedUser?.id===user.id && currentUser()?.uid===user.id
      ? options.verifiedUser
      : await getVerifiedAuthUser(user.id);
    if (!verifiedUser || currentUser()?.uid!==user.id) return;
    const pagedList=!onlySessionId&&options.listPage!==false;
    const pager=chatSessionListPager;
    if(pagedList){
      if(pager.ownerUid!==user.id||options.force){
        pager.observer?.disconnect();chatListPaginationObserver?.disconnect();
        Object.assign(pager,window.PoyozzListPagination.createState('chatSessions'),{
          ownerUid:user.id,pinnedLoaded:false,pinnedOffset:0,pinnedHasMore:null,initialLoaded:false
        });
      }
      if(!searchQuery&&(pager.loading||(options.loadMore&&!pager.hasMore)||(!options.loadMore&&pager.initialLoaded)))return;
      if(!searchQuery)pager.loading=true;
    }
    const fullSessionSelect=[
      'id,user_id,character_id,character_name,status,chat_mode,created_at,updated_at',
      'character_snapshot_id:character_snapshot->>id',
      'character_snapshot_author_id:character_snapshot->>authorId',
      'character_snapshot_opening:character_snapshot->>opening',
      'session_name:session_data->>name','session_archived:session_data->>archived',
      'session_hidden:session_data->>hidden','session_pinned:session_data->>pinned',
      'session_archived_at:session_data->>archivedAt',
      'session_started_at:session_data->>startedAt','session_encounter_mode:session_data->>encounterMode',
      'session_encounter_metadata:session_data->encounter','session_encounter_visuals:session_data->encounterVisuals',
      'session_story_mode:session_data->>storyMode','session_encounter_place:session_data->>encounterPlace',
      'session_encounter_day:session_data->>encounterDay','session_encounter_summary:session_data->>encounterSummary','session_encounter_temporarily_left_at:session_data->>encounterTemporarilyLeftAt',
      'session_encounter_ended_at:session_data->>encounterEndedAt','session_persona:session_data->>persona',
      'session_persona_custom:session_data->>personaCustom','session_suggestions:session_data->>suggestions',
      'session_background:session_data->>background','session_has_user_message:session_data->>hasUserMessage',
      'session_last_message_preview:session_data->>lastMessagePreview','session_last_message_at:session_data->>lastMessageAt',
      'session_last_assistant_message_at:session_data->>lastAssistantMessageAt','session_last_read_at:session_data->>lastReadAt',
      'session_opening_message:session_data->openingMessage','session_pending_turn:session_data->pendingTurn','session_story_world_state:session_data->storyWorldState'
    ].join(',');
    // Chat-list rows need only compact display metadata; the full session payload
    // is selected only when a specific session is requested for hydration.
    const listSessionSelect=[
      'id,user_id,character_id,character_name,status,chat_mode,created_at,updated_at',
      'character_snapshot_id:character_snapshot->>id',
      'character_snapshot_author_id:character_snapshot->>authorId',
      'session_name:session_data->>name','session_archived:session_data->>archived',
      'session_hidden:session_data->>hidden','session_pinned:session_data->>pinned',
      'session_background:session_data->>background',
      'session_started_at:session_data->>startedAt','session_encounter_mode:session_data->>encounterMode',
      'session_has_user_message:session_data->>hasUserMessage',
      'session_last_message_preview:session_data->>lastMessagePreview','session_last_message_at:session_data->>lastMessageAt',
      'session_last_assistant_message_at:session_data->>lastAssistantMessageAt','session_last_read_at:session_data->>lastReadAt'
    ].join(',');
    const sessionSelect=pagedList?listSessionSelect:fullSessionSelect;
    let rows=[];
    if(pagedList){
      const pageSize=window.PoyozzListPagination.pageSize('chatSessions');
      if(searchQuery){
        // Search the owner-scoped cloud collection, not only the hydrated page.
        // Results merge into state without changing the regular pagination cursor.
        const safeQuery=searchQuery.replace(/[,%_*()]/g,' ').replace(/\s+/g,' ').trim();
        if(safeQuery){
          const pattern='%'+safeQuery+'%';
          const {data:searchRows,error:searchError}=await client.from('chat_sessions')
            .select(sessionSelect)
            .eq('user_id',user.id).is('deleted_at',null)
            .eq('chat_mode','story').eq('status','active')
            .or('character_name.ilike.'+pattern+',session_data->>name.ilike.'+pattern)
            .order('updated_at',{ascending:false}).order('id',{ascending:false})
            .limit(50);
          if(searchError)throw new Error(searchError.message);
          rows=searchRows||[];
        }
      }else{
      const fetchStoryPage=async(pinned,offset)=>{
        const rpcResult=await client.rpc('get_story_chat_sessions_page',{
          p_pinned:pinned,p_offset:offset,p_limit:pageSize+1
        });
        if(!rpcResult.error)return rpcResult;
        const rpcMessage=String(rpcResult.error.message||'');
        const missingRpc=rpcResult.error.code==='PGRST202'||/get_story_chat_sessions_page|schema cache|could not find the function/i.test(rpcMessage);
        if(!missingRpc)return rpcResult;
        // Older Preview deployments can still load rows safely; the migration adds
        // server-side DISTINCT ON pagination so duplicate sessions do not keep a false sentinel.
        let query=client.from('chat_sessions').select(sessionSelect)
          .eq('user_id',user.id).is('deleted_at',null)
          .eq('chat_mode','story').eq('status','active');
        query=pinned
          ?query.eq('session_data->>pinned','true')
          :query.or('session_data->>pinned.eq.false,session_data->>pinned.is.null');
        return query.order('updated_at',{ascending:false}).order('id',{ascending:false})
          .range(offset,offset+pageSize);
      };
      const [pinnedPage,pagePage]=await Promise.all([
        pager.pinnedHasMore!==false?fetchStoryPage(true,pager.pinnedOffset):Promise.resolve({data:[],error:null}),
        fetchStoryPage(false,pager.offset)
      ]);
      if(pinnedPage.error)throw new Error(pinnedPage.error.message);
      if(pagePage.error)throw new Error(pagePage.error.message);
      const pinnedRowsRaw=pinnedPage.data||[];
      pager.pinnedHasMore=pinnedRowsRaw.length>pageSize;
      const pinnedRows=pinnedRowsRaw.slice(0,pageSize);
      const pageRowsRaw=pagePage.data||[];
      const visiblePageRows=pageRowsRaw.slice(0,pageSize);
      rows=[...pinnedRows,...visiblePageRows];
      pager.offset+=visiblePageRows.length;
      pager.pinnedOffset+=pinnedRows.length;
      pager.hasMore=pageRowsRaw.length>pageSize||pager.pinnedHasMore===true;
      pager.pinnedLoaded=true;
      pager.initialLoaded=true;
      pager.loading=false;
      }
    }else{
      let sessionQuery=client.from('chat_sessions').select(sessionSelect)
        .eq('user_id',user.id).is('deleted_at',null);
      if(onlySessionId)sessionQuery=sessionQuery.eq('id',onlySessionId);
      const {data:allRows,error}=await sessionQuery.order('updated_at',{ascending:false});
      if(error)throw new Error(error.message);
      rows=allRows||[];
    }
    if (state.account?.uid !== user.id) return;
    const falseMarkerSessionIds=(rows||[])
      .filter(row=>row.session_has_user_message===false||row.session_has_user_message==='false')
      .map(row=>row.id).filter(Boolean);
    const confirmedUserMessageSessionIds=new Set();
    if(falseMarkerSessionIds.length){
      const {data:messageRefs,error:messageRefsError}=await client.from('chat_messages')
        .select('session_id').in('session_id',falseMarkerSessionIds)
        .eq('role','user').is('deleted_at',null).limit(500);
      if(messageRefsError){
        console.warn('聊天列表舊訊息標記核對失敗；保留原有標記，不擴大讀取範圍。',messageRefsError);
      }else{
        for(const row of messageRefs||[])if(row.session_id)confirmedUserMessageSessionIds.add(row.session_id);
      }
    }
    let sessions = (rows || []).filter(row => !readDeletedChatTombstones(user.id).sessions[row.id]);
    const activeSessionIds = new Set(sessions.map(row => row.id));
    let changed = false;
    if (!onlySessionId && !pagedList) {
      for (const [sessionId, cached] of Object.entries(state.sessions || {})) {
        if (cached?.cloudOwned && cached.cloudOwnerUid === user.id && !activeSessionIds.has(sessionId) && Number(cached.startedAt || 0) < syncStartedAt) {
          delete state.sessions[sessionId]; changed = true;
        }
      }
    }
    if (!sessions.length) {
      if (changed) { persist(); render(); }
      if (pagedList && route.page === 'chat') render();
      return;
    }
    const snapshotAuthorIds = [...new Set(sessions.map(row => row.character_snapshot_author_id).filter(Boolean))];
    if (snapshotAuthorIds.length) void loadChatSessionAuthorProfiles(user.id, snapshotAuthorIds);
    const latestDeletedSessions = readDeletedChatTombstones(user.id).sessions;
    const beforeFilterCount = sessions.length;
    sessions = sessions.filter(row => !latestDeletedSessions[row.id]);
    if (sessions.length !== beforeFilterCount) {
      for (const [sessionId, cached] of Object.entries(state.sessions || {})) {
        if (latestDeletedSessions[sessionId] && cached?.cloudOwned && cached.cloudOwnerUid === user.id) delete state.sessions[sessionId];
      }
      persist(); cacheSessionsForUser(user.id);
    }
    const parseBool = value => value === true || value === 'true';
    for (const row of sessions) {
      if (!isUuid(row.id) || !isUuid(row.character_id)) continue;
      if (row.character_snapshot_id && row.character_snapshot_id !== row.character_id) {
        console.error('雲端聊天角色快照 ID 不一致，已略過此聊天：', row.id); continue;
      }
      const snapshot = {id:row.character_id,name:row.character_name||'角色',authorId:row.character_snapshot_author_id||'',visibility:'private',reviewStatus:'draft'};
      const existing = state.sessions[row.id];
      const opening = row.session_opening_message && typeof row.session_opening_message === 'object'
        ? row.session_opening_message
        : existing?.initialOpeningMessage || (String(row.character_snapshot_opening || '').trim()
          ? {text:String(row.character_snapshot_opening),at:row.created_at ? new Date(row.created_at).getTime() : Date.now()}
          : null);
      const pending = row.session_pending_turn && typeof row.session_pending_turn === 'object'
        ? row.session_pending_turn : null;
      const marker = row.session_has_user_message;
      const existingHasPlayerMessage=(existing?.messages||[]).some(message=>
        message.role==='user'&&String(message.text||'').trim()
      );
      const cloudHasUserMessage = confirmedUserMessageSessionIds.has(row.id)||(
        marker === null || marker === undefined
          ? (existing?.cloudHasUserMessage===true||existingHasPlayerMessage ? true : null)
          : (parseBool(marker)||existingHasPlayerMessage)
      );
      const latestAssistantAt=Number(row.session_last_assistant_message_at)||Number(existing?.lastAssistantMessageAt||0)||0;
      const rawLastReadAt=Number(row.session_last_read_at)||Number(existing?.lastReadAt||0)||0;
      const safeLastReadAt=latestAssistantAt>0?Math.min(rawLastReadAt,latestAssistantAt):0;
      state.sessions[row.id] = {
        ...(existing || {}), id:row.id, characterId:row.character_id,
        characterName:row.character_name || snapshot.name || '角色', name:row.session_name || existing?.name || '',
        archived:parseBool(row.session_archived) || row.status === 'archived',
        chatMode:row.chat_mode || existing?.chatMode || null,
        encounterMetadata:row.session_encounter_metadata && typeof row.session_encounter_metadata==='object' && !Array.isArray(row.session_encounter_metadata)
          ? row.session_encounter_metadata : existing?.encounterMetadata || null,
        encounterMode:row.chat_mode === 'encounter' || parseBool(row.session_encounter_mode) ||
          (!!row.session_encounter_metadata && typeof row.session_encounter_metadata==='object' && !Array.isArray(row.session_encounter_metadata)),
        // chat_mode is authoritative; stale session_data.storyMode must not hide Story-only UI.
        storyMode:row.chat_mode!==null&&row.chat_mode!==undefined
          ? row.chat_mode==='story'
          : parseBool(row.session_story_mode)||existing?.storyMode===true,
        storyWorldState:row.session_story_world_state&&typeof row.session_story_world_state==='object'?row.session_story_world_state:existing?.storyWorldState||null,
        encounterPlace:row.session_encounter_place || existing?.encounterPlace || null,
        encounterVisuals:row.session_encounter_visuals&&typeof row.session_encounter_visuals==='object'?row.session_encounter_visuals:existing?.encounterVisuals||null,
        encounterDay:row.session_encounter_day || existing?.encounterDay || null,
        encounterSummary:row.session_encounter_summary || existing?.encounterSummary || '',
        encounterEndedAt:row.session_encounter_ended_at ? Date.parse(row.session_encounter_ended_at)||Number(row.session_encounter_ended_at)||null : existing?.encounterEndedAt||null,
        encounterTemporarilyLeftAt:Number(row.session_encounter_temporarily_left_at)||existing?.encounterTemporarilyLeftAt||null,
        hidden:parseBool(row.session_hidden), pinned:parseBool(row.session_pinned),
        startedAt:Number(row.session_started_at) || (existing?.startedAt || (row.created_at ? new Date(row.created_at).getTime() : Date.now())),
        updatedAt:row.updated_at ? new Date(row.updated_at).getTime() : Number(existing?.updatedAt || 0),
        lastMessagePreview:row.session_last_message_preview || existing?.lastMessagePreview || '',
        lastMessageAt:Number(row.session_last_message_at) || Number(existing?.lastMessageAt || 0) || (row.updated_at ? new Date(row.updated_at).getTime() : 0),
        lastAssistantMessageAt:latestAssistantAt,
        lastReadAt:safeLastReadAt,
        archivedAt:Number(row.session_archived_at) || existing?.archivedAt || null, persona:row.session_persona || existing?.persona || '',
        personaCustom:row.session_persona_custom===null||row.session_persona_custom===undefined
          ? existing?.personaCustom===true : parseBool(row.session_persona_custom),
        suggestions:row.session_suggestions === null || row.session_suggestions === undefined ? existing?.suggestions !== false : row.session_suggestions !== 'false',
        background:row.session_background || existing?.background || 'avatar',
        memories:Array.isArray(existing?.memories) ? existing.memories : [],
        album:Array.isArray(existing?.album) ? existing.album : [],
        pendingTurn:pending && isUuid(pending.turnId) && isUuid(pending.userMessageId) && isUuid(pending.assistantMessageId)
          ? {turnId:pending.turnId,userMessageId:pending.userMessageId,assistantMessageId:pending.assistantMessageId,createdAt:Number(pending.createdAt)||Date.now()} : null,
        initialOpeningMessage:opening && String(opening.text || '').trim() ? {text:String(opening.text),at:Number(opening.at)||Date.now()} : null,
        messages:Array.isArray(existing?.messages) ? existing.messages : [],
        cloudHasUserMessage, cloudSessionDataLoaded:false, cloudMessagesLoaded:false,
        cloudHasMoreMessages:false, cloudOldestMessageCursor:null,
        cloudMessagesLoading:false, cloudMessagesError:'',
        cloudOwned:true, cloudOwnerUid:user.id,
        cloudCharacterSnapshot:existing?.cloudCharacterSnapshotLoaded===true?existing.cloudCharacterSnapshot:snapshot,
        cloudCharacterSnapshotLoaded:existing?.cloudCharacterSnapshotLoaded===true,
        cloudSnapshotNeedsRepair:!row.character_snapshot_id,
        cloudUpdatedAt:row.updated_at || null
      };
      state.sessions[row.id]=compactCloudSessionForLocalStorage(state.sessions[row.id]);
      if (snapshot.id === row.character_id) {
        const existingCharacterIndex = state.characters.findIndex(character => character.id === row.character_id);
        if (existingCharacterIndex >= 0) {
          const existingCharacter = state.characters[existingCharacterIndex];
          if (Object.prototype.hasOwnProperty.call(snapshot,'authorId') && (snapshot.authorId === null || isUuid(snapshot.authorId))) {
            state.characters[existingCharacterIndex] = {
              ...existingCharacter, authorId:snapshot.authorId,
              creatorDisplayName:snapshot.creatorDisplayName ?? existingCharacter.creatorDisplayName ?? '',
              creatorHandleSnapshot:snapshot.creatorHandleSnapshot ?? existingCharacter.creatorHandleSnapshot ?? '',
              accountArchivedAt:snapshot.accountArchivedAt ?? existingCharacter.accountArchivedAt ?? null,
              visibility:snapshot.visibility ?? existingCharacter.visibility
            };
          }
        } else {
          state.characters.push({...snapshot, id:row.character_id, name:snapshot.name || row.character_name || '角色',
            visibility:'private', reviewStatus:'draft',
            authorId:Object.prototype.hasOwnProperty.call(snapshot,'authorId') && snapshot.authorId !== '' ? snapshot.authorId : null,
            creatorDisplayName:snapshot.creatorDisplayName || '', creatorHandleSnapshot:snapshot.creatorHandleSnapshot || '',
            accountArchivedAt:snapshot.accountArchivedAt || null, owner:false, cloudSnapshotOnly:true});
        }
      }
      changed = true;
    }
    if (changed) persist();
    if (!onlySessionId && route.page === 'conversation' && route.id && !state.sessions[route.id]) { go({page:'chat'}); return; }
    if (pagedList && route.page === 'chat') render();
    else if (changed && (!onlySessionId || route.page === 'chat' || route.page === 'conversation')) render();
  } catch (error) {
    if(!onlySessionId&&options.listPage!==false&&!options.searchQuery)chatSessionListPager.loading=false;
    console.error('雲端聊天載入失敗：', error);
    if (state.account?.uid === user.id) toast('雲端聊天載入失敗：' + error.message);
  }

  }

  global.PoyozzChatSessionSync = Object.freeze({ load });
})(window);
