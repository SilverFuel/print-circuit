import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const file=name=>readFileSync(new URL('../public/'+name,import.meta.url));
const origin='https://owner.example.test:9443';

test('installation opens the private root and uses correctly sized local launcher icons',()=>{
  const html=file('mobile.html').toString();
  const manifest=JSON.parse(file('mobile.webmanifest'));
  assert.equal(manifest.display,'standalone');
  for (const field of ['id','start_url','scope']) assert.equal(manifest[field],'/');
  assert.match(html,/<link rel="manifest" href="\/mobile\.webmanifest"/);
  assert.match(html,/<link rel="apple-touch-icon" href="\/mobile-maskable\.png"/);
  for (const [,path] of html.matchAll(/(?:src|href)="([^"]+)"/g))
    assert.match(path,/^\/[a-z0-9.-]*$/);
  assert.deepEqual(manifest.icons.map(icon=>icon.purpose+' '+icon.sizes).sort(),
    ['any 192x192','any 512x512','maskable 512x512']);
  for (const icon of manifest.icons) {
    assert.match(icon.src,/^\/mobile-[\w-]+\.png$/);
    assert.equal(icon.type,'image/png');
    const png=file(icon.src.slice(1));
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16)+'x'+png.readUInt32BE(20),icon.sizes);
  }
});

function worker(fetch,online=true) {
  const events={};
  const self={location:{origin},navigator:{onLine:online},addEventListener(type,handler){events[type]=handler;}};
  runInNewContext(file('mobile-sw.js').toString(),{self,fetch,Response});
  return (path,method='GET',mode='navigate',details={})=>{
    const request={url:new URL(path,origin).href,method,mode,destination:'document',isReloadNavigation:true,
      referrer:'',...details};
    let result;
    events.fetch({request,respondWith(response){result=response;}});
    return result;
  };
}

test('the worker never intercepts APIs, originals, assets or non-root navigations',()=>{
  const handle=worker(()=>assert.fail('Unexpected fetch'));
  for (const path of ['/api/session','/api/fleet','/api/models','/api/models/download','/api/enroll',
    '/mobile.js','/mobile.webmanifest','/mobile-192.png','/?q=test','https://other.example.test/']) {
    assert.equal(handle(path),undefined);
    assert.equal(handle(path,'POST','same-origin'),undefined);
  }
  assert.equal(handle('/','POST'),undefined);
  assert.equal(handle('/','GET','same-origin'),undefined);
});

test('the worker preserves browser navigation metadata for links, fresh visits and frames',async()=>{
  const unexpected=()=>assert.fail('A new fetch would lose the original browser navigation');
  const online=worker(unexpected),offline=worker(unexpected,false);
  for (const referrer of ['https://messages.example.test/',origin+'.other.test/','about:client','']) {
    const visit={referrer,isReloadNavigation:false};
    assert.equal(online('/','GET','navigate',visit),undefined);
    if (referrer) assert.equal(online('/','GET','navigate',{referrer}),undefined);
    const unavailable=await offline('/','GET','navigate',visit);
    assert.equal(unavailable.status,503);
    assert.equal(unavailable.headers.get('cache-control'),'no-store');
    assert.match(await unavailable.text(),/Print Circuit is offline/);
  }
  for (const destination of ['iframe','frame','empty','object']) {
    assert.equal(online('/','GET','navigate',{destination}),undefined);
    assert.equal(offline('/','GET','navigate',{destination}),undefined);
  }
});

test('navigation passes through denials, never reuses a previous response and fails closed offline',async()=>{
  let attempts=0;
  const handle=worker(async(request,options)=>{
    attempts++;
    assert.equal(request.url,origin+'/');
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    if (attempts===1) return new Response('Online owner workspace');
    if (attempts===2) return new Response('Access denied',{status:403});
    throw Error('Private connection detail');
  });
  assert.equal((await handle('/')).status,200);
  const denied=await handle('/');
  assert.equal(denied.status,403);
  assert.equal(await denied.text(),'Access denied');
  const offline=await handle('/');
  assert.equal(offline.status,503);
  assert.equal(offline.headers.get('cache-control'),'no-store');
  assert.match(offline.headers.get('content-security-policy'),/default-src 'none'/);
  const page=await offline.text();
  assert.match(page,/Print Circuit is offline/);
  assert.doesNotMatch(page,/Online owner workspace|Private connection detail|<script|<form|\/api\//i);
  assert.equal(attempts,3);
});
