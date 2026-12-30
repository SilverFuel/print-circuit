import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {archive} from '../model-3mf.mjs';
import {stockProfiles} from '../slice-profiles.mjs';
import {verifySlice} from '../slice-verify.mjs';
import {sliceGcode} from '../slice-output.mjs';
import {verifyPrintArchive} from '../print-archive.mjs';
import {code,filament2,fixtureInstallation,fixturePlate,settings,zip} from './slice-fixture.mjs';

const digest=(bytes,kind='sha256')=>createHash(kind).update(bytes).digest('hex');
const project='metadata/project_settings.config',plate='metadata/slice_info.config',path='metadata/plate_1.gcode';
const layout='metadata/plate_1.json',sequence='metadata/filament_sequence.json',link='metadata/model_settings.config';
const rejected=fn=>assert.throws(fn,e=>e.status===422 && !e.message.includes('private'));
function sample(t,extra={}) {
  const dir=mkdtempSync(join(tmpdir(),'Print Circuit generated test '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const stock=stockProfiles(fixtureInstallation(dir));
  const s=settings(stock.select().edition,extra),presets=stock.resolve(s);
  for (const key of ['machine','filament','process'])
    writeFileSync(join(dir,key+'.json'),JSON.stringify(presets[key]));
  const {model,nozzle}=presets.entry;
  const prepared={model,nozzle,copies:s.copies,triangles:4,size:[24,12,8]};
  fixturePlate(dir,prepared);
  const result=verifySlice(dir,s,prepared,[]),bytes=result.archive;
  const job={engine:stock.engine,sourceHash:'a'.repeat(64),version:1,settings:s,
    status:'completed',info:result.info,bytes:bytes.length,sha256:digest(bytes),warnings:result.warnings};

  // Recompute container integrity after editing individual metadata fields.
  // Semantic inconsistencies must still prevent a handoff.
  function edit(fn) {
    const pkg=archive(bytes),members=new Map([...pkg.files.keys()].map(k=>[k,pkg.read(k)]));
    fn(members);
    if (members.has(path+'.md5')) members.set(path+'.md5',digest(members.get(path),'md5'));
    const changed=zip([...members.entries()]);
    return verifyPrintArchive({...job,bytes:changed.length,sha256:digest(changed)},changed,presets);
  }
  function json(name,mutate) {
    return edit(files=>{
      const data=JSON.parse(files.get(name));
      mutate(data);
      files.set(name,JSON.stringify(data));
    });
  }
  function replace(name,from,to) {
    return edit(files=>{
      const text=files.get(name).toString();
      assert(text.includes(from));
      files.set(name,text.replace(from,to));
    });
  }
  return {job,presets,bytes,result,edit,json,replace,verify:()=>verifyPrintArchive(job,bytes,presets)};
}

test('handoff facts match the immutable plate and preview without exposing private preset text',t=>{
  const {verify,bytes,result}=sample(t);
  const original=Buffer.from(bytes),facts=verify();
  assert.deepEqual(bytes,original);
  assert.deepEqual({...facts,settingsHash:'opaque'},{
    model:'P1S',nozzle:.4,material:'PLA',filamentId:'GFA00',plate:'Textured PEI Plate',grams:5.25,
    temperatures:[220,220],bedTemperatures:[55,55],
    bounds:{min:[0,0,Math.fround(.2)],max:[24,12,Math.fround(.6)],size:[256,256,256]},
    settingsHash:'opaque',contentHash:digest(code),
    geometryHash:digest(result.geometry),layersHash:digest(JSON.stringify(result.layers))});
  assert.match(facts.settingsHash,/^[a-f0-9]{64}$/);
  assert(!JSON.stringify(facts).includes('fixture-only'));
});
test('multiple copies and repeated nozzle settings still require a single stock material',t=>{
  assert.deepEqual(sliceGcode(sample(t,{copies:3}).bytes),code);
  const petg=sample(t,{filament:filament2,plate:'High Temp Plate',support:'tree',copies:3}).verify();
  assert.deepEqual([petg.material,petg.temperatures,petg.bedTemperatures],['PETG',[245,245],[75,75]]);
  const {verify,json}=sample(t,{machine:'Bambu Lab H2C 0.4 nozzle',copies:2,support:'normal'});
  assert.equal(verify().model,'H2C');
  assert.deepEqual(json(project,p=>p.nozzle_temperature=['220','220','220']).temperatures,[220,220]);
  rejected(()=>json(project,p=>p.nozzle_temperature=['220','230']));
  rejected(()=>json(project,p=>p.nozzle_diameter=['0.4','0.6']));
});

test('content and source/settings duplicate keys survive re-packing, copied jobs and re-slicing',t=>{
  const {job,verify,replace,edit}=sample(t);
  const original=verify(),repacked=edit(()=>{});
  assert.deepEqual(repacked,original);
  const regenerated=replace(path,'; total layer','; new generated timestamp\n; total layer');
  assert.notEqual(regenerated.contentHash,original.contentHash);
  assert.equal(regenerated.settingsHash,original.settingsHash);
  assert.equal(regenerated.geometryHash,original.geometryHash);
  job.id='different';
  job.version=3;
  job.title='renamed';
  job.settings=Object.fromEntries(Object.entries({...job.settings,edition:'b'.repeat(64)}).reverse());
  assert.deepEqual(verify(),original);
  job.sourceHash='c'.repeat(64);
  assert.notEqual(verify().settingsHash,original.settingsHash);
  const copies=sample(t,{copies:2}).verify();
  assert.notEqual(copies.settingsHash,original.settingsHash);
});

test('handoff rechecks completion, source, preset engine, archive digest and saved preview facts',t=>{
  const {job,presets,bytes,edit}=sample(t);
  for (const diff of [{status:'running'},{bytes:bytes.length-1},{sha256:'0'.repeat(64)},
    {sourceHash:'private filename'},{engine:'changed'},{settings:{...job.settings,copies:2}},
    ...[{count:1},{layers:2},{dimensions:[1,2,3]},{nozzle:.6},{plate:2},{mode:'mesh'},{layerHeight:.4},
      {grams:1},{seconds:1},{progressTotal:7}].map(data=>({info:{...job.info,...data}}))])
    rejected(()=>verifyPrintArchive({...job,...diff},bytes,presets));
  const changed=Buffer.from(bytes);
  changed[100]^=1;
  rejected(()=>verifyPrintArchive(job,changed,presets));
  rejected(()=>verifyPrintArchive({...job,sha256:digest(changed)},changed,presets));
  for (const file of [plate,layout,sequence,link,path+'.md5']) rejected(()=>edit(files=>files.delete(file)));
  rejected(()=>edit(files=>files.set('metadata/plate_2.gcode',code)));
});

test('mismatched machine, temperature, material, process and plate metadata fail closed',t=>{
  const {json}=sample(t);
  for (const fields of [
    {printer_model:'Bambu Lab H2C'},{printer_settings_id:'other'},{print_settings_id:'other'},
    {filament_settings_id:['other']},{filament_settings_id:['first','other']},{filament_ids:['GFG00']},
    {filament_ids:['GFA00','GFA00']},{filament_type:['PETG']},{filament_type:['PLA','PLA']},
    {filament_map:['2']},{curr_bed_type:'High Temp Plate'},{post_process:['private']},
    {print_host:'private'},{nozzle_diameter:['0.6']},{layer_height:'0.28'},{enable_support:'1'},
    {sparse_infill_density:'100%'},{wall_loops:'1'},{printable_height:'800'},
    {printable_area:['0x0','512x0','512x512','0x512']},{nozzle_temperature:[]},
    {nozzle_temperature:['260']},{nozzle_temperature_initial_layer:['220','0']},
    {textured_plate_temp_initial_layer:['110']},{textured_plate_temp:['0x37']}
  ]) rejected(()=>json(project,p=>Object.assign(p,fields)));
  rejected(()=>json(layout,p=>p.filament_ids=[0,1]));
  rejected(()=>json(layout,p=>p.nozzle_diameter=.2));
  rejected(()=>json(layout,p=>p.nozzle_diameter=[.4]));
  rejected(()=>json(sequence,p=>p.plate_2=p.plate_1));
  rejected(()=>json(sequence,p=>p.plate_1.sequence=[1,2]));
});

test('the Studio project must reference exactly one local plate with complete instruction blocks',t=>{
  const {replace}=sample(t);
  for (const [from,to] of [
    ['<plate>','<plate/><plate>'],['Metadata/plate_1.gcode','../Metadata/plate_1.gcode'],
    ['plater_id" value="1"','plater_id" value="2"'],['filament_maps" value="1"','filament_maps" value="2"']
  ]) rejected(()=>replace(link,from,to));
  for (const [from,to] of [
    ['CONFIG_BLOCK_START','CONFIG_BLOCK_END\n; CONFIG_BLOCK_START'],
    ['CONFIG_BLOCK_END','CONFIG_BLOCK_END\n; CONFIG_BLOCK_START\n; CONFIG_BLOCK_END'],
    ['EXECUTABLE_BLOCK_START','REMOVED'],['EXECUTABLE_BLOCK_END','REMOVED'],
    ['EXECUTABLE_BLOCK_END','EXECUTABLE_BLOCK_END\n; extra block\n; EXECUTABLE_BLOCK_END'],
    ['; layer num/total_layer_count: 1/3','']
  ]) rejected(()=>replace(path,from,to));
});

test('the plate manifest, exact G-code settings and declared objects must all agree',t=>{
  const {replace}=sample(t);
  for (const [from,to] of [
    ['<filament ','<filament id="2"/><filament '],['type="PLA"','type="PETG"'],
    ['tray_info_idx="GFA00"','tray_info_idx="private"'],['id="1"','id="2"'],
    ['used_g="5.25"','used_g="0.5"'],['nozzle_diameter="0.4"','nozzle_diameter="0.6"'],
    ['skipped="false"','skipped="true"'],['outside" value="false"','outside" value="true"'],
    ['<object ','<object skipped="false"/><object '],['<plate>','<plate/><plate>'],
    ['<plate>','<plate><metadata key="index" value="1"/>']
  ]) rejected(()=>replace(plate,from,to));
  for (const [from,to] of [
    ['filament_type = PLA','filament_type = PETG'],['nozzle_temperature = 220','nozzle_temperature = 230'],
    ['filament_ids = GFA00','filament_ids = GFA00,GFA00'],['nozzle_diameter = 0.4','nozzle_diameter = 0.8'],
    ['CONFIG_BLOCK_START','CONFIG_BLOCK_START\n; filament_type = private'],
    ['CONFIG_BLOCK_START','REMOVED_HEADER'],['filament_type = PLA','filament_type = "private']
  ]) rejected(()=>replace(path,from,to));
});

test('both the model and actual extrusion positions must fit the stock volume',t=>{
  const {job,verify,replace}=sample(t);
  for (const x of ['-1','240'])
    assert.throws(()=>replace(path,'G90','G90\nG0 X'+x+'\nG92 X0'),/build volume/);
  for (const size of [[1,1,600],[0,1,1],[10,10],[10,'10',10]]) {
    job.info.size=size;
    assert.throws(verify,/build volume/);
  }
});

test('the plate temperature pair must agree with both the stock preset and the executable archive',t=>{
  const {replace}=sample(t);
  for (const suffix of ['','_initial_layer']) {
    const key='textured_plate_temp'+suffix+' = ';
    rejected(()=>replace(path,key+'55',key+'61'));
  }
});
