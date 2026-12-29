import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../public/care.js',import.meta.url),'utf8');
const workshop=readFileSync(new URL('../public/workshop.js',import.meta.url),'utf8');
const fault={label:'Print error 7',detail:'Check feed'};
const hms={label:'HMS 42',detail:'Check cooling'};

function bench(){
  const stored=new Map();
  const d={id:'private-id',name:'Unit <A>',connection:'live',state:'printing',issues:[fault,hms],
    hmsReported:true,errorReported:true,fault:fault.label};
  const esc=value=>String(value).replaceAll('<','&lt;').replaceAll('"','&quot;');
  function tab(sample=false){
    const window={};
    runInNewContext(workshop+'\n'+source,{window,localStorage:{
      getItem:key=>stored.get(key)??null,setItem:(key,val)=>stored.set(key,val),
    }});
    const ctx=window.CircuitWorkshop.context([d],sample,esc,()=>{});
    ctx.message=()=>{};
    ctx.monitoring=true;
    const api=window.CircuitCare;
    const handle=dataset=>api.handle({dataset,closest:()=>null},ctx,d);
    return {api,ctx,log:issue=>handle({care:'log',label:issue.label}),
      undo:n=>handle({care:'undo',entry:String(n)}),
      observe:()=>api.observe(ctx),summary:()=>api.summary(ctx),
      rows:()=>ctx.read('care',{}).rows||[],button:issue=>api.button(ctx,d,issue)};
  }
  return {d,stored,tab,...tab()};
}

test('each alert is logged once across updates and reloads without dismissing any printer issue',()=>{
  const {d,log,summary,button,rows,tab}=bench();
  const original=structuredClone(d);
  assert.match(button(hms),/Log care/);
  log(hms);
  log(fault);
  assert.deepEqual(d,original);
  assert.match(button(hms),/Care logged/);
  assert.match(button(fault),/Care logged/);
  d.issues=[{...hms,detail:'Updated description'},fault];
  const other=tab();
  other.observe();
  other.log(hms);
  other.log(fault);
  assert.equal(rows().length,2);
  assert.match(summary(),/2 care entries/);
  assert.doesNotMatch(summary()+button(hms),/private-id|Unit <A>/);
  assert.match(summary(),/Unit &lt;A>/);
});

test('reconnect, missing fields, unknown status and capped reports cannot release active awards',()=>{
  const {ctx,d,observe,log,rows}=bench();
  log(hms);
  log(fault);
  d.issues=[];
  d.fault=null;
  d.connection='disconnected';
  observe();
  d.connection='live';
  d.state='unknown';
  observe();
  d.state='idle';
  ctx.monitoring=false;
  observe();
  ctx.monitoring=true;
  d.hmsReported=false;
  d.errorReported=false;
  observe();
  delete d.issues;
  observe();
  d.issues=Array.from({length:12},(_,i)=>({label:'HMS '+i}));
  d.hmsReported=true;
  d.errorReported=true;
  observe();
  assert(rows().every(row=>row.open));
  d.issues=[hms];
  observe();
  assert.equal(rows().find(r=>r.label===fault.label).open,false);
  assert.equal(rows().find(r=>r.label===hms.label).open,true);
  d.issues=[fault,hms];
  log(hms);
  log(fault);
  assert.equal(rows().length,3);
});

test('explicit clear and recurrence, undo and storage failure never inflate the total',()=>{
  const {ctx,d,log,rows,undo,observe,summary,button}=bench();
  log(hms);
  undo(1);
  undo(1);
  assert.equal(rows().length,0);
  assert.match(button(hms),/Log care/);
  log(hms);
  d.issues=[fault];
  observe();
  log(hms);
  assert.equal(rows().length,1);
  d.issues=[hms,fault];
  log(hms);
  undo(2); // Undo the older entry without touching the newer one.
  assert.match(button(hms),/Care logged/);
  assert.match(summary(),/1 care entry/);
  ctx.write=()=>false;
  log(fault);
  undo(3);
  assert.equal(rows().length,1);
  assert.match(button(fault),/Log care/);
});

test('sample and real logs are separate and paused-only issues require confirmed resolution',()=>{
  const {tab,d,stored,summary}=bench();
  const sample=tab(true);
  const pause={label:'Paused'};
  Object.assign(d,{state:'paused',fault:null,issues:[]});
  sample.log(pause);
  d.state='unknown';
  sample.observe();
  d.state='paused';
  sample.log(pause);
  assert.match(sample.summary(),/1 care entry/);
  assert.match(summary(),/0 care entries/);
  assert.deepEqual([...stored.keys()],['pc-sample-care']);
  d.state='printing';
  sample.observe();
  d.state='paused';
  sample.log(pause);
  assert.match(sample.summary(),/2 care entries/);
  d.connection='stale';
  assert.equal(sample.button(pause),'');
  assert.equal(sample.api.summary(null),'');
});

test('recent history stays compact without forgetting earlier work or an open issue',()=>{
  const {d,log,observe,summary,rows}=bench();
  log(fault);
  for(let i=0;i<20;i++){
    d.issues=[fault,hms];log(hms);
    d.issues=[fault];observe();
  }
  log(fault);
  assert.match(summary(),/21 care entries/);
  assert.equal(rows().length,13);
  assert.equal(rows().filter(r=>r.open).length,1);
});
