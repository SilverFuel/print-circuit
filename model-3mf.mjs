// A bounded, in-memory reader for 3MF packages. Never extract entries,
// follow URLs, load embedded artwork, or pass a project to another program.
import {crc32,inflateRawSync} from 'node:zlib';
import {Geometry,decode,number,tooComplex} from './model-geometry.mjs';
import {gcode} from './model-gcode.mjs';
import {validFile} from './model-errors.mjs';

const MiB = 1024*1024;
const badZip = 'Invalid or unsupported 3MF archive. Export a standard, unencrypted 3MF and try again.';
const zipLimit = '3MF preview limits exceeded. Export fewer plates or a smaller assembly.';
function safe(name) {
  return name && name.length<=512 && !/[\x00-\x1f\\:%?#]/u.test(name) &&
    name.replace(/\/$/,'').split('/').every(p=>p && p!=='.' && p!=='..');
}
export function archive(bytes) {
  const buf = Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16 = p=>buf.readUInt16LE(p), u32 = p=>buf.readUInt32LE(p);
  let end = buf.length-22;
  while (end>=Math.max(0,buf.length-65557) &&
    (u32(end)!==0x06054b50 || end+22+u16(end+20)!==buf.length)) end--;
  validFile(end>=0 && u32(end)===0x06054b50 && end+22+u16(end+20)===buf.length &&
    !u32(end+4) && u16(end+8)===u16(end+10),badZip);
  const count=u16(end+10), directory=u32(end+16);
  validFile(count && count<=2048 && directory+u32(end+12)===end && end-directory<=4*MiB,badZip);
  const files = new Map(), ranges=[];
  let p=directory, expanded=0;
  for (let i=0;i<count;i++) {
    validFile(p+46<=end && u32(p)===0x02014b50,badZip);
    const flags=u16(p+8), method=u16(p+10), crc=u32(p+16);
    const size=u32(p+20), output=u32(p+24), length=u16(p+28), local=u32(p+42);
    validFile(!(flags & ~0x080e) && [0,8].includes(method) && !u16(p+34) &&
      (u32(p+38)>>>28)!==10 && length && length<=1024 && p+46+length<=end,badZip);
    const raw=buf.subarray(p+46,p+46+length);
    const name=decode(raw).toLowerCase();
    validFile(safe(name) && !files.has(name),badZip);
    validFile(local+30<=directory && u32(local)===0x04034b50 && u16(local+6)===flags &&
      u16(local+8)===method && u16(local+26)===length && raw.equals(buf.subarray(local+30,local+30+length)),badZip);
    const start=local+30+length+u16(local+28);
    validFile(start+size<=directory && (method || size===output),badZip);
    const matches=at=>at+12<=directory && u32(at)===crc && u32(at+4)===size && u32(at+8)===output;
    let last=start+size;
    if (flags&8) {
      // Streaming writers put the CRC and lengths after each payload.
      // The optional marker must not be confused with a CRC of the same value.
      if (!matches(last) && last+4<=directory && u32(last)===0x08074b50) last+=4;
      validFile(matches(last),badZip);
      last+=12;
    } else validFile(matches(local+14),badZip);
    expanded+=output;
    validFile(expanded<=256*MiB && output<=128*MiB && output<=Math.max(2*MiB,size*350),zipLimit);
    ranges.push([local,last]);
    files.set(name,{start,size,output,crc,method});
    p+=46+length+u16(p+30)+u16(p+32);
  }
  validFile(p===end,badZip);
  ranges.sort((a,b)=>a[0]-b[0]);
  validFile(ranges[0][0]===0 && ranges.every((r,i)=>!i||r[0]>=ranges[i-1][1]),badZip);
  let spent=0;
  function read(name,limit=96*MiB) {
    const entry=files.get(name);
    validFile(entry,badZip);
    const {start,size,output,crc,method}=entry;
    spent+=output;
    validFile(output>0 && output<=limit && spent<=160*MiB,zipLimit);
    const raw=buf.subarray(start,start+size);
    const inflated=method && inflateRawSync(raw,{maxOutputLength:output,info:true});
    if (inflated) validFile(inflated.engine.bytesWritten===size,badZip);
    const data=inflated ? inflated.buffer : raw;
    validFile(data.length===output && crc32(data)===crc,badZip);
    return data;
  }
  return {files,read};
}

// Only consume element names and quoted attributes. Reject DTDs, entity
// declarations and broken nesting. No DOM, linked resources or expansion.
function xml(bytes,visit) {
  const text=decode(bytes), stack=[];
  const attr=/\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  let p=0,roots=0;
  while (p<text.length) {
    const start=text.indexOf('<',p);
    if (start<0) { validFile(!text.slice(p).trim()); break; }
    if (!stack.length) validFile(!text.slice(p,start).trim());
    if (text.startsWith('<!--',start) || text.startsWith('<?',start)) {
      const terminator=text[start+1]==='?'?'?>':'-->';
      const end=text.indexOf(terminator,start+2);
      validFile(end>=0);
      p=end+terminator.length;
      continue;
    }
    if (text.startsWith('<![CDATA[',start)) {
      // Description fields may contain arbitrary text, including markup.
      const end=text.indexOf(']]>',start+9);
      validFile(stack.length && end>=0);
      p=end+3;
      continue;
    }
    let end=text.indexOf('>',start+1);
    validFile(end>start && end-start<=65536 && text[start+1]!=='!');
    // A quoted attribute can legally contain '>'. Skip directly to the
    // closing quote, keeping the per-tag limit even for malformed input.
    for (let i=start+1;i<end;i++) {
      if (text[i]!=='"' && text[i]!=="'") continue;
      i=text.indexOf(text[i],i+1);
      validFile(i>=0 && i-start<=65536);
      if (i>end) {
        end=text.indexOf('>',i+1);
        validFile(end>i && end-start<=65536);
      }
    }
    let token=text.slice(start+1,end).trimEnd();
    p=end+1;
    if (token.startsWith('/')) {
      const tag=token.slice(1);
      validFile(stack.pop()===tag);
      visit(tag.split(':').at(-1),null,stack.length);
      continue;
    }
    const empty=token.endsWith('/');
    if (empty) token=token.slice(0,-1).trimEnd();
    const match=/^[A-Za-z_][\w:.-]*/.exec(token);
    validFile(match && stack.length<64);
    const name=match[0], tag=name.split(':').at(-1);
    if (!stack.length) validFile(++roots===1);
    const attrs=Object.create(null);
    let i=name.length,count=0;
    while (i<token.length) {
      attr.lastIndex=i;
      const pair=attr.exec(token);
      validFile(pair && ++count<=96 && !(pair[1] in attrs));
      const key=pair[1].endsWith(':path') ? 'path' : pair[1];
      validFile(!(key in attrs));
      attrs[key]=(pair[2]??pair[3]).replaceAll('&amp;','&');
      i=attr.lastIndex;
    }
    visit(tag,attrs,stack.length);
    if (empty) visit(tag,null,stack.length);
    else stack.push(name);
  }
  validFile(roots===1 && stack.length===0);
}

const units={micron:.001,millimeter:1,centimeter:10,inch:25.4,foot:304.8,meter:1000};
const identity=[1,0,0,0,1,0,0,0,1,0,0,0];
function transform(t,v) {
  const [x,y,z]=v;
  return [0,1,2].map(k=>x*t[k]+y*t[3+k]+z*t[6+k]+t[9+k]);
}
function index(value) {
  validFile(typeof value==='string' && /^\d{1,10}$/.test(value));
  return Number(value);
}
const meshOnly='Export one printable mesh without modifiers, sliced plates or hidden parts, then add it as a version.';
function parseModel(data,name,main,budget) {
  const objects=new Map(), build=[];
  let factor, object;
  xml(data,(tag,a,depth)=>{
    if (!a) {
      if (tag==='object') object=null;
      return;
    }
    if (budget.forSlice) {
      if (!depth && a.requiredextensions) {
        for (const key of a.requiredextensions.trim().split(/\s+/))
          validFile(a['xmlns:'+key]==='http://schemas.microsoft.com/3dmanufacturing/production/2015/06',meshOnly);
      }
      if (tag==='object') validFile(!a.type || a.type==='model',meshOnly);
      if (tag==='item') validFile(a.printable==null || ['1','true'].includes(a.printable),meshOnly);
      validFile(!['beamlattice','slicestack','volumetric'].includes(tag),meshOnly);
    }
    if (!depth) {
      validFile(tag==='model' && Object.hasOwn(units,a.unit??'millimeter'));
      factor=units[a.unit??'millimeter'];
    } else if (tag==='object') {
      const id=index(a.id);
      validFile(!object && !objects.has(id) && ++budget.objects<=20000,tooComplex);
      object={vertices:[],faces:[],parts:[]};
      objects.set(id,object);
    } else if (tag==='vertex') {
      validFile(object && ++budget.vertices<=1500000,tooComplex);
      object.vertices.push([number(a.x)*factor,number(a.y)*factor,number(a.z)*factor]);
    } else if (tag==='triangle') {
      validFile(object && ++budget.faces<=1500000,tooComplex);
      const {vertices,faces}=object;
      for (const key of ['v1','v2','v3']) {
        const i=index(a[key]);
        validFile(i<vertices.length);
        faces.push(i);
      }
    } else if (tag==='component' || tag==='item') {
      if (tag==='item' && !main) return;
      validFile(++budget.parts<=40000,tooComplex);
      const matrix=a.transform ? a.transform.trim().split(/\s+/).map(number) : identity.slice();
      validFile(matrix.length===12);
      for (let i=9;i<12;i++) matrix[i]*=factor;
      let file=name;
      if (a.path!=null) {
        file=a.path.replace(/^\//,'').toLowerCase();
        validFile(main && safe(file) && file.endsWith('.model'));
      }
      const ref={file,id:index(a.objectid),matrix};
      if (tag==='component') {
        validFile(object);
        object.parts.push(ref);
      } else build.push(ref);
    }
  });
  return {objects,build};
}

// Row-vector 3MF transform. Apply each child in object space, then its parent.
function compose(parent,local) {
  const out=[];
  for (let i=0;i<12;i+=3) for (let k=0;k<3;k++)
    out.push(local[i]*parent[k]+local[i+1]*parent[k+3]+local[i+2]*parent[k+6]+(i===9?parent[k+9]:0));
  return out;
}
function meshView(pkg,rootName,hasPlates,forSlice) {
  const mesh=new Geometry(), models=new Map(), active=new Set();
  const budget={vertices:0,faces:0,parts:0,objects:0,forSlice};
  function load(name) {
    if (!models.has(name)) {
      validFile(models.size<256,zipLimit);
      models.set(name,parseModel(pkg.read(name),name,name===rootName,budget));
    }
    return models.get(name);
  }
  let nodes=0, instances=0;
  function place(ref,parent) {
    const object=load(ref.file).objects.get(ref.id);
    validFile(object && !active.has(object),'This 3MF contains a missing or circular component.');
    validFile(active.size<32 && ++nodes<=50000,zipLimit);
    active.add(object);
    const matrix=compose(parent,ref.matrix);
    if (object.faces.length) {
      instances++;
      // A reflection reverses winding. Preserve the surface orientation
      // of each mirrored part when flattening components for Studio.
      const [a,b,c,d,e,f,g,h,i]=matrix;
      const det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
      if (forSlice) validFile(Number.isFinite(det) && det!==0,meshOnly);
      for (let k=0;k<object.faces.length;k++) {
        const index=forSlice && det<0 && k%3 ? k+(k%3===1?1:-1) : k;
        mesh.vertex(transform(matrix,object.vertices[object.faces[index]]));
      }
    }
    for (const part of object.parts) place(part,matrix);
    active.delete(object);
  }
  const root=load(rootName);
  // A sliced package may keep only an empty root model plus its plates.
  if (hasPlates && !root.build.length && !root.objects.size) return null;
  if (forSlice) validFile(root.build.length>0,meshOnly);
  if (root.build.length) for (const item of root.build) place(item,identity);
  else {
    // Some CAD exporters omit the build for a single mesh.
    validFile(root.objects.size===1);
    place({file:rootName,id:root.objects.keys().next().value,matrix:identity},identity);
  }
  return mesh.finish({instances});
}
// The project opened by Studio must reference the same local plate that
// was checked. Ordinary library imports need not have a Studio project.
function checkPlateLink(pkg) {
  let plates=0,level;
  const meta=Object.create(null);
  xml(pkg.read('metadata/model_settings.config',4*MiB),(tag,a,depth)=>{
    if (tag==='plate') {
      if (a) { validFile(++plates===1); level=depth; }
      else level=undefined;
    } else if (a && tag==='metadata' && ['plater_id','gcode_file','filament_maps'].includes(a.key) &&
        depth===level+1) {
      validFile(!Object.hasOwn(meta,a.key));
      meta[a.key]=a.value;
    }
  });
  validFile(meta.plater_id==='1' && meta.filament_maps==='1' && meta.gcode_file==='Metadata/plate_1.gcode');
}

export function plateInfo(pkg,maxPlates=Infinity,inspect) {
  const details=new Map();
  const file='metadata/slice_info.config';
  if (!pkg.files.has(file)) return details;
  if (inspect) checkPlateLink(pkg);
  let record, level, count=0;
  xml(pkg.read(file,4*MiB),(tag,a,depth)=>{
    // A generated slice may require stricter checks than a library preview.
    if (a && inspect) inspect(tag,a,!!record && depth===level+1);
    if (tag==='plate') {
      if (a) {
        validFile(!record && ++count<=maxPlates);
        record={materials:new Set(),grams:0};
        level=depth;
      }
      else if (record) {
        const plate=record.index || record.plater_id || details.size+1;
        const reported={}, fallback={};
        if (record.prediction>0 && record.prediction<=31536000) reported.seconds=record.prediction;
        if (record.weight>0 && record.weight<=1000000) reported.grams=record.weight;
        if (record.grams>0 && record.grams<=1000000) fallback.grams=+record.grams.toFixed(3);
        const material=[...record.materials].join(', ');
        if (material && material.length<=100) fallback.material=material;
        details.set(plate,{reported,fallback});
        record=null;
      }
    } else if (record && depth===level+1 && a) {
      if (tag==='metadata' && ['index','plater_id','weight','prediction'].includes(a.key))
        record[a.key]=Number(a.value);
      else if (tag==='filament') {
        // The plate's explicit totals and G-code estimates take precedence
        // over the sum of individual spools. Discard incomplete sums.
        const grams=a.used_g?.trim() ? Number(a.used_g) : NaN;
        record.grams+=grams>=0 ? grams : NaN;
        if (a.type && /^[a-z\d][a-z\d _+./-]{0,39}$/i.test(a.type) && record.materials.size<32)
          record.materials.add(a.type);
      }
    }
  });
  return details;
}
export function threeMF(bytes,sliced,forSlice=false) {
  const pkg=archive(bytes);
  if (forSlice) {
    validFile(![...pkg.files.keys()].some(name=>name.endsWith('.gcode') ||
      /(?:^|\/)slic3r[^/]*\.config$/.test(name)),meshOnly);
    const file='metadata/model_settings.config';
    let count=0;
    if (pkg.files.has(file)) xml(pkg.read(file,4*MiB),(tag,a)=>{
      if (tag==='part' && a) validFile(a.subtype==='normal_part',meshOnly);
      if (tag==='plate' && a) validFile(++count===1,meshOnly);
    });
  }
  const plates=new Map();
  let main='3d/3dmodel.model';
  if (pkg.files.has('_rels/.rels')) xml(pkg.read('_rels/.rels',MiB),(tag,a)=>{
    if (a && tag==='Relationship' && a.Type?.endsWith('/3dmodel')) {
      main=(a.Target||'').replace(/^\//,'').toLowerCase();
      validFile(a.TargetMode!=='External' && safe(main) && main.endsWith('.model'),badZip);
    }
  });
  for (const name of pkg.files.keys()) {
    const plate=/^metadata\/plate_(\d{1,6})\.gcode$/.exec(name);
    if (plate) {
      const id=Number(plate[1]);
      validFile(id && !plates.has(id) && plates.size<100,zipLimit);
      plates.set(id,name);
    }
  }
  validFile(!sliced || plates.size,'A G-code.3MF needs at least one sliced plate.');
  const views=[];
  let total=0;
  if (!sliced && pkg.files.has(main)) {
    const view=meshView(pkg,main,plates.size>0,forSlice);
    if (view) {
      total+=view.geometry.byteLength;
      views.push(view);
    }
  }
  if (plates.size) {
    const details=plateInfo(pkg);
    for (const [plate,name] of [...plates].sort(([a],[b])=>a-b)) {
      const view=gcode(pkg.read(name),plate);
      total+=view.geometry.byteLength;
      validFile(total<=64*MiB,zipLimit);
      const metadata=details.get(plate);
      view.info={...metadata?.fallback,...view.info,...metadata?.reported};
      views.push(view);
    }
  }
  validFile(views.length && views.length<=100,'Choose a 3MF with a mesh or supported sliced plates.');
  return views;
}
