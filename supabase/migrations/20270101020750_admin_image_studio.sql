create table if not exists admin_private.image_studio_prompt_templates (
  template_key text primary key,
  display_name text not null,
  prompt_text text not null,
  is_enabled boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists admin_private.image_studio_generations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references auth.users(id) on delete set null,
  purpose text not null check (purpose in ('encounter_scene','character_intro','event_banner','character_portrait','custom')),
  prompt_text text not null,
  model text not null,
  aspect_ratio text not null,
  width integer,
  height integer,
  storage_path text not null,
  cost_usd numeric(14,8),
  billing_status text not null default 'pending' check (billing_status in ('confirmed','pending','unavailable')),
  duration_ms integer,
  status text not null default 'success' check (status in ('success','failed')),
  provider_request_id text,
  error_code text,
  created_at timestamptz not null default now()
);
alter table admin_private.image_studio_prompt_templates enable row level security;
alter table admin_private.image_studio_prompt_templates force row level security;
alter table admin_private.image_studio_generations enable row level security;
alter table admin_private.image_studio_generations force row level security;
revoke all on admin_private.image_studio_prompt_templates from anon, authenticated;
revoke all on admin_private.image_studio_generations from anon, authenticated;
grant select,insert,update on admin_private.image_studio_prompt_templates to service_role;
grant select,insert on admin_private.image_studio_generations to service_role;
insert into admin_private.image_studio_prompt_templates(template_key,display_name,prompt_text) values
('encounter_scene','相遇場景','生成 POYOZZ 相遇地圖使用的場景背景。延續網站既有的韓系精緻半寫實厚塗插畫風格，柔和自然光、細膩材質、豐富但不雜亂的環境細節、具有 2.5D 空間深度。畫面以環境為主，不要人物特寫、不要 UI、不要地圖標記、不要文字。場景內容：{{description}}'),
('character_intro','角色簡介','製作 POYOZZ 角色介紹用的直式長篇小說式視覺介紹頁，不是單純角色立繪。將角色形象、代表性場景、故事氛圍與精緻裝飾排版融合，呈現高級韓系網路小說／角色故事介紹美術。沿用網站韓系半寫實厚塗插畫、柔和光影與香檳色系。預留清楚的標題與簡介文字區域，不要生成亂碼或假文字。角色與故事內容：{{description}}'),
('event_banner','活動 Banner','製作 POYOZZ 官方活動橫幅主視覺。沿用網站香檳金、奶油白、玻璃質感與精緻韓系半寫實插畫風格，主題鮮明、構圖有層次，保留活動標題、日期及說明的乾淨留白區域。不要生成亂碼或假文字。活動內容：{{description}}'),
('character_portrait','角色圖片','生成符合 POYOZZ 網站既有角色插畫風格的角色形象圖。韓系精緻半寫實厚塗、細膩髮絲與服裝材質、自然柔和光影、精緻五官、穩定且有辨識度的角色設計。避免照片寫實、低幼卡通與過度塑膠感。角色設定：{{description}}')
on conflict (template_key) do nothing;
