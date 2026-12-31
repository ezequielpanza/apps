import {passkeyRoute} from './passkeys.js';
const CLIENT_ID='200469392420-a3882fdi4jg1u9iommp5o9e5vv0ts5u2.apps.googleusercontent.com';
const SESSION='__Host-wise_session', CHALLENGE='__Host-wise_challenge';
const SESSION_AGE=90*86400, encoder=new TextEncoder();
export const HEADERS=['Nombre','Estado','Notas','Próximo control / fecha','Actualizado','Referencia','ID','Padre','Etapa','Prioridad','Proyecto','Próximo paso'];
export function json(data,status=200,extra={}) {
  return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
}
function fail(status,message){throw Object.assign(new Error(message),{status})}
function cookie(req,name){return (req.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||''}
function cookieHeader(name,value,age){return name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age}
function random(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')}
export async function digest(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s))),x=>x.toString(16).padStart(2,'0')).join('')}
function decode(s){const b=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(b,c=>c.charCodeAt(0))}
let keys,keysUntil=0;
async function verifyGoogle(token,nonce){
  if(typeof token!=='string'||token.length>12000||!nonce)fail(401,'Inicio de sesión inválido');
  const parts=token.split('.');if(parts.length!==3)fail(401,'Credencial inválida');
  let header,claims;try{header=JSON.parse(new TextDecoder().decode(decode(parts[0])));claims=JSON.parse(new TextDecoder().decode(decode(parts[1])))}catch{fail(401,'Credencial inválida')}
  if(header.alg!=='RS256'||!['accounts.google.com','https://accounts.google.com'].includes(claims.iss)||claims.aud!==CLIENT_ID||!Number.isFinite(claims.exp)||claims.exp*1000<=Date.now()||claims.nonce!==nonce||claims.email_verified!==true||typeof claims.email!=='string')fail(401,'Credencial inválida');
  if(!keys||Date.now()>keysUntil||!keys.some(k=>k.kid===header.kid)){
    const response=await fetch('https://www.googleapis.com/oauth2/v3/certs');if(!response.ok)fail(503,'Google no disponible');
    keys=(await response.json()).keys;keysUntil=Date.now()+3600000;
  }
  const jwk=keys.find(k=>k.kid===header.kid);if(!jwk)fail(401,'Credencial inválida');
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(parts[2]),encoder.encode(parts[0]+'.'+parts[1])))fail(401,'Credencial inválida');
  return claims.email.trim().toLowerCase();
}
function sameOrigin(req){
  const origin=req.headers.get('Origin'),url=new URL(req.url);
  if(origin!==url.origin)fail(403,'Origen no permitido');
}
async function body(req,max=1000000){
  if(Number(req.headers.get('Content-Length')||0)>max)fail(413,'Solicitud demasiado grande');
  const raw=await req.text();if(encoder.encode(raw).length>max)fail(413,'Solicitud demasiado grande');
  try{return JSON.parse(raw)}catch{fail(400,'JSON inválido')}
}
async function identity(req,db,allowBearer=false){
  const auth=req.headers.get('Authorization')||'';
  if(allowBearer&&auth.startsWith('Bearer ')){
    const row=await db.prepare('SELECT u.email,u.role FROM api_tokens t JOIN users u ON u.email=t.email WHERE t.hash=? AND u.enabled=1').bind(await digest(auth.slice(7))).first();
    if(!row)fail(401,'Acceso requerido');return row;
  }
  const token=cookie(req,SESSION);if(!token)fail(401,'Acceso requerido');
  const hash=await digest(token),now=Math.floor(Date.now()/1000);
  const row=await db.prepare('SELECT u.email,u.role,s.touched FROM sessions s JOIN users u ON u.email=s.email WHERE s.hash=? AND s.expires>? AND u.enabled=1').bind(hash,now).first();
  if(!row)fail(401,'Acceso requerido');
  if(now-row.touched>86400)await db.prepare('UPDATE sessions SET expires=?,touched=? WHERE hash=?').bind(now+SESSION_AGE,now,hash).run();
  return {...row,sessionHash:hash};
}
function writable(user){if(!['owner','writer'].includes(user.role))fail(403,'Acceso de solo lectura')}
function taskRow(row){return {...JSON.parse(row.data),ID:row.id,Padre:row.parent_id||'',_rowNumber:row.position,_version:row.version}}
function cleanTask(t){
  if(!t||typeof t.ID!=='string'||!t.ID||t.ID.length>200||typeof t.Nombre!=='string'||!t.Nombre.trim())fail(400,'Nombre o ID inválido');
  if(t.Padre===t.ID)fail(400,'Relación inválida');
  const data={};for(const k of HEADERS){const v=t[k]??'';if(typeof v!=='string'&&typeof v!=='number')fail(400,'Campo inválido');if(String(v).length>100000)fail(400,'Campo demasiado largo');data[k]=v}
  return data;
}
export async function saveTasks(db,items){
  if(!Array.isArray(items)||!items.length||items.length>90)fail(400,'Cantidad de tareas inválida');
  const seen=new Set(),statements=[];
  for(const t of items){
    const data=cleanTask(t);if(seen.has(data.ID))fail(400,'ID repetido');seen.add(data.ID);
    const position=Number(t._rowNumber);if(!Number.isFinite(position))fail(400,'Orden inválido');
    const parent=String(data.Padre||'')||null,version=Number(t._version||0);
    if(version){
      statements.push(db.prepare('INSERT INTO tasks(id,parent_id,position,data,version) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,position=excluded.position,data=excluded.data,version=excluded.version').bind(data.ID,parent,position,JSON.stringify(data),version+1));
    }else statements.push(db.prepare('INSERT INTO tasks(id,parent_id,position,data,version) VALUES(?,?,?,?,1)').bind(data.ID,parent,position,JSON.stringify(data)));
  }
  try{await db.batch(statements)}catch{fail(409,'Los datos cambiaron o la relación no es válida. Recargá y reintentá.')}
}
const tools=[
  {name:'list_tasks',description:'Listar tareas y proyectos autorizados. Usá nextOffset para continuar.',inputSchema:{type:'object',properties:{offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200},parentId:{type:'string'}},additionalProperties:false}},
  {name:'create_task',description:'Crear una tarea o proyecto',inputSchema:{type:'object',properties:{task:{type:'object'}},required:['task'],additionalProperties:false}},
  {name:'update_task',description:'Actualizar campos de una tarea con su versión',inputSchema:{type:'object',properties:{id:{type:'string'},version:{type:'integer'},fields:{type:'object'}},required:['id','version','fields'],additionalProperties:false}}
];
async function mcp(req,db){
  if(req.headers.has('Origin'))sameOrigin(req);
  if(!req.headers.get('Authorization')?.startsWith('Bearer '))fail(401,'Acceso requerido');
  const user=await identity(req,db,true),message=await body(req),id=message.id??null;
  if(message.jsonrpc!=='2.0')fail(400,'JSON-RPC inválido');
  const reply=result=>json({jsonrpc:'2.0',id,result});
  if(message.method==='notifications/initialized'||message.method==='notifications/cancelled')return new Response(null,{status:202,headers:{'Cache-Control':'no-store'}});
  if(message.method==='initialize')return reply({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'wise-steps',version:'1.0.0'}});
  if(message.method==='ping')return reply({});
  if(message.method==='tools/list')return reply({tools});
  if(message.method==='tools/call'){
    const {name,arguments:a={}}=message.params||{};
    try{
      let result;
      if(name==='list_tasks'){
        const offset=Number.isInteger(a.offset)&&a.offset>=0?a.offset:0,limit=Number.isInteger(a.limit)?Math.max(1,Math.min(200,a.limit)):100;
        const rows=(await db.prepare('SELECT * FROM tasks ORDER BY position,id').all()).results.map(taskRow).filter(t=>a.parentId===undefined||t.Padre===a.parentId);
        result={tasks:rows.slice(offset,offset+limit),nextOffset:offset+limit<rows.length?offset+limit:null};
      }
      else if(name==='create_task'){
        writable(user);const max=await db.prepare('SELECT COALESCE(MAX(position),1) AS p FROM tasks').first();
        const task={...a.task,ID:a.task?.ID||crypto.randomUUID(),_rowNumber:max.p+1,_version:0};await saveTasks(db,[task]);result=task;
      }else if(name==='update_task'){
        writable(user);const row=await db.prepare('SELECT * FROM tasks WHERE id=?').bind(a.id).first();if(!row)fail(404,'Tarea inexistente');
        const old=taskRow(row);if(old._version!==a.version)fail(409,'Versión desactualizada');
        const fields={};for(const k of HEADERS)if(k!=='ID'&&Object.hasOwn(a.fields||{},k))fields[k]=a.fields[k];
        const updated={...old,...fields};await saveTasks(db,[updated]);result={...updated,_version:old._version+1};
      }else fail(400,'Herramienta desconocida');
      return reply({content:[{type:'text',text:JSON.stringify(result)}]});
    }catch(e){return reply({isError:true,content:[{type:'text',text:e.status?e.message:'No se pudo completar la operación'}]})}
  }
  return json({jsonrpc:'2.0',id,error:{code:-32601,message:'Método desconocido'}});
}
async function issueSession(db,email,role){
  const token=random(),now=Math.floor(Date.now()/1000);
  await db.batch([db.prepare('DELETE FROM sessions WHERE expires<=?').bind(now),db.prepare('INSERT INTO sessions(hash,email,expires,touched) VALUES(?,?,?,?)').bind(await digest(token),email,now+SESSION_AGE,now)]);
  return json({email,role},200,{'Set-Cookie':cookieHeader(SESSION,token,SESSION_AGE)});
}
export async function handle(req,env){
  const db=env.WISE_DB;if(!db)return json({error:'Servicio no configurado'},503);
  const path=new URL(req.url).pathname,method=req.method;
  try{
    if(path.startsWith('/api/auth/passkey/'))return await passkeyRoute(req,db,{json,fail,cookie,cookieHeader,random,digest,identity,issueSession,body,sameOrigin});
    if(path==='/api/mcp'&&method==='POST')return await mcp(req,db);
    if(path==='/api/auth/challenge'&&method==='GET'){
      const nonce=random();return json({nonce},200,{'Set-Cookie':cookieHeader(CHALLENGE,nonce,300)});
    }
    if(path==='/api/auth/login'&&method==='POST'){
      sameOrigin(req);const input=await body(req,16000),email=await verifyGoogle(input.credential,cookie(req,CHALLENGE));
      const user=await db.prepare('SELECT email,role FROM users WHERE email=? AND enabled=1').bind(email).first();
      if(!user)fail(403,'Esta cuenta no tiene acceso a Wise Steps');
      const res=await issueSession(db,email,user.role);res.headers.append('Set-Cookie',cookieHeader(CHALLENGE,'',0));return res;
    }
    if(method!=='GET')sameOrigin(req);
    const user=await identity(req,db);
    if(path==='/api/session'&&method==='GET'){
      const res=json({email:user.email,role:user.role});
      const now=Math.floor(Date.now()/1000);
      res.headers.append('Set-Cookie',cookieHeader(SESSION,cookie(req,SESSION),SESSION_AGE));
      return res;
    }
    if(path==='/api/auth/logout'&&method==='POST'){
      await db.prepare('DELETE FROM sessions WHERE hash=?').bind(user.sessionHash).run();
      return json({ok:true},200,{'Set-Cookie':cookieHeader(SESSION,'',0)});
    }
    if(path==='/api/tasks'&&method==='GET'){
      const rows=await db.prepare('SELECT * FROM tasks ORDER BY position,id').all();return json({headers:HEADERS,rows:rows.results.map(taskRow),role:user.role});
    }
    if(path==='/api/export'&&method==='GET'){
      if(user.role!=='owner')fail(403,'Acceso de propietario requerido');
      const rows=await db.prepare('SELECT * FROM tasks ORDER BY position,id').all();
      return json({format:'wise-steps-v1',exportedAt:new Date().toISOString(),headers:HEADERS,rows:rows.results.map(taskRow)},200,{'Content-Disposition':'attachment; filename="wise-steps-export.json"'});
    }
    if(path==='/api/tasks/batch'&&method==='POST'){
      writable(user);const input=await body(req);await saveTasks(db,input.tasks);return json({ok:true});
    }
    if(path==='/api/tasks/delete'&&method==='POST'){
      writable(user);const input=await body(req,2000);
      if(typeof input.id!=='string'||!Number.isInteger(input.version))fail(400,'Solicitud inválida');
      try{
        const result=await db.prepare('DELETE FROM tasks WHERE id=? AND version=?').bind(input.id,input.version).run();
        if(result.meta.changes!==1)fail(409,'La tarea cambió o ya no existe');
      }catch(e){if(e.status)throw e;fail(409,'No se puede eliminar una tarea con subtareas')}
      return json({ok:true});
    }
    if(path==='/api/tokens'&&method==='GET'){
      return json({tokens:(await db.prepare('SELECT hash,label,created FROM api_tokens WHERE email=?').bind(user.email).all()).results});
    }
    if(path==='/api/tokens'&&method==='POST'){
      const input=await body(req,2000),label=String(input.label||'Chezy').slice(0,80),token='ws_'+random();
      await db.prepare('INSERT INTO api_tokens(hash,email,label,created) VALUES(?,?,?,?)').bind(await digest(token),user.email,label,Math.floor(Date.now()/1000)).run();
      return json({token});
    }
    if(path==='/api/tokens/revoke'&&method==='POST'){
      const input=await body(req,2000);await db.prepare('DELETE FROM api_tokens WHERE hash=? AND email=?').bind(String(input.hash||''),user.email).run();return json({ok:true});
    }
    fail(404,'Ruta inexistente');
  }catch(e){return json({error:e.status?e.message:'No se pudo completar la operación'},e.status||500)}
}
