import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {zip} from './slice-fixture.mjs';
import {derive} from '../model-import.mjs';
import {decodeSlice,sliceGcode} from '../slice-output.mjs';

const settings={printer_model:'Bambu Lab Example',printer_settings_id:'Sample machine',
  print_settings_id:'Sample process',filament_settings_id:['Sample spool'],layer_height:'0.2',
  nozzle_diameter:['0.4'],private_note:'internal-only'};
const path='Metadata/plate_1.gcode', project='Metadata/project_settings.config', preview='Metadata/plate_1.png';
const png=derive('obj',Buffer.from('v 0 0 0\nv 10 0 0\nv 0 10 0\nf 1 2 3\n'))[0].thumbnail;
const source=[
  '; total layer number: 2','; total estimated time: 7m 20s','; total filament weight [g]: 5.25',
  '; CONFIG_BLOCK_START','; CHANGE_LAYER','; print_settings_id = internal-only','; CONFIG_BLOCK_END',
  '; EXECUTABLE_BLOCK_START','G90','M83','G1 X180 E2',
  '; CHANGE_LAYER','; Z_HEIGHT: 0.2','; layer num/total_layer_count: 1/2',
  'G0 X5 Y2 Z0.2','G1 E1','G1 X15 E.2','G1 Y10 E.1','G0 X40','G1 X20 E-1','G1 E1','G1 X25 E.2',
  '; CHANGE_LAYER','; Z_HEIGHT: 0.4','; layer num/total_layer_count: 2/2',
  'G0 X10 Y10 Z0.4','G3 X10 Y10 I-5 J0 E.3',
  '; FEATURE: Custom','G1 X230 E1','; machine end gcode','; FEATURE: Outer wall','G1 X260 E1','; EXECUTABLE_BLOCK_END'
].join('\r\n');
const members=(code=source)=>[[project,JSON.stringify(settings),true],[preview,png],[path,code]];
function rejected(bytes) {
  for (const read of [decodeSlice,sliceGcode])
    assert.throws(()=>read(bytes),error=>error.status===422 && !error.message.includes('internal-only'));
}

test('slice geometry counts extruded line segments per layer and excludes routines, hops and travel',()=>{
  const entries=members();
  entries[2].push(true);
  entries.push([path+'.md5',createHash('md5').update(source).digest('hex').toUpperCase()]);
  const bytes=zip(entries), original=Buffer.from(bytes);
  const {settings:actual,info,geometry,layers}=decodeSlice(bytes);
  assert.deepEqual(actual,settings);
  assert.equal(info.mode,'paths');
  assert.equal(info.seconds,440);
  assert.equal(info.grams,5.25);
  assert(!JSON.stringify(info).includes('internal-only'));
  assert.deepEqual(layers,[{number:1,z:.2,end:3},{number:2,z:.4,end:info.count}]);
  assert(geometry instanceof Float32Array);
  assert.equal(geometry.length,info.count*6);
  assert(info.count>20);
  assert.deepEqual(geometry.subarray(0,18),new Float32Array([5,2,.2,15,2,.2,15,2,.2,15,10,.2,20,10,.2,25,10,.2]));
  assert.deepEqual(info.dimensions,[25,13,.2]);
  for (let i=18;i<geometry.length;i+=3) assert.equal(geometry[i+2],Math.fround(.4));
  assert.deepEqual(sliceGcode(bytes),Buffer.from(source));
  assert.deepEqual(bytes,original);
});

test('stored plate download isolates the exact byte range and estimates use reported plate totals',()=>{
  const config='<config><plate><metadata key="index" value="1"/><metadata key="prediction" value="550"/>'+
    '<metadata key="weight" value="8.3"/></plate></config>';
  const bytes=zip([...members(),['Metadata/slice_info.config',config]]);
  const raw=sliceGcode(bytes);
  assert.equal(raw.buffer.byteLength,raw.byteLength);
  assert.deepEqual(raw,Buffer.from(source));
  raw.fill(0);
  const {info}=decodeSlice(bytes);
  assert.deepEqual([info.seconds,info.grams],[550,8.3]);
});

test('unreported estimates stay absent and layer heights can follow actual extrusion Z coordinates',()=>{
  const code='G90\nM82\n;LAYER_CHANGE\nG0 X5 Z.18\nG1 X9 E1\nG1 X15 E2\n'+
    ';LAYER_CHANGE\nG92 E0\nG0 X4 Z.38\nG1 X7 E1\n';
  const {info,layers}=decodeSlice(zip(members(code)));
  assert.equal(info.seconds,undefined);
  assert.equal(info.grams,undefined);
  assert.deepEqual(layers,[{number:1,z:.18,end:2},{number:2,z:.38,end:3}]);
});

test('pointed tips can have fewer extruded layers than progress markers only with a complete verified export',()=>{
  const tip=source.replace('1/2','1/4').replace('2/2','2/4');
  const checked=code=>zip([...members(code),[path+'.md5',createHash('md5').update(code).digest('hex')]]);
  const {info,layers}=decodeSlice(checked(tip));
  assert.equal(info.progressTotal,4);
  assert.equal(layers.length,2);
  assert.equal(layers.at(-1).end,info.count);
  assert.deepEqual(sliceGcode(checked(tip)),Buffer.from(tip));
  rejected(zip(members(tip)));
  for (const code of [
    tip.replace('total layer number: 2','total layer number: 3'),
    tip.replace('total layer number: 2',''),
    tip.replace('1/4','1/3'),tip.replace('1/4','1/1').replace('2/4','2/1'),
    tip.replace('; layer num/total_layer_count: 1/4',''),
    tip.replace('1/4','1/4\n; layer num/total_layer_count: 1/4'),
    tip.replace('; EXECUTABLE_BLOCK_START',''),tip.replace('; EXECUTABLE_BLOCK_END',''),
    tip.replace('G3 X10 Y10 I-5 J0 E.3','G1 X10 Y10')
  ]) rejected(checked(code));
});

test('slices require nontrivial positive extrusion and complete, bounded layer ranges',()=>{
  for (const code of [
    'M83\nG1 X10 E2\nG1 Y10 E2\n',
    'M83\nG1 X150 E5\n; CHANGE_LAYER\nG1 Z.2\nG1 X100\nG1 Y10\n',
    'M83\n; CHANGE_LAYER\nG1 Z.2\nG1 E1\nG1 X100 E-1\n',
    'M83\n; CHANGE_LAYER\nG1 Z.2\nG1 X10 E2\n',
    source.replace('total layer number: 2','total layer number: 10001'),
    source.replace('2/2','3/2'),source.replace('1/2','1/4'),
    source.replace('Z_HEIGHT: 0.4','Z_HEIGHT: NaN'),
    source.replace('Z_HEIGHT: 0.4','Z_HEIGHT: -1'),
    source.replace('G3 X10 Y10 I-5 J0 E.3','G1 X10 Y10'),
    source.replace('; EXECUTABLE_BLOCK_END','')
  ]) rejected(zip(members(code)));
});

test('only a verified, single-plate Studio package can be decoded or downloaded',()=>{
  const entries=members(), badPng=Buffer.from(png);
  badPng[30]^=1;
  for (const [name] of entries) rejected(zip(entries.filter(([key])=>key!==name)));
  for (const extra of [['Metadata/plate_2.gcode',source],['Metadata/plate_01.gcode',source],
    ['Metadata/plate_2.png',png],['Metadata/slice_info.config','<config><plate/><plate/></config>'],
    [path+'.md5','bad checksum'],['../other','ignored'],[path.toLowerCase(),source]])
    rejected(zip([...entries,extra]));
  for (const config of ['{internal-only','[]','{}',JSON.stringify({...settings,filament_settings_id:[]}),
    JSON.stringify({...settings,layer_height:'NaN'}),JSON.stringify({...settings,printer_model:'unknown'})])
    rejected(zip([[project,config],...entries.slice(1)]));
  for (const image of [png.subarray(0,8),badPng,png.subarray(0,-12)])
    rejected(zip([entries[0],[preview,image],entries[2]]));
  const corrupt=zip(entries);
  corrupt[corrupt.indexOf(Buffer.from(source))]^=1;
  rejected(corrupt);
  rejected(zip(entries).subarray(0,-2));
});
