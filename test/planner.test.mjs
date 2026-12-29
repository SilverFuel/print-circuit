import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {crc32,deflateRawSync} from 'node:zlib';

const script=readFileSync(new URL('../public/planner.js',import.meta.url),'utf8');
const window={};
runInNewContext(script,{window,TextDecoder,DecompressionStream});
const {metadata,inspect,availability,schedule,change}=window.CircuitPlanner;
const now=new Date('2026-03-02T10:00:00').getTime();
const minute=60000;
const printer=(id,extra={})=>({id,connection:'live',state:'idle',...extra});
const item=(printer='')=>({printer,state:'queued',retries:0});
const order=(count,extra={})=>({name:'Tray',from:'2026-03-02',due:'',minutes:60,grams:9.8,
  items:Array.from({length:count},()=>item()),...extra});

test('reads the total time, fractional minutes and multi-material mass from comments',async()=>{
  const data=metadata('; model printing time: 4m 11s; total estimated time: 1d 2h 1m 1s\n; filament used [g] = 0.5, 9.3');
  assert.equal(data.minutes,1562);
  assert.equal(data.grams,9.8);
  assert.equal(metadata('; total filament weight [g] : 20.44').grams,20.44);
  const [cura]=await inspect(new File([';TIME:600\n','G1 X1\n'.repeat(120000),'; total filament used [g] : 14.23'],'test.gcode'));
  assert.equal(cura.minutes,10);
  assert.equal(cura.grams,14.23);
  assert.equal(metadata('; estimated printing time (normal mode) = 15m 30s').minutes,16);
  assert.equal(metadata('G1 X1').minutes,null);
});

// Small, synthetic ZIP fixtures. No slicer installation or filesystem extraction.
function threeMF(entries,method) {
  const locals=[],central=[];
  let offset=0;
  for (const [filename,body] of Object.entries(entries)) {
    const name=Buffer.from(filename), raw=Buffer.from(body), compressed=method?deflateRawSync(raw):raw;
    const local=Buffer.alloc(30), dir=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(method,8);
    local.writeUInt32LE(crc32(raw),14);
    local.writeUInt32LE(compressed.length,18);
    local.writeUInt32LE(raw.length,22);
    local.writeUInt16LE(name.length,26);
    dir.writeUInt32LE(0x02014b50);
    local.copy(dir,6,4,30);
    dir.writeUInt32LE(offset,42);
    central.push(dir,name);
    locals.push(local,name,compressed);
    offset+=local.length+name.length+compressed.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(locals.length/3,8);
  end.writeUInt16LE(locals.length/3,10);
  end.writeUInt32LE(Buffer.concat(central).length,12);
  end.writeUInt32LE(offset,16);
  return new File([...locals,...central,end],'sample.gcode.3mf');
}

test('reads compressed and stored 3MF plates without combining estimates or loading models',async()=>{
  for (const method of [0,8]) {
    const result=await inspect(threeMF({
      'Metadata/plate_2.gcode':'; total estimated time: 40m\n; total filament used [g] : 33',
      'Metadata/slice_info.config':'<config><plate><metadata key="index" value="1"/>'+
        '<metadata key="prediction" value="61"/><metadata key="weight" value="22.5"/></plate></config>',
      '3D/3dmodel.model':'<model/>',
      '../Metadata/plate_3.gcode':'; TIME:55'
    },method));
    assert.equal(result.length,2);
    assert.equal(result[0].plate,1);
    assert.equal(result[0].minutes,2);
    assert.equal(result[0].grams,22.5);
    assert.equal(result[1].minutes,40);
    assert.equal(result[1].grams,33);
  }
  await assert.rejects(inspect(new File(['test'],'invalid.3mf')));
  assert.equal((await inspect(threeMF({'3D/3dmodel.model':'<model/>'},8))).length,0);
});

test('plate-level mass and duration do not mask a multicolor G-code breakdown',async()=>{
  const [plate]=await inspect(threeMF({
    'Metadata/slice_info.config':'<config><plate><metadata key="index" value="1"/>'+
      '<metadata key="prediction" value="120"/><metadata key="weight" value="22.5"/></plate></config>',
    'Metadata/plate_1.gcode':'; filament used [g] = 18, 4.5\n; total filament used [g] = 22.5'
  },8));
  assert.equal(plate.multi,true);
  assert.equal(plate.minutes,2);
  assert.equal(plate.grams,22.5);
});

test('never schedule through an unknown, fault, paused state, stale estimate or uncleared bed',()=>{
  const bad=[{state:'unknown'},{state:'finished'},{state:'failed'},{state:'paused'},{state:'preparing'},
    {connection:'stale'},{connection:'disconnected'},{fault:'runout'},{state:'printing',minutes:45},
    {state:'printing',minutes:30,estimateAt:now-126000},{state:'printing',minutes:0,estimateAt:now}];
  for (const fields of bad) {
    const d=printer('a',fields);
    assert.equal(typeof availability(d,now,false),'string');
    const job=schedule([d],[order(1)],now).rows[0].items[0];
    assert.equal(job.start,undefined);
  }
  const printing=printer('x',{state:'printing',minutes:35});
  assert.equal(availability(printing,now,true),now+35*minute);
  assert.equal(schedule([printer('b')],[order(1,{items:[item('missing')]})],now).rows[0].items[0].start,undefined);
});

test('auto planning respects current work, printer pins, deadlines, and future gaps',()=>{
  const devices=[printer('a',{state:'printing',estimateAt:now-minute,minutes:21}),printer('b')];
  const orders=[order(3),order(1,{items:[item('a')],due:'2026-03-02'}),order(1,{from:'2026-03-04',due:'2026-03-04'})];
  const {rows,lanes}=schedule(devices,orders,now);
  assert.equal(rows[1].items[0].start,now+20*minute);
  assert.equal(rows[0].items[0].start,now);
  assert.equal(rows[0].items[0].printer,'b');
  assert.equal(rows[0].items[2].printer,'a');
  assert.equal(rows[2].items[0].start,new Date('2026-03-04T00:00:00').getTime());
  for (const {jobs} of lanes) {
    assert.ok(jobs.every((job,i)=>i===0||jobs[i-1].end<=job.start));
  }
  const late=schedule(devices,[order(1,{minutes:901,due:'2026-03-02'})],now);
  assert.equal(late.rows[0].items[0].late,true);
});

test('pickup and quality checks require confirmation, rejected copies return to the same lane',()=>{
  const job=item();
  assert.equal(change(job,'pass'),job);
  const pickup=change(job,'pickup','b');
  assert.equal(pickup.state,'pickup');
  const retry=change(pickup,'retry');
  assert.equal(retry.state,'queued');
  assert.equal(retry.retries,1);
  assert.equal(retry.printer,'b');
  const done=change(pickup,'pass');
  const {lanes}=schedule([printer('a'),printer('b')],[order(3,{items:[pickup,retry,done]})],now);
  assert.equal(lanes[0].jobs.length,0);
  assert.equal(lanes[1].jobs.length,1);
  assert.equal(change(done,'undo').state,'pickup');
});

test('linking an existing print avoids a second time reservation and never assumes quality',()=>{
  const devices=[printer('a',{state:'printing',estimateAt:now,minutes:22})];
  const linked=change(item('a'),'link','a');
  const {lanes}=schedule(devices,[order(2,{items:[linked,item('a')]})],now);
  assert.equal(lanes[0].jobs.length,1);
  assert.equal(lanes[0].jobs[0].start,now+22*minute);
  assert.equal(change(linked,'pass'),linked);
  assert.equal(change(linked,'pickup','a').state,'pickup');
  assert.equal(change(linked,'undo').state,'queued');
});
