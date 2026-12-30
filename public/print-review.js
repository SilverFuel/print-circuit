// A single, short-lived decision on a finished plate. All write operations
// require a separate gesture. The host owns the checks and duplicate lock.
(() => {
  'use strict';
  const dot='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4 10-10"/></svg>';
  const stateLabels={approved:'Handoff approved',opened:'Studio handoff requested',
    claimed:'Download claimed',uncertain:'Handoff unconfirmed'};
  const reportAge=age=>!Number.isFinite(age)||age<0?'No recent report':age<10000?'Under 10 s old':
    age<60000?Math.floor(age/1000)+' s old':age<3600000?Math.floor(age/60000)+' min old':'At least an hour old';
  const date=t=>new Date(t).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  const text=value=>typeof value==='string' && value.length>0;

  function mount(root,{job,run,api,esc,icon,svg,safeMessage,mobile,saveFile,signal,locked,original}) {
    const {id,settings,info}=job;
    const find=selector=>root.querySelector(selector);
    const button=(action,name,cls='',attrs='')=>'<button type="button" class="btn '+cls+'" data-pr="'+action+'" '+attrs+'>'+name+'</button>';
    const tone=color=>/^#[a-f0-9]{6}$/i.test(color)?color.toUpperCase():'Color unreported';
    const swatch=color=>'<span class="pr-swatch" '+
      (/^#[a-f0-9]{6}$/i.test(color)?'role="img" aria-label="Color '+tone(color)+'" style="--pr-color:'+color+'"':
        'aria-hidden="true"')+'></span>';
    const copies=settings.copies+(settings.copies===1?' copy':' copies');
    const grams=info.grams.toLocaleString(undefined,{maximumFractionDigits:3})+' g';
    const material=settings.filament.replace(/ @BBL.*/,'');
    const machine=settings.machine.replace(/^Bambu Lab /,'').replace(/ nozzle$/,' mm');
    // Plate number inside a static short-chute oval. No race signal on
    // approval, and no finish flag until a slice actually completed.
    const marker='<span class="pr-number" aria-hidden="true"><svg width="72" height="44" viewBox="0 0 72 44" fill="none">'+
      '<rect x="3" y="4" width="66" height="36" rx="15" stroke="#418578" stroke-width="2"/>'+
      '<rect x="7" y="8" width="58" height="28" rx="11" stroke="#59e7b2" stroke-width="1.5"/>'+
      '<path d="M29 1h14v10H29z" fill="#191c21"/><path d="M33 2l-3 8m8-8-3 8m8-8-3 8" stroke="#59e7b2" stroke-width="2"/>'+
      '</svg><b>01</b></span>';
    const plate='<div class="pr-plate">'+
      '<div class="pr-id">'+marker+'<div><b>'+esc(job.title)+'</b><small>v'+esc(job.version)+
      ' · Plate 1 · '+esc(copies)+' · '+esc(info.layers)+' layers</small></div></div>'+
      '<div class="pr-specs"><span>'+icon('nozzle',16)+esc(machine)+'</span><span>'+icon('bed',16)+esc(settings.plate)+
      '</span><span>'+icon('spool',16)+esc(material)+' · Est. '+esc(grams)+'</span></div>'+
      '<details><summary>Plate SHA-256</summary><code>'+esc(job.sha256)+'</code></details></div>';
    root.innerHTML='<div class="sl-title"><h3>Print review</h3>'+button('refresh',svg('restore')+'Refresh','link')+'</div>'+
      '<p class="pr-activity" role="status" aria-atomic="true"></p><div class="pr-body"></div>';
    const body=find('.pr-body'),activity=find('.pr-activity'),refresh=find('[data-pr=refresh]');
    let data,printer='',slot='',pending=false,timer,deadline,turn=0;
    const current=()=>!signal.aborted && root.isConnected;
    const active=()=>current() && !document.hidden && !root.closest('[inert],[hidden]');
    const host=()=>!mobile && data?.host===true;
    const selected=()=>data.printers.find(p=>p.id===printer);
    const checks=kind=>data.checks.filter(row=>row.status===kind);
    const confirm=()=>checks('confirm').map(row=>row.label);
    const expiry=()=>data?.receipt?.state==='approved'?data.receipt.expires:data?.receipt?null:data?.expires;
    const expired=()=>expiry()!=null && (!Number.isFinite(deadline) || performance.now()>=deadline);
    const samePlate=()=>data?.archiveHash===job.sha256 && /^[a-f0-9]{64}$/.test(job.sha256);
    const ready=()=>samePlate() && !data.receipt && text(data.ticket) && Number.isFinite(data.expires) && !expired() &&
      data.checks.length>0 && !checks('block').length && selected()?.slots.some(row=>row.id===slot && !row.empty);
    const deliver=()=>host() && samePlate() && data.receipt?.job===id && data.receipt.state==='approved' && data.canDeliver===true &&
      Number.isFinite(data.receipt.expires) && !expired() && !checks('block').length;
    const message=(heading,description,warning=true)=>'<div class="pr-message'+(warning?' pr-warn':'')+'">'+
      icon(warning?'warn':'layer',20)+'<div><b>'+esc(heading)+'</b><p>'+esc(description)+'</p></div></div>';
    const timestamp=()=>'<span class="pr-time" role="timer"></span>';
    const heading=(name,extra='')=>'<div class="pr-heading"><h4>'+name+'</h4>'+extra+'</div>';

    function targets() {
      const target=selected();
      const slots=target?.slots.map((s,index)=>{
        const amount=Number.isFinite(s.remaining)?s.remaining+'% left':'Level unknown';
        return '<button type="button" class="pr-slot" data-pr="slot" data-index="'+index+
          '" aria-pressed="'+(s.id===slot)+'"'+(s.empty?' disabled':'')+'>'+
          swatch(s.color)+'<span><b>'+esc(s.label)+'</b><span>'+esc(s.empty?'Empty':s.material||'Unidentified')+
          '</span>'+(s.empty?'':'<small>'+esc(amount)+'</small>')+'</span></button>';
      }).join('');
      const options=data.printers.map(p=>'<option value="'+esc(p.id)+'"'+(printer===p.id?' selected':'')+'>'+
        esc(p.name+' · '+p.model+' · '+(p.connection==='live'?p.state:p.connection))+'</option>').join('');
      return '<section class="pr-card pr-target"><label>Printer<select name="printPrinter" autocomplete="off"'+
        (!options?' disabled':'')+'><option value="">'+(options?'Choose a printer':'No printers available')+'</option>'+
        options+'</select></label>'+(target?
          '<div class="pr-report">'+icon('clock',15)+'Report when checked · '+esc(reportAge(target.age))+'</div>'+
          '<div class="pr-sources" role="group" aria-label="AMS slot"><b>AMS slot</b>'+
          (slots?'<div class="pr-slots">'+slots+'</div>':'<p>No AMS slots reported. Check the AMS connection and refresh.</p>')+
          '</div>':'')+'</section>';
    }

    function report() {
      const passed=checks('pass'),blocks=checks('block');
      if (!samePlate() && !blocks.length)
        return message('Plate unavailable','The host could not verify this plate. Reopen the saved slice to review it.');
      const sectors='<span class="pr-sectors" aria-hidden="true">'+passed.map(()=>'<i></i>').join('')+
        blocks.map(()=>'<i class="pr-block"></i>').join('')+'</span>';
      return blocks.map(row=>message(row.label,row.detail)).join('')+
        (passed.length?'<details class="pr-passed"><summary>'+dot+passed.length+
          (passed.length===1?' check passed':' checks passed')+sectors+icon('down',16)+'</summary>'+
          passed.map(row=>'<p><b>'+esc(row.label)+'</b> · '+esc(row.detail)+'</p>').join('')+'</details>':'');
    }
    function review() {
      const target=selected(),source=target?.slots.find(s=>s.id===slot);
      const prompt=!data.printers.length?'Enable monitoring on the host computer and wait for a printer report.':
        !target?'Choose a printer to check this plate against recent reports.':
        !source?'Choose the AMS slot you plan to use in Studio.':'Check the printer and AMS, then refresh to run the checks again.';
      const intro='<p>Approval allows one file handoff. Select the printer and AMS slot again in Bambu Studio. Print Circuit never starts a print.</p>';
      if (!ready()) {
        const selecting=samePlate() && checks('block').every(row=>
          !target && row.label==='Printer' || target && !source && row.label==='AMS slot');
        return heading(selecting?'Check compatibility':'Needs attention')+intro+
          (selecting?'':report())+'<p class="pr-prompt">'+esc(prompt)+'</p>';
      }
      return heading('Confirm setup',timestamp())+intro+report()+
        '<div class="pr-confirm">'+checks('confirm').map(row=>
          '<label class="pr-check"><input type="checkbox" autocomplete="off"><span><b>'+esc(row.label)+
          '</b><small>'+esc(row.detail)+'</small></span></label>').join('')+'</div>'+
        '<div class="pr-destination">'+swatch(source.color)+'<div><b>'+esc(target.name)+'</b><small>'+
          esc(target.model+' · '+source.label+' · '+source.material+' · '+tone(source.color))+'</small></div></div>'+
        '<label class="pr-consent"><input type="checkbox" autocomplete="off" name="printApproval">'+
        '<span>Approve this exact plate for review only. I’ll confirm the printer and AMS in Studio.</span></label>'+
        button('approve','Approve handoff','primary','disabled')+
        '<p class="pr-note">Sending from Studio via Bambu Cloud can upload the plate to Bambu.</p>';
    }

    function receiptDetails(r) {
      return '<section class="pr-card pr-receipt">'+heading('Handoff details')+
        '<div class="pr-destination">'+swatch(r.color)+'<div><b>'+esc(r.name)+'</b><small>'+
        esc(r.model+' · '+r.label+' · '+r.material+' · '+tone(r.color))+'</small></div></div>'+
        '<p>Approved '+esc(date(r.created))+' · '+esc(r.id.slice(0,8))+
        (r.run?' · Run '+esc(r.run.slice(0,8)):'')+'</p></section>';
    }
    function receiptView(r) {
      const approved=r.state==='approved';
      const title=heading(stateLabels[r.state],approved?timestamp():'');
      if (r.job!==id) return title+message('Earlier handoff found',
        'This plate or printer already has a handoff. Review the original result before approving another.')+
        button('original','View original result'+icon('right',16));
      let status='';
      if (approved) {
        if (!host() && (!samePlate() || checks('block').length))
          status=message('Handoff paused','Check the setup on the host computer before continuing.')+report();
        else if (!host()) status='<p>On the host computer, open <b>Workshop → Models → Slices</b>. Choose this result and <b>Review handoff</b> to finish the handoff.</p>'+
          '<p>Refresh here to check its status. Print Circuit never starts a print.</p>';
        else if (deliver()) status='<p>Choose one handoff. In Bambu Studio, verify the printer, plate, nozzle and AMS slot before you decide whether to print.</p>'+
          (data.studio?button('open','Open in Bambu Studio'+icon('right',16),'primary'):'')+
          button('export',svg('download')+'Download approved plate',data.studio?'':'primary')+
          '<p class="pr-note">Studio can send the plate to Bambu Cloud if you choose to print.</p>';
        else status=message('Handoff paused','Refresh to check the current setup. Revoke this approval to start a new review.')+report();
      } else {
        const note=r.state==='opened'?'Check that the plate opened in Bambu Studio. The printer and AMS slot are not mapped automatically.':
          r.state==='claimed'?'Check your downloads for the approved plate. Choose the printer and AMS slot in Bambu Studio.':
          'A previous handoff may have reached Studio. Check the host and printer queue before taking any further action.';
        status=message('Another handoff is blocked',note,r.state==='uncertain')+
          '<p>Print Circuit cannot confirm that a print started. Check Studio for the actual status.</p>';
        if (!host()) status+='<p>Only the host can release this handoff after checking the queue.</p>';
      }
      if (host()) {
        const action=approved?'Revoke approval':'Release handoff';
        const release=(r.run&&!approved?'<p>If this plate started, save the inspection in Production before releasing.</p>':'')+
          (['opened','uncertain'].includes(r.state)?
          '<p>Close the plate in Studio first. Releasing removes the private handoff copy. Originals and downloads stay intact.</p>':'')+
          '<label class="pr-consent"><input name="printVerified" type="checkbox" autocomplete="off">'+
          '<span>I checked Studio and the printer queue. No print of this plate is pending or active, and I’ve accounted for every copy of the file.</span></label>'+
          button('release',action,'','disabled')+'<p class="pr-note">This allows a new review. It cannot cancel a print.</p>';
        status+=approved && deliver()?'<details class="pr-revoke"><summary>Revoke this approval</summary>'+release+'</details>':release;
      }
      return title+status;
    }

    function focus(el) {
      // Finish unlocking the controls before returning keyboard focus.
      queueMicrotask(()=>{
        if (!el?.isConnected || !active()) return;
        el.focus({preventScroll:true});
        if (el.getBoundingClientRect().top<90 || el.getBoundingClientRect().bottom>innerHeight-80)
          el.scrollIntoView({block:'start'});
      });
    }
    function reset(heading,description,warning=true) {
      clearTimeout(timer);
      data=null;
      body.innerHTML=message(heading,description,warning);
      body.firstElementChild.setAttribute('role','status');
      if (active()) focus(refresh);
    }
    function invalidate() {
      if (!current()) return;
      turn++;
      reset('Review paused','Refresh to check the latest reports and handoff status before continuing.');
    }
    function tick() {
      clearTimeout(timer);
      if (!current() || expiry()==null) return;
      if (expired()) return reset(data.receipt?'Approval expired':'Checks expired','Refresh to check the current setup and handoff status.');
      const label=find('.pr-time');
      if (!label) return;
      const seconds=Math.max(0,Math.ceil((deadline-performance.now())/1000));
      label.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+' left';
      timer=setTimeout(tick,Math.min(1000,Math.max(1,deadline-performance.now())));
    }
    function render(action) {
      const r=data.receipt;
      if (r && (!Object.hasOwn(stateLabels,r.state) || !text(r.id) || !text(r.job)) ||
          data.checks.some(row=>!['pass','block','confirm'].includes(row.status) || !text(row.label)))
        throw Error('Check the handoff status on the host computer.');
      body.innerHTML='<div class="pr-left">'+plate+(r?receiptDetails(r):targets())+'</div>'+
        '<section class="pr-card pr-decision" aria-label="Handoff" tabindex="-1">'+(r?receiptView(r):review())+'</section>';
      tick();
      if (!data) return;
      if (action==='printer' && !r) focus(find('select'));
      else if (action==='slot' && !r && !matchMedia('(max-width:810px)').matches) focus(find('[aria-pressed=true]'));
      else if (action!=='initial') focus(find('.pr-decision'));
    }
    function acknowledged() {
      const confirmations=[...root.querySelectorAll('.pr-check input')];
      return ready() && confirmations.length===confirm().length &&
        confirmations.every(input=>input.checked) && find('[name=printApproval]')?.checked;
    }
    async function perform(action,value) {
      if (pending || !active()) return;
      if (action==='original' && data?.receipt) return original(data.receipt.job);
      const read=['initial','refresh','printer','slot'].includes(action);
      if (!read && expired()) return tick();
      const ticket=data?.ticket,r=data?.receipt;
      let request;
      if (read) {
        if (action==='printer') {printer=value;slot='';}
        if (action==='slot') slot=value;
        if (r) printer=slot='';
        request=()=>api('print-review',{id,...(run?{run}:{}),...(printer?{printer}:{}),...(slot?{slot}:{})});
      } else if (action==='approve') {
        if (!acknowledged()) return;
        const confirmations=confirm();
        request=()=>api('print-approve',{id,ticket,confirmations,approved:true});
      } else {
        if (!host() || r?.job!==id) return;
        const ref={id,receipt:r.id};
        if (action==='release' && find('[name=printVerified]')?.checked)
          request=()=>api('print-release',{...ref,state:r.state,verified:true});
        else if (action==='export' && deliver()) request=()=>api('print-export',ref);
        else if (action==='open' && deliver() && data.studio) request=()=>api('print-open',ref);
        else return;
      }
      const thisTurn=++turn,started=performance.now();
      clearTimeout(timer);
      pending=refresh.disabled=body.inert=true;
      activity.textContent=read?'Checking this plate…':'Checking the handoff…';
      try {
        const result=await request();
        if (!current() || thisTurn!==turn) return;
        if (!active()) return invalidate();
        if (read) {
          data=result;
          if (data.archiveHash!==null && !samePlate())
            throw Error('The plate differs from the result you reviewed. Reopen the slice.');
        } else if (action==='release') {
          if (result.released!==true) throw Error('Could not confirm release.');
          printer=slot='';
          return reset('Handoff released','Refresh for a new review. Any new handoff needs fresh approval.',false);
        } else if (action==='export') {
          if (!(result instanceof Blob) || result.size!==job.bytes) throw Error('Could not verify the approved file.');
          const hash=await crypto.subtle.digest('SHA-256',await result.arrayBuffer());
          if (!current() || thisTurn!==turn) return;
          if (!active()) return invalidate();
          if (Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==job.sha256)
            throw Error('The downloaded plate did not match the approved archive. The handoff stays blocked.');
          saveFile(result,'Print-Circuit-approved-'+r.id.slice(0,8)+'.gcode.3mf');
          data.receipt={...r,state:'claimed'};
        } else {
          if (result.receipt?.job!==id || action==='open' && result.receipt.id!==r.id)
            throw Error('Could not confirm this handoff.');
          data.receipt=result.receipt;
          data.canDeliver=result.canDeliver;
        }
        // The phone's wall clock can be wrong. Charge the whole round trip
        // against the time remaining on the host's own clock.
        if (expiry()!=null) {
          if (!Number.isFinite(result.now) || !Number.isFinite(expiry())) throw Error('Could not check the remaining time.');
          deadline=started+(expiry()-result.now);
        }
        render(action);
      } catch (error) {
        if (!current() || thisTurn!==turn) return;
        printer=slot='';
        reset(read?'Could not check this plate':'Check the handoff status',safeMessage(error)+
          ' Refresh before continuing. Nothing will retry automatically.');
      } finally {
        pending=refresh.disabled=body.inert=false;
        activity.textContent='';
      }
    }

    root.addEventListener('change',e=>{
      if (pending || !active()) return;
      if (e.target.name==='printPrinter') return locked(()=>perform('printer',e.target.value));
      const approve=find('[data-pr=approve]'),release=find('[data-pr=release]');
      if (approve) approve.disabled=!acknowledged();
      if (release) release.disabled=!find('[name=printVerified]').checked;
    },{signal});
    root.addEventListener('click',e=>{
      const b=e.target.closest('[data-pr]');
      if (!b || b.disabled || pending || !active()) return;
      const action=b.dataset.pr;
      const source=action==='slot'?selected()?.slots[Number(b.dataset.index)]:null;
      if (action==='slot' && (!source || source.empty)) return;
      locked(()=>perform(action,source?.id));
    },{signal});
    document.addEventListener('visibilitychange',()=>{if (document.hidden) invalidate();},{signal});
    document.addEventListener('freeze',invalidate,{signal});
    window.addEventListener('pagehide',invalidate,{signal});
    window.addEventListener('offline',invalidate,{signal});
    // The phone can lock after a failed heartbeat without a browser offline event.
    const dialog=root.closest('dialog');
    if (mobile && dialog) {
      const lock=new MutationObserver(()=>{ if (dialog.hidden) invalidate(); });
      lock.observe(dialog,{attributes:true,attributeFilter:['hidden']});
      signal.addEventListener('abort',()=>lock.disconnect(),{once:true});
    }
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    perform('initial');
    // A token change might concern an unrelated slice. Verify just the
    // existing job and never renew a review or replay an owner decision.
    return async()=>{
      if (pending) return false;
      if (!current() || !data || data.receipt && data.receipt.job!==id) return;
      const version=turn;
      const latest=await api('slice-job',{id});
      if (version!==turn || pending) return false;
      if (current() && (latest.sha256!==job.sha256 || latest.handoff!==data.receipt?.state ||
            latest.handoffId!==data.receipt?.id)) {
        reset('Handoff changed','Refresh to check the latest handoff before continuing.');
      }
    };
  }
  window.CircuitPrintReview=Object.freeze({mount});
})();
