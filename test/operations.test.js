import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifiedState,callback} from '../lib/payments.js';
import email,{notice} from '../api/order-email.js';
import checkout from '../api/pesapal-stk.js';
import {readFileSync} from 'node:fs';

test('admin deep links can render before session boot finishes',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const boot=html.indexOf('(function init()');
  const operations=html.indexOf('<script src="/assets/operations.js');
  assert.ok(operations>=0 && operations<boot);
  assert.match(html.slice(0,boot),/function jwPromiseTimeout\(/);
});

const row={reference:'JW-ORD-test',tracking:'one',currency:'KES',amount:200};
const tx={merchant_reference:row.reference,status_code:1,payment_status_description:'Completed',currency:'KES',amount:'200.00'};
import {runInNewContext} from 'node:vm';
test('employer order rows can call the price formatter outside the module',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const start=html.indexOf('function taskVisibleAmountText(t)');
  assert.ok(start>0 && start<html.indexOf('function renderEmpTasks()'));
  const amount=runInNewContext(html.slice(start,html.indexOf('\n}',start)+2)+';taskVisibleAmountText',{currentUser:{role:'employer'}});
  assert.equal(amount({total:1500}),'KES 1,500');
});
test('historical invoices separate currencies and flag missing prices',()=>{
  const src=readFileSync(new URL('../assets/operations.js',import.meta.url),'utf8');
  const format=runInNewContext(src+';opsCharges');
  assert.equal(format([{currency:'KES',charge:100},{currency:'USD',charge:50},{currency:'USD',charge:40},{charge:null}]),'KES 100.00 · USD 90.00 · Missing quotes: 1');
});
test('Pesapal binds the exact reference, currency, amount and tracking ID',()=>{
  assert.equal(verifiedState(row,tx,'one'),'completed');
  for(const patch of [{currency:'USD'},{amount:201},{merchant_reference:'other'}])
    assert.throws(()=>verifiedState(row,{...tx,...patch},'one'));
  assert.throws(()=>verifiedState(row,tx,'other'));
  assert.equal(verifiedState(row,{...tx,status_code:0},'one'),'pending');
  assert.equal(verifiedState(row,{...tx,status_code:3,payment_status_description:'Reversed'},'one'),'reversed');
});
test('unauthenticated checkout cannot initiate payment',async()=>{
  const result=await checkout.fetch(new Request('https://example.com',{method:'POST'}));
  assert.equal(result.status,401);
});
test('callback ignores spoofed status and consults provider',async t=>{
  Object.assign(process.env,{SUPABASE_URL:'https://example.com',SUPABASE_SERVICE_ROLE_KEY:'mock',PESAPAL_CONSUMER_KEY:'mock',PESAPAL_CONSUMER_SECRET:'mock'});
  let result;
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(url.includes('jw_checkouts'))return Response.json([row]);
    if(url.includes('RequestToken'))return Response.json({token:'mock'});
    if(url.includes('GetTransactionStatus'))return Response.json({...tx,status_code:0});
    assert.match(url,/jw_confirm_checkout/);
    result=JSON.parse(opts.body);
    return Response.json('pending');
  });
  const r=await callback(new Request('https://example.com/?OrderTrackingId=one&OrderMerchantReference=JW-ORD-test&status=completed'),'ipn');
  assert.equal(r.status,200);assert.equal(result.p_status,'pending');
});
test('mail uses queued address, ignores request recipient and sends once',async t=>{
  process.env.RESEND_API_KEY='mock';
  const event={id:crypto.randomUUID(),created_at:new Date().toISOString(),attempts:0,kind:'assigned',recipient:'writer@example.org',task_id:'A'};
  const task={id:'A',taken_by:event.recipient,subject:'Essay',pages:2,status:'assigned',posted_by:'client@example.org'};
  let sent=0, inbox=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.includes('jw_tasks'))return Response.json([task]);
    if(url.includes('jw_users'))return Response.json([{role:'writer'}]);
    if(url.includes('jw_notifications')){
      const row=JSON.parse(opts.body);
      assert.equal(row.user_email,event.recipient);
      assert.equal(row.event_key,'writer-assigned:A:writer@example.org:direct');
      assert.equal(row.task_id,task.id);
      assert.equal(row.type,'assigned');
      inbox++;
      return new Response(null,{status:201});
    }
    if(url.includes('resend.com')){
      assert.equal(opts.headers['Idempotency-Key'],event.id);
      assert.deepEqual(JSON.parse(opts.body).to,[event.recipient]);sent++;return Response.json({id:'123'});
    }
    if(opts.method==='PATCH') Object.assign(event,JSON.parse(opts.body));
    return Response.json(event.sent_at?[]:[event]);
  });
  const run=()=>email.fetch(new Request('https://example.com',{method:'POST',body:JSON.stringify({id:event.id,to:'other@example.org'})}));
  assert.equal((await run()).status,200);assert.equal((await run()).status,409);assert.equal(sent,1);
  assert.equal(inbox,1);
  assert.match(notice({...event,kind:'submitted'},task).text,/#task=A/);
});
test('order updates have a single first-party link, readable fallback and escaped fields',()=>{
  for(const kind of ['assigned','submitted']){
    const msg=notice({kind,recipient:'test@example.org'},{id:'JW-123',subject:'<img src=x> & https://example.org',pages:3,deadline:'2026-12-25T16:00'});
    assert.equal(msg.html.match(/<a /g).length,1);
    assert.match(msg.html,/&lt;img src=x&gt; &amp;/);
    assert.doesNotMatch(msg.html,/<img|example\.org/);
    for(const part of [msg.text,msg.html]){
      assert.ok(part.includes('https://www.janellewrites.it.com/#task=JW-123'));
      assert.ok(part.includes(kind==='assigned'?'View assignment':'Review submission'));
      assert.ok(part.includes('2026-12-25 16:00'));
    }
  }
});
