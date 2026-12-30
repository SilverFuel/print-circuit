import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {parseStudio} from '../studio.mjs';
import {Monitor,localIP} from '../monitor.mjs';
import {createApp} from '../server.mjs';

const serial='32X000000000000000',code='TEST0000';
const rows=parseStudio(JSON.stringify({access_code:{[serial]:code,'01S000000000001':code,'01S000000000002':code,invalid:'ignored'}})+'\n# checksum');
function setup(t) {
  let emit;
  const connections=[];
  let closed=0;
  const mon=new Monitor({rows,warning:'',ca:'not a real CA'},{
    discover(found){emit=found;return ()=>{emit=null}},
    subscribe(opts) {
      connections.push(opts);
      opts.onStatus('connecting','');
      opts.onStatus('connected','');
      return ()=>closed++;
    }
  });
  t.after(()=>mon.stop());
  const find=(sn=serial,ip='192.168.1.8',name='Lab printer')=>emit?.({serial:sn,ip,name});
  const status=now=>mon.snapshot(true,now).devices[0];
  return {mon,find,status,connections,closed:()=>closed};
}
test('first-run recheck picks up Studio without restarting or bypassing hidden printers',async t=>{
  const {mon}=setup(t);
  const empty=new Monitor({rows:[],warning:'No saved printers'},mon.transport);
  const app=createApp(empty,60000,true,()=>mon.studio);
  const port=await app.listen();
  t.after(()=>app.close());
  const request=(name,data)=>fetch('http://127.0.0.1:'+port+'/api/'+name,data&&{
    method:'POST',headers:{'Content-Type':'application/json','X-Printroom':'1'},body:JSON.stringify(data)});
  const state=async()=> (await request('state')).json();
  const initial=await state();
  assert.equal(initial.devices.length,0);
  await request('initialize',{instance:initial.instance,devices:[]});
  assert.equal((await request('recheck',{})).status,200);
  const ready=await state();
  assert.equal(ready.devices.length,3);
  assert.ok(ready.needsPreferences&&!ready.enabled);
  assert.equal((await request('initialize',{instance:initial.instance,devices:[]})).status,409);
  const devices=[{id:rows[0].id,alias:'',manual:'',hidden:true}];
  assert.equal((await request('initialize',{instance:ready.instance,devices})).status,200);
  const live=await state();
  assert.ok(live.enabled&&live.devices[0].hidden);
  assert.equal((await request('recheck',{})).status,409);
});
test('Studio inventory loads duplicate models with stable non-identifying IDs',()=>{
  assert.equal(rows.length,3);
  assert.deepEqual(rows.map(r=>r.label),['H3C','P1P · 01','P1P · 02']);
  assert.equal(new Set(rows.map(r=>r.id)).size,3);
  assert.equal(parseStudio(JSON.stringify({user_access_code:{[serial]:code}}))[0].id,rows[0].id);
});
test('retiring one printer excludes just that device before numbering and discovery',t=>{
  const returned='039000000000001';
  const inventory=JSON.stringify({
    access_code:{[returned]:code,'039000000000002':code,'26A000000000000001':code,
      '26A000000000000002':code,'26A000000000000003':code,'26A000000000000004':code},
    user_access_code:{[returned]:code}
  });
  const retired=new Set([parseStudio(inventory).find(r=>r.serial===returned).id]);
  const current=parseStudio(inventory,retired);
  assert.deepEqual(current.map(r=>r.label),['A2L · 01','A2L · 02','A2L · 03','A2L · 04','A1']);
  assert.equal(current.at(-1).serial,'039000000000002');
  const mon=new Monitor({rows:current,warning:'',ca:'test'},{
    discover(found){found({serial:returned,ip:'192.168.1.3'});return ()=>{}},
    subscribe(){assert.fail('Returned printer must not be contacted');}
  });
  t.after(()=>mon.stop());
  mon.start();
  for(const owner of [true,false])assert(!mon.snapshot(owner).devices.some(d=>retired.has(d.id)));
});
test('stale, retained and heartbeat-only data never look like a fresh print',t=>{
  const {mon,status,find,connections}=setup(t);
  assert.equal(status().connection,'saved');
  mon.start();find('WRONG');find(serial,'8.8.8.8');assert.equal(connections.length,0);
  find();find();assert.equal(connections.length,1);
  const report=connections[0].onReport;
  report({print:{gcode_state:'FINISH'}},true);
  report({print:{command:'push_status',wifi_signal:'-50dBm'}});
  assert.equal(status().connection,'waiting');
  report({print:{gcode_state:'RUNNING',mc_percent:50,mc_remaining_time:23}});
  assert.equal(status().state,'printing');
  assert.equal(status().connection,'live');
  const stamp=status().estimateAt;
  assert.equal(status(stamp+91000).connection,'stale');
  assert.equal(status(stamp+91000).minutes,undefined);
  connections[0].onStatus('disconnected','Lost connection');
  assert.equal(status().connection,'disconnected');
  assert.equal(status().state,'unknown');
  mon.stop();report({print:{gcode_state:'RUNNING'}});
  assert.equal(status().state,'unknown');
});
test('a temperature change never extends a job estimate',t=>{
  t.mock.timers.enable({apis:['Date'],now:10000});
  const {mon,status,find,connections}=setup(t);
  mon.start();find();
  const report=connections[0].onReport;
  report({print:{gcode_state:'RUNNING',mc_percent:70,mc_remaining_time:30}});
  t.mock.timers.tick(70000);report({print:{bed_temper:60}});
  assert.equal(status().estimateAt,10000);
  t.mock.timers.tick(60000);report({print:{nozzle_temper:210}});
  assert.equal(status().minutes,null);
  t.mock.timers.tick(51000);report({print:{nozzle_temper:215}});
  assert.equal(status().connection,'live');
  assert.equal(status().nozzle.current,215);
  assert.equal(status().nozzleAge,0);
  t.mock.timers.tick(2000);report({print:{bed_temper:70}});
  assert.equal(status().nozzleAge,2000);
  assert.equal(status().state,'unknown');
  assert.equal(status().percent,null);
  assert.equal(status().minutes,null);
  assert.equal(status().job,null);
});
test('partial progress expires independently of current temperature readings',t=>{
  t.mock.timers.enable({apis:['Date'],now:10000});
  const {mon,status,find,connections}=setup(t);
  mon.start();find();
  const report=connections[0].onReport;
  report({print:{mc_percent:50,layer_num:28}});
  assert.equal(status().percent,50);
  t.mock.timers.tick(181000);report({print:{bed_temper:52}});
  assert.equal(status().bed.current,52);
  assert.equal(status().percent,null);
  assert.equal(status().layer,null);
  assert.equal(status().state,'unknown');
});
test('preferences, hidden printers and session boundaries',t=>{
  const {mon,find,connections,closed,status}=setup(t);
  const pref={id:rows[0].id,hidden:false,alias:'Room',manual:'10.10.1.3'};
  for(const ip of ['127.0.0.1','localhost','8.8.8.8','169.254.169.254','192.168.1.512','10.0.01.3','fe80::']){
    assert.equal(localIP(ip),false);
    assert.throws(()=>mon.configure([{...pref,manual:ip}]));
  }
  mon.configure([pref]);assert.equal(connections.length,0);
  mon.start();find();assert.equal(connections.length,1);
  assert.equal(connections[0].ip,pref.manual);
  assert.equal(status().name,'Room');
  connections[0].onReport({print:{gcode_state:'RUNNING',subtask_name:'part'}});
  for(const owner of [true,false]) {
    const snapshot=JSON.stringify(mon.snapshot(owner));
    for(const value of [serial,code,'not a real CA'])assert(!snapshot.includes(value));
    if(!owner) assert(!snapshot.includes(pref.manual));
  }
  mon.configure([{...pref,hidden:true}]);assert.equal(closed(),1);
  assert.equal(mon.snapshot(false).devices.length,2);
  mon.configure([pref]);assert.equal(status().connection,'waiting');
  assert.equal(status().job,undefined);
  mon.stop();assert.equal(closed(),2);
});
test('a recovered port clears only its warning and saved addresses preserve verified sessions',t=>{
  let announce, warn, starts=0, stops=0, closed=0;
  const sessions=[];
  const mon=new Monitor({rows,warning:'',ca:'test'},{
    discover(found,onWarning){starts++;announce=found;warn=onWarning;return ()=>stops++;},
    subscribe(opts){sessions.push(opts);opts.onStatus('connecting','');return ()=>closed++;}
  });
  t.after(()=>mon.stop());
  const pref=rows.map(({id},i)=>({id,hidden:i>0,alias:'',manual:''}));
  mon.configure(pref);
  mon.start();
  warn('busy',2021);warn('blocked',1990);warn('',2021);
  assert.equal(mon.snapshot().warning,'blocked');
  const ip='192.168.1.88';
  announce({serial,ip,name:'North desk'});
  assert.equal(mon.snapshot().devices[0].foundIP,undefined);
  sessions[0].onStatus('connected','');
  sessions[0].onReport({print:{nozzle_temper:23}});
  assert.equal(mon.snapshot().devices[0].foundIP,ip);
  assert.equal(mon.snapshot().devices[0].foundName,'North desk');
  assert(!JSON.stringify(mon.snapshot(false)).includes(ip));
  assert.equal(stops,1);
  assert.equal(mon.snapshot().warning,'');
  mon.configure([{...pref[0],manual:ip}]);
  assert.equal(closed,0);
  assert.equal(mon.snapshot().devices[0].nozzle.current,23);
  assert(!JSON.stringify(mon.snapshot(false)).includes(ip));
  mon.stop();mon.start();
  assert.equal(starts,1);
  assert.equal(sessions[1].ip,ip);
  mon.configure(pref);
  assert.equal(starts,2);
  announce({serial,ip});
  sessions[2].onStatus('connected','');
  assert.equal(stops,2);
  sessions[2].onStatus('disconnected','Lost connection');
  assert.equal(starts,3);
  assert.equal(mon.snapshot().devices[0].foundIP,undefined);
});
test('locations are trimmed, validated, preserved by older clients and shared only for visible printers',t=>{
  const {mon,status}=setup(t);
  const pref={id:rows[0].id,hidden:false,alias:'Room',manual:''};
  mon.configure([{...pref,location:'  West bench  '}]);
  mon.configure([pref]);
  assert.equal(status().location,'West bench');
  assert.equal(mon.snapshot(false).devices[0].location,'West bench');
  for(const location of [null,7,'line\nbreak','a'.repeat(49),'direction\u202E']){
    assert.throws(()=>mon.configure([{...pref,location}]));
  }
  assert.equal(status().location,'West bench');
  mon.configure([{...pref,hidden:true}]);
  assert(!JSON.stringify(mon.snapshot(false)).includes('West bench'));
});
test('server returns an owner-only API and static allowlist on loopback',async t=>{
  const {mon}=setup(t);
  const app=createApp(mon);
  const port=await app.listen();
  t.after(()=>app.close());
  const ask=(path,opts)=>fetch('http://127.0.0.1:'+port+path,opts);
  const send=(path,body)=>ask(path,{method:'POST',headers:{'Content-Type':'application/json','X-Printroom':'1'},body:JSON.stringify(body)});
  assert.equal((await ask('/')).status,200);
  for(const path of ['/studio.mjs','/server.mjs','/api/credentials','/../monitor.mjs','/images/../server.mjs'])assert.notEqual((await ask(path)).status,200);
  assert.equal((await ask('/api/state',{headers:{Origin:'https://example.org'}})).status,403);
  assert.equal((await ask('/api/start',{method:'POST'})).status,403);
  assert.equal((await send('/api/start',{})).status,200);
  assert.equal((await send('/api/share',{address:'8.8.8.8'})).status,400);
  for(const endpoint of ['/api/print','/api/full-status','/api/request','/api/publish'])
    assert.equal((await send(endpoint,{enabled:true})).status,404);
  const state=await (await ask('/api/state')).json();
  assert(state.enabled&&state.owner);
  assert.equal(state.sharing,null);
  assert.equal(state.devices.length,3);
  assert.equal((await send('/api/stop',{})).status,200);
  assert.equal(mon.enabled,false);
});
test('browser mode waits for the last window and then stops monitoring',async t=>{
  const {mon}=setup(t);
  const app=createApp(mon,500);
  const port=await app.listen();
  t.after(()=>{if(app.server.listening)app.close()});
  mon.start();
  const url='http://127.0.0.1:'+port+'/api/';
  assert.equal((await (await fetch(url+'state')).json()).browserMode,true);
  const first=await fetch(url+'window');
  const second=await fetch(url+'window');
  assert.equal(first.headers.get('content-type'),'text/event-stream');
  await first.body.cancel();
  await new Promise(resolve=>setTimeout(resolve,650));
  assert(app.server.listening && mon.enabled);
  const closed=new Promise(resolve=>app.server.once('close',resolve));
  await second.body.cancel();
  await closed;
  assert(!app.server.listening && !mon.enabled);
});
test('changing settings and reconnecting never asks the printer for data',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:10000000});
  let emit, attempts=0;
  const mon=new Monitor({rows,warning:'',ca:'test'},{
    discover(fn){emit=fn;return ()=>{}},
    subscribe(o){o.onStatus('connected','');return Object.assign(()=>{},{requestStatus(){attempts++}});}
  });
  t.after(()=>mon.stop());
  for(let i=0;i<2;i++){
    mon.start();
    rows.forEach(({serial},i)=>emit({serial,ip:'10.0.0.'+(i+2),name:'Printer'}));
    t.mock.timers.tick(600000);mon.stop();
  }
  assert.equal(attempts,0);
  assert.equal(mon.setFullStatus,undefined);
});
async function fakeServers(t){
  // Intercept both servers entirely in memory. No real network is exposed.
  const {default:http}=await import('node:http');
  const {default:os}=await import('node:os');
  const {syncBuiltinESMExports}=await import('node:module');
  const {EventEmitter}=await import('node:events');
  const {Readable}=await import('node:stream');
  const endpoints=[];
  const address='192.168.0.20';
  const interfaces=t.mock.method(os,'networkInterfaces',()=>({wifi:[{address,internal:false}]}));
  syncBuiltinESMExports();
  t.after(()=>{interfaces.mock.restore();syncBuiltinESMExports();});
  const closed=[];
  t.mock.method(http,'createServer',handler=>{
    const server=new EventEmitter();
    server.listen=(port,host,callback)=>{
      const localPort=10000+endpoints.length;
      server.address=()=>({port:localPort});
      endpoints.push(async (url,data,key)=>{
        const req=Object.assign(Readable.from(data?[Buffer.from(JSON.stringify(data))]:[]),{
          method:data?'POST':'GET',url,socket:{localAddress:host,localPort,remoteAddress:'192.168.0.21'},
          headers:{host:host+':'+localPort,'x-screen':key,'content-type':'application/json','x-printroom':'1'}
        });
        let status,body;
        await handler(req,{setHeader(){},writeHead(code){status=code},end(bytes){body=Buffer.isBuffer(bytes)?bytes:JSON.parse(bytes)}});
        return {status,body};
      });
      callback();
    };
    server.close=()=>closed.push(server.address().port);
    server.closeAllConnections=()=>{};
    return server;
  });
  return {endpoints,address,closed};
}

test('an extra screen needs a one-use code and never gains owner actions',async t=>{
  const {endpoints,address}=await fakeServers(t);
  const {mon}=setup(t);
  mon.start();
  const app=createApp(mon);
  t.after(()=>app.close());
  await app.listen();
  assert.equal(endpoints.length,1);
  const owner=endpoints[0];
  const pin=(await owner('/api/share',{address})).body.pin;
  const client=endpoints[1];
  assert.equal((await client('/api/state')).status,401);
  assert.equal((await client('/api/pair',{pin:'wrong'})).status,403);
  const accepted=await client('/api/pair',{pin});
  assert.equal(accepted.status,200);
  assert.equal((await client('/api/pair',{pin})).status,403);
  const view=await client('/api/state',null,accepted.body.key);
  assert.equal(view.status,200);
  assert.equal(view.body.owner,false);
  assert(!('addresses' in view.body || 'manual' in view.body.devices[0] || 'sharing' in view.body
    || 'instance' in view.body || 'needsPreferences' in view.body));
  assert.equal((await client('/api/models',null,accepted.body.key)).status,403);
  for(const action of ['status','inspect','start','code','revoke','stop'])
    assert.equal((await client('/api/remote/'+action,{},accepted.body.key)).status,403);
  assert.equal((await client('/api/models/changes',null,accepted.body.key)).status,403);
  for (const method of ['check','recover','list','import','edit','organize','detail','thumbnail','preview','download','restore','index',
    'slice-config','slice-save','slice-remove','slice-queue','slice-jobs','slice-job','slice-cancel','slice-layers',
    'slice-preview','slice-project','slice-gcode','print-review','print-approve','print-open','print-export','print-release'])
    assert.equal((await client('/api/models/'+method,{},accepted.body.key)).status,403,method);
  for (const path of ['/api/start','/api/stop','/api/share','/api/unshare','/api/settings','/api/initialize','/api/diagnostics'])assert.equal((await client(path,{},accepted.body.key)).status,403);
  await owner('/api/unshare',{});
  assert.equal((await client('/api/state',null,accepted.body.key)).status,403);
});

test('launcher waits for preferences and never discovers hidden printers, even after a restart',async t=>{
  const {endpoints}=await fakeServers(t);
  const pref={id:rows[0].id,alias:'Lab',location:'Back desk',manual:'',hidden:true};
  let lastInstance;
  for(let index=0;index<2;index++){
    const {mon,find,connections}=setup(t);
    const app=createApp(mon,60000,true);
    t.after(()=>app.close());
    await app.listen();
    const owner=endpoints[index];
    const initial=(await owner('/api/state')).body;
    assert(!mon.enabled && initial.needsPreferences);
    assert.notEqual(initial.instance,lastInstance);
    const init=devices=>owner('/api/initialize',{instance:initial.instance,devices});
    assert.equal((await owner('/api/initialize',{instance:lastInstance,devices:[]})).status,409);
    assert.equal((await init([{...pref,hidden:'invalid'}])).status,400);
    assert(!mon.enabled);
    assert.equal((await init([pref])).status,200);
    assert(mon.enabled);
    find();
    assert.equal(connections.length,0);
    await init([{...pref,hidden:false}]);
    find();
    assert.equal(connections.length,0);
    const current=(await owner('/api/state')).body;
    assert(!current.needsPreferences);
    assert.equal(current.devices[0].location,'Back desk');
    await owner('/api/stop',{});
    await init([]);
    assert(!mon.enabled);
    lastInstance=initial.instance;
  }
});

test('unused pairing expires, a replacement gets the full period, and paired screens stay connected',async t=>{
  const {endpoints,address,closed}=await fakeServers(t);
  t.mock.timers.enable({apis:['Date','setTimeout'],now:10000});
  const {mon}=setup(t);
  const app=createApp(mon,60000);
  t.after(()=>app.close());
  await app.listen();
  mon.start();
  const owner=endpoints[0],issue=()=>owner('/api/share',{address});
  await issue();
  t.mock.timers.tick(90000);
  await issue();
  t.mock.timers.tick(119999);
  assert.equal(closed.length,0);
  t.mock.timers.tick(1);
  assert.equal(closed.length,1);
  assert.equal((await owner('/api/state')).body.sharing,null);
  const {pin}=(await issue()).body;
  const client=endpoints.at(-1);
  const paired=await client('/api/pair',{pin});
  assert.equal(paired.status,200);
  t.mock.timers.tick(240000);
  assert.equal((await client('/api/state',null,paired.body.key)).status,200);
  await owner('/api/unshare',{});
  t.mock.timers.tick(60000);
  assert(!mon.enabled);
});

test('command-line monitoring starts immediately and serves only the approved board files',async t=>{
  const {endpoints}=await fakeServers(t);
  const {mon}=setup(t);
  const app=createApp(mon,0,true);
  t.after(()=>app.close());
  await app.listen();
  assert(mon.enabled);
  const owner=endpoints[0];
  for(const file of ['/model-sync.js','/remote.js','/remote.css','/access-qr.js','/model-query.js','/model-surface.js','/model-viewer.js','/model-sample.js','/models.js','/models.css','/slice-viewer.js','/slice-viewer.css','/slicing.js','/slicing.css','/hotend.js','/hotend.css','/help.js','/care.js','/care.css','/store.js','/search.js','/notices.js','/motion.js','/motion.css','/board.css','/printer.svg','/planner.js','/supplies.js','/records.js','/workshop.js','/labels.js','/projects.js','/passports.js','/utilities.js','/diagnostics.js','/diagnostics.css','/station.js','/reel.js','/station.css','/planner.css','/supplies.css','/records.css','/workshop.css']){
    assert.equal((await owner(file)).status,200,file);
  }
  for(const file of ['/server.mjs','/retired.json','/custom.js','/images/../style.css']){
    assert.equal((await owner(file)).status,404,file);
  }
});

// Exercise the browser's real polling and lifecycle code without a browser,
// networking, timers or external packages. Layout has its own visual tests.
async function browserTab(request,prefs=[],key=''){
  const nodes=new Map(),streams=[],listeners={};
  function element(id){
    if(!nodes.has(id))nodes.set(id,{
      style:{},classList:{remove(){}},insertAdjacentHTML(){},addEventListener(){},
      close(){this.open=false;},replaceChildren(){this.innerHTML='';},
    });
    return nodes.get(id);
  }
  class EventSource {
    static CLOSED=2;
    readyState=1;
    constructor(){streams.push(this);}
    close(){this.readyState=EventSource.CLOSED;}
  }
  const tab={
    EventSource,AbortSignal,history:{},location:{protocol:'http:',hash:''},
    setInterval(){},setTimeout(){},addEventListener(event,fn){listeners[event]=fn;},
    document:{body:element('body'),getElementById:element,addEventListener(){}},
    localStorage:{getItem:name=>name==='pr-printers'?JSON.stringify(prefs):null},
    sessionStorage:{getItem:()=>key,removeItem(){key='';}},
    sampleFleet:()=>({devices:[]}),PrintroomAlerts:{observe(){}},
    async fetch(path,options){
      const {body,status}=await request(path,options.body&&JSON.parse(options.body),options.headers['X-Screen']);
      return {ok:status===200,status,json:async()=>body};
    },
  };
  tab.window=tab;
  runInNewContext(readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),tab);
  tab.render=()=>{};
  await new Promise(resolve=>setImmediate(resolve));
  return {tab,element,streams,listeners};
}

test('a resumed owner tab restores its preferences only on a new server and replaces closed window streams',async t=>{
  const {endpoints}=await fakeServers(t);
  let owner;
  async function launch(){
    const {mon}=setup(t);
    const app=createApp(mon,60000,true);
    t.after(()=>app.close());
    await app.listen();
    owner=endpoints.at(-1);
    return mon;
  }
  const pref={id:rows[0].id,alias:'Lab',location:'West bench',manual:'',hidden:true};
  const first=await launch();
  const {tab,streams,listeners}=await browserTab((...args)=>owner(...args),[pref,{id:'retired'}]);
  assert(first.enabled && first.snapshot().devices[0].hidden);
  assert.equal(streams.length,1);
  first.configure([{...pref,location:'Updated'}]);
  await tab.poll();
  assert.equal(first.snapshot().devices[0].location,'Updated');
  const second=await launch();
  await tab.poll();
  assert(second.enabled && second.snapshot().devices[0].hidden);
  assert.equal(streams[0].readyState,2);
  streams[1].close();
  await tab.poll();
  assert.equal(streams.length,3);
  listeners.pagehide();
  assert.equal(streams[2].readyState,2);
  listeners.pageshow({persisted:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(streams.length,4);
});

test('paired screen removes sensitive details on loss, retaining the key only for temporary outages',async()=>{
  let state=200;
  const {tab,element}=await browserTab(()=>{
    if(!state)throw Error('Disconnected');
    return {status:state,body:{owner:false,devices:[]}};
  },[],'screen-key');
  const fields=['modal','fleet','detail','finish','leaders','projectSupport','topRail','bottomRail','floating'];
  for(const response of [0,401]){
    tab.document.title='West bench';
    element('modal').open=true;
    for(const id of fields)element(id).source=element(id).innerHTML='West bench';
    state=response;
    await tab.poll();
    assert(!element('modal').open);
    assert.equal(tab.document.title,'Print Circuit');
    for(const id of fields)assert.equal(element(id).innerHTML,'',id);
    assert.equal(tab.sessionStorage.getItem(),response===401?'':'screen-key');
  }
  assert.equal(element('pair').hidden,false);
});

test('paired screens never receive the owner meter or reusable tag aliases',t=>{
  const {mon,find,connections}=setup(t);
  mon.start();
  find();
  connections[0].onReport({print:{printer:{print_time:315},ams:{ams:[{id:0,tray:[
    {id:0,tag_uid:'ABCDEF1234567890',tray_type:'PLA'}
  ]}]}}});
  const local=mon.snapshot().devices[0];
  const remote=mon.snapshot(false).devices[0];
  assert.equal(local.lifetimeHours,315);
  assert.ok(local.units[0].slots[0].tag);
  assert.equal(remote.lifetimeHours,undefined);
  assert.equal(remote.lifetimeAt,undefined);
  assert.equal(remote.units[0].slots[0].tag,undefined);
  assert.equal(remote.units[0].slots[0].material,'PLA');
});

test('only the owner can recover a prior meter after a disconnect, without reviving live data',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:10000});
  const {mon,find,status,connections}=setup(t);
  mon.start();find();
  const first=connections[0];
  first.onReport({print:{printer:{print_time:99}}},true);
  assert.equal(status().lastMeter,undefined);
  first.onReport({print:{gcode_state:'RUNNING',printer:{print_time:'315'}}});
  t.mock.timers.tick(5000);
  first.onReport({print:{bed_temper:55,printer:{print_time:-1}}});
  function checkHistory(connection){
    const local=status();
    assert.equal(local.connection,connection);
    assert.equal(local.state,'unknown');
    assert.equal(local.lifetimeHours,undefined);
    assert.equal(local.lifetimeAt,undefined);
    assert.deepEqual(local.lastMeter,{reading:315,timestamp:10000});
    assert.equal(mon.snapshot(false).devices[0].lastMeter,undefined);
  }
  t.mock.timers.tick(91000);
  checkHistory('stale');
  first.onStatus('disconnected','Lost connection');
  checkHistory('disconnected');
  t.mock.timers.tick(3000);
  first.onReport({print:{printer:{print_time:888}}});
  const next=connections[1];
  next.onReport({print:{printer:{print_time:777}}},true);
  checkHistory('waiting');
  assert.equal(status().age,null);
  next.onReport({print:{bed_temper:27}});
  checkHistory('live');
  assert.equal(status().bed.current,27);
  next.onReport({print:{printer:{print_time:320}}});
  assert.equal(status().lifetimeHours,320);
  assert.equal(status().lifetimeAt,Date.now());
  assert.equal(status().lastMeter,undefined);
  // No owner poll between the last report and the next connection.
  t.mock.timers.tick(5000);
  const timestamp=Date.now();
  next.onReport({print:{printer:{print_time:321}}});
  next.onStatus('disconnected','Lost connection');
  t.mock.timers.tick(3000);
  assert.equal(status().connection,'waiting');
  assert.deepEqual(status().lastMeter,{reading:321,timestamp});
});
