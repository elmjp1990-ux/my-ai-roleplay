(function installEncounterScenePresentation(){
  const processEncounterSpriteBackdrop=(image,source)=>{
    image.crossOrigin='anonymous';
    image.onerror=()=>{
      image.dataset.encounterProcessed=source;
      image.classList.add('encounter-auto-bg-fallback');
      image.onload=null;
      image.onerror=null;
    };
    image.onload=()=>{
      if(image.dataset.encounterProcessed===source)return;
      try{
        const canvas=document.createElement('canvas');
        canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(image,0,0);
        const frame=ctx.getImageData(0,0,canvas.width,canvas.height),pixels=frame.data,w=canvas.width,h=canvas.height,total=w*h;
        const visited=new Uint8Array(total),stack=new Int32Array(total);let top=0;
        const neutralBackdrop=i=>{
          const p=i*4,r=pixels[p],g=pixels[p+1],b=pixels[p+2];
          return (r+g+b)/3>=140&&Math.max(r,g,b)-Math.min(r,g,b)<=42;
        };
        const push=i=>{if(i>=0&&i<total&&!visited[i]&&neutralBackdrop(i)){visited[i]=1;stack[top++]=i;}};
        for(let x=0;x<w;x++){push(x);push((h-1)*w+x);}
        for(let y=0;y<h;y++){push(y*w);push(y*w+w-1);}
        while(top){
          const i=stack[--top],p=i*4;pixels[p+3]=0;
          const x=i%w,y=(i/w)|0;
          if(x>0)push(i-1);if(x<w-1)push(i+1);if(y>0)push(i-w);if(y<h-1)push(i+w);
        }
        ctx.putImageData(frame,0,0);
        const result=canvas.toDataURL('image/png');
        image.dataset.encounterProcessed=source;
        image.onload=null;
        image.src=result;
      }catch(error){
        image.dataset.encounterProcessed=source;
        image.classList.add('encounter-auto-bg-fallback');
        image.onload=null;
      }
    };
    image.src=source;
  };
  const splitEncounterBeats=(value)=>{
    const source=String(value||'').replace(/\r\n?/g,'\n').replace(/[ \t]+\n/g,'\n').trim();
    if(!source)return [];
    const paragraphs=source.split(/\n+/).map(x=>x.trim()).filter(Boolean);
    const beats=[];
    const pushSentence=(text,speakerPrefix='')=>{
      const cleaned=String(text||'').replace(/^\s*[-•]+\s*/,'').trim();
      if(!cleaned)return;
      const value=speakerPrefix? speakerPrefix+cleaned:cleaned;
      if(cleaned.length>58&&!cleaned.includes('*')){
        const clauses=cleaned.split(/(?<=[，,、；;：:])/u).map(x=>x.trim()).filter(Boolean);
        if(clauses.length>1){
          let chunk='';
          for(const clause of clauses){
            if(chunk&&chunk.length+clause.length>48){beats.push((speakerPrefix||'')+chunk);chunk=clause;}
            else chunk+=clause;
          }
          if(chunk)beats.push((speakerPrefix||'')+chunk);
          return;
        }
        for(let i=0;i<cleaned.length;i+=48)beats.push((speakerPrefix||'')+cleaned.slice(i,i+48));
        return;
      }
      beats.push(value);
    };
    for(const paragraph of paragraphs){
      const match=paragraph.match(/^([^:：\n]{1,40})[:：]\s*(.*)$/u);
      const speakerPrefix=match?match[1].trim()+'：':'';
      const body=match?match[2]:paragraph;
      const sentences=body.match(/(?:\*(?!\*)[^*]*\*(?!\*)|[^。！？!?；;])+(?:[。！？!?；;」』”’"）)】]*)?/gu)||[body];
      for(const sentence of sentences){
        const segments=sentence.split(/(\*(?!\*)[^*]+?\*(?!\*))/gu).filter(Boolean);
        for(const segment of segments){const part=segment.trim();if(part)pushSentence(part,speakerPrefix);}
      }
    }
    return beats;
  };
  const encounterBeatMarkup=(value,character,playerNames=[])=>{
    const source=String(value||'');
    const match=source.match(/^([^:：\n]{1,40})[:：]\s*(.*)$/u);
    const body=match?match[2]:source;
    const roles=character?[{id:character.id||character.characterId||null,name:character.name||character.display_name||character.character_name||'角色',image:character.image||character.avatar_url||''}]:[];
    const parsed=typeof parseRoleplaySegments==='function'
      ?parseRoleplaySegments(source,roles,{allowUnknownSpeakers:true,playerNames})
      :[];
    const speaker=parsed.find(segment=>segment.kind==='character'||segment.kind==='temporary');
    const parts=body.split(/(\*(?!\*)[^*]+?\*(?!\*))/gu).filter(Boolean);
    const isNarration=p=>p[0]==='*'&&p[1]!=='*'&&p[p.length-1]==='*'&&p[p.length-2]!=='*';
    const hasSpeech=parts.some(p=>!isNarration(p)&&p.trim());
    return{speakerName:hasSpeech?(speaker?.speakerName||''):'',html:parts.map(p=>isNarration(p)?'<em>'+e(p.slice(1,-1))+'</em>':e(p)).join(''),hasSpeech};
  };
  const encounterTypingMarkup=(name)=>'<div class="encounter-typing-indicator" role="status" aria-live="polite"><span>'+e(name)+' 正在回覆...</span><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>';
  const applyEncounterDialogue=(panel,session)=>{
    const messages=panel?.querySelector('.messages');
    if(!messages)return;
    const allMessages=Array.isArray(session?.messages)?session.messages:[];
    const openingText=String(session?.initialOpeningMessage?.text||'').trim();
    const latestReply=[...allMessages].reverse().find(m=>m&&m.role==='assistant'&&String(m.text??m.content??'').trim())||
      (openingText?{id:'opening-'+session.id,content:openingText}:null);
    const raw=String(latestReply?.text??latestReply?.content??'').trim();
    const hasStarted=!!raw;
    let latestUserIndex=-1,latestAssistantIndex=-1;
    for(let i=0;i<allMessages.length;i++){
      const message=allMessages[i];
      if(message?.role==='user')latestUserIndex=i;
      if(message?.role==='assistant'&&String(message.text??message.content??'').trim())latestAssistantIndex=i;
    }
    const hasAnyPlayerTurn=latestUserIndex>=0;
    const hasAssistantTurnReply=hasAnyPlayerTurn&&latestAssistantIndex>latestUserIndex;
    const composer=panel.querySelector('.composer');
    if(composer){
      const input=composer.querySelector('#messageInput');
      const characterName=String(sessionCharacter(session)?.name||sessionCharacter(session)?.display_name||'角色').trim();
      if(input)input.placeholder=hasAnyPlayerTurn?'留空發送，角色會繼續說下去':'先跟'+characterName+'打招呼，或者留空發送，讓'+characterName+'發現你';
      const suggestions=composer.querySelector('.suggestions');
      if(suggestions)suggestions.hidden=!hasAssistantTurnReply;
    }
    if(!hasStarted){
      messages.innerHTML=session.activeTurnInFlight?encounterTypingMarkup(String(sessionCharacter(session)?.name||'角色')):'';
      messages.classList.remove('encounter-dialogue-ready');
      messages.dataset.encounterBeatKey='opening-input:'+session.id;
      messages.dataset.encounterBeatIndex='0';
      return;
    }
    const beats=raw?splitEncounterBeats(raw):[];
    const beatKey=String(latestReply?.id||latestReply?.createdAt||latestReply?.timestamp||raw.slice(0,48))+':'+raw.length+':'+beats.length;
    if(session.encounterBeatKey!==beatKey){session.encounterBeatKey=beatKey;session.encounterBeatIndex=0;}
    const idx=Math.min(Math.max(0,Number(session.encounterBeatIndex)||0),Math.max(0,beats.length-1));
    const speakerCharacter=sessionCharacter(session);
    const speakerName=String(speakerCharacter?.name||speakerCharacter?.display_name||speakerCharacter?.character_name||'角色').trim();
    const beat=beats[idx]||'';
    const formattedBeat=encounterBeatMarkup(beat,speakerCharacter,typeof currentPlayerSpeakerNames==='function'?currentPlayerSpeakerNames():[]);
    const speakerLabel=formattedBeat.hasSpeech&&formattedBeat.speakerName?'<span class="encounter-speaker-label">'+e(formattedBeat.speakerName)+'</span>':'';
    const replayButton=idx===beats.length-1?'<button type="button" class="encounter-dialogue-replay" data-action="encounter-replay-beat">再看一次</button>':'';
    const dialogueMarkup=beats.length
      ? '<div class="encounter-dialogue-stack"><div role="group" tabindex="0" class="encounter-dialogue-beat" data-action="encounter-next-beat" aria-label="相遇劇情內容，按 Enter 或空白鍵繼續">'+speakerLabel+'<span class="encounter-dialogue-text">'+formattedBeat.html+'</span><span class="encounter-dialogue-footer">'+replayButton+'<span class="encounter-dialogue-hint">'+(idx<beats.length-1?'點擊繼續　⌄':'劇情已讀完')+'</span></span></div></div>'
      : '<div class="encounter-dialogue-empty" aria-hidden="true"></div>';
    messages.innerHTML=dialogueMarkup+(session.activeTurnInFlight&&!hasAssistantTurnReply?encounterTypingMarkup(speakerName):'');
    messages.classList.toggle('encounter-dialogue-ready',beats.length>0);
    if(composer){
      const suggestions=composer.querySelector('.suggestions');
      if(suggestions)suggestions.hidden=!hasAssistantTurnReply||(beats.length>0&&idx<beats.length-1);
      composer.classList.toggle('encounter-awaiting-beat',beats.length>0&&idx<beats.length-1);
    }
    messages.dataset.encounterBeatKey=beatKey;
    messages.dataset.encounterBeatIndex=String(idx);
  };
  const encounterRenderLifecycle=window.PoyozzChatRenderLifecycle;
  if(encounterRenderLifecycle){
    encounterRenderLifecycle.register('afterSingleConversation','encounter.single-scene',({session:renderSession,panel:renderPanel})=>{
      const session=renderSession||currentSession();
      const panel=renderPanel||$('view')?.querySelector('.chat-main');
      if(!session?.encounterMode||!panel)return;
      panel.classList.add('encounter-scene');
      const character=sessionCharacter(session);
      const selectedBackgroundPath=safeImage(session?.encounterVisuals?.sceneBackgroundPath||'');
      const sceneImage=safeImage(selectedBackgroundPath||character?.encounterSceneImage||session?.encounterSceneImage||character?.sceneImage||'');
      const defaultSceneImage='./encounter-default-scene.webp';
      panel.style.setProperty('--encounter-scene-photo','url('+JSON.stringify(sceneImage||defaultSceneImage)+')');
      panel.dataset.encounterPlace=session.encounterPlace||'';
      const selectedIllustrationId=typeof session?.encounterVisuals?.illustrationId==='string'?session.encounterVisuals.illustrationId:'';
      const selectedGalleryAsset=selectedIllustrationId
        ? (character?.galleryIllustrations||[]).find(asset=>asset?.id===selectedIllustrationId)
        : null;
      const selectedGalleryImage=safeImage(selectedGalleryAsset?.src||'');
      const dedicatedSprite=safeImage(character?.encounterPortraitImage||character?.halfBodyImage||character?.transparentPortrait||character?.encounterSprite||'');
      const sceneIllustration=safeImage(selectedGalleryImage||character?.galleryIllustrations?.[0]?.src||'');
      const halfBodyImage=selectedGalleryImage||dedicatedSprite||sceneIllustration;
      const useGallerySprite=!!selectedGalleryImage||!dedicatedSprite;
      let existingSprite=panel.querySelector('.encounter-character-sprite');
      const missingArt=panel.querySelector('.encounter-missing-art');
      if(halfBodyImage){
        if(missingArt)missingArt.remove();
        if(!existingSprite){
          existingSprite=document.createElement('img');
          existingSprite.className='encounter-character-sprite';
          existingSprite.dataset.encounterCharacterImage='true';
          existingSprite.alt='';
          existingSprite.setAttribute('aria-hidden','true');
          existingSprite.loading='eager';
          panel.insertBefore(existingSprite,panel.firstChild);
        }
        existingSprite.dataset.encounterCharacterImage='true';
        existingSprite.classList.toggle('encounter-card-portrait-fallback',useGallerySprite);
        if(existingSprite.dataset.encounterSource!==halfBodyImage){
          existingSprite.dataset.encounterSource=halfBodyImage;
          existingSprite.dataset.encounterProcessed='';
          existingSprite.classList.remove('encounter-auto-bg-fallback');
          processEncounterSpriteBackdrop(existingSprite,halfBodyImage);
        }
      }else{
        if(existingSprite)existingSprite.remove();
        let artNote=missingArt;
        if(!artNote){
          artNote=document.createElement('div');
          artNote.className='encounter-missing-art';
          artNote.textContent='正在載入角色立繪…';
          artNote.setAttribute('aria-hidden','true');
          panel.insertBefore(artNote,panel.firstChild);
        }
        if(character?.id){
          const encounterSessionId=session.id;
          void hydrateEncounterGalleryIllustration(character.id,selectedIllustrationId||null).then(asset=>{
            if(!panel.isConnected||currentSession()?.id!==encounterSessionId)return;
            if(asset?.src){
              if(panel.querySelector('.encounter-character-sprite'))return;
              const sprite=document.createElement('img');
              sprite.className='encounter-character-sprite encounter-card-portrait-fallback';
              sprite.dataset.encounterCharacterImage='true';
              sprite.alt='';
              sprite.setAttribute('aria-hidden','true');
              sprite.loading='eager';
              sprite.dataset.encounterSource=asset.src;
              if(asset.path)sprite.dataset.characterIllustrationPath=asset.path;
              processEncounterSpriteBackdrop(sprite,asset.src);
              panel.insertBefore(sprite,panel.firstChild);
              panel.querySelector('.encounter-missing-art')?.remove();
            }else if(artNote.isConnected){
              artNote.textContent='角色半立繪素材待補';
            }
          }).catch(error=>{
            if(artNote.isConnected)artNote.textContent='角色立繪暫時無法載入';
            console.warn('相遇場景立繪延遲載入失敗：',error?.message||error);
          });
        }else if(artNote){
          artNote.textContent='角色半立繪素材待補';
        }
      }
      const title=panel.querySelector('.chat-heading');
      if(title){
        let tag=title.querySelector('.encounter-scene-label');
        const identityRow=title.querySelector('.row.grow');
        const controlsRow=title.querySelector('.row.between>.row:last-child');
        if(!tag){
          tag=document.createElement('span');tag.className='encounter-scene-label';tag.textContent='✦ 相遇模式';
          tag.style.cssText='font-size:10px;letter-spacing:.04em;color:#f1f1f4;padding:3px 7px;border-radius:999px;background:rgba(225,226,232,.13);border:1px solid rgba(255,255,255,.18);white-space:nowrap';
        }
        const modeIcon=title.querySelector('.encounter-mode-icon,[data-encounter-mode-icon]');
        const menuButton=controlsRow?.querySelector('[data-action="chat-settings-menu"]');
        if(controlsRow){
          if(modeIcon)controlsRow.insertBefore(modeIcon,menuButton||null);
          controlsRow.insertBefore(tag,menuButton||null);
        }
        let affinityChip=title.querySelector('.encounter-affinity-chip');
        if(!affinityChip){affinityChip=document.createElement('span');affinityChip.className='encounter-affinity-chip';}
        const nameNode=identityRow?.querySelector('.chat-name');
        if(identityRow&&nameNode){
          let stack=identityRow.querySelector('.encounter-identity-stack');
          if(!stack){stack=document.createElement('div');stack.className='encounter-identity-stack';nameNode.before(stack);stack.appendChild(nameNode);}
          if(!stack.contains(affinityChip))stack.appendChild(affinityChip);
        }else if(controlsRow&&!controlsRow.contains(affinityChip)){controlsRow.appendChild(affinityChip);}
        window.PoyozzRelationshipStatusUI?.hydrateEncounterChip(session,affinityChip);
      }
      const input=panel.querySelector('.composer #messageInput');
      if(input)input.setAttribute('aria-label','相遇模式對話');
      applyEncounterDialogue(panel,session);
    });
    encounterRenderLifecycle.register('afterMessages','encounter.progressive-dialogue',({session:renderSession,panel:renderPanel})=>{
      const session=renderSession||currentSession();
      if(!session?.encounterMode)return;
      const panel=renderPanel||$('view')?.querySelector('.chat-main');
      if(panel){panel.classList.add('encounter-scene');applyEncounterDialogue(panel,session);}
    });
  }
  document.addEventListener('click',event=>{
    const target=event.target.closest('[data-action="encounter-next-beat"],[data-action="encounter-replay-beat"]');
    if(!target)return;
    const session=currentSession();
    if(!session?.encounterMode)return;
    const panel=target.closest('.chat-main');
    const messages=panel?.querySelector('.messages');
    if(!messages)return;
    const key=messages.dataset.encounterBeatKey||'';
    const latestReply=[...(session.messages||[])].reverse().find(m=>m.role!=='user'&&String(m.text||m.content||'').trim());
    const raw=String(latestReply?.text||latestReply?.content||'').trim();
    const beats=splitEncounterBeats(raw);
    if(session.encounterBeatKey!==key){session.encounterBeatKey=key;session.encounterBeatIndex=0;}
    if(target.dataset.action==='encounter-replay-beat')session.encounterBeatIndex=0;
    else if((session.encounterBeatIndex||0)<beats.length-1)session.encounterBeatIndex=(session.encounterBeatIndex||0)+1;
    else return;
    persist();renderConversation();
  });
  document.addEventListener('keydown',event=>{
    if(event.key!=='Enter'&&event.key!==' ')return;
    const beat=event.target.closest('.encounter-dialogue-beat[role="group"]');
    if(!beat||event.target.closest('.encounter-dialogue-replay'))return;
    event.preventDefault();
    beat.click();
  });


})();
