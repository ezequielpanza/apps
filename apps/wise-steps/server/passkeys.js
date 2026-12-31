import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';

const CHALLENGE='__Host-wise_passkey';
const encode=bytes=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));

export async function passkeyRoute(req,db,h){
  const {json,fail,cookie,cookieHeader,random,digest,identity,issueSession,body,sameOrigin}=h;
  const path=new URL(req.url).pathname, url=new URL(req.url),rpID=url.hostname,now=Math.floor(Date.now()/1000);
  if(req.method!=='POST'&&!(req.method==='GET'&&path==='/api/auth/passkey/list'))fail(405,'Método no permitido');
  if(req.method==='POST')sameOrigin(req);
  if(path==='/api/auth/passkey/list'){
    const user=await identity(req,db);
    return json({passkeys:(await db.prepare('SELECT id,created FROM passkeys WHERE email=? AND rp_id=?').bind(user.email,rpID).all()).results});
  }
  if(path==='/api/auth/passkey/remove'){
    const user=await identity(req,db),input=await body(req,2000);
    if(typeof input.id!=='string')fail(400,'Solicitud inválida');
    await db.prepare('DELETE FROM passkeys WHERE id=? AND email=? AND rp_id=?').bind(input.id,user.email,rpID).run();
    return json({ok:true});
  }
  // Limit unauthenticated challenges and verification attempts per client address.
  const ip=req.headers.get('CF-Connecting-IP')||'local';
  const key=await digest('passkey:'+ip);
  const rate=await db.prepare('INSERT INTO auth_rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END, expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING count').bind(key,now+300,now,now).first();
  if(rate.count>40)fail(429,'Demasiados intentos. Esperá unos minutos.');
  await db.batch([db.prepare('DELETE FROM passkey_challenges WHERE expires<=?').bind(now),db.prepare('DELETE FROM auth_rate_limits WHERE expires<=?').bind(now)]);
  if(path==='/api/auth/passkey/options'){
    const input=await body(req,2000),purpose=input.purpose;
    if(!['register','login'].includes(purpose))fail(400,'Solicitud inválida');
    let email=null,options;
    if(purpose==='register'){
      const user=await identity(req,db);email=user.email;
      const existing=(await db.prepare('SELECT id,transports FROM passkeys WHERE email=? AND rp_id=?').bind(email,rpID).all()).results;
      const hash=await digest('wise-user:'+email.toLowerCase());
      const userID=Uint8Array.from(hash.match(/../g),x=>parseInt(x,16));
      options=await generateRegistrationOptions({rpName:'Wise Steps',rpID,userName:email,userID,attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'},excludeCredentials:existing.map(c=>({id:c.id,transports:JSON.parse(c.transports)}))});
    }else options=await generateAuthenticationOptions({rpID,userVerification:'required'});
    const token=random();
    await db.prepare('INSERT INTO passkey_challenges(hash,challenge,purpose,email,expires) VALUES(?,?,?,?,?)').bind(await digest(token),options.challenge,purpose,email,now+300).run();
    return json(options,200,{'Set-Cookie':cookieHeader(CHALLENGE,token,300)});
  }
  if(!['/api/auth/passkey/register','/api/auth/passkey/login'].includes(path))fail(404,'Ruta inexistente');
  const purpose=path.endsWith('/register')?'register':'login';
  const user=purpose==='register'?await identity(req,db):null;
  const token=cookie(req,CHALLENGE);if(!token)fail(401,'Intento vencido');
  const challenge=await db.prepare('DELETE FROM passkey_challenges WHERE hash=? AND expires>? RETURNING challenge,purpose,email').bind(await digest(token),now).first();
  if(!challenge||challenge.purpose!==purpose||(user&&challenge.email!==user.email))fail(401,'Intento vencido');
  const response=await body(req,40000);
  let result;
  try{
    if(purpose==='register'){
      result=await verifyRegistrationResponse({response,expectedChallenge:challenge.challenge,expectedOrigin:url.origin,expectedRPID:rpID,requireUserVerification:true});
      if(!result.verified)fail(401,'Passkey inválida');
      const c=result.registrationInfo.credential;
      await db.prepare('INSERT INTO passkeys(id,email,rp_id,public_key,counter,transports,created) VALUES(?,?,?,?,?,?,?)').bind(c.id,user.email,rpID,encode(c.publicKey),c.counter,JSON.stringify(c.transports||response.response?.transports||[]),now).run();
      return json({ok:true},200,{'Set-Cookie':cookieHeader(CHALLENGE,'',0)});
    }
    const c=await db.prepare('SELECT p.*,u.role FROM passkeys p JOIN users u ON u.email=p.email WHERE p.id=? AND p.rp_id=? AND u.enabled=1').bind(String(response.id||''),rpID).first();
    if(!c)fail(401,'Passkey inválida');
    result=await verifyAuthenticationResponse({response,expectedChallenge:challenge.challenge,expectedOrigin:url.origin,expectedRPID:rpID,credential:{id:c.id,publicKey:decode(c.public_key),counter:c.counter,transports:JSON.parse(c.transports)},requireUserVerification:true});
    if(!result.verified)fail(401,'Passkey inválida');
    const changed=await db.prepare('UPDATE passkeys SET counter=? WHERE id=? AND counter=?').bind(result.authenticationInfo.newCounter,c.id,c.counter).run();
    if(changed.meta.changes!==1)fail(409,'Intento concurrente');
    const res=await issueSession(db,c.email,c.role);
    res.headers.append('Set-Cookie',cookieHeader(CHALLENGE,'',0));return res;
  }catch(e){if(e.status)throw e;fail(401,'No se pudo verificar la passkey')}
}
