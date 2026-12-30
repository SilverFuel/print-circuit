// Offline roll identifiers. A label carries only a lookup key for this inventory.
(() => {
  'use strict';
  function code(id) {
    const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let token='PC-';
    // Two independent 25-bit checksums keep UUIDs and imported spool IDs short.
    // These are human-readable labels, never authentication tokens.
    for (const factor of [16777619,65599]) {
      let h=2166136261;
      for (const ch of String(id)) h=Math.imul(h ^ ch.codePointAt(0),factor);
      for (let i=0;i<5;i++,h>>>=5) token+=alphabet[h&31];
    }
    return token;
  }

  // QR version 1, medium correction. The 13 ASCII bytes fit in one block.
  function bytes(token) {
    if (!/^PC-[A-Z0-9]{10}$/.test(token)) throw Error('Invalid roll code.');
    const data=[0x40]; // byte mode, high length bits
    let high=token.length;
    for (const ch of token) {
      const low=ch.charCodeAt(0);
      data.push((high&15)<<4 | low>>4);
      high=low;
    }
    data.push((high&15)<<4,0xec); // terminator and padding
    // Ten Reed-Solomon check bytes, generator roots 1, 2, ... 2^9.
    function product(a,b) {
      let p=0;
      for (;b;b>>=1) {
        if (b&1) p^=a;
        a=(a<<1)^((a&128)?0x11d:0);
      }
      return p;
    }
    let generator=[1];
    for (let i=0,root=1;i<10;i++,root=product(2,root)) {
      const next=[...generator,0];
      generator.forEach((n,j)=>next[j+1]^=product(n,root));
      generator=next;
    }
    const block=data.concat(Array(10).fill(0));
    data.forEach((_,i)=>{
      const leading=block[i];
      generator.forEach((n,j)=>block[i+j]^=product(n,leading));
    });
    return data.concat(block.slice(16));
  }

  function matrix(token) {
    const data=bytes(token), grid=Array.from({length:21},()=>Array(21).fill(null));
    const set=(x,y,b)=>{grid[y][x]=b?1:0;};
    for (const [cx,cy] of [[3,3],[17,3],[3,17]]) {
      for (let y=0;y<21;y++) for (let x=0;x<21;x++) {
        const d=Math.max(Math.abs(x-cx),Math.abs(y-cy));
        if (d<=4) set(x,y,d!==2 && d!==4);
      }
    }
    for (let i=8;i<=12;i++) { set(i,6,i%2===0); set(6,i,i%2===0); }
    // Both copies of the format information for level M and checkerboard mask 0.
    const bit=i=>(0x5412>>i)&1;
    for (let i=0;i<8;i++) {
      set(8,i<6?i:i+1,bit(i));
      set(20-i,8,bit(i));
    }
    for (let i=8;i<15;i++) {
      set(i===8?7:14-i,8,bit(i));
      set(8,i+6,bit(i));
    }
    set(8,13,1);
    let pos=0,up=true;
    for (let right=20;right>0;right-=2) {
      if (right===6) right--; // skip timing column
      for (let row=0;row<21;row++) for (let x=right;x>=right-1;x--) {
        const y=up?20-row:row;
        if (grid[y][x]!==null) continue;
        const b=(data[pos>>3]>>(7-pos%8))&1;
        set(x,y,b^((x+y)%2===0));
        pos++;
      }
      up=!up;
    }
    return grid;
  }

  function artwork(roll) {
    const token=code(roll.id);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const add=(tag,attrs,text)=>{
      const node=document.createElementNS(svg.namespaceURI,tag);
      for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      if (text!==undefined) node.textContent=text;
      svg.append(node);
    };
    svg.setAttribute('viewBox','0 0 760 380');
    svg.setAttribute('width','76mm');
    svg.setAttribute('height','38mm');
    svg.setAttribute('aria-label','Roll label '+token);
    svg.setAttribute('role','img');
    add('rect',{width:760,height:380,fill:'white'});
    const path=matrix(token).map((row,y)=>row.map((b,x)=>b?'M'+x+' '+y+'h1v1h-1z':'').join('')).join('');
    add('path',{d:path,transform:'translate(55 85) scale(10)',fill:'black','shape-rendering':'crispEdges'});
    const line=(y,size,bold,text)=>{
      const attrs={x:307,y,'font-family':'Arial, sans-serif','font-size':size,'font-weight':bold?700:400,fill:'#14181c'};
      if (text.length*size>680) Object.assign(attrs,{textLength:417,lengthAdjust:'spacingAndGlyphs'});
      add('text',attrs,text);
    };
    line(73,22,true,'PRINT CIRCUIT   /   FILAMENT');
    line(142,46,true,roll.material);
    line(191,31,false,roll.brand||'Unbranded');
    const color=/^#[a-f0-9]{6}$/i.test(roll.color)?roll.color:'#8995a8';
    add('rect',{x:308,y:211,width:416,height:26,fill:color,stroke:'#30383f','stroke-width':2});
    line(273,25,false,color.toUpperCase()+'   /   '+roll.capacity+' g full');
    line(327,37,true,token);
    return svg;
  }
  function print(svg) {
    const sheet=window.open('','_blank');
    if (!sheet) throw Error('Allow a print window or download the SVG label instead.');
    sheet.opener=null;
    const doc=sheet.document;
    doc.title=svg.getAttribute('aria-label');
    const style=doc.createElement('style');
    style.textContent='@page {margin:0} body{margin:0} svg{display:block}';
    doc.head.append(style);
    doc.body.append(doc.importNode(svg,true));
    sheet.onafterprint=()=>sheet.close();
    sheet.print();
  }
  function download(svg,token) {
    const file=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'});
    const link=document.createElement('a');
    link.download=token+'.svg';
    link.href=URL.createObjectURL(file);
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  if (typeof window!=='undefined') window.CircuitLabels={code,artwork,print,download};
  if (typeof module!=='undefined') module.exports={code,matrix};
})();
