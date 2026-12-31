'use strict';
// Only a navigation to the app's front door gets an offline explanation.
// APIs, downloads and assets always go directly to the origin. No cache or queue.
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
function offline() {
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta name="color-scheme" content="dark"><title>Print Circuit</title>'+
    '<style>body{background:#0e1013;color:#f3f5f8;font:16px/1.55 system-ui,sans-serif;max-width:28rem;margin:16vh auto;padding:0 24px}'+
    'h1{font-size:1.6rem}p{color:#bcc9d6}a{display:inline-block;color:#59e7b2;padding:12px 0}</style>'+
    '<h1>Print Circuit is offline</h1><p>Check Tailscale and make sure Print Circuit is running on your computer.</p>'+
    '<a href="/">Check connection</a></html>',{
      status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
        'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"}
    });
}
self.addEventListener('fetch',event=>{
  const request=event.request;
  if (request.method!=='GET' || request.mode!=='navigate' || request.destination!=='document' ||
      request.url!==self.location.origin+'/') return;
  if (self.navigator?.onLine===false) {
    event.respondWith(Promise.resolve(offline()));
    return;
  }
  // Making a new fetch here can turn an external link into a same-origin
  // request. Leave fresh visits to the browser, even when the referring
  // site hides its address. Only handle reloads with no outside referrer.
  if (!request.isReloadNavigation ||
      request.referrer && !request.referrer.startsWith(self.location.origin+'/')) return;
  event.respondWith(fetch(request,{cache:'no-store',redirect:'error'}).catch(offline));
});
