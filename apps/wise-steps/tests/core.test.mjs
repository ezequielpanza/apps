import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {handle,saveTasks} from '../server/core.js';
class Statement{
  constructor(db,sql,args=[]){Object.assign(this,{db,sql,args})}
  bind(...args){return new Statement(this.db,this.sql,args)}
  async first(){return this.db.raw.prepare(this.sql).get(...this.args)||null}
  async all(){return {results:this.db.raw.prepare(this.sql).all(...this.args)}}
  async run(){const r=this.db.raw.prepare(this.sql).run(...this.args);return {meta:{changes:r.changes}}}
}
class DB{
  constructor(){this.raw=new DatabaseSync(':memory:');this.raw.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));this.raw.exec(readFileSync(new URL('../auth-schema.sql',import.meta.url),'utf8'));this.raw.exec(readFileSync(new URL('../mcp-schema.sql',import.meta.url),'utf8'))}
  prepare(sql){return new Statement(this,sql)}
  async batch(statements){this.raw.exec('BEGIN');try{for(const s of statements)await s.run();this.raw.exec('COMMIT')}catch(e){this.raw.exec('ROLLBACK');throw e}}
}
test('sesión, permisos, notas, concurrencia y cierre',async()=>{
  const db=new DB();db.raw.exec("INSERT INTO users(email,role) VALUES ('owner@example.test','owner'),('reader@example.test','reader')");
  const pair=generateKeyPairSync('rsa',{modulusLength:2048}),jwk=pair.publicKey.export({format:'jwk'});jwk.kid='test';jwk.alg='RS256';
  const original=globalThis.fetch;globalThis.fetch=async()=>Response.json({keys:[jwk]});
  const origin='https://example.test';
  const call=(path,method='GET',data, cookie='', extra={})=>handle(new Request(origin+'/api/'+path,{method,headers:{...(method==='POST'?{Origin:origin,'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...extra},...(data?{body:JSON.stringify(data)}:{})}),{WISE_DB:db});
  const login=async email=>{
    const challenge=await call('auth/challenge'),{nonce}=await challenge.json(),cookie=challenge.headers.get('set-cookie').split(';')[0];
    const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
    const head=enc({alg:'RS256',kid:'test'}),payload=enc({iss:'https://accounts.google.com',aud:'200469392420-a3882fdi4jg1u9iommp5o9e5vv0ts5u2.apps.googleusercontent.com',exp:Math.floor(Date.now()/1000)+600,nonce,email,email_verified:true});
    const signature=sign('RSA-SHA256',Buffer.from(head+'.'+payload),pair.privateKey).toString('base64url');
    const res=await call('auth/login','POST',{credential:head+'.'+payload+'.'+signature},cookie);
    return {status:res.status,cookie:res.headers.getSetCookie().find(x=>x.startsWith('__Host-wise_session='))?.split(';')[0]};
  };
  try{
    assert.equal((await call('tasks')).status,401);
    assert.equal((await call('auth/passkey/options','POST',{purpose:'register'})).status,401);
    const pk=await call('auth/passkey/options','POST',{purpose:'login'});
    assert.equal(pk.status,200);
    const pkCookie=pk.headers.get('set-cookie').split(';')[0];
    assert.equal((await call('auth/passkey/login','POST',{id:'unknown'},pkCookie)).status,401);
    assert.equal((await call('auth/passkey/login','POST',{id:'unknown'},pkCookie)).status,401);
    assert.equal((await call('auth/passkey/options','POST',{purpose:'login'},'',{Origin:'https://evil.test'})).status,403);
    assert.equal((await login('stranger@example.test')).status,403);
    const owner=await login('owner@example.test'),reader=await login('reader@example.test');
    assert.equal(owner.status,200);assert.equal(reader.status,200);
    const task={ID:'p',Nombre:'Proyecto ficticio',Padre:'',Notas:'primera\nsegunda',_rowNumber:2,_version:0};
    assert.equal((await call('tasks/batch','POST',{tasks:[task]},reader.cookie)).status,403);
    assert.equal((await call('tasks/batch','POST',{tasks:[task]},owner.cookie,{Origin:'https://evil.test'})).status,403);
    assert.equal((await call('tasks/batch','POST',{tasks:[task]},owner.cookie)).status,200);
    const child={ID:'c',Nombre:'Tarea ficticia',Padre:'p',_rowNumber:3,_version:0};
    assert.equal((await call('tasks/batch','POST',{tasks:[child]},owner.cookie)).status,200);
    assert.equal((await call('tasks/batch','POST',{tasks:[{...task,Padre:'c',_version:1}]},owner.cookie)).status,409);
    assert.equal((await call('tasks/batch','POST',{tasks:[{...task,Notas:'primera\nsegunda\ntercera',_version:1}]},owner.cookie)).status,200);
    assert.equal((await call('tasks/batch','POST',{tasks:[{...task,_version:1}]},owner.cookie)).status,409);
    const rows=(await (await call('tasks','GET',null,owner.cookie)).json()).rows;
    assert.equal(rows[0].Notas,'primera\nsegunda\ntercera');assert.equal(rows[1].Padre,'p');
    assert.equal((await call('export','GET',null,reader.cookie)).status,403);
    const exported=await (await call('export','GET',null,owner.cookie)).json();
    const restored=new DB();
    await saveTasks(restored,exported.rows.map(t=>({...t,_version:0})));
    assert.equal((await restored.prepare('SELECT COUNT(*) AS n FROM tasks').first()).n,2);
    restored.raw.close();
    const token=(await (await call('tokens','POST',{label:'Prueba'},owner.cookie)).json()).token;
    const rpc=async (method,params)=>handle(new Request(origin+'/api/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),{WISE_DB:db});
    const listed=await (await rpc('tools/call',{name:'list_tasks',arguments:{limit:1}})).json();
    assert.equal(JSON.parse(listed.result.content[0].text).tasks.length,1);
    const updated=await (await rpc('tools/call',{name:'update_task',arguments:{id:'c',version:1,fields:{Nombre:'MCP'},requestId:'update-test'}})).json();
    assert.equal(updated.result.isError,undefined);
    assert.equal((await call('tasks/delete','POST',{id:'p',version:2},owner.cookie)).status,409);
    assert.equal((await call('tasks/delete','POST',{id:'c',version:2},owner.cookie)).status,200);
    assert.equal((await call('session','GET',null,owner.cookie)).status,200);
    assert.equal((await call('auth/logout','POST',{},owner.cookie)).status,200);
    assert.equal((await call('tasks','GET',null,owner.cookie)).status,401);
  }finally{globalThis.fetch=original;db.raw.close()}
});

