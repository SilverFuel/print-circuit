// Saved project recipes reference current stock by roll identity, never list position.
(() => {
  'use strict';
  const round=v=>Math.round(v*100)/100;
  const validId=id=>typeof id==='string' && /^[\w-]{1,128}$/.test(id);
  const named=name=>typeof name==='string' && !!name.trim() && name.length<=60;
  const rate=n=>Number.isFinite(n) && n>=0 && n<=1000000;
  const rates=['watts','energy','machine','labor','minutes'];
  function valid(p) {
    return !!p && validId(p.id) && named(p.name) && window.CircuitSupplies.currencies.includes(p.currency) &&
      rates.every(k=>rate(p[k])) && Array.isArray(p.items) && p.items.length>=1 && p.items.length<=100 &&
      p.items.every(i=>i && named(i.name) && validId(i.rollId) && Number.isInteger(i.qty) && i.qty>=1 && i.qty<=10000 &&
        rate(i.grams) && i.grams>=0.01 && round(i.grams)===i.grams && rate(i.minutes) && rate(i.hardware));
  }

  function estimate(project,rolls,held) {
    const demand=new Map();
    let minutes=0,hardware=0,filament=0,pieces=0;
    for (const item of project.items) {
      minutes+=item.minutes*item.qty;
      hardware+=item.hardware*item.qty;
      pieces+=item.qty;
      demand.set(item.rollId,(demand.get(item.rollId)||0)+item.grams*item.qty);
    }
    const lines=[];
    for (const [id,amount] of demand) {
      const r=rolls.find(x=>x.id===id), grams=round(amount);
      const issue=!r?'Choose a replacement roll':!(r.price>0 && r.capacity>0)?'Set a price in Filament':
        !r.paidIn?'Set a currency in Filament':r.paidIn!==project.currency?'Priced in '+r.paidIn:'';
      const cost=issue?null:grams*r.price/r.capacity;
      if (cost!==null) filament+=cost;
      const reserved=r?held(id):0, available=r?round(r.grams-reserved):0;
      lines.push({roll:r,grams,reserved,available,short:Math.max(0,round(grams-available)),cost,issue});
    }
    const hours=minutes/60, power=hours*project.watts*project.energy/1000;
    const machine=hours*project.machine, labor=project.minutes*project.labor/60;
    if (lines.some(line=>line.issue)) filament=null;
    const total=filament===null?null:filament+hardware+power+machine+labor;
    return {lines,pieces,hours,filament,hardware,power,machine,labor,total};
  }

  function mount(page,ctx,ui) {
    const {view,save,costs,button,buttons,submit,field,num,option,currencies,label,reserved}=ui;
    const {esc}=ctx;
    const blank=()=>({name:'',rollId:'',qty:1,grams:10,minutes:60,hardware:0});
    function draw(existing) {
      const rolls=window.CircuitSupplies.inventory(ctx), projects=ctx.read('projects',[]);
      const planner=ctx.read('planner',[]);
      const p=existing||{id:crypto.randomUUID(),name:'',currency:rolls.find(r=>r.paidIn)?.paidIn||'USD',
        watts:100,energy:0.15,machine:0,labor:0,minutes:0,items:[blank()]};
      const rollName=r=>label(r)+' · '+window.CircuitLabels.code(r.id);
      const row=item=>`<fieldset class="sp-part">
        <legend>Part</legend>
        <div class="sp-part-top">
          ${field('part','Part name',esc(item.name),'required maxlength="60"')}
          <label>Roll<select name="roll" required>
            ${option('',item.rollId?'Roll removed · Replace it':'Choose a roll')}
            ${rolls.map(r=>`<option value="${esc(r.id)}" ${r.id===item.rollId?'selected':''}>${esc(rollName(r))}</option>`).join('')}
          </select></label>
          ${button('removePart','Remove part','sp-remove')}
        </div>
        <div class="sp-part-values">
          ${field('qty','Quantity',item.qty,'type="number" min="1" max="10000" step="1" required')}
          ${field('grams','Grams each',item.grams,'type="number" min="0.01" max="1000000" step="0.01" required')}
          ${num('time','Print min each',item.minutes)}
          ${num('hardware','Hardware each',item.hardware)}
        </div>
      </fieldset>`;
      // The rows repeat field names, so read each fieldset separately.
      function read() {
        const result={id:p.id,name:f.project.value.trim(),currency:f.currency.value};
        for (const k of rates) result[k]=+f[k].value;
        result.items=Array.from(parts.children,part=>{
          const v=part.elements;
          return {name:v.part.value.trim(),rollId:v.roll.value,qty:+v.qty.value,grams:+v.grams.value,
            minutes:+v.time.value,hardware:+v.hardware.value};
        });
        return result;
      }
      function update() {
        if (Array.from(form.querySelectorAll('input[type=number]')).some(el=>!el.validity.valid)) {
          output.textContent='Check the quantities, weights and rates.';
          return;
        }
        const project=read();
        const q=estimate(project,rolls,id=>reserved(planner,id));
        const fmt=new Intl.NumberFormat(undefined,{style:'currency',currency:project.currency}).format;
        const money=v=>v===null?'Pending':fmt(v);
        output.innerHTML=`<div class="sp-project-total"><b>${q.pieces} pieces · ${round(q.hours)} print hours</b>
          <span>Project cost · ${project.currency} <strong>${money(q.total)}</strong></span></div>
          ${Object.entries({Filament:q.filament,Hardware:q.hardware,Power:q.power,Machine:q.machine,Labor:q.labor})
            .map(([name,value])=>`<span>${name}<strong>${money(value)}</strong></span>`).join('')}
          ${q.lines.map(l=>`<div class="sp-demand">
            <span>${l.roll?esc(rollName(l.roll)):'Select a roll for each part'}
              <small>${l.grams} g needed${l.roll?' · '+l.reserved+' g reserved · '+l.available+' g free':''}</small></span>
            <span>${l.issue?`<b class="sp-low">${esc(l.issue)}</b>`:money(l.cost)}
              ${l.roll && l.short?`<small class="sp-low">${l.short} g short</small>`:''}</span>
          </div>`).join('')}`;
      }
      function numberParts() {
        Array.from(parts.children).forEach((part,i)=>{
          part.querySelector('legend').textContent='Part '+(i+1);
          part.querySelector('button').disabled=parts.children.length===1;
        });
        page.querySelector('[data-supply=addPart]').disabled=parts.children.length===100;
      }
      view(`<div class="sp-top"><h3>Multi-part projects</h3>${button('single','Single print')}</div>
        <div class="sp-actions"><label>Saved projects<select aria-label="Saved projects">
          ${option('','New project')+projects.map((x,i)=>option(i,esc(x.name))).join('')}
        </select></label>${button('new','New project')}</div>
        <form>
          <div class="sp-fields">${field('project','Project name',esc(p.name),'required maxlength="60"')}
            <label>Currency<select name="currency">${currencies.map(c=>option(c,c)).join('')}</select></label>
          </div>
          <div class="sp-list sp-parts">${p.items.map(row).join('')}</div>
          ${buttons(button('addPart','+ Add part'))}
          <div class="sp-fields">
            ${num('watts','Average watts',p.watts)}${num('energy','Price per kWh',p.energy)}
            ${num('machine','Machine per hour',p.machine)}${num('minutes','Total labor minutes',p.minutes)}
            ${num('labor','Labor per hour',p.labor)}
          </div>
          <output class="sp-project" aria-live="polite"></output>
          <p>Each part includes its own hardware cost. Reopening uses current roll prices and reservations.
          Use one currency throughout. Estimates leave stock unchanged.</p>
          ${buttons(existing?button('delete','Delete project','sp-remove'):'',submit('Save project'))}
        </form>`,async(action,target)=>{
          if (action==='single') return costs();
          if (action==='new') return draw();
          if (action==='delete') {
            if (window.confirm('Delete '+p.name+' from saved projects?')) {
              await save('projects',projects.filter(x=>x.id!==p.id),{projects});
              draw();
            }
            return;
          }
          if (action==='addPart' && parts.children.length<100) {
            parts.insertAdjacentHTML('beforeend',row(blank()));
            parts.lastElementChild.querySelector('input').focus();
          }
          if (action==='removePart' && parts.children.length>1) target.closest('fieldset').remove();
          numberParts();
          update();
        },async()=>{
          const next=read();
          if (!valid(next)) throw Error('Give this project and each part a name, then check the values.');
          if (projects.some(x=>x.id!==next.id && x.name.toLowerCase()===next.name.toLowerCase()))
            throw Error('That name is already saved. Choose a new name or open the existing project.');
          await save('projects',[next,...projects.filter(x=>x.id!==next.id)],{projects,rolls,planner});
          draw(next);
          ctx.message('Project saved.');
        });
      const form=page.querySelector('form'), f=form.elements, parts=page.querySelector('.sp-parts');
      const output=form.querySelector('output'), select=page.querySelector('[aria-label="Saved projects"]');
      f.currency.value=p.currency;
      select.value=existing?String(projects.findIndex(x=>x.id===existing.id)):'';
      select.onchange=()=>draw(projects[select.value]);
      form.oninput=update;
      numberParts();
      update();
      page.closest('dialog')?.scrollTo(0,0);
    }
    draw();
  }
  window.CircuitProjects={mount,valid};
  if (typeof module!=='undefined') module.exports={estimate,valid};
})();
