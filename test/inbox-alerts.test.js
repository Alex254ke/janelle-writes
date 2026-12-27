import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../assets/inbox-alerts.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
function feedFixture(){
  const context={jwAlerts:fixture().app,esc:v=>String(v).replaceAll('<','&lt;').replaceAll('"','&quot;')};
  const block=(from,to)=>html.slice(html.indexOf('function '+from+'('),html.indexOf('function '+to+'('));
  vm.runInNewContext(block('jwNotificationIcon','jwPlayNotificationSound')+block('jwAlertText','jwRenderNotifications'),context);
  return context.jwAlertFeed;
}
test('notification centre groups dates at local midnight, filters read alerts and preserves records',()=>{
  const feed=feedFixture();
  const now=new Date(2026,9,10,0,1);
  const rows=[
    Object.freeze({id:1,at:now,type:'assigned',title:'Task assigned',taskId:'A',unread:true}),
    Object.freeze({id:2,at:new Date(2026,9,9,23,59),type:'review',title:'New review received',body:'A â€” a 5-star review',unread:false}),
    Object.freeze({id:3,at:new Date(2026,8,1),type:'paid',title:'Payment',unread:false})
  ];
  const all=feed(rows,false,now);
  assert.match(all,/Today[\s\S]+bi-clipboard-check[\s\S]+Yesterday[\s\S]+bi-star-fill[\s\S]+A — a 5-star review[\s\S]+Earlier/);
  const unread=feed(rows,true,now);
  assert.match(unread,/data-alert-id="1" data-open/);
  assert.doesNotMatch(unread,/Yesterday|Earlier|Payment|review/);
  assert.match(feed(rows.slice(1),true,now),/All alerts read/);
  assert.match(feed([],false,now),/No alerts yet/);
});
test('alert markup escapes titles, IDs and body; bid chat keeps its open action',()=>{
  const output=feedFixture()([{id:'a"b',type:'message',title:'<img>',body:'<script>',metadata:{bidChat:true}}],false);
  assert.match(output,/data-alert-id="a&quot;b" data-open/);
  assert.doesNotMatch(output,/<img>|<script>/);
});
const storage=()=>{
  const data=new Map();
  return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
};
function fixture(){
  const notes=[],toasts=[],messages=[],events=[];
  let tick;
  class AudioContext {
    state='running';currentTime=0;
    createOscillator(){return {frequency:{},connect:g=>g,start(){notes.push(this.frequency.value)},stop(){}}}
    createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}}}
  }
  const env={document:{visibilityState:'visible',addEventListener(){},getElementById(){},querySelector(){}},
    window:{AudioContext},localStorage:storage(),sessionStorage:storage(),currentUser:{email:'User@test'},
    setTimeout:fn=>{tick=fn},clearTimeout:()=>{tick=null},sameEmail:(a,b)=>a.toLowerCase()===b.toLowerCase(),
    messageableTasks:()=>[{id:'order'}],visibleMessagesForCurrentUser:()=>messages.filter(m=>!m.private),
    getReadByList:m=>m.read_by||[],latestMessage:list=>list.at(-1),messageSentAtValue:m=>m?.at||0,
    jwReadNotifications:()=>events,jwRenderNotifications(){},notify:(_,tone,data)=>toasts.push({tone,...data})};
  const load=()=>vm.runInNewContext(source+';jwAlerts',{...env});
  const app=load();
  return {app,load,env,messages,events,notes,toasts,sync:(client=app)=>{client.schedule();client.notificationsReady();tick()}};
}
const incoming={id:'1',sender_email:'writer@test'};
test('assignment caught on returning to the tab identifies the order and plays once',()=>{
  const f=fixture();
  f.env.document.visibilityState='hidden';
  f.events.push({key:'assigned:A',type:'assigned',title:'Assigned',body:'A — Essay'});
  f.sync();
  assert.equal(f.toasts.length,0);
  f.env.document.visibilityState='visible';f.sync();f.sync();
  assert.deepEqual(f.toasts.map(t=>[t.tone,t.body]),[['assigned','A — Essay']]);
});
test('catch-up excludes own, read and private messages and does not repeat on reload',()=>{
  const f=fixture();
  f.messages.push(incoming,{...incoming,id:'2',read_by:['USER@test']},{id:'3',sender_email:'user@test'},{...incoming,id:'4',private:true});
  f.events.push({key:'a',unread:true},{key:'b',unread:false});
  f.sync();f.sync(f.load());
  assert.deepEqual(f.toasts.map(t=>t.body),['1 unread message · 1 unread notification']);
  f.messages[0]={...incoming,id:'5'};
  f.sync();
  assert.equal(f.toasts[1].tone,'message');
  f.app.reset(true);f.sync();
  assert.equal(f.toasts.length,3);
});
test('live alert deduplicates, hidden alerts catch up and accounts have separate history',()=>{
  const f=fixture();f.sync();
  f.messages.push(incoming);
  f.app.liveMessage({id:'order'},incoming);f.sync();
  f.env.document.visibilityState='hidden';
  f.events.push({key:'new'});f.app.liveEvent(f.events[0]);f.sync();
  assert.equal(f.toasts.length,0);
  f.env.document.visibilityState='visible';f.sync();
  assert.equal(f.toasts[0].body,'1 unread notification');
  f.env.currentUser.email='second@test';f.sync();
  assert.equal(f.toasts[1].body,'1 unread message · 1 unread notification');
});
test('only confirmed sign-ins play login, not session restores or denied access',async()=>{
  const start=html.indexOf('finishSecureAuthSession = async function',html.indexOf('const _jwCoherentFinishAuth'));
  const sounds=[];
  const ctx={currentUser:{},playSound:key=>sounds.push(key),jwIsAdminPath:()=>false,
    _jwCoherentFinishAuth:async()=>true,isJwAdmin:()=>true,buildSidebar(){},buildTopbar(){},
    jwRestoreAdminDestination(){},jwPrepareAdminLogin(){},notify(){},localStorage:{removeItem(){}}};
  vm.runInNewContext(html.slice(start,html.indexOf('\n};',start)+3),ctx);
  await ctx.finishSecureAuthSession();
  ctx.jwIsAdminPath=()=>true;
  await ctx.finishSecureAuthSession();
  ctx.isJwAdmin=()=>false;
  await ctx.finishSecureAuthSession();
  ctx.jwIsAdminPath=()=>false;
  ctx._jwCoherentFinishAuth=async()=>false;
  await ctx.finishSecureAuthSession();
  assert.deepEqual(sounds,['login','login']);
  assert.equal(html.match(/playSound\('login'\)/g).length,2);
});

test('partial inbox refresh and reconnect do not replay chat or assignment alerts',()=>{
  const f=fixture();
  const assignment={key:'assigned:A',type:'assigned',title:'Task assigned to you'};
  f.events.push(assignment);
  f.sync();
  f.events.length=0;
  f.sync();
  f.events.push(assignment);
  const restored=f.load();
  f.sync(restored);
  assert.equal(restored.liveEvent(assignment),false);
  assert.equal(restored.liveMessage({id:'order'},incoming),true);
  f.sync(restored);
  f.messages.push(incoming);
  f.sync(restored);
  assert.equal(restored.liveMessage({id:'order'},incoming),false);
  assert.equal(f.toasts.length,1);
  f.messages.push({...incoming,id:'next'});
  f.sync(restored);
  assert.equal(f.toasts.at(-1).tone,'message');
  assert.equal(f.toasts.length,2);
});

test('an early live event before the initial sync is announced only once',()=>{
  const f=fixture();
  const event={key:'bid:1',type:'bid'};
  assert.equal(f.app.liveEvent(event),true);
  f.events.push(event);
  f.sync();
  assert.equal(f.toasts.length,0);
});

test('every sound has distinct notes, respects mute, and waits for interaction',()=>{
  const {app,env,notes}=fixture();
  app.play('message');assert.equal(notes.length,0);
  app.unlock();assert.deepEqual(notes.splice(0),[590,830]);
  const signatures=new Set();
  for(const type of Object.keys(app.tones)){
    app.play(type,true);
    assert.ok(notes.length);
    signatures.add(notes.splice(0).join(','));
  }
  assert.equal(signatures.size,Object.keys(app.tones).length);
  env.localStorage.setItem('jw:muted:user@test','1');
  app.play('paid',true);assert.equal(notes.length,0);
  assert.equal(app.kind('general','Deadline extension'),'deadline');
});

test('alerts distinguish incoming work and confirmed money from requests',()=>{
  const {app}=fixture();
  for(const [title,key] of [
    ['New task request','bid'],['Task assigned to you','assigned'],
    ['Payment completed','paid'],['Wallet withdrawal completed','wallet'],
    ['New order posted','order'],['New message received','message'],
    ['Order completed','completed'],['Payment pending','warning'],
    ['New review received','review'],['Task ready for review','submitted'],
    ['Deadline reminder','reminder'],['Payment request sent.','general'],
    ['Order payment confirmed','paid'],['Payment failed','error']
  ]) assert.equal(app.kind('general',title),key);
});

test('sound previews use distinct cached files, cancel stale loads and recover from offline failures',async()=>{
  const {app,env,notes}=fixture();
  const played=[],files=new Set();
  let calls=0,stops=0;
  env.window.fetch=async url=>{
    calls++;
    const bytes=readFileSync(new URL('..'+url,import.meta.url));
    files.add(bytes.toString('base64'));
    return {ok:true,arrayBuffer:async()=>url};
  };
  Object.assign(env.window.AudioContext.prototype,{
    decodeAudioData:async url=>url,
    createBufferSource:()=>({connect:g=>g,start(){played.push(this.buffer)},stop(){stops++}})
  });
  app.unlock();
  for(const key of Object.keys(app.tones)){
    await app.play(key,true);
    assert.equal(played.at(-1),'/assets/sounds/'+key+'.mp3');
  }
  assert.equal(files.size,Object.keys(app.tones).length);
  assert.equal(stops,played.length-1);
  await Promise.all([app.play('sent',true),app.play('message',true)]);
  assert.equal(played.length,files.size+1);
  assert.equal(calls,files.size);
  const loading=app.play('login',true);
  app.reset(true);
  await loading;
  assert.equal(played.length,files.size+1);
  const offline=fixture();
  offline.env.window.fetch=async()=>({ok:false});
  Object.assign(offline.env.window.AudioContext.prototype,{decodeAudioData(){},createBufferSource(){}});
  offline.app.unlock();
  await offline.app.play('message');
  assert.deepEqual(offline.notes,[590,830]);
  assert.deepEqual(notes,[]);
});
