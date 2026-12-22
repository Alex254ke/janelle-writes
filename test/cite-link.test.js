import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceURL,publicIP,page,articleKey,lookup} from '../api/citation.js';
import https from 'node:https';
import {Readable} from 'node:stream';
import {format} from '../assets/cite-link.js';
test('article identifiers are scoped to known hosts and paths',()=>{
  const key=url=>articleKey(sourceURL('https://'+url));
  assert.deepEqual(key('pubmed.ncbi.nlm.nih.gov/32167524/'),{field:'pmid',id:'32167524'});
  assert.deepEqual(key('www.sciencedirect.com/science/article/pii/S0140673620301835'),{field:'pii',id:'S0140673620301835'});
  assert.equal(key('example.org/articles/PMC3649175/'),undefined);
  assert.equal(key('pmc.ncbi.nlm.nih.gov/articles/PMC3649175other/'),undefined);
});
test('PMC article resolves via exact ID, with a journal fallback and no unrelated match',async t=>{
  const dns=await import('node:dns/promises');
  const {syncBuiltinESMExports}=await import('node:module');
  t.mock.method(dns.default,'lookup',async()=>[{address:'8.8.8.8'}]);
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()});
  const url='https://pmc.ncbi.nlm.nih.gov/articles/PMC3649175/';
  const article={pmcid:'PMC3649175',doi:'10.1155/2013/698940',title:'A review',pubYear:'2013',journalInfo:{journal:{title:'International Journal of Hypertension'}}};
  let available=true;
  t.mock.method(https,'get',(u,opts,done)=>{
    const record=u.hostname==='www.ebi.ac.uk'&&u.searchParams.get('query')==='PMCID:PMC3649175'
      ?{hitCount:1,resultList:{result:[article]}}
      :available&&u.hostname==='api.crossref.org'?{message:{type:'journal-article',title:['A review'],DOI:article.doi,'article-number':'698940'}}:null;
    const r=Readable.from([Buffer.from(JSON.stringify(record))]);
    done(Object.assign(r,{statusCode:record?200:403,headers:{'content-type':'application/json'}}));
    return r;
  });
  const find=()=>lookup(url,new AbortController().signal);
  assert.equal((await find()).pages,'Article 698940');
  available=false;
  assert.equal((await find()).site,article.journalInfo.journal.title);
  article.pmcid='PMC9999';
  await assert.rejects(find);
});
test('link lookup only accepts public HTTPS targets',()=>{
 for(const url of ['file:///a','http://example.org','https://127.1','https://[::1]','https://user:pass@example.org','https://example.org:8000','https://example.org/?token=a'])assert.throws(()=>sourceURL(url));
 for(const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','100.64.0.1','192.168.0.1','::1'])assert.equal(publicIP(ip),false);
 assert.ok(publicIP('8.8.8.8'));
});
test('structured web metadata handles organisations, entities and missing dates',()=>{
 const d=page('<title>Notes &amp; sources</title><script type="application/ld+json">{"@type":"Article","author":{"@type":"Organization","name":"Test Library"}}</script>','https://example.org/');
 assert.equal(d.title,'Notes & sources');
 assert.equal(format('apa',d).map(x=>x[0]).join(''),'Test Library. (n.d.). Notes & sources. example.org. https://example.org/\n\nIn text: (Test Library, n.d.)');
 assert.throws(()=>page('<title>Access denied</title>',d.url));
});
test('citation meta tags produce distinct APA, MLA and Harvard references',()=>{
 const d=page('<meta name="citation_author" content="Jones, Amy"><meta name="citation_author" content="Jo Lee"><meta name="citation_title" content="A study"><meta name="citation_journal_title" content="Journal"><meta name="citation_publication_date" content="2025"><meta name="citation_volume" content="4">','https://example.org/');
 const ref=id=>format(id,d).map(x=>x[0]).join('');
 assert.match(ref('apa'),/Jones, A., & Lee, J. \(2025\)/);
 assert.match(ref('harvard'),/Jones and Lee, 2025/);
 assert.match(ref('mla'),/Jones, Amy, and Jo Lee. “A study.” Journal, vol. 4, 2025/);
});
