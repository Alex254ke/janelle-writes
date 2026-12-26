// Page rendered records only. Counts, filters, exports and print still use all rows.
(() => {
  const size = 10;
  const lists = {
    'tbody':'tr',
    '#avail-orders-wrap':'.writer-market-card',
    '.orders-grid':'.order-card',
    '.writer-request-grid':'article',
    '#revision-list':'.revision-card',
    '#disputes-list':'.dispute-card',
    '.bid-panel':'.bid-card',
    '.bid-task-list':'.bid-task-card',
    '.jw-admin-audit-list':'*',
    '.message-conversation-list':'.message-conversation-card',
    '#jw-notification-list':'.jw-notification-item',
    '.profile-reviews':'.public-rating-review'
  };
  const selector = Object.keys(lists).join(',');
  const pages = new Map();
  const bars = new WeakMap();
  let owner;
  // Tab-local page numbers only. Never persist rows, filters or message text.
  function savePage(key,page) {
    pages.set(key,page);
    try {
      const name = 'jw:page:' + owner + ':' + key;
      if (page > 1) sessionStorage.setItem(name,String(page));
      else sessionStorage.removeItem(name);
    } catch {}
  }
  function savedPage(key) {
    if (pages.has(key)) return pages.get(key);
    try {
      const value = Number(sessionStorage.getItem('jw:page:' + owner + ':' + key));
      if (Number.isSafeInteger(value) && value > 0) return value;
    } catch {}
    return 1;
  }
  function pageRecords(list) {
    const scope = list.closest('.page, .modal, #jw-notification-panel');
    if (!scope || !list.isConnected || list.closest('#invoice-print-area,dialog,.ops')) return;
    const type = Object.keys(lists).find(s=>list.matches(s));
    const table = type === 'tbody';
    const items = Array.from(list.children).filter(el=>!el.matches('.jw-pager') &&
      el.matches(lists[type]));
    const rows = items.filter(el=>!el.hidden && el.style.display!=='none');
    const user = jwTaskLoadUserKey();
    if (owner !== user) { pages.clear(); owner=user; }
    const key = [scope.id, list.id || type, list.id ? '' : Array.from(scope.querySelectorAll(type)).indexOf(list),
      scope.id==='page-task-details' ? jwActiveTaskDetailId() : ''].join(':');
    const total = Math.ceil(rows.length/size);
    const requested = savedPage(key);
    const page = Math.max(1,Math.min(total,requested));
    // Short loading placeholders must not overwrite a restored page.
    pages.set(key,requested);
    const start = (page-1)*size;
    const shown = new Set(rows.slice(start,start+size));
    for(const item of items) item.toggleAttribute('data-jw-offpage',!shown.has(item));
    if(type==='#jw-notification-list'){
      let day;
      for(const el of list.children){
        if(el.matches('.jw-alert-day')){day=el;day.setAttribute('data-jw-offpage','');}
        else if(day && shown.has(el)){day.removeAttribute('data-jw-offpage');day=null;}
      }
    }
    let bar=bars.get(list);
    if(total<=1){bar?.remove();return;}
    const target=table ? list.closest('.table-scroll,.admin-table-wrap') || list.closest('table') : list;
    if (!bar) {
      bar=document.createElement('nav');
      bar.className='jw-pager';
      bar.setAttribute('aria-label','Record pages');
      bars.set(list,bar);
    }
    if(!bar.isConnected){
      if(table) {
        if(target.nextElementSibling?.matches('.jw-pager'))target.nextElementSibling.remove();
        target.after(bar);
      }
      else list.append(bar);
    }
    const signature=[key,page,rows.length].join('|');
    if(bar.dataset.range===signature)return;
    bar.dataset.range=signature;
    const button=(n,label,disabled=false)=>'<button type="button" data-number="'+n+'" '+
      (disabled?'disabled':n===page?'aria-current="page"':'')+'>'+label+'</button>';
    const first=Math.max(1,Math.min(page-1,total-2));
    let controls=button(page-1,'Previous',page===1);
    for(let i=first;i<=Math.min(first+2,total);i++) controls+=button(i,i);
    bar.innerHTML='<span aria-live="polite">'+(start+1)+'–'+Math.min(start+size,rows.length)+' of '+rows.length+'</span>'+
      controls+button(page+1,'Next',page===total);
    bar.onclick=event=>{
      const btn=event.target.closest('button[data-number]');
      if(!btn || btn.disabled)return;
      event.stopPropagation();
      savePage(key,Number(btn.dataset.number));
      pageRecords(list);
      bar.querySelector('[aria-current]')?.focus({preventScroll:true});
      if(list.scrollHeight>list.clientHeight)list.scrollTop=0;
      if(target.getBoundingClientRect().top<60)target.scrollIntoView({block:'start'});
    };
  }
  function reset(event) {
    const el=event.target;
    if(event.type==='click' && !el.closest('.tab,[data-writer-bid-filter],.jw-message-filter,.jw-alert-switch button,[data-writer-clear-orders]'))return;
    if(event.type!=='click' && !el.matches('select,input[type=search],input[id*="search"],input[placeholder*="Search" i]'))return;
    const scope=el.closest('.page,#jw-notification-panel');
    if(!scope)return;
    for(const key of pages.keys())if(key.startsWith(scope.id+':'))savePage(key,1);
    queueMicrotask(()=>scope.querySelectorAll(selector).forEach(pageRecords));
  }
  for(const name of ['input','change','click'])document.addEventListener(name,reset,true);
  const observer=new MutationObserver(changes=>{
    const dirty=new Set();
    for(const change of changes){
      const target=change.target;
      if(target.closest('.jw-pager'))continue;
      if(target.matches(selector))dirty.add(target);
      if(change.type==='attributes' && target.parentElement?.matches(selector))dirty.add(target.parentElement);
      for(const node of change.addedNodes){
        if(node.nodeType!==1 || node.matches('.jw-pager'))continue;
        if(node.matches(selector))dirty.add(node);
        node.querySelectorAll(selector).forEach(el=>dirty.add(el));
      }
    }
    dirty.forEach(pageRecords);
  });
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
  document.querySelectorAll(selector).forEach(pageRecords);
})();
