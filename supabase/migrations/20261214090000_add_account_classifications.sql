-- Keep test-account classification server-managed and outside the exposed API schema.
-- No production users are classified by this migration; test-only IDs are seeded separately
-- in the TEST project, never in a deployable migration.
create table if not exists private.account_classifications (
  user_id uuid primary key references auth.users(id) on delete cascade,
  account_type text not null check (account_type in ('test', 'production')),
  note text,
  classified_at timestamptz not null default pg_catalog.clock_timestamp()
);

comment on table private.account_classifications is
  'Server-managed account classification for excluding test accounts from operational analytics.';

create or replace function private.is_test_account(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.account_classifications c
    where c.user_id = p_user_id
      and c.account_type = 'test'
  );
$$;

revoke all on table private.account_classifications from public, anon, authenticated;
revoke all on function private.is_test_account(uuid) from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, update, delete on private.account_classifications to service_role;
grant execute on function private.is_test_account(uuid) to service_role;
