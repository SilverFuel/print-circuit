// Booking arithmetic shared with the host, plus owner-confirmed history.
// No telemetry or browser-local print records.
(() => {
  'use strict';
  const outcomes=['passed','partial','failed'];
  const currencies=['USD','CAD','EUR','GBP','AUD','NZD','JPY','INR'];
  const measured=v=>Number.isFinite(v) && v>=0;
  const sum=(a,b)=>Number(((a??0)+b).toFixed(6));
  const modelName=run=>run.plate.title||'Untitled model';
  const printerName=run=>run.printer.name||run.printer.model||'Unnamed printer';

  // The host validates all inputs and rechecks stock at booking. The browser
  // uses these same calculations while the user edits the form, offline.
  function lineItems(roll,grams,hours,rates) {
    const {currency,watts,extra}=rates;
    const positive=n=>Number.isFinite(n)&&n>0&&n<=1_000_000;
    const priced=roll?.paidIn===currency&&positive(roll.price)&&positive(roll.capacity);
    const filament=priced?roll.price*grams/roll.capacity:null;
    const energy=hours*watts*rates.energy/1000;
    const machine=hours*rates.machine;
    const labor=rates.minutes*rates.labor/60;
    const total=filament===null?null:filament+energy+machine+labor+extra;
    return {currency,filament,energy,machine,labor,extra,total};
  }
  const units=n=>Math.round(n*100);
  function demand(plate,margin) {
    const base=units(plate.grams);
    return (base/100===plate.grams?base:Math.ceil(plate.grams*100))+units(margin);
  }
  function freeUnits(roll,replacing) {
    // Imported balances may have fractions of a centigram. Never round up
    // stock to cover a shortage. Release only this booking on this roll.
    const balance=units(roll.grams);
    const returned=replacing?.status==='reserved'&&replacing.roll.id===roll.id?units(replacing.held):0;
    return balance-Number(balance/100>roll.grams)-units(roll.reserved)+returned;
  }
  const freeStock=(roll,replacing)=>freeUnits(roll,replacing)/100;
  function availability(roll,plate,margin,replacing) {
    const free=freeUnits(roll,replacing),need=demand(plate,margin);
    return {held:need/100,available:free/100,left:(free-need)/100,
      plates:need>0?Math.max(0,Math.floor(free/need)):0};
  }
  function comparisonCost(prior,plate,cost) {
    if (!prior?.outcome||!measured(cost.total)) return null;
    const {plate:old,outcome}=prior;
    if (!measured(outcome.cost?.total)||outcome.cost.currency!==cost.currency||
        old.model!==plate.model||old.version!==plate.version||old.sourceHash!==plate.sourceHash) return null;
    if (['partial','failed'].includes(prior.status)&&outcome.rejected===plate.copies)
      return {kind:'retry',total:sum(outcome.cost.total,cost.total)};
    if (prior.status!=='passed'||old.job!==plate.job||old.sha256!==plate.sha256||
        outcome.good!==plate.copies||outcome.rejected!==0) return null;
    return {kind:'repeat',delta:sum(cost.total,-outcome.cost.total)};
  }

  function confirmed(runs) {
    const seen=new Set();
    return runs.filter(run=>{
      if (!run?.id || seen.has(run.id) || !outcomes.includes(run.status) ||
          !Number.isFinite(run.finished) || !run.plate?.model || !run.printer?.id) return false;
      const {good,rejected}=run.outcome||{};
      if (![good,rejected].every(n=>Number.isSafeInteger(n) && n>=0) ||
          good+rejected!==run.plate.copies || good+rejected===0 ||
          run.status!==(good===0?'failed':rejected===0?'passed':'partial')) return false;
      seen.add(run.id);
      return true;
    }).sort((a,b)=>b.finished-a.finished);
  }

  // Count a replacement toward its original quantity, even when the user filters
  // down to one attempt. Repeats of passed runs start a new order.
  function orders(all,selected) {
    const byId=new Map(all.map(run=>[run.id,run]));
    const assigned=new Map(), matching=new Set(selected);
    for (const run of all) {
      let head=run;
      const path=new Set();
      while (!assigned.has(head) && !path.has(head)) {
        path.add(head);
        const parent=byId.get(head.repeatOf);
        if (!parent || !parent.outcome.rejected || parent.outcome.rejected!==head.plate.copies ||
            parent.plate.model!==head.plate.model) break;
        head=parent;
      }
      const order=assigned.get(head)||{target:head.plate.copies,good:0};
      for (const attempt of path) assigned.set(attempt,order);
      order.good+=run.outcome.good;
      if (matching.has(run)) order.include=true;
    }
    let target=0,credited=0,count=0;
    for (const order of new Set(assigned.values())) {
      if (!order.include) continue;
      count++;
      target+=order.target;
      credited+=Math.min(order.target,order.good);
    }
    return {count,target,credited,outstanding:target-credited};
  }

  // Differences compare the same set of runs. Unknown readings are never zero.
  function measure(runs,read,forecast) {
    let actual=null,known=0,paired=0,pairedActual=null,estimate=null;
    for (const run of runs) {
      const value=read(run);
      if (!measured(value)) continue;
      actual=sum(actual,value);
      known++;
      const expected=forecast?.(run);
      if (!measured(expected)) continue;
      paired++;
      pairedActual=sum(pairedActual,value);
      estimate=sum(estimate,expected);
    }
    return {actual,known,unknown:runs.length-known,paired,pairedActual,estimate,
      delta:paired?sum(pairedActual,-estimate):null};
  }

  function costs(runs) {
    const totals=new Map();
    let unknown=0;
    for (const {outcome} of runs) {
      const {currency,total}=outcome.cost||{};
      if (!currencies.includes(currency) || !measured(total)) { unknown++; continue; }
      const item=totals.get(currency)||{currency,total:0,count:0};
      item.total=sum(item.total,total);
      item.count++;
      totals.set(currency,item);
    }
    return {totals:[...totals.values()].sort((a,b)=>a.currency.localeCompare(b.currency)),unknown};
  }

  // Accepted production is a view of unique inspections. Keep versions
  // and materials separate and charge failed attempts to the same output.
  function output(runs) {
    const batches=new Map();
    for (const run of runs) {
      const {model,version}=run.plate;
      const material=run.roll?.material||run.plate.material||'';
      const color=run.roll?.color?.toUpperCase()||'';
      const key=JSON.stringify([model,version,material,color]);
      if (!batches.has(key)) batches.set(key,{model,version,material,color,good:0,rejected:0,rows:[]});
      const group=batches.get(key);
      group.good+=run.outcome.good;
      group.rejected+=run.outcome.rejected;
      group.rows.push(run);
    }
    return [...batches.values()].map(({rows,...group})=>{
      const {totals,unknown}=costs(rows);
      const price=totals.length===1&&!unknown&&group.good?totals[0]:null;
      return {...group,count:rows.length,unit:price?{currency:price.currency,amount:price.total/group.good}:null};
    });
  }

  function groups(runs,byModel) {
    const rows=new Map();
    for (const run of runs) {
      const id=byModel?run.plate.model:run.printer.id;
      const row=rows.get(id)||{id,name:byModel?modelName(run):printerName(run),count:0,good:0,rejected:0,passed:0};
      row.count++;
      row.good+=run.outcome.good;
      row.rejected+=run.outcome.rejected;
      if (run.status==='passed') row.passed++;
      row.yield=row.good/(row.good+row.rejected);
      rows.set(id,row);
    }
    return [...rows.values()].sort((a,b)=>b.count-a.count || a.yield-b.yield);
  }

  // From is inclusive and until is exclusive, both in epoch milliseconds.
  function analyze(runs,filter={}) {
    return summarize(confirmed(runs),filter);
  }

  function summarize(all,filter) {
    const rows=all.filter(r=>(!filter.model || filter.model===r.plate.model) &&
      (!filter.printer || filter.printer===r.printer.id) && (!filter.status || filter.status===r.status) &&
      (filter.from==null || r.finished>=filter.from) && (filter.until==null || r.finished<filter.until));
    const counts={passed:0,partial:0,failed:0};
    let good=0,rejected=0;
    for (const run of rows) {
      counts[run.status]++;
      good+=run.outcome.good;
      rejected+=run.outcome.rejected;
    }
    const grams=r=>r.outcome.grams;
    return {runs:rows,count:rows.length,...counts,good,rejected,
      yield:rows.length?good/(good+rejected):null,passRate:rows.length?counts.passed/rows.length:null,
      orders:orders(all,rows),output:output(rows),models:groups(rows,true),printers:groups(rows,false),costs:costs(rows),
      grams:measure(rows,grams,r=>r.plate.grams),
      seconds:measure(rows,r=>measured(r.outcome.minutes)?r.outcome.minutes*60:null,r=>r.plate.seconds),
      failedGrams:measure(rows.filter(r=>r.status==='failed'),grams),
      partialGrams:measure(rows.filter(r=>r.status==='partial'),grams),
      waste:measure(rows,r=>r.status==='passed'?0:r.status==='failed'?grams(r):r.outcome.waste)};
  }

  const number=n=>n.toLocaleString(undefined,{maximumFractionDigits:3});
  const percent=n=>n>0 && n<.001?'&lt;0.1%':n<1 && n>.999?'&gt;99.9%':
    n.toLocaleString(undefined,{style:'percent',maximumFractionDigits:1});
  const grams=n=>n==null?'Unknown':number(n)+' g';
  const runCount=n=>number(n)+(n===1?' run':' runs');
  const date=at=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
  function duration(value) {
    if (value==null) return 'Unknown';
    const n=Math.round(value),h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60;
    return [h&&h+' h',m&&m+' min',s&&s+' s'].filter(Boolean).join(' ')||'0 s';
  }
  function metric(label,value,note,check=false) {
    return '<div class="pci-metric"><span>'+label+'</span><strong'+(check?' class="pci-check"':'')+'>'+value+
      '</strong><small>'+note+'</small></div>';
  }
  function comparison({actual,unknown,paired,known,pairedActual,estimate,delta},label,unit) {
    const notes=[];
    if (unknown) notes.push(runCount(unknown)+' unmeasured');
    if (paired) {
      const change=delta===0?'on forecast':(delta>0?'+':'−')+unit(Math.abs(delta));
      if (paired!==known || unknown) notes.push(runCount(paired)+' compared · '+unit(pairedActual)+' actual');
      notes.push(unit(estimate)+' forecast · '+change);
    } else if (known) notes.push('No matching forecast');
    return metric(label,unit(actual),notes.join('<br>'));
  }
  function summary(data) {
    const {orders,costs,waste,good,rejected,count}=data;
    const totals=costs.totals.map(({currency,total,count})=>metric('Recorded cost',
      total.toLocaleString(undefined,{style:'currency',currency,currencyDisplay:'code'}),runCount(count))).join('');
    const missing=!costs.unknown?'':totals?
      '<p class="pci-missing">'+runCount(costs.unknown)+' excluded from costs due to missing prices.</p>':
      metric('Recorded cost','Unknown',runCount(costs.unknown)+' unpriced');
    const legend=outcomes.map(status=>{
      const used=data[status+'Grams'];
      const material=!used || !data[status]?'':!used.known?' · usage unknown':
        ' · '+grams(used.actual)+' used'+(used.unknown?' ('+used.unknown+' unknown)':'');
      return '<span class="pci-'+status+'">'+number(data[status])+' '+status+material+'</span>';
    }).join('');
    return '<section class="pci-card"><div class="pci-score">'+
      metric('Piece yield',percent(data.yield),number(good)+' good · '+number(rejected)+' rejected')+
      metric('Run pass rate',percent(data.passRate),number(data.passed)+' of '+runCount(count),data.passed===count)+
      metric('Pieces credited',number(orders.credited)+' / '+number(orders.target),number(orders.outstanding)+' outstanding')+
      metric('Recorded waste',grams(waste.actual),waste.unknown?runCount(waste.unknown)+' unknown':'All runs accounted for')+
      '</div><div class="pci-track" aria-hidden="true">'+outcomes.map(status=>
        '<span class="pci-'+status+'" style="flex:'+data[status]+'"></span>').join('')+
      '</div><div class="pci-legend">'+legend+'</div>'+
      '<p>Order credit includes confirmed replacements across all dates and filters.</p></section>'+
      '<section class="pci-card pci-usage">'+comparison(data.grams,'Filament used',grams)+
      comparison(data.seconds,'Print time',duration)+totals+missing+'</section>';
  }

  // Use local calendar boundaries, including days with daylight saving changes.
  function dates(days) {
    if (!days) return {};
    const now=new Date();
    const midnight=offset=>new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset).getTime();
    return {from:midnight(1-days),until:midnight(1)};
  }

  function mount(root,{runs,esc,icon,open}) {
    const find=key=>root.querySelector('[data-pci-'+key+']');
    const button=(action,label,cls,attrs='')=>'<button type="button" class="'+cls+'" data-pci-action="'+action+'" '+attrs+'>'+label+'</button>';
    const select=(key,label,options='')=>'<label>'+label+'<select data-pci-'+key+'>'+options+'</select></label>';
    const size=5;
    let all,report,by='model',historyLimit=size,groupLimit=size,outputLimit=size;
    root.innerHTML='<div class="pci-panel"><div class="pci-filters" data-pci-filters>'+
      select('period','Finished','<option value="">All dates</option><option value="1">Today</option>'+
        '<option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>')+
      select('model','Model')+select('printer','Printer')+
      select('status','Outcome','<option value="">All outcomes</option><option value="passed">Passed</option>'+
        '<option value="partial">Partial</option><option value="failed">Failed</option>')+
      button('reset','Reset','pci-reset')+'</div><p data-pci-count role="status"></p><div class="pci-results" data-pci-results></div></div>';
    const controls=['period','model','printer','status'].map(find);
    const [period,model,printer,status]=controls;
    const results=find('results');
    const labels={};
    function choices(key,items) {
      const field=find(key),previous=field.value;
      const counts=new Map(),seen=new Map();
      labels[key]=new Map();
      for (const {name} of items) counts.set(name,(counts.get(name)||0)+1);
      field.innerHTML='<option value="">All '+key+'s</option>'+items.map(({id,name})=>{
        seen.set(name,(seen.get(name)||0)+1);
        const label=counts.get(name)>1?name+' ('+seen.get(name)+')':name;
        labels[key].set(id,label);
        return '<option value="'+esc(id)+'">'+esc(label)+'</option>';
      }).join('');
      if (labels[key].has(previous)) field.value=previous;
    }
    function ranking() {
      const list=report[by+'s'];
      const toggle=(name,label)=>button(name,label,'pci-toggle','aria-pressed="'+(by===name)+'"');
      return '<section class="pci-card"><div class="pci-head"><h4>Piece yield</h4><div>'+toggle('model','Models')+
        toggle('printer','Printers')+'</div></div><p>Choose a row to filter the results.</p>'+list.slice(0,groupLimit).map((row,i)=>
          button('scope','<span><b>'+esc(labels[by].get(row.id))+'</b><small>'+runCount(row.count)+' · '+number(row.good)+' good · '+
            number(row.rejected)+' rejected</small></span><strong>'+percent(row.yield)+'</strong>'+icon('right',16),
          'pci-row','data-pci-scope="'+i+'" aria-pressed="'+(find(by).value===row.id)+'"')).join('')+
        (list.length>groupLimit?button('groups','More '+by+'s','pci-more'):'')+'</section>';
    }
    function finished(expanded=false) {
      return '<details class="pci-card pci-output" data-pci-output'+(expanded?' open':'')+'>'+
        '<summary>Finished pieces · '+number(report.good)+'</summary>'+
        '<p>Accepted at inspection, grouped by version, material and color. Cost per good piece includes failed attempts in the selected results. Mixed or missing prices leave it unpriced.</p>'+
        report.output.slice(0,outputLimit).map((row,i)=>{
          const unit=row.unit?.amount.toLocaleString(undefined,{style:'currency',currency:row.unit.currency,
            currencyDisplay:'code',maximumFractionDigits:row.unit.amount<1?4:2});
          const name=esc(labels.model.get(row.model))+' · v'+esc(row.version);
          return '<div tabindex="-1" data-pci-batch="'+i+'"><span><b>'+name+'</b><small>'+
            esc([row.material,row.color,runCount(row.count)].filter(Boolean).join(' · '))+'</small></span>'+
            '<span><b>'+number(row.good)+' accepted</b><small>'+number(row.rejected)+' rejected</small></span>'+
            '<span><b>'+(unit||(row.good?'Unpriced':'—'))+'</b><small>Per good piece</small></span></div>';
        }).join('')+(report.output.length>outputLimit?button('output','More versions','pci-more'):'')+'</details>';
    }
    function history() {
      return '<section class="pci-card"><div class="pci-head"><h4>Run history</h4></div>'+
        '<p>Open a run to review it or plan a repeat.</p>'+report.runs.slice(0,historyLimit).map((run,i)=>
          button('open','<span><b>'+esc(modelName(run))+' · v'+esc(run.plate.version)+'</b>'+
            '<small>'+esc(printerName(run))+' · '+esc(date(run.finished))+'</small></span>'+
            '<span class="pci-outcome pci-'+run.status+'">'+run.status+'<small>'+number(run.outcome.good)+' / '+
            number(run.plate.copies)+' good</small></span>'+icon('right',16),'pci-row','data-pci-run="'+i+'"')).join('')+
        (report.count>historyLimit?button('runs','More runs','pci-more'):'')+'</section>';
    }
    function draw(reset=true) {
      report=summarize(all,{...dates(Number(period.value)),model:model.value,printer:printer.value,status:status.value});
      if (reset) historyLimit=groupLimit=outputLimit=size;
      find('count').textContent=runCount(report.count)+' confirmed by the owner';
      if (!report.count) {
        results.innerHTML='<section class="pci-card pci-empty"><h4>'+(all.length?'No matching runs':'No confirmed runs yet')+
          '</h4><p>'+(all.length?'Change a filter or reset to see all results.':'Record a production outcome to see yield, time and costs here.')+'</p></section>';
        return;
      }
      results.innerHTML=summary(report)+finished(find('output')?.open)+'<div class="pci-lists"><div data-pci-groups>'+ranking()+
        '</div><div data-pci-history>'+history()+'</div></div>';
    }
    function click(event) {
      const target=event.target.closest('[data-pci-action]');
      if (!target || !root.contains(target)) return;
      const action=target.dataset.pciAction;
      if (action==='open') return open(report.runs[target.dataset.pciRun].id);
      if (action==='reset') {
        for (const field of controls) field.value='';
        draw();
      } else if (action==='scope') {
        const field=find(by),id=report[by+'s'][target.dataset.pciScope].id;
        field.value=field.value===id?'':id;
        draw();
        field.focus();
      } else if (action==='output') {
        const first=outputLimit;
        outputLimit+=size;
        find('output').outerHTML=finished(true);
        find('batch="'+first+'"').focus({preventScroll:true});
      } else if (action==='runs') {
        const first=historyLimit;
        historyLimit+=size;
        find('history').innerHTML=history();
        find('run="'+first+'"').focus({preventScroll:true});
      } else {
        const first=groupLimit;
        if (action==='groups') groupLimit+=size;
        else { by=action; groupLimit=size; }
        find('groups').innerHTML=ranking();
        find(action==='groups'?'scope="'+first+'"':'action="'+by+'"').focus({preventScroll:true});
      }
    }
    function update(next) {
      const rows=confirmed(next);
      if (all&&JSON.stringify(rows)===JSON.stringify(all)) return;
      const focused=root.ownerDocument?.activeElement;
      const focusedId=focused?.dataset?.pciRun!==undefined?report?.runs[focused.dataset.pciRun]?.id:null;
      all=rows;
      find('filters').hidden=!all.length;
      choices('model',groups(all,true));
      choices('printer',groups(all,false));
      draw(false);
      if (focusedId) {
        const index=report.runs.findIndex(r=>r.id===focusedId);
        find('run="'+index+'"')?.focus({preventScroll:true});
      }
    }
    root.addEventListener('click',click);
    root.addEventListener('change',draw);
    update(runs);
    return {update,destroy() {
      root.removeEventListener('click',click);
      root.removeEventListener('change',draw);
    }};
  }
  const math=Object.freeze({lineItems,demand,freeStock,availability,comparisonCost});
  if (typeof module==='object'&&module.exports) module.exports=math;
  else window.CircuitProductionInsights=Object.freeze({analyze,mount,...math});
})();
