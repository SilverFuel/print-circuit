// The host supplies an ordered path index. Preserve its actual Z values,
// including variable-height layers. Never infer layers from a nominal height.
(() => {
  'use strict';
  function timeline(layers,segments) {
    if (!Array.isArray(layers) || !layers.length || layers.length>segments) return null;
    let start=0;
    for (let i=0;i<layers.length;i++) {
      const row=layers[i];
      if (row?.number!==i+1 || !Number.isFinite(row.z) || row.z<=0 ||
          !Number.isInteger(row.end) || row.end<=start || row.end>segments) return null;
      start=row.end;
    }
    if (start!==segments) return null;
    return number=>{
      const {end,z}=layers[number-1];
      return {start:number===1?0:layers[number-2].end,end,z};
    };
  }

  const icon=path=>'<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
  const plate='M3 8 12 3 21 8 12 13Z';
  const height=new Intl.NumberFormat(undefined,{minimumFractionDigits:2,maximumFractionDigits:5,useGrouping:false});
  function mount(stage,geometry,info,layers) {
    if (!(geometry instanceof Float32Array) || !geometry.length || geometry.length%6 ||
        info?.mode!=='paths' || (info.count!=null && info.count!==geometry.length/6))
      throw Error('Invalid slice preview');
    const layerAt=timeline(layers,geometry.length/6);
    const root=document.createElement('div');
    root.className='sv-view';
    stage.replaceChildren(root);
    const approximation=info.approximation || 'Approximate paths reconstructed from G-code.';
    const viewer=window.CircuitViewer.mount(root,geometry,{...info,approximation},0);
    const panel=document.createElement('div');
    root.querySelector('.mv-hint').before(panel);
    if (!layerAt) {
      panel.className='sv-unavailable';
      panel.textContent='Layer boundaries unavailable. Showing all paths.';
      return viewer;
    }
    panel.className='sv-panel';
    panel.innerHTML='<div class="sv-layers" role="group" aria-label="Layer preview">'+
      '<label class="sv-layer">Layer <input class="sv-number" type="number" min="1" step="1" inputmode="numeric" aria-label="Layer number"> <span>of <b></b></span></label>'+
      '<output class="sv-z" aria-live="polite" aria-atomic="true"></output>'+
      '<div class="sv-track">'+
        '<button type="button" data-sv="prev" aria-label="Previous layer" title="Previous layer">'+icon('M15 5 8 12 15 19')+'</button>'+
        '<input class="sv-range" type="range" min="1" step="1" aria-label="Preview layer">'+
        '<button type="button" data-sv="next" aria-label="Next layer" title="Next layer">'+icon('M9 5 16 12 9 19')+'</button>'+
      '</div>'+
      '<div class="sv-modes" role="group" aria-label="Layer visibility">'+
        '<button type="button" data-sv="stack" title="Show this layer and all earlier layers">'+icon(plate+' M3 12 12 17 21 12M3 16 12 21 21 16')+'Cumulative</button>'+
        '<button type="button" data-sv="single" title="Show only the selected layer">'+icon('M3 12 12 7 21 12 12 17Z')+'Single layer</button>'+
      '</div></div>';

    const find=s=>panel.querySelector(s), action=name=>find('[data-sv='+name+']');
    const number=find('.sv-number'),range=find('.sv-range'),z=find('.sv-z');
    const previous=action('prev'),next=action('next'),stack=action('stack'),single=action('single');
    const total=layers.length, events=new AbortController();
    const on=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal});
    let current=total,isolated=false;
    find('.sv-layer b').textContent=total;
    number.max=range.max=total;
    if (total===1) {
      number.disabled=range.disabled=stack.disabled=single.disabled=true;
      find('.sv-track').hidden=find('.sv-modes').hidden=true;
    }
    function show(value,quick=false) {
      if (Number.isFinite(value)) current=Math.max(1,Math.min(total,Math.round(value)));
      const layer=layerAt(current), position='Z '+height.format(layer.z)+' mm';
      const description='Layer '+current+' of '+total+', '+position;
      if (!quick || document.activeElement!==number) number.value=current;
      range.value=current;
      range.style.setProperty('--fill',100*(current-1)/Math.max(1,total-1)+'%');
      range.setAttribute('aria-valuetext',description);
      z.textContent=position;
      z.setAttribute('aria-label',description);
      if ((current===1 && document.activeElement===previous) || (current===total && document.activeElement===next))
        range.focus({preventScroll:true});
      previous.disabled=current===1;
      next.disabled=current===total;
      stack.setAttribute('aria-pressed',String(!isolated));
      single.setAttribute('aria-pressed',String(isolated));
      viewer.setPathRange(layer.start,layer.end,isolated,quick);
    }
    on(previous,'click',()=>show(current-1));
    on(next,'click',()=>show(current+1));
    on(stack,'click',()=>{isolated=false;show(current);});
    on(single,'click',()=>{isolated=true;show(current);});
    on(range,'input',()=>show(range.valueAsNumber,true));
    on(range,'change',()=>show(range.valueAsNumber));
    on(number,'focus',()=>number.select());
    on(number,'input',()=>{
      if (number.validity.valid && Number.isInteger(number.valueAsNumber)) show(number.valueAsNumber,true);
    });
    on(number,'blur',()=>show(number.valueAsNumber));
    on(number,'keydown',event=>{
      if (event.key!=='Enter') return;
      event.preventDefault();
      show(number.valueAsNumber);
      number.select();
    });
    show(total);
    return ()=>{events.abort();viewer();};
  }
  if (typeof module==='object' && module.exports) module.exports={timeline};
  else window.CircuitSliceViewer=Object.freeze({mount});
})();
