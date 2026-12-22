import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compute,sample,labels} from '../assets/tool-math.js';
const ids=["apa-citation-generator","harvard-reference-generator","mla-citation-generator","word-counter","words-to-pages","reading-time","gpa-calculator","study-planner","proposal-builder","writing-rate-calculator"];
const expected=['Achebe, C. (1994). Things fall apart. Anchor Books.', 'New York: Anchor Books.', '(Achebe 3)', '6 words','6.00 pages','3 sec','3.50 GPA','Statistics','Research gap','1,425.00 net'];
const now=new Date(2026,11,30);
for(const [i,id] of ids.entries())test(id+' form and example',()=>{
 const html=readFileSync('tools/'+id+'.html','utf8');
 assert.equal(html.split('id="calculator"')[1].match(/<label>/g).length,labels(id).length);
 for(const field of html.matchAll(/step="1" min="([^"]+)"/g))assert.ok(Number.isInteger(+field[1]));
 assert.ok(html.includes('data-tool="'+id+'"'));
 assert.ok(readFileSync('tools/tools.html','utf8').includes('/tools/'+id+'"'));
 const result=compute(id,sample(id,now),now).join('');
 assert.ok(result.includes(expected[i]),result);
});
test('reject invalid values and keep zero grades',()=>{
 assert.throws(()=>compute(ids[6],['4','3,5']));
 assert.throws(()=>compute(ids[9],['2','20','0','5']));
 assert.throws(()=>compute(ids[7],['2026-12-29','30','Study'],now));
 assert.throws(()=>compute(ids[0],[' ','A','2020','Book','Press']));
 assert.match(compute(ids[6],['4','3,0'])[0],/^0.00/);
 assert.match(compute(ids[3],["We’re well-read.\n\nCafé"])[0],/^3 words.*2 paragraphs/s);
});
