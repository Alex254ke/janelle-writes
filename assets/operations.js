async function jwCheckoutRequest(body){
  const {data}=await _sb.auth.getSession();
  if(!data.session) throw Error('Please sign in again.');
  return jwPesapalFetchJson('/api/pesapal-stk',{method:'POST',headers:{
    'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token
  },body:JSON.stringify(body)});
}
const opsMoney=(n,currency='KES')=>n==null?'Check quote':currency+' '+Number(n).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
// Legacy zero-quote fixture verified in Student Orders. Never infer test
// status from a user-editable title, a missing price or a general QA prefix.
function opsTrainingOrder(t){
  return t?.id==='JW-QA-20261112-S01' && t.payment==='unpaid' &&
    (t.student_order || t.order_type==='international_student') &&
    t.subject==='QA TEST ONLY — student workflow review';
}
// This funded test has a real checkout: retain it in collections and invoices.
function opsTestPayout(t){
  return t?.id==='JW-D-UB8-0009';
}
function opsPayoutState(t,release,method){
  if(release)return release.state;
  if(method==='External transfer')return 'paid';
  if(method==='Wallet credit')return 'credited';
  if(opsTestPayout(t))return 'qa';
  if(t.status!=='completed'||t.payment!=='paid'||!(Number(t.writer_payout)>0)||hasOpenDispute(t))return 'held';
  return Date.parse(t.created_at)>=Date.parse('2026-12-18T13:36:00Z')?'legacyDue':'history';
}
function opsCharges(rows){
  const sums=new Map();
  let missing=0;
  for(const row of rows){
    if(row.charge==null){missing++;continue}
    sums.set(row.currency,(sums.get(row.currency)||0)+row.charge);
  }
  const parts=Array.from(sums,([code,value])=>opsMoney(value,code));
  if(missing)parts.push('Missing quotes: '+missing);
  return parts.join(' · ')||opsMoney(0);
}
function opsDialog(title,detail,label,button,save){
  const d=document.createElement('dialog');
  d.className='ops';
  d.innerHTML=`<form><h2>${esc(title)}</h2><p>${esc(detail)}</p><label>${esc(label)}<input required maxlength="64"></label>
    <p role="alert"></p><div class="ops-bar"><button type="button">Cancel</button><button class="on">${esc(button)}</button></div></form>`;
  document.body.append(d);
  d.onclose=()=>d.remove();
  d.querySelector('button').onclick=()=>d.close();
  d.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    const btn=d.querySelector('.on');
    btn.disabled=true;
    try{await save(d.querySelector('input').value.trim());d.close()}
    catch(err){d.querySelector('[role=alert]').textContent=err.message;btn.disabled=false}
  };
  d.showModal();
}
async function jwOrderCheckout(id,till=false){
  const t=getTaskById(id);
  if(!t||t.payment!=='unpaid')return notify('Refresh to check order status.');
  let amount=Number(t.total);
  if(currentUser.role==='student'||t.student_order||t.order_type==='international_student'){
    const {data}=await _sb.from('jw_student_assignment_financials').select('student_total,currency_code')
      .eq('task_id',id).eq('student_email',currentUser.email.toLowerCase()).maybeSingle();
    if(data?.currency_code!=='KES'||!(data.student_total>0))return notify('Contact support to verify your KES quote.');
    amount=Number(data.student_total);
  }
  opsDialog(till?'Till '+JW_TILL_NUMBER:'Pay with Pesapal',id+' · '+opsMoney(amount),
    till?'M-Pesa receipt code':'Phone number',till?'Submit for review':'Continue to checkout',async value=>{
      if(till){
        if(!/^[A-Z0-9]{6,24}$/i.test(value))throw Error('Enter a valid receipt.');
        const {error}=await _sb.from('jw_tasks').update({payment:'pending_review',mpesa_code:value.toUpperCase()})
          .eq('id',id).eq('payment','unpaid').select('id').single();
        if(error) throw Error('Receipt not saved. Check the code and refresh the order.');
        await refreshTasks();notify('Receipt awaiting manual verification.');
      }else{
        const data=await jwCheckoutRequest({taskId:id,phone:jwNormalizePhoneForPayment(value),amount,currency:'KES'});
        location.assign(data.redirect_url);
      }
    });
}
function jwTillReceipt(t){return jwOrderCheckout(t.id,true)}

async function opsAll(query){
  const rows=[];
  for(;;){
    const {data,error}=await query().range(rows.length,rows.length+199);
    if(error)throw error;
    rows.push(...data);
    if(data.length<200)return rows;
  }
}
async function jwOperations(page){
  const root=document.getElementById('page-'+page);
  const admin=isJwAdmin(), user=currentUser;
  root.replaceChildren();
  if(!admin && (page!=='invoices'||!['writer','employer'].includes(user?.role)))return;
  const directory=page==='admin-users',writer=user.role==='writer';
  const head=document.createElement('div');
  root.append(head);
  head.innerHTML=`<header><div><small>Janelle Writes / ${admin?'Administration':'Billing'}</small>
    <h1>${directory?'User directory':admin?'Payments & invoices':'Partner invoices'}</h1></div>
    <button>↻ Refresh</button></header><div class="ops-bar">
    <input type="search" aria-label="Search" placeholder="${directory?'Find by name or email':'Find order or partner'}">
    <select aria-label="Filter"></select></div><div class="ops-result" aria-live="polite">Loading…</div>`;
  head.querySelector('button').onclick=()=>jwOperations(page);
  const search=head.querySelector('input'), filter=head.querySelector('select'), out=head.querySelector('.ops-result');
  let offset=0;
  function list(items,render){
    if(offset>=items.length)offset=0;
    out.insertAdjacentHTML('beforeend',`<div class="ops-list">${items.slice(offset,offset+10).map(render).join('')||'<p>No matching records.</p>'}</div>
      <div class="ops-bar"><small>${items.length?offset+1:0}–${Math.min(offset+10,items.length)} of ${items.length} · Page ${1+offset/10}</small>
      <button data-prev ${offset?'':'disabled'}>Previous</button><button data-next ${offset+10>=items.length?'disabled':''}>Next</button></div>`);
    out.querySelector('[data-prev]').onclick=()=>{offset-=10;draw()};
    out.querySelector('[data-next]').onclick=()=>{offset+=10;draw()};
  }
  let draw;
  const match=s=>s.toLowerCase().includes(search.value.trim().toLowerCase());
  try{
    if(directory){
      filter.innerHTML=['All roles','writer','employer','student','admin'].map(x=>'<option>'+x+'</option>').join('');
      let version=0;
      draw=async()=>{
        const request=++version;
        let q=_sb.from('jw_users').select('name,email,role,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('email');
        if(filter.selectedIndex)q=q.eq('role',filter.value);
        const term=search.value.replace(/[^\p{L}\p{N}@. +_-]/gu,'').trim();
        if(term)q=q.or('name.ilike.*'+term+'*,email.ilike.*'+term+'*');
        const {data,error,count}=await q.range(offset,offset+9);
        if(request!==version||user!==currentUser)return;
        if(error){out.textContent='Could not load accounts. Refresh to retry.';return}
        out.innerHTML=`<div class="ops-bar"><strong>${count} accounts</strong><small>Page ${1+offset/10}</small>
          <button ${offset?'':'disabled'}>Previous</button><button ${offset+10>=count?'disabled':''}>Next</button></div>
          <div class="ops-list">${data.map(u=>`<article><div><b>${esc(u.name||'Member')}</b><small>${esc(u.email)}</small></div>
          <span class="ops-tag">${esc(u.role)}</span><small>Joined ${esc(String(u.created_at||'').slice(0,10))}</small></article>`).join('')||'<p>No matching accounts.</p>'}</div>`;
        const [prev,next]=out.querySelectorAll('button');
        prev.onclick=()=>{offset-=10;draw()};next.onclick=()=>{offset+=10;draw()};
      };
    }else{
      const [orders,credits,quotes,checks,mail,receipts,states]=await Promise.all([
        opsAll(()=>{
          const q=_sb.from('jw_tasks').select('id,subject,total,created_at,status,payment,posted_by,posted_by_name,taken_by,taken_by_name,writer_payout,commission_amount,commission_rate,student_order,order_type,mpesa_code,disputes')
            .is('duplicate_of',null).neq('status','cancelled').order('created_at',{ascending:false}).order('id');
          return admin?q:q.eq(writer?'taken_by':'posted_by',user.email.toLowerCase()).not('taken_by','is',null);
        }),
        admin||writer?opsAll(()=>_sb.rpc('jw_settlements').order('task_id')):[],
        admin?opsAll(()=>_sb.from('jw_student_assignment_financials').select('task_id,student_total,currency_code').order('task_id')):[],
        admin?opsAll(()=>_sb.from('jw_checkouts').select('task_id,reference,state,amount').neq('state','pending').order('reference')):[],
        admin?opsAll(()=>_sb.from('jw_mail_events').select('id,task_id,kind,attempts,created_at').is('sent_at',null).order('id')):[],
        admin?opsAll(()=>_sb.from('jw_payout_receipts').select('task_id,reference').order('task_id')):[],
        admin||writer?jwFunds.rows():null
      ]);
      if(user!==currentUser||!head.isConnected)return;
      const paid=new Map(credits.map(c=>[c.task_id,c]));
      const prices=new Map(quotes.filter(x=>['KES','USD'].includes(x.currency_code)&&x.student_total>0).map(x=>[x.task_id,x]));
      const refs=new Map(receipts.map(x=>[x.task_id,x.reference]));
      const reviews=checks.filter(c=>c.state!=='completed');
      const hold=new Set(reviews.map(c=>c.task_id));
      const online=new Set(checks.filter(c=>c.state==='completed').map(c=>c.task_id));
      const pairs=new Map();
      orders.forEach((t,i)=>{
        t.i=i;
        t.training=opsTrainingOrder(t)&&!prices.has(t.id)&&!paid.has(t.id)&&!online.has(t.id);
        if(t.training)return;
        const student=t.student_order||t.order_type==='international_student';
        const quote=student&&admin?prices.get(t.id):null;
        t.currency=quote?.currency_code||'KES';
        t.charge=student&&admin?(quote?Number(quote.student_total):null):Number(t.total);
        t.net=taskCommission(t).payout;
        const credit=paid.get(t.id);
        t.settled=credit?.writer===t.taken_by?.toLowerCase()?credit?.method:null;
        t.release=states?.get(t.id);
        t.funding=writer&&t.payment==='paid'?'Funded':t.payment;
        const state=opsPayoutState(t,t.release,t.settled);
        t.eligible=!!states&&!t.release&&!credit&&!!t.taken_by&&!hold.has(t.id)&&['legacyDue','history'].includes(state);
        t.legacy=t.eligible&&state==='history';
        t.due=t.release?['requested','available','processing','failed'].includes(state):t.eligible&&state==='legacyDue';
        t.payoutLabel=jwFunds.labels[!t.release&&hold.has(t.id)&&!opsTestPayout(t)&&!credit?'held':state];
        t.label=(student?'Student':t.posted_by_name||'Employer')+' → '+(t.taken_by_name||'Unassigned');
        if(t.taken_by){
          const key=JSON.stringify([t.posted_by,t.taken_by]).toLowerCase();
          if(!pairs.has(key))pairs.set(key,{label:t.label,id:t.id,rows:[]});
          t.pair=pairs.get(key);t.pair.rows.push(t);t.pair.id=t.id;
        }
      });
      const modes={'All orders':()=>true,'Unpaid':t=>t.payment==='unpaid','Till review':t=>t.payment==='pending_review',
        'Paid orders':t=>t.payment==='paid','Writer due':t=>t.due,'Check historical payouts':t=>t.legacy,'Writer settled':t=>t.settled,'Partner invoices':()=>true};
      if(admin){
        const centre=document.createElement('section');
        head.prepend(centre);
        jwFunds.render(centre,orders.filter(t=>t.release&&!t.training).map(t=>jwFunds.combine(t,t.release,t.settled,true)),true,()=>jwOperations(page));
        if(!states)centre.querySelector('[role=status]').textContent='Preview only · Payment actions are unavailable until the database upgrade.';
        modes['Completed · unpaid and unassigned']=needsOrderRecordReview;
        modes['QA records (non-billable)']=t=>t.training||opsTestPayout(t);
      }
      if(!admin)filter.hidden=true;
      filter.innerHTML=Object.keys(modes).map(k=>'<option>'+k+'</option>').join('');
      if(!admin)filter.value='Partner invoices';
      const total=(rows,key)=>rows.reduce((a,t)=>a+Number(t[key]||0),0);
      function invoice(p){
        const d=document.createElement('dialog');
        d.className='ops invoice';
        const due=p.rows.filter(t=>t.payment!=='paid');
        d.innerHTML=`<small>Janelle Writes / Account invoice · INV-${esc(p.id)}</small>
          <h2>${esc(p.label)}</h2><p>Statement as of ${new Date().toLocaleDateString('en-GB')} · ${p.rows.length} orders</p>
          ${p.rows.map(t=>`<article><div><b>${esc(t.id)}</b><small>${esc(t.created_at.slice(0,10))} · ${esc(t.subject)}</small></div>
            <div>${opsMoney(t.charge,t.currency)}<small>${esc(t.funding)}</small></div>
            ${writer||admin?`<div>Net ${opsMoney(t.net)}<small>Fee ${opsMoney(Number(t.total)-t.net)} · ${esc(t.payoutLabel)}</small></div>`:''}</article>`).join('')}
          <p>Order total: ${opsCharges(p.rows)} · Unconfirmed: ${opsCharges(due)}</p>
          ${writer||admin?'<b>Writer payout due: '+opsMoney(total(p.rows.filter(t=>t.due),'net'))+'</b>':''}
          <div class="ops-bar"><button>Close</button><button class="on">Print / PDF</button></div>`;
        document.body.append(d);d.onclose=()=>d.remove();
        d.querySelector('button').onclick=()=>d.close();
        d.querySelector('.on').onclick=()=>jwPrintStatement({
          reference:'INV-'+p.id, party:p.label,
          columns:writer||admin?['Order / Subject','Charge / Payment','Net / Fee / Payout']:['Order / Subject','Charge / Payment'],
          rows:p.rows.map(t=>[
            [t.id,t.created_at.slice(0,10)+' · '+t.subject],
            [opsMoney(t.charge,t.currency),t.funding],
            ...(writer||admin?[[opsMoney(t.net),'Fee '+opsMoney(Number(t.total)-t.net)+' · '+t.payoutLabel]]:[])
          ]),
          totals:[['Order total',opsCharges(p.rows)],['Unconfirmed',opsCharges(due)],
            ...(writer||admin?[['Writer payout due',opsMoney(total(p.rows.filter(t=>t.due),'net'))]]:[])]
        });
        d.showModal();
      }
      draw=()=>{
        const training=admin&&filter.value==='QA records (non-billable)';
        const rows=orders.filter(t=>!t.training&&match([t.id,t.label,t.subject,admin?t.posted_by+' '+t.taken_by:''].join(' ')));
        out.innerHTML=admin?`<div class="ops-grid">${['Unpaid','Till review','Paid orders','Writer due'].map(k=>{
          const group=rows.filter(modes[k]);
          return `<button data-mode="${k}" class="${filter.value===k?'on':''}">${k} · ${group.length}<strong>${k==='Writer due'?opsMoney(total(group,'net')):opsCharges(group)}</strong></button>`
        }).join('')}</div>`:'';
        const grouped=filter.value==='Partner invoices';
        const items=training?orders.filter(t=>modes[filter.value](t)&&match(t.id+' '+t.subject)):grouped?[...new Set(rows.map(t=>t.pair).filter(Boolean))]:rows.filter(modes[filter.value]);
        list(items,t=>grouped?`<article><div><b>${esc(t.label)}</b><small>INV-${esc(t.id)} · ${t.rows.length} orders</small></div>
          <button data-invoice="${t.rows[0].i}">View invoice</button></article>`:
          training?`<article><div><b>${esc(t.id)}</b><small>${esc(t.subject)} · QA only · Not billable</small></div></article>`:
          `<article><div><b>${esc(t.id)}</b><small>${esc(t.label)} · ${esc(t.status)}</small>
          ${admin&&needsOrderRecordReview(t)?'<small class="record-check">Check assignment and payment history</small>':''}</div>
          <div>${opsMoney(t.charge,t.currency)}<small>${esc(t.payment)} · ${online.has(t.id)?'Pesapal':esc(t.mpesa_code||'')}</small></div>
          <div>Net ${opsMoney(t.net)}<small>${esc(t.payoutLabel)} ${esc(refs.get(t.id)||'')}</small></div>
          <div>${t.pair?'<button data-invoice="'+t.i+'">Invoice</button>':''}
          ${t.eligible?'<button class="on" data-pay="'+t.i+'">Record payout</button>':''}
          ${t.payment==='pending_review'&&t.mpesa_code&&t.currency==='KES'&&t.charge>0?'<button data-review="'+t.i+'">Verify till</button>':''}</div></article>`);
        out.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{filter.value=b.dataset.mode;offset=0;draw()});
        out.querySelectorAll('[data-invoice]').forEach(b=>b.onclick=()=>invoice(orders[b.dataset.invoice].pair));
        out.querySelectorAll('[data-review]').forEach(b=>b.onclick=async()=>{
          const t=orders[b.dataset.review];
          await jwEnsureFullTaskLoaded(t.id);
          adminOverrideTask(t.id,'payment','paid');
        });
        out.querySelectorAll('[data-pay]').forEach(b=>b.onclick=()=>{
          const t=orders[b.dataset.pay];
          opsDialog('Record completed transfer',t.id+' · '+t.taken_by+' · '+opsMoney(t.net)+'. Verify your transfer first. This records a receipt only; it does not send money.',
            'Unique transfer reference','Record payout',async ref=>{
              const {error}=await _sb.rpc('jw_record_payout',{p_task:t.id,p_writer:t.taken_by,p_amount:t.net,p_reference:ref});
              if(error)throw Error('Not saved. Check the reference, order status and existing payments.');
              jwOperations(page);
            });
        });
        if(reviews.length)out.insertAdjacentHTML('beforeend','<h2>Pesapal review</h2>'+reviews.map(c=>'<p>'+esc([c.task_id||'Wallet',c.state,opsMoney(c.amount),c.reference].join(' · '))+'</p>').join(''));
        if(mail.length){
          out.insertAdjacentHTML('beforeend','<h2>Unsent notifications</h2>'+mail.map((m,i)=>'<p>'+esc(m.task_id+' · '+m.kind+' · '+m.attempts+' attempts')+' <button data-mail="'+i+'">Retry</button></p>').join(''));
          out.querySelectorAll('[data-mail]').forEach(b=>b.onclick=async()=>{
            b.disabled=true;
            const res=await fetch('/api/order-email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:mail[b.dataset.mail].id})});
            if(res.ok)jwOperations(page);
            else {b.disabled=false;notify('Not sent. Check event status, age and delivery configuration.')}
          });
        }
      };
    }
    let timer;
    search.oninput=()=>{clearTimeout(timer);offset=0;timer=setTimeout(draw,220)};
    filter.onchange=()=>{offset=0;draw()};
    await draw();
  }catch(error){
    out.textContent='Unable to load records. Refresh to retry.';
    console.warn('Operations query failed',error.code);
  }
}
