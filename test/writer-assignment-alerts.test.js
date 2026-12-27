import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const handlers=html.slice(html.indexOf('function jwAssignmentNotice('),html.indexOf('// Patch assignment flow'));
const task={id:'JW-A',taken_by:'Writer@Example.org',posted_by:'owner@example.org',subject:'Essay',status:'progress'};
function client(role,email){
  const rows=[],alerts=[],browser=[],saved=[],sounds=[];
  const api=new Function('currentUser','document','rows','alerts','browser','saved','sounds',`
    let _jwNotificationRows=[];
    const isJwAdmin=()=>false,sameEmail=(a,b)=>a?.toLowerCase()===b?.toLowerCase();
    const jwCreateNotificationInSupabase=async n=>saved.push(n);
    const jwReadNotifications=()=>rows,jwMergeNotificationRows=list=>list;
    const jwIsNotificationKnownRead=()=>false,jwWriteNotifications=list=>rows.push(...list);
    const jwRenderNotifications=()=>{},jwBrowserNotify=n=>browser.push(n);
    const jwAlerts={liveEvent:()=>true},jwPlayNotificationSound=t=>sounds.push(t);
    const notify=(_,sound,details)=>alerts.push(details);
    ${handlers}
    return {send:jwNotifyWriterAssigned,receive:jwReceiveAssignment};
  `)({role,email},{visibilityState:'visible'},rows,alerts,browser,saved,sounds);
  return {...api,rows,alerts,browser,saved,sounds};
}
for(const type of ['INSERT','UPDATE']){
  test(type+' assignment reaches only the assigned writer once',async()=>{
    const employer=client('employer',task.posted_by),writer=client('writer','writer@example.org');
    const other=client('writer','other@example.org');
    const row=type==='INSERT'?task:{...task,ratings:{__assigned_from_bid_at:'2026-01-01'}};
    await employer.send(row);
    assert.equal(employer.saved[0].user_email,'writer@example.org');
    for(const c of [writer,employer,other]){
      c.receive(row,{taken_by:null},type);
      c.receive(row,null,type);
      c.receive({...row,updated_at:'later'},row,'UPDATE');
    }
    assert.equal(writer.rows.length,1);
    assert.equal(writer.rows[0].key,employer.saved[0].key);
    assert.equal(writer.alerts.length,1);
    assert.equal(writer.browser.length,1);
    assert.deepEqual(writer.sounds,['assigned']);
    assert.equal(other.alerts.length+employer.alerts.length,0);
  });
}
test('a notification arriving before the task update suppresses the second alert',async()=>{
  const writer=client('writer',task.taken_by),employer=client('employer',task.posted_by);
  await employer.send(task);
  writer.rows.push(employer.saved[0]);
  writer.receive(task,null,'INSERT');
  assert.equal(writer.alerts.length,0);
  assert.equal(writer.rows.length,1);
});
