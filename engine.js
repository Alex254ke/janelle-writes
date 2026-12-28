// Isolated deterministic provider simulator. No credentials or payment transport.
export const hour=3600000
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const day=t=>Math.floor((t+3*hour)/(24*hour))
export const money=n=>'KES '+(n/100).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})
export function sandbox(){
  let shift=0,seq=0,challenge,locked=0,last=-Infinity,wrong=0
  const now=()=>Date.now()+shift
  const orders=[
    ['101','Research proposal',300000,'Available'],['102','Journal editing',800000,'Available'],
    ['103','Literature review',200000,'Clearing'],['104','Policy brief',400000,'Review'],
    ['105','Case study',120000,'Dispute'],['106','Copyediting',60000,'Revision']
  ].map(([id,title,gross,status])=>({id,title,gross,amount:gross-Math.round(gross/20),status,
    due:now()+(status==='Review'?168:48)*hour,funded:true}))
  const settings={minimum:100,daily:15000,review:5000,low:3000}
  const transfers=[],events=[],alerts=[],provider=new Map()
  let balance=1200000,paused=false,verified=false
  const phone='M-Pesa •••• 0142'
  const log=(message,notify=false)=>{
    events.unshift({time:now(),message})
    if(notify)alerts.unshift({time:now(),message})
  }
  const total=state=>orders.reduce((n,o)=>n+(o.status===state?o.amount:0),0)
  function tick(){
    for(const o of orders){
      if(!o.funded)continue
      if(o.status==='Review'&&now()>=o.due){
        o.status='Clearing';o.due+=48*hour;log('#'+o.id+' automatically approved',true)
      }
      if(o.status==='Clearing'&&now()>=o.due){
        o.status='Available';log('#'+o.id+' cleared',true)
      }
    }
    for(const t of transfers){
      if(t.status==='Sending'&&now()>=t.sent+1500){
        if(t.scenario==='timeout'){
          t.status=t.order.status='Checking'
          log(t.id+' • Timeout. Funds reserved; no retry.',true)
        }else reconcile(t)
      }
      if(t.status==='Checking'&&now()>=t.sent+15000)reconcile(t)
    }
  }
  function limits(o,exclude){
    check(!paused,'Withdrawals paused by admin.')
    check(verified&&o.funded,'Verify the sample phone and funding first.')
    check(o.amount>=settings.minimum*100,'Below the withdrawal minimum.')
    const used=transfers.filter(t=>t!==exclude&&t.status!=='Failed'&&
      (t.status!=='Paid'||day(t.finished)===day(now()))).reduce((n,t)=>n+t.amount,0)
    check(used+o.amount<=settings.daily*100,'Daily limit exceeded. Resets at midnight EAT.')
    if(balance<o.amount){
      log('Insufficient float for #'+o.id)
      throw Error('Insufficient payout float. Admin notified.')
    }
  }
  function issue(o,scenario='success'){
    check(now()>=locked,'Too many incorrect codes. Try again in 15 minutes.')
    check(now()-last>=10000,'Wait 10 seconds between code requests.')
    check(['success','failure','timeout'].includes(scenario),'Unknown test result')
    if(o){
      check(orders.includes(o)&&o.status==='Available','Order is not cleared.')
      limits(o)
    }
    last=now()
    challenge={o,scenario,amount:o?.amount,code:String(100000+crypto.getRandomValues(new Uint32Array(1))[0]%900000),expires:last+300000}
    log(o?'Withdrawal code issued for #'+o.id:'Phone verification code issued')
    return challenge.code
  }
  function confirm(code){
    const c=challenge
    check(c&&now()<c.expires,'Code expired or already used.')
    if(code!==c.code){
      if(++wrong>=3){locked=now()+hour/4;challenge=null;wrong=0;log('Verification locked for 15 minutes',true)}
      throw Error(challenge?'Incorrect code. '+(3-wrong)+' tries left.':'Locked for 15 minutes.')
    }
    challenge=null;wrong=0
    const o=c.o
    if(!o){verified=true;last=-Infinity;log('Sample phone verified',true);return}
    check(o.amount===c.amount&&o.status==='Available','Order changed. Request blocked.')
    limits(o)
    last=-Infinity
    const t={id:'SIM-'+(++seq+1000),order:o,amount:o.amount,phone,scenario:c.scenario,created:now()}
    transfers.unshift(t)
    const frequent=transfers.filter(x=>now()-x.created<10*60000).length>=3
    if(o.amount>=settings.review*100||frequent){
      o.status=t.status='Flagged';t.reason=frequent?'Frequent requests':'Above automatic limit'
      log(t.id+' • '+t.reason+' • Admin review required',true)
    }else send(t)
    return t
  }
  function send(t){
    check(!provider.has(t.id),'Already dispatched')
    balance-=t.amount
    t.sent=now();t.order.status=t.status='Sending'
    provider.set(t.id,{amount:t.amount,phone:t.phone,ok:t.scenario!=='failure',receipt:'DEMO-'+t.id})
    log(t.id+' • Reserved '+money(t.amount)+' for #'+t.order.id,true)
    if(balance<=settings.low*100)log('Low float: '+money(balance))
  }
  function reconcile(t){
    const p=provider.get(t.id)
    check(transfers.includes(t)&&p&&p.amount===t.amount&&p.phone===t.phone,'Unmatched provider report')
    if(!['Sending','Checking'].includes(t.status))return
    t.finished=Math.min(now(),t.sent+(t.scenario==='timeout'?15000:1500))
    if(p.ok){
      t.receipt=p.receipt;t.status=t.order.status='Paid'
      log(t.id+' • Paid '+money(t.amount)+' • '+t.receipt,true)
    }else{
      balance+=t.amount;t.status='Failed';t.order.status='Available'
      log(t.id+' • Confirmed failure. Reservation released.',true)
    }
  }
  function review(t,approve){
    check(transfers.includes(t)&&t.status==='Flagged'&&t.order.status==='Flagged','Not awaiting review')
    if(approve){limits(t.order,t);log(t.id+' • Admin approved');send(t)}
    else{t.status='Failed';t.order.status='Available';log(t.id+' • Admin declined',true)}
  }
  function transition(o,next){
    const allowed={Available:['Dispute'],Review:['Dispute','Revision','Clearing'],Clearing:['Dispute'],Dispute:['Clearing'],Revision:['Review']}
    check(orders.includes(o)&&allowed[o.status]?.includes(next),'Invalid order transition')
    if(challenge?.o===o)challenge=null
    o.status=next;o.due=now()+(next==='Review'?168:48)*hour
    log('#'+o.id+' • '+next,true)
  }
  function configure(values){
    const copy={}
    for(const k of Object.keys(settings)){
      const v=values[k]
      check(Number.isSafeInteger(v)&&v>0&&v<=1000000,'Use positive whole KES up to 1,000,000.')
      copy[k]=v
    }
    check(copy.minimum<=copy.review&&copy.review<=copy.daily,'Set minimum ≤ review threshold ≤ daily limit.')
    Object.assign(settings,copy);log('Admin updated limits • '+JSON.stringify(copy))
  }
  log('Simulation opened • No payment provider connected')
  return {orders,transfers,events,alerts,settings,phone,now,total,issue,confirm,review,transition,reconcile,tick,configure,
    get verified(){return verified},get balance(){return balance},get paused(){return paused},
    pause(){paused=!paused;log(paused?'Admin paused new payouts':'Admin resumed payouts',true)},
    advance(h){check([1,24,48,168].includes(h),'Invalid time');shift+=hour*h;tick()},
    topup(){balance+=1000000;log('Sample float increased by KES 10,000')}}
}
