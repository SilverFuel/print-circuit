import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {stockProfiles} from '../slice-profiles.mjs';
import {verifySlice} from '../slice-verify.mjs';
import {verifyPrintArchive} from '../print-archive.mjs';
import {printChecks,printChoices} from '../print-checks.mjs';
import {fixtureInstallation,fixturePlate,settings} from './slice-fixture.mjs';
import {runInNewContext} from 'node:vm';
import {LibraryError} from '../model-errors.mjs';
import {held,holds,matchesMaterial,quote,reserve,transition,validateHolds} from '../production-engine.mjs';
import preview from '../public/production-insights.js';

const window={};
for (const module of ['passports','planner'])
  runInNewContext(readFileSync(new URL('../public/'+module+'.js',import.meta.url),'utf8'),{window});

const now=Date.UTC(2026,1,1),minute=60_000;
const plate={job:randomUUID(),model:randomUUID(),version:2,title:'Wheel',sourceHash:'a'.repeat(64),
  sha256:'b'.repeat(64),printerModel:'P1S',nozzle:.4,plate:'Textured PEI Plate',filament:'Bambu PLA Basic @BBL P1S',
  material:'PLA',process:'Standard',copies:4,grams:25,seconds:1800,warnings:[]};
const printer={id:'c'.repeat(24),name:'Garage',model:'P1S'},other={...printer,id:'d'.repeat(24),name:'Pit'};
const unassigned={...printer,id:'',name:''},printerKey='ef'.repeat(9);
const rates={currency:'USD',watts:100,energy:.2,machine:1.5,labor:30,minutes:6,extra:1};
const plan={rollId:'red',start:now,prep:5,cool:3,margin:2,rates};
const roll={id:'red',brand:'Sample',material:'PLA',color:'#ff0000',price:20,paidIn:'USD',capacity:1000,grams:200,
  used:10,tag:'sample RFID',slot:'sample AMS',location:'sample shelf'};
const state=()=>({runs:[],records:{rolls:[{...roll}],planner:[],passports:[],calibrations:[],projects:[],costPresets:[]}});
const book=(s,changes={},slice=plate,p=printer)=>reserve(s,{...plan,...changes},slice,p,now);
const handoff=()=>({printer,printerKey,receipt:{id:randomUUID(),job:plate.job,archive:plate.sha256,printer:printer.id,
  state:'opened',created:now,label:'AMS 1'}});
const start=(s,r,context=handoff(),at=now)=>transition(s,{id:r.id,action:'start',confirmed:true},context,at);
const finish=(s,r,changes={},at=now+30*minute)=>transition(s,{id:r.id,action:'finish',confirmed:true,
  good:4,rejected:0,grams:24,minutes:30,reason:'',...changes},{printerKey},at);
const cancel=(s,r)=>transition(s,{id:r.id,action:'cancel'},null,now);
function refused(s,call,status) {
  const before=structuredClone(s);
  assert.throws(call,e=>e instanceof LibraryError && (!status || e.status===status));
  assert.deepEqual(s,before,'a refusal must leave every record untouched');
}

test('rates price the plate once, separate unknown filament from zero and never mix currencies',()=>{
  assert.deepEqual(quote(roll,plate,rates),{currency:'USD',filament:.5,energy:.01,machine:.75,labor:3,extra:1,total:5.26});
  assert.deepEqual(quote(roll,plate,rates,{grams:0,minutes:0}),
    {currency:'USD',filament:0,energy:0,machine:0,labor:3,extra:1,total:4});
  for (const change of [{paidIn:'EUR'},{paidIn:''},{paidIn:undefined},{price:0},{price:null},{capacity:0}]) {
    const q=quote({...roll,...change},plate,rates);
    assert.equal(q.filament,null);
    assert.equal(q.total,null);
    assert.equal(q.machine,.75);
  }
  for (const change of [{currency:'ZZZ'},{labor:-1},{watts:NaN},{minutes:'0'},{extra:Infinity},{machine:null},{unknown:1}])
    assert.throws(()=>quote(roll,plate,{...rates,...change}),LibraryError);
});

test('standard material aliases match, specialty stock requires the actual profile variant',()=>{
  for (const [material,filament,stock] of [['PLA','Generic PLA','pla'],['PLA','Bambu PLA Basic @BBL Test',' PLA '],
    ['PETG','Bambu PETG Basic','PETG'],['PLA','Sample PLA @BBL Test','PLA Basic'],['ASA','Generic ASA','ASA'],
    ['PLA','Bambu PLA-CF @BBL Test','PLA-CF'],['PLA','Bambu PLA Matte','PLA Matte']])
    assert(matchesMaterial({material:stock},{material,filament}));
  for (const [material,filament,stock] of [['','Generic PLA','PLA'],['PLA','Generic PETG','PETG'],
    ['PLA','Bambu PLA Basic','PLA-CF'],['PLA','Bambu PLA Matte','PLA'],['PLA','Generic PLA-CF','PLA'],
    ['PLA-CF','Generic PLA','PLA'],['PLA','Generic PLA','PETG']])
    assert(!matchesMaterial({material:stock},{material,filament}));
});

test('the preview and the host agree on a plate hold, fine balances and released stock',()=>{
  const sample={...plate,grams:5.252};
  const low={...roll,grams:15.459,reserved:10};
  const choose=(r,replacing)=>preview.availability(r,sample,.2,replacing);
  assert.equal(preview.freeStock(low),5.45);
  assert.equal(preview.freeStock({...low,grams:10.009}),0);
  assert.deepEqual(choose(low),{held:5.46,available:5.45,left:-.01,plates:0});
  assert.deepEqual(choose({...low,grams:15.46}),{held:5.46,available:5.46,left:0,plates:1});
  const prior={roll,held:6,status:'reserved'};
  assert.equal(preview.freeStock(low,prior),11.45);
  assert.deepEqual(choose(low,prior),{held:5.46,available:11.45,left:5.99,plates:2});
  assert.deepEqual(choose(low,{...prior,status:'cancelled'}),choose(low));
  assert.deepEqual(choose({...low,id:'blue'},prior),choose(low));
  for (const grams of [.01,.07,.29,1.1,2.5101,10.041,5.252,7.25,9.99,12.01,24.895]) {
    const p={...plate,grams},s=state(),margin=.2;
    const q=preview.availability({...roll,reserved:0},p,margin);
    const run=book(s,{margin},p);
    assert.equal(q.held,run.held);
    assert.equal(q.left,Math.round((roll.grams-run.held)*100)/100);
    assert.equal(q.plates,Math.floor(20000/Math.round(run.held*100)));
    assert.deepEqual(preview.lineItems(roll,grams,p.seconds/3600,rates),quote(roll,p,rates));
  }
});

test('repeat and replacement estimates use the recorded cost only on matching versions and currencies',()=>{
  const cost=quote(roll,plate,rates);
  const prior={status:'passed',plate,outcome:{cost:{...cost,total:5.51},good:4,rejected:0}};
  const compare=(run=prior,p=plate,c=cost)=>preview.comparisonCost(run,p,c);
  assert.deepEqual(compare(),{kind:'repeat',delta:-.25});
  assert.deepEqual(compare(prior,plate,{...cost,total:6.51}),{kind:'repeat',delta:1});
  for (const change of [{model:randomUUID()},{job:randomUUID()},{version:3},{sourceHash:'c'.repeat(64)},
    {sha256:'c'.repeat(64)},{copies:3}]) assert.equal(compare(prior,{...plate,...change}),null);
  for (const c of [{...cost,currency:'JPY'},{...cost,total:null},quote({...roll,price:0},plate,rates)])
    assert.equal(compare(prior,plate,c),null);
  const failed={...prior,status:'failed',outcome:{...prior.outcome,good:0,rejected:4}};
  assert.deepEqual(compare(failed),{kind:'retry',total:10.77});
  const partial={...failed,status:'partial',outcome:{...failed.outcome,good:2,rejected:2}};
  assert.equal(compare(partial),null);
  const retry={...plate,job:randomUUID(),sha256:'d'.repeat(64),copies:2};
  assert.deepEqual(compare(partial,retry),{kind:'retry',total:10.77});
  assert.equal(compare(partial,{...retry,version:3}),null);
  assert.equal(compare({...failed,outcome:{...failed.outcome,cost:{currency:'USD',total:null}}}),null);
});

test('legacy copies and open plates share the same roll without multiplying plate mass by copies',()=>{
  const s=state(),orders=s.records.planner;
  orders.push({rollId:'red',grams:10.01,items:['queued','running','pickup','done','failed','cancelled'].map(state=>({state}))});
  assert.equal(held(s,'red'),window.CircuitStock.reserved(orders,'red'));
  const first=book(s,{margin:.2},{...plate,grams:5.252});
  assert.equal(first.held,5.46);
  assert.equal(first.estimate.filament,20*5.252/1000);
  assert.equal(held(s,'red',first.id),30.03);
  assert.equal(held(s,'red'),35.49);
  assert.deepEqual([...holds(s)],[['red',3549]]);
  assert.equal(holds(s,first.id).get('red'),3003);
  assert.equal(held(s,'blue'),0);
  s.records.rolls[0].grams=36.6;
  refused(s,()=>book(s,{margin:0},{...plate,grams:1.111},other),409);
  const second=book(s,{margin:0},{...plate,grams:1.11},other);
  assert.equal(held(s,'red'),36.6);
  cancel(s,second);
  assert.equal(held(s,'red'),35.49);
  assert.equal(s.records.rolls[0].grams,36.6);
  assert.equal(s.records.passports.length,0);
  for (const fn of [s=>s.records.rolls.pop(),s=>s.records.rolls.push({...roll}),s=>s.records.rolls[0].material='ABS',
    s=>s.records.rolls[0].grams=35.48,s=>s.runs[1].held=0,s=>s.runs[1].margin=0]) {
    const changed=structuredClone(s);
    fn(changed);
    refused(changed,()=>validateHolds(changed),409);
  }
});

test('malformed plans, incompatible printers and injected snapshots are refused atomically',()=>{
  const s=state();
  for (const change of [{rollId:'missing'},{prep:-1},{cool:1.5},{margin:.001},{start:now-6*minute},
    {start:now+6*365*1440*minute},{actual:0},{repeatOf:randomUUID()},{rates:{...rates,total:0}}])
    refused(s,()=>book(s,change));
  for (const change of [{copies:0},{copies:17},{seconds:0},{grams:null},{grams:Infinity},{material:'ABS'},
    {sha256:''},{job:'test'},{sourceHash:null},{version:0},{warnings:'Yes'},{path:'sample'}])
    refused(s,()=>book(s,{},{...plate,...change}));
  for (const change of [{id:printerKey},{id:'test'},{model:'H2C'},{serial:'sample'}])
    refused(s,()=>book(s,{},plate,{...printer,...change}));
});

test('printer slots are half-open and include prep, precise slicing time and cooldown',()=>{
  const s=state(),first=book(s,{start:now-minute},{...plate,seconds:1801});
  assert.equal(first.start,now);
  assert.equal(first.end,now+38*minute+1000);
  refused(s,()=>book(s,{start:first.end-1}),409);
  const second=book(s,{start:first.end});
  assert.equal(second.start,first.end);
  const free=book(s,{},plate,unassigned);
  const move=(p,start)=>transition(s,{id:free.id,action:'move',start},{printer:p},now);
  refused(s,()=>move(printer,second.end-1),409);
  assert.equal(move(other,now).printer.id,other.id);
  assert.equal(move(printer,second.end).start,second.end);
  refused(s,()=>start(s,free,handoff(),now),409);
  const cancelled=cancel(s,free);
  assert.equal(cancelled.status,'cancelled');
  assert.equal(cancelled.finished,now);
  refused(s,()=>cancel(s,free),409);
  refused(s,()=>start(s,free),409);
});

test('strict owner actions cannot take printer, cost or handoff evidence from the request',()=>{
  const s=state(),r=book(s);
  for (const input of [{action:'start'},{action:'start',confirmed:1},{action:'start',confirmed:true,receiptId:randomUUID()},
    {action:'start',confirmed:true,printer},{action:'cancel',confirmed:true},{action:'move',start:now,grams:1},
    {action:'finish',confirmed:true},{action:'__proto__'},{action:'toString'},{action:'unknown'}])
    refused(s,()=>transition(s,{id:r.id,...input},handoff(),now));
  refused(s,()=>start(s,r,{...handoff(),printerKey:printer.id}),409);
  refused(s,()=>start(s,r,{...handoff(),printer:other}),409);
  refused(s,()=>start(s,r,handoff(),now-1),409);
  refused(s,()=>transition(s,{id:randomUUID(),action:'cancel'},null,now),404);
  start(s,r);
  refused(s,()=>cancel(s,r),409);
  refused(s,()=>start(s,r),409);
  refused(s,()=>transition(s,{id:r.id,action:'move',start:now},{printer},now),409);
  refused(s,()=>finish(s,r,{confirmed:false}));
  refused(s,()=>finish(s,r,{cost:{total:0}}));
});

test('P1S needs a matching, fresh, unused opened or claimed receipt plus owner confirmation',()=>{
  const s=state(),r=book(s),context=handoff();
  for (const change of [{state:'uncertain'},{state:'queued'},{created:now-1},{created:now+1},
    {job:randomUUID()},{printer:other.id},{archive:'f'.repeat(64)},{id:'sample'}])
    refused(s,()=>start(s,r,{...context,receipt:{...context.receipt,...change}}),409);
  refused(s,()=>start(s,r,{printer,printerKey}),409);
  context.receipt.state='claimed';
  const active=start(s,r,context);
  assert.equal(active.receiptId,context.receipt.id);
  assert.equal(active.started,now);
  assert.equal(active.status,'printing');
  assert.equal(held(s,roll.id),27);
  assert.equal(s.records.passports.length,0);
  finish(s,r,{},now);
  const repeat=book(s,{repeatOf:r.id});
  refused(s,()=>start(s,repeat,context),409);
  assert.equal(start(s,repeat).status,'printing');
  const warned=state(),warningRun=book(warned,{},{...plate,warnings:['Check supports']});
  refused(warned,()=>start(warned,warningRun),409);
});

test('the H2C manual path accepts only an assigned target and an explicit physical start without a receipt',()=>{
  const s=state(),slice={...plate,printerModel:'H2C',warnings:['Inspect routing in Studio']};
  const target={...printer,model:'H2C'},blank={...unassigned,model:'H2C'};
  const r=book(s,{},slice,blank);
  refused(s,()=>start(s,r,{printer:blank,printerKey}),409);
  refused(s,()=>start(s,r,{...handoff(),printer:target}),409);
  refused(s,()=>start(s,r,{printer,printerKey}));
  refused(s,()=>transition(s,{id:r.id,action:'start',confirmed:false},{printer:target,printerKey},now));
  const active=start(s,r,{printer:target,printerKey,receipt:null});
  assert.deepEqual(active.printer,target);
  assert.equal(active.status,'printing');
  assert(!('receiptId' in active));
  assert.equal(held(s,'red'),r.held);
  assert.equal(finish(s,r).status,'passed');
});

test('overruns and active Workshop claims block a new start even when the original slot has elapsed',()=>{
  const s=state(),r=book(s),later=book(s,{start:r.end});
  for (const state of ['running','pickup']) {
    s.records.planner=[{items:[{state,printer:printerKey}]}];
    refused(s,()=>start(s,r),409);
  }
  s.records.planner=[{items:[{state:'queued',printer:printerKey}]}];
  refused(s,()=>start(s,r,handoff(),now+6*minute),409);
  start(s,r);
  refused(s,()=>start(s,later,handoff(),r.end+minute),409);
  finish(s,r,{},r.end+minute);
  assert.equal(start(s,later,handoff(),r.end+minute).status,'printing');
});

test('saved estimates and measured costs retain the original inputs without carrying private Workshop fields',()=>{
  const s=state(),slice=structuredClone(plate),rateCard={...rates},device={...printer};
  const r=book(s,{rates:rateCard},slice,device);
  const before=structuredClone(r);
  slice.warnings.push('changed');
  slice.grams=80;
  device.id=other.id;
  rateCard.machine=999;
  Object.assign(s.records.rolls[0],{price:30,paidIn:'GBP',brand:'New brand'});
  assert.deepEqual(s.runs[0],before);
  assert.deepEqual(Object.keys(r.roll).sort(),['brand','capacity','color','id','material','paidIn','price']);
  refused(s,()=>start(s,r),409);
  s.records.rolls[0].brand=roll.brand;
  start(s,r);
  const done=finish(s,r,{grams:22.85,minutes:60});
  assert.deepEqual(done.estimate,quote(roll,plate,rates));
  assert.deepEqual(done.outcome.cost,quote(roll,plate,rates,{grams:22.85,minutes:60}));
  assert.equal(done.outcome.cost.filament,.457);
  assert.equal(done.outcome.waste,0);
  assert.equal(done.status,'passed');
  assert.equal(done.finished,now+30*minute);
  assert.equal(s.records.rolls[0].grams,177.15);
  assert.equal(s.records.rolls[0].used,32.85);
  assert.equal(s.records.rolls[0].price,30);
  assert.equal(s.records.rolls[0].tag,roll.tag);
  assert.equal(held(s,'red'),0);
  const [entry]=s.records.passports;
  assert(window.CircuitPassports.valid('passports',s.records.passports));
  assert.equal(entry.id,done.outcome.passportId);
  assert.equal(entry.printer,printerKey);
  assert.equal(entry.estimated,25);
  assert.equal(entry.actual,22.85);
  assert.equal(entry.result,'passed');
  assert.equal(entry.digest,plate.sha256);
  assert(Object.isFrozen(entry));
  for (const key of [printerKey,roll.tag,roll.slot,roll.location]) assert(!JSON.stringify(done).includes(key));
  refused(s,()=>finish(s,r),409);
});

test('reported material above the hold may use free stock, never another reservation',()=>{
  const s=state(),r=book(s);
  s.records.planner=[{rollId:'red',grams:12.5,items:[{state:'queued'}]}];
  const next=book(s,{},plate,other);
  s.records.rolls[0].grams=70;
  start(s,r);
  refused(s,()=>finish(s,r,{grams:30.51}),409);
  assert.equal(s.records.passports.length,0);
  assert.equal(held(s,'red'),66.5);
  finish(s,r,{grams:30.5});
  assert.equal(held(s,'red'),12.5+next.held);
  assert.equal(s.records.rolls[0].grams,39.5);
  assert.equal(s.records.rolls[0].used,40.5);
  validateHolds(s);
});

test('completion requires exact counts, real nonnegative usage and explanations for rejected pieces',()=>{
  const s=state(),r=book(s);
  start(s,r);
  for (const change of [{good:5},{good:3},{good:-1,rejected:5},{good:3.5,rejected:.5,reason:'Issue'},
    {good:1,rejected:3,reason:' '},{reason:'X'.repeat(501)},{reason:{}},{grams:'0'},{grams:.001},{grams:null},
    {grams:-1},{grams:201},{minutes:-1},{minutes:Infinity},{minutes:null},{waste:1},
    ...[-1,.001,25,'1'].map(waste=>({good:2,rejected:2,reason:'Issue',waste})),
    {good:0,rejected:4,reason:'Issue',waste:23}]) refused(s,()=>finish(s,r,change));
  const failed=finish(s,r,{good:0,rejected:4,grams:0,minutes:0,reason:'No extrusion'});
  assert.equal(failed.status,'failed');
  assert.equal(failed.outcome.waste,0);
  assert.equal(s.records.rolls[0].grams,200);
  assert.equal(held(s,'red'),0);
  assert.equal(s.records.passports[0].result,'failed');
});

test('partial yield records measured waste or unknown, never a per-piece estimate',()=>{
  for (const waste of [undefined,null,0,4.6]) {
    const s=state(),r=book(s);
    start(s,r);
    const result=finish(s,r,{good:3,rejected:1,reason:'  Detached  ',waste});
    assert.equal(result.status,'partial');
    assert.equal(result.outcome.waste,waste??null);
    assert.equal(result.outcome.reason,'Detached');
    assert.equal(result.outcome.cost.filament,.48);
    assert.equal(s.records.rolls[0].grams,176);
    assert.equal(s.records.passports[0].result,'failed');
    assert.equal(s.records.passports[0].reason,'3 passed, 1 rejected. Detached');
    assert(window.CircuitPassports.valid('passports',s.records.passports));
  }
});

test('partial replacements need the same version and a distinct slice of only the outstanding count',()=>{
  const s=state(),first=book(s);
  const replacement={...plate,job:randomUUID(),sha256:'e'.repeat(64),copies:1,grams:7};
  const retry=(slice=replacement)=>book(s,{repeatOf:first.id},slice);
  refused(s,()=>retry(),409);
  start(s,first);
  finish(s,first,{good:3,rejected:1,reason:'Warped'},now);
  refused(s,()=>retry(plate),409);
  for (const change of [{model:randomUUID()},{version:1},{sourceHash:'f'.repeat(64)},{copies:2},
    {sha256:plate.sha256},{job:plate.job}]) refused(s,()=>retry({...replacement,...change}),409);
  const planned=retry();
  assert.equal(planned.repeatOf,first.id);
  assert.equal(planned.held,9);
  refused(s,()=>retry(),409);
  cancel(s,planned);
  refused(s,()=>book(s,{repeatOf:planned.id},replacement),409);
  const second=retry(),context=handoff();
  Object.assign(context.receipt,{job:replacement.job,archive:replacement.sha256});
  start(s,second,context);
  finish(s,second,{good:1,grams:6},now);
  refused(s,()=>retry(),409);
  assert.equal(s.records.rolls[0].grams,170);
  assert.equal(s.records.passports.length,2);
  assert(window.CircuitPassports.valid('passports',s.records.passports));
});

test('a failed plate accounts for all measured material as waste and can repeat with a fresh receipt',()=>{
  const s=state(),r=book(s),context=handoff();
  start(s,r,context);
  const failed=finish(s,r,{good:0,rejected:4,grams:12.5,minutes:10,reason:'Adhesion'},now);
  assert.equal(failed.outcome.waste,12.5);
  const changes={repeatOf:r.id};
  refused(s,()=>book(s,changes,{...plate,job:randomUUID(),copies:2}),409);
  refused(s,()=>book(s,changes,{...plate,sha256:'3'.repeat(64)}),409);
  const retry=book(s,changes);
  refused(s,()=>start(s,retry,context),409);
  refused(s,()=>book(s,changes,plate,other),409);
  start(s,retry);
  finish(s,retry,{},now);
  assert.equal(s.records.rolls[0].used,46.5);
  assert.equal(book(s,{repeatOf:retry.id}).plate.copies,4);
});

test('verified sample P1S and H2C plates retain actual exported units, copy counts and warning lists',t=>{
  for (const model of ['P1S','H2C']) {
    const dir=mkdtempSync(join(tmpdir(),'Print Circuit sample production '));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const stock=stockProfiles(fixtureInstallation(dir));
    const config=settings(stock.select().edition,{machine:'Bambu Lab '+model+' 0.4 nozzle',copies:3});
    const presets=stock.resolve(config);
    for (const key of ['machine','filament','process'])
      writeFileSync(join(dir,key+'.json'),JSON.stringify(presets[key]));
    const prepared={model:presets.entry.model,nozzle:presets.entry.nozzle,copies:config.copies,triangles:4,size:[24,12,8]};
    fixturePlate(dir,prepared,({plate})=>{ if (model==='H2C') plate.warning_message='Sample caution'; });
    const {archive,info,warnings}=verifySlice(dir,config,prepared,[]);
    const job={id:randomUUID(),engine:stock.engine,sourceHash:plate.sourceHash,version:2,settings:config,
      status:'completed',info,warnings,bytes:archive.length,sha256:createHash('sha256').update(archive).digest('hex')};
    const facts=verifyPrintArchive(job,archive,presets);
    const snapshot={now,enabled:true,devices:[{id:printerKey,name:'Sample',model,connection:'saved',slots:[]}]};
    const [{id,name}]=printChoices(snapshot);
    const checks=printChecks(snapshot,job,facts,id,'').checks;
    assert.equal(checks.find(c=>c.label==='Slice').status,model==='P1S'?'pass':'block');
    const slice={job:job.id,model:plate.model,version:job.version,title:plate.title,sourceHash:job.sourceHash,
      sha256:job.sha256,printerModel:facts.model,nozzle:facts.nozzle,plate:facts.plate,filament:config.filament,
      material:facts.material,process:config.process,copies:config.copies,grams:info.grams,seconds:info.seconds,warnings};
    const s=state(),device={id,name,model};
    const run=book(s,{},slice,device);
    assert.deepEqual([run.plate.nozzle,run.plate.grams,run.plate.seconds,run.plate.copies,run.held],[.4,5.25,440,3,7.25]);
    assert.equal(run.plate.warnings.length,model==='P1S'?0:1);
    const receipt=model==='P1S'?{...handoff().receipt,job:job.id,archive:job.sha256,printer:id}:null;
    start(s,run,{printer:device,printerKey,receipt});
    finish(s,run,{good:3,grams:5.28,minutes:7.5});
    assert(window.CircuitPassports.valid('passports',s.records.passports));
    assert.equal(s.records.passports[0].profile,config.process);
  }
});

test('higher precision slicer weights and v1 balances survive independent stock and passport updates',()=>{
  const s=state();
  Object.assign(s.records.rolls[0],{grams:200.125,used:3.875});
  const r=book(s,{},{...plate,copies:14,grams:5.252});
  assert.equal(held(s,'red'),7.26);
  start(s,r);
  const reason='🏁'.repeat(250);
  finish(s,r,{good:12,rejected:2,grams:5.25,reason});
  assert.equal(s.records.rolls[0].grams,194.875);
  assert.equal(s.records.rolls[0].used,9.125);
  assert.equal(s.records.passports[0].estimated,5.252);
  assert(s.records.passports[0].reason.isWellFormed());
  assert(window.CircuitPassports.valid('passports',s.records.passports));
});

test('a replaced reservation cannot act as another independent repeat source',()=>{
  const s=state(),r=book(s);
  const old=cancel(s,r);
  old.supersededBy=book(s,{},{...plate,job:randomUUID(),sha256:'2'.repeat(64)}).id;
  refused(s,()=>book(s,{repeatOf:old.id},plate,other),409);
});

test('an early physical start frees its original future slot and preserves planned timestamps',()=>{
  const s=state(),later=now+180*minute;
  const r=book(s,{start:later});
  const active=start(s,r);
  assert.equal(active.start,later);
  assert.equal(active.started,now);
  refused(s,()=>book(s,{start:now+33*minute-1}),409);
  assert.equal(book(s,{start:later}).start,later);
});

test('failed plates may use improved settings at full quantity while passed repeats keep their exact slice',()=>{
  const revised={...plate,job:randomUUID(),sha256:'3'.repeat(64),process:'Fine',grams:28};
  for (const good of [0,4]) {
    const s=state(),first=book(s);
    start(s,first);
    finish(s,first,{good,rejected:4-good,reason:good?'':'Warped'},now);
    const retry=slice=>book(s,{repeatOf:first.id},slice);
    for (const change of [{model:randomUUID()},{version:3},{sourceHash:'4'.repeat(64)}])
      refused(s,()=>retry({...revised,...change}),409);
    if (good) refused(s,()=>retry(revised),409);
    else {
      const next=retry(revised);
      assert.equal(next.repeatOf,first.id);
      assert.equal(next.plate.process,'Fine');
      assert.equal(next.held,30);
    }
  }
});

test('reject labels that cannot become a private Workshop passport before booking or starting',()=>{
  const s=state();
  refused(s,()=>book(s,{},{...plate,title:'Housing 1.2.3.4'}),400);
  refused(s,()=>book(s,{},{...plate,process:'Serial: abc123'}),400);
  refused(s,()=>book(s,{},plate,{...printer,name:'access code: 1234'}),400);
  const run=book(s);
  refused(s,()=>start(s,run,{...handoff(),printer:{...printer,name:'Printer 1.2.3.4'}}),400);
  start(s,run);
  refused(s,()=>finish(s,run,{reason:'ip 1.2.3.4'}),400);
  assert.equal(finish(s,run).status,'passed');
});

test('open orders move around buffered library runs while keeping earlier gaps available',()=>{
  const {schedule}=window.CircuitPlanner;
  const o={name:'Fixture',minutes:15,grams:50,from:'2026-01-01',due:'',
    items:[1,2,3].map(()=>({state:'queued',printer:'',retries:0}))};
  const device={id:'desk',state:'idle',connection:'live',age:0};
  const jobs=[{id:'run-1',printer:'desk',start:now+20*minute,end:now+51*minute,title:'Booked',grams:40}];
  const {rows,lanes}=schedule([device],[o],now,true,jobs);
  assert.equal(lanes[0].jobs.length,4);
  assert.deepEqual(Array.from(rows[0].items,r=>(r.start-now)/minute),[0,51,66]);
});
