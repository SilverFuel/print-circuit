import {crc32,deflateSync} from 'node:zlib';
import {LibraryError,validFile} from './model-errors.mjs';
import {stl,obj} from './model-geometry.mjs';
import {threeMF} from './model-3mf.mjs';
import {gcode} from './model-gcode.mjs';
import {step} from './model-step.mjs';
import surface from './public/model-surface.js';

function chunk(name,bytes) {
  const record=Buffer.alloc(12+bytes.length);
  record.writeUInt32BE(bytes.length);
  record.write(name,4,'ascii');
  record.set(bytes,8);
  record.writeUInt32BE(crc32(record.subarray(4,-4)),record.length-4);
  return record;
}
// Only encode pixels from our own depth renderer. The larger source grid
// also provides anti-aliasing for narrow edges and extrusion paths.
function thumbnail(view) {
  const w=384,h=272;
  const scene=surface.scene(view.geometry,view.info.mode,view.tone);
  const {rgb,limited}=surface.raster(scene,w*2,h*2);
  if (limited) view.info.limited=true;
  const raw=Buffer.alloc((w*4+1)*h);
  let pos=0;
  for (let y=0;y<h;y++) {
    pos++; // PNG filter 0
    for (let x=0;x<w;x++) {
      const a=(y*w*2+x)*8, b=a+w*8;
      const n=(rgb[a+3]+rgb[a+7]+rgb[b+3]+rgb[b+7])/255;
      if (n) {
        for (let i=0;i<3;i++) raw[pos+i]=(rgb[a+i]+rgb[a+4+i]+rgb[b+i]+rgb[b+4+i])/n;
        raw[pos+3]=Math.round(n*255/4);
      }
      pos+=4;
    }
  }
  const head=Buffer.alloc(13);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h,4);
  head[8]=8;
  head[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),
    chunk('IDAT',deflateSync(raw,{level:5})),chunk('IEND',Buffer.alloc(0))]);
}

export function derive(format,bytes) {
  try {
    const views=format.endsWith('3mf') ? threeMF(bytes,format==='gcode.3mf') :
      [({stl,obj,step,gcode})[format](bytes)];
    const tone=crc32(bytes)%surface.palette.length;
    for (const view of views) {
      validFile(view.geometry.length>0);
      view.tone=tone;
    }
    views[0].thumbnail=thumbnail(views[0]);
    return views;
  } catch (error) {
    if (error instanceof LibraryError) throw error;
    throw new LibraryError('Unable to read this design. Check the file or export a simpler copy.',422);
  }
}
