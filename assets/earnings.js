// Protected earnings are a separate ledger, never a top-up or transferable balance.
const jwFunds=(()=>{
  const labels={unfunded:'Awaiting funding',funded:'Funded',review:'Awaiting approval',revision:'Revision hold',
    disputed:'Dispute hold',blocked:'Needs review',clearing:'Pending clearance',available:'Available',
    requested:'Ready for M-Pesa',processing:'Processing',failed:'Transfer failed',paid:'Paid',
    credited:'Wallet credit',history:'Verify history',legacyDue:'Due · manual payout',held:'On hold',qa:'QA only · No payout'};
  const time=r=>r.state==='review'?r.review_until:r.state==='clearing'?r.clear_at:null;
  const money=n=>opsMoney(n);
  function remaining(end,offset){
    const left=Math.max(0,end-(Date.now()+offset));
    const minutes=Math.ceil(left/60000);
    const stamp=new Date(end).toLocaleString('en-GB',{timeZone:'Africa/Nairobi',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    return stamp+' EAT · '+(minutes?Math.floor(minutes/60)+'h '+minutes%60+'m left':'Refresh status');
  }
  function clock(r){
    if(!time(r))return '';
    const end=new Date(time(r)).valueOf(),offset=Number(r.offset)||0;
    if(!Number.isFinite(end))return '';
    return '<small class="fund-clock" data-end="'+end+'" data-offset="'+offset+'">'+remaining(end,offset)+'</small>';
  }
  if(typeof document!=='undefined')setInterval(()=>{
    document.querySelectorAll('.fund-clock[data-end]').forEach(node=>{
      node.textContent=remaining(Number(node.dataset.end),Number(node.dataset.offset));
    });
  },30000);
  function tag(r){
    return '<span class="fund-pill f-'+esc(r.state)+'">'+esc(labels[r.state]||'Check status')+'</span>'+clock(r);
  }
  async function rows(){
    try{
      const data=await opsAll(()=>_sb.rpc('jw_release_rows').order('task_id'));
      return new Map(data.map(r=>[r.task_id,{...r,offset:Date.parse(r.server_now)-Date.now()}]));
    }catch(e){
      if(e.code==='PGRST202'||e.code==='42883')return null;
      throw e;
    }
  }
  async function act(items,action,value=''){
    const {error}=await _sb.rpc('jw_release_action',{p_tasks:items.map(r=>r.task_id),p_action:action,
      p_value:value,p_batch:items.length===1?items[0].batch:null});
    if(error)throw Error(error.code==='23505'?'This receipt has already been recorded.':'Not saved. Refresh and check the transfer status and details.');
  }
  function render(root,list,admin,refresh,save=act){
    const sum=keys=>list.reduce((n,r)=>n+(keys.includes(r.state)?Math.round(r.net*100):0),0)/100;
    const tiles=admin?[
      ['Review',['review']],['On hold',['blocked','revision','disputed']],['Clearing',['clearing']],['Ready for M-Pesa',['requested']]
    ]:[['Pending approval',['review']],['Pending clearance',['clearing']],['Available to withdraw',['available']],['Paid out',['paid']]];
    root.className='funds';
    root.innerHTML=`<header><div><small>${admin?'ADMINISTRATION':'WRITER WALLET'} / KES</small>
      <h2>${admin?'Payment centre':'Order earnings'}</h2>
      <p>${admin?'Reserve up to 50 requests. Send money separately via M-Pesa, then verify each receipt.':'Funding is not a payout. The client has 168 hours to review funded work. Approval starts 48 hours of clearance.'}</p></div>
      <button data-reload>↻ Refresh</button></header>
      <div class="fund-stats">${tiles.map(([label,keys])=>`<button data-filter="${keys}"><small>${label} · ${list.filter(r=>keys.includes(r.state)).length}</small><strong>${money(sum(keys))}</strong></button>`).join('')}</div>
      <div class="fund-tools"><input type="search" placeholder="Search orders or names" aria-label="Search earnings">
      <select aria-label="Payment queue"><option value="">All stages (${list.length})</option>${Object.entries(labels).map(([k,v])=>`<option value="${k}">${v} (${list.filter(r=>r.state===k).length})</option>`).join('')}<option value="blocked,revision,disputed">All holds</option></select>
      ${admin?'<button data-reserve disabled>Reserve batch</button>':''}</div>
      <div data-lines></div><footer></footer><p role="status"></p>`;
    const find=s=>root.querySelector(s),input=find('input'),filter=find('select'),selected=new Set();
    let page=0;
    const batch=()=>{if(admin){find('[data-reserve]').disabled=!selected.size;find('[data-reserve]').textContent='Reserve batch ('+selected.size+')'}};
    function draw(){
      const matches=list.filter(r=>(!filter.value||filter.value.split(',').includes(r.state))&&
        [r.task_id,r.subject,r.partner,r.batch].join(' ').toLowerCase().includes(input.value.toLowerCase().trim()));
      const slice=matches.slice(page*10,page*10+10);
      find('[data-lines]').innerHTML=slice.map((r,i)=>{
        const ready=admin&&['requested','failed'].includes(r.state);
        const action=!admin&&r.state==='available'?'<button data-act="request">Withdraw</button>':
          admin&&r.state==='processing'?'<button data-act="paid">Verify receipt</button><button data-act="failed">Failed</button>':'';
        return `<article data-row="${i}"><div><b>${esc(r.subject)}</b><small>${esc(r.task_id)} · ${esc(r.partner)}</small>
        ${admin&&r.destination?'<small>M-Pesa · '+esc(r.destination)+'</small>':''}
        ${admin&&r.batch?'<small>Batch '+esc(r.batch)+'</small>':''}
        ${admin&&r.failure?'<small>'+esc(r.failure)+'</small>':''}</div>
        <div><b>${money(r.net)}</b><small>Gross ${money(r.gross)} · Fee ${money(r.gross-r.net)}</small></div>
        <div>${tag(r)}${r.method?'<small>'+esc(r.method)+'</small>':''}</div>
        <div>${ready?'<label><input type="checkbox" '+(selected.has(r)?'checked':'')+'> Select</label>':action}</div></article>`;
      }).join('')||'<p>No orders in this queue.</p>';
      find('footer').innerHTML=`<button data-prev ${page?'':'disabled'}>Previous</button> Page ${page+1} of ${Math.max(1,Math.ceil(matches.length/10))} <button data-next ${(page+1)*10>=matches.length?'disabled':''}>Next</button>`;
      find('[data-prev]').onclick=()=>{page--;draw()};
      find('[data-next]').onclick=()=>{page++;draw()};
      root.querySelectorAll('article').forEach(el=>{
        const row=slice[el.dataset.row],box=el.querySelector('input');
        if(box)box.onchange=()=>{
          if(box.checked&&selected.size>=50){box.checked=false;return}
          box.checked?selected.add(row):selected.delete(row);batch();
        };
        el.querySelectorAll('button').forEach(b=>b.onclick=()=>promptAction(row,b.dataset.act));
      });
      batch();
    }
    function promptAction(row,key){
      const settings={
        request:['Request withdrawal','Your M-Pesa number (07… or 01…)','Request payout'],
        paid:['Confirm successful M-Pesa transfer','Verified 10-character M-Pesa receipt','Record as paid'],
        failed:['Record confirmed failure','Reason (do not retry an uncertain transfer)','Mark failed']
      }[key];
      opsDialog(settings[0],row.task_id+' · '+money(row.net)+' · '+(row.destination||'M-Pesa')+'. No money is sent from this screen.',settings[1],settings[2],async value=>{
        if(key==='request'){
          value=value.replace(/[\s+-]/g,'').replace(/^0/,'254');
          if(!/^254[17]\d{8}$/.test(value))throw Error('Enter a valid Kenyan mobile number.');
        }
        if(key==='paid'&&!/^[a-z0-9]{10}$/i.test(value))throw Error('Enter the verified M-Pesa receipt.');
        if(key==='failed'&&value.length<4)throw Error('Include the reason for failure.');
        await save([row],key,value);refresh();
      });
    }
    if(admin)find('[data-reserve]').onclick=async e=>{
      const items=[...selected];
      if(!items.length||!confirm('Reserve '+items.length+' payout(s) for '+money(items.reduce((n,r)=>n+r.net,0))+'? This does not send money.'))return;
      e.currentTarget.disabled=true;
      try{await save(items,'reserve');refresh()}catch(err){find('[role=status]').textContent=err.message;batch()}
    };
    const reset=()=>{page=0;selected.clear();draw()};
    input.oninput=filter.onchange=reset;
    root.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter.value=b.dataset.filter;reset()});
    find('[data-reload]').onclick=refresh;
    draw();
  }
  function combine(t,r,method,admin){
    const state=opsPayoutState(t,r,method);
    return {...(r||{task_id:t.id,state,method:state==='legacyDue'?'Handled by admin, not withdrawable':state==='paid'?method:null}),
      gross:Number(t.total),net:taskCommission(t).payout,subject:t.subject||t.id,
      partner:admin?t.taken_by_name||t.taken_by||'Unassigned':t.student_order?'Student':t.posted_by_name||'Employer'};
  }
  async function wallet(root){
    const user=currentUser;
    if(!root||user?.role!=='writer')return;
    const box=document.createElement('section');
    root.replaceChildren(box);
    box.textContent='Loading order earnings…';
    try{
      const [states,orders,credits]=await Promise.all([rows(),
        opsAll(()=>_sb.from('jw_tasks').select('id,subject,status,payment,created_at,disputes,total,writer_payout,commission_amount,commission_rate,student_order,posted_by_name')
          .eq('taken_by',user.email.toLowerCase()).is('duplicate_of',null).order('created_at',{ascending:false}).order('id')),
        opsAll(()=>_sb.rpc('jw_settlements').order('task_id'))]);
      if(!box.isConnected||currentUser!==user)return;
      const methods=new Map(credits.map(c=>[c.task_id,c.method]));
      render(box,orders.filter(t=>states?.has(t.id)||t.status==='completed'||methods.has(t.id))
        .map(t=>combine(t,states?.get(t.id),methods.get(t.id),false)),false,()=>wallet(root));
      if(!states)box.querySelector('[role=status]').textContent='Preview · Protected payouts are not enabled on this database.';
    }catch{box.textContent='Earnings unavailable. Refresh to retry.'}
  }
  async function detail(body,t){
    if(!body||!t||body.querySelector('[data-funds-detail]'))return;
    const box=document.createElement('div'),user=currentUser;
    box.dataset.fundsDetail=t.id;
    body.prepend(box);
    try{
      const result=await _sb.rpc('jw_release_rows').eq('task_id',t.id).maybeSingle();
      if(!box.isConnected||currentUser!==user||!result.data)return;
      const r=result.data;
      r.offset=Date.parse(r.server_now)-Date.now();
      const writer=user.role==='writer';
      if(!writer&&!['review','clearing','revision','disputed','funded','unfunded'].includes(r.state))return;
      box.className='funds fund-detail';
      box.innerHTML=tag(r)+'<p>'+(r.state==='review'?'Review lasts 168 hours. Approval starts 48 hours of clearance.':
        r.state==='clearing'?'Approved. A dispute pauses release.':r.state==='revision'?'Resubmitting starts a new review.':
        r.state==='disputed'?'Release paused until administrator resolution.':writer?'See Wallet for payout details.':'Funding does not pay the writer immediately.')+'</p>';
    }catch{/* Older databases have no protected earnings. */}
  }
  return {labels,tag,combine,rows,wallet,render,detail};
})();
