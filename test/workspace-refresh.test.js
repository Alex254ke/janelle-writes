import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const html=readFileSync('index.html','utf8');
const code=html.slice(html.indexOf('async function jwRunTaskSummaryQuery'),html.indexOf('const jwSubmissionLoads'));
function fixture(role='writer'){
  const email='test@example.test';
  const ctx={
    currentUser:{email,role},tasks:[{id:'original',taken_by:email,posted_by:email}],
    jwUserKey:()=>ctx.currentUser.email,jwTaskLoadUserKey:()=>ctx.currentUser.email+'|'+ctx.currentUser.role,
    isJwAdmin:()=>role==='admin',loadStudentCharges:async()=>{},sameEmail:(a,b)=>a===b,
    _jwTaskSummaryCache:{},_jwTaskSummaryFlight:null,jwMergeTaskSummariesWithLoadedRows:r=>r,
    _sb:{auth:{getSession:async()=>({data:{session:{user:{email}}}})}},
    window:{jwIsMobileDeviceView:()=>true},JW_TASK_SUMMARY_COLUMNS:'id',dedupeTasks:r=>r,
    console:{warn(){}}
  };
  runInNewContext(code,ctx);
  return ctx;
}
for(const role of ['writer','employer','student','admin']){
  test(role+': empty background result retried before updating totals',async()=>{
    const c=fixture(role);
    let attempts=0;
    c.jwLoadTaskRows=async()=>++attempts===1?[]:c.tasks;
    assert.equal((await c.dbGetTasks())[0].id,'original');
    assert.equal(attempts,2);
    c._jwTaskSummaryCache.at=0;
    c.jwLoadTaskRows=async()=>[];
    assert.equal((await c.dbGetTasks()).length,0);
  });
}
test('marketplace entries cannot mask missing assigned records; failed refresh preserves last good list',async()=>{
  const c=fixture();
  let n=0;
  c.jwLoadTaskRows=async()=>{if(n++)throw Error('offline');return [{id:'public'}]};
  assert.equal((await c.dbGetTasks())[0].id,'original');
  assert.equal(c._jwTaskSummaryCache.at,undefined);
});
test('late reads cannot populate another login cache',async()=>{
  const c=fixture();
  c.jwLoadTaskRows=async()=>{c.currentUser.email='other@example.test';c.tasks=[];return [{id:'old'}]};
  assert.equal((await c.dbGetTasks()).length,0);
  assert.equal(c._jwTaskSummaryCache.key,undefined);
});
test('all mobile batches included even without chats',async()=>{
  const c=fixture('employer');
  const items=Array.from({length:251},(_,id)=>({id,posted_by:c.currentUser.email}));
  c._sb.from=()=>({select(){return this},eq(){return this},order(){return this},
    range(a,b){assert.equal(b-a,119);return {data:items.slice(a,b+1)}}});
  assert.equal((await c.dbGetTasks()).length,251);
});
