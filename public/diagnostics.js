// Owner-only checks. Troubleshooting never starts monitoring or edits shop records.
(() => {
  'use strict';
  const row=(label,status,detail)=>({label,status,detail});
  const badge={ok:'Passed',fixed:'Fixed',warning:'Check',info:'Info'};
  // Only re-load self-contained Workshop tools from this copy of Print Circuit.
  // Re-running app.js would duplicate its event handlers and polling loop.
  const tools=[
    ['planner','CircuitPlanner'],['supplies','CircuitSupplies'],['labels','CircuitLabels'],
    ['reel','CircuitReel'],['station','CircuitStation'],['projects','CircuitProjects'],
    ['passports','CircuitPassports'],['records','CircuitRecords'],['utilities','CircuitUtilities'],
    ['model-query','CircuitModelQuery'],['model-surface','CircuitSurface'],['model-viewer','CircuitViewer'],
    ['slice-viewer','CircuitSliceViewer'],['slicing','CircuitSlicing'],['print-review','CircuitPrintReview'],
    ['production-insights','CircuitProductionInsights'],['production','CircuitProduction'],
    ['model-sample','CircuitModelSample'],['models','CircuitModels']
  ];
  function retry(name){
    const file=name+'.js';
    if(location.protocol==='file:'||!document.querySelector('script[src="'+file+'"]'))return;
    return new Promise(resolve=>{
      const script=document.createElement('script');
      const finish=()=>{clearTimeout(timer);script.remove();resolve();};
      const timer=setTimeout(finish,3500);
      script.onload=script.onerror=finish;
      script.src=new URL(file,location.href).href;
      document.head.append(script);
    });
  }
  async function screen(){
    const missing=tools.filter(([,key])=>!window[key]);
    await Promise.all(missing.map(([name])=>retry(name)));
    const label='Dashboard tools';
    if(missing.some(([,key])=>!window[key])||!window.CircuitWorkshop||!window.CircuitStock)
      return row(label,'warning','A tool could not load. Reopen the board from the latest copy of Print Circuit.');
    return missing.length?row(label,'fixed','Reloaded the missing Workshop tools.'):
      row(label,'ok','The browser loaded all Workshop tools.');
  }
  function storage(){
    const label='Browser storage';
    let key,written=false;
    try{
      key='pc-probe-'+crypto.randomUUID();
      if(localStorage.getItem(key)!==null)throw Error();
      localStorage.setItem(key,'check');
      written=true;
      if(localStorage.getItem(key)!=='check')throw Error();
      localStorage.removeItem(key);
      written=false;
      if(localStorage.getItem(key)!==null)throw Error();
      return row(label,'ok','A temporary record was saved, read and removed.');
    }catch{
      if(written)try{localStorage.removeItem(key);}catch{ /* Storage may be blocked. */ }
      return row(label,'warning','Allow site storage in this browser and check free space. Keep your site data.');
    }
  }
  function records(ctx){
    const label='Workshop records';
    if(!window.CircuitUtilities?.validate||!ctx.exportData)return row(label,'info','Record checks are unavailable in this copy.');
    try{
      const data=ctx.exportData();
      window.CircuitUtilities.validate({format:'Print Circuit Workshop',version:1,saved:Date.now(),
        scope:ctx.sample?'sample':'owner',records:data},ctx);
      return row(label,'ok','Saved records and filament reservations passed the backup checks.');
    }catch{
      return row(label,'warning','Some records could not be checked. Keep this browser’s data. Review your last known good backup in Workshop → Backup.');
    }
  }
  async function station(){
    const label='Spool station';
    try{
      const sample={id:'demo',tare:180,grams:700,capacity:1000,used:300};
      const test=window.CircuitStation.weigh(sample,780,180,0);
      const found=await window.CircuitStation.identify(window.CircuitLabels.code(sample.id),[sample]);
      if(!window.CircuitStation.mount||test!==600||found!==sample)throw Error();
      if(!window.crypto?.subtle)return row(label,'info','Use a PC- label or pick a roll. This browser cannot match tag IDs.');
      return row(label,'ok','Sample label and weight calculation passed. No physical scale or reader tested.');
    }catch{
      return row(label,'warning','Reopen Print Circuit and try the sample scale in Workshop → Filament.');
    }
  }
  const online=d=>['live','waiting','stale'].includes(d.connection);
  function demo(devices){
    const total=devices.length,connected=devices.filter(online).length;
    return {ok:true,enabled:true,total,connected,checks:[
      row('Local service','ok','The example service answered.'),
      row('Bambu Studio','ok',total+' sample printers are set up.'),
      row('Printer certificates','ok','The example service can verify printer identities.'),
      row('Printer settings','ok','The example printer list is readable.'),
      row('Saved addresses','fixed','Recovered one saved address in this example.'),
      row('Discovery','ok','The example discovery service is listening with Studio open.'),
      row('Printer connections',connected===total?'ok':'info',connected+' of '+total+' example printers are connected.')
    ],actions:[],advice:''};
  }
  async function service(ctx){
    if(ctx.sample)return demo(ctx.devices);
    try{
      const result=await ctx.check();
      if(result?.ok!==true||!Array.isArray(result.checks)||!result.checks.length||
        typeof result.enabled!=='boolean'||!Number.isSafeInteger(result.connected)||!Number.isSafeInteger(result.total)||
        result.connected<0||result.total<result.connected||
        !result.checks.every(r=>r&&typeof r.label==='string'&&Object.hasOwn(badge,r.status)&&typeof r.detail==='string')||
        !['Local service','Bambu Studio','Printer certificates','Printer settings','Saved addresses','Discovery','Printer connections']
          .every(label=>result.checks.some(r=>r.label===label))||
        !Array.isArray(result.actions)||!result.actions.every(a=>typeof a==='string')||typeof result.advice!=='string')throw Error();
      return result;
    }catch{
      return {checks:[row('Local service','warning','Open Print Circuit on this computer, use the new browser tab and run the check again.')],
        advice:'The local service did not return a complete check. Printer status is unknown.',actions:[]};
    }
  }
  // Examples stay here, outside the monitor, history file and Workshop records.
  function sampleLink(d,at,checked){
    if(d.connection==='unseen')return {};
    const wired=d.id==='example1',interrupted=d.id==='example2';
    const events=[{at:at-64000,result:'Connected',drop:false}];
    if(interrupted)events.push(
      {at:at-83000,result:'Connection timed out',drop:false},
      {at:at-105000,result:'Stopped responding',drop:true,wifiDbm:-55,wifiAt:at-130000},
      {at:at-780000,result:'Connected',drop:false});
    return {connectionHistory:{last:events[0].at,events,wired,wiredAt:at,
      wifiDbm:wired?null:interrupted?-54:-48-Number(d.id.slice(7))*2,wifiAt:wired?null:at},
      packetLoss:checked?{at:checked,status:'complete',sent:5,received:interrupted?2:5}:null};
  }
  const stamp=at=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  function networkPanel(root,ctx){
    const {esc}=ctx,rows=new Map(),sampleAt=Date.now();
    const list=root.querySelector('.pc-net-list'),progress=root.querySelector('.pc-net-progress');
    let checked;
    function metric(label,value,note,tone='',icon=''){
      return '<span class="pc-net-metric"><small>'+label+'</small><b class="'+tone+'">'+icon+esc(value)+'</b><small>'+esc(note)+'</small></span>';
    }
    function eventLine(e){
      const success=e.result==='Connected'||e.result==='Address changed';
      const action=success?e.result:e.drop?'Disconnected':e.drop===false?'Attempt failed':'Earlier event';
      let detail=success?e.source:e.result;
      if(e.drop&&Number.isFinite(e.wifiDbm)&&e.wifiAt)
        detail+=' · '+e.wifiDbm+' dBm '+Math.round((e.at-e.wifiAt)/1000)+'s before disconnect';
      return '<li><time>'+esc(stamp(e.at))+'</time><b class="'+(e.drop?'pc-net-alert':'')+'">'+esc(action)+'</b><span>'+esc(detail)+'</span></li>';
    }
    function update(devices,ran=false){
      if(ran)checked=Date.now();
      const now=Date.now(),visible=devices.filter(d=>!d.hidden);
      root.hidden=!visible.length;
      const ids=new Set(visible.map(d=>d.id));
      for(const [id,el] of rows)if(!ids.has(id)){el.remove();rows.delete(id);}
      let pending=0,complete=0,loss=0,unavailable=0;
      for(const d of visible){
        const link=ctx.sample?sampleLink(d,sampleAt,checked):d;
        const h=link.connectionHistory||{},events=h.events||[],drops=events.filter(e=>e.drop===true);
        const live=ctx.monitoring&&online(d);
        const state=!ctx.monitoring?'Monitoring off':live?'Connected':d.connection==='connecting'?'Connecting':
          d.connection==='disconnected'?'Disconnected':'Waiting for address';
        const at=h.wired?h.wiredAt:h.wifiAt;
        const last=!live||at<h.last||now-at>90000||now<at;
        const signal=h.wired?'Wired':Number.isFinite(h.wifiDbm)?h.wifiDbm+' dBm':'No reading';
        const bars=!h.wired&&Number.isFinite(h.wifiDbm)?'<span class="pc-net-bars" aria-hidden="true">'+
          [-90,-80,-70,-60].map(mark=>'<i class="'+(h.wifiDbm>=mark?'filled':'')+'"></i>').join('')+'</span>':'';
        const wifi=metric('Wi-Fi signal',signal,at?(last?'Last · ':'')+stamp(at):'',last?'pc-net-old':'',bars);
        const test=ctx.monitoring?link.packetLoss:null;
        let packet=metric('Packet loss',!ctx.monitoring?'Off':live?'Run check':'Not tested','');
        let tip='';
        if(test?.status==='pending'){
          pending++;
          packet=metric('Packet loss','Checking…','5 pings');
        }else if(test?.status==='complete'){
          complete++;
          const missed=test.sent-test.received;
          if(missed)loss++;
          packet=metric('Packet loss',Math.round(100*missed/test.sent)+'% · '+missed+'/'+test.sent+' lost',
            stamp(test.at),missed?'pc-net-alert':'pc-net-live');
          if(!test.received)tip='No replies. Some networks block pings. Check for fresh printer reports before assuming a disconnect.';
          else if(missed)tip='Some pings went unanswered. Try again and compare disconnect times with your router’s Wi-Fi log.';
        }else if(test?.status==='unavailable'){
          unavailable++;
          packet=metric('Packet loss','Unavailable',stamp(test.at));
          tip='This computer could not complete the ping test. No loss rate was recorded.';
        }
        const legacy=events.some(e=>e.drop===null);
        const count=!events.length||(!drops.length&&legacy)?'—':String(drops.length);
        const recent=drops.length?stamp(drops[0].at):legacy?'Older events unclassified':
          events.length?'In recent events':'No events yet';
        const summary='<span class="pc-net-name"><b>'+esc(d.name||d.model)+'</b><small>'+esc(d.model)+' · <span class="'+
          (ctx.monitoring&&!live?'pc-net-alert':'')+'">'+state+'</span></small></span>'+
          wifi+packet+metric('Disconnects',count,recent,drops.length?'pc-net-alert':'');
        let el=rows.get(d.id);
        if(!el){
          el=document.createElement('details');
          el.innerHTML='<summary></summary><div class="pc-net-history"></div>';
          list.append(el);
          rows.set(d.id,el);
        }
        const content=(tip?'<p>'+tip+'</p>':'')+
          (h.unavailable?'<p>History could not be saved. New events are available for this session only.</p>':'')+
          (events.length?'<ol>'+events.map(eventLine).join('')+'</ol>':'<p>No connection events recorded yet.</p>');
        // Preserve the disclosure, focus and scroll position across normal polls.
        if(el.firstChild.innerHTML!==summary)el.firstChild.innerHTML=summary;
        if(el.lastChild.innerHTML!==content)el.lastChild.innerHTML=content;
      }
      const message=pending?'Checking packet loss · '+pending+' remaining':
        complete||unavailable?[complete+' tested',loss+' with loss',unavailable?unavailable+' unavailable':''].filter(Boolean).join(' · '):'';
      if(progress.textContent!==message)progress.textContent=message;
      progress.classList.toggle('pc-net-alert',!!(loss||unavailable));
    }
    update(ctx.devices);
    return update;
  }
  function mount(root,ctx){
    root.innerHTML='<section class="pc-check">'+
      '<div class="pc-check-top"><div><h3>Diagnostics</h3><p>Find problems and retry safe fixes. Your print jobs and Workshop records stay untouched.</p></div>'+
      '<button type="button" class="btn primary" data-run-check>Run check</button></div>'+
      (ctx.sample?'<p class="pc-check-demo">Sample mode · Your browser checks are real. Service, printer and repair results below are examples.</p>':'')+
      '<div class="pc-check-status" role="status"></div><div class="pc-check-results"></div>'+
      '<section class="pc-net"><div class="pc-net-title"><h4>Printer network</h4><b class="pc-net-progress" role="status"></b></div>'+
      '<p>Choose Run check for 5 pings per verified printer. Wait 30 seconds between tests. A missed ping alone doesn’t mean a disconnect.</p>'+
      '<div class="pc-net-table"><div class="pc-net-head" aria-hidden="true"><span>Printer</span><span>Wi-Fi signal</span><span>Packet loss</span><span>Disconnects</span></div>'+
      '<div class="pc-net-list"></div></div>'+
      '<p>Open a printer for its last 16 connection events. Only dropped connections count. Times are local. A Wi-Fi reading closer to zero means a stronger signal.</p></section>'+
      '<section class="pc-check-how"><h4>How Print Circuit works</h4><ol>'+
      '<li><b>Browser</b>Your front end shows the board and saves Workshop records in this browser.</li>'+
      '<li><b>Local service</b>The back end runs on this computer. It reads Studio’s saved list and listens for updates.</li>'+
      '<li><b>Printers</b>Printers report over your local network. A connection can work before a job name arrives.</li>'+
      '</ol></section></section>';
    const button=root.querySelector('[data-run-check]'),status=root.querySelector('.pc-check-status');
    const results=root.querySelector('.pc-check-results');
    const network=networkPanel(root.querySelector('.pc-net'),ctx);
    let followUp;
    const add=(parent,tag,value)=>{
      const el=document.createElement(tag);
      if(value)el.textContent=value;
      parent.append(el);
      return el;
    };
    function render(rows,report){
      const expanded=results.querySelector('details')?.open;
      results.replaceChildren();
      const problems=rows.filter(r=>r.status==='warning'),fixed=rows.filter(r=>r.status==='fixed');
      const passed=rows.filter(r=>r.status==='ok').length;
      const summary=[passed+' passed',fixed.length+' fixed'];
      if(problems.length)summary.push(problems.length+' to review');
      status.dataset.result=problems.length?'attention':'complete';
      const title=report.enabled==null?'Service check incomplete':
        problems.length?'Check complete · Review the highlighted items':
        report.enabled===false?'Check complete · Monitoring is off':'System checks complete';
      if(report.enabled&&report.total)summary.unshift(report.connected+' of '+report.total+' connected at check');
      status.replaceChildren();
      add(status,'b',(ctx.sample?'Example · ':'')+title);
      add(status,'span',summary.join('   ·   '));
      if(report.actions.length)add(results,'p',report.actions.join(' '));
      if(report.advice&&!rows.some(r=>r.detail===report.advice))add(results,'p',report.advice);
      const draw=(target,check)=>{
        const line=add(target,'div');
        line.className='pc-check-row';
        line.dataset.outcome=check.status;
        add(line,'span',badge[check.status]);
        add(line,'b',check.label);
        add(line,'p',check.detail);
      };
      for(const check of [...problems,...fixed,...rows.filter(r=>r.status==='info')])draw(results,check);
      if(passed){
        const more=add(results,'details');
        more.open=!!expanded;
        add(more,'summary','View passed checks ('+passed+')');
        for(const check of rows)if(check.status==='ok')draw(more,check);
      }
    }
    // Follow the normal dashboard updates. Never make additional requests or
    // count a hidden/replaced printer as one that came back online.
    function confirm(devices){
      network(devices);
      if(!followUp||!ctx.monitoring)return;
      const {ids,rows,report}=followUp;
      if(ids.size!==devices.length||devices.some(d=>!ids.has(d.id))){
        followUp=null;
        return;
      }
      if(!devices.every(online))return;
      followUp=null;
      const pending=devices.filter(d=>d.connection!=='live').length;
      const detail='All monitored printers are connected again.'+(pending?' Waiting for fresh readings from '+pending+'.':'');
      const updated=rows.map(r=>r.label==='Printer connections'?row(r.label,'fixed',detail):
        r.label==='Discovery'?row(r.label,'info','No further search needed.'):r);
      render(updated,{...report,connected:report.total,advice:''});
    }
    button.onclick=async()=>{
      if(button.disabled)return;
      followUp=null;
      const before=ctx.devices,ids=new Set(before.map(d=>d.id));
      button.disabled=true;
      button.textContent='Checking…';
      results.replaceChildren();
      status.dataset.result='working';
      status.textContent='Checking this browser and the local service…';
      try{
        const [ui,report]=await Promise.all([screen(),service(ctx)]);
        if(!root.contains(button))return;
        const rows=[ui,storage(),records(ctx),await station(),...report.checks];
        render(rows,report);
        network(ctx.devices,true);
        if(!ctx.sample&&report.enabled&&report.total===ids.size&&report.connected<report.total){
          followUp={ids,rows,report};
          if(ctx.devices!==before)confirm(ctx.devices);
        }
      }catch{
        status.dataset.result='attention';
        status.textContent='Check interrupted. Reopen Print Circuit and try again.';
      }finally{
        button.textContent='Run again';
        button.disabled=false;
      }
    };
    return confirm;
  }
  window.CircuitDiagnostics=Object.freeze({mount});
})();
