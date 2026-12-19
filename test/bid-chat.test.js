import {test} from 'node:test';
import assert from 'node:assert/strict';
import chat from '../api/bid-chat.js';
import {readFileSync} from 'node:fs';

test('only the employer can initiate a pending bid conversation; messages stay per writer and per task',async t=>{
  process.env.SUPABASE_SERVICE_ROLE_KEY='test-key';
  process.env.SUPABASE_URL='https://test.invalid';
  const users=Object.fromEntries(['employer','writer','other','stranger','student'].map(name=>
    [name,{email:name+'@test.invalid',name,role:['other','stranger'].includes(name)?'writer':name}]));
  const task={id:'A',posted_by:users.employer.email,status:'pending',ratings:{__bids:[
    {id:'first',writer_email:users.writer.email,status:'pending'},
    {id:'second',writer_email:users.other.email,status:'pending'}
  ]}};
  const rows=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const path=new URL(url);
    if(path.pathname.endsWith('/user')){
      const id=opts.headers.Authorization.split(' ')[1];
      return Response.json({id,email_confirmed_at:'yes',email:users[id].email});
    }
    if(path.pathname.endsWith('/jw_users')){
      const id=(path.searchParams.get('email')||path.searchParams.get('auth_id')).slice(3).split('@')[0];
      return Response.json([users[id]]);
    }
    if(path.pathname.endsWith('/jw_tasks'))return Response.json([{...task,id:path.searchParams.get('id').slice(3)}]);
    assert.ok(path.pathname.endsWith('/jw_notifications'));
    if(opts.method==='POST'){
      const row=JSON.parse(opts.body);
      if(rows.some(r=>r.event_key===row.event_key))return new Response(null,{status:409});
      row.id=crypto.randomUUID();row.created_at=row.created_at.replace('Z','+00:00');
      rows.unshift(row);
      return Response.json([row]);
    }
    return Response.json(rows.filter(r=>r.metadata.thread===path.searchParams.get('metadata->>thread').slice(3)));
  });
  async function run(name,input={}){
    const response=await chat.fetch(new Request('https://site.invalid/api/bid-chat',{method:'POST',
      headers:{Authorization:'Bearer '+name},body:JSON.stringify({taskId:'A',writer:users.writer.email,...input})}));
    return {status:response.status,...await response.json()};
  }
  const question={text:'Which citation style will you use?',clientId:crypto.randomUUID()};
  assert.equal((await run('writer',question)).status,403);
  assert.equal((await run('stranger')).status,403);
  assert.equal((await run('student')).status,403);
  assert.equal((await run('employer',{...question,text:'call me'})).status,400);
  assert.equal((await run('employer',question)).status,200);
  assert.equal((await run('employer',question)).status,200);
  assert.equal(rows.length,1);
  assert.equal(rows[0].user_email,users.writer.email);
  assert.equal((await run('writer')).messages[0].text,question.text);
  assert.equal((await run('other')).messages.length,0);
  assert.equal((await run('writer',{taskId:'B'})).messages.length,0);
  const reply=await run('writer',{text:'APA 7',clientId:crypto.randomUUID()});
  assert.equal(reply.messages.length,2);
  assert.equal(rows[0].user_email,users.employer.email);
  assert.equal((await run('employer')).messages[0].text,'APA 7');
  assert.equal((await run('employer',{writer:users.other.email})).messages.length,0);
  rows[0].metadata.text='edited';
  assert.equal((await run('employer')).messages.length,1);
  task.taken_by=users.other.email;
  assert.equal((await run('writer',question)).status,409);
  assert.equal(rows.length,2);
});
test('only employer sees Message beside Assign Task for a pending bid',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const start=html.lastIndexOf('renderEmployerBidPanel = function(t)');
  const source=html.slice(start,html.indexOf('function jwReviewPanelHtml',start));
  const render=new Function('currentUser','bid',`
    let renderEmployerBidPanel;
    const sortBidsByAdvantage=b=>b,getTaskBids=()=>[bid],isCancelledTask=()=>false,
      bidCountBadgeHtml=()=>'',sameEmail=(a,b)=>a===b,esc=String,escJS=String,bidStatusHtml=()=>'',jwBidChat={button:()=>'<button>Message</button>'};
    ${source}
    return renderEmployerBidPanel({id:'A',posted_by:'owner',status:'pending'});
  `);
  const bid={writer_email:'writer',status:'pending'};
  const owner={role:'employer',email:'owner'};
  assert.match(render(owner,bid),/>Message<.*[\s\S]*>Assign Task</);
  assert.doesNotMatch(render({...owner,role:'student'},bid),/>Message</);
  assert.doesNotMatch(render(owner,{...bid,status:'withdrawn'}),/>Message</);
});
