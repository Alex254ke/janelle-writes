// Same-origin clips, with local oscillator cues if audio is unavailable.
const jwAlerts = (() => {
  const tones = {
    message:['Incoming message',590,830], sent:['Message sent',980,740],
    order:['New order',440,554,659], assigned:['Assignment',523,784,1047],
    bid:['Bid',740,740,988], submitted:['Submission',392,523,659,784],
    revision:['Revision',880,660,880], deadline:['Deadline',784,784,523],
    reminder:['Reminder',698,587,698,587], dispute:['Dispute',494,370,294],
    paid:['Payment',659,988,1319], wallet:['Wallet',392,587,494],
    review:['Review',784,988,784,1175], completed:['Completion',523,659,784,1047],
    cancelled:['Cancellation',659,523,392], upload:['File upload',494,988],
    login:['Sign in',330,494,659], missed:['Missed updates',554,440,659],
    warning:['Warning',440,440], error:['Error',349,247], success:['Success',523,659],
    general:['Other alerts',660]
  };
  const aliases={submit:'submitted',submission:'submitted',payment:'paid',notification:'general',assignment:'assigned',rating:'review'};
  function kind(type,title=''){
    if(/failed|could not|unable to|error:/i.test(title))return 'error';
    if(/^(please |you cannot|this task is not eligible)/i.test(title))return 'warning';
    if(/^(cannot |check assignment|cancelled orders cannot)|payment (pending|required|not confirmed)/i.test(title))return 'warning';
    if(/payment request|complete payment|request created|STK\/payment/i.test(title))return 'general';
    if(/reminder|overdue|now late/i.test(title))return 'reminder';
    if(/new review received|review posted/i.test(title))return 'review';
    if(/new task request|task request sent/i.test(title))return 'bid';
    if(/^new (?:student )?(?:order|work|task) posted\b/i.test(title))return 'order';
    if(/^new (?:chat )?message received\b/i.test(title))return 'message';
    if(/ready for review/i.test(title))return 'submitted';
    if(/deadline|extension/i.test(title))return 'deadline';
    if(/dispute/i.test(title))return 'dispute';
    if(/rating|rated/i.test(title))return 'review';
    if(/cancelled|canceled/i.test(title))return 'cancelled';
    if(/wallet|withdrawal|deposit/i.test(title))return 'wallet';
    if(/payment (confirmed|received|successful|completed)|marked (as )?paid|\bpaid in full\b/i.test(title))return 'paid';
    if(/completed|approved work|marked complete/i.test(title))return 'completed';
    if(/revision/i.test(title))return 'revision';
    if(/assigned|assignment received/i.test(title))return 'assigned';
    if(/submitted|submission received/i.test(title))return 'submitted';
    if(/\bbid\b/i.test(title))return 'bid';
    return Object.hasOwn(tones,type)?type:Object.hasOwn(aliases,type)?aliases[type]:'general';
  }
  const owner=()=>String(currentUser?.email||'').trim().toLowerCase();
  const pref=()=> 'jw:muted:'+owner();
  const muted=()=>{try{return localStorage.getItem(pref())==='1'}catch{return false}};
  let ctx, queued, timer, session='', lastSeen=new Set(), ready=false;
  const played=new Map();
  const buffers=new Map();
  let active, sequence=0;
  function stopClip(){
    sequence++;
    if(active){active.stop();active=null}
  }
  function clip(key){
    if(!buffers.has(key)){
      const pending=window.fetch('/assets/sounds/'+key+'.mp3')
        .then(response=>{
          if(!response.ok)throw Error('Sound unavailable');
          return response.arrayBuffer();
        })
        .then(bytes=>ctx.decodeAudioData(bytes))
        .catch(error=>{buffers.delete(key);throw error});
      buffers.set(key,pending);
    }
    return buffers.get(key);
  }
  function unlock(){
    if(muted())return;
    try{
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)return;
      ctx ||= new Audio();
      if(ctx.state==='suspended')ctx.resume().then(flush).catch(()=>{});
      else flush();
    }catch{}
  }
  function flush(){
    if(ctx?.state==='running' && queued){
      const type=queued;
      queued=null;
      play(type);
    }
  }
  function play(type,preview=false){
    if(muted())return;
    const key=kind(type);
    if(!ctx||ctx.state!=='running'){
      if(key!=='login')queued=key;
      else if(ctx?.state==='suspended')unlockLogin();
      return;
    }
    const now=ctx.currentTime;
    if(!preview && now-(played.get(key)??-10)<(key==='message'?0.45:1.6))return;
    played.set(key,now);
    if(window.fetch && ctx.decodeAudioData && ctx.createBufferSource){
      const request=++sequence, user=owner();
      const current=()=>request===sequence && user===owner() && !muted() && ctx.state==='running' && ctx.currentTime-now<4;
      return clip(key).then(buffer=>{
        if(!current())return;
        const source=ctx.createBufferSource();
        source.buffer=buffer;
        const gain=ctx.createGain();
        gain.gain.value=0.55;
        source.connect(gain).connect(ctx.destination);
        if(active)active.stop();
        active=source;
        source.onended=()=>{if(active===source)active=null};
        source.start();
      }).catch(()=>{if(current())fallback(key)});
    }
    fallback(key);
  }
  function unlockLogin(){
    const request=++sequence, user=owner(), started=Date.now();
    ctx.resume().then(()=>{
      if(ctx.state==='running' && request===sequence && user===owner() && Date.now()-started<4000)play('login');
    }).catch(()=>{});
  }
  function fallback(key){
    const now=ctx.currentTime;
    const gap=key==='message'?0.085:key==='deadline'?0.19:0.125;
    tones[key].slice(1).forEach((frequency,i)=>{
      const note=ctx.createOscillator(), gain=ctx.createGain(), start=now+i*gap;
      note.type=['dispute','error','deadline','bid'].includes(key)?'triangle':'sine';
      note.frequency.value=frequency;
      gain.gain.setValueAtTime(0.0001,start);
      gain.gain.exponentialRampToValueAtTime(0.065,start+0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001,start+gap*1.25);
      note.connect(gain).connect(ctx.destination);
      note.start(start);note.stop(start+gap*1.3);
    });
  }
  function reset(logout=false){
    stopClip();
    if(logout && session)try{sessionStorage.removeItem('jw:shown:'+session)}catch{}
    clearTimeout(timer);session='';lastSeen.clear();ready=false;queued=null;played.clear();
    const box=document.getElementById('jw-chat-unread');
    if(box){box.replaceChildren();delete box.dataset.signature}
    document.getElementById('jw-notification-panel')?.classList.remove('open');
  }
  function mount(panel){
    const settings=document.createElement('details');
    settings.className='jw-sounds';
    settings.innerHTML='<summary>Notification sounds</summary><div><button type="button" class="jw-mute"></button><select aria-label="Choose a sound to preview">'+
      Object.entries(tones).map(([k,[label]])=>'<option value="'+k+'">'+label+'</option>').join('')+
      '</select><button type="button" class="jw-preview">Play</button></div>';
    const mute=settings.querySelector('.jw-mute'),preview=settings.querySelector('.jw-preview');
    function sync(){
      mute.textContent=muted()?'Unmute':'Mute';
      preview.disabled=muted();
      settings.querySelector('summary').textContent='Notification sounds · '+(muted()?'Off':'On');
    }
    mute.onclick=()=>{
      try{localStorage.setItem(pref(),muted()?'0':'1')}catch{return}
      queued=null;stopClip();sync();if(!muted())unlock();
    };
    preview.onclick=()=>{queued=null;stopClip();unlock();play(settings.querySelector('select').value,true)};
    settings.ontoggle=sync;
    sync();
    const area=document.createElement('div');
    area.id='jw-chat-unread';
    panel.querySelector('.jw-notification-head').after(settings,area);
    settings.refresh=sync;
  }
  function groups(){
    if(!owner())return [];
    return messageableTasks().map(t=>{
      const pending=visibleMessagesForCurrentUser(t).filter(m=>m&&!sameEmail(m.sender_email,currentUser.email)&&
        !getReadByList(m).some(email=>sameEmail(email,currentUser.email)));
      return {id:t.id,pending,time:messageSentAtValue(latestMessage(pending))};
    }).filter(g=>g.pending.length).sort((a,b)=>b.time-a.time);
  }
  function draw(){
    const box=document.getElementById('jw-chat-unread');
    if(!box)return;
    box.previousElementSibling.refresh?.();
    const rows=groups();
    const signature=JSON.stringify([owner(),rows.map(g=>[g.id,g.pending.length,g.time])]);
    if(signature===box.dataset.signature)return;
    box.dataset.signature=signature;
    box.replaceChildren(...rows.map(g=>{
      const btn=document.createElement('button');
      btn.type='button';
      btn.textContent=g.pending.length+' unread message'+(g.pending.length===1?'':'s')+' · '+g.id;
      btn.onclick=()=>{jwToggleNotifications(false);openMessagesForTask(g.id)};
      return btn;
    }));
  }
  function collect(rows,alerts){
    const items=new Map();
    for(const g of rows)for(const m of g.pending){
      items.set(JSON.stringify(['chat',g.id,m.id||m.at,m.sender_email]),g.id);
    }
    for(const n of alerts)if(n.unread!==false)items.set('event:'+(n.key||n.id),null);
    return items;
  }
  function reconcile(){
    if(!owner()||document.visibilityState==='hidden'||!ready)return;
    if(session!==owner()){reset();return}
    const items=collect(groups(),jwReadNotifications());
    const fresh=[...items].filter(([key])=>!lastSeen.has(key));
    // A partial sync is not evidence that previously announced events are new.
    remember([...items.keys()]);
    jwRenderNotifications();
    if(!fresh.length)return;
    const chats=fresh.filter(([,id])=>id);
    const other=fresh.length-chats.length;
    const parts=[];
    if(chats.length)parts.push(chats.length+' unread message'+(chats.length===1?'':'s'));
    if(other)parts.push(other+' unread notification'+(other===1?'':'s'));
    const single=fresh.length===1&&!chats.length&&jwReadNotifications().find(n=>'event:'+(n.key||n.id)===fresh[0][0]);
    const tone=single?kind(single.type,single.title):fresh.length===1?'message':'missed';
    if(single && (single.type==='assigned'||single.metadata?.bidChat)){
      notify('',tone,{title:single.title,body:single.body,duration:8000,onClick:()=>jwOpenNotification(single.id)});
      return;
    }
    notify('',tone,{
      title:'While you were away',body:parts.join(' · '),duration:7000,onClick:()=>jwToggleNotifications(true)
    });
  }
  function bindSession(){
    if(session!==owner()){
      if(session)reset();
      session=owner();
      try{lastSeen=new Set(JSON.parse(sessionStorage.getItem('jw:shown:'+session)||'[]'))}catch{}
    }
  }
  function schedule(){
    if(!owner())return;
    bindSession();
    ready=true;
    clearTimeout(timer);
    timer=setTimeout(reconcile,1200);
  }
  function remember(keys){
    // Keep the current unread set plus a bounded history for reconnects.
    for(const key of keys){
      lastSeen.delete(key);
      lastSeen.add(key);
    }
    const limit=Math.max(1000,keys.length);
    while(lastSeen.size>limit)lastSeen.delete(lastSeen.values().next().value);
    try{sessionStorage.setItem('jw:shown:'+session,JSON.stringify([...lastSeen]))}catch{}
  }
  function announce(key){
    if(document.visibilityState==='hidden'||!owner())return false;
    bindSession();
    if(lastSeen.has(key))return false;
    remember([key]);
    return true;
  }
  function liveMessage(t,m){
    return announce(JSON.stringify(['chat',t.id,m.id||m.at,m.sender_email]));
  }
  function liveEvent(n){return announce('event:'+(n.key||n.id))}
  function visibleThread(){
    if(document.visibilityState==='hidden')return '';
    const active=document.querySelector('.page.active');
    if(active?.id==='page-message-room')return _activeMessageRoomTaskId;
    if(active?.id==='page-messages'&&active.querySelector('.message-panel')?.getClientRects().length)
      return document.getElementById('msg-order-select')?.value||'';
    if(active?.id==='page-admin-student-messages'&&active.querySelector('.message-panel')?.getClientRects().length)
      return _adminStudentMessageTaskId;
    return '';
  }
  function notificationsReady(){if(ready)schedule()}
  return {play,kind,unlock,reset,mount,draw,collect,schedule,notificationsReady,visibleThread,liveMessage,liveEvent,tones};
})();
for(const input of ['pointerdown','keydown'])document.addEventListener(input,jwAlerts.unlock,{capture:true,passive:true});
