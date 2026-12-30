import test from 'node:test';
import assert from 'node:assert/strict';
import surface from '../public/model-surface.js';

const top=()=>({...surface.initial(),yaw:0,pitch:Math.PI/2});

test('camera centers the true silhouette with room for controls on narrow and wide screens',()=>{
  const model=surface.scene(new Float32Array([400,-200,10,480,-170,10,427,-190,60]),'mesh',0);
  assert.deepEqual(model.size,[80,30,50]);
  const state={...surface.initial(),inset:58};
  for (const [w,h] of [[300,815],[1100,300]]) {
    const {right,up,center,scale,x,y}=surface.camera(model,w,h,state);
    const project=(axis,offset,factor)=>[0,3,6].map(i=>offset+factor*
      axis.reduce((n,a,k)=>n+a*(model.data[i+k]-center[k]),0));
    const xs=project(right,x,scale),ys=project(up,y,-scale);
    assert(Math.min(...xs)>=.08*w-1e-6 && Math.max(...xs)<=.92*w+1e-6);
    assert(Math.min(...ys)>=58-1e-6 && Math.max(...ys)<=h-58+1e-6);
    assert(Math.abs(Math.min(...xs)+Math.max(...xs)-w)<1e-6);
    assert(Math.abs(Math.min(...ys)+Math.max(...ys)-h)<1e-6);
  }
  const original=surface.camera(model,600,500,state);
  state.yaw+=.8;
  const rotated=surface.camera(model,600,500,state);
  assert.deepEqual(rotated.center,original.center);
  assert.equal(rotated.scale,original.scale);
  state.fit=null;
  assert.notDeepEqual(surface.camera(model,600,500,state).center,original.center);
});

test('software previews clip zoomed STEP edges and toolpaths in either direction, and render isolated points',()=>{
  for (const mode of ['wire','paths']) for (const direction of [1,-1]) {
    const model=surface.scene(new Float32Array([-10*direction,0,0,10*direction,0,0]),mode,0);
    const {rgb,limited}=surface.raster(model,160,120,{...top(),zoom:8});
    assert.equal(limited,false);
    for (let x=0;x<160;x++) assert.equal(rgb[4*(60*160+x)+3],255);
  }
  const points=surface.scene(new Float32Array([-1,0,0,1,0,0]),'points',1);
  const {rgb}=surface.raster(points,100,100,top());
  assert.equal(rgb[4*(50*100+8)+3],255);
  assert.equal(rgb[4*(50*100+50)+3],0);
  assert.equal(rgb[4*(50*100+92)+3],255);
});

test('scanlines cost work even when a thin triangle falls between pixels',()=>{
  const data=new Float32Array(20000*9);
  const sliver=[-2,-100,0,-1.999999,-100,0,2,100,0];
  for (let i=0;i<data.length;i+=9) data.set(sliver,i);
  const model=surface.scene(data,'mesh',1);
  for (const quick of [true,false]) assert(surface.raster(model,128,512,top(),quick).limited);
});

test('invalid or incomplete geometry cannot initialize a viewer',()=>{
  for (const data of [[],[0,0,0,1,1,1],[0,0,0,1,1,1,2,2,NaN],Array(9).fill(0)]) {
    assert.throws(()=>surface.scene(new Float32Array(data),'mesh',0));
  }
});
