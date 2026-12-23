begin;

create table if not exists public.ai_generation_raw_records (
  id uuid primary key default gen_random_uuid(),
  generation_id uuid not null,
  feature_type text not null check (char_length(feature_type) between 1 and 80),
  user_id uuid references auth.users(id) on delete set null,
  provider text,
  model text,
  provider_request_id text,
  request_prompt text,
  raw_output_text text,
  raw_response_body text,
  response_body_truncated boolean not null default false,
  status text not null check (status in ('success','failed','timeout','rejected','pending')),
  error_code text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  unique (generation_id)
);

create index if not exists ai_generation_raw_records_expiry_idx
  on public.ai_generation_raw_records (expires_at);
create index if not exists ai_generation_raw_records_feature_created_idx
  on public.ai_generation_raw_records (feature_type, created_at desc);

alter table public.ai_generation_raw_records enable row level security;
revoke all on table public.ai_generation_raw_records from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_generation_raw_records to service_role;

create or replace function public.purge_expired_ai_generation_raw_records()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare deleted_count bigint;
begin
  delete from public.ai_generation_raw_records where expires_at <= now();
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.purge_expired_ai_generation_raw_records() from public, anon, authenticated;
grant execute on function public.purge_expired_ai_generation_raw_records() to service_role;

comment on table public.ai_generation_raw_records is
  'Restricted AI raw prompt/output archive with 14-day expiry. Never mix raw text with cost ledger.';

commit;
