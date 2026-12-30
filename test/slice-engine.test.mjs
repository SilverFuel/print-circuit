import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {modelStatus} from '../models.mjs';
import {catalogOperation} from '../catalog.mjs';
import {stl} from '../model-geometry.mjs';
import {threeMF} from '../model-3mf.mjs';
import {prepareSlice,sliceMesh} from '../slice-input.mjs';
import {installedStudio,stockProfiles} from '../slice-profiles.mjs';
import {runStudio,studioCommand,studioLog} from '../slice-engine.mjs';
import {verifySlice} from '../slice-verify.mjs';
import {fixtureInstallation,fixturePlate,settings,filament2,printer,tetra,zip} from './slice-fixture.mjs';

const invalid=e=>[400,422].includes(e.status);
function sample(t) {
  const root=mkdtempSync(join(tmpdir(),'Print Circuit engine '));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const installation=fixtureInstallation(root);
  const stock=stockProfiles(installation);
  const selected=stock.select();
  const s=settings(selected.edition);
  const folder=mkdtempSync(join(root,'private '));
  return {root,folder,installation,stock,s,selected};
}
test('stock presets resolve controlled inheritance, machine templates and compatible choices only',t=>{
  const {root,installation,stock,s,selected}=sample(t);
  assert.equal(installedStudio(root,'darwin').executable,join(root,'..','MacOS','BambuStudio'));
  assert.equal(installedStudio(root,'win32').executable,join(root,'..','bambu-studio.exe'));
  assert.equal(installedStudio('relative','win32'),null);
  assert.equal(installedStudio(root,'linux'),null);
  assert.throws(()=>stockProfiles(null),invalid);
  assert.equal(selected.selected.name,printer);
  assert.equal(selected.machines.length,3);
  assert.equal(selected.selected.filaments.length,2);
  assert.equal(selected.selected.processes.length,2);
  assert.deepEqual(selected.selected.filaments.find(r=>r.name===filament2).plates,['High Temp Plate']);
  assert(!JSON.stringify(selected).includes('fixture-only'));
  const {process,machine,filament}=stock.resolve({...s,support:'tree',layerHeight:.18,walls:4,infill:23});
  assert.equal(process.wall_loops,'4');
  assert.equal(process.layer_height,'0.18');
  assert.equal(process.sparse_infill_density,'23%');
  assert.equal(process.enable_support,'1');
  assert.equal(process.support_type,'tree(auto)');
  assert.equal(machine.printer_settings_id,printer);
  assert.match(machine.machine_start_gcode,/fixture-only/);
  assert.deepEqual(filament.filament_settings_id,[s.filament]);
  assert(!('include' in machine || 'inherits' in machine));
  assert.equal(stock.resolve(s).process.wall_loops,'2');
  const json=join(installation.resources,'profiles','BBL','machine','template.json');
  writeFileSync(json,readFileSync(json,'utf8')+'\n');
  assert.throws(()=>stockProfiles(installation).resolve(s),e=>e.status===409);
});
test('invalid, user-defined and cross-printer settings never become Studio arguments',t=>{
  const {stock,s}=sample(t);
  for (const diff of [{path:'/tmp/file'},{process:'--export-3mf'},{machine:'../../private'},{plate:'Other'},
    {filament:filament2},{filament:filament2,plate:'High Temp Plate',machine:'Bambu Lab H2C 0.4 nozzle'},
    {layerHeight:.001},{layerHeight:.2001},{walls:0},{walls:'1'},{infill:101},{rotateX:181.1},
    {rotateZ:361},{rotateY:NaN},{copies:0},{copies:17},{scale:1000.01},{scale:1.001},{support:'custom'},
    {machine_start_gcode:'untrusted'},{post_process:'ignored'},{nozzle_diameter:0.6},{ams:1}])
    assert.throws(()=>stock.resolve({...s,...diff}),invalid);
  assert.throws(()=>stock.select('private'),invalid);
  assert.throws(()=>studioCommand('unused','2'),invalid);
  assert.equal(stock.resolve({...s,plate:'High Temp Plate',filament:filament2}).material.type,'PETG');
});
test('Studio gets only a bounded binary triangle copy and fixed presets in a fresh home',t=>{
  const {root,folder,s,stock}=sample(t);
  const d=join(root,'models.local');
  modelStatus(d,true);
  const {id}=catalogOperation(d,'import',{name:'Owner artwork.obj'},tetra);
  const item=catalogOperation(d,'detail',{id});
  const job={model:id,settings:{...s,rotateX:90,scale:150,copies:2},version:1,sourceHash:item.versions[0].sha256,engine:stock.engine};
  const prepared=prepareSlice(d,folder,job,stock);
  assert.deepEqual(prepared.size,[36,12,18]);
  assert.deepEqual(readdirSync(folder).sort(),['config','filament.json','machine.json','model.stl','process.json']);
  const bytes=readFileSync(join(folder,'model.stl'));
  assert.equal(bytes.length,84+50*4);
  assert(!bytes.includes('mtllib') && !bytes.includes('Owner'));
  const {geometry,info}=stl(bytes);
  assert.deepEqual(info.dimensions,[36,12,18]);
  assert.equal(Math.min(...geometry.filter((_,i)=>i%3===2)),0);
  assert.deepEqual(Buffer.from(catalogOperation(d,'download',{id,version:1}).binary),tetra);
  assert.throws(()=>prepareSlice(d,folder,{...job,sourceHash:'0'.repeat(64)},stock),e=>e.status===409);
  assert.throws(()=>sliceMesh('step',tetra,s,[60,60,60]),invalid);
  assert.throws(()=>sliceMesh('obj',tetra,s,[15,15,15]),invalid);
  assert.throws(()=>sliceMesh('obj',Buffer.from('v 0 0 0\nv 10 0 0\nv 0 10 0\nf 1 2 3'),s,[256,256,256]),invalid);
  const {args,options}=studioCommand(folder,2);
  assert.equal(options.shell,false);
  assert.equal(options.env.HOME,folder);
  assert.equal(options.env.TMPDIR,folder);
  assert.equal(options.cwd,folder);
  assert(!('NODE_OPTIONS' in options.env || 'SSH_AUTH_SOCK' in options.env || 'PRINT_CIRCUIT_DATA' in options.env));
  assert.equal(args.at(-1),'model.stl');
  assert.equal(args[args.indexOf('--clone-objects')+1],'2');
  assert(args.includes('--allow-rotations=0'));
  assert(args.includes('--check-preset') && args.includes('--slice') && args.includes('--export-3mf'));
  assert(!args.some(a=>/send|print|cloud|https?:/i.test(a) && !a.includes(folder)));
});

function model3mf(matrix='',attrs='',files=[],build=true) {
  const v=[[0,0,0],[24,0,0],[0,12,0],[0,0,8]].map(([x,y,z])=>'<vertex x="'+x+'" y="'+y+'" z="'+z+'"/>');
  const f=[[0,2,1],[0,1,3],[1,2,3],[2,0,3]].map(([a,b,c])=>'<triangle v1="'+a+'" v2="'+b+'" v3="'+c+'"/>');
  const mesh='<model '+attrs+'><resources><object id="1"><mesh><vertices>'+v.join('')+'</vertices><triangles>'+
    f.join('')+'</triangles></mesh></object></resources><build>'+
    (build?'<item objectid="1" transform="'+matrix+'"/>':'')+'</build></model>';
  return zip([['3D/3dmodel.model',mesh],...files]);
}
function volume(bytes) {
  const {geometry:g}=stl(bytes);
  let sum=0;
  for (let k=0;k<g.length;k+=9) {
    const [a,b,c,d,e,f,h,i,j]=g.subarray(k,k+9);
    sum+=a*(e*j-f*i)-b*(d*j-f*h)+c*(d*i-e*h);
  }
  return sum/6;
}
test('3MF flattening retains mirrored shell orientation and never promotes modifiers or missing builds',()=>{
  const mesh=file=>sliceMesh('3mf',file,settings('test'),[256,256,256]);
  const identity='1 0 0 0 1 0 0 0 1 0 0 0';
  const mirrored='-1 0 0 0 1 0 0 0 1 13 2 5';
  const production='requiredextensions="p" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
  const bytes=model3mf(mirrored,production,[['Metadata/project_settings.config','untrusted code']]);
  const {data}=mesh(bytes);
  assert.equal(volume(data),384);
  assert.equal(volume(data),volume(mesh(model3mf(identity)).data));
  assert(!data.includes('untrusted'));
  for (const bad of [model3mf(identity,'',[],false),model3mf(identity,'requiredextensions="unknown"'),
    model3mf('1 0 0 0 0 0 0 0 1 0 0 0'),
    model3mf(identity,'',[['Metadata/model_settings.config','<part subtype="negative_part"/>']]),
    model3mf(identity,'',[['Metadata/model_settings.config','<config><plate/><plate/></config>']]),
    model3mf(identity,'',[['Metadata/Slic3r_PE_model.config','<volume type="NegativeVolume"/>']]),
    model3mf(identity,'',[['Metadata/other.gcode','G1 X3 E1']])]) {
    assert.throws(()=>mesh(bad),invalid);
    assert(threeMF(bad,false)[0].info.count===4);
  }
});

test('completion requires the matching settings, placement, material and both fresh artifacts',t=>{
  const {root,folder,s,stock}=sample(t);
  const d=join(root,'models.local');
  modelStatus(d,true);
  const {id}=catalogOperation(d,'import',{name:'object.obj'},tetra);
  const job={model:id,version:1,settings:s,engine:stock.engine,sourceHash:catalogOperation(d,'detail',{id}).versions[0].sha256};
  const prepared=prepareSlice(d,folder,job,stock);
  const read=()=>verifySlice(folder,s,prepared,[]);
  writeFileSync(join(folder,'result.json'),'{"return_code":0}');
  assert.throws(read,invalid);
  const archive=fixturePlate(folder,prepared);
  const result=read();
  assert.deepEqual(result.archive,archive);
  assert.equal(result.info.layers,3);
  assert.equal(result.info.seconds,440);
  assert(!JSON.stringify(result.info).includes('fixture-only'));
  for (const mutate of [
    ({report:r})=>r.return_code=1,({report:r})=>r.sliced_plates.push(r.sliced_plates[0]),
    ({plate:p})=>p.triangle_count++,({plate:p})=>p.objects=[],({plate:p})=>p.objects[0].bbox.width++,
    ({plate:p})=>p.objects[0].bbox.depth++,({plate:p})=>p.objects[0].bbox.z++,
    ({plate:p})=>p.filaments[0].total_used_g=200,({plate:p})=>p.total_predication=500,
    ({project:p})=>p.filament_ids=['wrong'],({project:p})=>p.printer_settings_id='Other',
    ({project:p})=>p.print_settings_id='Other',({project:p})=>p.filament_settings_id=['Other'],
    ({project:p})=>p.curr_bed_type='Other',({project:p})=>p.enable_support='1',
    ({project:p})=>p.sparse_infill_density='50%',({project:p})=>p.nozzle_diameter=['0.6'],
    ({project:p})=>p.wall_loops='3',({project:p})=>p.layer_height='0.1'
  ]) {
    fixturePlate(folder,prepared,mutate);
    assert.throws(read,invalid);
  }
  fixturePlate(folder,prepared,({plate})=>plate.warning_message='private file or printer');
  const {warnings}=read();
  assert.equal(warnings.length,1);
  assert(!warnings[0].includes('private'));
  writeFileSync(join(folder,'result.3mf'),'not a plate');
  assert.throws(read,invalid);
});
test('diagnostics are redacted and only known H2C preset selectors allow a review warning',()=>{
  const line='[error] [GCodeProcessor.cpp:6045 process_T] Invalid T command (T1001).';
  const stages=[];
  const log=studioLog(['T1001'],s=>stages.push(s),'tree');
  log.line('Starting the slicing process /private/secret');
  log.line('[warning] [SupportParameters.hpp:214 SupportParameters] tree support default to organic support');
  log.line('[warning] /private/secret');
  log.line(line);
  log.line('Exporting G-code');
  assert.deepEqual(stages,['Slicing layers','Exporting plate']);
  assert.equal(log.finish().length,3);
  assert.match(log.finish()[0],/T1001/);
  assert(!log.finish().join('').includes('/private'));
  for (const [known,text] of [[[],line],[['T1001'],line.replace('1001','1234')],[[], '[fatal] /private/secret']]) {
    const guard=studioLog(known,()=>{});
    guard.line(text);
    assert.throws(guard.finish,e=>e.status===422 && !e.message.includes('secret'));
  }
});
test('the host terminates timed out and cancelled child processes and checks even zero exits',async t=>{
  const {folder,installation}=sample(t);
  const controller=new AbortController();
  const plan={installation,folder,prepared:{copies:1,known:[]},signal:controller.signal,progress:()=>{}};
  let child;
  const launch=code=>(_file,_args,options)=>child=spawn(process.execPath,['-e',code],options);
  const idle=launch('setInterval(()=>{},5000)');
  await assert.rejects(runStudio({...plan,timeout:75},idle),/time limit/);
  assert(child.killed);
  await assert.rejects(runStudio(plan,launch('process.exitCode=2')),/stopped/);
  await assert.rejects(runStudio(plan,launch('console.error("[error] private")')),/reported an error/);
  await assert.rejects(runStudio(plan,launch('process.stderr.write("x".repeat(100000))')),/reported an error/);
  assert.deepEqual(await runStudio(plan,launch('console.log("export")')),[]);
  const work=runStudio(plan,idle);
  controller.abort();
  await assert.rejects(work,/stopped/);
  assert(child.killed);
});
