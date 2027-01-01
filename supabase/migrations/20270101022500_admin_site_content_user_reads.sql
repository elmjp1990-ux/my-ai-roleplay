create table if not exists admin_private.site_content_user_reads (
  content_id uuid not null references admin_private.site_content_items(id) on delete cascade,
  user_id uuid not null,
  read_at timestamptz not null default now(),
  primary key(content_id,user_id)
);
create index if not exists site_content_user_reads_user_idx on admin_private.site_content_user_reads(user_id,read_at desc);
revoke all on admin_private.site_content_user_reads from public, anon, authenticated;
