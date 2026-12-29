import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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
