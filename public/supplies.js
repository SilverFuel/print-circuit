(() => {
  'use strict';
  const round = n => Math.round(n * 100) / 100;
  const number = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) &&
    Number.isFinite(+v) && +v >= 0 && +v <= 1000000 ? +v : null;
  const text = v => typeof v === 'string' ? v.trim().slice(0, 60) : '';
  const color = v => /^#?[\da-f]{6}$/i.test(text(v)) ? '#' + text(v).slice(-6) : '#8995a8';
  const material = v => text(v).toUpperCase();
  const currencies=['USD','CAD','EUR','GBP','AUD','NZD','JPY','INR'];
  // A sparse or partial report can reorder units. Keep these keys distinct
  // from older assignments that stored an array index instead of the AMS ID.
  const slotKey = (id, unit, slot) => JSON.stringify([id, 'ams:'+unit, slot.number]);
  const tag = s => typeof s.tag==='string' && s.tag.length<=256 ? s.tag.trim() : '';
  const blank = () => ({brand:'',material:'PLA',color:'#55c9ed',capacity:1000,grams:1000,tare:0,
    price:0,location:'',low:100,used:0,slot:'',tag:''});
  const sampleRolls = [
    {...blank(),id:'example-sky',brand:'Skyline',price:20,paidIn:'USD',grams:630,tare:185,location:'North bench',slot:slotKey('example0',0,{number:1})},
    {...blank(),id:'example-red',brand:'Cardinal',material:'PETG',price:24,paidIn:'USD',color:'#e95357',grams:84,tare:205,location:'Shelf B'},
    {...blank(),id:'example-original',brand:'Skyline',price:24,paidIn:'USD',grams:170,tare:145,location:'Shelf A'}
  ];
  const inventory = ctx => ctx.read('rolls',ctx.sample ? sampleRolls : []);
  const label = r => [r.brand,r.material,r.location].filter(Boolean).join(' · ');
  const reserved = (orders,id) => orders.length ? window.CircuitStock.reserved(orders,id) : 0;
  function valid(r) {
    return !!r && typeof r.id==='string' && /^[\w-]{1,128}$/.test(r.id) &&
      ['brand','material','location'].every(k=>typeof r[k]==='string' && r[k].length<=60) &&
      !!text(r.material) && typeof r.color==='string' && /^#[\da-f]{6}$/i.test(r.color) &&
      ['grams','capacity','tare','low','price'].every(k=>Number.isFinite(r[k]) && number(r[k])!==null) &&
      Number.isFinite(r.used) && r.used>=0 && r.capacity>0 && r.grams<=r.capacity &&
      typeof r.tag==='string' && r.tag.length<=256 && typeof r.slot==='string' && r.slot.length<=512 &&
      (r.sticker===undefined || typeof r.sticker==='string' && /^[a-f0-9]{24}$/.test(r.sticker)) &&
      (r.weighedAt===undefined || Number.isSafeInteger(r.weighedAt) && r.weighedAt>0 && r.weighedAt<=8640000000000000) &&
      (r.paidIn===undefined || r.paidIn==='' || currencies.includes(r.paidIn));
  }
  function updateInventory(list,orders,original,next) {
    const current=list.find(x=>x.id===(original||next).id);
    if (JSON.stringify(current)!==JSON.stringify(original))
      throw Error('This roll changed in another view. Cancel and reopen it to see the latest stock.');
    if (!original) return [next,...list];
    const held=reserved(orders,original.id);
    if (held && (!next || material(next.material)!==material(original.material) ||
        (next.grams<held && next.grams<original.grams)))
      throw Error(held+' g reserved. Release or update the reservation in Plan first.');
    return next?list.map(x=>x.id===original.id?next:x):list.filter(x=>x.id!==original.id);
  }

  const fixed=(r,key,legacyKey)=>!!r.slot && (r.slot===key || r.slot===legacyKey);
  const sameSlot=(a,b)=>tag(a)===tag(b) && a.color===b.color && material(a.material)===material(b.material);
  function match(rolls, key, slot, legacyKey) {
    if (!slot || slot.empty || slot.conflict) return null;
    const linked=rolls.filter(r=>r.tag ? r.tag===tag(slot) : fixed(r,key,legacyKey));
    if (linked.length!==1) return null;
    const [r]=linked;
    if (!material(slot.material)) return r.tag?null:r;
    return material(slot.material)===material(r.material)?r:null;
  }
  function lookup(deviceId,unitIndex,slot,ctx) {
    if (!slot || slot.empty || slot.conflict) return null;
    if (!ctx.devices) return match(inventory(ctx),slotKey(deviceId,unitIndex,slot),slot);
    const t=targets(ctx).find(t=>t.device.id===deviceId && t.index===unitIndex && t.slot.number===slot.number);
    return t && sameSlot(slot,t.slot) ? match(inventory(ctx),t.key,t.slot,t.legacyKey) : null;
  }
  function targets(ctx) {
    if (ctx.monitoring===false) return [];
    const places=[],counts=new Map();
    for (const device of ctx.devices||[]) {
      if (device.hidden || device.connection!=='live' || device.age>90000) continue;
      const units=device.units||[];
      const idAt=(unit,index)=>unit.id??(ctx.sample?index:null);
      const contiguous=units.every((unit,i)=>idAt(unit,i)===i);
      units.forEach((unit,index)=>{
        const id=idAt(unit,index);
        for (const slot of unit.slots||[]) {
          if (slot.empty || slot.conflict) continue;
          const alias=tag(slot);
          if (alias) counts.set(alias,(counts.get(alias)||0)+1);
          if (!material(slot.material) || !Number.isInteger(id) || id<0 || !Number.isInteger(slot.number) || slot.number<1) continue;
          const key=slotKey(device.id,id,slot);
          const legacyKey=contiguous?JSON.stringify([device.id,index,slot.number]):undefined;
          places.push({key,legacyKey,device,unit,index,slot,
            name:[device.name,unit.name,'Slot '+slot.number,slot.material,alias?'RFID':''].filter(Boolean).join(' · ')});
        }
      });
    }
    // A tag moving between units may temporarily appear in both reports.
    return places.filter(t=>!(counts.get(tag(t.slot))>1));
  }
  function assign(rolls,r,target,follow) {
    if (!target) return {...r,slot:'',tag:''};
    const s = target.slot;
    if (s.empty || s.conflict || !material(s.material) || material(s.material)!==material(r.material))
      throw Error('Choose a slot with matching material.');
    if (follow && !(s.material && tag(s))) throw Error('This slot needs a reported tag and material.');
    if (rolls.some(other => other.id !== r.id &&
      (fixed(other,target.key,target.legacyKey) || (tag(s) && other.tag === tag(s)))))
      throw Error('Unassign the other roll from this slot or tag first.');
    return {...r,slot:follow?'':target.key,tag:follow?tag(s):''};
  }
  function adjust(r,kind,value) {
    if (kind === 'reset') return {...r,grams:r.capacity,used:0};
    if (number(value) === null) throw Error('Enter a weight in grams.');
    const grams = round(kind === 'use' ? r.grams - value : value - r.tare);
    if (grams < 0 || grams > r.capacity) throw Error('Remaining weight must be between 0 and '+r.capacity+' g.');
    return {...r,grams,used:kind === 'use' ? round(r.used + Number(value)) : r.used};
  }
  // Spoolman's JSON list export. Keep local edits intact on subsequent imports.
  function importSpools(data,rolls) {
    const list = Array.isArray(data) ? data : data?.spools;
    if (!Array.isArray(list)) throw Error('Choose a Spoolman JSON list of spools.');
    const next = [...rolls], seen = new Set(rolls.map(r=>r.id));
    for (const s of list) {
      const f = s?.filament, id = 'spoolman-'+s?.id;
      if (!f || s.archived || !Number.isSafeInteger(s.id) || seen.has(id) || !text(f.material)) continue;
      const capacity = number(s.initial_weight) ?? number(f.weight);
      const used = number(s.used_weight);
      const grams = number(s.remaining_weight) ?? (used === null ? null : capacity-used);
      if (!capacity || !round(capacity) || grams === null || grams < 0 || grams > capacity) continue;
      next.push({...blank(),id,brand:text(f.vendor?.name),material:text(f.material),color:color(f.color_hex),
        grams:round(grams),capacity:round(capacity),used:round(used ?? capacity-grams),
        tare:number(s.spool_weight) ?? number(f.spool_weight) ?? 0,
        price:number(s.price) ?? number(f.price) ?? 0,location:text(s.location)});
      seen.add(id);
    }
    return {rolls:next,added:next.length-rolls.length,skipped:list.length-next.length+rolls.length};
  }

  // Manually added rolls are newest first. Recompute from those records so
  // editing a price, weighing a roll or reloading cannot award savings twice.
  function savings(rolls) {
    const groups=new Map(), totals=new Map();
    for(const r of [...rolls].reverse()){
      if(!currencies.includes(r.paidIn)||!text(r.brand)||!text(r.material)||
          !number(r.price)||!number(r.capacity)||!/^#[\da-f]{6}$/i.test(r.color))continue;
      const key=JSON.stringify([r.paidIn,material(r.brand),material(r.material),r.color.toLowerCase()]);
      const rate=r.price*1000/r.capacity, previous=groups.get(key);
      if(!previous){
        groups.set(key,{base:rate,best:rate,last:rate});
        continue;
      }
      const unit=r.paidIn==='JPY'?1:100;
      const delta=Math.round((previous.base*r.capacity/1000-r.price)*unit);
      const best=Math.round(previous.best*unit)>Math.round(rate*unit);
      if(!totals.has(r.paidIn))totals.set(r.paidIn,{currency:r.paidIn,unit,net:0,items:[]});
      const total=totals.get(r.paidIn);
      total.net+=delta;
      total.items.push({roll:r,rate,base:previous.base,last:previous.last,delta,best});
      previous.best=Math.min(previous.best,rate);
      previous.last=rate;
    }
    return [...totals.values()];
  }

  function savingsPanel(rolls,esc,added) {
    return savings(rolls).map(({currency,unit,net,items})=>{
      const money=new Intl.NumberFormat(undefined,{style:'currency',currency}).format;
      const latest=items.at(-1);
      const title=net>0?'saved':net<0?'more spent':'difference';
      const fresh=latest.best&&latest.roll.id===added;
      const name=r=>esc(text(r.brand)+' '+material(r.material));
      return `<details class="sp-savings${fresh?' sp-record':''}">
        <summary><span><strong>${money(Math.abs(net)/unit)} ${title}</strong> <small>${currency} · vs. first matching prices</small></span>
        <span>${latest.best?'<b>Personal best</b>':''}${name(latest.roll)} · ${money(latest.rate)}/kg
        <small>Last time ${money(latest.last)}/kg</small></span></summary>
        <p>Compared with the first price per kilo you logged for each brand, material and color. Higher prices count against savings. Only priced rolls on file in ${currency} count.</p>
        ${items.reverse().map(({roll,base,delta})=>`<div><span>${name(roll)} · ${roll.capacity} g · ${money(roll.price)} paid
          <small>First rate ${money(base)}/kg</small></span>
          <span>${delta===0?'Even':money(Math.abs(delta)/unit)+(delta>0?' less':' more')}</span></div>`).join('')}
      </details>`;
    }).join('');
  }

  function quote(v) {
    const filament = v.grams*v.kg/1000;
    const power = v.hours*v.watts*v.energy/1000;
    const machine = v.hours*v.machine;
    const labor = v.minutes*v.labor/60;
    const failure = (filament+power+machine+labor)*v.failure/100;
    const cost = filament+power+machine+labor+failure+v.pack;
    const profit = cost*v.profit/100;
    return {filament,power,machine,labor,failure,pack:v.pack,cost,profit,total:cost+profit};
  }

  const button = (action,name,css='') => `<button type="button" class="btn ${css}" data-supply="${action}">${name}</button>`;
  const field = (name,title,value,attrs='') =>
    `<label>${title}<input name="${name}" value="${value}" ${attrs}></label>`;
  const num = (name,title,value,min=0) => field(name,title,value,
    `type="number" inputmode="decimal" min="${min}" max="1000000" step="any" required`);
  const submit = name => `<button class="btn primary" type="submit">${name}</button>`;
  const buttons = (...items) => `<div class="sp-actions">${items.join('')}</div>`;
  const inputValues = form => Object.fromEntries(new FormData(form));
  const nameAttrs = 'maxlength="60"';
  const option = (v,name) => `<option value="${v}">${name}</option>`;

  function mount(root,ctx,tab) {
    let station;
    root.innerHTML='<div class="sp-box"><div role="alert" hidden></div><div class="sp-page"></div></div>';
    const box=root.firstElementChild, page=box.lastElementChild, warning=box.firstElementChild;
    const {esc,message}=ctx;
    const warn = error => {
      warning.textContent=error.message;
      warning.hidden=false;
      warning.scrollIntoView({block:'nearest'});
    };
    async function save(key,data,expected) {
      const ok=expected && ctx.commit?ctx.commit({[key]:data},expected):ctx.write(key,data);
      if (!await ok) throw Error(ctx.shared?'Could not save. Refresh this tool and check the reserved stock.':
        'Could not save. Reopen this tab to check for changes and available storage.');
    }
    function view(html,click,send) {
      station=null;
      warning.hidden=true;
      page.innerHTML=html;
      page.onclick=async e=>{
        const action=e.target.closest('[data-supply]')?.dataset.supply;
        if (!action) return;
        warning.hidden=true;
        try { await click(action,e.target); } catch (error) { warn(error); }
      };
      page.onsubmit=async e=>{
        e.preventDefault();
        warning.hidden=true;
        try { await send(inputValues(e.target)); } catch (error) { warn(error); }
      };
    }

    function rolls(added) {
      const all=inventory(ctx), places=targets(ctx), orders=ctx.read('planner',[]);
      const low=all.filter(r=>r.grams<=r.low).length;
      const weight=round(all.reduce((sum,r)=>sum+r.grams,0)/1000);
      view(`<div class="sp-top"><h3>${all.length} roll${all.length===1?'':'s'} · ${weight} kg</h3>
        ${buttons(button('station','Spool station','sp-open-station'),button('import','Import Spoolman'),button('add','+ Add roll','primary'))}</div>
        <input type="file" accept=".json,application/json" hidden>
        ${savingsPanel(all,esc,added)}
        <section class="sp-store" aria-label="Filament and Bambu store"></section>
        <div class="sp-find"><input type="search" placeholder="Find rolls or scan a code" aria-label="Find rolls">
          <label><input type="checkbox"> Low stock (${low})</label></div>
        <div class="sp-list">${all.map((r,i)=>{
          const where=places.find(t=>match(all,t.key,t.slot,t.legacyKey)?.id===r.id);
          const place=where?.name || (r.tag?'Waiting for matching tag':r.slot?'Slot unavailable':'Unassigned');
          const held=reserved(orders,r.id);
          return `<article class="sp-row" style="--reel:${color(r.color)}">
            <i aria-hidden="true"></i><div><strong>${esc(r.brand)} ${esc(r.material)}</strong>
            <small>${esc([r.location,place].filter(Boolean).join(' · '))}</small>
            <small class="sp-code">${window.CircuitLabels.code(r.id)}</small>
            ${r.weighedAt?'<small>Weighed '+esc(new Date(r.weighedAt).toLocaleString())+'</small>':''}
            ${held?`<small class="${held>r.grams?'sp-low':''}">${held} g reserved · ${held>r.grams?round(held-r.grams)+' g short':round(r.grams-held)+' g free'}</small>`:''}</div>
            <div class="sp-amount ${r.grams<=r.low?'sp-low':''}">${r.grams<=r.low?'Low · ':''}${r.grams} g
              <meter min="0" max="${r.capacity}" value="${r.grams}" aria-label="Remaining grams"></meter></div>
            ${buttons(button('label-'+i,'QR label'),button('use-'+i,'Use / weigh'),button('edit-'+i,'Edit'))}</article>`;
        }).join('')}</div><p class="sp-empty">${all.length?'No matching rolls.':'Add a roll or choose a Spoolman JSON export to get started.'}</p>
        <p>Stock changes after weighing, manual updates or recorded usage in Plan and Production. Assign a roll in Edit to label an AMS slot on this board.</p>`,a=>{
        if (a==='station') {
          view('<section class="station" aria-label="Spool station"></section>');
          station=window.CircuitStation.mount(page.firstElementChild,ctx,{
            inventory,valid,reserved,updateInventory,adjust,back:()=>rolls(),
            add:()=>edit({...blank(),id:crypto.randomUUID()},true),label:showLabel
          });
          return;
        }
        if (a==='add') return edit({...blank(),id:crypto.randomUUID()},true);
        if (a==='import') return page.querySelector('[type=file]').click();
        const [mode,i]=a.split('-');
        if (mode==='label') return showLabel(all[i]);
        if (mode==='edit') edit(all[i],false); else usage(all[i]);
      });
      window.CircuitStore?.mount(page.querySelector('.sp-store'),ctx);
      const list=page.querySelector('.sp-list'),check=page.querySelector('[type=checkbox]'),search=page.querySelector('[type=search]');
      function filter(){
        let count=0;
        const needle=search.value.trim().toLowerCase();
        const byCode=/^pc-[a-z0-9]{10}$/.test(needle);
        if (byCode && document.activeElement===search) check.checked=false;
        Array.from(list.children).forEach((el,i)=>{
          const match=byCode?window.CircuitLabels.code(all[i].id).toLowerCase()===needle:
            el.textContent.toLowerCase().includes(needle);
          el.hidden=(check.checked && all[i].grams>all[i].low) || !match;
          if (!el.hidden) count++;
        });
        page.querySelector('.sp-empty').hidden=!!count;
      }
      search.oninput=check.onchange=filter;
      filter();
      const file=page.querySelector('[type=file]');
      file.onchange=async()=>{
        const f=file.files[0];
        if (!f) return;
        file.value='';
        try {
          if (f.size>5000000) throw Error('Choose a JSON file under 5 MB.');
          const data=JSON.parse(await f.text()), current=inventory(ctx);
          const result=importSpools(data,current);
          if (!box.isConnected || !page.contains(file)) return;
          if (!result.added) throw Error('No new rolls. Duplicate, archived and incomplete spools are skipped.');
          await save('rolls',result.rolls,{rolls:current}); rolls();
          message('Added '+result.added+' rolls · '+result.skipped+' skipped.');
        } catch(error) { warn(error instanceof SyntaxError?Error('Choose a valid JSON file.'):error); }
      };
    }
    function showLabel(r) {
      const labels=window.CircuitLabels, token=labels.code(r.id), svg=labels.artwork(r);
      if (inventory(ctx).filter(x=>labels.code(x.id)===token).length!==1)
        throw Error('This roll code is missing or duplicated. Check inventory before printing.');
      view(`<div class="sp-top"><h3>Roll label</h3>${button('back','Back to Filament')}</div>
        <div class="sp-label"></div>
        <p>Print at actual size (76 × 38 mm). Scan into Find rolls with a QR reader, or paste the code there.
        It identifies this roll in your local inventory. The QR contains only the code.</p>
        ${buttons(button('download','Download SVG'),button('print','Print label','primary'))}`,action=>{
          if (action==='back') return rolls();
          if (action==='print') labels.print(svg);
          else labels.download(svg,token);
        });
      page.querySelector('.sp-label').append(svg);
      page.closest('dialog')?.scrollTo(0,0);
    }
    async function storeRoll(next,original) {
      const list=inventory(ctx), planner=ctx.read('planner',[]);
      await save('rolls',updateInventory(list,planner,original,next),{rolls:list,planner});
      rolls(original?undefined:next.id);
      if(!original)page.querySelector('.sp-record')?.scrollIntoView({block:'nearest'});
    }

    function edit(r,isNew) {
      const places=targets(ctx);
      const index=places.findIndex(t=>match([r],t.key,t.slot,t.legacyKey));
      let slotChanged=false;
      const missing=index<0 && !!(r.tag||r.slot);
      view(`<form><h3>${isNew?'Add roll':'Edit roll'}</h3><div class="sp-fields">
        ${field('brand','Brand',esc(r.brand),nameAttrs)}
        ${field('material','Material',esc(r.material),nameAttrs+' required')}
        ${field('color','Color',color(r.color),'type="color"')}
        ${field('location','Location',esc(r.location),nameAttrs)}
        ${num('capacity','Full filament (g)',r.capacity,0.01)}
        ${num('grams','Remaining (g)',r.grams)}
        ${num('tare','Empty spool (g)',r.tare)}
        ${num('price','Price paid for full roll',r.price)}
        <label>Currency<select name="paidIn">${(isNew?'':option('','Unknown'))+currencies.map(c=>option(c,c)).join('')}</select></label>
        ${num('low','Low stock at (g)',r.low)}
        <label class="sp-wide">AMS assignment<select name="slot">${option('-1','Unassigned')}
        ${missing?option('keep','Keep saved assignment') : ''}
        ${places.map((t,i)=>option(i,esc(t.name))).join('')}</select></label>
        </div><p>Enter what you paid to compare repeat buys of this brand, material and color. Leave the price at zero to skip it.</p>
        <label class="sp-check"><input type="checkbox" name="follow"> Follow this reusable RFID tag across matching material slots</label>
        <p>Use the same material name reported by the AMS. Tag tracking requires a reported tag. Assignments only affect this board.</p>
        ${buttons(button('back','Cancel'),isNew?'':button('remove','Remove roll','sp-remove'),submit('Save roll'))}</form>`,
      a=>{
        if (a==='back') return rolls();
        view(`<h3>Remove ${esc(label(r))}?</h3><p>This removes its stock, slot assignment and price from your comparisons.</p>
          ${buttons(button('back','Cancel'),button('delete','Remove roll','sp-remove'))}`,
          a=>{
            if (a==='delete') return storeRoll(null,r);
            rolls();
          });
      },v=>{
        const next={...r,brand:text(v.brand),material:text(v.material),color:color(v.color),location:text(v.location),paidIn:v.paidIn};
        for (const k of ['grams','low','capacity','price','tare']) next[k]=round(+v[k]);
        if (!next.material || next.grams>next.capacity) throw Error('Enter a material and check the remaining weight.');
        if (v.slot==='keep' || (!slotChanged && index>=0 && !!v.follow===!!r.tag)) {
          if (material(r.material)!==material(next.material)) throw Error('Unassign first to change materials.');
          return storeRoll(next,r);
        } else {
          const old=places[v.slot], current=old && targets(ctx).find(t=>t.key===old.key);
          if (old && (!current || !sameSlot(old.slot,current.slot)))
            throw Error('This AMS slot changed. Reopen the roll to see the current slots.');
          return storeRoll(assign(inventory(ctx),next,current,!!v.follow),isNew?undefined:r);
        }
      });
      const f=page.querySelector('form').elements;
      const recent=inventory(ctx).find(roll=>currencies.includes(roll.paidIn));
      f.paidIn.value=isNew?recent?.paidIn||ctx.read('costPresets',[])[0]?.currency||'USD':r.paidIn||'';
      f.slot.value=missing?'keep':String(index);
      function sync(){
        const s=places[f.slot.value]?.slot;
        f.follow.disabled=!(s && tag(s) && s.material);
        f.follow.checked=f.slot.value==='keep' ? !!r.tag : !f.follow.disabled && tag(s)===r.tag;
      }
      f.slot.onchange=()=>{slotChanged=true;sync();}; sync();
      if (isNew) f.capacity.oninput=()=>{ if (!f.grams.dataset.changed) f.grams.value=f.capacity.value; };
      f.grams.oninput=()=>{ f.grams.dataset.changed='1'; };
    }

    function usage(r) {
      view(`<form><h3>${esc(label(r))}</h3>
        <p>${r.grams} g left · ${r.used} g recorded · Empty spool ${r.tare} g</p>
        <div class="sp-fields"><label>Action<select name="kind">
          ${option('use','Record usage')+option('weigh','Weigh roll')+option('reset','Reset to full')}</select></label>
          ${num('amount','Filament used (g)','',0.01)}</div><p class="sp-note"></p>
        ${buttons(button('back','Cancel'),submit('Save weight'))}</form>`,
      rolls,v=>storeRoll(adjust(r,v.kind,v.amount),r));
      const f=page.querySelector('form').elements;
      f.kind.onchange=()=>{
        const kind=f.kind.value;
        f.amount.value='';
        f.amount.disabled=f.amount.parentElement.hidden=kind==='reset';
        f.amount.min=kind==='weigh'?0:0.01;
        f.amount.parentElement.firstChild.nodeValue=kind==='weigh'?'Roll including spool (g)':'Filament used (g)';
        page.querySelector('.sp-note').textContent=kind==='reset'?'Sets remaining weight to '+r.capacity+' g and clears recorded usage.':
          kind==='weigh'?'The empty spool weight will be subtracted.':'';
      };
    }

    function costs() {
      const all=inventory(ctx),presets=ctx.read('costPresets',[]);
      const rates={kg:20,watts:100,energy:0.15,machine:0,labor:0,failure:0,pack:0,profit:0};
      view(`<form><div class="sp-top"><h3>Estimate a print</h3>
        ${button('projects','Multi-part projects')}
        <select name="preset" aria-label="Rate presets">${option('','Example rates')+presets.map((p,i)=>option(i,esc(p.name))).join('')}</select></div>
        <div class="sp-fields"><label class="sp-wide">Filament<select name="roll">${option('','Enter price per kg')+all.map((r,i)=>
        option(i,esc(label(r))+' · '+r.grams+' g left')).join('')}</select></label>
        ${num('grams','Filament (g)',100)}${num('hours','Print hours',2)}
        ${num('kg','Price per kg',rates.kg)}${num('watts','Average watts',rates.watts)}
        ${num('energy','Price per kWh',rates.energy)}${num('machine','Machine per hour',0)}
        ${num('minutes','Labor minutes',0)}${num('labor','Labor per hour',0)}
        ${num('failure','Failure markup (%)',0)}${num('pack','Packaging',0)}
        ${num('profit','Profit markup (%)',0)}
        <label>Currency<select name="currency">${currencies.map(c=>option(c,c)).join('')}</select></label></div>
        <output aria-live="polite"></output>
        <p>Failure markup applies before packaging. Profit markup applies to the full cost. Currency changes labels only. Estimates leave stock unchanged.</p>
        <div class="sp-actions">${field('title','Rate preset name','',nameAttrs+' required')}
        ${submit('Save rates')+button('delete','Delete preset','sp-remove')}</div></form>`,
        async a=>{
          if (a==='projects') return window.CircuitProjects.mount(page,ctx,{view,save,costs,button,buttons,submit,field,num,option,currencies,label,reserved});
          if (a!=='delete'|| f.preset.value==='') return;
          const index=+f.preset.value;
          await save('costPresets',presets.filter((_,i)=>i!==index));
          costs();
        },async v=>{
          const name=text(v.title);
          if (!name) throw Error('Give these rates a name.');
          const roll=all[v.roll];
          if (roll && (!roll.price || !roll.paidIn || roll.paidIn!==v.currency))
            throw Error('Use a priced roll in this currency or enter a converted rate.');
          const preset={name,currency:v.currency};
          for (const key in rates) preset[key]=+v[key];
          const next=[preset,...presets.filter(p=>p.name!==name)];
          await save('costPresets',next);
          presets.splice(0,presets.length,...next);
          f.preset.innerHTML=option('','Example rates')+next.map((p,i)=>option(i,esc(p.name))).join('');
          f.preset.value='0';
          update();
          message('Rates saved.');
        });
      const form=page.querySelector('form'), f=form.elements, output=page.querySelector('output');
      const remove=page.querySelector('[data-supply=delete]');
      function update() {
        remove.hidden=f.preset.value==='';
        const values=inputValues(form);
        const selected=all[f.roll.value], paidIn=selected?.paidIn;
        if(selected && (!paidIn || !selected.price)){
          output.textContent='Set the price and currency for this roll in Filament or enter a price per kg.';
          return;
        }
        if(paidIn&&paidIn!==f.currency.value){
          output.textContent='This roll was priced in '+paidIn+'. Use matching rates or enter a converted price per kg.';
          return;
        }
        if (Array.from(form.querySelectorAll('input[type=number]')).some(el=>!el.validity.valid)) {
          output.textContent='Enter a valid number in each field.'; return;
        }
        const v={};
        for (const k of [...Object.keys(rates),'grams','hours','minutes']) v[k]=+values[k];
        const q=quote(v), fmt=new Intl.NumberFormat(undefined,{style:'currency',currency:f.currency.value});
        output.innerHTML=Object.entries({Filament:q.filament,Power:q.power,Machine:q.machine,Labor:q.labor,
          Failures:q.failure,Packaging:q.pack,Cost:q.cost,Profit:q.profit,Price:q.total})
          .map(([label,value])=>`<span>${label}<strong>${fmt.format(value)}</strong></span>`).join('');
        if (selected) {
          const held=reserved(ctx.read('planner',[]),selected.id);
          const shortage=round(v.grams+held-selected.grams);
          if (ctx.shared && held>0 && shortage<=0)
            output.innerHTML+='<small>'+round(selected.grams-held)+' g free · '+held+' g reserved on this roll.</small>';
          if (shortage>0) output.innerHTML+=`<small class="sp-low">${shortage} g short · ${held} g reserved on this roll.</small>`;
        }
      }
      f.preset.onchange=()=>{
        const p=presets[f.preset.value]||rates;
        for (const k in rates) f[k].value=p[k];
        f.namedItem('title').value=p.name||''; f.currency.value=p.currency||'USD';
        f.roll.value=''; update();
      };
      f.roll.onchange=()=>{
        const r=all[f.roll.value];
        if (r) f.kg.value=round(r.price*1000/r.capacity);
        update();
      };
      f.kg.oninput=()=>{f.roll.value='';};
      form.oninput=update;
      update();
    }
    if (tab==='costs') costs(); else rolls();
    return ()=>station?.();
  }
  window.CircuitSupplies={lookup,mount,inventory,adjust,valid,currencies,targets,assign,match};
  if (typeof module!=='undefined') module.exports={importSpools,assign,adjust,match,quote,slotKey,lookup,savings,valid,updateInventory};
})();
