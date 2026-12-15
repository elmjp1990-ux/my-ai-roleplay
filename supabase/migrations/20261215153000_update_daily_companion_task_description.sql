do $$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.heartbeat_task_state(uuid)'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.position('聊天室與命運相遇累計成功互動 20 次' in v_definition) = 0 then
    if pg_catalog.position('與角色聊天或相遇累積成功互動 20 次' in v_definition) > 0 then
      return;
    end if;
    raise exception 'Expected daily companion task description was not found';
  end if;

  v_definition := pg_catalog.replace(
    v_definition,
    '聊天室與命運相遇累計成功互動 20 次',
    '與角色聊天或相遇累積成功互動 20 次'
  );

  execute v_definition;
end;
$$;