import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,linkSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {catalogOperation} from '../catalog.mjs';
import {modelService} from '../model-service.mjs';
import {modelStatus,withModelLibrary} from '../models.mjs';

const triangle=n=>Buffer.from('v 0 0 0\nv '+n+' 0 0\nv 0 10 0\nf 1 2 3\n');
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'Print Circuit recovery – '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  modelStatus(dir,true);
  return {dir,file:join(dir,'library.sqlite'),op:(...args)=>catalogOperation(dir,...args)};
}

test('a stale first edit rolls back catalog installation and leaves the Phase 1 file intact',t=>{
  const {dir,file,op}=fixture(t);
  const {id}=withModelLibrary(dir,l=>l.saveOriginal('legacy.obj',triangle(5)));
  const before=readFileSync(file);
  assert.throws(()=>op('edit',{id,revision:2,changes:{title:'Stale'}}),e=>e.status===409);
  assert.deepEqual(readFileSync(file),before);
  assert.deepEqual(Buffer.from(op('download',{id,version:1}).binary),triangle(5));
  op('edit',{id,revision:1,changes:{title:'Adopted'}});
  assert.equal(op('detail',{id}).title,'Adopted');
});

test('a failed version insert rolls back the new original, thumbnail and geometry together',t=>{
  const {file,op}=fixture(t);
  const {id}=op('import',{name:'first.obj'},triangle(10));
  const db=new DatabaseSync(file);
  try {
    // Allow the first row but force SQLite to refuse the second after
    // its bytes and derivatives have already been written.
    db.exec('CREATE UNIQUE INDEX fail_version ON model_versions(model)');
  } finally { db.close(); }
  const before=readFileSync(file);
  assert.throws(()=>op('import',{id,revision:1,name:'second.obj'},triangle(20)),/UNIQUE constraint failed/);
  assert.deepEqual(readFileSync(file),before);
  assert.equal(op('detail',{id}).versions.length,1);
  assert.deepEqual(Buffer.from(op('download',{id,version:1}).binary),triangle(10));
});

test('unknown catalog tables and future versions block metadata edits, checks and recovery writes',t=>{
  for (const change of ['ALTER TABLE model_views RENAME TO model_future','UPDATE model_catalog SET version=50',
    'DROP TABLE model_views; CREATE VIEW model_views AS SELECT id FROM originals',
    'ALTER TABLE model_items ADD COLUMN later_setting TEXT',
    'ALTER TABLE model_views RENAME COLUMN geometry TO shape',
    'CREATE TRIGGER unexpected BEFORE INSERT ON originals BEGIN SELECT 1; END']) {
    const {dir,file,op}=fixture(t);
    const {id}=op('import',{name:'part.obj'},triangle(3));
    const db=new DatabaseSync(file);
    try { db.exec(change); } finally { db.close(); }
    const before=readFileSync(file);
    assert.throws(()=>op('list',{}));
    assert.throws(()=>op('edit',{id,revision:1,changes:{title:'Replacement'}}));
    assert.throws(()=>modelStatus(dir,true));
    assert.throws(()=>modelStatus(dir,true,false));
    assert.deepEqual(readFileSync(file),before);
  }
});

test('the worker detects a hot journal and the owner can recover both committed versions',async t=>{
  const {dir,file,op}=fixture(t);
  const {id}=op('import',{name:'first.obj'},triangle(10));
  op('import',{id,revision:1,name:'second.obj'},triangle(20));
  const before=op('detail',{id});
  const preview=op('preview',{id,version:2}).binary;
  // Spill dirty pages to disk and exit only the fixture process without
  // closing SQLite. This leaves a real rollback journal for recovery.
  execFileSync(process.execPath,['--input-type=module','-e',`
    import {DatabaseSync} from 'node:sqlite';
    const db=new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA cache_size=5; BEGIN IMMEDIATE; UPDATE model_items SET title='Interrupted'; "+
      "UPDATE model_views SET geometry=zeroblob(1000000)");
    process.exit(0);
  `,file],{timeout:15000});
  const service=modelService(dir);
  t.after(()=>service.close());
  const host='127.0.0.1:5000';
  const request=(recover,extra={})=>service.handle({
    url:recover?'/api/models/recover':'/api/models',method:recover?'POST':'GET',
    socket:{remoteAddress:'127.0.0.1'},
    headers:{'x-printroom':'1',origin:'http://'+host,'content-type':'application/json',...extra}
  },{},{host,valid:()=>true,json:()=>({}),send:(_,status,body)=>({status,body})});
  const interrupted=await request(false);
  assert.equal(interrupted.status,503);
  assert.equal(interrupted.body.needsRecovery,true);
  assert(!JSON.stringify(interrupted.body).includes(dir));
  assert.equal((await request(true,{'x-screen':'paired'})).status,403);
  assert(existsSync(file+'-journal'));
  const recovered=await request(true);
  assert.equal(recovered.status,200);
  assert(recovered.body.ready && recovered.body.checkedAt>0);
  assert.deepEqual((await request(false)).body,recovered.body);
  assert.deepEqual(op('detail',{id}),before);
  assert.deepEqual(op('preview',{id,version:2}).binary,preview);
  for (const version of [1,2])
    assert.deepEqual(Buffer.from(op('download',{id,version}).binary),triangle(10*version));
});

test('first setup can restart before or after exclusive publication without exposing an empty database',t=>{
  for (const point of ['schema','publish','linked']) {
    const dir=mkdtempSync(join(tmpdir(),'PC setup – '));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file=join(dir,'library.sqlite');
    // Interrupt only a disposable child process, including the tiny window
    // in which publication has created the second link but not removed it.
    execFileSync(process.execPath,['--input-type=module','-e',`
      import fs from 'node:fs';
      import {syncBuiltinESMExports} from 'node:module';
      import {DatabaseSync} from 'node:sqlite';
      const point=process.argv[2], execute=DatabaseSync.prototype.exec, link=fs.linkSync;
      DatabaseSync.prototype.exec=function(sql) {
        if (point==='schema' && sql.includes('CREATE TABLE library')) {
          execute.call(this,'BEGIN IMMEDIATE; CREATE TABLE interrupted(id INTEGER)');
          process.exit(0);
        }
        return execute.call(this,sql);
      };
      fs.linkSync=function(a,b) {
        if (point==='publish') process.exit(0);
        link(a,b);
        if (point==='linked') process.exit(0);
      };
      syncBuiltinESMExports();
      const {modelStatus}=await import(process.argv[3]);
      modelStatus(process.argv[1],true);
      process.exit(1);
    `,dir,point,new URL('../models.mjs',import.meta.url).href],{timeout:15000});
    assert.equal(existsSync(file),point==='linked');
    const before=existsSync(file) && readFileSync(file);
    assert.equal(modelStatus(dir).ready,false);
    if (before) assert.deepEqual(readFileSync(file),before);
    assert.throws(()=>modelStatus(dir,true,false));
    const status=modelStatus(dir,true);
    assert.ok(status.ready && status.checkedAt);
    assert.equal(status.formats.reduce((total,row)=>total+row.count,0),0);
    assert.equal(catalogOperation(dir,'import',{name:'ok.obj'},triangle(9)).version,1);
  }
});

test('setup refuses an unrelated blank file or a second link to any previously used library',t=>{
  const {dir,file}=fixture(t);
  const before=readFileSync(file);
  const alias=join(dir,'.creating-12345678-1234-1234-1234-123456789abc.sqlite');
  linkSync(file,alias);
  for (const check of [false,true]) assert.throws(()=>modelStatus(dir,check));
  assert.deepEqual(readFileSync(file),before);
  assert.deepEqual(readFileSync(alias),before);
  const blank=mkdtempSync(join(tmpdir(),'PC unrelated – '));
  t.after(()=>rmSync(blank,{recursive:true,force:true}));
  const unrelated=join(blank,'library.sqlite');
  writeFileSync(unrelated,'',{mode:0o600});
  assert.throws(()=>modelStatus(blank,true));
  assert.equal(readFileSync(unrelated).length,0);
});
