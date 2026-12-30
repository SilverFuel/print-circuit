// Offline owner tools. Nothing here contacts a printer or uploads a file.
(() => {
  'use strict';
  const object=v=>v!==null && typeof v==='object' && !Array.isArray(v);
  const text=v=>typeof v==='string' && v.length<=4096;
  const positive=v=>Number.isFinite(v)&&v>=0;
  const timestamp=v=>positive(v)&&v<=8640000000000000;
  const date=v=>text(v)&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v));
  const device=v=>text(v)&&/^(?:[a-f0-9]{18}|example\d+)$/.test(v);
  const byDevice=(obj,test)=>object(obj)&&Object.entries(obj).every(([id,r])=>device(id)&&object(r)&&test(r));
  const list=(v,test)=>Array.isArray(v)&&v.every(r=>object(r)&&test(r));
  const unique=rows=>new Set(rows.map(r=>r.id)).size===rows.length;
  const meter=r=>positive(r.reading)&&timestamp(r.timestamp);
  function service(db){
    return object(db)&&(!('meters' in db)||byDevice(db.meters,r=>meter(r)&&['Manual','Printer'].includes(r.source)&&
      (r.lower===undefined||object(r.lower)&&meter(r.lower))))&&
      (!('tasks' in db)||list(db.tasks,t=>text(t.name)&&device(t.device)&&text(t.key)&&/^[\w-]+$/.test(t.key)&&
        positive(t.every)&&t.every>0&&(t.kind==='hours'?positive(t.from):t.kind==='days'&&date(t.from))))&&
      (!('log' in db)||list(db.log,r=>device(r.device)&&text(r.name)&&date(r.date)&&text(r.note)&&
        (r.reading===null||positive(r.reading))));
  }
  const validators={
    rolls:v=>list(v,window.CircuitSupplies.valid)&&unique(v),
    planner:v=>list(v,window.CircuitStock.valid),
    projects:v=>list(v,window.CircuitProjects.valid)&&unique(v),
    passports:v=>window.CircuitPassports.valid('passports',v),
    calibrations:v=>window.CircuitPassports.valid('calibrations',v),
    service,
    costPresets:v=>list(v,r=>text(r.name)&&text(r.currency)&&/^[A-Z]{3}$/.test(r.currency)&&
      ['kg','watts','energy','machine','labor','failure','pack','profit'].every(k=>positive(r[k]))),
    storeRegion:v=>['us','ca','uk','eu','au','mx','asia'].includes(v),
    care:v=>object(v)&&Number.isSafeInteger(v.next)&&Number.isSafeInteger(v.prior)&&
      list(v.rows,r=>Number.isSafeInteger(r.number)&&device(r.device)&&text(r.label)&&text(r.title)&&
        ['fault','hms','error','state'].includes(r.source)&&timestamp(r.at)&&typeof r.open==='boolean'),
    'print-history':v=>list(v,r=>device(r.id)&&text(r.job)&&timestamp(r.first)&&timestamp(r.last)&&r.last>=r.first&&
      (r.reason==null||text(r.reason))&&(r.percent==null||positive(r.percent))&&
      ['printing','preparing','paused','finished','failed','unknown'].includes(r.state)),
    'run-hours':v=>byDevice(v,r=>(r.observed==null||positive(r.observed))&&(r.at==null||timestamp(r.at))&&
      (r.poll==null||timestamp(r.poll))&&(r.job==null||text(r.job))&&(r.percent==null||positive(r.percent))),
    availability:v=>byDevice(v,r=>positive(r.online)&&positive(r.watched)&&(r.at==null||timestamp(r.at))&&
      (r.live==null||typeof r.live==='boolean'))
  };
  const maxSize=10*1024*1024;
  const scope=ctx=>ctx.sample?'sample':'owner';
  const stamp=at=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'});
  function safe(value,depth=0){
    if(depth>12)return false;
    if(Array.isArray(value))return value.every(v=>safe(v,depth+1));
    if(object(value))return Object.entries(value).every(([key,v])=>
      !/^(?:__proto__|prototype|constructor|ip|manual|foundIP|address|serial|access_?code|password|token|credentials)$/i.test(key)&&safe(v,depth+1));
    return value===null||typeof value==='boolean'||Number.isFinite(value)||text(value);
  }
  function validate(data,ctx){
    if(!object(data)||data.format!=='Print Circuit Workshop'||data.version!==1||!timestamp(data.saved)||
       !object(data.records)||Object.keys(data.records).length!==Object.keys(validators).length||!safe(data))
      throw Error('Choose a complete Print Circuit Workshop backup.');
    if(data.scope!==scope(ctx))throw Error('Sample and live Workshop backups must stay separate.');
    const rows=data.records;
    for(const [key,value] of Object.entries(rows)){
      if(!Object.hasOwn(validators,key))throw Error('This backup includes an unknown section.');
      if(value!==null&&!validators[key](value))throw Error('Check the '+key+' section of this backup.');
    }
    const stock=new Map((rows.rolls||[]).map(r=>[r.id,Math.round(r.grams*100)]));
    for(const order of rows.planner||[]){
      const held=window.CircuitStock.reserved([order],order.rollId);
      if(!held)continue;
      if(!stock.has(order.rollId))throw Error('A reserved roll is missing from this backup.');
      const remaining=stock.get(order.rollId)-Math.round(held*100);
      if(remaining<0)throw Error('This backup reserves more filament than is on a roll.');
      stock.set(order.rollId,remaining);
    }
    return data;
  }
  function backup(root,ctx){
    const read=()=>ctx.exportData();
    const describe=r=>[
      [r.rolls,'Rolls'],[r.planner,'Orders'],[r.projects,'Projects'],[r.passports,'Passports'],
      [r.calibrations,'Calibrations'],[r['print-history'],'Print records'],[r.service?.tasks,'Service tasks'],[r.service?.log,'Service entries']
    ].map(([rows,label])=>'<div><strong>'+(rows?.length||0)+'</strong>'+label+'</div>').join('');
    root.innerHTML='<section class="wu-backup">'+(ctx.sharedRecords?
      '<h3>Shared production backup</h3><p>Quit Print Circuit and copy the entire private models.local folder to a secure location. Keep it together to preserve model versions, outstanding Studio handoffs, production history, reservations and shared Workshop records.</p>'+
      '<p>A portable Workshop copy includes the current six shared sections and this browser’s other records. It omits run history and active plate reservations. Use the complete folder for recovery.</p>'+
      '<button class="btn wu-portable" type="button">Download portable Workshop copy</button>':'')+
      '<h3>'+(ctx.sharedRecords?'Original browser backup':'Workshop backup')+'</h3>'+
      '<p>Move your records to another browser or keep a local copy. Includes orders, filament, costs, print history, uptime, service and care. Keep this file private. It can contain job names, prices and notes.</p>'+
      '<div class="wu-counts"></div><button class="btn wu-save" type="button">Download backup</button>'+
      '<p>Printer credentials, network settings, connection history and live temperature charts stay on this device. A sample backup works only in the sample room.</p>'+
      (ctx.sample?'':'<p>Model files are separate. See Models for library backup instructions.</p>')+
      '<h3>Restore from a file</h3><p>Choose a backup to check its contents before replacing any records. Close other Print Circuit tabs first.</p>'+
      (ctx.sharedRecords?'<p>Restore changes the browser copy only. Shared production on the host stays in use.</p>':'')+
      '<input aria-label="Choose Workshop backup" type="file" accept=".json,application/json">'+
      '<div class="wu-review"></div><p class="wu-message" role="status"></p></section>';
    const el=s=>root.querySelector(s), review=el('.wu-review'), input=el('input');
    const message=text=>el('.wu-message').textContent=text;
    function refresh(){
      try{el('.wu-counts').innerHTML=describe(read());}
      catch{message('Cannot read local records. Check this browser’s storage.');}
    }
    refresh();
    el('.wu-save').onclick=()=>save(read,false);
    if(ctx.sharedRecords)el('.wu-portable').onclick=()=>save(()=>({...read(),...ctx.sharedRecords}),true);
    function save(source,portable){
      try{
        const data=validate({format:'Print Circuit Workshop',version:1,scope:scope(ctx),saved:Date.now(),records:source()},ctx);
        const file=new Blob([JSON.stringify(data)],{type:'application/json'});
        if(file.size>maxSize)throw Error('The backup exceeds 10 MB.');
        const link=document.createElement('a');
        link.href=URL.createObjectURL(file);
        link.download='Print-Circuit-'+(ctx.sample?'sample-':portable?'portable-':'')+'Workshop-'+new Date().toISOString().slice(0,10)+'.json';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        message('Backup download requested. Check your downloads before restoring.');
      }catch(error){message('Could not make a backup. '+error.message);}
    };
    input.onchange=async()=>{
      review.replaceChildren();
      message('');
      const file=input.files[0];
      if(!file)return;
      input.disabled=true;
      try{
        if(file.size>maxSize)throw Error('Choose a file smaller than 10 MB.');
        const data=validate(JSON.parse(await file.text()),ctx);
        review.innerHTML='<p><b>Backup from '+ctx.esc(stamp(data.saved))+'</b></p><div class="wu-counts">'+describe(data.records)+'</div>'+
          '<p>Restore replaces all '+(ctx.sample?'sample':'live')+' Workshop records in this browser. Download a copy of your current records first.</p>'+
          '<button class="btn wu-restore" type="button">Replace Workshop records</button> <button class="btn wu-cancel" type="button">Cancel</button>';
        el('.wu-cancel').onclick=()=>{input.value='';review.replaceChildren();message('No records changed.');};
        el('.wu-restore').onclick=()=>{
          try{ctx.replaceData(Object.fromEntries(Object.entries(data.records).filter(([,v])=>v!==null)));}
          catch{message('Restore failed. Your current records are unchanged. Check browser storage space.');return;}
          review.replaceChildren();
          input.value='';
          refresh();
          message(ctx.sharedRecords?'Browser copy restored. Shared production is unchanged.':'Workshop restored. Open a tab to see the restored records.');
        };
      }catch(error){
        input.value='';
        message((error instanceof SyntaxError?'Invalid JSON file.':error.message)+' No records changed.');
      }finally{input.disabled=false;}
    };
  }

  function connections(root,ctx){
    const esc=ctx.esc;
    const now=Date.now();
    const state={live:'Connected',stale:'Reading overdue',waiting:'Waiting for data',unseen:'Not found',searching:'Searching',
      disconnected:'Disconnected',connecting:'Connecting',saved:'Monitoring off'};
    root.innerHTML='<section class="wu-links"><h3>Connection history</h3>'+
      '<p>Only a verified connection can confirm an address change. Retries reset on connection. Times are local. The last 16 events per printer stay on this computer without IP addresses.</p>'+
      '<p class="wu-warn"></p><div class="wu-fleet"></div></section>';
    const fleet=root.querySelector('.wu-fleet');
    let previous;
    function refresh(devices){
      const open=new Set([...fleet.querySelectorAll('details[open]')].map(d=>d.dataset.id));
      const focus=fleet.contains(document.activeElement)?document.activeElement.parentElement.dataset.id:null;
      const rows=devices.filter(d=>!d.hidden);
      root.querySelector('.wu-warn').textContent=ctx.sample?'Example connection events only.':
        rows.some(d=>d.connectionHistory?.unavailable)?'History could not be saved. New events are available for this session only.':'';
      const html=rows.map((d,i)=>{
        const demo=ctx.sample&&d.connection==='live';
        const sampleAt=now-60000*(i+1);
        const history=d.connectionHistory||(demo?{last:sampleAt,report:now,changed:i===1?sampleAt:null,
          events:[{at:sampleAt,result:i===1?'Address changed':'Connected',source:i===1?'Direct reply':'Remembered address'}]}:{});
        const events=history.events||[];
        const retry=history.next&&ctx.monitoring?'Next try '+stamp(history.next):'';
        const latest=events[0];
        const detail=latest&&(!history.last||latest.at>history.last)?latest.result:latest?.source;
        return '<details data-id="'+esc(d.id)+'"'+(open.has(d.id)?' open':'')+'><summary><span><b>'+esc(d.name)+'</b>'+
          '<small>'+esc(ctx.monitoring===false?'Monitoring off':state[d.connection]||'Unknown')+'</small></span>'+
          '<span>Last connected <b>'+esc(history.last?stamp(history.last):'No verified connection yet')+'</b><small>'+esc(detail||'')+'</small></span>'+
          '<span>Retries <b>'+(history.retries||0)+'</b><small>'+esc(retry)+'</small></span>'+
          '<span>Last address change <b>'+esc(history.changed?stamp(history.changed):'None recorded')+'</b></span></summary>'+
          (events.length?'<p>Last printer report · '+esc(history.report?stamp(history.report):'None recorded')+'</p><ol>'+
            events.map(e=>'<li>'+esc(stamp(e.at))+' · '+esc(e.result)+(e.source?' · '+esc(e.source):'')+
              (e.retries?' · Retry '+e.retries:'')+'</li>').join('')+'</ol>':
            '<p>No connection events recorded yet.</p>')+'</details>';
      }).join('')||'<p>No printers selected for monitoring.</p>';
      const content=html.replaceAll('" open>','">');
      if(content!==previous){
        previous=content;
        fleet.innerHTML=html;
        if(focus)[...fleet.children].find(d=>d.dataset.id===focus)?.querySelector('summary').focus({preventScroll:true});
      }
    }
    refresh(ctx.devices);
    return refresh;
  }
  window.CircuitUtilities=Object.freeze({validate,mount:(root,ctx,name)=>name==='backup'?backup(root,ctx):connections(root,ctx)});
})();
