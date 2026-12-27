import {rest,eq,json} from '../lib/payments.js';

const clean=value=>String(value??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g,' ').trim().slice(0,180)||'Not specified';
const escape=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function notice(event,t){
  const assigned=event.kind==='assigned';
  const id=clean(t.id);
  const url='https://www.janellewrites.it.com/#task='+encodeURIComponent(id);
  const title=assigned?'A new order is yours':'Your work is ready to review';
  const action=assigned?'View assignment':'Review submission';
  const intro=assigned?'You’ve been assigned this order. Check the instructions, files and deadline before you start.':'Your writer submitted work for this order. You can now review the submission, request changes or approve it.';
  const footer=assigned?'You received this update because you’re the assigned writer.':'You received this update because you placed this order.';
  // Never turn a customer-provided topic into a link in a transactional email.
  const topic=clean(t.subject).replace(/\S*(?:https?:|www\.|@|\.[a-z]{2,}\b)\S*/gi,'[see order]');
  const deadline = t.deadline_at
    ? new Date(Date.parse(t.deadline_at) + 3 * 3600000).toISOString().slice(0,16).replace('T',' ') + ' EAT'
    : clean(t.deadline).replace(/(\d)T(\d)/,'$1 $2') + (clean(t.deadline).length === 10 ? ' · Time not set' : '');
  const rows=[['Order',id],['Subject',topic],['Pages',clean(t.pages)],['Deadline',deadline]];
  // The database creates this event in the order transaction, before delivery retries.
  if (Number.isFinite(Date.parse(event.created_at))) {
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone:'Africa/Nairobi', day:'2-digit', month:'short', year:'numeric',
      hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
    }).format(new Date(event.created_at));
    rows.splice(1,0,[assigned?'Assigned at':'Submitted at',time+' EAT (UTC+3)']);
  }
  const summary=rows.map(([key,value])=>`<tr><td style="padding:8px 10px;color:#42616a;vertical-align:top;font-size:14px">${key}</td><td style="padding:8px 10px;font-weight:bold;overflow-wrap:anywhere;word-break:break-word;color:#16343e">${escape(value)}</td></tr>`).join('');
  return {
    from:'Janelle Writes <orders@mail.janellewrites.it.com>',
    to:[event.recipient],
    subject:(assigned?'Order assigned: ':'Work submitted: ')+id,
    text:['Janelle Writes',title,'',intro,'',...rows.map(r=>r.join(': ')),'',action+': '+url,'',footer].join('\n'),
    html:`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="margin:0;background:#edf6f4;color:#16343e;font:16px/1.55 Arial,sans-serif">
<div style="padding:26px 12px"><div style="max-width:550px;margin:auto;background:white;border:1px solid #c7dfdb;border-radius:18px;overflow:hidden">
<div style="background:#102c37;border-bottom:4px solid #269e90;padding:22px 26px;font:bold 27px Georgia,serif;color:white">Janelle <i style="color:#77dfce">Writes!</i></div>
<div style="padding:26px"><div style="font:bold 11px Arial;letter-spacing:1.6px;color:#106c60">${assigned?'NEW ASSIGNMENT':'SUBMISSION RECEIVED'}</div>
<h1 style="font:bold 28px/1.2 Georgia,serif;color:#102c37;margin:12px 0 16px">${title}</h1>
<p style="margin:0 0 20px">${intro}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eff8f6;border:1px solid #d5eae5;border-radius:12px;padding:7px;font:15px/1.4 Arial,sans-serif">${summary}</table>
<p style="margin:22px 0 0"><a href="${escape(url)}" style="display:inline-block;background:#106c60;color:white;font-weight:bold;text-decoration:none;padding:13px 21px;border-radius:10px">${action}</a></p></div>
<div style="padding:16px 26px;background:#f5faf9;border-top:1px solid #dbeae7;color:#42616a;font-size:13px">${footer} Keep files and messages in your Janelle Writes workspace.</div>
</div></div></body></html>`
  };
}
export default {async fetch(req){
  if(req.method!=='POST') return json(405,{});
  try {
    const {id}=await req.json();
    if(!/^[a-f0-9-]{36}$/i.test(id)) return json(400,{});
    const path='jw_mail_events?id='+eq(id);
    const [event]=await rest(path+'&sent_at=is.null&attempts=lt.5&next_attempt=lte.now()');
    if(!event || Date.now()-Date.parse(event.created_at)>23*3600000) return json(409,{});
    const [t]=await rest('jw_tasks?select=id,subject,pages,deadline,deadline_at,status,posted_by,taken_by,duplicate_of,assignment_stamp:ratings->>__assigned_from_bid_at&id='+eq(event.task_id));
    const [u]=await rest('jw_users?select=role,email&auth_id=not.is.null&email='+eq(event.recipient));
    const assigned=event.kind==='assigned';
    if(!u||!t||t.duplicate_of||['completed','cancelled'].includes(t.status)||
      !(assigned?u.role==='writer':['employer','student'].includes(u.role)&&t.status==='submitted')||
      (assigned?t.taken_by:t.posted_by)?.toLowerCase()!==event.recipient) return json(409,{});
    // Persist independently of email delivery and the employer's browser.
    // The recipient/event unique index also covers the authenticated client RPC.
    if (assigned) {
      try {
        await rest('jw_notifications',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({
          user_email:event.recipient,actor_email:t.posted_by.toLowerCase(),task_id:t.id,type:'assigned',
          title:'Task assigned to you',body:t.id+' — '+clean(t.subject)+'. Open My Tasks to review the instructions.',
          event_key:'writer-assigned:'+t.id+':'+event.recipient+':'+(t.assignment_stamp||'direct'),
          metadata:{audience:'writer'},created_at:event.created_at
        })});
      } catch (err) {
        if (err.message!=='Database request failed: 409') console.warn('Assignment inbox delivery failed:',err.message);
      }
    }
    if(!process.env.RESEND_API_KEY) return json(503,{});
    const claimed=await rest(path+'&attempts=eq.'+event.attempts+'&sent_at=is.null',{method:'PATCH',
      headers:{Prefer:'return=representation'},body:JSON.stringify({attempts:event.attempts+1,next_attempt:new Date(Date.now()+60000).toISOString()})});
    if(!claimed.length) return json(409,{});
    const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{
      Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':id
    },body:JSON.stringify(notice(event,t))});
    if(!res.ok) return json(502,{});
    const sent=await res.json();
    await rest(path,{method:'PATCH',body:JSON.stringify({provider_id:sent.id,sent_at:new Date().toISOString()})});
    return json(200,{ok:true});
  }catch{return json(503,{})}
}};
