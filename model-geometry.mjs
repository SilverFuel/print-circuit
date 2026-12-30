// Geometry shared by the offline readers. Three coordinates per vertex,
// three vertices per triangle or two per line. No file I/O or model commands.
import {validFile} from './model-errors.mjs';

export const tooComplex = 'This design exceeds the local preview limits. Try a smaller export.';
export const finite = n => Number.isFinite(n) && Math.abs(n) <= 1e8;
export function number(s) {
  validFile(typeof s === 'string' && s.length <= 48 && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(s));
  const n = Number(s);
  validFile(finite(n));
  return n;
}
export function decode(bytes) {
  validFile(!bytes.includes(0));
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
export function* lines(text) {
  const breaks = /\r\n?|\n/g;
  let start = 0, match;
  while ((match = breaks.exec(text))) {
    validFile(match.index-start <= 131072,tooComplex);
    yield text.slice(start,match.index);
    start = breaks.lastIndex;
  }
  validFile(text.length-start <= 131072,tooComplex);
  if (start < text.length) yield text.slice(start);
}

export class Geometry {
  constructor(mode = 'mesh') {
    this.mode = mode;
    this.stride = mode === 'mesh' ? 9 : mode === 'points' ? 3 : 6;
    this.array = new Float32Array(4096);
    this.size = 0;
    this.low = [Infinity,Infinity,Infinity];
    this.high = [-Infinity,-Infinity,-Infinity];
  }
  vertex(p) {
    validFile(p && p.length === 3);
    if (this.size+3 > this.array.length) {
      validFile(this.size < 13500000,tooComplex);
      const next = new Float32Array(Math.min(this.array.length*2,13500000));
      next.set(this.array);
      this.array = next;
    }
    for (let k = 0; k < 3; k++) {
      const x = p[k];
      validFile(finite(x));
      this.low[k] = Math.min(this.low[k],x);
      this.high[k] = Math.max(this.high[k],x);
      this.array[this.size++] = x;
    }
  }
  line(a,b) {
    if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) return;
    this.vertex(a);
    this.vertex(b);
  }
  triangle(a,b,c) {
    this.vertex(a);
    this.vertex(b);
    this.vertex(c);
  }
  finish(extra = {}) {
    const count = this.size / this.stride;
    validFile(Number.isInteger(count) && count > 0,'No usable geometry was found in this file.');
    const dimensions = this.high.map((n,k)=>n-this.low[k]);
    validFile(Math.max(...dimensions) > 0);
    if (this.mode==='mesh') {
      // Some exports include a few collapsed triangles. Keep them when
      // another face has area, but never cache an entirely blank surface.
      const a=this.array;
      let visible=false;
      for (let i=0;i<this.size && !visible;i+=9) {
        const x=a[i+3]-a[i], y=a[i+4]-a[i+1], z=a[i+5]-a[i+2];
        const u=a[i+6]-a[i], v=a[i+7]-a[i+1], w=a[i+8]-a[i+2];
        visible=x*v!==y*u || y*w!==z*v || z*u!==x*w;
      }
      validFile(visible,'No usable triangle surfaces were found in this file.');
    }
    return {geometry:this.array.subarray(0,this.size),info:{mode:this.mode,count,dimensions,...extra}};
  }
}

// Clip ears in the polygon's dominant plane. A triangle fan would fill the
// notches in concave faces. Bound the work even for self-intersecting input.
export function polygon(mesh,vertices) {
  const points = vertices.slice();
  if (points.length > 3 && points.at(-1).every((x,k)=>x === points[0][k])) points.pop();
  validFile(points.length >= 3 && points.length <= 512,tooComplex);
  if (points.length === 3) return mesh.triangle(...points);
  const normal = [0,0,0];
  for (let i=0;i<points.length;i++) {
    const a=points[i], b=points[(i+1)%points.length];
    for (let k=0;k<3;k++) normal[k]+=(a[(k+1)%3]-b[(k+1)%3])*(a[(k+2)%3]+b[(k+2)%3]);
  }
  const axis=normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  const x=(axis+1)%3, y=(x+1)%3, sign=Math.sign(normal[axis]);
  validFile(sign);
  const cross=(a,b,c)=>sign*((b[x]-a[x])*(c[y]-a[y])-(b[y]-a[y])*(c[x]-a[x]));
  let budget = 500000;
  while (points.length>3) {
    const start = points.length;
    for (let i=0;i<points.length;i++) {
      const a=points.at(i-1), b=points[i], c=points[(i+1)%points.length];
      if (cross(a,b,c)<0) continue;
      if (cross(a,b,c)>0) {
        if (points.some(p=>{
          validFile(--budget>0,tooComplex);
          return p!==a && p!==b && p!==c && cross(a,b,p)>=0 && cross(b,c,p)>=0 && cross(c,a,p)>=0;
        })) continue;
        mesh.triangle(a,b,c);
      }
      points.splice(i,1);
      break;
    }
    validFile(points.length<start);
  }
  mesh.triangle(...points);
}

export function stl(bytes) {
  const mesh = new Geometry();
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const n = bytes.length>=84 && view.getUint32(80,true);
  if (n && n*50+84 === bytes.length) {
    const vertex = p => [view.getFloat32(p,true),view.getFloat32(p+4,true),view.getFloat32(p+8,true)];
    for (let p=96;p<bytes.length;p+=50) mesh.triangle(vertex(p),vertex(p+12),vertex(p+24));
  } else {
    const source=decode(bytes);
    let stage=0,solids=0;
    const face=[];
    for (const line of lines(source)) {
      const token=line.trim().toLowerCase();
      if (!token) continue;
      if (!stage && /^solid(?:\s|$)/.test(token)) { stage=1; solids++; continue; }
      if (stage===1 && /^endsolid(?:\s|$)/.test(token)) { stage=0; continue; }
      if (stage===1 && /^facet\s+normal(?:\s|$)/.test(token)) stage=2;
      else if (stage===2 && /^outer\s+loop$/.test(token)) stage=3;
      else if (stage===3 && /^vertex\s/.test(token)) {
        const v=token.split(/\s+/);
        validFile(v.length===4);
        face.push(v.slice(1).map(number));
        if (face.length===3) stage=4;
      } else if (stage===4 && token==='endloop') stage=5;
      else if (stage===5 && token==='endfacet') {
        mesh.triangle(...face);
        face.length=0;
        stage=1;
      } else validFile(false);
    }
    validFile(!stage && solids);
  }
  return mesh.finish({assumedUnits:true});
}
export function obj(bytes) {
  const mesh=new Geometry(), vertices=[];
  let continuation='';
  for (const line of lines(decode(bytes))) {
    const clean=continuation+line.split('#',1)[0].trim();
    validFile(clean.length<=131072,tooComplex);
    if (clean.endsWith('\\')) {
      continuation=clean.slice(0,-1)+' ';
      continue;
    }
    continuation='';
    if (!clean) continue;
    const [kind,...args]=clean.split(/\s+/);
    if (kind==='v') {
      validFile(args.length>=3 && args.length<=8 && vertices.length<1500000);
      vertices.push(args.slice(0,3).map(number));
    } else if (kind==='f') {
      validFile(args.length<=512,tooComplex);
      const face=args.map(token=>{
        validFile(/^-?\d+(?:\/(?:-?\d+)?(?:\/-?\d+)?)?$/.test(token));
        const id=Number(token.split('/',1)[0]);
        const i=id<0 ? vertices.length+id : id-1;
        validFile(id && vertices[i]);
        return vertices[i];
      });
      polygon(mesh,face);
    }
    // Material paths, image paths, scripts and other directives are inert.
  }
  validFile(!continuation);
  return mesh.finish({assumedUnits:true,vertices:vertices.length});
}
