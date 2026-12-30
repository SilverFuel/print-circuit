// Local setup notes. Suggestions never apply a setting, change stock, or affect standings.
(() => {
  'use strict';
  const results={passed:'Passed',failed:'Failed',cancelled:'Cancelled',unknown:'Outcome unknown'};
  const tests={
    flow:['Flow ratio',''],pressure:['Pressure advance (K)',''],temperature:['Temperature',' °C'],
    speed:['Volumetric speed',' mm³/s'],retraction:['Retraction',' mm']
  };
  const clip=(value,max=160)=>String(value??'').trim().slice(0,max);
  const date=at=>new Date(at).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
  const fingerprint=s=>typeof s==='string' && /^[a-f0-9]{64}$/i.test(s);
  const weight=n=>n===null || Number.isFinite(n) && n>=0;
  const diameter=s=>{
    const m=/^(\d*\.?\d+)\s*(?:mm)?$/i.exec(clip(s));
    return m && Number(m[1])>0 && Number(m[1])<=10 ? Number(m[1]) : null;
  };
  const nozzleText=s=>diameter(s)?diameter(s)+' mm':s;
  const setupText=r=>[r.printerName,r.rollName,nozzleText(r.nozzle),r.profile].filter(Boolean).join(' · ');
  const testText=r=>tests[r.kind][0]+' '+r.value+tests[r.kind][1];
  const order=(a,b)=>b.at-a.at;
  const rollLabel=r=>[r.brand,r.material,r.color,r.location].filter(Boolean).join(' · ');
  const devices=ctx=>ctx.devices.filter(d=>!d.hidden);
  const observedId=row=>'observed:'+row.id+':'+row.first;

  function valid(key,rows){
    if(!['passports','calibrations'].includes(key) || !Array.isArray(rows))return false;
    const ids=new Set();
    const string=(s,max=160)=>typeof s==='string' && s.length<=max;
    const nonempty=s=>string(s) && !!s.trim();
    return rows.every(r=>{
      if(!r || !nonempty(r.id) || ids.has(r.id) || !Number.isSafeInteger(r.at) || r.at<=0 || r.at>8640000000000000 ||
          !string(r.printer) || !string(r.printerName) || !string(r.rollId) || !string(r.rollName,320) || !string(r.nozzle))return false;
      ids.add(r.id);
      if(key==='calibrations')return Object.keys(r).length===11 && nonempty(r.printer) && nonempty(r.rollId) &&
        diameter(r.nozzle)!==null && string(r.kind) && Object.hasOwn(tests,r.kind) && typeof r.passed==='boolean' &&
        Number.isFinite(r.value) && (r.value>0 || r.value===0 && ['pressure','retraction'].includes(r.kind)) && string(r.notes,500);
      return Object.keys(r).length===17 && nonempty(r.name) && string(r.profile) &&
        (r.digest==='' || fingerprint(r.digest)) && (r.plate===null || Number.isSafeInteger(r.plate) && r.plate>0) &&
        weight(r.estimated) && weight(r.actual) && string(r.result) && Object.hasOwn(results,r.result) &&
        string(r.reason,500) && string(r.fix,500) && typeof r.resolved==='boolean' &&
        (!r.resolved || r.result==='failed' && !!r.fix.trim());
    });
  }
  function read(ctx,key){
    const rows=ctx.read(key,[]);
    return valid(key,rows)?rows:[];
  }
  function setup(ctx,input){
    return {
      printer:clip(input.printer),
      printerName:clip(devices(ctx).find(d=>d.id===input.printer)?.name),
      rollId:clip(input.roll?.id),rollName:input.roll?clip(rollLabel(input.roll),320):'',
      nozzle:clip(input.nozzle)
    };
  }
  function outcome(ctx,input){
    return {
      id:clip(input.id),at:input.at??Date.now(),name:clip(input.name)||'Unnamed print',
      ...setup(ctx,input),profile:clip(input.profile),
      digest:fingerprint(input.digest)?input.digest.toLowerCase():'',
      plate:Number.isSafeInteger(input.plate)&&input.plate>0?input.plate:null,
      estimated:input.estimated??null,actual:input.actual??null,result:input.result,
      reason:clip(input.reason,500),fix:'',resolved:false
    };
  }
  function suggestions(ctx,input){
    const name=clip(input.name).toLowerCase();
    const exact=fingerprint(input.digest) && Number.isSafeInteger(input.plate) && input.plate>0;
    const records=read(ctx,'passports').filter(r=>{
      if(exact)return r.digest.toLowerCase()===input.digest.toLowerCase() && r.plate===input.plate;
      if(input.digest && r.digest && input.digest.toLowerCase()!==r.digest.toLowerCase())return false;
      if(input.plate && r.plate && r.plate!==input.plate)return false;
      return name && name!=='unnamed print' && name===r.name.toLowerCase();
    }).sort(order);
    const calibration=new Map(),mm=diameter(input.nozzle);
    if(input.printer && input.rollId && mm){
      const entries=read(ctx,'calibrations').filter(r=>r.printer===input.printer &&
        r.rollId===input.rollId && diameter(r.nozzle)===mm).sort(order);
      for(const r of entries){
        if(!calibration.has(r.kind))calibration.set(r.kind,{latest:r});
        if(r.passed)calibration.get(r.kind).passed??=r;
      }
    }
    return {exact,pass:records.find(r=>r.result==='passed'),failure:records.find(r=>r.result==='failed'),
      calibration:[...calibration.values()]};
  }
  function repeat(ctx,input){
    const e=ctx.esc,{exact,pass,failure,calibration}=suggestions(ctx,input);
    const tips=[];
    if(pass||failure){
      tips.push('<b>'+(exact?'Same file · Plate '+input.plate:'Name match only · Verify the file and plate')+'</b>');
      if(pass)tips.push('Last pass · '+date(pass.at)+' · '+e(setupText(pass)||'Setup unknown'));
      if(failure)tips.push('Last failure · '+date(failure.at)+' · '+e(failure.reason||'Cause unknown')+
        (failure.resolved?' · Fix: '+e(failure.fix):' · No confirmed fix'));
    }
    if(calibration.length){
      tips.push('<b>Same printer, nozzle and roll</b>');
      for(const {latest,passed} of calibration){
        if(passed)tips.push('Last pass · '+date(passed.at)+' · '+testText(passed)+(passed.notes?' · '+e(passed.notes):''));
        if(!latest.passed)tips.push('Latest test failed · '+date(latest.at)+' · '+testText(latest)+' · Check before reuse');
      }
    }
    return tips.length?'<div class="pp-tips">'+tips.map(t=>'<div>'+t+'</div>').join('')+'</div>':'';
  }

  const button=(action,label,extra='')=>'<button type="button" data-pp="'+action+'" '+extra+'>'+label+'</button>';
  const numberField=(name,text,value,extra='')=>'<label>'+text+'<input type="number" step="any" name="'+name+'" value="'+(value??'')+'" '+extra+'></label>';

  function mount(panel,ctx,tab,redraw){
    const e=ctx.esc,isTest=tab==='service',log=tab==='standings',key=isTest?'calibrations':'passports';
    let printer='',expanded=false,query='',filter=log?'failed':'',limit=8;
    const option=(id,text,value)=>'<option value="'+e(id)+'" '+(id===value?'selected':'')+'>'+e(text)+'</option>';
    const field=(name,text,value='',max=160)=>'<label>'+text+'<input name="'+name+'" maxlength="'+max+'" value="'+e(value)+'"></label>';
    const link=(row,note,i)=>{
      if(!['finished','failed','unknown'].includes(row.state))return '';
      const extra=note?.fix?'<small>'+(note.resolved?'Resolved':'In progress')+' · '+e(note.fix)+'</small>':'';
      const text=note?'Edit notes':row.state==='failed'?'Log fix':'Save setup';
      return extra+'<button type="button" class="pp-link" data-rec="annotate" data-index="'+i+'">'+text+'</button>';
    };
    function printRow(r){
      const entry=ctx.entries?.find(x=>x.passport===r.id);
      const issue=r.result==='failed';
      const badge=r.result==='passed'||r.resolved?'rc-good':issue?'rc-bad':'';
      const file=r.digest?'<small title="SHA-256 · '+e(r.digest)+'">File '+e(r.digest.slice(0,12))+'…'+
        (r.plate?' · Plate '+r.plate:'')+'</small>':r.plate?'<small>Plate '+r.plate+'</small>':'';
      const actual=r.actual===null?'Usage unknown':r.actual+' g used';
      return '<div class="pp-row"><div><b>'+e(r.name)+'</b><small>'+date(r.at)+'</small>'+file+'</div>'+
        '<div><span>'+e(setupText(r)||'Setup unknown')+'</span><small>'+(r.estimated!==null?r.estimated+' g estimated · ':'')+actual+'</small>'+
        (r.reason?'<small>'+e(r.reason)+'</small>':'')+(r.fix?'<small>'+(r.resolved?'Fix':'Tried')+' · '+e(r.fix)+'</small>':'')+'</div>'+
        '<div><b class="'+badge+'">'+(entry?.status==='partial'?entry.good+' passed · '+entry.rejected+' rejected':results[r.result])+(r.resolved?' · Resolved':'')+'</b>'+
        (entry?button('run','View run','data-id="'+e(entry.id)+'"'):'')+
        (issue||/^(manual|observed):/.test(r.id)?button('edit',issue?'Edit fix':'Edit setup','data-id="'+e(r.id)+'"'):'')+'</div></div>';
    }
    function testRow(r){
      return '<div class="pp-row"><div><b>'+testText(r)+'</b><small>'+date(r.at)+'</small></div><div>'+
        e(nozzleText(r.nozzle)+' · '+r.rollName)+'<small>'+e(r.notes)+'</small></div><b class="'+(r.passed?'rc-good':'rc-bad')+'">'+
        (r.passed?'Passed':'Failed')+'</b></div>';
    }
    function draw(){
      const all=read(ctx,key).filter(r=>!isTest||r.printer===printer).sort(order);
      const title=isTest?'Calibration history · '+(devices(ctx).find(p=>p.id===printer)?.name||'Selected printer'):log?'Failure journal':'Print passports';
      const filters=log?{failed:'All failures',open:'Open',resolved:'Resolved'}:isTest?
        {'':'All tests',passed:'Passed',failed:'Failed'}:{'':'All jobs',passed:'Passed',failed:'All failures',open:'Open failures',resolved:'Resolved failures',cancelled:'Cancelled'};
      const count=log?all.filter(r=>r.result==='failed').length:all.length;
      panel.innerHTML='<div class="rc-head"><h3>'+e(title)+' · '+count+'</h3><div class="rc-actions">'+
        (count?button('toggle',expanded?'Collapse':log?'Browse fixes':'Browse','aria-expanded="'+expanded+'"'):'')+
        button('new',isTest?'Log calibration':log?'Log failure':'Add passport')+'</div></div>'+
        (expanded&&count?'<div class="rc-actions"><input name="ppSearch" type="search" maxlength="128" aria-label="Search '+e(title)+'" placeholder="'+
          (isTest?'Roll, nozzle or test':'Job, printer, roll or fix')+'" value="'+e(query)+'">'+
          '<select name="ppFilter" aria-label="Filter results">'+Object.entries(filters).map(([k,v])=>option(k,v,filter)).join('')+'</select></div><div class="pp-results"></div>':
          '<p>'+(isTest?'Plan shows past tests for the same printer, nozzle and roll.':log?
          'Log what worked to see it next time you plan the job.':'Plan saves outcomes here. Add setup notes and fixes to observed runs below.')+'</p>');
      function list(){
        const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const rows=all.filter(r=>{
          if(filter==='open'||filter==='resolved'){
            if(r.result!=='failed'||r.resolved!==(filter==='resolved'))return false;
          }else if(filter && (isTest?(r.passed?'passed':'failed'):r.result)!==filter)return false;
          const text=[r.name,setupText(r),r.reason,r.fix,r.notes,r.digest,isTest?testText(r):''].join(' ').toLowerCase();
          return terms.every(t=>text.includes(t));
        });
        panel.querySelector('.pp-results').innerHTML=rows.length?'<div class="rc-list">'+rows.slice(0,limit).map(isTest?testRow:printRow).join('')+'</div>'+
          (rows.length>limit?button('more','Show more'):''):'<p>No matches. Try a different search or filter.</p>';
      }
      if(expanded&&count)list();
      panel.oninput=event=>{if(event.target.name==='ppSearch'){query=event.target.value;limit=8;list();}};
      panel.onchange=event=>{if(event.target.name==='ppFilter'){filter=event.target.value;limit=8;list();}};
      panel.onclick=event=>{
        const action=event.target.closest('[data-pp]')?.dataset;
        if(!action)return;
        if(action.pp==='toggle'){expanded=!expanded;draw();}
        if(action.pp==='more'){limit+=8;list();}
        if(action.pp==='new')edit();
        if(action.pp==='edit')edit(action.id);
        if(action.pp==='run')ctx.openWorkshop('models',{id:action.id});
      };
    }
    function edit(id,row){
      const before=ctx.read(key,[]);
      if(!valid(key,before))return ctx.message('Cannot read these records. Check your Workshop backup.');
      const existing=before.find(r=>r.id===id);
      if(id&&!existing&&!row)return ctx.message('This entry changed. Reopen the journal.');
      const current=existing || (row?outcome(ctx,{id,at:row.last,name:row.job,printer:row.id,
        result:row.state==='failed'?'failed':row.state==='finished'?'passed':'unknown',reason:row.reason}):{});
      // A stale job can receive a final report after an operator saved notes.
      const finalResult=row?.state==='failed'?'failed':row?.state==='finished'?'passed':null;
      const locked=ctx.entries?.some(x=>x.passport===existing?.id);
      const planned=existing && !/^(manual|observed):/.test(existing.id);
      const rolls=window.CircuitSupplies.inventory(ctx);
      const observed=id?.startsWith('observed:');
      const fixed=isTest||observed||planned;
      const device=fixed?current.printer||printer:'';
      const selected=devices(ctx).find(d=>d.id===device);
      const title=isTest?'Log calibration':existing?'Edit passport':'Save passport';
      const picker='<label>Printer<select name="device">'+option('','Unknown',current.printer)+
        devices(ctx).map(d=>option(d.id,d.name,current.printer)).join('')+'</select></label>';
      const missing=current.rollId&&!rolls.some(r=>r.id===current.rollId);
      const roll='<label>Inventory roll<select name="roll" '+(isTest?'required':'')+'>'+option('',isTest?'Select roll':'Unknown',current.rollId)+
        (missing?option(current.rollId,current.rollName+' · Archived',current.rollId):'')+
        rolls.map(r=>option(r.id,rollLabel(r)+' · '+r.grams+' g',current.rollId)).join('')+'</select></label>';
      const nozzle=numberField('nozzle','Nozzle (mm)',diameter(current.nozzle),'min="0.01" max="10" '+(isTest?'required':''));
      const fixedName=planned||observed;
      const choice=log?'failed':finalResult||current.result||'unknown';
      const recorded=fixedName||log;
      const result=recorded?'<b>'+results[choice]+'</b>':'<label>Outcome<select name="result">'+
        Object.entries(results).map(([id,label])=>option(id,label,choice)).join('')+'</select></label>';
      const testing='<div class="rc-fields"><label>Test<select name="test">'+Object.entries(tests).map(([kind,[label,unit]])=>
        option(kind,label+unit,'')).join('')+'</select></label>'+numberField('value','Measured value',null,'min="0" required')+
        '<label>Result<select name="passed" required><option value="" selected disabled>Choose result</option><option value="yes">Passed</option><option value="no">Failed</option></select></label></div>'+
        field('notes','Notes','',500);
      const job='<div class="rc-fields">'+(fixedName?'<b>'+e(current.name)+'</b>':field('job','Job name',current.name))+result+'</div>'+
        (planned?'<p>'+e(setupText(current))+'</p>':field('profile','Slicer profile',current.profile))+
        '<div data-failure '+(choice==='failed'?'':'hidden')+'>'+field('reason','What went wrong?',current.reason||row?.reason,500)+
        field('fix','What did you try?',current.fix,500)+'<label class="rc-checkbox"><input type="checkbox" name="resolved" '+
        (current.resolved?'checked':'')+'>Confirmed fix</label></div>';
      panel.innerHTML='<form class="rc-editor pp-editor"><div class="rc-head"><h3>'+title+'</h3>'+
        (fixed?'<b>'+e(selected?.name||current.printerName||'Unknown printer')+'</b>':'')+'</div>'+
        (isTest&&!rolls.length?'<p>Add a roll under Filament first.</p>':'')+
        (planned?'':'<div class="rc-fields">'+(fixed?'':picker)+roll+nozzle+'</div>')+
        (isTest?testing:job)+'<p class="rc-error" role="alert"></p><div class="rc-actions">'+
        '<button class="rc-primary" '+(isTest&&!rolls.length?'disabled':'')+'>Save '+(isTest?'calibration':'passport')+'</button>'+
        button('cancel','Cancel')+'</div></form>';
      const form=panel.querySelector('form');
      if(locked&&form.elements.reason)form.elements.reason.readOnly=true;
      form.scrollIntoView({block:'nearest'});
      const error=message=>{form.querySelector('.rc-error').textContent=message;};
      panel.onclick=event=>{if(event.target.closest('[data-pp=cancel]'))draw();};
      panel.oninput=null;
      panel.onchange=event=>{
        if(event.target.name==='result')form.querySelector('[data-failure]').hidden=event.target.value!=='failed';
      };
      form.onsubmit=async event=>{
        event.preventDefault();
        const values=Object.fromEntries(new FormData(form));
        const entryId=id||(isTest?'test:':'manual:')+crypto.getRandomValues(new Uint32Array(4)).join('-');
        const roll=rolls.find(r=>r.id===values.roll);
        const config=setup(ctx,{printer:fixed?device:values.device,roll,nozzle:values.nozzle});
        if(current.rollId && current.rollId===values.roll){
          config.rollId=current.rollId;
          config.rollName=current.rollName;
        }
        let record;
        if(isTest){
          if(Number(values.value)===0&&!['pressure','retraction'].includes(values.test))
            return error('Enter a measurement above zero for this test.');
          record={...config,id:entryId,at:Date.now(),kind:values.test,value:Number(values.value),
            passed:values.passed==='yes',notes:values.notes.trim()};
        }else{
          if(!fixedName && !values.job.trim())return error('Enter a job name.');
          const result=recorded?choice:values.result;
          if(result==='failed' && values.resolved && !values.fix.trim())return error('Describe the confirmed fix before resolving this failure.');
          record={...outcome(ctx,{id:entryId,result}),...current,...(planned?{}:config),
            at:row?.last??current.at??Date.now(),
            name:fixedName?current.name:values.job.trim(),result,profile:planned?current.profile:values.profile.trim(),
            reason:result==='failed'?values.reason.trim():'',fix:result==='failed'?values.fix.trim():'',
            resolved:result==='failed'&&!!values.resolved};
        }
        if(locked)record={...current,fix:record.fix,resolved:record.resolved};
        const next=[record,...before.filter(r=>r.id!==entryId)];
        if(!valid(key,next))return error('Check the setup and measurement.');
        const expected={[key]:before};
        if(roll)expected.rolls=rolls;
        if(!await ctx.commit({[key]:next},expected))return error(ctx.shared?'Reopen this entry and check the original production record.':
          'Could not save. Check browser storage and reopen the entry if it changed elsewhere.');
        ctx.message(isTest?'Calibration saved.':'Passport saved.');
        expanded=true;query='';filter=log?'failed':'';limit=8;
        draw();
        redraw();
      };
    }
    if(!isTest)draw();
    return {
      link,
      notes:()=>new Map(read(ctx,'passports').map(r=>[r.id,r])),
      annotate:row=>edit(observedId(row),row),
      select(id){
        if(id===printer)return;
        printer=id;query='';filter='';limit=8;
        draw();
      }
    };
  }
  window.CircuitPassports=Object.freeze({outcome,valid,repeat,mount,observedId});
})();
