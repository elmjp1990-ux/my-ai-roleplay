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
create index if not exists ai_generation_cost_ledger_generation_idx
  on public.ai_generation_cost_ledger (generation_id);

alter table public.ai_generation_cost_ledger enable row level security;
revoke all on table public.ai_generation_cost_ledger from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_generation_cost_ledger to service_role;

comment on table public.ai_generation_cost_ledger is
  'Unified provider-request cost telemetry. One row per actual AI call; null cost means unknown, never assumed zero.';

commit;
