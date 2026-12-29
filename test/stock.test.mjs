import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const window={};
runInNewContext(readFileSync(new URL('../public/planner.js',import.meta.url),'utf8'),{window});
const {reserved,replacements,valid}=window.CircuitStock;
const {change,metadata}=window.CircuitPlanner;
const copy=(state='queued')=>({state,printer:'test',retries:0});
const order={name:'Bracket',minutes:60,grams:100,from:'2026-04-01',due:'',rollId:'base',items:[copy(),copy()]};

test('holds include open copies only and are replaced on edits, release, retry, and cancellation',()=>{
  assert.equal(reserved([order],'base'),200);
  assert.equal(reserved([{...order,grams:26.66}],'base'),53.32);
  const running=change(copy(),'link','test'), picked=change(running,'pickup','test');
  const failed=change(picked,'fail'),done=change(picked,'pass');
  const mixed={...order,items:[running,picked,failed,done]};
  assert.equal(reserved([mixed],'base'),200);
  assert.equal(reserved([mixed,{...order,rollId:'another'}],'base'),200);
  assert.equal(reserved([{...order,items:[change(failed,'retry'),done]}],'base'),100);
  assert.equal(reserved([{...order,items:[change(picked,'retry')]}],'base'),100);
  assert.equal(reserved([],'base'),0);
  assert.equal(change(failed,'fail'),failed);
  assert.equal(change(done,'pass'),done);
});

test('only compatible rolls with enough unreserved stock are suggested before color and brand ranking',()=>{
  const source={id:'base',grams:350,brand:'Test',material:'PLA',color:'#aaff00'};
  const rolls=[source,{...source,id:'too-light',grams:179.99},{...source,id:'other',material:'PLA-CF'},
    {...source,id:'claimed',grams:379.99},{...source,id:'color',color:'#000000'},
    {...source,id:'match',material:' pla ',brand:'Other',grams:180}];
  const matches=replacements(rolls,[{...order,rollId:'claimed'}],source,180);
  assert.deepEqual(Array.from(matches,m=>[m.roll.id,m.free]),[['match',180],['color',350]]);
  assert.equal(replacements(rolls,[],{...source,material:''},10).length,0);
});

test('legacy plans survive validation, tracked jobs need a single roll and a known mass',()=>{
  const {rollId,...legacy}=order;
  assert.ok(valid({...legacy,grams:null}));
  assert.ok(valid({...order,digest:'0'.repeat(64),plate:2,profile:'Fast',nozzle:'0.4'}));
  for(const other of [{grams:null},{multi:true},{items:[{...copy(),outcomeId:'closed'}]},
    {items:[copy('unknown')]},{plate:0},{digest:'bad'},{surprise:true}]) assert.equal(valid({...order,...other}),false);
  assert.equal(metadata('; filament used [g] = 4, 0, 0').multi,false);
  assert.equal(metadata('; filament used [g] = 4, 0, 2\n; total filament used [g] = 6').multi,true);
});
