create or replace function public.admin_image_studio_list()
returns jsonb
language sql
security definer
set search_path = pg_catalog, admin_private
as $$
  select jsonb_build_object(
    'templates', coalesce((
      select jsonb_agg(to_jsonb(t) - 'updated_by' order by t.display_name)
      from admin_private.image_studio_prompt_templates t
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(to_jsonb(h) order by h.created_at desc)
      from (
        select id, purpose, prompt_text, model, aspect_ratio, width, height,
               cost_usd, billing_status, duration_ms, status, error_code,
               created_at, storage_path
        from admin_private.image_studio_generations
        order by created_at desc
        limit 100
      ) h
    ), '[]'::jsonb)
  );
$$;

create or replace function public.admin_image_studio_save_template(
  p_template_key text,
  p_prompt_text text,
  p_updated_by uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, admin_private
as $$
declare affected integer;
begin
  update admin_private.image_studio_prompt_templates
  set prompt_text = left(btrim(p_prompt_text), 10000),
      updated_by = p_updated_by,
      updated_at = now()
  where template_key = p_template_key
    and length(btrim(p_prompt_text)) > 0;
  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;

create or replace function public.admin_image_studio_insert_generation(p_row jsonb)
returns void
language plpgsql
security definer
set search_path = pg_catalog, admin_private
as $$
begin
  insert into admin_private.image_studio_generations(
    id, created_by, purpose, prompt_text, model, aspect_ratio, width, height,
    storage_path, cost_usd, billing_status, duration_ms, status,
    provider_request_id, error_code
  ) values (
    coalesce(nullif(p_row->>'id','')::uuid, gen_random_uuid()),
    nullif(p_row->>'created_by','')::uuid,
    p_row->>'purpose', p_row->>'prompt_text', p_row->>'model',
    p_row->>'aspect_ratio', nullif(p_row->>'width','')::integer,
    nullif(p_row->>'height','')::integer, p_row->>'storage_path',
    nullif(p_row->>'cost_usd','')::numeric,
    coalesce(p_row->>'billing_status','pending'),
    nullif(p_row->>'duration_ms','')::integer,
    coalesce(p_row->>'status','success'),
    nullif(p_row->>'provider_request_id',''),
    nullif(p_row->>'error_code','')
  );
end;
$$;

revoke all on function public.admin_image_studio_list() from public, anon, authenticated;
revoke all on function public.admin_image_studio_save_template(text,text,uuid) from public, anon, authenticated;
revoke all on function public.admin_image_studio_insert_generation(jsonb) from public, anon, authenticated;
grant execute on function public.admin_image_studio_list() to service_role;
grant execute on function public.admin_image_studio_save_template(text,text,uuid) to service_role;
grant execute on function public.admin_image_studio_insert_generation(jsonb) to service_role;
