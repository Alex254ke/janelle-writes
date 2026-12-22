const fields = {
  book: ['Surname','Given names','Publication year','Book title','Publisher'],
  'word-counter':['Draft text'],
  'words-to-pages':['Word count','Words per page'],
  'reading-time':['Draft text','Words per minute'],
  'gpa-calculator':['Grade scale maximum','Credits and grade points'],
  'study-planner':['Exam date','Minutes per day','Topics'],
  'proposal-builder':['Working title','Question','Research gap','Evidence and method','Ethics and limitations','Milestones','References'],
  'writing-rate-calculator':['Pages','KES per page','Hours','Fee percentage']
};
export function labels(id){
  if(id.startsWith('harvard'))return [...fields.book,'Publication city'];
  if(id.startsWith('mla'))return [...fields.book,'Page (optional)'];
  return fields[id] || fields.book;
}
export const examples={
 'word-counter':['A careful reader checks every source.'],
 'words-to-pages':['1500','250'],
 'reading-time':['Paste your text here to estimate the time needed.','220'],
 'gpa-calculator':['4','3, 4\n1, 2'],
 'study-planner':['','45','Statistics\nHistory\nEconomics'],
 'proposal-builder':['Recorded lectures and commuting','How do commuters use lecture recordings?','Playback counts cannot explain motives.','Compare diaries and interviews.','Seek consent and remove identifiers.','Week 1: review literature.','Add verified sources here.'],
 'writing-rate-calculator':['5','300','3','5'],
 'harvard-reference-generator':['Achebe','Chinua','1994','Things fall apart','Anchor Books','New York'],
 'mla-citation-generator':['Achebe','Chinua','1994','Things Fall Apart','Anchor Books','3']
};
export function sample(id,now=new Date()){
 const v=[...(examples[id]||['Achebe','Chinua','1994','Things fall apart','Anchor Books'])];
 if(id==='study-planner')v[0]=new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()+7)).toISOString().slice(0,10);
 return v;
}
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const lines=s=>s.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
const money=n=>'KES '+n.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
export function compute(id,values,now=new Date()){
 check(values.every((v,i)=>v.trim()||labels(id)[i].includes('optional')||(id==='proposal-builder'&&i>0)),'Complete the required fields.');
 const [a,b,c,d,e,f]=values.map(x=>x.trim());
 const num=(x,min=0.000001,max=1e9)=>{
   check(x!=='' && Number.isFinite(+x)&&+x>=min&&+x<=max,'Check the numbers and allowed range.');return +x;
 };
 if(id==='word-counter'||id==='reading-time'){
   const words=(a.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-’'][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu)||[]).length;
   if(id==='word-counter')return [words+' words\n'+[...values[0]].length+' characters including spaces\n'+(a?a.split(/\n\s*\n/).length:0)+' paragraphs'];
   const seconds=Math.ceil(words*60/num(b,1));
   return [Math.floor(seconds/60)+' min '+seconds%60+' sec\n'+words+' words at '+b+' words per minute'];
 }
 if(id==='words-to-pages'){
   let pages=num(a,0)/num(b,1);
   return [pages.toFixed(2)+' pages (estimate)\n'+Math.ceil(pages)+' whole pages needed'];
 }
 if(id==='writing-rate-calculator'){
   const gross=num(a)*num(b),fee=gross*num(d,0,100)/100,net=gross-fee;
   return [money(net)+' net\nGross: '+money(gross)+'\nFee: '+money(fee)+'\nHourly: '+money(net/num(c))];
 }
 if(id==='gpa-calculator'){
   let total=0,credits=0;
   for(const [i,row] of lines(b).entries()){
     const pair=row.split(',').map(x=>x.trim());
     check(pair.length===2,'Row '+(i+1)+': use credits, points.');
     credits+=num(pair[0]);total+=num(pair[0])*num(pair[1],0,num(a));
   }
   check(credits,'Add at least one course.');
   return [(total/credits).toFixed(2)+' GPA out of '+a+'\n'+credits+' credits'];
 }
 if(id==='study-planner'){
   const start=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
   const days=(Date.parse(a+'T00:00:00Z')-start)/86400000;
   check(days>=1&&days<=366,'Choose an exam date 1 to 366 days ahead.');
   const topics=lines(c),minutes=num(b,10,480);
   check(topics.length&&topics.length<=days,'Use one topic per line, up to '+days+' topics. Group related topics if needed.');
   const recall=Math.floor(minutes/5);
   return [Array.from({length:days},(_,i)=>{
     const topic=topics[i%topics.length],previous=topics[(i-1)%topics.length];
     const date=new Date(start+i*86400000).toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short'});
     return date+' · '+topic+'\n'+recall+' min recall: '+(previous||topic)+'; '+(minutes-2*recall)+' min '+(i===days-1?'timed mock':'practice')+' on '+topic+'; '+recall+' min correct errors.';
   }).join('\n\n')];
 }
 if(id==='proposal-builder')return [values.map((v,i)=>fields[id][i]+'\n'+(v.trim()||'[To complete]')).join('\n\n')];
 check(/^\d{4}$/.test(c)&&+c>0,'Enter a four-digit publication year.');
 const initials=b.split(/\s+/).map(x=>[...x][0].toUpperCase()+'.').join(' ');
 const title=/[.!?]$/.test(d)?d:d+'.';
 if(id.startsWith('mla'))return [a+', '+b+'. ',title,' '+e+', '+c+'.\n\n('+a+(f?' '+f:'')+')'];
 const harvard=id.startsWith('harvard');
 return [a+', '+initials+' '+(harvard?c:'('+c+')')+'. ',title,' '+(harvard?f+': ':'')+e+'.\n\n('+a+', '+c+')'];
}
