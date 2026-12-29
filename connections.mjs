import {lstatSync,readFileSync} from 'node:fs';
import {writePrivate} from './addresses.mjs';

// Owner-only connection check. Keep counters for this monitoring session.
// Never use raw network messages, OS errors, user labels or addresses in a report.
const sources = new Map([
  ['direct', {label:'Direct reply', group:'rediscovered'}],
  ['2021', {label:'Announcement on UDP 2021', group:'rediscovered'}],
  ['1990', {label:'Announcement on UDP 1990', group:'rediscovered'}],
  ['saved', {label:'Remembered address', group:'saved'}],
  ['studio', {label:'Studio address', group:'studio'}],
  ['fixed', {label:'Fixed address', group:'fixed'}]
]);

export function failure(reason) {
  if (/certificate/i.test(reason)) return 'Identity check failed';
  if (/refused access/i.test(reason)) return 'Access refused';
  if (/refused the status/i.test(reason)) return 'Status access refused';
  if (/timed out/i.test(reason)) return 'Connection timed out';
  if (/could not reach/i.test(reason)) return 'Printer unreachable';
  if (/refused the connection/i.test(reason)) return 'Connection refused';
  if (/stopped responding/i.test(reason)) return 'Stopped responding';
  return 'Connection lost';
}

// Keep only timestamps and known descriptions. Never persist a raw reason,
// address, credential or printer name. A failed save cannot stop monitoring.
const outcomes=new Set(['Connected','Address changed','Identity check failed','Access refused',
  'Status access refused','Connection timed out','Printer unreachable','Connection refused',
  'Stopped responding','Connection lost']);
const time=value=>Number.isSafeInteger(value)&&value>0&&value<=8640000000000000?value:null;
export class ConnectionHistory {
  entries=new Map();
  unavailable=false;
  constructor(file,rows){
    this.file=file;
    if(!file || !rows.length)return;
    try{
      const info=lstatSync(file);
      if(!info.isFile()||info.size>1024*1024)throw Error('Invalid history');
      const saved=JSON.parse(readFileSync(file,'utf8'));
      for(const {id} of rows){
        const item=saved[id];
        if(!Array.isArray(item?.events))continue;
        const events=item.events.filter(e=>time(e?.at)&&outcomes.has(e.result)).slice(0,16)
          .map(({at,result,source,retries})=>({at,result,source:sources.has(source)?source:'',
            retries:Number.isSafeInteger(retries)&&retries>0?retries:0}));
        this.entries.set(id,{last:time(item.last),report:time(item.report),changed:time(item.changed),events});
      }
    }catch(error){
      if(error.code!=='ENOENT'){this.file=null;this.unavailable=true;}
    }
  }
  report(d){
    const item=this.entries.get(d.row.id);
    const at=time(d.telemetry?.readingAt);
    if(!item||!at||at<=item.report)return;
    item.report=at;
    this.dirty=true;
    // Update live timestamps in memory. Checkpoint the entire fleet together.
    if(at-(this.savedAt||0)>=300000)this.flush();
  }
  record(d,connected,ip){
    const id=d.row.id;
    const item=this.entries.get(id)??{last:null,changed:null,events:[]};
    const at=d.since;
    let result=failure(d.reason);
    if(connected){
      const moved=d.verifiedIP && d.verifiedIP!==ip;
      result=moved?'Address changed':'Connected';
      if(moved)item.changed=at;
      d.verifiedIP=ip;
      item.last=at;
    }
    const source=sources.has(d.connectionSource)?d.connectionSource:'';
    item.events.unshift({at,result,source,retries:d.retries||0});
    item.events.length=Math.min(16,item.events.length);
    this.entries.set(id,item);
    this.dirty=true;
    this.flush();
  }
  flush(){
    if(!this.file||!this.dirty)return;
    this.savedAt=Date.now();
    try{writePrivate(this.file,this.entries);this.unavailable=false;this.dirty=false;}
    catch{this.unavailable=true;}
  }
  snapshot(d){
    const {last,changed,report,events}=this.entries.get(d.row.id)??{last:null,changed:null,events:[]};
    return {last,changed,report:report??null,events:events.map(e=>({...e,source:sources.get(e.source)?.label||''})),
      retries:d.retries||0,next:d.nextRetry??null,unavailable:this.unavailable};
  }
}

function row(device, counts) {
  // parseStudio creates this label from the model table and an optional number.
  const label = device.row.label;
  const connected = device.status === 'connected';
  const source = sources.get(device.connectionSource);
  let state, detail = source?.label || 'Address found';
  if (connected) {
    counts[source?.group ?? 'other']++;
    state = 'Connected';
    if (device.telemetry?.readingAt == null) detail += ' · Waiting for a reading';
  } else if (device.status === 'disconnected') {
    state = failure(device.reason);
  } else if (device.status === 'connecting') {
    state = 'Connecting';
  } else {
    state = 'No address yet';
    detail = device.conflict ? 'Ignored a reply with conflicting addresses' :
      'No usable address from Studio or the network';
  }
  if (!connected && device.previousFailure && device.status !== 'disconnected') {
    detail += ' · Last attempt — ' + device.previousFailure;
  }
  return {label, state, detail, connected};
}

export class ConnectionCheck {
  ports = new Map();
  rounds = 0;
  sent = 0;
  denied = 0;
  failed = 0;
  adapter = 0;
  direct = 0;
  announcements = 0;
  unmatched = 0;
  outside = 0;
  rejected = 0;
  conflicts = 0;

  event(kind, key, status) {
    if (kind === 'port') this.ports.set(key, status);
    if (kind === 'round') {
      this.rounds++;
      this.adapter = 0;
    }
    if (['adapter','sent','denied','failed','outside','rejected'].includes(kind)) this[kind]++;
  }

  snapshot(devices, active) {
    // Count current connections once, independently of repeated network replies.
    const counts = {saved:0, rediscovered:0, studio:0, fixed:0, other:0};
    const rows = devices.filter(d => !d.hidden).map(d => row(d, counts)).sort((a,b) => a.connected - b.connected);
    const connected = rows.filter(r => r.connected).length;
    const title = connected + ' of ' + rows.length + ' connected';
    const lines = [];
    if (active) lines.push([2021,1990].map(p => 'UDP ' + p + ' ' + (this.ports.get(p) || 'starting')).join(' · '));
    if (this.rounds) {
      lines.push('Search rounds ' + this.rounds + ' · Requests sent ' + this.sent +
        ' · Blocked ' + this.denied + ' · Failed ' + this.failed);
    }
    if (this.rounds || this.announcements) {
      lines.push('Direct replies ' + this.direct + ' · Announcements ' + this.announcements +
        ' · Outside Studio list ' + this.unmatched);
    }
    if (this.rejected || this.outside) {
      lines.push('Ignored replies ' + this.rejected + ' (address conflicts ' + this.conflicts +
        ') · From another network ' + this.outside);
    }
    const missing = rows.some(r => r.state === 'No address yet');
    let advice;
    if (!rows.length) advice = 'Select the printers you want to monitor below.';
    else if (connected === rows.length) advice = 'All monitored printers are connected. Job details may arrive later.';
    else if (missing && this.rounds && !this.adapter) advice = 'No usable private network. Check your Wi-Fi or Ethernet connection.';
    else if (missing && (this.denied || [...this.ports.values()].includes('blocked'))) {
      advice = process.platform === 'darwin' ?
        'Check Print Circuit under System Settings → Privacy & Security → Local Network.' :
        'Check that Print Circuit can use your private network.';
    } else if (missing && this.failed && !this.sent) advice = 'Search requests could not go out. Check the network connection.';
    else if (missing) advice = 'Leave Studio open. Check that the missing printers are on the same network and Wi-Fi allows devices to reach each other.';
    else if (rows.some(r => r.state === 'Access refused')) advice = 'The printer answered. Check its saved access code in Studio.';
    else if (rows.some(r => r.state === 'Identity check failed')) advice = 'Check for an outdated fixed address. Print Circuit could not verify the printer.';
    else advice = 'Addresses found. Print Circuit will keep trying to connect.';
    return {title, counts, advice, lines, rows};
  }
}
