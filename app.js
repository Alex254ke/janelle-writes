import {sandbox,money,hour} from './engine.js'
let s=sandbox(),admin=false,scenario='success',filter=''
const el=id=>document.getElementById(id)
const stamp=t=>new Date(t).toLocaleString('en-GB',{timeZone:'Africa/Nairobi',dateStyle:'medium',timeStyle:'short'})+' EAT'
const note=m=>el('note').textContent=m
const btn=(act,label,id='',cls='')=>'<button class="'+cls+'" data-do="'+act+'" data-id="'+id+'">'+label+'</button>'
const badge=x=>'<b class="badge '+x+'">'+x+'</b>'
const metric=(label,val)=>'<div><small>'+label+'</small><strong>'+val+'</strong></div>'
const panel=(title,body)=>'<section><h2>'+title+'</h2>'+body+'</section>'
function order(o){
  const action=admin?({Dispute:btn('Clearing','Resolve & clear',o.id),Review:btn('Revision','Revision',o.id)+btn('Clearing','Approve',o.id)+btn('Dispute','Dispute',o.id),Clearing:btn('Dispute','Dispute',o.id),Available:btn('Dispute','Dispute',o.id)})[o.status]:
  o.status==='Available'?btn('withdraw','Withdraw',o.id,'primary'):o.status==='Revision'?btn('Review','Resubmit',o.id):''
  return '<article><div><b>'+o.title+'</b><small>#'+o.id+' · 5% fee '+money(o.gross-o.amount)+'</small></div><div>'+money(o.amount)+'<small>'+badge(o.status)+'</small></div><div>'+
  (['Review','Clearing'].includes(o.status)?'<small>'+Math.ceil((o.due-s.now())/hour)+' h left</small>':'')+(action||'')+'</div></article>'
}
function transaction(t){
  const actions=admin&&t.status==='Flagged'?btn('approve','Approve',t.id)+btn('reject','Decline',t.id):admin&&t.status==='Checking'?btn('check','Check status',t.id):''
  return '<article><div><b>'+t.id+' · #'+t.order.id+'</b><small>'+stamp(t.created)+' · '+t.phone+'</small></div><div>'+money(t.amount)+'<small>'+badge(t.status)+'</small></div><div>'+(t.receipt||actions||'')+'<small>'+(t.reason||'')+'</small></div></article>'
}
const fields={minimum:'Minimum withdrawal',daily:'Daily limit per writer',review:'Review from',low:'Low float alert'}
const options=(values,val)=>values.map(([v,l])=>'<option value="'+v+'" '+(v===val?'selected':'')+'>'+l+'</option>').join('')
function draw(){
  el('writer').setAttribute('aria-pressed',!admin);el('admin').setAttribute('aria-pressed',admin)
  el('clock').textContent=stamp(s.now())
  const queue=s.transfers.filter(t=>!filter||t.status===filter)
  const history=panel('Transfers', (admin?'<select id="filter" aria-label="Filter transfers">'+options([['','All statuses'],...['Sending','Checking','Flagged','Failed','Paid'].map(k=>[k,k])],filter)+'</select>':'')+
    queue.map(transaction).join('')+(queue.length?'':'<p>No matching transfers yet.</p>'))
  const controls=admin?panel('Withdrawal settings','<p>Limits in KES · day resets at midnight EAT</p>'+Object.entries(fields).map(([k,l])=>'<label>'+l+'<input type="number" min="1" id="'+k+'" value="'+s.settings[k]+'"></label>').join('')+btn('save','Save limits','','primary')+btn('topup','Add KES 10,000 float')):
  panel('Your M-Pesa number','<h3>'+s.phone+'</h3>'+(s.verified?badge('Verified'):btn('verify','Verify phone','','primary'))+'<p>Verify once, then confirm each withdrawal with a new code. Minimum '+money(s.settings.minimum*100)+' · daily limit '+money(s.settings.daily*100)+'.</p><label>Simulated provider response<select id="scenario">'+options([['success','Success'],['failure','Confirmed failure'],['timeout','Timeout → status check']],scenario)+'</select></label>')
  const entries=admin?s.events:s.alerts
  const feed=panel(admin?'Audit trail':'Inbox & email previews',entries.map(e=>'<p>'+e.message+'<small>'+stamp(e.time)+'</small></p>').join('')||'<p>Simulated notifications appear here.</p>')
  const orders=panel(admin?'Sample order controls':'Order earnings','<p>168 h review · 48 h clearance after approval · net amounts shown</p>'+s.orders.map(order).join(''))
  const draft=admin&&el('minimum')?Object.keys(fields).map(k=>el(k).value):null
  document.querySelector('main').innerHTML=(s.paused?'<p class="warn">New withdrawals paused. In-flight transfers still reconcile.</p>':'')+
  (admin&&s.balance<=s.settings.low*100?'<p class="warn">Low float. Add sample funds to cover upcoming transfers.</p>':'')+
  '<div class="hero"><div><small>'+ (admin?'PAYMENT CENTRE':'WRITER WALLET')+'</small><h1>'+(admin?'M-Pesa monitoring':'Your earnings')+'</h1></div>'+
  (admin?btn('pause',s.paused?'Resume payouts':'Pause payouts'):'')+'<div class="metrics">'+
  (admin?metric('Free float',money(s.balance))+metric('Flagged',money(s.total('Flagged')))+metric('In flight',money(s.total('Sending')+s.total('Checking'))):metric('Available',money(s.total('Available')))+metric('Clearing',money(s.total('Clearing')))+metric('Reserved',money(s.total('Sending')+s.total('Checking')+s.total('Flagged'))))+
  metric('Paid out',money(s.total('Paid')))+'</div></div><div class="grid"><div>'+(admin?history+orders:orders+history)+'</div><div>'+controls+feed+'</div></div>'
  if(draft)Object.keys(fields).forEach((k,i)=>el(k).value=draft[i])
}
function challenge(o){
  const code=s.issue(o,scenario)
  el('heading').textContent=o?'Confirm withdrawal':'Verify sample phone'
  el('summary').textContent=(o?'#'+o.id+' · '+money(o.amount)+' to ':'')+s.phone
  el('sample').textContent='Simulated SMS: '+code+' · valid for 5 minutes'
  el('code').value='';el('error').textContent=''
  document.querySelector('dialog').showModal();el('code').focus()
}
el('cancel').onclick=()=>document.querySelector('dialog').close()
el('confirm').onclick=()=>{
  try{s.confirm(el('code').value);document.querySelector('dialog').close();note(s.events[0].message);draw()}
  catch(e){el('error').textContent=e.message}
}
document.querySelector('main').onchange=e=>{
  if(e.target.id==='scenario')scenario=e.target.value
  if(e.target.id==='filter'){filter=e.target.value;draw()}
}
document.querySelector('main').onclick=e=>{
  const {do:a,id}=e.target.dataset
  if(!a)return
  const o=s.orders.find(x=>x.id===id),t=s.transfers.find(x=>x.id===id)
  try{
    if(a==='verify')return challenge()
    if(a==='withdraw')return challenge(o)
    if(a==='check')s.reconcile(t)
    else if(a==='pause')s.pause()
    else if(a==='topup')s.topup()
    else if(a==='save')s.configure(Object.fromEntries(Object.keys(fields).map(k=>[k,Number(el(k).value)])))
    else if(a==='approve'||a==='reject')s.review(t,a==='approve')
    else s.transition(o,a)
    note(s.events[0].message);draw()
  }catch(e){note(e.message)}
}
for(const [id,h] of Object.entries({day:24,clear:48,week:168}))el(id).onclick=()=>{s.advance(h);note('Advanced '+h+' hours.');draw()}
function view(isAdmin){admin=isAdmin;filter='';note('');draw()}
el('writer').onclick=()=>view(false)
el('admin').onclick=()=>view(true)
el('reset').onclick=()=>{s=sandbox();scenario='success';view(false)}
setInterval(()=>{const n=s.events.length;s.tick();if(n!==s.events.length){note(s.events[0].message);draw()}},400)
draw()
