const stages=['Por Hacer','Esperando','En Progreso','Hecho'], priorities=['Wish','Baja','Media','Alta','ASAP'];
const str=(maxLength=200)=>({type:'string',minLength:1,maxLength});
const integer={type:'integer',minimum:0};
const obj=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const fields={Nombre:str(1000),Etapa:{type:'string',enum:stages},Prioridad:{type:'string',enum:priorities},
 Padre:str(),Referencia:str(2000),'Próximo control / fecha':str(100)};
const filters={search:str(500),stage:{type:'string',enum:stages},priority:{type:'string',enum:priorities},
 parentId:str(),offset:integer,limit:{type:'integer',minimum:1,maximum:200}};
const defs=[
 ['list_projects','Listar proyectos con filtros y paginación.',obj(filters)],
 ['list_tasks','Buscar tareas y filtrar por etapa, prioridad o padre.',obj(filters)],
 ['get_task','Consultar una tarea o proyecto por ID.',obj({id:str()},['id'])],
 ['get_tree','Consultar descendientes de una tarea o proyecto.',obj({id:str(),depth:{type:'integer',minimum:1,maximum:10}},['id'])],
 ['list_notes','Consultar la bitácora de una tarea.',obj({id:str()},['id'])],
 ['create_task','Crear una tarea con padre o un proyecto raíz. Reutilizá requestId al reintentar.',obj({name:str(1000),parentId:str(),project:{type:'boolean'},stage:fields.Etapa,priority:fields.Prioridad,notes:str(100000),requestId:str()},['name','requestId'])],
 ['update_task','Editar campos con control de versión. Reutilizá requestId al reintentar.',obj({id:str(),version:integer,fields:obj(fields),requestId:str()},['id','version','fields','requestId'])],
 ['add_note','Agregar una entrada fechada sin sobrescribir la bitácora.',obj({id:str(),version:integer,text:str(100000),requestId:str()},['id','version','text','requestId'])]
];
const writes=new Set(['create_task','update_task','add_note']);
export const tools=defs.map(([name,description,inputSchema])=>({name,description,inputSchema,annotations:{readOnlyHint:!writes.has(name),destructiveHint:false,openWorldHint:false}}));
function validate(v,s,fail){
 if(s.type==='object'){
  if(!v||typeof v!=='object'||Array.isArray(v))fail(400,'Objeto inválido');
  for(const k of s.required||[])if(!Object.hasOwn(v,k))fail(400,'Falta un campo requerido');
  for(const k of Object.keys(v)){if(!Object.hasOwn(s.properties,k))fail(400,'Campo desconocido');validate(v[k],s.properties[k],fail)}
 }else if(s.type==='string'){
  if(typeof v!=='string'||v.length<(s.minLength||0)||v.length>(s.maxLength||1e6)||!v.trim()||(s.enum&&!s.enum.includes(v)))fail(400,'Texto o valor inválido');
 }else if(s.type==='integer'){
  if(!Number.isSafeInteger(v)||v<(s.minimum??0)||v>(s.maximum??Number.MAX_SAFE_INTEGER))fail(400,'Número inválido');
 }else if(s.type==='boolean'&&typeof v!=='boolean')fail(400,'Valor inválido');
}
function canonical(x){return JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v)}
function readLog(raw){
 if(typeof raw==='string'&&raw.startsWith('WISE_STEPS_LOG_V1:')){
  try{const parsed=JSON.parse(raw.slice('WISE_STEPS_LOG_V1:'.length));if(Array.isArray(parsed.entries))return parsed.entries}catch{}
 }
 return raw?[{at:'',text:String(raw)}]:[];
}
function effective(rows){
 const children=new Map();for(const t of rows){if(!children.has(t.Padre))children.set(t.Padre,[]);children.get(t.Padre).push(t)}
 const stored=t=>stages.includes(t.Etapa)?t.Etapa:(/listo|completad/i.test(t.Estado||'')?'Hecho':/curso/i.test(t.Estado||'')?'En Progreso':/pendiente/i.test(t.Estado||'')?'Por Hacer':'Esperando');
 const derive=(t,seen=new Set())=>{if(!t.Padre||seen.has(t.ID)||!children.has(t.ID))return stored(t);const path=new Set(seen);path.add(t.ID);const a=children.get(t.ID).map(c=>derive(c,path));return ['Por Hacer','Esperando','Hecho'].find(s=>a.every(v=>v===s))||'En Progreso'};
 return rows.map(t=>({...t,Etapa:derive(t),Prioridad:priorities.includes(t.Prioridad)?t.Prioridad:'Media'}));
}
function append(raw,text){return 'WISE_STEPS_LOG_V1:'+JSON.stringify({version:1,entries:[{at:new Date().toISOString(),text},...readLog(raw)]})}
export async function mcp(req,db,h){
 const {json,fail,body,identity,sameOrigin,digest,saveTasks,taskRow,writable,challengeResponse,issuer}=h;
 if(req.headers.has('Origin'))sameOrigin(req);
 if(!h.trustedUser&&!req.headers.get('Authorization')?.startsWith('Bearer '))return challengeResponse(issuer);
 let user=h.trustedUser;try{if(!user)user=await identity(req,db,true,issuer)}catch(e){if(e.status===401)return challengeResponse(issuer);throw e}
 if(req.method!=='POST')return json({error:'Método no permitido'},405,{Allow:'POST'});
 const message=await body(req,1000000);
 if(!message||message.jsonrpc!=='2.0')fail(400,'JSON-RPC inválido');
 const id=message.id??null,reply=result=>json({jsonrpc:'2.0',id,result});
 if(message.method==='notifications/initialized'||message.method==='notifications/cancelled')return new Response(null,{status:202,headers:{'Cache-Control':'no-store'}});
 if(message.method==='server/discover')return reply({supportedVersions:['2026-07-28'],capabilities:{tools:{}}});
 if(message.method==='initialize'){
  const requested=message.params?.protocolVersion;
  return reply({protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(requested)?requested:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'wise-steps',version:'2.0.0'}});
 }
 if(message.method==='ping')return reply({});
 if(message.method==='tools/list')return reply({tools});
 if(message.method!=='tools/call')return json({jsonrpc:'2.0',id,error:{code:-32601,message:'Método desconocido'}});
 try{
  const {name,arguments:a={}}=message.params||{},def=defs.find(d=>d[0]===name);
  if(!def)fail(400,'Herramienta desconocida');
  validate(a,def[2],fail);
  if(user.scope&&!user.scope.split(' ').includes('tasks:read')&&!user.scope.split(' ').includes('tasks:write'))fail(403,'Permiso insuficiente');
  if(writes.has(name)){writable(user);if(user.scope&&!user.scope.split(' ').includes('tasks:write'))fail(403,'Permiso de escritura requerido')}
  const get=async id=>{const r=await db.prepare('SELECT * FROM tasks WHERE id=?').bind(id).first();if(!r)fail(404,'Tarea inexistente');return taskRow(r)};
  const all=async()=> (await db.prepare('SELECT * FROM tasks ORDER BY position,id').all()).results.map(taskRow);
  let result;
  if(name==='list_tasks'||name==='list_projects'){
   let rows=effective(await all());
   rows=rows.filter(t=>(name==='list_projects'? !t.Padre : !!t.Padre)&&
    (a.parentId===undefined||t.Padre===a.parentId)&&(a.stage===undefined||t.Etapa===a.stage)&&
    (a.priority===undefined||t.Prioridad===a.priority)&&(!a.search||[t.Nombre,t.Notas,t.Referencia].some(v=>String(v||'').toLocaleLowerCase().includes(a.search.toLocaleLowerCase()))));
   const offset=a.offset??0,limit=a.limit??100;
   result={tasks:rows.slice(offset,offset+limit),nextOffset:offset+limit<rows.length?offset+limit:null};
  }else if(name==='get_task'){await get(a.id);result=effective(await all()).find(t=>t.ID===a.id)}
  else if(name==='list_notes')result={id:a.id,entries:readLog((await get(a.id)).Notas).sort((x,y)=>(Date.parse(y.at)||0)-(Date.parse(x.at)||0))};
  else if(name==='get_tree'){
   await get(a.id);const rows=effective(await all()),root=rows.find(t=>t.ID===a.id);
   const descend=(t,d)=>({...t,children:d>0?rows.filter(r=>r.Padre===t.ID).map(r=>descend(r,d-1)):[]});
   result=descend(root,a.depth??3);
  }else{
   const hash=await digest(canonical({name,arguments:a}));
   const previous=async()=>{const r=await db.prepare('SELECT request_hash,response FROM mcp_requests WHERE email=? AND request_id=?').bind(user.email,a.requestId).first();if(!r)return null;if(r.request_hash!==hash)fail(409,'requestId ya utilizado para otra operación');return JSON.parse(r.response)};
   result=await previous();
   if(result===null){
    let task;
    if(name==='create_task'){
     if(!!a.project===!!a.parentId)fail(400,'Indicá un padre o elegí proyecto');
     if(a.parentId)await get(a.parentId);
     const p=await db.prepare('SELECT COALESCE(MAX(position),1) AS p FROM tasks').first();
     task={ID:crypto.randomUUID(),Nombre:a.name,Padre:a.parentId||'',Etapa:a.stage||'Por Hacer',Prioridad:a.priority||'Media',
       Notas:a.notes?append('',a.notes):'',_rowNumber:p.p+1,_version:0};
    }else{
     const old=await get(a.id);if(old._version!==a.version)fail(409,'Versión desactualizada. Consultá de nuevo la tarea.');
     if(name==='update_task'){
      if(Object.hasOwn(a.fields,'Padre')&&!old.Padre)fail(400,'Un proyecto no se mueve mediante esta operación');
      if(a.fields.Padre)await get(a.fields.Padre);
      if(a.fields.Etapa&&old.Padre&&(await db.prepare('SELECT id FROM tasks WHERE parent_id=? LIMIT 1').bind(old.ID).first()))fail(400,'La etapa se calcula a partir de las subtareas');
      task={...old,...a.fields};
      if(a.fields.Etapa)task.Estado=({'Por Hacer':'Pendiente','Esperando':'En espera','En Progreso':'En curso','Hecho':'Listo'})[a.fields.Etapa];
     }else task={...old,Notas:append(old.Notas,a.text)};
    }
    result={...task,_version:task._version+1};
    const record=db.prepare('INSERT INTO mcp_requests(email,request_id,request_hash,response,created) VALUES(?,?,?,?,?)').bind(user.email,a.requestId,hash,JSON.stringify(result),Math.floor(Date.now()/1000));
    try{await saveTasks(db,[task],[record])}catch(e){const retry=await previous();if(retry===null)throw e;result=retry}
   }
  }
  return reply({content:[{type:'text',text:JSON.stringify(result)}]});
 }catch(e){return reply({isError:true,content:[{type:'text',text:e.status?e.message:'No se pudo completar la operación'}]})}
}

