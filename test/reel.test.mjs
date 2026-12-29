import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const window={};
runInNewContext(readFileSync(new URL('../public/reel.js',import.meta.url),'utf8'),{window});
const {svg}=window.CircuitReel;
const winding=percent=>Number(svg('#52bafb',percent).match(/<circle r="([\d.]+)" fill="#52bafb"/)?.[1]||0);

test('filament grows with annular area and stays within the reel',()=>{
  for(const value of [-10,0,NaN,null,undefined])assert.equal(winding(value),0);
  for(const value of [8,60,100]){
    const radius=winding(value);
    const fraction=(radius**2-33**2)/(94**2-33**2);
    assert.ok(Math.abs(fraction-value/100)<.0002);
  }
  assert.equal(winding(180),winding(100));
});

test('reels have private paint IDs, validated colours and no interactive surface',()=>{
  const ids=new Set();
  for(const markup of [svg('#FFAA00',50),svg('" onload="bad',20)]){
    assert.match(markup,/aria-hidden="true" focusable="false"/);
    assert.doesNotMatch(markup,/onload|bad|<script/);
    const local=[...markup.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
    for(const id of local){
      assert.ok(!ids.has(id));
      ids.add(id);
    }
    for(const [,target] of markup.matchAll(/url\(#([^)]+)\)/g))assert.ok(local.includes(target));
  }
  assert.match(svg('invalid',50),/fill="#8995a8"/);
});
