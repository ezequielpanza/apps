import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto,createHash,randomBytes} from 'node:crypto';
import {siteBridge} from '../server/site-bridge.js';
class St{
 constructor(db,sql,args=[]){Object.assign(this,{db,sql,args})}
 bind(...args){return new St(this.db,this.sql,args)}
 async first(){return this.db.raw.prepare(this.sql).get(...this.args)||null}
 async run(){return {meta:{changes:this.db.raw.prepare(this.sql).run(...this.args).changes}}}
}
class DB{
 constructor(){this.raw=new DatabaseSync(':memory:');this.raw.exec("CREATE TABLE users(email TEXT PRIMARY KEY,role TEXT,enabled INTEGER); INSERT INTO users VALUES('test@example.test','writer',1)");this.raw.exec(readFileSync(new URL('../site-schema.sql',import.meta.url),'utf8'))}
 prepare(sql){return new St(this,sql)}
 async batch(ss){this.raw.exec('BEGIN');try{const r=[];for(const s of ss)r.push(await s.run());this.raw.exec('COMMIT');return r}catch(e){this.raw.exec('ROLLBACK');throw e}}
}
test('vinculación explícita, firma, permisos, repetición y desvinculación',async()=>{
 const db=new DB(),pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const pub=await webcrypto.subtle.exportKey('jwk',pair.publicKey);
 const digest=async s=>createHash('sha256').update(s).digest('hex');
 const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
 const cookie=(r,n)=>(r.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(n+'='))?.slice(n.length+1)||'';
 const cookieHeader=(n,v,age)=>n+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age;
 const origin='https://wise-steps.pages.dev',site='https://wise-steps-mcp-eze.ezequielpanza.chatgpt.site';
 const h={fail,digest,cookie,cookieHeader,json:x=>Response.json(x),random:()=>randomBytes(32).toString('hex'),sitePublicKey:pub,
  identity:async r=>{if(!cookie(r,'session'))fail(401,'login');return {email:'test@example.test',role:'writer'}},
  sameOrigin:r=>{if(r.headers.get('Origin')!==origin)fail(403,'origin')},
  mcp:async(r,d,h)=>Response.json({scope:h.trustedUser.scope,email:h.trustedUser.email})};
 const call=(path,opts)=>siteBridge(new Request(origin+path,opts),db,h);
 const sign=async(action,raw='',sub='test-site-user')=>{
  const claim={sub,action,iat:Math.floor(Date.now()/1000),nonce:crypto.randomUUID(),hash:await digest(raw)};
  const p=Buffer.from(JSON.stringify(claim)).toString('base64url');
  const sig=await webcrypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,Buffer.from(p));
  return p+'.'+Buffer.from(sig).toString('base64url');
 };
 const help=await call('/api/oauth/site-authorize',{});
 assert.equal(help.status,200);
 assert.match(await help.text(),/https:\/\/wise-steps-mcp-eze\.ezequielpanza\.chatgpt\.site\//);
 const start=await call('/api/mcp/site/start',{method:'POST',headers:{Origin:site},body:new URLSearchParams({proof:await sign('link')})});
 assert.equal(start.status,303);
 const link=start.headers.get('set-cookie').split(';')[0];
 const auth=await call('/api/oauth/site-authorize',{headers:{Cookie:link+'; session=yes'}});
 assert.equal(auth.headers.get('Referrer-Policy'),'strict-origin');
 assert.match(auth.headers.get('Content-Security-Policy'),/form-action 'self'/);
 const csrfCookie=auth.headers.get('set-cookie').split(';')[0],csrf=csrfCookie.split('=')[1];
 for(const badOrigin of ['null','https://evil.example','']){
  await assert.rejects(call('/api/oauth/site-authorize',{method:'POST',headers:{Origin:badOrigin,Cookie:link+'; '+csrfCookie+'; session=yes'},body:new URLSearchParams({csrf,scope:'tasks:read',decision:'allow'})}),e=>e.status===403);
 }
 await assert.rejects(call('/api/oauth/site-authorize',{method:'POST',headers:{Origin:origin,Cookie:link+'; '+csrfCookie+'; session=yes'},body:new URLSearchParams({csrf:'wrong',scope:'tasks:read',decision:'allow'})}),e=>e.status===403);
 const consent=await call('/api/oauth/site-authorize',{method:'POST',headers:{Origin:origin,Cookie:link+'; '+csrfCookie+'; session=yes'},body:new URLSearchParams({csrf,scope:'tasks:read',decision:'allow'})});
 assert.equal(consent.status,200);
 assert.match(await consent.text(),/Cuenta vinculada/);
 const raw='{"jsonrpc":"2.0","id":1,"method":"tools/call"}',proof=await sign('mcp',raw);
 const request=()=>call('/api/mcp/site',{method:'POST',headers:{'X-Wise-Site-Proof':proof},body:raw});
 assert.equal((await (await request()).json()).scope,'tasks:read');
 await assert.rejects(request,e=>e.status===401);
 const unlinked=await call('/api/mcp/site',{method:'POST',headers:{'X-Wise-Site-Proof':await sign('mcp',raw,'other')},body:raw});
 const prompt=await unlinked.json();
 assert.equal(prompt.id,1);assert.match(prompt.result.content[0].text,/Vincular o administrar la cuenta/);
 assert.equal(prompt.result.structuredContent,undefined);
 await assert.rejects(call('/api/mcp/site',{method:'POST',headers:{'X-Wise-Site-Proof':await sign('mcp','different')},body:raw}),e=>e.status===401);
 const again=await call('/api/mcp/site/start',{method:'POST',headers:{Origin:site},body:new URLSearchParams({proof:await sign('link')})});
 const l2=again.headers.get('set-cookie').split(';')[0];
 const a2=await call('/api/oauth/site-authorize',{headers:{Cookie:l2+'; session=yes'}});
 const c2=a2.headers.get('set-cookie').split(';')[0];
 await call('/api/oauth/site-authorize',{method:'POST',headers:{Origin:origin,Cookie:l2+'; '+c2+'; session=yes'},body:new URLSearchParams({csrf:c2.split('=')[1],decision:'revoke'})});
 const revoked=await call('/api/mcp/site',{method:'POST',headers:{'X-Wise-Site-Proof':await sign('mcp',raw)},body:raw});
 assert.match((await revoked.json()).result.content[0].text,/todavía no está vinculada/);
 db.raw.close();
});
