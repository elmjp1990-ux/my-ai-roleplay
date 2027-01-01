-- Historical source archive: exact SQL statements from TEST ledger version 20270101045916 (site_content_banner_read_tracking).
-- Captured 2027-01-02 from supabase_migrations.schema_migrations.statements.
-- DO NOT APPLY FROM THIS DRAFT DIRECTORY. Preserve this body when reconstructing history.

create or replace function public.site_content_feed(p_user_id uuid default null)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with live as (
    select * from admin_private.site_content_items
    where status='published'
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at >= now())
  ),
  banners as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',x.id,'title',x.title,'body',x.body,'image_url',x.image_url,
      'cta_text',x.cta_text,'cta_url',x.cta_url,'display_order',x.display_order,
      'at',x.created_at,'read',r.content_id is not null,'itemType','activity'
    ) order by x.display_order,x.created_at desc),'[]'::jsonb) value
    from live x
    left join admin_private.site_content_user_reads r
      on r.content_id=x.id and r.user_id=p_user_id
    where x.item_type='explore_banner'
      and p_user_id is not null
      and (x.target_type='all' or (x.target_type='selected' and p_user_id=any(x.target_user_ids)))
  ),
  notices as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',x.id,'title',x.title,'body',x.body,'at',x.created_at,
      'read',r.content_id is not null,'itemType',x.item_type,
      'cta_text',x.cta_text,'cta_url',x.cta_url
    ) order by x.created_at desc),'[]'::jsonb) value
    from live x
    left join admin_private.site_content_user_reads r
      on r.content_id=x.id and r.user_id=p_user_id
    where p_user_id is not null
      and x.item_type in ('system_announcement','activity')
      and (x.target_type='all' or (x.target_type='selected' and p_user_id=any(x.target_user_ids)))
  )
  select jsonb_build_object('banners',banners.value,'announcements',notices.value,'authenticated',p_user_id is not null)
  from banners,notices;
$$;

create or replace function public.site_content_mark_read(p_user_id uuid, p_content_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_count integer;
begin
  insert into admin_private.site_content_user_reads(content_id,user_id,read_at)
  select x.id,p_user_id,now()
  from admin_private.site_content_items x
  where x.status='published'
    and x.item_type in ('explore_banner','system_announcement','activity')
    and (x.starts_at is null or x.starts_at<=now())
    and (x.ends_at is null or x.ends_at>=now())
    and (x.target_type='all' or (x.target_type='selected' and p_user_id=any(x.target_user_ids)))
    and (p_content_id is null or x.id=p_content_id)
  on conflict(content_id,user_id) do update set read_at=excluded.read_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
