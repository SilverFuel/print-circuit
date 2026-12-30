import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Monitor} from '../monitor.mjs';
import {parseStudio} from '../studio.mjs';

const address=i=>'192.168.77.'+(10+i);
const success={sent:5,received:5};

// The fake ping deliberately lets replies arrive after cancellation. A late
// completion must never replace a newer printer's result or survive a stop.
function setup(t,count=1){
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
  const codes=Array.from({length:count},(_,i)=>['26A00000000000'+i,'TEST0001']);
  const rows=parseStudio(JSON.stringify({access_code:Object.fromEntries(codes)}));
  const studio={rows,ca:'test issuer',warning:''};
  const sessions=[],probes=[];
  let announce;
  const m=new Monitor(studio,{
    discover(found){announce=found;return ()=>{announce=null;};},
    subscribe(options){
      sessions.push(options);
      options.onStatus('connecting','');
      return ()=>{};
    },
    pingPrinter(ip,{signal}){
      const {promise,resolve,reject}=Promise.withResolvers();
      probes.push({ip,signal,resolve,reject});
      return promise;
    }
  });
  t.after(()=>m.stop());
  const found=(i,ip=address(i))=>announce({serial:rows[i].serial,ip},'direct');
  const pref=(i,manual='',hidden=false)=>({id:rows[i].id,manual,hidden,alias:''});
  const check=()=>m.diagnostics(studio);
  const loss=()=>m.snapshot().devices.map(d=>d.packetLoss);
  function connectAll(){
    m.start();
    for(let i=0;i<count;i++){
      found(i);
      sessions[i].onStatus('connected','');
    }
  }
  return {m,studio,sessions,probes,found,pref,check,loss,connectAll};
}

test('only an owner check with a matching profile probes verified visible automatic and fixed addresses',async t=>{
  const {m,studio,sessions,probes,found,pref,check,loss}=setup(t,5);
  m.configure([pref(0,address(0)),pref(3,address(3),true)]);
  check();
  assert.equal(sessions.length,0);
  m.start();
  found(1);
  found(2);
  found(3);
  found(4,'203.0.113.1');
  assert.equal(sessions.length,3);
  check();
  assert.equal(probes.length,0);
  sessions[0].onStatus('connected','');
  sessions[1].onStatus('connected','');
  m.diagnostics({...studio,warning:'unavailable'});
  m.diagnostics({...studio,ca:'different'});
  m.diagnostics({...studio,rows:studio.rows.slice(1)});
  assert.equal(probes.length,0);
  const report=check();
  assert.deepEqual(probes.map(p=>p.ip),[address(0),address(1)]);
  const pending={status:'pending',at:Date.now()};
  assert.deepEqual(loss(),[pending,pending,null,undefined,null]);
  assert.doesNotMatch(JSON.stringify([report,m.snapshot(false)]),/packetLoss|192\.168|TEST0001/);
  t.mock.timers.tick(5000);
  probes[0].resolve({...success,ip:address(0)});
  probes[1].resolve({sent:5,received:0});
  await m.networkBatch;
  const complete={status:'complete',at:Date.now(),...success};
  assert.deepEqual(loss(),[complete,{...complete,received:0},null,undefined,null]);
  assert.doesNotMatch(JSON.stringify(m.snapshot(false)),/packetLoss|192\.168/);
});

test('a remembered address needs a fresh verified connection after monitoring restarts',async t=>{
  const {m,studio,sessions,probes,pref,check,connectAll}=setup(t);
  assert.throws(()=>m.configure([pref(0,'203.0.113.2')]),/Invalid printer/);
  connectAll();
  m.stop();
  // Supply a saved hint in memory without reading a real address file.
  m.addresses.entries.set(studio.rows[0].id,{ip:address(0),name:''});
  m.start();
  assert.equal(sessions[1].ip,address(0));
  sessions[0].onStatus('connected','');
  check();
  assert.equal(probes.length,0);
  sessions[1].onStatus('connected','');
  check();
  assert.equal(probes[0].ip,address(0));
  probes[0].resolve(success);
  await m.networkBatch;
});

test('a transient drop permits a check of the same verified address until a replacement is selected',async t=>{
  const {m,sessions,probes,found,check,loss,connectAll}=setup(t);
  connectAll();
  sessions[0].onStatus('disconnected','Connection timed out');
  check();
  assert.equal(sessions[1].ip,address(0));
  assert.equal(probes[0].ip,address(0));
  found(0,address(1));
  assert.equal(probes[0].signal.aborted,false);
  sessions[1].onStatus('disconnected','Connection timed out');
  // Invalidate the old check immediately, before the zero-delay reconnect.
  assert.equal(probes[0].signal.aborted,true);
  probes[0].resolve(success);
  await m.networkBatch;
  assert.deepEqual(loss(),[null]);
  t.mock.timers.tick(30000);
  assert.equal(sessions[2].ip,address(1));
  check();
  assert.equal(probes.length,1);
  sessions[2].onStatus('connected','');
  check();
  assert.equal(probes[1].ip,address(1));
  probes[1].resolve(success);
  await m.networkBatch;
  assert.equal(loss()[0].status,'complete');
});

test('a profile edit, hiding, a refused login or a failed identity check cancels outstanding results',async t=>{
  const {m,sessions,probes,pref,check,loss,connectAll}=setup(t,4);
  connectAll();
  check();
  m.configure([pref(0,address(9)),pref(1,'',true)]);
  sessions[2].onStatus('disconnected','Printer refused access');
  sessions[3].onStatus('disconnected','Could not verify the printer certificate');
  assert.equal(probes.length,4);
  for(const probe of probes){
    assert.equal(probe.signal.aborted,true);
    probe.resolve(success);
  }
  await m.networkBatch;
  assert.deepEqual(loss(),[null,undefined,null,null]);
  t.mock.timers.tick(30000);
  check();
  assert.equal(probes.length,4);
});

test('large fleets run four probes at a time and stopping cancels both active and queued work',async t=>{
  const {m,probes,check,loss,connectAll}=setup(t,6);
  connectAll();
  check();
  assert.equal(probes.length,4);
  assert.ok(loss().every(result=>result.status==='pending'));
  t.mock.timers.tick(31000);
  check();
  assert.equal(probes.length,4);
  probes[0].resolve(success);
  await Promise.resolve();
  assert.equal(probes.length,5);
  m.stop();
  for(const probe of probes.slice(1)){
    assert.equal(probe.signal.aborted,true);
    probe.resolve(success);
  }
  await m.networkBatch;
  check();
  assert.equal(probes.length,5);
  assert.ok(loss().every(result=>result===null));
});

test('failed checks remain unavailable and the fleet cooldown expires after 30 seconds',async t=>{
  const {m,probes,check,loss,connectAll}=setup(t,3);
  connectAll();
  check();
  probes[0].reject(Error('Private tool output'));
  probes[1].resolve(null);
  probes[2].resolve({sent:5,received:6});
  await m.networkBatch;
  assert.deepEqual(loss(),Array(3).fill({status:'unavailable',at:Date.now()}));
  assert.doesNotMatch(JSON.stringify(m.snapshot()),/Private tool output/);
  t.mock.timers.tick(29999);
  check();
  assert.equal(probes.length,3);
  t.mock.timers.tick(1);
  check();
  assert.equal(probes.length,6);
  for(const probe of probes.slice(3))probe.resolve(success);
  await m.networkBatch;
  assert.ok(loss().every(result=>result.status==='complete'));
});
