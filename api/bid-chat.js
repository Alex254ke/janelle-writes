import {account,eq,json,rest} from '../lib/payments.js';

const email=v=>String(v||'').trim().toLowerCase();
const contact=/\b(?:\+?254|0)(?:7|1)\d{8}\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:whats\s*app|telegram|call me|text me|sms me|m-?pesa me)\b/i;
const encoder=new TextEncoder();

// Notification recipients can edit their own inbox. Authenticate the message
// fields before showing a recipient-owned row to the other participant.
async function signer(){
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret) throw Error('Missing configuration');
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return async values=>{
    const bytes=await crypto.subtle.sign('HMAC',key,encoder.encode(JSON.stringify(['jw-bid-chat-v1',...values])));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  };
}

export default {async fetch(request){
  if(request.method!=='POST')return json(405,{});
  try{
    const actor=await account(request);
    if(!actor||!['employer','writer'].includes(actor.role))return json(403,{error:'Sign in as the employer or bidding writer.'});
    const input=await request.json().catch(()=>null);
    const id=input?.taskId;
    if(typeof id!=='string'||!id||id.length>150)return json(400,{error:'Invalid order.'});
    const [task]=await rest('jw_tasks?select=id,posted_by,posted_by_name,status,taken_by,duplicate_of,ratings&id='+eq(id));
    const owner=email(task?.posted_by), me=email(actor.email);
    const employer=actor.role==='employer',writer=employer?email(input.writer):me;
    const bids=task?.ratings?.__bids;
    const bid=Array.isArray(bids)&&bids.find(b=>email(b?.writer_email)===writer);
    if(!owner||!writer||owner===writer||task.duplicate_of||!bid||(employer&&owner!==me))
      return json(403,{error:'This bid conversation is not available.'});
    if(task.taken_by||task.status!=='pending'||(bid.status||'pending')!=='pending')
      return json(409,{error:'Bidding has closed. Use order messages for assigned work.'});
    const [peer]=await rest('jw_users?select=role,name&auth_id=not.is.null&email='+eq(employer?writer:owner));
    if(peer?.role!==(employer?'writer':'employer'))return json(403,{error:'This conversation is not available.'});
    const sign=await signer();
    const thread=await sign(['thread',id,owner,writer,bid.id||bid.at||'']);
    const signature=row=>sign(['message',thread,row.event_key,row.actor_email,row.user_email,Date.parse(row.created_at),row.metadata.text]);
    const query='jw_notifications?select=id,user_email,actor_email,metadata,event_key,created_at,read_at&type=eq.message&task_id='+eq(id)+'&metadata->>thread='+eq(thread)+'&order=created_at.desc,id.desc';
    const rows=await rest(query+'&limit=100');
    const messages=[];
    for(const row of rows){
      const fromOwner=row.actor_email===owner&&row.user_email===writer;
      if(!fromOwner&&!(row.actor_email===writer&&row.user_email===owner))continue;
      if(!row.metadata?.text||row.metadata.signature!==await signature(row))continue;
      messages.push({id:row.id,mine:row.actor_email===me,text:row.metadata.text,at:row.created_at,unread:!row.read_at&&row.user_email===me});
    }
    const canSend=employer||messages.length>0;
    if(input.text!==undefined){
      if(!canSend)return json(403,{error:'The employer starts this conversation.'});
      const text=typeof input.text==='string'?input.text.trim():'';
      if(!text||text.length>1500||contact.test(text))return json(400,{error:'Use 1–1,500 characters and keep contact details off chat.'});
      if(typeof input.clientId!=='string'||!/^[a-f0-9-]{36}$/i.test(input.clientId))return json(400,{error:'Invalid message ID.'});
      if(messages.filter(m=>m.mine&&Date.now()-Date.parse(m.at)<60000).length>=20)
        return json(429,{error:'Please wait a minute before sending another message.'});
      const row={task_id:id,type:'message',user_email:employer?writer:owner,actor_email:me,
        title:'New bid message',body:id+' · '+(actor.name||'Your contact')+' sent a message about the instructions.',
        event_key:'bid-chat:'+thread+':'+(employer?'owner':'writer')+':'+input.clientId,
        created_at:new Date().toISOString(),
        metadata:{bidChat:true,thread,writer,text}};
      row.metadata.signature=await signature(row);
      try{
        const [saved]=await rest('jw_notifications',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});
        messages.unshift({id:saved.id,mine:true,text,at:row.created_at});
      }catch(error){
        if(error.message!=='Database request failed: 409')throw error;
        const existing=rows.find(r=>r.event_key===row.event_key);
        if(!existing||existing.metadata.text!==text||!messages.some(m=>m.id===existing.id))throw error;
      }
    }
    return json(200,{name:peer.name||(employer?'Writer':'Employer'),canSend,messages});
  }catch{return json(503,{error:'Could not load the bid conversation. Please try again.'})}
}};
