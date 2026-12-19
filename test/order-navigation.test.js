import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {notice} from '../api/order-email.js';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8').replaceAll('\r','');
function load(names,env){
  const source=names.map(name=>{
    const start=html.indexOf('function '+name+'(');
    assert.ok(start>0,name);
    return html.slice(start-(html.slice(start-6,start)==='async '?6:0),html.indexOf('\n}',start)+2);
  }).join('\n');
  return new Function(...Object.keys(env),source+'\nreturn '+names.at(-1))(...Object.values(env));
}
test('mail uses the actual event time, including a Nairobi date change',()=>{
  for(const kind of ['assigned','submitted']){
    const msg=notice({kind,created_at:'2026-12-20T22:04:05Z',recipient:'a@example.org'},{id:'JW-A'});
    for(const body of [msg.text,msg.html]){
      assert.match(body,kind==='assigned'?/Assigned at/:/Submitted at/);
      assert.match(body,/21 Dec 2026, 01:04:05 EAT/);
    }
  }
});
test('missing instructions refetch the selected order; late, misrouted or unauthorized results are ignored',async()=>{
  let active='A',user='writer',row={id:'A',instruction_files:['brief']};
  const recover=load(['jwRecoverMaterial'],{
    jwTaskLoadUserKey:()=>user,jwActiveTaskDetailId:()=>active,jwTaskDetailIsOpen:()=>true,
    jwPromiseTimeout:p=>p,jwEnsureFullTaskLoaded:async(id,force)=>{assert.equal(id,'A');assert.ok(force);return row},
    jwCanAccessInstructionMaterials:r=>!r.blocked,parseInstructionFiles:f=>f
  });
  const open=()=>recover('A',0,'instruction');
  assert.equal(await open(),'brief');
  const pending=open();active='B';assert.equal(await pending,null);
  active='A';const previous=open();user='employer';assert.equal(await previous,null);
  row={...row,id:'B'};assert.equal(await open(),null);
  row={...row,id:'A',blocked:true};assert.equal(await open(),null);
});
test('a delayed mount for A never writes into the open page for B',()=>{
  const page={classList:{contains:()=>true}};
  let reads=0;
  const mount=load(['jwEnsureSubmittedMaterialsInTaskPage'],{
    document:{getElementById:()=>page},jwActiveTaskDetailId:()=>'B',
    getTaskById:()=>{reads++},console:{warn:()=>assert.fail('unexpected late mount')}
  });
  mount('A');assert.equal(reads,0);
});
test('fresh list starts at top and Back restores the anchor even if another order was inserted',()=>{
  const list={scrollTop:300},window={scrollY:900,scrollTo:({top})=>window.scrollY=top,addEventListener(){},removeEventListener(){}};
  const anchor={dataset:{taskId:'A'},getClientRects:()=>[1],getBoundingClientRect:()=>({top:1300-window.scrollY})};
  const page={classList:{contains:()=>true},querySelectorAll:s=>s.startsWith('[data')?[anchor]:[list]};
  const position=load(['jwListAnchor','jwListScrollers','jwPositionPage'],{
    document:{getElementById:()=>page},window,requestAnimationFrame:fn=>fn(),setTimeout:fn=>fn()
  });
  position('messages');assert.equal(window.scrollY,0);assert.equal(list.scrollTop,0);
  position('messages',{taskId:'A',anchorTop:200,scrollY:900,offsets:[300]});
  assert.equal(window.scrollY,1100);assert.equal(list.scrollTop,300);
});
test('only Allow requests browser permission, even with disabled local storage',async()=>{
  const modal={dataset:{},classList:{remove(){}}};
  const messages=[];let count=0;
  const browser={permission:'default',requestPermission:cb=>{count++;cb('granted')}};
  const allow=load(['jwSaveNotificationChoice','allowRealtimeNotifications'],{
    document:{getElementById:()=>modal},window:{isSecureContext:true,Notification:browser},
    localStorage:{setItem(){throw Error('quota')}},realtimeNotificationKey:()=>'user',notify:m=>messages.push(m)
  });
  await Promise.all([allow(),allow()]);assert.equal(count,1);
  assert.match(messages[0],/enabled/);
  browser.permission='denied';await allow();assert.equal(count,1);assert.match(messages[1],/blocked/);
});
test('employer launch shares one retry and hydrates a direct submitted task link',async()=>{
  let attempts=0,renders=0;
  const user={role:'employer',email:'employer@test'};
  const loads=[];
  const run=load(['jwApplyBackgroundWorkspaceResults','jwLoadWorkspaceInBackground'],{
    _jwWorkspaceBackgroundFlight:null,currentUser:user,jwUserKey:()=>user.email,
    jwLoadTaskSummaries:async()=>{
      if (++attempts===1) throw Error('transient');
      return [{id:'B',status:'submitted'}];
    },
    setTimeout:fn=>fn(),jwMergeTaskSummariesWithLoadedRows:rows=>rows,
    tasks:[],jwMergeTaskCachePreservingActive:rows=>rows,jwAlerts:{schedule(){}},
    updateBadges(){},_currentPage:'task-details',document:{getElementById:()=>({})},navigate(){},
    jwActiveTaskDetailId:()=>'B',jwTaskLoadUserKey:()=>user.email,getTaskById:()=>({_jwSummaryOnly:true}),
    jwTaskDetailIsOpen:()=>true,jwEnsureFullTaskLoaded:async id=>{loads.push(id);return {id}},
    renderTaskDetailsPage:()=>renders++,jwHideDataOverlay(){}
  });
  await Promise.all([run(),run()]);
  assert.equal(attempts,2);
  assert.deepEqual(loads,['B']);
  assert.equal(renders,1);
});
