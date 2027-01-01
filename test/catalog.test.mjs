import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,existsSync,copyFileSync,mkdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {catalogOperation} from '../catalog.mjs';
import {modelStatus,withModelLibrary} from '../models.mjs';
import {createApp} from '../server.mjs';
import {Monitor} from '../monitor.mjs';

const tetra=n=>Buffer.from('v 0 0 0\nv '+n+' 0 0\nv 0 10 0\nv 0 0 10\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const make=(t,setup=true)=>{
  const home=mkdtempSync(join(tmpdir(),'Print Circuit catalog – '));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const dir=join(home,'models.local'), db=join(dir,'library.sqlite');
  if (setup) modelStatus(dir,true);
  return {home,dir,db,op:(...args)=>catalogOperation(dir,...args)};
};
const code=status=>error=>error.status===status;

test('an import transaction stores a real PNG, geometry and exact original once, including after a cold restore',t=>{
  const {op,dir,db,home}=make(t);
  const body=tetra(20), digest=sha(body);
  const {id,version}=op('import',{name:'Mécanisme.OBJ',folder:'Tools / Jigs',note:'First pass'},body);
  assert.equal(version,1);
  assert.equal(sha(body),digest);
  assert.deepEqual(op('import',{name:'Copy.obj'},body),{id,version,title:'Mécanisme',archived:false,duplicate:true});
  assert.equal(op('import',{name:'Renamed.STL'},body).duplicate,true);
  assert.equal(op('list',{}).total,1);
  const result=op('detail',{id});
  assert.equal(result.folder,'Tools/Jigs');
  const row=result.versions[0];
  assert.deepEqual(row.views[0].dimensions,[20,10,10]);
  assert.equal(row.note,'First pass');
  assert.equal(row.sha256,digest);
  const png=Buffer.from(op('thumbnail',{id,version}).binary);
  assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),384);
  assert.equal(png.readUInt32BE(20),272);
  const pixels=inflateSync(png.subarray(41,41+png.readUInt32BE(33)));
  assert.equal(pixels.length,(384*4+1)*272);
  assert(pixels.filter(x=>x).length>10000);
  const geo=op('preview',{id,version,part:0}).binary;
  assert.equal(geo.length,4*9*4);
  assert.equal(sha(op('download',{id,version}).binary),digest);
  assert.equal(modelStatus(dir,true).formats.find(r=>r.format==='obj').count,1);
  const dest=join(home,'backup');
  mkdirSync(dest,{mode:0o700});
  copyFileSync(db,join(dest,'library.sqlite'));
  assert.deepEqual(catalogOperation(dest,'detail',{id}),result);
  assert.equal(sha(catalogOperation(dest,'download',{id,version}).binary),digest);
});

test('versions are append-only, restore creates a new version, obsolete edits and bad imports are atomic',t=>{
  const {op,dir}=make(t);
  const {id}=op('import',{name:'v1.fixture.obj'},tetra(1));
  const next={id,revision:1,name:'v2.fixture.obj',note:'Clearance'};
  assert.throws(()=>op('import',next,Buffer.from('not a model')),code(422));
  assert.equal(op('detail',{id}).version,1);
  assert.deepEqual(op('import',next,tetra(2)),{id,version:2});
  for (const action of [()=>op('import',next,tetra(3)),()=>op('edit',{id,revision:1,changes:{title:'Late'}}),
    ()=>op('restore',{id,revision:1,version:1})]) assert.throws(action,code(409));
  assert.equal(op('import',{...next,revision:2},tetra(1)).duplicate,true);
  assert.equal(op('list',{q:'v1.fixture Clearance'}).total,1);
  assert.deepEqual(op('restore',{id,revision:2,version:1}),{id,version:3});
  const {versions}=op('detail',{id});
  assert.deepEqual(versions.map(v=>[v.version,v.restored,v.sha256]),[
    [3,1,sha(tetra(1))],[2,null,sha(tetra(2))],[1,null,sha(tetra(1))]]);
  for (const n of [1,2,3]) assert.equal(sha(op('download',{id,version:n}).binary),sha(tetra(n===2?2:1)));
  assert.equal(modelStatus(dir).formats.find(f=>f.format==='obj').count,2);
  assert.throws(()=>op('download',{id,version:4}),code(404));
  assert.throws(()=>op('restore',{id,revision:3,version:3}),code(400));
});

test('a mixed folder move changes only the models that move and validates even a no-op revision',t=>{
  const {op}=make(t);
  const a=op('import',{name:'Hub.obj',folder:'Wheel / Hub'},tetra(1)).id;
  const b=op('import',{name:'Rim.obj',folder:'Wheel'},tetra(2)).id;
  const read=id=>op('detail',{id});
  const move=(items,folder)=>op('organize',{items:items.map(([id,revision])=>({id,revision})),changes:{folder}});
  const original=read(a);
  assert.deepEqual(move([[a,1],[b,1]],' Wheel / Hub '),{updated:1});
  assert.deepEqual(read(a),original);
  const moved=read(b);
  assert.equal(moved.folder,'Wheel/Hub');
  assert.equal(moved.revision,2);
  assert.equal(moved.versions.length,1);
  assert.equal(sha(op('download',{id:b,version:1}).binary),sha(tetra(2)));
  assert.deepEqual(move([[a,1],[b,2]],'Wheel/Hub'),{updated:0});
  assert.deepEqual(read(b),moved);
  assert.deepEqual(move([[a,1]],''),{updated:1});
  // The second item is already at the target, but an old selection must
  // still roll back the first move if that second revision is stale.
  assert.throws(()=>move([[a,2],[b,1]],'Wheel/Hub'),code(409));
  assert.equal(read(a).folder,'');
  assert.equal(read(a).revision,2);
  assert.deepEqual(read(b),moved);
  assert.deepEqual(move([[a,2],[b,2]],''),{updated:1});
  assert.equal(op('list',{view:'unfiled'}).total,2);
});

test('search combines accented names, folder branches, version names, setup, tags, category, favorites and archive',t=>{
  const {op}=make(t);
  const {id}=op('import',{name:'Fraise.obj'},tetra(10));
  op('import',{name:'Fraise 2.obj',folder:'Toolkit'},tetra(12));
  op('edit',{id,revision:1,changes:{title:'Clé hex',description:'Aluminum fixture',folder:'Tool / Mill',
    category:'Jig',tags:['Bench','M6','m6'],setup:'P1S · PLA',favorite:true}});
  const filters={q:'Cle P1S fraise FIXTURE',tag:'m6',category:'Jig',folder:'Tool',view:'favorites',format:'obj'};
  const found=op('list',filters);
  assert.equal(found.total,1);
  assert.equal(found.models[0].id,id);
  assert.deepEqual(found.folders,['Tool','Tool/Mill','Toolkit']);
  assert.deepEqual(found.tags,['Bench','m6']);
  for (const k of ['format','category','tag','q','folder']) {
    const wrong=k==='format'?'step':'gone';
    assert.equal(op('list',{...filters,[k]:wrong}).total,0);
  }
  assert.equal(op('list',{sort:'size'}).models.length,2);
  op('edit',{id,revision:2,changes:{archived:true}});
  assert.equal(op('list',{}).counts.archive,1);
  assert.equal(op('list',{view:'favorites'}).total,0);
  assert.equal(op('list',{view:'archive'}).models[0].id,id);
  assert.throws(()=>op('import',{id,revision:3,name:'test.obj'},tetra(14)),code(409));
  op('edit',{id,revision:3,changes:{archived:false,folder:'',favorite:false}});
  assert.equal(op('list',{view:'unfiled'}).total,1);
  assert.equal(op('detail',{id}).versions.length,1);
});

test('a Phase 1 store remains byte-identical until an explicit write and keeps its old application and schema markers',t=>{
  const {dir,op,db}=make(t);
  const {id}=withModelLibrary(dir,l=>l.saveOriginal('legacy.obj',tetra(7)));
  const original=sha(readFileSync(db));
  assert.equal(op('list',{}).models[0].tone,null);
  assert.deepEqual(op('detail',{id}).versions[0].views,[]);
  assert.equal(sha(op('download',{id,version:1}).binary),sha(tetra(7)));
  assert.equal(original,sha(readFileSync(db)));
  op('index',{id,revision:1,version:1});
  assert.equal(op('detail',{id}).versions[0].views[0].count,4);
  withModelLibrary(dir,l=>{
    assert.equal(l.readOriginal(id).sha256,sha(tetra(7)));
    l.saveOriginal('later.obj',tetra(13));
  });
  assert.equal(op('list',{}).total,2);
  op('edit',{id,revision:2,changes:{title:'Works'}});
  assert.equal(op('list',{}).total,2);
  const sql=new DatabaseSync(db);
  try {
    assert.equal(sql.prepare('PRAGMA user_version').get().user_version,1);
    assert.equal(sql.prepare('PRAGMA application_id').get().application_id,0x50434d4c);
    assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
    sql.exec('UPDATE model_catalog SET version=50');
  } finally {sql.close();}
  const later=sha(readFileSync(db));
  assert.throws(()=>op('list',{}));
  assert.throws(()=>op('edit',{id,revision:3,changes:{title:'Cannot'}}));
  assert.equal(later,sha(readFileSync(db)));
});

test('reject invalid metadata, unsafe names, hidden operations and unsupported fields without writes',t=>{
  const {op,db}=make(t);
  const {id}=op('import',{name:'One.obj'},tetra(1));
  const before=sha(readFileSync(db));
  for (const changes of [{},{title:' \n'},{tags:[null]},{tags:'bad'},{tags:['one,two']},{tags:['\u0958'.repeat(17)]},{title:'x'.repeat(121)},
    {revision:0},{description:'b\u202ead'},{favorite:1},{folder:'Tools/../escape'},{folder:'/root'},{folder:'C:\\Files'},
    {archived:'0'},{printerCode:'bad'},{title:'\ud800'},{folder:'a/b/c/d/e/f/g'}])
    assert.throws(()=>op('edit',{id,revision:1,changes}),code(400));
  for (const data of [{name:'../one.obj'},{name:'one.exe'},{name:'one.obj',path:'/tmp'},{name:'.obj'},
    {name:'one.obj',id:123,revision:1},{name:'file.obj',revision:1}])
    assert.throws(()=>op('import',data,tetra(2)),code(400));
  for (const data of [{q:42},{sort:'bad'},{view:'trash'},{offset:-1},{offset:1},{path:'file'}])
    assert.throws(()=>op('list',data),code(400));
  for (const name of ['slice','print','delete','open','share','toString'])
    assert.throws(()=>op(name,{id,version:1}),code(400));
  assert.equal(before,sha(readFileSync(db)));
});

test('every catalog operation requires a current direct local owner, exact origin and bounded input',async t=>{
  const {dir,db}=make(t,false);
  const room={rows:[],warning:'No printers'};
  const app=createApp(new Monitor(room,{discover:assert.fail,subscribe:assert.fail}),0,false,()=>room,dir);
  t.after(()=>app.close());
  const origin='http://127.0.0.1:'+await app.listen();
  const state=async()=> (await fetch(origin+'/api/state')).json();
  const before=await state();
  const send=(op,data={},bytes,extra={})=>fetch(origin+'/api/models/'+op,{method:'POST',headers:{
    Origin:origin,'X-Printroom':'1','X-Printroom-Instance':before.instance,
    ...(bytes ? {'Content-Type':'application/octet-stream','X-Printroom-File':encodeURIComponent(JSON.stringify(data))} :
      {'Content-Type':'application/json'}),...extra},body:bytes||JSON.stringify(data)});
  const file={name:'Private – test.obj'};
  assert.equal((await send('import',file,tetra(6))).status,503);
  assert.equal((await send('recover')).status,503);
  assert(!existsSync(db));
  assert.equal((await send('check')).status,200);
  for (const op of ['list','import','edit','organize','restore','recover','download','thumbnail','detail','index','preview']) {
    assert.equal((await fetch(origin+'/api/models/'+op)).status,403);
    for (const extra of [{Origin:''},{Origin:'http://example.org'},{'X-Screen':'paired'},{'X-Printroom':'0'},
      {'X-Printroom-Instance':'old'},{'Tailscale-User-Login':'test'},{'X-Forwarded-Host':'test'},{Forwarded:'for=test'}])
      assert.equal((await send(op,file,op==='import'?tetra(6):null,extra)).status,403,op);
  }
  assert.equal((await send('import',file)).status,403);
  assert.equal((await send('import',file,Buffer.alloc(0))).status,413);
  assert.equal((await send('import',file,tetra(6),{'x-printroom-file':'%'})).status,400);
  assert.equal((await send('import',{...file,path:'bad'},tetra(6))).status,400);
  assert.equal((await send('import',file,Buffer.from('not an obj'))).status,422);
  const [saved,still]=await Promise.all([send('import',file,tetra(6)),state()]);
  assert.deepEqual(still,before);
  assert.equal(saved.status,200);
  const {id,version}=await saved.json();
  const item=await (await send('detail',{id})).json();
  assert.equal(item.versions[0].name,file.name);
  for (const endpoint of ['list','detail']) {
    const data={activity:true,...(endpoint==='detail'?{id}:{})};
    for (const extra of [{'X-Printroom-CSRF':'unexpected'},{'Content-Encoding':'gzip'},{'X-Screen':'paired'}])
      assert.equal((await send(endpoint,data,null,extra)).status,403);
    assert.equal((await send('library-'+endpoint,data)).status,403);
    assert.equal((await send(endpoint,{...data,activity:'yes'})).status,400);
    assert.equal((await send(endpoint,{...data,token:'forged'})).status,400);
    const summary=await send(endpoint,data);
    assert.equal(summary.status,200);
    assert.equal(summary.headers.get('cache-control'),'no-store');
    const body=await summary.json();
    assert.deepEqual(body.activityState,{production:'off',slicing:'available'});
    assert.deepEqual((body.models||body.versions)[0].activity,{});
  }
  for (const name of ['production.sqlite','slices.sqlite','handoffs']) assert(!existsSync(join(dir,name)));
  for (const op of ['download','preview','thumbnail']) {
    const res=await send(op,{id,version});
    assert.equal(res.status,200,op);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal(res.headers.get('x-content-type-options'),'nosniff');
    assert.equal(res.headers.get('content-type'),op==='thumbnail'?'image/png':'application/octet-stream');
    const bytes=Buffer.from(await res.arrayBuffer());
    if (op==='download') {
      assert.match(res.headers.get('content-disposition'),/^attachment; filename\*=UTF-8''Private%20/);
      assert.deepEqual(bytes,tetra(6));
    } else assert(bytes.length>64);
  }
  const status=await fetch(origin+'/api/models',{headers:{'X-Printroom':'1','X-Printroom-Instance':before.instance}});
  assert(!JSON.stringify(await status.json()).includes('Private'));
  assert.deepEqual(await state(),before);
  for (const name of ['model-service.mjs','model-worker.mjs','catalog.mjs','models.local/library.sqlite'])
    assert.equal((await fetch(origin+'/'+name)).status,404);
});

test('bulk organization preserves existing tags and rolls back all models on any conflict',t=>{
  const {op}=make(t);
  const items=[12,24,36].map(n=>({id:op('import',{name:n+'.obj'},tetra(n)).id,revision:1}));
  const batch=changes=>op('organize',{items,changes});
  op('edit',{...items[2],changes:{tags:['original']}});
  assert.throws(()=>batch({folder:'Moved'}),code(409));
  assert.equal(op('list',{view:'unfiled'}).total,3);
  items[2].revision++;
  assert.deepEqual(batch({tags:['group']}),{updated:3});
  assert.equal(op('list',{tag:'group'}).total,3);
  assert.equal(op('list',{tag:'original'}).total,1);
  items.forEach(row=>row.revision++);
  assert.throws(()=>batch({archived:true}),code(400));
  assert.throws(()=>batch({title:'one title'}),code(400));
  assert.deepEqual(batch({folder:'Machinery / Press'}),{updated:3});
  assert.equal(op('list',{folder:'Machinery'}).total,3);
  assert(items.every(({id})=>op('detail',{id}).versions.length===1));
});

test('a tag cleanup removes just the chosen labels, checks every revision and skips unaffected records',t=>{
  const {op}=make(t);
  const items=[12,24,36].map(n=>({id:op('import',{name:n+'.obj'},tetra(n)).id,revision:1}));
  for (const [i,tags] of [['Pin','Hold','Keep'],['PIN','keep'],['Keep']].entries())
    op('edit',{...items[i],changes:{tags}});
  const batch=changes=>op('organize',{items,changes});
  items[0].revision=items[1].revision=2;
  assert.throws(()=>batch({removeTags:['pin']}),code(409));
  assert.deepEqual(op('detail',{id:items[0].id}).tags,['Pin','Hold','Keep']);
  items[2].revision=2;
  for (const invalid of [{removeTags:[]},{removeTags:['']},{removeTags:['Pin'],favorite:false},
    {removeTags:['pin'],tags:['other']},{removeTags:['a,b']},{removeTags:Array(17).fill('pin')}])
    assert.throws(()=>batch(invalid),code(400));
  assert.deepEqual(batch({removeTags:['PIN','hold']}),{updated:2});
  assert.deepEqual(items.map(({id})=>op('detail',{id})).map(r=>[r.tags,r.revision,r.version]),
    [[['Keep'],3,1],[['keep'],3,1],[['Keep'],2,1]]);
});

test('folder totals and cleanup filters cover nested branches, legacy previews and all pages',t=>{
  const {dir,op}=make(t);
  withModelLibrary(dir,l=>l.saveOriginal('Legacy.obj',tetra(90)));
  const rows=Array.from({length:26},(_,i)=>op('import',{name:'Gear '+i+'.obj',
    folder:i===25?'Toolshed':i<12?'Tools/Jigs':'Tools/Spare'},tetra(1+i)));
  const {id}=rows[0];
  op('import',{name:'New.obj',id,revision:1},tetra(37));
  op('edit',{id,revision:2,changes:{tags:['green'],category:'Gears'}});
  const first=op('list',{sort:'versions'});
  assert.equal(first.models[0].id,id);
  assert.equal(first.models.length,24);
  assert.deepEqual(first.models[0].dimensions,[37,10,10]);
  assert.equal(first.models[0].mode,'mesh');
  for (const key of ['sha256','setup','description','history','info','geometry','thumbnail','activity'])
    assert(!Object.hasOwn(first.models[0],key));
  assert.deepEqual(first.folders,['Tools','Tools/Jigs','Tools/Spare','Toolshed']);
  assert.deepEqual(first.folderCounts,[25,12,13,1]);
  assert.equal(op('list',{show:'category'}).total,26);
  assert.equal(op('list',{show:'untagged',folder:'Tools',q:'gear'}).total,24);
  assert.equal(op('list',{show:'versions'}).total,1);
  assert.equal(op('list',{show:'preview'}).models[0].title,'Legacy');
  assert.equal(op('list',{show:'versions',tag:'green',sort:'oldest'}).models[0].id,id);
  op('edit',{id,revision:3,changes:{archived:true}});
  assert.deepEqual(op('list',{view:'archive'}).folderCounts,[1,1]);
  assert.deepEqual(op('list',{}).folderCounts,[24,11,13,1]);
  assert.throws(()=>op('list',{show:'all private fields'}),code(400));
  assert.throws(()=>op('list',{sort:'secret'}),code(400));
});

test('missing thumbnails and broken preview metadata can be found and rebuilt without rewriting originals',t=>{
  const {op,db}=make(t);
  const samples=['Cover','Metadata','Size','Shape','Spare'].map((name,i)=>{
    const body=tetra(i+10);
    const {id}=op('import',{name:name+'.obj'},body);
    return {id,body};
  });
  const sql=new DatabaseSync(db);
  try {
    sql.prepare('UPDATE model_views SET thumbnail=NULL WHERE original=?').run(samples[0].id);
    sql.prepare('UPDATE model_views SET info=? WHERE original=?').run('broken',samples[1].id);
    sql.prepare('UPDATE model_views SET geometry=? WHERE original=?').run(Buffer.from([1]),samples[2].id);
    sql.prepare('UPDATE model_views SET info=? WHERE original=?').run('{"mode":{"toString":2}}',samples[3].id);
  } finally {sql.close();}
  assert.equal(op('list',{q:'obj'}).total,5);
  assert.equal(op('list',{q:'Spare'}).models[0].dimensions[0],14);
  assert.equal(op('list',{show:'preview'}).total,4);
  for (const [i,{id,body}] of samples.slice(0,4).entries()) {
    const item=op('detail',{id});
    assert.equal(item.versions[0].views.length,i?0:1);
    assert.deepEqual(Buffer.from(op('download',{id,version:1}).binary),body);
    op('index',{id,version:1,revision:item.revision});
    const after=op('detail',{id});
    assert.equal(after.version,1);
    assert.equal(after.versions[0].views[0].count,4);
    assert.deepEqual(Buffer.from(op('download',{id,version:1}).binary),body);
  }
  assert.equal(op('list',{show:'preview'}).total,0);
});

test('catalog pages sort numerically and clamp after the last result moves to the archive',t=>{
  const {op,dir}=make(t);
  withModelLibrary(dir,library=>{
    for (let n=25;n>=1;n--) library.saveOriginal('Gear '+n+'.obj',tetra(n));
  });
  const result=offset=>op('list',{sort:'name',q:'gear',offset});
  const first=result(0),second=result(24);
  assert.equal(first.total,25);
  assert.equal(first.pageSize,24);
  assert.deepEqual(first.models.map(r=>r.title),Array.from({length:24},(_,n)=>'Gear '+(n+1)));
  assert.equal(second.models.length,1);
  assert.equal(second.models[0].title,'Gear 25');
  assert.equal(result(240).offset,24);
  op('edit',{id:second.models[0].id,revision:1,changes:{archived:true}});
  assert.equal(result(24).offset,0);
  assert.equal(result(24).models.length,24);
  assert.equal(op('list',{q:'none'}).offset,0);
});

test('search includes recognized slicer text from past versions and never arbitrary source comments',t=>{
  const {op}=make(t);
  const file=Buffer.from('; printer_model = P1S\n; filament_type = PETG\n; print_settings_id = Fine layer\n'+
    '; ignored remark\nG90\nM83\nG1 X1 Y1 Z0.2 E1\nG1 X10 E1\n');
  const {id}=op('import',{name:'fixture.gcode'},file);
  op('import',{id,revision:1,name:'new.obj'},tetra(9));
  const results=op('list',{q:'P1S PETG fine new.obj'});
  assert.equal(results.total,1);
  assert.equal(results.models[0].id,id);
  assert(!Object.hasOwn(results.models[0],'history'));
  assert.equal(op('list',{q:'ignored remark'}).total,0);
});
