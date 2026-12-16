const CACHE_PREFIX="monkey-island-7-";
const CACHE=CACHE_PREFIX+"v105-hotspot-destination";
const CORE=["./","./index.html","./app.webmanifest","./icons/mi7-icon-192.png","./icons/mi7-icon-512.png","./icons/mi7-icon-maskable-512.png","./assets/concept-art/guybrush-threepwood.webp","./assets/animations/stand.gif","./assets/animations/walk.gif","./assets/animations/talk.gif","./assets/rooms/muelle-del-contrabando.webp","./assets/rooms/aduana-de-la-marea.webp","../runtime-player.js?v=live-edit-hotspot-destination-1","../project-model.js?v=inventory-1","../runtime-player.css?v=cloud-authoritative-1"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(CACHE_PREFIX)&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET"||new URL(request.url).origin!==self.location.origin)return;
 if(new URL(request.url).pathname.startsWith("/api/")){event.respondWith(fetch(request,{cache:"no-store"}));return;}
 if(new URL(request.url).pathname.endsWith("/monkeyisland7.asproject.json")){
  event.respondWith(fetch(request,{cache:"no-store"}));
  return;
 }
 if(request.mode==="navigate"){
  event.respondWith((async()=>{const cache=await caches.open(CACHE);try{const response=await fetch(request);if(response.ok)await cache.put(request,response.clone());return response;}catch{const hit=await cache.match(request)||await cache.match(new URL("./index.html",self.registration.scope).href);if(hit)return hit;throw new Error("Network unavailable");}})());
  return;
 }
 event.respondWith((async()=>{const cache=await caches.open(CACHE);const hit=await cache.match(request);if(hit)return hit;const response=await fetch(request);if(response.ok)await cache.put(request,response.clone());return response;})());
});
