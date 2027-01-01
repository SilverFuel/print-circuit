// Original, procedural example designs. All sample actions stay in memory.
// Never read an owner catalog or accept personal files in the sample room.
(() => {
  'use strict';
  const tau=2*Math.PI;
  function build(index,version) {
    const xyz=[];
    const quad=(a,b,c,d)=>xyz.push(...a,...b,...c,...a,...c,...d);
    const ring=(n,fn)=>Array.from({length:n},(_,i)=>fn(i*tau/n,i));
    function loft(loops) {
      for (let j=1;j<loops.length;j++) {
        const a=loops[j-1],b=loops[j];
        for (let i=0;i<a.length;i++) {
          const k=(i+1)%a.length;
          quad(a[i],a[k],b[k],b[i]);
        }
      }
    }
    const radial=(r,t,z)=>[r*Math.cos(t),r*Math.sin(t),z];
    function lathe(profile,n=72) {
      loft(profile.map(([r,z])=>ring(n,t=>radial(r,t,z))));
    }
    function box(x,y,z,w,h,d) {
      const a=[[x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z]],b=a.map(([u,v])=>[u,v,z+d]);
      loft([a,b]);
      quad(...a);
      quad(...b);
    }
    function fluted(n,radius,height,twist,amplitude,contour) {
      const slice=(v,r)=>ring(n*10,t=>radial(r+amplitude*Math.cos(n*(t+v*twist)),t,v*height));
      const layers=Array.from({length:39},(_,i)=>i/38);
      const levels=layers.map(v=>slice(v,radius*contour(v)));
      levels.push(...layers.reverse().map(v=>slice(v,radius*contour(v)-2.8)));
      loft(levels);
      lathe([[0,0],[radius*contour(0)-2,0],[radius*contour(0)-2,2],[0,2]]);
    }
    if (index===0) {
      fluted(version===1?12:20,42,70,version===1 ? .18 : .82,2.5,v=>.72+.28*v+.055*Math.sin(v*Math.PI));
    } else if (index===1) {
      const n=24*6;
      const teeth=(z,b)=>ring(n,(t,i)=>radial([40,40,45,45,45,40][i%6]-b,t,z));
      const flat=(z,r)=>ring(n,t=>radial(r,t,z));
      loft([flat(0,33),teeth(0,1),teeth(1,0),teeth(11,0),teeth(12,1),flat(12,33),flat(0,33)]);
      lathe([[8,0],[15,0],[15,17],[14,18],[8,18],[7,17],[7,1],[8,0]]);
      for (let i=0;i<6;i++) {
        const t=i*tau/6;
        const strip=z=>[[12,-4],[35,-5],[35,5],[12,4]].map(([x,y])=>
          [x*Math.cos(t)-y*Math.sin(t),x*Math.sin(t)+y*Math.cos(t),z]);
        const a=strip(2),b=strip(10);
        loft([a,b]);
        quad(...a);
        quad(...b);
      }
    } else if (index===2) {
      const arc=(x,r,i)=>[x,Math.cos(i)*r,Math.sin(i)*r+12];
      const curves=Array.from({length:65},(_,i)=>{
        const a=i*Math.PI/64;
        return [arc(-34,32,a),arc(34,32,a),arc(34,41,a),arc(-34,41,a)];
      });
      loft(curves);
      for (const y of [-41,32]) box(-34,y,0,68,9,12);
      box(-34,-55,0,68,15,6);
      box(-34,-55,6,68,5,10);
    } else if (index===3) {
      // Stacked paths so the sliced example really is a line preview.
      const levels=165;
      for (let k=0;k<levels;k++) {
        const v=k/levels;
        const loop=ring(88,t=>radial(26+14*Math.cos(v*Math.PI*.82)+3.6*Math.cos(8*t+v*2),t,v*73));
        for (let i=0;i<loop.length;i++) xyz.push(...loop.at(i-1),...loop[i]);
      }
    } else if (index===4) {
      const profile=[[9,0],[26,0],[26,2],[25,3],[19,3],[17,5],[17,22],[21,22],[22,23],[22,26],[21,27],[10,27],[9,26],[9,0]];
      lathe(profile);
      for (let i=0;i<12;i++) {
        const t=i*tau/12;
        const fin=z=>[[16,-1],[20,-1],[20,1],[16,1]].map(([x,y])=>[x*Math.cos(t)-y*Math.sin(t),x*Math.sin(t)+y*Math.cos(t),z]);
        loft([fin(3),fin(22)]);
      }
    } else if (index===5) {
      fluted(9,32,102,.44,3,v=>.66+.5*Math.sin(v*tau-.35)+.26*v);
    } else if (index===6) {
      box(-55,-36,0,110,72,3);
      for (const s of [-36,33]) box(-55,s,3,110,3,23);
      for (const x of [-55,-20,15,52]) box(x,-33,3,3,66,23);
      box(-52,-2,3,104,3,20);
    } else {
      const loops=ring(168,t=>ring(28,a=>{
        const r=24+9*Math.cos(3*t),s=r+6*Math.cos(a);
        return [s*Math.cos(2*t),s*Math.sin(2*t),10*Math.sin(3*t)+6*Math.sin(a)];
      }));
      loft([...loops,loops[0]]);
    }
    const geometry=Float32Array.from(xyz);
    const mode=index===3?'paths':'mesh';
    return {geometry,info:{mode,dimensions:window.CircuitSurface.scene(geometry,mode,0).size,count:xyz.length/(mode==='paths'?6:9),
      ...(mode==='paths'?{seconds:9300,plate:1,grams:48,printer:'P1S',material:'PLA',layerHeight:.2,approximation:'Example extrusion paths.'}:{}),
      ...(index===2?{approximation:'STEP approximation · Sample geometry only.'}:{})}};
  }
  const examples=[
    ['Helix planter','3mf',0,'Home / Planters','Home',['spiral','plant'],2],
    ['Drive gear · 24T','stl',2,'Workshop / Motion','Mechanical',['gears','prototype'],1],
    ['Arch phone stand','step',1,'Desk','Accessories',['phone','desk'],1],
    ['Petal shade','gcode.3mf',3,'Home / Lighting','Home',['lamp','spiral'],1],
    ['Ribbed coupler','stl',5,'Workshop / Motion','Mechanical',['prototype','spare'],1],
    ['Ripple vase','obj',4,'Home / Planters','Home',['spiral','decor'],1],
    ['Fastener tray','3mf',7,'Workshop / Storage','Organization',['tools','bench'],1],
    ['Trefoil knot','obj',6,'','Art',['sculpture'],1]
  ];
  function create() {
    const surfaces=new Map();
    const items=examples.map(([title,format,tone,folder,category,tags,version],i)=>{
      const modified=Date.now()-86400000*(i+1);
      const name=title.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'.'+format;
      return {id:'example-'+i,title,format,tone,folder:folder.replaceAll(' / ','/'),category,tags,version,modified,
        bytes:[1803541,671893,582708,7124730,90674,1827994,583945,731441][i],name,created:modified-86400000,
        description:i===0?'A tapered planter with a twisting ribbed wall and a wide opening.':'Fictional model for exploring the sample library.',
        favorite:[0,2,5].includes(i),archived:false,revision:1,setup:i===0?'P1S · 0.4 mm nozzle · Matte PLA':'',
        history:'First design'+(version===2?' Tighter spiral and wider rim':'')+(i===3?' P1S PLA':'')};
    });
    function view(id,n) {
      const k=id+'-'+n;
      if (!surfaces.has(k)) surfaces.set(k,build(items.findIndex(x=>x.id===id),n));
      return surfaces.get(k);
    }
    const list=filters=>window.CircuitModelQuery.search(items.map(row=>{
      const {info}=view(row.id,row.version);
      return {...row,dimensions:info.dimensions,mode:info.mode,approximate:!!info.approximation};
    }),filters);
    const detail=id=>{
      const row=items.find(x=>x.id===id);
      const versions=Array.from({length:row.version},(_,i)=>{
        const version=row.version-i;
        return {version,name:row.name,format:row.format,bytes:row.bytes-i*8000,tone:row.tone,
          views:[view(id,version).info],saved:row.modified-i*86400000,note:version===2?'Tighter spiral and wider rim':'First design'};
      });
      return {...row,versions};
    };
    return {items,list,detail,view};
  }
  window.CircuitModelSample=Object.freeze({create});
})();
