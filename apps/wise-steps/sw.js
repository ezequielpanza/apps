const CACHE='wise-steps-shell-v33';
const ASSETS=['./','./index.html','./styles.css','./app.js','./manifest.webmanifest','./icons/wise-steps.svg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('wise-steps-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(e.request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/'))return;
  if(!ASSETS.some(a=>new URL(a,self.registration.scope).pathname===url.pathname))return;
  e.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    try{
      const response=await fetch(e.request,{cache:'no-cache'});
      if(response.ok)await cache.put(e.request,response.clone());
      return response;
    }catch{
      return await cache.match(e.request)||(e.request.mode==='navigate'?await cache.match('./'):null)||Response.error();
    }
  })());
});

