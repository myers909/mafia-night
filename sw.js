/* Mafia Night service worker: makes the app installable and quick to open.
   Pages are fetched fresh when online (so updates show up right away) and fall back to the cached copy offline.
   The game itself still needs the internet so phones can find each other. */
const CACHE='mafia-night-v15';
const SHELL=['./','index.html','lib/peerjs.min.js','lib/qrcode.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
  e.respondWith(fetch(r).then(res=>{if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy))}return res}).catch(()=>caches.match(r,{ignoreSearch:r.mode==='navigate'}).then(m=>m||caches.match('index.html'))));
});
/* alerts for the play-apart game */
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(x){d={title:'Mafia Night',body:e.data?e.data.text():''}}
  e.waitUntil(self.registration.showNotification(d.title||'Mafia Night',{body:d.body||'Vinnie has news.',icon:'icons/icon-192.png',badge:'icons/icon-192.png',tag:'mafia-night',renotify:true,data:{url:d.url||'./'}}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();const url=new URL(e.notification.data&&e.notification.data.url||'./',self.registration.scope).href;
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(ws=>{for(const w of ws){if(w.url.split('#')[0]===url&&'focus' in w)return w.focus()}return clients.openWindow(url)}));
});
