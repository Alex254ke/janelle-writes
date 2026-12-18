import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8').replaceAll('\r','');
// Only classic-script declarations are in scope for the live workspace.
function classic(name){
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  const script=html.lastIndexOf('<script',start);
  if(html.slice(script,html.indexOf('>',script)).includes('type="module"'))return '';
  return html.slice(start,html.indexOf('\n}',start)+2);
}
function workspace(task){
  const functions=['jwMergeTaskDetailRecord','jwMergeTaskSummariesWithLoadedRows','jwMergeTaskCachePreservingActive',
    'getTaskById','jwTaskLoadUserKey','jwCanKeepActiveTaskSnapshot','jwCanAccessInstructionMaterials','hasDownloadableFileData'];
  return new Function('task',`
    const currentUser={role:'writer',email:'writer@test'};
    let tasks=[task];
    const jwActiveTaskDetailId=()=>task.id, jwTaskDetailIsOpen=()=>true;
    let _jwActiveTaskSnapshot={key:jwTaskLoadUserKey(),id:task.id,task};
    function jwRememberActiveTaskSnapshot(row){_jwActiveTaskSnapshot.task=row}
    ${functions.map(classic).join('\n')}
    return (row,summary=true)=>{
      tasks=jwMergeTaskCachePreservingActive(summary?jwMergeTaskSummariesWithLoadedRows([row]):[row]);
      const current=getTaskById(task.id);
      return {current,open:jwCanAccessInstructionMaterials(current)&&hasDownloadableFileData(current.instruction_files[0])};
    };
  `)(task);
}
const file={name:'brief.docx',storage_path:'briefs/brief.docx'};
test('a previously unmarked row keeps its brief, but reassignment blocks access',()=>{
  const row={id:'JW-A',taken_by:null,status:'pending'};
  const refresh=workspace({...row,instruction_files:[file]});
  assert.equal(refresh(row).open,true);
  assert.equal(refresh({...row,status:'assigned',taken_by:'another@test'}).open,false);
});
for(const taken_by of [null,'writer@test']){
  test('writer keeps usable instructions across minute refreshes: '+(taken_by?'assigned':'available'),()=>{
    const row={id:'JW-A',taken_by,status:taken_by?'assigned':'pending'};
    const refresh=workspace({...row,instruction_files:[file],_jwSummaryOnly:false});
    for(let minute=1;minute<=10;minute++){
      const {current,open}=refresh({...row,description:'Update '+minute});
      assert.equal(open,true);
      assert.deepEqual(current.instruction_files,[file]);
      assert.equal(current.description,'Update '+minute);
    }
    assert.equal(refresh({...row,_jwSummaryOnly:true,instruction_files:[]},false).open,true);
    assert.equal(refresh({...row,_jwSummaryOnly:false,instruction_files:[]},false).open,false);
    assert.equal(refresh(row).open,false);
  });
}
