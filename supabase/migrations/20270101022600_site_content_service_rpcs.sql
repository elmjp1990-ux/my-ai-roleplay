create or replace function public.admin_site_content_list()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
  from admin_private.site_content_items x;
$$;

create or replace function public.admin_site_content_save(p_item jsonb, p_actor_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_targets uuid[];
begin
  select coalesce(array_agg(value::uuid), '{}'::uuid[])
    into v_targets
  from jsonb_array_elements_text(coalesce(p_item->'target_user_ids','[]'::jsonb)) as t(value);

  if nullif(p_item->>'id','') is not null then
    v_id := (p_item->>'id')::uuid;
    update admin_private.site_content_items set
      item_type = p_item->>'item_type',
      title = p_item->>'title',
      body = coalesce(p_item->>'body',''),
      image_url = nullif(p_item->>'image_url',''),
      cta_text = nullif(p_item->>'cta_text',''),
      cta_url = nullif(p_item->>'cta_url',''),
      target_type = coalesce(p_item->>'target_type','all'),
      target_user_ids = v_targets,
      status = coalesce(p_item->>'status','draft'),
      display_order = coalesce((p_item->>'display_order')::integer,0),
      starts_at = nullif(p_item->>'starts_at','')::timestamptz,
      ends_at = nullif(p_item->>'ends_at','')::timestamptz,
      updated_by = p_actor_id,
      updated_at = now()
    where id = v_id;
    if not found then raise exception 'content_not_found'; end if;
  else
    insert into admin_private.site_content_items(
      item_type,title,body,image_url,cta_text,cta_url,target_type,target_user_ids,
      status,display_order,starts_at,ends_at,created_by,updated_by
    ) values (
      p_item->>'item_type',p_item->>'title',coalesce(p_item->>'body',''),
      nullif(p_item->>'image_url',''),nullif(p_item->>'cta_text',''),nullif(p_item->>'cta_url',''),
      coalesce(p_item->>'target_type','all'),v_targets,coalesce(p_item->>'status','draft'),
      coalesce((p_item->>'display_order')::integer,0),
      nullif(p_item->>'starts_at','')::timestamptz,nullif(p_item->>'ends_at','')::timestamptz,
      p_actor_id,p_actor_id
    ) returning id into v_id;
  end if;
  return v_id;
end;
$$;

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
      'id',id,'title',title,'body',body,'image_url',image_url,
      'cta_text',cta_text,'cta_url',cta_url,'display_order',display_order
    ) order by display_order,created_at desc),'[]'::jsonb) value
    from live where item_type='explore_banner' and target_type='all'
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
    and x.item_type in ('system_announcement','activity')
    and (x.starts_at is null or x.starts_at<=now())
    and (x.ends_at is null or x.ends_at>=now())
    and (x.target_type='all' or (x.target_type='selected' and p_user_id=any(x.target_user_ids)))
    and (p_content_id is null or x.id=p_content_id)
  on conflict(content_id,user_id) do update set read_at=excluded.read_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_site_content_list() from public, anon, authenticated;
revoke all on function public.admin_site_content_save(jsonb,uuid) from public, anon, authenticated;
revoke all on function public.site_content_feed(uuid) from public, anon, authenticated;
revoke all on function public.site_content_mark_read(uuid,uuid) from public, anon, authenticated;
grant execute on function public.admin_site_content_list() to service_role;
grant execute on function public.admin_site_content_save(jsonb,uuid) to service_role;
grant execute on function public.site_content_feed(uuid) to service_role;
grant execute on function public.site_content_mark_read(uuid,uuid) to service_role;
