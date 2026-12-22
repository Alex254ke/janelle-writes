import https from 'node:https';
import {lookup as resolveHost} from 'node:dns/promises';
import {isIP} from 'node:net';
import ipaddr from 'ipaddr.js';
import {Parser} from 'htmlparser2';

export function sourceURL(raw){
  const url=new URL(raw);
  if(url.protocol!=='https:'||url.port||url.username||url.password||isIP(url.hostname)||url.hostname.includes(':')||
    !url.hostname.includes('.')||url.href.length>2048||/(?:^|\.)(localhost|internal|local|home|arpa|onion)\.?$/i.test(url.hostname)||
    [...url.searchParams.keys()].some(k=>/token|password|secret|signature|credential|auth|^key$|^sig$/i.test(k)))throw Error();
  url.hash='';
  return url;
}
export function publicIP(ip){
  return isIP(ip)===4 && ipaddr.parse(ip).range()==='unicast' && !ip.startsWith('168.63.129.');
}
async function read(raw,signal,json=false,depth=0){
  const url=sourceURL(raw);
  if(depth>3||signal.aborted)throw Error();
  const ip=(await resolveHost(url.hostname,{family:4,all:true})).map(r=>r.address).find(publicIP);
  if(!ip)throw Error();
  // Connect only to the vetted address, preserving the original TLS name.
  const res=await new Promise((resolve,reject)=>{
    https.get(url,{signal,agent:false,family:4,lookup:(_,opts,cb)=>cb(null,ip,4),
      headers:{'User-Agent':'JanelleWritesCitation/1.0 (+https://www.janellewrites.it.com/tools)',Accept:json?'application/json':'text/html'}},resolve).on('error',reject);
  });
  if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){
    res.destroy();
    return read(new URL(res.headers.location,url),signal,json,depth+1);
  }
  if(res.statusCode!==200||!(json?/^application\/json/i:/^(text\/html|application\/xhtml\+xml)/i).test(res.headers['content-type']||'')){
    res.destroy();throw Error();
  }
  const chunks=[];let size=0;
  for await(const chunk of res){
    size+=chunk.length;
    if(size>1200000)throw Error();
    chunks.push(chunk);
    if(!json&&chunk.toString().toLowerCase().includes('</head>'))break;
  }
  return Buffer.concat(chunks).toString();
}
const clean=s=>String(s||'').replace(/\s+/g,' ').trim().slice(0,500);
const date=s=>clean(s).match(/^(?:\d{4})(?:-\d\d-\d\d)?/)?.[0]||'';
export function page(html,url){
  const meta=new Map(),authors=[],blocks=[];
  let tag='',title='',script='';
  new Parser({
    onopentag(name,a){
      tag=name;
      if(name==='script'&&a.type==='application/ld+json'){tag='json';script='';}
      if(name!=='meta'||!a.content)return;
      const k=(a.name||a.property||'').toLowerCase();
      if(k==='citation_author')authors.push(clean(a.content));
      if(!meta.has(k))meta.set(k,clean(a.content));
    },
    ontext(t){if(tag==='title')title+=t;if(tag==='json')script+=t;},
    onclosetag(name){
      if(name==='script'&&tag==='json'){
        try{const data=JSON.parse(script);blocks.push(...[data].flatMap(x=>x?.['@graph']||x).flat().slice(0,100));}catch{}
      }
      tag='';
    }
  }).end(html);
  const item=blocks.find(x=>/Article|Posting|WebPage/.test(x?.['@type']))||{};
  const journal=meta.get('citation_journal_title');
  const names=authors.length?authors:[item.author||meta.get('author')].flat().map(a=>typeof a==='string'?a:a?.familyName?[a.familyName,a.givenName].filter(Boolean).join(', '):a?.['@type']==='Organization'&&a.name?'='+a.name:a?.name);
  const name=clean(meta.get('citation_title')||item.headline||meta.get('og:title')||title||item.name);
  if(!name||/just a moment|access denied|robot check|captcha|attention required|human verification/i.test(name))throw Error();
  return {url,title:name,authors:names.map(clean).filter(Boolean).slice(0,100).join('\n'),
    date:date(meta.get('citation_publication_date')||item.datePublished||meta.get('article:published_time')||meta.get('date')),
    site:clean(journal||meta.get('og:site_name')||item.publisher?.name),kind:journal?'journal':'web',
    volume:meta.get('citation_volume'),issue:meta.get('citation_issue'),pages:[meta.get('citation_firstpage'),meta.get('citation_lastpage')].filter(Boolean).join('–'),doi:meta.get('citation_doi')};
}
async function crossref(doi,signal){
  const {message:m}=JSON.parse(await read('https://api.crossref.org/works/'+encodeURIComponent(doi),signal,true));
  if(m.type!=='journal-article'||!m.title?.[0]||m.DOI.toLowerCase()!==doi.toLowerCase())throw Error();
  return {kind:'journal',title:clean(m.title[0].replace(/<[^>]*>/g,'')),url:'https://doi.org/'+m.DOI,
    authors:(m.author||[]).slice(0,100).map(a=>clean(a.name||[a.family,a.given].filter(Boolean).join(', '))).join('\n'),
    date:date(m.published?.['date-parts']?.[0]?.[0]),site:clean(m['container-title']?.[0]),volume:clean(m.volume),issue:clean(m.issue),
    pages:clean(m.page||(m['article-number']?'Article '+m['article-number']:''))};
}
export function articleKey({hostname,pathname}){
  const pmc=/^\/(?:pmc\/)?articles\/(PMC\d+)(?:\/|$)/i.exec(pathname);
  if(pmc&&['pmc.ncbi.nlm.nih.gov','www.ncbi.nlm.nih.gov'].includes(hostname))
    return {field:'pmcid',id:pmc[1].toUpperCase()};
  const med=/^\/(?:pubmed\/)?(\d+)\/?$/.exec(pathname);
  if(med&&(hostname==='pubmed.ncbi.nlm.nih.gov'||(hostname==='www.ncbi.nlm.nih.gov'&&pathname.startsWith('/pubmed/'))))
    return {field:'pmid',id:med[1]};
  const pii=/^\/science\/article\/(?:abs\/)?pii\/([A-Z0-9]{10,25})\/?$/i.exec(pathname);
  if(pii&&['www.sciencedirect.com','sciencedirect.com'].includes(hostname))
    return {field:'pii',id:pii[1]};
}
async function indexedArticle({field,id},url,signal){
  if(field==='pii'){
    const endpoint='https://api.crossref.org/works?rows=2&filter=alternative-id:'+id;
    const {message:m}=JSON.parse(await read(endpoint,signal,true));
    const item=m.items[0];
    if(m['total-results']===1&&item?.['alternative-id']?.includes(id)&&item.DOI)
      return crossref(item.DOI,signal);
    return;
  }
  const query=field==='pmcid'?'PMCID:'+id:'EXT_ID:'+id+' AND SRC:MED';
  const endpoint='https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=1&query=';
  const data=JSON.parse(await read(endpoint+encodeURIComponent(query),signal,true));
  const a=data.resultList.result[0];
  if(data.hitCount!==1||String(a?.[field])!==id)return;
  const doi=/^10\.\d{4,9}\/\S+$/.test(a.doi)?a.doi:'';
  if(doi){
    try{
      const journal=await crossref(doi,AbortSignal.any([signal,AbortSignal.timeout(3000)]));
      journal.pages ||= clean(a.pageInfo);
      return journal;
    }catch{/* Use the matched record if Crossref is unavailable. */}
  }
  const j=a.journalInfo;
  if(!a.title||!j?.journal?.title)return;
  const authors=(a.authorList?.author||[]).slice(0,100).map(p=>p.collectiveName?'='+clean(p.collectiveName):
    [clean(p.lastName),clean(p.firstName)].filter(Boolean).join(', ')).filter(Boolean).join('\n');
  return {kind:'journal',url:doi?'https://doi.org/'+doi:url,title:clean(a.title),authors,
    date:date(a.pubYear),site:clean(j.journal.title),volume:clean(j.volume),issue:clean(j.issue),pages:clean(a.pageInfo)};
}
export async function lookup(input,signal){
  const raw=input.trim().replace(/^doi:\s*/i,'');
  const bare=/^10\.\d{4,9}\/\S+$/i.test(raw);
  const u=sourceURL(bare?'https://doi.org/'+raw:raw.includes('://')?raw:'https://'+raw);
  const doi=decodeURIComponent(u.pathname).match(/(?:^|\/)(10\.\d{4,9}\/\S+)$/i)?.[1];
  if(doi)try{return await crossref(doi,signal)}catch{}
  const key=articleKey(u);
  if(key)try{
    const record=await indexedArticle(key,u.href,AbortSignal.any([signal,AbortSignal.timeout(6500)]));
    if(record)return record;
  }catch{/* Fall back to the original public page. */}
  if(['arxiv.org','www.arxiv.org'].includes(u.hostname))
    u.pathname=u.pathname.replace(/^\/pdf\/((?:[a-z.-]+\/)?\d+(?:\.\d+)?(?:v\d+)?)(?:\.pdf)?$/i,'/abs/$1');
  const data=page(await read(u,signal),u.href);
  if(data.doi&&data.doi!==doi)try{return await crossref(data.doi,signal)}catch{}
  return data;
}
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))return res.status(405).end();
  const input=req.body?.url;
  if(typeof input!=='string'||input.length>2048||!input.trim())return res.status(400).json({error:'Enter a public HTTPS link or DOI.'});
  const controller=new AbortController();
  let timer;
  try{
    const data=await Promise.race([lookup(input,controller.signal),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error())},8500)})]);
    return res.status(200).json(data);
  }catch{return res.status(422).json({error:'Could not read this source. Try a public HTTPS article page or DOI, or enter details below.'})}
  finally{clearTimeout(timer)}
}
