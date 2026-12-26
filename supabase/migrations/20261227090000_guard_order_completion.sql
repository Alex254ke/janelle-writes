-- No backfill. Existing exceptions may receive unrelated edits or be corrected.
begin;
set local lock_timeout = '3s';

create or replace function jw_private.guard_order_completion()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  -- The trigger only fires for a NEW row that fails both conditions.
  if tg_op = 'UPDATE' then
    if old.status = 'completed' and old.payment is distinct from 'paid'
       and coalesce(old.taken_by, '') !~ '[^[:space:]]' then
      return null;
    end if;
  end if;
  raise exception using errcode = '23514',
    constraint = 'jw_completion_requires_payment_or_writer',
    message = 'Cannot complete an unpaid order without an assigned writer.';
end;
$$;
revoke all on function jw_private.guard_order_completion() from public, anon, authenticated;

-- AFTER sees final values from other triggers and aborts the entire statement.
create or replace trigger jw_guard_order_completion
after insert or update on public.jw_tasks
for each row when (
  new.status = 'completed' and new.payment is distinct from 'paid'
  and coalesce(new.taken_by, '') !~ '[^[:space:]]'
)
execute function jw_private.guard_order_completion();
commit;
