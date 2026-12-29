// Decorative cross-section of a wound spool. All dimensions are in viewBox units.
(() => {
  'use strict';
  let sequence=0;
  function svg(color,percent) {
    const filament=typeof color==='string' && /^#[a-f\d]{6}$/i.test(color)?color:'#8995a8';
    const fill=Number.isFinite(percent)?Math.max(0,Math.min(100,percent)):0;
    // With constant spool width, mass scales with annular area, not radius.
    const core=33, edge=94;
    const radius=Math.sqrt(core**2+(edge**2-core**2)*fill/100);
    const id='pc-reel-'+(++sequence)+'-';
    const paint=name=>'url(#'+id+name+')';
    const repeat=(count,body)=>Array.from({length:count},(_,i)=>
      '<g transform="rotate('+i*360/count+')">'+body+'</g>').join('');
    const layers=[];
    for(let r=core+1;r<radius;r+=2.25){
      layers.push('<circle r="'+r+'" stroke="#080e14" stroke-opacity=".37"/>'+
        '<circle r="'+(r-.8)+'" stroke="white" stroke-opacity=".25"/>');
    }
    const spoke='M-14 -26L-12 -34L-2 -85L-6 -96H18L12 -86L6 -35L10 -26Z';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-110 -110 220 220" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${id}face" gradientUnits="userSpaceOnUse" x1="-47" y1="-92" x2="49" y2="91">
          <stop stop-color="#58616a"/><stop offset=".31" stop-color="#353c45"/>
          <stop offset=".74" stop-color="#252b32"/><stop offset="1" stop-color="#171c23"/>
        </linearGradient>
        <linearGradient id="${id}light" x2=".78" y2="1">
          <stop stop-color="#c2ced9"/><stop offset=".45" stop-color="#5a6570"/>
          <stop offset=".7" stop-color="#252931"/><stop offset="1" stop-color="#505864"/>
        </linearGradient>
        <linearGradient id="${id}glint" x2=".77" y2="1">
          <stop stop-color="white" stop-opacity=".42"/><stop offset=".27" stop-color="white" stop-opacity="0"/>
          <stop offset=".52" stop-color="#030810" stop-opacity=".25"/>
          <stop offset=".82" stop-color="white" stop-opacity=".15"/><stop offset="1" stop-color="#05060b" stop-opacity=".25"/>
        </linearGradient>
        <radialGradient id="${id}shadow">
          <stop offset=".35" stop-opacity=".48"/><stop offset=".42" stop-opacity="0"/>
          <stop offset=".9" stop-opacity="0"/><stop offset="1" stop-opacity=".56"/>
        </radialGradient>
      </defs>
      <circle r="105" cy="3" fill="#080a0d"/>
      <circle r="104" fill="#10141a" stroke="${paint('light')}" stroke-width="2"/>
      <circle r="94" fill="#171b21" stroke="#080b0f" stroke-width="5"/>
      <circle r="88" fill="none" stroke="#262e36" stroke-dasharray="1 4"/>
      ${fill>0?`<circle r="${radius.toFixed(2)}" fill="${filament}"/>
        <g fill="none" stroke-width=".85">${layers.join('')}</g>
        <circle r="${radius.toFixed(2)}" fill="${paint('glint')}"/>`:''}
      <circle r="94" fill="${paint('shadow')}"/>
      ${repeat(6,`<path d="${spoke}" transform="translate(1 2)" fill="#05070a" opacity=".55" stroke="#05070a" stroke-width="3"/>
        <path d="${spoke}" fill="${paint('face')}" stroke="#161a1f" stroke-width="1.5"/>
        <path d="M-11 -34L-1 -85L-4 -93" fill="none" stroke="#828d98" stroke-opacity=".65"/>
        <path d="M-1 -43L5 -78" fill="none" stroke="#151920" stroke-linecap="round" stroke-width="3"/>`)}
      <circle r="98" fill="none" stroke="${paint('face')}" stroke-width="10"/>
      <circle r="93" fill="none" stroke="${paint('light')}" stroke-width="1.2"/>
      <circle r="98" fill="none" stroke="#b1bcc8" stroke-opacity=".52" stroke-width="3" stroke-dasharray="1 4.13"/>
      ${repeat(6,`<rect x="-6" y="-102" width="20" height="8" rx="4" fill="#242b32"/>
        <circle cy="-98" r="2.5" fill="#0e1115" stroke="#666f79"/>
        <circle cx="8" cy="-98" r="2.5" fill="#0e1115" stroke="#666f79"/>`)}
      <circle r="33" fill="${paint('face')}" stroke="#11161c" stroke-width="2"/>
      <circle r="31.5" fill="none" stroke="${paint('light')}"/>
      ${repeat(6,'<circle cy="-27" r="2.2" fill="#11161b" stroke="#59626c" stroke-width=".7"/>')}
      <circle r="22" fill="#090c10" stroke="${paint('light')}" stroke-width="2"/>
      <circle r="19" fill="#13171c" stroke="#030509" stroke-width="2"/>
    </svg>`;
  }
  window.CircuitReel=Object.freeze({svg});
})();
