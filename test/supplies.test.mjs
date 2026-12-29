import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const api = {window:{},module:{}};
vm.runInNewContext(readFileSync(new URL('../public/supplies.js',import.meta.url),'utf8'),api);
const {assign,adjust,lookup,importSpools,quote,slotKey,savings} = api.module.exports;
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
