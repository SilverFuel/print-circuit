// Only a new triangle-only file crosses the boundary into Studio. Re-read
// the original here so a corrupt preview cannot become a manufacturing input.
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {catalogOperation} from './catalog.mjs';
import {requireValue} from './model-errors.mjs';
import {stl,obj} from './model-geometry.mjs';
import {threeMF} from './model-3mf.mjs';
import surface from './public/model-surface.js';

const unsupported='Choose an STL, OBJ or unsliced mesh 3MF. For STEP or toolpaths, add a mesh export as a version.';
const stale='This model changed. Reopen its details and select a version to slice.';

export function sliceSource(directory,input,enqueuing=false) {
  const {model,version,sourceHash,settings}=input;
  const item=catalogOperation(directory,'detail',{id:model});
  const file=item.versions.find(row=>row.version===version);
  requireValue(file && file.sha256===sourceHash && (!enqueuing || input.revision===item.revision),stale,409);
  requireValue(!item.archived,'Restore this model from the archive before slicing.',409);
  requireValue(['stl','obj','3mf'].includes(file.format) && file.views.length===1 &&
    file.views[0].mode==='mesh' && !file.views[0].approximation,unsupported,422);
  checkCount(file.views[0].count,settings.copies);
  return {model,version,settings,sourceHash,title:item.title,filename:file.name,format:file.format};
}

function checkCount(triangles,copies) {
  requireValue(Number.isSafeInteger(triangles) && triangles>0 && triangles*copies<=1500000 &&
    triangles*50+84<=64*1024*1024,'Use fewer copies or simplify the mesh. The plate limit is 1.5 million triangles and the mesh limit is 64 MiB.',422);
}

export function sliceMesh(format,bytes,settings,limits) {
  const views=format==='3mf'?threeMF(bytes,false,true):
    format==='stl'?[stl(bytes)]:format==='obj'?[obj(bytes)]:[];
  requireValue(views.length===1 && views[0].info.mode==='mesh',unsupported,422);
  const triangles=views[0].geometry.length/9;
  checkCount(triangles,settings.copies);
  const {geometry,size}=surface.transformed(views[0].geometry,settings);
  requireValue(size.every(n=>n>=.001),'The mesh is flat or too small to slice. Check the model units and scale.',422);
  requireValue(size.every((n,i)=>n<=limits[i]+.0001),
    'The model exceeds the build volume. Rotate it, reduce the scale or change the printer preset.',422);
  const data=Buffer.alloc(84+triangles*50);
  data.write('Print Circuit');
  data.writeUInt32LE(triangles,80);
  for (let i=0,p=96;i<geometry.length;p+=50) {
    for (let k=0;k<9;k++) data.writeFloatLE(geometry[i++],p+k*4);
  }
  return {data,triangles,size};
}

export function prepareSlice(directory,folder,job,stock) {
  const {settings,model,version,engine}=job;
  const presets=stock.resolve(settings);
  requireValue(presets.engine===engine,'Studio changed. Review the presets before queuing a new slice.',409);
  const {format}=sliceSource(directory,job);
  const {binary}=catalogOperation(directory,'download',{id:model,version});
  const {data,triangles,size}=sliceMesh(format,binary,settings,presets.entry.size);
  mkdirSync(join(folder,'config'),{mode:0o700});
  const write=(name,value)=>writeFileSync(join(folder,name),value,{flag:'wx',mode:0o600});
  for (const kind of ['machine','process','filament']) write(kind+'.json',JSON.stringify(presets[kind]));
  write('model.stl',data);
  const {machine,entry}=presets;
  const templates=machine.machine_start_gcode+'\n'+machine.machine_end_gcode;
  const known=entry.model==='Bambu Lab H2C' ? ['T1001','T65535','T65279'].filter(t=>new RegExp('^'+t+'\\b','m').test(templates)) : [];
  return {triangles,size,known,support:settings.support,copies:settings.copies,model:entry.model,nozzle:entry.nozzle};
}
