// Browser-local records. A print is counted only when its progress was observed.
(() => {
  'use strict';
  const minute = 60_000;
  const hour = 60 * minute;
  const states = {preparing:'Preparing',printing:'Printing',paused:'Paused',finished:'Finished',failed:'Failed',unknown:'Outcome unknown'};
  const open = state => ['printing','preparing','paused'].includes(state);
  const completed = state => state === 'finished' || state === 'failed';
  const list = v => Array.isArray(v) ? v : [];
  const devices = ctx => ctx.devices.filter(d => !d.hidden);
  const date = at => new Date(at).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
  const time = at => new Date(at).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const day = at => {
    const d = new Date(at);
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  };
  function addDays(iso, days) {
    const d = new Date(iso+'T12:00:00');
    d.setDate(d.getDate()+days);
    return day(d);
  }
  const historyKey = 'print-history';
  const graphKey = id => 'readings-'+id;
  function history(ctx) {
    return list(ctx.read(historyKey,[])).filter(r=>r && Number.isFinite(r.first) && Number.isFinite(r.last));
  }
  function sensors(d) {
    const values = {};
    function add(label, n, humidity=false) {
      if(Number.isFinite(n) && n >= (humidity?0:-40) && n <= (humidity?100:500))
        values[label+(humidity?' %':' °C')]=n;
    }
    if(d.nozzleAge==null||d.nozzleAge<=90000)add('Nozzle',d.nozzle?.current);
    add('Bed',d.bed?.current);
    add('Chamber',d.chamber?.current);
    function ams(label,unit) {
      const temp = unit.temperature ?? unit.temp;
      add(label,temp?.current ?? temp);
      add(label,unit.humidity,true);
    }
    const units=list(d.units);
    units.forEach((unit,i)=>{
      const label = units.filter(u=>u.name===unit.name).length>1 ? unit.name+' · '+(i+1) : unit.name || 'AMS '+(i+1);
      ams(label,unit);
      list(unit.zones).forEach(zone=>ams(label+' '+zone.name,zone));
    });
    return values;
  }
  function points(ctx,id,now) {
    return list(ctx.read(graphKey(id),[])).filter(p=>Array.isArray(p) && Number.isFinite(p[0]) &&
      p[0]>=now-hour && p[0]<=now && p[1] && typeof p[1]==='object');
  }
  let warned=false;
  function save(ctx,key,data) {
    const ok=ctx.write(key,data);
    if(!ok && !warned){
      warned=true;
      ctx.message('Could not save local records. Check browser storage.');
    }
    return ok;
  }
  // Attribute only the short interval up to the next successful dashboard
  // poll. A suspended tab, stopped monitor or lost server contributes no time.
  function trackAvailability(ctx,now){
    const ledger=ctx.read('availability',{})||{};
    const monitored=new Set();
    let changed=false;
    for(const d of devices(ctx)){
      if(ctx.monitoring===false || !d.connection || d.connection==='saved')continue;
      monitored.add(d.id);
      const row=ledger[d.id] ||= {online:0,watched:0};
      if(row.at>now)continue;
      const elapsed=now-row.at;
      if(elapsed>0 && elapsed<=15000){
        row.watched+=elapsed;
        if(row.live)row.online+=elapsed;
      }
      const live=d.connection==='live' && !(d.age>90000);
      if(row.at!==now || row.live!==live){
        row.at=now;
        row.live=live;
        changed=true;
      }
    }
    for(const [id,row] of Object.entries(ledger)){
      if(!monitored.has(id) && row.at!=null && row.at<=now){
        delete row.at;
        changed=true;
      }
    }
    if(changed)save(ctx,'availability',ledger);
  }
  function failureReason(d){
    const text=String(d.faultDetail || d.fault || '').trim();
    return /^(?:print )?failed[.!]?$/i.test(text)?'':text.slice(0,320);
  }
  function record(ctx,now) {
    trackAvailability(ctx,now);
    trackHours(ctx,now);
    if(ctx.monitoring===false)return;
    captureReadings(ctx);
    const rows=history(ctx);
    let changed=false;
    for(const d of devices(ctx)){
      if(d.connection!=='live' || d.age>90000)continue;
      const at=now-Math.max(0,d.age||0);
      const series=points(ctx,d.id,now);
      if(!series.length || at-series.at(-1)[0]>=30000){
        const values=sensors(d);
        if(Object.keys(values).length){
          series.push([at,values]);
          save(ctx,graphKey(d.id),series.slice(-121));
        }
      }
      // A partial report can contain heat readings, but it cannot identify a
      // successful print. Never infer completion from a percentage or idle.
      if(!open(d.state) && !completed(d.state) && d.state!=='idle')continue;
      const prior=rows.find(r=>r.id===d.id);
      if(prior && prior.last>at)continue;
      const gap=prior ? at-prior.last : 0;
      const different=prior && ((prior.job && d.job && prior.job!==d.job) ||
        (open(d.state) && Number.isFinite(prior.percent) && Number.isFinite(d.percent) && d.percent+5<prior.percent));
      if(prior?.state==='failed' && d.state==='failed' && !different){
        // Status and diagnostic text can arrive in different MQTT reports.
        if(gap<=minute && !prior.reason && failureReason(d)){
          prior.reason=failureReason(d);
          changed=true;
        }
        continue;
      }
      if(prior && open(prior.state)){
        if(gap>3*minute || different || d.state==='idle'){
          prior.state='unknown';
          changed=true;
        }else{
          if(d.state===prior.state && d.percent===prior.percent && gap<minute && (!d.job||prior.job))continue;
          prior.job ||= d.job || '';
          prior.state=d.state;
          prior.last=at;
          prior.percent=d.percent ?? prior.percent;
          if(d.state==='failed')prior.reason=failureReason(d);
          changed=true;
          continue;
        }
      }
      if(open(d.state)){
        rows.unshift({id:d.id,job:d.job||'',state:d.state,percent:d.percent,first:at,last:at});
        changed=true;
      }else if(d.state==='failed'){
        // A failure already on screen at startup can be useful, but its
        // start and actual failure time are unknown. Exclude it from rates.
        rows.unshift({id:d.id,job:d.job||'',state:'failed',percent:d.percent,first:at,last:at,
          reason:failureReason(d),reportOnly:true});
        changed=true;
      }
    }
    if(changed)save(ctx,historyKey,rows.slice(0,2000));
  }
  const hourKey='run-hours';
  const meter=(id,ctx)=>ctx.read('service',{})?.meters?.[id] || {};
  // A printer's lifetime counter already includes jobs run with this
  // browser closed. Never add locally observed time to its reading.
  function captureReadings(ctx){
    const db=ctx.read('service',{})||{};
    let changed=false;
    for(const d of devices(ctx)){
      const {reading,timestamp}=d.connection==='live' && d.lifetimeHours!=null
        ? {reading:d.lifetimeHours,timestamp:d.lifetimeAt} : d.lastMeter || {};
      if(!Number.isSafeInteger(reading) || reading<0 ||
          !Number.isSafeInteger(timestamp) || timestamp<=0)continue;
      db.meters ||= {};
      const prior=db.meters[d.id];
      if(ctx.sample && prior)continue;
      if(prior && timestamp<=Math.max(prior.timestamp,prior.lower?.timestamp||0))continue;
      if(prior && reading<prior.reading){
        prior.lower={reading,timestamp};
      }else{
        db.meters[d.id]={reading,timestamp,source:'Printer'};
      }
      changed=true;
    }
    if(changed)save(ctx,'service',db);
  }
  function hours(id,ctx){
    const value=meter(id,ctx).reading;
    return Number.isFinite(value)?value:null;
  }
  const observedHours=(id,ctx)=>(ctx.read(hourKey,{})?.[id]?.observed||0)/hour;
  // Count only short gaps bracketed by distinct, fresh printing reports.
  // The same report seen in two tabs cannot add time twice.
  function trackHours(ctx,now) {
    const meters=ctx.read(hourKey,{}) || {};
    let changed=false;
    for(const d of devices(ctx)){
      const row=meters[d.id] || {};
      if(now<row.poll)continue;
      const active=ctx.monitoring!==false && d.connection==='live' && d.state==='printing' && Number.isFinite(d.age) && d.age<=15000;
      if(!active){
        if(row.at!=null){
          delete row.at;
          delete row.job;
          changed=true;
        }
        continue;
      }
      const at=now-Math.max(0,d.age);
      if(at<=row.at)continue;
      const delta=at-row.at;
      if(delta<=15000 && now-row.poll<=15000 && row.job===d.job && !(d.percent<row.percent)){
        row.observed=(row.observed||0)+delta;
      }
      meters[d.id]={...row,at,poll:now,job:d.job,percent:d.percent};
      changed=true;
    }
    if(changed)save(ctx,hourKey,meters);
  }
  function observe(ctx) {
    const now=Date.now();
    if(ctx.sample){
      // Demo fixtures are generated only for the explicitly selected sample.
      captureReadings(ctx);
      if(!history(ctx).length||!ctx.read('availability',null)){
        const rows=devices(ctx).filter(d=>open(d.state)||completed(d.state)).map((d,i)=>({
          id:d.id,job:d.job||'',state:d.state,percent:d.percent,
          reason:d.state==='failed'?failureReason(d):'',
          first:now-(i+1)*16*minute,last:now-(completed(d.state)?12*minute:0)
        }));
        const availability={};
        const jobs=['Shelf spacer','Bench organizer','Cable clip','Corner guide','Handle'];
        const reasons=['Filament jam','Bed heating failed','Nozzle blocked'];
        devices(ctx).forEach((d,i)=>{
          if(d.connection!=='live')return;
          const watched=(32+i*3)*hour;
          availability[d.id]={watched,online:watched-(i*47%143)*minute};
          for(let j=0;j<12-i%6;j++){
            const last=now-(4+j*9)*hour;
            const failed=(i*3+j)%11<i%4;
            rows.push({id:d.id,job:jobs[(i+j)%jobs.length],state:failed?'failed':'finished',
              first:last-(47+i)*minute,last,percent:failed?31+i:100,reason:failed?reasons[j%3]:''});
          }
        });
        save(ctx,'availability',availability);
        if(rows.length)save(ctx,historyKey,rows);
      }
      return;
    }
    // Serialize read-modify-write across tabs. The per-device timestamp and
    // state checks also deduplicate repeated observations without Web Locks.
    if(window.navigator?.locks){
      return window.navigator.locks.request('print-circuit-records',()=>record(ctx,now))
        .catch(()=>record(ctx,now));
    }
    record(ctx,now);
  }
  function samplePoints(d,now) {
    const entries=Object.entries(sensors(d));
    return Array.from({length:61},(_,i)=>[now-(60-i)*minute,Object.fromEntries(entries.map(([label,n],j)=>{
      const heating=n>45 ? Math.min(1,(i+1)/(j===0?7:16)) : 1;
      return [label,Math.round(22+(n-22)*heating+(i===60?0:Math.sin(.7*i+j)*1.5))];
    }))]);
  }
  function chart(id,ctx) {
    const d=devices(ctx).find(d=>d.id===id);
    if(!d)return '';
    const e=ctx.esc,now=Date.now();
    const data=ctx.sample?samplePoints(d,now):points(ctx,id,now);
    const labels=[...new Set(data.flatMap(([,values])=>Object.keys(values)))];
    const traces=labels.map(label=>{
      const samples=data.filter(([,values])=>Number.isFinite(values[label]));
      if(!samples.length)return '';
      const humidity=label.endsWith(' %'),unit=humidity?'%':'°C';
      const values=samples.map(([,obj])=>obj[label]);
      const lo=Math.min(...values),hi=Math.max(...values);
      const span=Math.max(hi-lo,humidity?5:10);
      const format=n=>Number(n.toFixed(1))+unit;
      let last=0,path='',x,y;
      for(const [at,obj] of samples){
        x=(600*(at-now+hour)/hour).toFixed(1);
        y=(24-40*(obj[label]-(lo+hi)/2)/span).toFixed(1);
        path+=(at-last>2*minute?'M':'L')+x+' '+y+'h0.1';
        last=at;
      }
      const title=e(label.replace(/ (?:°C|%)$/,''));
      const range=lo===hi?format(lo):format(lo)+' – '+format(hi);
      return '<div class="rc-trace '+(humidity?'rc-humidity':'')+'"><div><b>'+title+'</b><small>'+range+'</small></div>'+
        '<svg viewBox="0 0 600 48" preserveAspectRatio="none" role="img" aria-label="'+title+' · '+range+'">'+
        '<path d="'+path+'" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>'+
        '<div><b>'+format(values.at(-1))+'</b><small>'+e(time(last))+'</small></div></div>';
    }).join('');
    return '<section class="panel rc-charts"><div class="rc-head"><h3>Temperature &amp; humidity</h3><span>'+
      (ctx.sample?'Sample · ':'')+'Last hour</span></div>'+(traces?
      '<div class="rc-trace rc-axis"><span>Sensor · range</span><div><span>'+e(time(now-hour))+'</span><span>Now</span></div><span>Last seen</span></div>'+traces+
      '<p>Each line uses its own range. Gaps indicate missing readings.</p>':
      '<p>Waiting for a temperature or humidity reading.</p>')+'</section>';
  }

  // Quote every cell, and neutralize formula prefixes even after control
  // characters, Unicode whitespace or an embedded line break.
  function csvCell(value) {
    let s=String(value??'').replace(/[\r\n\t]/g,' ');
    if(/^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }
  function download(ctx,file,rows) {
    const csv=rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
    const link=document.createElement('a');
    const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
    link.href=url;
    link.download='print-circuit-'+(ctx.sample?'sample-':'')+file+'-'+day(Date.now())+'.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function periodStart(range) {
    if(range==='all')return 0;
    const start=new Date(Date.now());
    start.setHours(0,0,0,0);
    if(range==='week')start.setDate(start.getDate()-(start.getDay()+6)%7);
    if(range==='month')start.setDate(1);
    return start.getTime();
  }
  function printerSelect(ctx,id,all=false){
    const e=ctx.esc;
    return '<select name="printer" aria-label="Printer">'+(all?'<option value="">All printers</option>':'')+
      devices(ctx).map(d=>'<option value="'+e(d.id)+'" '+(id===d.id?'selected':'')+'>'+e(d.name)+'</option>').join('')+'</select>';
  }
  function button(action,label,extra=''){
    return '<button type="button" data-rec="'+action+'" '+extra+'>'+label+'</button>';
  }
  function totals(items) {
    return '<div class="rc-totals">'+items.map(([name,n,cls=''])=>'<div class="'+cls+'"><small>'+name+'</small><b>'+n+'</b></div>').join('')+'</div>';
  }
  function mountHistory(box,ctx,panel){
    const e=ctx.esc, names=new Map(devices(ctx).map(d=>[d.id,d.name]));
    // A saved sample may be from yesterday. Keep the demo useful after midnight.
    const today=periodStart('today');
    const emptyDemo=ctx.sample&&!history(ctx).some(r=>!r.reportOnly&&r.last>=today&&r.last<=Date.now());
    let range=emptyDemo?'all':'today',printer='',page=0,previous='';
    const journal=window.CircuitPassports?.mount(panel,ctx,'history',draw);
    const limit=20;
    function draw(refresh=false){
      const now=Date.now(),start=periodStart(range);
      const rows=history(ctx).filter(r=>!r.reportOnly && names.has(r.id) && (!printer||printer===r.id) && r.last>=start && r.last<=now)
        .map(r=>{
          const current=devices(ctx).find(d=>d.id===r.id);
          const stale=!ctx.sample && open(r.state) && (now-r.last>3*minute || current?.connection!=='live' || !open(current.state));
          return {...r,state:stale?'unknown':r.state};
        }).sort((a,b)=>b.last-a.last);
      const fingerprint=JSON.stringify(rows.slice(page*limit,page*limit+limit))+rows.length;
      if(refresh && previous===fingerprint)return;
      previous=fingerprint;
      const count=state=>rows.filter(r=>r.state===state).length;
      const finished=count('finished'),failed=count('failed');
      const rate=finished+failed ? Math.round(100*finished/(finished+failed))+'%' : '—';
      const text=r=>states[r.state]||states.unknown;
      const progress=r=>Number.isFinite(r.percent)?Math.round(r.percent)+'%':'—';
      const source=ctx.sample?'Sample records':'Saved on this browser';
      const notes=journal?.notes();
      const visible=rows.slice(page*limit,page*limit+limit);
      box.innerHTML='<div class="rc-head"><div class="rc-tabs">'+
        [['today','Today'],['week','This week'],['month','This month'],['all','All']].map(([id,label])=>
          button(id,label,'aria-pressed="'+(range===id)+'"')).join('')+'</div>'+
        '<div class="rc-actions">'+printerSelect(ctx,printer,true)+button('export','Export CSV',rows.length?'':'disabled')+'</div></div>'+
        totals([['Runs observed',rows.length],['Finished',finished,'rc-good'],['Failed',failed,'rc-bad'],['Success rate',rate]])+
        '<p>'+source+' · By last observation. Success rate uses only known outcomes. A gap over three minutes starts a separate record.</p>'+
        (rows.length?'<div class="rc-list"><div class="rc-row rc-labels"><span>Print job</span><span>Printer</span><span>Last observed</span><span>Progress</span><span>Status</span></div>'+
          visible.map((r,i)=>'<div class="rc-row"><div><b>'+e(r.job||'Unnamed print')+'</b>'+
            (journal?.link(r,notes.get(window.CircuitPassports.observedId(r)),i)||'')+'</div><span>'+e(names.get(r.id))+'</span>'+
            '<span title="First seen '+e(date(r.first)+' '+time(r.first))+'">'+e(date(r.last))+'<small>'+e(time(r.last))+'</small></span>'+
            '<span>'+progress(r)+'</span><strong class="'+(r.state==='failed'?'rc-bad':r.state==='finished'?'rc-good':'')+'">'+e(text(r))+'</strong></div>').join('')+'</div>':
          '<div class="rc-empty">No runs observed in this period. Keep this dashboard open while printing to collect history.</div>')+
        (rows.length>limit?'<div class="rc-actions">'+button('prev','Previous',page?'':'disabled')+'<small>Page '+(page+1)+' of '+Math.ceil(rows.length/limit)+'</small>'+button('next','Next',(page+1)*limit>=rows.length?'disabled':'')+'</div>':'');
      box.onchange=event=>{if(event.target.name==='printer'){printer=event.target.value;page=0;draw();}};
      box.onclick=event=>{
        const control=event.target.closest('[data-rec]');
        const a=control?.dataset.rec;
        if(!a)return;
        if(a==='annotate')return journal.annotate(visible[control.dataset.index]);
        if(a==='export')return download(ctx,'history',[['Printer','Job','First observed (UTC)','Last observed (UTC)','Progress','Status'],
          ...rows.map(r=>[names.get(r.id),r.job,new Date(r.first).toISOString(),new Date(r.last).toISOString(),progress(r),text(r)])]);
        if(a==='prev')page--;
        else if(a==='next')page++;
        else {range=a;page=0;}
        draw();
      };
    }
    draw();
    return ()=>draw(true);
  }
  const decimal=n=>String(Math.round(n*100)/100);
  const percent=value=>value==null?'—':decimal(100*value)+'%';
  const duration=ms=>ms>=hour?decimal(ms/hour)+' h':ms>=minute?Math.floor(ms/minute)+' min':Math.floor(ms/1000)+' s';
  const statusNames={...states,idle:'Idle',unknown:'Job unknown',unseen:'Not found',searching:'Searching',saved:'Monitoring off',
    connecting:'Connecting',disconnected:'Disconnected',waiting:'Waiting',stale:'Stale'};
  function standings(ctx,rows,sort){
    const ledger=ctx.read('availability',{})||{};
    const meters=ctx.read('service',{})?.meters||{};
    const board=new Map();
    for(const d of devices(ctx)){
      const stats=ledger[d.id]||{};
      const watched=Number.isFinite(stats.watched)?stats.watched:0;
      const online=watched>0 && Number.isFinite(stats.online)?stats.online/watched:null;
      const status=statusNames[d.connection==='live'?d.state:d.connection]||'Unknown';
      board.set(d.id,{id:d.id,name:d.name,model:d.model,status,online,watched,meter:meters[d.id],
        finished:0,failed:0,count:0,rate:null});
    }
    for(const r of rows){
      const p=board.get(r.id);
      if(!p || r.reportOnly || !completed(r.state))continue;
      p[r.state]++;
      p.count++;
      p.rate=p.finished/p.count;
    }
    const byRate=(a,b)=>b.rate-a.rate || a.failed-b.failed || b.count-a.count;
    const compare=(a,b)=>sort==='fewest'?a.failed-b.failed || b.count-a.count:
      sort==='most'?b.finished-a.finished || a.failed-b.failed:byRate(a,b);
    const result=[...board.values()].sort((a,b)=>Number(!!b.count)-Number(!!a.count) ||
      compare(a,b) || String(a.name).localeCompare(b.name,undefined,{numeric:true}));
    result.forEach((p,i)=>{
      if(p.count)p.rank=i && !compare(result[i-1],p)?result[i-1].rank:i+1;
    });
    return result;
  }
  function mountStandings(box,ctx,panel){
    const e=ctx.esc,limit=12;
    let printer='',sort='rate',page=0,previous='',query='';
    const journal=window.CircuitPassports?.mount(panel,ctx,'standings',draw);
    function draw(refresh=false){
      const rows=history(ctx);
      const board=standings(ctx,rows,sort);
      const names=new Map(board.map(p=>[p.id,p.name]));
      const notes=journal?.notes();
      const note=r=>notes?.get(window.CircuitPassports.observedId(r));
      if(!names.has(printer))printer='';
      const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const failed=rows.filter(r=>names.has(r.id) && r.state==='failed' && (!printer||r.id===printer))
        .filter(r=>{
          if(!terms.length)return true;
          const saved=note(r);
          const text=[names.get(r.id),r.job,r.reason,saved?.fix,saved?.reason,saved?.rollName].join(' ').toLowerCase();
          return terms.every(term=>text.includes(term));
        })
        .sort((a,b)=>b.last-a.last);
      page=Math.min(page,Math.max(0,Math.ceil(failed.length/limit)-1));
      const visible=failed.slice(page*limit,page*limit+limit);
      const signature=JSON.stringify([board.map(p=>[p.id,p.name,p.status,p.finished,p.failed,
        percent(p.online),duration(p.watched),p.meter]),visible,failed.length]);
      if(refresh && (signature===previous || box.contains(document.activeElement)))return;
      previous=signature;
      const options=[['rate','Success rate'],['fewest','Fewest failures'],['most','Most finished']];
      const help=sort==='rate'?'Higher success rate wins. Ties favor fewer failures, then more runs.':
        sort==='fewest'?'Ties favor more completed runs.':'Ties favor fewer failures.';
      const row=p=>{
        const meter=Number.isFinite(p.meter?.reading)?p.meter:null;
        const detail=meter?(meter.lower?'Check reading':meter.source||'Saved'):'No reading';
        const reading=meter?decimal(meter.reading)+' h':'—';
        return '<button type="button" data-rec="details" data-key="'+e(p.id)+'" class="rc-place" aria-pressed="'+(printer===p.id)+'">'+
          '<span class="rc-position">'+(p.rank??'—')+'</span>'+
          '<span class="rc-identity"><b>'+e(p.name)+'</b><small>'+e(p.model)+' · '+e(p.status)+'</small></span>'+
          '<span class="rc-score"><b>'+percent(p.rate)+'</b><small>'+p.count+(p.count===1?' result':' results')+'</small></span>'+
          '<span class="rc-good">'+p.finished+'<small>Finished</small></span>'+
          '<span class="'+(p.failed?'rc-bad':'')+'">'+p.failed+'<small>Failed</small></span>'+
          '<span>'+percent(p.online)+'<small>'+(p.watched?duration(p.watched)+' tracked':'No data')+'</small></span>'+
          '<span title="'+(meter?e(date(meter.timestamp)+' '+time(meter.timestamp)):'')+'">'+reading+'<small>'+e(detail)+'</small></span></button>';
      };
      box.innerHTML='<div class="rc-head"><h3>Printer standings</h3><div class="rc-actions">'+
        '<select name="ranking" aria-label="Rank printers by">'+options.map(([k,v])=>
          '<option value="'+k+'" '+(sort===k?'selected':'')+'>'+v+'</option>').join('')+'</select>'+
        button('standings-csv','Export standings')+'</div></div>'+
        '<p>'+(ctx.sample?'Sample results. ':'')+'Only runs observed through a finish or failure count. '+help+' Select a printer for its failure log.</p>'+
        '<div class="rc-list rc-board"><div class="rc-place rc-labels"><span>#</span><span>Printer</span><span>Success</span>'+
        '<span>Finished</span><span>Failed</span><span>Online</span><span>Lifetime</span></div>'+board.map(row).join('')+'</div>'+
        '<p>Online shows the share of monitored time with fresh readings. Gaps over 15 seconds and stopped monitoring are excluded. Lifetime hours come from the last saved meter reading.</p>'+
        '<div class="rc-head rc-failure-head"><h3>Failure log · '+failed.length+'</h3><div class="rc-actions">'+
        '<input type="search" name="failureQuery" placeholder="Find a job or issue" aria-label="Search failures" maxlength="128" value="'+e(query)+'">'+printerSelect(ctx,printer,true)+
        button('failures-csv','Export failures',failed.length?'':'disabled')+'</div></div>'+
        (failed.length?'<div class="rc-list"><div class="rc-failure rc-labels"><span>First seen</span><span>Printer</span><span>Print job</span><span>Reported issue</span></div>'+
          visible.map((r,i)=>'<div class="rc-failure"><span>'+e(date(r.last))+'<small>'+e(time(r.last))+'</small></span>'+
            '<b>'+e(names.get(r.id))+'</b><span>'+e(r.job||'Unnamed print')+'<small>'+
            (r.reportOnly?'Report only':Number.isFinite(r.percent)?'At '+Math.round(r.percent)+'%':'')+'</small></span>'+
            '<span>'+e(r.reason||'No reason reported')+'<small>'+(window.CircuitHelp?.repair(board.find(p=>p.id===r.id)?.model,r.reason)||'')+'</small>'+
            (journal?.link(r,note(r),i)||'')+'</span></div>').join('')+'</div>':
          '<div class="rc-empty">'+(terms.length?'No matching failures.':'No observed failures for '+e(names.get(printer)||'these printers')+'.')+'</div>')+
        (failed.length>limit?'<div class="rc-actions">'+button('prev','Previous',page?'':'disabled')+
          '<small>Page '+(page+1)+' of '+Math.ceil(failed.length/limit)+'</small>'+button('next','Next',(page+1)*limit>=failed.length?'disabled':'')+'</div>':'')+
        (failed.some(r=>r.reportOnly)?'<p>“Report only” means the dashboard first saw the job after it failed. It stays out of the standings.</p>':'');
      box.oninput=event=>{
        const input=event.target;
        if(input.name!=='failureQuery'||event.isComposing)return;
        query=input.value;
        page=0;
        const caret=input.selectionStart;
        draw();
        const next=box.querySelector('input[name=failureQuery]');
        next.focus({preventScroll:true});
        next.setSelectionRange(caret,caret);
      };
      box.onchange=event=>{
        const field=event.target;
        if(field.name==='failureQuery')return;
        if(field.name==='ranking')sort=field.value;
        if(field.name==='printer'){printer=field.value;page=0;}
        draw();
      };
      box.onclick=event=>{
        const target=event.target.closest('[data-rec]');
        const action=target?.dataset.rec;
        if(action==='annotate')return journal.annotate(visible[target.dataset.index]);
        if(action==='standings-csv')return download(ctx,'standings',[
          ['Rank','Printer','Model','Status','Success rate','Outcomes','Finished','Failed','Online','Monitored seconds','Lifetime hours','Meter source','Meter reading (UTC)'],
          ...board.map(p=>[p.rank,p.name,p.model,p.status,p.rate==null?'':percent(p.rate),p.count,p.finished,p.failed,
            p.online==null?'':percent(p.online),Math.floor(p.watched/1000),p.meter?.reading,p.meter?.source,
            p.meter?.timestamp?new Date(p.meter.timestamp).toISOString():''])]);
        if(action==='failures-csv')return download(ctx,'failures',[
          ['First observed failure (UTC)','Printer','Job','Progress (%)','Reported issue','Observed active run'],
          ...failed.map(r=>[new Date(r.last).toISOString(),names.get(r.id),r.job,r.percent,r.reason||'No reason reported',r.reportOnly?'No':'Yes'])]);
        if(action==='details'){
          printer=printer===target.dataset.key?'':target.dataset.key;
          page=0;
        }else if(action==='prev' || action==='next')page+=action==='prev'?-1:1;
        else return;
        draw();
        box.querySelector('.rc-failure-head')?.scrollIntoView({block:'start'});
      };
    }
    draw();
    return ()=>draw(true);
  }
  function due(task,reading,today){
    const byHours=task.kind==='hours';
    const target=byHours ? Number(task.from)+task.every : addDays(task.from,task.every);
    const next=byHours ? decimal(target)+' h' : date(target+'T12:00:00');
    if(byHours && reading===null)return {next,label:'Check printer hours',level:'check'};
    const remaining=byHours ? Number(decimal(target-reading)) : Math.round((Date.parse(target)-Date.parse(today))/86400000);
    const distance=Math.abs(remaining)+(byHours?' h':Math.abs(remaining)===1?' day':' days');
    const label=remaining===0?'Due now':remaining<0?'Overdue by '+distance:distance+' left';
    return {next,label,level:remaining<=0?'due':'later'};
  }
  function mountService(box,ctx,panel){
    const e=ctx.esc,printers=devices(ctx);
    let printer=printers[0],mode='',key='',guideIndex=-1,previous='';
    const journal=window.CircuitPassports?.mount(panel,ctx,'service',()=>{});
    function getService(){
      const store=ctx.read('service',{})||{};
      return {tasks:list(store.tasks),log:list(store.log),meters:store.meters||{}};
    }
    function reset(){
      mode='';key='';guideIndex=-1;
      draw();
    }
    function draw(){
      const id=printer.id,db=getService(),today=day(Date.now());
      journal?.select(id);
      const reading=hours(id,ctx),current=meter(id,ctx),stamp=current.timestamp;
      previous=JSON.stringify(db.meters)+today;
      const overview=printers.map(p=>{
        const entry=db.meters[p.id];
        const hours=entry?.reading??null;
        const scheduled=db.tasks.filter(t=>t.device===p.id);
        const dueNow=scheduled.filter(t=>due(t,hours,today).level==='due').length;
        const caption=entry?.lower?'Check reading':dueNow?dueNow+' due':hours==null?'Awaiting report':entry.source+' · '+date(entry.timestamp);
        return '<button type="button" data-meter="'+e(p.id)+'" aria-pressed="'+(p.id===id)+'"><b>'+e(p.name)+'</b><span>'+
          (hours==null?'—':decimal(hours)+' h')+'</span><small class="'+(entry?.lower||dueNow?'rc-due':'')+'">'+e(caption)+'</small></button>';
      }).join('');
      const tasks=db.tasks.filter(t=>t.device===id);
      const log=db.log.filter(t=>t.device===id).sort((a,b)=>b.date.localeCompare(a.date));
      const guides=list(ctx.guides?.(printer));
      const guide=guides[guideIndex];
      const task=tasks.find(t=>t.key===key);
      const kind=task?.kind || (guide?.hours?'hours':'days');
      const every=task?.every ?? guide?.hours ?? guide?.days ?? '';
      const source=guide && /^https:\/\//i.test(guide.url) ?
        '<a target="_blank" rel="noopener noreferrer" href="'+e(guide.url)+'">View guide ↗</a>':'';
      const meterLabel=reading===null?'Check printer hours':decimal(reading)+' h';
      const last=reading===null?'No meter reading yet':(current.source==='Printer'?'Printer':'Manual')+' · '+e(date(stamp)+' · '+time(stamp));
      const warning=current.lower?'<p role="alert" class="rc-bad">The printer reported '+decimal(current.lower.reading)+' h on '+
        e(date(current.lower.timestamp)+' at '+time(current.lower.timestamp))+'. This is lower than the saved reading. Check the printer meter. The saved reading is still in use.</p>':'';
      const taskButton=(t,action,label)=>button(action,label,'data-key="'+e(t.key)+'"');
      const scheduleRows=tasks.map(t=>{
        const delta=due(t,reading,today);
        const unit=t.kind==='hours'?' h':t.every===1?' day':' days';
        const from=t.kind==='hours'?decimal(t.from)+' h':date(t.from+'T12:00:00');
        return '<div class="rc-task"><div><b>'+e(t.name)+'</b><small>Every '+e(t.every)+unit+' · From '+e(from)+'</small></div>'+
          '<div><small>Next service</small><b>'+e(delta.next)+'</b></div>'+
          '<div><strong class="rc-'+delta.level+'">'+e(delta.label)+'</strong>'+
          (t.kind==='hours' && reading!==null?'<small>As of last reading</small>':'')+'</div>'+
          '<div class="rc-actions">'+taskButton(t,'edit','Edit')+taskButton(t,'log','Log service')+'</div></div>';
      }).join('');
      const guideSelect=guides.length && !task?'<label>Starting point<select name="guide"><option value="-1">Custom schedule</option>'+
        guides.map((g,i)=>'<option value="'+i+'" '+(guideIndex===i?'selected':'')+'>'+e(g.name)+'</option>').join('')+'</select></label>':'';
      const editor=mode==='schedule'?'<form class="rc-editor" data-form="schedule">'+guideSelect+
        (guide?'<p>'+e(guide.note)+' '+source+(!every&&!/choose your own interval/i.test(guide.note)?' Choose your own interval.':'')+'</p>':'')+
        '<label>Task<input name="task" maxlength="140" required value="'+e(task?.name??guide?.name??'')+'" placeholder="Service task"></label>'+
        '<div class="rc-fields"><label>Repeat every<input type="number" min="1" max="100000" required name="every" value="'+e(every)+'"></label>'+
        '<label>Interval<select name="kind"><option value="hours" '+(kind==='hours'?'selected':'')+'>Printer hours</option><option value="days" '+(kind==='days'?'selected':'')+'>Calendar days</option></select></label>'+
        '<label data-when="hours" '+(kind==='hours'?'':'hidden')+'>Hours at last service<input name="fromHours" type="number" step="any" min="0" max="10000000" required '+(kind==='hours'?'':'disabled')+' value="'+e(task?.kind==='hours'?task.from:'')+'" placeholder="Meter reading"></label>'+
        '<label data-when="days" '+(kind==='hours'?'hidden':'')+'>Start or last service<input name="fromDate" type="date" max="'+today+'" required '+(kind==='hours'?'disabled':'')+' value="'+e(task?.kind==='days'?task.from:today)+'"></label></div>'+
        '<div class="rc-actions"><button class="rc-primary">Save schedule</button>'+button('cancel','Cancel')+(task?button('remove','Remove schedule','class="rc-bad"'):'')+'</div></form>':
        mode==='log'&&task?'<form class="rc-editor" data-form="log"><b>'+e(task.name)+'</b>'+
        '<div class="rc-fields"><label>Service date<input type="date" name="date" required max="'+today+'" value="'+today+'"></label>'+
        '<label>Hours at completion<input type="number" name="reading" min="0" max="10000000" step="any" '+(task.kind==='hours'?'required':'placeholder="Optional"')+'></label>'+
        '<label>Note<input name="note" maxlength="180" placeholder="Optional"></label></div>'+
        '<label class="rc-checkbox"><input type="checkbox" name="alsoMeter">Use this as today’s printer reading</label>'+
        '<div class="rc-actions"><button class="rc-primary">Save service</button>'+button('cancel','Cancel')+'</div></form>':
        mode==='remove'&&task?'<div class="rc-editor"><b>Remove '+e(task.name)+' from the schedule?</b><p>The service log will stay here.</p><div class="rc-actions">'+
        button('confirm','Remove schedule','class="rc-bad"')+button('cancel','Cancel')+'</div></div>':'';
      box.innerHTML=(mode?'':'<div class="rc-fleet" aria-label="Lifetime print hours">'+overview+'</div>')+
        '<div class="fixLinks">'+(window.CircuitHelp?.care(printer.model)||'')+(window.CircuitHelp?.learn()||'')+'</div>'+
        (!mode&&window.CircuitCare?window.CircuitCare.summary(ctx):'')+
        '<div class="rc-head">'+printerSelect(ctx,id)+'<span>'+(ctx.sample?'Sample · ':'')+e(printer.model)+' · Saved in this browser</span></div>'+
        '<div class="rc-meter"><div><small>Printer meter</small><b>'+meterLabel+'</b><small>'+last+'</small></div>'+
        '<form data-form="meter"><label>Current printer hours<input type="number" name="reading" min="0" max="10000000" step="any" required placeholder="Hours"></label><button>Save reading</button></form>'+
        '<div><small>Service due</small><b>'+tasks.filter(t=>due(t,reading,today).level==='due').length+'</b><small>'+tasks.length+' scheduled</small></div></div>'+
        warning+'<p>Printer hours update when the machine sends its total. If the reading is missing or old, you can enter the number from the printer screen. Time spent watching the board never counts toward service.</p>'+
        '<div class="rc-head"><h3>Service schedule</h3>'+button('add','Add schedule','class="rc-primary"')+'</div>'+editor+
        (scheduleRows?'<div class="rc-list">'+scheduleRows+'</div>':editor?'':'<div class="rc-empty">No service scheduled for '+e(printer.name)+'. Add a task by printer hours or calendar days.</div>')+
        '<div class="rc-head"><h3>Service log</h3>'+button('export','Export CSV',log.length?'':'disabled')+'</div>'+
        (log.length?'<div class="rc-list">'+log.map(r=>'<div class="rc-log"><b>'+e(r.name)+'</b><span>'+e(date(r.date+'T12:00:00'))+'</span><span>'+
        (r.reading!=null?decimal(r.reading)+' h':'—')+'</span><span>'+e(r.note)+'</span></div>').join('')+'</div>':'<p>No service logged yet.</p>')+
        '<p class="rc-error" role="alert"></p>';
      function error(text){box.querySelector('.rc-error').textContent=text;ctx.message(text);}
      function commit(db){
        if(!save(ctx,'service',db))return error('Unable to save. Check browser storage.');
        reset();
      }
      box.onchange=event=>{
        const field=event.target;
        if(field.name==='printer'){
          printer=printers.find(p=>p.id===field.value)||printer;
          reset();
        } else if(field.name==='guide'){
          guideIndex=Number(field.value);
          draw();
        } else if(field.name==='kind'){
          for(const node of box.querySelectorAll('[data-when]')){
            node.hidden=node.dataset.when!==field.value;
            node.querySelector('input').disabled=node.hidden;
          }
        }
      };
      box.onclick=event=>{
        const device=event.target.closest('[data-meter]')?.dataset.meter;
        if(device){printer=printers.find(p=>p.id===device)||printer;return reset();}
        const control=event.target.closest('[data-rec]');
        if(!control)return;
        const a=control.dataset.rec;
        if(a==='export')return download(ctx,'service',[['Printer','Task','Date','Meter hours','Note'],...log.map(r=>[printer.name,r.name,r.date,r.reading,r.note])]);
        if(a==='cancel')return reset();
        if(a==='confirm'&&task){
          const data=getService();
          data.tasks=data.tasks.filter(t=>t.device!==id || t.key!==key);
          return commit(data);
        }
        if(a!=='remove')key=control.dataset.key||'';
        guideIndex=-1;
        mode=a==='add'||a==='edit'?'schedule':a;
        draw();
        box.querySelector('.rc-editor')?.scrollIntoView({block:'nearest'});
      };
      box.onsubmit=event=>{
        event.preventDefault();
        const form=event.target,data=getService(),fields=new FormData(form);
        const action=form.dataset.form,now=Date.now();
        const value=fields.get('reading') ? Number(fields.get('reading')) : null;
        const existing=data.tasks.find(t=>t.device===id&&t.key===key);
        if(action==='meter'){
          data.meters[id]={reading:value,timestamp:now,source:'Manual'};
        }else if(action==='schedule'){
          const name=fields.get('task').trim(),kind=fields.get('kind');
          const from=kind==='hours'?Number(fields.get('fromHours')):fields.get('fromDate');
          if(!name)return error('Enter a task name.');
          const changes={name,kind,from,every:Number(fields.get('every'))};
          if(existing)Object.assign(existing,changes);
          else if(!key)data.tasks.push({...changes,device:id,key:now.toString(36)});
          else return error('This schedule changed in another tab. Reopen Service.');
        }else if(action==='log'&&existing){
          const date=fields.get('date');
          if(fields.has('alsoMeter')){
            if(value==null || date!==day(now))return error('Enter today’s meter reading or clear the checkbox.');
            data.meters[id]={reading:value,timestamp:now,source:'Manual'};
          }
          existing.from=existing.kind==='hours'?value:date;
          data.log.unshift({device:id,name:existing.name,date,reading:value,note:fields.get('note').trim()});
        }else return error('This schedule changed in another tab. Reopen Service.');
        commit(data);
      };
    }
    draw();
    return ()=>{
      if(mode || box.contains(document.activeElement) || box.querySelector('[data-form=meter] input')?.value)return;
      if(previous!==JSON.stringify(getService().meters)+day(Date.now()))draw();
    };
  }
  function mount(root,ctx,tab){
    const records='<section class="rc-records rc-primary-list"></section>';
    const journal='<section class="rc-records pp-panel"></section>';
    root.innerHTML=tab==='history'?journal+records:records+journal;
    const box=root.querySelector('.rc-primary-list'),panel=root.querySelector('.pp-panel');
    if(!devices(ctx).length){
      box.innerHTML='<p>No visible printers.</p>';
      if(tab==='history')window.CircuitPassports?.mount(panel,ctx,tab,()=>{});
    }
    else if(tab==='service')return mountService(box,ctx,panel);
    else if(tab==='standings')return mountStandings(box,ctx,panel);
    else return mountHistory(box,ctx,panel);
  }
  function leaders(ctx){
    const rows=standings(ctx,history(ctx),'rate').filter(p=>p.count);
    if(!rows.length)return '<span class="rankNote">Standings start with the first tracked result.</span>';
    const mark=p=>{
      const title=ctx.esc(p.name+' · '+p.finished+' of '+p.count+' finished · '+p.failed+' failed');
      return '<span class="rankStat" title="'+title+'"><small>'+String(p.rank).padStart(2,'0')+'</small>'+
        '<b>'+ctx.esc(p.name)+'</b><strong>'+percent(p.rate)+'</strong><em>'+p.finished+'/'+p.count+'</em></span>';
    };
    return '<span class="rankEntries">'+rows.slice(0,10).map(mark).join('')+'</span>';
  }
  window.CircuitRecords=Object.freeze({mount,observe,chart,hours,observedHours,leaders});
})();
