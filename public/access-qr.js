// Offline QR for the private Serve root. Enrollment codes stay separate.
(() => {
  'use strict';

  // Version, number of equal blocks, data and check bytes per block.
  // Medium correction through 122 bytes, then version 7 low through 154.
  const sizes=[[2,1,28,16],[3,1,44,26],[4,2,32,18],[5,2,43,24],
    [6,4,27,16],[7,4,31,18],[7,2,78,20,0x77c4]];

  // Byte mode with an eight-bit length and a four-bit terminator.
  function codewords(text,count,size,checks) {
    const data=[0x40|(text.length>>4)];
    let previous=text.length;
    for (const ch of text) {
      const byte=ch.charCodeAt(0);
      data.push((previous&15)<<4 | byte>>4);
      previous=byte;
    }
    data.push((previous&15)<<4);
    for (let i=0;data.length<count*size;i++) data.push(i%2?0x11:0xec);

    // As in labels.js, compute Reed-Solomon check bytes in GF(256).
    function product(a,b) {
      let p=0;
      for (;b;b>>=1) {
        if (b&1) p^=a;
        a=(a<<1)^((a&128)?0x11d:0);
      }
      return p;
    }
    let generator=[1];
    for (let i=0,root=1;i<checks;i++,root=product(2,root)) {
      const next=[...generator,0];
      generator.forEach((n,j)=>next[j+1]^=product(n,root));
      generator=next;
    }
    const result=[];
    for (let block=0;block<count;block++) {
      const chunk=data.slice(block*size,(block+1)*size);
      const remainder=chunk.concat(Array(checks).fill(0));
      chunk.forEach((_,i)=>{
        const leading=remainder[i];
        generator.forEach((n,j)=>remainder[i+j]^=product(n,leading));
      });
      // Interleave the blocks one byte at a time, then their check bytes.
      chunk.concat(remainder.slice(size)).forEach((byte,i)=>result[i*count+block]=byte);
    }
    return result;
  }

  function matrix(text,[version,count,size,checks,format=0x5412]) {
    const data=codewords(text,count,size,checks),n=17+version*4;
    const grid=Array.from({length:n},()=>Array(n).fill(null));
    const set=(x,y,b)=>{grid[y][x]=b?1:0;};
    function square(cx,cy,r) {
      for (let y=Math.max(0,cy-r);y<=Math.min(n-1,cy+r);y++)
        for (let x=Math.max(0,cx-r);x<=Math.min(n-1,cx+r);x++) {
          const d=Math.max(Math.abs(x-cx),Math.abs(y-cy));
          set(x,y,r===4?d!==2 && d!==4:d!==1);
        }
    }
    square(3,3,4); square(n-4,3,4); square(3,n-4,4);
    const centers=version===7?[6,22,38]:[6,n-7];
    for (const x of centers) for (const y of centers) if (grid[y][x]===null) square(x,y,2);
    for (let i=8;i<n-8;i++) if (grid[6][i]===null) {
      set(i,6,i%2===0); set(6,i,i%2===0);
    }
    if (version===7) for (let i=0;i<18;i++) {
      const x=n-11+i%3,y=Math.floor(i/3),bit=(0x7c94>>i)&1;
      set(x,y,bit); set(y,x,bit);
    }
    // Both format copies specify checkerboard mask 0.
    for (let i=0;i<8;i++) {
      set(8,i<6?i:i+1,(format>>i)&1);
      set(n-1-i,8,(format>>i)&1);
    }
    for (let i=8;i<15;i++) {
      set(i===8?7:14-i,8,(format>>i)&1);
      set(8,n-15+i,(format>>i)&1);
    }
    set(8,n-8,1);
    let pos=0,up=true;
    for (let right=n-1;right>0;right-=2) {
      if (right===6) right--;
      for (let row=0;row<n;row++) for (let x=right;x>=right-1;x--) {
        const y=up?n-1-row:row;
        if (grid[y][x]!==null) continue;
        const bit=((data[pos>>3]??0)>>(7-pos%8))&1;
        set(x,y,bit^((x+y)%2===0));
        pos++;
      }
      up=!up;
    }
    return grid;
  }

  function svg(origin) {
    if (typeof origin!=='string' || origin.length>154 ||
        !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net:(?:844[4-9]|845[0-3])\/?$/.test(origin)) return '';
    const text=origin.endsWith('/')?origin:origin+'/';
    const size=sizes.find(([,count,bytes])=>text.length+2<=count*bytes);
    if (!size) return '';
    const grid=matrix(text,size),side=grid.length+8;
    // Draw contiguous black runs with a four-module white border. No
    // caller-supplied text or links are interpolated into SVG markup.
    let path='';
    grid.forEach((row,y)=>{
      for (let x=0;x<row.length;) {
        if (!row[x]) { x++; continue; }
        const start=x;
        while (row[x]) x++;
        path+='M'+(start+4)+' '+(y+4)+'h'+(x-start)+'v1h-'+(x-start)+'z';
      }
    });
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+side+' '+side+
      '" role="img" aria-label="Scan to open private access" shape-rendering="crispEdges">'+
      '<rect width="'+side+'" height="'+side+'" fill="#fff"/><path fill="#000" d="'+path+'"/></svg>';
  }

  window.CircuitAccessQR={svg};
})();
