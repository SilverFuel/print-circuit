import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const api = {window:{},module:{}};
vm.runInNewContext(readFileSync(new URL('../public/supplies.js',import.meta.url),'utf8'),api);
const {assign,adjust,lookup,importSpools,quote,slotKey,savings,valid,updateInventory} = api.module.exports;
function load(name) {
  const mod={};
  vm.runInNewContext(readFileSync(new URL('../public/'+name+'.js',import.meta.url),'utf8'),{window:api.window,module:mod});
  return mod.exports;
}
load('planner');
const labels=load('labels'), projects=load('projects');
const roll={id:'one',grams:200,capacity:500,used:80,tare:110,material:'PLA',price:12};
const slot={tag:'sample',number:2,material:'pla'};
const target={key:slotKey('first',0,slot),slot};
const ctx={read:(_key,otherwise)=>otherwise};

test('repeat rolls compare full weights, credit only lower prices and count overpayment',()=>{
  const first={...roll,brand:'Kite',color:'#Aa1122',paidIn:'USD'};
  const cheaper={...first,id:'two',capacity:1000,price:20,brand:' kite ',material:'pla',color:'#aa1122'};
  const high={...first,id:'three',price:15};
  const [group]=savings([high,cheaper,first]);
  assert.equal(group.net,100); // $4 below the original rate, then $3 above it.
  assert.equal(group.items[0].best,true);
  assert.equal(group.items[1].best,false);
  assert.equal(group.items[1].base,24);
  assert.equal(group.items[1].last,20);
  assert.equal(savings([adjust(cheaper,'use',10),first])[0].net,400);
  assert.equal(savings([{...cheaper,price:24},first])[0].items[0].best,false);
  assert.equal(savings([high,first])[0].net,-300);
  assert.equal(savings([cheaper]).length,0);
});

test('savings skip unknown or mismatched records and keep currencies separate',()=>{
  const first={...roll,brand:'Kite',color:'#aa1122',paidIn:'USD'};
  for(const patch of [{brand:''},{brand:'Other'},{material:'PETG'},{color:'#000000'},
      {price:0},{price:-1},{capacity:0},{paidIn:'CAD'},{paidIn:undefined}]){
    assert.equal(savings([{...first,id:'two',price:9,...patch},first]).length,0);
  }
  const yen={...first,paidIn:'JPY',price:2500};
  const result=savings([{...yen,price:1800},{...first,price:10.25},first,yen]);
  assert.equal(result.find(x=>x.currency==='USD').net,175);
  assert.equal(result.find(x=>x.currency==='JPY').net,700);
});

test('a tagged roll follows the tag only across confirmed matching material',()=>{
  const saved=assign([],roll,target,true);
  const context={read:()=>[saved]};
  assert.equal(lookup('next',3,slot,context),saved);
  for (const delta of [{tag:''},{tag:'other'},{material:'ABS'},{material:null},{empty:true},{conflict:true}])
    assert.equal(lookup('first',0,{...slot,...delta},context),null);
  assert.throws(()=>assign([saved],{...roll,id:'two'},target,true),/Unassign/);
  assert.throws(()=>assign([],roll,{...target,slot:{...slot,material:'PETG'}},true),/matching/);
  assert.equal(assign([saved],saved,null,false).tag,'');
});

test('manual assignments use the whole address and never assume a different material',()=>{
  const saved=assign([],roll,target,false);
  const context={read:()=>[saved]};
  assert.equal(lookup('first',0,slot,context),saved);
  assert.equal(lookup('first',1,slot,context),null);
  assert.equal(lookup('next',0,slot,context),null);
  assert.equal(lookup('first',0,{...slot,number:3},context),null);
  assert.equal(lookup('first',0,{...slot,material:'TPU'},context),null);
  assert.throws(()=>assign([saved],{...roll,id:'two'},target,false),/Unassign/);
  assert.equal(lookup('example0',0,{number:1},ctx),null);
  assert.ok(lookup('example0',0,{number:1},{...ctx,sample:true}));
});

test('hardware IDs keep a fixed roll on the same AMS after a partial report changes display order',()=>{
  const {targets}=api.window.CircuitSupplies;
  const first={id:0,name:'AMS 1',slots:[{...slot,tag:'different'}]};
  const second={id:1,name:'AMS 2',slots:[slot]};
  const device={id:'first',name:'Printer',connection:'live',units:[second]};
  const context={devices:[device],read:()=>[saved]};
  const [t]=targets(context);
  const saved=assign([],roll,t,false);
  assert.equal(t.key,slotKey(device.id,1,slot));
  assert.equal(lookup('first',0,slot,context),saved);
  device.units=[first,second];
  assert.equal(lookup('first',0,first.slots[0],context),null);
  assert.equal(lookup('first',1,slot,context),saved);
  assert.equal(lookup('first',1,first.slots[0],context),null);
  assert.equal(targets(context)[1].key,t.key);
  first.id=128;
  assert.equal(lookup('first',1,slot,context),saved);
});

test('legacy array positions are shown only when contiguous and unambiguous, without rewriting',()=>{
  const {targets}=api.window.CircuitSupplies;
  const legacy=JSON.stringify(['first',0,slot.number]);
  const saved={...roll,slot:legacy};
  const unit={name:'AMS 1',id:0,slots:[slot]};
  const device={id:'first',name:'Printer',connection:'live',units:[unit]};
  const context={devices:[device],read:()=>[saved]};
  assert.equal(lookup('first',0,slot,context),saved);
  assert.equal(targets(context)[0].legacyKey,legacy);
  assert.throws(()=>assign([saved],{...roll,id:'other'},targets(context)[0],false),/Unassign/);
  unit.id=1;
  assert.equal(lookup('first',0,slot,context),null);
  assert.equal(targets(context)[0].legacyKey,undefined);
  delete unit.id;
  assert.equal(targets(context).length,0);
  assert.equal(lookup('first',0,slot,{...context,sample:true}),saved);
  assert.equal(saved.slot,legacy);
});

test('duplicate tags, conflicting links and incomplete or stale reports cannot select a roll',()=>{
  const {targets,match}=api.window.CircuitSupplies;
  const device={id:'first',name:'Printer',connection:'live',units:[{id:0,name:'AMS 1',slots:[slot]}]};
  const tagged=assign([],roll,target,true), fixed=assign([],{...roll,id:'other'},target,false);
  const context={devices:[device,{...device,id:'second'}],read:()=>[tagged]};
  assert.equal(targets(context).length,0);
  assert.equal(lookup('first',0,slot,context),null);
  context.devices.pop();
  assert.equal(lookup('first',0,slot,context),tagged);
  assert.equal(match([tagged,fixed],target.key,slot),null);
  assert.equal(match([tagged,{...tagged,id:'second'}],target.key,slot),null);
  for(const patch of [{hidden:true},{age:90001},{connection:'stale'},{connection:'disconnected'}])
    assert.equal(targets({devices:[{...device,...patch}]}).length,0);
  for(const patch of [{empty:true},{material:null},{conflict:true}]){
    const missing={...slot,...patch};
    device.units[0].slots=[missing];
    assert.equal(targets(context).length,0);
    assert.throws(()=>assign([],roll,{...target,slot:missing},false),/matching/);
  }
});

test('usage, gross weighing and reset keep stock within capacity',()=>{
  const used=adjust(roll,'use',36.4);
  assert.equal(used.grams,163.6);
  assert.equal(used.used,116.4);
  assert.equal(adjust(used,'weigh',240).grams,130);
  assert.equal(adjust(used,'reset').grams,500);
  assert.equal(adjust(used,'reset').used,0);
  for (const grams of [210,-5,Infinity,NaN,'']) assert.throws(()=>adjust(roll,'use',grams));
  for (const grams of [105,620]) assert.throws(()=>adjust(roll,'weigh',grams));
  assert.equal(roll.grams,200);
});

test('Spoolman imports local data once and skips incomplete, invalid and archived records',()=>{
  const spool={id:1,filament:{material:'PETG',vendor:{name:'Example'},color_hex:'336699',weight:1000,
    spool_weight:180,price:22},location:'Shelf',used_weight:245.6};
  const result=importSpools({spools:[spool,spool,{...spool,id:2,archived:true},{...spool,id:3,used_weight:1200},null]},[roll]);
  assert.equal(result.added,1);
  assert.equal(result.skipped,4);
  const r=result.rolls[1];
  assert.equal(r.grams,754.4);
  assert.equal(r.price,22);
  assert.equal(r.brand,'Example');
  assert.equal(r.color,'#336699');
  assert.equal(r.tare,180);
  assert.equal(importSpools([spool],result.rolls).added,0);
  assert.throws(()=>importSpools({},[]));
});

test('quote includes electricity, time and failure allowance before packaging and profit',()=>{
  const q=quote({kg:20,grams:250,hours:4,watts:500,energy:0.5,machine:2,minutes:30,labor:12,pack:3,failure:10,profit:20});
  assert.equal(q.filament,5);
  assert.equal(q.power,1);
  assert.equal(q.machine,8);
  assert.equal(q.labor,6);
  assert.equal(q.failure,2);
  assert.equal(q.cost,25);
  assert.equal(q.total,30);
});

test('roll codes are stable, unique across imports and match an independent QR encoding',()=>{
  const code=labels.code('example-sky');
  assert.equal(code,'PC-S93Q89XJ7Q');
  const ids=Array.from({length:10000},(_,i)=>'spoolman-'+i);
  assert.equal(new Set(ids.map(labels.code)).size,ids.length);
  assert.throws(()=>labels.matrix('a different payload'));
  // Reference from Python qrcode, version 1 M, byte mode, mask 0. Each integer is a 21-bit row.
  assert.deepEqual(Array.from(labels.matrix(code),row=>parseInt(row.join(''),2)),[
    2081663,1072449,1527389,1526621,1531229,1067329,2086271,3840,1396242,657114,946523,
    626826,223633,4292,2083839,1065232,1530846,1526234,1530201,1067786,2085963]);
});

test('legacy rolls retain their identity and edits cannot clobber usage or break reservations',()=>{
  const [sample]=api.window.CircuitSupplies.inventory({...ctx,sample:true});
  const {paidIn,...legacy}=sample;
  assert.ok(valid(legacy));
  assert.ok(!valid({...legacy,grams:5000}));
  assert.ok(!valid({...legacy,grams:'not grams'}));
  const held=[{rollId:sample.id,grams:300,items:[{state:'queued'},{state:'running'}]}];
  const changed=adjust(sample,'use',20);
  assert.equal(updateInventory([sample],held,sample,changed)[0].grams,610);
  assert.throws(()=>updateInventory([changed],held,sample,sample),/changed/);
  assert.throws(()=>updateInventory([sample],held,sample,null),/reserved/);
  assert.throws(()=>updateInventory([sample],held,sample,{...sample,material:'ABS'}),/reserved/);
  assert.throws(()=>updateInventory([sample],held,sample,adjust(sample,'use',31)),/reserved/);
  assert.equal(updateInventory([sample],[],sample,null).length,0);
});

const item={name:'Base',rollId:'one',qty:2,grams:60,minutes:30,hardware:1.50};
const project={id:'twin',name:'Twin bracket',currency:'USD',watts:500,energy:0.4,machine:2,labor:12,minutes:30,
  items:[item,{...item,name:'Clip',qty:1,grams:30,minutes:60,hardware:2}]};
test('project cost combines pieces, checks repeated rolls together and accounts for reserved grams',()=>{
  assert.ok(projects.valid(project));
  for (const patch of [{qty:0},{qty:1.25},{grams:-1},{minutes:Infinity},{hardware:null},{rollId:''}])
    assert.ok(!projects.valid({...project,items:[{...item,...patch}]}));
  const q=projects.estimate(project,[{...roll,paidIn:'USD'}],id=>id==='one'?80:0);
  assert.equal(q.lines.length,1);
  assert.equal(q.lines[0].short,30);
  assert.equal(q.pieces,3);
  assert.equal(q.filament,3.6);
  assert.equal(q.power,0.4);
  assert.equal(q.hardware,5);
  assert.equal(q.machine,4);
  assert.equal(q.labor,6);
  assert.equal(q.total,19);
  assert.equal(roll.grams,200);
});

test('missing rolls, prices and mismatched currencies leave the project total pending',()=>{
  const mixed={...project,items:[item,{...item,rollId:'two'}]};
  for (const patch of [null,{paidIn:'EUR'},{paidIn:'USD',price:0},{paidIn:undefined}]) {
    const rolls=[{...roll,paidIn:'USD'}];
    if (patch) rolls.push({...roll,id:'two',...patch});
    const q=projects.estimate(mixed,rolls,()=>0);
    assert.equal(q.total,null);
    assert.equal(q.filament,null);
    assert.ok(q.lines[1].issue);
  }
});
