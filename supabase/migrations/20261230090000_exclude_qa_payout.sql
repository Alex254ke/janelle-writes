-- Keep the original collection, invoice and ledger intact. Reject new payout
-- receipts for the specific confirmed non-billable notification test only.
begin;
set local lock_timeout='4s';
create function jw_private.reject_qa_payout() returns trigger
language plpgsql set search_path='' as $$
begin
  raise exception 'QA only: no payout authorized for this test order';
end $$;
revoke all on function jw_private.reject_qa_payout() from public,anon,authenticated;
create trigger jw_reject_qa_payout before insert or update of task_id on public.jw_payout_receipts
for each row when (new.task_id='JW-D-UB8-0009')
execute function jw_private.reject_qa_payout();
commit;
