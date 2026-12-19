const jwBidChat = (()=>{
  let active;
  function button(id,writer,label){
    return `<button type="button" class="btn btn-outline btn-sm" data-bid-chat="${esc(id)}" data-bid-writer="${esc(writer)}"><i class="bi bi-chat-dots" aria-hidden="true"></i> ${esc(label)}</button>`;
  }
  function close(){
    if(!active)return;
    const prior=active;
    active=null;
    clearInterval(prior.timer);
    prior.dialog.close();
    prior.dialog.remove();
  }
  function open(taskId,writer){
    close();
    const dialog=document.createElement('dialog');
    dialog.className='jw-bid-chat';
    dialog.setAttribute('aria-labelledby','bid-chat-title');
    dialog.innerHTML=`<header><div><small>PRIVATE BID CHAT · ${esc(taskId)}</small><h2 id="bid-chat-title">Order instructions</h2></div>
      <button type="button" class="btn btn-outline btn-sm" aria-label="Close chat">Close</button></header>
      <div class="bid-chat-history" aria-label="Messages" role="log"></div>
      <form><p role="status">Loading conversation…</p>
      <textarea maxlength="1500" rows="3" required disabled aria-label="Message" placeholder="Ask about the instructions…"></textarea>
      <footer><small>Messaging does not assign the order.</small><button disabled class="btn btn-primary">Send</button></footer></form>`;
    const state=active={dialog,owner:jwUserKey(),taskId,writer};
    const input=dialog.querySelector('textarea'),status=dialog.querySelector('p'),send=dialog.querySelector('form button');
    const history=dialog.querySelector('.bid-chat-history');
    dialog.querySelector('header button').onclick=close;
    dialog.oncancel=e=>{e.preventDefault();close()};
    document.body.append(dialog);
    dialog.showModal();
    if(currentUser.role==='writer')input.placeholder='Reply to the employer…';
    let revision=0,last='',pending,canSend=false;
    const seen=new Set();
    async function sync(text){
      if(state!==active)return;
      if(state.owner!==jwUserKey())return close();
      if(!text && (state.busy||document.hidden))return;
      const version=++revision;
      state.busy=true;
      if(text){
        if(pending?.text!==text) pending={text,clientId:crypto.randomUUID()};
        send.disabled=input.disabled=true;
        status.textContent='Sending…';
      }
      try{
        const {data:{session}}=await _sb.auth.getSession();
        if(!session?.access_token||!sameEmail(session.user.email,state.owner))throw Error('Sign in to the correct account to message this bidder.');
        const res=await fetch('/api/bid-chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},
          body:JSON.stringify({taskId,writer,...(text?pending:{})}),signal:AbortSignal.timeout(15000)});
        const result=await res.json();
        if(state!==active||version!==revision||state.owner!==jwUserKey())return;
        if(!res.ok){
          if([403,409].includes(res.status)){canSend=false;clearInterval(state.timer)}
          throw Error(result.error||'Chat is unavailable.');
        }
        if(text){input.value='';pending=null;playSound('sent')}
        canSend=result.canSend;
        dialog.querySelector('h2').textContent=result.name;
        if(!pending)status.textContent=canSend?'Keep the conversation here. Don’t share private contact details.':'The employer can start a private chat about your bid.';
        const signature=JSON.stringify(result.messages.map(m=>m.id));
        if(signature!==last){
          last=signature;
          const atTop=history.scrollTop<10,oldHeight=history.scrollHeight;
          history.innerHTML=result.messages.map(m=>`<article class="${m.mine?'mine':''}"><small>${m.mine?'You':esc(result.name)} · ${esc(new Date(m.at).toLocaleString([], {dateStyle:'short',timeStyle:'short'}))}</small><div>${esc(m.text)}</div></article>`).join('') ||
            '<div class="bid-chat-empty">No messages yet. Only the employer and this bidder can see this conversation.</div>';
          if(text||atTop)history.scrollTop=0;
          else history.scrollTop+=history.scrollHeight-oldHeight;
        }
        if(!document.hidden)for(const m of result.messages){
          if(m.unread&&!seen.has(m.id)){
            seen.add(m.id);
            jwMarkOneNotificationRead(m.id);
          }
        }
      }catch(error){
        if(state===active&&version===revision)status.textContent=error.message||'Could not connect. Please try again.';
      }finally{
        if(state===active&&version===revision){
          state.busy=false;
          input.disabled=send.disabled=!canSend;
          if(text&&canSend)input.focus();
        }
      }
    }
    dialog.querySelector('form').onsubmit=e=>{
      e.preventDefault();
      const body=input.value.trim();
      if(!canSend||!body||input.disabled)return;
      if(containsPrivateContactInfo(body)){status.textContent='Please remove private contact details.';return}
      sync(body);
    };
    state.timer=setInterval(()=>sync(),6000);
    sync();
  }
  document.addEventListener('click',event=>{
    const btn=event.target.closest?.('[data-bid-chat]');
    if(!btn)return;
    event.preventDefault();event.stopImmediatePropagation();
    open(btn.dataset.bidChat,btn.dataset.bidWriter);
  },true);
  return {button,open,close};
})();
