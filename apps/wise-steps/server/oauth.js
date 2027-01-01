// OAuth authorization-code + S256 PKCE for the pinned ChatGPT public client.
// Credentials are opaque, hashed at rest, and scoped to the MCP resource.
const CLIENT='https://chatgpt.com/oauth/client.json';
const REDIRECT='https://chatgpt.com/connector_platform_oauth_redirect';
const TX='__Host-wise_oauth_tx';
const SCOPES=['tasks:read','tasks:write'];
const now=()=>Math.floor(Date.now()/1000);
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const b64url=bytes=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function pkce(s){return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))))}
export function oauthMetadata(issuer){
 return {issuer,authorization_endpoint:issuer+'/api/oauth/authorize',token_endpoint:issuer+'/api/oauth/token',
   revocation_endpoint:issuer+'/api/oauth/revoke',response_types_supported:['code'],
   grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],
   token_endpoint_auth_methods_supported:['none'],revocation_endpoint_auth_methods_supported:['none'],
   scopes_supported:SCOPES,client_id_metadata_document_supported:true,authorization_response_iss_parameter_supported:true};
}
export function resourceMetadata(issuer){
 return {resource:issuer+'/api/mcp',authorization_servers:[issuer],scopes_supported:SCOPES,bearer_methods_supported:['header']};
}
export function challengeResponse(issuer){
 return new Response(JSON.stringify({error:'Acceso requerido'}),{status:401,headers:{'Content-Type':'application/json','Cache-Control':'no-store',
  'WWW-Authenticate':'Bearer resource_metadata="'+issuer+'/.well-known/oauth-protected-resource", scope="tasks:read"'}});
}
export async function oauthIdentity(req,db,issuer,digest){
 const auth=req.headers.get('Authorization')||'',token=auth.slice(7);
 if(!auth.startsWith('Bearer ws_oa_'))return null;
 return await db.prepare('SELECT u.email,u.role,g.scope FROM oauth_access a JOIN oauth_grants g ON g.id=a.grant_id JOIN users u ON u.email=g.email WHERE a.hash=? AND a.expires>? AND g.expires>? AND g.resource=? AND u.enabled=1')
 .bind(await digest(token),now(),now(),issuer+'/api/mcp').first();
}
export async function oauthRoute(req,db,issuer,h){
 const {json,fail,cookie,cookieHeader,random,digest,identity,sameOrigin}=h;
 const url=new URL(req.url),path=url.pathname;
 if(url.origin!==issuer)fail(400,'Emisor inválido');
 const redirect=(data,values)=>{
   const target=new URL(REDIRECT);
   for(const [k,v] of Object.entries({...values,state:data.state,iss:issuer}))if(v)target.searchParams.set(k,v);
   return new Response(null,{status:302,headers:{Location:target.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Set-Cookie':cookieHeader(TX,'',0)}});
 };
 if(path==='/api/oauth/authorize'&&req.method==='GET'){
   const q=url.searchParams,scope=(q.get('scope')||'tasks:read').trim().split(/\s+/);
   if(q.get('client_id')!==CLIENT||q.get('redirect_uri')!==REDIRECT||q.get('response_type')!=='code'||
      q.get('code_challenge_method')!=='S256'||!/^[-_A-Za-z0-9]{43}$/.test(q.get('code_challenge')||'')||
      q.get('resource')!==issuer+'/api/mcp'||!q.get('state')||q.get('state').length>512||
      !scope.length||scope.some(s=>!SCOPES.includes(s)))fail(400,'Solicitud OAuth inválida');
   let user;
   try{user=await identity(req,db)}catch(e){
     if(e.status!==401)throw e;
     const target=new URL('/',issuer);target.searchParams.set('oauthReturn',path+url.search);
     return new Response(null,{status:302,headers:{Location:target.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
   }
   if(scope.includes('tasks:write')&&!['owner','writer'].includes(user.role))fail(403,'Tu cuenta es de solo lectura');
   const token=random(),data={state:q.get('state'),challenge:q.get('code_challenge'),scope:[...new Set(scope)].sort().join(' ')};
   await db.batch([db.prepare('DELETE FROM oauth_transactions WHERE expires<=?').bind(now()),
     db.prepare('INSERT INTO oauth_transactions(hash,email,payload,expires) VALUES(?,?,?,?)').bind(await digest(token),user.email,JSON.stringify(data),now()+300)]);
   const html='<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autorizar Wise Steps</title><main style="font:16px system-ui;max-width:32rem;margin:3rem auto;padding:1rem"><h1>Autorizar Wise Steps</h1><p>ChatGPT solicita acceso a tus tareas con tu cuenta de Wise Steps.</p><p>Permisos: '+(scope.includes('tasks:write')?'consultar y modificar tareas':'consultar tareas')+'.</p><form method="post" action="/api/oauth/consent"><button name="decision" value="allow">Autorizar</button> <button name="decision" value="deny">Cancelar</button></form></main></html>';
   return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Set-Cookie':cookieHeader(TX,token,300)}});
 }
 if(path==='/api/oauth/consent'&&req.method==='POST'){
   sameOrigin(req);const user=await identity(req,db),token=cookie(req,TX);
   if(!token)fail(401,'Solicitud vencida');
   const tx=await db.prepare('DELETE FROM oauth_transactions WHERE hash=? AND email=? AND expires>? RETURNING payload').bind(await digest(token),user.email,now()).first();
   if(!tx)fail(401,'Solicitud vencida');
   const data=JSON.parse(tx.payload),form=await req.formData();
   if(form.get('decision')!=='allow')return redirect(data,{error:'access_denied'});
   if(data.scope.includes('tasks:write')&&!['owner','writer'].includes(user.role))return redirect(data,{error:'access_denied'});
   const code=random();
   await db.prepare('INSERT INTO oauth_codes(hash,email,client_id,redirect_uri,resource,scope,challenge,expires) VALUES(?,?,?,?,?,?,?,?)')
    .bind(await digest(code),user.email,CLIENT,REDIRECT,issuer+'/api/mcp',data.scope,data.challenge,now()+120).run();
   return redirect(data,{code});
 }
 if(['/api/oauth/token','/api/oauth/revoke'].includes(path)&&req.method==='POST'){
   if(Number(req.headers.get('Content-Length')||0)>8000)fail(413,'Solicitud demasiado grande');
   const form=await req.formData();
   const get=k=>String(form.get(k)||'');
   if(get('client_id')!==CLIENT)fail(400,'invalid_client');
   if(path.endsWith('/revoke')){
     const hash=await digest(get('token'));
     await db.prepare('DELETE FROM oauth_grants WHERE client_id=? AND (refresh_hash=? OR id IN (SELECT grant_id FROM oauth_access WHERE hash=?))').bind(CLIENT,hash,hash).run();
     return json({});
   }
   if(get('resource')!==issuer+'/api/mcp')fail(400,'invalid_target');
   const access='ws_oa_'+random(),refresh='ws_rf_'+random(),accessHash=await digest(access),refreshHash=await digest(refresh);
   let scope,grantId;
   if(get('grant_type')==='authorization_code'){
     const verifier=get('code_verifier');
     if(get('redirect_uri')!==REDIRECT||!/^[-._~A-Za-z0-9]{43,128}$/.test(verifier))fail(400,'invalid_grant');
     const hash=await digest(get('code')),challenge=await pkce(verifier);
     const code=await db.prepare('SELECT c.* FROM oauth_codes c JOIN users u ON u.email=c.email WHERE c.hash=? AND c.client_id=? AND c.redirect_uri=? AND c.resource=? AND c.challenge=? AND c.expires>? AND u.enabled=1')
      .bind(hash,CLIENT,REDIRECT,issuer+'/api/mcp',challenge,now()).first();
     if(!code)fail(400,'invalid_grant');
     grantId=random();scope=code.scope;
     // The unique grant can only be inserted if the one-time code is still present.
     const out=await db.batch([
       db.prepare('INSERT INTO oauth_grants(id,email,client_id,resource,scope,refresh_hash,expires) SELECT ?,email,client_id,resource,scope,?,? FROM oauth_codes WHERE hash=? AND expires>?')
        .bind(grantId,refreshHash,now()+90*86400,hash,now()),
       db.prepare('DELETE FROM oauth_codes WHERE hash=?').bind(hash),
       db.prepare('INSERT INTO oauth_access(hash,grant_id,expires) SELECT ?,id,? FROM oauth_grants WHERE id=?').bind(accessHash,now()+3600,grantId)
     ]).catch(()=>fail(400,'invalid_grant'));
     if(out[0].meta.changes!==1)fail(400,'invalid_grant');
   }else if(get('grant_type')==='refresh_token'){
     const old=await digest(get('refresh_token'));
     const grant=await db.prepare('SELECT g.* FROM oauth_grants g JOIN users u ON u.email=g.email WHERE g.refresh_hash=? AND g.client_id=? AND g.resource=? AND g.expires>? AND u.enabled=1')
      .bind(old,CLIENT,issuer+'/api/mcp',now()).first();
     if(!grant)fail(400,'invalid_grant');
     grantId=grant.id;scope=grant.scope;
     const out=await db.batch([
       db.prepare('UPDATE oauth_grants SET refresh_hash=?,expires=? WHERE id=? AND refresh_hash=?').bind(refreshHash,now()+90*86400,grantId,old),
       db.prepare('INSERT INTO oauth_access(hash,grant_id,expires) SELECT ?,id,? FROM oauth_grants WHERE id=? AND refresh_hash=?').bind(accessHash,now()+3600,grantId,refreshHash)
     ]);
     if(out[0].meta.changes!==1)fail(400,'invalid_grant');
   }else fail(400,'unsupported_grant_type');
   return json({access_token:access,token_type:'Bearer',expires_in:3600,refresh_token:refresh,scope});
 }
 fail(404,'Ruta inexistente');
}
