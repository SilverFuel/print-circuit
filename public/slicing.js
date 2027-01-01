// Owner-only Models views. Submitting an explicit request starts a local
// job. Leaving a view stops polling and rendering, never the host's queue.
(() => {
  'use strict';
  const active=job=>job.status==='queued'||job.status==='running';
  const names={queued:'Queued',running:'Slicing',completed:'Completed',failed:'Failed',cancelled:'Cancelled',interrupted:'Interrupted'};
  const number=(n,digits=2)=>n.toLocaleString(undefined,{maximumFractionDigits:digits});
  const dimensions=values=>values.map(v=>number(v)).join(' × ')+' mm';
  const date=t=>new Date(t).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  const duration=seconds=>{
    const m=Math.floor(seconds/60),h=Math.floor(m/60);
    return [h&&h+' h',m%60&&(m%60)+' min',!h&&seconds%60&&seconds%60+' s'].filter(Boolean).join(' ')||'<1 s';
  };
  const short=s=>s.replace(/^Bambu Lab /,'').replace(/ nozzle$/,' mm');
  const material=s=>s.replace(/ @BBL.*/,'');
  const regular=['layerHeight','infill','walls','scale','copies','rotateX','rotateY','rotateZ'];
  const terms=['machine','process','filament','plate','support'];
  function mount(root,{call,icon,svg,esc,size,safeMessage,dialog,mobile,initial,item,file,jobId,back:exit,open,production}) {
    const find=selector=>root.querySelector(selector);
    const button=(op,label,cls='',extra='')=>'<button type="button" class="btn '+cls+'" data-sl="'+op+'" '+extra+'>'+label+'</button>';
    const queue=()=>button('jobs',icon('list')+'All slices');
    const linked=typeof initial==='object';
    const runs=()=>button('production',icon('list',16)+'Production','sl-production');
    const profiles=()=>button('manage',icon('gear')+'Profiles');
    const specs=rows=>'<dl class="sl-spec">'+rows.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>';
    const handoffs={approved:'Handoff ready',opened:'Open requested',claimed:'File claimed',uncertain:'Check handoff'};
    const handed=job=>job.status==='completed' && Object.hasOwn(handoffs,job.handoff);
    const reviewLabel=row=>icon('nozzle')+(handed(row)?'Review handoff':'Review for print')+icon('right',16);
    const pill=job=>{
      if (handed(job)) return '<span class="sl-state pr-'+job.handoff+'">'+
        (job.handoff==='uncertain'?icon('warn',14):'')+handoffs[job.handoff]+'</span>';
      return '<span class="sl-state sl-'+esc(job.status)+'">'+
        (job.status==='completed'&&job.warnings.length?icon('warn',14)+'Review':esc(names[job.status]))+'</span>';
    };
    const events=new AbortController(),history=[];
    let page,timer,redraw,disposeViewer,source,formState,job,request,busy=false,polling=false,action=0;
    const current=()=>!events.signal.aborted && root.isConnected;
    function stop() {
      clearTimeout(timer);
      clearTimeout(redraw);
      request?.abort();
      polling=false;
      disposeViewer?.();
      disposeViewer=source=job=formState=null;
    }
    async function api(op,data={}) {
      const {signal}=request;
      const result=await call(op,data,null,signal);
      signal.throwIfAborted();
      return result;
    }
    function message(text,bad=false) {
      const p=find('.ml-notice');
      if (!p) return;
      p.textContent=text;
      p.classList.toggle('ml-bad',bad);
      if (text && p.getBoundingClientRect().top<dialog.getBoundingClientRect().top+70)
        p.scrollIntoView({block:'center'});
    }
    function error(e) {
      if (!current() || e.name==='AbortError') return;
      message(safeMessage(e),true);
      if (find('.sl-loading')) find('.sl-loading').innerHTML=button('refresh','Try again');
    }
    const guard=fn=>async e=>{try {await fn(e);} catch (ex) {error(ex);} };
    function toolbar(actions='') {
      const parent=history.at(-1);
      const label=parent?.kind==='jobs'?'Slices':parent?.kind==='job'?'Result':parent?.kind==='prepare'?'Settings':linked?'Production':item?'Model':'Models';
      return '<div class="ml-head">'+button('back',icon('arrow')+label,'link')+'<div class="ml-actions">'+actions+
        '</div></div><p class="ml-notice" role="status"></p>'+
        '<div class="ml-stale sl-changed" role="status" aria-atomic="true"></div>'+
        '<div class="ml-stale sl-model-changed" role="status" aria-atomic="true"></div>';
    }
    function title(text,caption='',action='') {
      return '<div class="sl-title"><div><h3>'+esc(text)+'</h3>'+(caption?'<p>'+esc(caption)+'</p>':'')+'</div>'+action+'</div>';
    }
    function show(html,update=false) {
      if (update) {
        window.CircuitModelSync.preserve(root,dialog,()=>{
          const notice=find('.ml-notice'),hash=find('.ml-hash');
          const focused=hash?.contains(document.activeElement);
          root.innerHTML=html;
          find('.ml-notice').replaceWith(notice);
          if (hash?.open) find('.ml-hash').open=true;
          if (focused) find('.ml-hash summary').focus({preventScroll:true});
        });
        return;
      }
      root.innerHTML=html;
      dialog.scrollTop=0;
      find('[data-sl=back]')?.focus({preventScroll:true});
    }
    function go(next,replace=false) {
      if (!current()) return;
      stop();
      if (page && !replace) history.push(page);
      page=next;
      request=new AbortController();
      if (page.kind==='review') {
        show(toolbar(linked?'':runs())+'<section class="pr" aria-label="Print review"></section>');
        page.checkHandoff=window.CircuitPrintReview.mount(find('.pr'),{job:page.row,run:page.run,api,esc,icon,svg,safeMessage,mobile,saveFile,
          signal:request.signal,locked,original:id=>go({kind:'job',id},true)});
        return;
      }
      show(toolbar()+'<div class="sl-loading" role="status">Loading…</div>');
      const task=page.kind==='jobs'?list():page.kind==='job'?detail():configure();
      task.catch(error);
    }
    const back=guard(async()=>{
      if (busy) return;
      if (find('.sl-editor:not([hidden])')) return closeEditor();
      if (history.length) go(history.pop(),true);
      else await exit();
    });
    async function updateJobs() {
      if (polling || busy || !current() || document.hidden) return false;
      if (page.kind==='job' && !active(job) && job.status!=='completed') return;
      clearTimeout(timer);
      polling=true;
      const target=request;
      try {
        if (page.kind==='jobs') await list(true);
        else await detail(true);
        if (target===request) find('.sl-changed').replaceChildren();
      } finally {
        if (target===request) polling=false;
      }
    }
    function poll(delay=900) {
      clearTimeout(timer);
      const {signal}=request;
      const tick=async()=>{
        if (signal.aborted || !current()) return;
        try { if (await updateJobs()===false) poll(1200); }
        catch (e) {
          if (signal.aborted || page.kind==='job' && !active(job)) return;
          const spot=find('.sl-changed');
          if (!spot.childElementCount) spot.innerHTML='<span>Could not refresh the queue. Trying again…</span>';
          poll(4000);
        }
      };
      timer=setTimeout(tick,delay);
    }
    async function list(update=false) {
      const filter=page.item?{model:page.item.id,version:page.file.version}:{};
      const {jobs,total,offset}=await api('slice-jobs',{...filter,offset:page.offset||0});
      page.offset=offset;
      const heading=page.item?page.item.title+' · v'+page.file.version:'Slicing queue';
      if (!update) show(toolbar((page.item?queue():'')+profiles()+runs())+
        title(heading,mobile?'Jobs and results on the host computer':'Local jobs and saved results',button('refresh',svg('restore')+'Refresh','link'))+
        '<div class="sl-list"></div>');
      const rows=jobs.map(row=>{
        const stats=row.info?duration(row.info.seconds)+' · '+number(row.info.grams,3)+' g':
          row.stage||names[row.status];
        const description=short(row.settings.machine)+' · '+material(row.settings.filament)+' · '+row.settings.layerHeight+' mm';
        return '<button type="button" data-sl="job" data-sl-id="'+esc(row.id)+'" class="sl-row">'+
          '<span class="sl-mark">'+icon(row.info?'layer':'clock',21)+'</span>'+
          '<span class="sl-main"><strong>'+esc(row.title)+' <small>v'+row.version+'</small></strong><span>'+esc(description)+'</span></span>'+
          '<span class="sl-time"><b>'+esc(stats)+'</b><small>'+esc(date(row.created))+'</small></span>'+
          pill(row)+icon('right',17)+'</button>';
      }).join('');
      const pagination=total>jobs.length?'<div class="ml-pages">'+
        button('prev','Previous','',offset?'':'disabled')+'<span>'+(offset+1)+'–'+(offset+jobs.length)+' of '+total+'</span>'+
        button('next','Next','',offset+jobs.length<total?'':'disabled')+'</div>':'';
      const empty='<div class="ml-setup sl-empty">'+icon('layer',42)+'<h4>No slices yet</h4>'+
        '<p>Open a mesh in Models and choose <b>Prepare slice</b>. Your queue and finished plates will appear here.</p>'+
        button('back',page.item?'Back to model':'Browse models','primary')+'</div>';
      const body=rows?'<div class="sl-rows">'+rows+'</div>'+pagination:empty;
      if (page.rendered!==body || !update) {
        window.CircuitModelSync.preserve(root,dialog,()=>{ find('.sl-list').innerHTML=body; });
        page.rendered=body;
      }
      if (jobs.some(active)) poll();
    }

    function settingsSummary(row) {
      const s=row.settings;
      return specs([['Printer',short(s.machine)],['Filament',s.filament],['Build plate',s.plate],['Process',s.process],
        ['Layer height',s.layerHeight+' mm'],['Infill / walls',s.infill+'% · '+s.walls+' walls'],
        ['Supports',s.support==='off'?'Off':s.support==='tree'?'Tree':'Normal'],
        ['Rotation',[s.rotateX,s.rotateY,s.rotateZ].map(a=>a+'°').join(' / ')+' · X Y Z'],
        ['Scale / copies',s.scale+'% · '+s.copies],...(row.info?[['Part size',dimensions(row.info.size)]]:[])]);
    }
    function comparison({info,previousEstimate:prior,version}) {
      if (!prior) return '';
      const seconds=info.seconds-prior.seconds;
      const grams=Math.round((info.grams-prior.grams)*1000)/1000;
      if (!seconds && !grams) return '';
      const split=(symbol,n,value,same)=>'<span>'+icon(symbol,15)+
        (n?esc(value)+(n<0?' less':' more'):same)+'</span>';
      return '<div class="sl-split"><small>Estimates vs. previous slice · v'+esc(version)+'</small>'+
        split('clock',seconds,duration(Math.abs(seconds)),'Same time')+
        split('spool',grams,number(Math.abs(grams),3)+' g','Same filament')+'</div>';
    }
    function stats(row) {
      const {info}=row;
      return '<div class="sl-stats">'+[['clock','Est. time',duration(info.seconds)],['spool','Est. filament',number(info.grams,3)+' g'],
        ['layer','Layers',number(info.layers)]].map(([symbol,k,v])=>'<div><span>'+icon(symbol,16)+k+'</span><b>'+esc(v)+'</b></div>').join('')+comparison(row)+'</div>';
    }
    async function detail(update=false) {
      const data={id:page.id},row=await api('slice-job',data);
      // Another owner session can approve or claim this plate while the
      // layer viewer is open. Preserve its camera, layer and keyboard focus.
      if (update && job?.status==='completed' && row.status==='completed' && job.sha256===row.sha256) {
        if (job.handoff!==row.handoff) {
          find('.sl-title .sl-state').outerHTML=pill(row);
          find('[data-sl=review]').innerHTML=reviewLabel(row);
          job=row;
        }
        return;
      }
      if (update && active(row) && active(job)) {
        if (row.status!==job.status || row.stage!==job.stage) {
          find('.sl-state').outerHTML=pill(row);
          find('.sl-activity h4').textContent=row.stage||names[row.status];
          job=row;
        }
        poll();
        return;
      }
      job=row;
      const state=active(row);
      const meta=esc(row.filename)+' · v'+row.version+' · '+esc(date(row.created));
      const heading=title(row.title,'',pill(row))+'<p class="sl-meta">'+meta+'</p>';
      const sourceAction=!history.length && item?'':button('source',icon('cube')+'View model','link');
      const actions=state?button('cancel','Cancel slicing'):button('reuse',svg('restore',16)+'Use settings');
      const right='<div class="sl-summary">'+
        row.warnings.map(w=>'<p class="ml-warning">'+icon('warn',16)+esc(w)+'</p>').join('')+
        (row.info?button('plan',icon('list')+(page.recipe?.replaces?'Review replacement':page.recipe?.repeatOf?'Review retry':'Plan production'),'sl-plan')+
          button('review',reviewLabel(row),'primary pr-start')+
          '<p class="sl-caption">Check the printer and AMS before a Studio handoff. Print Circuit never starts a print.</p>'+
          '<div class="ml-actions sl-exports">'+button('project',svg('download')+'G-code.3MF')+
          button('gcode',svg('download')+'G-code')+'</div>'+
          '<p class="sl-caption">These downloads are for inspection. They carry no approval.</p>':'')+
        '<div class="sl-subhead"><b>Slice settings</b>'+actions+'</div>'+settingsSummary(row)+
        '<p class="sl-caption">'+esc(row.engine)+'</p></div>';
      const left=row.info?'<div class="ml-preview"><div class="ml-stage"><div class="ml-empty" role="status">Reading toolpaths…</div></div></div>':
        '<div class="ml-setup sl-activity"><span class="sl-symbol'+(state?' sl-working':'')+'">'+icon(state?'layer':row.status==='failed'?'warn':'clock',42)+'</span>'+
          '<h4 role="status">'+esc(row.stage||names[row.status])+'</h4><p>'+esc(row.message||
          'You can leave this view. Keep Print Circuit running and reopen Slices to check progress.')+'</p></div>';
      show(toolbar(sourceAction+(page.item||history.at(-1)?.kind!=='jobs'?queue():''))+heading+
        '<div class="ml-detail sl-result">'+(row.info?stats(row):'')+'<div class="sl-paths">'+left+'<details class="ml-hash"><summary>File details</summary>'+
        'Original SHA-256<code>'+esc(row.sourceHash)+'</code>'+(row.info?'Export · '+size(row.bytes)+' · SHA-256<code>'+esc(row.sha256)+'</code>':'')+
        '</details></div>'+right+'</div>',update);
      if (state) poll();
      if (!row.info) return;
      const stage=find('.ml-stage');
      try {
        const [dataView,indices]=await Promise.all([api('slice-preview',data),api('slice-layers',data)]);
        request.signal.throwIfAborted();
        if (!stage.isConnected) return;
        disposeViewer=window.CircuitSliceViewer.mount(stage,dataView,row.info,indices.layers);
      } catch (e) {
        if (stage.isConnected) stage.innerHTML='<div class="ml-empty">'+icon('warn',26)+'<p>Preview unavailable. Check the saved result and reopen this slice.</p>'+button('refresh','Try again')+'</div>';
        throw e;
      }
    }
    async function download(format) {
      const row=job,blob=await api('slice-'+format,{id:row.id});
      saveFile(blob,'Print-Circuit-v'+row.version+'-'+row.id.slice(0,8)+(format==='project'?'.gcode.3mf':'.gcode'));
    }
    function saveFile(blob,filename) {
      const a=document.createElement('a');
      a.download=filename;
      a.href=URL.createObjectURL(blob);
      root.append(a);
      a.click();
      a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }

    const option=(key,label,value)=>'<option value="'+esc(key)+'"'+(key===value?' selected':'')+'>'+esc(label)+'</option>';
    const choices=(entries,value)=>entries.map(([k,v])=>option(k,v,value)).join('');
    const picker=(name,label,items,value,cls='')=>'<label class="'+cls+'">'+label+'<select name="'+name+'">'+choices(items,value)+'</select></label>';
    const numeric=(name,label,value,min,max,step=1)=>'<label>'+label+'<input name="'+name+'" type="number" required step="'+step+
      '" inputmode="'+(step===1&&!name.startsWith('rotate')?'numeric':'decimal')+'" min="'+min+'" max="'+max+'" value="'+esc(value)+'"></label>';
    const input=name=>find('[name="'+name+'"]');
    function defaults(selected) {
      const p=selected.processes.find(r=>r.name===selected.defaultProcess);
      const material=selected.filaments.find(r=>r.name===selected.defaultFilament);
      return {machine:selected.name,process:p.name,filament:material.name,plate:material.plates[0],
        layerHeight:p.layerHeight,infill:p.infill,walls:p.walls,support:p.support,scale:100,copies:1,rotateX:0,rotateY:0,rotateZ:0};
    }
    function values() {
      return {edition:formState.config.edition,...Object.fromEntries(terms.map(k=>[k,input(k).value])),
        ...Object.fromEntries(regular.map(k=>[k,input(k).valueAsNumber]))};
    }
    function placementLabel(s) {
      return s.copies+(s.copies===1?' copy':' copies')+' · '+s.scale+'%'+
        ([s.rotateX,s.rotateY,s.rotateZ].some(Boolean)?' · Rotated':'');
    }
    function pose(s) {
      const expanded=page.expanded===true;
      return '<div class="sl-layout"><div class="sl-subhead"><b>Placement</b>'+
        button('placement','Placement <span>'+esc(placementLabel(s))+'</span>'+icon('down',16),
          'link','aria-expanded="'+expanded+'" aria-controls="sl-pose"')+
        button('reset','Reset','link')+'</div>'+
        '<div class="sl-fields sl-pose" id="sl-pose">'+numeric('scale','Scale (%)',s.scale,1,1000,.01)+numeric('copies','Copies',s.copies,1,16)+
        ['X','Y','Z'].map(axis=>numeric('rotate'+axis,'Rotate '+axis+' (°)',s['rotate'+axis],-360,360)).join('')+'</div></div>';
    }
    function profileOptions() {
      const {profile,config}=formState;
      return option('','Studio defaults',profile?.id||'')+choices(config.profiles.map(row=>[row.id,row.name]),profile?.id);
    }
    function editor() {
      const {profile}=formState;
      return '<div class="sl-editor" hidden><label>Profile name<input name="profileName" maxlength="80" autocomplete="off" value="'+esc(profile?.name)+'" placeholder="Give this setup a name"></label>'+
        '<div class="ml-actions">'+(profile?button('update','Update','primary')+button('save','Save as new')+button('remove','Delete','link sl-danger'):
          button('save','Save profile','primary'))+button('close-editor','Cancel','link')+'</div>'+
        '<div class="sl-delete" hidden><p>Delete this profile? Existing slices keep their settings.</p><div class="ml-actions">'+
        button('delete','Delete profile','sl-danger')+button('keep','Keep profile')+'</div></div></div>';
    }
    function closeEditor() {
      const el=find('.sl-editor');
      el.hidden=true;
      el.querySelector('.sl-delete').hidden=true;
      for (const el of root.querySelectorAll('[data-sl=editor]')) el.setAttribute('aria-expanded','false');
      const b=find('[data-sl=editor]');
      b.focus({preventScroll:true});
    }
    function controls(s) {
      const {config,profile}=formState;
      const {machines,selected:p}=config;
      const models=[...new Set(machines.map(m=>m.model))];
      const fil=p.filaments.find(row=>row.name===s.filament);
      return '<div class="sl-controls">'+
        '<div class="sl-profile"><label><span>Saved profile</span><select name="profile">'+profileOptions()+'</select></label>'+
        button('editor',svg('edit',16)+(profile?'Edit':'Save'),'','aria-expanded="false"')+'</div>'+editor()+
        '<div class="sl-fields sl-machine">'+picker('printer','Printer preset',models.map(m=>[m,m]),p.model)+
        picker('machine','Nozzle',machines.filter(m=>m.model===p.model).map(m=>[m.name,m.nozzle+' mm']),p.name)+'</div>'+
        '<div class="sl-fields sl-stock">'+picker('filament','Filament',p.filaments.map(r=>[r.name,material(r.name)]),s.filament)+
        picker('plate','Build plate',fil.plates.map(n=>[n,n]),s.plate)+'</div>'+
        '<div class="sl-fields sl-stock">'+picker('process','Process',p.processes.map(r=>[r.name,material(r.name)]),s.process)+
        picker('support','Supports',[['off','Off'],['normal','Normal · auto'],['tree','Tree · auto']],s.support)+'</div>'+
        '<div class="sl-fields sl-numbers">'+numeric('layerHeight','Layer (mm)',s.layerHeight,p.min,p.max,.001)+
        numeric('infill','Infill (%)',s.infill,0,100)+numeric('walls','Walls',s.walls,1,20)+'</div>'+
        '<p class="sl-caption">Layer range '+p.min+'–'+p.max+' mm · Build volume '+dimensions(p.size)+'</p>'+
        '<div class="sl-submit">'+(page.file?'<span>One plate · Single material</span>'+
          '<button type="submit" class="btn primary" data-sl="start"'+(source?'':' disabled')+'>'+icon('layer')+'Start slicing</button>':
          '<span>Save the setup for any model.</span>'+button('editor',svg('edit',16)+(profile?'Edit profile':'Save profile'),'primary','aria-expanded="false"'))+
        '</div></div>';
    }
    function savedList() {
      const {config,profile}=formState;
      return '<div class="sl-saved"><div class="sl-subhead"><b>Saved profiles</b>'+button('blank',svg('add',16)+'New','link')+'</div>'+
        (config.profiles.map(p=>'<button type="button" data-sl="profile" data-sl-id="'+esc(p.id)+'" aria-pressed="'+(p.id===profile?.id)+'">'+
          icon('nozzle')+'<span><b>'+esc(p.name)+'</b><small>'+esc(short(p.settings.machine)+' · '+material(p.settings.filament))+'</small></span>'+icon('right',16)+'</button>').join('')||
          '<p class="ml-help">No saved profiles. Choose a printer, filament and process, then save the settings here for the next model.</p>')+'</div>';
    }
    function draw() {
      clearTimeout(redraw);
      redraw=null;
      if (!source || !formState) return;
      const s=values();
      const target=find('.sl-measure'),stage=find('.ml-stage');
      const key=[s.rotateX,s.rotateY,s.rotateZ,s.scale].join(',');
      if (disposeViewer && formState.poseKey===key) return;
      input('scale').setCustomValidity('');
      const valid=['scale','rotateX','rotateY','rotateZ'].every(k=>input(k).validity.valid);
      if (!valid) {formState.poseKey=null;target.textContent='Check scale and rotation';return;}
      disposeViewer?.();
      disposeViewer=null;
      const transformed=window.CircuitSurface.transformed(source,s);
      const outside=transformed.size.some((n,i)=>n>formState.config.selected.size[i]+.0001||n<.001);
      target.textContent=dimensions(transformed.size)+(outside?' · Check size':'');
      target.classList.toggle('ml-bad',outside);
      if (outside) input('scale').setCustomValidity('Check the build volume. Rotate or resize the model, or choose another preset.');
      disposeViewer=window.CircuitViewer.mount(stage,transformed.geometry,page.file.views[0],page.file.tone);
      formState.poseKey=key;
    }
    function previewUnavailable() {
      source=null;
      find('.ml-stage').innerHTML='<div class="ml-empty"><p>Rebuild the model preview'+(mobile?' on the host computer':'')+' before slicing.</p>'+button('refresh','Try again')+'</div>';
      find('[data-sl=start]').disabled=true;
    }
    function offlineProfiles(profiles) {
      if (!profiles.length) return '';
      return '<div class="sl-offline"><h4>Saved profiles</h4>'+profiles.map(row=>
        '<details data-sl-id="'+esc(row.id)+'"><summary>'+esc(row.name)+'</summary>'+settingsSummary(row)+
        button('offline-remove','Delete profile','link sl-danger')+
        '<div class="sl-delete" hidden><p>Delete this profile? Existing slices keep their settings.</p><div class="ml-actions">'+
        button('offline-delete','Delete profile','sl-danger')+button('offline-keep','Keep profile')+'</div></div></details>'
      ).join('')+'</div>';
    }
    function profileNotice() {
      const spot=find('.sl-changed');
      if (!spot.childElementCount) spot.innerHTML='<span>Saved profiles changed. Your settings are still here.</span>'+
        button('reload-profile','Discard edits and refresh');
    }
    function outdated(profile,profiles) {
      return profile && !profiles.some(p=>p.id===profile.id && p.revision===profile.revision);
    }
    async function refresh(changed) {
      if (busy || !current()) return false;
      // A print review is a time-bound decision on one immutable plate.
      // Background library updates must never renew or replay that decision.
      if (page.kind==='review') return changed.has('jobs')?page.checkHandoff?.():undefined;
      if (find('.sl-loading [data-sl=refresh]')) return go({...page},true);
      if (find('.sl-loading')) return false;
      if (page.kind==='jobs' || page.kind==='job') {
        if (changed.has('jobs')) return updateJobs();
        return;
      }
      const ticket=action;
      const valid=()=>current() && ticket===action && !busy && !dialog.classList.contains('mv-open');
      if (changed.has('library') && page.file) {
        const latest=await api('detail',{id:page.item.id});
        if (!valid()) return false;
        const spot=find('.sl-model-changed');
        if (page.item.revision!==latest.revision && !spot.childElementCount)
          spot.innerHTML='<span>The model changed. Reopen it to review the source before slicing.</span>'+
            button('review-model','Discard settings and review');
      }
      if (!changed.has('profiles')) return;
      const {config,profile}=formState;
      const next=await api('slice-config',config.available?{machine:config.selected.name}:{});
      if (!valid()) return false;
      // The editor owns its original revision until the user explicitly
      // reloads. Never rebase an open draft or a pending deletion.
      const modified=JSON.stringify(next.profiles)!==JSON.stringify(config.profiles);
      if (config.available!==next.available || config.edition!==next.edition ||
          outdated(profile,next.profiles) || modified && find('.sl-delete:not([hidden])')) {
        profileNotice();
        return;
      }
      if (!modified) return;
      config.profiles=next.profiles;
      window.CircuitModelSync.preserve(root,dialog,()=>{
        if (config.available) {
          input('profile').innerHTML=profileOptions();
          if (!page.file) find('.sl-saved').outerHTML=savedList();
        } else {
          const expanded=[...root.querySelectorAll('.sl-offline details[open]')].map(el=>el.dataset.slId);
          const focus=document.activeElement?.closest('.sl-offline details')?.dataset.slId;
          find('.sl-offline')?.remove();
          root.insertAdjacentHTML('beforeend',offlineProfiles(config.profiles));
          for (const row of root.querySelectorAll('.sl-offline details')) {
            row.open=expanded.includes(row.dataset.slId);
            if (row.dataset.slId===focus) row.querySelector('summary').focus({preventScroll:true});
          }
        }
      });
    }
    async function configure() {
      const config=await api('slice-config');
      formState={config,profile:null};
      if (page.reloadProfile) {
        page.profile=config.profiles.find(p=>p.id===page.reloadProfile);
        delete page.reloadProfile;
      }
      if (!config.available) {
        show(toolbar(queue())+title('Bambu Studio unavailable')+
          '<div class="ml-setup sl-empty">'+icon('nozzle',38)+'<p>'+esc(config.message)+'</p>'+
          '<p>Existing slices and downloads remain available. Your profiles stay saved on '+(mobile?'the host':'this')+' computer.</p>'+
          button('refresh','Check again')+'</div>'+offlineProfiles(config.profiles));
        return;
      }
      await apply(page.profile,page.preset,true);
      if (outdated(page.profile,config.profiles)) profileNotice();
      if (page.file) {
        try {
          source=await api('preview',{id:page.item.id,version:page.file.version,part:0});
          if (source.length!==page.file.views[0].count*9) return previewUnavailable();
          draw();
          find('[data-sl=start]').disabled=false;
        } catch (e) {
          if (e.name!=='AbortError' && current()) previewUnavailable();
          throw e;
        }
        if (page.preset) await refresh(new Set(['library']));
      }
    }
    async function apply(profile,requested,first=false) {
      const state=formState;
      let {config}=state;
      let notice='',bad=false;
      let s=requested||profile?.settings;
      if (s && config.machines.some(m=>m.name===s.machine) && config.selected.name!==s.machine)
        config=await api('slice-config',{machine:s.machine});
      if (!config.available) throw Error(config.message);
      const p=config.selected;
      if (s && (p.name!==s.machine || !p.processes.some(r=>r.name===s.process) ||
          !p.filaments.some(r=>r.name===s.filament && r.plates.includes(s.plate)))) {
        notice='This setup needs presets that are unavailable. Showing the installed defaults. Review every setting before saving or slicing.';
        bad=true;
        s=null;
      } else if (s?.edition && s.edition!==config.edition) {
        notice='Studio presets changed since this setup was saved. Review the current settings before continuing.';
        bad=true;
      }
      state.config=config;
      state.profile=profile;
      s??=defaults(p);
      const file=page.file;
      const content='<div class="sl-config">'+(file?'<div class="ml-preview"><div class="ml-version-head">'+
        icon('cube',17)+'<b>One copy</b><output class="sl-measure"></output></div>'+
        '<div class="ml-stage"><div class="ml-empty">Loading model…</div></div></div>':savedList())+
        pose(s)+(file?'<p class="sl-caption">'+(file.format==='3mf'?'The visible meshes become one part. Project settings, color and modifiers are excluded.':
          'Dimensions use millimeters. Each copy uses the same filament.')+' Studio arranges copies automatically.</p>':'')+'</div>';
      if (first) {
        show(toolbar(file?button('version-jobs',icon('clock')+'Slices for v'+file.version):'')+
          title(file?'Prepare slice':'Slicing profiles',file?page.item.title+' · v'+file.version:'Local to this library',
            '<span class="sl-engine">'+esc(config.engine)+'</span>')+
          '<form class="sl-form" autocomplete="off">'+content+controls(s)+'</form>');
      } else {
        const old=find('.sl-controls');
        old.outerHTML=controls(s);
        if (!file) find('.sl-saved').outerHTML=savedList();
        find('.sl-layout').outerHTML=pose(s);
        if (source) { state.poseKey=null;draw(); }
      }
      showChanges();
      message(notice,bad);
    }

    function showChanges() {
      if (!formState || !find('.sl-controls')) return;
      const s=values();
      const baseline=formState.profile?.settings||defaults(formState.config.selected);
      const edited=[...terms,...regular].some(k=>s[k]!==baseline[k]);
      find('.sl-profile label>span').textContent=edited?'Saved profile · Edited':'Saved profile';
      if (regular.every(k=>Number.isFinite(s[k])))
        find('[data-sl=placement] span').textContent=placementLabel(s);
    }
    function showPlacement(expanded) {
      page.expanded=expanded;
      find('[data-sl=placement]').setAttribute('aria-expanded',String(expanded));
    }
    async function chooseMachine(machine) {
      const s=values(),state=formState;
      const next=await api('slice-config',{machine});
      if (!next.available) throw Error(next.message);
      const updated=defaults(next.selected);
      for (const k of ['scale','copies','rotateX','rotateY','rotateZ']) if (Number.isFinite(s[k])) updated[k]=s[k];
      state.config=next;
      await apply(state.profile,updated);
      message('Using the matching filament, plate and process defaults. Review them before continuing.');
    }
    function picked(id) {
      const profile=formState.config.profiles.find(r=>r.id===id);
      return apply(profile);
    }
    async function change(el) {
      const {config}=formState;
      const p=config.selected;
      if (el.name==='profile') {
        try { await picked(el.value); }
        catch (e) { el.value=formState?.profile?.id||''; throw e; }
        return;
      }
      if (el.name==='printer'||el.name==='machine') {
        const candidates=config.machines.filter(m=>m.model===input('printer').value);
        const machine=el.name==='machine'?el.value:(candidates.find(m=>m.nozzle===p.nozzle)||candidates[0]).name;
        try { await chooseMachine(machine); }
        catch (e) {
          if (current() && input('printer')) {
            input('printer').value=p.model;
            input('machine').value=p.name;
          }
          throw e;
        }
      }
      if (el.name==='process') {
        const process=p.processes.find(r=>r.name===el.value);
        for (const k of ['layerHeight','infill','walls','support']) input(k).value=process[k];
      }
      if (el.name==='filament') {
        const {plates}=p.filaments.find(r=>r.name===el.value);
        input('plate').innerHTML=choices(plates.map(v=>[v,v]),input('plate').value);
      }
    }
    async function store(op) {
      const {profile,config}=formState;
      const update=op==='update'||op==='delete';
      const target=update?{id:profile.id,revision:profile.revision}:{};
      if (op==='delete') {
        await api('slice-remove',target);
        config.profiles=config.profiles.filter(p=>p.id!==profile.id);
        await apply(null,values());
        message('Profile deleted. Existing slices are unchanged.');
        return;
      }
      const name=input('profileName').value.trim();
      if (!name) {input('profileName').focus();throw Error('Give this profile a name.');}
      if (!find('form').reportValidity()) return;
      const settings=values();
      const saved=await api('slice-save',{...target,name,settings});
      config.profiles=config.profiles.filter(p=>p.id!==saved.id).concat(saved).sort((a,b)=>a.name.localeCompare(b.name));
      await apply(saved);
      message('Saved “'+saved.name+'” on '+(mobile?'the host':'this')+' computer.');
    }
    async function start() {
      if (!page.file || !source || find('[data-sl=start]').disabled) return;
      if (redraw) draw();
      if (!find('form').reportValidity()) return;
      if (find('.sl-editor:not([hidden])')) {
        input('profileName').focus();
        return message('Save or close the profile editor before slicing.',true);
      }
      const btn=find('[data-sl=start]');
      const {item,file}=page;
      btn.disabled=true;
      try {
        const result=await api('slice-queue',{model:item.id,version:file.version,revision:item.revision,
          sourceHash:file.sha256,settings:values()});
        if (history.at(-1)?.kind==='job') history.pop();
        go({kind:'job',id:result.id,item,file,recipe:page.recipe},true);
      } finally { btn.disabled=false; }
    }
    async function click(b) {
      const op=b.dataset.sl;
      switch (op) {
        case 'production':return production();
        case 'plan':return production({job:job.id,sha256:job.sha256,...page.recipe});
        case 'review-model':return open(page.item.id,page.file.version);
        case 'reload-profile':return go({...page,reloadProfile:formState.profile?.id,profile:null,preset:null},true);
        case 'manage':return go({kind:'manage'});
        case 'jobs':return go({kind:'jobs'});
        case 'version-jobs':
          if (formState && find('form')?.checkValidity()) {
            page.preset=values();
            page.profile=formState.profile;
          }
          return go({kind:'jobs',item:page.item,file:page.file});
        case 'refresh':return go({...page},true);
        case 'next':case 'prev':return go({...page,offset:page.offset+(op==='next'?24:-24)},true);
        case 'job':return go({kind:'job',id:b.dataset.slId,item:page.item,file:page.file});
        case 'review':
          if (!window.CircuitPrintReview) throw Error('Print review could not load. Reopen Print Circuit.');
          if (job?.status==='completed' && job.info) return go({kind:'review',row:job});
          return;
        case 'project':case 'gcode':return download(op);
        case 'source':return open(job.model,job.version);
        case 'cancel':
          clearTimeout(timer);
          try { await api('slice-cancel',{id:job.id}); }
          finally { if (current()) go({...page},true); }
          return;
        case 'reuse':{
          const from=job,record=await api('detail',{id:from.model});
          const version=record.versions.find(v=>v.version===from.version && v.sha256===from.sourceHash);
          if (!version || record.archived) throw Error('Restore the original model and version before reusing this setup.');
          return go({kind:'prepare',item:record,file:version,preset:from.settings});
        }
        case 'placement':return showPlacement(!page.expanded);
        case 'offline-remove':case 'offline-keep':{
          const details=b.closest('details');
          const remove=op==='offline-remove';
          details.querySelector('[data-sl=offline-remove]').hidden=remove;
          details.querySelector('.sl-delete').hidden=!remove;
          details.querySelector(remove?'[data-sl=offline-keep]':'[data-sl=offline-remove]').focus();
          return;
        }
        case 'offline-delete':{
          const id=b.closest('details').dataset.slId;
          const profile=formState.config.profiles.find(row=>row.id===id);
          await api('slice-remove',{id,revision:profile.revision});
          b.closest('details').remove();
          if (!find('.sl-offline details')) find('.sl-offline').remove();
          message('Profile deleted. Existing slices are unchanged.');
          find('[data-sl=back]').focus();
          return;
        }
        case 'reset':
          for (const k of ['scale','copies','rotateX','rotateY','rotateZ']) input(k).value=k==='scale'?100:k==='copies'?1:0;
          showChanges();
          return draw();
        case 'blank':return apply(null);
        case 'profile':return picked(b.dataset.slId);
        case 'editor':{
          const editor=find('.sl-editor');
          if (!editor.hidden) return closeEditor();
          editor.hidden=false;
          input('profileName').value=formState.profile?.name||'';
          for (const el of root.querySelectorAll('[data-sl=editor]')) el.setAttribute('aria-expanded','true');
          input('profileName').focus();
          editor.scrollIntoView({block:'center'});
          return;
        }
        case 'save':case 'update':case 'delete':return store(op);
        case 'remove':case 'keep':
          find('.sl-delete').hidden=op==='keep';
          find(op==='keep'?'[data-sl=remove]':'[data-sl=keep]').focus();
          return;
        case 'close-editor':return closeEditor();
      }
    }
    async function locked(fn) {
      if (busy) return;
      busy=true;
      action++;
      const form=find('form');
      let disabled=[];
      // Let synchronous validation and focus changes complete. Only freeze
      // live inputs if we still need to wait for a server response.
      const pending=setTimeout(()=>{
        if (!form?.isConnected) return;
        form.setAttribute('aria-busy','true');
        disabled=[...form.querySelectorAll('select[name]:enabled,input[name]:enabled')];
        for (const field of disabled) field.disabled=true;
      });
      try { await fn(); }
      finally {
        clearTimeout(pending);
        for (const field of disabled) field.disabled=false;
        form?.removeAttribute('aria-busy');
        busy=false;
      }
    }
    const on=(name,fn)=>root.addEventListener(name,guard(fn),{signal:events.signal});
    on('click',e=>{
      const b=e.target.closest('[data-sl]');
      if (!b || b.disabled || busy || b.type==='submit') return;
      if (b.dataset.sl==='back') return back();
      return locked(()=>click(b));
    });
    on('change',e=>{
      if (e.target.tagName==='SELECT' && e.target.name && formState)
        return locked(async()=>{ await change(e.target);showChanges(); });
    });
    root.addEventListener('invalid',e=>{
      if (e.target.closest('.sl-pose')) showPlacement(true);
    },{capture:true,signal:events.signal});
    on('input',e=>{
      if ([...regular,...terms].includes(e.target.name)) {
        if (find('.ml-notice:not(.ml-bad)')) message('');
        showChanges();
      }
      if (!['rotateX','rotateY','rotateZ','scale'].includes(e.target.name)) return;
      clearTimeout(redraw);
      redraw=setTimeout(guard(draw),180);
    });
    on('keydown',e=>{
      if (e.key!=='Enter' || !e.target.closest('.sl-form')) return;
      if (e.target.name==='profileName') {
        e.preventDefault();
        return locked(()=>store(formState.profile?'update':'save'));
      }
      // Accept a numeric edit without implicitly submitting the whole job.
      if (e.target.type==='number') {
        e.preventDefault();
        if (redraw) draw();
        if (e.target.reportValidity()) e.target.blur();
      }
    });
    on('submit',e=>{
      e.preventDefault();
      if (page.file) return locked(start);
      if (find('.sl-editor:not([hidden])')) return locked(()=>store(formState.profile?'update':'save'));
    });
    go(linked?initial:{kind:initial,item,file,id:jobId});
    return {back,refresh,busy:()=>busy,dispose() { events.abort(); stop(); }};
  }
  window.CircuitSlicing=Object.freeze({mount});
})();
