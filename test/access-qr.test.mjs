import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const window={};
runInNewContext(readFileSync(new URL('../public/access-qr.js',import.meta.url),'utf8'),{window});
const {svg}=window.CircuitAccessQR;
const origin='https://workshop.example.ts.net:8444';

function fixture(bytes) {
  // Vary the DNS labels while preserving the HTTPS prefix, port and slash.
  const length=bytes-21,first=Math.min(63,length-2);
  const host=length<=127?'a'.repeat(first)+'.'+'b'.repeat(length-first-1)
    :'x'.repeat(63)+'.'+'y'.repeat(60)+'.'+'z'.repeat(length-125);
  const url='https://'+host+'.ts.net:8444/';
  assert.equal(url.length,bytes);
  return url;
}

function modules(markup) {
  const [,width,height]=markup.match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.equal(width,height);
  assert(markup.includes('<rect width="'+width+'" height="'+height+'" fill="#fff"/>'));
  const n=Number(width)-8,grid=Array.from({length:n},()=>Array(n).fill(0));
  const [,path]=markup.match(/<path fill="#000" d="([^"]+)"\/>/);
  const runs=[...path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)];
  assert.equal(runs.map(run=>run[0]).join(''),path);
  for (const [,left,top,length,back] of runs) {
    const x=Number(left)-4,y=Number(top)-4;
    assert.equal(length,back);
    assert(x>=0 && y>=0 && y<n && x+Number(length)<=n,'four-module quiet zone');
    grid[y].fill(1,x,x+Number(length));
  }
  return grid;
}

// Read the emitted symbol independently. Only mask 0 and versions 2–7
// are needed. Exclude finders, alignment, timing, format and version cells.
function decode(grid,blocks,checks,format=0x5412) {
  const n=grid.length;
  const alignment=n===45?[[6,22],[22,6],[22,22],[22,38],[38,22],[38,38]]:[[n-7,n-7]];
  let actual=0;
  for (let i=0;i<15;i++) actual|=(i<8?grid[8][n-1-i]:grid[n-15+i][8])<<i;
  assert.equal(actual,format);
  if (n===45) for (let i=0;i<18;i++) {
    const x=n-11+i%3,y=Math.floor(i/3);
    assert.equal(grid[y][x],(0x7c94>>i)&1);
    assert.equal(grid[x][y],grid[y][x]);
  }
  const columns=Array.from({length:n},(_,i)=>n-1-i).filter(x=>x!==6);
  let bits='';
  for (let pair=0;pair<columns.length;pair+=2) for (let row=0;row<n;row++) {
    const y=pair%4?row:n-1-row;
    for (const x of [columns[pair],columns[pair+1]]) {
      if (y===6 || (x<9 && (y<9 || y>=n-8)) || (x>=n-8 && y<9)) continue;
      if (n===45 && ((x>=n-11 && y<6) || (y>=n-11 && x<6))) continue;
      if (alignment.some(([cx,cy])=>Math.abs(x-cx)<=2 && Math.abs(y-cy)<=2)) continue;
      bits+=grid[y][x]^((x+y)%2===0);
    }
  }
  const bytes=bits.match(/.{8}/g).map(word=>parseInt(word,2)),data=[];
  assert.equal(bits.slice(bytes.length*8),n===45?'':'0000000');
  for (let block=0;block<blocks;block++) {
    const words=bytes.filter((_,i)=>i%blocks===block);
    // A valid Reed-Solomon block evaluates to zero at every generator root.
    for (let root=0;root<checks;root++) {
      let value=0;
      for (const word of words) {
        for (let power=0;power<root;power++) value=(value<<1)^((value&128)?285:0);
        value^=word;
      }
      assert.equal(value,0);
    }
    data.push(...words.slice(0,-checks));
  }
  const hex=Buffer.from(data).toString('hex');
  assert.equal(hex[0],'4');
  const end=3+parseInt(hex.slice(1,3),16)*2;
  assert.equal(hex[end],'0');
  return Buffer.from(hex.slice(3,end),'hex').toString();
}

test('only the private HTTPS root is encoded, with one slash and no link or dynamic markup',()=>{
  assert.equal(svg(origin),svg(origin+'/'));
  assert(!svg(origin).includes('workshop'));
  assert(!/href=|<script|<image|<text|<foreignObject/i.test(svg(origin)));
  for (let port=8444;port<=8453;port++) {
    const site=origin.replace('8444',port);
    assert.equal(decode(modules(svg(site)),1,26),site+'/');
  }
});

test('every QR block layout recovers its exact payload at both byte limits',()=>{
  for (const [min,max,n,blocks,checks,format] of [[24,26,25,1,16],[27,42,29,1,26],
    [43,62,33,2,18],[63,84,37,2,24],[85,106,41,4,16],[107,122,45,4,18],[123,154,45,2,20,0x77c4]]) {
    for (const length of [min,max]) {
      const url=fixture(length),grid=modules(svg(url.slice(0,-1)));
      assert.equal(grid.length,n);
      assert.equal(decode(grid,blocks,checks,format),url);
    }
  }
});

test('credentials, non-Serve URLs, malformed DNS names and oversized inputs yield no QR',()=>{
  for (const bad of [null,undefined,{},[origin],'',origin+'?code=sample',origin+'/#token',origin+'/api/session',
    origin+'//',origin+' ',origin+'\n',origin+'/"><script>',origin.replace('https:','http:'),
    origin.replace('workshop','owner:password@workshop'),origin.replace('workshop','Workshop'),
    origin.replace('workshop','-workshop'),origin.replace('workshop','a'.repeat(64)),
    origin.replace('workshop','a_b'),origin.replace('workshop','é'),origin.replace('workshop.',''),
    origin.replace('ts.net','other.example'),origin.replace('8444','8443'),origin.replace('8444','8454'),
    origin.replace(':8444',''),fixture(155),fixture(155).slice(0,-1)]) assert.equal(svg(bad),'');
});
