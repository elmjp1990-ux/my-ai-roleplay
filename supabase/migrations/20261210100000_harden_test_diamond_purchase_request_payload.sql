-- Harden TEST diamond purchase idempotency: a request ID cannot be replayed with a different package.
-- Additive migration; does not change the frontend RPC signature or successful purchase response.

create or replace function public.test_purchase_diamond_package(p_package_code text, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_base_diamonds integer;
  v_price_twd integer;
  v_bonus_diamonds integer := 0;
  v_balance integer;
  v_test_enabled boolean;
  v_existing public.diamond_test_purchase_requests%rowtype;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- This simulated purchase endpoint must never mint currency outside the configured TEST project.
  if (auth.jwt() ->> 'iss') is distinct from 'https://ouyewoagbmtqehbofrje.supabase.co/auth/v1' then
    raise exception 'TEST purchase RPC is restricted to the configured TEST Supabase project'
      using errcode = '42501';
  end if;

  if p_request_id is null then
    raise exception 'purchase request ID is required' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.account_deletion_requests adr
    where adr.user_id = v_user_id
  ) then
    raise exception 'account deletion pending' using errcode = '42501';
  end if;

  select s.enabled into v_test_enabled
  from public.diamond_test_purchase_settings s
  where s.singleton = true;

  if coalesce(v_test_enabled, false) is not true then
    raise exception 'TEST diamond package purchases are not enabled for this project' using errcode = '55000';
  end if;

  perform 1
  from public.profiles p
  where p.id = v_user_id;

  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  case p_package_code
    when 'twd_60' then v_base_diamonds := 200; v_price_twd := 60;
    when 'twd_150' then v_base_diamonds := 525; v_price_twd := 150;
    when 'twd_290' then v_base_diamonds := 1050; v_price_twd := 290;
    when 'twd_850' then v_base_diamonds := 3200; v_price_twd := 850;
    when 'twd_1390' then v_base_diamonds := 5400; v_price_twd := 1390;
    when 'twd_2690' then v_base_diamonds := 11000; v_price_twd := 2690;
    else
      raise exception 'invalid diamond package code' using errcode = '22023';
  end case;

  select wa.diamonds into v_balance
  from public.wallet_accounts wa
  where wa.user_id = v_user_id
  for update;

  if not found then
    raise exception 'wallet account not found' using errcode = 'P0002';
  end if;

  -- A retried client request returns its original result without crediting twice.
  select r.* into v_existing
  from public.diamond_test_purchase_requests r
  where r.user_id = v_user_id
    and r.request_id = p_request_id;

  if found then
    -- An idempotency key is permanently bound to its original package payload.
    -- Reject key reuse for a different package instead of silently replaying another purchase.
    if v_existing.package_code is distinct from p_package_code then
      raise exception 'purchase request ID already used with a different package'
        using errcode = '22023';
    end if;

    return jsonb_build_object(
      'status', 'granted',
      'test_only', true,
      'replayed', true,
      'package_code', v_existing.package_code,
      'price_twd', v_existing.price_twd,
      'base_diamonds', v_existing.base_diamonds,
      'bonus_diamonds', v_existing.bonus_diamonds,
      'diamonds', v_balance
    );
  end if;

  -- Membership is independent of diamond package promotions.
  -- Every account may claim the 30% first-purchase bonus once per package tier.
  if not exists (
    select 1
    from public.wallet_transactions wt
    where wt.user_id = v_user_id
      and wt.currency_type = 'diamonds'
      and wt.biz_type = 'diamond_first_purchase_bonus'
      and wt.reference_id = p_package_code
  ) then
    v_bonus_diamonds := round(v_base_diamonds * 0.30)::integer;
  end if;

  insert into public.diamond_test_purchase_requests
    (user_id, request_id, package_code, price_twd, base_diamonds, bonus_diamonds)
  values
    (v_user_id, p_request_id, p_package_code, v_price_twd, v_base_diamonds, v_bonus_diamonds);

  update public.wallet_accounts
  set diamonds = diamonds + v_base_diamonds + v_bonus_diamonds,
      updated_at = now()
  where user_id = v_user_id
  returning diamonds into v_balance;

  -- Purchased package and promotional bonus are deliberately separate ledger rows.
  insert into public.wallet_transactions
    (user_id, currency_type, amount, biz_type, reference_id)
  values
    (v_user_id, 'diamonds', v_base_diamonds, 'test_diamond_purchase', p_request_id::text);

  if v_bonus_diamonds > 0 then
    insert into public.wallet_transactions
      (user_id, currency_type, amount, biz_type, reference_id)
    values
      (v_user_id, 'diamonds', v_bonus_diamonds, 'diamond_first_purchase_bonus', p_package_code);
  end if;

  return jsonb_build_object(
    'status', 'granted',
    'test_only', true,
    'package_code', p_package_code,
    'price_twd', v_price_twd,
    'base_diamonds', v_base_diamonds,
    'bonus_diamonds', v_bonus_diamonds,
    'diamonds', v_balance
  );
end;
$function$;
