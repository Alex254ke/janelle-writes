-- Run after the migration. Temporary fixtures only, never insert into live tables.
begin;
set local search_path = pg_temp, pg_catalog;
create temporary table completion_fixture(
  id int primary key, status text, payment text, taken_by text, note text, total numeric
) on commit drop;
alter table completion_fixture enable row level security;
insert into completion_fixture values (1,'completed','unpaid',null,'legacy',50),
  (2,'pending','unpaid',null,'new',70);
do $test$
declare
  ddl text;
  stmt text;
  reason text;
begin
  select pg_get_triggerdef(oid,false) into strict ddl from pg_trigger
    where tgrelid='public.jw_tasks'::regclass and tgname='jw_guard_order_completion' and tgenabled='O';
  if position(' ON public.jw_tasks ' in ddl)=0 then raise exception 'Unexpected trigger target'; end if;
  execute replace(ddl,' ON public.jw_tasks ',' ON pg_temp.completion_fixture ');
  update completion_fixture set note='review' where id=1;
  update completion_fixture set payment='pending_review' where id=1;
  update completion_fixture set payment='paid' where id=1;
  insert into completion_fixture values (3,'completed','unpaid','writer','assigned',30),
    (4,'completed','paid',null,'paid',40);
  foreach stmt in array array[
    $q$insert into completion_fixture values (5,'completed','unpaid',null)$q$,
    $q$insert into completion_fixture values (6,'completed',null,'')$q$,
    $q$insert into completion_fixture values (7,'completed','pending_review',E' \t')$q$,
    $q$update completion_fixture set status='completed', total=0 where id=2$q$,
    $q$update completion_fixture set payment='unpaid' where id=1$q$,
    $q$update completion_fixture set taken_by=null where id=3$q$,
    $q$update completion_fixture set payment=null where id=4$q$,
    $q$update completion_fixture set status='completed', total=999$q$
  ] loop
    begin
      execute stmt;
      raise exception 'Invalid transition allowed: %', stmt;
    exception when check_violation then
      get stacked diagnostics reason = constraint_name;
      if reason is distinct from 'jw_completion_requires_payment_or_writer' then raise; end if;
    end;
  end loop;
  if (select sum(total) from completion_fixture) <> 190 or
     (select count(*) from completion_fixture) <> 4 then raise exception 'Fixture data changed'; end if;
  update completion_fixture set status='completed',taken_by='writer' where id=2;
end;
$test$;
rollback;
