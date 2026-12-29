// The workshop is local to the owner's browser. Never mount it on a paired screen.
(() => {
  'use strict';
  const tabs = {plan:'Plan',rolls:'Filament',costs:'Costs',history:'History',standings:'Leaderboard',service:'Service',connections:'Connections',backup:'Backup',diagnostics:'Diagnostics'};
  const pdf = (id,page) => 'https://csm.bblcdn.com/hub/'+id+'.pdf#page='+page;
  const manuals = {
    H2C:pdf('eff78da43720461787dc8bbe5fa0372d',158),
    H3C:pdf('a266e42b98094a63b46b434c0c382725',33),
    P3C:pdf('f0306a6729a94188ac3160a8a78de859',34),
    A2L:pdf('4efdb4e04ab34111a8da112e81028430',45),
    P1P:'https://wiki.bambulab.com/en/p1/maintenance/p1p-maintenance',
    P1S:'https://wiki.bambulab.com/en/p1/maintenance/p1p-maintenance',
    X1C:'https://wiki.bambulab.com/en/x1/maintenance/basic-maintenance',
    H2S:'https://wiki.bambulab.com/en/h2'
  };
  function guides({model}) {
    const url=manuals[model];
    if (!url) return [];
    // Days are editable approximations of calendar intervals, never a conversion to hours.
    if (model==='H2C') return [
      {name:'Motion rails, rods and lead screws',days:30,url,note:'Bambu lists monthly service for 3D printing. 30 days is a reminder. Follow any earlier printer prompts.'},
      {name:'Nozzle lifting rail',days:30,url,note:'Bambu lists monthly service. 30 days is a reminder.'},
      {name:'Toolhead and nozzle cameras',days:90,url,note:'Bambu lists three months for typical use. Review the guide for high-temperature materials.'}
    ];
    const note='Choose your own interval. Follow the printer’s prompts and model guide. No fixed hour interval has been verified here.';
    const tasks=['A2L','P3C','H3C'].includes(model)?
      ['Inspect filament cutter and wipers','Check fans and camera lenses','Inspect filament tubes']:
      ['Review '+model+' maintenance'];
    return tasks.map(name=>({name,url,note}));
  }

  let current,refresh,noticeTimer;
  const store=demo=>demo?'pc-sample-':'pc-shop-';
  // Stock, an order and its outcome must change together, even at quota.
  // Read legacy keys until their first successful write. High-frequency
  // observations stay independent so polling never rewrites the inventory.
  const linked=['planner','rolls','passports','calibrations','projects'];
  const other=['costPresets','care','run-hours','service','availability','print-history','storeRegion'];
  const portable=[...linked,...other];
  function storage(sample){
    const base=store(sample);
    const active=()=>localStorage.getItem(base+'active')==='b'?base+'b-':base;
    const data=(prefix,key)=>JSON.parse(localStorage.getItem(prefix+key));
    function group(prefix){
      const value=data(prefix,'production')??{};
      if(typeof value!=='object'||Array.isArray(value))throw Error('Invalid Workshop data');
      return value;
    }
    function get(prefix,key,rows){
      if(linked.includes(key))return (rows||group(prefix))[key]??data(prefix,key);
      return data(other.includes(key)?prefix:base,key);
    }
    function commit(changes,expected={}){
      try{
        const prefix=active(), rows=group(prefix);
        if(!Object.keys(changes).every(k=>linked.includes(k)&&Array.isArray(changes[k])))return false;
        for(const [key,value] of Object.entries(expected)){
          if(!linked.includes(key))return false;
          const current=get(prefix,key,rows)??(key==='rolls'&&sample?
            window.CircuitSupplies.inventory({sample,read:(_,fallback)=>fallback}):[]);
          if(JSON.stringify(current)!==JSON.stringify(value))return false;
        }
        localStorage.setItem(prefix+'production',JSON.stringify({...rows,...changes}));
        return true;
      }catch{return false;}
    }
    // Stage a complete replacement in the inactive slot. A failed validation,
    // quota error or interrupted write leaves all current records readable.
    function clear(prefix){
      for(const key of ['production',...portable])localStorage.removeItem(prefix+key);
    }
    return {commit,read(key,fallback){
      try{return get(active(),key)??fallback;}catch{return fallback;}
    },write(key,value){
      if(linked.includes(key))return commit({[key]:value});
      try{localStorage.setItem((other.includes(key)?active():base)+key,JSON.stringify(value));return true;}
      catch{return false;}
    },exportData(){
      const prefix=active(),rows=group(prefix),result={};
      for(const key of portable)result[key]=get(prefix,key,rows);
      if(sample&&!result.rolls)result.rolls=window.CircuitSupplies.inventory({sample,read:(_,f)=>f});
      return result;
    },replaceData(records){
      const previous=active(), next=previous===base?base+'b-':base;
      try{
        clear(next);
        const rows={};
        for(const key of linked)if(Object.hasOwn(records,key))rows[key]=records[key];
        localStorage.setItem(next+'production',JSON.stringify(rows));
        for(const key of other)if(Object.hasOwn(records,key))localStorage.setItem(next+key,JSON.stringify(records[key]));
        localStorage.setItem(base+'active',next===base?'a':'b');
      }catch(error){
        clear(next);
        throw error;
      }
      try{clear(previous);}catch{ /* Inactive records are never read. */ }
    }};
  }
  function context(devices,sample,esc,message){
    return {devices,sample,esc,guides,...storage(sample),message(text){
      const n=document.getElementById('shopNotice');
      if (!n) return message(text);
      n.textContent=text;
      clearTimeout(noticeTimer);
      noticeTimer=setTimeout(()=>n.textContent='',4500);
    }};
  }
  function show(tab,ctx,dialog,closeButton){
    dialog.classList.add('workshop');
    dialog.innerHTML='<div class="dialogHead"><h2 id="modalTitle">Workshop</h2><span class="scope">'+
      (ctx.sample?'Sample data':'Saved in this browser')+'</span>'+closeButton+'</div>'+
      '<nav aria-label="Workshop tools">'+Object.entries(tabs).map(([key,label])=>
        '<button type="button" data-page="'+key+'">'+label+'</button>').join('')+
      '</nav><div id="shopNotice" role="status"></div><div id="workRoot"></div><p id="dialogError" role="alert"></p><div class="shopSupport"></div>';
    const nav=dialog.querySelector('nav');
    function open(name){
      if(!Object.hasOwn(tabs,name))return;
      nav.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.page===name)));
      const root=document.createElement('div');
      root.id='workRoot';
      dialog.querySelector('#workRoot').replaceWith(root);
      dialog.scrollTop=0;
      refresh=null;
      const page=name==='plan'?window.CircuitPlanner:['rolls','costs'].includes(name)?window.CircuitSupplies:
        name==='diagnostics'?window.CircuitDiagnostics:['connections','backup'].includes(name)?window.CircuitUtilities:window.CircuitRecords;
      if(!page){root.textContent='This tool could not load. Reopen Print Circuit from the extracted folder.';return;}
      refresh=page.mount(root,ctx,name);
      dialog.querySelector('.shopSupport').innerHTML=['rolls','diagnostics'].includes(name)?'':window.CircuitStore?.footer(ctx)||'';
    }
    current=ctx;
    nav.onclick=event=>open(event.target.dataset.page);
    dialog.addEventListener('close',()=>{
      dialog.classList.remove('workshop');
      current=refresh=null;
      dialog.replaceChildren();
    },{once:true});
    if(!dialog.open)dialog.showModal();
    open(tab);
  }
  function observe(ctx){
    // A storage or optional panel failure must never mark a live printer offline.
    const problem=()=>{
      if(!observe.warned)ctx.message('Workshop records could not update. Check browser storage.');
      observe.warned=true;
    };
    try{
      const saving=window.CircuitRecords?.observe(ctx);
      window.CircuitCare?.observe(ctx);
      if(saving?.catch)saving.catch(problem);
      if(current&&current.sample===ctx.sample){
        current.devices=ctx.devices;
        current.monitoring=ctx.monitoring;
        if(typeof refresh==='function')refresh(ctx.devices);
      }
    }catch{
      problem();
    }
  }
  window.CircuitWorkshop=Object.freeze({show,context,observe});
})();
