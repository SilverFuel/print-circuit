import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../public/records.js',import.meta.url),'utf8');
function bench(){
  const storage=new Map();
  const now=Date.parse('2026-07-02T12:00:00');
  let clock=now,csv;
  const d={id:'one',name:'=untrusted()',job:' +1,"part"',state:'printing',connection:'live',age:0,percent:2};
  const ctx={
    devices:[d],sample:false,esc:s=>String(s??'').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    read:(key,otherwise)=>structuredClone(storage.get(key)??otherwise),
    write:(key,value)=>{storage.set(key,structuredClone(value));return true;},
    message(){},
  };
  const box={querySelector:()=>null};
  const root={querySelector:()=>box};
  function tab(){
    const window={};
    class SimulatedDate extends Date {static now(){return clock;}}
    class FormData extends Map {constructor(form){super(Object.entries(form.values));}}
    runInNewContext(source,{window,Date:SimulatedDate,FormData,Blob,setTimeout(){},
      URL:{createObjectURL:b=>{csv=b;return 'blob:mock';}},
      document:{createElement:()=>({click(){}})}});
    return window.CircuitRecords;
  }
  const api=tab();
  const click=(rec,key)=>box.onclick({target:{closest:()=>({dataset:{rec,key}})}});
  const submit=(form,values)=>box.onsubmit({preventDefault(){},target:{dataset:{form},values}});
  return {ctx,d,api,tab,click,submit,box,root,now,csv:()=>csv.text(),tick:ms=>{clock+=ms;},poll:()=>api.observe(ctx)};
}

test('active runs deduplicate across tabs and an observed finish is recorded once',()=>{
  const {ctx,d,poll,tab,tick}=bench(),other=tab();
  d.state='finished';poll();
  assert.deepEqual(ctx.read('print-history',[]),[]);
  d.state='printing';tick(1000);poll();other.observe(ctx);
  d.state='paused';tick(2000);poll();
  d.state='printing';tick(1000);poll();
  d.state='finished';tick(1000);poll();other.observe(ctx);
  assert.deepEqual(ctx.read('print-history').map(r=>r.state),['finished']);
  d.state='printing';tick(1000);poll();
  d.state='idle';tick(1000);poll();
  assert.deepEqual(ctx.read('print-history').map(r=>r.state),['unknown','finished']);
});

test('no printer hours inferred from observations, pauses, stale data or suspended tabs',()=>{
  const {ctx,d,poll,api,tick,tab}=bench(),other=tab();
  poll();tick(6000);poll();other.observe(ctx);
  d.state='paused';tick(3000);poll();d.state='printing';tick(3000);poll();
  tick(3600000);poll();
  d.connection='stale';tick(3000);poll();
  d.connection='live';tick(3000);poll();
  d.age=3000;tick(3000);poll();
  assert.equal(api.observedHours(d.id,ctx),6/3600);
  assert.equal(api.hours(d.id,ctx),null);
});

test('hour-based due date is anchored to service and independent of current reading and observed time',()=>{
  const {api,root,ctx,click,submit,box,poll,tick}=bench();
  api.mount(root,ctx,'service');
  click('add');
  submit('schedule',{task:'Clean',kind:'hours',every:'200',fromHours:'300'});
  assert.match(box.innerHTML,/Check printer hours/);
  assert.match(box.innerHTML,/500 h/);
  submit('meter',{reading:'455'});
  poll();tick(5000);poll();
  assert.equal(api.hours('one',ctx),455);
  assert.match(box.innerHTML,/45 h left/);
  assert.match(box.innerHTML,/As of last reading/);
  submit('meter',{reading:'505'});
  assert.match(box.innerHTML,/Overdue by 5 h/);
  click('log',ctx.read('service').tasks[0].key);
  submit('log',{date:'2026-07-02',reading:'504',note:'<note>'});
  assert.match(box.innerHTML,/704 h/);
  assert.match(box.innerHTML,/&lt;note>/);
  assert.equal(ctx.read('service').log[0].reading,504);
  assert.equal(api.hours('one',ctx),505);
});

test('printer meter catches up after days offline, skips repeats, respects manual entries and warns on rollback',()=>{
  const {ctx,d,api,poll,root,now,tick,box,submit}=bench();
  const draw=()=>api.mount(root,ctx,'service');
  let saves=0;
  const write=ctx.write;
  ctx.write=(key,data)=>{if(key==='service')saves++;return write(key,data);};
  Object.assign(d,{lifetimeHours:230,lifetimeAt:now});
  poll();tick(3000);poll();
  assert.equal(saves,1);
  assert.equal(api.hours('one',ctx),230);
  draw();
  assert.match(box.innerHTML,/Printer · /);
  submit('meter',{reading:'235'});
  Object.assign(d,{lifetimeHours:232,lifetimeAt:now+1000});
  poll();
  assert.equal(api.hours('one',ctx),235);
  assert.equal(ctx.read('service').meters.one.source,'Manual');
  const gap=4*86400000;
  tick(gap);
  Object.assign(d,{lifetimeHours:307,lifetimeAt:now+gap});
  poll();draw();
  assert.equal(api.hours('one',ctx),307);
  assert.equal(ctx.read('service').meters.one.timestamp,d.lifetimeAt);
  assert.equal(ctx.read('service').meters.one.source,'Printer');
  assert.equal(api.observedHours('one',ctx),3/3600);
  Object.assign(d,{lifetimeHours:0,lifetimeAt:now+gap+1000});
  poll();poll();draw();
  assert.equal(api.hours('one',ctx),307);
  assert.equal(saves,4);
  assert.match(box.innerHTML,/lower than the saved reading/);
  Object.assign(d,{lifetimeHours:308,lifetimeAt:now+gap+2000});
  poll();draw();
  assert.equal(api.hours('one',ctx),308);
  assert.doesNotMatch(box.innerHTML,/lower than the saved reading/);
});

test('calendar schedules use local dates and guidance without a published interval stays custom',()=>{
  const {api,root,ctx,click,submit,box}=bench();
  ctx.guides=()=>[{name:'Inspect',note:'<quoted>',url:'https://example.org/guide'}];
  api.mount(root,ctx,'service');
  click('add');
  box.onchange({target:{name:'guide',value:'0'}});
  assert.match(box.innerHTML,/Choose your own interval/);
  assert.match(box.innerHTML,/&lt;quoted>/);
  submit('schedule',{task:'Inspect',kind:'days',every:'30',fromDate:'2026-06-02'});
  assert.match(box.innerHTML,/Due now/);
  click('log',ctx.read('service').tasks[0].key);
  submit('log',{date:'2026-07-02',reading:'',note:''});
  assert.match(box.innerHTML,/30 days left/);
});

test('partial reports can draw separated heat traces without fabricating jobs, credentials or connecting gaps',()=>{
  const {api,ctx,d,poll,tick}=bench();
  Object.assign(d,{state:'unknown',nozzle:{current:210},bed:{current:60},chamber:{current:32},
    units:[{name:'<AMS>',humidity:36,temperature:29,zones:[{name:'A',humidity:33}]}]});
  poll();tick(180000);poll();
  const chart=api.chart(d.id,ctx);
  assert.match(chart,/210°C/);
  assert.match(chart,/&lt;AMS>/);
  assert.match(chart,/29°C/);
  assert.match(chart,/36%/);
  assert.match(chart,/33%/);
  assert.match(chart,/d="M[^"]+M/);
  assert(!chart.includes('<AMS>'));
  assert.deepEqual(ctx.read('print-history',[]),[]);
  d.connection='stale';tick(3600001);poll();
  assert(!api.chart(d.id,ctx).includes('210°C'));
});

test('CSV export respects time filters, escapes quotes and protects spreadsheet formula prefixes',async()=>{
  const {api,root,ctx,d,poll,click,tick,csv,box}=bench();
  poll();d.state='finished';tick(3000);poll();
  tick(24*3600000);
  api.mount(root,ctx,'history');
  assert.match(box.innerHTML,/No runs observed/);
  click('week');
  click('export');
  const result=await csv();
  assert.match(result,/"'=untrusted\(\)"/);
  assert.match(result,/"' \+1,""part"""/);
  assert.match(result,/Finished/);
});
