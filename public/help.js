// Only public manufacturer pages. Printer names, jobs and serials stay on the PC.
(() => {
  'use strict';
  const wiki='https://wiki.bambulab.com/en/';
  const academy='https://bambulab.com/en/support/academy';
  const h2c='https://csm.bblcdn.com/hub/eff78da43720461787dc8bbe5fa0372d.pdf';
  const link=(url,text)=>'<a href="'+url+'" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">'+text+' ↗</a>';
  const learn=()=>'<span class="learnMore">Want to learn more? '+link(academy,'Bambu Lab Academy')+'</span>';
  const care=model=>{
    if(['H2C','H2D','H2S','H2D Pro'].includes(model))return link(wiki+'h2/maintenance/period-maintenance','H2 maintenance Wiki');
    if(['P1P','P1S'].includes(model))return link(wiki+'p1/maintenance/p1p-maintenance','P1 maintenance Wiki');
    if(['X1C','X1','X1E'].includes(model))return link(wiki+'x1/maintenance/basic-maintenance','X1 maintenance Wiki');
    return link(wiki+'home','Bambu Wiki');
  };
  function repair(model,value){
    const text=String(value||'');
    const code=text.match(/\bHMS\s+([0-9a-f]{4}(?:-[0-9a-f]{4}){3})\b/i)?.[1].replaceAll('-','').toUpperCase();
    const lens=code==='0C00010000020017'||/nozzle camera lens is dirty/i.test(text);
    if(lens&&model==='H2C')return link(h2c+'#page=168','Clean the nozzle camera · p. 168')+care(model);
    if(lens&&['H2S','H2D','H2D Pro'].includes(model))return care(model)+link(wiki+'hms/home','HMS guide');
    if(code)return link('https://e.bambulab.com/?e='+code,'Look up HMS code on Bambu Wiki');
    if(/\bPrint error [0-9a-f]{8}\b/i.test(text))return link(wiki+'hms/error-code','Bambu Wiki · Print error codes');
    return link(wiki+'hms/home','Bambu Wiki · Troubleshooting');
  }
  window.CircuitHelp=Object.freeze({repair,care,learn});
})();
