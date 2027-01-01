create table if not exists admin_private.site_content_items (
  id uuid primary key default gen_random_uuid(),
  item_type text not null check (item_type in ('explore_banner','system_announcement','activity')),
  title text not null,
  body text not null default '',
  image_url text,
  cta_text text,
  cta_url text,
  target_type text not null default 'all' check (target_type in ('all','selected')),
  target_user_ids uuid[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','scheduled','published','archived')),
  display_order integer not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint site_content_target_selected check (target_type <> 'selected' or cardinality(target_user_ids) > 0)
);
create index if not exists site_content_items_type_status_idx on admin_private.site_content_items(item_type,status,display_order);
revoke all on admin_private.site_content_items from public, anon, authenticated;
