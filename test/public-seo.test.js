import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Parser} from 'htmlparser2';

const read=file=>readFileSync(file,'utf8');
const origin='https://www.janellewrites.it.com';
const routes=new Map(JSON.parse(read('vercel.json')).rewrites.map(r=>[r.source,r.destination.slice(1)]));
const urls=[...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);

test('public sitemap has unique metadata and reachable canonical URLs',async()=>{
  const graph=new Map(),titles=new Set(),descriptions=new Set(),linkedTools=new Set();
  for(const url of urls){
    const path=new URL(url).pathname;
    const file=path==='/'?'index.html':routes.get(path);
    assert.ok(file,url);
    const response=process.env.CHECK_LIVE_SEO==='1'?await fetch(url,{redirect:'manual'}):null;
    if(response){
      assert.equal(response.status,200,url);
      assert.doesNotMatch(response.headers.get('x-robots-tag')||'',/noindex/i);
    }
    const html=response?await response.text():read(file);
    const links=new Set();
    let canonical,description,title='',inTitle=false,h1=0,schemas=0,json=null;
    new Parser({
      onopentag(tag,a){
        if(tag==='title')inTitle=true;
        if(tag==='h1')h1++;
        if(tag==='link'&&a.rel==='canonical')canonical=a.href;
        if(tag==='meta'&&a.name==='description')description=a.content;
        if(tag==='meta'&&['robots','googlebot'].includes(a.name))assert.doesNotMatch(a.content,/noindex/i,url);
        if(tag==='script'&&a.type==='application/ld+json')json='';
        if(tag==='a'&&a.href?.startsWith('/')){
          const target=new URL(a.href,origin).pathname;
          if(/^\/(tools|blog|services)(\/|$)/.test(target))assert.ok(urls.includes(origin+target),url+' -> '+target);
          if(file.startsWith('guides/'))linkedTools.add(target);
          links.add(target);
        }
      },
      ontext(s){if(inTitle)title+=s;if(json!==null)json+=s},
      onclosetag(tag){
        if(tag==='title')inTitle=false;
        if(tag==='script'&&json!==null){JSON.parse(json);schemas++;json=null}
      }
    }).end(html);
    assert.equal(canonical,url);
    assert.ok(h1&&schemas,'Missing heading or schema: '+url);
    assert.ok(title&&!titles.has(title),'Missing or repeated title: '+url);
    assert.ok(description&&!descriptions.has(description),'Missing or repeated description: '+url);
    titles.add(title);descriptions.add(description);graph.set(path,links);
  }
  const seen=new Set(['/']);
  for(const path of seen)for(const next of graph.get(path)||[])seen.add(next);
  for(const path of graph.keys()){
    assert.ok(seen.has(path),'Unreachable: '+path);
    if(path.startsWith('/tools/'))assert.ok(linkedTools.has(path),'No guide links to '+path);
  }
});
