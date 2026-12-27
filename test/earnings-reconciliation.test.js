import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const html=read('index.html');
const code=html.slice(html.indexOf('function calcCommission('),html.indexOf('async function dbGetLedger('));
const {calcCommission,taskCommission,commBreakdownHtml,opsPayoutState,jwFunds}=runInNewContext(
  [read('assets/operations.js'),read('assets/earnings.js'),code,
   '({calcCommission,taskCommission,commBreakdownHtml,opsPayoutState,jwFunds})'].join('\n'),
  {COMMISSION_RATE:.05,hasOpenDispute:t=>!!t.hold});
const row={id:'ordinary',total:1,writer_payout:.95,commission_amount:.05,status:'completed',payment:'paid',created_at:'2026-12-20'};
test('payment preview rounds to cents, including fractional cents, without rounding to shillings',()=>{
  for(const [gross,fee,net] of [[1,.05,.95],[750,37.5,712.5],[.1,.01,.09],[299,14.95,284.05]]){
    const c=calcCommission(gross);
    assert.equal(c.commission,fee);
    assert.equal(c.payout,net);
  }
  assert.match(commBreakdownHtml(1),/KES 0\.05[\s\S]*KES 0\.95/);
  assert.equal(taskCommission({...row,payment:'unpaid',commission_amount:0,writer_payout:1}).payout,.95);
});
test('historical amounts including zero fees and 12 percent charges remain intact',()=>{
  assert.equal(taskCommission({...row,commission_amount:0,writer_payout:1}).commission,0);
  assert.equal(taskCommission({...row,commission_amount:180,writer_payout:1320,total:1500}).payout,1320);
});
test('wallet and invoice agree on QA, older payouts, holds and recorded credits',()=>{
  for(const [patch,method,state] of [
    [{id:'JW-D-UB8-0009'},null,'qa'],[{subject:'QA only'},null,'legacyDue'],
    [{created_at:'2026-11-01'},null,'history'],[{hold:true},null,'held'],
    [{},'Wallet credit','credited'],[{},'External transfer','paid']
  ]){
    const t={...row,...patch};
    assert.equal(opsPayoutState(t,null,method),state);
    assert.equal(jwFunds.combine(t,null,method,false).state,state);
    assert.ok(jwFunds.labels[state]);
  }
  assert.equal(opsPayoutState(row,{state:'clearing'}),'clearing');
});
