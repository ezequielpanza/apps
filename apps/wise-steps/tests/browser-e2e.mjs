import {chromium} from 'playwright-core';
import {fileURLToPath} from 'node:url';
const executablePath=process.env.CHROMIUM_PATH;
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,extname} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url)).replace(/\/$/,'');
const {handle,digest}=await import(root+'/server/core.js');
const raw=new DatabaseSync(':memory:');
for(const f of ['schema.sql','auth-schema.sql'])raw.exec(readFileSync(join(root,f),'utf8'));
raw.exec("INSERT INTO users(email,role) VALUES ('test@example.test','owner')");
const session='synthetic-test-session'; const hash=await digest(session);
raw.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(hash,'test@example.test',Math.floor(Date.now()/1000)+86400,Math.floor(Date.now()/1000));
class St{constructor(sql,args=[]){this.sql=sql;this.args=args}bind(...a){return new St(this.sql,a)}async first(){return raw.prepare(this.sql).get(...this.args)||null}async all(){return {results:raw.prepare(this.sql).all(...this.args)}}async run(){return {meta:{changes:raw.prepare(this.sql).run(...this.args).changes}}}}
const db={prepare:s=>new St(s),async batch(ss){raw.exec('BEGIN');try{for(const s of ss)await s.run();raw.exec('COMMIT')}catch(e){raw.exec('ROLLBACK');throw e}}};
raw.prepare('INSERT INTO tasks VALUES(?,?,?,?,?)').run('p',null,2,JSON.stringify({ID:'p',Nombre:'Proyecto ficticio',Padre:'',Etapa:'Por Hacer',Prioridad:'Media',Notas:'original\nsegunda'}),1);
let legacy=true,googleRequests=0;
const oldSW=`const C='wise-steps-shell-v31';self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/app.js'])).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.method==='GET'&&!new URL(e.request.url).pathname.startsWith('/api/'))e.respondWith(caches.match(e.request).then(c=>c||fetch(e.request)))});`;
const server=createServer(async(req,res)=>{
 try{
  const url='http://localhost:8976'+req.url, p=new URL(url).pathname;
  if(p==='/__test/login'){res.setHeader('Set-Cookie','__Host-wise_session='+session+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400');res.end('ok');return}
  if(p.startsWith('/api/')){
   const chunks=[];for await(const c of req)chunks.push(c);
   const request=new Request(url,{method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
   const out=await handle(request,{WISE_DB:db});res.statusCode=out.status;
   for(const [k,v] of out.headers)if(k!=='set-cookie')res.setHeader(k,v);
   if(out.headers.getSetCookie().length)res.setHeader('Set-Cookie',out.headers.getSetCookie());
   res.end(Buffer.from(await out.arrayBuffer()));return;
  }
  if(legacy&&['/','/index.html','/app.js','/sw.js'].includes(p)){
   res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':'text/html');
   res.end(p==='/sw.js'?oldSW:p==='/app.js'?'document.body.dataset.legacy="yes"':'<!doctype html><title>Legacy</title><body>Legacy Sheets<script src="/app.js"></script><script>navigator.serviceWorker.register("/sw.js")</script></body>');return;
  }
  const f=join(root,p==='/'?'index.html':p.slice(1));if(!f.startsWith(root))throw Error();
  res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'})[extname(f)]||'application/octet-stream');
  res.setHeader('Cache-Control','no-cache');res.end(readFileSync(f));
 }catch(e){res.statusCode=500;res.end('test server error')}
});
await new Promise(r=>server.listen(8976,r));
const profile=mkdtempSync(join(tmpdir(),'wise-profile-'));
let context;
async function open(){
 context=await chromium.launchPersistentContext(profile,{executablePath,headless:true,args:['--no-sandbox']});
 context.on('request',r=>{if(/google\.com|googleapis\.com/.test(r.url()))googleRequests++});
 return context.newPage();
}
try{
 let page=await open();await page.goto('http://localhost:8976/__test/login');await page.goto('http://localhost:8976/');
 await page.evaluate(()=>navigator.serviceWorker.ready);
 legacy=false;await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update()});
 await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated');
 await page.reload();await page.getByText('Proyecto ficticio',{exact:true}).first().waitFor();
 console.log('legacy upgrade + authorized D1 startup: PASS');
 await page.reload();await page.getByText('Proyecto ficticio',{exact:true}).first().waitFor();
 await context.close();page=await open();await page.goto('http://localhost:8976/');
 await page.getByText('Proyecto ficticio',{exact:true}).first().waitFor();
 console.log('reload + close/reopen persistent session: PASS');
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');
 await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.locator('#settings').click();await page.locator('#addPasskey').click();
 await page.getByText(/Passkey registrada|Passkey ·/).first().waitFor({timeout:15000});
 console.log('passkey registration: PASS');
 await page.locator('#googleDisconnect').click();await page.getByText('Iniciá sesión',{exact:true}).waitFor();
 const denied=await page.request.get('http://localhost:8976/api/tasks');assert.equal(denied.status(),401);
 await page.locator('#startupLogin').click();await page.locator('#passkeyLogin').click();
 await page.getByText('Proyecto ficticio',{exact:true}).first().waitFor({timeout:15000});
 console.log('logout + passkey login without Google: PASS');
 await context.setOffline(true);await page.getByText('Sin conexión',{exact:true}).first().waitFor();
 await page.reload();await page.getByText('Sin conexión',{exact:true}).first().waitFor({timeout:5000});
 await context.setOffline(false);await page.getByText('Proyecto ficticio',{exact:true}).first().waitFor();
 console.log('offline reload + online recovery: PASS');
 const result=await page.evaluate(async()=>{const r=await fetch('/api/tasks');const data=await r.json();const t=data.rows[0];return (await fetch('/api/tasks/batch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tasks:[{...t,Notas:'original\nsegunda\ntercera'}]})})).status});
 assert.equal(result,200);assert.match(raw.prepare('SELECT data FROM tasks WHERE id=?').get('p').data,/tercera/);
 assert.equal(googleRequests,0);console.log('isolated D1-equivalent write + zero Google requests: PASS');
}finally{await context?.close();server.close();raw.close();rmSync(profile,{recursive:true,force:true})}
