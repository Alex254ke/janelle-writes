-- Forward-only enrollment. Never infer a release date for a historical order.
begin;
set local lock_timeout='4s';
create table jw_private.earnings (
 task_id text primary key references public.jw_tasks(id),
 review_until timestamptz, clear_at timestamptz,
 stage text not null default 'idle' check(stage in ('idle','requested','processing','failed','paid')),
 destination text, batch uuid, failure text, updated_at timestamptz not null default now()
);
create table jw_private.earnings_log (
 id bigint generated always as identity primary key, task_id text not null,
 action text not null, actor uuid, at_time timestamptz not null default now(),
 batch uuid, detail text
);
alter table jw_private.earnings enable row level security;
alter table jw_private.earnings_log enable row level security;
revoke all on jw_private.earnings,jw_private.earnings_log from public,anon,authenticated;

create function jw_private.funds_state(t public.jw_tasks,e jw_private.earnings)
returns text language sql stable security definer set search_path='' as $$
 select case
 when e.stage='paid' then 'paid'
 when t.status='cancelled' or t.duplicate_of is not null then 'blocked'
 when t.status='disputed' or exists(select from jsonb_array_elements(coalesce(t.disputes,'[]')) d
    where lower(coalesce(d->>'status','open'))='open') then 'disputed'
 when exists(select from public.jw_checkouts c where c.task_id=t.id and c.state in ('review','reversal_review')) then 'blocked'
 when t.payment is distinct from 'paid' then 'unfunded'
 when t.status='revision' then 'revision'
 when t.status='submitted' then 'review'
 when t.status is distinct from 'completed' then 'funded'
 when e.clear_at is null or nullif(trim(t.taken_by),'') is null or
   (t.writer_payout>0 and t.total>0 and t.writer_payout+t.commission_amount=t.total
   and t.commission_amount=round(t.total*0.05,2)) is not true then 'blocked'
 when e.clear_at>now() then 'clearing'
 when e.stage='idle' then 'available'
 else e.stage end
$$;

create function jw_private.earnings_notice(t public.jw_tasks,recipient text,title text,body text)
returns void language sql security definer set search_path='' as $$
 insert into public.jw_notifications(user_email,actor_email,task_id,type,title,body,event_key,metadata)
 select lower(recipient),coalesce(auth.jwt()->>'email','system'),t.id,'general',$3,t.id||' — '||$4,
 'release:'||t.id||':'||gen_random_uuid(),jsonb_build_object('page','task-details')
 where nullif(trim(recipient),'') is not null
$$;

create function jw_private.initialize_order_fee() returns trigger language plpgsql set search_path='' as $$
begin
 new.commission_rate:=0.05;
 new.commission_amount:=round(new.total*0.05,2);
 new.writer_payout:=new.total-new.commission_amount;
 new.commission_paid:=false;
 return new;
end $$;
revoke all on function jw_private.initialize_order_fee() from public,anon,authenticated;
create trigger jw_initialize_order_fee before insert on public.jw_tasks
for each row execute function jw_private.initialize_order_fee();

create function jw_private.track_earnings() returns trigger language plpgsql security definer set search_path='' as $$
declare e jw_private.earnings; changed boolean; label text;
begin
 if tg_op='INSERT' then
   if (new.status='pending' or (new.status in ('progress','in_progress') and nullif(trim(new.taken_by),'') is not null)) is not true
     or new.payment is distinct from 'unpaid' then
     raise exception 'New orders must start unpaid and pending or assigned';
   end if;
   insert into jw_private.earnings(task_id) values(new.id);
   return null;
 end if;
 select * into e from jw_private.earnings where task_id=new.id for update;
 if not found then return null; end if;
 changed:=row(old.status,old.payment,old.disputes,old.taken_by,old.duplicate_of)
   is distinct from row(new.status,new.payment,new.disputes,new.taken_by,new.duplicate_of);
 if new.posted_by is distinct from old.posted_by or new.total is distinct from old.total
    or (old.taken_by is not null and new.taken_by is distinct from old.taken_by)
    or (old.payment='paid' and row(old.writer_payout,old.commission_amount,old.commission_rate)
       is distinct from row(new.writer_payout,new.commission_amount,new.commission_rate)
       and not (public.is_jw_admin() is true and not coalesce(old.commission_paid,false))) then
   raise exception 'Protected order amounts and participants cannot be changed';
 end if;
 if not changed then return null; end if;
 if e.stage='paid' and (new.payment is distinct from old.payment or new.status is distinct from old.status)
   then raise exception 'A recorded payout requires separate reconciliation'; end if;
 if exists(select from jsonb_array_elements(coalesce(old.disputes,'[]')) d where lower(coalesce(d->>'status','open'))='open')
    and not exists(select from jsonb_array_elements(coalesce(new.disputes,'[]')) d where lower(coalesce(d->>'status','open'))='open')
    and public.is_jw_admin() is not true then raise exception 'Only admin can release a dispute hold'; end if;
 if new.status='completed' and old.status is distinct from 'completed' and
    (new.payment='paid' and nullif(trim(new.taken_by),'') is not null and
      (old.status='submitted' or (old.status='disputed' and public.is_jw_admin()))) is not true then
   raise exception 'Approval requires a funded submission and assigned writer';
 end if;
 -- Evaluate holds with a provisional clock on first approval. A missing
 -- timestamp must still block every external read and payout request.
 if new.status='completed' and e.clear_at is null then
   e.clear_at:=now()+interval '48 hours';
 end if;
 label:=jw_private.funds_state(new,e);
 if label in ('disputed','blocked','unfunded','revision') and e.stage<>'paid' then
   e.clear_at:=null;
   e.review_until:=null;
   if e.stage<>'processing' then e.stage:='idle'; e.destination:=null; end if;
 elsif new.status='submitted' and new.payment='paid' then
   e.review_until:=coalesce(e.review_until,now()+interval '168 hours');
   e.clear_at:=null;
 elsif new.status='completed' and e.stage<>'paid' then
   e.review_until:=null;
   e.clear_at:=coalesce(e.clear_at,now()+interval '48 hours');
 else
   e.review_until:=null;
 end if;
 update jw_private.earnings set review_until=e.review_until,clear_at=e.clear_at,stage=e.stage,
   destination=e.destination,updated_at=now() where task_id=new.id;
 insert into jw_private.earnings_log(task_id,actor,action,detail)
 values(new.id,auth.uid(),jw_private.funds_state(new,e),new.status||' / '||new.payment);
 return null;
end $$;
create trigger jw_track_earnings after insert or update on public.jw_tasks
for each row execute function jw_private.track_earnings();

-- Preserve the existing audited wallet debit and fee ledger. Do not credit a
-- protected order as a spendable peer transfer on funding.
do $patch$
declare src text:=pg_get_functiondef('jw_private.admin_resolve_wallet_transaction(uuid,text,text)'::regprocedure);
 a int:=strpos(src,'    insert into public.jw_wallet_transactions (');
 b int:=strpos(src,'    if is_order_payment and v_commission_amount > 0 then');
begin
 if a=0 or b<=a or strpos(substr(src,a,b-a),'''transfer_in''')=0 then raise exception 'Review wallet implementation before migration'; end if;
 execute left(src,a-1)||$body$
    if is_order_payment and exists(select from jw_private.earnings where task_id=v_task_id) then
      if gross is distinct from task_row.total or coalesce(task_row.student_order,false) or v_commission_amount<=0 then
        raise exception 'Invalid protected wallet funding';
      end if;
    else
 $body$||substr(src,a,b-a)||' end if; '||substr(src,b);
end $patch$;

-- Legacy payout RPC stays available only for legacy orders. Even a service
-- insert must match a reserved, cleared transfer for a protected order.
create function jw_private.check_release_receipt() returns trigger language plpgsql security definer set search_path='' as $$
declare t public.jw_tasks; e jw_private.earnings;
begin
 select * into t from public.jw_tasks where id=new.task_id for update;
 select * into e from jw_private.earnings where task_id=new.task_id for update;
 if not found then return new; end if;
 if (current_setting('jw.release_task',true)=new.task_id and jw_private.funds_state(t,e)='processing'
   and new.writer=lower(t.taken_by) and new.amount=t.writer_payout and public.is_jw_admin()) is not true
 then raise exception 'Use the protected M-Pesa queue'; end if;
 return new;
end $$;
create trigger jw_check_release_receipt before insert on public.jw_payout_receipts
for each row execute function jw_private.check_release_receipt();

create function public.jw_release_rows()
returns table(task_id text,state text,review_until timestamptz,clear_at timestamptz,
 destination text,batch uuid,failure text,server_now timestamptz)
language sql stable security definer set search_path='' as $$
 select t.id,jw_private.funds_state(t,e),e.review_until,e.clear_at,
 case when public.is_jw_admin() or lower(t.taken_by)=lower(auth.jwt()->>'email') then e.destination end,
 e.batch,case when public.is_jw_admin() then e.failure end,now()
 from jw_private.earnings e join public.jw_tasks t on t.id=e.task_id
 where auth.uid() is not null and (public.is_jw_admin() or lower(auth.jwt()->>'email') in (lower(t.posted_by),lower(t.taken_by)))
$$;

create function public.jw_release_action(p_tasks text[],p_action text,p_value text default '',p_batch uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare t public.jw_tasks; e jw_private.earnings; k text; s text; v text:=upper(trim(p_value));
 group_id uuid:=gen_random_uuid(); actor text:=lower(auth.jwt()->>'email');
begin
 if auth.uid() is null or nullif(actor,'') is null or coalesce(cardinality(p_tasks),0) not between 1 and 50
 or (cardinality(p_tasks)>1 and p_action is distinct from 'reserve') then raise exception 'Invalid payout request'; end if;
 for k in select unnest(p_tasks) order by 1 loop
   select * into strict t from public.jw_tasks where id=k for update;
   select * into strict e from jw_private.earnings where task_id=k for update;
   s:=jw_private.funds_state(t,e);
   if p_action='request' then
     if (actor=lower(t.taken_by) and s='available' and v ~ '^254[17][0-9]{8}$') is not true then
       raise exception 'Check writer, clearance and M-Pesa number'; end if;
     e.destination:=v; e.stage:='requested';
   else
     if public.is_jw_admin() is not true then raise exception 'Administrator required'; end if;
     if p_action='reserve' and s in ('requested','failed') and e.destination is not null then
       e.stage:='processing';e.batch:=group_id;e.failure:=null;
     elsif p_action='failed' and e.stage='processing' and p_batch=e.batch and length(v) between 4 and 300 then
       e.stage:='failed';e.failure:=trim(p_value);
       perform jw_private.earnings_notice(t,t.taken_by,'Wallet transfer failed','The administrator will review the M-Pesa transfer.');
     elsif p_action='paid' and s='processing' and p_batch=e.batch and v ~ '^[A-Z0-9]{10}$' then
       perform set_config('jw.release_task',k,true);
       insert into public.jw_payout_receipts(task_id,writer,amount,reference,recorded_by)
       values(k,lower(t.taken_by),t.writer_payout,v,auth.uid());
       e.stage:='paid';
       perform jw_private.earnings_notice(t,t.taken_by,'Payment confirmed','M-Pesa payout recorded: KES '||t.writer_payout||' · '||v);
     else raise exception 'Payout state changed or invalid confirmation'; end if;
   end if;
   update jw_private.earnings set stage=e.stage,destination=e.destination,batch=e.batch,failure=e.failure,updated_at=now() where task_id=k;
   insert into jw_private.earnings_log(task_id,actor,action,batch,detail)
    values(k,auth.uid(),p_action,e.batch,case when p_action in ('paid','failed') then v end);
 end loop;
 return group_id;
end $$;

-- Extend the existing transition guard only for the scheduler's locked row.
do $guard$
declare src text:=pg_get_functiondef('jw_private.guard_task_workflow()'::regprocedure);
 anchor text:='if actor_role = ''service_role''';
begin
 if strpos(src,anchor)=0 then raise exception 'Unexpected workflow guard'; end if;
 execute replace(src,anchor,$body$
  if auth.uid() is null and current_setting('jw.auto_review',true)=old.id
    and old.status='submitted' and new.status='completed' and old.payment='paid'
    and exists(select from jw_private.earnings where task_id=old.id and review_until<=now())
  then return new; end if;
  $body$||anchor);
end $guard$;

-- Called by the scheduler only. Keep the normal guard in place for user requests.
create function jw_private.approve_due() returns integer language plpgsql security definer set search_path='' as $$
declare t public.jw_tasks; n integer:=0;
begin
 for t in select j.* from public.jw_tasks j join jw_private.earnings e on e.task_id=j.id
   where e.review_until<=now() and jw_private.funds_state(j,e)='review'
    and nullif(trim(j.taken_by),'') is not null
   order by e.review_until limit 100 for update of j skip locked
 loop
   perform set_config('jw.auto_review',t.id,true);
   update public.jw_tasks set status='completed',reviewed_at=now(),reviewed_by='system',
    review_note='Auto-approved after 168 hours of review' where id=t.id and status='submitted' and payment='paid';

   if found then
     perform jw_private.earnings_notice(t,t.taken_by,'Order completed','Automatically approved after 168 hours. Clearance takes 48 hours.');
     perform jw_private.earnings_notice(t,t.posted_by,'Order completed','Automatically approved after 168 hours. Open a dispute during clearance if needed.');
     n:=n+1;
   end if;
   perform set_config('jw.auto_review','',true);
 end loop;
 return n;
end $$;
revoke all on function jw_private.approve_due(),jw_private.funds_state(public.jw_tasks,jw_private.earnings),
 jw_private.track_earnings(),jw_private.check_release_receipt(),jw_private.earnings_notice(public.jw_tasks,text,text,text)
 from public,anon,authenticated;
revoke all on function public.jw_release_rows(),public.jw_release_action(text[],text,text,uuid) from public,anon;
grant execute on function public.jw_release_rows(),public.jw_release_action(text[],text,text,uuid) to authenticated;
create index jw_review_clock on jw_private.earnings(review_until) where review_until is not null;
create index jw_earnings_audit on jw_private.earnings_log(task_id,id);
create extension if not exists pg_cron;
select cron.schedule('jw-approve-due','* * * * *','select jw_private.approve_due()');
notify pgrst,'reload schema';
commit;
