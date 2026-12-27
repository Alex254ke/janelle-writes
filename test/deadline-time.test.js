import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {notice} from '../api/order-email.js';

const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
const functions = ['deadlineInstant','fmtDeadline','taskDeadlineOpenForBids','parseTaskDeadline'].map(name=>{
  const start = html.indexOf('function '+name+'(');
  return html.slice(start,html.indexOf('\n}',start)+2);
});
const ctx = {};
runInNewContext(functions.join('\n'),ctx);
const order = {id:'JW-123',deadline:'2035-02-01',deadline_at:'2035-01-31T21:10:00Z'};

test('Nairobi wall time survives UTC rollover on the writer page and in mail',()=>{
  assert.equal(ctx.deadlineInstant('2035-02-01T00:10'),'2035-01-31T21:10:00.000Z');
  assert.equal(ctx.fmtDeadline(order),'01 Feb 2035 · 00:10 EAT');
  const mail = notice({kind:'assigned',recipient:'test@example.org'},order);
  for (const part of [mail.text,mail.html]) assert.match(part,/2035-02-01 00:10 EAT/);
});

test('bidding and late checks use the precise deadline',()=>{
  const due = Date.parse(order.deadline_at);
  assert.equal(ctx.parseTaskDeadline(order).getTime(),due);
  assert.equal(ctx.taskDeadlineOpenForBids(order,due-1),true);
  assert.equal(ctx.taskDeadlineOpenForBids(order,due+1),false);
});

test('legacy orders do not display invented times',()=>{
  assert.equal(ctx.fmtDeadline({deadline:'2035-02-01',deadline_at:null}),'01 Feb 2035 · Time not set');
  assert.equal(ctx.fmtDeadline({}),'—');
});
