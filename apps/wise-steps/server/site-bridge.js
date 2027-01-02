import {sitePublicKey} from './site-public-key.js';
const SITE='https://wise-steps-mcp-eze.ezequielpanza.chatgpt.site';
const LINK='__Host-wise_site_link',CSRF='__Host-wise_site_csrf';
const enc=new TextEncoder();
const now=()=>Math.floor(Date.now()/1000);
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let key;
async function verify(proof,action,raw,db,h){
 const {digest,fail}=h;
 if(typeof proof!=='string'||proof.length>2500)fail(401,'Firma inválida');
 let p,sig,claim;
 try{[p,sig]=proof.split('.');claim=JSON.parse(new TextDecoder().decode(decode(p)))}catch{fail(401,'Firma inválida')}
 if(!claim||typeof claim.sub!=='string'||!claim.sub||claim.sub.length>256||/[\x00-\x1f]/.test(claim.sub)||
  !Number.isSafeInteger(claim.iat)||Math.abs(now()-claim.iat)>60||claim.action!==action||
  typeof claim.nonce!=='string'||!/^[-a-zA-Z0-9]{16,80}$/.test(claim.nonce)||claim.hash!==await digest(raw))fail(401,'Firma inválida');
 try{
  const verifyKey=h.sitePublicKey?await crypto.subtle.importKey('jwk',h.sitePublicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']):
   (key ||= await crypto.subtle.importKey('jwk',sitePublicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']));
  if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},verifyKey,decode(sig),enc.encode(p)))fail(401,'Firma inválida');
 }catch{fail(401,'Firma inválida')}
 try{await db.batch([
  db.prepare('DELETE FROM site_proof_nonces WHERE expires<=?').bind(now()),
  db.prepare('INSERT INTO site_proof_nonces(nonce,expires) VALUES(?,?)').bind(claim.nonce,now()+125)
 ])}catch{fail(401,'Solicitud repetida')}
 return claim.sub;
}
function html(content){
 return new Response('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Conectar Wise Steps</title><main style="font:16px system-ui;max-width:34rem;margin:3rem auto;padding:1rem">'+content+'</main></html>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'strict-origin','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
function redirect(url,cookie){return new Response(null,{status:303,headers:{Location:url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...(cookie?{'Set-Cookie':cookie}:{})}})}
export async function siteBridge(req,db,h){
 const {fail,json,digest,random,cookie,cookieHeader,identity,sameOrigin,mcp}=h;
 const url=new URL(req.url),path=url.pathname;
 if(url.origin!=='https://wise-steps.pages.dev')fail(400,'Origen inválido');
 if(path==='/api/mcp/site/start'&&req.method==='POST'){
  if(req.headers.get('Origin')!==SITE)fail(403,'Origen inválido');
  if(Number(req.headers.get('Content-Length')||0)>4000)fail(413,'Solicitud demasiado grande');
  const form=await req.formData(),sub=await verify(String(form.get('proof')||''),'link','',db,h);
  const token=random();
  await db.batch([db.prepare('DELETE FROM site_link_requests WHERE expires<=?').bind(now()),
   db.prepare('INSERT INTO site_link_requests(hash,site_user_id,expires) VALUES(?,?,?)').bind(await digest(token),sub,now()+600)]);
  return redirect(url.origin+'/api/oauth/site-authorize',cookieHeader(LINK,token,600));
 }
 if(path==='/api/oauth/site-authorize'){
  const link=cookie(req,LINK);
  if(!link&&req.method==='GET')return linkHelp();
  let user;
  try{user=await identity(req,db)}catch(e){
   if(e.status!==401)throw e;
   const target=new URL('/',url.origin);target.searchParams.set('oauthReturn',path);
   return redirect(target.href);
  }
  if(!link)fail(401,'Iniciá la conexión desde Wise Steps en ChatGPT');
  const pending=await db.prepare('SELECT site_user_id FROM site_link_requests WHERE hash=? AND expires>?').bind(await digest(link),now()).first();
  if(!pending){if(req.method==='GET')return linkHelp();fail(401,'La solicitud venció. Volvé a iniciar la conexión.')}
  const existing=await db.prepare('SELECT email,scope FROM site_grants WHERE site_user_id=?').bind(pending.site_user_id).first();
  if(existing&&existing.email.toLowerCase()!==user.email.toLowerCase())fail(409,'Esta identidad ya está vinculada a otra cuenta');
  if(req.method==='GET'){
   const csrf=random(),canWrite=['owner','writer'].includes(user.role);
   const res=consentPage(csrf,canWrite,existing);
   res.headers.append('Set-Cookie',cookieHeader(CSRF,csrf,600));return res;
  }
  if(req.method==='POST'){
   sameOrigin(req);const form=await req.formData(),csrf=cookie(req,CSRF);
   if(!csrf||form.get('csrf')!==csrf)fail(403,'Solicitud inválida');
   const decision=form.get('decision'),scope=form.get('scope');
   if(decision==='allow'){
    if(!['tasks:read','tasks:read tasks:write'].includes(scope)||
      (scope.includes('tasks:write')&&!['owner','writer'].includes(user.role)))fail(403,'Permiso inválido');
    await db.batch([
     db.prepare('INSERT INTO site_grants(site_user_id,email,scope,created) VALUES(?,?,?,?) ON CONFLICT(site_user_id) DO UPDATE SET scope=excluded.scope,created=excluded.created WHERE site_grants.email=excluded.email')
      .bind(pending.site_user_id,user.email,scope,now()),
     db.prepare('DELETE FROM site_link_requests WHERE hash=?').bind(await digest(link))
    ]);
   }else if(decision==='revoke'){
    await db.batch([db.prepare('DELETE FROM site_grants WHERE site_user_id=? AND email=?').bind(pending.site_user_id,user.email),
     db.prepare('DELETE FROM site_link_requests WHERE hash=?').bind(await digest(link))]);
   }else if(decision==='deny')await db.prepare('DELETE FROM site_link_requests WHERE hash=?').bind(await digest(link)).run();
   else fail(400,'Solicitud inválida');
   const title=decision==='allow'?'Cuenta vinculada':decision==='revoke'?'Cuenta desvinculada':'Vinculación cancelada';
   const res=html('<h1>'+title+'</h1><p>Volvé a ChatGPT para continuar.</p><p><a href="'+SITE+'/">Abrir Wise Steps en ChatGPT</a></p>');
   res.headers.append('Set-Cookie',cookieHeader(LINK,'',0));res.headers.append('Set-Cookie',cookieHeader(CSRF,'',0));return res;
  }
  fail(405,'Método no permitido');
 }
 if(path==='/api/mcp/site'&&req.method==='POST'){
  if(Number(req.headers.get('Content-Length')||0)>1000000)fail(413,'Solicitud demasiado grande');
  const raw=await req.text();if(enc.encode(raw).length>1000000)fail(413,'Solicitud demasiado grande');
  const sub=await verify(req.headers.get('X-Wise-Site-Proof'),'mcp',raw,db,h);
  const grant=await db.prepare('SELECT u.email,u.role,g.scope FROM site_grants g JOIN users u ON u.email=g.email WHERE g.site_user_id=? AND u.enabled=1').bind(sub).first();
  if(!grant){
   let message;try{message=JSON.parse(raw)}catch{fail(400,'JSON inválido')}
   if(!message||message.jsonrpc!=='2.0'||message.method!=='tools/call')fail(400,'Solicitud inválida');
   return json({jsonrpc:'2.0',id:message.id??null,result:{content:[{type:'text',text:'La cuenta de ChatGPT tiene permiso para usar la herramienta, pero todavía no está vinculada a Wise Steps. No se consultaron tareas. Abrí [Wise Steps · MCP privado]('+SITE+'/) y elegí «Vincular o administrar la cuenta». Luego autorizá el acceso en tu sesión de Wise Steps y volvé a intentar.'}]}});
  }
  const inner=new Request('https://wise-steps.pages.dev/api/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:raw});
  return mcp(inner,db,{...h,issuer:'https://wise-steps.pages.dev',trustedUser:grant});
 }
 fail(404,'Ruta inexistente');
}
function linkHelp(){
 return html('<h1>Vincular Wise Steps con ChatGPT</h1><p>Esta solicitud no tiene una vinculación activa. Abrí el inicio privado de Wise Steps en ChatGPT y elegí «Vincular o administrar la cuenta».</p><p><a href="'+SITE+'/">Abrir Wise Steps en ChatGPT</a></p><p>Después de autorizar en Wise Steps, volvé a intentar la consulta.</p>');
}
function consentPage(csrf,canWrite,existing){
 const res=html('<h1>Autorizar ChatGPT</h1><p>Vinculá esta identidad de ChatGPT con tu cuenta actual de Wise Steps. Se conservarán los permisos de tu cuenta.</p>'+
  '<form method="post"><input type="hidden" name="csrf" value="'+esc(csrf)+'">'+
  '<p><label><input type="radio" name="scope" value="tasks:read" '+(!existing?.scope.includes('tasks:write')?'checked':'')+'> Consultar tareas</label></p>'+
  (canWrite?'<p><label><input type="radio" name="scope" value="tasks:read tasks:write" '+(existing?.scope.includes('tasks:write')?'checked':'')+'> Consultar y editar tareas</label></p>':'')+
  '<button name="decision" value="allow">Autorizar</button> '+(existing?'<button name="decision" value="revoke">Desvincular</button> ':'')+
  '<button name="decision" value="deny">Cancelar</button></form>');
 // Cookie is attached by the caller.
 return res;
}
