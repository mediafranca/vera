// Synthetic, local-only PDF regression probe. It neither reads nor writes a corpus.
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { paperHtml, toPdf } from '../packages/server/src/paper.ts';
import { writeEditorialImage } from '../packages/core/src/markdown.ts';
const directory=process.env.VERA_IMAGE_PDF_OUTPUT??mkdtempSync(join(tmpdir(),'vera-image-pdf-'));
const blocks=[];
for(const layout of ['column','small','left','right','wide','bleed']){
 for(const caption of ['', 'Pie independiente']) for(const prose of [false,true]){
  const index=blocks.length;
  blocks.push({stableId:'block:probe-'+index,parent:null,position:index,
   content:'### '+layout+' · '+(caption?'con pie':'sin pie')+' · '+(prose?'con prosa':'sola')+'\n\n'+
    writeEditorialImage({src:'../assets/probe.svg',alt:'Rectángulo de prueba',layout,caption})+
    (prose?'\n\nEsta prosa acompaña a la imagen dentro del mismo bloque. '.repeat(3):'')});
 }
}
for(const layout of ['left','right','column','small','wide','bleed']) {
 blocks.push({stableId:'block:inline-'+layout,parent:null,position:blocks.length,content:'Prosa anterior conservada '+writeEditorialImage({src:'../assets/probe.svg',alt:'Imagen dentro del párrafo',layout,caption:'Pie inline '+layout})+' y prosa posterior que rodea la imagen. '.repeat(12)});
}
const html=paperHtml({title:'Prueba de composición editorial',blocks,assets:[{path:'../assets/probe.svg',url:'/media/probe',mediaType:'image/svg+xml'}]});
const server=createServer((req,res)=>{
 if(req.url==='/paper'){res.setHeader('content-type','text/html');res.end(html);return}
 if(req.url==='/media/probe'){res.setHeader('content-type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120"><rect width="400" height="120" fill="#285"/><circle cx="200" cy="60" r="36" fill="#fff"/></svg>');return}
 if(req.url.startsWith('/fonts/')){
   void fetch('http://127.0.0.1:4173'+req.url).then(async r=>{res.writeHead(r.status,{'content-type':r.headers.get('content-type')??'application/octet-stream'});res.end(Buffer.from(await r.arrayBuffer()))}).catch(()=>res.writeHead(404).end());return
 }
 res.writeHead(404).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const made=await toPdf(`http://127.0.0.1:${server.address().port}/paper`);
 assert.ok(!('error' in made),'error' in made?made.error:'');
 const target=join(directory,'image-compositions.pdf');writeFileSync(target,made.pdf,{mode:0o600});
 console.log(JSON.stringify({cases:blocks.length,pdf:target,bytes:made.pdf.length}));
}finally{await new Promise(r=>server.close(r))}
