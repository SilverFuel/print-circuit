import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const window={};
runInNewContext(readFileSync(new URL('../public/passports.js',import.meta.url),'utf8'),{window});
const {outcome,valid,repeat}=window.CircuitPassports;
const job={id:'copy1',at:100,name:'Riser',digest:'a'.repeat(64),plate:1,printer:'p1',
  roll:{id:'reel',brand:'North',material:'PLA',color:'#112233',grams:580,tag:'private'},
  profile:'Fine',nozzle:'0.40',estimated:200,result:'failed',reason:'Bad first layer'};
function fixture(){
  const store={passports:[],calibrations:[]};
  const ctx={devices:[{id:'p1',name:'North printer'}],
    read:key=>structuredClone(store[key]),esc:s=>String(s).replaceAll('<','&lt;')};
  return {ctx,store};
}

test('passports snapshot only useful setup details and never substitute estimates for usage',()=>{
  const {ctx}=fixture();
  const failure=outcome(ctx,job);
  assert.equal(failure.actual,null);
  assert.equal(failure.estimated,200);
  assert.equal(failure.rollName,'North · PLA · #112233');
  assert.equal(failure.printerName,'North printer');
  assert.doesNotMatch(JSON.stringify(failure),/private/);
  assert.equal(outcome(ctx,{...job,actual:0}).actual,0);
  assert.equal(outcome(ctx,{...job,actual:24}).actual,24);
  assert.ok(valid('passports',[failure]));
  for(const change of [{result:'other'},{actual:-1},{estimated:NaN},{digest:'abc'},{plate:0},{resolved:true},{extra:1}])
    assert.ok(!valid('passports',[{...failure,...change}]));
  assert.ok(!valid('passports',[failure,failure]));
});

test('exact file and plate matches outrank titles, escape notes and distinguish unresolved failures',()=>{
  const {ctx,store}=fixture();
  const fixed={...outcome(ctx,job),resolved:true,fix:'Cleaned <plate>'};
  const good=outcome(ctx,{...job,id:'pass',at:87,result:'passed'});
  store.passports=[good,fixed,{...good,id:'older',at:50,profile:'Wrong'},
    {...good,id:'other',plate:2,at:200,profile:'Wrong'}];
  const advice=repeat(ctx,{...job,name:'Renamed'});
  assert.match(advice,/Same file · Plate 1/);
  assert.match(advice,/Fine/);
  assert.match(advice,/Cleaned &lt;plate>/);
  assert.doesNotMatch(advice,/Wrong/);
  assert.equal(repeat(ctx,{...job,digest:'b'.repeat(64)}),'');
  assert.equal(repeat(ctx,{...job,plate:3}),'');
  assert.match(repeat(ctx,{name:'riser'}),/Name match only/);
  store.passports.push({...fixed,id:'another',at:220,resolved:false});
  assert.match(repeat(ctx,job),/No confirmed fix/);
  assert.doesNotMatch(repeat(ctx,job),/Cleaned/);
});

test('only an exact printer, nozzle and roll retrieves calibration with a warning after a failed test',()=>{
  const {ctx,store}=fixture();
  const good={id:'first',at:10,printer:'p1',printerName:'North',rollId:'reel',rollName:'Blue',nozzle:'0.4',
    kind:'pressure',value:0.02,notes:'<note>',passed:true};
  store.calibrations=[good,{...good,id:'next',at:21,passed:false,value:0.05}];
  assert.ok(valid('calibrations',store.calibrations));
  for(const change of [{value:-1},{nozzle:''},{printer:''},{rollId:''},{kind:'constructor'},{passed:'yes'}])
    assert.ok(!valid('calibrations',[{...good,...change}]));
  const input={printer:'p1',rollId:'reel',nozzle:'0.40 mm'};
  const hint=repeat(ctx,input);
  assert.match(hint,/Pressure advance \(K\) 0.02 · &lt;note>/);
  assert.match(hint,/Latest test failed/);
  for(const change of [{printer:'p2'},{rollId:'other'},{nozzle:'0.6'},{nozzle:''},{nozzle:'0.4 C'}])
    assert.equal(repeat(ctx,{...input,...change}),'');
});
