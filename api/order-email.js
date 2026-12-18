import {rest,eq,json} from '../lib/payments.js';

export function notice(event,t){
  const assigned=event.kind==='assigned';
  const clean=value=>String(value||'—').replace(/[\r\n]+/g,' ').slice(0,180);
  return {
    from:'Janelle Writes <orders@mail.janellewrites.it.com>',
    to:[event.recipient],
    subject:(assigned?'Order assigned: ':'Work submitted: ')+clean(t.id),
    text:[
      assigned?'You have been assigned a new order.':'Your writer has submitted work for review.',
      '', 'Order: '+clean(t.id),'Subject: '+clean(t.subject),'Pages: '+clean(t.pages),
      'Deadline: '+clean(t.deadline),'Event time: '+event.created_at,'',
      assigned?'Open your tasks to check instructions and files before starting.':'Open your order to check the submitted files, request changes or approve the work.',
      'https://www.janellewrites.it.com/#'+(assigned?'writer-tasks':'emp-tasks'),
      '', 'Keep files, messages and payments inside Janelle Writes.'
    ].join('\n')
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
    if(!process.env.RESEND_API_KEY) return json(503,{});
    const [t]=await rest('jw_tasks?select=id,subject,pages,deadline,status,posted_by,taken_by,duplicate_of&id='+eq(event.task_id));
    const [u]=await rest('jw_users?select=role,email&auth_id=not.is.null&email='+eq(event.recipient));
    const assigned=event.kind==='assigned';
    if(!u||!t||t.duplicate_of||['completed','cancelled'].includes(t.status)||
      !(assigned?u.role==='writer':['employer','student'].includes(u.role)&&t.status==='submitted')||
      (assigned?t.taken_by:t.posted_by)?.toLowerCase()!==event.recipient) return json(409,{});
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
