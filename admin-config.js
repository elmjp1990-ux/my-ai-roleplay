'use strict';
(() => {
  window.POYOZZAdminConfig = Object.freeze({
    roleNames: {
    super_admin: '超級管理員',
    operations_admin: '營運管理員',
    support_admin: '客服管理員',
    finance_admin: '財務管理員',
    technical_admin: '技術管理員'
  },
    modules: [
    {key:'dashboard.read',title:'管理總覽',description:'管理中心入口、系統狀態與管理摘要。',symbol:'⌂'},
    {key:'automation.read',title:'自動化中心',description:'排程、角色訊息、任務佇列與執行紀錄。',symbol:'⟳'},
    {key:'ai.read',title:'AI 與成本',description:'模型用量、生成紀錄、Token 與成本追蹤。',symbol:'✧'},
    {key:'players.read',title:'玩家管理',description:'玩家帳號、狀態、回報與客服處理。',symbol:'♙'},
    {key:'chats.read',title:'聊天室診斷',description:'聊天室狀態、回合錯誤與生成失敗事件，不顯示對話正文。',symbol:'☷'},
    {key:'characters.read',title:'角色管理',description:'角色內容、作者、審核與生成狀態。',symbol:'♧'},
    {key:'payments.read',title:'付款管理',description:'付款訂單、交易狀態與退款作業。',symbol:'◇'},
    {key:'wallet.read',title:'錢包與鑽石',description:'鑽石、銀幣、異動紀錄與對帳。',symbol:'◈'},
    {key:'content.read',title:'內容管理',description:'公告、活動、條款與站內訊息。',symbol:'▤'},
    {key:'assets.read',title:'素材管理',description:'圖片、場景、角色素材與儲存空間。',symbol:'▧'},
    {key:'system.read',title:'系統設定',description:'服務設定、功能開關與環境資訊。',symbol:'⚙'},
    {key:'admin.memberships.read',title:'管理員與權限',description:'管理員帳號、角色分派與權限設定。',symbol:'♧'},
    {key:'audit.read',title:'操作稽核',description:'管理員登入、操作事件與安全紀錄。',symbol:'≋'}
  ],
    actionByPermission: {
    'dashboard.read':'dashboard','players.read':'players','characters.read':'characters',
    'ai.read':'ai','wallet.read':'wallet','audit.read':'audit','admin.memberships.read':'memberships','automation.read':'automation','chats.read':'chats','payments.read':'payments','content.read':'content','assets.read':'assets','system.read':'system'
  }
  });
})();
