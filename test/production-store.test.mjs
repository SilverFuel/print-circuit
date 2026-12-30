import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmodSync,cpSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,
  rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {promisify} from 'node:util';
import {LibraryError} from '../model-errors.mjs';
import {fingerprint,validateRecords} from '../production-records.mjs';
import {productionStore} from '../production-store.mjs';

const printer='a'.repeat(18), slot=JSON.stringify([printer,'ams:2',4]), digest='f'.repeat(64);
const rates={watts:100,energy:0.15,machine:1,labor:15};
const status=code=>error=>error instanceof LibraryError && error.status===code;
const empty=()=>({rolls:[],planner:[],passports:[],calibrations:[],projects:[],costPresets:[]});
function records() {
  const roll={id:'spoolman-1',brand:'Test',material:'PLA',color:'#ffaa00',capacity:1000,grams:0.3,
    tare:115,price:21.99,paidIn:'USD',location:'Shelf',low:40,used:999.7,slot,tag:'',weighedAt:100,
    sticker:'1'.repeat(24)};
  const setup={at:5000,printer,printerName:'Bench',rollId:roll.id,rollName:'Test PLA',nozzle:'0.4 mm'};
  const passport={...setup,id:'c'.repeat(32),name:'Cover',profile:'Fine',digest,plate:1,estimated:0.1,
    actual:0.1,result:'passed',reason:'',fix:'',resolved:false};
  const planner={name:'Cover',minutes:24,grams:0.1,from:'2028-02-29',due:'2028-03-01',rollId:roll.id,
    multi:false,digest,plate:1,nozzle:'0.4',profile:'Fine',items:[
      {state:'queued',printer:'',retries:0},{state:'running',printer,retries:1},
      {state:'pickup',printer,retries:0},{state:'done',printer,retries:0,outcomeId:passport.id}]};
  return {
    rolls:[roll],planner:[planner],passports:[passport],
    calibrations:[{...setup,id:'test:5-4-3-2',kind:'pressure',value:0,passed:true,notes:'Stable'}],
    projects:[{id:'recipe',name:'Box',currency:'USD',...rates,minutes:2,
      items:[{name:'Top',rollId:roll.id,qty:2,grams:3,minutes:20,hardware:0}]}],
    costPresets:[{name:'Bench',currency:'USD',...rates,kg:20,failure:5,pack:1,profit:10}]
  };
}
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'pc-production-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'models.local'), file=join(dir,'production.sqlite');
  return {root,dir,file,store:productionStore(dir)};
}
function sql(file,query) {
  const db=new DatabaseSync(file);
  try { return db.prepare(query).all(); }
  finally { db.close(); }
}
const seed=(store,r=records())=>store.create(r,fingerprint(r));

test('owner records preserve v1 fields and ordering, including old slots, observed passports and archived recipes',()=>{
  const r=records();
  assert.equal(validateRecords(r),r);
  const source=fingerprint(r);
  assert.match(source,/^[a-f0-9]{64}$/);
  const reordered=Object.fromEntries(Object.entries(r).reverse());
  reordered.rolls=[Object.fromEntries(Object.entries(r.rolls[0]).reverse())];
  assert.equal(fingerprint(reordered),source);
  r.planner[0].items.reverse();
  assert.notEqual(fingerprint(r),source);
  r.rolls[0].slot=JSON.stringify([printer,2,4]);
  r.rolls.push({...r.rolls[0],id:randomUUID(),slot:'',sticker:'3'.repeat(24),tag:'4'.repeat(24)});
  r.passports.push({...r.passports[0],id:'observed:'+printer+':4000',rollId:'',estimated:null,actual:null});
  r.planner.push({name:'Legacy',minutes:8,grams:null,from:'2026-04-13',due:'',items:[{state:'queued',retries:0,printer:''}]});
  assert.equal(validateRecords(r),r);
  r.planner[0].items=r.planner[0].items.filter(i=>i.state==='done');
  r.rolls=[];
  assert.equal(validateRecords(r),r);
});

test('unknown data, secrets, sample links, invalid aliases and malformed v1 fields fail closed',()=>{
  for (const change of [
    r=>delete r.projects,r=>r.service=[],r=>r.planner=null,r=>r.rolls[0].address='private',
    r=>r.rolls[0].id='example-sky',r=>r.rolls[0].tag='raw-tag',r=>r.rolls[0].sticker='short',
    r=>r.rolls[0].slot=JSON.stringify(['example0','ams:2',4]),
    r=>r.rolls[0].slot=JSON.stringify([printer,'ams:2',4,'extra']),r=>r.rolls[0].grams=1001,
    r=>r.rolls[0].paidIn='ABC',r=>r.rolls[0].weighedAt=-1,r=>r.rolls[0].material='',
    r=>r.planner[0].items[0].printer='example0',r=>r.planner[0].items[0].printer='192.0.2.45',
    r=>r.planner[0].items[1].accessCode='private',r=>r.planner[0].from='2027-02-29',
    r=>r.planner[0].grams=0.001,r=>r.planner[0].multi=true,r=>r.planner[0].digest='short',
    r=>r.passports[0].id='observed:example0:1',r=>r.passports[0].printerName='192.0.2.4',
    r=>r.passports[0].printerName='[::1]',r=>r.passports[0].fix='{"serial":"private"}',
    r=>r.passports[0].resolved=true,r=>r.passports[0].fix='access code: private',
    r=>r.calibrations[0].kind='constructor',r=>r.calibrations[0].printer='',
    r=>r.calibrations[0].nozzle='0 mm',r=>r.calibrations[0].value=Infinity,r=>r.calibrations[0].notes='\u202eX',
    r=>r.projects[0].items[0].qty=1.5,r=>r.projects[0].items[0].extra=1,
    r=>r.projects[0].currency='ABC',r=>r.costPresets[0].currency='XYZ',r=>r.costPresets[0].kg=-1,
    r=>r.costPresets[0].profit=NaN,r=>r.costPresets[0].name='',r=>r.costPresets[0].extra=undefined,
    r=>r.rolls[0].brand='\ud800',r=>delete r.planner[0].items[0],r=>r.projects[0].items[0]=null,
    r=>Object.defineProperty(r,'toJSON',{value:()=>empty()}),
    r=>r.rolls[0].__proto__={secret:'private'},r=>r.planner[0].items[0].extra=r
  ]) {
    const r=records();
    change(r);
    assert.throws(()=>validateRecords(r),status(400),String(change));
  }
  for (const key of ['rolls','passports','calibrations','projects','costPresets']) {
    const r=records();
    r[key].push({...r[key][0]});
    assert.throws(()=>validateRecords(r),status(400),key);
  }
});

test('reservation totals span all open copies and linked passports cannot be shared or contradicted',()=>{
  for (const change of [
    r=>r.rolls=[],r=>r.rolls[0].grams=0.29,
    r=>r.planner.push({...r.planner[0],items:[{state:'queued',retries:0,printer:''}]}),
    r=>r.passports=[],r=>r.passports[0].result='failed',r=>r.passports[0].printer='b'.repeat(18),
    r=>r.planner[0].items.push({...r.planner[0].items[3]}),
    r=>r.planner[0].items[0].outcomeId=r.passports[0].id,
    r=>r.rolls.push({...r.rolls[0],id:'other',sticker:'2'.repeat(24),slot:JSON.stringify([printer,2,4])}),
    r=>r.rolls.push({...r.rolls[0],id:'other',slot:'',sticker:'2'.repeat(24),tag:r.rolls[0].sticker})
  ]) {
    const r=records();
    change(r);
    assert.throws(()=>validateRecords(r),status(400),String(change));
  }
});

test('only an explicitly compared valid import can create the private database',t=>{
  const {store,dir,file}=fixture(t);
  assert.equal(store.read(),null);
  assert.throws(()=>store.update(1,state=>state),status(409));
  assert.throws(()=>store.create(empty(),'0'.repeat(64)),status(400));
  assert.throws(()=>store.create({...empty(),other:[]},fingerprint(empty())),status(400));
  assert(!existsSync(dir));
  const first=seed(store);
  assert.deepEqual(first,{revision:1,source:fingerprint(records()),records:records(),runs:[]});
  assert.deepEqual(readdirSync(dir),['production.sqlite']);
  if (process.platform!=='win32') {
    assert.equal(statSync(dir).mode&0o777,0o700);
    assert.equal(statSync(file).mode&0o777,0o600);
  }
  first.records.rolls.length=0;
  assert.deepEqual(store.read().records,records());
});

test('import replay never overwrites later revisions and only the immediate predecessor is retained',t=>{
  const {store,dir,file}=fixture(t);
  const first=seed(store),peer=productionStore(dir);
  const run={id:randomUUID(),details:{material:'PLA',grams:0.1}};
  const second=peer.update(1,state=>{
    state.records.planner[0].items[0].state='cancelled';
    state.runs.push(run);
    return state;
  });
  const third=store.update(2,state=>{
    state.records.rolls[0].grams=0.2;
    state.runs[0].closed=true;
    return state;
  });
  assert.deepEqual(seed(store),third);
  assert.equal(third.source,first.source);
  assert.equal(third.revision,3);
  assert.throws(()=>seed(peer,empty()),status(409));
  assert.throws(()=>peer.update(2,()=>assert.fail('stale update ran')),status(409));
  assert.deepEqual(productionStore(dir).read(),third);
  const snapshots=sql(file,'SELECT * FROM revisions ORDER BY revision');
  assert.deepEqual(snapshots.map(s=>s.revision),[2,3]);
  assert.deepEqual(JSON.parse(Buffer.from(snapshots[0].records).toString()),second.records);
  assert.deepEqual(JSON.parse(Buffer.from(snapshots[0].runs).toString()),second.runs);
  assert.deepEqual(JSON.parse(Buffer.from(snapshots[1].runs).toString()),third.runs);
});

test('a rejected edit or callback rollback affects neither reservations nor runs and never leaks errors',t=>{
  const {store}=fixture(t), first=seed(store);
  const id=randomUUID();
  for (const fn of [
    ()=>null,async state=>state,()=>Promise.resolve({}),state=>({...state,revision:42}),state=>({...state,runs:[{id},{id}]}),
    state=>({...state,runs:[{id:'bad'}]}),state=>({...state,runs:[{id,data:Infinity}]}),
    state=>({...state,runs:[{id,token:'private'}]}),state=>({...state,runs:[{id,data:undefined}]}),
    state=>{state.records.rolls[0].grams=0;return state;}
  ]) assert.throws(()=>store.update(1,fn),status(400));
  assert.throws(()=>store.update(1,state=>{
    state.records.rolls.length=0;
    throw Error('private diagnostic');
  }),error=>status(503)(error) && !error.message.includes('private diagnostic'));
  assert.throws(()=>store.update(1,()=>{throw new LibraryError('Stale.',409);}),status(409));
  assert.throws(()=>store.update(1,state=>({...state,runs:[{id,notes:Array(2600).fill('x'.repeat(4096))}]})),status(413));
  assert.deepEqual(store.read(),first);
  assert.equal(store.update(1,state=>state).revision,2);
});

test('two processes cannot both reserve the last available material at one revision',async t=>{
  const {dir,store}=fixture(t), r=records();
  r.planner=[];
  seed(store,r);
  const reserve=async()=>{
    const [url,dir,name]=process.argv.slice(1);
    const {productionStore}=await import(url);
    try {
      const result=productionStore(dir).update(1,state=>{
        state.records.planner.push({name,minutes:20,grams:0.2,from:'2026-03-13',due:'',
          rollId:state.records.rolls[0].id,items:[{state:'queued',printer:'',retries:0}]});
        return state;
      });
      console.log(result.revision);
    } catch (error) { console.log(error.status); }
  };
  const attempt=async name=>{
    const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e','('+reserve.toString()+')()',
      new URL('../production-store.mjs',import.meta.url).href,dir,name],{timeout:15000});
    return Number(stdout);
  };
  const results=await Promise.all([attempt('Front'),attempt('Back')]);
  assert.deepEqual(results.sort((a,b)=>a-b),[2,409]);
  assert.equal(store.read().records.planner.length,1);
  assert.equal(store.read().revision,2);
});

test('unavailable, missing and orphaned files never cause silent database recreation',t=>{
  const {dir,file,store}=fixture(t);
  mkdirSync(dir,{mode:0o700});
  assert.equal(store.read(),null);
  for (const suffix of ['-journal','-wal','-shm']) {
    writeFileSync(file+suffix,'sample',{mode:0o600});
    assert.throws(()=>store.read(),status(503));
    assert.throws(()=>seed(store),status(503));
    assert(!existsSync(file));
    renameSync(file+suffix,file+suffix+'.saved');
  }
  seed(store);
  renameSync(file,file+'.saved');
  assert.throws(()=>store.read(),status(503));
  assert.throws(()=>seed(store),status(503));
  assert(!existsSync(file));
  const fresh=productionStore(dir);
  writeFileSync(file,'unrecognized',{mode:0o600});
  assert.throws(()=>fresh.read(),status(503));
  assert.throws(()=>seed(fresh),status(503));
  assert.equal(readFileSync(file,'utf8'),'unrecognized');
  assert.throws(()=>productionStore('relative').read(),status(503));
});

test('unknown schema, damaged data, stale pointers and missing recovery rows block reads and writes',t=>{
  for (const statement of [
    'PRAGMA application_id=0','PRAGMA user_version=99','CREATE TABLE unrelated (data TEXT)',
    'UPDATE current SET revision=1','DELETE FROM revisions WHERE revision=1',
    "UPDATE current SET source=lower(hex(zeroblob(32)))",
    'UPDATE revisions SET runs=zeroblob(length(runs)) WHERE revision=2',
    'UPDATE revisions SET records=zeroblob(length(records)) WHERE revision=1'
  ]) {
    const {file,store}=fixture(t);
    seed(store);
    store.update(1,s=>s);
    sql(file,statement);
    const before=readFileSync(file);
    assert.throws(()=>store.read(),status(503),statement);
    assert.throws(()=>store.update(2,s=>s),status(503),statement);
    assert.throws(()=>seed(store),status(503),statement);
    assert.deepEqual(readFileSync(file),before);
  }
});

test('public permissions, redirects and extra links fail closed',{skip:process.platform==='win32'},t=>{
  const {dir,file,store,root}=fixture(t);
  const first=seed(store);
  const blocked=()=>{
    assert.throws(()=>store.read(),status(503));
    assert.throws(()=>store.update(1,state=>state),status(503));
    assert.throws(()=>seed(store),status(503));
  };
  chmodSync(dir,0o755);
  blocked();
  chmodSync(dir,0o700);
  chmodSync(file,0o644);
  blocked();
  chmodSync(file,0o600);
  const extra=join(root,'extra');
  linkSync(file,extra);
  blocked();
  rmSync(extra);
  symlinkSync(file,file+'-journal');
  blocked();
  rmSync(file+'-journal');
  renameSync(file,extra);
  symlinkSync(extra,file);
  blocked();
  rmSync(file);
  renameSync(extra,file);
  symlinkSync(dir,extra);
  assert.throws(()=>productionStore(extra).read(),status(503));
  assert.deepEqual(store.read(),first);
});

test('a private folder backup restores both revisions independently of the active owner library',t=>{
  const {store,dir,root,file}=fixture(t);
  const first=seed(store);
  const next=store.update(1,state=>{
    state.records.rolls[0].location='Back shelf';
    state.runs.push({id:randomUUID(),name:'Cover',grams:0.1});
    return state;
  });
  // All store calls have closed their SQLite connections. Rehearse the same
  // offline folder copy the owner can restore while Print Circuit is stopped.
  const restored=join(root,'restored','models.local');
  cpSync(dir,restored,{recursive:true,errorOnExist:true,force:false});
  const restoredFile=join(restored,'production.sqlite');
  const backup=productionStore(restored);
  assert.deepEqual(backup.read(),next);
  const history='SELECT * FROM revisions ORDER BY revision';
  const before=sql(file,history);
  assert.deepEqual(sql(restoredFile,history),before);
  assert.deepEqual(before.map(row=>row.revision),[1,2]);
  assert.deepEqual(JSON.parse(Buffer.from(before[0].records).toString()),first.records);
  const third=backup.update(2,state=>{
    state.records.rolls[0].location='Restoration test';
    state.runs[0].closed=true;
    return state;
  });
  assert.equal(third.revision,3);
  assert.deepEqual(productionStore(restored).read(),third);
  assert.deepEqual(sql(restoredFile,history).map(r=>r.revision),[2,3]);
  assert.deepEqual(productionStore(dir).read(),next);
  assert.deepEqual(sql(file,history),before);
});

test('a fraction below one gram cannot underwrite a full gram held by an imported order',()=>{
  const data=records();
  data.rolls[0].grams=.996;
  data.planner[0].grams=1;
  data.planner[0].items.length=1;
  assert.throws(()=>validateRecords(data),status(400));
  data.rolls[0].grams=1;
  assert.equal(validateRecords(data),data);
});

test('an orphaned production journal advertises a storage issue instead of enabling local edits',t=>{
  const {dir,file,store}=fixture(t);
  mkdirSync(dir,{mode:0o700});
  writeFileSync(file+'-journal','orphaned',{mode:0o600});
  assert.equal(store.present(),true);
  assert.throws(()=>store.read(),status(503));
});

test('open reservations keep space for inspections even if a later edit would fill the run archive',t=>{
  const {store}=fixture(t);
  seed(store);
  const history=[{id:randomUUID(),status:'reserved'}];
  // Keep the serialized data itself under the archive limit.
  const chunk='X'.repeat(4093);
  const rows=Array.from({length:2559},()=>chunk);
  history.push({id:randomUUID(),status:'passed',rows});
  const length=JSON.stringify(history).length;
  assert(length<10*1024*1024&&length>10*1024*1024-5120);
  assert.throws(()=>store.update(1,current=>({...current,runs:history})),status(413));
  assert.equal(store.read().revision,1);
});

if (process.platform==='win32') test('Windows production storage rejects extra hard links and directory junctions',t=>{
  const {dir,file,store,root}=fixture(t);
  const first=seed(store);
  const extra=join(root,'extra');
  linkSync(file,extra);
  assert.throws(()=>store.read(),status(503));
  assert.throws(()=>store.update(1,state=>state),status(503));
  assert.throws(()=>seed(store),status(503));
  rmSync(extra);
  symlinkSync(dir,extra,'junction');
  const redirected=productionStore(extra);
  assert.throws(()=>redirected.read(),status(503));
  assert.throws(()=>redirected.update(1,state=>state),status(503));
  assert.deepEqual(store.read(),first);
});
