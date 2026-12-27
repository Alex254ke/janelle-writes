import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8').replaceAll('\r','');
const methods=['sameEmail','ratingStars','escHTML','sanitizePublicContactText','publicRatingPanelForSummary','profileFeedback','jwRenderOwnReputation'];
const source=html.slice(html.indexOf('const JW_CONTACT_PATTERNS'),html.indexOf('function fileExtension'))+
  methods.map(name=>{
    const pos=html.indexOf('function '+name+'(');
    assert.ok(pos>0);
    return html.slice(html.slice(pos-6,pos)==='async '?pos-6:pos,html.indexOf('\n}',pos)+2);
  }).join('\n');

test('profile summary retains written reviews only for permitted completed work',async()=>{
  const writer='writer@example.test',owner='owner@example.test';
  const row={status:'completed',posted_by:owner,taken_by:writer,ratings:{
    writer_by_employer:{score:5,comment:'Prompt <b>test</b> contact@example.test',for_email:writer},
    employer_by_writer:{score:4,comment:'Clear brief',for_email:owner}
  }};
  const target={};
  const ctx={currentUser:{email:owner,role:'employer'},isJwAdmin:()=>ctx.currentUser.role==='admin',
    document:{getElementById:()=>target},tasks:[row,{...row,status:'assigned'},{...row,duplicate_of:'original'},
      {...row,posted_by:'another@example.test',ratings:{writer_by_employer:{score:3,comment:'Other order',for_email:writer}}}]};
  runInNewContext(source,ctx);
  const panel=ctx.profileFeedback(writer,'writer',{count:7,average:4.5});
  assert.match(panel,/7 completed-order ratings/);
  assert.match(panel,/7 completed-order ratings[\s\S]*<details class="profile-reviews">\s*<summary>.*View reviews \(1\).*Hide reviews.*<\/summary>\s*<div class="public-rating-review">/);
  assert.doesNotMatch(ctx.profileFeedback('unknown@example.test','writer',{count:1,average:5}),/<details/);
  assert.match(panel,/Prompt &lt;b&gt;test&lt;\/b&gt; \[contact hidden\]/);
  assert.equal(panel.match(/Prompt/g).length,1);
  assert.doesNotMatch(panel,/Other order|Clear brief|@/);
  ctx.jwRenderOwnReputation();
  assert.match(target.innerHTML,/Clear brief/);
  assert.match(target.innerHTML,/View reviews \(1\)/);
  ctx.currentUser={email:writer,role:'writer'};
  ctx._sb={rpc:()=>({select:()=>({maybeSingle:async()=>({data:{summary:{count:7,average:4.5}}})})})};
  await ctx.jwRenderOwnReputation();
  assert.match(target.innerHTML,/7 completed-order ratings/);
  assert.match(target.innerHTML,/Other order/);
  assert.match(target.innerHTML,/View reviews \(2\)/);
  ctx.currentUser={email:'admin@example.test',role:'admin'};
  ctx.jwRenderOwnReputation();
  assert.equal(target.textContent,'');
  assert.match(ctx.profileFeedback(writer,'writer'),/Prompt/);
});

test('revision instructions are escaped, participant-only and hidden after resubmission',()=>{
  const pos=html.indexOf('function taskRevisionNotice(');
  const ctx={currentUser:{email:'a'},isJwAdmin:()=>false};
  runInNewContext(source+html.slice(pos,html.indexOf('\n}',pos)+2),ctx);
  const row={status:'revision',posted_by:'b',taken_by:'a',revision_notes:'Change <blue>'};
  assert.match(ctx.taskRevisionNotice(row),/Change &lt;blue&gt;/);
  assert.equal(ctx.taskRevisionNotice({...row,status:'submitted'}),'');
  ctx.currentUser.email='c';
  assert.equal(ctx.taskRevisionNotice(row),'');
  assert.match(html,/\$\{taskRevisionNotice\(t\)\}/);
  assert.ok(html.includes('+taskRevisionNotice(t)+partner(t)+'), 'live full-page renderer includes instructions');
  assert.ok(html.lastIndexOf('<script>',pos)>html.lastIndexOf('<script type="module">',pos), 'both renderers can reach the shared helper');
});

test('only new notifications for the open order trigger a fresh detail read',()=>{
  const pos=html.indexOf('function jwRefreshNotifiedOrder(');
  const calls=[];
  const ctx={jwTaskDetailIsOpen:()=>true,jwLinkedOrder:null,jwActiveTaskDetailId:()=>'qa',
    jwRevalidateActiveTaskDetail:id=>calls.push(id),_jwActiveTaskRevalidatedAt:123};
  runInNewContext(html.slice(pos,html.indexOf('\n}',pos)+2),ctx);
  const item={id:1,key:'submission2',taskId:'qa',unread:true};
  ctx.jwRefreshNotifiedOrder([item],[item]);
  ctx.jwRefreshNotifiedOrder([{...item,taskId:'other'},{...item,unread:false}],[]);
  assert.equal(calls.length,0);
  ctx.jwRefreshNotifiedOrder([item],[{id:2,key:'submission1'}]);
  assert.deepEqual(calls,['qa']);
  assert.equal(ctx._jwActiveTaskRevalidatedAt,0);
});

test('only assigned writers can rate a completed order from My Tasks',()=>{
  const pos=html.indexOf('function jwWriterTaskRow(');
  const ctx={currentUser:{role:'writer',email:'writer'},jwWriterTaskStatusGroup:()=>'completed',
    escJS:String,esc:String,fmtDate:String,fmtDeadline:String,hasOpenDispute:()=>false,getTaskRatings:t=>t.ratings||{}};
  runInNewContext(source+html.slice(pos,html.indexOf('\n}',pos)+2),ctx);
  const row={id:'qa',taken_by:'writer',posted_by:'owner',status:'completed'};
  assert.ok(ctx.jwWriterTaskRow(row).includes("openRatingModal('qa','employer')"));
  assert.match(ctx.jwWriterTaskRow({...row,ratings:{employer_by_writer:{score:4}}}),/Edit Rating/);
  for(const patch of [{status:'submitted'},{taken_by:'other'},{duplicate_of:'qa'}])
    assert.doesNotMatch(ctx.jwWriterTaskRow({...row,...patch}),/openRatingModal/);
});

test('only the verified unpaid student fixture is non-billable',()=>{
  const src=readFileSync(new URL('../assets/operations.js',import.meta.url),'utf8');
  const training=runInNewContext(src+';opsTrainingOrder');
  const row={id:'JW-QA-20261112-S01',payment:'unpaid',student_order:true,subject:'QA TEST ONLY — student workflow review'};
  assert.equal(training(row),true);
  for(const patch of [{payment:'paid'},{subject:'Real order'},{student_order:false},{id:'JW-QA-20261112-S02'}])
    assert.equal(training({...row,...patch}),false);
});
