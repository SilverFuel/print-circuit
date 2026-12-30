// Studio's installed system presets are the sole source of machine routines.
// Clients choose catalog entries and scalar settings, never files or scripts.
import {accessSync,constants,lstatSync,readFileSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {createHash} from 'node:crypto';
import {fields,LibraryError,requireValue} from './model-errors.mjs';

const plates={
  'Textured PEI Plate':'textured','High Temp Plate':'hot','Cool Plate':'cool',
  'Engineering Plate':'eng','Supertack Plate':'supertack','3D Effect Plate':'effect'
};
export function plateTemperatureKey(name) {
  return Object.hasOwn(plates,name)?plates[name]+'_plate_temp':null;
}
const unavailable='No compatible local Bambu Studio installation was found. Check the app and its stock BBL presets.';
const changed='Studio presets changed. Refresh the profiles and review your settings.';
const label=s=>typeof s==='string' && s.length>0 && s.length<=180 && !/[\x00-\x1f\x7f<>"\\]/.test(s);

export function installedStudio(resources,platform=process.platform) {
  if (!resources || !isAbsolute(resources) || !['win32','darwin'].includes(platform)) return null;
  const folder=dirname(resources);
  return {resources,executable:platform==='darwin'?join(folder,'MacOS','BambuStudio'):join(folder,'bambu-studio.exe'),
    manifest:platform==='darwin'?join(folder,'Info.plist'):null};
}

function file(path,limit) {
  const info=lstatSync(path);
  if (!info.isFile() || info.size<1 || info.size>limit) throw Error('Unexpected Studio file');
  return readFileSync(path);
}
function directory(root,name) {
  const path=join(root,name);
  if (!lstatSync(path).isDirectory()) throw Error('Unknown preset folder');
  return path;
}
function catalog(install) {
  if (!install || !isAbsolute(install.executable) || !isAbsolute(install.resources)) throw Error();
  const binary=lstatSync(install.executable);
  if (!binary.isFile() || !binary.size) throw Error();
  accessSync(install.executable,constants.X_OK);
  const index=directory(install.resources,'profiles'), root=directory(index,'BBL');
  const registry=file(join(index,'BBL.json'),4*1024*1024), data=JSON.parse(registry);
  const version=/^\d+(?:\.\d+){1,4}$/.test(data.version)?data.version:'';
  const studio=install.manifest && /<key>CFBundleShortVersionString<\/key>\s*<string>([\d.]{1,32})<\/string>/
    .exec(file(install.manifest,1048576).toString())?.[1];
  const engine='Bambu Studio'+(studio?' '+studio:'')+(version?' · BBL '+version:'');
  const hash=createHash('sha256').update(engine).update(binary.size+':'+binary.mtimeMs).update(registry);
  let read=0;
  function group(kind) {
    const list=data[kind+'_list'], base=directory(root,kind);
    if (!Array.isArray(list) || !list.length || list.length>6000) throw Error();
    const inputs=new Map(), cache=new Map(), active=new Set();
    for (const {name,sub_path:path} of list) {
      // A few factory presets live one level deeper, e.g. filament/P1P/.
      if (!label(name) || typeof path!=='string' || path.length>256 || !path.endsWith('.json')) continue;
      const [category,...segments]=path.split('/');
      if (category!==kind || segments.length>3 || !segments.every(p=>/^[\w @.+()-]+$/.test(p) &&
          !p.startsWith('.') && !/[. ]$/.test(p))) continue;
      if (inputs.has(name)) throw Error();
      try {
        const leaf=segments.pop();
        const folder=segments.reduce(directory,base);
        const raw=file(join(folder,leaf),512*1024);
        read+=raw.length;
        hash.update(raw);
        const row=JSON.parse(raw);
        // Machine script includes have a name but no declared type.
        if (row.name===name && (row.type===kind ||
          (kind==='machine' && !row.type && row.instantiation==='false'))) inputs.set(name,row);
      } catch { /* Incomplete presets are not offered. */ }
      if (read>32*1024*1024) throw Error();
    }
    function resolve(name) {
      if (cache.has(name)) return cache.get(name);
      if (!inputs.has(name) || active.has(name) || active.size>=16) throw Error();
      active.add(name);
      try {
        const {inherits,include=[],...row}=inputs.get(name);
        if (!Array.isArray(include) || include.length>32) throw Error();
        const full=Object.create(null);
        if (inherits) Object.assign(full,resolve(inherits));
        for (const part of include) Object.assign(full,resolve(part));
        Object.assign(full,row);
        cache.set(name,full);
        return full;
      } finally { active.delete(name); }
    }
    const presets=new Map();
    for (const [name,row] of inputs) {
      if (String(row.instantiation)!=='true') continue;
      try {
        const full=resolve(name);
        // A local export needs no external programs or device destination,
        // even if an installation has customized its bundled resources.
        if (['post_process','print_host','printhost_apikey','printhost_cafile'].some(k=>
          [full[k]].flat().some(v=>v!=null && String(v).trim()))) continue;
        if (full.name===name && full.type===kind) presets.set(name,full);
      } catch { /* Never substitute a different preset for a missing parent. */ }
    }
    return presets;
  }
  const machines=group('machine'),processes=group('process'),filaments=group('filament');
  const edition=hash.digest('hex');
  const entries=new Map();
  const order=(a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true});
  const compatible=(row,machine)=>Array.isArray(row.compatible_printers) && row.compatible_printers.includes(machine);
  for (const [name,m] of machines) {
    const nozzle=Number(m.nozzle_diameter?.[0]),model=m.printer_model;
    if (!label(model) || !model.startsWith('Bambu Lab ') || ![.2,.4,.6,.8].includes(nozzle) ||
        name!==model+' '+nozzle+' nozzle' || !m.nozzle_diameter.every(n=>Number(n)===nozzle)) continue;
    const min=Number(m.min_layer_height?.[0]), max=Number(m.max_layer_height?.[0]);
    if (!(min>0 && min<=max && max<=nozzle)) continue;
    const area=m.printable_area?.map(pair=>pair.split('x').map(Number));
    if (!area?.length || area.some(p=>p.length!==2 || !p.every(Number.isFinite))) continue;
    const size=[0,1].map(i=>Math.max(...area.map(p=>p[i]))-Math.min(...area.map(p=>p[i])));
    size.push(Number(m.printable_height));
    if (size.some(x=>!(x>0 && x<2000))) continue;
    const quality=[], materials=[];
    for (const [name,p] of processes) if (compatible(p,m.name)) {
      const layerHeight=Number(p.layer_height), infill=Number(String(p.sparse_infill_density).replace(/%$/,'')), walls=Number(p.wall_loops);
      if (layerHeight>=min && layerHeight<=max && Number.isInteger(infill) && infill>=0 && infill<=100 &&
          Number.isInteger(walls) && walls>0 && walls<=20) quality.push({name,layerHeight,infill,walls,
            support:p.enable_support==='1'?(p.support_type?.startsWith('tree')?'tree':'normal'):'off'});
    }
    for (const [name,f] of filaments) if (compatible(f,m.name)) {
      const available=Object.keys(plates).filter(plate=>{
        const key=plateTemperatureKey(plate);
        return Number(f[key]?.[0])>0 && Number(f[key+'_initial_layer']?.[0])>0;
      });
      const type=f.filament_type?.[0];
      if (available.length && label(type)) materials.push({name,type,plates:available});
    }
    if (!materials.length || !quality.length) continue;
    const preferred=(rows,value)=>rows.some(e=>e.name===value)?value:rows[0].name;
    entries.set(name,{name,model,nozzle,min,max,size,processes:quality.sort(order),filaments:materials.sort(order),
      defaultProcess:preferred(quality,m.default_print_profile),defaultFilament:preferred(materials,m.default_filament_profile?.[0])});
  }
  if (!entries.size) throw Error();
  const choices=[...entries.values()].map(({name,model,nozzle})=>({name,model,nozzle})).sort(order);
  const initial=['Bambu Lab P1S 0.4 nozzle','Bambu Lab H2C 0.4 nozzle'].find(name=>entries.has(name)) ||
    choices.find(m=>m.nozzle===.4)?.name || choices[0].name;

  function select(machine=initial) {
    const selected=entries.get(machine);
    requireValue(selected,'Choose an installed printer and nozzle preset.');
    return {available:true,engine,edition,machines:choices,selected};
  }
  function resolve(settings) {
    fields(settings,['edition','machine','process','filament','plate','layerHeight','infill','walls','support',
      'rotateX','rotateY','rotateZ','scale','copies']);
    const {machine,process,filament,plate,layerHeight,infill,walls,support,scale,copies}=settings;
    const entry=entries.get(machine);
    requireValue(settings.edition===edition,changed,409);
    requireValue(entry && entry.processes.some(row=>row.name===process),'Choose a compatible printer, nozzle and process.');
    const material=entry.filaments.find(row=>row.name===filament);
    requireValue(material && material.plates.includes(plate),'Choose a compatible filament and build plate.');
    const inRange=(value,min,max)=>Number.isInteger(value) && value>=min && value<=max;
    requireValue(Number.isFinite(layerHeight) && layerHeight>=entry.min && layerHeight<=entry.max &&
      Math.round(layerHeight*1000)/1000===layerHeight,'Use a layer height within the selected nozzle range.');
    requireValue(inRange(infill,0,100) && inRange(walls,1,20) && ['off','normal','tree'].includes(support),
      'Check the infill, wall count and support settings.');
    requireValue(inRange(copies,1,16) && Number.isFinite(scale) && scale>=1 && scale<=1000 &&
      Math.round(scale*100)/100===scale && ['rotateX','rotateY','rotateZ'].every(k=>inRange(settings[k],-360,360)),
      'Choose 1–16 copies, 1–1000% scale and whole-degree rotations from −360 to 360.');
    const processData={...processes.get(process),print_settings_id:process,curr_bed_type:plate,
      layer_height:String(layerHeight),sparse_infill_density:infill+'%',wall_loops:String(walls),enable_support:support==='off'?'0':'1'};
    if (support!=='off') processData.support_type=support+'(auto)';
    return {engine,entry,material,machine:{...machines.get(machine),printer_settings_id:machine},
      process:processData,filament:{...filaments.get(filament),filament_settings_id:[filament]}};
  }
  return {select,resolve,engine};
}

export function stockProfiles(installation) {
  try { return catalog(installation); }
  catch { throw new LibraryError(unavailable,422); }
}
