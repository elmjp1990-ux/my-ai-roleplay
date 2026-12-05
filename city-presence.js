(function (global) {
  'use strict';

  const isSleepingSchedule=(activity='',scene='')=>{
  const status=(activity+' '+scene).normalize('NFKC').replace(/準備(?:要)?睡覺/g,'');
  // Explicit on-call/standby instructions take priority over generic rest words such as 補眠.
  // Deep-sleep descriptions remain unavailable even if unrelated standby wording appears.
  if(/熟睡|沉睡|酣睡|安睡|睡得很沉|深層睡眠/.test(status))return true;
  if(/待命|隨時.{0,8}(接聽|接電話|聯絡|回應)|保持.{0,8}(待命|開機)|手機.{0,12}(接聽|待命)|可.{0,4}(接聽|聯絡)|接聽電話/.test(status))return false;
  return /(睡著|睡着|睡覺|睡眠|睡夢|淺眠|入睡|睡去|午睡|補眠|就寢)/.test(status);
  };
  const isCurrentCityCharacterEligible=(person)=>{
  const live=(Array.isArray(state.characters)?state.characters:[]).find(item=>item?.id===person?.id);
  return !!live&&live.visibility==='public'&&!live.deletedAt&&live.cloudPublic!==false&&live.localOnly!==true&&!String(live.id||'').startsWith('seed-')&&accessible(live);
  };
  const getCityPresence=(place,sourceCharacters=state.characters)=>{
  const sceneKey=place;
  if(!sceneKey)return [];
  return (Array.isArray(sourceCharacters)?sourceCharacters:[]).filter(character=>{
  if(character?.visibility!=='public'||character.deletedAt||!accessible(character))return false;
  const schedules=Array.isArray(character.encounterSchedules)?character.encounterSchedules:[];
  return schedules.some(row=>row?.location_key===sceneKey);
  }).map(character=>{
  const row=(Array.isArray(character.encounterSchedules)?character.encounterSchedules:[])
  .find(item=>item?.location_key===sceneKey);
  return {...character,cityStartTime:String(row?.start_time||'').slice(0,5),cityEndTime:String(row?.end_time||'').slice(0,5),cityActivity:row?.activity||'',citySceneDescription:row?.scene_description||''};
  });
  };
  

  global.PoyozzCityPresence = Object.freeze({ isSleepingSchedule, getCityPresence });
})(window);
