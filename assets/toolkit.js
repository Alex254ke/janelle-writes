import {compute,sample} from './tool-math.js';
const form=document.querySelector('#calculator');
if(form){
 const id=form.dataset.tool,inputs=[...form.querySelectorAll('input,textarea')];
 if(document.querySelector('#online'))import('./cite-link.js').then(m=>m.init(id));
 const result=document.querySelector('#result'),actions=document.querySelector('#actions'),error=document.querySelector('#error');
 function clear(){
   result.textContent='Your result will appear here.';
   error.textContent=''; actions.hidden=true;
 }
 function run(){
   clear();
   try {
     const parts=compute(id,inputs.map(x=>x.value));
     result.replaceChildren(...parts.map((part,i)=>{
       const node=document.createElement(i===1?'i':'span');
       node.textContent=part;return node;
     }));
     actions.hidden=false;
   }catch(e){error.textContent=e.message;}
 }
 form.onsubmit=e=>{e.preventDefault();run()};
 form.onreset=clear;
 form.oninput=()=>{
   clear();
   if(['word-counter','reading-time','words-to-pages','writing-rate-calculator'].includes(id)&&form.matches(':valid'))run();
 };
 document.querySelector('#sample').onclick=()=>{
   if(inputs.some(x=>x.value!==x.defaultValue)&&!confirm('Replace your current entries with an example?'))return;
   sample(id).forEach((v,i)=>inputs[i].value=v);
   form.requestSubmit();
 };
 document.querySelector('#copy').onclick=async()=>{
   try{await navigator.clipboard.writeText(result.textContent);error.textContent='Copied as plain text.'}
   catch{error.textContent='Select the result and copy it manually.'}
 };
 document.querySelector('#save').onclick=()=>{
   const a=document.createElement('a');
   a.href=URL.createObjectURL(new Blob([result.textContent],{type:'text/plain;charset=utf-8'}));
   a.download=id+'.txt'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),3000);
 };
}
