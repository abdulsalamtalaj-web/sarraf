// Never cache protected pages or price responses outside the signed-in session.
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil(self.clients.matchAll({type:'window'}).then(list=>{
   const tab=list.find(c=>new URL(c.url).pathname==='/');
   return tab?tab.focus():self.clients.openWindow('/');
 }));
});
self.addEventListener('push',event=>{
 let data={};try{data=event.data.json()}catch{}
 const recent=Date.now()-Date.parse(data.stamp)<14400000;
 event.waitUntil(self.registration.showNotification('صرّاف',{body:recent?data.body:'افتح صرّاف للاطّلاع على آخر نشرة',tag:'sarraf-price',icon:'/app192.png'}));
});
