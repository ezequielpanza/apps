import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {handle,digest} from '../server/core.js';
class Statement{
 constructor(db,sql,args=[]){Object.assign(this,{db,sql,args})}
 bind(...args){return new Statement(this.db,this.sql,args)}
 async first(){return this.db.raw.prepare(this.sql).get(...this.args)||null}
 async all(){return {results:this.db.raw.prepare(this.sql).all(...this.args)}}
 async run(){return {meta:{changes:this.db.raw.prepare(this.sql).run(...this.args).changes}}}
}
class DB{
 constructor(){this.raw=new DatabaseSync(':memory:');for(const f of ['schema.sql','auth-schema.sql','mcp-schema.sql'])this.raw.exec(readFileSync(new URL('../'+f,import.meta.url),'utf8'))}
 prepare(sql){return new Statement(this,sql)}
 async batch(ss){this.raw.exec('BEGIN');try{const out=[];for(const s of ss)out.push(await s.run());this.raw.exec('COMMIT');return out}catch(e){this.raw.exec('ROLLBACK');throw e}}
}
test('OAuth PKCE, MCP, permisos, idempotencia y bitácora',async()=>{
 const db=new DB(),issuer='https://example.test',now=Math.floor(Date.now()/1000);
 db.raw.exec("INSERT INTO users(email,role) VALUES ('owner@example.test','owner'),('reader@example.test','reader')");
 const session='test-session',reader='reader-session';
 for(const [token,email] of [[session,'owner@example.test'],[reader,'reader@example.test']])
  await db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').bind(await digest(token),email,now+3600,now).run();
 const call=(path,opts={})=>handle(new Request(issuer+path,opts),{WISE_DB:db,OAUTH_ISSUER:issuer});
 const client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect';
 const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
 const q=new URLSearchParams({client_id:client,redirect_uri:redirect,response_type:'code',code_challenge_method:'S256',code_challenge:challenge,resource:issuer+'/api/mcp',state:'test-state',scope:'tasks:read tasks:write'});
 assert.equal((await call('/api/mcp',{method:'POST'})).status,401);
 assert.equal((await call('/api/oauth/authorize?'+q)).status,302);
 assert.equal((await call('/api/oauth/authorize?'+q,{headers:{Cookie:'__Host-wise_session='+reader}})).status,403);
 const auth=await call('/api/oauth/authorize?'+q,{headers:{Cookie:'__Host-wise_session='+session}});
 assert.equal(auth.status,200);
 const tx=auth.headers.get('set-cookie').split(';')[0];
 const consent=await call('/api/oauth/consent',{method:'POST',headers:{Origin:issuer,Cookie:'__Host-wise_session='+session+'; '+tx},body:new URLSearchParams({decision:'allow'})});
 const location=new URL(consent.headers.get('location'));assert.equal(location.searchParams.get('state'),'test-state');
 const code=location.searchParams.get('code');
 const exchange=async v=>call('/api/oauth/token',{method:'POST',body:new URLSearchParams({client_id:client,grant_type:'authorization_code',redirect_uri:redirect,resource:issuer+'/api/mcp',code,code_verifier:v})});
 assert.equal((await exchange('x'.repeat(43))).status,400);
 const tokens=await (await exchange(verifier)).json();assert.ok(tokens.access_token);
 assert.equal((await exchange(verifier)).status,400);
 const rpc=async(name,args,token=tokens.access_token)=>{
  const r=await call('/api/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  assert.equal(r.status,200);return (await r.json()).result;
 };
 const val=async(n,a)=>{const r=await rpc(n,a);assert.ok(!r.isError,JSON.stringify(r));return JSON.parse(r.content[0].text)};
 const p=await val('create_task',{name:'Proyecto ficticio',project:true,requestId:'p'});
 const args={name:'Tarea ficticia',parentId:p.ID,requestId:'c'};
 const c=await val('create_task',args);assert.equal((await val('create_task',args)).ID,c.ID);
 assert.ok((await rpc('create_task',{...args,name:'Otro'})).isError);
 const sub=await val('create_task',{name:'Subtarea ficticia',parentId:c.ID,requestId:'s'});
 assert.equal((await val('get_tree',{id:p.ID})).children[0].children[0].ID,sub.ID);
 const n=await val('add_note',{id:c.ID,version:1,text:'Primera\nsegunda línea',requestId:'n'});
 assert.equal(n._version,2);
 assert.equal((await val('add_note',{id:c.ID,version:1,text:'Primera\nsegunda línea',requestId:'n'}))._version,2);
 assert.ok((await rpc('update_task',{id:c.ID,version:1,fields:{Etapa:'Hecho'},requestId:'stale'})).isError);
 await val('add_note',{id:c.ID,version:2,text:'Otra nota',requestId:'n2'});
 assert.equal((await val('list_notes',{id:c.ID})).entries.length,2);
 assert.equal((await val('list_tasks',{search:'ficticia'})).tasks.length,2);
 const rows=await (await call('/api/tasks',{headers:{Cookie:'__Host-wise_session='+session}})).json();
 assert.equal(rows.rows.length,3);
 const refresh=async token=>call('/api/oauth/token',{method:'POST',body:new URLSearchParams({client_id:client,grant_type:'refresh_token',resource:issuer+'/api/mcp',refresh_token:token})});
 const rotated=await (await refresh(tokens.refresh_token)).json();assert.ok(rotated.access_token);
 assert.equal((await refresh(tokens.refresh_token)).status,400);
 const revoked=await call('/api/oauth/revoke',{method:'POST',body:new URLSearchParams({client_id:client,token:rotated.refresh_token})});assert.equal(revoked.status,200);
 assert.equal((await call('/api/mcp',{method:'POST',headers:{Authorization:'Bearer '+rotated.access_token}})).status,401);
 db.raw.close();
});
