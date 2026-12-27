const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const el=id=>document.getElementById(id);
let admin=false,orders,clock,receipts;
function reset(){
  clock=Date.now();receipts=new Set();
  orders=['review','funded','unfunded','revision','clearing','disputed','available','requested','failed','paid'].map((state,i)=>{
    const gross=[10000,4500,2200,1800,2000,2600,3000,1600,4000,5000][i];
    return {task_id:'DEMO-'+(101+i),subject:['Research proposal','Journal editing','Literature review','Field notes','Market survey','Report editing','Policy brief','Case study','Data analysis','Copyediting'][i],
      gross,net:gross*.95,state,review_until:clock+168*3600000,clear_at:clock+48*3600000,
      destination:['requested','failed'].includes(state)?'2547•••••123':null,partner:'Sample partner',prior:'review'};
  });
  el('order').innerHTML=orders.map((r,i)=>'<option value="'+i+'">'+r.task_id+' · '+r.subject+'</option>').join('');
  show('Choose a sample order to test the 168-hour review and 48-hour hold.');
}
const current=()=>orders[el('order').value];
function change(r,state){
  r.state=state;
  if(state==='review')r.review_until=clock+168*3600000;
  if(state==='clearing')r.clear_at=clock+48*3600000;
}
function show(note){
  if(note)el('log').textContent=note;
  el('writer').setAttribute('aria-pressed',!admin);el('admin').setAttribute('aria-pressed',admin);
  const s=current().state;
  el('step').textContent=({unfunded:'Confirm funding',funded:'Submit work',revision:'Resubmit',review:'Approve work'})[s]||jwFunds.labels[s];
  el('step').disabled=!['unfunded','funded','revision','review'].includes(s);
  el('rev').disabled=s!=='review';
  el('hold').textContent=s==='disputed'?'Admin: resolve':'Dispute';
  el('hold').disabled=['paid','processing','unfunded'].includes(s)||(s==='disputed'&&!admin);
  orders.forEach(r=>r.offset=clock-Date.now());
  jwFunds.render(document.querySelector('main'),orders,admin,()=>show(),async(items,action,v)=>{
    if(action==='paid'){
      if(receipts.has(v.toUpperCase()))throw Error('Receipt already recorded.');
      receipts.add(v.toUpperCase());
    }
    const batch='DEMO-'+Date.now();
    for(const r of items){
      if(action==='request')r.destination=v;
      if(action==='reserve'){r.batch=batch;r.failure=null}
      if(action==='failed')r.failure=v;
      r.state=({request:'requested',reserve:'processing'})[action]||action;
    }
    el('log').textContent='Simulation · '+items.length+' order(s) · '+jwFunds.labels[items[0].state];
  });
}
function advance(h){
  clock+=h*3600000;
  for(const r of orders){
    if(r.state==='review'&&clock>=r.review_until){r.state='clearing';r.clear_at=r.review_until+48*3600000}
    if(r.state==='clearing'&&clock>=r.clear_at)r.state='available';
  }
  show('Advanced '+h+' hours. '+current().task_id+' · '+jwFunds.labels[current().state]);
}
el('writer').onclick=()=>{admin=false;show()};
el('admin').onclick=()=>{admin=true;show()};
el('reset').onclick=reset;
el('order').onchange=()=>show(jwFunds.labels[current().state]);
el('day').onclick=()=>advance(24);
el('week').onclick=()=>advance(168);
el('rev').onclick=()=>{change(current(),'revision');show('On hold until resubmission.')};
el('step').onclick=()=>{const r=current();change(r,({unfunded:'funded',funded:'review',revision:'review',review:'clearing'})[r.state]);show(jwFunds.labels[r.state])};
el('hold').onclick=()=>{
  const r=current();
  if(r.state==='disputed')change(r,['requested','failed','available'].includes(r.prior)?'clearing':r.prior);
  else{r.prior=r.state;change(r,'disputed')}
  show(r.state==='disputed'?'Frozen. Switch to Admin centre to resolve.':jwFunds.labels[r.state]);
};
reset();
