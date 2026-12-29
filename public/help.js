// Only public manufacturer pages. Printer names, jobs and serials stay on the PC.
(() => {
  'use strict';
  const wiki='https://wiki.bambulab.com/en/';
  const academy='https://bambulab.com/en/support/academy';
  const h2c='https://csm.bblcdn.com/hub/eff78da43720461787dc8bbe5fa0372d.pdf';
  const attrs=url=>'href="'+url+'" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"';
  const link=(url,text)=>'<a '+attrs(url)+'>'+text+' ↗</a>';
  const learn=()=>'<span class="learnMore">Want to learn more? '+link(academy,'Bambu Lab Academy')+'</span>';
  const maintenance=model=>{
    if(['H2C','H2D','H2S','H2D Pro'].includes(model))return [wiki+'h2/maintenance/period-maintenance','H2 maintenance Wiki'];
    if(['P1P','P1S'].includes(model))return [wiki+'p1/maintenance/p1p-maintenance','P1 maintenance Wiki'];
    if(['X1C','X1','X1E'].includes(model))return [wiki+'x1/maintenance/basic-maintenance','X1 maintenance Wiki'];
    return [wiki+'home','Bambu Wiki'];
  };
  const care=model=>link(...maintenance(model));
  const clogs=new Map([
    ['A2L','a2l/troubleshooting/clogging'],
    ['H3C','h3c/troubleshooting/unclogging'],['P3C','h3c/troubleshooting/unclogging'],
    ['H2C','h2c/troubleshooting/unclogging'],['H2S','h2s/troubleshooting/nozzle-clog'],
    ['H2D','h2/troubleshooting/unclogging'],['P2S','p2s/troubleshooting/clogging'],
    ['X2D','x2d/troubleshooting/clogging'],
    ...['A1','A1 mini'].map(m=>[m,'a1-mini/troubleshooting/nozzle-clog']),
    ...['P1P','P1S','X1C','X1','X1E'].map(m=>[m,'x1/troubleshooting/nozzle-clog'])
  ]);
  // Cards use the first destination. Details may also include related guides.
  function guides(model,value){
    const text=String(value||'');
    const code=text.match(/\bHMS\s+([0-9a-f]{4}(?:-[0-9a-f]{4}){3})\b/i)?.[1].replaceAll('-','').toUpperCase();
    const lens=code==='0C00010000020017'||/nozzle camera lens is dirty/i.test(text);
    if(lens&&model==='H2C')return [[h2c+'#page=168','Clean the nozzle camera · p. 168'],maintenance(model)];
    if(lens&&['H2S','H2D','H2D Pro'].includes(model))return [maintenance(model),[wiki+'hms/home','HMS guide']];
    if(code)return [['https://e.bambulab.com/?e='+code,'Look up HMS code on Bambu Wiki']];
    if(/\b(?:(?:nozzle|hotend)(?: is)? (?:block(?:age|ed)|clog(?:ging|ged)?)|(?:blocked|clogged) (?:nozzle|hotend))\b/i.test(text)){
      return [[wiki+(clogs.get(model)||'filament-acc/filament/print-quality/clog'),'Bambu Wiki · Nozzle clogs']];
    }
    if(/\bPrint error [0-9a-f]{8}\b/i.test(text))return [[wiki+'hms/error-code','Bambu Wiki · Print error codes']];
    return [[wiki+'hms/home','Bambu Wiki · Troubleshooting']];
  }
  const repair=(model,value)=>guides(model,value).map(guide=>link(...guide)).join('');
  const repairAttrs=(model,value)=>attrs(guides(model,value)[0][0]);
  window.CircuitHelp=Object.freeze({repair,repairAttrs,care,learn});
})();
