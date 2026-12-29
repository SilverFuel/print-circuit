import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseStudio, studioPaths} from '../studio.mjs';
import {Monitor} from '../monitor.mjs';

const rows=parseStudio(JSON.stringify({access_code:{'26A000000000001':'TEST0001','26A000000000002':'TEST0002'}}));
const home='192.168.1.11', moved='192.168.1.33';
const pref=(row,manual='',hidden=false)=>({id:row.id,manual,hidden,alias:''});
function fileFor(t) {
  const dir=mkdtempSync(join(tmpdir(),'print-circuit-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,'Print Circuit','addresses.local.json');
}

// The simulated Studio owns both ports. No UDP, TLS or real Studio profiles.
function launch(t,addressFile,devices=[],inventory=rows.slice(0,1)) {
  const sessions=[];
  let starts=0,announce;
  const mon=new Monitor({rows:inventory,addressFile,warning:'',ca:'test'},{
    discover(found,warn) {
      starts++;
      announce=found;
      warn('busy 2021',2021);
      warn('busy 1990',1990);
      return ()=>{announce=null;};
    },
    subscribe(opts) {
      sessions.push(opts);
      opts.onStatus('connecting','');
      return ()=>{};
    }
  });
  t.after(()=>mon.stop());
  mon.configure(devices);
  mon.start();
  function find(ip=home,row=rows[0],name='North desk') {
    assert.ok(announce);
    announce({ip,name,serial:row.serial},'1990');
  }
  const connect=(i=0)=>sessions[i].onStatus('connected','');
  const state=()=>mon.snapshot(true);
  return {mon,sessions,starts:()=>starts,find,connect,state};
}

test('only a verified connection is saved and a new process can start without either UDP port', t=>{
  const file=fileFor(t);
  const first=launch(t,file);
  first.find();
  assert(!existsSync(file));
  first.sessions[0].onStatus('disconnected','Printer refused access.');
  assert(!existsSync(file));
  first.find(moved);
  first.connect(1);
  const raw=readFileSync(file,'utf8');
  assert.deepEqual(JSON.parse(raw),{[rows[0].id]:{ip:moved,name:'North desk'}});
  if(process.platform!=='win32')assert.equal(statSync(file).mode & 0o077,0);
  first.mon.stop();

  const again=launch(t,file);
  assert.equal(again.sessions[0].ip,moved);
  assert.equal(again.sessions[0].serial,rows[0].serial);
  assert.equal(again.state().devices[0].connection,'connecting');
  assert.equal(again.state().devices[0].foundIP,undefined);
  again.connect();
  assert.equal(again.state().devices[0].name,'North desk');
  assert.equal(again.starts(),0);
  assert.equal(again.state().warning,'');
  assert(!JSON.stringify(again.mon.snapshot(false)).includes(moved));
});

test('a failed saved address resumes discovery and only a verified replacement survives restart',t=>{
  const file=fileFor(t);
  const a=launch(t,file);
  a.find();a.connect();a.mon.stop();
  const b=launch(t,file);
  b.sessions[0].onStatus('disconnected','Printer connection timed out.');
  assert.equal(b.starts(),1);
  b.find(moved);
  assert.equal(b.sessions[1].ip,moved);
  assert.deepEqual(b.state().connectionCheck.counts,{saved:0,rediscovered:0,studio:0,fixed:0,other:0});
  assert.equal(JSON.parse(readFileSync(file))[rows[0].id].ip,home);
  b.connect(1);
  assert.deepEqual(b.state().connectionCheck.counts,{saved:0,rediscovered:1,studio:0,fixed:0,other:0});
  assert.equal(b.state().warning,'');
  b.mon.stop();
  const c=launch(t,file);
  assert.equal(c.sessions[0].ip,moved);
  c.sessions[0].onStatus('disconnected','Could not verify the printer certificate.');
  assert.deepEqual(JSON.parse(readFileSync(file)),{});
  c.mon.stop();
  assert.equal(launch(t,file).sessions.length,0);
});

test('a changed address announced during a pending connection is tried after failure',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const file=fileFor(t);
  const first=launch(t,file);
  first.find();first.connect();first.mon.stop();
  const next=launch(t,file,[],rows);
  assert.equal(next.starts(),1);
  next.find(moved);
  assert.equal(next.sessions.length,1);
  next.sessions[0].onStatus('disconnected','Lost connection');
  t.mock.timers.tick(1);
  assert.equal(next.sessions[1].ip,moved);
  next.connect(1);
  next.find('192.168.1.22',rows[1],'South desk');
  next.connect(2);
  next.mon.stop();
  const all=launch(t,file,[],rows);
  assert.deepEqual(all.sessions.map(s=>s.ip),[moved,'192.168.1.22']);
  assert.equal(all.starts(),0);
});

test('manual IPs win and hiding the printer removes its automatic address before startup',t=>{
  const file=fileFor(t);
  const first=launch(t,file);
  first.find();first.connect();first.mon.stop();
  const fixed=launch(t,file,[pref(rows[0],moved)]);
  assert.equal(fixed.sessions[0].ip,moved);
  fixed.connect();
  assert.equal(fixed.starts(),0);
  fixed.mon.stop();
  const hidden=launch(t,file,[pref(rows[0],'',true)]);
  assert.equal(hidden.sessions.length,0);
  assert.equal(hidden.starts(),0);
  assert.deepEqual(JSON.parse(readFileSync(file)),{});
  hidden.mon.configure([pref(rows[0])]);
  assert.equal(hidden.starts(),1);
  assert.equal(hidden.sessions.length,0);
});

test('invalid, public and unknown entries never supply a connection or leak into the next file',t=>{
  const file=fileFor(t);
  const first=launch(t,file);
  first.find(home,rows[0],rows[0].code);
  first.connect();
  first.mon.stop();
  assert(!readFileSync(file,'utf8').includes(rows[0].code));
  for(const text of ['broken',JSON.stringify({[rows[0].id]:{ip:'8.8.8.8'},[rows[1].id]:{ip:home}})]) {
    writeFileSync(file,text);
    const app=launch(t,file);
    assert.equal(app.sessions.length,0);
    app.find(moved,rows[0],rows[0].serial);
    app.connect();app.mon.stop();
    assert.deepEqual(JSON.parse(readFileSync(file)),{[rows[0].id]:{ip:moved,name:''}});
  }
});

test('storage failures are visible only on the host and leave live connections working',t=>{
  // An existing file in place of the parent directory prevents a save.
  const other=launch(t,fileFor(t));
  other.find();other.connect();other.mon.stop();
  const blocked=launch(t,join(other.mon.studio.addressFile,'child'));
  blocked.find();blocked.connect();
  assert.match(blocked.state().warning,/could not be saved/);
  assert.equal(blocked.state().devices[0].connection,'waiting');
  assert.equal(blocked.mon.snapshot(false).warning,'');
});

test('a printer name cannot expose another saved access code or serial',t=>{
  const file=fileFor(t);
  const app=launch(t,file,[],rows);
  app.find(home,rows[0],'Desk '+rows[1].code.toLowerCase());
  app.find(moved,rows[1],rows[0].serial);
  app.connect(0);app.connect(1);
  assert.deepEqual(app.mon.snapshot(false).devices.map(d=>d.name),rows.map(row=>row.label));
  assert.deepEqual(Object.values(JSON.parse(readFileSync(file))).map(e=>e.name),['','']);
});

test('address storage is outside the app and shared by updates on each platform',()=>{
  const data='test-profile';
  for(const platform of ['darwin','win32']) {
    const env={HOME:data,LOCALAPPDATA:data,PRINT_CIRCUIT_DATA:join(data,'app-data')};
    assert.equal(studioPaths({platform,env}).addressFile,join(data,'app-data','addresses.local.json'));
    assert.equal(studioPaths({platform,env}).visibilityFile,join(data,'app-data','visibility.local.json'));
    delete env.PRINT_CIRCUIT_DATA;
    const parent=platform==='darwin'?join(data,'Library','Application Support'):data;
    assert.equal(studioPaths({platform,env}).addressFile,join(parent,'Print Circuit','addresses.local.json'));
    assert.equal(studioPaths({platform,env}).visibilityFile,join(parent,'Print Circuit','visibility.local.json'));
  }
});
