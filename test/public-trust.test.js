import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>readFileSync(f,'utf8');
const routes=new Map(JSON.parse(read('vercel.json')).rewrites.map(r=>[r.source,r.destination.slice(1)]));
routes.set('/','index.html');
test('every sitemap page links to the public policies and contact routes',()=>{
  for(const [,url] of read('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)){
    const html=read(routes.get(new URL(url).pathname));
    for(const path of ['/privacy-policy','/terms','/cookie-policy','/academic-integrity','/about','/contact'])
      assert.ok(html.includes('href="'+path+'"'),url+' missing '+path);
  }
});
test('policy, classroom and privacy contact anchors resolve',()=>{
  for(const path of ['/privacy-policy','/terms','/cookie-policy','/academic-integrity','/about','/contact','/tools']){
    const html=read(routes.get(path));
    for(const [,target,fragment] of html.matchAll(/href="([^"#]*)#([^"]+)"/g))
      assert.ok(read(routes.get(target||path)).includes('id="'+fragment+'"'),path+' missing '+fragment);
  }
  assert.match(read(routes.get('/contact')), /mailto:janellewrites979@gmail.com\?subject=Privacy/);
});
