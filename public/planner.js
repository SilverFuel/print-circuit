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
    return {minutes:seconds>0?Math.ceil(seconds/60):null, grams:g>0?Number(g.toFixed(2)):null};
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
    const files=await entries(file), plates=new Map();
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
        plates.set(plate,{plate,minutes:seconds>0?Math.ceil(seconds/60):null,grams:mass>0?Number(mass.toFixed(2)):null});
      }
    }
    for (const [name,item] of files) {
      const plate=Number(name.match(/plate_(\d+)\.gcode$/)?.[1]);
      if (!plate) continue;
      const record=plates.get(plate)||{plate};
      if (!record.minutes || !record.grams) {
        const data=metadata(await header(file,item));
        record.minutes ||= data.minutes;
        record.grams ||= data.grams;
      }
      plates.set(plate,record);
    }
    return [...plates.values()].sort((a,b)=>a.plate-b.plate);
  }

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
  function schedule(devices,orders,now,sample=false) {
    const lanes=devices.map(d=>({d,ready:availability(d,now,sample),jobs:[]}));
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
    if (action==='retry' && item.state!=='queued') return {...item,state:'queued',retries:item.retries+1};
    if (action==='undo') return {...item,state:item.state==='done'?'pickup':'queued'};
    return item;
  }

  function mount(root,ctx) {
    const {esc,read,write}=ctx;
    let orders=read('planner',[]), devices=ctx.devices;
    let date=day(Date.now()), rolling=true, focus=-1, editing=null, current, signature;
    const find=s=>root.querySelector(s);
    const validOrder=o=>o && typeof o.name==='string' && Number.isInteger(o.minutes) && o.minutes>0 &&
      (o.grams===null || (Number.isFinite(o.grams) && o.grams>0)) &&
      typeof o.from==='string' && Number.isFinite(midnight(o.from)) &&
      typeof o.due==='string' && (!o.due || Number.isFinite(midnight(o.due))) &&
      Array.isArray(o.items) && o.items.length>0 && o.items.length<=200 &&
      o.items.every(i=>i && ['queued','running','pickup','done'].includes(i.state) &&
        typeof i.printer==='string' && Number.isSafeInteger(i.retries) && i.retries>=0);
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
    const error=text=>find('.cp-error').textContent=text;
    function entry(index) {
      editing=index;
      const old=orders[index];
      const dateInput=(label,name,value,required='')=>'<label>'+label+'<input type="date" name="'+name+'" value="'+esc(value)+'" '+required+'></label>';
      find('.cp-entry').innerHTML='<form class="cp-form">'+
        '<label class="cp-wide">Order or part<input name="title" placeholder="e.g. Drawer inserts" required maxlength="80" value="'+esc(old?.name||'')+'"></label>'+
        '<label class="cp-wide">Sliced file · optional<input type="file" name="source" accept=".gcode,.3mf"></label>'+
        '<label hidden>Plate<select name="plate"></select></label>'+
        '<label>Copies<input name="qty" type="number" min="1" max="200" required value="'+(old?.items.length||1)+'" '+(old?'readonly':'')+'></label>'+
        '<label>Minutes / copy<input name="minutes" type="number" min="1" max="43200" required value="'+esc(old?.minutes??'')+'"></label>'+
        '<label>Grams / copy<input name="grams" type="number" min="0.01" max="100000" step="0.01" value="'+esc(old?.grams??'')+'"></label>'+
        dateInput('Start on','from',old?.from||date,'required')+dateInput('Due by','due',old?.due||'')+
        (old?'':'<label class="cp-wide">Assign to<select name="printer">'+options()+'</select></label>')+
        '<p class="cp-all cp-note" role="status">Read .gcode or sliced .3mf locally. Each copy counts as one plate. Check model and filament before printing.</p>'+
        '<div class="cp-all cp-end">'+button('cancel','Cancel')+'<button class="cp-primary" type="submit">'+(old?'Save changes':'Plan order')+'</button></div></form>';
      const form=find('form'), field=form.elements, submit=find('[type=submit]'), note=find('.cp-note');
      field.title.focus();
      form.scrollIntoView({block:'nearest'});
      let plates=[],base='';
      function selectPlate(){
        const plate=plates[Number(field.plate.value)];
        field.title.value=(base+(plates.length>1?' · Plate '+plate.plate:'')).slice(0,80);
        field.minutes.value=plate?.minutes||'';
        field.grams.value=plate?.grams||'';
        note.textContent=plate?.minutes?'Check the estimates and printer compatibility before adding this plate.':'No time estimate found. Enter minutes per copy manually.';
      }
      field.plate.onchange=selectPlate;
      field.source.onchange=async()=>{
        const file=field.source.files[0];
        if (!file) return;
        submit.disabled=true;
        note.textContent='Reading estimates locally…';
        let result;
        try { result=await inspect(file); } catch { result=[]; }
        if (!form.isConnected || field.source.files[0]!==file) return;
        plates=result;
        base=file.name.replace(/(?:\.gcode)?\.(?:3mf|gcode)$/i,'');
        field.plate.parentNode.hidden=plates.length<2;
        field.plate.innerHTML=plates.map((p,i)=>'<option value="'+i+'">Plate '+p.plate+'</option>').join('');
        selectPlate();
        submit.disabled=false;
      };
      form.onsubmit=e=>{
        e.preventDefault();
        const name=field.title.value.trim();
        if (!name) { note.textContent='Enter an order name.'; return; }
        if (field.due.value && field.due.value<field.from.value) {
          note.textContent='Choose a due date on or after the start date.'; return;
        }
        const items=old?.items||Array.from({length:Number(field.qty.value)},()=>({state:'queued',printer:field.printer.value,retries:0}));
        const order={name,minutes:Number(field.minutes.value),grams:Number(field.grams.value)||null,from:field.from.value,due:field.due.value,items};
        const next=orders.slice(), pos=old?index:next.length;
        next[pos]=order;
        if (save(next,pos)) {
          closeEntry();
          switchDate(order.from,rolling && order.from===day(Date.now()));
          find('.cp-board').scrollIntoView({block:'nearest'});
        }
      };
    }
    function closeEntry(){
      editing=null;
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
      const linked=new Set(orders.flatMap(o=>o.items.filter(i=>i.state==='running').map(i=>i.printer)));
      const list=current.rows.map(({o,index,items})=>{
        const done=items.filter(j=>j.item.state==='done').length;
        const pickup=items.filter(j=>j.item.state==='pickup').length;
        const held=items.filter(j=>j.item.state==='queued'&&!j.start).length;
        const late=items.some(j=>j.late);
        const waste=items.reduce((sum,j)=>sum+j.item.retries,0);
        total+=items.length; passed+=done;
        const due=o.due?'Due '+new Date(midnight(o.due)).toLocaleDateString():'No deadline';
        const lines=items.map(({copy,item,printer,start,end,late})=>{
          const queued=item.state==='queued', inspect=item.state==='pickup', running=item.state==='running';
          const device=devices.find(d=>d.id===printer);
          // Linking is a manual bookkeeping step. Never match by file name,
          // presume success, or reserve an extra slot for a linked print.
          const linkable=queued && item.printer && device?.connection==='live' &&
            ['printing','paused'].includes(device.state) && !linked.has(printer);
          const label=queued?start?when(start)+' → '+when(end):'Waiting for availability':
            running?'Linked to live print · confirm when collected':inspect?'Check print quality':'Quality passed';
          let actions=button('undo','Undo');
          if (queued) actions=(linkable?button('link','Link current print'):'')+(printer?button('pickup','Picked up'):'');
          if (running) actions=button('pickup','Picked up')+button('retry','Reprint')+button('undo','Unlink');
          if (inspect) actions=button('pass','Pass QC','cp-primary')+button('retry','Reprint')+button('undo','Undo');
          return '<div class="cp-copy" data-copy="'+copy+'"><strong>#'+(copy+1)+'</strong><div>'+
            (queued?'<select aria-label="Printer for copy '+(copy+1)+'">'+options(item.printer)+'</select>':'<b>'+esc(printerName(printer))+'</b>')+
            '<small class="'+(late?'cp-warn':'')+'">'+(queued&&printer&&!item.printer?esc(printerName(printer))+' · ':'')+label+'</small></div><div class="cp-end">'+
            actions+'</div></div>';
        }).join('');
        return '<details data-idx="'+index+'" '+(focus===index?'open':'')+'><summary><b>'+esc(o.name)+'</b><span>'+done+' / '+items.length+' passed</span>'+
          '<span class="'+(late||held?'cp-warn':'')+'">'+due+(late?' · At risk':'')+(held?' · '+held+' waiting':'')+(pickup?' · '+pickup+' to check':'')+'</span></summary>'+
          '<div class="cp-progress"><i style="width:'+done/items.length*100+'%"></i></div>'+
          '<div class="cp-info"><span>'+duration(o.minutes)+' per copy'+(o.grams?' · '+grams(o.grams*(items.length+waste))+' total':'')+
          (waste?' · '+waste+' reprint'+(waste>1?'s':''):'')+'</span>'+button('edit','Edit')+button('remove','Remove')+'</div>'+lines+'</details>';
      }).join('');
      find('.cp-count').textContent=passed+' of '+total+' passed quality checks';
      find('.cp-orders').innerHTML=list||'<p>Use New order to plan your first batch. Due dates take priority.</p>';
    }
    function render() {
      current=schedule(devices,orders,Date.now(),ctx.sample);
      board(); rows();
    }
    function save(next,index) {
      if (!write('planner',next)) {error('Could not save this change in your browser. Check local storage.');return false;}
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
    function updateCopy(index,copy,item) {
      const next=orders.slice(),items=next[index].items.slice();
      items[copy]=item;
      next[index]={...next[index],items};
      save(next,index);
    }
    root.onchange=e=>{
      if (e.target===find('.cp-days input')) switchDate(e.target.value);
      const row=e.target.closest('[data-copy]');
      if (!row) return;
      const index=Number(row.closest('details').dataset.idx),copy=Number(row.dataset.copy);
      updateCopy(index,copy,{...orders[index].items[copy],printer:e.target.value});
    };
    root.onclick=e=>{
      const b=e.target.closest('[data-plan]');
      if (!b) return;
      const action=b.dataset.plan, index=Number(b.closest('[data-idx]')?.dataset.idx);
      if (action==='orders') return find('.cp-count').scrollIntoView({block:'center'});
      if (action==='hours') return switchDate(day(Date.now()),true);
      if (action==='today') return switchDate(day(Date.now()));
      if (action==='prev'||action==='next') return switchDate(day(midnight(date,action==='prev'?-1:1)));
      if (action==='cancel') return closeEntry();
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
        if (save(orders.filter((_,i)=>i!==index),-1)) closeEntry();
      } else if (action==='keep') {
        focus=index; rows();
      } else {
        const copy=Number(b.closest('[data-copy]').dataset.copy);
        const {item,printer}=current.rows[index].items[copy];
        updateCopy(index,copy,change(item,action,printer));
      }
    };
    render();
    return fresh=>{
      if (!root.isConnected || !Array.isArray(fresh) || editing!==null || root.querySelector('.cp-orders :focus')) return;
      const key=JSON.stringify(fresh.map(d=>[d.id,d.name,d.connection,d.state,d.minutes,d.fault,Math.floor((d.estimateAt||0)/minute)]))+Math.floor(Date.now()/minute);
      if (key===signature) return;
      signature=key;devices=fresh;
      focus=Number(root.querySelector('details[open]')?.dataset.idx??-1);
      render();
    };
  }
  window.CircuitPlanner={mount,metadata,inspect,availability,schedule,change};
})();
