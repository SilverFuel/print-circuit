// Local station. Keyboard readers deliver a label or UID and Enter. No reader,
// camera, network, or printer access is needed to choose and weigh a roll.
(() => {
  'use strict';
  const round=n=>Math.round(n*100)/100;
  const grams=n=>round(n).toLocaleString(undefined,{maximumFractionDigits:2})+' g';
  const code=roll=>window.CircuitLabels.code(roll.id);
  const name=roll=>[roll.brand,roll.material].filter(Boolean).join(' ');
  const validWeight=n=>Number.isFinite(n)&&n>=0&&n<=1000000;
  function weigh(roll,gross,tare,held){
    if(!validWeight(tare))throw Error('Enter the empty spool weight. Use 0 only if the scale already subtracts it.');
    if(!validWeight(gross))throw Error('Enter the scale reading in grams.');
    const net=round(round(gross)-round(tare));
    if(net<0)throw Error('The reading is lighter than the empty spool. Check both weights.');
    if(net>roll.capacity)throw Error('Above the full roll weight. Check the scale, empty spool and capacity.');
    if(net<held)throw Error(grams(held)+' reserved. Update the reservation in Plan before reducing stock.');
    return net;
  }
  // Use the same one-way local alias as an AMS scan. Never store the input UID.
  async function alias(input){
    const uid=input.toUpperCase().replace(/[\s:-]/g,'');
    if(!/^(?:[A-F0-9]{2}){4,16}$/.test(uid)||/^0+$/.test(uid))
      throw Error('Scan a PC- label or a tag ID in hexadecimal.');
    if(!window.crypto?.subtle)throw Error('Use a PC- label or choose a roll. Tag matching requires a secure local browser.');
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('roll/'+uid));
    return Array.from(new Uint8Array(bytes,0,12),v=>v.toString(16).padStart(2,'0')).join('');
  }
  async function identify(input,rolls){
    const token=input.trim().toUpperCase();
    const key=token.startsWith('PC-')?null:await alias(token);
    const matches=rolls.filter(r=>key?(r.sticker===key||r.tag===key):code(r)===token);
    if(matches.length>1)throw Error('More than one roll matches. Choose the roll below.');
    if(!matches.length)throw Error('No match. Choose a roll or add one in Filament.');
    return matches[0];
  }

  function mount(root,ctx,tools){
    const {esc:e,sample}=ctx;
    const find=s=>root.querySelector(s);
    const stock=()=>tools.inventory(ctx);
    const plan=()=>ctx.read('planner',[]);
    let selected=null, undo=null, revision=0, rendered='';
    const button=(key,title,style='')=>`<button type="button" class="btn ${style}" data-station="${key}">${title}</button>`;
    const title=r=>name(r)+' · '+(r.location||r.color)+' · '+code(r);
    root.innerHTML=`<div class="st-top"><h3>Spool station</h3><span>${sample?'Sample scale':'Manual scale'}</span>
        ${button('back','‹ Filament')}</div>
      <div class="st-pick"><form class="st-reader">
        <input name="scan" aria-label="Scan a roll label or tag ID" placeholder="Scan or paste a PC- label or tag ID" maxlength="64" autocomplete="off" spellcheck="false">
        <button class="btn" type="submit">Find roll</button></form>
        <select name="roll" aria-label="Choose a roll"></select>${button('add','+ Add roll')}</div>
      ${sample?'<div class="st-examples" aria-label="Tap a sample roll"></div>':''}
      <div class="st-message" role="status" aria-live="polite"></div>
      <div class="st-bench" hidden>
        <section class="st-roll"><div class="st-reel" aria-hidden="true"></div><div class="st-meta">
          <small class="st-code"></small><h4></h4><p class="st-place"></p><p class="st-ams"></p>
          <div class="st-stock"></div>${button('label','QR label')}</div>
        </section>
        <section class="st-scale"><div class="st-readout"><div><small>Filament remaining</small>
          <strong class="st-net"></strong></div><span class="st-level"></span></div>
          <div class="st-track"><i></i></div>
          <div class="st-inputs"><label>Scale reading (g)<input type="number" name="gross" inputmode="decimal" min="0" max="1000000" step="0.01" placeholder="Roll + spool"></label>
            <label>Empty spool (g)<input name="tare" type="number" inputmode="decimal" min="0" max="1000000" step="0.01" placeholder="Enter tare"></label></div>
          ${sample?'<label class="st-slide">Slide to try a different weight<input name="scale" type="range" step="1" min="0"></label>':''}
          <p class="st-hint"></p>
          <div class="st-actions">${button('undo','Undo')}${button('save',sample?'Save sample weight':'Save weight','primary')}</div>
        </section>
      </div>
      <div class="st-empty"></div>
      <details class="st-tags"><summary>Label and tag help</summary>
        <p>Use a Print Circuit QR label with a scanner that types the code and Enter, or paste the code above. A keyboard reader can also type a hexadecimal tag ID. Pairing remembers the ID in this inventory without writing to the tag.</p>
        <form><input name="sticker" aria-label="Pair tag ID" placeholder="Your sticker’s tag ID" maxlength="64" autocomplete="off" spellcheck="false">
          <button class="btn" type="submit">Pair with this roll</button>${button('unpair','Unpair sticker')}</form>
      </details>`;
    const field=k=>find('[name="'+k+'"]'), action=k=>find('[data-station="'+k+'"]');
    const gross=field('gross'), tare=field('tare'), slider=field('scale'), scan=field('scan'), choice=field('roll');
    const notice=(text,ok=false)=>{
      find('.st-message').textContent=text;
      find('.st-message').classList.toggle('st-ok',ok);
    };
    function options(){
      const rolls=stock();
      choice.innerHTML='<option value="">Choose a roll…</option>'+rolls.map(r=>
        '<option value="'+e(r.id)+'">'+e(title(r))+'</option>').join('');
      if(sample)find('.st-examples').innerHTML='<small>Tap a roll</small>'+rolls.slice(0,3).map(r=>
        `<button type="button" data-tap="${e(r.id)}" style="--chip:${r.color}">${e(name(r))} · ${grams(r.grams)}</button>`).join('');
    }
    function refresh(){
      if(!selected)return;
      const {targets,match}=window.CircuitSupplies;
      const list=stock();
      const live=targets(ctx).find(t=>match(list,t.key,t.slot,t.legacyKey)?.id===selected.id);
      const percent=live?.slot.remaining;
      find('.st-ams').textContent=live?live.name+(Number.isInteger(percent)?
        ' · AMS estimate '+percent+'%':''):selected.slot||selected.tag?'Waiting for a matching AMS reading':'';
      if(JSON.stringify(list.find(r=>r.id===selected.id))!==JSON.stringify(selected)){
        action('save').disabled=true;
        notice('This roll changed. Select it again to see the latest weight.');
      }
    }
    function update(){
      if(!selected)return;
      const r=selected,held=tools.reserved(plan(),r.id);
      let net=null, hint='';
      try{net=weigh(r,gross.valueAsNumber,tare.valueAsNumber,held);}
      catch(error){hint=error.message;}
      const percent=(net??r.grams)*100/r.capacity;
      const shape=r.color+':'+percent;
      if(rendered!==shape){
        find('.st-reel').innerHTML=window.CircuitReel.svg(r.color,percent);
        rendered=shape;
      }
      if(slider){
        const offset=Number(tare.value)||0;
        slider.min=offset;
        slider.max=offset+r.capacity;
        slider.value=gross.value;
      }
      find('.st-net').textContent=net==null?'—':grams(net);
      find('.st-track i').style.width=percent+'%';
      find('.st-level').textContent=net==null?'':Math.round(percent)+'%'+(net<=r.low?' · Low':'');
      find('.st-level').classList.toggle('st-low',net!==null&&net<=r.low);
      find('.st-stock').textContent=grams(r.grams)+' recorded · '+grams(r.capacity)+' full';
      const delta=round(net-r.grams);
      find('.st-hint').textContent=hint||((delta>0?'+':'')+grams(delta)+' change · '+grams(held)+' reserved · '+grams(net-held)+' free');
      find('.st-hint').classList.toggle('st-low',!!hint&&gross.value!=='');
      action('save').disabled=net===null||!!undo;
      action('undo').hidden=!undo;
    }
    function select(id,after=false){
      revision++;
      selected=stock().find(r=>r.id===id)||null;
      if(!after)undo=null;
      choice.value=selected?.id||'';
      scan.value=field('sticker').value=gross.value=tare.value='';
      notice('');
      find('.st-bench').hidden=!selected;
      find('.st-tags form').hidden=!selected;
      find('.st-tags').open=false;
      find('.st-empty').hidden=!!selected;
      find('.st-empty').textContent=choice.options.length>1?'Scan a label or choose a roll to start weighing.':'Add your first roll to start weighing.';
      root.querySelectorAll('[data-tap]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tap===id)));
      if(!selected)return;
      const r=selected;
      root.style.setProperty('--filament',r.color);
      find('.st-code').textContent=code(r);
      find('h4').textContent=name(r);
      find('.st-place').textContent=[r.color.toUpperCase(),r.location].filter(Boolean).join(' · ');
      tare.value=r.tare||r.weighedAt||sample?String(r.tare):'';
      if(sample||after){
        const demoUse=sample&&!after&&!r.weighedAt?Math.min(50,round(r.grams*0.1)):0;
        gross.value=round(r.grams+r.tare-demoUse);
      }
      action('unpair').hidden=!r.sticker;
      field('sticker').disabled=find('.st-tags [type=submit]').disabled=!!r.sticker;
      refresh();
      update();
    }
    async function store(original,next,rolls,orders){
      const updated=tools.updateInventory(rolls,orders,original,next);
      if(!tools.valid(next)||!await ctx.commit({rolls:updated},{rolls,planner:orders}))
        throw Error(ctx.shared?'Refresh the station and check the latest reservations.':'Could not save. Check browser storage and reopen the station.');
      options();
    }
    root.onclick=async event=>{
      const b=event.target.closest('button');
      if(!b)return;
      if(b.dataset.tap)return select(b.dataset.tap);
      const a=b.dataset.station;
      if(a==='back')return tools.back();
      if(a==='add')return tools.add();
      if(!selected||!a)return;
      const rolls=stock(),orders=plan(),r=selected;
      try{
        if(a==='label')return tools.label(r);
        if(a==='save'&&!undo){
          weigh(r,gross.valueAsNumber,tare.valueAsNumber,tools.reserved(orders,r.id));
          const next=tools.adjust({...r,tare:round(tare.valueAsNumber),weighedAt:Date.now()},'weigh',round(gross.valueAsNumber));
          await store(r,next,rolls,orders);
          undo=r;
          select(next.id,true);
          notice('✓ '+(sample?'Sample inventory':'Inventory')+' updated · '+grams(next.grams)+' remaining',true);
        }else if(a==='undo'&&undo){
          await store(r,undo,rolls,orders);
          undo=null;
          select(r.id,true);
          notice('Previous weight restored.',true);
        }else if(a==='unpair'){
          const next={...r};
          delete next.sticker;
          await store(r,next,rolls,orders);
          select(r.id);
          notice('Sticker unpaired. Your AMS assignment is unchanged.',true);
        }
      }catch(error){notice(error.message);}
    };
    choice.onchange=()=>select(choice.value);
    scan.oninput=()=>{
      if(selected){const value=scan.value;select('');scan.value=value;}
      else revision++;
    };
    find('.st-reader').onsubmit=async event=>{
      event.preventDefault();
      event.stopPropagation();
      const query=scan.value;
      select('');
      const ticket=revision;
      try{
        const roll=await identify(query,stock());
        if(ticket!==revision||!root.isConnected)return;
        select(roll.id);
        gross.focus();
      }catch(error){if(ticket===revision)notice(error.message);}
    };
    find('.st-tags form').onsubmit=async event=>{
      event.preventDefault();
      event.stopPropagation();
      const r=selected,ticket=++revision;
      if(!r||r.sticker)return;
      try{
        const key=await alias(field('sticker').value);
        if(ticket!==revision||!root.isConnected)return;
        const rolls=stock();
        if(rolls.some(x=>x.sticker===key||x.tag===key))throw Error('That tag is already paired. Scan it in Find roll.');
        await store(r,{...r,sticker:key},rolls,plan());
        select(r.id);
        notice('Sticker paired in this inventory. Scan it to find this roll.',true);
      }catch(error){if(ticket===revision)notice(error.message);}
      finally{field('sticker').value='';}
    };
    function change(){
      undo=null;
      notice('');
      update();
    }
    gross.oninput=tare.oninput=change;
    if(slider)slider.oninput=()=>{gross.value=slider.value;change();};
    options();
    select(sample?stock()[0]?.id:'');
    root.closest('dialog')?.scrollTo(0,0);
    if(!sample)scan.focus({preventScroll:true});
    return refresh;
  }
  window.CircuitStation=Object.freeze({mount,weigh,identify});
  if(typeof module!=='undefined')module.exports={identify,alias,weigh};
})();
