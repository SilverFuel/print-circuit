import {isIPv4} from 'node:net';
import {discover, subscribe} from './lan.mjs';
import {Telemetry} from './telemetry.mjs';

export function localIP(ip) {
  if (typeof ip !== 'string' || !isIPv4(ip)) return false;
  const [a,b] = ip.split('.').map(Number);
  return a===10 || (a===192 && b===168) || (a===172 && b>=16 && b<32);
}

// A browser may miss an entire session between polls. Keep only the validated
// meter and its original receipt time, separate from each new live session.
function latestMeter(d,data) {
  if(data?.lifetimeAt>(d.lastMeter?.timestamp??0)) {
    return {reading:data.lifetimeHours,timestamp:data.lifetimeAt};
  }
  return d.lastMeter;
}

export class Monitor {
  constructor(studio,transport={discover,subscribe}) {
    this.studio = studio;
    this.transport=transport;
    this.devices=studio.rows.map(row=>({row, status:'saved', automatic:'', manual:'', alias:'', location:'', hidden:false, failures:0, discoveredName:''}));
    this.alerts=new Map();
    this.enabled=false;
  }

  start() {
    if (this.enabled || this.studio.warning) return;
    this.enabled=true;
    for(const d of this.devices) if(!d.hidden && d.status==='saved') this.connect(d);
    this.syncDiscovery();
  }

  // Release both ports for other apps once every visible printer is accounted
  // for. A dropped automatic connection starts discovery again.
  syncDiscovery() {
    if(!this.enabled || !this.devices.some(d=>!d.hidden && !d.manual && d.status!=='connected')) {
      this.stopDiscovery?.();
      this.stopDiscovery=null;
      this.alerts.clear();
      return;
    }
    if(this.stopDiscovery)return;
    this.stopDiscovery=this.transport.discover(({serial,ip,name})=>{
      const d=this.devices.find(p=>p.row.serial===serial);
      if(!this.enabled || !d || d.hidden || d.manual || !localIP(ip))return;
      if (d.status==='connected' || d.status==='connecting') return;
      d.announcedName=name;
      if (ip===d.automatic) return;
      d.automatic=ip;
      this.connect(d);
    },(msg,port)=>{
      if(msg)this.alerts.set(port,msg);
      else this.alerts.delete(port);
    });
  }

  disconnect(d) {
    clearTimeout(d.retry);
    d.stop?.();
    d.stop=null;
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
    const ip=d.manual || d.automatic;
    if(!ip) {d.status='searching';return;}
    const generation=d.generation;
    d.telemetry=new Telemetry(d.row.model);
    d.stop=this.transport.subscribe({
      serial:d.row.serial,ip,code:d.row.code,ca:this.studio.ca,
      onReport:(report,retained)=>{
        if(retained || d.generation!==generation || d.status==='disconnected')return;
        if(d.telemetry.ingest(report)) d.failures=0;
      },
      onStatus:(status,reason)=>{
        if(d.generation!==generation)return;
        d.status=status;
        d.reason=reason;
        d.since=Date.now();
        if(status==='connected' && ip===d.automatic && d.announcedName && !d.announcedName.includes(d.row.serial)) {
          d.discoveredName=d.announcedName;
        }
        if(status==='disconnected') {
          const delay=/refused|certificat/i.test(reason)?300000:Math.min(60000,3000*2**Math.min(5,d.failures++));
          d.retry=setTimeout(()=>this.connect(d),delay);
          d.retry.unref();
        }
        if(this.enabled && !d.manual && (status==='connected'||status==='disconnected'))this.syncDiscovery();
      }
    });
  }

  stop() {
    this.enabled=false;
    this.syncDiscovery();
    for (const d of this.devices) {
      this.disconnect(d);
      d.automatic='';
      d.failures=0;
    }
  }

  configure(changes) {
    if(!Array.isArray(changes) || changes.length>this.devices.length) throw Error('Invalid list');
    const clean=changes.map(({id,alias,manual,hidden,location})=>{
      const d=this.devices.find(p=>p.row.id===id);
      if(!d || typeof alias!=='string' || alias.length>48 || typeof manual!=='string' || (manual && !localIP(manual)) || typeof hidden!=='boolean') throw Error('Invalid printer');
      if(location===undefined)location=d.location;
      if(typeof location!=='string'||location.length>48||/[\p{Cc}\p{Cf}]/u.test(location))throw Error('Invalid location');
      return {d, alias:alias.trim(),manual,hidden,location:location.trim()};
    });
    for(const {d,alias,manual,hidden,location} of clean) {
      // Saving the verified address shouldn't discard a live partial report.
      const sameConnection=d.status==='connected' && (d.manual||d.automatic)===(manual||d.automatic);
      const changed=d.hidden!==hidden || (d.manual!==manual && !sameConnection);
      Object.assign(d,{alias,manual,hidden,location});
      if(changed) {d.failures=0;this.connect(d);}
    }
    this.syncDiscovery();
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
        ...(owner && !d.hidden && !d.manual && d.status==='connected' && localIP(d.automatic)
          ? {foundIP:d.automatic,foundName:d.discoveredName} : {}),
        ...(lastMeter ? {lastMeter:{...lastMeter}} : {}),
        ...(connection==='live' ? data : {state:'unknown'})
      };
    });
    return {owner,enabled:this.enabled,warning:this.studio.warning || [...this.alerts.values()].join(' '), devices};
  }
}
