import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {studentRate} from '../api/student-rate.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const code = (start,end) => html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
function context() {
  const ctx = vm.createContext({
    currentUser:{role:'student',email:'student@example.test'},
    isJwAdmin:()=>false, _studentFinanceRows:[], JW_STANDARD_STUDENT_WRITER_RATE_KES:300,
    JW_KES:{code:'KES',symbol:'KES'}, studentQuote:{expires:Date.now()+60000,rate:130.23,usdPerPage:10},
  });
  vm.runInContext(code('function currencyAmount(', 'async function dbGetStudentAssignmentFinancials(')
    + code('function freshQuote(', 'async function requestStudentQuote('),ctx);
  return ctx;
}

test('KES task fallback never takes currency from profile or a writer payout for a new quote',()=>{
  const ctx = context();
  const order = {id:'a',pages:5,total:1500,student_order:true,student_currency_code:'USD'};
  assert.equal(ctx.studentTaskAmountText(order),'KES 1,500');
  order.student_currency_symbol='KSh';
  assert.match(ctx.studentTaskAmountText(order),/pending verification/);
  ctx._studentFinanceRows.push({task_id:'a',student_email:ctx.currentUser.email,student_total:6511.5,currency_code:'KES'});
  assert.equal(ctx.studentTaskAmountText(order),'KES 6,511.5');
  assert.equal(ctx.writerPayoutText(order),'KES 1,500');
  ctx.currentUser.email='other@example.test';
  assert.equal(ctx.studentFinanceForTask('a'),null);
});

test('new assignment uses fixed USD 10, independent of editable form data',async()=>{
  const ctx=context();
  const fields={'emp-subject':'Example','emp-pages':'5','emp-price':'300','emp-deadline':'2030-01-01','emp-desc':'','emp-requirements':''};
  let saved, finance;
  Object.assign(ctx,{
    document:{getElementById:id=>({value:fields[id]||''})},
    nextOrderNum:()=>'a', storedInstructionFiles:async()=>[], setLoading(){},empPostTask(){},
    dbInsertTaskSafe:async t=>(saved=t),upsertLocalTask(){},normalizeProfile:()=>({}),
    dbInsertStudentAssignmentFinancial:async f=>(finance=f),tasks:[],dedupeTasks:()=>[],
    empClearForm(){},updateBadges(){},notify(){},navigate(){},requestStudentQuote:async()=>{}
  });
  vm.runInContext(code('const _jwStudentOrigEmpPostTask =','renderWriterEarningsPage = function()'),ctx);
  await ctx.empPostTask();
  assert.equal(finance.student_total,6511.5);
  assert.equal(finance.currency_code,'KES');
  assert.equal(finance.student_price_per_page,1302.3);
  assert.equal(saved.total,1500);
  assert.equal(saved.student_total,undefined);
  saved=null;
  ctx.studentQuote.expires=0;
  await ctx.empPostTask();
  assert.equal(saved,null);
});

test('rate service rejects stale quotes, wrong pairs, invalid values and failed upstream responses',async()=>{
  const now=Date.parse('2026-12-18T09:00:00Z');
  const source = changes => async()=>Response.json({date:'2026-12-18',base:'USD',quote:'KES',rate:130.23,...changes});
  assert.equal((await studentRate(source({}),now)).usdPerPage,10);
  for(const changes of [{rate:0},{rate:null},{quote:'EUR'},{date:'2026-11-18'},{date:'2026-12-19'}]) {
    await assert.rejects(studentRate(source(changes),now));
  }
  await assert.rejects(studentRate(async()=>new Response(null,{status:503}),now));
});
