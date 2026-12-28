import test from 'node:test'
import assert from 'node:assert/strict'
import {sandbox} from './engine.js'
function ready(){
 const s=sandbox()
 s.confirm(s.issue())
 return s
}
test('phone, OTP, lockout, expiry and replay',()=>{
 const s=sandbox()
 assert.throws(()=>s.issue(s.orders[0]),/Verify/)
 const c=s.issue()
 for(let i=0;i<3;i++)assert.throws(()=>s.confirm('bad'))
 assert.throws(()=>s.issue(),/15 minutes/)
 s.advance(1)
 const d=s.issue()
 s.advance(1)
 assert.throws(()=>s.confirm(d),/expired/)
 s.confirm(s.issue())
 assert.throws(()=>s.confirm(c))
})
test('review and clearance gates, revision and dispute',()=>{
 const s=ready(),o=s.orders[3]
 s.transition(o,'Revision');s.advance(168)
 assert.throws(()=>s.issue(o))
 s.transition(o,'Review');s.advance(168)
 assert.equal(o.status,'Clearing');s.advance(24)
 assert.throws(()=>s.issue(o))
 s.advance(24)
 const code=s.issue(o)
 s.transition(o,'Dispute')
 assert.throws(()=>s.confirm(code))
 s.transition(o,'Clearing');s.advance(48)
 assert.equal(o.status,'Available')
})
test('timeout reconciles once, pause prevents dispatch but not settlement',()=>{
 const s=ready(),o=s.orders[0]
 const c=s.issue(o,'timeout'),t=s.confirm(c)
 assert.throws(()=>s.confirm(c))
 assert.throws(()=>s.issue(o))
 s.pause();s.advance(1);s.reconcile(t)
 assert.equal(s.balance,915000)
 assert.equal(o.status,'Paid')
 assert.throws(()=>s.issue(s.orders[1]),/paused/)
})
test('failure returns funds exactly once and permits a fresh authorized retry',()=>{
 const s=ready(),o=s.orders[0]
 const t=s.confirm(s.issue(o,'failure'))
 s.advance(1);s.reconcile(t)
 assert.equal(s.balance,1200000)
 s.confirm(s.issue(o));s.advance(1)
 assert.equal(s.total('Paid'),285000)
})
test('manual review, daily limit, float, minimum and pause are enforced',()=>{
 const s=ready(),[a,b,c]=s.orders
 const t=s.confirm(s.issue(b))
 assert.equal(t.status,'Flagged')
 s.pause();assert.throws(()=>s.review(t,true))
 s.pause();s.review(t,true);assert.throws(()=>s.review(t,true))
 const set=patch=>s.configure({...s.settings,...patch})
 set({daily:9000});assert.throws(()=>s.issue(a),/limit/)
 s.advance(48);set({minimum:3000});assert.throws(()=>s.issue(a),/minimum/)
 set({minimum:100});s.confirm(s.issue(a));assert.throws(()=>s.issue(c),/float/)
 s.topup();s.confirm(s.issue(c))
 assert.throws(()=>set({daily:1}))
})

