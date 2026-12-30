// Read coordinates and slicer comments as inert text. There is deliberately
// no transport, command generation, printer connection or machine simulation.
import {Geometry,lines,finite,tooComplex} from './model-geometry.mjs';
import {validFile} from './model-errors.mjs';

function estimates(source) {
  const meta = {};
  const text = source.slice(0,262144)+'\n'+source.slice(Math.max(262144,source.length-262144));
  const duration = text.match(/;\s*total estimated time\s*[:=]\s*([^;\r\n]{1,96})/i) ||
    text.match(/;\s*(?:estimated printing time(?:\s*\(normal mode\))?|model printing time)\s*[:=]\s*([^;\r\n]{1,96})/i);
  let seconds = 0;
  for (const [,n,unit] of (duration?.[1]||'').matchAll(/(\d{1,9}(?:\.\d{1,8})?)\s*([dhms])/gi))
    seconds+=Number(n)*({d:86400,h:3600,m:60,s:1})[unit.toLowerCase()];
  if (!seconds) seconds=Number(text.match(/^;\s*TIME:\s*(\d+)/im)?.[1]);
  if (seconds>0 && seconds<=31536000) meta.seconds=Math.ceil(seconds);
  const mass = text.match(/;\s*total filament (?:used|weight)\s*\[g\]\s*[:=]\s*([\d., \t]{1,180})/i) ||
    text.match(/;\s*filament (?:used|weight)\s*\[g\]\s*[:=]\s*([\d., \t]{1,180})/i);
  const grams = mass?.[1].split(',').reduce((sum,v)=>sum+Number(v),0);
  if (grams>0 && grams<=1000000) meta.grams=+grams.toFixed(3);
  const known = {printer_model:'printer',printer_settings_id:'printer',filament_type:'material',
    nozzle_diameter:'nozzle',layer_height:'layerHeight',print_settings_id:'process',filament_cost:'unitCost',
    'filament cost':'cost','total cost':'cost','total filament cost':'cost'};
  for (const line of lines(text)) {
    const match=/^;\s*([\w ]{1,48}?)\s*[:=]\s*(.{1,100})$/i.exec(line);
    if (!match || !Object.hasOwn(known,match[1].toLowerCase())) continue;
    const key=match[1].toLowerCase(), field=known[key], value=match[2].trim();
    if (!value || /[\x00-\x1f<>\u202a-\u202e\u2066-\u2069]/u.test(value)) continue;
    if (key==='filament cost') {
      // Some slicers report one value per material and a separate total.
      const costs=value.split(',').map(v=>v.trim());
      if (costs.every(v=>/^\d{1,7}(?:\.\d{1,8})?$/.test(v)))
        meta.cost ??= +costs.reduce((sum,n)=>sum+Number(n),0).toFixed(8);
    } else if (['cost','layerHeight','nozzle','unitCost'].includes(field)) {
      if (!/^\d{1,7}(?:\.\d{1,8})?$/.test(value)) continue;
      meta[field]=Number(value);
    } else meta[field] ||= value;
  }
  return meta;
}

function arc(path,start,end,words,scale,cw) {
  // XY arcs. A negative R selects the longer of the two possible sweeps.
  let x=start[0]+(words.I||0)*scale, y=start[1]+(words.J||0)*scale;
  if (!('I' in words || 'J' in words)) {
    const dx=end[0]-start[0], dy=end[1]-start[1], chord=Math.hypot(dx,dy);
    const radius=words.R*scale;
    if (!chord || !(Math.abs(radius)>=chord/2)) return path.line(start,end);
    const offset=Math.sqrt(radius*radius-chord*chord/4)/chord * (cw?-1:1) * Math.sign(radius);
    x+=dx/2-dy*offset;
    y+=dy/2+dx*offset;
  }
  const angle=Math.atan2(start[1]-y,start[0]-x), r=Math.hypot(start[0]-x,start[1]-y);
  let sweep=Math.atan2(end[1]-y,end[0]-x)-angle;
  if (cw && sweep>=0) sweep-=2*Math.PI;
  if (!cw && sweep<=0) sweep+=2*Math.PI;
  const steps=Math.max(4,Math.min(120,4*Math.ceil(Math.abs(sweep)*Math.sqrt(r+1)/2)));
  let prior=start;
  for (let i=1;i<=steps;i++) {
    const a=angle+sweep*i/steps;
    const point=i===steps ? end : [x+r*Math.cos(a),y+r*Math.sin(a),start[2]+(end[2]-start[2])*i/steps];
    path.line(prior,point);
    prior=point;
  }
}
// A fresh slice may supply a stricter layer selector. Keep processing modal
// changes and travel positions outside selected ranges, without drawing them.
export function gcode(bytes,plate=1,selector=null) {
  validFile(!bytes.includes(0));
  // Some slicers use a local codepage for comments. Command words are ASCII.
  const source=new TextDecoder().decode(bytes);
  let path=new Geometry('paths'), motion=selector ? null : new Geometry('paths'), scale=1;
  const offsets=[0,0,0];
  let pos=[0,0,0], e=0, relative=false, extruder=null, xy=true, layer=false;
  let commands=0;
  for (const raw of lines(source)) {
    if (selector && /^\s*;/.test(raw)) {
      if (selector.comment(raw,path.size/6)===false) break;
      continue;
    }
    if (!selector && !layer && /^\s*;\s*(?:CHANGE_LAYER|LAYER_CHANGE|LAYER\s*:|layer num\/total_layer_count)/i.test(raw)) {
      layer=true;
      path=new Geometry('paths');
      motion=new Geometry('paths');
    }
    if (path.size && /^\s*;\s*=*\s*machine end gcode\b/i.test(raw)) break;
    const line=raw.split(';',1)[0].replace(/\([^()]*\)/g,' ').trim().toUpperCase();
    if (!line || line.startsWith('(')) continue;
    const match=/^(?:N\d+\s*)?([GM])(\d{1,4})(?=[A-Z\s*]|$)/.exec(line);
    if (!match) continue;
    const cmd=Number(match[2]);
    if (match[1]==='M') {
      if (cmd===82 || cmd===83) extruder=cmd===83;
      continue;
    }
    if (cmd===90 || cmd===91) { relative=cmd===91; continue; }
    if (cmd===20 || cmd===21) { scale=cmd===20?25.4:1; continue; }
    if ([17,18,19].includes(cmd)) { xy=cmd===17; continue; }
    if (cmd>3 && cmd!==92) continue;
    validFile(++commands<=3500000,tooComplex);
    const words=Object.create(null);
    for (const [,key,n] of line.slice(match[0].length).split('(',1)[0].matchAll(/([XYZEIJR])\s*([+-]?(?:\d+\.?\d*|\.\d+))/g)) {
      words[key]=Number(n);
      validFile(finite(words[key]));
    }
    if (cmd===92) {
      // G92 changes the coordinate labels without moving the nozzle.
      for (let i=0;i<3;i++) if ('XYZ'[i] in words) offsets[i]=pos[i]-words['XYZ'[i]]*scale;
      if ('E' in words) e=words.E*scale;
      validFile(offsets.every(finite) && finite(e));
      continue;
    }
    const next=pos.map((v,i)=>{
      const key='XYZ'[i];
      return key in words ? words[key]*scale+(relative?v:offsets[i]) : v;
    });
    const nextE='E' in words ? words.E*scale+((extruder??relative)?e:0) : e;
    validFile(next.every(finite) && finite(nextE));
    const target=nextE>e ? path : !path.size && motion;
    if (target && (!selector || (cmd!==0 && selector.extrusion(cmd,pos,next)))) {
      if ((cmd===2 || cmd===3) && xy) arc(target,pos,next,words,scale,cmd===2);
      else target.line(pos,next);
    }
    if (path.size) motion=null;
    pos=next;
    e=nextE;
  }
  validFile(path.size || motion?.size,'No supported movement was found in this G-code.');
  return (path.size ? path : motion).finish({...estimates(source),plate,
    approximation:path.size ? 'Approximate extrusion paths. Travel, machine routines and some arc commands are omitted.' :
      'Motion only. No extrusion was identified.'});
}
