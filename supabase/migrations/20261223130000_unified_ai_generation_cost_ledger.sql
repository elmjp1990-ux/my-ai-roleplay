begin;

create table if not exists public.ai_generation_cost_ledger (
  id uuid primary key default gen_random_uuid(),
  generation_id uuid not null,
  feature_type text not null check (char_length(feature_type) between 1 and 80),
  user_id uuid references auth.users(id) on delete set null,
  provider text check (provider is null or char_length(provider) <= 100),
  model text check (model is null or char_length(model) <= 160),
  provider_request_id text check (provider_request_id is null or char_length(provider_request_id) <= 160),
  input_tokens bigint check (input_tokens is null or input_tokens >= 0),
  output_tokens bigint check (output_tokens is null or output_tokens >= 0),
  total_tokens bigint check (total_tokens is null or total_tokens >= 0),
  cost_usd numeric(20,12) check (cost_usd is null or cost_usd >= 0),
  status text not null check (status in ('success','failed','timeout','rejected','pending')),
  billing_status text not null check (billing_status in ('confirmed','pending','unavailable')),
  duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  error_code text check (error_code is null or char_length(error_code) <= 160),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists ai_generation_cost_ledger_created_idx
  on public.ai_generation_cost_ledger (created_at desc);
create index if not exists ai_generation_cost_ledger_feature_created_idx
  on public.ai_generation_cost_ledger (feature_type, created_at desc);
create index if not exists ai_generation_cost_ledger_provider_request_idx
  on public.ai_generation_cost_ledger (provider_request_id)
  where provider_request_id is not null;
create unique index if not exists ai_generation_cost_ledger_generation_uidx
  on public.ai_generation_cost_ledger (generation_id);

alter table public.ai_generation_cost_ledger enable row level security;
revoke all on table public.ai_generation_cost_ledger from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_generation_cost_ledger to service_role;

comment on table public.ai_generation_cost_ledger is
  'Unified provider-request cost telemetry. One row per actual AI call; null cost means unknown, never assumed zero.';

-- Bring forward existing token/cost telemetry without deleting its legacy memory references.
insert into public.ai_generation_cost_ledger (
  generation_id, feature_type, user_id, provider, model, provider_request_id,
  input_tokens, output_tokens, total_tokens, cost_usd, status, billing_status,
  created_at, completed_at, metadata
)
select u.id, left(u.generation_type,80), u.user_id, u.provider, u.model, u.gateway_request_id,
  u.prompt_tokens, u.completion_tokens, u.total_tokens, u.cost_usd,
  case when u.status = 'completed' then 'success' else 'failed' end,
  case when u.cost_usd is not null then 'confirmed' else 'pending' end,
  u.created_at, coalesce(u.processed_at,u.created_at),
  jsonb_build_object('legacy_table','ai_model_usage','legacy_status',u.status)
from public.ai_model_usage u
on conflict (generation_id) do nothing;

commit;
