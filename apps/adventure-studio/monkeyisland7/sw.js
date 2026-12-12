const CACHE="monkey-island-7-v101-scenes";
const CORE=["./","./index.html","./monkeyisland7.asproject.json?rev=room-scale-1-8","./app.webmanifest","./icons/mi7-icon-192.png","./icons/mi7-icon-512.png","./icons/mi7-icon-maskable-512.png","./assets/concept-art/guybrush-threepwood.webp","./assets/animations/stand.gif","./assets/animations/walk.gif","./assets/animations/talk.gif","./assets/rooms/muelle-del-contrabando.webp","./assets/rooms/aduana-de-la-marea.webp","../runtime-player.js?v=live-edit-77","../project-model.js?v=inventory-1","../runtime-player.css?v=74"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET"||new URL(request.url).origin!==self.location.origin)return;
 if(new URL(request.url).pathname.endsWith("/monkeyisland7.asproject.json")){
  const update=fetch(request,{cache:"no-store"}).then(async response=>{if(response.ok){const cache=await caches.open(CACHE);await cache.put(request,response.clone());}return response;});
  event.waitUntil(update.then(()=>undefined).catch(()=>undefined));
  event.respondWith(caches.open(CACHE).then(cache=>cache.match(request)).then(cached=>cached||update).catch(()=>update));
  return;
 }
 if(request.mode==="navigate"){
  event.respondWith(fetch(request).then(response=>{const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy));return response;}).catch(()=>caches.match(request).then(hit=>hit||caches.match("./index.html"))));
  return;
 }
 event.respondWith(caches.match(request).then(hit=>hit||fetch(request).then(response=>{if(response.ok)caches.open(CACHE).then(cache=>cache.put(request,response.clone()));return response;})));
});