// Only the public shell. Quotes, history and user data stay outside this cache.
const base=self.registration.scope, key='sarraf-app-'+"2980c787fb03";
const files=["app.js","app180.png","app192.png","app512.png","fonts/manrope-500.woff2","fonts/manrope-700.woff2","fonts/plex-arabic-400.woff2","fonts/plex-arabic-700.woff2","fonts/plex-latin-400.woff2","fonts/plex-latin-700.woff2","img/flags/ae.svg","img/flags/eu.svg","img/flags/jo.svg","img/flags/kw.svg","img/flags/sa.svg","img/flags/sy.svg","img/flags/tr.svg","img/flags/us.svg","img/logo-symbol.png","img/logo.png","./","manifest.webmanifest","privacy.html","style.css"].map(x=>new URL(x,base).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(key);
 await c.addAll(files.map(url=>new Request(url,{cache:'reload'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith('sarraf-app-')&&k!==key)await caches.delete(k);
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 const req=e.request,u=new URL(req.url);
 if(req.method!=='GET'||!req.url.startsWith(base))return;
 u.search='';u.hash='';
 const url=u.href===base+'index.html'?base:u.href;
 if(!files.includes(url))return;
 e.respondWith((async()=>{
  const c=await caches.open(key);
  if(url===base){
   try{const r=await fetch(req);if(r.ok)return r;}catch{}
  }
  return (await c.match(url))||fetch(req);
 })());
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil(self.clients.matchAll({type:'window'}).then(list=>list.find(c=>c.url.startsWith(base))?.focus()||self.clients.openWindow(base)));
});
