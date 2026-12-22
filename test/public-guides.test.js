import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as read } from 'node:fs';
const get = file => read(file,'utf8');
test('public sitemap covers static routes, unique metadata and working internal resources',()=>{
  const routes = JSON.parse(get('vercel.json')).rewrites.filter(r=>/^\/(guides|tools)\//.test(r.destination));
  const paths = new Map([['/','index.html'],...routes.map(r=>[r.source,r.destination.slice(1)])]);
  const titles = new Set(), descriptions = new Set();
  const sitemap = get('sitemap.xml');
  assert.equal(sitemap.match(/<loc>/g).length,paths.size);
  for (const [path,file] of paths) {
    const html = get(file);
    const url = 'https://www.janellewrites.it.com'+path;
    assert.ok(sitemap.includes('<loc>'+url+'</loc>'));
    assert.ok(html.includes('rel="canonical" href="'+url+'"'));
    titles.add(html.match(/<title>(.+?)<\/title>/)[1]);
    descriptions.add(html.match(/name="description" content="([^"]+)"/)[1]);
    JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
    if(path==='/') continue;
    assert.equal(html.match(/<h1>/g).length,1);
    if(!path.startsWith('/tools')) assert.match(html, /<img class="cover"/);
    for (const [,asset] of html.matchAll(/<img [^>]*src="\/([^"]+)"/g)) {
      assert.equal(read(asset).readUInt16BE(0),0xffd8);
    }
    if (path.startsWith('/blog/')) {
      assert.ok(get('guides/blog.html').includes('href="'+path+'"'));
      assert.doesNotMatch(html,/Water in a changing city|>undefined</);
    }
    for(const [,link] of html.matchAll(/href="(\/[^"]*)"/g)){
      const target = link.split('#')[0];
      if(!paths.has(target)) assert.ok(get(target.slice(1)).length);
    }
  }
  assert.equal(titles.size,paths.size);
  assert.equal(descriptions.size,paths.size);
});
