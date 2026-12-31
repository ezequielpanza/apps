import {MIGRATION_PUBLIC_KEY} from './migration-key.js';
import {HEADERS,digest,json} from './core.js';
const enc=new TextEncoder();
function b64(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}
function random(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')}
export async function migrate(req,env){
  const db=env.WISE_DB;
  try{
    if(!db||req.method!=='POST')return json({error:'Ruta inexistente'},404);
    const time=req.headers.get('X-Wise-Time')||'',signature=req.headers.get('X-Wise-Signature')||'';
    if(!/^\d{10}$/.test(time)||Math.abs(Date.now()/1000-Number(time))>300)return json({error:'Acceso requerido'},401);
    if(Number(req.headers.get('Content-Length')||0)>2000000)return json({error:'Solicitud demasiado grande'},413);
    const raw=await req.text();if(enc.encode(raw).length>2000000)return json({error:'Solicitud demasiado grande'},413);
    const pem=MIGRATION_PUBLIC_KEY.replace(/-----[^-]+-----|\s/g,'');
    const key=await crypto.subtle.importKey('spki',b64(pem),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64(signature),enc.encode(time+'\n'+raw)))return json({error:'Acceso requerido'},401);
    const input=JSON.parse(raw);
    if(env.TEST_MODE==='true'&&input.action==='testSession'){
      const email=String(input.email||'');
      if(!email.endsWith('@example.test'))return json({error:'Cuenta de prueba inválida'},400);
      const user=await db.prepare('SELECT email FROM users WHERE email=? AND enabled=1').bind(email).first();
      if(!user)return json({error:'Cuenta de prueba inválida'},403);
      const token=random(),now=Math.floor(Date.now()/1000);
      await db.prepare('INSERT INTO sessions(hash,email,expires,touched) VALUES(?,?,?,?)').bind(await digest(token),email,now+86400,now).run();
      return json({ok:true},200,{'Set-Cookie':'__Host-wise_session='+token+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=86400'});
    }
    if(input.action==='audit'){
      const rows=(await db.prepare('SELECT id,parent_id,position,data FROM tasks ORDER BY position,id').all()).results;
      const canonical=JSON.stringify(rows.map(r=>[r.position,HEADERS.map(h=>String(JSON.parse(r.data)[h]??''))]));
      const orphan=await db.prepare('SELECT COUNT(*) AS n FROM tasks a LEFT JOIN tasks b ON a.parent_id=b.id WHERE a.parent_id IS NOT NULL AND b.id IS NULL').first();
      return json({count:rows.length,digest:await digest(canonical),orphans:orphan.n,probePresent:rows.some(r=>r.id===input.probeId)});
    }
    const done=await db.prepare("SELECT value FROM settings WHERE key='migration_complete'").first();
    if(done)return json({error:'Migración cerrada'},409);
    if(input.action==='begin'){
      await db.batch([db.prepare('DELETE FROM import_rows'),db.prepare("DELETE FROM settings WHERE key='import_id'"),db.prepare("INSERT INTO settings(key,value) VALUES('import_id',?)").bind(String(input.importId))]);
      return json({ok:true});
    }
    const current=await db.prepare("SELECT value FROM settings WHERE key='import_id'").first();
    if(!current||current.value!==input.importId)return json({error:'Importación inválida'},409);
    if(input.action==='rows'){
      if(!Array.isArray(input.rows)||input.rows.length>50)return json({error:'Lote inválido'},400);
      const statements=[];
      for(const row of input.rows){
        const data=Object.fromEntries(HEADERS.map((h,i)=>[h,row.values[i]??'']));
        if(!data.ID||!Number.isFinite(row.position)||row.values.length>HEADERS.length)return json({error:'Fila inválida'},400);
        statements.push(db.prepare('INSERT OR REPLACE INTO import_rows(id,parent_id,position,data) VALUES(?,?,?,?)').bind(String(data.ID),String(data.Padre||'')||null,row.position,JSON.stringify(data)));
      }
      if(statements.length)await db.batch(statements);
      return json({ok:true});
    }
    if(input.action==='finalize'){
      const rows=(await db.prepare('SELECT position,data FROM import_rows ORDER BY position,id').all()).results;
      const canonical=JSON.stringify(rows.map(r=>[r.position,HEADERS.map(h=>String(JSON.parse(r.data)[h]??''))]));
      const hash=await digest(canonical);
      if(rows.length!==input.count||hash!==input.digest)return json({error:'El contenido no coincide'},409);
      const orphan=await db.prepare('SELECT COUNT(*) AS n FROM import_rows a LEFT JOIN import_rows b ON a.parent_id=b.id WHERE a.parent_id IS NOT NULL AND b.id IS NULL').first();
      const existing=await db.prepare('SELECT COUNT(*) AS n FROM tasks').first();
      if(orphan.n||existing.n||!Array.isArray(input.users)||!input.users.length)return json({error:'Integridad inválida'},409);
      const users=input.users.map(u=>({email:String(u.email).toLowerCase(),role:u.role==='owner'?'owner':u.role==='writer'?'writer':'reader'}));
      if(users.some(u=>!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email)))return json({error:'Accesos inválidos'},400);
      const statements=[
        db.prepare('INSERT INTO tasks(id,parent_id,position,data,version) SELECT id,parent_id,position,data,1 FROM import_rows ORDER BY position'),
        ...users.map(u=>db.prepare('INSERT INTO users(email,role) VALUES(?,?)').bind(u.email,u.role)),
        db.prepare("INSERT INTO settings(key,value) VALUES('migration_complete',?)").bind(hash),
        db.prepare('DELETE FROM import_rows'),
        db.prepare("DELETE FROM settings WHERE key='import_id'")
      ];
      await db.batch(statements);
      return json({ok:true,count:rows.length,digest:hash});
    }
    return json({error:'Operación inválida'},400);
  }catch{return json({error:'No se pudo completar la importación'},500)}
}
