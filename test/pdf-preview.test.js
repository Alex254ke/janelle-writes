import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8').replaceAll('\r','');
const functions=['jwPromiseTimeout','jwDataUrlToBlob','jwResolveSubmittedFileUrl','jwIsPdfAttachment','jwPdfSource','jwPreviewPdf','jwOpenInstructionMaterial'].map(name=>{
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>0);
  return (html.slice(start-6,start)==='async '?'async ':'')+html.slice(start,html.indexOf('\n}',start)+2);
}).join('\n');

function setup(file,{mobile=false,enabled=true,allowed=true,fail=false}={}){
  const calls=[],items=[];
  const title={after:item=>items.push(item)};
  const document={open(){},write(){},close(){},querySelector:()=>title,createElement:tag=>({tag}),body:{append:item=>items.push(item)}};
  const tab={document,location:{replace:url=>calls.push(url)},URL:{createObjectURL:blob=>{
    assert.equal(blob.type,'application/pdf');
    return 'blob:preview';
  }}};
  const window={open(){calls.push('open');return tab}};
  const storage={from:()=>({createSignedUrl:async(...args)=>{
    calls.push(args);return {data:{signedUrl:'https://example.test/brief'}};
  }})};
  const fetch=async()=>new Response(fail?'not available':'%PDF-1.7',{status:fail?403:200});
  const open=new Function('window','navigator','_sb','fetch','file','allowed','notify',`
    const getTaskById=()=>({instruction_files:[file]}),parseInstructionFiles=v=>v,jwCanAccessInstructionMaterials=()=>allowed;
    const SUBMISSIONS_BUCKET='test';
    ${functions}
    return jwOpenInstructionMaterial;
  `)(window,{userAgent:mobile?'Android':'Chrome',pdfViewerEnabled:enabled},{storage},fetch,file,allowed,()=>{});
  return {run:()=>open('task',0),items,title,calls};
}
const stored={name:'Brief.PDF',storage_path:'path'};
test('desktop preview reserves a tab, signs without a download option and offers the PDF inline',async()=>{
  const f=setup(stored);await f.run();
  assert.deepEqual(f.calls,['open',['path',3600]]);
  assert.equal(f.items[0].download,'Brief.PDF');
  assert.equal(f.items[1].src,'blob:preview');
  assert.equal(f.items[1].tag,'iframe');
});
test('embedded PDF opens as a PDF blob, never a top-level data navigation',async()=>{
  const f=setup({name:'brief.pdf',data_url:'data:application/octet-stream;base64,JVBERi0xLjc='});
  await f.run();
  assert.equal(f.items[1].src,'blob:preview');
});
test('mobile keeps native signed PDF navigation',async()=>{
  const f=setup(stored,{mobile:true});await f.run();
  assert.equal(f.calls.at(-1),'https://example.test/brief');
});
test('disabled viewer, failed retrieval and denied access have explicit outcomes',async()=>{
  const disabled=setup(stored,{enabled:false});await disabled.run();
  assert.equal(disabled.items[0].download,'Brief.PDF');
  assert.match(disabled.items[1].textContent,/disabled/);
  const failed=setup(stored,{fail:true});await failed.run();
  assert.match(failed.title.textContent,/Preview unavailable/);
  const denied=setup(stored,{allowed:false});await denied.run();
  assert.deepEqual(denied.calls,[]);
});
