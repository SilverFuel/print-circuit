import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Telemetry} from '../telemetry.mjs';
import {Monitor} from '../monitor.mjs';
import {printChoices,printChecks} from '../print-checks.mjs';

const at=100000;
const facts={model:'P1S',nozzle:.4,filamentId:'GFA00',material:'PLA',temperatures:[220,215],
  bedTemperatures:[55,50],plate:'Textured PEI Plate',grams:5.25,contentHash:'job',settingsHash:'settings'};
const job={id:'completed',status:'completed',sourceHash:'original',sha256:'hash',warnings:[],
  info:{plate:1,nozzle:.4,grams:5.25},settings:{machine:'Bambu Lab P1S 0.4 nozzle',plate:facts.plate,
    filament:'Bambu PLA Basic @BBL P1S 0.4 nozzle'}};
const roll={id:0,tray_type:'PLA',tag_uid:'1234ABCD',tray_color:'227755FF',tray_info_idx:'GFA00',
  nozzle_temp_min:190,nozzle_temp_max:230,remain:42};
const ams=(...tray)=>({ams:{ams:[{id:0,tray}]}});
const report={gcode_state:'IDLE',nozzle_diameter:'0.4',print_error:0,hms:[],
  ams:{...ams(roll).ams,tray_exist_bits:'1',ams_exist_bits:'1'}};
function printer(start=report) {
  const t=new Telemetry('P1S');
  const send=(print,now=at)=>t.ingest({print},now);
  send(start);
  const read=(now=at)=>({now,enabled:true,devices:[{
    id:'private-host-id',generation:'private-generation',name:'Pluto',model:'P1S',
    age:now-t.readingAt,connection:'live',...t.printSnapshot()
  }]});
  return {send,read,t};
}
function review(state=printer().read(),r=job,f=facts,p=printChoices(state)[0]?.id,s='0-1') {
  return printChecks(state,r,f,p,s);
}
const status=(result,label)=>result.checks.find(c=>c.label===label)?.status;
const blocked=result=>result.checks.some(c=>c.status==='block');
const tray=changes=>({...report,...ams({...roll,...changes})});

test('minimal choices and handoff evidence never include host IDs, roll aliases or session tokens',()=>{
  const {read,t}=printer(),state=read(),[choice]=printChoices(state);
  assert.match(choice.id,/^[a-f0-9]{24}$/);
  assert.deepEqual(choice,{id:choice.id,name:'Pluto',model:'P1S',age:0,connection:'live',state:'idle',
    slots:[{id:'0-1',label:'AMS 1 · Slot 1',material:'PLA',color:'#227755',remaining:42,empty:false}]});
  const result=review(state);
  assert.match(result.fingerprint,/^[a-f0-9]{64}$/);
  assert(!blocked(result));
  assert.deepEqual(result.checks.filter(c=>c.status==='confirm').map(c=>c.label),['Build plate','Material','Quantity']);
  const alias=t.snapshot().units[0].slots[0].tag;
  for (const value of ['private-host-id','private-generation',roll.tag_uid,alias,roll.tray_info_idx])
    assert(!JSON.stringify({result,choice}).includes(value));
  assert(!JSON.stringify(state).includes(roll.tag_uid));
  const normal=t.snapshot();
  assert(!('diameter' in normal) && !('stateAt' in normal) && !('profile' in normal.units[0].slots[0]));
  state.devices[0].slots[0].material='ABS';
  assert(!blocked(review(read())));
});

test('only a unique visible, matched and connected P1S can be selected',()=>{
  const state=printer().read();
  for (const changes of [{hidden:true},{connection:'stale'},{connection:'saved'},{age:null},{age:-1},
    {age:90001},{generation:null},{model:'H2C'},{model:'P1P'},{model:'P1S '},{model:'Printer'}]) {
    const changed={...state,devices:[{...state.devices[0],...changes}]};
    assert(blocked(review(changed)),JSON.stringify(changes));
  }
  assert.deepEqual(printChoices({...state,enabled:false}),[]);
  assert.deepEqual(printChoices({...state,devices:[{...state.devices[0],hidden:true}]}),[]);
  assert(blocked(review(state,job,facts,'private-host-id')));
  assert(blocked(review(state,job,facts,undefined,'0-2')));
  const repeated={...state.devices[0],id:'other',name:'PLuTo',slots:[]};
  assert.equal(status(review({...state,devices:[state.devices[0],repeated]}),'Printer'),'block');
  state.devices[0].model='H2C';
  assert.equal(status(review(state,{...job,settings:{...job.settings,machine:'Bambu Lab H2C 0.4 nozzle'}},
    {...facts,model:'H2C'}),'Printer'),'block');
});

test('warning, partial and mismatched slices cannot use the reviewed path',()=>{
  const state=printer().read();
  for (const changes of [{status:'running'},{warnings:['Tool review']},{warnings:null},
    {info:{...job.info,progressTotal:8}},{info:{...job.info,plate:2}},{info:{...job.info,nozzle:.6}},
    {info:{...job.info,grams:6}},{settings:{...job.settings,machine:'Bambu Lab P1S 0.6 nozzle'}},
    {settings:{...job.settings,plate:'High Temp Plate'}}])
    assert(blocked(review(state,{...job,...changes})),JSON.stringify(changes));
});

test('require fresh independent IDLE, print error and HMS reports',()=>{
  for (const gcode_state of ['FINISH','RUNNING','SLICING','PAUSE','FAILED','PREPARE','UNKNOWN',null,''])
    assert.equal(status(review(printer({...report,gcode_state}).read()),'Status'),'block');
  for (const changes of [{mc_percent:32},{mc_remaining_time:8}]) {
    const {read,send}=printer();
    send(changes,at+1);
    assert.equal(status(review(read(at+1)),'Status'),'block');
  }
  for (const changes of [{print_error:null},{print_error:'bad'},{print_error:1},{hms:[{}]},{hms:null},{hms:[{attr:1}]}])
    assert.equal(status(review(printer({...report,...changes}).read()),'Alerts'),'block');
  for (const omitted of ['gcode_state','print_error','hms']) {
    const {send,read}=printer(),renew={...report};
    delete renew[omitted];
    send({...renew,nozzle_temper:27,bed_temper:28,wifi_signal:-42},at+90001);
    const state=read(at+90001);
    assert.equal(state.devices[0].age,0);
    assert.equal(status(review(state),omitted==='gcode_state'?'Status':'Alerts'),'block');
  }
  const {read}=printer();
  assert(!blocked(review(read(at+90000))));
  assert(blocked(review(read(at-1))));
});

test('contradictory multi-tool or five-slot reports cannot be treated as a standard P1S and AMS',()=>{
  for (const extruder of [{state:0x8002},{info:[{id:1,temp:23}]}]) {
    const {read,send}=printer();
    send({device:{extruder}});
    assert.equal(status(review(read()),'Printer'),'block');
  }
  const {read,send}=printer();
  send(ams({id:4,tray_type:'PLA'}));
  assert.equal(printChoices(read())[0].slots.length,0);
  assert(blocked(review(read())));
});

test('only never-reported diameter, amount and range may fall back to a physical check',()=>{
  const absent=printer({gcode_state:'IDLE',print_error:0,hms:[],...ams({id:0,tray_type:'PLA'})});
  const result=review(absent.read());
  assert(!blocked(result));
  for (const label of ['Nozzle','Quantity','Roll temperature']) assert.equal(status(result,label),'confirm');
  for (const diameter of [null,'',[],'.4',.6,'0.6','0.4 mm',0]) {
    absent.send({nozzle_diameter:diameter});
    assert.equal(status(review(absent.read()),'Nozzle'),'block');
  }
  absent.send(report);
  const later={...report};
  delete later.nozzle_diameter;
  absent.send(later,at+90001);
  assert.equal(status(review(absent.read(at+90001)),'Nozzle'),'block');
});

test('P1S and AMS limits apply independently to first and later bed and nozzle temperatures',()=>{
  const state=printer().read();
  for (const changes of [{temperatures:[231,210]},{temperatures:[210,189]},{temperatures:[230]},
    {temperatures:['220',215]},{bedTemperatures:[101,50]},{bedTemperatures:[50,101]},
    {bedTemperatures:null},{bedTemperatures:[0,40]}])
    assert(blocked(review(state,job,{...facts,...changes})),JSON.stringify(changes));
  const noLimits=printer({...report,...ams({id:0,tray_type:'PLA'})}).read();
  for (const temperatures of [[301,200],[225,301]])
    assert(blocked(review(noLimits,job,{...facts,temperatures})));
  for (const change of [{nozzle_temp_min:null},{nozzle_temp_max:0},{nozzle_temp_max:212},{nozzle_temp_min:235}])
    assert.equal(status(review(printer(tray(change)).read()),'Roll temperature'),'block');
});

test('AMS uses the exact slot and ordinary stock material rather than generic family matching',()=>{
  for (const change of [{tray_type:'Empty'},{tray_type:'PETG'},{tray_type:'PLA-CF'},{tray_type:'PLA Silk'},
    {tray_info_idx:'GFA01'},{tray_info_idx:''},{state:0},{state:9,tray_type:''},{remain:0},{remain:-1},{remain:101}])
    assert(blocked(review(printer(tray(change)).read())),JSON.stringify(change));
  const state=printer().read();
  for (const filament of ['Bambu PLA Glow @BBL X1C','Bambu Support For PLA @BBL X1C','Bambu PLA-CF @BBL X1C'])
    assert.equal(status(review(state,{...job,settings:{...job.settings,filament}}),'Material'),'block');
  for (const [material,filamentId] of [['PLA','GFL99'],['PETG','GFG99'],['ABS','GFB99'],['ASA','GFB98']]) {
    const r={...job,settings:{...job.settings,filament:'Generic '+material}};
    const matched=printer(tray({tray_type:material,tray_info_idx:filamentId})).read();
    assert(!blocked(review(matched,r,{...facts,material,filamentId})));
  }
});

test('slot conflicts, duplicate tags, invalid masks, unsupported units and roll changes invalidate the selection',()=>{
  for (const change of [ams(roll,{...roll,tray_type:'PETG'}),ams(roll,roll),ams(roll,{...roll,id:1}),
    {ams:{tray_exist_bits:'0'}},{ams:{ams_exist_bits:'0'}},{ams:{tray_exist_bits:'zz'}},
    {ams:{ams:[]}},{ams:null},{ams:{ams:[{id:0,info:'40002006',tray:[roll]}]}},
    ams({id:0,tag_uid:'12345678'}),ams({id:0,tray_color:'123456FF'}),ams({id:0,tray_info_idx:'GFA01'})]) {
    const {send,read}=printer();
    send(change);
    assert(blocked(review(read())),JSON.stringify(change));
  }
  const sparse=printer({...report,ams:{ams:[{id:2,tray:[{...roll,id:3}]},{id:128,tray:[{...roll,tag_uid:'55556666'}]}]}});
  assert.equal(printChoices(sparse.read())[0].slots[0].id,'2-4');
  assert(!blocked(review(sparse.read(),job,facts,undefined,'2-4')));
});

test('advancing one AMS field does not refresh the others',()=>{
  for (const omitted of ['tray_type','tray_color','tag_uid','tray_info_idx','remain','nozzle_temp_min','nozzle_temp_max']) {
    const {send,read}=printer(),copy={...roll};
    delete copy[omitted];
    send({...report,ams:{...report.ams,...ams(copy).ams}},at+90001);
    const state=read(at+90001);
    assert(blocked(review(state)),omitted);
    if (omitted==='tray_type') assert.equal(printChoices(state)[0].slots[0].material,null);
    if (omitted==='remain') assert.equal(printChoices(state)[0].slots[0].remaining,null);
  }
  for (const omitted of ['ams_exist_bits','tray_exist_bits']) {
    const {send,read}=printer(),copy={...report.ams};
    delete copy[omitted];
    send({...report,ams:copy},at+90001);
    assert(blocked(review(read(at+90001))),omitted);
  }
});

test('fingerprints bind hidden evidence, recovered faults, swaps and reconnects, excluding clocks and identical refreshes',()=>{
  const {send,read}=printer();
  const fingerprint=review(read()).fingerprint;
  send({...report,nozzle_temper:25,bed_temper:27},at+5000);
  assert.equal(review(read(at+7000)).fingerprint,fingerprint);
  const state=read(at+7000);
  for (const changes of [{generation:'other'},{slots:[{...state.devices[0].slots[0],tag:'other'}]}])
    assert.notEqual(review({...state,devices:[{...state.devices[0],...changes}]}).fingerprint,fingerprint);
  for (const change of [{gcode_state:'RUNNING'},{print_error:1},{hms:[{}]},
    ams({id:0,tag_uid:'11112222'}),ams({id:0,remain:16}),{nozzle_diameter:.8}]) {
    const {send,read}=printer();
    send(change,at+1000);
    send(report,at+2000);
    const restored=review(read(at+2000));
    assert(!blocked(restored));
    assert.notEqual(restored.fingerprint,fingerprint);
  }
  send(report,at+100000);
  assert.notEqual(review(read(at+100000)).fingerprint,fingerprint);
});

test('monitor drops hidden, retained and disconnected evidence without leaking it into either dashboard',t=>{
  const row={id:'host-internal',model:'P1S',label:'Neptune',serial:'01P0000000000000',code:'TEST0000',studioIP:'192.168.1.9'};
  const sessions=[];
  const monitor=new Monitor({rows:[row],ca:'fixture',warning:''},{
    subscribe(opts){ sessions.push(opts); opts.onStatus('connected'); return ()=>{}; },
    discover(){ return ()=>{}; }
  });
  t.after(()=>monitor.stop());
  assert.deepEqual(printChoices(monitor.printSnapshot()),[]);
  monitor.start();
  const snapshot=()=>monitor.printSnapshot();
  const [first]=sessions;
  first.onReport({print:report},true);
  assert(blocked(review(snapshot())));
  first.onReport({print:report});
  const state=snapshot();
  assert(!blocked(review(state)));
  const generation=state.devices[0].generation;
  for (const owner of [true,false]) {
    const current=monitor.snapshot(owner).devices[0];
    for (const field of ['diameter','diameterAt','stateAt','revision','generation','unitMask','slots'])
      assert(!(field in current),field);
    assert(!JSON.stringify(current).includes(generation));
  }
  first.onStatus('disconnected','Lost connection');
  assert(blocked(review(snapshot())));
  monitor.stop();
  monitor.start();
  const second=sessions[1];
  const partial={...report};
  delete partial.nozzle_diameter;
  second.onReport({print:partial});
  first.onReport({print:report});
  assert.notEqual(snapshot().devices[0].generation,generation);
  assert.equal(status(review(snapshot()),'Nozzle'),'block');
  second.onReport({print:report});
  assert(!blocked(review(snapshot())));
  for (const alias of [row.code,row.serial,row.studioIP]) {
    monitor.configure([{id:row.id,alias,hidden:false,manual:''}]);
    assert(!JSON.stringify(printChoices(snapshot())).includes(alias));
  }
  monitor.configure([{id:row.id,alias:'Neptune',hidden:true,manual:''}]);
  assert.deepEqual(printChoices(snapshot()),[]);
});
