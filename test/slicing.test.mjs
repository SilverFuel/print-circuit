import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,linkSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createApp} from '../server.mjs';
import {Monitor} from '../monitor.mjs';
import {modelStatus} from '../models.mjs';
import {catalogOperation} from '../catalog.mjs';
import {sliceService,sliceEndpoints} from '../slice-service.mjs';
import {sliceSession,sliceStore} from '../slice-store.mjs';
import {stockProfiles} from '../slice-profiles.mjs';
import {fixtureInstallation,fixturePlate,settings,tetra,code} from './slice-fixture.mjs';

const yes=()=>true;
const status=n=>e=>e.status===n;
const sha=v=>createHash('sha256').update(v).digest('hex');
async function until(read,done=value=>value) {
  for (let i=0;i<250;i++) {
    const value=await read();
    if (done(value)) return value;
    await delay(20);
  }
  assert.fail('Timed out waiting for slicing status');
}
function fixture(t,create=true) {
  const root=mkdtempSync(join(tmpdir(),'Print Circuit service – '));
  const dir=join(root,'models.local');
  const installation=fixtureInstallation(root);
  const stock=stockProfiles(installation);
  const makeSettings=o=>settings(stock.select().edition,o);
  const catalog=(...args)=>catalogOperation(dir,...args);
  const running=[];
  t.after(async()=>{
    for (const svc of running) await svc.close();
    rmSync(root,{recursive:true,force:true});
  });
  function serve(run,install=installation) {
    const svc=sliceService(dir,{installation:install,run});
    running.push(svc);
    const call=(op,data={})=>svc.run('slice-'+op,data,yes);
    const watch=(id,state)=>until(()=>call('job',{id}),job=>job.status===state);
    return {call,watch,svc};
  }
  async function http(run,idle=0,install=installation) {
    const room={rows:[],warning:'No printers'};
    const app=createApp(new Monitor(room,{discover:assert.fail,subscribe:assert.fail}),idle,false,()=>room,dir,
      {installation:install,run});
    running.push(app);
    const origin='http://127.0.0.1:'+await app.listen();
    const state=async()=>(await fetch(origin+'/api/state')).json();
    const {instance}=await state();
    const send=(op,data={},extra={})=>fetch(origin+'/api/models/'+op,{method:'POST',headers:{
      Origin:origin,'Content-Type':'application/json','X-Printroom':'1','X-Printroom-Instance':instance,...extra},
      body:JSON.stringify(data)});
    const ok=async(op,data={})=>{
      const res=await send('slice-'+op,data);
      const body=await res.json();
      assert.equal(res.status,200,body.error||op);
      return body;
    };
    return {app,send,ok,state,origin,instance};
  }
  function add(name,content) {
    const {id}=catalog('import',{name},content);
    const {versions,revision}=catalog('detail',{id});
    return {model:id,revision,version:1,sourceHash:versions[0].sha256,settings:makeSettings()};
  }
  if (create) modelStatus(dir,true);
  const source=create?add('Local private part.obj',tetra):null;
  const queue=o=>({...source,settings:makeSettings(o)});
  return {dir,root,installation,source,queue,makeSettings,catalog,serve,http,add};
}
test('the complete slicing API is limited to the direct owner and refuses runner internals',async t=>{
  const {dir,http}=fixture(t,false);
  const {send,origin,ok,state}=await http(assert.fail,0,null);
  for (const op of sliceEndpoints) {
    assert.equal((await fetch(origin+'/api/models/'+op)).status,403);
    for (const extra of [{Origin:''},{Origin:'https://example.org'},{'X-Printroom-Instance':'old'},
      {'X-Screen':'paired'},{'X-Printroom':'0'},{'Content-Type':'text/plain'},{Forwarded:'for=owner'},
      {'X-Forwarded-Host':'test'},{'Tailscale-User-Login':'test'}]) assert.equal((await send(op,{},extra)).status,403,op);
    assert.equal((await send(op,{})).status,409);
  }
  for (const op of ['@claim','@interrupt','@prepare','@finish','@fail','@running','slice-queue?a=1',
    'slice','slice-run','slice-print','print','approve','slice-ams']) assert.equal((await send(op)).status,403);
  assert(!existsSync(dir));
  modelStatus(dir,true);
  const config=await ok('config');
  assert.equal(config.available,false);
  assert.match(config.message,/Bambu Studio/);
  assert.deepEqual((await ok('jobs')).jobs,[]);
  assert(!existsSync(join(dir,'slices.sqlite')));
  assert(!existsSync(join(dir,'.slices.lock')));
  assert.equal((await send('slice-config',{path:'from-client'})).status,400);
  assert.equal((await send('slice-queue',{executable:'untrusted'})).status,400);
  assert(!JSON.stringify(await state()).includes('slices.sqlite'));
});
test('the owner can save, rename and remove profiles and download an immutable verified result',async t=>{
  const {dir,http,source,makeSettings}=fixture(t);
  const before=readFileSync(join(dir,'library.sqlite'));
  let archive;
  const {ok,send,state}=await http(async({folder,prepared})=>{
    archive=fixturePlate(folder,prepared);
    return [];
  });
  const cfg=await ok('config');
  assert.equal(cfg.available,true);
  assert(!JSON.stringify(cfg).includes('fixture-only'));
  const created=await ok('save',{name:'My fixture',settings:source.settings});
  assert.equal((await send('slice-save',{name:'Unsafe',settings:makeSettings({args:[]})})).status,400);
  const target={id:created.id,revision:created.revision};
  const updated=await ok('save',{...target,name:'Updated fixture',settings:makeSettings({copies:3})});
  assert.equal((await send('slice-remove',target)).status,409);
  const job=await ok('queue',{...source,settings:updated.settings});
  assert.equal(job.status,'queued');
  const done=await until(()=>ok('job',{id:job.id}),r=>r.status==='completed'||r.status==='failed');
  assert.equal(done.status,'completed',done.message);
  assert.equal(done.info.seconds,440);
  assert.equal(done.info.grams,5.25);
  assert.equal(done.info.layers,3);
  assert.equal(done.sha256,sha(archive));
  assert(!JSON.stringify(done).includes('fixture-only'));
  assert.deepEqual(done.settings,updated.settings);
  assert.equal((await ok('jobs',{model:source.model,version:1})).total,1);
  assert.equal((await ok('jobs',{model:source.model,version:2})).total,0);
  assert.equal((await ok('layers',{id:job.id})).layers[2].end,9);
  for (const [op,bytes] of [['project',archive],['gcode',code],['preview',null]]) {
    const res=await send('slice-'+op,{id:job.id});
    assert.equal(res.status,200);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal(res.headers.get('x-content-type-options'),'nosniff');
    assert.equal(res.headers.get('content-type'),'application/octet-stream');
    if (bytes) {
      assert.match(res.headers.get('content-disposition'),/^attachment; filename\*=UTF-8''Print-Circuit-v1-/);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
    } else assert.equal((await res.arrayBuffer()).byteLength,9*6*4);
  }
  await ok('remove',{id:updated.id,revision:updated.revision});
  assert.equal((await ok('config')).profiles.length,0);
  assert.deepEqual((await ok('job',{id:job.id})).settings,updated.settings);
  assert(!JSON.stringify(await state()).includes('Local private part'));
  assert.deepEqual(readFileSync(join(dir,'library.sqlite')),before);
});
test('model identity, version, archive state and format gate every new request',async t=>{
  const {source,serve,catalog,add}=fixture(t);
  let starts=0;
  const {call,watch}=serve(async({folder,prepared})=>{starts++; fixturePlate(folder,prepared);return [];});
  for (const changes of [{sourceHash:'a'.repeat(64)},{version:12},{revision:2}])
    await assert.rejects(call('queue',{...source,...changes}),status(409));
  const step=Buffer.from("ISO-10303-21;HEADER;ENDSEC;DATA;#1=CARTESIAN_POINT('',(0.,0.,0.));"+
    "#2=CARTESIAN_POINT('',(20.,5.,12.));ENDSEC;END-ISO-10303-21;");
  for (const bad of [add('Already sliced.gcode',code),add('Approximation.step',step)])
    await assert.rejects(call('queue',bad),status(422));
  assert.equal((await call('jobs')).total,0);
  const {model:id}=source;
  catalog('import',{id,revision:1,name:'Latest.gcode'},Buffer.concat([code,Buffer.from('\n; new')]));
  await assert.rejects(call('queue',source),status(409));
  const old=await call('queue',{...source,revision:2});
  assert.equal((await watch(old.id,'completed')).version,1);
  catalog('edit',{id,revision:2,changes:{archived:true}});
  await assert.rejects(call('queue',{...source,revision:3}),status(409));
  assert.equal(starts,1);
  assert.deepEqual(Buffer.from(catalog('download',{id,version:1}).binary),tetra);
});

test('first-use races acquire a single session, cancel both active and waiting jobs, and clean temporary files',async t=>{
  const {serve,source,queue,dir}=fixture(t);
  let folder,count=0;
  const {call,svc}=serve(async ctx=>{
    count++;
    folder=ctx.folder;
    ctx.progress('Slicing layers');
    await delay(10000,null,{signal:ctx.signal});
    return [];
  });
  const [,,first]=await Promise.all([call('jobs'),call('jobs'),call('queue',source)]);
  await until(()=>folder);
  assert(svc.busy() && existsSync(folder));
  assert.equal((await call('job',{id:first.id})).stage,'Slicing layers');
  const other=serve(assert.fail);
  await assert.rejects(other.call('jobs'),status(409));
  await assert.rejects(call('queue',source),status(409));
  const second=await call('queue',queue({copies:2}));
  assert.equal((await call('cancel',{id:second.id})).status,'cancelled');
  const library=join(dir,'library.sqlite');
  renameSync(library,library+'.paused');
  try {
    assert.equal((await call('cancel',{id:first.id})).status,'cancelled');
    await until(()=>!svc.busy());
  } finally { renameSync(library+'.paused',library); }
  assert(!existsSync(folder));
  assert.equal(count,1);
  await assert.rejects(call('project',{id:first.id}),status(409));
  await svc.close();
  assert((await other.call('jobs')).jobs.every(j=>j.status==='cancelled'));
});
test('shutdown persists interrupted work without rerunning it, even after a prior abrupt stop',async t=>{
  const {dir,serve,source,queue}=fixture(t);
  let folder;
  const {svc,call}=serve(async ctx=>{
    folder=ctx.folder;
    await delay(10000,null,{signal:ctx.signal});
    return [];
  });
  await call('queue',source);
  await until(()=>folder);
  await call('queue',queue({rotateX:90}));
  await Promise.all([svc.close(),svc.close()]);
  assert(!existsSync(folder));
  const store=sliceStore(dir);
  assert(store.jobs().jobs.every(j=>j.status==='interrupted'));
  const {revision,...sourceData}=source;
  store.enqueue({...sourceData,engine:'test',title:'Unfinished',filename:'Old.obj'});
  store.claim();
  const restarted=serve(assert.fail,null);
  const rows=await restarted.call('jobs');
  assert.equal(rows.jobs.length,3);
  assert(rows.jobs.every(j=>j.status==='interrupted'));
  assert.equal((await restarted.call('config')).available,false);
  assert(!restarted.svc.busy());
});
test('one failed or incomplete slice never publishes artifacts, blocks the queue, or leaks raw errors',async t=>{
  const {serve,queue}=fixture(t);
  let running=0,max=0;
  const calls=[],folders=[];
  const {call,watch,svc}=serve(async({folder,prepared})=>{
    max=Math.max(max,++running);
    folders.push(folder);
    calls.push(prepared.copies);
    try {
      await delay(45);
      if (prepared.copies===1) throw Error('private path '+folder);
      if (prepared.copies===3) fixturePlate(folder,prepared);
      return [];
    } finally {running--;}
  });
  const a=await call('queue',queue({copies:1}));
  const b=await call('queue',queue({copies:2}));
  const c=await call('queue',queue({copies:3}));
  await watch(c.id,'completed');
  await until(()=>!svc.busy());
  assert.deepEqual(calls,[1,2,3]);
  assert.equal(max,1);
  assert.equal(new Set(folders).size,3);
  assert(!folders.some(existsSync));
  for (const id of [a.id,b.id]) {
    const job=await call('job',{id});
    assert.equal(job.status,'failed');
    assert(!job.message.includes('private'));
    for (const op of ['gcode','preview','layers','project']) await assert.rejects(call(op,{id}),status(409));
  }
  await svc.close();
  const offline=serve(assert.fail,null);
  assert.equal((await offline.call('config')).available,false);
  assert.deepEqual(Buffer.from((await offline.call('gcode',{id:c.id})).binary),code);
});
test('closing the last browser connection lets the active job finish before idle exit',async t=>{
  const {http,source,dir}=fixture(t);
  const hold=Promise.withResolvers();
  let folder;
  const {app,ok,origin}=await http(async ctx=>{
    folder=ctx.folder;
    await Promise.race([hold.promise,delay(5000,null,{signal:ctx.signal,ref:false})]);
    ctx.signal.throwIfAborted();
    fixturePlate(folder,ctx.prepared);
    return [];
  },450);
  const controller=new AbortController();
  const res=await fetch(origin+'/api/window',{signal:controller.signal});
  assert(res.ok);
  const {id}=await ok('queue',source);
  await until(()=>folder);
  controller.abort();
  try {
    await delay(1000);
    assert(app.server.listening);
    assert.equal((await ok('job',{id})).status,'running');
  } finally {hold.resolve();}
  await until(()=>!app.server.listening);
  await app.close();
  assert(!existsSync(folder));
  assert.equal(sliceStore(dir).get(id).status,'completed');
});

test('an unexpected queue lock can never replace or open a linked owner file',t=>{
  const {dir,root}=fixture(t);
  const marker=join(dir,'.slices.lock'),extra=join(root,'owner');
  writeFileSync(extra,'',{mode:0o600});
  linkSync(extra,marker);
  assert.throws(()=>sliceSession(dir,true),status(503));
  assert(!existsSync(marker+'-journal'));
  assert.equal(readFileSync(extra).length,0);
  rmSync(marker);
  writeFileSync(marker,'unfamiliar file',{mode:0o600});
  assert.throws(()=>sliceSession(dir,true),status(503));
  assert.equal(readFileSync(marker,'utf8'),'unfamiliar file');
});
test('a waiting job cannot silently switch the installed presets or replace a pinned model version',async t=>{
  const {queue,serve,installation,catalog,source}=fixture(t);
  let starts=0;
  const hold=Promise.withResolvers();
  const {call,watch,svc}=serve(async({folder,prepared})=>{
    starts++;
    await hold.promise;
    fixturePlate(folder,prepared);
    return [];
  });
  const a=await call('queue',source);
  await until(()=>starts);
  const b=await call('queue',queue({copies:2}));
  const path=join(installation.resources,'profiles','BBL','machine','template.json');
  try {
    catalog('import',{name:'Updated.gcode',id:source.model,revision:1},code);
    writeFileSync(path,readFileSync(path,'utf8')+'\n');
  } finally {hold.resolve();}
  const done=await watch(a.id,'completed');
  assert.equal(done.version,1);
  assert.equal(done.sourceHash,sha(tetra));
  assert.equal(done.filename,'Local private part.obj');
  const failed=await watch(b.id,'failed');
  assert.match(failed.message,/presets changed/);
  assert.equal(starts,1);
  await until(()=>!svc.busy());
});
