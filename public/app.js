'use strict';
const $=id=>document.getElementById(id);
const icons={
 auto:'<path d="M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5"/><rect x="7" y="8" width="10" height="8" rx="1"/>',
 trophy:'<path d="M7 4h10v4c0 5-2 7-5 7s-5-2-5-7V4Zm0 2H3v1a5 5 0 0 0 5 5m9-6h4v1a5 5 0 0 1-5 5M12 15v5m-5 0h10"/>',
 shop:'<path d="M4 6h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM8 6V3h8v3M2 11h20M8 10v3m8-3v3"/>',
 moon:'<path d="M20.7 14.5A9 9 0 0 1 9.5 3.3a9 9 0 1 0 11.2 11.2Z"/><path d="M17 3v6m-3-3h6"/>',
 pin:'<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.7"/>',
 move:'<path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4"/>',
 bell:'<path d="M6 9a6 6 0 0 1 12 0c0 5 2 5 2 8H4c0-3 2-3 2-8ZM10 21h4M12 2v1"/>',
 pause:'<path stroke-width="3" d="M8 5v14M16 5v14"/>',
 play:'<path fill="currentColor" d="M7 4v16l12-8Z"/>',
 grip:'<path stroke-width="3.2" d="M8 5h.01M8 12h.01M8 19h.01M16 5h.01M16 12h.01M16 19h.01"/>',
 wall:'<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M9 4v14m6-14v14M2 11h20"/>',
 grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
 list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2"/>',
 find:'<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
 down:'<path d="m6 9 6 6 6-6"/>',left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',
 arrow:'<path d="M20 12H4m7 7-7-7 7-7"/>',close:'<path d="M6 6l12 12M18 6 6 18"/>',
 sort:'<path d="M3 5h13M3 10h10M3 15h7m9-6v11l-4-4m4 4 3-4"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
 layer:'<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
 bed:'<path d="M2 15h20v4H2zM6 4c-4 4 3 4 0 8m6-8c-4 4 3 4 0 8m6-8c-4 4 3 4 0 8"/>',
 nozzle:'<path d="M6 3h12v4H6zM4 10h16v5H4zM8 15v2l4 4 4-4v-2M9 7v3m6-3v3"/>',
 chamber:'<path d="M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 10v7m6-12h2m-2 4h2"/>',
 droplet:'<path d="M12 2c-2 5-7 9-7 13a7 7 0 1 0 14 0c0-4-5-8-7-13Z"/>',
 cube:'<path d="m12 2 9 5v10l-9 5-9-5V7zm0 20V12m9-5-9 5-9-5m4.5-2.5 9 5"/>',
 done:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
 warn:'<path d="m10 4-8 14a2 2 0 0 0 2 3h16a2 2 0 0 0 2-3L14 4a2.3 2.3 0 0 0-4 0ZM12 9v5m0 3h.01"/>',
 wifi:'<path d="M2 8q10-9 20 0M5 12q7-7 14 0m-11 4q4-4 8 0m-4 4h.01"/>',
 off:'<path d="m3 3 18 18M2 8q2-2 4-2.2M11 4q6-1 11 4m-17 4q3-3 6-3m5 1 3 2M8 16q4-4 8 0m-4 4h.01"/>',
 expand:'<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
 shrink:'<path d="M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6"/>',
 gear:'<path d="M10 2h4l.7 2.5 2.2 1.3 2.6-.6 2 3.5-1.9 2v2.6l1.9 2-2 3.5-2.6-.6-2.2 1.3L14 22h-4l-.7-2.5-2.2-1.3-2.6.6-2-3.5 1.9-2v-2.6l-1.9-2 2-3.5 2.6.6 2.2-1.3Z"/><circle cx="12" cy="12" r="3.5"/>',
 screen:'<rect x="2" y="4" width="15" height="12" rx="2"/><path d="M6 20h7m-4-4v4"/><rect x="15" y="9" width="7" height="12" rx="1.5" fill="var(--bg)"/>',
 spool:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="m16 20 5 1"/>',
 cost:'<rect x="4" y="2" width="16" height="20" rx="3"/><path d="M8 7h8M8 12h.1m3.9 0h.1m3.9 0h.1M8 16h.1m3.9 0h.1m3.9 0h.1"/>',
 air:'<path d="M3 8h10a3 3 0 1 0-3-3M2 12h17a2 2 0 1 0-2-2M4 16h8a3 3 0 1 1-3 3"/>'
};
function ico(name,s=18){return '<svg aria-hidden="true" width="'+s+'" height="'+s+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>';}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const iconButton=(action,icon,title,extra='')=>'<button class="icon" data-do="'+action+'" title="'+esc(title)+'" aria-label="'+esc(title)+'" '+extra+'>'+ico(icon,20)+'</button>';
const action=(id,label,cls='')=>'<button class="btn '+cls+'" data-do="'+id+'">'+label+'</button>';
function update(el,html){if(el.source!==html){el.innerHTML=html;el.source=html;}}
function get(key){try{return localStorage.getItem('pr-'+key)}catch{return null}}
function save(key,v){try{localStorage.setItem('pr-'+key,v);return true;}catch{return false;}}
const views={auto:'Auto · Fit all printers',grid:'Grid view',list:'List view',wall:'Wall view · Fit to screen'};
let layout=['grid','wall','list'].includes(get('fit-layout'))?get('fit-layout'):'auto', filter='all', selection=null, actual=null, sample=location.protocol==='file:', lost=false, pairKey=sessionKey(), restoreScroll=0, lastFocus=null;
const fitted=()=>layout==='auto'||layout==='wall';
function setView(view){
  layout=view;
  save('fit-layout',view);
  scrollTo(0,0);
  render();
}
function sessionKey(){try{return sessionStorage.getItem('printroom-screen')||''}catch{return ''}}
const demo=sampleFleet();
let arranging=false,pausedTicker=get('ticker')==='paused',positions=new Map();
const customOrder=window.PrintroomOrder;
const alerts=window.PrintroomAlerts;
const notices=window.CircuitNotices;
const rules=()=>sample?notices.sample:notices.live;
const advisory=d=>notices.kind(d)==='advisory';
const urgent=d=>needs(d)&&!advisory(d)&&rules().allowed(d);
const oled=window.PrintCircuitOLED;
const motion=window.PrintCircuitMotion;
let hotends=new Map();
const dataset=()=>sample?demo:actual;
const visible=()=>dataset()?.devices.filter(d=>!d.hidden)??[];
const workshop=window.CircuitWorkshop;
function shopContext(id){
  if(!workshop||(!sample&&!actual?.owner))return;
  const devices=customOrder.sort(visible()).map(d=>lost&&!sample?{...d,connection:'lost',state:'unknown',units:[]}:d);
  if(id)devices.sort((a,b)=>Number(b.id===id)-Number(a.id===id));
  const ctx=workshop.context(devices,sample,esc,message);
  ctx.icon=ico;
  ctx.monitoring=sample||(!lost&&!!actual?.enabled);
  if(!sample&&actual?.owner){
    const instance=actual.instance;
    const active=()=>!sample&&!lost&&actual?.owner&&instance&&actual.instance===instance&&!pairKey;
    // Keep model IDs, names and searches out of URLs and browser history.
    // Never pass a paired-screen key, a filesystem path or a printer profile.
    ctx.library=window.CircuitModelSync.client({instance,active});
    workshop.attach(ctx,instance,actual.production,active);
  }
  if(!sample&&actual?.owner)ctx.check=async()=>{
    if(sample||!actual?.owner)throw Error('Open the owner dashboard.');
    const report=await api('diagnostics',{});
    await poll();
    return report;
  };
  return ctx;
}
function observeShop(){
  const ctx=shopContext();
  if(ctx)workshop.observe(ctx);
}
const shortTime=m=>m==null?'—':m===0?'<1m':(m>=60?Math.floor(m/60)+'h ':'')+(m%60?m%60+'m':'').trim();
const ageText=t=>t==null?'No report yet':t<10000?'Just now':t<60000?Math.floor(t/1000)+'s ago':shortTime(Math.floor(t/60000))+' ago';
const degree=v=>v==null?'—':Math.round(v)+'°';
const printerStatus=window.CircuitStatus;
const tones={printing:'green',paused:'amber',preparing:'blue',finished:'blue',failed:'red',stale:'amber',lost:'red'};
function key(d){return lost&&!sample?'lost':printerStatus.key(d);}
const category=d=>printerStatus.group(key(d));
const needs=d=>['paused','failed'].includes(key(d)) || (d.connection==='live' && d.fault && key(d)!=='lost');
const active=d=>['printing','preparing','paused'].includes(key(d));
const reporting=d=>d.connection==='live' && key(d)!=='lost';
const partial=d=>key(d)==='unknown'&&[d.percent,d.minutes,d.layer,d.job].some(v=>v!=null);
const nameOf=d=>d.model==='X1C'?'X1 Carbon':d.model;
const slotColor=s=>/^#[a-f\d]{6}$/i.test(s?.color)?s.color:'#666e79';
const slots=d=>reporting(d)?(d.units||[]).flatMap(u=>u.slots):[];
function statuses(d) {
  const k=key(d),flag=({printing:'go',preparing:'caution',paused:'caution',failed:'stop',finished:'check'})[k];
  const label=printerStatus.label(k),color=tones[k]||'muted';
  const linked='<span class="connection linked"><i></i>Connected</span>';
  if(category(d)==='unknown'){
    return '<span class="statuses uncertain" role="group" aria-label="'+label+'" title="'+label+'">'+linked+
      '<span class="statusJoin"> — </span><span class="status '+color+'">Job Unknown</span></span>';
  }
  const meter=k==='printing'&&d.percent!=null?'<span aria-hidden="true" class="miniTrack"><i style="width:'+d.percent+'%"></i></span>':'';
  const link=reporting(d)?linked:category(d)==='offline'?'<span class="connection"><i></i>No reply</span>':'';
  return '<span class="statuses"><span class="status '+color+' '+(flag||'')+(k==='paused'?' paused':'')+'">'+
    (flag?'<span aria-hidden="true" class="flag"></span>':'<i></i>')+label+meter+'</span>'+link+'</span>';
}
function alertReason(d) {
  const msg=String(d.faultDetail||d.fault||'').split(' · ').slice(d.faultDetail?.includes(' · ')?1:0).join(' · ');
  const brief=msg.split(/(?:[.!?]\s|, which )/)[0].replace(/[.!]$/,'');
  if(brief)return brief.length>92?brief.slice(0,89)+'…':brief;
  return d.state==='failed'?'Print failed':'Print paused';
}
function finishTime(d){
  if(key(d)!=='printing'||!Number.isFinite(d.minutes)||d.minutes<0)return Infinity;
  if(!sample&&(!Number.isFinite(d.estimateAt)||Date.now()-d.estimateAt>125000))return Infinity;
  return (d.estimateAt??Date.now())+d.minutes*60000;
}
function timeLabel(at){
  const t=new Date(at);
  const time=t.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  return t.toDateString()===new Date().toDateString()?time:t.toLocaleDateString([],{weekday:'short'})+' '+time;
}
function runningOrder(all){
  return all.map(d=>({d,at:finishTime(d)})).filter(x=>Number.isFinite(x.at)).sort((a,b)=>a.at-b.at);
}
function showOrder(){
  const order=runningOrder(visible());
  modal('Finish order','<div class="dialogBody"><p>Current estimates for prints in progress. Paused jobs and missing estimates stay off this list.</p>'+
    order.map(({d,at},i)=>'<button class="runningRow" data-open="'+d.id+'"><strong>'+String(i+1).padStart(2,'0')+'</strong><span><b>'+esc(d.name)+'</b><small>'+esc([d.location,d.job].filter(Boolean).join(' · '))+'</small></span><span>'+esc(timeLabel(at))+'<small>'+esc(shortTime(d.minutes))+' left</small></span></button>').join('')+'</div>'+
    (sample||actual?.owner?'<div class="dialogFoot">'+action('standings','View leaderboard','primary')+'</div>':''));
}
function finishBoard(all) {
  const order=runningOrder(all), leader=order[0];
  const title=d=>esc([d.name,d.location,d.job,shortTime(d.minutes)+' left'].filter(Boolean).join(' · '));
  const more=order.length>1?order.slice(1,10).map(({d,at},i)=>
    '<button class="chaser" data-open="'+d.id+'" title="'+title(d)+'"><i>'+String(i+2).padStart(2,'0')+'</i>'+
    '<strong>'+esc(d.name)+'</strong><time>'+esc(timeLabel(at))+'</time></button>').join('')+
    '<button data-do="runningOrder" class="orderLink" title="Finish order" aria-label="View all '+order.length+' finish estimates">'+ico('down',16)+'</button>':'';
  const flag='<span class="finishFlag" aria-hidden="true"></span><span class="nextLabel">Next finish</span>';
  const d=leader?.d;
  update($('finish'),d?'<button data-open="'+d.id+'" class="nextJob" title="'+title(d)+'">'+flag+
    '<b>'+esc(d.name)+'</b><span class="finishAt">'+esc(timeLabel(leader.at))+'</span><span class="finishLeft">'+esc(shortTime(d.minutes))+' left</span></button>'+more:
    '<div class="nextJob noEstimate">'+flag+'<b>No estimate yet</b></div>');
  motion?.leader($('finish'),d?.id);
  const running=all.filter(active).length,issues=activeAlerts();
  const counts=[[running,'active'],[all.filter(d=>category(d)==='unknown').length,'waiting for job details'],
    [all.filter(d=>category(d)==='offline').length,'offline'],
    [all.filter(d=>['searching','connecting'].includes(key(d))).length,'connecting']];
  const brief=lost&&!sample?'Reconnecting':!dataset().enabled?'Monitoring off':
    counts.filter(([n])=>n).map(([n,label])=>n+' '+label).join(' · ')||'No active prints';
  update($('floating'),'<b>'+esc(brief)+'</b>'+
    (d?'<span>Next · '+esc(d.name)+' · '+esc(timeLabel(leader.at))+'</span>':'')+
    (issues.length?'<span class="saverAlert">'+issues.length+' need attention</span>':'')+
    (sample?'<small>Sample data</small>':''));
}
function activeAlerts(){
  return visible().filter(d=>needs(d)&&rules().allowed(d)).sort((a,b)=>Number(b.state==='failed')-Number(a.state==='failed')||Number(b.state==='paused')-Number(a.state==='paused'));
}
function ticker(){
  const issues=activeAlerts();
  const prefs=rules().settings;
  const shown=issues.length>0&&(prefs.top||prefs.bottom);
  document.body.classList.toggle('hasRails',shown);
  document.body.classList.toggle('noTop',!prefs.top);
  document.body.classList.toggle('noBottom',!prefs.bottom);
  document.body.classList.toggle('quietMotion',!prefs.animate);
  document.body.classList.toggle('stillFlags',!prefs.flags);
  document.body.classList.toggle('noGlow',!prefs.glow);
  const headlines=issues.map(d=>'<span class="bulletin'+(d.state==='paused'||advisory(d)?' yellow':'')+'"><b>'+esc(d.name)+'</b>'+(d.location?'<span>'+esc(d.location)+'</span>':'')+
    '<em>'+(advisory(d)?'Printer notice · ':d.state==='failed'&&d.faultDetail?'Failed · ':'')+esc(alertReason(d))+'</em></span>').join('');
  for(const [i,rail] of [$('topRail'),$('bottomRail')].entries()){
    rail.hidden=!shown||!(i?prefs.bottom:prefs.top);
    rail.classList.toggle('advisories',issues.every(d=>advisory(d)||d.state==='paused'));
    if(rail.hidden){update(rail,'');continue;}
    const railText=issues.map(d=>[d.name,d.location,alertReason(d)].filter(Boolean).join(' · ')).join('   /   ');
    const line='<span class="crawl">'+headlines+'</span>';
    const html='<button data-do="issues" class="alertTag">'+ico('warn',15)+'<span>Alerts</span> '+issues.length+'</button>'+
      '<button data-do="issues" class="viewport" aria-label="'+esc(railText)+'"><span class="runner" aria-hidden="true">'+line.repeat(8)+'</span></button>'+
      '<span class="motion"></span>'+iconButton('dismissAll','close','Dismiss current alerts');
    if(rail.source!==html){
      update(rail,html);
      const run=rail.querySelector('.runner'),width=run.firstChild.offsetWidth;
      const duration=Math.max(12,width/42);
      run.style.animationDuration=duration+'s';
      run.style.animationDelay=-(i?duration*.5:0)+'s';
    }
    update(rail.querySelector('.motion'),iconButton('ticker',pausedTicker?'play':'pause',pausedTicker?'Resume alert scroll':'Pause alert scroll'));
  }
  document.body.classList.toggle('tickerStopped',pausedTicker);
}
function showIssues(){
  const issues=activeAlerts();
  if(!issues.length){$('modal').close();return;}
  modal('Printer alerts','<div class="dialogBody">'+issues.map(d=>'<div class="incidentRow"><button data-open="'+d.id+'" class="incident"><span><b>'+esc(d.name)+'</b> '+esc(d.location)+'</span><span>'+esc(alertReason(d))+'</span>'+ico('right')+'</button><button data-dismiss="'+d.id+'" class="btn" aria-label="Dismiss '+esc(d.name)+'">Dismiss</button></div>').join('')+'</div><div class="dialogFoot">'+action('desktop','Alert settings','link')+action('dismissAll','Dismiss all')+'</div>');
}
// Standalone source checkouts have no artwork from the local Studio install.
const missingImages=new Set();
document.addEventListener('error',ev=>{
  const img=ev.target;
  if(!img.matches?.('img.machine')||img.getAttribute('src')==='printer.svg')return;
  missingImages.add(img.getAttribute('src'));
  img.src='printer.svg';
},true);
function printImage(d) {
  if(d.model==='Printer')return ico('cube',55);
  const model=d.model.replaceAll(' ','-');
  const path='images/'+model+'.png';
  return '<img class="machine" draggable="false" src="'+(missingImages.has(path)?'printer.svg':esc(path))+'" alt="">';
}
function getHint(d) {
  const k=key(d);
  return ({unknown:'Waiting for job details',saved:'Monitoring is off',waiting:'Waiting for the first update',
    searching:'Looking for this printer',connecting:'Checking the connection',stale:'Last update · '+ageText(d.age),
    disconnected:d.reason||'Check power and Wi-Fi',unseen:'Check power and Wi-Fi',lost:'Waiting for the dashboard',
    idle:'No active print',finished:'Print complete',preparing:'Getting started',failed:'Check Bambu Handy',paused:'Check Bambu Handy'})[k]||'Waiting for job details';
}
function explanation(d){
  const k=key(d);
  if(k==='idle')return 'New jobs appear here automatically.';
  if(k==='stale')return 'The printer is connected. Its last update is too old to show what it’s doing now.';
  if(category(d)==='unknown')return 'The printer is connected. We don’t know yet if it’s printing. This page updates automatically.';
  if(category(d)==='offline')return 'Print Circuit can’t reach this printer. Make sure it’s on and connected to your network.';
  if(k==='saved')return 'Start monitoring to see temperatures and print progress.';
  if(k==='lost')return 'This screen lost touch with Print Circuit. It will reconnect automatically.';
  return 'Print Circuit will show the printer here as soon as it connects.';
}
function matches(d,f){
  const k=key(d);
  return f==='all'||(f==='attention'?needs(d):f==='printing'?['printing','preparing'].includes(k):
    f==='connecting'?['searching','connecting'].includes(k):category(d)===f);
}
function searched(){
  const query=$('search').value.trim();
  const all=customOrder.sort(visible());
  return query?all.filter(d=>window.CircuitSearch.matches(lost&&!sample?{...d,connection:'lost'}:d,query)):all;
}
function sorted(results=searched()){
  const order=$('order').value;
  const arr=results.filter(d=>matches(d,filter));
  const rank=d=>needs(d)?0:active(d)?1:category(d)==='unknown'?3:reporting(d)?2:category(d)==='offline'?5:4;
  const eta=finishTime;
  return arr.sort((a,b)=>order==='status'?rank(a)-rank(b):order==='soon'?eta(a)-eta(b):['name','model'].includes(order)?a[order].localeCompare(b[order],undefined,{numeric:true}):0);
}
const part=(icon,txt,cls='')=>'<span class="part '+cls+'">'+ico(icon,16)+txt+'</span>';
function filamentStrip(d) {
  const all=slots(d),shown=all.slice(0,9), live=all.find(s=>s.active);
  if(!all.length)return '';
  if(live&&!shown.includes(live))shown[8]=live;
  const swatches=shown.map((s,i)=>{
    const fill=slotColor(s), n=Number(s.number)||i+1;
    const title='Slot '+n+' · '+(s.empty?'Empty':s.material||'Unknown')+(s.active?' · Active':'')+(s.remaining!=null?' · '+s.remaining+'%':'');
    const [r,g,b]=fill.slice(1).match(/../g).map(v=>parseInt(v,16));
    const ink=!s.empty&&s.color&&r*.3+g*.59+b*.11>148?'#101417':'#fff';
    return '<i class="'+(s.empty?'empty':!s.color?'unset':'')+(s.active?' using':'')+'" title="'+esc(title)+'" aria-label="'+esc(title)+'" style="--fil:'+fill+';--ink-slot:'+ink+'"><span>'+n+'</span></i>';
  });
  return '<span class="filaments" aria-label="'+all.length+' filament slots">'+swatches.join('')+(all.length>9?'<small>+'+(all.length-9)+'</small>':'')+'</span>';
}
function progress(d){
  const mode=d.percent==null?'pending':key(d)==='printing'?'flow':'';
  return '<span class="track '+mode+'" aria-hidden="true"><i style="width:'+(d.percent??0)+'%"></i></span>';
}
function metric(d) {
  const k=key(d),job=active(d)||k==='finished'||k==='failed'||partial(d);
  const pct=job&&d.percent!=null?'<strong>'+Math.round(d.percent)+'<em>%</em></strong>':'';
  const main=pct||'<strong class="text">'+esc(({idle:'Standby',finished:'Complete',paused:'Paused',failed:'Stopped',preparing:'Preparing',printing:'Printing',unknown:'Listening',stale:'Update overdue',waiting:'Waiting',saved:'Saved',searching:'Searching',connecting:'Connecting',lost:'Reconnecting'})[k]||'No signal')+'</strong>';
  const layer=job&&d.layer!=null?part('layer','Layer '+d.layer+(d.layers!=null?' / '+d.layers:'')):'';
  let sub=job&&d.minutes!=null&&k!=='finished'&&k!=='failed'?part('clock',esc(shortTime(d.minutes))+' left','lefttime'):k==='finished'?part('done','Print complete','done'):'';
  if (!sub&&!layer && !d.fault) sub='<span class="hint">'+esc(getHint(d))+'</span>';
  if(needs(d)){
    const reason=esc(alertReason(d));
    const guide=!arranging&&window.CircuitHelp?.repairAttrs(d.model,[d.fault,d.faultDetail].join(' '));
    const label=reason+(guide?' · Open Bambu help in a new tab':'');
    sub='<'+(guide?'a '+guide+' aria-label="'+label+'"':'span')+' class="part reason '+(advisory(d)?'advice':'issue')+'" title="'+label+'">'+
      ico('warn',15)+'<span>'+reason+'</span>'+(guide?'</a>':'</span>');
  }
  const name=job?d.job||'Job name pending':'';
  return '<span class="metric">'+main+sub+layer+'</span><span class="job" title="'+esc(name)+'">'+
    (name?part('cube',esc(name),'filename'):'')+'</span>'+(job?progress(d):'<span class="track off"></span>');
}
function card(d) {
  const k=key(d), tone=tones[k]||'muted';
  let footer='';
  if(reporting(d)){
    if(d.nozzle?.current!=null)footer+=nozzleBadge(d);
    if(d.bed?.current!=null)footer+=part('bed',degree(d.bed.current),'warm');
    if(!footer)footer=part('wifi','Receiving updates');
    footer+=filamentStrip(d);
  }else if(k==='saved')footer=part('off','Monitoring off');
  else footer=part(['waiting','stale','searching','connecting'].includes(k)?'wifi':'off',d.age==null?'No update yet':'Last update · '+ageText(d.age));
  const number=String(positions.get(d.id)).padStart(2,'0');
  const badge='<span class="place'+(arranging?' dragHandle':'')+'">'+(arranging?ico('grip'): '')+number+'</span>';
  const place=d.location?'<span class="placeName" title="'+esc(d.location)+'">'+ico('pin',13)+esc(d.location)+'</span>':'';
  // A repair link and the printer button must be separate keyboard targets.
  // In Arrange the whole tile is one movable button, including its warning.
  const outer=arranging?'button':'div',identity=arranging?'span':'button';
  return '<'+outer+' class="card '+tone+(urgent(d)?' flagged':'')+(!rules().allowed(d)?' calm':'')+'" data-id="'+d.id+'">'+edge(d)+badge+'<'+identity+' class="identity"><b>'+esc(d.name)+'</b><span>Bambu Lab '+esc(nameOf(d))+'</span></'+identity+'>'+
    statuses(d)+'<span class="photo">'+printImage(d)+'</span>'+metric(d)+'<span class="foot">'+footer+'</span>'+place+'</'+outer+'>';
}
function edge(d){
  return urgent(d)?'<svg aria-hidden="true" class="issueEdge" width="100%" height="100%"><rect width="100%" height="100%" rx="13" pathLength="100"/></svg>':'';
}

// Choose whole rows using the space left after the header, controls and alert rails.
// Keep printer order stable. If photos no longer fit, prefer a shorter text layout.
function tileSize(n,w,h,compact){
  const gap=compact?5:10, minWidth=compact?142:220;
  let best={score:-Infinity};
  for(let cols=1;cols<=Math.min(n,Math.max(1,Math.floor((w+gap)/(minWidth+gap))));cols++){
    const rows=Math.ceil(n/cols),cw=(w+gap)/cols-gap,ch=Math.max(1,(h+gap)/rows-gap);
    const ratio=compact?2.65:1.54;
    const score=Math.min(cw/ratio,ch)-Math.abs(cw/ch-ratio)*5-(rows*cols-n)*3;
    if(score>best.score)best={cols,cw,ch,score};
  }
  return best;
}
function fitWall(){
  const fleet=$('fleet');
  if(!fitted()||!fleet||$('overview').hidden||!fleet.children.length||fleet.querySelector('.blank'))return;
  const zoom=parseFloat(getComputedStyle(document.documentElement).zoom)||1;
  const w=fleet.clientWidth,h=(innerHeight-fleet.getBoundingClientRect().top-scrollY-$('bottomRail').getBoundingClientRect().height)/zoom-10;
  const n=fleet.children.length;
  let size=tileSize(n,w,h,false);
  const compact=size.ch<136;
  if(compact)size=tileSize(n,w,h,true);
  const floor=compact?44:134;
  const height=Math.min(390,Math.max(floor,Math.floor(size.ch)));
  fleet.style.setProperty('--cols',size.cols);
  fleet.style.setProperty('--height',height+'px');
  fleet.classList.toggle('short',height<(innerWidth>=1800?296:252));
  fleet.classList.toggle('tiny',height<170);
  fleet.classList.toggle('compact',compact);
  fleet.classList.toggle('micro',compact&&(height<77||size.cw<206));
  fleet.classList.toggle('narrow',compact&&size.cw<206);
  fleet.classList.toggle('roomy',!compact&&height>=182&&size.cw>=220);
}
function renderOverview(){
  const all=customOrder.sort(visible());
  positions=new Map(all.map((d,i)=>[d.id,i+1]));
  $('arrange').disabled=all.length<2;
  $('arrangeBar').hidden=!arranging;
  const categories=[['all','All printers',''],['printing','Printing','green'],['attention','Attention','amber'],['finished','Finished','blue'],['idle','Idle','muted'],['unknown','Job unknown','mint'],['offline','Offline','muted']];
  for(const id of ['connecting','saved','lost']){
    if(filter===id||all.some(d=>matches(d,id)))categories.push([id,printerStatus.label(id),'muted']);
  }
  const results=searched();
  const options=[];
  update($('filters'),categories.map(([id,title,c])=>{
    const n=results.filter(d=>matches(d,id)).length;
    options.push('<option value="'+id+'">'+title+' ('+n+')</option>');
    return '<button class="filter '+c+'" data-filter="'+id+'" aria-pressed="'+(filter===id)+'">'+(c?'<i></i>':'')+title+' <span>'+n+'</span></button>';
  }).join(''));
  update($('statusFilter'),options.join(''));
  $('statusFilter').value=filter;
  update($('layout'),Object.entries(views).map(([a,label])=>iconButton(a,a,label,'aria-pressed="'+(layout===a)+'"')).join(''));
  const fleet=$('fleet'),arr=sorted(results);
  if(arranging&&fleet.querySelector('.dragging'))return;
  if(!fleet.classList.contains(layout)||fleet.classList.contains('auto')!==(layout==='auto'))fleet.className=layout==='auto'?'auto wall':layout;
  if(!sample&&actual?.owner&&!actual.devices.length){
    update(fleet,'<div class="blank setup"><img src="mark.svg" alt="" width="44" height="44"><h2>Connect your first printer</h2>'+
      '<p>Open the <b>Device</b> tab in Bambu Studio on this computer. Once you see your printers there, come back and select <b>Check again</b>.</p>'+
      '<div>'+action('recheck','Check again','primary')+action('diagnostics','Diagnostics')+action('remote','Private access')+action('preview','Try the sample room')+'</div>'+
      '<a href="https://bambulab.com/en/download/studio" target="_blank" rel="noopener noreferrer">Get Bambu Studio ↗</a></div>');
    return;
  }
  if(!arr.length) {
    const widen=filter!=='all'&&results.length;
    const help=widen?action('allResults','Show all matches ('+results.length+')'):'<p>Try a name, part of a job, a material or a status like “paused”.</p>'+action('reset','Clear filters');
    update(fleet,'<div class="blank">'+ico('find',25)+'<h2>'+(all.length?widen?'No matches in this tab':'No matching printers':'No printers to display')+'</h2>'+(all.length?help:actual?.owner?action('settings','Manage printers'):'')+'</div>');return;
  }
  fleet.source=null;
  // Reuse tiles, preserving keyboard focus, loaded artwork and scroll position.
  const keep=new Map([...fleet.children].map(el=>[el.dataset.id,el]));
  const moved=motion?.positions(fleet,arr);
  for(const [index,d] of arr.entries()){
    let tile=keep.get(d.id);keep.delete(d.id);
    const html=card(d);
    if(!tile||tile.html!==html) {
      const template=document.createElement('template');template.innerHTML=html;
      const el=template.content.firstChild;
      if(tile&&tile.tagName!==el.tagName){
        tile.replaceWith(el);
        tile=el;
      }else if(tile){
        const focus=tile.contains(document.activeElement)?document.activeElement:null;
        tile.className=el.className;
        const resume=motion?.retain(tile,el);
        tile.replaceChildren(...el.childNodes);resume?.();
        if(focus&&focus!==tile){
          const guide=focus.matches('a')&&tile.querySelector('a.reason');
          (guide||tile.querySelector('button.identity'))?.focus({preventScroll:true});
        }
      }else tile=el;
      tile.html=html;
    }
    if(fleet.children[index]!==tile)fleet.insertBefore(tile,fleet.children[index]||null);
    motion?.reading(tile,d.id,key(d),d.percent);
  }
  keep.forEach(el=>el.remove());
  fitWall();
  moved?.();
}
function ams(unit,index,d,ctx) {
  const hum=(unit.zones||[]).filter(z=>z.humidity!=null).map(z=>esc(z.name)+' '+z.humidity+'%');
  if(unit.humidity!=null&&!hum.length)hum.push(unit.humidity+'%');
  if(unit.temperature!=null)hum.push(degree(unit.temperature)+'C');
  const count=unit.slots.length;
  return '<section class="panel ams '+(count===1?'single':'')+'"><div class="row"><h3>'+ico('spool',21)+esc(unit.name)+'</h3>'+(hum.length?part('droplet',hum.join(' · '),'humidity'):'')+'</div><div class="trays '+(count===9?'nine':'')+'" style="--count:'+Math.max(count,1)+'">'+unit.slots.map(s=>{
    const roll=ctx&&window.CircuitSupplies?.lookup(d.id,index,s,ctx);
    const mat=s.empty?'Empty':roll?.material||s.material||'Unknown';
    const qty=roll?esc(roll.grams)+' g':s.remaining!=null&&!s.empty?s.remaining+'%':'';
    return '<div class="tray '+(s.active?'selected':'')+'"><span class="number">'+s.number+'</span><span class="reel '+(!roll&&!s.color?'blank-reel':'')+'" style="--fil:'+slotColor(roll||s)+'"></span><b>'+esc(mat)+'</b><small>'+(s.active?'Active ': '')+qty+'</small>'+(roll?'<span class="rollLabel" title="'+esc(roll.brand)+'">'+esc(roll.brand)+'</span>':'')+'</div>';
  }).join('')+'</div></section>';
}
function nozzleBadge(d){
  const r=hotends.get(d.id);
  if(!r)return part('nozzle',degree(d.nozzle.current),'hot');
  const summary=[r.material,degree(r.current)+'C',r.label,r.hasRange?'AMS '+r.min+'–'+r.max+'°C':'',r.target>0?'Target '+degree(r.target)+'C':''].filter(Boolean).join(' · ');
  return '<span class="part hot thermal '+r.tone+'" title="'+esc(summary)+'" aria-label="'+esc(summary)+'">'+ico('nozzle',16)+
    (r.fresh?'':'Last ')+degree(r.current)+'<b>'+r.symbol+'</b><span>'+esc([r.material,r.fresh?r.label:''].filter(Boolean).join(' · '))+'</span></span>';
}
function nozzlePanel(d){
  const r=hotends.get(d.id);
  if(!r||(!active(d)&&!r.material))return '';
  const words=[r.material||'Filament unknown',r.hasRange?'AMS range '+r.min+'–'+r.max+'°C':'No AMS range reported'];
  const delta=Math.round((r.current-r.target)*10)/10;
  const target=r.fresh&&r.target>0?(delta===0?'At target':Math.abs(delta)+'° '+(delta<0?'below':'above')+' target'):'';
  const average=r.average!=null?(sample?'Sample average':'5 min avg')+' '+r.average.toFixed(1)+'°C'+(r.count?' · '+r.count+' readings':''):'';
  const stamp=sample?'Sample data':Number.isFinite(r.age)?ageText(r.age):'Time unknown';
  const markers=r.fresh&&r.hasRange?temperatureGauge(r):'';
  const reading=Number.isFinite(r.current)?degree(r.current)+'C':'—';
  return '<section class="nozzlePanel thermal '+r.tone+'"><div class="nozzleLine"><b>'+ico('nozzle',17)+' Hotend · '+esc(reading)+'</b>'+
    '<strong>'+esc([r.symbol,r.label||target].filter(Boolean).join(' '))+'</strong></div><div>'+esc(words.join(' · '))+'</div>'+markers+
    '<div class="nozzleLine"><span>'+esc([r.label?target:'',average].filter(Boolean).join(' · '))+'</span><small>'+esc(stamp)+'</small></div></section>';
}
function temperatureGauge(r){
  const low=Math.min(r.min,r.current,r.target>0?r.target:r.min)-10;
  const high=Math.max(r.max,r.current,r.target||0)+10;
  const pos=t=>100*(t-low)/(high-low)+'%';
  return '<div class="heatScale" aria-hidden="true" style="--from:'+pos(r.min)+';--to:'+pos(r.max)+';--current:'+pos(r.current)+'">'+
    (r.target>0?'<i title="Target" style="left:'+pos(r.target)+'"></i>':'')+'</div>';
}
function heat(d,id,label) {
  const h=reporting(d)?d[id]:null;
  if(id==='nozzle'&&h?.current!=null&&hotends.get(d.id)?.fresh===false)label='Last '+label.toLowerCase();
  if(id==='chamber'&&h?.current==null)return '';
  return '<div class="heat">'+ico(id,22)+'<div><span>'+label+'</span><b>'+degree(h?.current)+(h?.target>0?'<small> / '+degree(h.target)+'</small>':'')+'</b></div></div>';
}
function warningPanel(d,ctx){
  if(!needs(d))return '';
  const entries=d.issues?.length?d.issues:[{label:d.fault||printerStatus.label(key(d)),detail:d.faultDetail||''}];
  return '<div class="warning '+(advisory(d)?'advice':'')+'">'+ico('warn',22)+'<div class="warningList">'+entries.map(issue=>{
    const label=issue.label;
    const message=issue.detail?.startsWith(label+' · ')?issue.detail.slice(label.length+3):issue.detail;
    const action=ctx?window.CircuitCare?.button(ctx,d,issue)||'':'';
    return '<div class="warningItem"><b>'+(advisory(d)?'Printer notice · ':'')+esc(label)+'</b>'+
      (message!==label?'<p>'+esc(message||'Check this printer in Bambu Handy or Bambu Studio.')+'</p>':'')+
      '<div class="fixLinks">'+(window.CircuitHelp?.repair(d.model,label+' '+issue.detail)||'')+action+'</div></div>';
  }).join('')+(window.CircuitHelp?.learn()||'')+'</div></div>';
}
function renderDetail(d) {
  const ctx=shopContext(d.id);
  const recorded=ctx&&window.CircuitRecords?.hours(d.id,ctx);
  const meter=recorded??(reporting(d)?d.lifetimeHours:null);
  const fans=reporting(d)?Object.entries(d.fans||{}).map(([label,level])=>part('air',esc(label)+' '+esc(level)+'/15')).join(''):'';
  const extra=ctx?'<section class="detailExtras"><div class="meter"><b>'+(meter==null?'Waiting for printer hours':esc(meter)+' print hours')+'</b><small>'+(meter==null?'No total reported yet':'Last meter reading')+'</small></div><div class="detailFans">'+fans+'</div>'+action('rolls','Filament')+action('service','Service')+'</section>':'';
  const k=key(d), valid=reporting(d), job=active(d)||['finished','failed'].includes(k)||partial(d);
  const inUse=slots(d).find(s=>s.active);
  const num=(label,value)=>'<div><span>'+label+'</span><b>'+value+'</b></div>';
  const when=Number.isFinite(finishTime(d))?timeLabel(finishTime(d)):null;
  const jobPanel=job?'<div class="jobname">'+ico('cube',20)+esc(d.job||'Job name pending')+'</div><div class="bigPct"><strong>'+(d.percent!=null?Math.round(d.percent)+'<em>%</em>':'—')+'</strong>'+
    ((active(d)||partial(d))&&d.minutes!=null?part('clock',esc(shortTime(d.minutes))+' left'):k==='finished'?part('done','Print complete'):'')+'</div>'+progress(d)+
    '<div class="numbers">'+num('Layer',d.layer!=null?d.layer+(d.layers!=null?' / '+d.layers:''):'—')+num('Est. finish',when||'—')+num('Speed',esc(d.speed||'—'))+'</div>':
    '<div class="nojob">'+ico(category(d)==='unknown'?'wifi':valid?'cube':'off',34)+'<h2>'+esc(getHint(d))+'</h2><p>'+esc(explanation(d))+'</p></div>';
  const detail='<div class="backrow">'+action('back',ico('arrow')+'All printers','link')+'<div>'+iconButton('prev','left','Previous printer')+iconButton('next','right','Next printer')+'</div></div>'+
   '<div class="detailHead"><div><h1>'+esc(d.name)+'</h1><p>Bambu Lab '+esc(nameOf(d))+' · '+(sample?'Sample data':valid?'Last reading · '+ageText(d.age):esc(getHint(d)))+'</p>'+
   (actual?.owner&&!sample?action('location',ico('pin',15)+esc(d.location||'Add location'),'link locationBtn'):d.location?part('pin',esc(d.location)):'')+
   '</div>'+statuses(d)+'</div>'+
   warningPanel(d,ctx)+
   (partial(d)?'<div class="partialNote">'+ico('wifi')+'The printer is connected. It sent some details, but we don’t know if it’s printing now.</div>':'')+
   '<div class="detailGrid '+(tones[k]||'muted')+'"><section class="panel scene"><div class="photo">'+printImage(d)+'</div><div class="heats">'+heat(d,'nozzle','Nozzle'+(d.tool?' · '+esc(d.tool):''))+heat(d,'bed','Bed')+heat(d,'chamber','Chamber')+'</div></section>'+
   '<section class="panel jobPanel">'+edge(d)+'<h3>Print status</h3>'+jobPanel+nozzlePanel(d)+
   (valid&&inUse?'<div class="activeFil"><span>Active filament</span><b><i style="--fil:'+slotColor(inUse)+'"></i>'+esc((d.units||[]).find(u=>u.slots.includes(inUse)).name)+' · Slot '+inUse.number+' · '+esc(inUse.material||'Unknown')+'</b></div>':'')+'</section></div>'+
   extra+(valid&&d.units?.length?'<div class="allams">'+d.units.map((u,i)=>ams(u,i,d,ctx)).join('')+'</div>':'')+
   (ctx&&valid&&d.units?.length?window.CircuitStore?.deals?.()||'':'')+
   (ctx&&window.CircuitRecords?window.CircuitRecords.chart(d.id,ctx):'');
  const focused=$('detail').contains(document.activeElement)?document.activeElement?.dataset.do:null;
  const pane=$('detail');
  pane.classList.toggle('calm',!rules().allowed(d));
  if(pane.source!==detail){
    const template=document.createElement('template');
    template.innerHTML=detail;
    const resume=pane.dataset.printer===d.id?motion?.retain(pane,template.content):null;
    pane.replaceChildren(template.content);resume?.();
    pane.source=detail;
  }
  motion?.reading(pane,d.id,k,d.percent);
  if(focused)$('detail').querySelector('[data-do="'+focused+'"]')?.focus({preventScroll:true});
}
function render(){
  const data=dataset();
  if(!data)return;
  const all=visible(), live=all.filter(printerStatus.connected).length;
  hotends=window.CircuitHeat?.observe(lost&&!sample?[]:all,sample)||new Map();
  rules().observe(all);
  const pick=all.find(d=>d.id===selection);
  const owner=actual?.owner;
  const online=sample?'Sample data':lost?'Reconnecting':!data.enabled?'Monitoring off':live+' / '+all.length+' connected';
  finishBoard(all);
  const ranks=$('leaders'),ctx=shopContext();
  ranks.hidden=!ctx||!!pick||arranging;
  if(!ranks.hidden)update(ranks,'<button data-do="standings" class="rankBar"><span class="rankTitle">'+ico('trophy',17)+'Leaderboard</span>'+
    (window.CircuitRecords?.leaders(ctx)||'')+'<span class="rankLog">Failure log '+ico('right',15)+'</span></button>');
  ticker();
  const signal='<span class="signal '+(sample||lost?'amber':live?'green':'muted')+'"><i></i>'+online+'</span>';
  const report=connectionReport(), sources=addressSummary(report);
  const hint='Check printer connections'+(sources?' · '+sources:'');
  update($('signal'),report?'<button data-do="connections" title="'+esc(hint)+'" aria-label="'+online+' · '+esc(hint)+'">'+signal+
    (sources?'<small>'+esc(addressSummary(report,true))+'</small>':'')+'</button>':signal);
  updateConnections();
  const canExpand=document.fullscreenEnabled;
  update($('tools'),(sample&&owner?action('real','Exit preview','primary'):!sample&&owner&&!data.enabled&&data.devices.length?action('start','Start monitoring','primary'):'')+
    (!ranks.hidden?iconButton('standings','trophy','Leaderboard and failure log'):'')+
    ((sample||owner)&&workshop?'<button class="btn openShop" data-do="workshop" aria-label="Workshop" title="Workshop">'+ico('shop',19)+'<span>Workshop</span></button>':'')+
    (!pick?iconButton('display','moon','TV and OLED settings'):'')+
    iconButton('desktop','bell',rules().settings.enabled?'Alert settings':'Alert settings · Muted','aria-pressed="'+(!sample&&owner&&alerts.enabled()&&rules().settings.enabled)+'"')+
    (owner&&!sample&&data.enabled?iconButton('share','screen','Open on another screen'):'')+
    (canExpand?iconButton('full',document.fullscreenElement?'shrink':'expand',document.fullscreenElement?'Exit full screen':'Full screen'):'')+
    (owner&&!sample?iconButton('settings','gear','Settings'):sample&&!owner?iconButton('about','gear','About this preview'):''));
  const msg=lost&&!sample?'Lost connection to Print Circuit. Check that the app is running on your computer.':data.warning;
  update($('notice'),msg?'<div class="warning">'+ico('warn')+esc(msg)+'</div>':'');
  $('pair').hidden=true;
  $('overview').hidden=!!pick;
  $('detail').hidden=!pick;
  document.body.classList.toggle('wallmode',fitted()&&!pick);
  document.body.classList.toggle('autoFit',layout==='auto'&&!pick);
  update($('projectSupport'),!arranging&&(pick||!fitted())&&ctx?window.CircuitStore?.footer(ctx)||'':'');
  oled?.observe(all,fitted()&&!pick&&!arranging,!!data.enabled&&(!lost||sample));
  if(pick)renderDetail(pick);else {
    $('detail').removeAttribute('data-printer');
    renderOverview();
  }
  document.title=(pick?pick.name+' · ':'')+(sample?'Sample room · ':'')+'Print Circuit';
}
function select(id,push=true){
  if(arranging)finishArrange();
  if(!selection&&id){restoreScroll=scrollY;lastFocus=id;}
  selection=id;
  if(push){
    const url=id?'#printer-'+id:location.pathname+location.search;
    if(id&&!location.hash)history.pushState({detail:true},'',url);
    else history.replaceState({detail:!!id},'',url);
  }
  render();scrollTo(0,id?0:restoreScroll);
  if(!id&&lastFocus)document.querySelector('[data-id="'+lastFocus+'"] button.identity')?.focus({preventScroll:true});
  if(id)$('detail').querySelector('button')?.focus({preventScroll:true});
}
function previousNext(step){
  const list=sorted().some(d=>d.id===selection)?sorted():visible();
  const at=list.findIndex(d=>d.id===selection);
  if(list.length)select(list[(at+step+list.length)%list.length].id);
}
function reset(){filter='all';$('search').value='';render();}
function back(){if(history.state?.detail&&history.length>1)history.back();else select(null);}
history.scrollRestoration='manual';
function hash(){return location.hash.match(/^#printer-([a-z0-9]+)$/)?.[1]||null;}
addEventListener('popstate',()=>select(hash(),false));
function message(text){
  $('toast').textContent=text;$('toast').hidden=false;clearTimeout(message.t);
  message.t=setTimeout(()=>$('toast').hidden=true,4300);
}
function modal(title,body){
  $('modal').innerHTML='<div class="dialogHead"><h2 id="modalTitle">'+title+'</h2>'+iconButton('close','close','Close')+'</div>'+body+'<p role="alert" id="dialogError"></p>';
  if(!$('modal').open)$('modal').showModal();
}
function aboutLinks(){
  const body=$('modal').querySelector('.dialogBody');
  body.insertAdjacentHTML('beforeend','<p class="usageTerms">Free for personal, noncommercial use. Businesses and organizations need a paid license before use. '+
    '<a href="https://chamferworks.com/#faq" target="_blank" rel="noopener noreferrer">Request a quote ↗</a> · '+
    '<a href="https://github.com/SilverFuel/print-circuit/blob/main/LICENSE.md" target="_blank" rel="noopener noreferrer">Read the license ↗</a></p>');
  window.CircuitStore?.append(body,shopContext());
  body.insertAdjacentHTML('beforeend','<p class="makerCredit">Print Circuit · Made by <a href="https://chamferworks.com/" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Chamferworks ↗</a></p>');
}
function connectionReport(){
  return !sample&&!lost&&actual?.owner&&actual.enabled?actual.connectionCheck:null;
}
function addressSummary(report,compact=false){
  if(!report?.counts)return '';
  const {saved,rediscovered,studio,fixed,other}=report.counts;
  const parts=[saved+' saved IP'+(saved===1?'':'s'),rediscovered+' rediscovered'];
  if(compact){
    const extra=studio+fixed+other;
    if(extra)parts.push(extra+' other');
  }else{
    if(studio)parts.push(studio+' from Studio');
    if(fixed)parts.push(fixed+' fixed IP'+(fixed===1?'':'s'));
    if(other)parts.push(other+' unknown source'+(other===1?'':'s'));
  }
  return parts.join(' · ');
}
function updateConnections(){
  const panel=$('connectionCheck');
  if(!panel)return;
  const report=connectionReport();
  panel.hidden=!report;
  if(!report){
    update($('connectionBody'),'');
    $('checkFallback').value='';
    $('checkFallback').hidden=true;
    $('checkResult').textContent='';
    $('connectionTitle').textContent='';
    $('connectionSources').textContent='';
    return;
  }
  $('connectionTitle').textContent=report.title;
  $('connectionSources').textContent=addressSummary(report);
  update($('connectionBody'),'<p>'+esc(report.advice)+'</p><div class="netCounts">'+
    report.lines.map(line=>'<div>'+esc(line)+'</div>').join('')+'</div>'+
    report.rows.map(row=>'<div class="netRow"><b>'+esc(row.label)+'</b><div><strong class="'+(row.connected?'netGood':'netPending')+'">'+
      esc(row.state)+'</strong><small>'+esc(row.detail)+'</small></div></div>').join(''));
}
async function copyConnectionReport(){
  const report=connectionReport();
  if(!report)return;
  const result=$('checkResult'),fallback=$('checkFallback');
  const text=['Print Circuit 0.2.11 · '+report.title,addressSummary(report),report.advice,...report.lines,
    ...report.rows.map(r=>r.label+' — '+r.state+' · '+r.detail)].join('\n');
  fallback.hidden=true;
  try{
    await navigator.clipboard.writeText(text);
    result.textContent='Report copied. Copy again for a new reading.';
  }catch{
    if(!connectionReport())return;
    result.textContent='Select Copy to copy the report below.';
    fallback.value=text;fallback.hidden=false;fallback.focus();fallback.select();
  }
}
function settings(expand=false){
  const list=actual.devices.map(d=>'<div class="deviceEdit" data-row="'+d.id+'"><label class="check"><input aria-label="Monitor '+esc(d.original)+'" type="checkbox" '+(d.hidden?'':'checked')+'><span>'+esc(d.model)+'</span></label>'+
    '<input type="text" maxlength="48" placeholder="'+esc(d.original)+'" aria-label="Display name for '+esc(d.original)+'" value="'+esc(d.alias)+'">'+
    '<input type="text" maxlength="48" placeholder="Location" aria-label="Location for '+esc(d.original)+'" value="'+esc(d.location)+'">'+
    '<input maxlength="15" inputmode="decimal" aria-label="IP address for '+esc(d.original)+'" value="'+esc(d.manual)+'" aria-describedby="ipHint" placeholder="'+esc(d.foundIP||'Auto')+'"></div>').join('');
  modal('Settings','<div class="dialogBody"><div class="setting"><div><h3>Local monitoring</h3><p>Read status from Bambu Studio’s saved printers. Use Handy or Studio for controls.</p></div>'+action(actual.enabled?'stop':'start',actual.enabled?'Stop':'Start')+'</div><h3>Printers</h3><p>Uncheck a printer and choose <b>Save changes</b> to hide it and stop monitoring it on this computer.</p><p id="ipHint">Leave Local IP blank. Print Circuit automatically finds your printers and remembers verified addresses, even with Studio open. Enter an IP only to use a fixed address.</p><form id="edits"><div class="deviceEdit captions"><span>Show</span><span>Display name</span><span>Location</span><span>Local IP</span></div>'+list+'</form></div><div class="dialogFoot">'+action('preview','Sample preview','link')+action('save','Save changes','primary')+'</div>');
  $('modal').querySelector('.setting').insertAdjacentHTML('afterend',
    '<div class="setting"><div><h3>Private phone access</h3><p>Use Tailscale to open Models, Slices and a read-only fleet view.</p></div>'+action('remote','Private access')+'</div>'+
    '<div class="setting"><div><h3>Diagnostics</h3><p>Check this browser, the local app and your printer connections.</p></div>'+action('diagnostics','Diagnostics')+'</div>');
  $('edits').oninput=()=>$('edits').dataset.dirty='yes';
  if(connectionReport()){
    $('modal').querySelector('.setting').insertAdjacentHTML('afterend',
      '<details id="connectionCheck"'+(expand?' open':'')+'><summary>Connection check <span id="connectionTitle"></span>'+
      '<span id="connectionSources"></span></summary>'+
      '<div class="copyCheck">'+action('copyCheck','Copy report')+
      '<span id="checkResult" role="status">No names, addresses, serials or access codes. Nothing is sent.</span></div>'+
      '<textarea hidden readonly id="checkFallback" aria-label="Connection report"></textarea>'+
      '<div id="connectionBody"></div></details>');
    updateConnections();
  }
  aboutLinks();
  $('modal').scrollTop=0;
}
function editLocation(){
  const d=actual.devices.find(t=>t.id===selection);
  if(!d||!actual.owner||sample)return;
  modal('Printer location','<form id="locationForm"><div class="dialogBody"><label for="placeEdit">'+esc(d.name)+'</label><input id="placeEdit" placeholder="e.g. West bench, shelf 2" maxlength="48" value="'+esc(d.location)+'"><p>Shown on this board and paired screens. Search by location to see just that area.</p></div><div class="dialogFoot">'+action('close','Cancel','link')+'<button class="btn primary" type="submit">Save location</button></div></form>');
  $('placeEdit').focus();
}
async function saveDevices(devices){
  await api('settings',{devices});
  const saved=save('printers',JSON.stringify(devices));
  $('modal').close();await poll();
  if(selection&&!visible().some(d=>d.id===selection))select(null);
  message(saved?'Printer settings saved.':'Visibility saved on this computer. The browser could not save names, locations or fixed addresses.');
}
function arrange(){
  $('order').value='default';save('order','default');
  arranging=true;document.body.classList.add('arranging');
  reset();
  customOrder.begin($('fleet'),(id,slot)=>{
    render();
    message((visible().find(d=>d.id===id)?.name||'Printer')+' moved to position '+slot);
  });
}
function finishArrange(){
  customOrder.end();
  arranging=false;document.body.classList.remove('arranging');
  render();
}
function positionPicker(id){
  const rows=customOrder.sort(visible()),printer=rows.find(d=>d.id===id);
  if(!printer)return;
  modal('Move '+esc(printer.name),'<div class="dialogBody"><p>Choose the new position. Other printers shift to make room.</p><div class="positions">'+rows.map((d,i)=>'<button data-move="'+id+'" data-slot="'+(i+1)+'" '+(d.id===id?'disabled':'')+'><b>'+String(i+1).padStart(2,'0')+'</b><span>'+esc(d.name)+'</span></button>').join('')+'</div></div>');
}
function desktopSettings(){
  const enabled=alerts.enabled(),blocked=window.Notification?.permission==='denied',prefs=rules().settings;
  const check=(id,name)=>'<label class="noticeSetting">'+name+'<input type="checkbox" data-notice="'+id+'" '+(prefs[id]?'checked':'')+'></label>';
  const desktop=sample?'Sample settings are separate. Desktop notifications are off in this preview.':
    !actual?.owner?'Desktop notifications are available on the computer running Print Circuit.':
    !alerts.supported()?'This browser does not support desktop notifications.':
    blocked?'Desktop alerts are blocked by your browser.':
    'New pauses, failures and blocking errors only. No sounds or completion reminders. Keep a tab open.'+
    action('toggleDesktop',enabled?'Turn off desktop alerts':'Enable desktop alerts');
  modal('Alert settings','<div class="dialogBody noticeSettings">'+check('enabled','Allow alerts on this screen')+
    '<p>Changes save here automatically. Printer status always stays visible.</p>'+
    '<fieldset><legend>Notify me about</legend>'+Object.entries(notices.categories).map(([id,title])=>check(id,title)).join('')+
    '<details><summary>Choose printers</summary><p>Turn off alerts for individual printers here.</p>'+
      customOrder.sort(visible()).map(d=>'<label class="noticeSetting"><span>'+esc(d.name)+(d.location?' · '+esc(d.location):'')+'</span><input type="checkbox" data-allow="'+d.id+'" '+(rules().muted.has(d.id)?'':'checked')+'></label>').join('')+'</details>'+
    '<h3>On the board</h3><div class="noticePair">'+check('top','Top strip')+check('bottom','Bottom strip')+'</div>'+check('animate','Pulse and trace problem cards')+
    '<details><summary>Desktop notifications</summary><p>'+desktop+'</p>'+
      (sample||actual?.owner?'<p>Choose which of your alerts can also reach the desktop.</p>'+check('desktop_failed','Failures')+check('desktop_paused','Pauses')+check('desktop_fault','Blocking errors'):'')+
    '</details></fieldset><h3>Display effects</h3>'+check('flags','Animate flags and progress')+check('glow','Soft background glow')+'</div><div class="dialogFoot">'+
    (rules().count()?action('restoreAlerts','Show dismissed alerts','link'):'')+action('close','Done','primary')+'</div>');
  const group=$('modal').querySelector('fieldset');
  group.disabled=!prefs.enabled;
  $('modal').querySelector('.noticeSettings').onchange=ev=>{
    const name=ev.target.dataset.notice;
    if(ev.target.dataset.allow)rules().allowPrinter(ev.target.dataset.allow,ev.target.checked);
    else if(name)rules().set(name,ev.target.checked);
    else return;
    group.disabled=!prefs.enabled;
    syncNotices();
  };
}
function syncNotices(){
  if(!sample&&actual?.owner)alerts.observe(actual.devices,rules().desktop);
  render();
}
function dismissIssues(id){
  rules().dismiss(activeAlerts().filter(d=>!id||d.id===id));
  syncNotices();
  if($('modal').open)showIssues();
}
function displaySettings(){
  const delays=[5,10,15,30,60,0].map(n=>'<option value="'+n+'" '+(oled.delay()===n?'selected':'')+'>'+(n?n+' minutes':'Off')+'</option>').join('');
  modal('TV and OLED settings','<div class="dialogBody"><label class="check"><input id="guard" type="checkbox" '+(oled.enabled()?'checked':'')+'>OLED protection in Auto and Wall</label><p>Shift the board a pixel each minute and dim it after five quiet minutes. Keep your TV’s own screen protection on.</p>'+
    '<label class="network">Screensaver after<select id="delay">'+delays+'</select></label><p>A small moving readout replaces the board. New problems or activity wake it.</p><p>Preview lasts 12 seconds. Click, tap or press a key to end it early.</p></div><div class="dialogFoot">'+action('saverTest','Preview screensaver','link')+action('setDisplay',fitted()?'Save':'Use wall view','primary')+'</div>');
  const sync=()=>{$('delay').disabled=!$('guard').checked};
  $('guard').onchange=sync;sync();
}
function moveSaver(){
  const n=$('floating');
  const step=Math.floor(Date.now()/20000);
  n.style.left=(5+(step*37)%91)+'%';
  n.style.top=(5+(step*53)%91)+'%';
  n.style.transform='translate(-'+(5+(step*37)%91)+'%,-'+(5+(step*53)%91)+'%)';
}
moveSaver();setInterval(moveSaver,20000);
function sharing(){
  const sh=actual.sharing;
  const addr=actual.addresses||[];
  modal('Open on another screen','<div class="dialogBody"><p>Use a trusted private Wi-Fi network. A paired screen can see printer names, locations, job names and status. This local HTTP link is unencrypted. It cannot change settings or control printers.</p>'+
   (sh?'<div class="pairbox"><p>1. Open this address on the other screen.</p><b>'+esc(sh.url)+'</b><p>2. Enter this single-use code within two minutes.</p><strong id="pairPin">'+esc(sh.pin||'Expired')+'</strong><p id="paired">'+sh.paired+' paired</p></div>':'')+
   (addr.length?'<label class="network">Local address<select id="address">'+addr.map(a=>'<option '+(sh?.url.includes('//'+a+':')?'selected':'')+'>'+esc(a)+'</option>').join('')+'</select></label>':'<p>No local Wi-Fi or Ethernet address found.</p>')+
   '<p>Sharing keeps the server running even if you close this tab. Choose Stop sharing to disconnect all screens. If no screen pairs within two minutes, sharing stops automatically.</p></div><div class="dialogFoot">'+(sh?action('unshare','Stop sharing','link'):'')+(addr.length?action('shareStart',sh?'New code':'Start sharing','primary'):'')+'</div>');
}
async function api(path,data){
  const r=await fetch('/api/'+path,{method:data?'POST':'GET',headers:{'X-Printroom':'1',...(data?{'Content-Type':'application/json'}:{}),...(pairKey?{'X-Screen':pairKey}:{})},body:data?JSON.stringify(data):undefined,cache:'no-store',signal:AbortSignal.timeout(5000)});
  if(r.status===401)throw Error('pair');
  if(r.status===503&&path==='settings')throw Error('Printer settings were not saved. Check that Print Circuit can write to its data folder and try again.');
  if(!r.ok)throw Error(path==='pair'?'Code expired or incorrect. Get a new code on the main dashboard.':'Check the IP address and try again.');
  return r.json();
}
// Remote screens must not keep showing private details after a disconnect,
// including the title, alert dialogs, ticker and screensaver.
function clearSharedView(){
  actual=null;
  if(arranging)finishArrange();
  document.title='Print Circuit';
  $('modal').close();
  $('modal').replaceChildren();
  $('toast').hidden=true;
  $('toast').textContent='';
  $('search').value='';
  oled?.endPreview?.();
  oled?.observe([],false,false);
  $('topRail').hidden=$('bottomRail').hidden=true;
  document.body.classList.remove('hasRails','previewSaver','wallmode','autoFit');
  $('leaders').hidden=true;
  for(const id of ['signal','tools','detail','notice','fleet','finish','leaders','projectSupport','floating','topRail','bottomRail'])update($(id),'');
  $('overview').hidden=$('detail').hidden=true;
}
function pairing(){
  if(pairKey){
    pairKey='';
    try{sessionStorage.removeItem('printroom-screen')}catch{}
  }
  clearSharedView();
  $('pair').hidden=false;
  update($('pair'),'<form id="pairForm" class="panel"><h2>Pair this screen</h2><p>Enter the six-digit code shown on your main dashboard.</p><input id="code" aria-label="Pairing code" placeholder="000000" pattern="[0-9]{6}" maxlength="6" inputmode="numeric" autocomplete="one-time-code" required><button class="btn primary">Connect</button><p role="alert" id="pairMsg"></p></form>');
}
let seq=0,windowConnection;
function syncWindow(result){
  const track=result.owner && result.browserMode && window.EventSource;
  if(windowConnection && (!track || result.instance!==actual?.instance ||
     windowConnection.readyState===EventSource.CLOSED)){
    windowConnection.close();
    windowConnection=null;
  }
  if(track && !windowConnection)windowConnection=new EventSource('/api/window');
}
async function initialize(result){
  // Unreadable preferences may contain hidden printers. Leave discovery
  // off until the owner has checked the settings.
  try{
    const prefs=JSON.parse(localStorage.getItem('pr-printers')??'[]');
    const current=new Set(result.devices.map(d=>d.id));
    const devices=prefs.filter(p=>current.has(p.id));
    await api('initialize',{instance:result.instance,devices});
  }catch{
    result.warning ||= 'Could not restore saved printers. Check Settings before starting monitoring.';
    return result;
  }
  return api('state');
}
async function poll(){
  if(location.protocol==='file:')return;
  const ticket=++seq;
  try{
    let result=await api('state');
    if(ticket!==seq)return;
    if(result.owner&&result.needsPreferences)result=await initialize(result);
    if(ticket!==seq)return;
    syncWindow(result);
    actual=result;lost=false;
    if(result.owner){
      notices?.live.observe(result.devices);
      alerts.observe(result.devices,notices?.live.desktop);
    }
    if(result.owner&&!sample)observeShop();
    render();
    if($('modal').open&&$('pairPin')){
      if(result.sharing){
        $('pairPin').textContent=result.sharing.pin||'Used or expired';$('paired').textContent=result.sharing.paired+' paired';
      }else{
        sharing();
        $('dialogError').textContent='Sharing stopped. Start sharing to get a new code.';
      }
    }
  }catch(e){
    if(ticket!==seq)return;
    if(e.message==='pair'){pairing();return;}
    lost=true;
    if(actual?.owner===false || pairKey){
      clearSharedView();
      update($('notice'),'<div class="warning">Screen disconnected. Reconnecting automatically. If sharing stopped, open the new address shown on the main dashboard.</div>');
    }else if(actual){observeShop();render();}else update($('notice'),'<div class="warning">The browser is ready. Waiting for the local Print Circuit app. This page retries automatically. If it stays here, reopen Print Circuit on this computer.</div>');
  }
}

async function doAction(a) {
  switch(a) {
    case 'runningOrder':showOrder();break;
    case 'remote':{
      if(sample || !actual?.owner || pairKey || lost)return;
      if($('modal').open && $('edits')?.dataset.dirty){
        $('dialogError').textContent='Save your printer changes or close Settings before opening Private access.';
        break;
      }
      const instance=actual.instance;
      const active=()=>!sample && !lost && !pairKey && actual?.owner && actual.instance===instance;
      modal('Private access','<div id="privateAccess" class="dialogBody"></div>');
      window.CircuitRemote.open($('privateAccess'),{instance,active,esc,ico});
      break;
    }
    case 'diagnostics':case 'workshop':case 'rolls':case 'service':case 'standings':{
      if(a==='diagnostics'&&$('modal').open&&$('edits')?.dataset.dirty){
        $('dialogError').textContent='Save your printer changes or close Settings before opening Diagnostics.';
        break;
      }
      const ctx=shopContext(selection);
      if(ctx){
        if(ctx.sample)workshop.observe(ctx);
        workshop.show(a==='workshop'?'plan':a,ctx,$('modal'),iconButton('close','close','Close'));
      }
      break;
    }
    case 'display':displaySettings();break;
    case 'setDisplay':
      oled.setDelay(Number($('delay').value));oled.setEnabled($('guard').checked);$('modal').close();
      setView(fitted()?layout:'wall');break;
    case 'saverTest':$('modal').close();moveSaver();oled.preview();break;
    case 'ticker':pausedTicker=!pausedTicker;save('ticker',pausedTicker?'paused':'running');ticker();break;
    case 'issues':showIssues();break;
    case 'dismissAll':dismissIssues();break;
    case 'restoreAlerts':rules().clear();syncNotices();desktopSettings();break;
    case 'desktop':desktopSettings();break;
    case 'toggleDesktop':{
      const on=!alerts.enabled();
      const enabled=await alerts.setEnabled(on);
      if(on&&!enabled){desktopSettings();$('dialogError').textContent='Desktop alerts are still off. Check browser permissions.';return;}
      render();desktopSettings();break;
    }
    case 'arrange':arrange();break;
    case 'doneArrange':finishArrange();break;
    case 'restoreOrder':customOrder.reset();render();break;
    case 'location':editLocation();break;
    case 'auto':case 'grid':case 'list':case 'wall':setView(a);break;
    case 'back':back();break;
    case 'next':previousNext(1);break;
    case 'prev':previousNext(-1);break;
    case 'allResults':filter='all';render();break;
    case 'reset':reset();break;
    case 'full':if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();break;
    case 'settings':settings();break;
    case 'connections':if(connectionReport())settings(true);break;
    case 'copyCheck':await copyConnectionReport();break;
    case 'recheck':
      await api('recheck',{});
      await poll();
      if(!actual?.devices.length)message('No saved printers yet. Check the Device tab in Bambu Studio.');
      break;
    case 'close':$('modal').close();render();break;
    case 'preview':case 'real':$('modal').close();sample=a==='preview';reset();select(null);break;
    case 'about':
      modal('Sample preview','<div class="dialogBody"><p>These printers, jobs and readings are fictional. For your own printers, open <b>Print Circuit</b> on your Mac or Windows PC.</p></div>');
      aboutLinks();
      break;
    case 'share':sharing();break;
    case 'shareStart':actual.sharing=await api('share',{address:$('address').value});sharing();break;
    case 'unshare':await api('unshare',{});$('modal').close();await poll();break;
    case 'save':{
      const devices=[...document.querySelectorAll('[data-row]')].map(el=>{
        const [check,name,place,ip]=el.querySelectorAll('input');
        return {id:el.dataset.row,alias:name.value.trim(),location:place.value.trim(),manual:ip.value.trim(),hidden:!check.checked};
      });
      await saveDevices(devices);break;
    }
    case 'start':case 'stop':await api(a,{});$('modal').close();reset();await poll();break;
  }
}
function error(e){
  const msg=e.message||'Unable to connect. Try again.';
  if($('modal').open)$('dialogError').textContent=msg;else message(msg);
}
function filterBy(value){
  filter=value;
  if(filter==='all')setView('auto');else render();
}
document.addEventListener('click',ev=>{
  if(ev.target.closest('a'))return;
  const b=ev.target.closest('.card[data-id]')||ev.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-care')){
    const ctx=shopContext(selection);
    if(ctx)window.CircuitCare?.handle(b,ctx,ctx.devices.find(d=>d.id===selection));
    return;
  }
  if(b.dataset.dismiss){dismissIssues(b.dataset.dismiss);return;}
  if(b.id==='home'){if(selection)back();else reset();return;}
  if(b.dataset.open){$('modal').close();select(b.dataset.open);return;}
  if(b.dataset.move){customOrder.move(b.dataset.move,Number(b.dataset.slot));$('modal').close();render();return;}
  if(b.dataset.id)arranging?positionPicker(b.dataset.id):select(b.dataset.id);
  else if(b.dataset.filter)filterBy(b.dataset.filter);
  else if(b.dataset.do)doAction(b.dataset.do).catch(error);
});
document.addEventListener('submit',async ev=>{
  ev.preventDefault();
  if(ev.target.id==='locationForm'){
    const location=$('placeEdit').value.trim();
    const devices=actual.devices.map(d=>({id:d.id,alias:d.alias,manual:d.manual,hidden:d.hidden,location:d.id===selection?location:d.location||''}));
    saveDevices(devices).catch(error);return;
  }
  if(ev.target.id==='edits'){doAction('save').catch(error);return;}
  if(ev.target.id!=='pairForm')return;
  try{
    const r=await api('pair',{pin:$('code').value});
    pairKey=r.key;try{sessionStorage.setItem('printroom-screen',r.key)}catch{}
    $('code').value='';await poll();
  }catch(e){$('pairMsg').textContent=e.message;}
});
document.addEventListener('keydown',ev=>{
  if($('modal').open||ev.target.matches('input,select'))return;
  if(arranging){if(ev.key==='Escape')finishArrange();return;}
  if(selection&&ev.key==='Escape')back();
  if(selection&&ev.key==='ArrowLeft')previousNext(-1);
  if(selection&&ev.key==='ArrowRight')previousNext(1);
  if(!selection&&ev.key==='/'){ev.preventDefault();$('search').focus();}
});
$('search').insertAdjacentHTML('beforebegin',ico('find'));
$('arrange').insertAdjacentHTML('afterbegin',ico('move',16));
$('search').addEventListener('input',render);
$('statusFilter').addEventListener('change',ev=>filterBy(ev.target.value));
$('order').insertAdjacentHTML('beforebegin',ico('sort'));
$('order').insertAdjacentHTML('afterend',ico('down',14));
$('order').value=get('order')||'default';
$('order').addEventListener('change',()=>{save('order',$('order').value);render();});
document.addEventListener('fullscreenchange',render);
$('modal').addEventListener('storechange',render);
addEventListener('resize',fitWall);
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)poll();
  else if(actual?.owner===false){seq++;clearSharedView();}
});
addEventListener('pagehide',()=>{
  seq++;
  windowConnection?.close();
  windowConnection=null;
  if(actual?.owner===false)clearSharedView();
});
addEventListener('pageshow',e=>{if(e.persisted)poll();});
addEventListener('storage',ev=>{
  if(ev.key?.startsWith('pr-room-order')&&!arranging)render();
  if(ev.key===rules().key){rules().read();syncNotices();}
});
selection=hash();
if(sample){observeShop();render();}else {
  poll();
  // A minimized owner page still records late meter readings. Paired displays can sleep.
  const loop=async()=>{if(!document.hidden||actual?.owner||alerts.enabled())await poll();setTimeout(loop,3000)};
  setTimeout(loop,3000);
}
