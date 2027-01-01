// Full loopback boundary with the normal library, workers, plate evidence,
// print grants and production database. Only the equipment and Studio are fake.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {Monitor} from '../monitor.mjs';
import {createApp} from '../server.mjs';
import {catalogOperation} from '../catalog.mjs';
import {modelStatus} from '../models.mjs';
import {productionOps} from '../production-service.mjs';
import {fixtureInstallation,fixturePlate,settings,tetra} from './slice-fixture.mjs';
import {printFixture} from './print-fixture.mjs';

function inventory(grams) {
  const roll={id:'stock',brand:'Sample',material:'PLA',color:'#5ca48e',capacity:1000,grams,
    price:20,paidIn:'USD',low:15,location:'Box',used:0,tare:210,slot:'',tag:''};
  return {rolls:[roll],planner:[],projects:[],calibrations:[],passports:[],costPresets:[]};
}
const rates={currency:'USD',watts:120,energy:.14,machine:1.25,labor:18,minutes:4,extra:0};
const fields=({id,sha256})=>({job:id,sha256});
async function status(result,code=409) {
  const resp=await result;
  assert.equal(resp.status,code,await resp.text());
}
async function owner(t,{grams=100,enable=true,copies=1,machine='P1S',freshConnections=false}={}) {
  const folder=mkdtempSync(join(tmpdir(),'Production ledger '));
  const directory=join(folder,'models.local');
  const fake=printFixture();
  const {printSnapshot,now}=fake.options;
  const installation=fixtureInstallation(folder);
  modelStatus(directory,true);
  const {id:model}=catalogOperation(directory,'import',{name:'Fairing.obj'},tetra);
  const {versions,revision}=catalogOperation(directory,'detail',{id:model});
  const room={rows:[],warning:'No printers'};
  const launch=()=>createApp(new Monitor(room,{discover:assert.fail,subscribe:assert.fail}),0,false,()=>room,
    directory,{installation,...fake.options,printSnapshot() {
      const view=printSnapshot();
      if (machine==='H2C') {
        const h=view.devices[1],p=view.devices[0];
        view.devices[1]={...p,id:h.id,model:h.model,name:h.name};
        p.hidden=true;
      }
      return view;
    },run:async({folder,prepared})=>{
      fixturePlate(folder,prepared,undefined,prepared.copies);
      return [];
    }});
  let app,origin,instance;
  t.after(async()=>{await app?.close();rmSync(folder,{recursive:true,force:true});});
  const transportHeaders=freshConnections?{Connection:'close'}:{};
  const restart=async()=>{
    await app?.close();
    app=launch();
    origin='http://127.0.0.1:'+await app.listen();
    ({instance}=await (await fetch(origin+'/api/state',{headers:transportHeaders})).json());
  };
  await restart();
  const post=(op,data={},headers={})=>fetch(origin+'/api/models/'+op,{method:'POST',headers:{
    ...transportHeaders,Origin:origin,'Content-Type':'application/json','X-Printroom':'1','X-Printroom-Instance':instance,...headers},
    body:JSON.stringify(data)});
  const ok=async(op,data)=>{
    const response=await post(op,data);
    const body=await response.json();
    assert.equal(response.status,200,op+' '+body.error);
    return body;
  };
  const queue=async(count,overrides={})=>{
    const {edition}=await ok('slice-config');
    const {id}=await ok('slice-queue',{model,revision,version:1,sourceHash:versions[0].sha256,
      settings:settings(edition,{machine:'Bambu Lab '+machine+' 0.4 nozzle',copies:count,...overrides})});
    for (let i=0;i<400;i++) {
      const row=await ok('slice-job',{id});
      if (row.status==='completed') return row;
      assert(['queued','running'].includes(row.status),String(row.message));
      await delay(10);
    }
    assert.fail('Slice did not finish');
  };
  const data={scope:'owner',records:inventory(grams)};
  const board=()=>ok('production-board');
  const workshop=()=>ok('production-workshop');
  const seed=async()=>{
    const {ticket}=await ok('production-preview',data);
    return ok('production-enable',{...data,ticket,confirmed:true});
  };
  if (!enable) return {post,ok,board,workshop,seed,data};
  await seed();
  const job=await queue(copies);
  const {printers}=await board(),printer=printers[0].id;
  const request=async(row=job,extra={})=>({...fields(row),printer,revision:(await board()).revision,
    plan:{rollId:'stock',start:now(),margin:2,prep:5,cool:10,rates,...extra}});
  const reserve=async(row,extra)=>ok('production-reserve',{...await request(row,extra),confirmed:true});
  const change=async(event)=>ok('production-change',{revision:(await board()).revision,event});
  const approve=async(row=job)=>{
    const {id}=row;
    const view=await ok('print-review',{id,printer,slot:'0-1'});
    assert(view.ticket,JSON.stringify(view.checks));
    assert(view.checks.some(r=>r.label==='Production' && r.status==='confirm'));
    const ack=await ok('print-approve',{id,ticket:view.ticket,approved:true,
      confirmations:view.checks.filter(r=>r.status==='confirm').map(r=>r.label)});
    return {id,receipt:ack.receipt.id};
  };
  const open=async(row=job)=>{
    const grant=await approve(row);
    assert.equal((await ok('print-open',grant)).receipt.state,'opened');
    return grant;
  };
  const release=grant=>ok('print-release',{...grant,state:'opened',verified:true});
  const start=async()=>{
    const {id}=await reserve();
    const grant=await open();
    await change({id,action:'start',confirmed:true});
    return {id,grant};
  };
  const inspection=(id,fields={})=>({id,action:'finish',good:copies,rejected:0,grams:5,minutes:7,confirmed:true,...fields});
  return {directory,restart,post,ok,board,workshop,queue,job,now,request,reserve,change,approve,open,release,start,printer,inspection,...fake};
}

test('P6-01 competing reservations cannot overbook the same roll',async t=>{
  const {post,board,request,now}=await owner(t,{grams:10});
  const book=async start=>post('production-reserve',{...await request(undefined,{start}),printer:'',confirmed:true});
  const responses=await Promise.all([book(now()),book(now()+3600000)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  await status(book(now()+7200000));
  const state=await board();
  assert.equal(state.runs.length,1);
  assert.deepEqual([state.rolls[0].reserved,state.rolls[0].grams],[7.25,10]);
});

test('P6-02 reslicing invalidates approval and recalculates time, stock and cost before replacement',async t=>{
  const {reserve,queue,approve,post,ok,request,board}=await owner(t);
  const {id}=await reserve();
  const grant=await approve();
  const fresh=await queue(2);
  await status(post('print-open',grant));
  const {runs:[before]}=await board();
  assert.equal(before.handoff,undefined);
  const booking={...await request(fresh),replaces:id};
  const {quote}=await ok('production-quote',booking);
  assert.deepEqual([quote.plate.copies,quote.plate.seconds,quote.plate.grams,quote.held],[2,880,10.5,12.5]);
  assert.equal(quote.estimate.filament,before.estimate.filament*2);
  assert.equal(quote.estimate.machine,before.estimate.machine*2);
  await status(post('production-reserve',{...booking,plan:{...booking.plan,margin:1000},confirmed:true}));
  assert.equal((await board()).runs[0].status,'reserved');
  const result=await ok('production-reserve',{...booking,confirmed:true});
  const state=await board(),[replacement,previous]=state.runs;
  assert.deepEqual([replacement.id,replacement.replaces,replacement.handoff],[result.id,id,undefined]);
  assert.deepEqual([previous.status,previous.supersededBy,previous.held],['cancelled',result.id,7.25]);
  assert.equal(state.rolls[0].reserved,12.5);
  assert.deepEqual(replacement.estimate,quote.estimate);
});

test('P6-03 cancel before start releases stock without consumption or a false print record',async t=>{
  const {reserve,change,workshop,board}=await owner(t);
  const {id}=await reserve();
  await change({id,action:'cancel'});
  const view=await board();
  assert.deepEqual([view.rolls[0].grams,view.rolls[0].reserved,view.runs[0].status],[100,0,'cancelled']);
  assert.deepEqual((await workshop()).records.passports,[]);
});

test('P6-04 partial failure logs actual waste and releases only the unused reservation',async t=>{
  const {start,change,inspection,workshop,board}=await owner(t);
  const {id}=await start();
  await change(inspection(id,{good:0,rejected:1,grams:2.75,minutes:3.4,reason:'Stopped halfway'}));
  const {records,reservations}=await workshop();
  const [{status,outcome}]=(await board()).runs;
  assert.deepEqual([status,outcome.waste,outcome.minutes,outcome.reason],['failed',2.75,3.4,'Stopped halfway']);
  assert.deepEqual([records.rolls[0].grams,records.rolls[0].used,reservations.length],[97.25,2.75,0]);
  assert.deepEqual([records.passports[0].actual,records.passports[0].result],[2.75,'failed']);
});

test('P6-05 six good of ten credits only six, leaves four and requires a fresh four-part plate',async t=>{
  const {start,change,inspection,board,post,request,queue,reserve,release}=await owner(t,{copies:10});
  const {id,grant}=await start();
  await change(inspection(id,{good:6,rejected:4,grams:51,waste:19,minutes:70,reason:'Surface quality'}));
  const {runs:[run]}=await board();
  assert.deepEqual([run.status,run.outcome.good,run.outcome.rejected,run.outcome.waste],['partial',6,4,19]);
  await release(grant);
  await status(post('production-reserve',{...await request(undefined,{repeatOf:id}),confirmed:true}));
  const replacement=await queue(4);
  await reserve(replacement,{repeatOf:id});
  const [retry,prior]=(await board()).runs;
  assert.deepEqual([retry.repeatOf,retry.plate.copies,prior.outcome.good],[id,4,6]);
  await status(post('production-reserve',{...await request(replacement,{repeatOf:id}),printer:'',confirmed:true}));
});

test('P6-06 duplicate completion deducts stock once and creates one passport',async t=>{
  const {start,board,workshop,post,inspection}=await owner(t);
  const {id}=await start();
  const event=inspection(id);
  const submit=revision=>post('production-change',{revision,event});
  const {revision}=await board();
  const responses=await Promise.all([submit(revision),submit(revision)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  await status(submit((await board()).revision));
  const {records}=await workshop();
  assert.deepEqual([records.rolls[0].grams,records.rolls[0].used,records.passports.length],[95,5,1]);
});

test('P6-07 disconnect leaves status unknown without completing or crediting inventory',async t=>{
  const {start,ready,send,board,workshop}=await owner(t);
  const {id}=await start();
  send({gcode_state:'FINISH'});
  assert.equal((await board()).runs[0].status,'printing');
  ready.connection='disconnected';
  const {runs:[run],rolls}=await board();
  assert.deepEqual([run.id,run.observed,run.status,run.outcome],[id,'unknown','printing',undefined]);
  assert.deepEqual([rolls[0].grams,rolls[0].reserved,(await workshop()).records.passports.length],[100,7.25,0]);
});

test('P6-08 prices change without rewriting estimates or historical costs',async t=>{
  const {start,change,inspection,workshop,ok,board,request,release,post}=await owner(t);
  const {id,grant}=await start();
  await change(inspection(id));
  const before=(await board()).runs[0];
  const {records,revision}=await workshop();
  records.rolls[0].price=45;
  const update=await ok('production-update',{revision,changes:{rolls:records.rolls}});
  await status(post('production-update',{revision:update.revision,changes:{passports:[]}}));
  assert.deepEqual((await board()).runs[0],before);
  const comparison=await ok('production-preview',{scope:'owner',records:inventory(100)});
  assert.equal(comparison.matches,true);
  assert.deepEqual(comparison.different,['rolls','passports']);
  await release(grant);
  const {quote}=await ok('production-quote',await request(undefined,{repeatOf:id}));
  assert.deepEqual([before.roll.price,before.outcome.cost.filament,quote.roll.price],[20,.1,45]);
  assert(quote.estimate.total>before.estimate.total);
});

test('owner library activity is version-specific, minimal and refreshed after inspection, release and a new booking',async t=>{
  const {ok,job,board,start,inspection,change,release,reserve,openings}=await owner(t);
  const list=(show='',extra={})=>ok('list',{activity:true,show,sort:'job',...extra});
  const activity=async()=> (await list()).models[0].activity;
  assert.equal((await list('sliced',{q:'P1S PLA'})).total,1);
  assert.deepEqual((await list('next')).repeats,{ready:0,next:1});
  assert.equal((await list('next')).models[0].id,job.model);
  assert.equal((await list('jobs')).total,0);
  assert.equal((await activity()).slice.id,job.id);
  assert(!Object.hasOwn((await ok('list')).models[0],'activity'));
  const {id,grant}=await start();
  assert.equal((await list('active')).total,1);
  assert.equal((await activity()).run.status,'printing');
  assert.equal((await list('passed')).total,0);
  await change(inspection(id));
  assert.equal((await activity()).run.held,true);
  assert.equal((await list('repeat')).total,0);
  assert.deepEqual((await list('repeat')).repeats,{ready:0,next:1});
  assert.equal((await list('review')).total,1);
  assert.equal((await list('active')).total,0);
  const before=await board();
  await release(grant);
  const card=(await list('passed')).models[0];
  const {run}=card.activity;
  assert.equal(run.repeatable,true);
  assert.deepEqual((await list('next')).repeats,{ready:1,next:0});
  assert.equal((await list('next')).total,0);
  assert.deepEqual((await list('next',{q:'Missing model'})).repeats,{ready:0,next:0});
  assert.equal((await list('repeat')).models[0].id,job.model);
  assert.equal(card.activity.slice.sha256,undefined);
  assert.deepEqual([run.id,run.status,run.job,run.sha256,run.held,run.good,run.grams,run.minutes],
    [id,'passed',job.id,job.sha256,false,1,5,7]);
  for (const key of ['roll','rollId','code','receiptId','slot','notes','rates','reason','sourceHash','printerKey'])
    assert(!Object.hasOwn(run,key));
  assert.equal(run.printer,'P1S');
  const detail=()=>ok('detail',{id:job.model,activity:true});
  assert.deepEqual((await detail()).versions[0].activity,card.activity);
  const check=await ok('production-board',{job:run.job,sha256:run.sha256});
  assert.equal(check.revision,before.revision);
  assert.deepEqual(check.rolls,before.rolls.map(row=>({...row,compatible:true})));
  assert.deepEqual((await board()).rolls,before.rolls);
  assert.equal(openings.length,1);
  const repeat=await reserve(undefined,{repeatOf:run.id});
  assert.deepEqual((await list()).repeats,{ready:0,next:1});
  assert.equal((await list('passed')).total,0);
  assert.equal((await list('repeat')).total,0);
  assert.deepEqual([(await activity()).run.id,(await activity()).run.status],[repeat.id,'reserved']);
  await change({id:repeat.id,action:'cancel'});
  assert.equal((await activity()).run.status,'cancelled');
  assert.equal((await activity()).run.job,undefined);
  assert.equal(openings.length,1);
});

test('new versions and restored bytes never inherit a successful job from another version',async t=>{
  const {directory,ok,job,start,inspection,change,release,openings}=await owner(t);
  const {id,grant}=await start();
  await change(inspection(id));
  await release(grant);
  const detail=()=>ok('detail',{id:job.model,activity:true});
  const passed=async()=> (await ok('list',{activity:true,show:'passed'})).total;
  assert.equal(await passed(),1);
  const first=await detail();
  const next=catalogOperation(directory,'import',{id:job.model,name:'Fairing.obj',revision:first.revision},
    Buffer.concat([tetra,Buffer.from('\n')]));
  assert.equal(next.version,2);
  assert.equal(await passed(),0);
  const second=await detail();
  assert.deepEqual(second.versions[0].activity,{});
  assert.equal(second.versions[1].activity.run.id,id);
  await ok('restore',{id:job.model,version:1,revision:second.revision});
  const {versions}=await detail();
  assert.deepEqual(versions.map(row=>row.version),[3,2,1]);
  assert.equal(versions[0].sha256,versions[2].sha256);
  assert.deepEqual(versions.map(row=>row.activity.run?.id),[undefined,undefined,id]);
  assert.deepEqual(versions.map(row=>row.activity.slice?.id),[undefined,undefined,job.id]);
  assert.equal(await passed(),0);
  assert.equal(openings.length,1);
});

test('Can repeat checks the full library before paging and drops archived or resliced plates',async t=>{
  // The synchronous imports can outlast an idle HTTP socket on slower runners.
  const {directory,ok,job,start,inspection,change,release,queue}=await owner(t,{freshConnections:true});
  const {id,grant}=await start();
  await change(inspection(id));
  await release(grant);
  for (let i=1;i<=25;i++)
    catalogOperation(directory,'import',{name:'Bracket '+i+'.obj'},Buffer.concat([tetra,Buffer.from('\n# '+i+'\n')]));
  const list=(show='',view='all')=>ok('list',{activity:true,show,view,sort:'name'});
  const first=await list();
  assert.equal(first.total,26);
  assert.deepEqual(first.repeats,{ready:1,next:25});
  const other=await ok('list',{activity:true,show:'next',sort:'name',offset:24});
  assert.equal(other.total,25);
  assert.deepEqual(other.repeats,first.repeats);
  assert.equal(other.models.length,1);
  assert.notEqual(other.models[0].id,job.model);
  assert.deepEqual((await ok('list',{activity:true,q:'bracket',show:'repeat'})).repeats,{ready:0,next:25});
  assert(!first.models.some(row=>row.id===job.model));
  assert.deepEqual((await list('repeat')).models.map(r=>r.id),[job.model]);
  const newer=await queue(1);
  const {run,slice}=(await list('passed')).models[0].activity;
  assert.equal(slice.id,newer.id);
  assert.equal(run.repeatable,false);
  assert.deepEqual((await list('next')).repeats,{ready:0,next:26});
  assert.equal((await list('repeat')).total,0);
  await ok('edit',{id:job.model,revision:1,changes:{archived:true}});
  assert.equal((await list('repeat','archive')).total,0);
  assert.deepEqual((await list('next','archive')).repeats,{ready:0,next:0});
  assert.equal((await list('next','archive')).total,0);
  assert.deepEqual((await list('next')).repeats,{ready:0,next:25});
  assert.equal((await list('passed','archive')).total,1);
});

for (const changeType of ['edit','reslice']) test('library repeat checks for a concurrent '+changeType+' at quote and reservation',async t=>{
  const {ok,post,job,board,start,inspection,change,release,request,queue,openings}=await owner(t);
  const {id,grant}=await start();
  await change(inspection(id));
  await release(grant);
  const before=await board();
  const repeat={...await request(job,{repeatOf:id}),libraryRevision:1};
  for (const libraryRevision of [0,true,'1',null])
    await status(post('production-quote',{...repeat,libraryRevision}),400);
  await status(post('production-quote',{...await request(),libraryRevision:1}),400);
  const {quote}=await ok('production-quote',repeat);
  assert.equal(quote.repeatOf,id);
  if (changeType==='edit') await ok('edit',{id:job.model,revision:1,changes:{title:'Renamed'}});
  else await queue(1);
  await status(post('production-quote',repeat));
  await status(post('production-reserve',{...repeat,confirmed:true}));
  const after=await board();
  assert.equal(after.revision,before.revision);
  assert.deepEqual(after.rolls,before.rolls);
  assert.equal(after.runs.length,1);
  assert.equal(openings.length,1);
});

test('a partial job never offers the passed plate and a newer slice does not erase its rejection',async t=>{
  const {start,inspection,change,ok,queue,release}=await owner(t,{copies:10});
  const {id,grant}=await start();
  await change(inspection(id,{good:6,rejected:4,reason:'Private fixture note',waste:1}));
  await release(grant);
  const retry=await queue(4);
  const result=await ok('list',{activity:true,show:'review'});
  assert.equal(result.total,1);
  const {run,slice}=result.models[0].activity;
  assert.equal(slice.id,retry.id);
  assert.deepEqual([run.status,run.good,run.copies],['partial',6,10]);
  assert.equal(run.job,undefined);
  assert(!JSON.stringify(result).includes('Private fixture note'));
  assert.equal((await ok('list',{activity:true,show:'passed'})).total,0);
});

test('P6-09 repeat creates a fresh run requiring new P1S approval and explicit Studio confirmation',async t=>{
  const {start,post,openings,inspection,change,release,board,reserve,open,request}=await owner(t);
  const {id,grant}=await start();
  await change(inspection(id));
  await status(post('production-reserve',{...await request(undefined,{repeatOf:id}),confirmed:true}));
  await release(grant);
  const {id:next,revision}=await reserve(undefined,{repeatOf:id});
  assert.notEqual(next,id);
  const event={id:next,action:'start',confirmed:true};
  await status(post('production-change',{event,revision}));
  await status(post('print-open',grant));
  const newGrant=await open();
  assert.notEqual(newGrant.receipt,grant.receipt);
  await status(post('production-change',{event:{...event,confirmed:false},revision}),400);
  assert.equal((await board()).runs[0].status,'reserved');
  await change(event);
  assert.deepEqual((await board()).runs.map(r=>r.status),['printing','passed']);
  assert.equal(openings.length,2);
});

test('P6-10 H2C remains manual only with no approval ticket or automated handoff',async t=>{
  const {job,printer,ok,post,reserve,change,openings,board}=await owner(t,{machine:'H2C'});
  const {id,revision}=await reserve();
  const view=await ok('print-review',{id:job.id,printer,slot:'0-1'});
  assert.equal(view.ticket,null);
  assert(view.checks.some(c=>c.label==='Printer' && c.status==='block' && c.detail.includes('H2C')));
  await status(post('print-open',{id:job.id,receipt:id}));
  await status(post('production-change',{revision,event:{action:'start',id}}),400);
  await change({action:'start',id,confirmed:true});
  const row=(await board()).runs[0];
  assert.deepEqual([row.printer.model,row.status,row.handoff,openings.length],['H2C','printing',undefined,0]);
});

test('a library repeat of an inspected H2C job remains a manual booking and cannot approve or open Studio',async t=>{
  const {job,printer,ok,post,reserve,change,inspection,request,openings,board}=await owner(t,{machine:'H2C'});
  const {id}=await reserve();
  await change({action:'start',id,confirmed:true});
  await change(inspection(id));
  const cards=()=>ok('list',{activity:true,show:'repeat'});
  const [card]=(await cards()).models;
  assert.equal(card.activity.run.printer,'H2C');
  assert.equal(card.activity.run.id,id);
  const input={...await request(job,{repeatOf:id}),libraryRevision:card.revision};
  const {quote}=await ok('production-quote',input);
  assert.equal(quote.printer.model,'H2C');
  assert.equal((await board()).runs.length,1);
  const booking=await ok('production-reserve',{...input,confirmed:true});
  const row=(await board()).runs.find(r=>r.id===booking.id);
  assert.deepEqual([row.repeatOf,row.status,row.handoff],[id,'reserved',undefined]);
  assert.equal((await cards()).total,0);
  assert.equal((await ok('print-review',{id:job.id,printer,slot:'0-1'})).ticket,null);
  await status(post('print-open',{id:job.id,receipt:booking.id}));
  assert.equal(openings.length,0);
});

test('production setup is owner-only, explicitly previewed, unchanged at consent and never merged',async t=>{
  const {ok,post,workshop,data,board,seed}=await owner(t,{enable:false});
  for (const op of productionOps) {
    for (const extra of [{Origin:'null'},{'X-Printroom-Instance':'old'},{'X-Screen':'1'},
      {'X-Forwarded-For':'127.0.0.1'},{'X-Printroom-CSRF':'mobile'},{'Content-Encoding':'gzip'}])
      await status(post(op,{},extra),403);
  }
  assert.deepEqual(await board(),{enabled:false});
  await status(post('production-preview',{...data,scope:'sample'}),400);
  await status(post('production-preview',{...data,records:{...data.records,service:[]}}),400);
  const {ticket}=await ok('production-preview',data);
  await status(post('production-enable',{...data,records:inventory(77),confirmed:true,ticket}));
  await status(post('production-enable',{...data,confirmed:true,ticket}));
  assert.deepEqual(await workshop(),{enabled:false});
  await seed();
  assert.equal((await ok('production-preview',data)).matches,true);
  const diff=await ok('production-preview',{...data,records:inventory(75)});
  assert.equal(diff.matches,false);
  assert.deepEqual(diff.different,['rolls']);
  assert.equal(diff.ticket,undefined);
  const v=await workshop();
  await status(post('production-update',{revision:v.revision+1,changes:{rolls:[]}}));
  assert.deepEqual((await workshop()).records,data.records);
});

test('production calendar blocks overlaps through preparation and turnaround, but accepts the next free second',async t=>{
  const {reserve,post,request,board}=await owner(t);
  await reserve();
  const [row]=(await board()).runs;
  assert.equal(row.end-row.start,1340000);
  await status(post('production-reserve',{...await request(undefined,{start:row.end-1}),confirmed:true}));
  await reserve(undefined,{start:row.end});
  assert.equal((await board()).runs.length,2);
});

test('owner projections exclude raw device and spool aliases, activity is passive and inventory remains protected',async t=>{
  const {ok,post,reserve,workshop,board,job,printer,inspection,openings}=await owner(t);
  const initial=await workshop(),roll={...initial.records.rolls[0],tag:'a'.repeat(24)};
  await ok('production-update',{revision:initial.revision,changes:{rolls:[roll]}});
  const {id,revision}=await reserve();
  const view=await board();
  assert(!/private-|Invisible|1234ABCD|GFA00|aaaaaaa|printerKey|receiptId/.test(JSON.stringify(view)));
  await status(post('production-change',{revision,event:inspection(id)}));
  await status(post('production-update',{revision,changes:{rolls:[]}}));
  const review=await ok('print-review',{id:job.id,printer,slot:'0-1'});
  assert.equal(review.ticket,null);
  assert(review.checks.some(r=>r.status==='block' && r.label==='Production'));
  assert.deepEqual(await board(),view);
  assert.equal(openings.length,0);
});

test('two bookings of one slice require review for the selected run, never the first match',async t=>{
  const {post,ok,board,job,reserve,now,printer,change}=await owner(t);
  const {id:first}=await reserve(job,{start:now()+3600000});
  const {id:second}=await reserve(job,{start:now()+7200000});
  const selection={id:job.id,printer,slot:'0-1'};
  assert.equal((await ok('print-review',selection)).ticket,null);
  const review=await ok('print-review',{...selection,run:second});
  assert(review.ticket);
  assert(review.checks.find(c=>c.label==='Production').detail.includes(second.slice(0,8)));
  const ack=await ok('print-approve',{id:job.id,ticket:review.ticket,approved:true,
    confirmations:review.checks.filter(r=>r.status==='confirm').map(r=>r.label)});
  const view=await board();
  assert.equal(view.runs.find(r=>r.id===second).handoff,'approved');
  assert.equal(view.runs.find(r=>r.id===first).handoff,undefined);
  await status(post('print-review',{...selection,run:first}));
  await ok('print-release',{id:job.id,receipt:ack.receipt.id,state:'approved',verified:true});
  await change({id:second,action:'cancel'});
  assert.equal((await ok('print-review',{...selection,run:second})).ticket,null);
  assert((await ok('print-review',{...selection,run:first})).ticket);
});

test('occupied start windows block handoff even for a later non-overlapping reservation',async t=>{
  const {ok,job,reserve,now,printer}=await owner(t);
  await reserve();
  const {id}=await reserve(job,{start:now()+3600000});
  const view=await ok('print-review',{id:job.id,printer,slot:'0-1',run:id});
  assert.equal(view.ticket,null);
  assert(view.checks.some(c=>c.label==='Production'&&c.status==='block'&&c.detail.includes('booked')));
});

test('Workshop cannot switch a reserved spool or retag it during approval, delivery or printing',async t=>{
  const {ok,post,reserve,change,approve,workshop}=await owner(t);
  const {id}=await reserve();
  const original=(await workshop()).records.rolls[0];
  const edit=async patch=>post('production-update',{revision:(await workshop()).revision,changes:{rolls:[{...original,...patch}]}});
  for (const patch of [{color:'#aabbcc'},{brand:'Other'},{capacity:250},{material:'PETG'}])
    await status(edit(patch));
  const approval=await approve();
  await status(edit({tag:'e'.repeat(24)}));
  await ok('print-open',approval);
  await status(edit({slot:JSON.stringify(['1'.repeat(18),'ams:0',1])}));
  await change({action:'start',id,confirmed:true});
  await status(edit({sticker:'f'.repeat(24)}));
  await status(edit({price:36}),200);
});

test('an unassigned roll cannot take a slot tagged to another spool',async t=>{
  const {ok,job,reserve,printer,workshop,options}=await owner(t);
  const {records,revision}=await workshop();
  const tag=options.printSnapshot().devices[0].slots[0].tag;
  assert.match(tag,/^[a-f0-9]{24}$/);
  const other={...records.rolls[0],id:'another',tag};
  await ok('production-update',{revision,changes:{rolls:records.rolls.concat(other)}});
  const {id}=await reserve();
  const result=await ok('print-review',{id:job.id,printer,slot:'0-1',run:id});
  assert.equal(result.ticket,null);
  assert(result.checks.some(c=>c.label==='Production'&&c.status==='block'));
});

test('a live production run protects its handoff through inspection, including after disconnect',async t=>{
  const {start,post,ok,ready,release,inspection,change,job}=await owner(t);
  const {id,grant}=await start();
  ready.connection='disconnected';
  const reconcile=()=>post('print-release',{...grant,state:'opened',verified:true});
  await status(reconcile());
  const review=await ok('print-review',{id:job.id,run:id});
  assert.deepEqual([review.receipt.id,review.receipt.run,review.receipt.state],[grant.receipt,id,'opened']);
  await change(inspection(id));
  await release(grant);
  await status(reconcile());
});

test('a running Workshop order or plate awaiting pickup blocks a linked Studio review',async t=>{
  const {ready,ok,request,board,workshop,job}=await owner(t);
  ready.id='a'.repeat(18);
  const printer=(await board()).printers[0].id;
  const {id}=await ok('production-reserve',{...await request(),printer,confirmed:true});
  const review=()=>ok('print-review',{id:job.id,printer,slot:'0-1',run:id});
  for (const state of ['running','pickup','done']) {
    const order={name:'Fairing',minutes:30,grams:null,from:'2026-01-01',due:'',
      items:[{printer:ready.id,retries:0,state}]};
    await ok('production-update',{revision:(await workshop()).revision,changes:{planner:[order]}});
    const result=await review();
    if (state==='done') assert(result.ticket);
    else {
      assert.equal(result.ticket,null);
      assert(result.checks.some(c=>c.label==='Production' && c.status==='block'));
    }
  }
});

test('relaunch preserves an in-progress plate, handoff guard and exactly one inspection across restarts',async t=>{
  const {start,restart,post,ok,inspection,change,release,board,workshop,job,openings}=await owner(t);
  const {id,grant}=await start();
  await restart();
  const {runs,rolls}=await board();
  assert.deepEqual([runs[0].id,runs[0].status,runs[0].handoff,rolls[0].reserved],[id,'printing','opened',7.25]);
  const view=await ok('print-review',{id:job.id,run:id});
  assert.deepEqual([view.ticket,view.receipt.run,view.receipt.id],[null,id,grant.receipt]);
  await status(post('print-release',{...grant,state:'opened',verified:true}));
  await status(post('print-open',grant));
  await change(inspection(id));
  await restart();
  const finished=await board();
  assert.deepEqual([finished.runs[0].status,finished.runs[0].handoff,finished.rolls[0].reserved],['passed','opened',0]);
  await release(grant);
  await restart();
  const final=await board();
  await status(post('production-change',{revision:final.revision,event:inspection(id)}));
  assert.equal(final.runs[0].handoff,undefined);
  assert.deepEqual([final.rolls[0].grams,(await workshop()).records.passports.length,openings.length],[95,1,1]);
});

test('a downloaded production plate needs physical confirmation and cannot supply another approval',async t=>{
  const {reserve,approve,post,ok,inspection,change,board,job,openings}=await owner(t);
  const {id}=await reserve();
  const grant=await approve();
  const download=await post('print-export',grant);
  assert.equal(download.status,200);
  assert.equal((await download.arrayBuffer()).byteLength,job.bytes);
  const state=await board();
  assert.deepEqual([state.runs[0].status,state.runs[0].handoff],['reserved','claimed']);
  await status(post('print-export',grant));
  await status(post('production-change',{event:{id,action:'start'},revision:state.revision}),400);
  await change({id,action:'start',confirmed:true});
  await status(post('print-release',{...grant,state:'claimed',verified:true}));
  await change(inspection(id));
  await ok('print-release',{...grant,state:'claimed',verified:true});
  await status(post('print-open',grant));
  assert.equal(openings.length,0);
});
