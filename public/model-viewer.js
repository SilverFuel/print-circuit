// One interactive viewer per open record. Draw only when the camera or
// viewport changes. The worker has already parsed the owner's original.
(() => {
  'use strict';
  const clamp=(x,min,max)=>Math.min(max,Math.max(min,x));
  const tools={
    minus:'M5 12h14',plus:'M5 12h14M12 5v14',
    fit:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5 M8 12h8M12 8v8',
    wire:'M12 2 2 20h20ZM12 2v12M2 20l10-6 10 6',
    expand:'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
    shrink:'M10 4v6H4m16 0h-6V4m0 16v-6h6M4 14h6v6'
  };
  function icon(name) {
    return '<svg width="19" height="19" viewBox="0 0 24 24" stroke-width="1.7" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+tools[name]+'"/></svg>';
  }

  // Thousands of full-screen overlapping faces can tie up a GPU even on
  // small files. Bound total face area and span in model units, independent
  // of camera angle. Extreme cases use the budgeted software renderer.
  function excessiveOverdraw({data:a,mode,radius}) {
    if (mode==='points') return false;
    const mesh=mode==='mesh';
    let span=100000*radius,area=160*radius*radius;
    for (let i=0;i<a.length;i+=mesh?9:6) {
      const x=a[i],y=a[i+1],z=a[i+2];
      const dx=a[i+3]-x,dy=a[i+4]-y,dz=a[i+5]-z;
      span-=Math.abs(dx)+Math.abs(dy)+Math.abs(dz);
      if (mesh) {
        const u=a[i+6]-x,v=a[i+7]-y,w=a[i+8]-z;
        span-=Math.abs(u)+Math.abs(v)+Math.abs(w);
        area-=Math.abs(dy*w-dz*v)+Math.abs(dz*u-dx*w)+Math.abs(dx*v-dy*u);
      }
      if (area<0 || span<0) return true;
    }
    return false;
  }

  // Dense previews use the GPU when available. Derive normals in camera
  // space so materials and normals in the file are never trusted.
  function accelerated(canvas,model) {
    const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:true});
    if (!gl) return null;
    const program=gl.createProgram();
    function add(kind,source) {
      const shader=gl.createShader(kind);
      gl.shaderSource(shader,'#version 300 es\nprecision highp float;\n'+source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error('Shader unavailable');
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    add(gl.VERTEX_SHADER,
      'in vec3 position; uniform mat3 camera; uniform vec3 center; uniform vec3 scale; uniform vec2 offset;'+
      'out vec3 point; out vec3 bary; void main(){point=camera*(position-center);'+
      'gl_Position=vec4(point*scale+vec3(offset,0.),1.); gl_PointSize=4.;'+
      'int j=gl_VertexID%3; bary=vec3(j==0?1.:0.,j==1?1.:0.,j==2?1.:0.);}');
    add(gl.FRAGMENT_SHADER,
      'in vec3 point; in vec3 bary; out vec4 pixel; uniform vec3 tone; uniform int style; uniform float radius;'+
      'void main(){if(style!=0){'+
      'if(style==2){vec3 edge=smoothstep(vec3(0.),fwidth(bary)*1.15,bary);'+
      'if(min(edge.x,min(edge.y,edge.z))>.6) discard;}'+
      'pixel=vec4(tone*clamp(1.+point.z*.35/radius,.54,1.18),1.);return;}'+
      'vec3 n=normalize(cross(dFdx(point),dFdy(point)));if(n.z<0.)n=-n;'+
      'float key=max(0.,dot(n,vec3(-.54,.75,.38))); float rim=max(0.,dot(n,vec3(.81,.50,-.24)));'+
      'float glint=pow(max(0.,dot(n,vec3(-.325,.452,.828))),22.);'+
      'pixel=vec4(tone*(.42+.64*key+.23*rim+.06*n.z)+vec3(.114*glint+.102*rim*rim*rim)+vec3(0.,0.,.024*(1.-key)),1.);}');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error('Program unavailable');
    gl.useProgram(program);
    const buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,model.data,gl.STATIC_DRAW);
    if (gl.getError()!==gl.NO_ERROR) throw Error('Buffer unavailable');
    const at=gl.getAttribLocation(program,'position');
    gl.vertexAttribPointer(at,3,gl.FLOAT,false,0,0);
    gl.enableVertexAttribArray(at);
    const uniform=name=>gl.getUniformLocation(program,name);
    const tone=uniform('tone');
    const color=rgb=>gl.uniform3f(tone,rgb[0]/255,rgb[1]/255,rgb[2]/255);
    color(model.color);
    gl.uniform1f(uniform('radius'),model.radius);
    gl.enable(gl.DEPTH_TEST);
    const mode=model.mode==='mesh'?gl.TRIANGLES:model.mode==='points'?gl.POINTS:gl.LINES;
    function draw(w,h,state) {
      const {right:r,up:u,eye:d,center,scale,x,y}=window.CircuitSurface.camera(model,w,h,state);
      gl.viewport(0,0,w,h);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(uniform('camera'),false,[r[0],u[0],d[0],r[1],u[1],d[1],r[2],u[2],d[2]]);
      gl.uniform3fv(uniform('center'),center);
      gl.uniform3f(uniform('scale'),scale*2/w,scale*2/h,-1/(model.radius*3));
      gl.uniform2f(uniform('offset'),x*2/w-1,1-y*2/h);
      gl.uniform1i(uniform('style'),mode===gl.TRIANGLES?(state.wire?2:0):1);
      const layer=model.layer;
      if (!layer) return gl.drawArrays(mode,0,model.data.length/3);
      // Reuse the full path buffer. One segment is two vertices.
      const start=2*(layer.first+layer.prior), count=model.data.length/3-2*layer.prior;
      gl.drawArrays(mode,start,count);
      // Many mobile GPUs support only one-pixel lines. Give the active
      // contour the software renderer's stroke on high-density displays.
      if (w>1.5*canvas.clientWidth && count<=90000) {
        for (const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          gl.viewport(dx,dy,w,h);
          gl.drawArrays(mode,start,count);
        }
        gl.viewport(0,0,w,h);
      }
      if (layer.prior) {
        color(layer.muted);
        gl.drawArrays(mode,2*layer.first,2*layer.prior);
        color(model.color);
      }
    }
    return {draw,release(){
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }};
  }

  function mount(stage,data,info,tone) {
    const surface=window.CircuitSurface;
    const model=surface.scene(data,info.mode,tone);
    let state=surface.initial();
    const button=(id,label,attrs='')=>'<button type="button" data-camera="'+id+'" aria-label="'+label+'" title="'+label+'" '+attrs+'>'+icon(id)+'</button>';
    stage.innerHTML='<div class="mv-window"><canvas tabindex="0" aria-label="Interactive 3D preview. Use the arrows to rotate, Shift and arrows to pan, plus and minus to zoom, zero to fit, and Home to reset."></canvas>'+
      '<div class="mv-overlay"><select aria-label="View angle">'+
      '<option value="iso">Isometric</option><option value="top">Top</option><option value="front">Front</option><option value="right">Right</option><option value="free" disabled>Free view</option></select>'+
      button('expand','Expand preview','aria-pressed="false"')+'</div>'+
      '<div class="mv-foot"><span class="mv-scale"></span><span class="mv-actions">'+
      (info.mode==='mesh'?button('wire','Wireframe','aria-pressed="false"'):'')+
      button('minus','Zoom out')+button('plus','Zoom in')+button('fit','Fit model')+'</span></div></div>'+
      '<p class="mv-hint">Drag to orbit · Pinch or scroll to zoom · Shift-drag or use two fingers to pan</p>';
    const find=s=>stage.querySelector(s);
    if (info.approximation) {
      // Keep the level of fidelity visible even when the facts panel is
      // off screen on a phone or hidden by the expanded preview.
      const notice=document.createElement('strong');
      notice.textContent=info.approximation;
      find('.mv-hint').prepend(notice);
    }
    const angle=find('select'), scale=find('.mv-scale'), viewport=find('.mv-window'), dialog=stage.closest('dialog');
    let canvas=find('canvas'), gpu, frame, timer, disposed=false;
    const pointers=new Map(), events=new AbortController();
    const on=(el,type,handler,options={})=>el.addEventListener(type,handler,{...options,signal:events.signal});
    if (data.length>54000 && !excessiveOverdraw(model)) {
      try { gpu=accelerated(canvas,model); } catch { gpu=null; }
      if (!gpu) {
        const fresh=canvas.cloneNode();
        canvas.replaceWith(fresh);
        canvas=fresh;
      }
    }
    function draw(quick=false) {
      if (disposed || !stage.isConnected) return;
      const width=viewport.clientWidth,height=viewport.clientHeight;
      if (!width || !height) return;
      const factor=Math.min(devicePixelRatio||1,gpu ? 2 : quick ? .8 : 1.6,Math.sqrt((gpu?2600000:1100000)/(width*height)));
      const w=Math.max(1,Math.round(width*factor)),h=Math.max(1,Math.round(height*factor));
      state.inset=58*factor;
      if (canvas.width!==w || canvas.height!==h) {canvas.width=w; canvas.height=h;}
      let limited=false;
      if (gpu) gpu.draw(w,h,state);
      else {
        const result=surface.raster(model,w,h,state,quick);
        canvas.getContext('2d').putImageData(new ImageData(result.rgb,w,h),0,0);
        limited=!quick && result.limited;
      }
      scale.textContent=Math.round(state.zoom*100)+'%'+(limited?' · Reduced':'');
    }
    function render(fast=false) {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame=requestAnimationFrame(()=>draw(fast));
      if (fast && !gpu) timer=setTimeout(()=>render(),120);
    }
    function fit() {
      // Recalculate the silhouette without losing the user's chosen angle.
      Object.assign(state,{zoom:1,dx:0,dy:0,fit:null});
      render();
    }
    function reset(preset='iso') {
      const wire=state.wire;
      state=surface.initial();
      state.wire=wire;
      if (preset==='top') {state.yaw=0;state.pitch=Math.PI/2;}
      if (preset==='front') {state.yaw=0;state.pitch=0;}
      if (preset==='right') {state.yaw=Math.PI/2;state.pitch=0;}
      angle.value=preset;
      render();
    }
    function orbit(x,y) {
      state.yaw+=x;
      state.pitch=clamp(state.pitch+y,-Math.PI/2,Math.PI/2);
      angle.value='free';
    }
    function move(x,y) {
      const limit=.4*Math.max(1,state.zoom);
      state.dx=clamp(x,-limit,limit);
      state.dy=clamp(y,-limit,limit);
    }
    function pan(dx,dy) {
      move(state.dx+dx/canvas.clientWidth,state.dy+dy/canvas.clientHeight);
    }
    function zoom(factor,x=0,y=0) {
      const old=state.zoom;
      state.zoom=clamp(old*factor,.25,8);
      const ratio=state.zoom/old;
      move(x+(state.dx-x)*ratio,y+(state.dy-y)*ratio);
    }
    function zoomAt(factor,x,y) {
      const rect=canvas.getBoundingClientRect();
      zoom(factor,(x-rect.left)/rect.width-.5,(y-rect.top)/rect.height-.5);
    }
    const blocked=[];
    let beforeExpand;
    function unblock() {
      for (const node of blocked.splice(0)) node.inert=false;
      dialog.classList.remove('mv-open');
      stage.classList.remove('mv-full');
      for (const attr of ['role','aria-label','aria-modal']) stage.removeAttribute(attr);
    }
    function expand(toggle) {
      const control=find('[data-camera=expand]');
      const label=toggle?'Shrink preview':'Expand preview';
      control.innerHTML=icon(toggle?'shrink':'expand');
      control.title=label;
      control.setAttribute('aria-label',label);
      control.setAttribute('aria-pressed',String(toggle));
      if (toggle) {
        beforeExpand=dialog.scrollTop;
        // Only the viewer should accept focus while it covers the Workshop.
        // Leave any previously inert siblings in their original state.
        for (let child=stage;child!==dialog;child=child.parentElement) {
          for (const node of child.parentElement.children) if (node!==child && !node.inert) {
            node.inert=true;
            blocked.push(node);
          }
        }
        stage.setAttribute('role','dialog');
        stage.setAttribute('aria-label','Expanded model preview');
        stage.setAttribute('aria-modal','true');
        stage.classList.add('mv-full');
        dialog.classList.add('mv-open');
        canvas.focus({preventScroll:true});
      } else {
        unblock();
        dialog.scrollTop=beforeExpand;
        control.focus({preventScroll:true});
      }
      render();
    }
    on(dialog,'keydown',e=>{
      if (e.key!=='Tab' || e.metaKey || e.altKey || e.ctrlKey || !stage.classList.contains('mv-full')) return;
      const controls=[...stage.querySelectorAll('canvas,select,input:not(:disabled),button:not(:disabled)')];
      const current=controls.indexOf(document.activeElement);
      const target=current<0 ? 0 : (current+(e.shiftKey?-1:1)+controls.length)%controls.length;
      e.preventDefault();
      controls[target].focus({preventScroll:true});
    });
    on(stage,'click',e=>{
      const b=e.target.closest('[data-camera]');
      if (!b) return;
      switch (b.dataset.camera) {
        case 'wire': state.wire=!state.wire;b.setAttribute('aria-pressed',String(state.wire));break;
        case 'fit': return fit();
        case 'plus': zoom(1.24);break;
        case 'minus': zoom(1/1.24);break;
        case 'expand': expand(!stage.classList.contains('mv-full')); break;
      }
      render();
    });
    on(angle,'change',()=>reset(angle.value));
    on(viewport,'keydown',e=>{
      if (e.target!==canvas || e.altKey || e.metaKey || e.ctrlKey) return;
      switch (e.key) {
        case 'ArrowLeft': e.shiftKey ? pan(-24,0) : orbit(-.16,0);break;
        case 'ArrowRight': e.shiftKey ? pan(24,0) : orbit(.16,0);break;
        case 'ArrowUp': e.shiftKey ? pan(0,-24) : orbit(0,.16);break;
        case 'ArrowDown': e.shiftKey ? pan(0,24) : orbit(0,-.16);break;
        case '+':case '=': zoom(1.2);break;
        case '-': zoom(1/1.2);break;
        case '0':fit();break;
        case 'Home':reset();break;
        default:return;
      }
      e.preventDefault();
      render();
    });
    on(viewport,'dblclick',e=>{if(e.target===canvas) fit();});
    on(viewport,'wheel',e=>{
      if (e.target!==canvas) return;
      e.preventDefault();
      zoomAt(Math.exp(-clamp(e.deltaY*(e.deltaMode?16:1),-200,200)*.002),e.clientX,e.clientY);
      render(true);
    },{passive:false});
    on(viewport,'pointerdown',e=>{
      if (e.target!==canvas || pointers.size>=2) return;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,[e.clientX,e.clientY]);
    });
    on(viewport,'pointermove',e=>{
      const p=pointers.get(e.pointerId);
      if (!p) return;
      const dx=e.clientX-p[0],dy=e.clientY-p[1];
      if (pointers.size===2) {
        const q=[...pointers.values()].find(v=>v!==p);
        const before=Math.hypot(p[0]-q[0],p[1]-q[1]);
        if (before>3) zoomAt(Math.hypot(e.clientX-q[0],e.clientY-q[1])/before,(p[0]+q[0])/2,(p[1]+q[1])/2);
        pan(dx/2,dy/2);
      } else if (e.shiftKey || (e.buttons&6)) pan(dx,dy);
      else orbit(-dx*.011,dy*.011);
      pointers.set(e.pointerId,[e.clientX,e.clientY]);
      render(true);
    });
    for (const event of ['pointerup','pointercancel','lostpointercapture'])
      on(viewport,event,e=>{if (pointers.delete(e.pointerId)) render();});
    on(viewport,'contextmenu',e=>{if (e.target===canvas) e.preventDefault();});
    const watcher=new ResizeObserver(()=>render());
    watcher.observe(viewport);
    on(dialog,'cancel',event=>{
      if (stage.classList.contains('mv-full')) {event.preventDefault();expand(false);}
    });
    on(viewport,'webglcontextlost',e=>{
      if (disposed || e.target!==canvas || !gpu) return;
      e.preventDefault();
      // A WebGL canvas cannot switch to 2D in place. Keep the camera and
      // controls, and replace only the rendering surface.
      const focused=document.activeElement===canvas;
      const fresh=canvas.cloneNode();
      canvas.replaceWith(fresh);
      canvas=fresh;
      gpu=null;
      pointers.clear();
      if (focused) canvas.focus({preventScroll:true});
      render();
    },{capture:true});
    // A hidden WebKit view can defer animation frames indefinitely. Draw
    // the first frame now, then schedule only camera or layout changes.
    draw();
    const dispose=()=>{
      disposed=true;
      unblock();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      events.abort();
      watcher.disconnect();
      gpu?.release();
    };
    // Layer indices are offsets into the original segment list. Changing
    // the typed-array view leaves the camera, its fit and the buffer intact.
    if (model.mode==='paths') dispose.setPathRange=(start,end,single,quick=false)=>{
      if (disposed) return;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end<=start || end*6>data.length)
        throw Error('Invalid layer range');
      const first=single?start:0;
      model.layer={first,prior:start-first,muted:[106,136,164]};
      model.data=data.subarray(first*6,end*6);
      render(quick);
    };
    return dispose;
  }
  window.CircuitViewer=Object.freeze({mount});
})();
