import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ConnectionHistory} from '../connections.mjs';
import {Monitor} from '../monitor.mjs';
import {parseStudio,studioPaths} from '../studio.mjs';

// Fake subscriptions only. No UDP or printer connections.
function setup(t){
  const folder=mkdtempSync(join(tmpdir(),'pc-history-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const [row]=parseStudio(JSON.stringify({access_code:{'26A000000000001':'TEST0001'}}));
  const historyFile=join(folder,'connections.local.json'),addressFile=join(folder,'addresses.local.json');
  let announce;
  const sessions=[];
  function open(){
    const m=new Monitor({rows:[row],historyFile,addressFile,warning:''},{
      discover(cb){announce=cb;return ()=>{};},
      subscribe(opts){sessions.push(opts);opts.onStatus('connecting','');return ()=>{};}
    });
    t.after(()=>m.stop());
    m.start();
    return m;
  }
  return {open,row,sessions,historyFile,found:ip=>announce({serial:row.serial,ip,name:'Example'},'direct')};
}
const info=m=>m.snapshot().devices[0].connectionHistory;
const network=({wifiDbm,wifiAt,wired,wiredAt})=>({wifiDbm,wifiAt,wired,wiredAt});

test('signal and link deltas are independent of print readings and share the five-minute save interval',t=>{
  const {row,historyFile}=setup(t);
  const history=new ConnectionHistory(historyFile,[row]);
  const d={row,since:Date.now()};
  const latest=()=>network(history.snapshot(d));
  assert.deepEqual(latest(),{wifiDbm:null,wifiAt:null,wired:null,wiredAt:null});
  history.record(d,true,'192.168.12.31',false);
  const initial=readFileSync(historyFile,'utf8'),start=history.savedAt;
  const update=(print,delta)=>history.networkReport(d,{print},start+delta);
  update({wifi_signal:'-53dBm',net:{conf:2,info:[{ip:'192.168.12.31',ssid:'Private network'}]}},1);
  for(const wifi_signal of [0,-127,-140,10,NaN,true,{},[-54],null,'-127dBm','-54dBm Private network']){
    update({wifi_signal,net:{conf:'1 Private network'}},2);
  }
  assert.deepEqual(latest(),{wifiDbm:-53,wifiAt:start+1,wired:false,wiredAt:start+1});
  update({wifi_signal:-60},3);
  assert.deepEqual(latest(),{wifiDbm:-60,wifiAt:start+3,wired:false,wiredAt:start+1});
  update({net:{conf:3},wifi_signal:-70},4);
  update({wifi_signal:-65},5);
  assert.deepEqual(latest(),{wifiDbm:null,wifiAt:null,wired:true,wiredAt:start+4});
  update({net:{conf:0}},6);
  assert.deepEqual(latest(),{wifiDbm:null,wifiAt:null,wired:false,wiredAt:start+6});
  assert.equal(readFileSync(historyFile,'utf8'),initial);
  update({wifi_signal:'-51 dBm',ssid:'Private network'},300000);
  assert.equal(history.snapshot(d).report,null);
  const restored=new ConnectionHistory(historyFile,[row]).snapshot(d);
  assert.deepEqual(network(restored),{wifiDbm:-51,wifiAt:start+300000,wired:false,wiredAt:start+6});
  assert.doesNotMatch(readFileSync(historyFile,'utf8'),/Private network|192\.168|dBm/);
});

test('only a lost session can include its own recent Wi-Fi reading',t=>{
  const {row,historyFile}=setup(t);
  const history=new ConnectionHistory(historyFile,[row]);
  const d={row,since:1000};
  const record=(connected,wasConnected)=>history.record(d,connected,'192.168.12.31',wasConnected);
  record(true,false);
  history.networkReport(d,{print:{wifi_signal:-66}},1000);
  record(false,true);
  record(false,false);
  record(true,false);
  record(false,true);
  record(true,false);
  history.networkReport(d,{print:{wifi_signal:-49}},1000);
  d.since+=90001;
  record(false,true);
  const saved=new ConnectionHistory(historyFile,[row]).snapshot(d);
  assert.deepEqual(saved,history.snapshot(d));
  assert.deepEqual(saved.events.map(e=>[e.drop,e.wifiDbm,e.wifiAt]),[
    [true,null,null],[false,null,null],[true,null,null],[false,null,null],
    [false,null,null],[true,-66,1000],[false,null,null]
  ]);
});

test('a new Wi-Fi reading can supersede Ethernet from a previous session',t=>{
  const {row}=setup(t);
  const history=new ConnectionHistory(null,[row]);
  const d={row,since:1000};
  history.record(d,true,'192.168.12.31',false);
  history.networkReport(d,{print:{net:{conf:1}}},1000);
  history.record(d,false,'192.168.12.31',true);
  history.networkReport(d,{print:{wifi_signal:-42}},1000);
  assert.deepEqual(network(history.snapshot(d)),{wifiDbm:null,wifiAt:null,wired:true,wiredAt:1000});
  history.record(d,true,'192.168.12.31',false);
  history.networkReport(d,{print:{wifi_signal:-55}},1000);
  assert.deepEqual(network(history.snapshot(d)),{wifiDbm:-55,wifiAt:1000,wired:null,wiredAt:null});
});

test('older failures remain unclassified and malformed saved fields cannot become readings',t=>{
  const {row,historyFile}=setup(t);
  writeFileSync(historyFile,JSON.stringify({[row.id]:{last:100,wifiDbm:-127,wifiAt:150,wired:'true',wiredAt:150,
    events:[{at:300,result:'Connection lost',drop:true,wifiDbm:-58,wifiAt:310,ssid:'Private network'},
      {at:200,result:'Connection timed out'},{at:100,result:'Connected'}]}}));
  const history=new ConnectionHistory(historyFile,[row]);
  const saved=history.snapshot({row});
  assert.deepEqual(network(saved),{wifiDbm:null,wifiAt:null,wired:null,wiredAt:null});
  assert.deepEqual(saved.events.map(e=>e.drop),[true,null,false]);
  assert.equal(saved.events[0].wifiDbm,null);
  history.record({row,since:400},false,'192.168.12.31',false);
  assert.doesNotMatch(readFileSync(historyFile,'utf8'),/Private network|192\.168/);
});

test('only current verified reports update owner network history without refreshing a stale print',t=>{
  t.mock.timers.enable({apis:['Date'],now:10000});
  const {open,sessions,found}=setup(t);
  const m=open();
  found('192.168.12.31');
  const first=sessions[0];
  first.onReport({print:{wifi_signal:-45}});
  first.onStatus('connected','');
  first.onReport({print:{wifi_signal:-39,net:{conf:1}}},true);
  assert.deepEqual(network(info(m)),{wifiDbm:null,wifiAt:null,wired:null,wiredAt:null});
  first.onReport({print:{nozzle_temper:23}});
  t.mock.timers.tick(91000);
  first.onReport({print:{command:'push_status',wifi_signal:'-53dBm',net:{conf:0}}});
  assert.equal(info(m).report,10000);
  assert.equal(m.snapshot().devices[0].connection,'stale');
  assert.deepEqual(network(info(m)),{wifiDbm:-53,wifiAt:101000,wired:false,wiredAt:101000});
  assert.equal(m.snapshot(false).devices[0].connectionHistory,undefined);
  first.onStatus('disconnected','Connection timed out');
  assert.equal(info(m).events[0].drop,true);
  assert.equal(info(m).events[0].wifiDbm,-53);
  found('192.168.12.32');
  sessions[1].onStatus('disconnected','Connection timed out');
  assert.equal(info(m).events[0].drop,false);
  found('192.168.12.33');
  sessions[2].onStatus('connected','');
  sessions[2].onReport({print:{net:{conf:1}}});
  first.onReport({print:{wifi_signal:-70,net:{conf:0}}});
  assert.deepEqual(network(info(m)),{wifiDbm:null,wifiAt:null,wired:true,wiredAt:101000});
  sessions[2].onStatus('disconnected','Connection timed out');
  assert.equal(info(m).events[0].wifiDbm,null);
});

test('switching addresses keeps the previous signal until the new subscription is confirmed',t=>{
  const {open,row,sessions,found}=setup(t);
  const m=open();
  found('192.168.12.31');
  sessions[0].onStatus('connected','');
  sessions[0].onReport({print:{wifi_signal:-52}});
  const previous=network(info(m));
  m.configure([{id:row.id,manual:'192.168.12.32',hidden:false,alias:''}]);
  sessions[1].onReport({print:{wifi_signal:-80,net:{conf:0}}});
  assert.deepEqual(network(info(m)),previous);
  sessions[1].onStatus('connected','');
  sessions[1].onReport({print:{wifi_signal:-65}});
  assert.equal(info(m).wifiDbm,-65);
});

test('a failed attempt, retry and verified new address survive a restart without sensitive data',t=>{
  const {open,row,sessions,historyFile,found}=setup(t);
  const m=open();
  found('192.168.12.31');
  assert.equal(info(m).last,null);
  sessions[0].onStatus('connected','');
  sessions[0].onReport({print:{nozzle_temper:23}});
  assert.ok(info(m).report);
  const first=info(m).last;
  sessions[0].onStatus('disconnected','Connection timed out. Private text.');
  assert.equal(info(m).next,info(m).events[0].at+3000);
  found('192.168.12.32');
  assert.equal(info(m).changed,null);
  assert.equal(info(m).last,first);
  assert.equal(info(m).next,null);
  assert.equal(info(m).retries,1);
  sessions[1].onStatus('connected','');
  assert.equal(info(m).changed,info(m).last);
  assert.equal(info(m).events[0].retries,1);
  assert.equal(info(m).retries,0);
  assert.equal(m.snapshot(false).devices[0].connectionHistory,undefined);
  m.stop();
  const raw=readFileSync(historyFile,'utf8');
  for(const value of [row.serial,row.code,'Private text','Example','192.168.'])assert.ok(!raw.includes(value));
  const second=open();
  assert.equal(sessions[2].ip,'192.168.12.32');
  assert.deepEqual(info(second),info(m));
  sessions[2].onStatus('connected','');
  assert.equal(info(second).events[0].result,'Connected');
  assert.equal(info(second).events[0].source,'Remembered address');
  assert.deepEqual(info(second).events.map(e=>e.result),['Connected','Address changed','Connection timed out','Connected']);
  second.configure([{id:row.id,hidden:true,manual:'',alias:''}]);
  assert.equal(info(second),undefined);
});

test('a certificate failure does not confirm a move, and a bad history file never interrupts monitoring',t=>{
  const {open,sessions,historyFile,found}=setup(t);
  writeFileSync(historyFile,'bad data');
  const m=open();
  found('192.168.12.30');
  sessions[0].onStatus('connected','');
  sessions[0].onStatus('disconnected','Could not verify the certificate');
  assert.equal(info(m).next,null);
  assert.equal(info(m).changed,null);
  for(let i=1;i<=12;i++){
    found('192.168.12.30');
    sessions[i].onStatus('connected','');
    sessions[i].onStatus('disconnected','Certificate invalid');
  }
  assert.equal(info(m).events.length,16);
  assert.equal(info(m).changed,null);
  assert.ok(info(m).unavailable);
  assert.equal(readFileSync(historyFile,'utf8'),'bad data');
  assert.ok(studioPaths({platform:'darwin',env:{HOME:tmpdir()}}).historyFile.endsWith('connections.local.json'));
});
