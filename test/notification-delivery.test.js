import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {notice} from '../api/order-email.js';
const html = readFileSync(new URL('../index.html',import.meta.url),'utf8').replaceAll('\r','');
function load(names,env={}) {
  const source = names.map(name=>{
    const start=html.indexOf('function '+name+'(');
    assert.ok(start>0);
    return html.slice(html.slice(start-6,start)==='async '?start-6:start,html.indexOf('\n}',start)+2);
  }).join('\n');
  return new Function(...Object.keys(env),source+'\nreturn '+names.at(-1))(...Object.values(env));
}

test('file batches retain order, retry failures and preserve distinct same-name files',async()=>{
  const files=Array.from({length:15},(_,i)=>({name:'answer.pdf',size:80,i}));
  let broken=true,active=0,peak=0;
  const attempts=files.map(()=>0);
  const upload=load(['storedSubmittedFiles'],{
    _uploadedFiles:files,jwTaskLoadUserKey:()=>1,uploadFileSafetyError:()=>null,
    jwUploadedSubmissionFiles:new WeakMap(),setTimeout:fn=>fn(),
    async uploadSubmittedFileToStorage(file,id) {
      peak=Math.max(++active,peak);
      await Promise.resolve();
      active--; attempts[file.i]++;
      if (broken && file.i===6) throw Error('offline');
      return {name:file.name,storage_path:id+'/'+file.i};
    }
  });
  await assert.rejects(upload('A'),/Could not upload/);
  broken=false;
  const saved=await upload('A');
  assert.equal(peak,3);
  assert.equal(attempts[0],1);
  assert.equal(attempts[6],3);
  const list=load(['jwSafeJsonArray','jwSubmittedFilesForTask']);
  assert.deepEqual(list({submitted_files:saved}).map(f=>f.storage_path),files.map(f=>'A/'+f.i));
  assert.equal((await upload('B'))[0].storage_path,'B/0');
});

test('a new revision invalidates old submission files but keeps the brief',()=>{
  const merge=load(['jwMergeTaskDetailRecord']);
  const previous={id:'A',status:'revision',submitted_at:'old',_jwSummaryOnly:false,instruction_files:['brief'],submitted_files:['old']};
  const summary=merge(previous,{id:'A',submitted_at:'new',status:'submitted',_jwSummaryOnly:true});
  assert.deepEqual(summary.instruction_files,['brief']);
  assert.deepEqual(summary.submitted_files,[]);
  assert.equal(summary._jwSummaryOnly,true);
  assert.equal(merge(summary,{...summary,_jwSummaryOnly:false,submitted_files:['new']})._jwSummaryOnly,false);
});

for (const kind of ['assigned','submitted']) test(kind+' email resolves the requested order without waiting on lists',async()=>{
  const task={id:'JW-A',subject:'Demo'};
  const url=new URL(notice({kind},task).text.match(/https:\/\/www\.janellewrites\.it\.com\/#task=\S+/)[0]);
  const route=load(['getRefreshRoute'],{window:{location:url},canRestoreAppPage:()=>true})();
  const events=[];
  let id=task.id;
  const open=load(['jwLoadLinkedOrder'],{
    jwLinkedOrder:null,jwTaskLoadUserKey:()=>1,currentUser:{},jwActiveTaskDetailId:()=>id,
    _currentPage:'task-details',document:{getElementById:()=>({})},
    jwRevalidateActiveTaskDetail:async()=>task,jwCanKeepActiveTaskSnapshot:()=>true,
    renderTaskDetailsPage:()=>events.push('ready'),__jwStrictWorkspaceBootRunning:true,
    jwReleaseWorkspaceAnimation:()=>events.push('visible')
  });
  await open(route.taskId);
  const pending=open(route.taskId);
  id='other';
  await pending;
  assert.deepEqual(events,['ready','visible']);
});

function openFixture(role, read) {
  const user={email:role+'@test',role};
  const view={id:'JW-1',rendered:[],stored:[],querySelector:()=>({})};
  view.open=load(['jwCanKeepActiveTaskSnapshot','jwRevalidateActiveTaskDetail','jwLoadLinkedOrder'],{
    currentUser:user,jwTaskLoadUserKey:()=>user.email,jwActiveTaskDetailId:()=>view.id,
    _currentPage:'task-details',jwLinkedOrder:null,_jwActiveTaskRevalidation:null,
    _jwActiveTaskRevalidatedId:'',_jwActiveTaskRevalidatedAt:0,__jwStrictWorkspaceBootRunning:false,
    isJwAdmin:()=>role==='admin',document:{getElementById:()=>view},
    _sb:{from:()=>({select:()=>({eq:(_,id)=>({maybeSingle:async()=>({data:await read(id)})})})})},
    getTaskById:()=>null,jwPromiseTimeout:p=>p,setTimeout:fn=>fn(),
    upsertLocalTask:row=>view.stored.push(row),jwRememberActiveTaskSnapshot(){},
    renderTaskDetailsPage:()=>view.rendered.push(view.id)
  });
  view.user=user;
  return view;
}

for(const role of ['employer','student','writer','admin']) test(role+' retries an empty first read before rendering the full order',async()=>{
  let attempts=0;
  const view=openFixture(role,id=>++attempts===1?null:{
    id,posted_by:role==='student'?'student@test':'employer@test',taken_by:'writer@test',
    instruction_files:['brief'],submitted_files:['part 1','part 2']
  });
  await view.open(view.id);
  assert.equal(attempts,2);
  assert.deepEqual(view.rendered,['JW-1']);
  assert.deepEqual(view.stored[0].submitted_files,['part 1','part 2']);
  assert.deepEqual(view.stored[0].instruction_files,['brief']);
});

test('denied or incomplete reads never display a cached order',async()=>{
  for(const row of [{posted_by:'another@test',instruction_files:['private'],submitted_files:[]},{posted_by:'employer@test'}]){
    const view=openFixture('employer',id=>({id,...row}));
    await view.open(view.id);
    assert.equal(view.stored.length,0);
    assert.equal(view.rendered.length,0);
    assert.match(view.innerHTML,/Retry/);
  }
});

test('a response arriving after switching accounts or orders cannot populate the new page',async()=>{
  for(const change of [v=>v.id='JW-2',v=>v.user.email='other@test']){
    const view=openFixture('writer',id=>({id,taken_by:'writer@test',instruction_files:['brief'],submitted_files:[]}));
    const pending=view.open(view.id);
    change(view);
    await pending;
    assert.deepEqual(view.stored,[]);
    assert.deepEqual(view.rendered,[]);
  }
});

test('admin restores order and directory links without redirecting to control',()=>{
  for(const [page,taskId] of [['task-details','JW-1'],['admin-users',''],['admin-all-orders',''],['admin-finance','']]){
    assert.equal(load(['jwOpsLanding'],{getRefreshRoute:()=>({page,taskId}),isJwAdmin:()=>true})(),page);
  }
});

test('statement printing uses an isolated document with no application controls',()=>{
  const print=load(['esc','jwStatementHtml']);
  const result=print({reference:'INV-A',party:'<example>',columns:['Order','Charge'],rows:[[['JW-A'],['KES 500']]],totals:[]});
  assert.match(result,/JW-A/);
  assert.match(result,/&lt;example&gt;/);
  assert.doesNotMatch(result,/app-shell|<button|<dialog/);
  const operations=readFileSync(new URL('../assets/operations.js',import.meta.url),'utf8');
  assert.doesNotMatch(operations,/window\.print\(/);
  assert.match(operations,/jwPrintStatement\(/);
});
