import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile,execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {chmodSync,copyFileSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,statSync,
  symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {promisify} from 'node:util';
import {LibraryError} from '../model-errors.mjs';
import {withModelLibrary} from '../models.mjs';
import {sliceStore} from '../slice-store.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const status=n=>e=>e instanceof LibraryError && e.status===n;
const profile=()=>({name:'Workshop PLA',settings:{material:'PLA',quality:{speed:50,height:0.2}}});
const source=()=>({model:randomUUID(),version:1,sourceHash:sha('example'),filename:'Pièce.obj',title:'Pièce',
  settings:profile().settings,engine:'Example engine 1.0'});
const result=()=>({
  archive:Buffer.from('xxsynthetic exportyy').subarray(2,-2),
  geometry:new Float32Array([99,0,0,0.2,1,1,0.2,1,1,0.4,0,0,0.4,88]).subarray(1,-1),
  info:{mode:'paths',count:2,seconds:123,dimensions:[1,1,0.2]},
  layers:[{number:1,z:0.2,end:1},{number:2,z:0.4,end:2}],warnings:['Example warning.']
});
function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),'Print Circuit slices – '));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const dir=join(home,'models.local');
  return {home,dir,file:join(dir,'slices.sqlite'),store:sliceStore(dir)};
}
function sql(file,statement,...params) {
  const db=new DatabaseSync(file);
  try { return db.prepare(statement).run(...params); }
  finally { db.close(); }
}

test('only an explicit valid save or enqueue provisions private slicing storage',t=>{
  const {dir,store,file}=fixture(t);
  assert.deepEqual(store.profiles(),[]);
  assert.deepEqual(store.latest(),[]);
  assert.deepEqual(store.jobs(),{jobs:[],total:0,offset:0});
  assert.equal(store.claim(),null);
  assert.equal(store.interrupt(),0);
  const id=randomUUID();
  for (const action of [()=>store.get(id),()=>store.cancel(id),()=>store.complete(id,result()),
    ()=>store.fail(id,'Test.'),()=>store.result(id,'geometry')]) assert.throws(action,status(404));
  assert.throws(()=>store.remove({id,revision:1}),status(409));
  assert.throws(()=>store.save({...profile(),id,revision:1}),status(409));
  for (const input of [{name:''},{name:'a'.repeat(81)},{name:'\u0958'.repeat(41)},{name:'one\ntwo'},
    {id},{revision:1},{extra:1},{settings:null},{settings:[]},{settings:{nested:Infinity}},
    {settings:{a:undefined}},{settings:{a:'a'.repeat(3000)}},{settings:{items:Array(20).fill('x'.repeat(1024))}}])
    assert.throws(()=>store.save({...profile(),...input}),status(400));
  for (const input of [{model:'not a model'},{filename:'../part.obj'},{version:0},{version:1.5},
    {sourceHash:'not a digest'},{title:'\u202einvalid'},{engine:''},{path:'no paths'}])
    assert.throws(()=>store.enqueue({...source(),...input}),status(400));
  assert(!existsSync(dir));
  store.enqueue(source());
  assert(existsSync(file));
  assert(!existsSync(join(dir,'library.sqlite')));
  if (process.platform!=='win32') {
    assert.equal(statSync(dir).mode&0o777,0o700);
    assert.equal(statSync(file).mode&0o777,0o600);
  }
});

test('a card shows the newest attempt per version, no settings or file content, without consuming the queue',t=>{
  const {store}=fixture(t),input=source();
  const original=store.enqueue({...input,settings:{...input.settings,machine:'Bambu Lab H2C 0.4 nozzle',
    filament:'Bambu PLA Basic @BBL H2C'}});
  assert.equal(store.latest()[0].status,'queued');
  assert.equal(store.claim().id,original.id);
  assert.equal(store.latest()[0].status,'running');
  store.complete(original.id,result());
  const row=store.latest()[0];
  assert.deepEqual([row.printer,row.material,row.warnings,row.seconds],['H2C 0.4 mm','Bambu PLA Basic',1,123]);
  for (const field of ['title','filename','settings','message','info','archive','geometry','proof','layers'])
    assert(!Object.hasOwn(row,field));
  const second=store.enqueue(input);
  assert.throws(()=>store.get(original.id,true),status(409));
  assert.equal(store.get(original.id).status,'completed');
  assert.equal(store.get(second.id,true).status,'queued');
  store.cancel(second.id);
  const third=store.enqueue({...input,version:2});
  assert.equal(store.get(second.id,true).status,'cancelled');
  assert.deepEqual(store.latest().sort((a,b)=>a.version-b.version).map(r=>[r.id,r.status]),
    [[second.id,'cancelled'],[third.id,'queued']]);
  assert.equal(store.claim().id,third.id);
});

test('profiles reject stale edits, removals and ambiguous names, and never alter a queued snapshot',t=>{
  const {dir,store}=fixture(t);
  const peer=sliceStore(dir);
  const p=store.save(profile());
  assert.equal(p.revision,1);
  assert.deepEqual(peer.profiles(),[p]);
  assert.throws(()=>peer.save({...profile(),name:' workshop pla '}),status(409));
  const two=peer.save({...profile(),name:'Fast'});
  assert.throws(()=>store.save({id:p.id,revision:1,name:'FAST',settings:p.settings}),status(409));
  const job=store.enqueue({...source(),settings:p.settings});
  p.settings.quality.height=0.3;
  const next=peer.save({id:p.id,revision:1,name:'Revised',settings:p.settings});
  assert.equal(next.revision,2);
  assert.deepEqual(store.profiles(),[two,next]);
  assert.throws(()=>store.save({...profile(),id:p.id,revision:1}),status(409));
  assert.throws(()=>store.remove({id:p.id,revision:1}),status(409));
  assert.deepEqual(store.remove({id:p.id,revision:2}),{removed:true});
  assert.deepEqual(peer.profiles(),[two]);
  assert.deepEqual(peer.get(job.id).settings,profile().settings);
});

test('competing processes cannot both save revision one or claim the same queue',async t=>{
  const {store,dir}=fixture(t);
  const {id}=store.save(profile());
  const first=store.enqueue(source()), next=store.enqueue(source());
  const run=async name=>{
    const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e',`
      const [directory,url,id,name]=process.argv.slice(1);
      const {sliceStore}=await import(url);
      const store=sliceStore(directory);
      let edited;
      try { edited=store.save({id,revision:1,name,settings:{example:true}}).revision; }
      catch (e) { edited=e.status; }
      console.log(JSON.stringify({edited,claimed:store.claim()?.id}));
    `,dir,new URL('../slice-store.mjs',import.meta.url).href,id,name],{timeout:15000});
    return JSON.parse(stdout);
  };
  const attempts=await Promise.all([run('Left'),run('Right')]);
  assert.deepEqual(attempts.map(r=>r.edited).sort((a,b)=>a-b),[2,409]);
  assert.deepEqual(attempts.map(r=>r.claimed).filter(Boolean),[first.id]);
  assert.equal(store.get(next.id).status,'queued');
});

test('the profile cap blocks additional names and still allows edits',t=>{
  const {store}=fixture(t);
  const first=store.save(profile());
  for (let i=1;i<100;i++) store.save({...profile(),name:'Profile '+i});
  assert.throws(()=>store.save({...profile(),name:'At capacity'}),status(409));
  assert.equal(store.save({...profile(),id:first.id,revision:1,name:'Renamed'}).revision,2);
  assert.equal(store.profiles().length,100);
});

test('a single FIFO accepts eight active jobs, rejects reordered duplicates and requires explicit restarts',t=>{
  const {store,dir}=fixture(t), peer=sliceStore(dir);
  const input=source(), first=store.enqueue(input);
  const duplicate={...input,settings:{quality:{height:0.2,speed:50},material:'PLA'}};
  assert.throws(()=>peer.enqueue(duplicate),status(409));
  const second=peer.enqueue({...input,version:2});
  const third=peer.enqueue({...input,settings:{material:'ABS'}});
  const running=peer.claim();
  assert.equal(running.id,first.id);
  assert(running.started && !running.finished);
  assert.equal(store.claim(),null);
  assert.throws(()=>store.enqueue(duplicate),status(409));
  for (let i=0;i<5;i++) store.enqueue(source());
  assert.throws(()=>peer.enqueue(source()),status(429));
  assert.equal(store.cancel(second.id).status,'cancelled');
  assert.equal(peer.cancel(first.id).status,'cancelled');
  assert.throws(()=>store.complete(first.id,result()),status(409));
  assert.equal(store.claim().id,third.id);
  assert.equal(peer.fail(third.id,'Example failure.').status,'failed');
  assert.throws(()=>store.cancel(third.id),status(409));
  assert(store.claim());
  assert.equal(peer.interrupt(),5);
  assert.equal(store.interrupt(),0);
  assert.equal(sliceStore(dir).claim(),null);
  assert.equal(store.jobs().jobs.filter(j=>j.status==='interrupted' && j.finished).length,5);
  const retried=peer.enqueue(duplicate);
  assert.notEqual(first.id,retried.id);
  assert.equal(store.claim().id,retried.id);
});

test('history is newest first, paged and scoped to the exact model and version',t=>{
  const {store}=fixture(t);
  const input=source(), ids=[];
  for (let i=0;i<27;i++) {
    const {id}=store.enqueue(input);
    ids.unshift(id);
    store.cancel(id);
  }
  const later=store.enqueue({...input,version:2});
  store.enqueue(source());
  assert.equal(store.jobs().total,29);
  assert.equal(store.jobs({model:input.model}).jobs[0].id,later.id);
  const filter={model:input.model,version:1};
  const first=store.jobs(filter), next=store.jobs({...filter,offset:24});
  assert.equal(first.total,27);
  assert.equal(first.jobs.length,24);
  assert.equal(next.offset,24);
  assert.deepEqual([...first.jobs,...next.jobs].map(j=>j.id),ids);
  assert.deepEqual(store.jobs({...filter,offset:240}),next);
  for (const options of [{offset:-1},{offset:1},{version:0},{model:42},{other:'x'}])
    assert.throws(()=>store.jobs(options),status(400));
});

test('completed archive, paths and layers survive a cold backup with the pinned library unchanged',t=>{
  const {home,dir,file,store}=fixture(t);
  const original=Buffer.from('v 0 0 0\nv 5 0 0\nv 0 5 0\nf 1 2 3\n');
  const {id:model}=withModelLibrary(dir,l=>l.saveOriginal('Pièce.obj',original));
  const library=join(dir,'library.sqlite'), before=readFileSync(library);
  const {id}=store.enqueue({...source(),model,sourceHash:sha(original)});
  assert.throws(()=>store.result(id,'archive'),status(409));
  assert.throws(()=>store.complete(id,result()),status(409));
  store.claim();
  const output=result(), done=store.complete(id,output);
  assert.equal(done.status,'completed');
  assert.equal(done.bytes,output.archive.byteLength);
  assert.equal(done.sha256,sha(output.archive));
  assert.equal(done.sourceHash,sha(original));
  assert.deepEqual(done.info,output.info);
  assert.deepEqual(done.warnings,output.warnings);
  assert(done.finished && done.started);
  output.archive.fill(0);
  output.geometry.fill(0);
  assert.throws(()=>store.complete(id,result()),status(409));
  assert.throws(()=>store.fail(id,'Too late.'),status(409));
  assert.throws(()=>store.cancel(id),status(409));
  assert.throws(()=>store.result(id,'gcode'),status(400));
  assert.equal(store.interrupt(),0);
  const backup=join(home,'copy');
  mkdirSync(backup,{mode:0o700});
  copyFileSync(file,join(backup,'slices.sqlite'));
  const copy=sliceStore(backup);
  assert.deepEqual(copy.get(id),done);
  assert.deepEqual(copy.jobs().jobs,[done]);
  assert.deepEqual(Buffer.from(copy.result(id,'archive')),result().archive);
  const paths=copy.result(id,'geometry');
  assert.deepEqual(new Float32Array(paths.buffer,paths.byteOffset,paths.byteLength/4),result().geometry);
  assert.deepEqual(copy.result(id,'layers'),result().layers);
  assert.deepEqual(readFileSync(library),before);
});

test('invalid, incomplete and excessive previews cannot partially finish a job',t=>{
  const {store,file}=fixture(t);
  const {id}=store.enqueue(source());
  store.claim();
  const before=readFileSync(file);
  const large=new ArrayBuffer(64*1024*1024+24);
  const last={number:1,z:0.2,end:2};
  for (const partial of [
    {archive:new Uint8Array(large)},{archive:new Uint8Array()},{geometry:new Float32Array(large)},
    {geometry:new Float32Array(5)},{geometry:new Float32Array(12).fill(NaN)},
    {layers:[]},{layers:Array(10001).fill(last)},{layers:[{...last,z:Infinity}]},{layers:[{...last,z:0}]},
    {layers:[{...last,end:1}]},{layers:[{...last,number:2}]},{layers:[last,{...last,number:2}]},
    {warnings:['\n']},{warnings:Array(33).fill('warning')},{info:{seconds:NaN}},{info:{count:1}},{gcode:'not stored'}
  ]) assert.throws(()=>store.complete(id,{...result(),...partial}),LibraryError);
  assert.equal(store.get(id).status,'running');
  assert.deepEqual(readFileSync(file),before);
  assert.equal(store.complete(id,result()).status,'completed');
});

test('damaged source records or result bytes are never returned as verified data',t=>{
  const {store,file}=fixture(t);
  const {id}=store.enqueue(source());
  store.claim();
  store.complete(id,result());
  for (const kind of ['archive','geometry','layers']) {
    sql(file,'UPDATE results SET data=zeroblob(length(data)) WHERE job=? AND kind=?',id,kind);
    assert.throws(()=>store.result(id,kind),status(503));
  }
  sql(file,'UPDATE jobs SET sourceHash=? WHERE id=?','0'.repeat(64),id);
  assert.throws(()=>store.get(id),status(503));
  assert.throws(()=>store.jobs(),status(503));
  const other=store.enqueue(source());
  sql(file,'UPDATE jobs SET settings=? WHERE id=?','{}',other.id);
  assert.throws(()=>store.claim(),status(503));
  assert.throws(()=>store.cancel(id),status(503));
  const db=new DatabaseSync(file,{readOnly:true});
  try { assert.equal(db.prepare('SELECT status FROM jobs WHERE id=?').get(other.id).status,'queued'); }
  finally { db.close(); }
});

test('a real interruption mid-commit rolls back every artifact, then stops queued and running jobs',t=>{
  const {store,file,dir}=fixture(t);
  const {id}=store.enqueue(source());
  const next=store.enqueue(source());
  store.claim();
  // The disposable child exits after making SQLite spill dirty pages,
  // immediately before committing the completion transaction.
  execFileSync(process.execPath,['--input-type=module','-e',`
    import {DatabaseSync} from 'node:sqlite';
    const {sliceStore}=await import(process.argv[3]);
    const exec=DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec=function(statement) {
      if (statement==='COMMIT') process.exit(0);
      if (statement==='BEGIN IMMEDIATE') exec.call(this,'PRAGMA cache_size=5');
      return exec.call(this,statement);
    };
    sliceStore(process.argv[1]).complete(process.argv[2],{
      archive:new Uint8Array(2000000),geometry:new Float32Array([1,2,3,4,5,6]),
      info:{count:1},layers:[{number:1,z:0.2,end:1}],warnings:[]
    });
    process.exit(1);
  `,dir,id,new URL('../slice-store.mjs',import.meta.url).href],{timeout:15000});
  assert(existsSync(file+'-journal'));
  const restarted=sliceStore(dir);
  assert.equal(restarted.interrupt(),2);
  assert.equal(restarted.get(id).status,'interrupted');
  assert.equal(restarted.get(next.id).status,'interrupted');
  assert.equal(restarted.claim(),null);
  assert.throws(()=>restarted.result(id,'archive'),status(409));
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM results').get().n,0);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally { db.close(); }
});

test('unknown schemas, extra objects and unrelated files remain untouched',t=>{
  for (const change of ['PRAGMA application_id=5','PRAGMA user_version=100',
    'ALTER TABLE jobs ADD COLUMN future TEXT','CREATE VIEW unrelated AS SELECT id FROM jobs',
    'CREATE TRIGGER unexpected BEFORE INSERT ON profiles BEGIN SELECT 1; END']) {
    const {store,file}=fixture(t);
    store.save(profile());
    sql(file,change);
    const before=readFileSync(file);
    for (const action of [()=>store.profiles(),()=>store.interrupt(),()=>store.enqueue(source())])
      assert.throws(action,status(503));
    assert.deepEqual(readFileSync(file),before);
  }
  for (const suffix of ['','-journal','-shm','-wal']) {
    const {store,file,dir}=fixture(t);
    mkdirSync(dir,{mode:0o700});
    writeFileSync(file+suffix,'unrelated',{mode:0o600});
    assert.throws(()=>store.save(profile()),status(503));
    assert.equal(readFileSync(file+suffix,'utf8'),'unrelated');
    if (suffix) assert(!existsSync(file));
  }
});

test('folder links, file links and shared permissions block private slicing access',t=>{
  const linked=fixture(t), target=join(linked.home,'target');
  mkdirSync(target,{mode:0o700});
  symlinkSync(target,linked.dir,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>linked.store.save(profile()),status(503));
  assert(!existsSync(join(target,'slices.sqlite')));
  const hard=fixture(t);
  const {id,revision}=hard.store.save(profile());
  hard.store.remove({id,revision});
  linkSync(hard.file,join(hard.dir,'.creating-slices-'+randomUUID()+'.sqlite'));
  assert.throws(()=>hard.store.profiles(),status(503));
  assert.throws(()=>hard.store.enqueue(source()),status(503));
  if (process.platform==='win32') return;
  const link=fixture(t);
  mkdirSync(link.dir,{mode:0o700});
  symlinkSync(hard.file,link.file);
  assert.throws(()=>link.store.enqueue(source()),status(503));
  const {dir,store,file}=fixture(t);
  store.save(profile());
  chmodSync(file,0o644);
  assert.throws(()=>store.profiles(),status(503));
  chmodSync(file,0o600);
  chmodSync(dir,0o755);
  assert.throws(()=>store.jobs(),status(503));
  assert.throws(()=>sliceStore('public').profiles(),status(503));
});

test('interrupted first setup can be retried explicitly before or after exclusive publication',t=>{
  for (const point of ['before','after']) {
    const {store,dir,file}=fixture(t);
    execFileSync(process.execPath,['--input-type=module','-e',`
      import fs from 'node:fs';
      import {syncBuiltinESMExports} from 'node:module';
      const link=fs.linkSync;
      fs.linkSync=function(a,b) {
        if (process.argv[2]==='after') link(a,b);
        process.exit(0);
      };
      syncBuiltinESMExports();
      const {sliceStore}=await import(process.argv[3]);
      sliceStore(process.argv[1]).save({name:'Interrupted',settings:{example:true}});
      process.exit(1);
    `,dir,point,new URL('../slice-store.mjs',import.meta.url).href],{timeout:15000});
    assert.equal(existsSync(file),point==='after');
    assert.deepEqual(store.profiles(),[]);
    assert.equal(store.interrupt(),0);
    if (point==='after') assert.equal(statSync(file).nlink,2);
    const saved=store.save(profile());
    assert.deepEqual(store.profiles(),[saved]);
    assert.equal(statSync(file).nlink,1);
  }
});

test('timing comparisons use only the preceding comparable completed plate and stay out of approval data',t=>{
  const {store,file}=fixture(t);
  const key=source();
  key.settings={edition:'stock',machine:'P1S',filament:'PLA',plate:'PEI',scale:100,copies:1,walls:3};
  const finish=(settings={},options={})=>{
    const job=store.enqueue({...key,settings:{...key.settings,...settings},...options.source});
    assert.equal(store.claim().id,job.id);
    const r=result();
    r.info={...r.info,grams:4.3,...options.info};
    r.warnings=options.warnings??[];
    store.complete(job.id,r);
    return job.id;
  };
  const first=finish();
  assert(!store.detail(first).previousEstimate);
  const second=finish({walls:2},{info:{seconds:118,grams:4.1}});
  assert.deepEqual(store.detail(second).previousEstimate,{seconds:123,grams:4.3});
  assert(!store.detail(first).previousEstimate);
  const repeated=finish({walls:2},{info:{seconds:120}});
  assert(!store.detail(repeated).previousEstimate);
  assert(!store.get(second).previousEstimate);
  assert(!store.jobs().jobs.some(j=>j.previousEstimate));
  assert(!store.detail(finish({},{source:{version:2}})).previousEstimate);
  for (const change of [{scale:110},{edition:'other'},{machine:'Other'},{filament:'ABS'},{plate:'Cool'},{copies:2}]) {
    assert(!store.detail(finish({walls:4,...change})).previousEstimate);
    assert(!store.detail(finish()).previousEstimate);
  }
  for (const change of [{warnings:['Check']},{info:{grams:0}},{info:{progressTotal:3}},
    {source:{engine:'Other'}},{source:{sourceHash:sha('other')}}]) {
    assert(!store.detail(finish({walls:4},change)).previousEstimate);
    assert(!store.detail(finish()).previousEstimate);
  }
  const last=finish({walls:2});
  sql(file,'UPDATE jobs SET proof=? WHERE id=?','0'.repeat(64),last);
  const clean=finish();
  assert(!store.detail(clean).previousEstimate);
});
