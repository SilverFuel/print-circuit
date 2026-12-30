import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,lstatSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync,unlinkSync,linkSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash,randomUUID} from 'node:crypto';
import {stagePlate} from '../print-handoff.mjs';
import {DatabaseSync} from 'node:sqlite';
import {Monitor} from '../monitor.mjs';
import {createApp} from '../server.mjs';
import {catalogOperation} from '../catalog.mjs';
import {modelStatus} from '../models.mjs';
import {printLedger} from '../print-ledger.mjs';
import {printOps} from '../print-service.mjs';
import {fixtureInstallation,settings,tetra} from './slice-fixture.mjs';
import {printFixture} from './print-fixture.mjs';

async function setup(t) {
  const folder=mkdtempSync(join(tmpdir(),'Print Circuit review '));
  const directory=join(folder,'models.local'),guards=join(directory,'handoffs');
  const installation=fixtureInstallation(folder);
  const fake=printFixture(),apps=[];
  const room={rows:[],warning:'No printers'};
  t.after(async()=>{
    for (const app of apps) await app.close();
    rmSync(folder,{recursive:true,force:true});
  });
  modelStatus(directory,true);
  const {id:model}=catalogOperation(directory,'import',{name:'Part.obj'},tetra);
  const {versions,revision}=catalogOperation(directory,'detail',{id:model});
  async function launch() {
    const app=createApp(new Monitor(room,{discover:assert.fail,subscribe:assert.fail}),0,false,()=>room,
      directory,{installation,...fake.options});
    apps.push(app);
    const origin='http://127.0.0.1:'+await app.listen();
    const {instance}=await (await fetch(origin+'/api/state')).json();
    const post=(op,data={},extra={})=>fetch(origin+'/api/models/'+op,{method:'POST',headers:{
      Origin:origin,'Content-Type':'application/json','X-Printroom':'1','X-Printroom-Instance':instance,...extra},
      body:JSON.stringify(data)});
    const ok=async(op,data)=>{
      const r=await post(op,data);
      const result=await r.json();
      assert.equal(r.status,200,op+' '+JSON.stringify(result));
      return result;
    };
    const queue=async(overrides={})=>{
      const {edition}=await ok('slice-config',{});
      const {id}=await ok('slice-queue',{model,revision,version:1,sourceHash:versions[0].sha256,settings:settings(edition,overrides)});
      for (let i=0;i<250;i++) {
        const job=await ok('slice-job',{id});
        if (job.status==='completed') return job;
        assert(['queued','running'].includes(job.status),String(job.message));
        await delay(10);
      }
      assert.fail('Slice did not finish');
    };
    return {app,origin,post,ok,queue};
  }
  const service=await launch();
  const {id,sha256}=await service.queue();
  const view=await service.ok('print-review',{id});
  assert.equal(view.archiveHash,sha256);
  assert.equal(view.ticket,null);
  assert(!JSON.stringify(view).match(/private-|1234ABCD|GFA00|Invisible|sqlite/));
  const printer=view.printers[0].id;
  const selection={id,printer,slot:'0-1'};
  const review=()=>service.ok('print-review',selection);
  const decision=async()=>{
    const r=await review();
    assert(r.ticket,JSON.stringify(r));
    assert.equal(r.expires-r.now,120000);
    return {id,ticket:r.ticket,approved:true,confirmations:r.checks.filter(c=>c.status==='confirm').map(c=>c.label)};
  };
  const approve=async()=>{
    const r=await service.ok('print-approve',await decision());
    assert(r.canDeliver);
    assert.equal(r.receipt.state,'approved');
    assert.equal(r.receipt.expires-r.now,300000);
    return {id,receipt:r.receipt.id};
  };
  return {directory,guards,installation,model,launch,id,selection,review,decision,approve,...fake,...service};
}
const status=async(promise,expected=409)=>assert.equal((await promise).status,expected);

test('review requires a direct owner, exact inputs, a printer and a compatible slot',async t=>{
  const {id,selection,guards,openings,post,ok,origin}=await setup(t);
  for (const op of [...printOps,'@inspect-plate','print','print-submit','print-skip','print-open?force=1']) {
    await status(fetch(origin+'/api/models/'+op),403);
    for (const extra of [{Origin:'null'},{'X-Printroom-Instance':'stale'},{'X-Printroom':'0'},
      {'Content-Type':'text/plain'},{'X-Screen':'paired'},{'X-Forwarded-For':'127.0.0.1'},
      {'X-Printroom-CSRF':'mobile'},{'Content-Encoding':'gzip'},{'Tailscale-User-Login':'another'}])
      await status(post(op,{id},extra),403);
    if (!printOps.has(op)) await status(post(op,{id}),403);
    else await status(post(op,{id,path:'/untrusted',force:true}),400);
  }
  for (const edits of [{slot:'0-2'},{slot:'0-3'},{printer:'a'.repeat(24)}]) {
    const r=await ok('print-review',{...selection,...edits});
    assert(!r.ticket && r.checks.some(c=>c.status==='block'));
  }
  await status(post('print-review',{id,slot:'0-1'}),400);
  await status(post('print-release',{id,receipt:randomUUID(),state:'opened',verified:true}));
  assert(!existsSync(guards));
  assert(!openings.length);
});

test('consent must cover every check exactly once and cannot be replayed after state changes',async t=>{
  const {post,decision,advance,send,openings,ready,guards,approve,review}=await setup(t);
  for (const fields of [{approved:false},{confirmations:[]},{confirmations:['Build plate','Build plate']},
    {approved:'yes'},{printer:'other'},{ticket:'no'}])
    await status(post('print-approve',{...await decision(),...fields}),400);
  const old=await decision();
  advance(120001);
  send();
  await status(post('print-approve',old));
  const changed=await decision();
  send({gcode_state:'RUNNING'});
  send();
  await status(post('print-approve',changed));
  const renamed=await decision();
  ready.name='Another printer';
  await status(post('print-approve',renamed));
  const approved=await approve();
  send({print_error:10});
  const blocked=await review();
  assert.equal(blocked.canDeliver,false);
  await status(post('print-open',approved));
  await status(post('print-export',approved));
  send();
  await status(post('print-open',approved));
  advance(300001);
  send();
  await status(post('print-export',approved));
  assert((await review()).ticket);
  assert(!existsSync(guards));
  assert.deepEqual(openings,[]);
});

test('racing owners get one approval and one byte-exact download, with durable cross-job deduplication',async t=>{
  const {directory,guards,app,id,queue,decision,selection,review,post,ok,launch,openings}=await setup(t);
  const a=await decision(),b=await decision();
  const responses=await Promise.all([a,b,a].map(body=>post('print-approve',body)));
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409,409]);
  const {receipt}=await responses.find(r=>r.ok).json();
  const claim={id,receipt:receipt.id};
  assert(!existsSync(guards));
  assert.equal((await ok('slice-job',{id})).handoff,'approved');
  assert.equal((await ok('slice-jobs')).jobs[0].handoff,'approved');
  const exports=await Promise.all([post('print-export',claim),post('print-export',claim)]);
  assert.deepEqual(exports.map(r=>r.status).sort(),[200,409]);
  const result=exports.find(r=>r.ok);
  assert.match(result.headers.get('content-disposition'),/Print-Circuit-approved-.*\.gcode\.3mf$/);
  assert.deepEqual(await result.arrayBuffer(),await (await post('slice-project',{id})).arrayBuffer());
  assert(!openings.length);
  assert.equal((await review()).receipt.state,'claimed');
  await status(post('print-open',claim));
  await status(post('print-release',{...claim,state:'approved',verified:true}));
  await status(post('print-release',{...claim,state:'claimed',verified:false}),400);
  const other=await queue();
  assert.equal((await ok('print-review',{id:other.id})).receipt.job,id);
  assert.equal((await ok('print-review',{...selection,id:other.id})).ticket,null);
  assert.equal(printLedger(directory).list().length,1);
  if (process.platform!=='win32') assert.equal(lstatSync(join(guards,'guard.sqlite')).mode&0o077,0);
  await app.close();
  const next=await launch();
  assert.equal((await next.ok('print-review',{id})).receipt.state,'claimed');
  await status(next.post('print-export',claim));
  const release={...claim,state:'claimed',verified:true};
  await next.ok('print-release',release);
  await status(next.post('print-release',release));
  assert((await next.ok('print-review',selection)).ticket);
  await status(next.post('print-approve',a));
});

test('one local document request outlives a second service and a racing release',async t=>{
  const {id,app,guards,approve,ok,post,launch,studio,openings}=await setup(t);
  const pending=await approve();
  const other=await launch();
  const {promise:started,resolve:ready}=Promise.withResolvers();
  const {promise:wait,resolve:finish}=Promise.withResolvers();
  const open=studio.open;
  studio.open=async(...args)=>{await open(...args); ready(); await wait;};
  const request=post('print-open',pending);
  try {
    await Promise.race([started,request.then(r=>assert.fail('Unexpected handoff response '+r.status))]);
    const release={...pending,state:'uncertain',verified:true};
    await status(post('print-release',release));
    await status(other.post('print-release',release));
    await status(post('print-export',pending));
    assert.equal(openings.length,1);
    assert.equal((await ok('print-review',{id})).receipt.state,'uncertain');
    const opened=openings[0];
    assert.equal(join(guards,'Plate-'+pending.receipt+'.gcode.3mf'),opened.path);
    assert.deepEqual(opened.bytes,Buffer.from(await (await post('slice-project',{id})).arrayBuffer()));
    if (process.platform!=='win32') assert.equal(lstatSync(opened.path).mode&0o777,0o400);
  } finally { finish(); }
  const result=await request;
  assert.equal(result.status,200);
  assert.equal((await result.json()).receipt.state,'opened');
  await status(post('print-open',pending));
  await app.close();
  await other.ok('print-release',{...pending,state:'opened',verified:true});
  assert(!existsSync(openings[0].path));
  assert.deepEqual(readdirSync(guards),['guard.sqlite']);
});

test('an ambiguous Studio exit survives restart and cannot automatically fall back to an export',async t=>{
  const {app,launch,studio,post,approve,review,selection,id}=await setup(t);
  const pending=await approve();
  let launches=0;
  studio.open=async()=>{ launches++; throw Error('/private/home/secret'); };
  const failed=await post('print-open',pending);
  assert.equal(failed.status,409);
  const msg=(await failed.json()).error;
  assert.match(msg,/unconfirmed/);
  assert(!msg.includes('secret'));
  assert.equal((await review()).receipt.state,'uncertain');
  await app.close();
  const next=await launch();
  const prior=await next.ok('print-review',{id});
  assert.equal(prior.receipt.state,'uncertain');
  assert(!prior.ticket && !prior.canDeliver);
  await status(next.post('print-open',pending));
  await status(next.post('print-export',pending));
  assert.equal(launches,1);
  await next.ok('print-release',{...pending,state:'uncertain',verified:true});
  assert((await next.ok('print-review',selection)).ticket);
});

test('failed verification, stale reports and archival during verification never open a document',async t=>{
  const {studio,guards,approve,post,ok,review,model,openings,advance,send}=await setup(t);
  const pending=await approve();
  const release=()=>ok('print-release',{...pending,state:'approved',verified:true});
  studio.verify=async()=>{ advance(90001);return 'fixture'; };
  await status(post('print-open',pending));
  assert(!existsSync(guards));
  await release();
  send();
  const {revision}=await ok('detail',{id:model});
  const next=await approve();
  studio.verify=async()=>{
    await ok('edit',{id:model,revision,changes:{archived:true}});
    return 'fixture';
  };
  await status(post('print-open',next));
  const result=await review();
  assert(!result.ticket && !result.canDeliver && result.receipt.id===next.receipt);
  assert(!existsSync(guards));
  assert.deepEqual(openings,[]);
  await ok('print-release',{...next,state:'approved',verified:true});
});

test('an interrupted or changed preview never enables the reviewed path',async t=>{
  const {post,directory,approve,review,openings,guards,id}=await setup(t);
  const pending=await approve();
  const db=new DatabaseSync(join(directory,'slices.sqlite'));
  try {
    db.prepare("UPDATE results SET data=? WHERE job=? AND kind='geometry'").run(Buffer.from('private'),id);
  } finally { db.close(); }
  const result=await review();
  assert.equal(result.archiveHash,null);
  assert.equal(result.checks[0].status,'block');
  assert(!JSON.stringify(result).includes('private'));
  assert.equal(result.canDeliver,false);
  await status(post('print-open',pending),503);
  assert(!existsSync(guards));
  assert(!openings.length);
});

test('reconciliation never removes a replaced or linked document and corruption never clears a hold',async t=>{
  const {post,ok,openings,approve,guards,id}=await setup(t);
  const pending=await approve();
  await ok('print-open',pending);
  const {path}=openings[0];
  const release={...pending,state:'opened',verified:true};
  const other=join(guards,'linked');
  linkSync(path,other);
  await status(post('print-release',release),503);
  assert(existsSync(path));
  unlinkSync(other);
  chmodSync(path,0o600);
  writeFileSync(path,'Unrelated replacement');
  await status(post('print-release',release));
  assert.equal(readFileSync(path,'utf8'),'Unrelated replacement');
  const db=new DatabaseSync(join(guards,'guard.sqlite'));
  try { db.exec("UPDATE holds SET proof=lower(hex(randomblob(32)))"); }
  finally {db.close();}
  await status(post('print-review',{id}),503);
  await status(post('print-release',release),503);
  assert.equal((await post('slice-project',{id})).status,200);
  assert.equal((await ok('slice-job',{id})).status,'completed');
});

test('restarting discards unused approvals, and missing model storage does not break monitoring',async t=>{
  const {approve,app,launch,selection,guards}=await setup(t);
  const grant=await approve();
  await app.close();
  const other=await launch();
  await status(other.post('print-export',grant));
  assert((await other.ok('print-review',selection)).ticket);
  assert(!existsSync(guards));
  const room={rows:[],warning:'No printers'};
  const empty=createApp(new Monitor(room,{}),0,false,()=>room,null);
  await empty.close();
});

test('closing the host holds queue ownership until a pending document request settles',async t=>{
  const {app,approve,studio,launch,post,openings}=await setup(t);
  const pending=await approve();
  const other=await launch();
  const {promise:started,resolve:ready}=Promise.withResolvers();
  const {promise:wait,resolve:finish}=Promise.withResolvers();
  const open=studio.open;
  studio.open=async(...args)=>{await open(...args); ready(); await wait;};
  const request=post('print-open',pending).catch(()=>null); // shutdown closes HTTP
  let stopping;
  try {
    await Promise.race([started,request.then(()=>assert.fail('Expected a pending handoff'))]);
    stopping=app.close();
    await status(other.post('print-release',{...pending,state:'uncertain',verified:true}));
    assert(existsSync(openings[0].path));
  } finally { finish(); await stopping; }
  await request;
  assert.equal((await other.ok('print-review',{id:pending.id})).receipt.state,'opened');
  await status(other.post('print-open',pending));
  assert.equal(openings.length,1);
  await other.ok('print-release',{...pending,state:'opened',verified:true});
});

test('large staged files require current authorization and only one successful release',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'Print Circuit readback '));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const bytes=Buffer.alloc(1024*1024+41,73);
  const hash=createHash('sha256').update(bytes).digest('hex');
  const ledger=printLedger(folder),job=randomUUID(),id=randomUUID();
  const path=ledger.claim({job,id,state:'uncertain',printer:'a'.repeat(24),model:'P1S',material:'PLA',
    slot:'0-1',label:'AMS 1 · Slot 1',archive:hash,content:hash,setup:hash,decision:hash,color:null,created:Date.now()});
  await stagePlate(path,bytes,hash);
  const release=(valid=()=>true)=>ledger.release(job,id,'uncertain',valid);
  await assert.rejects(release(()=>false),{status:409});
  assert.equal(ledger.list().length,1);
  assert(existsSync(path));
  const pair=await Promise.allSettled([release(),release()]);
  assert.deepEqual(pair.map(r=>r.status).sort(),['fulfilled','rejected']);
  assert(!existsSync(path));
  assert.deepEqual(ledger.list(),[]);
});
