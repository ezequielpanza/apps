export async function onRequest({request}) {
 const u=new URL(request.url);
 if(request.method==='POST'){
  const origin=request.headers.get('Origin'),allowed=origin===u.origin;
  return Response.json({method:'POST',path:u.pathname,origin,expected:u.origin,fetchSite:request.headers.get('Sec-Fetch-Site'),allowed},{status:allowed?200:403,headers:{'Cache-Control':'no-store'}});
 }
 const policy=u.searchParams.get('policy')==='strict'?'strict-origin':'no-referrer';
 return new Response('<!doctype html><html lang="es"><meta charset="utf-8"><title>Prueba aislada de origen</title><h1>Prueba de origen</h1><p>'+policy+'</p><form method="post" action="/origin-probe"><button>Probar envío</button></form></html>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':policy,'Content-Security-Policy':"default-src 'none'; form-action 'self'; base-uri 'none'"}});
}