// Orthographic camera and depth renderer shared by the thumbnail worker,
// the offline sample and browsers without accelerated 3D.
(() => {
  'use strict';
  const palette=[[93,228,185],[110,179,255],[255,177,100],[186,161,252],[236,134,145],[167,205,234],[210,224,122],[125,201,219]];
  const initial=()=>({yaw:.61,pitch:.48,zoom:1,dx:0,dy:0,wire:false});
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  function bounds(data) {
    const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
    for (let i=0;i<data.length;i+=3) for (let k=0;k<3;k++) {
      const v=data[i+k];
      min[k]=Math.min(min[k],v);
      max[k]=Math.max(max[k],v);
    }
    const center=min.map((v,k)=>(v+max[k])/2);
    const size=max.map((v,k)=>v-min[k]);
    const radius=Math.hypot(...size)/2;
    if (!Number.isFinite(radius) || radius<=0) throw Error('Invalid bounds');
    return {center,size,radius};
  }
  // Same X, Y, Z order and scale on the host and in the preparation view.
  // Return a copy on the bed, centered at the XY origin for auto-arrangement.
  function transformed(data,{rotateX,rotateY,rotateZ,scale}) {
    const [a,b,c]=[rotateX,rotateY,rotateZ].map(deg=>deg*Math.PI/180);
    const sx=Math.sin(a),cx=Math.cos(a),sy=Math.sin(b),cy=Math.cos(b),sz=Math.sin(c),cz=Math.cos(c);
    const factor=scale/100, result=new Float32Array(data.length);
    const [ox,oy,oz]=bounds(data).center;
    for (let i=0;i<data.length;i+=3) {
      const x=data[i]-ox,y=data[i+1]-oy,z=data[i+2]-oz;
      const vy=y*cx-z*sx,vz=y*sx+z*cx,wx=x*cy+vz*sy;
      result[i]=(wx*cz-vy*sz)*factor;
      result[i+1]=(wx*sz+vy*cz)*factor;
      result[i+2]=(vz*cy-x*sy)*factor;
    }
    const {size,center:[x,y,z]}=bounds(result);
    const bottom=z-size[2]/2;
    for (let i=0;i<result.length;i+=3) {
      result[i]-=x;
      result[i+1]-=y;
      result[i+2]-=bottom;
    }
    return {geometry:result,size};
  }
  function basis({yaw,pitch}) {
    const c=Math.cos(yaw),s=Math.sin(yaw),h=Math.cos(pitch),v=Math.sin(pitch);
    return [[c,s,0],[-s*v,c*v,h],[s*h,-c*h,v]];
  }
  function scene(data,mode,tone) {
    const stride=mode==='mesh'?9:mode==='points'?3:6;
    if (data.length%stride) throw Error('Incomplete geometry');
    return {data,mode,color:palette[tone]||palette[0],...bounds(data)};
  }
  function camera(model,w,h,state) {
    const [right,up,eye]=basis(state);
    // Use the precise silhouette for fit. Preserve the same scale and
    // rotation center during a drag so a long part doesn't pulse in size.
    if (!state.fit) {
      const a=model.data, [cx,cy,cz]=model.center;
      let l=Infinity,r=-Infinity,t=-Infinity,b=Infinity;
      for (let i=0;i<a.length;i+=3) {
        const x=a[i]-cx,y=a[i+1]-cy,z=a[i+2]-cz;
        const px=x*right[0]+y*right[1],py=x*up[0]+y*up[1]+z*up[2];
        l=Math.min(l,px); r=Math.max(r,px); t=Math.max(t,py); b=Math.min(b,py);
      }
      const minimum=model.radius*.35;
      state.fit={width:Math.max(minimum,r-l),height:Math.max(minimum,t-b),
        shift:model.center.map((n,i)=>n+right[i]*(l+r)/2+up[i]*(t+b)/2)};
    }
    const fit=state.fit;
    const scale=state.zoom*Math.min(.84*w/fit.width,Math.min(.84*h,Math.max(.45*h,h-2*(state.inset||0)))/fit.height);
    return {right,up,eye,center:fit.shift,scale,x:w*(.5+state.dx),y:h*(.5+state.dy)};
  }
  function raster(model,w,h,state=initial(),quick=false) {
    const {right:u,up:v,eye:d,center,scale,x:ox,y:oy}=camera(model,w,h,state);
    const {data:a,mode,color,layer}=model;
    let lineColor=color;
    const depth=new Float32Array(w*h).fill(-Infinity);
    const rgb=new Uint8ClampedArray(w*h*4);
    const len=mode==='mesh'?9:mode==='points'?3:6;
    const stride=quick ? Math.max(1,Math.ceil(a.length/(len*90000))) : 1;
    const px=[0,0,0],py=[0,0,0],pz=[0,0,0];
    let budget=quick ? 3500000 : 32000000;
    function dot(i,z,r,g,b) {
      // Match WebGL's strict depth test for coincident paths. The current
      // layer wins ties because it was drawn before previous layers.
      if (layer ? Math.fround(z)<=depth[i] : z<depth[i]) return;
      depth[i]=z;
      const j=i*4;
      rgb[j]=r; rgb[j+1]=g; rgb[j+2]=b; rgb[j+3]=255;
    }
    function line(j,k) {
      const x=px[j],y=py[j],z=pz[j],dx=px[k]-x,dy=py[k]-y,dz=pz[k]-z;
      if ((x<0 && px[k]<0)||(x>=w && px[k]>=w)||(y<0 && py[k]<0)||(y>=h && py[k]>=h)) return;
      const n=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))));
      let first=0,last=j===k?0:n;
      // Clip a zoomed line before stepping through it. Preserve the sampling
      // positions and depth of its visible portion.
      if (dx) {
        first=Math.max(first,Math.ceil((dx>0?-x:w-x)*n/dx));
        last=Math.min(last,Math.floor((dx>0?w-x:-x)*n/dx));
      }
      if (dy) {
        first=Math.max(first,Math.ceil((dy>0?-y:h-y)*n/dy));
        last=Math.min(last,Math.floor((dy>0?h-y:-y)*n/dy));
      }
      if (first>last) return;
      const width=mode==='points'?2:mode==='mesh'?0:h>460?1:0;
      budget-=(last-first+1)*(1+4*width);
      for (let p=first;p<=last;p++) {
        const t=p/n,i=Math.floor(x+t*dx),q=Math.floor(y+t*dy);
        if (i<0||q<0||i>=w||q>=h) continue;
        const zz=z+t*dz, light=clamp(1+zz*.35,.54,1.18);
        const r=lineColor[0]*light,g=lineColor[1]*light,b=lineColor[2]*light;
        dot(q*w+i,zz,r,g,b);
        for (let m=1;m<=width;m++) {
          if (i>=m) dot(q*w+i-m,zz,r,g,b);
          if (i<w-m) dot(q*w+i+m,zz,r,g,b);
          if (q>=m) dot((q-m)*w+i,zz,r,g,b);
          if (q<h-m) dot((q+m)*w+i,zz,r,g,b);
        }
      }
    }
    for (let next=0;next<a.length && budget>0;next+=len*stride) {
      let off=next;
      if (layer) {
        // Draw the selected layer first. Even if older paths exhaust the
        // software budget, the current cut remains visible at real depth.
        off=(next+layer.prior*6)%a.length;
        lineColor=off<layer.prior*6?layer.muted:color;
      }
      for (let j=0;j<len/3;j++) {
        const i=off+3*j,x=a[i]-center[0],y=a[i+1]-center[1],z=a[i+2]-center[2];
        px[j]=ox+scale*(x*u[0]+y*u[1]);
        py[j]=oy-scale*(x*v[0]+y*v[1]+z*v[2]);
        pz[j]=(x*d[0]+y*d[1]+z*d[2])/model.radius;
      }
      if (mode==='points') { line(0,0); continue; }
      if (mode!=='mesh') { line(0,1); continue; }
      if (state.wire) { line(0,1); line(1,2); line(2,0); continue; }
      const x0=px[0],y0=py[0],z0=pz[0];
      const ax=px[1]-x0,ay=py[1]-y0,az=pz[1]-z0;
      const bx=px[2]-x0,by=py[2]-y0,bz=pz[2]-z0;
      const det=ax*by-ay*bx;
      if (Math.abs(det)<1e-8) continue;
      const left=Math.max(0,Math.ceil(Math.min(x0,px[1],px[2])-.5));
      const right=Math.min(w-1,Math.floor(Math.max(x0,px[1],px[2])-.5));
      const top=Math.max(0,Math.ceil(Math.min(y0,py[1],py[2])-.5));
      const bottom=Math.min(h-1,Math.floor(Math.max(y0,py[1],py[2])-.5));
      if (left>right || top>bottom) continue;
      // Near-edge-on slivers can cross every row without touching a single
      // pixel. Charge for scanline setup as well as the pixels we paint.
      budget-=4*(bottom-top+1);
      // A two-sided studio light keeps meshes with reversed winding legible.
      const s=model.radius*scale/det, nx=(ay*bz-az*by)*s,ny=(ax*bz-az*bx)*s;
      const inv=1/Math.sqrt(1+nx*nx+ny*ny);
      const key=Math.max(0,(-.54*nx+.75*ny+.38)*inv);
      const rim=Math.max(0,(.81*nx+.50*ny-.24)*inv);
      const gloss=Math.pow(Math.max(0,(-.325*nx+.452*ny+.828)*inv),22);
      const light=.42+.64*key+.23*rim+.06*inv;
      const glint=29*gloss+26*rim**3;
      const red=color[0]*light+glint,green=color[1]*light+glint,blue=color[2]*light+glint+6*(1-key);
      for (let y=top;y<=bottom;y++) {
        // Clip each scanline to the triangle before testing depth. This is
        // important for dense CAD fillets with long, very thin triangles.
        const yy=y+.5;
        let lo=Infinity,hi=-Infinity;
        for (let j=0;j<3;j++) {
          const k=j===2?0:j+1;
          if ((py[j]>yy)===(py[k]>yy)) continue;
          const x=px[j]+(px[k]-px[j])*(yy-py[j])/(py[k]-py[j]);
          lo=Math.min(lo,x); hi=Math.max(hi,x);
        }
        const start=Math.max(left,Math.ceil(lo-.5)),end=Math.min(right,Math.floor(hi-.5));
        if (start>end) continue;
        const from=(start+.5-x0), row=yy-y0;
        const slope=(by*az-ay*bz)/det;
        let z=z0+from*slope+row*(ax*bz-bx*az)/det;
        budget-=end-start+1;
        for (let x=start,i=y*w+start;x<=end;x++,i++,z+=slope) dot(i,z,red,green,blue);
      }
    }
    if (!quick && mode==='mesh' && !state.wire) {
      // Soft contact shading from nearby depth differences. No texture or
      // embedded image from an imported project ever reaches this renderer.
      const k=Math.max(2,Math.round(Math.min(w,h)/85));
      const steps=[-k,k,w*k,-w*k,2*k+w*2*k,-2*k-w*2*k,-2*k+w*2*k,2*k-w*2*k];
      for (let y=2*k;y<h-2*k;y++) for (let x=2*k,i=y*w+x;x<w-2*k;x++,i++) {
        const z=depth[i];
        if (z===-Infinity) continue;
        let shadow=0;
        for (const step of steps) {
          const dz=depth[i+step]-z;
          if (dz>.024 && dz<.55) shadow+=1-dz;
        }
        const gain=1-shadow*.052+.065*(.5-y/h);
        rgb[4*i]*=gain; rgb[4*i+1]*=gain; rgb[4*i+2]*=gain;
      }
    }
    return {rgb,limited:budget<=0 || stride>1};
  }
  const api=Object.freeze({palette,initial,scene,camera,raster,transformed});
  if (typeof module==='object' && module.exports) module.exports=api;
  else window.CircuitSurface=api;
})();
