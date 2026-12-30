// Local estimates only. A source file never leaves this browser or enters storage.
(() => {
  'use strict';
  const minute = 60000;
  const day = time => {
    const d = new Date(time);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  };
  function midnight(date, offset=0) {
    const d = new Date(date+'T00:00:00');
    return d.setDate(d.getDate()+offset);
  }
  const time = stamp => new Date(stamp).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
  const when = stamp => (day(stamp)===day(Date.now()) ? '' : new Date(stamp).toLocaleDateString([], {month:'short',day:'numeric'})+' ')+time(stamp);
  const grams = n => Number(n.toFixed(2))+' g';
  const duration = m => (m>=60?Math.floor(m/60)+'h ':'')+(m%60?m%60+'m':'');

  // Bambu Studio, OrcaSlicer, PrusaSlicer and Cura comment fields.
  function metadata(text) {
    const total = text.match(/total estimated time\s*[:=]\s*([^;\r\n]+)/i)
      || text.match(/(?:estimated printing time(?:\s*\(normal mode\))?|model printing time)\s*[:=]\s*([^;\r\n]+)/i);
    let seconds = 0;
    for (const [,n,unit] of (total?.[1]||'').matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) {
      seconds += Number(n)*({d:86400,h:3600,m:60,s:1})[unit.toLowerCase()];
    }
    if (!seconds) seconds = Number(text.match(/^;\s*TIME:\s*(\d+)/im)?.[1] || 0);
    const mass = text.match(/total filament (?:used|weight)\s*\[g\]\s*[:=]\s*([\d., \t]+)/i)
      || text.match(/filament (?:used|weight)\s*\[g\]\s*[:=]\s*([\d., \t]+)/i);
    const g = mass?.[1].split(',').reduce((sum,v)=>sum+Number(v),0);
    const multi=Array.from(text.matchAll(/filament (?:used|weight)\s*\[g\]\s*[:=]\s*([\d., \t]+)/gi))
      .some(([,values])=>values.split(',').filter(v=>Number(v)>0).length>1);
    return {minutes:seconds>0?Math.ceil(seconds/60):null, grams:g>0?Number(g.toFixed(2)):null,multi};
  }

  // Read only known metadata and G-code headers from the ZIP directory. Never
  // extract paths. Cap decoded output even if the archive misreports sizes.
  async function entries(file) {
    const tail = new DataView(await file.slice(Math.max(0,file.size-65557)).arrayBuffer());
    let i=tail.byteLength-22;
    while(i>=0 && tail.getUint32(i,true)!==0x06054b50) i--;
    if (i<0) throw Error('Invalid 3MF');
    const size=tail.getUint32(i+12,true), start=tail.getUint32(i+16,true);
    if (size>4*1024*1024 || start+size>file.size) throw Error('Invalid directory');
    const dir = new DataView(await file.slice(start,start+size).arrayBuffer());
    const decoder = new TextDecoder(), found = new Map();
    for (let p=0;p<size;) {
      if (dir.getUint32(p,true)!==0x02014b50) throw Error('Invalid entry');
      const n=dir.getUint16(p+28,true);
      const name=decoder.decode(new Uint8Array(dir.buffer,p+46,n)).toLowerCase();
      if (/^metadata\/(?:plate_\d+\.gcode|slice_info\.config)$/.test(name)) {
        if (found.size>=100) throw Error('Too many plates');
        found.set(name,{method:dir.getUint16(p+10,true),length:dir.getUint32(p+20,true),offset:dir.getUint32(p+42,true)});
      }
      p+=46+n+dir.getUint16(p+30,true)+dir.getUint16(p+32,true);
    }
    return found;
  }
  async function header(file,{method,length,offset}) {
    const dir = new DataView(await file.slice(offset,offset+30).arrayBuffer());
    if (dir.getUint32(0,true)!==0x04034b50 || ![0,8].includes(method)) throw Error('Unsupported entry');
    const start=offset+30+dir.getUint16(26,true)+dir.getUint16(28,true);
    if (start+length>file.size) throw Error('Truncated entry');
    const limit=256*1024;
    const data=file.slice(start,start+Math.min(length,limit));
    if (!method) return data.text();
    const reader=data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const decoder=new TextDecoder();
    let text='', left=limit;
    try {
      while (left>0) {
        const {value,done}=await reader.read();
        if (done) break;
        text+=decoder.decode(value.subarray(0,left),{stream:true});
        left-=value.length;
      }
    } finally { await reader.cancel().catch(()=>{}); }
    return text;
  }
  async function inspect(file) {
    if (/\.gcode$/i.test(file.name)) {
      const limit=256*1024;
      const text=await file.slice(0,limit).text()+'\n'+await file.slice(Math.max(limit,file.size-limit)).text();
      return [{plate:1,...metadata(text)}];
    }
    if (!/\.3mf$/i.test(file.name)) throw Error('Choose G-code or 3MF');
    const files=await entries(file), plates=new Map(), knownCounts=new Set();
    const info=files.get('metadata/slice_info.config');
    if (info) {
      const xml=await header(file,info);
      for (const [,body] of xml.matchAll(/<plate\b[^>]*>([\s\S]*?)<\/plate>/gi)) {
        const fields = new Map();
        for (const [tag] of body.matchAll(/<metadata\b[^>]*>/gi)) {
          fields.set(tag.match(/\bkey=["'](\w+)["']/)?.[1],Number(tag.match(/\bvalue=["']([\d.]+)["']/)?.[1]));
        }
        const plate=fields.get('index') || fields.get('plater_id') || plates.size+1;
        const seconds=fields.get('prediction'), mass=fields.get('weight');
        if (plates.size>=100) throw Error('Too many plates');
        const count=(body.match(/<filament\b/gi)||[]).length;
        if (count) knownCounts.add(plate);
        plates.set(plate,{plate,minutes:seconds>0?Math.ceil(seconds/60):null,grams:mass>0?Number(mass.toFixed(2)):null,multi:count>1});
      }
    }
    for (const [name,item] of files) {
      const plate=Number(name.match(/plate_(\d+)\.gcode$/)?.[1]);
      if (!plate) continue;
      const record=plates.get(plate)||{plate};
      // Slice info can report a total but omit filament counts. A header
      // breakdown overrides the assumption that this is a single-roll job.
      if (!record.minutes || !record.grams || !knownCounts.has(plate)) {
        try {
          const data=metadata(await header(file,item));
          record.minutes ||= data.minutes;
          record.grams ||= data.grams;
          record.multi ||= data.multi;
        } catch (error) {
          if (!record.minutes || !record.grams) throw error;
        }
      }
      plates.set(plate,record);
    }
    return [...plates.values()].sort((a,b)=>a.plate-b.plate);
  }

  // Keep large files on the bounded header-only path. Never match a partial digest.
  async function fingerprint(file) {
    if (file.size>64*1024*1024 || !window.crypto?.subtle) return '';
    try {
      const digest=await window.crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    } catch { return ''; }
  }

  // Derive reservations from open copies. Replacing an order automatically
  // releases its old hold, so no parallel ledger can drift away from the plan.
  const round=n=>Math.round(n*100)/100;
  const open=item=>['queued','running','pickup'].includes(item.state);
  const demand=o=>round((o.grams||0)*o.items.filter(open).length);
  function reserved(orders,rollId) {
    if (!rollId) return 0;
    return round(orders.reduce((sum,o)=>sum+(o.rollId===rollId?demand(o):0),0));
  }
  const available=(orders,r)=>round(r.grams-reserved(orders,r.id));
  const normalized=text=>(text||'').trim().toUpperCase();
  function replacements(rolls,orders,source,need) {
    if (!(need>0) || !source || !normalized(source.material)) return [];
    const score=r=>(normalized(r.color)===normalized(source.color)?2:0)+(normalized(r.brand)===normalized(source.brand)?1:0);
    return rolls.filter(r=>r.id!==source.id && normalized(r.material)===normalized(source.material))
      .map(roll=>({roll,free:available(orders,roll)})).filter(r=>r.free>=need)
      .sort((a,b)=>score(b.roll)-score(a.roll)||a.free-b.free);
  }
  function stockError(orders,rolls,rollId) {
    if (!rollId) return '';
    const r=rolls.find(r=>r.id===rollId);
    if (!r) return 'Choose an existing roll in Filament.';
    const free=available(orders,r);
    return free<0?grams(-free)+' short. Choose another roll or reduce the order.':'';
  }
  function validOrder(o) {
    const text=v=>typeof v==='string' && v.length<=160;
    const date=v=>typeof v==='string' && /^\d{4}-\d\d-\d\d$/.test(v) && day(midnight(v))===v;
    const keys=['name','minutes','grams','from','due','items','rollId','multi','digest','plate','nozzle','profile'];
    return !!(o && Object.keys(o).every(k=>keys.includes(k)) &&
      text(o.name) && o.name.trim() && Number.isInteger(o.minutes) && o.minutes>0 && o.minutes<=43200 &&
      (o.grams===null || (Number.isFinite(o.grams) && o.grams>=0.01 && o.grams<=100000 && round(o.grams)===o.grams)) &&
      date(o.from) && (o.due==='' || date(o.due) && o.due>=o.from) &&
      (o.rollId===undefined || text(o.rollId) && (!o.rollId || !o.multi && o.grams>0)) &&
      (o.multi===undefined || typeof o.multi==='boolean') &&
      (o.digest===undefined || text(o.digest) && (!o.digest || /^[\da-f]{64}$/.test(o.digest))) &&
      (o.plate==null || Number.isSafeInteger(o.plate) && o.plate>0) &&
      ['nozzle','profile'].every(key=>o[key]===undefined || text(o[key])) &&
      Array.isArray(o.items) && o.items.length>0 && o.items.length<=200 &&
      o.items.every(i=>i && Object.keys(i).every(k=>['state','printer','retries','outcomeId'].includes(k)) &&
        ['queued','running','pickup','done','failed','cancelled'].includes(i.state) &&
        (i.outcomeId===undefined || !open(i) && text(i.outcomeId) && i.outcomeId) &&
        text(i.printer) && Number.isSafeInteger(i.retries) && i.retries>=0));
  }
  window.CircuitStock={reserved,replacements,valid:validOrder};

  function availability(d,now,sample) {
    if (d.connection!=='live') return 'No live status';
    if (d.fault || ['paused','failed'].includes(d.state)) return 'Needs attention';
    if (d.state==='idle') return now;
    if (d.state==='finished') return 'Check plate';
    const at=sample ? now : d.estimateAt;
    if (d.state!=='printing' || !Number.isFinite(at) || now-at>125000 || !Number.isFinite(d.minutes)
        || d.minutes<=0 || at+d.minutes*minute<=now) return 'No reliable ETA';
    return at+d.minutes*minute;
  }

  // Earliest due date first, earliest free printer for each unpinned copy.
  // Keep each printer's gaps open for jobs with an earlier start date.
  function schedule(devices,orders,now,sample=false,bookings=[]) {
    const lanes=devices.map(d=>({d,ready:availability(d,now,sample),jobs:[]}));
    for (const run of bookings) {
      const lane=lanes.find(l=>l.d.id===run.printer);
      if (!lane) continue;
      lane.jobs.push({...run,name:run.title,production:true});
      lane.jobs.sort((a,b)=>a.start-b.start);
    }
    const rows=orders.map((o,index)=>({o,index,items:[]}));
    const compare=(a,b)=>(a.o.due||'9999').localeCompare(b.o.due||'9999');
    for (const row of [...rows].sort(compare)) {
      const {o,index}=row;
      const earliest=Math.max(now,midnight(o.from)), span=o.minutes*minute;
      for (const [copy,item] of o.items.entries()) {
        const job={index,copy,item,name:o.name,printer:item.printer,grams:o.grams};
        row.items.push(job);
        if (item.state!=='queued') continue;
        let choice;
        for (const lane of lanes) {
          if (item.printer && item.printer!==lane.d.id) continue;
          if (!Number.isFinite(lane.ready)) continue;
          let start=Math.max(earliest,lane.ready);
          for (const block of lane.jobs) {
            if (start+span<=block.start) break;
            start=Math.max(start,block.end);
          }
          if (!choice || start<choice.start) choice={lane,start};
        }
        if (!choice) continue;
        const {lane,start}=choice;
        Object.assign(job,{printer:lane.d.id,start,end:start+span,late:!!o.due && start+span>midnight(o.due,1)});
        lane.jobs.push(job);
        lane.jobs.sort((a,b)=>a.start-b.start);
      }
    }
    return {lanes,rows};
  }

  function change(item,action,printer) {
    if (action==='link' && item.state==='queued' && printer) return {...item,printer,state:'running'};
    if (action==='pickup' && ['queued','running'].includes(item.state)) return {...item,printer,state:'pickup'};
    if (action==='pass' && item.state==='pickup') return {...item,state:'done'};
    if (action==='fail' && ['running','pickup'].includes(item.state)) return {...item,state:'failed'};
    if (action==='cancel-copy' && open(item)) return {...item,state:'cancelled'};
    if (action==='retry' && ['running','pickup','failed','cancelled'].includes(item.state))
      return {printer:item.printer,state:'queued',retries:item.retries+1};
    if (action==='undo' && !item.outcomeId) return {...item,state:item.state==='done'?'pickup':'queued'};
    return item;
  }

  function mount(root,ctx) {
    const {esc,read}=ctx;
    const drafts=new WeakMap();
    let orders=read('planner',[]), devices=ctx.devices;
    let date=day(Date.now()), rolling=true, focus=-1, editing=null, current, signature;
    const find=s=>root.querySelector(s);
    if (!Array.isArray(orders) || !orders.every(validOrder)) {
      root.textContent='This saved plan could not be read. Your browser data was left unchanged.';
      return;
    }
    const button=(key,text,cls='')=>'<button type="button" class="'+cls+'" data-plan="'+key+'">'+text+'</button>';
    const options=(id='')=>'<option value="">Auto · first available</option>'+
      (id&&!devices.some(d=>d.id===id)?'<option selected value="'+esc(id)+'">Unavailable printer</option>':'')+
      devices.map(d=>'<option value="'+esc(d.id)+'" '+(id===d.id?'selected':'')+'>'+esc(d.name+' · '+d.model)+'</option>').join('');
    const printerName=id=>devices.find(d=>d.id===id)?.name||'Unavailable';
    root.classList.add('cplan');
    root.innerHTML='<div class="cp-head"><div><h3>Production plan</h3><p>Local estimates only. Start prints in your slicer.</p></div>'+
      '<div class="cp-end">'+button('orders','Orders ↓')+button('add','+ New order','cp-primary')+'</div></div><div role="alert" class="cp-error"></div>'+
      '<div class="cp-entry"></div><div class="cp-days">'+button('prev','‹','cp-prev')+
      '<input aria-label="Plan date" type="date" value="'+date+'">'+button('next','›','cp-next')+button('today','Today')+button('hours','Next 8h')+
      '<span class="cp-summary"></span></div><div class="cp-board"></div>'+
      '<div class="cp-key"><span>Printing now</span><span>Planned</span><span>Past due date</span></div>'+
      '<div class="cp-head"><h3>Orders</h3><span class="cp-count"></span></div><div class="cp-orders"></div>';
    find('.cp-prev').setAttribute('aria-label','Previous day');
    find('.cp-next').setAttribute('aria-label','Next day');
    const error=text=>{const box=find('.cp-error');box.textContent=text;if(text)box.scrollIntoView({block:'nearest'});};
    const inventory=()=>window.CircuitSupplies?.inventory(ctx)||[];
    const rollLabel=r=>[r.brand,r.material,r.color,r.location].filter(Boolean).join(' · ');
    const swatch=r=>/^#[\da-f]{6}$/i.test(r.color)?'<i class="cp-swatch" style="background:'+r.color+'"></i>':'';
    function entry(index) {
      editing=index;
      const old=orders[index];
      const pinned=new Set(old?.items.filter(open).map(i=>i.printer));
      const locked=old?.items.some(i=>i.state==='running'||i.state==='pickup');
      const rolls=inventory(), others=orders.filter((_,i)=>i!==index).concat(ctx.stockHolds||[]);
      const stockOptions=rolls.map(r=>'<option value="'+esc(r.id)+'" '+(r.id===old?.rollId?'selected':'')+'>'+
        esc(rollLabel(r))+' · '+grams(available(others,r))+' available</option>').join('');
      const dateInput=(label,name,value,required='')=>'<label>'+label+'<input type="date" name="'+name+'" value="'+esc(value)+'" '+required+'></label>';
      find('.cp-entry').innerHTML='<form class="cp-form">'+
        '<label class="cp-wide">Order or part<input name="title" placeholder="e.g. Drawer inserts" required maxlength="80" value="'+esc(old?.name||'')+'"></label>'+
        '<label class="cp-wide">Sliced file · optional<input type="file" name="source" accept=".gcode,.3mf"></label>'+
        '<label hidden>Plate<select name="plate"></select></label>'+
        '<label>Copies<input name="qty" type="number" min="1" max="200" required value="'+(old?.items.length||1)+'"></label>'+
        '<label>Minutes / copy<input name="minutes" type="number" min="1" max="43200" required value="'+esc(old?.minutes??'')+'"></label>'+
        '<label>Grams / copy<input name="grams" type="number" min="0.01" max="100000" step="0.01" value="'+esc(old?.grams??'')+'"></label>'+
        dateInput('Start on','from',old?.from||date,'required')+dateInput('Due by','due',old?.due||'')+
        (old?'':'<label class="cp-wide">Assign to<select name="printer">'+options()+'</select></label>')+
        '<label class="cp-wide">Reserve one roll<select name="roll"><option value="">No reservation</option>'+stockOptions+'</select></label>'+
        '<label>Nozzle (mm)<input name="nozzle" maxlength="24" placeholder="e.g. 0.4" value="'+esc(old?.nozzle||'')+'"></label>'+
        '<label class="cp-wide">Print profile<input name="profile" maxlength="160" placeholder="Optional" value="'+esc(old?.profile||'')+'"></label>'+
        '<div class="cp-all cp-stock" role="status"></div><div class="cp-all cp-repeat"></div>'+
        '<p class="cp-all cp-note" role="status">Read .gcode or sliced .3mf locally. Each copy counts as one plate. Check model and filament before printing.</p>'+
        '<div class="cp-all cp-end">'+button('cancel','Cancel')+'<button class="cp-primary" type="submit">'+(old?'Save changes':'Plan order')+'</button></div></form>';
      const form=find('form'), field=form.elements, submit=find('[type=submit]'), note=find('.cp-note');
      field.title.focus();
      form.scrollIntoView({block:'nearest'});
      let plates=[],base='',digest=old?.digest||'',plateNumber=old?.plate??null,multi=!!old?.multi;
      const stock=find('.cp-stock'), repeat=find('.cp-repeat');
      const remaining=()=>Math.max(0,Number(field.qty.value)-(old?.items.filter(i=>!open(i)).length||0));
      const needed=()=>round(Number(field.grams.value)*remaining());
      const chosen=()=>rolls.find(r=>r.id===field.roll.value);
      function preview() {
        error('');
        const r=chosen(), need=needed();
        let text=multi?'Multiple filaments detected. Only single-roll jobs can reserve filament.':
          rolls.length?'For single-roll jobs only. Choose a roll to check available stock.':'Add a roll in Filament to reserve stock.';
        if (r) {
          const free=available(others,r), held=reserved(others,r.id);
          const shortage=need>free;
          text=swatch(r)+'<b>'+grams(r.grams)+' on roll · '+grams(held)+' reserved elsewhere · '+grams(free)+' available</b>'+
            (!need?'<p>'+(remaining()?'Enter grams per copy to reserve filament.':'No active copies to reserve.')+'</p>':
            '<p>'+remaining()+' × '+grams(Number(field.grams.value))+' = '+grams(need)+' needed · '+
            (shortage?'<strong class="cp-warn">'+grams(round(need-free))+' short</strong>':grams(round(free-need))+' left after reservation')+'</p>')+
            (need&&!locked?button('alternatives','Find another roll'):'');
        }
        if (locked) text+='<p class="cp-warn">Finish or unlink active copies and complete any quality checks before changing the roll, file or setup.</p>';
        stock.innerHTML=text;
        repeat.innerHTML=window.CircuitPassports?.repeat(ctx,{name:field.title.value.trim(),digest,plate:plateNumber,
          printer:field.printer?.value||(pinned.size===1?[...pinned][0]:''),rollId:field.roll.value,nozzle:field.nozzle.value.trim()})||'';
      }
      stock.onclick=e=>{
        const target=e.target.closest('button');
        if (target?.dataset.plan==='alternatives') {
          e.stopPropagation();
          const matches=replacements(rolls,others,chosen(),needed());
          target.replaceWith(Object.assign(document.createElement('div'),{className:'cp-matches',innerHTML:matches.length?
            matches.map(({roll,free})=>'<button type="button" data-roll="'+esc(roll.id)+'">'+swatch(roll)+esc(rollLabel(roll))+' · '+
              grams(free)+' available'+(normalized(roll.color)===normalized(chosen().color)?' · Same color':' · Different color')+'</button>').join(''):
            'No other roll of this material has enough available. Add stock in Filament.'}));
        } else if (target?.dataset.roll) {
          field.roll.value=target.dataset.roll;
          preview();
          field.roll.focus();
        }
      };
      field.roll.disabled=multi || !!locked;
      if (locked) field.source.disabled=field.nozzle.disabled=field.profile.disabled=true;
      form.oninput=preview;
      form.onchange=preview;
      preview();
      function selectPlate(){
        const plate=plates[Number(field.plate.value)];
        plateNumber=plate?.plate||null;
        multi=!!plate?.multi;
        field.roll.disabled=multi;
        if (multi) field.roll.value='';
        field.title.value=(base+(plates.length>1?' · Plate '+plate.plate:'')).slice(0,80);
        field.minutes.value=plate?.minutes||'';
        field.grams.value=plate?.grams||'';
        note.textContent=(plate?.minutes?'Check the estimates and printer compatibility before adding this plate.':'No time estimate found. Enter minutes per copy manually.')+
          (digest?'':' File fingerprint unavailable.');
        preview();
      }
      field.plate.onchange=selectPlate;
      field.source.onchange=async()=>{
        const file=field.source.files[0];
        if (!file) return;
        submit.disabled=true;
        note.textContent='Reading estimates locally…';
        let result;
        try { result=await inspect(file); } catch { result=[]; }
        const hash=await fingerprint(file);
        if (!form.isConnected || field.source.files[0]!==file) return;
        plates=result;
        digest=hash;
        base=file.name.replace(/(?:\.gcode)?\.(?:3mf|gcode)$/i,'');
        field.plate.parentNode.hidden=plates.length<2;
        field.plate.innerHTML=plates.map((p,i)=>'<option value="'+i+'">Plate '+p.plate+'</option>').join('');
        selectPlate();
        submit.disabled=false;
      };
      form.onsubmit=async e=>{
        e.preventDefault();
        const name=field.title.value.trim();
        if (!name) { note.textContent='Enter an order name.'; return; }
        if (field.due.value && field.due.value<field.from.value) {
          note.textContent='Choose a due date on or after the start date.'; return;
        }
        const qty=Number(field.qty.value), rollId=field.roll.value;
        if (locked && rollId!==(old.rollId||'')) {
          note.textContent='This roll belongs to an active copy.';return;
        }
        if (old?.items.slice(qty).some(i=>i.state!=='queued')) {
          note.textContent='Only queued copies at the end of an order can be removed.';return;
        }
        if (rollId && (!Number(field.grams.value)||multi)) {
          note.textContent='Only single-roll jobs with a weight estimate can reserve stock.';return;
        }
        const items=Array.from({length:qty},(_,i)=>old?.items[i]||{state:'queued',printer:field.printer?.value||'',retries:0});
        const order={name,minutes:Number(field.minutes.value),grams:Number(field.grams.value)||null,from:field.from.value,due:field.due.value,items,
          rollId,digest,plate:plateNumber,multi,nozzle:field.nozzle.value.trim(),profile:field.profile.value.trim()};
        const next=orders.slice(), pos=old?index:next.length;
        next[pos]=order;
        if (await save(next,pos,{}, {},rolls)) {
          closeEntry();
          switchDate(order.from,rolling && order.from===day(Date.now()));
          find('.cp-board').scrollIntoView({block:'nearest'});
        }
      };
    }
    function closeEntry(){
      editing=null;
      error('');
      find('.cp-entry').replaceChildren();
    }
    function board() {
      const now=Date.now();
      if (rolling) date=day(now);
      find('.cp-days input').value=date;
      find('[data-plan=hours]').setAttribute('aria-pressed',String(rolling));
      find('[data-plan=today]').setAttribute('aria-pressed',String(!rolling && date===day(now)));
      const start=rolling?new Date(now).setMinutes(0,0,0):midnight(date);
      const end=rolling?start+8*60*minute:midnight(date,1), span=end-start;
      const pct=t=>100*(Math.max(start,Math.min(end,t))-start)/span;
      let qty=0,total=0,unknown=false;
      function bar(a,b,label,cls,idx) {
        if (a>=end || b<=start) return '';
        const at=pct(a), width=pct(b)-at;
        const title=esc(label+' · '+when(a)+' – '+when(b));
        const tag=idx==null?'span':'button';
        return '<'+tag+' class="cp-block '+cls+'" style="left:'+at+'%;width:'+width+'%" title="'+title+'" aria-label="'+title+'" '+
          (idx==null?'':'type="button" data-plan="jump" data-idx="'+idx+'"')+'>'+(width>=8?esc(label):'')+'</'+tag+'>';
      }
      const ticks=[0,1,2,3,4].map(i=>{
        const t=new Date(start+span*i/4);
        const label=!rolling && i===4?'24':String(t.getHours()).padStart(2,'0');
        return '<span>'+label+(t.getMinutes()?':'+String(t.getMinutes()).padStart(2,'0'):'')+'</span>';
      });
      const head='<div class="cp-lane cp-axis"><b>Printer</b><div>'+ticks.join('')+'</div></div>';
      const lines=current.lanes.map(({d,ready,jobs})=>{
        let bars='', status=ready;
        if (Number.isFinite(ready)) {
          status=ready>now?'Free '+when(ready):'Available';
          if (ready>now) bars+=bar(now,ready,d.job||'Printing','cp-active');
        }
        for (const j of jobs) {
          if (j.start>=start && j.start<end) {
            qty++; total+=j.grams||0; unknown ||= j.grams==null;
          }
          if (j.production) {
            bars+=bar(j.start,j.end,j.name+' · Production','cp-reserved');
            continue;
          }
          bars+=bar(j.start,j.end,j.name+' #'+(j.copy+1),j.late?'cp-late':'',j.index);
        }
        return '<div class="cp-lane"><div><b>'+esc(d.name)+'</b><small>'+esc(status)+'</small></div><div class="cp-track">'+bars+
          (now>=start&&now<end?'<i style="left:'+pct(now)+'%"></i>':'')+'</div></div>';
      }).join('');
      find('.cp-board').innerHTML=lines?head+lines:'<p>No printers available. You can still save an order.</p>';
      find('.cp-summary').textContent=qty+' planned start'+(qty===1?'':'s')+(qty?' · '+(unknown?total?grams(total)+' + unknown':'Weight unknown':grams(total)):'');
    }
    function rows() {
      let passed=0,total=0;
      const rolls=inventory(), history=read('passports',[]);
      const passports=new Map(Array.isArray(history)?history.filter(Boolean).map(p=>[p.id,p]):[]);
      const linked=new Set(orders.flatMap(o=>o.items.filter(i=>i.state==='running').map(i=>i.printer)));
      const list=current.rows.map(({o,index,items})=>{
        const done=items.filter(j=>j.item.state==='done').length;
        const pickup=items.filter(j=>j.item.state==='pickup').length;
        const failed=items.filter(j=>j.item.state==='failed').length;
        const cancelled=items.filter(j=>j.item.state==='cancelled').length;
        const roll=rolls.find(r=>r.id===o.rollId);
        const held=items.filter(j=>j.item.state==='queued'&&!j.start).length;
        const late=items.some(j=>j.late);
        const waste=items.reduce((sum,j)=>sum+j.item.retries,0);
        const planned=items.length-cancelled;
        total+=planned; passed+=done;
        const due=o.due?'Due '+new Date(midnight(o.due)).toLocaleDateString():'No deadline';
        const lines=items.map(({copy,item,printer,start,end,late})=>{
          const queued=item.state==='queued', inspect=item.state==='pickup', running=item.state==='running';
          const device=devices.find(d=>d.id===printer);
          // Linking is a manual bookkeeping step. Never match by file name,
          // presume success, or reserve an extra slot for a linked print.
          const linkable=queued && item.printer && device?.connection==='live' &&
            ['printing','paused'].includes(device.state) && !linked.has(printer);
          const closed=passports.get(item.outcomeId);
          let label=queued?start?when(start)+' → '+when(end):'Waiting for availability':
            running?'Linked to live print · confirm when collected':inspect?'Check print quality':
            item.state==='failed'?'Failed · reservation released':
            item.state==='cancelled'?'Cancelled · reservation released':'Quality passed';
          if (closed) label+=Number.isFinite(closed.actual)?' · '+grams(closed.actual)+' used':' · Usage unknown';
          let actions=item.outcomeId?(closed && !closed.actual?button('undo','Undo pass & remove record'):''):button('undo','Undo');
          if (queued) actions=(linkable?button('link','Link current print'):'')+(printer?button('pickup','Picked up'):'');
          if (item.state==='failed'||item.state==='cancelled'&&item.outcomeId) actions=button('retry','Queue reprint');
          if (running || inspect) actions=(running?button('pickup','Picked up'):button('pass','Pass QC','cp-primary'))+
            button('fail','Failed')+button('retry','Reprint')+button('undo',running?'Unlink':'Undo');
          if (open(item)) actions+=button('cancel-copy','Cancel copy');
          const draft=drafts.get(item);
          const usage=inspect||running?'<div class="cp-usage"><label>Actual grams used<input name="actual" type="number" min="0" max="1000000" step="0.01" placeholder="Unknown" value="'+esc(draft?.actual||'')+'"></label>'+
            '<label>Failure reason · optional<input name="reason" maxlength="500" placeholder="What went wrong?" value="'+esc(draft?.reason||'')+'"></label>'+
            '<small>'+(roll?'Only confirmed grams reduce stock. Leave blank if unknown. ':'')+
            'Reprint logs this attempt as failed and queues another copy.</small></div>':'';
          return '<div class="cp-copy" data-copy="'+copy+'"><strong>#'+(copy+1)+'</strong><div>'+
            (queued?'<select aria-label="Printer for copy '+(copy+1)+'">'+options(item.printer)+'</select>':'<b>'+esc(printerName(printer))+'</b>')+
            '<small class="'+(late||item.state==='failed'?'cp-warn':'')+'">'+(queued&&printer&&!item.printer?esc(printerName(printer))+' · ':'')+label+'</small></div>'+
            usage+'<div class="cp-end">'+actions+'</div></div>';
        }).join('');
        return '<details data-idx="'+index+'" '+(focus===index?'open':'')+'><summary><b>'+esc(o.name)+'</b><span>'+done+' / '+planned+' passed</span>'+
          '<span class="'+(late||held||failed?'cp-warn':'')+'">'+due+(late?' · At risk':'')+(held?' · '+held+' waiting':'')+(pickup?' · '+pickup+' to check':'')+
          (failed?' · '+failed+' failed':'')+(cancelled?' · '+cancelled+' cancelled':'')+'</span></summary>'+
          '<div class="cp-progress"><i style="width:'+(planned?done/planned*100:0)+'%"></i></div>'+
          '<div class="cp-info"><span>'+duration(o.minutes)+' per copy'+(o.grams?' · '+grams(o.grams)+' estimated per copy':'')+
          (waste?' · '+waste+' reprint'+(waste>1?'s':''):'')+
          (o.rollId && demand(o)?'<br><b>'+grams(demand(o))+' reserved</b> · '+esc(roll?rollLabel(roll):'Missing roll'):'')+
          '</span>'+button('edit','Edit')+button('remove','Remove')+'</div>'+lines+'</details>';
      }).join('');
      find('.cp-count').textContent=passed+' of '+total+' passed quality checks';
      find('.cp-orders').innerHTML=list||'<p>Use New order to plan your first batch. Due dates take priority.</p>';
    }
    function render() {
      current=schedule(devices,orders,Date.now(),ctx.sample,ctx.reservations);
      board(); rows();
    }
    async function save(next,index,extra={},expected={},rolls=inventory()) {
      const order=next[index];
      if (order && !validOrder(order)) { error('Check the order and its estimates.'); return false; }
      if (order?.rollId && demand(order)) {
        const issue=stockError(next.concat(ctx.stockHolds||[]),extra.rolls||rolls,order.rollId);
        if (issue) { error(issue); return false; }
        expected.rolls=rolls;
      }
      const saved=await ctx.commit({planner:next,...extra},{planner:orders,...expected});
      if (!saved) {error(ctx.shared?'Refresh Plan and check current stock and printer assignments.':'Could not save this change. Reopen Plan to refresh your records and check browser storage.');return false;}
      error('');
      focus=index;
      orders=next;
      render();
      return true;
    }
    function switchDate(value,hours=false){
      if (!value) return;
      rolling=hours;
      date=value;
      find('.cp-days input').value=date;
      board();
    }
    function updateCopy(index,copy,item,extra,expected,rolls) {
      const next=orders.slice(),items=next[index].items.slice();
      items[copy]=item;
      next[index]={...next[index],items};
      return save(next,index,extra,expected,rolls);
    }
    async function record(index,copy,action,row) {
      const {item,printer}=current.rows[index].items[copy],o=orders[index];
      const passports=read('passports',[]);
      if (!Array.isArray(passports)) return error('Check your job history before updating this copy.');
      if (action==='undo' && item.outcomeId) {
        const record=passports.find(p=>p?.id===item.outcomeId);
        if (!record || record.actual || record.result!=='passed') return;
        return updateCopy(index,copy,{state:'pickup',printer,retries:item.retries},
          {passports:passports.filter(p=>p.id!==record.id)},{passports});
      }
      const next=change(item,action,printer);
      if (next===item) return;
      // A cancelled queue slot never ran. Reopening an already closed copy
      // only requests a fresh reservation, never a second outcome.
      if (!['pass','fail','retry','cancel-copy'].includes(action) || !['running','pickup'].includes(item.state)) {
        if (action==='pickup' && drafts.has(item)) drafts.set(next,drafts.get(item));
        return updateCopy(index,copy,next);
      }
      const input=row.querySelector('[name=actual]');
      if (!input.reportValidity()) return;
      const actual=input.value===''?null:Number(input.value);
      const rolls=inventory(),roll=rolls.find(r=>r.id===o.rollId)||null;
      if (o.rollId && !roll) return error('Missing roll. Edit the order first.');
      const extra={}, expected={passports};
      if (roll) expected.rolls=rolls;
      if (roll && actual>0) {
        if (actual>roll.grams) return error('Actual use exceeds the roll weight. Check Filament or the measured grams.');
        extra.rolls=rolls.map(r=>r===roll?window.CircuitSupplies.adjust(r,'use',actual):r);
        if (round(available(orders.concat(ctx.stockHolds||[]),roll)+o.grams)<actual)
          return error('This use would leave other copies short. Adjust their reservations first.');
        if (action==='retry' && available(orders.concat(ctx.stockHolds||[]),roll)<actual)
          return error('Not enough stock for a reprint. Choose Failed, then edit the roll before requeueing.');
      }
      const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
      if (action!=='retry') next.outcomeId=id;
      if (!window.CircuitPassports?.outcome) return error('Job history is unavailable. Reopen Print Circuit.');
      const result=action==='pass'?'passed':action==='cancel-copy'?'cancelled':'failed';
      const record=window.CircuitPassports.outcome(ctx,{id,name:o.name,printer,roll,nozzle:o.nozzle||'',profile:o.profile||'',
        digest:o.digest||'',plate:o.plate??null,estimated:o.grams,actual,result,reason:result==='failed'?row.querySelector('[name=reason]').value.trim():''});
      extra.passports=[record,...passports];
      if (!window.CircuitPassports.valid('passports',extra.passports))
        return error('Check your job history before recording a new outcome.');
      if (await updateCopy(index,copy,next,extra,expected,rolls))
        ctx.message('Saved in History · '+(actual===null?'Usage unknown':grams(actual)+' used'));
    }
    root.oninput=e=>{
      const row=e.target.closest('[data-copy]');
      if (!row || !e.target.closest('.cp-usage')) return;
      const item=orders[row.closest('details').dataset.idx].items[row.dataset.copy];
      drafts.set(item,{...drafts.get(item),[e.target.name]:e.target.value});
    };
    root.onchange=e=>{
      if (e.target===find('.cp-days input')) switchDate(e.target.value);
      const row=e.target.closest('[data-copy]');
      if (!row || e.target.tagName!=='SELECT') return;
      if (editing!==null) {error('Save or cancel the open order first.');rows();return;}
      const index=Number(row.closest('details').dataset.idx),copy=Number(row.dataset.copy);
      updateCopy(index,copy,{...orders[index].items[copy],printer:e.target.value});
    };
    root.onclick=async e=>{
      const b=e.target.closest('[data-plan]');
      if (!b) return;
      const action=b.dataset.plan, index=Number(b.closest('[data-idx]')?.dataset.idx);
      if (action==='orders') return find('.cp-count').scrollIntoView({block:'center'});
      if (action==='hours') return switchDate(day(Date.now()),true);
      if (action==='today') return switchDate(day(Date.now()));
      if (action==='prev'||action==='next') return switchDate(day(midnight(date,action==='prev'?-1:1)));
      if (action==='cancel') return closeEntry();
      if (editing!==null) return error('Save or cancel the open order first.');
      if (action==='add'||action==='edit') return entry(action==='add'?-1:index);
      if (action==='jump') {
        const section=find('details[data-idx="'+index+'"]');
        section.open=true;
        section.scrollIntoView({block:'nearest'});
        section.querySelector('summary').focus({preventScroll:true});
        return;
      }
      if (action==='remove') {
        b.replaceWith(Object.assign(document.createElement('span'),{innerHTML:button('confirm','Confirm removal','cp-warn')+button('keep','Keep')}));
      } else if (action==='confirm') {
        if (await save(orders.filter((_,i)=>i!==index),-1)) closeEntry();
      } else if (action==='keep') {
        focus=index; rows();
      } else {
        const row=b.closest('[data-copy]');
        record(index,Number(row.dataset.copy),action,row);
      }
    };
    render();
    return fresh=>{
      if (!root.isConnected || !Array.isArray(fresh) || editing!==null || root.querySelector('.cp-orders :focus') ||
          [...root.querySelectorAll('.cp-usage input')].some(input=>input.value)) return;
      const key=JSON.stringify(fresh.map(d=>[d.id,d.name,d.connection,d.state,d.minutes,d.fault,Math.floor((d.estimateAt||0)/minute)]))+Math.floor(Date.now()/minute);
      if (key===signature) return;
      signature=key;devices=fresh;
      focus=Number(root.querySelector('details[open]')?.dataset.idx??-1);
      render();
    };
  }
  window.CircuitPlanner={mount,metadata,inspect,availability,schedule,change};
})();
