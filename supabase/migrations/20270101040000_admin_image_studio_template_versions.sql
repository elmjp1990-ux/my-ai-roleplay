create table if not exists admin_private.image_studio_prompt_template_versions (
  id uuid primary key default gen_random_uuid(),
  template_key text not null references admin_private.image_studio_prompt_templates(template_key) on delete cascade,
  version_number integer not null check (version_number > 0),
  prompt_text text not null,
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique(template_key, version_number)
);
alter table admin_private.image_studio_prompt_template_versions enable row level security;
alter table admin_private.image_studio_prompt_template_versions force row level security;
revoke all on admin_private.image_studio_prompt_template_versions from anon, authenticated;
grant select,insert on admin_private.image_studio_prompt_template_versions to service_role;