// Dependency-free STEP display geometry. This is not a CAD kernel. Preserve
// the original even when only part of its topological representation is usable.
import {validFile} from './model-errors.mjs';
import {Geometry,polygon,number,decode,tooComplex} from './model-geometry.mjs';

function entities(source) {
  validFile(/^\s*ISO-10303-21\s*;/i.test(source) && /END-ISO-10303-21\s*;\s*$/i.test(source),
    'Choose a STEP Part 21 exchange file.');
  const rows=new Map();
  let text='',quoted=false,data=false,finished=false;
  // Strip comments and literal strings before looking for references. STEP
  // strings can contain semicolons, nested punctuation and doubled quotes.
  for (let i=0;i<source.length;i++) {
    const c=source[i];
    if (c==="'") {
      if (quoted && source[i+1]==="'") { i++; continue; }
      quoted=!quoted;
      // Preserve only the recognized conversion unit. A product description
      // or comment containing unit declarations must not change dimensions.
      if (quoted) text+=/^'INCH(?:ES)?'/i.test(source.slice(i,i+8)) ? "'INCH'" : '$';
    } else if (quoted) continue;
    else if (c==='/' && source[i+1]==='*') {
      i=source.indexOf('*/',i+2);
      validFile(i>=0);
      i++;
    } else if (c===';') {
      const row=text.toUpperCase();
      text='';
      if (row==='DATA' || row.startsWith('DATA(')) data=true;
      else if (data && row==='ENDSEC') { finished=true; data=false; }
      else if (data) {
        const match=/^#(\d+)=([A-Z0-9_]*)\((.*)\)$/.exec(row);
        validFile(match && !rows.has(match[1]) && rows.size<650000,tooComplex);
        rows.set(match[1],{type:match[2],body:match[3]});
      }
    } else if (c>' ') {
      validFile(text.length<8*1024*1024,tooComplex);
      text+=c;
    }
  }
  validFile(!quoted && finished && !data && rows.size);
  return rows;
}
const refs=s=>Array.from((s||'').matchAll(/#(\d+)/g),m=>m[1]);
function lengthScale(rows) {
  const mm={'$':1000,'.KILO.':1000000,'.HECTO.':100000,'.DECA.':10000,
    '.DECI.':100,'.CENTI.':10,'.MILLI.':1,'.MICRO.':.001,'.NANO.':.000001};
  const scales=new Map(), assigned=[];
  let inch=false;
  for (const [id,{type,body}] of rows) {
    if (type && !['CONVERSION_BASED_UNIT','SI_UNIT','GLOBAL_UNIT_ASSIGNED_CONTEXT'].includes(type)) continue;
    // STEP supports both individual and compound entity declarations.
    const row=type ? type+'('+body+')' : body;
    const context=/GLOBAL_UNIT_ASSIGNED_CONTEXT\(\(([\d#,]+)\)\)/.exec(row);
    if (context) assigned.push(refs(context[1]));
    const unit=/SI_UNIT\((\.\w+\.|\$),\.METRE\.\)/.exec(row);
    if (unit && Object.hasOwn(mm,unit[1])) scales.set(id,mm[unit[1]]);
    if (row.includes("CONVERSION_BASED_UNIT('INCH',")) {
      inch=true;
      scales.set(id,25.4);
    }
  }
  for (const ids of assigned) for (const id of ids) if (scales.has(id)) return scales.get(id);
  return inch ? 25.4 : scales.values().next().value;
}
const vec=(a,b)=>a.map((x,i)=>x-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
function unit(a) {
  const n=Math.hypot(...a);
  return n>1e-10 ? a.map(x=>x/n) : null;
}
function triples(body) {
  const result=[];
  for (const m of body.matchAll(/\(([-+.\dE]+),([-+.\dE]+),([-+.\dE]+)\)/g))
    result.push(m.slice(1).map(number));
  return result;
}

export function step(bytes) {
  const source=decode(bytes), rows=entities(source);
  const units=lengthScale(rows), scale=units ?? 1;
  const pointMap=new Map(), directions=new Map(), vertices=new Map(), lists=new Map();
  const scaled=point=>point.map(x=>x*scale);
  let assembly=false;
  for (const [id,{type,body}] of rows) {
    if (type==='CARTESIAN_POINT' || type==='DIRECTION') {
      const p=triples(body)[0];
      if (p && type==='CARTESIAN_POINT') pointMap.set(id,scaled(p));
      if (p && type==='DIRECTION') directions.set(id,unit(p));
    } else if (type==='VERTEX_POINT') vertices.set(id,refs(body)[0]);
    else if (type==='COORDINATES_LIST' || type==='CARTESIAN_POINT_LIST_3D') lists.set(id,triples(body).map(scaled));
    else if (type==='NEXT_ASSEMBLY_USAGE_OCCURRENCE' || body.includes('REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION')) assembly=true;
  }
  const label=assembly ? ' Assembly placements may differ.' : '';
  const done=(g,method)=>g.finish({approximation:'STEP approximation · '+method+'.'+label,assumedUnits:!units});
  const mesh=new Geometry(), wire=new Geometry('wire');
  for (const {type,body} of rows.values()) {
    if (type!=='TRIANGULATED_FACE' && type!=='TRIANGULATED_SURFACE_SET') continue;
    const points=lists.get(refs(body)[0]);
    if (!points?.length) continue;
    // Last two lists contain optional point remapping and 1-based triangles.
    const at=body.lastIndexOf(',((');
    if (at<0) continue;
    const indices=body.slice(0,at).match(/\(([\d,]*)\)$/)?.[1];
    const remap=indices ? indices.split(',').map(Number) : null;
    for (const ids of triples(body.slice(at))) {
      const face=ids.map(i=>points[(remap?remap[i-1]:i)-1]);
      validFile(face.every(Boolean));
      mesh.triangle(...face);
    }
  }
  if (mesh.size) return done(mesh,'embedded triangulation');

  function circle(curve,a,b,forward) {
    const placement=rows.get(refs(curve.body)[0]);
    if (placement?.type!=='AXIS2_PLACEMENT_3D') return null;
    const [origin,axis,ref]=placement.body.split(',').slice(1).map(v=>v.slice(1));
    const center=pointMap.get(origin), normal=directions.get(axis)||[0,0,1];
    if (!center) return null;
    // AXIS2_PLACEMENT_3D allows a reference that is not perpendicular to
    // the axis. Project it into the curve's plane before computing angles.
    const reference=directions.get(ref)||(Math.abs(normal[0])>.9999 ? [0,1,0] : [1,0,0]);
    const v=unit(cross(normal,reference));
    if (!v) return null;
    const u=unit(cross(v,normal));
    const radii=curve.body.split(',').slice(2).map(n=>number(n)*scale);
    const [rx,ry=rx]=radii;
    if (!(rx>0 && ry>0)) return null;
    const angle=p=>Math.atan2(dot(vec(p,center),v)/ry,dot(vec(p,center),u)/rx);
    const begin=angle(a);
    let sweep=angle(b)-begin;
    if (forward && sweep<=1e-9) sweep+=Math.PI*2;
    if (!forward && sweep>=-1e-9) sweep-=Math.PI*2;
    const n=Math.ceil(Math.abs(sweep)*12);
    const path=[a];
    for (let i=1;i<n;i++) {
      const t=begin+sweep*i/n;
      path.push(center.map((c,j)=>c+u[j]*rx*Math.cos(t)+v[j]*ry*Math.sin(t)));
    }
    path.push(b);
    return path;
  }
  const edges=new Map(), loops=[];
  let partial=false,curved=false;
  for (const [id,{type,body}] of rows) {
    if (type==='EDGE_CURVE' || type==='EDGE') {
      const [from,to,ref]=refs(body);
      const a=pointMap.get(vertices.get(from)), b=pointMap.get(vertices.get(to));
      if (!a || !b) { partial=true; continue; }
      let curve=rows.get(ref);
      for (let i=0;i<4 && ['SURFACE_CURVE','SEAM_CURVE'].includes(curve?.type);i++)
        curve=rows.get(refs(curve.body)[0]);
      let path;
      if (curve?.type==='CIRCLE' || curve?.type==='ELLIPSE') path=circle(curve,a,b,body.endsWith('.T.'));
      if (!path && curve?.type!=='LINE' && type!=='EDGE') {
        partial=true;
        if (curve?.type.includes('B_SPLINE') || curve?.body.includes('B_SPLINE_CURVE(')) {
          const controls=refs(curve.body).map(k=>pointMap.get(k)).filter(Boolean);
          if (!body.endsWith('.T.')) controls.reverse();
          path=[a,...controls,b];
        }
      }
      path ||= [a,b];
      for (let i=1;i<path.length;i++) wire.line(path[i-1],path[i]);
      edges.set(id,path);
    } else if (type==='POLY_LOOP') {
      const path=refs(body).map(k=>pointMap.get(k));
      if (path.length<3 || !path.every(Boolean)) { partial=true; continue; }
      for (let i=0;i<path.length;i++) wire.line(path.at(i-1),path[i]);
      loops.push(path);
    } else if (type==='POLYLINE') {
      const path=refs(body).map(k=>pointMap.get(k));
      for (let i=1;i<path.length;i++) if (path[i-1] && path[i]) wire.line(path[i-1],path[i]);
    } else if (['ADVANCED_FACE','FACE_SURFACE','FACE'].includes(type)) {
      const bounds=refs(body);
      if (type!=='FACE' && rows.get(bounds.pop())?.type!=='PLANE') curved=true;
      if (bounds.length>1) partial=true; // Never cap a face across a known hole.
    }
  }
  // Triangulate simple planar faces only. Complex surfaces, trims and holes
  // are more faithfully described by their boundary curves than filled caps.
  if (!curved && !partial) {
    for (const {type,body} of rows.values()) {
      if (type!=='EDGE_LOOP') continue;
      const face=[];
      let last;
      for (const id of refs(body)) {
        const edge=rows.get(id);
        const line=edge?.type==='ORIENTED_EDGE' ? edges.get(refs(edge.body).at(-1)) : edges.get(id);
        if (!line || face.length+line.length>514) { partial=true; break; }
        const path=edge.body.endsWith('.F.') && edge.type==='ORIENTED_EDGE' ? line.slice().reverse() : line;
        if (last && Math.hypot(...vec(last,path[0]))>1e-5) { partial=true; break; }
        face.push(...path.slice(0,-1));
        last=path.at(-1);
      }
      if (face.length<3 || Math.hypot(...vec(last,face[0]))>1e-5) partial=true;
      else loops.push(face);
    }
    if (!partial && loops.length) {
      try {
        for (const face of loops) polygon(mesh,face);
        return done(mesh,'planar faces');
      } catch { /* An ambiguous polygon is still useful as wire geometry. */ }
    }
  }
  if (wire.size) return done(wire,partial ? 'edge and control lines only' : 'boundary curves only');
  const points=new Geometry('points');
  const pool=vertices.size ? [...vertices.values()].map(id=>pointMap.get(id)).filter(Boolean) : pointMap.values();
  for (const point of pool) points.vertex(point);
  for (const list of lists.values()) for (const point of list) points.vertex(point);
  return done(points,'reference points only, surfaces unavailable');
}
