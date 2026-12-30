import {crc32,deflateRawSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {derive} from '../model-import.mjs';

// Build every test package in memory. No Studio files, profiles or printers.
export function zip(entries) {
  const locals=[], directory=[];
  let offset=0;
  for (const [key,content,compressed=false] of entries) {
    const name=Buffer.from(key), bytes=Buffer.from(content);
    const data=compressed ? deflateRawSync(bytes) : bytes;
    const header=Buffer.alloc(30), record=Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(compressed ? 8 : 0,8);
    header.writeUInt32LE(crc32(bytes),14);
    header.writeUInt32LE(data.length,18);
    header.writeUInt32LE(bytes.length,22);
    header.writeUInt16LE(name.length,26);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20,4);
    record.set(header.subarray(4),6);
    record.writeUInt32LE(offset,42);
    locals.push(header,name,data);
    directory.push(record,name);
    offset+=header.length+name.length+data.length;
  }
  const table=Buffer.concat(directory), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length,8);
  end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(table.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,table,end]);
}

export const tetra=Buffer.from('mtllib ignored.mtl\nv 0 0 0\nv 24 0 0\nv 0 12 0\nv 0 0 8\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n');
export const png=derive('obj',tetra)[0].thumbnail;
export const spool='Sample PLA @BBL Test',quality='0.20mm Standard @BBL Example';
export const printer='Bambu Lab P1S 0.4 nozzle';
export const filament2='Sample PETG @BBL Test';
export function fixtureInstallation(directory) {
  const resources=join(directory,'Stock resources');
  const root=join(resources,'profiles');
  const registry={version:'01.02.03',machine_list:[],process_list:[],filament_list:[]};
  const add=(kind,name,props,sub='')=>{
    const parts=[kind,sub,name+'.json'].filter(Boolean);
    const path=join(root,'BBL',...parts);
    mkdirSync(join(path,'..'),{recursive:true});
    writeFileSync(path,JSON.stringify({name,type:kind,instantiation:'true',...props}));
    registry[kind+'_list'].push({name,sub_path:parts.join('/')});
  };
  add('machine','base',{instantiation:'false',min_layer_height:['0.08'],max_layer_height:['0.28'],
    printable_area:['0x0','256x0','256x256','0x256'],printable_height:'256',
    default_print_profile:quality,default_filament_profile:[spool]});
  add('machine','template',{type:undefined,instantiation:'false',machine_start_gcode:'T1001\n; fixture-only'});
  const compatible_printers=[];
  for (const m of ['P1S','H2C']) for (const n of m==='P1S'?['0.4','0.6']:['0.4']) {
    const printer_model='Bambu Lab '+m;
    const name=printer_model+' '+n+' nozzle';
    add('machine',name,{printer_model,inherits:'base',include:['template'],nozzle_diameter:m==='P1S'?[n]:[n,n]});
    compatible_printers.push(name);
  }
  add('process',quality,{compatible_printers,layer_height:'0.2',sparse_infill_density:'15%',wall_loops:'2',enable_support:'0'});
  add('process','0.12mm Fine',{inherits:quality,layer_height:'0.12',wall_loops:'3',compatible_printers:[printer]});
  add('process','External routine',{inherits:quality,post_process:['fixture-only']});
  add('process','Device',{inherits:quality,print_host:'fixture-only'});
  add('process','Broken inheritance',{inherits:'Broken inheritance',compatible_printers});
  add('filament',spool,{compatible_printers,filament_type:['PLA'],filament_id:'GFA00',
    nozzle_temperature:['220'],nozzle_temperature_initial_layer:['220'],textured_plate_temp:['55'],
    textured_plate_temp_initial_layer:['55'],hot_plate_temp:['60'],hot_plate_temp_initial_layer:['60']},'nested');
  add('filament',filament2,{compatible_printers:[printer],filament_type:['PETG'],filament_id:'GFG00',
    nozzle_temperature:['245'],nozzle_temperature_initial_layer:['245'],hot_plate_temp:['75'],hot_plate_temp_initial_layer:['75']});
  add('filament','No plate',{compatible_printers,filament_type:['PLA'],hot_plate_temp:['0'],hot_plate_temp_initial_layer:['0']});
  writeFileSync(join(root,'BBL.json'),JSON.stringify(registry));
  // Never spawn this. The test server injects a synthetic in-memory runner.
  return {resources,executable:process.execPath,manifest:null};
}
export function settings(edition,overrides={}) {
  return {edition,machine:printer,process:quality,filament:spool,plate:'Textured PEI Plate',layerHeight:.2,
    infill:15,walls:2,support:'off',rotateX:0,rotateY:0,rotateZ:0,copies:1,scale:100,...overrides};
}

function fixtureCode(p,units=1) {
  const config=['printer_model','printer_settings_id','print_settings_id','curr_bed_type','layer_height',
    'wall_loops','sparse_infill_density','enable_support','support_type','filament_type','filament_ids',
    'filament_settings_id','nozzle_diameter','nozzle_temperature','nozzle_temperature_initial_layer',
    'textured_plate_temp','textured_plate_temp_initial_layer','hot_plate_temp','hot_plate_temp_initial_layer'];
  return Buffer.from([
    '; total layer number: 3','; total estimated time: '+Math.floor(440*units/60)+'m '+(440*units%60)+'s','; total filament weight [g]: '+5.25*units,
    '; CONFIG_BLOCK_START',...config.filter(key=>p[key]!==undefined).map(key=>'; '+key+' = '+p[key]),
    '; CONFIG_BLOCK_END',
    '; EXECUTABLE_BLOCK_START','G90','M83',
    ...[1,2,3].flatMap(i=>['; CHANGE_LAYER','; Z_HEIGHT: '+(i/5),'; layer num/total_layer_count: '+i+'/3',
      'G0 X0 Y0 Z'+(i/5),'G1 X'+(26-i*2)+' E.2','G1 X0 Y'+(14-i*2)+' E.2','G1 Y0 E.2']),
    '; EXECUTABLE_BLOCK_END'
  ].join('\n'));
}
export const code=fixtureCode({printer_model:'Bambu Lab P1S',printer_settings_id:printer,print_settings_id:quality,
  curr_bed_type:'Textured PEI Plate',layer_height:'0.2',wall_loops:'2',sparse_infill_density:'15%',enable_support:'0',
  filament_type:'PLA',filament_ids:'GFA00',filament_settings_id:spool,nozzle_diameter:'0.4',
  nozzle_temperature:'220',nozzle_temperature_initial_layer:'220',textured_plate_temp:'55',
  textured_plate_temp_initial_layer:'55',hot_plate_temp:'60',hot_plate_temp_initial_layer:'60'});
export function fixturePlate(folder,{copies,triangles,size},mutate=()=>{},units=1) {
  const load=name=>JSON.parse(readFileSync(join(folder,name+'.json')));
  const machine=load('machine'),process=load('process'),material=load('filament');
  const project={...machine,...process,...material,filament_ids:[material.filament_id],filament_map:['1']};
  const code=fixtureCode(project,units);
  const plate={id:1,triangle_count:triangles*copies,objects:Array.from({length:copies},()=>({
    triangle_count:triangles,bbox:{width:size[0],depth:size[1],height:size[2],z:0}})),
    total_predication:440*units+.45,filaments:[{filament_id:material.filament_id,total_used_g:5.25*units+.002}],warning_message:''};
  const report={return_code:0,sliced_plates:[plate],layer_height:Number(process.layer_height),
    wall_loops:Number(process.wall_loops),sparse_infill_density:parseInt(process.sparse_infill_density,10)};
  mutate({plate,report,project});
  const details='<config><plate><metadata key="index" value="1"/>'+
    '<metadata key="outside" value="false"/><metadata key="filament_maps" value="1"/>'+
    '<metadata key="nozzle_diameters" value="'+machine.nozzle_diameter+'"/>'+
    '<metadata key="prediction" value="'+440*units+'"/><metadata key="weight" value="'+5.25*units+'"/>'+
    '<object skipped="false"/>'.repeat(copies)+
    '<filament id="1" type="'+material.filament_type[0]+'" tray_info_idx="'+material.filament_id+
    '" nozzle_diameter="'+machine.nozzle_diameter[0]+'" used_g="'+5.25*units+'"/>'+
    '</plate></config>';
  const layout={first_extruder:0,filament_ids:[0],nozzle_diameter:Number(machine.nozzle_diameter[0])};
  const link='<config><plate><metadata key="plater_id" value="1"/><metadata key="filament_maps" value="1"/>'+
    '<metadata key="gcode_file" value="Metadata/plate_1.gcode"/></plate></config>';
  const archive=zip([['Metadata/project_settings.config',JSON.stringify(project),true],
    ['Metadata/model_settings.config',link],
    ['Metadata/slice_info.config',details],['Metadata/plate_1.png',png],['Metadata/plate_1.gcode',code,true],
    ['Metadata/plate_1.json',JSON.stringify(layout)],
    ['Metadata/filament_sequence.json',JSON.stringify({plate_1:{sequence:[1],nozzle_sequence:[0],optimal_assignment:[0]}})],
    ['Metadata/plate_1.gcode.md5',createHash('md5').update(code).digest('hex')]]);
  writeFileSync(join(folder,'result.json'),JSON.stringify(report));
  writeFileSync(join(folder,'result.3mf'),archive);
  return archive;
}
export async function fixtureRun({folder,prepared,signal,progress}) {
  progress('Slicing layers');
  await delay(1200,null,{signal});
  fixturePlate(folder,prepared);
  return [];
}
