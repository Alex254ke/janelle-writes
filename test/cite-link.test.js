import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceURL,publicIP,page} from '../api/citation.js';
import {format} from '../assets/cite-link.js';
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
