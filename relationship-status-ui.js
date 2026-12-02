(function(){
  const render=(s,c)=>{
    const stage=String(s.encounterRelationshipStage||"first_meeting");
    const events=Array.isArray(s.encounterRelationshipEvents)?s.encounterRelationshipEvents:[];
    const current=String(s.encounterRelationshipStatus||"single");
    const status=current!=="single"||events.length?current:"unresolved";
    c.innerHTML=window.PoyozzAffinityUI?.render(s.encounterAffinity,stage,"encounter",status)||"";
    c.setAttribute("role","status");
    c.setAttribute("aria-label","目前關係："+(window.PoyozzAffinityUI?.labels?.[stage]||"陌生人")+
      ((window.PoyozzAffinityUI?.statusLabels?.[status])?"（"+window.PoyozzAffinityUI.statusLabels[status]+"）":""));
  };
  window.PoyozzRelationshipStatusUI={hydrateEncounterChip(s,c){
    if(!s?.id||!c)return;
    render(s,c);
    if(c.dataset.relationshipStatusSessionId===String(s.id))return;
    c.dataset.relationshipStatusSessionId=String(s.id);
    const client=window.mySupabase;
    if(!client?.rpc)return;
    void client.rpc("get_relationship_status",{p_session_id:s.id}).then(result=>{
      const row=Array.isArray(result?.data)?result.data[0]:result?.data;
      if(result?.error||!row||!c.isConnected||c.dataset.relationshipStatusSessionId!==String(s.id))return;
      s.encounterAffinity=Number.isInteger(row.affinity)?row.affinity:s.encounterAffinity;
      s.encounterRelationshipStage=String(row.relationship_stage||s.encounterRelationshipStage||"first_meeting");
      s.encounterRelationshipEvents=Array.isArray(row.events)?row.events:[];
      const resolved=String(row.relationship_status||"single")!=="single"||s.encounterRelationshipEvents.length>0;
      s.encounterRelationshipStatus=resolved?String(row.relationship_status||"single"):"unresolved";
      render(s,c);
    }).catch(error=>console.warn("Encounter relationship status read failed:",error?.message||error));
  }};
})();