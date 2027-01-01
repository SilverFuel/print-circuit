// Owner-only. A booking is an intention, a Studio handoff is permission to
// review, and an inspection is the only event that credits physical output.
(() => {
  'use strict';
  const minute=60000;
  const currencies=['USD','CAD','EUR','GBP','AUD','NZD','JPY','INR'];
  const stateName={reserved:'Reserved',printing:'Printing',passed:'Passed',partial:'Partial',failed:'Failed',cancelled:'Cancelled'};
  const handoffs={approved:'Awaiting host handoff',opened:'Studio open requested',claimed:'File claimed',uncertain:'Check handoff'};
  const active=r=>['reserved','printing'].includes(r.status);
  const number=n=>n.toLocaleString(undefined,{maximumFractionDigits:3});
  const grams=n=>n==null?'Unknown':number(n)+' g';
  const pieces=n=>n+(n===1?' piece':' pieces');
  const time=ms=>new Date(ms).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const day=ms=>new Date(ms).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric'});
  const stamp=ms=>day(ms)+' · '+time(ms);
  const windowText=(a,b)=>stamp(a)+' – '+(day(a)===day(b)?time(b):stamp(b));
  const duration=seconds=>{
    const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,s=Math.round(seconds%60);
    return [h&&h+' h',m&&m+' min',s&&s+' s'].filter(Boolean).join(' ')||'0 min';
  };
  const money=(amount,currency)=>amount===null?'Unpriced':amount.toLocaleString(undefined,
    {style:'currency',currency,currencyDisplay:'code',maximumFractionDigits:Math.abs(amount)<1?4:2});
  const clockInput=value=>{
    const d=new Date(value);
    return new Date(value-d.getTimezoneOffset()*minute).toISOString().slice(0,16);
  };
  function instant(value) {
    const ms=new Date(value).getTime();
    if (!Number.isFinite(ms)||clockInput(ms)!==value) throw Error('Choose a valid local date and time.');
    return ms;
  }
  // Mirror the host's occupied intervals as an editing aid. The host checks
  // the interval again at quote, reservation and physical start.
  function nextOpening(runs,printer,earliest,seconds,prep,cool,omit) {
    const span=seconds*1000+(prep+cool)*minute;
    const blocks=runs.filter(r=>printer&&active(r)&&r.printer.id===printer&&r.id!==omit)
      .map(r=>r.started?{start:r.started,end:r.started+r.plate.seconds*1000+r.cool*minute}:r)
      .sort((a,b)=>a.start-b.start);
    let start=Math.ceil(earliest/minute)*minute;
    for (const block of blocks) {
      if (start+span<=block.start) break;
      if (start<block.end) start=Math.ceil(block.end/minute)*minute;
    }
    return {start,end:start+span};
  }
  const spool=r=>[r.brand,r.material,r.color.toUpperCase(),r.code].filter(Boolean).join(' · ');
  const short=id=>id.slice(0,8);
  const free=roll=>window.CircuitProductionInsights.freeStock(roll);
  const amountFields=['watts','energy','machine','labor','minutes','extra'];
  const names={rolls:'Rolls',planner:'Orders',passports:'Passports',calibrations:'Calibrations',projects:'Projects',costPresets:'Rate presets'};
  function mount(root,{call,esc,icon,svg,dialog,mobile,view,safeMessage,stock,accept,workshop,slices,model,library}) {
    const find=selector=>root.querySelector(selector);
    const events=new AbortController();
    const ready=()=>!events.signal.aborted&&root.isConnected;
    const button=(action,label,kind='',extra='')=>'<button type="button" class="btn '+kind+'" data-pd="'+action+'" '+extra+'>'+label+'</button>';
    const submit=label=>'<button class="btn primary" type="submit">'+label+'</button>';
    const option=(value,label,current)=>'<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(label)+'</option>';
    const select=(name,label,choices)=>'<label>'+label+'<select name="'+name+'">'+choices+'</select></label>';
    const numeric=(name,label,value,step='any',max=1e6,required=true)=>'<label>'+label+
      '<input name="'+name+'" type="number" inputmode="'+(step===1?'numeric':'decimal')+'" min="0" max="'+max+'" step="'+step+
      '" value="'+esc(value??'')+'"'+(required?' required':'')+'></label>';
    const consent=text=>'<label class="pd-consent"><input type="checkbox" name="confirmed" autocomplete="off" required><span>'+text+'</span></label>';
    const spec=rows=>'<dl class="pd-spec">'+rows.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>';
    const rowButton=(op,label,id,kind='')=>button(op,label,kind,'data-run="'+esc(id)+'"');
    const go=id=>{view={id};draft=undefined;draw();};
    const selected=()=>data.runs.find(r=>r.id===view.id);
    const home=()=>{view={...scope,tab};draft=undefined;draw();};
    const localNow=()=>data.now+Math.round(performance.now()-received);
    const entry=()=>view.job?{job:view.job,sha256:view.sha256}:{};
    const scope=view.model?{model:view.model,version:view.version,title:view.title}:{};
    let tab=view.tab||'schedule',insights,received,data,busy=false,draft,mode='',limit=14,query='';
    let revision=0,preview=null,ticking=false,stale=false,pending;
    function notify(text='',warn=false) {
      const el=find('.pd-message');
      if (!el) return;
      el.textContent=text;
      el.classList.toggle('pd-warn',warn);
      if (text&&warn) el.scrollIntoView({block:'nearest'});
    }
    function set(html,update=false) {
      revision++;
      insights?.destroy();
      insights=null;
      const previous=dialog.scrollTop;
      const focused=update&&root.contains(document.activeElement)?document.activeElement:null;
      const action=focused?.dataset.pd,run=focused?.dataset.run;
      const caret=focused?.type==='search'?[focused.selectionStart,focused.selectionEnd]:null;
      const backTitle=mode==='quote'?'Booking':view.returnTo==='library'?'Models':view.returnTo==='model'?'Model':
        view.id||view.job||mode==='compare'?'Production':scope.model?'Model':'Models';
      root.innerHTML='<div class="pd-top">'+button('back',icon('arrow')+backTitle,'link')+
        '<div class="pd-actions">'+button('reload',svg('restore',16)+'Refresh','link')+'</div></div>'+
        '<div class="pd-message" role="status"></div><div class="pd-stale" role="status"></div>'+html;
      dialog.scrollTop=update?previous:0;
      if (action||caret) queueMicrotask(()=>{
        if (!ready()) return;
        if (caret) {
          const search=find('.pd-search input');
          search?.focus({preventScroll:true});
          search?.setSelectionRange(...caret);
        } else [...root.querySelectorAll('[data-pd]')].find(el=>el.dataset.pd===action&&el.dataset.run===run)?.focus({preventScroll:true});
      });
      if (!update) find('h3')?.focus({preventScroll:true});
      queueMicrotask(covers);
    }
    const heading=(title,detail='',actions='')=>'<div class="pd-head"><div><h3 tabindex="-1">'+esc(title)+'</h3>'+
      (detail?'<p>'+esc(detail)+'</p>':'')+'</div><div class="pd-actions">'+actions+'</div></div>';
    // Two readers, capped to the visible part of the list. Blobs never enter
    // a URL, local storage, a service worker cache or an external renderer.
    async function covers() {
      const current=revision,canvases=[...root.querySelectorAll('canvas[data-cover]')];
      const loaded=new Map();
      async function read() {
        while (ready()&&current===revision&&canvases.length) {
          const canvas=canvases.shift(),id=canvas.dataset.cover,key=id+'-'+canvas.dataset.version;
          try {
            if (!loaded.has(key)) loaded.set(key,call('thumbnail',{id,version:Number(canvas.dataset.version)}));
            const image=await createImageBitmap(await loaded.get(key));
            if (current===revision&&canvas.isConnected) {
              canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
              canvas.dataset.ready='true';
            }
            image.close();
          } catch { /* Closed or unindexed versions retain the cube. */ }
        }
      }
      await Promise.all([read(),read()]);
    }
    const cover=plate=>'<span class="pd-cover">'+icon('cube',28)+'<canvas aria-hidden="true" width="384" height="272" data-cover="'+
      esc(plate.model)+'" data-version="'+plate.version+'"></canvas></span>';
    const badge=r=>'<span class="pd-badge pd-'+r.status+'">'+stateName[r.status]+'</span>';
    const swatch=roll=>'<span class="pr-swatch" aria-hidden="true" style="--pr-color:'+esc(roll.color)+'"></span>';

    function setup() {
      const action=mobile?'On the host computer, open Workshop → Plan → Open production and review the browser records.':
        'Use the owner browser that holds your Workshop records. Close other Workshop tabs and save a backup first.';
      set(heading('Production','Plan verified slices, reserve filament and inspect finished pieces.')+
        '<section class="pd-setup pd-box">'+icon('layer',36)+'<h4>Set up shared production</h4><p>'+action+'</p>'+
        (mobile?button('reload','Check again','primary'):
          '<p>Review a copy of your rolls, orders, passports, calibrations, projects and rate presets. The host will share production with your enrolled devices. The original browser copy stays in place.</p>'+
          '<p>Printer connections, credentials, service records and automatic observations stay separate.</p>'+
          '<div class="pd-actions">'+button('backup','Open Backup')+button('compare','Review browser records','primary')+'</div>')+'</section>');
    }
    async function compare() {
      const source=stock();
      const result=await call('production-preview',source);
      if (!ready()) return;
      preview=result;
      mode='compare';
      const rows=Object.entries(names).map(([key,name])=>'<div><span>'+name+
        (result.different?.includes(key)?' <small class="pd-warn">Changed</small>':'')+'</span><b>'+result.local[key]+
        '</b><b>'+(result.active?result.host[key]:result.local[key])+'</b></div>').join('');
      const rolls=source.records.rolls;
      set(heading('Review Workshop records','Nothing changes during this comparison.')+
        '<section class="pd-box pd-compare"><div class="pd-counts"><div><b>Section</b><b>Browser</b><b>'+
        (result.active?'Host':'To copy')+'</b></div>'+rows+'</div>'+
        (rolls.length?'<p>'+grams(rolls.reduce((sum,r)=>sum+r.grams,0))+' on hand · '+esc(rolls.slice(0,3).map(spool).join(', '))+'</p>':'')+
        (result.active?'<p>'+(result.different.length?
          (result.matches?'The browser still has the original import.':'This browser differs from the original import.')+
          ' Review the marked sections on the host, even when counts match. Copies are never merged automatically.':
          'All six sections match the current host records.')+
          '</p>'+button('home','Back to production'):
          '<p>Future edits to these six sections will use shared host storage. Other browser records stay here. Keep the entire private models.local folder together when backing up production.</p>'+
          '<form data-flow="enable">'+consent('I checked the records and want to use this copy on the host.')+
          '<div class="pd-actions">'+button('home','Cancel')+submit('Enable shared production')+'</div></form>')+'</section>');
    }
    function observed(run) {
      if (!run.printer.id) return 'Unassigned';
      if (!run.observed||run.observed==='unknown') return 'Printer status unknown';
      return 'Printer reports '+run.observed;
    }
    function nextStep(r) {
      if (r.status==='printing') return r.observed==='finished'?'Inspect output':
        r.observed==='unknown'?'Check printer in person':r.observed==='failed'?'Inspect failed print':'Await inspection';
      if (r.status==='reserved') {
        if (!r.printer.id) return 'Assign printer';
        if (r.printer.model==='H2C') return 'Manual in Studio';
        if (r.plate.warnings.length) return 'Check slice warnings';
        if (['opened','claimed'].includes(r.handoff)) return 'Confirm physical start';
        return handoffs[r.handoff]||'Review for Studio';
      }
      if (r.supersededBy) return 'Plate replaced';
      if (!r.outcome) return 'Stock released';
      return r.outcome.good+' / '+r.plate.copies+' good';
    }
    function timing(r) {
      const now=localNow(),started=r.started||r.start+r.prep*minute;
      const end=started+r.plate.seconds*1000;
      if (r.status==='reserved') return r.start<now?'Scheduled start passed':duration(Math.ceil((r.start-now)/minute)*60)+' to prep';
      if (r.observed==='unknown') return 'Awaiting a fresh report';
      if (r.observed==='paused') return 'Check the printer';
      if (['finished','failed'].includes(r.observed)) return 'Inspection required';
      return end<=now?'Estimate elapsed':duration(Math.ceil((end-now)/minute)*60)+' left · estimate';
    }
    function runRow(r) {
      const plate=r.plate,open=active(r),when=open?r.started||r.start:r.finished;
      return '<button type="button" class="pd-row" data-pd="run" data-run="'+r.id+'">'+
        '<span class="pd-when"><b>'+time(when)+'</b><small>'+esc(day(when))+'</small></span>'+
        cover(plate)+'<span class="pd-name"><strong>'+esc(plate.title)+'</strong><small>v'+plate.version+' · '+pieces(plate.copies)+
        ' · '+esc(r.printer.name)+'</small></span><span class="pd-material">'+swatch(r.roll)+'<span>'+esc(r.roll.material)+
        '<small>'+(open?grams(r.held)+' held':r.outcome?grams(r.outcome.grams)+' used':'Released')+'</small></span></span>'+
        '<span class="pd-action">'+badge(r)+'<small>'+esc(nextStep(r))+'</small></span>'+icon('right',17)+'</button>';
    }
    function filtered() {
      return data.runs.filter(r=>!scope.model||r.plate.model===scope.model&&r.plate.version===scope.version);
    }
    const byTime=(a,b)=>(a.started||a.start)-(b.started||b.start);
    function list() {
      const history=tab==='history',lower=query.trim().toLowerCase();
      const shown=filtered().filter(r=>active(r)!==history&&(!lower||
        [r.plate.title,r.printer.name,r.roll.material,r.roll.code,r.roll.brand,r.status,r.outcome?.reason,short(r.id)].join(' ').toLowerCase().includes(lower)));
      shown.sort(history?(a,b)=>b.finished-a.finished:byTime);
      find('.pd-list').innerHTML=shown.length?shown.slice(0,limit).map(runRow).join('')+
        (shown.length>limit?button('more','Show more','pd-more'):''):
        '<div class="pd-empty">'+icon(history?'clock':'layer',30)+'<h4>'+(lower?'No matching runs':history?'No closed runs yet':'No runs scheduled')+'</h4>'+
        '<p>'+(lower?'Try another model name, outcome or printer.':history?'Inspected and cancelled runs will appear here.':
          'Choose a completed slice to check its material, time and cost before reserving.')+'</p>'+
        (history||lower?button('schedule','View schedule'):button('jobs','Choose a slice','primary'))+'</div>';
    }
    function rail() {
      const rolls=data.rolls.filter(r=>r.reserved>0||free(r)<=r.low).sort((a,b)=>free(a)-free(b));
      return '<aside class="pd-rail">'+
        '<section class="pd-box"><div class="pd-sub"><h4>Stock</h4>'+(!mobile?button('rolls','Filament '+icon('right',15),'link'):'')+'</div>'+
        (rolls.slice(0,7).map(r=>'<div class="pd-stock">'+swatch(r)+'<div><b>'+esc([r.brand,r.material].filter(Boolean).join(' '))+
          '</b><small>'+esc(r.code)+'</small><small>'+grams(r.reserved)+' held · <span class="'+(free(r)<=r.low?'pd-low':'')+'">'+grams(free(r))+' free</span></small>'+
          '<meter value="'+Math.max(0,free(r))+'" max="'+r.capacity+'" aria-label="Free stock"></meter></div></div>').join('')||
          '<p>'+(data.rolls.length?'No low or reserved rolls.':'Add a roll in Filament on the host to reserve stock.')+'</p>')+
        (rolls.length>7?'<p>Showing 7 of '+rolls.length+' rolls with holds or low stock.</p>':'')+
        '<small>Free stock excludes holds from orders and production runs.</small></section>'+
        (!mobile?'<section class="pd-box pd-links"><h4>Workshop</h4>'+button('plan','Order planner '+icon('right'))+
          button('rates','Cost presets '+icon('right'))+button('passports','Print passports '+icon('right'))+
          button('backup','Backup '+icon('right'))+button('compare','Compare browser copy '+icon('right'))+'</section>':'')+'</aside>';
    }

    function dashboard(update) {
      const all=filtered(),open=all.filter(active).sort(byTime),printing=open.filter(r=>r.status==='printing');
      const focus=printing[0]||open[0];
      const sections=[['schedule','Schedule'],['history','History'],['insights','Insights']];
      const tabs='<div class="pd-tabs" role="group" aria-label="Production views">'+sections.map(([key,label])=>
        button(key,label,'','aria-pressed="'+(key===tab)+'"')).join('')+'</div>';
      const caption=scope.model?scope.title+' · v'+scope.version:'Host workshop';
      const head=heading('Production',caption,
        (scope.model?button('all','All models'):'')+button('jobs',icon('layer',18)+'Choose slice','primary'));
      if (tab==='insights') {
        if (update&&insights) return insights.update(all);
        set(head+tabs+'<div class="pd-insights"></div>',update);
        insights=window.CircuitProductionInsights.mount(find('.pd-insights'),{runs:all,esc,icon,open:go});
        return;
      }
      const summary=tab==='history'?'<div class="pd-sub"><h4>Closed runs</h4>'+
        '<label class="pd-search">'+icon('find',18)+'<input type="search" placeholder="Find a run" value="'+esc(query)+'" aria-label="Find a run"></label></div>':
        '<div class="pd-sub"><h4>'+open.length+' scheduled or in progress</h4><small>Local time</small></div>';
      const highlight=tab==='schedule'&&focus?
        '<section class="pd-feature"><div class="pd-lane" aria-hidden="true"><b>'+String(data.runs.length-data.runs.indexOf(focus)).padStart(2,'0')+'</b></div>'+
        '<div class="pd-focus"><small>'+(printing.length?'In progress':'Up next')+' · '+esc(focus.printer.name)+'</small>'+
        '<h4>'+esc(focus.plate.title)+'</h4><p>'+esc(nextStep(focus))+' · '+esc(timing(focus))+'</p></div>'+
        '<div class="pd-sectors">'+track(focus)+rowButton('run','View run '+icon('right',16),focus.id)+'</div></section>':'';
      set(head+tabs+highlight+'<div class="pd-grid"><section>'+summary+'<div class="pd-list"></div></section>'+
        rail()+'</div>',update);
      list();
    }
    function track(r) {
      const point=r.outcome?4:r.started?3:r.handoff==='approved'?1:['opened','claimed'].includes(r.handoff)?2:1;
      return '<ol class="pd-track" aria-label="Run progress">'+['Reserved','Studio','Printing','Inspected'].map((label,i)=>
        '<li class="'+(i<point&&r.status!=='cancelled'?'pd-done':'')+'">'+label+'</li>').join('')+'</ol>';
    }
    function ratesPanel(r) {
      const cost=o=>o===null?'Unpriced':money(o,r.rates.currency);
      const rates=r.rates;
      const price=r.roll.price&&r.roll.paidIn?money(r.roll.price,r.roll.paidIn)+' / '+grams(r.roll.capacity):'Unpriced';
      return '<details class="pd-box pd-rates"><summary>Cost breakdown</summary><div class="pd-prices">'+
        '<div><b>Item</b><b>Estimated</b>'+(r.outcome?'<b>Recorded</b>':'')+'</div>'+
        [['filament','Filament'],['energy','Electricity'],['machine','Machine'],['labor','Labor'],['extra','Extras'],['total','Total']]
          .map(([key,label])=>'<div><span>'+label+'</span><b>'+cost(r.estimate[key])+'</b>'+
            (r.outcome?'<b>'+cost(r.outcome.cost[key])+'</b>':'')+'</div>').join('')+'</div>'+
        spec([['Roll price',price],['Power',rates.watts+' W'],['Electricity',cost(rates.energy)+' / kWh'],
          ['Machine',cost(rates.machine)+' / h'],['Labor',cost(rates.labor)+' / h · '+rates.minutes+' min']])+
        '<p>Print time sets energy and machine cost. The stock margin stays out of estimated usage. Recorded costs use measured grams and minutes with the saved rates.</p></details>';
    }
    function evidence(plate) {
      return '<details class="pd-box pd-proof"><summary>Plate and file details</summary>'+
        spec([['Version','v'+plate.version+' · Plate 1'],['Printer',plate.printerModel+' · '+plate.nozzle+' mm'],
          ['Build plate',plate.plate],['Process',plate.process],['Filament',plate.filament],['Pieces',plate.copies]])+
        '<small>Original SHA-256</small><code>'+esc(plate.sourceHash)+'</code><small>Sliced SHA-256</small><code>'+esc(plate.sha256)+'</code>'+
        button('result',icon('layer')+'View slice and layers')+'</details>';
    }
    function identity(p) {
      const title=view.libraryRepeat?scope.title:p.title;
      return '<div class="pd-id">'+cover(p)+'<div><b>'+esc(title)+'</b>'+
        (title!==p.title?'<small>Saved as '+esc(p.title)+'</small>':'')+'<small>v'+p.version+' · Plate 1 · '+pieces(p.copies)+
        '</small><small>'+esc(p.printerModel)+' · '+p.nozzle+' mm · '+esc(p.material)+'</small></div></div>'+
        p.warnings.map(w=>'<p class="pd-warn">'+esc(w)+'</p>').join('');
    }
    function snapshot(r, includeIdentity=true) {
      const c=r.outcome?.cost||r.estimate;
      return '<div class="pd-box">'+(includeIdentity?identity(r.plate):'')+
        spec([['Printer',r.printer.name],['Booking',windowText(r.start,r.end)],
          ['Setup / turnaround',r.prep+' min / '+r.cool+' min'],['Slice',grams(r.plate.grams)+' · '+duration(r.plate.seconds)],
          ['Roll',spool(r.roll)],[active(r)?'Reserved':'Original hold',grams(r.held)+' incl. '+grams(r.margin)+' extra'],
          [r.outcome?'Recorded cost':'Estimated cost',money(c.total,c.currency)]])+
        (c.total===null?'<small>Roll price is missing or in another currency. Total cost is unknown.</small>':'')+
        '</div>'+ratesPanel(r)+evidence(r.plate);
    }

    function station(plate,printer,start) {
      const choices=data.printers.filter(p=>p.model===plate.printerModel);
      return select('printer','Printer',option('','Unassigned',printer)+choices.map(d=>
        option(d.id,d.name+' · '+d.model+' · '+(d.connection==='live'?d.state:'status unknown'),printer)).join(''))+
        '<label>Prep starts · local time<input name="start" type="datetime-local" required value="'+esc(start)+'"></label>';
    }
    const timingHint='<div class="pd-opening"><small role="status"></small>'+button('opening','Use next opening','link','hidden')+'</div>';
    function showOpening(form,apply=false) {
      const f=form.elements,move=form.dataset.flow==='move'?selected():null;
      const plate=move?.plate||data.plate;
      const button=form.querySelector('[data-pd=opening]'),note=button.previousElementSibling;
      button.hidden=true;
      note.textContent='';
      if (!f.start.value || !move&&(!f.prep.value||!f.cool.value||!f.prep.validity.valid||!f.cool.validity.valid)) return;
      let requested;
      try { requested=instant(f.start.value); } catch { return; }
      const {start,end}=nextOpening(data.runs,f.printer.value,Math.max(requested,localNow()),plate.seconds,
        move?.prep??Number(f.prep.value),move?.cool??Number(f.cool.value),move?.id||view.replaces);
      if (apply) f.start.value=clockInput(start);
      const clash=!apply&&start>requested;
      button.hidden=!clash;
      note.classList.toggle('pd-warn',clash);
      const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'local time';
      note.textContent=(clash?'Next opening · '+windowText(start,end):'Clear by '+stamp(end))+' · '+zone;
    }
    const canRecord=r=>!!r.observed&&!['unknown','failed','paused'].includes(r.observed);
    function reservation(run) {
      const h2=run.plate.printerModel==='H2C';
      const fresh=canRecord(run);
      const handed=['opened','claimed'].includes(run.handoff);
      const review=button('review',icon('nozzle')+(run.handoff?'Review handoff':'Review for print'),'primary');
      let action='';
      if (!run.printer.id) action='<p>Assign this booking to a matching printer to continue.</p>';
      else if (!h2&&run.plate.warnings.length)
        action='<p>Resolve the Studio warnings with a new slice before a P1S review.</p>'+button('reslice','Revise slice');
      else if (!h2&&!handed) action='<p>'+(run.handoff==='approved'?'The host must open or claim the approved file.':
        run.handoff==='uncertain'?'Check Studio and the printer queue, then reconcile on the host.':
        'Review the exact plate, reserved roll, AMS slot and live P1S checks. Confirm the final print in Studio.')+'</p>'+review;
      else {
        action=h2?'<p>H2C is manual only. Open the result and inspect the plate, hotends and AMS routing in Studio. Start it there yourself.</p>'+
          button('result','View H2C slice'):'<p>Verify the exact file, printer and slot. Confirm Print in Studio and check that this job has started.</p>'+
          button('review','Review handoff','link');
        action+='<form data-flow="start"'+(fresh?'':' hidden')+'>'+consent(h2?'I checked the H2C setup and started this plate manually in Studio.':
          'I confirmed this plate in Studio and verified the physical start on '+esc(run.printer.name)+'.')+
          submit('Record start')+'</form>';
        action+='<p class="pd-warn" data-wait'+(fresh?' hidden':'')+'>Wait for a current printer report before recording a start.</p>';
      }
      const move=run.handoff?'<p>Revoke or reconcile the handoff on the host before moving or cancelling.</p>':
        '<details class="pd-box"><summary>Move or assign printer</summary><form data-flow="move">'+
        station(run.plate,run.printer.id,clockInput(Math.ceil(Math.max(localNow(),run.start)/minute)*minute))+
        timingHint+'<p>Turnaround is included. Overlapping bookings are blocked.</p>'+submit('Update booking')+'</form></details>'+
        '<details class="pd-box"><summary>Cancel reservation</summary><form data-flow="cancel">'+
        consent('This plate never started. Release the '+grams(run.held)+' hold.')+submit('Cancel reservation')+'</form></details>';
      return '<section class="pd-box pd-next"><h4>'+esc(nextStep(run))+'</h4><small data-live>'+esc(observed(run))+
        ' · '+esc(timing(run))+'</small>'+action+'</section>'+move+
        (!run.handoff&&(!run.plate.warnings.length||h2)?button('reslice','Revise slice and recheck booking','link'):'');
    }
    function inspection(run) {
      const n=run.plate.copies;
      return '<section class="pd-box pd-next"><h4>Inspect '+pieces(n)+'</h4><small>Start recorded '+esc(stamp(run.started))+
        '</small><p data-live>'+esc(observed(run))+' · '+esc(timing(run))+'</p>'+
        '<p>Check the physical parts first. A printer report alone never credits stock. Count unfinished pieces as rejected.</p>'+
        '<form data-flow="finish"><div class="pd-fields">'+numeric('good','Good pieces','',1,n)+
        numeric('rejected','Rejected pieces','',1,n)+numeric('grams','Total used (g)','',.01)+numeric('minutes','Print time (min)','')+'</div>'+
        '<small data-tally>Count all '+n+' before saving. Include startup, supports and purge in measured usage.</small>'+
        '<div class="pd-rejection" hidden>'+numeric('waste','Waste (g) · optional','',.01,1e6,false)+
        '<label>Why were pieces rejected?<textarea rows="2" name="reason" maxlength="500"></textarea></label></div>'+
        consent('I checked the quantities and cleared the plate after cooling. This records usage once.')+
        submit('Save inspection')+'</form></section>';
    }
    function closed(run) {
      const o=run.outcome;
      const child=data.runs.find(r=>r.repeatOf===run.id&&r.status!=='cancelled');
      let actions='';
      if (run.supersededBy) actions=rowButton('run','View replacement',run.supersededBy);
      else if (run.status==='cancelled'&&run.repeatOf) actions=rowButton('run','View original',run.repeatOf);
      else if (o?.rejected&&child) actions=rowButton('run','View retry',child.id);
      else if (run.handoff) actions='<p>Verify the printer queue and reconcile this handoff on the host before repeating.</p>'+
        button('review','Review handoff');
      else if (run.status==='partial') actions=button('retry','Prepare '+pieces(o.rejected)+' again','primary')+
        '<p>Slice only the rejected quantity. The accepted pieces remain credited.</p>';
      else actions=button('repeat',svg('restore')+'Repeat run','primary')+
        (run.status==='failed'?button('retry','Adjust settings for retry'):'')+
        '<p>Check the roll, current price and time. Each repeat requires a new review.</p>';
      return '<section class="pd-box pd-next"><h4>'+(o?o.good+' of '+run.plate.copies+' accepted':run.supersededBy?'Reservation replaced':'Reservation cancelled')+
        '</h4><small>'+esc(stamp(run.finished))+'</small>'+
        (o?spec([['Rejected',o.rejected],['Used',grams(o.grams)],['Waste',grams(o.waste)],['Actual time',number(o.minutes)+' min'],
          ['Cost per good piece',o.good?money(o.cost.total===null?null:o.cost.total/o.good,o.cost.currency):'—']])+
          (o.reason?'<p>'+esc(o.reason)+'</p>':''):'<p>The hold was released. No material was deducted.</p>')+actions+'</section>';
    }
    function detail(r,update) {
      const prior=r.replaces||r.repeatOf;
      set(heading(r.plate.title,'Run '+short(r.id)+' · v'+r.plate.version,badge(r))+
        '<div class="pd-pair"><div class="pd-stack pd-main">'+(r.status!=='cancelled'?track(r):'')+
        (r.status==='reserved'?reservation(r):r.status==='printing'?inspection(r):closed(r))+
        (prior?rowButton('run',r.replaces?'Previous booking':'Original run',prior,'link'):'')+'</div>'+
        '<aside class="pd-stack">'+snapshot(r)+button('model',icon('cube')+'Open model version')+'</aside></div>',update);
    }

    function candidates(p) {
      return data.runs.filter(r=>{
        if (r.plate.model!==p.model||r.plate.version!==p.version||r.plate.sourceHash!==p.sourceHash||r.plate.job===p.job) return false;
        if (r.status==='reserved') return !r.handoff;
        return r.outcome?.rejected===p.copies&&!data.runs.some(v=>v.repeatOf===r.id&&v.status!=='cancelled');
      });
    }
    function planForm(p) {
      const from=data.runs.find(r=>r.id===(view.replaces||view.repeatOf));
      // The library shortcut is a read-only entry to the existing booking
      // form. Never fall back to a new, unlinked order after a stale click.
      if (view.libraryRepeat && (!from || from.status!=='passed' || from.plate.job!==p.job ||
          from.plate.sha256!==p.sha256 || from.plate.sourceHash!==p.sourceHash || from.plate.copies!==p.copies ||
          from.plate.model!==p.model || from.plate.version!==p.version ||
          p.model!==scope.model || p.version!==scope.version ||
          data.runs.some(r=>active(r)&&r.plate.model===p.model&&r.plate.version===p.version))) {
        set(heading('Check the latest job','A booking or file changed. Nothing has been reserved.')+
          button('schedule','View schedule')+button('history','Job history'));
        return;
      }
      const plan=draft?.plan;
      const printer=draft?.printer??from?.printer.id??'';
      const rolls=data.rolls.filter(r=>r.compatible);
      const roll=rolls.find(r=>r.id===(plan?.rollId||from?.roll.id));
      const rates=plan?.rates||from?.rates||{currency:roll?.paidIn||rolls[0]?.paidIn||'USD',
        watts:0,energy:0,machine:0,labor:0,minutes:0,extra:0};
      const earliest=nextOpening(data.runs,printer,localNow(),p.seconds,from?.prep??5,from?.cool??10,view.replaces).start;
      const start=plan?.start||(view.replaces&&from&&from.start>localNow()?from.start:earliest);
      const available=r=>window.CircuitProductionInsights.freeStock(r,view.replaces?from:null);
      const options=rolls.map(r=>option(r.id,spool(r)+' · '+grams(available(r))+' free',roll?.id)).join('');
      const same=data.runs.filter(r=>r.plate.job===p.job&&active(r));
      const existing=same.map(r=>rowButton('run','View '+r.status+' run '+short(r.id),r.id)).join('');
      const prior=candidates(p);
      let fields='';
      if (data.prior) fields='<p class="pd-warn">There is an outstanding Studio handoff. Check the original result before booking.</p>'+
        button('review','Review handoff')+existing;
      else if (!rolls.length) fields='<h4>No matching roll</h4><p>Add a '+esc(p.filament.split(' @')[0])+
        ' roll to Filament on the host. Variant names must match the sliced preset.</p>'+(!mobile?button('rolls','Open Filament'):'');
      else fields='<form data-flow="quote"><h4>Booking</h4>'+
        (from?'<p>'+(view.replaces?'Replace pending booking '+short(from.id)+' only after checking the new estimates.':
          'Repeat of '+short(from.id)+' · '+pieces(p.copies)+' · fresh approval required.')+'</p>':
          (existing?'<p>Already reserved or in progress on this plate.</p>'+existing:'')+
          (prior.length?select('source','Link this new plate',option('','New run','')+prior.map(r=>option(r.id,
            (r.status==='reserved'?'Replace booking':'Retry rejects')+' · '+short(r.id)+' · '+stamp(r.start))).join('')):''))+
        select('rollId','Workshop roll',option('','Choose a matching roll',roll?.id||'')+options)+
        '<div data-stock aria-live="polite"></div>'+
        '<div class="pd-fields">'+station(p,printer,clockInput(Math.ceil(start/minute)*minute))+
        numeric('prep','Prep (min)',plan?.prep??from?.prep??5,1,1440)+
        numeric('cool','Cool and clear (min)',plan?.cool??from?.cool??10,1,1440)+'</div>'+
        timingHint+numeric('margin','Extra stock (g)',plan?.margin??from?.margin??2,.01)+
        '<details class="pd-price-editor"><summary>Cost rates · '+esc(rates.currency)+'</summary>'+
        (data.presets.length?select('preset','Workshop rate preset',option('','Custom rates','')+
          data.presets.map((r,i)=>option(i,r.name+' · '+r.currency)).join('')):'')+
        '<p>The roll sets material cost. Enter your shop rates below. Zeros exclude those costs. No exchange rates are applied.</p>'+
        '<div class="pd-fields">'+select('currency','Currency',currencies.map(c=>option(c,c,rates.currency)).join(''))+
        numeric('watts','Average watts',rates.watts)+numeric('energy','Per kWh',rates.energy)+
        numeric('machine','Machine / hour',rates.machine)+numeric('labor','Labor / hour',rates.labor)+
        numeric('minutes','Labor (min)',rates.minutes)+numeric('extra','Extras per plate',rates.extra)+'</div></details>'+
        '<div data-estimate aria-live="polite"></div>'+submit('Review booking')+'</form>';
      const repeat=view.libraryRepeat?'<section class="pd-box pd-repeat"><h4>Last job · '+esc(stamp(from.finished))+'</h4>'+
        spec([['Accepted',pieces(from.outcome.good)],['Time',number(from.outcome.minutes)+' min'],
          ['Used',grams(from.outcome.grams)],['Cost',money(from.outcome.cost.total,from.outcome.cost.currency)]])+
        '<p>Check the roll, printer and rates again. You can review the new cost before you reserve.</p></section>':'';
      set(heading(view.libraryRepeat?'Repeat job':from?'Check the new run':'Plan production','One reservation covers the entire sliced plate.')+
        '<div class="pd-pair"><section class="pd-box pd-main">'+(view.libraryRepeat?identity(p):'')+fields+
        '</section><aside class="pd-stack"><div class="pd-box">'+(view.libraryRepeat?'':identity(p))+
        spec([['Studio estimate',grams(p.grams)+' · '+duration(p.seconds)],['Filament',p.filament],['Build plate',p.plate]])+
        '<p>'+(p.printerModel==='H2C'?'H2C always requires manual setup and printing in Studio.':
          'Each P1S run needs fresh owner approval and final confirmation in Studio.')+'</p></div>'+repeat+evidence(p)+'</aside></div>');
      const form=find('[data-flow=quote]');
      if (form) {
        form.elements.rollId.required=true;
        stockInfo(form);
        showOpening(form);
      }
    }
    function comparePrice(prior,plate,cost) {
      if (!prior?.outcome) return '';
      const comparison=window.CircuitProductionInsights.comparisonCost(prior,plate,cost);
      if (!comparison) return '<small>Only priced runs in the same currency and on the matching version can be compared.</small>';
      if (comparison.kind==='retry') return '<small>Last attempt + this retry · '+
        esc(money(comparison.total,cost.currency))+' estimated for both. Only rejected pieces are being replaced.</small>';
      const {delta}=comparison;
      const before=money(prior.outcome.cost.total,cost.currency);
      const same=before===money(cost.total,cost.currency)||Math.abs(delta)<.0001;
      return '<small>'+(same?'About the same as the last recorded plate.':
        esc(money(Math.abs(delta),cost.currency))+(delta>0?' more':' less')+' than the last recorded plate.')+'</small>';
    }
    function costPreview(form,roll) {
      const f=form.elements,plate=data.plate,currency=f.currency.value;
      const el=find('[data-estimate]');
      find('.pd-price-editor summary').textContent='Cost rates · '+currency;
      if (amountFields.some(k=>!f[k].validity.valid)) {
        el.textContent='Check the cost rates to see an estimate.';
        return;
      }
      const rates={currency};
      for (const k of amountFields) rates[k]=f[k].valueAsNumber;
      const cost=window.CircuitProductionInsights.lineItems(roll,plate.grams,plate.seconds/3600,rates);
      const other=cost.energy+cost.machine+cost.labor+cost.extra;
      const prior=data.runs.find(v=>v.id===view.repeatOf);
      const priced=cost.total!==null;
      const amount=n=>esc(money(n,currency));
      const excluded=[!cost.machine&&'machine time',!cost.energy&&'power',!cost.labor&&'labor'].filter(Boolean);
      const note=!roll?'Choose a roll to include filament.':!roll.price||!roll.paidIn?
        'Add the roll price and currency in Filament.':roll.paidIn!==currency?
        'Roll price is in '+esc(roll.paidIn)+'. Use matching rates. No currency conversion.':'Check the roll capacity and price.';
      const metrics=priced?[['Plate estimate',cost.total],['Per piece · '+plate.copies+' planned',cost.total/plate.copies]]:
        [['Plate estimate',null],['Excluding filament',other]];
      el.innerHTML='<div class="pd-figures">'+metrics.map(([label,n])=>'<div><small>'+label+'</small><b>'+amount(n)+'</b></div>').join('')+'</div>'+
        (priced?'<small>Filament '+amount(cost.filament)+' · Other costs '+amount(other)+'. The extra stock is only a hold.</small>':
          '<small class="pd-low">'+note+'</small>')+
        (excluded.length?'<small>Excluded at these rates · '+excluded.join(', ')+'.</small>':'')+
        comparePrice(prior,plate,cost);
    }
    function stockInfo(form) {
      const f=form.elements,plate=data.plate,r=data.rolls.find(r=>r.compatible&&r.id===f.rollId.value);
      const el=find('[data-stock]'),math=window.CircuitProductionInsights;
      const replacing=data.runs.find(v=>v.id===view.replaces);
      const margin=f.margin.valueAsNumber;
      const amount=roll=>math.availability(roll,plate,margin,replacing);
      costPreview(form,r);
      f.rollId.setCustomValidity('');
      el.classList.remove('pd-low');
      if (!f.margin.validity.valid) {
        el.textContent='Check the extra stock. Use grams with up to two decimal places.';
        return;
      }
      if (!r) {
        const fit=data.rolls.filter(roll=>roll.compatible&&amount(roll).left>=0).length;
        el.textContent=grams(math.demand(plate,margin)/100)+' needed with allowance · '+(fit?fit+' matching '+(fit===1?'roll has':'rolls have')+' enough.':
          'No single matching roll has enough free stock.');
        el.classList.toggle('pd-low',!fit);
        return;
      }
      const {held,available,left,plates}=amount(r);
      const short=left<0;
      el.classList.toggle('pd-low',short||left<=r.low);
      el.innerHTML='<b>'+esc(short?grams(-left)+' short':grams(left)+' left free')+'</b><small>'+
        esc(grams(available)+' free · '+grams(held)+' to hold, including '+grams(margin)+' extra')+'</small>';
      if (!short) {
        el.innerHTML+='<small>'+plates+' full '+(plates===1?'plate':'plates')+' fit at this allowance.'+
          (left<=r.low?' This booking reaches the low-stock mark.':'')+'</small>';
        return;
      }
      f.rollId.setCustomValidity('Choose a roll with enough free stock to cover this plate.');
      const options=data.rolls.filter(v=>v.compatible&&v.id!==r.id&&amount(v).left>=0);
      // Never pool remnants or silently substitute a different color or brand.
      const alt=options.find(v=>v.color===r.color&&v.brand===r.brand)||options.find(v=>v.color===r.color)||options[0];
      if (!alt) {
        el.innerHTML+='<small>No matching roll covers this plate. Check your remaining stock in Filament.</small>';
        return;
      }
      el.innerHTML+='<small>'+(alt.color!==r.color?'Different color. ':'')+(alt.brand!==r.brand?'Different brand. ':'')+
        'Check the roll before switching.</small>'+button('choose-roll','Use '+esc(spool(alt))+' · '+grams(amount(alt).available)+' free',
          'pd-alternative','data-roll="'+esc(alt.id)+'"');
    }
    function confirmation(quote) {
      mode='quote';
      const c=quote.estimate;
      set(heading('Review booking','Nothing has been reserved yet.')+'<div class="pd-pair">'+
        '<section class="pd-box pd-main">'+(view.libraryRepeat?identity(quote.plate):'')+
        '<h4>'+esc(quote.printer.name)+'</h4><p>'+esc(windowText(quote.start,quote.end))+'</p>'+
        spec([['Roll',quote.roll.code],['Stock to hold',grams(quote.held)],['Estimated cost',money(c.total,c.currency)],
          ['Cost per piece',money(c.total===null?null:c.total/quote.plate.copies,c.currency)]])+
        comparePrice(data.runs.find(r=>r.id===draft.plan.repeatOf),quote.plate,c)+
        '<p>Setup and turnaround are included in the booking. This does not start a print or give approval.</p>'+
        '<form data-flow="reserve">'+consent(draft.replaces?'Replace the previous hold with this plate and reserve the updated amount.':
          'I checked the time, stock and estimated cost for this plate.')+
        '<div class="pd-actions">'+button('edit','Edit')+submit(draft.replaces?'Replace booking':'Reserve run')+'</div></form></section>'+
        '<aside class="pd-stack">'+snapshot(quote,!view.libraryRepeat)+'</aside></div>');
    }

    function draw(update=false) {
      if (!ready()) return;
      if (pending&&!view.job) {
        data=pending;
        received=performance.now();
        pending=null;
      }
      stale=false;
      mode='main';
      if (!data.enabled) return setup();
      if (!mobile) {
        const scopeLabel=dialog.querySelector('.scope');
        if (scopeLabel) scopeLabel.textContent='Shared on host';
      }
      if (view.job&&data.plate) return planForm(data.plate);
      if (view.id&&selected()) return detail(selected(),update);
      dashboard(update);
    }
    async function load() {
      const next=await call('production-board',entry());
      if (!ready()) return;
      pending=null;
      data=next;
      received=performance.now();
      draw();
    }
    async function saved(result) {
      draft=undefined;
      view={id:result.id};
      await load();
      notify('Saved on the host.');
    }
    function back() {
      if (busy) return;
      if (stale&&mode==='quote') return lock(load);
      if (mode==='quote'||mode==='compare') return draw();
      if (!data || view.returnTo==='library') return library();
      if (view.returnTo==='model') return model(scope.model,scope.version);
      if (view.id||view.job) return home();
      if (scope.model) return model(scope.model,scope.version);
      library();
    }
    async function navigate(kind,plate) {
      const row=await call('slice-job',{id:plate.job});
      if (row.model!==plate.model||row.version!==plate.version||row.sourceHash!==plate.sourceHash||
          row.sha256!==plate.sha256||row.status!=='completed')
        throw Error('The plate changed. Reopen the original result.');
      if (kind==='review') return slices({kind:'review',row,run:view.id},view);
      if (kind==='result') return slices({kind:'job',id:row.id},view);
      const item=await call('detail',{id:plate.model});
      const file=item.versions.find(v=>v.version===plate.version&&v.sha256===plate.sourceHash);
      if (!file||item.archived) throw Error('Restore the original model version before slicing.');
      const run=selected();
      const preset={...row.settings,copies:kind==='retry'?run.outcome.rejected:plate.copies};
      const recipe=kind==='retry'?{repeatOf:run.id}:{replaces:run.id,repeatOf:run.repeatOf};
      return slices({kind:'prepare',item,file,preset,recipe},view);
    }
    async function click(b) {
      const action=b.dataset.pd;
      const run=view.id?selected():null;
      if (stale&&!['reload','home','edit','back','run','schedule','history','insights','all'].includes(action))
        return notify('Refresh and check the latest booking before continuing.',true);
      switch (action) {
        case 'choose-roll':{
          const form=b.form;
          form.elements.rollId.value=b.dataset.roll;
          stockInfo(form);
          form.elements.rollId.focus();
          return;
        }
        case 'reload':draft=undefined;return load();
        case 'home':return home();
        case 'all':return viewAll();
        case 'opening':return showOpening(b.form,true);
        case 'more':limit+=14;list();return covers();
        case 'schedule':case 'history':case 'insights':
          tab=action;query='';limit=14;return home();
        case 'run':return go(b.dataset.run);
        case 'jobs':{
          const item=scope.model?await call('detail',{id:scope.model}):null;
          const file=item?.versions.find(v=>v.version===scope.version);
          if (item&&!file) throw Error('Reopen this model version.');
          return slices({kind:'jobs',item,file},view);
        }
        case 'model':return model(run.plate.model,run.plate.version);
        case 'result':case 'review':case 'retry':case 'reslice':return navigate(action,run?.plate||data.plate);
        case 'repeat':
          view={job:run.plate.job,sha256:run.plate.sha256,repeatOf:run.id};return load();
        case 'edit':return stale?load():draw();
        case 'compare':return compare();
        case 'rolls':return workshop('rolls');
        case 'rates':return workshop('costs');
        case 'plan':return workshop('plan');
        case 'backup':return workshop('backup');
        case 'passports':return workshop('history');
      }
    }
    function viewAll() {
      for (const key of Object.keys(scope)) delete scope[key];
      home();
    }
    function recipe(f) {
      const rates={currency:f.currency};
      for (const k of amountFields) rates[k]=Number(f[k]);
      const plan={rates,rollId:f.rollId,start:instant(f.start),prep:+f.prep,cool:+f.cool,margin:+f.margin};
      const result={...entry(),plan,printer:f.printer,revision:data.revision};
      if (view.libraryRepeat) result.libraryRevision=view.libraryRepeat.revision;
      const prior=data.runs.find(r=>r.id===f.source);
      if (view.replaces||prior?.status==='reserved') {
        result.replaces=view.replaces||prior.id;
        const previous=data.runs.find(r=>r.id===result.replaces);
        if (previous?.repeatOf) plan.repeatOf=previous.repeatOf;
      } else if (view.repeatOf||prior) plan.repeatOf=view.repeatOf||prior.id;
      return result;
    }
    async function send(form) {
      const action=form.dataset.flow,f=Object.fromEntries(new FormData(form));
      if (stale) return notify('Refresh to check the latest records on the host before continuing.',true);
      if (action==='enable') {
        const snapshot=await call('production-enable',{...stock(),ticket:preview.ticket,confirmed:f.confirmed==='on'});
        accept(snapshot);
        return load();
      }
      if (action==='quote') {
        draft=recipe(f);
        const {quote}=await call('production-quote',draft);
        if (ready()) confirmation(quote);
        return;
      }
      if (action==='reserve') return saved(await call('production-reserve',{...draft,confirmed:f.confirmed==='on'}));
      const event={id:view.id,action},body={revision:data.revision,event};
      if (action==='move') {
        event.start=instant(f.start);
        body.printer=f.printer;
      }
      if (action==='start'||action==='finish') event.confirmed=f.confirmed==='on';
      if (action==='finish') {
        Object.assign(event,{good:+f.good,rejected:+f.rejected,grams:+f.grams,minutes:+f.minutes,reason:f.reason||''});
        if (f.waste) event.waste=+f.waste;
      }
      return saved(await call('production-change',body));
    }
    function count(form) {
      const f=form.elements,copies=selected().plate.copies;
      const good=f.good.valueAsNumber,rejected=f.rejected.valueAsNumber;
      const complete=good+rejected===copies;
      const warn=find('[data-tally]');
      warn.textContent=complete?good+' good · '+rejected+' rejected'+(!good?' · all material counted as waste':''):
        'Good and rejected pieces must add up to '+copies+'.';
      f.rejected.setCustomValidity(complete?'':warn.textContent);
      const box=find('.pd-rejection');
      box.hidden=!(rejected>0);
      f.reason.required=!box.hidden;
      f.reason.disabled=box.hidden;
      f.waste.disabled=box.hidden||!good;
      f.waste.parentElement.hidden=f.waste.disabled;
    }
    async function lock(fn) {
      if (busy||!ready()) return;
      busy=true;
      root.setAttribute('aria-busy','true');
      notify();
      try { await fn(); }
      catch (e) {
        if (!ready()||e.name==='AbortError') return;
        if (view.libraryRepeat) clearConsent();
        if (!find('.pd-message')) set(heading('Production'));
        notify(safeMessage(e),true);
      } finally {
        busy=false;
        root.removeAttribute('aria-busy');
      }
    }
    const on=(event,fn)=>root.addEventListener(event,fn,{signal:events.signal});
    on('click',event=>{
      const b=event.target.closest('[data-pd]');
      if (!b||b.disabled) return;
      if (b.dataset.pd==='back') return back();
      lock(()=>click(b));
    });
    on('submit',event=>{
      const form=event.target;
      if (!form.dataset.flow) return;
      event.stopPropagation();
      event.preventDefault();
      if (form.reportValidity()) lock(()=>send(form));
    });
    on('input',event=>{
      const field=event.target,form=field.form;
      if (field.type==='search') {query=field.value;limit=14;list();covers();return;}
      if (form?.dataset.flow==='finish') {
        if (field!==form.elements.confirmed) form.elements.confirmed.checked=false;
        count(form);
      }
      if (form?.dataset.flow==='quote') {
        if (['rollId','margin'].includes(field.name)) stockInfo(form);
        else if (field.name==='currency'||amountFields.includes(field.name))
          costPreview(form,data.rolls.find(r=>r.compatible&&r.id===form.elements.rollId.value));
      }
      if (['quote','move'].includes(form?.dataset.flow)&&['printer','start','prep','cool'].includes(field.name)) showOpening(form);
    });
    on('focusin',event=>{
      const form=event.target.form;
      if (form?.dataset.flow==='move'&&!form.querySelector('.pd-opening small').textContent) showOpening(form);
    });
    on('change',event=>{
      const input=event.target,form=input.form;
      if (form?.dataset.flow!=='quote') return;
      const f=form.elements;
      if (input===f.source&&input.value) {
        const prior=data.runs.find(r=>r.id===input.value);
        view=prior.status==='reserved'?{...entry(),replaces:prior.id}:{...entry(),repeatOf:prior.id};
        draft=undefined;
        return draw();
      }
      if (input===f.preset&&input.value) {
        const p=data.presets[Number(input.value)];
        for (const k of ['currency','watts','energy','machine','labor']) f[k].value=p[k];
        f.extra.value=p.pack;
        stockInfo(form);
      }
      // The input event already updated the preview. Replacing the roll
      // suggestion here on field blur would cancel the click that caused it.
    });

    // Keep draft quantities during a lock or interruption. An acknowledgement
    // is only valid in the visible owner session where it was made.
    const {signal}=events;
    function clearConsent() {
      for (const box of root.querySelectorAll('input[name=confirmed]')) box.checked=false;
    }
    document.addEventListener('visibilitychange',()=>document.hidden?clearConsent():passive(),{signal});
    document.addEventListener('freeze',clearConsent,{signal});
    window.addEventListener('offline',clearConsent,{signal});
    window.addEventListener('pagehide',clearConsent,{signal});
    if (mobile && dialog) {
      const watch=new MutationObserver(()=>{ if (dialog.hidden) clearConsent(); });
      watch.observe(dialog,{attributes:true,attributeFilter:['hidden']});
      signal.addEventListener('abort',()=>watch.disconnect(),{once:true});
    }

    function changed() {
      clearConsent();
      stale=true;
      const box=find('.pd-stale');
      if (box) box.innerHTML='<span>Records changed. Check the latest version before saving.</span>'+button('reload','Refresh and reset');
    }
    function editing() {
      return mode==='quote'||mode==='compare'||!!view.job||!!find('details[open] form')||
        [...root.querySelectorAll('.pd-next form input')].some(f=>f.type==='checkbox'?f.checked:f.value!=='');
    }
    async function refresh(topics) {
      if (busy||ticking||!data) return false;
      if (!topics.has('library')&&!topics.has('jobs')) return;
      const ticket=revision;
      const latest=await call('production-board');
      if (!ready()||ticket!==revision||busy) return false;
      if (data.enabled===latest.enabled&&(!latest.enabled||data.revision===latest.revision&&
          data.runs.every((r,i)=>r.handoff===latest.runs[i]?.handoff))) return;
      if (!data.enabled&&view.job) return lock(load);
      if (editing()) {
        pending=latest;
        changed();
        return;
      }
      pending=null;
      data=latest;
      received=performance.now();
      draw(true);
    }
    async function passive() {
      if (!ready()||busy||ticking||document.hidden||!data?.enabled||mode!=='main'||view.job||
          !(view.id?selected()&&active(selected()):tab==='schedule'&&data.runs.some(active))) return;
      const ticket=revision;
      ticking=true;
      try {
        const {printers,now}=await call('production-feedback');
        if (!ready()||busy||ticket!==revision) return;
        data.printers=printers;
        data.now=now;
        received=performance.now();
        for (const run of data.runs.filter(active)) {
          const printer=printers.find(p=>p.id===run.printer.id);
          run.observed=printer?.connection==='live'?printer.state:'unknown';
        }
        if (!stale) {
          const r=view.id?selected():null;
          if (r) {
            const line=find('[data-live]'),start=find('[data-flow=start]');
            if (line) line.textContent=observed(r)+' · '+timing(r);
            if (start) {
              start.hidden=!canRecord(r);
              find('[data-wait]').hidden=!start.hidden;
              if (start.hidden) start.elements.confirmed.checked=false;
            }
          } else {
            const focus=filtered().filter(active).sort(byTime);
            const first=focus.find(r=>r.status==='printing')||focus[0];
            if (first&&find('.pd-focus p')) find('.pd-focus p').textContent=nextStep(first)+' · '+timing(first);
            for (const button of root.querySelectorAll('.pd-row')) {
              const row=data.runs.find(r=>r.id===button.dataset.run);
              if(row)button.querySelector('.pd-action small').textContent=nextStep(row);
            }
          }
        }
      } catch {
        if (ready()&&ticket===revision) {
          for (const r of data.runs.filter(active)) r.observed='unknown';
          const line=find('[data-live]')||find('.pd-focus p'),start=find('[data-flow=start]');
          if (line) line.textContent='Printer status unknown. Check the connection.';
          if (start) {
            start.hidden=true;
            start.elements.confirmed.checked=false;
            find('[data-wait]').hidden=false;
          }
        }
      } finally {ticking=false;}
    }
    const timer=setInterval(passive,10000);
    root.innerHTML='<p role="status">Reading production records…</p>';
    lock(load);
    return {back,refresh,busy:()=>busy,dispose(){
      clearInterval(timer);
      events.abort();
      insights?.destroy();
    }};
  }
  window.CircuitProduction=Object.freeze({mount,nextOpening});
})();
