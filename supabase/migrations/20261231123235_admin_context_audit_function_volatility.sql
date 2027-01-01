-- admin_get_my_context writes an audit event, so it must be VOLATILE.
alter function public.admin_get_my_context() volatile;
