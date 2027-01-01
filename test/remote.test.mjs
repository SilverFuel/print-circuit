import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {hostFixture,transportFixture,served,host,login,origin} from './remote-fixture.mjs';
import {remoteAccess} from '../remote-access.mjs';
import {tetra,settings} from './slice-fixture.mjs';
import {printFixture} from './print-fixture.mjs';

const send=(port,path,headers={},data,hold)=>new Promise((resolve,reject)=>{
  const body=data===undefined?null:Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data));
  const req=http.request({host:'127.0.0.1',port,path,agent:false,method:body?'POST':'GET',
    headers:{...(body?{'content-type':'application/json','content-length':body.length}:{}),...headers}},
    res=>{
      const chunks=[];
      res.on('data',b=>chunks.push(b));
      res.on('error',reject);
      res.once('end',()=>{
        const raw=Buffer.concat(chunks);
        resolve({status:res.statusCode,headers:res.headers,raw,
          body:res.headers['content-type']?.startsWith('application/json')?JSON.parse(raw):null});
      });
    });
  req.on('error',reject);
  if (hold) {
    req.write(body.subarray(0,1));
    hold(()=>req.end(body.subarray(1)));
  } else req.end(body);
});
const file=meta=>({'content-type':'application/octet-stream','x-printroom-file':encodeURIComponent(JSON.stringify(meta))});
async function ok(request) {
  const response=await request;
  assert.equal(response.status,200);
  return response.body;
}
async function until(read,done) {
  for (let i=0;i<200;i++) {
    const value=await read();
    if (done(value)) return value;
    await delay(25);
  }
  assert.fail('Timed out waiting for fixture');
}

async function setup(t,idle,options,store) {
  const folder=mkdtempSync(join(tmpdir(),'Print Circuit remote '));
  const transport=transportFixture(),app=hostFixture(folder,transport,idle,options,store);
  t.after(async()=>{
    await app.close();
    rmSync(folder,{recursive:true,force:true});
  });
  const port=await app.listen(),local='http://127.0.0.1:'+port;
  const {instance}=await ok(send(port,'/api/state'));
  const desktop={origin:local,'x-printroom':'1','x-printroom-instance':instance};
  const control=(path,data={},extra={})=>send(port,'/api/remote/'+path,{...desktop,...extra},data);
  const model=(op='',data,extra={})=>send(port,'/api/models'+(op?'/'+op:''),{...desktop,...extra},data);
  async function start() {
    const review=await ok(control('inspect'));
    assert.equal(review.state,'review');
    const state=await ok(control('start',{ticket:review.ticket,restricted:true}));
    assert.equal(state.state,'on');
    assert.equal(state.origin,origin);
    return state;
  }
  const phone=(path,data,extra={})=>send(transport.backend,path,{...served,origin,'x-printroom':'1',...extra},data);
  async function enroll() {
    const {code}=await ok(control('code'));
    const result=await phone('/api/enroll',{code});
    assert.equal(result.status,200);
    const cookie=result.headers['set-cookie'][0].split(';')[0];
    assert.equal(result.body.instance,instance);
    return {code,cookie,headers:{cookie,'x-printroom-instance':instance,'x-printroom-csrf':result.body.csrf}};
  }
  return {app,transport,port,folder,control,model,start,phone,enroll,desktop};
}

test('only the local owner can explicitly forget a failed restore, without opening a route',async t=>{
  let attempts=0;
  const {transport,control,start}=await setup(t,0,{},{
    take(){throw Error('Incomplete save');},
    discard(){if (++attempts===1) throw Error('Unsafe storage');}
  });
  assert.equal((await ok(control('status'))).blocked,true);
  assert.equal((await control('inspect')).status,409);
  assert.equal((await ok(control('stop'))).blocked,true);
  const confirm={confirmed:true};
  for (const data of [{},{confirmed:false},{confirmed:1},{...confirm,port:8444}])
    assert.equal((await control('discard',data)).status,400);
  for (const extra of [{origin},{'x-printroom-instance':'old'},{'x-screen':'paired'},{'x-forwarded-for':'127.0.0.1'}])
    assert.equal((await control('discard',confirm,extra)).status,403);
  assert.equal(attempts,0);
  assert.equal((await control('discard',confirm)).status,409);
  assert.equal((await control('inspect')).status,409);
  assert.deepEqual(await ok(control('discard',confirm)),{state:'off',error:''});
  assert.equal(transport.reads,0);
  assert.equal(transport.opens,0);
  assert.equal((await control('discard',confirm)).status,409);
  assert.equal((await start()).remembered,0);
  assert.equal((await control('discard',confirm)).status,409);
  assert.equal(attempts,2);
});

test('private access is inert by default and only a direct dashboard can review and approve a port',async t=>{
  const {transport,control,port,folder,desktop}=await setup(t);
  assert.deepEqual(await ok(control('status')),{state:'off',error:''});
  for (const extra of [{origin:'null'},{origin},{'x-printroom-instance':'stale'},
    {'tailscale-user-login':login},{'x-screen':'paired-screen'},{'x-forwarded-for':'127.0.0.1'},
    {'x-printroom-csrf':'test'},{'x-printroom':'0'},{'content-type':'text/plain'},
    {'content-type':['application/json','application/json']}])
    assert.equal((await control('inspect',{},extra)).status,403);
  assert.equal((await send(port,'/api/remote/inspect',desktop)).status,403);
  assert.equal((await control('inspect',{target:'http://127.0.0.1:49731'})).status,400);
  assert.equal((await control('start',{ticket:'missing',restricted:true})).status,409);
  assert.equal(transport.reads,0);
  assert(!existsSync(join(folder,'models.local')));
  const review=await ok(control('inspect'));
  assert.equal(review.login,login);
  assert.equal(review.otherPorts,2);
  assert.equal(review.port,8444);
  assert.equal((await control('start',{ticket:review.ticket,restricted:false})).status,409);
  transport.config.TCP[8444]={HTTPS:true};
  const begin={ticket:review.ticket,restricted:true};
  assert.equal((await control('start',begin)).status,409);
  delete transport.config.TCP[8444];
  assert.equal((await control('start',begin)).status,409);
  const fresh=await ok(control('inspect',{port:8453}));
  assert.equal(fresh.port,8453);
  transport.status.Self.ID='replacement';
  assert.equal((await control('start',{ticket:fresh.ticket,restricted:true})).status,409);
  assert.equal(transport.opens,0);
});

test('the dedicated gateway admits only the owner and exposes a bounded app and read-only fleet view',async t=>{
  const {transport,start,phone,control,enroll}=await setup(t);
  await start();
  const port=transport.backend;
  assert.equal((await send(port,'/')).status,403);
  for (const extra of [{host:'127.0.0.1:'+port},{'tailscale-user-login':'another@example.test'},
    {'tailscale-user-login':[login,login]},{'sec-fetch-site':'cross-site'},{'x-screen':'paired'},
    {origin:'https://'+host.split(':')[0]},{'tailscale-funnel-request':'1'},{'x-forwarded-proto':'http'}])
    assert.equal((await send(port,'/',{...served,...extra})).status,403);
  const shell=await send(port,'/',served);
  assert.equal(shell.status,200);
  assert.equal(shell.headers['cache-control'],'no-store');
  assert.match(shell.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.match(shell.raw.toString(),/mobile\.webmanifest/);
  for (const [,path] of shell.raw.toString().matchAll(/(?:src|href)="(\/[^"]+)"/g))
    assert.equal((await send(port,path,served)).status,200,path);
  for (const path of ['/app.js','/remote.js','/workshop.js','/index.html','/images/printer.png','/models.local/library.sqlite'])
    assert.equal((await send(port,path,served)).status,404);
  assert.equal((await phone('/api/session')).status,401);
  const {headers,cookie,code}=await enroll();
  assert.equal((await phone('/api/enroll',{code})).status,401);
  assert.equal((await phone('/api/session',undefined,{cookie})).status,401);
  assert.equal((await phone('/api/session',undefined,headers)).status,200);
  assert.equal((await phone('/api/remote/discard',{confirmed:true},headers)).status,403);
  assert.equal((await phone('/api/models',undefined,{...headers,'x-printroom-instance':'old'})).status,403);
  for (const path of ['/api/state','/api/settings','/api/window','/api/share','/api/remote/code',
    '/api/models/index','/api/models/check','/api/models/recover','/api/models/slice-print','/api/address','/api/pair'])
    for (const data of [undefined,{}]) assert.equal((await phone(path,data,headers)).status,403,path);
  const fleet=await ok(phone('/api/fleet',undefined,headers));
  assert.equal(fleet.devices.length,4);
  assert.deepEqual(fleet.devices.map(d=>d.name),['Atlas','Delta','Harbor','Meadow']);
  assert.equal(fleet.devices[0].percent,42);
  assert.equal(fleet.devices[1].percent,null);
  assert.equal(fleet.devices[1].state,'unknown');
  assert.equal(fleet.devices[2].nozzle,39);
  assert.equal(fleet.devices[2].state,'unknown');
  assert.equal(fleet.devices[3].connection,'disconnected');
  assert.equal(fleet.devices[3].state,'unknown');
  assert.equal(fleet.devices[3].percent,null);
  assert(!JSON.stringify(fleet).includes('sensitive'));
  assert(!JSON.stringify(await ok(control('status'))).includes(code));
  assert.equal((await ok(control('revoke'))).sessions,0);
  assert.equal((await phone('/api/session',undefined,headers)).status,401);
});

test('an external document link gets a static 403 and only a new clean navigation gets the app',async t=>{
  const {transport,start,control,enroll,phone}=await setup(t);
  await start();
  const port=transport.backend;
  const external={...served,accept:'text/html,application/xhtml+xml,*/*;q=0.8',
    'sec-fetch-site':'cross-site','sec-fetch-mode':'navigate','sec-fetch-dest':'document',
    'sec-fetch-user':'?1',referer:'https://messages.example.test/private-chat?sample=redacted'};
  const before=await ok(control('status'));
  const direct=await send(port,'/',{...served,'sec-fetch-site':'none'});
  assert.equal(direct.status,200);
  assert.match(direct.raw.toString(),/mobile\.js/);
  const first=await send(port,'/',external);
  assert.equal(first.status,403);
  assert.match(first.headers['content-type'],/^text\/html/);
  assert.equal(first.headers['cache-control'],'no-store');
  assert.equal(first.headers['referrer-policy'],'no-referrer');
  assert.equal(first.headers['x-frame-options'],'DENY');
  assert.equal(first.headers['cross-origin-opener-policy'],'same-origin');
  assert.equal(first.headers['cross-origin-resource-policy'],'same-origin');
  for (const name of ['set-cookie','location','refresh','access-control-allow-origin'])
    assert.equal(first.headers[name],undefined);
  for (const rule of ['default-src','frame-ancestors','form-action','base-uri'])
    assert.ok(first.headers['content-security-policy'].includes(rule+" 'none'"));
  const page=first.raw.toString();
  assert.match(page,/<a href="\/" rel="noopener noreferrer">Open Print Circuit<\/a>/);
  assert.match(page,/Copy address/);
  assert.doesNotMatch(page,/<(?:script|iframe|form|input|link|img|object|base)\b|http-equiv|\bsrc=|\bon\w+=|url\(|@import|\/api\/|mobile\.js|https?:|private-chat|redacted/i);
  for (const value of [host,login,served['x-forwarded-for']]) assert.ok(!page.includes(value));
  for (const change of [{referer:undefined},{'sec-fetch-user':undefined},
    {'sec-fetch-site':'same-site',referer:'https://'+host.split(':')[0]+':8450/'}]) {
    const fields=Object.entries({...external,...change}).filter(([,value])=>value!==undefined);
    const result=await send(port,'/',Object.fromEntries(fields));
    assert.equal(result.status,403);
    assert.deepEqual(result.raw,first.raw);
  }
  assert.deepEqual(await ok(control('status')),before);
  const next=await send(port,'/',{...served,'sec-fetch-site':'same-origin','sec-fetch-mode':'navigate',
    'sec-fetch-dest':'document','sec-fetch-user':'?1'});
  assert.equal(next.status,200);
  assert.deepEqual(next.raw,direct.raw);
  assert.equal((await phone('/api/session')).status,401);
  assert.equal((await send(port,'/private-link.html',served)).status,404);

  const {headers,cookie}=await enroll();
  async function opaque(path,extra={},data) {
    const result=await send(port,path,{...external,...extra},data);
    assert.equal(result.status,403);
    assert.match(result.headers['content-type'],/^application\/json/);
    assert.deepEqual(result.body,{});
    assert.equal(result.headers['set-cookie'],undefined);
  }
  for (const path of ['/?next=example','//example','/mobile.js','/private-link.html','/api/session','/api/models','/api/fleet'])
    await opaque(path);
  for (const path of ['/','/api/enroll','/api/unlock','/api/active','/api/logout','/api/models/import'])
    await opaque(path,headers,{});
  for (const extra of [{host:'wrong.test'},{'tailscale-user-login':'someone@example.test'},
    {'tailscale-user-login':[login,login]},{'tailscale-funnel-request':'?1'},
    {'x-forwarded-proto':'http'},{'x-forwarded-host':'other.test'},{'x-forwarded-for':'invalid'},
    {origin},{origin:'https://outside.test'},{origin:'null'},{referer:origin+'/'},
    {referer:origin+'@untrusted.example/'},{referer:'invalid'},{referer:'data:,invalid'},
    {'sec-fetch-mode':'cors'},{'sec-fetch-dest':'iframe'},{'sec-fetch-dest':'frame'},
    {'sec-fetch-dest':'empty'},{'sec-fetch-user':'?0'},{'sec-fetch-site':'same-origin'},
    {accept:'application/json'},{'sec-purpose':'prefetch'},{purpose:'prefetch'},
    {'x-printroom':'1'},{'x-printroom-instance':'example'},{'x-screen':'paired'},
    {authorization:'Bearer invalid'},{cookie},{cookie:cookie+'; '+cookie},{cookie:'__Host-PrintCircuitOwner=bad'},
    {'content-type':'application/json'},headers]) await opaque('/',extra);
  for (const name of ['accept','sec-fetch-mode','sec-fetch-dest','sec-fetch-user','sec-fetch-site','referer'])
    await opaque('/',{[name]:[external[name],external[name]]});
  assert.equal((await phone('/api/session',undefined,headers)).status,200);
  assert.equal((await ok(control('status'))).sessions,1);
});

test('the same catalog, profiles and slice records reach authenticated phones with revision guards',async t=>{
  const {start,phone,enroll,model}=await setup(t);
  await start();
  const {headers}=await enroll();
  const remote=(op='',data,extra)=>phone('/api/models'+(op?'/'+op:''),data,{...headers,...extra});
  assert.equal((await ok(remote())).ready,false);
  await ok(model('check',{}));
  const clean=await ok(remote('changes'));
  assert.deepEqual(Object.keys(clean),['library','profiles','jobs']);
  const {id,version}=await ok(remote('import',tetra,file({name:'Phone part.obj'})));
  const saved=await ok(model('changes'));
  assert.notEqual(saved.library,clean.library);
  assert.equal(saved.profiles,clean.profiles);
  assert.equal((await ok(model('detail',{id}))).revision,1);
  await ok(model('edit',{id,revision:1,changes:{title:'On the desktop'}}));
  assert.equal((await remote('edit',{id,revision:1,changes:{title:'Late edit'}})).status,409);
  const current=await ok(remote('detail',{id}));
  assert.equal(current.title,'On the desktop');
  assert.deepEqual((await remote('download',{id,version})).raw,tetra);
  assert.equal((await remote('thumbnail',{id,version})).headers['content-type'],'image/png');
  const config=await ok(remote('slice-config',{}));
  const profile=await ok(remote('slice-save',{name:'Phone profile',settings:settings(config.edition)}));
  assert.notEqual((await ok(model('changes'))).profiles,saved.profiles);
  const job=await ok(model('slice-queue',{model:id,version,revision:current.revision,
    sourceHash:current.versions[0].sha256,settings:profile.settings}));
  const waiting=await ok(remote('changes'));
  assert.notEqual(waiting.jobs,clean.jobs);
  const done=await until(()=>ok(remote('slice-job',{id:job.id})),item=>['completed','failed'].includes(item.status));
  assert.equal(done.status,'completed');
  assert.equal(done.info.layers,3);
  assert.notEqual((await ok(remote('changes'))).jobs,waiting.jobs);
  assert.equal((await remote('slice-preview',{id:job.id})).status,200);
});

test('revocation during a partial upload cannot save the original or continue its batch',async t=>{
  const {transport,start,model,control,enroll}=await setup(t);
  await start();
  await ok(model('check',{}));
  const {headers}=await enroll();
  const token=await ok(model('changes'));
  let finish;
  const pending=send(transport.backend,'/api/models/import',{...served,origin,'x-printroom':'1',
    ...headers,...file({name:'Interrupted.obj'})},tetra,complete=>finish=complete);
  await delay(30);
  assert.equal((await model('import',tetra,file({name:'Busy.obj'}))).status,429);
  await ok(control('revoke'));
  finish();
  assert.equal((await pending).status,403);
  assert.equal((await ok(model('list',{}))).total,0);
  assert.deepEqual(await ok(model('changes')),token);
  assert.equal((await model('import',tetra,file({name:'Recovered.obj'}))).status,200);
});

test('one active route keeps the owner host running and lost Serve ends all grants',async t=>{
  const {app,transport,start,control,phone,enroll}=await setup(t,300);
  const original=structuredClone(transport.config);
  await start();
  const {headers}=await enroll();
  await delay(370);
  assert(app.server.listening);
  assert.equal((await phone('/api/session',undefined,headers)).status,200);
  transport.lost();
  const state=await until(()=>ok(control('status')),r=>r.state==='off');
  assert.match(state.error,/Tailscale/);
  assert.deepEqual(transport.config,original);
  await start();
  assert.equal((await phone('/api/session',undefined,headers)).status,401);
  assert.equal((await ok(control('stop'))).state,'off');
  assert.equal(transport.closes,2);
  await until(()=>!app.server.listening,Boolean);
});

test('a pending start cannot survive cancellation or install a competing route',async t=>{
  const {control,transport}=await setup(t);
  const {ticket}=await ok(control('inspect'));
  const pending=control('start',{ticket,restricted:true});
  await until(()=>transport.opens,n=>n===1);
  assert.equal((await control('code')).status,409);
  assert.equal((await control('start',{ticket,restricted:true})).status,409);
  assert.equal((await ok(control('stop'))).state,'off');
  assert.equal((await pending).status,409);
  assert.equal(transport.closes,1);
  assert.equal(transport.opens,1);
  assert.equal(transport.backend,undefined);
});

test('a route changed during start is rejected without touching the other services',async t=>{
  const {control,transport}=await setup(t);
  const {ticket}=await ok(control('inspect'));
  const pending=control('start',{ticket,restricted:true});
  await until(()=>transport.opens,n=>n===1);
  transport.config.Foreground.fixture.Web[host].Handlers['/'].Proxy='http://127.0.0.1:49731';
  assert.equal((await pending).status,409);
  assert.equal(transport.closes,1);
  assert.deepEqual(transport.config,transportFixture().config);
  assert.equal((await ok(control('status'))).state,'off');
});

test('during shutdown and uncertain proxy removal the same loopback port stays occupied and denies all',async t=>{
  const {transport,start,control,enroll}=await setup(t);
  let release;
  const waiting=new Promise(resolve=>{release=resolve;});
  const open=transport.open;
  transport.open=(...args)=>{
    open(...args);
    return {close:async()=>{await waiting;throw Error('supervisor lost');}};
  };
  await start();
  const {headers}=await enroll();
  const port=transport.backend;
  const pending=control('stop');
  await until(()=>ok(control('status')),s=>s.state==='stopping');
  const session=()=>send(port,'/api/session',{...served,'x-printroom':'1',...headers});
  assert.equal((await session()).status,403);
  release();
  assert.equal((await ok(pending)).state,'guarded');
  assert.equal((await session()).status,403);
  assert.equal((await control('inspect')).status,409);
  delete transport.config.Foreground;
  assert.equal((await ok(control('stop'))).state,'off');
  await assert.rejects(session(),e=>e.code==='ECONNREFUSED');
});

test('a live proxy is withdrawn when the watchdog sees another identity or a public route',async t=>{
  for (const change of [s=>s.status.User[7].LoginName='different@example.test',
    s=>s.config.AllowFunnel={[host]:true},s=>s.status.Self.Online=false]) {
    const transport=transportFixture();
    const controller=remoteAccess({transport,verifyEvery:25,onActivity:()=>{},
      listen:async()=>54321,send:(_res,status,body)=>({status,body}),json:async req=>req.payload});
    t.after(()=>controller.close());
    const host='127.0.0.1:50200';
    const headers={host,'x-printroom':'1',origin:'http://'+host,'content-type':'application/json',
      'x-printroom-instance':'fixture'};
    const call=(op,payload={})=>controller.control({url:'/api/remote/'+op,method:'POST',payload,
      socket:{localAddress:'127.0.0.1',remoteAddress:'127.0.0.1'},headers,
      headersDistinct:Object.fromEntries(Object.entries(headers).map(([key,value])=>[key,[value]]))},
      {},{host,valid:()=>true});
    const {ticket}=await ok(call('inspect'));
    assert.equal((await ok(call('start',{ticket,restricted:true}))).state,'on');
    await ok(call('code'));
    change(transport);
    await until(()=>ok(call('status')),s=>s.state==='off');
    assert.equal(transport.closes,1);
    assert(!controller.busy());
    assert.equal((await call('code')).status,409);
  }
});

test('an enrolled phone can approve only its own exact review and cannot deliver or reconcile',async t=>{
  const {options,openings}=printFixture();
  const {model,start,phone,control,enroll}=await setup(t,0,options);
  await ok(model('check',{}));
  const part=await ok(model('import',tetra,file({name:'Review.obj'})));
  const {revision,versions}=await ok(model('detail',{id:part.id}));
  const {edition}=await ok(model('slice-config',{}));
  const {id}=await ok(model('slice-queue',{model:part.id,version:1,sourceHash:versions[0].sha256,
    revision,settings:settings(edition)}));
  await until(()=>ok(model('slice-job',{id})),r=>r.status==='completed');
  await start();
  const first=await enroll(),other=await enroll();
  const mobile=(op,data,headers=first.headers)=>phone('/api/models/print-'+op,data,headers);
  const view=await ok(mobile('review',{id}));
  const selection={id,printer:view.printers[0].id,slot:'0-1'};
  assert(!view.host && !view.studio && !view.ticket);
  assert(!JSON.stringify(view).match(/private-|1234ABCD|GFA00|Invisible|sqlite/));
  for (const op of ['review','approve','release','open','export']) {
    assert.equal((await mobile(op,{id},{})).status,401);
    assert.equal((await mobile(op,{id},{...first.headers,'x-printroom-csrf':'lost'})).status,401);
    assert.equal((await mobile(op,{id},{...first.headers,origin:'https://example.com'})).status,403);
    assert.equal((await mobile(op,{id},{...first.headers,'x-printroom-instance':'old'})).status,403);
  }
  const ready=await ok(mobile('review',selection));
  const confirm={id,ticket:ready.ticket,approved:true,confirmations:ready.checks.filter(c=>c.status==='confirm').map(c=>c.label)};
  assert.equal((await mobile('approve',confirm,other.headers)).status,409);
  assert.equal((await model('print-approve',confirm)).status,409);
  const approved=await ok(mobile('approve',confirm));
  assert(!approved.canDeliver);
  const claim={id,receipt:approved.receipt.id};
  for (const action of ['open','export','release','submit'])
    assert.equal((await mobile(action,{...claim,verified:true,state:'approved'})).status,403);
  assert.equal((await ok(model('print-review',{id}))).canDeliver,true);
  await ok(phone('/api/logout',{},first.headers));
  assert.equal((await model('print-export',claim)).status,409);
  const next=await ok(mobile('review',selection,other.headers));
  assert(next.ticket && !next.receipt);
  const again=await ok(mobile('approve',{...confirm,ticket:next.ticket},other.headers));
  await ok(control('revoke'));
  assert.equal((await model('print-open',{id,receipt:again.receipt.id})).status,409);
  assert.equal((await ok(model('print-review',{id}))).receipt,null);
  assert.equal(openings.length,0);
});

test('production shares only booking and inspection operations with an authenticated phone',async t=>{
  const {options}=printFixture();
  const {model,start,phone,enroll}=await setup(t,0,options);
  await ok(model('check',{}));
  const source={scope:'owner',records:{rolls:[{id:'roll',brand:'Track',material:'PLA',color:'#ffeeaa',capacity:1000,
    grams:100,tare:105,used:0,low:10,price:15,paidIn:'USD',location:'private-shelf',slot:'',tag:'c'.repeat(24)}],
    projects:[],passports:[],calibrations:[],planner:[],costPresets:[]}};
  const {ticket}=await ok(model('production-preview',source));
  await start();
  const {headers}=await enroll();
  const mobile=(op,data={},session=headers)=>phone('/api/models/production-'+op,data,session);
  for (const op of ['workshop','preview','enable','update','export','import','submit']) {
    assert.equal((await mobile(op,{...source,ticket,confirmed:true})).status,403);
  }
  assert.deepEqual(await ok(mobile('board')),{enabled:false});
  const library=(session=headers)=>phone('/api/models/list',{activity:true},session);
  assert.equal((await ok(library())).activityState.production,'off');
  await ok(model('production-enable',{...source,ticket,confirmed:true}));
  assert.equal((await library({})).status,401);
  assert.equal((await library({...headers,'x-printroom-csrf':'invalid'})).status,401);
  assert.equal((await library({...headers,'x-printroom-instance':'stale'})).status,403);
  assert.equal((await library({...headers,origin:'http://localhost'})).status,403);
  assert.equal((await phone('/api/models/library-list',{request:{},token:1},headers)).status,403);
  const cards=await ok(library());
  assert.equal(cards.activityState.production,'on');
  assert(!/private-|rolls|printers|cccccccccc|handoffs|sqlite|1234ABCD/.test(JSON.stringify(cards)));
  for (const op of ['board','feedback','quote','reserve','change']) {
    assert.equal((await mobile(op,{},{})).status,401);
    assert.equal((await mobile(op,{},{...headers,'x-printroom-csrf':'other'})).status,401);
    assert.equal((await mobile(op,{},{...headers,'x-printroom-instance':'old'})).status,403);
    assert.equal((await mobile(op,{},{...headers,origin:'http://localhost'})).status,403);
  }
  const data=await ok(mobile('board'));
  assert.equal(data.rolls[0].grams,100);
  assert.equal(data.printers.length,2);
  assert(!/private-|Invisible|cccccccccc|handoffs|sqlite|1234ABCD/.test(JSON.stringify(data)));
  assert.equal((await ok(mobile('feedback'))).printers[0].state,'idle');
  await ok(phone('/api/logout',{},headers));
  assert.equal((await mobile('board')).status,401);
  assert.equal((await mobile('change')).status,401);
  assert.equal((await library()).status,401);
});
