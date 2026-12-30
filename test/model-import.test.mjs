import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync,crc32} from 'node:zlib';
import {derive} from '../model-import.mjs';
import {threeMF} from '../model-3mf.mjs';
import {gcode} from '../model-gcode.mjs';
import {stl,obj} from '../model-geometry.mjs';
import {step} from '../model-step.mjs';
import surface from '../public/model-surface.js';

const bytes=s=>Buffer.from(s);
const invalid=error=>error.status===422;
const fx={
  stl:bytes('solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 2e1 0 0\nvertex 0 4 0\nendloop\nendfacet\nendsolid test\n'),
  obj:bytes('# fixture\nv 0 0 0\nv 20 0 0\nv 0 4 0\nf 1/5/2 2//1 -1\n'),
  step:bytes("ISO-10303-21;\nHEADER;FILE_DESCRIPTION(('part; O''Brien #999'),'2;1');ENDSEC;DATA;\n"+
    "#1=CARTESIAN_POINT('',(0.,0.,0.));#2=CARTESIAN_POINT('',(20.,0.,0.));#3=CARTESIAN_POINT('',(0.,4.,0.));"+
    "/* test */#4=POLY_LOOP('',(#1,#2,#3));#5=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));ENDSEC;END-ISO-10303-21;"),
  gcode:bytes('; total estimated time: 1h 6m 34s\n; filament used [g] = 20.5, 2\n; filament_type = PLA\n'+
    '; nozzle_diameter = 0.4\n; layer_height = 0.2\n; printer_model = Bambu Lab P1S\n; filament cost = 1.32\n'+
    'G90\nM82\nG0 X90 Y40\nG0 X0 Y0 Z0.2\nG1 X20 E1\nG1 Y4 E2\nG1 X0 E3\nG1 Y0 E4\n')
};

// Small in-memory ZIP fixtures. No binaries or private exports in Git.
function zip(entries) {
  let offset=0;
  const locals=[],central=[];
  for (const [name,data,method=8,streamed=0] of entries) {
    const raw=bytes(data), encoded=bytes(name);
    const packed=method===8 ? deflateRawSync(raw) : raw;
    const local=Buffer.alloc(30),dir=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(method,8);
    local.writeUInt32LE(crc32(raw),14);
    local.writeUInt32LE(packed.length,18);
    local.writeUInt32LE(raw.length,22);
    local.writeUInt16LE(encoded.length,26);
    const trailer=Buffer.alloc(streamed);
    if (streamed) {
      local.writeUInt16LE(8,6);
      if (streamed===16) trailer.writeUInt32LE(0x08074b50);
      trailer.set(local.subarray(14,26),streamed-12);
    }
    dir.writeUInt32LE(0x02014b50);
    dir.writeUInt16LE(20,4);
    dir.set(local.subarray(4),6);
    dir.writeUInt32LE(offset,42);
    central.push(dir,encoded);
    if (streamed) local.fill(0,14,26);
    locals.push(local,encoded,packed,trailer);
    offset+=30+encoded.length+packed.length+streamed;
  }
  const directory=Buffer.concat(central), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length,8);
  end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(directory.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,directory,end]);
}
const mesh='<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="20" y="0" z="0"/>'+
  '<vertex x="0" y="4" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>';
const document=(content=mesh,unit='millimeter',build='<item objectid="1"/>')=>
  '<?xml version="1.0" encoding="UTF-8"?><model unit="'+unit+'" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'+
  '<resources><object id="1" type="model">'+content+'</object></resources><build>'+build+'</build></model>';
const root='3D/3dmodel.model', plate='Metadata/plate_1.gcode';
fx['3mf']=zip([[root,document()]]);
fx['gcode.3mf']=zip([[plate,fx.gcode]]);
for (const [format,file] of Object.entries(fx)) test(format+' generates dimensioned display data and a deterministic local thumbnail',()=>{
  const before=Buffer.from(file);
  const [view]=derive(format,file);
  assert.deepEqual(view.info.dimensions,[20,4,0]);
  assert.equal(view.thumbnail.toString('hex',0,8),'89504e470d0a1a0a');
  assert.deepEqual(view.thumbnail,derive(format,file)[0].thumbnail);
  assert.deepEqual(file,before);
  assert.throws(()=>derive(format,bytes('<html>fixture</html>')),invalid);
});

test('binary STL takes precedence over a solid header and rejects truncated and non-finite coordinates',()=>{
  const file=Buffer.alloc(84+50);
  file.write('solid fixture');
  file.writeUInt32LE(1,80);
  file.writeFloatLE(21.5,108);
  file.writeFloatLE(-14,124);
  assert.deepEqual(stl(file).info.dimensions,[21.5,14,0]);
  assert.throws(()=>derive('stl',file.subarray(0,-1)),invalid);
  file.writeFloatLE(NaN,108);
  assert.throws(()=>derive('stl',file),invalid);
  assert.throws(()=>derive('stl',fx.stl.subarray(0,-14)),invalid);
});

test('OBJ uses concave faces and relative indices, rejects bad references, ignores external resources',()=>{
  const face=bytes('mtllib ignored.mtl\nv 0 0 0\nv 4 0 0\nv 4 4 0\nv 2 1 0\nv 0 4 0\nf -5 -4 -3 -2 -1\n');
  const {geometry:g,info}=obj(face);
  assert.equal(info.count,3);
  let area=0;
  for(let i=0;i<g.length;i+=9)
    area+=Math.abs((g[i+3]-g[i])*(g[i+7]-g[i+1])-(g[i+4]-g[i+1])*(g[i+6]-g[i]))/2;
  assert.equal(area,10);
  for(const bad of ['f 1 2 0','f -3 -2 -100','f 1 2 6','v 0 Infinity 1','v 1e90 0 0'])
    assert.throws(()=>derive('obj',Buffer.concat([face,bytes(bad)])),invalid);
  assert.deepEqual(obj(bytes(face.toString().replace('-3 -2','-3 \\\n -2'))).geometry,g);
  assert.throws(()=>derive('obj',bytes('v 0 0 0\nv 1 1 1\nv 2 2 2\nf 1 2 3')),invalid);
  assert.throws(()=>derive('obj',bytes(face+'f 1 2 3 \\')),invalid);
});

test('3MF resolves root relationships, nested transforms, repeated components, external parts and inches',()=>{
  const rels='<Relationships><Relationship Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/build.model"/></Relationships>';
  const transform='1 0 0 0 1 0 0 0 1 0 7 1';
  const component='<components><component objectid="1" p:path="/3D/Objects/piece.model" transform="'+transform+'"/></components>';
  const build='<item objectid="1" transform="0 1 0 -1 0 0 0 0 1 10 20 0"/><item objectid="1"/>';
  const pkg=zip([['_rels/.rels',rels,0],['3D/build.model',document(component,'millimeter',build)],['3D/Objects/piece.model',document()]]);
  const [{geometry,info}]=threeMF(pkg,false);
  assert.equal(info.instances,2);
  assert.deepEqual([...geometry],[3,20,1,3,40,1,-1,20,1,0,7,1,20,7,1,0,11,1]);
  assert.deepEqual(threeMF(zip([[root,document(mesh,'inch')]]),false)[0].info.dimensions,[508,101.6,0]);
});

test('a sliced 3MF keeps each plate separate and reads reported time and mass without loading embedded images',()=>{
  const data='<config><plate><metadata key="index" value="7"/><metadata key="prediction" value="400"/>'+
    '<metadata key="weight" value="19.4"/></plate></config>';
  const pkg=zip([[root,document()],[plate,fx.gcode],['Metadata/plate_7.gcode',fx.gcode,0],
    ['Metadata/slice_info.config',data],['Metadata/plate_1.png','unused']]);
  const views=threeMF(pkg,true);
  assert.deepEqual(views.map(v=>[v.info.plate,v.info.seconds,v.info.grams]),[[1,3994,22.5],[7,400,19.4]]);
  assert.equal(threeMF(pkg,false).length,3);
  assert.throws(()=>derive('gcode.3mf',fx['3mf']),invalid);
});

test('sliced plate materials fill missing estimates without replacing a reported total',()=>{
  const makePlate=(id,grams)=>'<plate><metadata key="index" value="'+id+'"/>'+
    '<filament type="PLA" used_g="1.2"/><filament type="TPU" used_g="'+grams+'"/></plate>';
  const data='<config>'+makePlate(1,'4.6')+makePlate(3,'8')+makePlate(5,'unknown')+'</config>';
  const plain='M83\nG1 X10 E2\n';
  const pkg=zip([[plate,plain],['Metadata/plate_5.gcode',plain],['Metadata/plate_3.gcode',fx.gcode],
    ['Metadata/slice_info.config',data]]);
  const views=threeMF(pkg,true).map(v=>[v.info.plate,v.info.material,v.info.grams]);
  assert.deepEqual(views,[[1,'PLA, TPU',5.8],[3,'PLA',22.5],[5,'PLA, TPU',undefined]]);
});

test('3MF skips CDATA descriptions, accepts streamed members and excludes object metadata from plate totals',()=>{
  const description='<metadata name="Description"><![CDATA[<object id="9">Unparsed description</object>]]></metadata>';
  const pkg=zip([[root,document().replace('<resources>',description+'<resources>').replace('type="model"','name="X > Y" type="model"'),8,16],
    [plate,fx.gcode,0,12]]);
  const views=threeMF(pkg,false);
  assert.deepEqual(views.map(v=>v.info.mode),['mesh','paths']);
  const config='<config><plate><metadata key="index" value="1"/><metadata key="weight" value="3.25"/>'+
    '<object id="10"><metadata key="weight" value="99"/></object></plate></config>';
  const shell=zip([[root,'<model><resources/><build/></model>'],[plate,fx.gcode],['Metadata/slice_info.config',config]]);
  assert.deepEqual(threeMF(shell,false).map(v=>v.info.grams),[3.25]);
  assert.throws(()=>derive('3mf',zip([[root,'<model><metadata><![CDATA[invalid</metadata></model>']])),invalid);
});

test('ZIP descriptors and compressed streams must match the declared byte ranges',()=>{
  const streamed=zip([[root,document(),8,16]]);
  const marker=streamed.indexOf(Buffer.from([0x50,0x4b,7,8]));
  streamed[marker+5]^=1;
  assert.throws(()=>derive('3mf',streamed),invalid);
  const original=fx['3mf'],offset=original.indexOf(Buffer.from([0x50,0x4b,1,2]));
  const padded=Buffer.concat([original.subarray(0,offset),Buffer.alloc(1),original.subarray(offset)]);
  padded.writeUInt32LE(original.readUInt32LE(18)+1,18);
  padded.writeUInt32LE(padded.readUInt32LE(18),offset+21);
  padded.writeUInt32LE(offset+1,padded.length-6);
  assert.throws(()=>derive('3mf',padded),invalid);
  const undersized=Buffer.from(original);
  undersized.writeUInt32LE(10,22);
  undersized.writeUInt32LE(10,offset+24);
  assert.throws(()=>derive('3mf',undersized),invalid);
});

test('3MF rejects broken directories, aliases, unsupported expansion, DTDs, cycles and invalid coordinates',()=>{
  const crc=Buffer.from(fx['3mf']);
  const at=crc.indexOf(Buffer.from([0x50,0x4b,1,2]));
  crc.writeUInt32LE(1,14);
  crc.writeUInt32LE(1,at+16);
  const declared=Buffer.from(fx['3mf']);
  declared.writeUInt32LE(2147483647,22);
  declared.writeUInt32LE(2147483647,at+24);
  const encrypted=Buffer.from(fx['3mf']);
  encrypted.writeUInt16LE(1,at+8);
  const unknown=Buffer.from(fx['3mf']);
  unknown.writeUInt16LE(12,at+10);
  const alias=zip([[root,document()],[root.toUpperCase(),document()]]);
  const cycle=zip([[root,document('<components><component objectid="1"/></components>')]]);
  const rootless=zip([['Metadata/thumbnail.png','unrelated']]);
  for(const [i,file] of [crc,declared,encrypted,unknown,alias,cycle,rootless,fx['3mf'].subarray(0,-2),
    zip([[root,document().replace('v3="2"','v3="9"')]]),
    zip([[root,document().replace('x="20"','x="NaN"')]]),
    zip([[root,'<!DOCTYPE model>'+document()]]),
    zip([[root,document().replace('</build>','</bad>')]]),
    zip([[root,document('<components><component objectid="1" p:path="https://example.org/m.model"/></components>')]]),
    zip([[root,document()],['../other.txt','ignored']]),zip([[root,document()],['/absolute','ignored']]),
    zip([[root,document()],['C:\\temp','ignored']])].entries())
    assert.throws(()=>derive('3mf',file),invalid,'Malformed archive '+i);
});

test('G-code handles relative extrusion, coordinate resets, arcs, retraction and motion-only previews',()=>{
  const full=gcode(fx.gcode);
  assert.equal(full.info.count,4);
  assert.equal(full.info.nozzle,.4);
  assert.equal(full.info.layerHeight,.2);
  assert.equal(full.info.printer,'Bambu Lab P1S');
  assert.equal(full.info.material,'PLA');
  assert.equal(full.info.cost,1.32);
  const rel=gcode(bytes('; TIME: 20\nG90\nM83\nG0 X10 Y5 Z0.2\nG1 X17 E2\nG92 E0\nG91\nG1 Y5 E1\nG1 X80 E-1\nG0 Y15\n'));
  assert.deepEqual(rel.info.dimensions,[7,5,0]);
  assert.equal(rel.info.seconds,20);
  assert.equal(rel.info.count,2);
  const arc=gcode(bytes('M83\nG0 X10\nG3 X10 Y0 I-10 J0 E5\n'));
  assert(arc.info.count>20);
  assert(arc.info.dimensions[0]>19.8 && arc.info.dimensions[1]>19.8);
  assert.match(gcode(bytes('G20\nG1 X1 Y2\n')).info.approximation,/Motion only/);
  for (const text of ['; fake G1 X123','M104 S100','G1 X000\n','G1 X9999999999\n','G1 X50\0'])
    assert.throws(()=>derive('gcode',bytes(text)),invalid);
});

test('G-code preserves physical coordinates across resets and filters machine routines',()=>{
  const print=gcode(bytes('M83\nG0 X100\nG1 X110 E1\nG92 X0 E0\nG1 X10 (wall) Y4 E1\n'+
    ';===== machine end gcode =====\nG1 X300 E5\n; total filament cost = 1.41\n; filament cost = 1.1, 0.3\n'));
  assert.deepEqual(print.info.dimensions,[20,4,0]);
  assert.equal(print.info.cost,1.41);
  assert.equal(print.info.count,2);
  const motion=gcode(bytes('M83\nG1 X25 E5\n;LAYER_CHANGE\nG0 Y12\n; filament cost = 0.1, 0.2\n'));
  assert.deepEqual(motion.info.dimensions,[0,12,0]);
  assert.match(motion.info.approximation,/Motion only/);
  assert.equal(motion.info.cost,.3);
  const arc=gcode(bytes('G2 X20 R10 E1\n'));
  assert.deepEqual(arc.info.dimensions,[20,10,0]);
  const long=gcode(bytes('G3 X10 R-10 E1\n'));
  assert(long.info.dimensions[0]>19.8 && long.info.dimensions[1]>18.6);
});

test('STEP uses tessellated solids, direct faces, oriented edge wires, circular boundaries and reference points',()=>{
  function model(statements) {
    return bytes("ISO-10303-21;HEADER;ENDSEC;DATA;"+statements.join(';')+';ENDSEC;END-ISO-10303-21;');
  }
  const tess=step(model(["#1=COORDINATES_LIST('',3,((0.,0.,0.),(7.,0.,0.),(0.,6.,0.)))",
    "#2=TRIANGULATED_FACE('',#1,3,(),$,(),((1,2,3)))"]));
  assert.deepEqual(tess.info.dimensions,[7,6,0]);
  assert.match(tess.info.approximation,/triangulation/);
  const points=["#1=CARTESIAN_POINT('',(0.,0.,0.))","#2=CARTESIAN_POINT('',(20.,0.,0.))","#3=CARTESIAN_POINT('',(0.,4.,0.))"];
  assert.equal(step(model(points)).info.mode,'points');
  const edges=[...points,"#4=VERTEX_POINT('',#1)","#5=VERTEX_POINT('',#2)","#6=VERTEX_POINT('',#3)",
    "#7=LINE('',#1,#50)","#8=EDGE_CURVE('',#4,#5,#7,.T.)","#9=EDGE_CURVE('',#6,#5,#7,.T.)","#10=EDGE_CURVE('',#6,#4,#7,.T.)"];
  assert.equal(step(model(edges)).info.mode,'wire');
  const loop=[...edges,"#11=ORIENTED_EDGE('',*,*,#8,.T.)","#12=ORIENTED_EDGE('',*,*,#9,.F.)",
    "#13=ORIENTED_EDGE('',*,*,#10,.T.)","#14=EDGE_LOOP('',(#11,#12,#13))"];
  assert.equal(step(model(loop)).info.mode,'mesh');
  const holes=step(model([...loop,"#15=FACE_OUTER_BOUND('',#14,.T.)","#16=FACE_BOUND('',#14,.F.)","#17=FACE('',(#15,#16))"]));
  assert.equal(holes.info.mode,'wire');
  const curved=step(model([...points,"#4=VERTEX_POINT('',#2)","#5=DIRECTION('',(0.,0.,1.))",
    "#6=AXIS2_PLACEMENT_3D('',#1,#5,$)","#7=CIRCLE('',#6,20.)","#8=EDGE_CURVE('',#4,#4,#7,.T.)"]));
  assert.equal(curved.info.mode,'wire');
  assert.match(curved.info.approximation,/boundary curves/);
  assert(curved.info.dimensions[1]>39.9);
  const ellipse=step(model([...points,"#4=VERTEX_POINT('',#2)","#5=DIRECTION('',(0.,0.,1.))",
    "#6=AXIS2_PLACEMENT_3D('',#1,#5,#9)","#7=ELLIPSE('',#6,20.,4.)","#8=EDGE_CURVE('',#4,#4,#7,.F.)",
    "#9=DIRECTION('',(1.,0.,1.))"]));
  assert.deepEqual(ellipse.info.dimensions,[40,8,0]);
  assert(ellipse.geometry[4]<0);
  assert.throws(()=>step(model(["#1=LINE('',#2,#3)"])),invalid);
});

test('STEP scales from declared length units, never from comments or product labels',()=>{
  const model=extra=>step(bytes(fx.step.toString().replace('/* test */',extra))).info;
  const note=model("/* CONVERSION_BASED_UNIT('INCH',#2) */ #8=PRODUCT('SI_UNIT(.CENTI.,.METRE.)','','',());");
  assert.deepEqual(note.dimensions,[20,4,0]);
  assert.equal(note.assumedUnits,false);
  const imperial="#8=(CONVERSION_BASED_UNIT('INCH',#9)LENGTH_UNIT()NAMED_UNIT(#10));";
  assert.deepEqual(model(imperial).dimensions,[508,101.6,0]);
  assert.deepEqual(model(imperial+"#11=GLOBAL_UNIT_ASSIGNED_CONTEXT((#5));").dimensions,[20,4,0]);
  assert.equal(step(bytes(fx.step.toString().replace('.MILLI.','.UNRECOGNIZED.'))).info.assumedUnits,true);
});

test('software preview draws real depth regardless of triangle order, and responds to camera changes',()=>{
  const points=[-1,-1,0,1,-1,0,0,1,0],top=[-.7,-.7,.5,.7,-.7,.5,0,.7,.8];
  const scene=g=>surface.scene(new Float32Array(g),'mesh',1);
  const view=()=>({...surface.initial(),yaw:0,pitch:Math.PI/2});
  const a=surface.raster(scene([...points,...top]),128,128,view()).rgb;
  const b=surface.raster(scene([...top,...points]),128,128,view()).rgb;
  assert.deepEqual(a,b);
  assert.equal(a[(64*128+64)*4+3],255);
  const other=surface.raster(scene([...points,...top]),128,128).rgb;
  assert.notEqual(crc32(a),crc32(other));
  assert.notEqual(crc32(a),crc32(surface.raster(scene([...points,...top]),128,128,{...view(),wire:true}).rgb));
});
