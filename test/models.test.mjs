import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {modelStatus, withModelLibrary} from '../models.mjs';
import {Monitor} from '../monitor.mjs';
import {createApp} from '../server.mjs';
import {studioPaths} from '../studio.mjs';

function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),'Print Circuit – Models '));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const directory=join(home,'models.local');
  return {home,directory,file:join(directory,'library.sqlite')};
}
const count=state=>state.formats.reduce((n,row)=>n+row.count,0);
const hash=data=>createHash('sha256').update(data).digest('hex');
const bytes=Buffer.from([0xff,0x00,0x04,0x80,0x01,0x00]);

test('the private model directory follows both native launchers and the existing data override',t=>{
  const {home}=fixture(t);
  const paths=(platform,env)=>studioPaths({platform,env,applications:join(home,'Applications')}).modelDirectory;
  assert.equal(paths('darwin',{HOME:home}),join(home,'Library','Application Support','Print Circuit','models.local'));
  assert.equal(paths('win32',{LOCALAPPDATA:home}),join(home,'Print Circuit','models.local'));
  for(const platform of ['darwin','win32'])
    assert.equal(paths(platform,{HOME:home,PRINT_CIRCUIT_DATA:home}),join(home,'models.local'));
  assert.throws(()=>modelStatus(paths('win32',{}),true));
  assert.throws(()=>modelStatus('public',true));
});

test('status is read-only and a real storage check removes its probe and remembers success',t=>{
  const {directory,file}=fixture(t);
  const empty=modelStatus(directory);
  assert.equal(empty.ready,false);
  assert.equal(empty.checkedAt,null);
  assert.equal(count(empty),0);
  assert(!existsSync(directory));
  const first=modelStatus(directory,true);
  assert(first.ready && first.checkedAt>0);
  assert.deepEqual(first.formats,empty.formats);
  assert.deepEqual(modelStatus(directory),first);
  if(process.platform!=='win32'){
    assert.equal(statSync(directory).mode & 0o777,0o700);
    assert.equal(statSync(file).mode & 0o777,0o600);
  }
  const db=new DatabaseSync(file);
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM originals').get().n,0);
    db.exec('BEGIN IMMEDIATE');
    assert.throws(()=>modelStatus(directory,true));
    assert.deepEqual(modelStatus(directory),first);
    db.exec('ROLLBACK');
  } finally {db.close();}
  assert.equal(count(modelStatus(directory,true)),0);
});

test('immutable binary originals survive close, duplicate saves, a storage check and a cold backup',t=>{
  const {directory,home,file}=fixture(t);
  const formats=['stl','3mf','step','obj','gcode','gcode.3mf'];
  const records=withModelLibrary(directory,library=>formats.map((format,i)=>{
    const name='Géométrie '+i+'.'+format.toUpperCase(), content=Buffer.concat([bytes,Buffer.from([i])]);
    const saved=library.saveOriginal(name,content);
    assert(!saved.duplicate);
    assert.deepEqual(library.saveOriginal('Renamed.stl',content),{id:saved.id,duplicate:true});
    const hashBefore=hash(content);
    content.fill(0);
    return {id:saved.id,name,format,hashBefore};
  }));
  const state=modelStatus(directory,true);
  assert.equal(count(state),6);
  assert.deepEqual(state.formats,formats.map(format=>({format,count:1,bytes:bytes.length+1})));
  assert(!/Géométrie|Renamed|sha256|sqlite|\.local|storage-check/.test(JSON.stringify(state)));
  const backup=join(home,'restored');
  mkdirSync(backup,{mode:0o700});
  copyFileSync(file,join(backup,'library.sqlite'));
  for(const dir of [backup,directory]){
    withModelLibrary(dir,library=>{
      assert.deepEqual(library.summary(),state);
      assert.equal(library.readOriginal('missing'),null);
      for(const {id,name,format,hashBefore} of records) {
        const row=library.readOriginal(id);
        assert.equal(row.name,name);
        assert.equal(row.format,format);
        assert.equal(row.sha256,hashBefore);
        assert.equal(hash(row.content),hashBefore);
        row.content.fill(0);
        assert.equal(hash(library.readOriginal(id).content),hashBefore);
      }
    });
  }
});

test('rejects unsafe display names, unsupported formats and invalid or oversized bytes',t=>{
  const {directory}=fixture(t);
  withModelLibrary(directory,library=>{
    for(const name of [null,{},'','stl','.stl','..foo.3mf','../name.stl','a\\b.step',
      'C:part.obj','COM1.gcode','a\n.stl','a\x00.stl','a\u202egcode.stl','\ud800.obj',
      'x'.repeat(252)+'.stl','file.3mf.exe','wrong.zip','bad.stl ','<input>.obj'])
      assert.throws(()=>library.saveOriginal(name,bytes),/name|format/);
    for(const invalid of [null,[], 'text', Buffer.alloc(0),Buffer.alloc(64*1024*1024+1)])
      assert.throws(()=>library.saveOriginal('a.stl',invalid),/MiB/);
    assert.equal(count(library.summary()),0);
  });
});

test('a separate Node process can read committed bytes and save new content under the same name',t=>{
  const {directory}=fixture(t);
  const first=withModelLibrary(directory,l=>l.saveOriginal('model.obj',bytes));
  const moduleURL=new URL('../models.mjs',import.meta.url).href;
  const script=`
    import {withModelLibrary} from ${JSON.stringify(moduleURL)};
    const [dir,id]=process.argv.slice(1);
    const result=withModelLibrary(dir,l=>({
      original:l.readOriginal(id).sha256,
      next:l.saveOriginal('model.obj',Buffer.from('v 0 1 2'))
    }));
    process.stdout.write(JSON.stringify(result));
  `;
  const child=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',script,directory,first.id],
    {timeout:15000,encoding:'utf8'}));
  assert.equal(child.original,hash(bytes));
  assert(!child.next.duplicate && child.next.id!==first.id);
  assert.equal(count(modelStatus(directory)),2);
  withModelLibrary(directory,l=>{
    assert.equal(hash(l.readOriginal(first.id).content),hash(bytes));
    assert.equal(Buffer.from(l.readOriginal(child.next.id).content).toString(),'v 0 1 2');
  });
});

test('partial backups with recovery files cannot be mistaken for a brand new library',t=>{
  for(const suffix of ['-journal','-wal','-shm']){
    const {directory,file}=fixture(t);
    mkdirSync(directory,{mode:0o700});
    writeFileSync(file+suffix,bytes,{mode:0o600});
    for(const check of [true,false])assert.throws(()=>modelStatus(directory,check));
    assert(!existsSync(file));
    assert.deepEqual(readFileSync(file+suffix),bytes);
  }
});

test('damage never silently replaces an original or resets a future or unrelated database',t=>{
  const {directory,file}=fixture(t);
  const {id}=withModelLibrary(directory,l=>l.saveOriginal('valve.stl',bytes));
  const db=new DatabaseSync(file);
  try {
    db.prepare('UPDATE originals SET content = zeroblob(bytes) WHERE id = ?').run(id);
    withModelLibrary(directory,l=>{
      assert.throws(()=>l.readOriginal(id),/verification/);
      assert.throws(()=>l.saveOriginal('valve.stl',bytes),/verification/);
    });
    db.exec('PRAGMA user_version = 200');
  } finally {db.close();}
  for(const unrelated of [false,true]){
    if(unrelated)writeFileSync(file,'Existing private data');
    const before=readFileSync(file);
    for(const check of [true,false])assert.throws(()=>modelStatus(directory,check));
    assert.deepEqual(readFileSync(file),before);
  }
});

test('does not follow links in the private directory or a library database',t=>{
  const {home,directory,file}=fixture(t);
  const other=join(home,'elsewhere');
  mkdirSync(other,{mode:0o700});
  symlinkSync(other,directory,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>modelStatus(directory,true));
  assert(!existsSync(join(other,'library.sqlite')));
  // Windows file symlinks may require elevation. Junction coverage above
  // applies there even on hosts without that privilege.
  if(process.platform==='win32')return;
  rmSync(directory);
  mkdirSync(directory,{mode:0o700});
  const target=join(other,'private.txt');
  writeFileSync(target,'unrelated',{mode:0o600});
  symlinkSync(target,file);
  assert.throws(()=>modelStatus(directory,true));
  assert.equal(readFileSync(target,'utf8'),'unrelated');
});

async function owner(t,directory){
  const profile={rows:[],ca:'',warning:'No sample printers'};
  const app=createApp(new Monitor(profile,{discover:assert.fail,subscribe:assert.fail}),0,false,()=>profile,directory);
  const url='http://127.0.0.1:'+await app.listen();
  t.after(()=>app.close());
  const get=path=>fetch(url+path);
  const state=await (await get('/api/state')).json();
  const headers={'X-Printroom':'1','X-Printroom-Instance':state.instance};
  function status(extra={}){
    return fetch(url+'/api/models',{headers:{...headers,...extra}});
  }
  function check(data={},extra={}){
    return fetch(url+'/api/models/check',{method:'POST',headers:{
      ...headers,Origin:url,'Content-Type':'application/json',...extra
    },body:JSON.stringify(data)});
  }
  return {get,status,check,state};
}

test('only a current local owner can check storage and HTTP exposes aggregate metadata alone',async t=>{
  const {directory,file}=fixture(t);
  const {get,status,check,state}=await owner(t,directory);
  assert.equal(state.enabled,false);
  assert(!('models' in state));
  assert.equal((await get('/api/models')).status,403);
  assert.equal((await get('/api/models/check')).status,403);
  for(const headers of [{'X-Printroom':'0'},{'X-Printroom-Instance':'old'},
    {'X-Screen':'paired'},{Origin:'https://example.org'},{'Tailscale-User-Login':'owner'},
    {'X-Forwarded-For':'127.0.0.1'},{Forwarded:'for=127.0.0.1'}]){
    assert.equal((await status(headers)).status,403);
    assert.equal((await check({},headers)).status,403);
  }
  assert.equal((await check({}, {'Content-Type':'text/plain'})).status,403);
  assert.equal((await check({}, {Origin:''})).status,403);
  for(const body of [null,[],{path:'other'},{name:'a.stl'},{files:[]},{action:'print'}])
    assert.equal((await check(body)).status,400);
  const prior=await status();
  assert.equal(prior.headers.get('cache-control'),'no-store');
  assert.equal((await prior.json()).ready,false);
  assert(!existsSync(directory));
  const created=await (await check()).json();
  assert(created.ready && created.checkedAt>0 && existsSync(file));
  const {id}=withModelLibrary(directory,l=>l.saveOriginal('Not for screens.3mf',bytes));
  const data=await (await status()).json(), output=JSON.stringify(data);
  assert.equal(count(data),1);
  for(const secret of [directory,id,hash(bytes),'screens','sqlite',state.instance])assert(!output.includes(secret));
  for(const path of ['/models.mjs','/models.local/library.sqlite','/api/models/'+id,
    '/api/models/upload','/api/slice','/api/print','/api/models?path=library.sqlite'])
    assert.notEqual((await get(path)).status,200);
  const next=await owner(t,directory);
  assert.deepEqual(await (await next.status()).json(),data);
  assert.equal((await next.check({}, {'X-Printroom-Instance':state.instance})).status,403);
  assert.deepEqual(await (await get('/api/state')).json(),state);
});

test('library failures return a private error without disrupting the monitor',async t=>{
  const {directory}=fixture(t);
  writeFileSync(directory,'private content');
  const {get,status,check}=await owner(t,directory);
  for(const response of [await status(),await check()]){
    assert.equal(response.status,503);
    const text=await response.text();
    assert(!text.includes(directory) && !text.includes('private content'));
    assert.match(text,/storage is unavailable/);
  }
  assert.equal((await get('/api/state')).status,200);
  assert.equal((await get('/')).status,200);
  assert.equal(readFileSync(directory,'utf8'),'private content');
});
