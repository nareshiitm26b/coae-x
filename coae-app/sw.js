const C='coae-v2',F=['./','index.html','coae-open.html','coae-profile.html','coae-home.html','coae-posts.html','coae-atti.html','coae-api.js','coae-config.js','supabase.js','icon-192.png','icon-512.png','badge-96.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim()))});
// only our own files are cached; photos and data always come straight from Supabase
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(C).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request)))
});
self.addEventListener('push',e=>{
  const d=e.data?e.data.json():{title:'CoAE X',body:''};
  e.waitUntil(self.registration.showNotification(d.title,{body:d.body,icon:'icon-192.png',badge:'badge-96.png',tag:d.tag,data:{url:d.url||'./'}}))
});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.openWindow((e.notification.data&&e.notification.data.url)||'./'))});
