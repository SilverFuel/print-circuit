// Recheck a locally generated, completed Studio result before a handoff.
// This runs inside the slice worker. It never opens a document, resolves an
// external reference, interprets a motion program or contacts a printer.
import {createHash} from 'node:crypto';
import {LibraryError,requireValue} from './model-errors.mjs';
import {inspectSlice} from './slice-output.mjs';
import {plateTemperatureKey} from './slice-profiles.mjs';

const invalid='The plate, saved slice and Studio presets could not be matched. Slice again or inspect the export in Studio.';
const volume='The model or its preview falls outside the selected build volume. Check placement and slice again.';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(ok,message=invalid)=>requireValue(ok,message,422);
const one=(a,value)=>Array.isArray(a) && a.length===1 && a[0]===value;
const same=(a,b)=>Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((v,i)=>v===b[i]);
const decimal=v=>typeof v==='number'?v:typeof v==='string' && /^\d{1,6}(?:\.\d{1,8})?$/.test(v)?Number(v):NaN;

// Studio stores parallel settings for machine variants. Single-material
// review requires one unambiguous temperature for each phase of the plate.
function temperatures(project,stock,base) {
  return [base+'_initial_layer',base].map(key=>{
    const values=project[key],expected=stock[key],n=decimal(values?.[0]);
    check(Number.isInteger(n) && n>0 && n<=500 && Array.isArray(values) && Array.isArray(expected) &&
      expected.length && values.length<=16 && expected.length<=16 &&
      values.every(v=>decimal(v)===n) && expected.every(v=>decimal(v)===n));
    return n;
  });
}

function plateDetails(bedKey) {
  const meta=Object.create(null),config=Object.create(null);
  let objects=0,spool,layout;
  // Compare the settings of the actual G-code to the independent package
  // settings. Ignore scripts, comments and other non-public preset fields.
  const keys=new Set(['printer_model','printer_settings_id','print_settings_id','curr_bed_type',
    'filament_type','filament_ids','filament_settings_id','nozzle_diameter','nozzle_temperature',
    'nozzle_temperature_initial_layer','wall_loops','layer_height','sparse_infill_density',
    'enable_support','support_type',bedKey,bedKey+'_initial_layer']);
  return {
    setting(token) {
      const pair=/^([a-z_]{1,48})\s*=\s*(.*)$/.exec(token);
      if (!pair || !keys.has(pair[1])) return;
      const [,key,text]=pair;
      check(!Object.hasOwn(config,key) && text.length<=512);
      config[key]=text.startsWith('"')?JSON.parse(text):text;
    },
    plate(tag,a,child) {
      if (tag==='filament') {
        check(child && !spool && a.id==='1');
        spool=a;
      } else if (tag==='object') {
        check(child && a.skipped==='false');
        objects++;
      } else if (child && tag==='metadata') {
        check(!Object.hasOwn(meta,a.key));
        meta[a.key]=a.value;
      }
    },
    layout(plate,sequences) {
      const item=sequences.plate_1;
      check(Object.keys(sequences).length===1 && one(item.sequence,1) &&
        one(item.nozzle_sequence,0) && one(item.optimal_assignment,0) &&
        plate.first_extruder===0 && one(plate.filament_ids,0));
      layout=plate;
    },
    verify(s,p,info,nozzle,filamentId,material,temps,bed) {
      check(meta.index==='1' && (meta.plater_id===undefined || meta.plater_id==='1') &&
        meta.outside==='false' && meta.filament_maps==='1' &&
        objects===s.copies && meta.nozzle_diameters===p.nozzle_diameter.join(',') &&
        spool.type===material && spool.tray_info_idx===filamentId && decimal(spool.nozzle_diameter)===nozzle &&
        Number.isFinite(layout.nozzle_diameter) && Math.abs(layout.nozzle_diameter-nozzle)<.00001 &&
        decimal(meta.weight)===info.grams &&
        Math.abs(decimal(spool.used_g)-info.grams)<=.02);
      check(config.printer_model===p.printer_model && config.printer_settings_id===s.machine &&
        config.print_settings_id===s.process && config.curr_bed_type===s.plate &&
        config.filament_type===material && config.filament_ids===filamentId && config.filament_settings_id===s.filament &&
        config.nozzle_diameter===p.nozzle_diameter.join(',') &&
        decimal(config.nozzle_temperature_initial_layer)===temps[0] && decimal(config.nozzle_temperature)===temps[1] &&
        decimal(config[bedKey+'_initial_layer'])===bed[0] && decimal(config[bedKey])===bed[1] &&
        decimal(config.layer_height)===s.layerHeight && decimal(config.wall_loops)===s.walls &&
        config.sparse_infill_density===p.sparse_infill_density && config.enable_support===p.enable_support &&
        (s.support==='off' || config.support_type===p.support_type));
    }
  };
}

// Only the measured extrusion preview is checked here, with the plate's
// own placement flag above. This cannot certify travel, clearance or a bed.
function envelope(size,geometry,layers,info) {
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for (let i=0;i<geometry.length;i+=3) {
    for (let k=0;k<3;k++) {
      min[k]=Math.min(min[k],geometry[i+k]);
      max[k]=Math.max(max[k],geometry[i+k]);
    }
  }
  check(size.length===3 && Array.isArray(info.size) && info.size.length===3 &&
    size.every((n,k)=>Number.isFinite(n) && n>0 && Number.isFinite(info.size[k]) &&
      info.size[k]>0 && info.size[k]<=n+.0001 && min[k]>=0 && max[k]<=n) &&
    layers.every(layer=>layer.z<=size[2]),volume);
  return {size:[...size],min,max};
}

export function verifyPrintArchive(job,bytes,presets) {
  try {
    const {engine,entry,filament,machine,material:stock}=presets;
    const {settings:s,info:saved}=job;
    check(job.status==='completed' && bytes instanceof Uint8Array && bytes.byteLength<=64*1024*1024 &&
      bytes.byteLength===job.bytes && digest(bytes)===job.sha256 &&
      /^[a-f0-9]{64}$/.test(job.sourceHash) && job.engine===engine);
    const key=plateTemperatureKey(s.plate);
    check(key);
    const plate=plateDetails(key);
    const {settings:p,info,geometry,layers,contentHash}=inspectSlice(bytes,plate);
    const {nozzle}=entry,model=entry.model.slice('Bambu Lab '.length);
    const material=stock.type,filamentId=filament.filament_id;
    check(entry.model==='Bambu Lab '+model && entry.name===s.machine && p.printer_model===entry.model &&
      p.printer_settings_id===s.machine && p.print_settings_id===s.process && p.curr_bed_type===s.plate &&
      decimal(p.layer_height)===s.layerHeight && decimal(p.wall_loops)===s.walls &&
      p.sparse_infill_density===s.infill+'%' && p.enable_support===(s.support==='off'?'0':'1') &&
      (s.support==='off' || p.support_type===s.support+'(auto)') &&
      same(p.nozzle_diameter,machine.nozzle_diameter) && p.nozzle_diameter.length>0 &&
      p.nozzle_diameter.every(n=>decimal(n)===nozzle) &&
      same(p.printable_area,machine.printable_area) && decimal(p.printable_height)===entry.size[2]);
    check(stock.name===s.filament && one(p.filament_settings_id,s.filament) &&
      one(p.filament_type,material) && one(p.filament_ids,filamentId) &&
      /^[A-Z0-9]{3,12}$/.test(filamentId) && one(p.filament_map,'1') &&
      !['post_process','print_host','printhost_apikey','printhost_cafile'].some(key=>
        [p[key]].flat().some(v=>v!=null && String(v).trim())));
    const temps=temperatures(p,filament,'nozzle_temperature');
    const bedTemperatures=temperatures(p,filament,key);
    check(saved.mode==='paths' && saved.plate===1 && saved.nozzle===nozzle && saved.layerHeight===s.layerHeight &&
      saved.count===info.count && saved.layers===layers.length && same(saved.dimensions,info.dimensions) &&
      saved.progressTotal===info.progressTotal && (!info.progressTotal || job.warnings.length>0) &&
      saved.seconds===info.seconds && saved.grams===info.grams && info.grams>0 && info.seconds>0);
    plate.verify(s,p,info,nozzle,filamentId,material,temps,bedTemperatures);
    const bounds=envelope(entry.size,geometry,layers,saved);
    // Independent of the job, catalog labels, Studio installation fingerprint,
    // ZIP timestamps and changing generator comments on a repeated slice.
    const setup=Object.keys(s).filter(k=>k!=='edition').sort().map(k=>[k,s[k]]);
    return {model,nozzle,material,filamentId,temperatures:temps,bedTemperatures,
      plate:s.plate,grams:info.grams,bounds,contentHash,
      settingsHash:digest(JSON.stringify([job.sourceHash,setup])),
      geometryHash:digest(Buffer.from(geometry.buffer,geometry.byteOffset,geometry.byteLength)),
      layersHash:digest(JSON.stringify(layers))};
  } catch (error) {
    if (error instanceof LibraryError && error.message===volume) throw error;
    throw new LibraryError(invalid,422);
  }
}
