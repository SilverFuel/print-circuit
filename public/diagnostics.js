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
    ['passports','CircuitPassports'],['records','CircuitRecords'],['utilities','CircuitUtilities']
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
  function demo(){
    return {ok:true,enabled:true,total:11,connected:11,checks:[
      row('Local service','ok','The example service answered.'),
      row('Bambu Studio','ok','11 sample printers are set up.'),
      row('Printer certificates','ok','The example service can verify printer identities.'),
      row('Printer settings','ok','The example printer list is readable.'),
      row('Saved addresses','fixed','Recovered one saved address in this example.'),
      row('Discovery','ok','The example printers are reachable with Studio open.'),
      row('Printer connections','ok','All 11 example printers reconnected.')
    ],actions:[],advice:''};
  }
  async function service(ctx){
    if(ctx.sample)return demo();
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
  function mount(root,ctx){
    root.innerHTML='<section class="pc-check">'+
      '<div class="pc-check-top"><div><h3>Diagnostics</h3><p>Find problems and retry safe fixes. Your print jobs and Workshop records stay untouched.</p></div>'+
      '<button type="button" class="btn primary" data-run-check>Run check</button></div>'+
      (ctx.sample?'<p class="pc-check-demo">Sample mode · Your browser checks are real. Service, printer and repair results below are examples.</p>':'')+
      '<div class="pc-check-status" role="status"></div><div class="pc-check-results"></div>'+
      '<section class="pc-check-how"><h4>How Print Circuit works</h4><ol>'+
      '<li><b>Browser</b>Your front end shows the board and saves Workshop records in this browser.</li>'+
      '<li><b>Local service</b>The back end runs on this computer. It reads Studio’s saved list and listens for updates.</li>'+
      '<li><b>Printers</b>Printers report over your local network. A connection can work before a job name arrives.</li>'+
      '</ol></section></section>';
    const button=root.querySelector('[data-run-check]'),status=root.querySelector('.pc-check-status');
    const results=root.querySelector('.pc-check-results');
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
      const summary=[passed+' passed',fixed.length+' fixed',problems.length+' to review'];
      status.dataset.result=problems.length?'attention':'complete';
      const title=report.enabled==null?'Service check incomplete':
        problems.length?'Check complete · Review the highlighted items':
        report.enabled===false?'Check complete · Monitoring is off':'Check complete';
      if(report.enabled&&report.total)summary.unshift(report.connected+' of '+report.total+' connected');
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
      if(!followUp||!ctx.monitoring)return;
      const {ids,rows,report}=followUp;
      if(ids.size!==devices.length||devices.some(d=>!ids.has(d.id))){
        followUp=null;
        return;
      }
      if(!devices.every(d=>['live','waiting','stale'].includes(d.connection)))return;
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
