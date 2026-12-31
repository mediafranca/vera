// Integration probe: real outliner and styles in an isolated headless browser.
// No production server, credentials or corpus are used.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url).pathname;
const page = {
  id:'page:probe', title:'Lectura y estructura', visibility:'private', createdAt:1,
  originCreatedAt:null,lastEditedAt:1, properties:[], blockProperties:{},domains:{},
  blocks:[
    {stableId:'block:root',parent:null,position:0,content:'Raíz del árbol'},
    {stableId:'block:prose',parent:'block:root',position:0,content:'Lectura continua. '.repeat(100)},
    {stableId:'block:table',parent:'block:root',position:1,content:'| Columna A | Columna B |\n| --- | --- |\n| Dato | Valor |'},
    {stableId:'block:last',parent:'block:root',position:2,content:'Continuidad después del medio.'},
    {stableId:'block:image',parent:'block:root',position:3,content:'![Imagen de prueba](/probe.svg)'},
  ],
  assets:[{path:'/probe.svg',url:'/probe.svg',mediaType:'image/svg+xml'}],blockRefs:[],folded:[],spokenOrigins:[],authorship:{},backlinks:[],references:[],crossingsIn:[],crossingsOut:[],
  glosses:{'block:prose':{content:'Glosa lateral de lectura.',createdAt:1,updatedAt:1},'block:table':{content:'Glosa del medio.',createdAt:1,updatedAt:1}},
};
const entry = `
import {renderOutliner} from './packages/web/src/outliner.ts';
import {openAttachmentDialog} from './packages/web/src/attachment-dialog.ts';
import {api} from './packages/web/src/api.ts';
import {openMediaDetails} from './packages/web/src/media-dialog.ts';
window.testAsset=()=>openMediaDetails({url:'/probe.svg',path:'/probe.svg',mediaType:'image/svg+xml',usages:[]});
const page=${JSON.stringify(page)};
window.mount=()=>renderOutliner(document.querySelector('#text'),structuredClone(page),{onOpen(){},onNavigate(){},onReload(){},onChanged(){}});
window.mount();
const previewRole = new URLSearchParams(location.search).get('preview');
if (previewRole) requestAnimationFrame(() => {
  if(previewRole==='asset'){window.testAsset();return;}
  document.querySelector('[data-id="block:image"] .image-layout-edit').click();
  const dialog = document.querySelector('dialog.image-layout-dialog');
  dialog.querySelector('input[value="'+previewRole+'"]').click();
  dialog.querySelector('input[aria-label="Mostrar pie de foto"]').click();
  const areas=dialog.querySelectorAll('textarea');areas[areas.length-1].value='Pie de foto independiente de la disposición.';
  areas[areas.length-1].dispatchEvent(new Event('input'));
});
window.setImageSource=content=>{page.blocks.find(b=>b.stableId==='block:image').content=content;window.mount()};
window.lastEdit=null; api.submit=async change=>{window.lastEdit=change;if(change.kind==='edit_block'){const b=page.blocks.find(b=>b.stableId===change.block);if(b)b.content=change.content}return {status:'accepted',subjectId:'block:image'}};
window.testLibrary=async(imagesOnly=false)=>{
  api.media=async()=>[{path:'../assets/existente.png',url:'/test.png',mediaType:'image/png',hash:'test',byteSize:10,originalName:'Existente.png',createdAt:1,usages:[]},{path:'../assets/audio.mp3',url:'/audio.mp3',mediaType:'audio/mpeg',hash:'audio',byteSize:10,originalName:'Audio.mp3',createdAt:1,usages:[]}];
  return new Promise(resolve=>openAttachmentDialog({imagesOnly,select:async asset=>{resolve(asset.path);return true},upload:async()=>true,close(){}}));
};
`;
const bundled = await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser'});
const js=bundled.outputFiles[0].text;
const css=readFileSync(join(root,'packages/web/src/styles.css'),'utf8').replace(/^@import.*$/gm,'');
let settle;
const finished=new Promise(r=>settle=r);
const harness=`<!doctype html><html><body><iframe id="frame" style="border:0;width:1920px;height:1000px"></iframe><script>
const frame=document.querySelector('iframe'); frame.src='/frame';
const wait=()=>new Promise(r=>setTimeout(r,180));
frame.onload=async()=>{try{
 const w=frame.contentWindow,d=w.document; while(!w.mount) await wait(); await wait();
 const q=s=>d.querySelector(s),rect=e=>e.getBoundingClientRect();
 const rows=()=>[...d.querySelectorAll('.blocks > .block')];
 const measurements=[];
 for(let cycle=0;cycle<3;cycle++) for(const width of [1920,1366,1024,390]){
   frame.style.width=width+'px'; await wait();
   const rr=rows().map(rect); const source=rect(q('[data-id="block:prose"] .body-text > p'));
   if(rr.some(r=>Math.abs(r.left-rr[0].left)>1)) throw Error('Independent row centring at '+width);
   const table=q('[data-id="block:table"]');
   if(table.dataset.glossMode!=='compact') throw Error('Wide media gloss must float');
   const pro=q('[data-id="block:prose"]');
   if(width===1920 && pro.dataset.glossMode!=='margin') throw Error('Missing lateral gloss');
   if(width===390 && pro.dataset.glossMode!=='compact') throw Error('Missing compact gloss');
   const before=rows().map(r=>({x:rect(r).left,y:rect(r).top,h:rect(r).height}));
   const toggle=table.querySelector('.gloss-toggle'); toggle.click(); await wait();
   const panel=table.querySelector('.block-gloss'),p=rect(panel);
   if(w.getComputedStyle(panel).position!=='fixed') throw Error('Gloss entered normal flow');
   if(p.left<0||p.right>width+1) throw Error('Popup out of viewport');
   const after=rows().map(r=>({x:rect(r).left,y:rect(r).top,h:rect(r).height}));
   if(JSON.stringify(before)!==JSON.stringify(after)) throw Error('Disclosure displaced outline');
   toggle.click(); await wait();
   measurements.push({cycle,width,mode:pro.dataset.glossMode,paragraphWidth:source.width,origin:rr[0].left});
 }
 frame.style.width='1920px'; await wait();
 const root=q('#vera-root'); root.dataset.layout='split'; await wait();
 if(q('[data-id="block:prose"]').dataset.glossMode!=='compact') throw Error('Split gloss must float');
 root.dataset.layout='text_only'; await wait();
 if(q('[data-id="block:prose"]').dataset.glossMode!=='margin') throw Error('Return to wide did not restore margin');
 const image=q('[data-id="block:image"] .editorial-image');
 if(!image) throw Error('Image figure missing');
 const body=q('[data-id="block:image"] .body');
 if(Math.abs(rect(image).left-(rect(body).left+parseFloat(w.getComputedStyle(body).paddingLeft)))>1) throw Error('Image not left aligned');
 for(const role of ['left','right']) {
   image.className='editorial-image image-layout-'+role;
   const style=w.getComputedStyle(image);
   if(parseFloat(role==='left'?style.marginRight:style.marginLeft)<19) throw Error('Float gutter overwritten: '+role);
 }
 image.className='editorial-image image-layout-column';
 image.querySelector('.image-layout-edit').click(); await wait();
 const dialog=q('dialog.image-layout-dialog[open]'); if(!dialog) throw Error('Image pencil failed');
 dialog.querySelector('input[value="wide"]').click();
 dialog.querySelector('input[aria-label="Mostrar pie de foto"]').click();
 const areas=dialog.querySelectorAll('textarea'); areas[areas.length-1].value='Pie de prueba';
 dialog.querySelector('form').requestSubmit(); await wait();
 if(!w.lastEdit?.content?.includes('vera-layout:wide|Pie de prueba')) throw Error('Image layout/caption did not save');
 const chosen=w.testLibrary(); await wait();
 const button=[...d.querySelectorAll('.attachment-library button')].find(b=>b.textContent==='Existente.png');
 if(!button) throw Error('Existing library file missing'); button.click();
 if(await chosen!=='../assets/existente.png') throw Error('Wrong library identity');
 await wait();
 const imageChosen=w.testLibrary(true);await wait();
 if([...d.querySelectorAll('.attachment-library button')].some(b=>b.textContent==='Audio.mp3'))throw Error('Image shortcut exposed audio');
 if(d.querySelector('.attachment-dialog input[type="file"]').accept!=='image/*')throw Error('Image upload filter missing');
 [...d.querySelectorAll('.attachment-library button')].find(b=>b.textContent==='Existente.png').click();
 await imageChosen;await wait();

 frame.style.width='1366px';frame.style.height='768px';await wait();
 q('[data-id="block:image"] .editorial-image img').click();await wait();
 if(q('[data-id="block:image"] textarea.editor'))throw Error('File preview also opened source editor');
 const assetDialog=q('dialog.media-metadata[open]');
 if(rect(assetDialog).height>744||rect(assetDialog).bottom>768)throw Error('Asset modal exceeds viewport');
 if(rect(assetDialog.querySelector('.media-metadata-actions')).bottom>768)throw Error('Asset actions outside viewport');
 const description=assetDialog.querySelector('textarea');description.value='Descripción sin guardar';
 const compose=[...assetDialog.querySelectorAll('button')].find(b=>b.textContent==='Componer imagen');
 if(!compose)throw Error('Asset has no route to image layout');compose.click();await wait();
 const layout=q('dialog.image-layout-dialog[open]');if(!layout)throw Error('Asset composition route failed');
 layout.close();await wait();if(description.value!=='Descripción sin guardar')throw Error('Metadata draft lost');
 assetDialog.close();frame.style.width='1920px';frame.style.height='1000px';await wait();
 // Exercise the actual command editor, not only the standalone chooser.
 w.mount();await wait();
 q('[data-id="block:last"] .body').click();await wait();
 const editor=q('[data-id="block:last"] textarea.editor');if(!editor)throw Error('Editor did not open');
 editor.value+=' /';editor.setSelectionRange(editor.value.length,editor.value.length);editor.dispatchEvent(new w.Event('input',{bubbles:true}));await wait();
 editor.value+='ins';editor.setSelectionRange(editor.value.length,editor.value.length);editor.dispatchEvent(new w.Event('input',{bubbles:true}));await wait();
 const option=[...d.querySelectorAll('.complete-item')].find(b=>b.textContent.includes('insertar'));
 if(!option)throw Error('Insert command missing');option.dispatchEvent(new w.MouseEvent('mousedown',{bubbles:true,cancelable:true}));await wait();
 const draftKey='vera.editing-draft:block:last';
 if((w.localStorage.getItem(draftKey)??'').includes('/ins'))throw Error('Consumed command draft survived');
 const chosenFile=[...d.querySelectorAll('.attachment-library button')].find(b=>b.textContent==='Existente.png');
 chosenFile.click();await wait();
 if(w.localStorage.getItem(draftKey)!==null)throw Error('Confirmed insertion left a stale draft');
 editor.blur();await wait();
 if(!q('[data-id="block:last"] .image-layout-edit'))throw Error('Inserted image has no layout pencil after leaving editor');
 w.mount();await wait();
 q('[data-id="block:last"] .body').click();await wait();
 if(q('.draft-conflict'))throw Error('Insertion reopened as a draft conflict');
 q('[data-id="block:last"] textarea.editor').blur();await wait();
 w.setImageSource('Voy a probar cómo es ![Imagen de prueba](/probe.svg) y sigo escribiendo.');await wait();
 const inlineImage=q('[data-id="block:image"] .image-layout-edit');if(!inlineImage)throw Error('Inline image has no pencil');
 inlineImage.click();await wait();
 const inlineDialog=q('dialog.image-layout-dialog[open]');inlineDialog.querySelector('input[value="left"]').click();
 inlineDialog.querySelector('form').requestSubmit();await wait();
 const inlineSaved=w.lastEdit.content;
 if(!inlineSaved.startsWith('Voy a probar cómo es ![')||!inlineSaved.endsWith(' y sigo escribiendo.')||inlineSaved.includes('\\n'))throw Error('Inline composition changed paragraph structure');
 w.setImageSource(inlineSaved);await wait();
 const floating=q('[data-id="block:image"] p > .image-in-paragraph');
 if(!floating||w.getComputedStyle(floating).float!=='left')throw Error('Image does not float inside paragraph');
 floating.querySelector('img').click();await wait();
 const inlineAsset=q('dialog.media-metadata[open]');
 if([...inlineAsset.querySelectorAll('a')].some(a=>a.textContent==='Abrir aparte'))throw Error('Removed external open action remains');
 const inlineCompose=[...inlineAsset.querySelectorAll('button')].find(b=>b.textContent==='Componer imagen');if(!inlineCompose)throw Error('Inline asset lacks composition control');
 inlineCompose.click();await wait();q('dialog.image-layout-dialog[open]').close();inlineAsset.close();await wait();
 w.setImageSource(inlineSaved.replace('vera-layout:left', 'vera-layout:bleed'));await wait();
 const bleed=q('[data-id="block:image"] p > .image-in-paragraph');
 if(rect(bleed).width<=rect(bleed.parentElement).width+10)throw Error('Inline page-wide image stayed constrained to prose width');
 const compositions=[];
 for(const layout of ['column','small','left','right','wide','bleed']) for(const caption of [false,true]) for(const prose of [false,true]){
   const initial='![Imagen de prueba](/probe.svg)';
   w.setImageSource(prose?'Antes **de la imagen**.\\n\\n'+initial+'\\n\\nDespués [[del dibujo]].':initial);await wait();
   const image=q('[data-id="block:image"] .editorial-image');
   image.querySelector('.image-layout-edit').click();await wait();
   const dialog=q('dialog.image-layout-dialog[open]');
   dialog.querySelector('input[value="'+layout+'"]').click();
   const sample=dialog.querySelector('input[aria-label="Vista previa con texto de muestra"]');
   if(sample.checked!==prose)sample.click();
   if(dialog.querySelector('.image-layout-sample-text').hidden===prose)throw Error('Text preview toggle failed');
   const captionToggle=dialog.querySelector('input[aria-label="Mostrar pie de foto"]');
   if(captionToggle.checked!==caption)captionToggle.click();
   const areas=dialog.querySelectorAll('textarea');areas[areas.length-1].value='Pie elegido';
   w.lastEdit=null;dialog.querySelector('form').requestSubmit();await wait();
   const saved=w.lastEdit?.content??'';
   if(saved.includes('Este texto es sólo una muestra'))throw Error('Sample prose leaked into source');
   if(caption!==saved.includes('|Pie elegido'))throw Error('Caption is not independent');
   if(prose&&(!saved.startsWith('Antes **de la imagen**.')||!saved.endsWith('Después [[del dibujo]].')))throw Error('Surrounding prose changed');
   w.setImageSource(saved);await wait();
   const rendered=q('[data-id="block:image"] .editorial-image');
   if(!rendered.classList.contains('image-layout-'+layout))throw Error('Persisted role not rendered');
   if(!!rendered.querySelector('figcaption')!==caption)throw Error('Rendered caption incorrect');
   const box=rect(rendered),body=q('[data-id="block:image"] .body'),bodyBox=rect(body);
   const left=bodyBox.left+parseFloat(w.getComputedStyle(body).paddingLeft);
   if(layout==='column'&&Math.abs(box.width-720)>1)throw Error('Column image differs from paragraph width');
   if(layout==='small'&&(Math.abs(box.width-360)>1||Math.abs(box.left-left-180)>1))throw Error('Small image not centred within reading measure');
   const st=w.getComputedStyle(rendered);
   if(parseFloat(st.marginTop)<20||parseFloat(st.marginBottom)<20)throw Error('Vertical breathing space lost');
   compositions.push({layout,caption,prose,width:box.width});
 }
 await fetch('/result',{method:'POST',body:JSON.stringify({ok:true,measurements,compositions})});
}catch(e){await fetch('/result',{method:'POST',body:JSON.stringify({ok:false,error:String(e),stack:e.stack})})}};
</script></body></html>`;
const server=createServer((req,res)=>{
 if(req.url==='/result'){let b='';req.on('data',c=>b+=c);req.on('end',()=>{res.end('ok');settle(JSON.parse(b))});return}
 if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');res.end(js);return}
 if(req.url==='/styles.css'){res.setHeader('content-type','text/css');res.end(css);return}
 if(req.url==='/probe.svg'){res.setHeader('content-type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120"><rect width="400" height="120" fill="#285"/></svg>');return}
 if(req.url.startsWith('/frame')){res.setHeader('content-type','text/html');res.end(`<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles.css"><style>:root{--content-width:45rem;--text-size:16px;--line-height:1.55;--bg:#fff;--bg-raised:#fafafa;--text:#222;--text-dim:#666;--accent:#17634d;--rule:#ddd}#vera-root{height:100vh}#text{min-width:0}</style><div id="vera-root" data-layout="text_only"><main id="text"></main></div><script type="module" src="/bundle.js"></script>`);return}
 res.setHeader('content-type','text/html');res.end(harness);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=mkdtempSync(join(tmpdir(),'vera-reading-browser-'));
const browser=spawn(process.env.CHROME_PATH??'/usr/bin/google-chrome',['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,'--window-size=2000,1200',`http://127.0.0.1:${server.address().port}/`],{stdio:'ignore'});
let timeout;
try{
 const result=await Promise.race([finished,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Browser probe timed out')),90000)})]);
 console.log(JSON.stringify(result,null,2));assert.equal(result.ok,true,result.error);
 if (process.env.VERA_READING_SCREENSHOT) {
   const shotProfile = mkdtempSync(join(tmpdir(), 'vera-reading-shot-'));
   try {
     const shot = spawn(process.env.CHROME_PATH??'/usr/bin/google-chrome', [
       '--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
       `--user-data-dir=${shotProfile}`, `--window-size=${process.env.VERA_READING_WINDOW??'1920,1600'}`, '--virtual-time-budget=2500',
       `--screenshot=${process.env.VERA_READING_SCREENSHOT}`,
       `http://127.0.0.1:${server.address().port}/frame${process.env.VERA_READING_PREVIEW ? '?preview='+process.env.VERA_READING_PREVIEW : ''}`,
     ], {stdio:'ignore'});
     await new Promise((resolve,reject)=>{shot.once('exit',code=>code===0?resolve():reject(Error('Screenshot failed')));shot.once('error',reject)});
   } finally { rmSync(shotProfile,{recursive:true,force:true,maxRetries:10,retryDelay:100}); }
 }

} finally {
 clearTimeout(timeout);const exited=new Promise(r=>browser.once('exit',r));browser.kill('SIGKILL');await exited;
 await new Promise(r=>server.close(r));rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
