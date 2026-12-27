begin;

-- Preserve date-only orders; never infer a missing delivery time.
alter table public.jw_tasks add column if not exists deadline_at timestamptz;

create or replace function public.jw_sync_deadline_date()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.deadline is distinct from old.deadline
     and new.deadline_at is not distinct from old.deadline_at then
    new.deadline_at := null; -- older clients can only supply a date
  elsif new.deadline_at is not null then
    new.deadline := (new.deadline_at at time zone 'Africa/Nairobi')::date;
  end if;
  return new;
end $$;
revoke all on function public.jw_sync_deadline_date() from public, anon;
drop trigger if exists jw_sync_deadline_date on public.jw_tasks;
create trigger jw_sync_deadline_date before insert or update of deadline, deadline_at
on public.jw_tasks for each row execute function public.jw_sync_deadline_date();

-- Preserve all other submission logic, including any deployed safeguards.
do $migration$
declare
  src text := pg_get_functiondef('public.jw_submit_task(text,jsonb,text,text,text)'::regprocedure);
begin
  if position('deadline_at' in src) = 0 then
    if position('deadline::timestamptz' in src) = 0 then
      raise exception 'Unexpected submission deadline logic; review before migrating';
    end if;
    execute replace(src, 'deadline::timestamptz', 'coalesce(deadline_at, deadline::timestamptz)');
  end if;
end $migration$;

-- Timestamp versions of the date-only workflows, kept separate for older clients.
create or replace function public.jw_resolve_dispute_timed(
  p_task_id text,
  p_action text default 'resolved',
  p_resolution_type text default 'standard',
  p_note text default '',
  p_new_deadline timestamptz default null
)
returns public.jw_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  actor_name text;
  actor_role text;
  task_row public.jw_tasks%rowtype;
  open_dispute jsonb;
  next_disputes jsonb;
  action_value text := lower(btrim(coalesce(p_action, 'resolved')));
  resolution_value text := lower(btrim(coalesce(p_resolution_type, 'standard')));
  note_value text := btrim(coalesce(p_note, ''));
  is_admin boolean := false;
  now_at timestamptz := now();
begin
  if (select auth.uid()) is null or actor_email = '' then
    raise exception 'You must be signed in to resolve a dispute';
  end if;
  if action_value not in ('resolved', 'withdrawn') then
    raise exception 'Invalid dispute action';
  end if;
  if resolution_value not in ('standard', 'extend_deadline', 'admin_override', 'withdrawn') then
    raise exception 'Invalid dispute resolution type';
  end if;
  if length(note_value) > 5000 then
    raise exception 'Resolution note is too long';
  end if;

  select * into task_row
  from public.jw_tasks
  where id = p_task_id and duplicate_of is null
  for update;

  if not found then raise exception 'Task not found'; end if;

  select item into open_dispute
  from jsonb_array_elements(coalesce(task_row.disputes, '[]'::jsonb)) with ordinality as dispute(item, position)
  where lower(coalesce(item ->> 'status', 'open')) = 'open'
  order by position
  limit 1;

  if open_dispute is null then raise exception 'No open dispute found'; end if;
  is_admin := (select public.is_jw_admin());

  if action_value = 'withdrawn' then
    if not is_admin and actor_email <> lower(coalesce(open_dispute ->> 'opened_by_email', '')) then
      raise exception 'Only the dispute opener or admin can withdraw it';
    end if;
    resolution_value := 'withdrawn';
  elsif not (
    is_admin or actor_email = lower(coalesce(task_row.posted_by, ''))
  ) then
    raise exception 'Only the task owner or admin can resolve this dispute';
  end if;

  if resolution_value = 'extend_deadline' then
    if p_new_deadline is null then raise exception 'Choose a new deadline'; end if;
    if p_new_deadline <= greatest(coalesce(task_row.deadline_at, task_row.deadline::timestamp at time zone 'Africa/Nairobi'), now_at) then
      raise exception 'The new deadline must be later than the current deadline';
    end if;
  end if;

  select coalesce(nullif(name, ''), actor_email), lower(coalesce(role, 'user'))
  into actor_name, actor_role
  from public.jw_users
  where auth_id = (select auth.uid())
  limit 1;

  select coalesce(jsonb_agg(
    case
      when item ->> 'id' = open_dispute ->> 'id' then
        item || jsonb_strip_nulls(jsonb_build_object(
          'status', action_value,
          'resolution_type', resolution_value,
          'resolution_note', coalesce(nullif(note_value, ''), case when action_value = 'withdrawn' then 'Withdrawn by the opener.' else 'Resolved after review.' end),
          'extended_deadline_to', case when resolution_value = 'extend_deadline' then to_jsonb(p_new_deadline) else null end,
          'resolved_by_name', coalesce(actor_name, actor_email),
          'resolved_by_email', actor_email,
          'resolved_by_role', coalesce(actor_role, 'user'),
          'resolved_at', now_at,
          'admin_override', is_admin
        ))
      else item
    end
    order by position
  ), '[]'::jsonb)
  into next_disputes
  from jsonb_array_elements(coalesce(task_row.disputes, '[]'::jsonb)) with ordinality as dispute(item, position);

  perform set_config('jw.workflow_rpc', 'resolve_dispute', true);

  update public.jw_tasks
  set disputes = next_disputes,
      deadline_at = case when resolution_value = 'extend_deadline' then p_new_deadline else deadline_at end,
      status = case
        when status = 'disputed' then
          case
            when coalesce(open_dispute ->> 'previous_status', '') in (
              'pending', 'progress', 'in_progress', 'late', 'submitted', 'completed', 'revision'
            ) then open_dispute ->> 'previous_status'
            when taken_by is null then 'pending'
            else 'progress'
          end
        else status
      end
  where id = task_row.id
  returning * into task_row;

  return task_row;
end
$$;

create or replace function public.jw_extend_task_deadline_timed(
  p_task_id text,
  p_new_deadline timestamptz,
  p_note text default ''
)
returns public.jw_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  task_row public.jw_tasks%rowtype;
  extension_id text := 'EXT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  note_value text := btrim(coalesce(p_note, ''));
  now_at timestamptz := now();
begin
  if (select auth.uid()) is null or actor_email = '' then
    raise exception 'You must be signed in to extend a deadline';
  end if;
  if p_new_deadline is null then raise exception 'Choose a new deadline'; end if;
  if length(note_value) > 2000 then raise exception 'Extension note is too long'; end if;

  select * into task_row
  from public.jw_tasks
  where id = p_task_id and duplicate_of is null
  for update;

  if not found then raise exception 'Task not found'; end if;
  if not ((select public.is_jw_admin()) or actor_email = lower(coalesce(task_row.posted_by, ''))) then
    raise exception 'Only the task owner or admin can extend this deadline';
  end if;
  if task_row.status in ('completed', 'cancelled') then
    raise exception 'This task is already closed';
  end if;
  if p_new_deadline <= greatest(coalesce(task_row.deadline_at, task_row.deadline::timestamp at time zone 'Africa/Nairobi'), now_at) then
    raise exception 'The new deadline must be later than the current deadline';
  end if;

  update public.jw_tasks
  set deadline_at = p_new_deadline,
      deadline_extensions = jsonb_build_array(jsonb_build_object(
        'id', extension_id,
        'status', 'approved',
        'requested_by_email', actor_email,
        'requested_by_role', 'owner',
        'requested_deadline', p_new_deadline,
        'previous_deadline', coalesce(to_jsonb(deadline_at), to_jsonb(deadline)),
        'reason', coalesce(nullif(note_value, ''), 'Deadline extended by task owner.'),
        'created_at', now_at,
        'decided_at', now_at,
        'decided_by_email', actor_email
      )) || coalesce(deadline_extensions, '[]'::jsonb)
  where id = task_row.id
  returning * into task_row;

  if lower(coalesce(task_row.taken_by, '')) <> '' then
    insert into public.jw_notifications (
      user_email, actor_email, task_id, type, title, body, event_key, metadata
    ) values (
      lower(task_row.taken_by), actor_email, task_row.id, 'general',
      'Deadline extended',
      task_row.id || ' — the deadline is now ' || to_char(p_new_deadline at time zone 'Africa/Nairobi', 'DD Mon YYYY HH24:MI') || ' EAT' || '.',
      'deadline-extended:' || task_row.id || ':' || extension_id,
      jsonb_build_object('page', 'task-details', 'deadline', p_new_deadline)
    ) on conflict do nothing;
  end if;

  return task_row;
end
$$;

create or replace function public.jw_request_deadline_extension_timed(
  p_task_id text,
  p_requested_deadline timestamptz,
  p_reason text
)
returns public.jw_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  actor_name text;
  task_row public.jw_tasks%rowtype;
  request_id text := 'EXT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  reason_value text := btrim(coalesce(p_reason, ''));
  now_at timestamptz := now();
begin
  if (select auth.uid()) is null or actor_email = '' then
    raise exception 'You must be signed in to request more time';
  end if;
  if p_requested_deadline is null then raise exception 'Choose a requested deadline'; end if;
  if length(reason_value) < 10 or length(reason_value) > 2000 then
    raise exception 'Extension reason must be between 10 and 2000 characters';
  end if;

  select * into task_row
  from public.jw_tasks
  where id = p_task_id and duplicate_of is null
  for update;

  if not found then raise exception 'Task not found'; end if;
  if actor_email <> lower(coalesce(task_row.taken_by, '')) then
    raise exception 'Only the assigned writer can request a deadline extension';
  end if;
  if task_row.status not in ('progress', 'in_progress', 'late', 'revision') then
    raise exception 'This task is not open for a deadline extension request';
  end if;
  if p_requested_deadline <= greatest(coalesce(task_row.deadline_at, task_row.deadline::timestamp at time zone 'Africa/Nairobi'), now_at) then
    raise exception 'The requested deadline must be later than the current deadline';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(coalesce(task_row.deadline_extensions, '[]'::jsonb)) as item
    where lower(coalesce(item ->> 'status', '')) = 'pending'
  ) then
    raise exception 'A deadline extension request is already pending';
  end if;

  select coalesce(nullif(name, ''), actor_email)
  into actor_name
  from public.jw_users
  where auth_id = (select auth.uid())
  limit 1;

  update public.jw_tasks
  set deadline_extensions = jsonb_build_array(jsonb_build_object(
        'id', request_id,
        'status', 'pending',
        'requested_by_email', actor_email,
        'requested_by_name', coalesce(actor_name, actor_email),
        'requested_by_role', 'writer',
        'requested_deadline', p_requested_deadline,
        'previous_deadline', coalesce(to_jsonb(deadline_at), to_jsonb(deadline)),
        'reason', reason_value,
        'created_at', now_at
      )) || coalesce(deadline_extensions, '[]'::jsonb)
  where id = task_row.id
  returning * into task_row;

  insert into public.jw_notifications (
    user_email, actor_email, task_id, type, title, body, event_key, metadata
  ) values (
    lower(task_row.posted_by), actor_email, task_row.id, 'general',
    'Deadline extension requested',
    task_row.id || ' — ' || coalesce(actor_name, 'The writer') || ' requested a new deadline of ' || to_char(p_requested_deadline at time zone 'Africa/Nairobi', 'DD Mon YYYY HH24:MI') || ' EAT' || '.',
    'deadline-requested:' || task_row.id || ':' || request_id,
    jsonb_build_object('page', 'task-details', 'request_id', request_id, 'requested_deadline', p_requested_deadline)
  ) on conflict do nothing;

  return task_row;
end
$$;

create or replace function public.jw_respond_deadline_extension_timed(
  p_task_id text,
  p_request_id text,
  p_decision text,
  p_new_deadline timestamptz default null,
  p_note text default ''
)
returns public.jw_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  task_row public.jw_tasks%rowtype;
  request_row jsonb;
  next_extensions jsonb;
  decision_value text := lower(btrim(coalesce(p_decision, '')));
  chosen_deadline timestamptz;
  note_value text := btrim(coalesce(p_note, ''));
  now_at timestamptz := now();
begin
  if (select auth.uid()) is null or actor_email = '' then
    raise exception 'You must be signed in to review this request';
  end if;
  if decision_value not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected';
  end if;
  if length(note_value) > 2000 then raise exception 'Decision note is too long'; end if;

  select * into task_row
  from public.jw_tasks
  where id = p_task_id and duplicate_of is null
  for update;

  if not found then raise exception 'Task not found'; end if;
  if not ((select public.is_jw_admin()) or actor_email = lower(coalesce(task_row.posted_by, ''))) then
    raise exception 'Only the task owner or admin can review this request';
  end if;

  select item into request_row
  from jsonb_array_elements(coalesce(task_row.deadline_extensions, '[]'::jsonb)) as item
  where item ->> 'id' = p_request_id
    and lower(coalesce(item ->> 'status', '')) = 'pending'
  limit 1;

  if request_row is null then raise exception 'Pending extension request not found'; end if;

  if decision_value = 'approved' then
    chosen_deadline := coalesce(p_new_deadline, (request_row ->> 'requested_deadline')::timestamptz);
    if chosen_deadline is null or chosen_deadline <= greatest(coalesce(task_row.deadline_at, task_row.deadline::timestamp at time zone 'Africa/Nairobi'), now_at) then
      raise exception 'The approved deadline must be later than the current deadline';
    end if;
  end if;

  select coalesce(jsonb_agg(
    case
      when item ->> 'id' = p_request_id then
        item || jsonb_strip_nulls(jsonb_build_object(
          'status', decision_value,
          'approved_deadline', case when decision_value = 'approved' then to_jsonb(chosen_deadline) else null end,
          'decision_note', nullif(note_value, ''),
          'decided_at', now_at,
          'decided_by_email', actor_email
        ))
      else item
    end
    order by position
  ), '[]'::jsonb)
  into next_extensions
  from jsonb_array_elements(coalesce(task_row.deadline_extensions, '[]'::jsonb)) with ordinality as ext(item, position);

  update public.jw_tasks
  set deadline_extensions = next_extensions,
      deadline_at = case when decision_value = 'approved' then chosen_deadline else deadline_at end
  where id = task_row.id
  returning * into task_row;

  insert into public.jw_notifications (
    user_email, actor_email, task_id, type, title, body, event_key, metadata
  ) values (
    lower(coalesce(request_row ->> 'requested_by_email', task_row.taken_by)),
    actor_email,
    task_row.id,
    'general',
    case when decision_value = 'approved' then 'Deadline extension approved' else 'Deadline extension declined' end,
    task_row.id || ' — your deadline extension request was ' || decision_value || '.',
    'deadline-decision:' || task_row.id || ':' || p_request_id || ':' || decision_value,
    jsonb_build_object('page', 'task-details', 'request_id', p_request_id, 'decision', decision_value)
  ) on conflict do nothing;

  return task_row;
end
$$;

revoke all on function public.jw_resolve_dispute_timed(text, text, text, text, timestamptz) from public, anon;
revoke all on function public.jw_extend_task_deadline_timed(text, timestamptz, text) from public, anon;
revoke all on function public.jw_request_deadline_extension_timed(text, timestamptz, text) from public, anon;
revoke all on function public.jw_respond_deadline_extension_timed(text, text, text, timestamptz, text) from public, anon;
grant execute on function public.jw_resolve_dispute_timed(text, text, text, text, timestamptz) to authenticated, service_role;
grant execute on function public.jw_extend_task_deadline_timed(text, timestamptz, text) to authenticated, service_role;
grant execute on function public.jw_request_deadline_extension_timed(text, timestamptz, text) to authenticated, service_role;
grant execute on function public.jw_respond_deadline_extension_timed(text, text, text, timestamptz, text) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
