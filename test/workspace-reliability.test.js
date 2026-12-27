import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const html = readFileSync('index.html','utf8');
function source(name) {
  const start = html.indexOf('function '+name+'(');
  assert.ok(start >= 0, name);
  return (html.slice(start-6,start)==='async ' ? 'async ' : '') +
    html.slice(start,html.indexOf('\n}',start)+2);
}
const noop = () => {};

test('admin login rejects a member before saving or launching their workspace',async()=>{
  const start=html.lastIndexOf('finishSecureAuthSession = async function',html.indexOf('{fresh:jwIsAdminPath()}'));
  const source=html.slice(start,html.indexOf('\n};',start)+3);
  let fresh=false;
  const ctx={authProfileFromSession:()=>({email:'member@example.org',provider:'google'}),
    document:{documentElement:{classList:{contains:()=>true}}},jwIsAdminPath:()=>true,
    dbGetUserByEmail:(_,opts)=>{fresh=opts.fresh;return {role:'employer',is_admin:false}},
    promiseWithTimeout:p=>p,jwIsMobileDeviceView:()=>false};
  vm.runInNewContext(source,ctx);
  assert.equal(await ctx.finishSecureAuthSession({},{intent:'login'}),false);
  assert.equal(fresh,true);
});

test('an unpaid and unassigned order cannot be completed through the admin dialog',()=>{
  const task=Object.freeze({status:'pending',payment:'unpaid',taken_by:null});
  const ctx={isJwAdmin:()=>true,getTaskById:()=>task,isCancelledTask:()=>false,opsTrainingOrder:()=>false,notify:s=>s};
  const start=html.lastIndexOf('adminOverrideTask = function(');
  vm.runInNewContext(source('jwIncompleteOrder')+html.slice(start,html.indexOf('\n};',start)+3),ctx);
  assert.match(ctx.adminOverrideTask('sample','status','completed'),/Cannot complete/);
});

test('page selection survives reload and is scoped to the user, role and list',()=>{
  const js=readFileSync('assets/record-pages.js','utf8');
  const store=new Map();
  const sessionStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  const load=owner=>vm.runInNewContext('(()=>{'+js.slice(js.indexOf('const pages ='),js.indexOf('function pageRecords'))+
    'owner=account;return {savePage,savedPage}})()',{sessionStorage,account:owner});
  load('a|writer').savePage('tasks',2);
  assert.equal(load('a|writer').savedPage('tasks'),2);
  assert.equal(load('a|writer').savedPage('messages'),1);
  assert.equal(load('a|employer').savedPage('tasks'),1);
  assert.equal(load('b|writer').savedPage('tasks'),1);
  load('a|writer').savePage('tasks',1);
  assert.equal(load('a|writer').savedPage('tasks'),1);
});

test('even an early-return sidebar renders five mobile controls for each role', () => {
  const nav = {};
  const ctx = {buildSidebar:noop,document:{getElementById:id=>id==='mobile-app-nav'?nav:null},
    setUnreadBadge:noop,totalUnreadMessages:()=>0,syncMobileTab:noop,_currentPage:''};
  vm.runInNewContext(source('renderMobileAppNav')+html.slice(html.indexOf('const _jwCoherentBuildSidebar'),html.indexOf('function openExternalOriginalityTool')),ctx);
  for (const role of ['writer','admin','employer','student']) {
    ctx.currentUser = {role};
    ctx.isJwAdmin = () => role==='admin';
    ctx.buildSidebar();
    assert.equal(nav.innerHTML.match(/<button/g).length,5);
    assert.ok(nav.innerHTML.includes(({admin:'admin-all-orders',employer:'emp-dashboard'})[role] || role+'-dashboard'));
  }
});

test('restore only mounts a matching session; admin requires current authorization', async () => {
  const saved = {email:'a@example.org',role:'employer',id:1};
  let session = {user:saved}, admin = false, authorized = false, result;
  const query = {select:()=>query,eq:()=>query,maybeSingle:()=>({data:{id:1,is_admin:authorized}})};
  const ctx = {jwIsAdminPath:()=>admin,jwSavedProfile:()=>saved,jwPromiseTimeout:p=>p,
    _sb:{auth:{getSession:()=>({data:{session}})},from:()=>query},
    document:{getElementById:()=>({style:{},querySelector:()=>({after:()=>result='retry'})}),createElement:()=>({})},
    clearTimeout:noop,window:{},currentUser:null,notify:noop,
    jwPrepareAdminLogin:()=>result='admin login',openAuthScreen:()=>result='login',
    launchApp:()=>result='app',jwRestoreAdminDestination:()=>result='admin'};
  vm.runInNewContext(['sameEmail','jwSessionMatches','jwRestoreCheckedSession'].map(source).join('\n'),ctx);
  async function expect(expected) {
    result = null;
    await ctx.jwRestoreCheckedSession(saved);
    assert.equal(result,expected);
  }
  await expect('app');
  session = null;
  await expect('login');
  session = {user:{email:'other@example.org'}};
  await expect('login');
  session = {user:saved};
  admin = true;
  await expect('admin login');
  Object.assign(saved,{role:'admin',is_admin:true});
  await expect('admin login');
  authorized = true;
  await expect('admin');
  ctx._sb.auth.getSession = () => ({error:Error('offline')});
  await expect('retry');
});

test('a background tab respects newer activity without disabling idle logout', () => {
  let result;
  const ctx = {jwLastActivity:1,jwActivityKey:'a',localStorage:{getItem:()=>99000},
    Date:{now:()=>100000},SESSION_IDLE_TIME_MS:5000,SESSION_WARNING_SECONDS:2,
    clearTimeout:noop,_sessionIdleTimer:null,isAppSessionActive:()=>true,isSessionModalOpen:()=>false,
    setTimeout:(_,delay)=>result=delay,handleSessionLogout:()=>result='logout',showSessionWarning:()=>result='warn'};
  vm.runInNewContext(source('jwSharedActivity')+source('jwScheduleIdleCheck'),ctx);
  ctx.jwScheduleIdleCheck();
  assert.equal(result,4000);
  ctx.Date.now=()=>105000;
  ctx.jwScheduleIdleCheck();
  assert.equal(result,'warn');
  ctx.Date.now=()=>106000;
  ctx.jwScheduleIdleCheck();
  assert.equal(result,'logout');
});

test('employer action expansion follows order id, not row position', () => {
  const tbody = {querySelectorAll:()=>[{closest:()=>({querySelector:()=>({textContent:'B'})})}]};
  const ctx = {document:{getElementById:()=>tbody},myTaskList:()=>[{id:'A'},{id:'B'}],
    _empTaskFilter:'all',esc:String,escJS:String,parseSubmittedFiles:()=>[],fmtDate:noop,fmtDeadline:noop,
    statusBadgeForTask:noop,payBadge:noop,taskVisibleAmountText:noop,hasOpenDispute:noop,
    canCancelTask:noop,updateBadges:noop};
  vm.runInNewContext(source('renderEmpTasks'),ctx);
  ctx.renderEmpTasks();
  assert.equal(tbody.innerHTML.match(/ open>/g).length,1);
  assert.match(tbody.innerHTML,/ open><summary aria-label="Actions for B"/);
});
