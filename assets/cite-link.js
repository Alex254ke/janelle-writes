function author(raw){
  if(raw.startsWith('='))return {last:raw.slice(1),full:raw.slice(1),initial:raw.slice(1)};
  const parts=raw.split(',').map(x=>x.trim());
  const words=raw.split(/\s+/);
  const last=parts.length>1?parts[0]:words.pop();
  const given=parts.length>1?parts.slice(1).join(' '):words.join(' ');
  const initial=given.split(/\s+/).filter(Boolean).map(x=>Array.from(x)[0].toUpperCase()+'.').join(' ');
  return {last,full:given?last+', '+given:last,initial:initial?last+', '+initial:last,natural:[given,last].filter(Boolean).join(' ')};
}
const stop=s=>s&&!/[.!?]$/.test(s)?s+'.':s;
const join=(a,word)=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+(a.length>2?',':'')+' '+word+' '+a.at(-1);
export function format(style,d,now=new Date()){
  const mla=style.startsWith('mla'),harvard=style.startsWith('harvard'),journal=d.kind==='journal';
  const people=d.authors.split('\n').map(x=>x.trim()).filter(Boolean).map(author);
  const count=people.length,first=people[0],year=d.date.slice(0,4)||(harvard?'no date':'n.d.');
  const access=now.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'});
  const published=d.date.length===10?new Date(d.date+'T12:00Z'):null;
  const day=published?.getUTCDate(),month=published?.toLocaleDateString('en-US',{month:'long',timeZone:'UTC'});
  const when=published&&!journal?mla?day+' '+month+' '+year:year+', '+month+' '+day:year;
  const names=people.map(p=>p.initial);
  let by=mla?(count>2?first.full+', et al.':count===2?first.full+', and '+(people[1].natural||people[1].last):first?.full||''):
    !harvard&&count>20?names.slice(0,19).join(', ')+', … '+names.at(-1):
    !harvard&&count===2?names.join(', & '):join(names,harvard?'and':'&');
  const short=count>=3?first.last+' et al.':join(people.map(p=>p.last),harvard||mla?'and':'&');
  const site=d.site||(!journal?new URL(d.url).hostname.replace(/^www\./,''):'');
  const pp=d.pages.replace(/(\d)-(?=\d)/g,'$1–');
  const locator=/^Article /i.test(pp)?pp:pp?(/[-–,]/.test(pp)?'pp. ':'p. ')+pp:'';
  const parts=[];
  const put=(s,italic=false)=>{if(s)parts.push([s,italic])};
  if(mla){
    if(by)put(stop(by)+' ');
    put('“'+stop(d.title)+'” ');
    if(site)put(site,true);
    put([journal&&d.volume&&'vol. '+d.volume,journal&&d.issue&&'no. '+d.issue,d.date&&when,journal&&locator,d.url].filter(Boolean).map(x=>', '+x).join('').replace(site?/^$/:/^, /,'')+'.');
  }else{
    const date=harvard?year+'. ':'('+when+'). ';
    if(by)put(stop(by)+' '+date);
    put(stop(d.title),!journal);
    put(' '+(!by?date:''));
    if(journal){
      put(site+(!harvard&&d.volume?(site?', ':'')+d.volume:''),true);
      if(harvard)put((site?'. ':'')+'[Online]. '+d.volume);
      put((d.issue?'('+d.issue+')':'')+(pp?', '+(harvard?locator:pp):'')+'. ');
    }else if(harvard)put('[Online]. ');
    else if(site&&site.toLowerCase()!==by.toLowerCase())put(stop(site)+' ');
    if(harvard)put('[Accessed '+access+']. Available from: ');
    put(d.url);
  }
  const fallback=journal?'“'+d.title+'”':d.title;
  put('\n\nIn text: (');
  put(short||fallback,!short&&!journal&&!mla);
  put((mla?'':', '+year)+')');
  return parts;
}

export function init(id){
  const web=document.querySelector('#online'),book=document.querySelector('#calculator');
  const entry=document.querySelector('#source'),lookup=document.querySelector('#lookup');
  const fields=document.querySelector('#details'),status=document.querySelector('#lookup-status');
  const result=document.querySelector('#result'),actions=document.querySelector('#actions'),error=document.querySelector('#error');
  const mode=document.querySelector('#mode');
  let ticket=0;
  function clean(){result.textContent='Your result will appear here.';actions.hidden=true;error.textContent=''}
  function stopLookup(){ticket++;lookup.disabled=false;lookup.textContent='Find citation'}
  function show(){
    const data=Object.fromEntries(new FormData(web));
    for(const key in data)data[key]=data[key].trim();
    web.querySelector('#journal').hidden=data.kind!=='journal';
    clean();
    if(!data.title||!data.url){error.textContent='Enter the title and source URL.';return}
    try{if(new URL(data.url).protocol!=='https:')throw Error()}catch{error.textContent='Use a full HTTPS URL.';return}
    if(data.date&&!/^\d{4}(-\d\d-\d\d)?$/.test(data.date)){error.textContent='Use YYYY or YYYY-MM-DD.';return}
    if(data.date.length===10){
      const dt=new Date(data.date+'T12:00Z');
      if(isNaN(dt)||dt.toISOString().slice(0,10)!==data.date){error.textContent='Check the publication date.';return}
    }
    result.replaceChildren(...format(id,data).map(([s,i])=>{
      const el=document.createElement(i?'i':'span');el.textContent=s;return el;
    }));
    actions.hidden=false;
  }
  function reset(){stopLookup();web.reset();fields.open=false;status.textContent='';clean()}
  mode.onchange=()=>{
    stopLookup();clean();
    book.hidden=mode.value!=='book';web.hidden=!book.hidden;
    document.querySelector('#book-tip').hidden=book.hidden;
    if(book.hidden)show();
    if(status.textContent==='Looking up source…')status.textContent='';
  };
  entry.oninput=()=>{
    stopLookup();clean();status.textContent='';fields.open=false;
    for(const el of fields.querySelectorAll('input,textarea'))el.value='';
    web.elements.kind.value='web';web.querySelector('#journal').hidden=true;
  };
  fields.oninput=()=>{stopLookup();status.textContent='Review the citation against the original.';show()};
  web.querySelector('#clear-link').onclick=()=>{reset();web.querySelector('#journal').hidden=true;entry.focus()};
  web.querySelector('#try-link').onclick=()=>{
    if((entry.value||web.elements.title.value)&&!confirm('Replace this source with a sample DOI?'))return;
    reset();entry.value='10.1038/s41586-021-03828-1';web.requestSubmit();
  };
  web.onsubmit=async ev=>{
    ev.preventDefault();
    if(!entry.value.trim()){fields.open=true;show();return}
    const current=++ticket;clean();lookup.disabled=true;lookup.textContent='Looking up…';
    status.textContent='Looking up source…';
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
    try{
      const res=await fetch('/api/citation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:entry.value.trim()}),signal:controller.signal});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(current!==ticket)return;
      for(const el of fields.querySelectorAll('[name]'))el.value=data[el.name]||'';
      const missing=['authors','date','site'].filter(k=>!data[k]);
      status.textContent=missing.length?'Not found: '+missing.join(', ')+'. Check the original and edit below.':'Found. Check names, title case and date before using.';
      fields.open=!!missing.length;show();
    }catch{
      if(current!==ticket)return;
      status.textContent='No citation found. Some sites block automatic lookup. Try the article page instead of a PDF, paste a DOI, or enter details below.';
      fields.open=true;
      if(/^https:\/\//i.test(entry.value)&&!web.elements.url.value)web.elements.url.value=entry.value;
    }finally{clearTimeout(timer);if(current===ticket)stopLookup()}
  };
  mode.onchange();
}
