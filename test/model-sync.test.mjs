import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import sync from '../public/model-sync.js';

const state={library:'library-1',profiles:'profiles-1',jobs:'jobs-1'};
const options={instance:'test-instance',active:()=>true};
const interrupted=e=>e.interrupted===true;

test('owner requests keep IDs out of URLs and require the phone session token even for reads',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    calls.push({path,...init});
    return Response.json(state);
  });
  let token='session-a';
  const phone=sync.client({...options,csrf:()=>token});
  const desktop=sync.client(options);
  assert.deepEqual(await phone('changes'),state);
  await phone('status');
  token='session-b';
  const search={q:'Synthetic part'};
  await phone('list',search);
  const file=new Blob(['example']);
  const meta={name:'Part α.obj'};
  await phone('import',meta,file);
  await desktop('changes');
  await desktop('check');
  assert.deepEqual(calls.map(c=>[c.path,c.method]),[
    ['/api/models/changes','GET'],['/api/models','GET'],['/api/models/list','POST'],
    ['/api/models/import','POST'],['/api/models/changes','GET'],['/api/models/check','POST']
  ]);
  for (const [i,call] of calls.entries()) {
    assert.equal(call.mode,'same-origin');
    assert.equal(call.referrerPolicy,'same-origin');
    assert.equal(call.redirect,'error');
    assert.equal(call.cache,'no-store');
    assert.equal(call.headers['X-Printroom'],'1');
    assert.equal(call.headers['X-Printroom-Instance'],options.instance);
    assert.equal(call.headers['X-Printroom-CSRF'],i<2?'session-a':i<4?'session-b':undefined);
    assert.equal(call.headers['X-Screen'],undefined);
    if (call.method==='GET') {
      assert.equal(call.body,undefined);
      assert.equal(call.headers['Content-Type'],undefined);
    }
  }
  assert.equal(calls[2].body,JSON.stringify(search));
  assert.equal(calls[3].body,file);
  assert.equal(calls[3].headers['Content-Type'],'application/octet-stream');
  assert.deepEqual(JSON.parse(decodeURIComponent(calls[3].headers['X-Printroom-File'])),meta);
  for (const op of ['check','recover','index','print-open','print-export','print-release','../state']) await assert.rejects(phone(op),interrupted);
  token='';
  await assert.rejects(phone('status'),interrupted);
  await assert.rejects(sync.client({...options,csrf:undefined})('changes'),interrupted);
  await assert.rejects(sync.client({...options,active:()=>false})('list'),interrupted);
  assert.equal(calls.length,6);
});

test('failed or ambiguous writes are never retried and a disposed session cannot consume a late response',async t=>{
  const auth=[];
  let active=true,unavailable=0;
  const phone=sync.client({...options,csrf:'test',active:()=>active,
    onUnauthorized:status=>auth.push(status),onUnavailable:()=>unavailable++});
  const replies=[
    ()=>Response.json({},{status:401}),
    ()=>Response.json({},{status:403}),
    ()=>{throw TypeError('lost connection');},
    ()=>new Response('Proxy body',{status:502}),
    ()=>Response.json({jobs:1}),
    ()=>Response.json({error:'Revision conflict'},{status:409}),
    ()=>{active=false;return Response.json(state);}
  ];
  const request=t.mock.method(globalThis,'fetch',async()=>replies.shift()());
  for (const op of ['edit','slice-save','slice-queue','import','changes']) await assert.rejects(phone(op),interrupted);
  await assert.rejects(phone('edit'),/Revision conflict/);
  await assert.rejects(phone('detail'),interrupted);
  assert.deepEqual(auth,[401,403]);
  assert.equal(unavailable,3);
  assert.equal(request.mock.callCount(),7);
});

test('aborting an in-flight owner read on navigation is not an outage',async t=>{
  const stop=new AbortController();
  let offline=false;
  const phone=sync.client({...options,csrf:'test',onUnavailable:()=>offline=true});
  t.mock.method(globalThis,'fetch',async(_,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  }));
  const pending=phone('changes',{},null,stop.signal);
  stop.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(offline,false);
});

function watcher() {
  const window=new EventTarget(),document=new EventTarget(),tasks=new Set();
  const tick=async()=>{
    assert.equal(tasks.size,1);
    const [fn]=tasks;
    tasks.delete(fn);
    await fn();
  };
  runInNewContext(readFileSync(new URL('../public/model-sync.js',import.meta.url),'utf8'),{
    window,document,setTimeout(fn){tasks.add(fn);return fn;},clearTimeout(fn){tasks.delete(fn);}
  });
  return {window,document,tasks,tick,watch:window.CircuitModelSync.watch};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('live polling only reads change tokens, coalesces triggers and retries deferred reads after reconnect',async()=>{
  const {window,document,tasks,tick,watch}=watcher();
  const stop=new AbortController(),events=[],changes=[],availability=[];
  let blocked=false,down=false,tokens=state;
  const read=async(op,data,file,signal)=>{
    assert.equal(op,'changes');
    assert.equal(file,null);
    assert.equal(signal,stop.signal);
    events.push(op);
    if (down) throw TypeError();
    return tokens;
  };
  const refresh=watch(read,stop.signal,async (changed,first)=>{
    changes.push([Array.from(changed),first]);
    return !blocked;
  },online=>availability.push(online));
  await settle();
  assert.deepEqual(changes,[[['library','profiles','jobs'],true]]);
  await tick();
  assert.equal(changes.length,1);
  blocked=true;
  tokens={...tokens,library:'library-2'};
  await tick();
  blocked=false;
  await tick();
  assert.deepEqual(changes.slice(-2),[[['library'],false],[['library'],false]]);
  document.hidden=true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(tasks.size,0);
  tokens={...tokens,profiles:'profiles-2',jobs:'jobs-2'};
  document.hidden=false;
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.deepEqual(changes.at(-1),[['profiles','jobs'],false]);
  down=true;
  await tick();
  assert.deepEqual(availability,[false]);
  down=false;
  window.dispatchEvent(new Event('online'));
  await settle();
  assert.deepEqual(availability,[false,true]);
  assert.deepEqual(changes.at(-1),[['library','profiles','jobs'],false]);
  const before=events.length;
  await Promise.all([refresh(),refresh(),refresh()]);
  await tick();
  assert.equal(events.length,before+2);
  stop.abort();
  assert.equal(tasks.size,0);
  window.dispatchEvent(new Event('online'));
  document.dispatchEvent(new Event('visibilitychange'));
  await refresh();
  assert.equal(events.length,before+2);
});

test('worker failure stops a batch even with a JSON error and an empty 429 remains busy',async t=>{
  const client=sync.client(options);
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>++calls===1?
    Response.json({error:'Worker stopped'},{status:503}):new Response(null,{status:429}));
  await assert.rejects(client('import',{name:'A.obj'},new Blob(['example'])),interrupted);
  await assert.rejects(client('status'),e=>e.busy===true);
  assert.equal(calls,2);
});
