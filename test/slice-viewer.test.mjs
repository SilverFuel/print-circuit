import test from 'node:test';
import assert from 'node:assert/strict';
import viewer from '../public/slice-viewer.js';
import surface from '../public/model-surface.js';

test('layer cuts use real segment offsets and variable Z positions in slicer order',()=>{
  const rows=[
    {number:1,end:4,z:.24},
    {number:2,end:19,z:.4},
    {number:3,end:21,z:.51}
  ];
  const layerAt=viewer.timeline(rows,21);
  assert.deepEqual(layerAt(1),{start:0,end:4,z:.24});
  assert.deepEqual(layerAt(2),{start:4,end:19,z:.4});
  assert.deepEqual(layerAt(3),{start:19,end:21,z:.51});
  assert.deepEqual(viewer.timeline([rows[0]],4)(1),layerAt(1));
});

test('missing, partial or corrupt layer tables cannot silently select the wrong paths',()=>{
  const first={number:1,end:3,z:.2},second={number:2,end:6,z:.4};
  for (const rows of [
    null,[],[first],[null,second],[second,first],
    [first,{...second,number:3}],[first,{...second,z:NaN}],[first,{...second,z:0}],
    [{...first,end:0},second],[{...first,end:2.5},second],
    [{...first,end:6},second],[first,{...second,end:7}]
  ]) assert.equal(viewer.timeline(rows,6),null);
});

const camera=pitch=>({...surface.initial(),yaw:0,pitch});
function preview(data,prior) {
  const model=surface.scene(data,'paths',0);
  model.layer={first:0,prior,muted:[106,136,164]};
  return model;
}
function mint(rgb,width,x,y) {
  const i=4*(y*width+x);
  assert.equal(rgb[i+3],255);
  return rgb[i+1]>rgb[i+2];
}

test('the current layer is distinguished at true depth and wins ties on overlapping paths',()=>{
  const model=preview(new Float32Array([-2,0,.2,2,0,.2, 0,-2,.4,0,2,.4]),1);
  const top=surface.raster(model,101,101,camera(Math.PI/2));
  assert(!mint(top.rgb,101,20,50));
  assert(mint(top.rgb,101,50,50));
  const bottom=surface.raster(model,101,101,camera(-Math.PI/2));
  assert(!mint(bottom.rgb,101,50,50));
  const duplicate=preview(new Float32Array([-2,0,.2,2,0,.2, -2,0,.2,2,0,.2]),1);
  assert(mint(surface.raster(duplicate,101,101,camera(Math.PI/2)).rgb,101,50,50));
});

test('dense cumulative previews prioritize the selected layer before the software work limit',()=>{
  const prior=12000,data=new Float32Array((prior+1)*6);
  for (let i=0;i<prior;i++) data.set([-5,0,.2,5,0,.2],6*i);
  data.set([0,-5,.4,0,5,.4],6*prior);
  const {rgb,limited}=surface.raster(preview(data,prior),241,521,camera(Math.PI/2),true);
  assert(limited);
  assert(mint(rgb,241,120,200));
  assert(!mint(rgb,241,40,260));
});
