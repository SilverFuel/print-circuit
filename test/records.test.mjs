import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=['printer-status.js','records.js'].map(path=>readFileSync(new URL('../public/'+path,import.meta.url),'utf8')).join('\n');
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

test('job unknown and offline cannot finish a run even at 100 percent or change stored history',()=>{
  const {ctx,d,poll,tick,api,box,root}=bench();
  poll();
  const original=ctx.read('print-history');
  for(const connection of ['live','waiting','stale','disconnected','unseen']){
    Object.assign(d,{connection,state:'unknown',percent:100});
    tick(3000);poll();
    api.mount(root,ctx,'standings');
    assert(box.innerHTML.includes(['unseen','disconnected'].includes(connection)?'Offline':'Connected — Job Unknown'));
    assert.deepEqual(ctx.read('print-history'),original);
    assert.equal(api.observedHours(d.id,ctx),0);
  }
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

test('a missed meter keeps its original date and cannot displace newer printer or manual readings',()=>{
  const {ctx,d,api,root,submit,poll,now}=bench();
  const saved=()=>ctx.read('service').meters.one;
  Object.assign(d,{connection:'disconnected',lastMeter:{reading:0,timestamp:now-60000}});
  poll();
  assert.deepEqual(saved(),{reading:0,timestamp:now-60000,source:'Printer'});
  assert.equal(api.observedHours(d.id,ctx),0);
  assert.deepEqual(ctx.read('print-history',[]),[]);
  Object.assign(d,{connection:'live',state:'unknown',lastMeter:{reading:16,timestamp:now-5000}});
  poll();
  assert.equal(saved().reading,16);
  Object.assign(d,{lifetimeHours:17,lifetimeAt:now-4000});
  poll();
  d.connection='waiting';
  d.lastMeter={reading:999,timestamp:now-4500};
  poll();
  assert.deepEqual(saved(),{reading:17,timestamp:now-4000,source:'Printer'});
  api.mount(root,ctx,'service');
  submit('meter',{reading:'18'});
  d.lastMeter={reading:15,timestamp:now-1000};
  poll();
  assert.deepEqual(saved(),{reading:18,timestamp:now,source:'Manual'});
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

test('availability measures live monitoring intervals once across tabs and excludes suspension, stops and hidden devices',()=>{
  const {api,tab,ctx,d,tick,poll}=bench(),other=tab();
  const stats=()=>ctx.read('availability').one;
  poll();
  tick(6000);d.connection='disconnected';poll();other.observe(ctx);
  tick(3000);d.connection='live';poll();
  assert.equal(stats().watched,9000);
  assert.equal(stats().online,6000);
  tick(60000);poll();
  tick(3000);ctx.monitoring=false;poll();
  tick(3000);ctx.monitoring=true;poll();
  tick(3000);d.hidden=true;poll();
  tick(3000);d.hidden=false;poll();
  assert.equal(stats().watched,9000);
  tick(3000);d.connection='stale';poll();
  tick(3000);poll();
  assert.equal(stats().watched,15000);
  assert.equal(stats().online,9000);
  assert.equal(api.hours(d.id,ctx),null);
});

test('a failed print logs the first timestamp, accepts a delayed reason once, and exports safely',async()=>{
  const {api,ctx,root,box,click,d,tick,poll,csv,now}=bench();
  poll();
  tick(3000);d.state='failed';poll();
  tick(3000);d.faultDetail='@fault <code>';poll();poll();
  const rows=ctx.read('print-history');
  assert.equal(rows.length,1);
  assert.equal(rows[0].last,now+3000);
  assert.equal(rows[0].reason,d.faultDetail);
  api.mount(root,ctx,'standings');
  assert.match(box.innerHTML,/Failure log · 1/);
  assert.match(box.innerHTML,/@fault &lt;code>/);
  assert.doesNotMatch(box.innerHTML,/<code>/);
  click('failures-csv');
  const result=await csv();
  assert(result.includes(new Date(now+3000).toISOString()));
  assert.match(result,/"'@fault <code>"/);
  assert.match(result,/"'=untrusted\(\)"/);
  assert.match(result,/"' \+1,""part"""/);
});

test('a pre-existing failure is visible once with missing fields and never counted as an observed result',async()=>{
  const {api,ctx,root,box,d,tick,poll,click,csv}=bench();
  Object.assign(d,{state:'failed',job:null,percent:null});
  poll();tick(3600000);poll();
  api.mount(root,ctx,'standings');
  assert.match(box.innerHTML,/Failure log · 1/);
  assert.match(box.innerHTML,/Report only/);
  assert.match(box.innerHTML,/Unnamed print/);
  assert.match(box.innerHTML,/No reason reported/);
  click('standings-csv');
  assert.match(await csv(),/\r\n"","'=untrusted\(\)","","Failed","","0","0","0"/);
  api.mount(root,ctx,'history');
  assert.match(box.innerHTML,/No runs observed/);
});

test('standings sort known results, tie fairly, exclude unknown outcomes and filter failures by printer',async()=>{
  const {api,ctx,root,box,now,click,csv}=bench();
  ctx.devices=['Alpha','Bravo','Charlie','Delta','Echo','Hidden'].map((name,i)=>({
    name,id:String(i),model:'P1P',connection:'live',state:'idle',hidden:i===5
  }));
  const run=(id,state)=>({id:String(id),state,first:now-4000,last:now-1000,job:'Part '+id});
  ctx.write('print-history',[
    run(0,'finished'),run(0,'failed'),run(0,'unknown'),run(1,'finished'),run(1,'finished'),
    run(2,'finished'),run(3,'finished'),run(4,'paused'),run(5,'failed')
  ]);
  ctx.write('availability',{'0':{online:6000,watched:9000}});
  ctx.write('service',{meters:{'0':{reading:800,source:'Printer',timestamp:now}}});
  const top=api.leaders(ctx);
  assert.equal(top.match(/class="rankStat"/g).length,4);
  assert.match(top,/<small>01<\/small><b>Bravo<\/b>/);
  assert.match(top,/<small>02<\/small><b>Charlie<\/b>.*<small>02<\/small><b>Delta<\/b>/);
  assert.match(top,/<small>04<\/small><b>Alpha<\/b><strong>50%<\/strong>/);
  assert.doesNotMatch(top,/Echo|Hidden/);
  api.mount(root,ctx,'standings');
  click('standings-csv');
  const board=(await csv()).split('\r\n');
  assert.equal(board.length,6);
  assert.match(board[1],/^"1","Bravo"/);
  assert.match(board[2],/^"2","Charlie"/);
  assert.match(board[3],/^"2","Delta"/);
  assert.match(board[4],/^"4","Alpha","P1P","Idle","50%","2","1","1","66.67%","9","800"/);
  assert.match(board[5],/^"","Echo"/);
  assert.doesNotMatch(box.innerHTML,/Hidden/);
  click('details','1');
  assert.match(box.innerHTML,/No observed failures for Bravo/);
  click('details','0');
  assert.match(box.innerHTML,/Failure log · 1/);
  click('failures-csv');
  assert.match(await csv(),/Part 0/);
  assert.doesNotMatch(await csv(),/Part 5/);
});
