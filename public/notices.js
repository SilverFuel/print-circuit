// Alert preferences affect attention cues, never the printer's reported state.
(() => {
  'use strict';
  const categories = {
    failed:'Failed prints', paused:'Paused prints', fault:'Errors during a print',
    advisory:'Printer notices while idle or finished'
  };
  const defaults = {enabled:true,top:true,bottom:true,animate:true,flags:true,failed:true,paused:true,fault:true,advisory:false,
    glow:true,desktop_failed:true,desktop_paused:true,desktop_fault:true};
  function kind(d) {
    if(d.connection!=='live')return '';
    if(d.state==='failed'||d.state==='paused')return d.state;
    if(!d.fault)return '';
    return ['printing','preparing'].includes(d.state)?'fault':'advisory';
  }
  function preferences(sample){
    const key=sample?'pc-sample-notices':'pc-notices';
    const settings={...defaults};
    const muted=new Set();
    const dismissed=new Map();
    function read(){
      try{
        const stored=JSON.parse(localStorage.getItem(key));
        muted.clear();
        if(Array.isArray(stored?.muted))for(const id of stored.muted)if(typeof id==='string')muted.add(id);
        for(const name of Object.keys(defaults)){
          settings[name]=typeof stored?.[name]==='boolean'?stored[name]:defaults[name];
        }
      }catch{ /* Preferences remain available for this session. */ }
    }
    read();
    function save(){
      try{localStorage.setItem(key,JSON.stringify({...settings,muted:[...muted]}));}catch{}
    }
    function allowPrinter(id,on){
      if(on)muted.delete(id);else muted.add(id);
      save();
    }
    function set(name,on){
      if(!Object.hasOwn(defaults,name))return;
      settings[name]=!!on;
      save();
    }
    const allowed=d=>settings.enabled&&!muted.has(d.id)&&!!settings[kind(d)]&&!dismissed.has(d.id);
    const desktop=d=>allowed(d)&&!!settings['desktop_'+kind(d)];
    const signature=d=>JSON.stringify([kind(d),d.job,d.fault,d.faultDetail]);
    function dismiss(devices){
      for(const d of devices)if(kind(d))dismissed.set(d.id,signature(d));
    }
    function observe(devices){
      for(const d of devices){
        if(!dismissed.has(d.id)||d.connection!=='live')continue;
        if(d.state==='unknown'&&!d.fault)continue;
        if(dismissed.get(d.id)!==signature(d))dismissed.delete(d.id);
      }
    }
    return {key,settings,set,read,allowed,desktop,allowPrinter,muted,dismiss,observe,clear:()=>dismissed.clear(),count:()=>dismissed.size};
  }
  window.CircuitNotices={categories,kind,live:preferences(false),sample:preferences(true)};
})();
