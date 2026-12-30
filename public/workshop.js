// Workshop starts browser-local. The owner can move six linked sections
// to the library host. Never mount either view on a paired screen.
(() => {
  'use strict';
  const tabs = {plan:'Plan',models:'Models',rolls:'Filament',costs:'Costs',history:'History',standings:'Leaderboard',service:'Service',connections:'Connections',backup:'Backup',diagnostics:'Diagnostics'};
  const shortcuts = {plan:'list',models:'cube',rolls:'spool',costs:'cost'};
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
  // Only a direct owner receives a shared-storage token. The original
  // browser slots and high-frequency observations stay on this device.
  const sections=[...linked,'costPresets'];
  let cache={};
  function attach(ctx,instance,token,active){
    if(ctx.sample||!ctx.library)return;
    if(cache.instance!==instance)cache={instance};
    ctx.active=active;
    ctx.instance=instance;
    ctx.shared=!!(token||cache.snapshot);
    ctx.token=token;
    const local=ctx.read;
    ctx.read=(key,fallback)=>{
      if(ctx.shared&&sections.includes(key))return cache.snapshot?.records[key]??fallback;
      return local(key,fallback);
    };
    ctx.productionSource=()=>{
      const original=ctx.exportData();
      window.CircuitUtilities.validate({format:'Print Circuit Workshop',version:1,scope:'owner',saved:Date.now(),records:original},ctx);
      return {scope:'owner',records:Object.fromEntries(sections.map(k=>[k,original[k]??[]]))};
    };
    ctx.acceptProduction=snapshot=>{
      if(!active()||cache.instance!==instance||!snapshot?.enabled)return;
      if(!cache.snapshot||cache.snapshot.revision<=snapshot.revision)cache.snapshot=snapshot;
      ctx.shared=true;
    };
  }
  function sync(ctx) {
    if(!ctx.shared||!ctx.active()||!ctx.token||ctx.token===cache.loaded||cache.loading)return;
    const slot=cache;
    slot.loading=true;
    ctx.library('production-workshop').then(state=>{
      if(slot!==cache||!state.enabled)return;
      ctx.acceptProduction(state);
      slot.loaded=ctx.token;
      current?.checkProduction?.(state);
    }).catch(()=>{ /* Keep the current form. Its revision is checked on every write. */ })
      .finally(()=>{slot.loading=false;});
  }
  function sharedView(ctx,name,root,initial,changed) {
    let snapshot=initial,writing=false;
    const view=Object.create(ctx);
    const orderHolds=()=>snapshot.reservations.map(r=>({rollId:r.rollId,grams:r.grams,items:[{state:'queued'}]}));
    view.read=(key,fallback)=>{
      if(!sections.includes(key))return ctx.read(key,fallback);
      if(key==='planner'&&['rolls','costs'].includes(name))return snapshot.records.planner.concat(orderHolds());
      return snapshot.records[key];
    };
    Object.defineProperties(view,{
      reservations:{get:()=>snapshot.reservations},stockHolds:{get:orderHolds},
      entries:{get:()=>snapshot.entries},revision:{get:()=>snapshot.revision},
      sharedRecords:{get:()=>snapshot.records}
    });
    view.commit=async(changes,expected={})=>{
      if(writing||!root.isConnected||!ctx.active())return false;
      for(const [key,rows] of Object.entries(expected)){
        if(JSON.stringify(view.read(key,[]))!==JSON.stringify(rows))return false;
      }
      writing=true;
      root.setAttribute('aria-busy','true');
      try{
        snapshot=await ctx.library('production-update',{revision:snapshot.revision,changes});
        ctx.acceptProduction(snapshot);
        if(root.isConnected)changed(snapshot);
        return root.isConnected;
      }catch(error){
        if(root.isConnected)ctx.message(error.message);
        return false;
      }finally{writing=false;root.removeAttribute('aria-busy');}
    };
    view.write=(key,value)=>sections.includes(key)?view.commit({[key]:value}):ctx.write(key,value);
    return view;
  }
  function show(tab,ctx,dialog,closeButton){
    const icon=ctx.icon||(()=>'');
    const button=key=>'<button type="button" data-page="'+key+'">'+
      (shortcuts[key]?icon(shortcuts[key],21):'')+tabs[key]+'</button>';
    dialog.classList.add('workshop');
    dialog.innerHTML='<div class="dialogHead"><h2 id="modalTitle">Workshop</h2><span class="scope"></span>'+closeButton+'</div>'+
      '<nav aria-label="Workshop tools">'+Object.keys(shortcuts).map(button).join('')+
      '<button class="shopMore" type="button" aria-expanded="false" aria-controls="shopExtra">'+icon('grid',21)+'More</button>'+
      '<div id="shopExtra">'+Object.keys(tabs).filter(key=>!shortcuts[key]).map(button).join('')+'</div>'+
      '</nav><div id="shopNotice" role="status"></div><div class="shopBridge" hidden></div><div id="workRoot"></div><p id="dialogError" role="alert"></p><div class="shopSupport"></div>';
    const nav=dialog.querySelector('nav');
    const more=nav.querySelector('.shopMore'),extra=nav.querySelector('#shopExtra');
    function expand(show){
      more.setAttribute('aria-expanded',String(show));
      if(show)extra.querySelector('button').focus({preventScroll:true});
      else if(extra.contains(document.activeElement)&&more.offsetWidth)more.focus({preventScroll:true});
    }
    function cancel(event){
      if(more.offsetWidth&&more.getAttribute('aria-expanded')==='true'){
        event.preventDefault();
        expand(false);
      }
    }
    function outside(event){
      // WebKit focuses the dialog itself between touch-down and the click
      // on a button. Hiding the button here would swallow that tap.
      if(event.type==='focusin'&&event.target===dialog)return;
      if(!nav.contains(event.target)&&more.getAttribute('aria-expanded')==='true')expand(false);
    }
    function release(){
      refresh?.dispose?.();
      refresh=null;
    }
    const bridge=dialog.querySelector('.shopBridge');
    const sharedPages=['plan','rolls','costs','history','standings','service','backup'];
    ctx.openWorkshop=open;
    async function open(name,production){
      if(!Object.hasOwn(tabs,name))return;
      expand(false);
      more.classList.toggle('selected',!shortcuts[name]);
      nav.querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.page===name)));
      dialog.querySelector('.scope').textContent=ctx.sample?'Sample data':name==='models'?'On this computer':'Saved in this browser';
      const root=document.createElement('div');
      root.id='workRoot';
      release();
      dialog.querySelector('#workRoot').replaceWith(root);
      dialog.scrollTop=0;
      dialog.querySelector('.shopSupport').replaceChildren();
      bridge.hidden=true;
      bridge.replaceChildren();
      ctx.checkProduction=null;
      let view=ctx;
      if(ctx.library&&!ctx.sample&&sharedPages.includes(name)){
        function showBridge(state,stale=false) {
          const count=state?.reservations.length;
          const message=stale?'Workshop changed in another view. Refresh before saving.':
            state?(name==='backup'?'Original browser records and shared production have separate backups.':
              (count===1?'1 active run':count+' active runs')+' · Shared on the host'):
              'Plan from a sliced model and track material, costs and quality.';
          bridge.hidden=false;
          bridge.innerHTML='<div><b>Production</b><span>'+message+'</span></div><div>'+
            (stale?'<button type="button" class="btn" data-shop-refresh>Refresh</button>':'')+
            '<button type="button" class="btn" data-shop-production>Open production</button></div>';
          bridge.querySelector('[data-shop-production]').onclick=()=>open('models',{});
          const reload=bridge.querySelector('[data-shop-refresh]');
          if(reload)reload.onclick=()=>open(name);
        }
        if(ctx.shared){
          dialog.querySelector('.scope').textContent=['history','standings','service','backup'].includes(name)?'Host and browser':'Shared on host';
          root.textContent='Reading Workshop…';
          try{
            const snapshot=await ctx.library('production-workshop');
            if(!root.isConnected)return;
            if(!snapshot.enabled)throw Error('Shared records are unavailable. Check the host backup before continuing.');
            ctx.acceptProduction(snapshot);
            view=sharedView(ctx,name,root,snapshot,showBridge);
            showBridge(snapshot);
          }catch(error){
            if(root.isConnected){root.textContent=error.message;showBridge(null,true);}
            return;
          }
        }else{
          showBridge(null);
          // A tab opened before opt-in must never edit the dormant copy.
          view=Object.create(ctx);
          view.commit=(data,expected)=>!ctx.shared&&ctx.commit(data,expected);
          view.write=(key,value)=>!(ctx.shared&&sections.includes(key))&&ctx.write(key,value);
        }
        ctx.checkProduction=state=>{
          if(!root.isConnected||state.revision<=(view.revision||0))return;
          ctx.shared=true;
          showBridge(state,true);
        };
      }
      const page=name==='models'?window.CircuitModels:name==='plan'?window.CircuitPlanner:['rolls','costs'].includes(name)?window.CircuitSupplies:
        name==='diagnostics'?window.CircuitDiagnostics:['connections','backup'].includes(name)?window.CircuitUtilities:window.CircuitRecords;
      if(!page){root.textContent='This tool could not load. Reopen Print Circuit from the extracted folder.';return;}
      refresh=page.mount(root,view,production?{production}:name);
      dialog.querySelector('.shopSupport').innerHTML=['rolls','models','diagnostics'].includes(name)?'':window.CircuitStore?.footer(ctx)||'';
    }
    current=ctx;
    nav.onclick=event=>{
      const target=event.target.closest('button');
      if(target===more)expand(more.getAttribute('aria-expanded')!=='true');
      else if(target)open(target.dataset.page);
    };
    dialog.addEventListener('cancel',cancel);
    dialog.addEventListener('pointerdown',outside);
    dialog.addEventListener('focusin',outside);
    dialog.addEventListener('close',()=>{
      dialog.removeEventListener('cancel',cancel);
      dialog.removeEventListener('pointerdown',outside);
      dialog.removeEventListener('focusin',outside);
      dialog.classList.remove('workshop');
      release();
      current=null;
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
      if(ctx.shared)sync(ctx);
      if(current&&current.sample===ctx.sample){
        if(ctx.shared&&current.instance===ctx.instance){
          current.shared=true;
          if(cache.snapshot)current.checkProduction?.(cache.snapshot);
        }
        current.devices=ctx.devices;
        current.monitoring=ctx.monitoring;
        if(typeof refresh==='function')refresh(ctx.devices);
      }
    }catch{
      problem();
    }
  }
  window.CircuitWorkshop=Object.freeze({show,context,observe,attach});
})();
