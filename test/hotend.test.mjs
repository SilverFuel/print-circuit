import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../public/hotend.js',import.meta.url),'utf8');
function setup(){
  const window={};
  runInNewContext(source,{window});
  const slot={active:true,number:1,material:'PLA',nozzleMin:200,nozzleMax:225};
  const d={id:'one',job:'Test job',tool:'T1',nozzle:{current:220,target:220},
    nozzleAt:1000,nozzleAge:10,state:'printing',connection:'live',units:[{name:'AMS',slots:[slot]}]};
  return {slot,d,read:()=>window.CircuitHeat.observe([d]).get(d.id)};
}
test('AMS range and printer target are separate, with no generic material defaults',()=>{
  const {slot,d,read}=setup();
  assert.equal(read().label,'In range');
  d.nozzle.current=200;
  assert.equal(read().label,'In range');
  d.nozzle.current=199;
  assert.equal(read().label,'Below range');
  d.nozzle.current=226;
  assert.equal(read().label,'Above range');
  slot.nozzleMin=null;
  assert.equal(read().label,'Above target');
  d.nozzle.current=217;
  assert.equal(read().label,'Near target');
  d.nozzle.current=216;
  assert.equal(read().label,'Below target');
  d.nozzle.target=null;
  assert.equal(read().label,'');
  slot.nozzleMin=200;
  slot.active=false;
  assert.equal(read().hasRange,false);
  assert.equal(read().average,null);
  slot.active=true;
  d.units[0].slots.push({...slot,number:2});
  assert.equal(read().hasRange,false);
});
test('only active fresh nozzle reports count toward a rolling five-minute average',()=>{
  const {slot,d,read}=setup();
  assert.equal(read().average,null);
  d.nozzleAge=8000;
  assert.equal(read().count,1);
  d.nozzleAt+=10000;
  d.nozzle.current=222;
  assert.equal(read().average,221);
  for(let i=0;i<5;i++){
    d.nozzleAt+=60000;
    read();
  }
  assert.equal(read().average,222);
  slot.number=4;d.nozzleAt+=1000;
  assert.equal(read().count,1);
  d.tool='T2';d.nozzleAt+=1000;
  assert.equal(read().count,1);
  d.job='Different';d.nozzleAt+=1000;
  assert.equal(read().count,1);
  d.nozzle.target=221;d.nozzleAt+=1000;
  assert.equal(read().count,1);
  d.nozzleAge=91000;
  assert.equal(read().label,'Last reading');
  assert.equal(read().average,null);
  d.nozzleAge=1;d.nozzleAt+=100000;
  assert.equal(read().count,1);
  d.state='paused';
  assert.equal(read().label,'Paused');
  assert.equal(read().count,0);
  d.connection='disconnected';
  assert.equal(read(),undefined);
  d.connection='live';d.state='printing';d.nozzleAt=null;
  assert.equal(read().fresh,false);
});
