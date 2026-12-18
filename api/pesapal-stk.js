import {account,eq,json,rest,submitOrder} from '../lib/payments.js';

export default {
  async fetch(request) {
    if(request.method!=='POST') return json(405,{error:'POST required'});
    try {
      const profile=await account(request);
      if(!profile) return json(401,{error:'Sign in again to pay.'});
      const body=await request.json();
      const email=profile.email.toLowerCase();
      const phone=String(body.phone||'').trim();
      if(!/^\+?\d{10,15}$/.test(phone)) return json(400,{error:'Enter a valid phone number.'});
      const taskId=body.taskId || null;
      let amount=Number(body.amount);
      if(taskId) {
        const [task]=await rest('jw_tasks?select=id,posted_by,total,status,payment,student_order,order_type,duplicate_of&id='+eq(taskId));
        if(!task || task.posted_by.toLowerCase()!==email || task.duplicate_of || task.status==='cancelled' ||
           task.payment!=='unpaid' || !['student','employer'].includes(profile.role)) {
          return json(409,{error:'This order is not payable.'});
        }
        amount=Number(task.total);
        if(profile.role==='student'||task.student_order||task.order_type==='international_student'){
          const [finance]=await rest('jw_student_assignment_financials?select=student_total,currency_code&order=created_at.desc&limit=1&task_id='+eq(taskId)+'&student_email='+eq(email));
          if(finance?.currency_code!=='KES') return json(409,{error:'Ask admin to verify this student quote before paying.'});
          amount=Number(finance.student_total);
        }
        if(Number(body.amount)!==amount) return json(409,{error:'Price changed. Refresh the order before paying.'});
      }
      if(!Number.isFinite(amount)||amount<1||Number(amount.toFixed(2))!==amount||body.currency!=='KES') return json(400,{error:'Invalid KES amount.'});
      const ref=(taskId?'JW-ORD-':'JW-WAL-')+crypto.randomUUID();
      const data=await submitOrder(request,{email,name:profile.name,amount,currency:'KES',phone,
        merchantReference:ref,description:taskId?'Janelle Writes order '+taskId:'Janelle Writes wallet top-up'});
      if(!data.order_tracking_id || data.merchant_reference!==ref || !/^https:\/\/(?:[a-z0-9-]+\.)*pesapal\.com\//i.test(data.redirect_url)) throw Error('Invalid checkout');
      await rest('jw_checkouts',{method:'POST',body:JSON.stringify({reference:ref,tracking:data.order_tracking_id,
        task_id:taskId,owner_email:email,amount,currency:'KES'})});
      return json(200,data);
    } catch {
      return json(503,{error:'Checkout unavailable. No payment was requested. Please contact support.'});
    }
  }
};
