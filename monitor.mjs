import {AddressBook,Visibility,localIP} from './addresses.mjs';
import {ConnectionCheck, ConnectionHistory, failure} from './connections.mjs';
import {discover, subscribe} from './lan.mjs';
import {pingPrinter} from './ping.mjs';
import {randomUUID} from 'node:crypto';
import {Telemetry,printFreshness} from './telemetry.mjs';

export {localIP};

// A browser may miss an entire session between polls. Keep only the validated
// meter and its original receipt time, separate from each new live session.
function latestMeter(d,data) {
  if(data?.lifetimeAt>(d.lastMeter?.timestamp??0)) {
    return {reading:data.lifetimeHours,timestamp:data.lifetimeAt};
  }
  return d.lastMeter;
}

export class Monitor {
  constructor(studio,transport={discover,subscribe,pingPrinter}) {
    this.studio = studio;
    this.transport=transport;
    this.addresses=new AddressBook(!studio.warning && studio.addressFile,studio.rows);
    this.history=new ConnectionHistory(!studio.warning && studio.historyFile,studio.rows);
    this.visibility=new Visibility(studio.visibilityFile);
    this.devices=studio.rows.map(row=>({row, studioIP:row.studioIP, status:'saved', automatic:'', manual:'', alias:'', location:'',
      hidden:this.visibility.entries.get(row.id)??false, failures:0, discoveredName:'',
      verifiedIP:this.addresses.entries.get(row.id)?.ip}));
    this.alerts=new Map();
    this.enabled=false;
  }

  start() {
    if (this.enabled || this.studio.warning || this.visibility.unreadable) return;
    this.enabled=true;
    this.check=new ConnectionCheck();
    this.refreshStudio();
    for(const d of this.devices) if(!d.hidden && d.status==='saved') this.connect(d);
    this.syncDiscovery();
  }

  refreshStudio() {
    if(!this.enabled)return;
    const updates=this.studio.updatedIPs?.();
    if(!updates)return;
    for(const d of this.devices) {
      const ip=updates.get(d.row.id);
      if(ip===d.studioIP)continue;
      d.studioIP=ip;
      if(d.status!=='saved' && ip)this.offerAddress(d,ip,undefined,'studio');
    }
  }

  // Neither a profile edit nor a broadcast can interrupt an active printer.
  offerAddress(d,ip,name,source) {
    if(!this.enabled || !d || d.hidden || d.manual || d.status==='connected' || !localIP(ip))return;
    name=this.addresses.printerName(name);
    if(d.status==='connecting' && ip!==d.automatic) {
      d.pending={ip,name,source};
      return;
    }
    d.announcedName=name;
    if(ip===d.automatic)return;
    d.automatic=ip;
    d.source=source;
    this.connect(d);
  }

  // Try known addresses before competing with Studio for UDP. Keep a running
  // listener until the last pending connection has verified its identity.
  syncDiscovery() {
    const needsDiscovery=d=>!d.hidden && !d.manual && d.status!=='connected' &&
      d.status!=='saved' && (d.status!=='connecting' || this.stopDiscovery);
    if(!this.enabled || !this.devices.some(needsDiscovery)) {
      clearInterval(this.studioTimer);
      this.stopDiscovery?.();
      this.stopDiscovery=null;
      this.alerts.clear();
      return;
    }
    if(this.stopDiscovery)return;
    if(this.studio.updatedIPs) {
      this.studioTimer=setInterval(()=>this.refreshStudio(),5000);
      this.studioTimer.unref();
    }
    const check=this.check;
    this.stopDiscovery=this.transport.discover(({serial,ip,name},source)=>{
      const d=this.devices.find(p=>p.row.serial===serial);
      if(d?.hidden)return;
      if(source==='direct')check.direct++;
      else check.announcements++;
      if(!d){check.unmatched++;return;}
      this.offerAddress(d,ip,name,source);
    },(msg,port)=>{
      if(msg)this.alerts.set(port,msg);
      else this.alerts.delete(port);
    },()=>this.devices.some(d=>!d.hidden && !d.manual &&
      (d.status==='searching' || d.status==='disconnected')),(kind,key,status)=>{
      if(kind==='conflict') {
        check.conflicts++;
        const d=this.devices.find(p=>p.row.serial===key);
        if(d && !d.hidden && !d.manual && d.status==='searching')d.conflict=true;
      }else check.event(kind,key,status);
    });
  }

  disconnect(d) {
    clearTimeout(d.retry);
    d.nextRetry=null;
    d.stop?.();
    d.stop=null;
    d.pending=null;
    d.generation=(d.generation||0)+1;
    d.status='saved';
    d.reason='';
    d.lastMeter=latestMeter(d,d.telemetry?.snapshot());
    d.telemetry=null;
    d.since=Date.now();
  }

  connect(d) {
    this.disconnect(d);
    if (!this.enabled || d.hidden) return;
    if(!d.manual && !d.automatic) {
      const saved=this.addresses.entries.get(d.row.id);
      if(saved) {
        d.automatic=saved.ip;
        d.source='saved';
        d.discoveredName=saved.name;
        // The last verified address wins. Try Studio's alternative on failure.
        if(localIP(d.studioIP) && d.studioIP!==saved.ip)d.pending={ip:d.studioIP,source:'studio'};
      } else if(localIP(d.studioIP)) {
        d.automatic=d.studioIP;
        d.source='studio';
      }
    }
    const ip=d.manual || d.automatic;
    if(d.testAddress!==ip)this.clearProbe(d);
    if(!ip) {d.status='searching';return;}
    if(d.previousFailure)d.retries=(d.retries||0)+1;
    // Editing a fixed IP to match a live connection doesn't reconnect it.
    // Keep the source that actually supplied this attempt's address.
    d.connectionSource=d.manual?'fixed':d.source;
    const generation=d.generation;
    d.printConnection=randomUUID();
    d.telemetry=new Telemetry(d.row.model);
    d.stop=this.transport.subscribe({
      serial:d.row.serial,ip,code:d.row.code,ca:this.studio.ca,
      onReport:(report,retained)=>{
        if(retained || d.generation!==generation || d.status==='disconnected')return;
        if(d.status==='connected')this.history.networkReport(d,report);
        if(Object.hasOwn(report?.print??{},'nozzle_diameter'))d.diameterSeen=true;
        if(d.telemetry.ingest(report)){
          d.failures=0;
          this.history.report(d);
        }
      },
      onStatus:(status,reason)=>{
        if(d.generation!==generation)return;
        const wasConnected=d.status==='connected';
        d.status=status;
        d.reason=reason;
        d.since=Date.now();
        if(status==='connected'||status==='disconnected')this.history.record(d,status==='connected',ip,wasConnected);
        if(status==='connected'){d.previousFailure='';d.conflict=false;d.retries=0;d.testAddress=ip;}
        if(status==='connected' && !d.manual) {
          // subscribe reports connected only after TLS, login and SUBACK.
          d.pending=null;
          d.discoveredName=d.announcedName || d.discoveredName;
          this.addresses.remember(d.row.id,ip,d.discoveredName);
        }
        if(status==='disconnected') {
          d.previousFailure=failure(reason);
          if(/refused|certificat/i.test(reason))this.clearProbe(d);
          if(!d.manual && /certificat/i.test(reason)) {
            if(this.addresses.entries.get(d.row.id)?.ip===ip)this.addresses.forget(d.row.id);
            if(d.studioIP===ip)d.studioIP=undefined;
            d.automatic='';
          }
          let delay=/refused|certificat/i.test(reason)?300000:Math.min(60000,3000*2**Math.min(5,d.failures++));
          if(!d.manual && d.pending) {
            if(d.testAddress!==d.pending.ip)this.clearProbe(d);
            d.automatic=d.pending.ip;
            d.source=d.pending.source;
            d.announcedName=d.pending.name;
            d.pending=null;
            delay=0;
          }
          if(d.automatic||d.manual)d.nextRetry=d.since+delay;
          d.retry=setTimeout(()=>this.connect(d),delay);
          d.retry.unref();
        }
        if(this.enabled && !d.manual && (status==='connected'||status==='disconnected'))this.syncDiscovery();
      }
    });
  }

  stop() {
    this.enabled=false;
    this.history.flush();
    this.syncDiscovery();
    this.check=null;
    for (const d of this.devices) {
      this.clearProbe(d);
      this.disconnect(d);
      d.automatic='';
      d.source=d.previousFailure='';
      d.retries=0;
      d.conflict=false;
      d.announcedName='';
      d.failures=0;
    }
  }

  configure(changes,{restore=false}={}) {
    if(!Array.isArray(changes) || changes.length>this.devices.length) throw Error('Invalid list');
    const clean=changes.map(({id,alias,manual,hidden,location})=>{
      const d=this.devices.find(p=>p.row.id===id);
      if(!d || typeof alias!=='string' || alias.length>48 || typeof manual!=='string' || (manual && !localIP(manual)) || typeof hidden!=='boolean') throw Error('Invalid printer');
      if(location===undefined)location=d.location;
      if(typeof location!=='string'||location.length>48||/[\p{Cc}\p{Cf}]/u.test(location))throw Error('Invalid location');
      return {d, alias:alias.trim(),manual,hidden,location:location.trim()};
    });
    if(new Set(clean.map(entry=>entry.d)).size!==clean.length)throw Error('Duplicate printer');
    // If the saved choices are unreadable, wait for the owner to review the
    // entire list. A browser launch must never replace a damaged file.
    if(this.visibility.unreadable && (restore || clean.length!==this.devices.length)) {
      if(restore)return;
      throw Error('Review printer visibility.',{cause:'visibility'});
    }
    this.visibility.apply(clean,restore);
    for(const {d,alias,manual,hidden,location} of clean) {
      // Saving the verified address shouldn't discard a live partial report.
      const sameConnection=d.status==='connected' && (d.manual||d.automatic)===(manual||d.automatic);
      const changed=d.hidden!==hidden || (d.manual!==manual && !sameConnection);
      Object.assign(d,{alias,manual,hidden,location});
      if(hidden) {
        this.clearProbe(d);
        this.addresses.forget(d.row.id);
        d.automatic='';
        d.announcedName='';
      }
      if(changed) {d.failures=0;d.retries=0;d.previousFailure='';d.conflict=false;this.connect(d);}
    }
    this.syncDiscovery();
  }

  // Explicit owner check only. Use existing connection and discovery paths,
  // never probe an active session or shorten a refused login's backoff.
  retryMissing(rows,now) {
    if(!this.enabled || this.visibility.unreadable)return 0;
    let count=0;
    for(const d of this.devices) {
      if(d.hidden || d.conflict || !['searching','disconnected'].includes(d.status))continue;
      if(d.previousFailure && !['Printer unreachable','Connection timed out','Stopped responding','Connection lost'].includes(d.previousFailure))continue;
      if(d.checkedAt!=null && now-d.checkedAt<30000)continue;
      const row=rows.get(d.row.id);
      if(!row || row.code!==d.row.code)continue;
      const updated=!d.manual && localIP(row.studioIP) && row.studioIP!==d.studioIP;
      if(!updated && !(d.manual||d.automatic))continue;
      d.checkedAt=now;
      if(updated) {
        d.studioIP=row.studioIP;
        if(row.studioIP!==d.automatic)this.offerAddress(d,row.studioIP,undefined,'studio');
        else this.connect(d);
      } else this.connect(d);
      count++;
    }
    this.syncDiscovery();
    return count;
  }

  clearProbe(d) {
    d.probe?.abort();
    d.probe=null;
    d.testAddress=null;
    d.packetLoss=null;
  }

  // An owner check may ping only addresses verified by this running monitor.
  // Retain eligibility across a transient drop, never across an address change.
  checkNetwork(now) {
    if(!this.enabled || !this.transport.pingPrinter || this.networkBatch ||
        (this.lastBatch!=null && now-this.lastBatch<30000))return;
    const queue=[];
    for(const d of this.devices){
      const ip=d.testAddress;
      if(d.hidden || !localIP(ip) || ip!==(d.manual||d.automatic))continue;
      const probe=d.probe=new AbortController();
      d.packetLoss={status:'pending',at:now};
      queue.push({d,ip,probe});
    }
    if(!queue.length)return;
    this.lastBatch=now;
    const worker=async()=>{
      while(queue.length){
        const {d,ip,probe}=queue.shift();
        if(probe.signal.aborted)continue;
        let result;
        try {result=await this.transport.pingPrinter(ip,{signal:probe.signal});}
        catch { /* OS errors and missing utilities are not packet loss. */ }
        if(probe.signal.aborted || d.probe!==probe)continue;
        d.probe=null;
        const at=Date.now();
        const {sent,received}=result??{};
        d.packetLoss=Number.isInteger(sent)&&sent>0&&Number.isInteger(received)&&received>=0&&received<=sent
          ? {status:'complete',at,sent,received}
          : {status:'unavailable',at};
      }
    };
    this.networkBatch=Promise.all(Array.from({length:Math.min(4,queue.length)},worker))
      .finally(()=>{this.networkBatch=null;});
  }

  diagnostics(fresh,recovered=false,now=Date.now()) {
    const checks=[],actions=[];
    const add=(label,status,detail)=>checks.push({label,status,detail});
    const rows=new Map((fresh?.rows||[]).map(r=>[r.id,r]));
    const same=rows.size===this.devices.length && this.devices.every(d=>rows.get(d.row.id)?.code===d.row.code);
    const ready=!!(fresh?.ca && rows.size && !fresh.warning);
    if(recovered)actions.push('Loaded the saved printers from Bambu Studio.');
    // A certificate may have become readable after first launch. Preserve
    // every in-memory visibility choice, fixed address, location and alias.
    const recoveredCert=!this.enabled && this.studio.warning && ready && same;
    if(recoveredCert){
      this.studio=fresh;
      this.addresses=new AddressBook(fresh.addressFile,fresh.rows);
      this.history=new ConnectionHistory(fresh.historyFile,fresh.rows);
      for(const d of this.devices){
        d.studioIP=rows.get(d.row.id).studioIP;
        d.verifiedIP=this.addresses.entries.get(d.row.id)?.ip;
      }
      actions.push('Reloaded Bambu Studio’s printer certificate file.');
    }
    add('Local service','ok','Print Circuit is responding on this computer.');
    if(!rows.size) add('Bambu Studio','warning',fresh?.warning?.includes('retired.json')?
      'Check the printer exclusion file before restarting Print Circuit.':
      'Open Bambu Studio on this computer and check the Device tab for saved printers.');
    else if(!same)add('Bambu Studio','warning','The printer list or access settings changed. Reopen Print Circuit to use the changes.');
    else add('Bambu Studio',recovered?'fixed':'ok','The saved printer list is available.');
    if(!fresh?.ca)add('Printer certificates','warning','Open or repair Bambu Studio on this computer, then run the check again.');
    else if(fresh.ca!==this.studio.ca && this.devices.length)
      add('Printer certificates','warning','Studio’s certificate file changed. Reopen Print Circuit to use it.');
    else add('Printer certificates',recoveredCert?'fixed':'ok','Studio’s printer certificate file is available.');

    const preferences=this.visibility.unreadable || this.visibility.importFailed;
    const pendingHistory=this.history.unavailable;
    const pendingAddresses=!!this.addresses.warning;
    if((pendingHistory||pendingAddresses) && (this.lastSaveCheck==null || now-this.lastSaveCheck>=30000)){
      this.lastSaveCheck=now;
      if(pendingHistory)this.history.flush();
      if(pendingAddresses && this.addresses.file)this.addresses.save();
      if(pendingHistory && !this.history.unavailable)actions.push('Saved the pending connection history.');
      if(pendingAddresses && !this.addresses.warning)actions.push('Saved the pending address changes.');
    }
    if(preferences)add('Printer settings','warning','Review which printers are visible in Settings and choose Save changes.');
    else if(this.history.unavailable)add('Printer settings','warning','Connection history is unavailable. Check local storage space and folder permissions.');
    else add('Printer settings',pendingHistory?'fixed':'ok','No printer preferences were changed.');
    const retried=ready && fresh.ca===this.studio.ca?this.retryMissing(rows,now):0;
    if(ready && same && fresh.ca===this.studio.ca)this.checkNetwork(now);
    if(retried)actions.push('Retried '+retried+' printer connection'+(retried===1?'':'s')+'.');
    const visible=this.devices.filter(d=>!d.hidden);
    const total=visible.length,connected=visible.filter(d=>d.status==='connected').length;
    const saved=visible.filter(d=>this.addresses.entries.has(d.row.id)).length;
    if(this.addresses.warning)add('Saved addresses','warning','Could not save addresses. Check local storage space and folder permissions.');
    else add('Saved addresses',pendingAddresses?'fixed':saved?'ok':'info',
      saved?saved+' verified address'+(saved===1?'':'es')+' saved on this computer.':'No automatic addresses saved yet.');
    // Only forward known categories. Raw warnings can include OS errors.
    if(!this.stopDiscovery)add('Discovery','info',this.enabled?'No active search needed.':'Monitoring is off.');
    else {
      const statuses=['listening','listening on some networks','broadcast only','busy','blocked','unavailable'];
      const ports=[2021,1990].map(port=>{
        const state=this.check.ports.get(port);
        return 'UDP '+port+' '+(statuses.includes(state)?state:'starting');
      });
      const blocked=this.alerts.size || this.check.denied || (this.check.failed&&!this.check.sent);
      add('Discovery',blocked?'warning':'ok',ports.join(' · ')+'. '+(blocked?'Leave Studio open. Check local network access.':'Searching for missing printers.'));
    }
    const report=this.check?.snapshot(this.devices,!!this.stopDiscovery);
    const advice=!this.enabled?'Monitoring is off. Choose Start monitoring when ready.':
      !total?'Select printers in Settings to monitor them.':report.advice;
    const waiting=visible.filter(d=>d.status==='connected' &&
      (d.telemetry?.readingAt==null || now-d.telemetry.readingAt>90000)).length;
    add('Printer connections',!this.enabled||!total?'info':connected!==total?'warning':waiting?'info':'ok',
      !this.enabled?'Monitoring is off.':connected+' of '+total+' connected.'+(waiting?' Waiting for fresh readings from '+waiting+'.':''));
    const issue=checks.find(c=>c.status==='warning' && !['Discovery','Printer connections'].includes(c.label));
    return {ok:true,enabled:this.enabled,connected,total,checks,actions,advice:issue?.detail||advice};
  }

  // Internal evidence only. Never merge this into a dashboard or phone
  // snapshot. The review service projects its own allowlist of choices.
  printSnapshot(now=Date.now()) {
    const enabled=this.enabled && !this.studio.warning && !this.visibility.unreadable && !this.visibility.importFailed;
    const devices=enabled?this.devices.filter(d=>!d.hidden).map(d=>{
      const last=d.telemetry?.readingAt;
      const age=last==null?null:now-last;
      let connection=d.status;
      if(connection==='connected')connection=age===null?'waiting':age<0 || age>printFreshness?'stale':'live';
      const name=this.addresses.printerName(d.alias || d.discoveredName);
      return {id:d.row.id,model:d.row.model,
        name:name && !/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(name)?name:d.row.label,
        // If a previous connection reported a diameter, reconnecting must
        // never turn an unverified nozzle into a manual first-time check.
        ...(d.diameterSeen?{diameter:null}:{}),
        generation:d.printConnection,connection,age,
        ...(connection==='live'?d.telemetry.printSnapshot():{state:'unknown',slots:[]})};
    }):[];
    return {now,enabled,devices};
  }

  snapshot(owner=true,now=Date.now()) {
    const devices=this.devices.filter(d=>owner || !d.hidden).map(d=>{
      const data=d.telemetry?.snapshot(now);
      // A tablet clock may differ from the host. Compare times on the same PC.
      if(Number.isFinite(data?.nozzleAt))data.nozzleAge=Math.max(0,now-data.nozzleAt);
      // Roll links belong only to the owner. Shared screens show plain AMS data.
      if (!owner && data) {
        delete data.lifetimeHours;
        delete data.lifetimeAt;
        for(const unit of data.units||[])for(const slot of unit.slots)delete slot.tag;
      }
      const reading=d.telemetry?.readingAt;
      const age=reading == null? null : Math.max(0,now-reading);
      let connection=d.status;
      if(connection==='connected') connection=age===null?'waiting':age>90000?'stale':'live';
      if(data?.minutes!=null){
        const ageOfEstimate=now-d.telemetry.estimateAt;
        if(ageOfEstimate>125000) data.minutes=null;
        else data.estimateAt=d.telemetry.estimateAt;
      }
      // A fresh temperature is not proof of an old job's progress. Keep the
      // readings that are still arriving while clearing the job display.
      if(data && ['printing','preparing','unknown'].includes(data.state) &&
         d.telemetry.jobAt!==null && now-d.telemetry.jobAt>180000) {
        Object.assign(data,{state:'unknown',job:null,percent:null,minutes:null,layer:null,layers:null,estimateAt:null});
      }
      if(connection==='searching' && now-d.since>45000)connection='unseen';
      const lastMeter=owner && (connection!=='live' || data?.lifetimeAt==null) && latestMeter(d,data);
      return {
        id:d.row.id,model:d.row.model,name:d.alias || d.discoveredName || d.row.label,location:d.location,
        connection,age,reason:d.reason||'',
        ...(owner ? {hidden:d.hidden,manual:d.manual,alias:d.alias,original:d.discoveredName || d.row.label}:{}),
        ...(owner && !d.hidden ? {connectionHistory:this.history.snapshot(d),packetLoss:d.packetLoss??null} : {}),
        ...(owner && !d.hidden && !d.manual && d.status==='connected' && localIP(d.automatic)
          ? {foundIP:d.automatic,foundName:d.discoveredName} : {}),
        ...(lastMeter ? {lastMeter:{...lastMeter}} : {}),
        ...(connection==='live' ? data : {state:'unknown'})
      };
    });
    const warnings=[...this.alerts.values()];
    if(owner && this.visibility.unreadable)warnings.push('Could not read saved printer choices. Review the list in Settings, save changes, then start monitoring.');
    if(owner && this.visibility.importFailed)warnings.push('Hidden printers were restored from this browser. Print Circuit could not save those choices on this computer. Try Save changes in Settings.');
    if(owner && this.enabled && this.addresses.warning)warnings.push(this.addresses.warning);
    const state={owner,enabled:this.enabled,warning:this.studio.warning || warnings.join(' '), devices};
    if(owner && this.enabled)state.connectionCheck=this.check.snapshot(this.devices,!!this.stopDiscovery);
    return state;
  }
}
