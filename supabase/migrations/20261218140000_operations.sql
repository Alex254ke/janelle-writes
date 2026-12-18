begin;
create table public.jw_checkouts (
  reference text primary key, tracking text unique not null, owner_email text not null,
  task_id text, amount numeric not null check(amount>0), currency text not null check(currency='KES'),
  state text not null default 'pending', created_at timestamptz default now(), verified_at timestamptz
);
create table public.jw_payout_receipts (
  task_id text primary key, writer text not null, amount numeric not null check(amount>0),
  reference text unique not null, recorded_by uuid not null, recorded_at timestamptz default now()
);
alter table public.jw_checkouts enable row level security;
alter table public.jw_payout_receipts enable row level security;
revoke all on public.jw_checkouts,public.jw_payout_receipts from public,anon,authenticated;
grant all on public.jw_checkouts,public.jw_payout_receipts to service_role;
grant select on public.jw_checkouts,public.jw_payout_receipts to authenticated;
create policy checkout_admin on public.jw_checkouts for select to authenticated using(public.is_jw_admin());
create policy payout_visibility on public.jw_payout_receipts for select to authenticated
  using(public.is_jw_admin() or writer=lower(auth.jwt()->>'email'));

-- Only the service's verified checkout routine may transition a payment automatically.
-- A task owner can submit a receipt but cannot confirm it or alter any other finance field.
create or replace function public.jw_block_non_admin_finance_changes()
returns trigger language plpgsql set search_path='' as $$
begin
  if public.is_jw_admin() or (auth.role()='service_role' and current_setting('jw.verified',true)='yes') then return new; end if;
  if row(new.paid_at,new.admin_override_at,new.admin_override_by,new.commission_rate,new.commission_amount,new.writer_payout,new.commission_paid)
    is distinct from row(old.paid_at,old.admin_override_at,old.admin_override_by,old.commission_rate,old.commission_amount,old.writer_payout,old.commission_paid)
    then raise exception 'Only admin can update financial fields'; end if;
  if new.payment is distinct from old.payment or new.mpesa_code is distinct from old.mpesa_code then
    if (lower(old.posted_by)=lower(auth.jwt()->>'email') and old.payment='unpaid'
      and old.status<>'cancelled' and new.payment='pending_review' and new.mpesa_code ~ '^[A-Z0-9]{6,24}$') is not true
      then raise exception 'Submit a valid unused till receipt for your own unpaid order'; end if;
    perform pg_advisory_xact_lock(hashtextextended(new.mpesa_code,12));
    if exists(select 1 from public.jw_tasks where id<>old.id and upper(mpesa_code)=new.mpesa_code)
      then raise exception 'Receipt already submitted'; end if;
  end if;
  return new;
end $$;
alter function public.jw_block_non_admin_finance_changes() security definer;
create or replace function public.jw_block_non_admin_paid()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.payment='paid' and old.payment is distinct from 'paid' and not public.is_jw_admin()
     and (auth.role()='service_role' and current_setting('jw.verified',true)='yes') is not true
     then raise exception 'Only admin or verified checkout can confirm payment'; end if;
  return new;
end $$;

create function public.jw_record_payout(p_task text,p_writer text,p_amount numeric,p_reference text)
returns void language plpgsql security definer set search_path='' as $$
declare t public.jw_tasks%rowtype;
begin
  if public.is_jw_admin() is not true or auth.uid() is null then raise exception 'Admin required'; end if;
  select * into strict t from public.jw_tasks where id=p_task for update;
  if (t.payment='paid' and t.status='completed' and lower(t.taken_by)=lower(p_writer)
      and t.writer_payout=p_amount and p_amount>0 and t.duplicate_of is null
      and upper(trim(p_reference)) ~ '^[A-Z0-9._/-]{6,64}$') is not true
     or exists(select 1 from public.jw_wallet_transactions where type='transfer_out' and status='approved'
         and metadata->>'task_id'=p_task and metadata->>'order_payment'='true')
     then raise exception 'Check writer, completion, amount, wallet credit and transfer receipt'; end if;
  insert into public.jw_payout_receipts(task_id,writer,amount,reference,recorded_by)
    values(p_task,lower(t.taken_by),p_amount,upper(trim(p_reference)),auth.uid());
end $$;
revoke execute on function public.jw_record_payout from public,anon;
grant execute on function public.jw_record_payout to authenticated;

create function public.jw_confirm_checkout(p_reference text,p_tracking text,p_amount numeric,p_currency text,p_status text)
returns text language plpgsql security definer set search_path='' as $$
declare c public.jw_checkouts%rowtype; t public.jw_tasks%rowtype; due numeric; fee numeric; rate numeric;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server only'; end if;
  select * into strict c from public.jw_checkouts where reference=p_reference for update;
  if (c.tracking=p_tracking and c.amount=p_amount and c.currency=p_currency) is not true then raise exception 'Checkout mismatch'; end if;
  if p_status='reversed' then
    update public.jw_checkouts set state='reversal_review' where reference=p_reference;
    return 'reversal_review';
  end if;
  if c.state<>'pending' then return c.state; end if;
  if p_status is distinct from 'completed' then return 'pending'; end if;
  if c.task_id is null then
    insert into public.jw_wallet_transactions(tx_ref,user_email,type,amount,code,till,status,reviewed_by,reviewed_at,note,metadata)
      values(c.reference,c.owner_email,'topup',c.amount,c.tracking,'Pesapal','approved','pesapal',now(),'Verified Pesapal deposit',
        jsonb_build_object('provider','pesapal','currency_code',c.currency,'order_tracking_id',c.tracking));
  else
    select * into t from public.jw_tasks where id=c.task_id for update;
    due:=t.total;
    if t.student_order or t.order_type='international_student' then
      select student_total into due from public.jw_student_assignment_financials
        where task_id=t.id and lower(student_email)=c.owner_email and currency_code='KES' order by created_at desc limit 1;
    end if;
    if (lower(t.posted_by)=c.owner_email and t.payment='unpaid' and t.status<>'cancelled'
      and t.duplicate_of is null and due=c.amount and t.total>0) is not true then
      update public.jw_checkouts set state='review',verified_at=now() where reference=c.reference;
      return 'review';
    end if;
    rate:=coalesce(nullif(t.commission_rate,0),0.05);
    fee:=round(t.total*rate,2);
    perform set_config('jw.verified','yes',true);
    update public.jw_tasks set payment='paid',paid_at=now(),payhero_reference=c.reference,
      commission_rate=rate,commission_amount=fee,writer_payout=t.total-fee,commission_paid=true where id=t.id;
    perform set_config('jw.verified','no',true);
    update public.jw_commission_ledger set order_total=t.total,commission_rate=rate,commission_amt=fee,
      writer_payout=t.total-fee,writer_email=t.taken_by,writer_name=t.taken_by_name,
      status='released',released_at=now() where task_id=t.id;
    if not found then
      insert into public.jw_commission_ledger(task_id,order_total,commission_rate,commission_amt,writer_payout,
        writer_email,writer_name,employer_email,employer_name,status,released_at)
      values(t.id,t.total,rate,fee,t.total-fee,t.taken_by,t.taken_by_name,t.posted_by,t.posted_by_name,'released',now());
    end if;
  end if;
  update public.jw_checkouts set state='completed',verified_at=now() where reference=p_reference;
  return 'completed';
end $$;
revoke execute on function public.jw_confirm_checkout from public,anon,authenticated;
grant execute on function public.jw_confirm_checkout to service_role;
-- Durable event queue. Dispatch only new transitions to verified account addresses.
create table public.jw_mail_events(
  id uuid primary key default gen_random_uuid(), task_id text not null, kind text not null,
  recipient text not null, created_at timestamptz default now(), sent_at timestamptz,
  provider_id text, attempts int not null default 0, next_attempt timestamptz default now()
);
alter table public.jw_mail_events enable row level security;
revoke all on public.jw_mail_events from public,anon,authenticated;
grant all on public.jw_mail_events to service_role;
grant select on public.jw_mail_events to authenticated;
create policy mail_admin on public.jw_mail_events for select to authenticated using(public.is_jw_admin());
create function jw_private.queue_order_notice() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.duplicate_of is not null or new.status='cancelled' or coalesce(new.total,0)<=0 then return new; end if;
  if new.taken_by is not null and (tg_op='INSERT' or lower(new.taken_by) is distinct from lower(old.taken_by)) then
    insert into public.jw_mail_events(task_id,kind,recipient) values(new.id,'assigned',lower(new.taken_by));
  end if;
  if tg_op='UPDATE' and new.status='submitted' and old.status is distinct from 'submitted' then
    insert into public.jw_mail_events(task_id,kind,recipient) values(new.id,'submitted',lower(new.posted_by));
  end if;
  return new;
end $$;
create trigger jw_queue_order_mail after insert or update of status,taken_by on public.jw_tasks
  for each row execute function jw_private.queue_order_notice();
create function public.jw_settlements() returns table(task_id text,writer text,method text)
language sql stable security definer set search_path='' as $$
  select r.task_id,r.writer,'External transfer' from public.jw_payout_receipts r
    where public.is_jw_admin() or r.writer=lower(auth.jwt()->>'email')
  union
  select w.metadata->>'task_id',lower(c.user_email),'Wallet credit'
    from public.jw_wallet_transactions w join public.jw_wallet_transactions c on c.source_tx::text=w.id::text
    where w.type='transfer_out' and w.status='approved' and w.metadata->>'order_payment'='true'
      and c.type='transfer_in' and c.status='approved'
      and (public.is_jw_admin() or lower(c.user_email)=lower(auth.jwt()->>'email'))
$$;
revoke execute on function public.jw_settlements from public,anon;
grant execute on function public.jw_settlements to authenticated;
create extension if not exists pg_net with schema extensions;
create function jw_private.dispatch_order_notice() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform net.http_post(url:='https://www.janellewrites.it.com/api/order-email',
    body:=jsonb_build_object('id',new.id),timeout_milliseconds:=15000);
  return new;
exception when others then
  raise warning 'Mail dispatch deferred';
  return new;
end $$;
create trigger jw_dispatch_order_mail after insert on public.jw_mail_events
  for each row execute function jw_private.dispatch_order_notice();
commit;
