import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {writeFileSync,unlinkSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const base=process.env.PREVIEW_URL,db=process.env.PREVIEW_DB;
if(base!=='https://wise-steps-mcp-preview.wise-steps.pages.dev'||!db||db==='wise-steps-prod')throw Error('Preview aislada requerida');
const uid=randomUUID(),email='mcp-test-'+uid+'@example.test',token='ws_'+randomBytes(32).toString('hex'),session=randomBytes(32).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex'),now=Math.floor(Date.now()/1000);
const file=process.env.RUNNER_TEMP+'/wise-mcp-'+uid+'.sql';
function sql(text){
 writeFileSync(file,text,{mode:0o600});
 try{execFileSync('npx',['--yes','wrangler@4','d1','execute',db,'--remote','--file',file,'--config','wrangler.toml'],{stdio:'pipe'})}
 finally{unlinkSync(file)}
}
const rpc=async(name,args,bearer=token)=>{
 const r=await fetch(base+'/api/mcp',{method:'POST',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
 if(r.status!==200)throw Error('MCP HTTP '+r.status);
 return (await r.json()).result;
};
const call=async(n,a)=>{const r=await rpc(n,a);assert.ok(!r.isError,'MCP tool failed: '+n);return JSON.parse(r.content[0].text)};
const check=JSON.parse(execFileSync('npx',['--yes','wrangler@4','d1','execute',db,'--remote','--command','SELECT (SELECT count(*) FROM tasks) AS tasks, (SELECT count(*) FROM users) AS users','--json','--config','wrangler.toml'],{encoding:'utf8'}));
if(check[0]?.results?.[0]?.tasks!==0||check[0]?.results?.[0]?.users!==0)throw Error('Preview debe estar vacía');
let seeded=false;
try{
 sql("INSERT INTO users(email,role) VALUES('"+email+"','writer');"+
 "INSERT INTO api_tokens(hash,email,label,created) VALUES('"+hash(token)+"','"+email+"','isolated-test',"+now+");"+
 "INSERT INTO sessions(hash,email,expires,touched) VALUES('"+hash(session)+"','"+email+"',"+(now+3600)+","+now+");");
 seeded=true;
 const metadata=await fetch(base+'/.well-known/oauth-authorization-server');
 assert.equal(metadata.status,200,'OAuth metadata HTTP');
 assert.equal((await metadata.json()).issuer,base,'OAuth preview issuer');
 const denied=await fetch(base+'/api/mcp',{method:'POST',headers:{Authorization:'Bearer invalid','Content-Type':'application/json'},body:'{}'});
 assert.equal(denied.status,401);
 const p=await call('create_task',{name:'TEST '+uid,project:true,requestId:'project-'+uid});
 const args={name:'TEST child '+uid,parentId:p.ID,requestId:'child-'+uid};
 const c=await call('create_task',args);assert.equal((await call('create_task',args)).ID,c.ID);
 const u=await call('update_task',{id:c.ID,version:1,fields:{Etapa:'Esperando'},requestId:'update-'+uid});
 await call('add_note',{id:c.ID,version:u._version,text:'Prueba\nsegunda línea',requestId:'note-'+uid});
 assert.equal((await call('list_notes',{id:c.ID})).entries[0].text,'Prueba\nsegunda línea');
 assert.equal((await call('get_tree',{id:p.ID})).children[0].ID,c.ID);
 assert.equal((await call('list_tasks',{search:uid})).tasks.length,1);
 const pwa=await fetch(base+'/api/tasks',{headers:{Cookie:'__Host-wise_session='+session}});
 assert.equal(pwa.status,200);assert.ok((await pwa.json()).rows.some(t=>t.ID===c.ID));
 console.log('MCP preview CRUD, authorization, idempotency, notes and PWA API passed');
}finally{
 if(seeded)sql("DELETE FROM tasks WHERE json_extract(data,'$.Nombre') IN ('TEST "+uid+"','TEST child "+uid+"');"+
 "DELETE FROM mcp_requests WHERE email='"+email+"';DELETE FROM sessions WHERE email='"+email+"';DELETE FROM api_tokens WHERE email='"+email+"';DELETE FROM users WHERE email='"+email+"';");
}
