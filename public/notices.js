// Alert preferences affect attention cues, never the printer's reported state.
(() => {
  'use strict';
  const categories = {
    failed:'Failed prints', paused:'Paused prints', fault:'Errors during a print',
    advisory:'Printer notices while idle or finished'
  };
  const defaults = {enabled:true,top:true,bottom:true,animate:true,failed:true,paused:true,fault:true,advisory:false};
  function kind(d) {
    if(d.connection!=='live')return '';
    if(d.state==='failed'||d.state==='paused')return d.state;
    if(!d.fault)return '';
    return ['printing','preparing'].includes(d.state)?'fault':'advisory';
  }
  function preferences(sample){
    const key=sample?'pc-sample-notices':'pc-notices';
    const settings={...defaults};
    const dismissed=new Map();
    function read(){
      try{
        const stored=JSON.parse(localStorage.getItem(key));
        for(const name of Object.keys(defaults)){
          if(typeof stored?.[name]==='boolean')settings[name]=stored[name];
        }
      }catch{ /* Preferences remain available for this session. */ }
    }
    read();
    function set(name,on){
      if(!Object.hasOwn(defaults,name))return;
      settings[name]=!!on;
      try{localStorage.setItem(key,JSON.stringify(settings));}catch{}
    }
    const allowed=d=>settings.enabled&&!!settings[kind(d)]&&!dismissed.has(d.id);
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
    return {key,settings,set,read,allowed,dismiss,observe,clear:()=>dismissed.clear(),count:()=>dismissed.size};
  }
  window.CircuitNotices={categories,kind,live:preferences(false),sample:preferences(true)};
})();
