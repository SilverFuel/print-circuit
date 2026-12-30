import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../public/production-insights.js',import.meta.url),'utf8');
const window={};
runInNewContext(source,{window});
const {analyze,mount}=window.CircuitProductionInsights;
const base=Date.UTC(2026,2,7,12);
function run(id,good,rejected,overrides={}) {
  return {id,plate:{model:'a',version:1,title:'Wing',copies:good+rejected,grams:12,seconds:600},
    printer:{id:'one',name:'Station 1'},finished:base,
    status:!good?'failed':rejected?'partial':'passed',
    outcome:{good,rejected,minutes:11,grams:15,cost:{currency:'USD',total:2.3}},...overrides};
}
const local=value=>structuredClone(value);

test('only unique owner-confirmed runs count, and piece yield is weighted by copies',()=>{
  const a=run('one',7,1),b=run('two',1,0),c=run('three',0,3);
  const rows=[a,b,c,structuredClone(a),run('no-result',1,0,{outcome:null}),
    run('no-date',1,0,{finished:null}),run('invalid',1,0,{status:'partial'}),
    ...['reserved','printing','cancelled','finished'].map(status=>run(status,1,0,{status}))];
  const before=structuredClone(rows);
  const result=analyze(rows);
  assert.deepEqual(rows,before);
  assert.equal(result.count,3);
  assert.equal(result.passed,1);
  assert.equal(result.partial,1);
  assert.equal(result.failed,1);
  assert.equal(result.good,8);
  assert.equal(result.rejected,4);
  assert.equal(result.yield,8/12);
  assert.equal(result.passRate,1/3);
  const empty=analyze(rows,{from:base+1});
  assert.equal(empty.yield,null);
  assert.equal(empty.passRate,null);
  assert.equal(empty.grams.actual,null);
  assert.deepEqual(local(empty.costs),{totals:[],unknown:0});
});

test('replacement chains credit the original target once across filters and printer changes',()=>{
  const first=run('first',6,4),retry=run('retry',0,4,{repeatOf:'first',finished:base+1});
  const next=run('second',3,1,{repeatOf:'retry',finished:base+2,printer:{id:'two',name:'Station 2'}});
  const complete=run('last',1,0,{repeatOf:'second',finished:base+3});
  const copy=run('fresh',1,0,{repeatOf:'last',finished:base+4});
  const inProgress=run('printing',1,0,{repeatOf:'second',status:'printing'});
  const cancelled=run('cancel',4,0,{repeatOf:'first',status:'cancelled'});
  const series=[next,inProgress,retry,first,cancelled];
  assert.deepEqual(local(analyze([first]).orders),{count:1,target:10,credited:6,outstanding:4});
  assert.deepEqual(local(analyze(series).orders),{count:1,target:10,credited:9,outstanding:1});
  const all=analyze([...series,complete,copy]);
  assert.deepEqual(local(all.orders),{count:2,target:11,credited:11,outstanding:0});
  assert.equal(all.rejected,9);
  assert.equal(all.good,11);
  const selected=analyze([...series,complete,copy],{printer:'two',status:'partial',from:base+2,until:base+3});
  assert.equal(selected.count,1);
  assert.equal(selected.good,3);
  assert.equal(selected.rejected,1);
  assert.deepEqual(local(selected.orders),{count:1,target:10,credited:10,outstanding:0});
});

test('material and time deltas only compare runs with both actual and forecast',()=>{
  const a=run('a',1,0),b=run('b',0,2),c=run('c',1,1),d=run('d',1,1);
  b.outcome.grams=0;
  b.outcome.minutes=0;
  c.outcome.minutes=null;
  c.outcome.grams=null;
  d.plate.grams=null;
  d.plate.seconds=null;
  d.outcome.waste=1.4;
  const result=analyze([a,b,c,d]);
  assert.deepEqual(local(result.grams),{actual:30,known:3,unknown:1,paired:2,pairedActual:15,estimate:24,delta:-9});
  assert.deepEqual(local(result.seconds),{actual:1320,known:3,unknown:1,paired:2,pairedActual:660,estimate:1200,delta:-540});
  assert.equal(result.partialGrams.actual,15);
  assert.equal(result.partialGrams.unknown,1);
  assert.equal(result.failedGrams.actual,0);
  assert.equal(result.waste.actual,1.4);
  assert.equal(result.waste.unknown,1);
});

test('material on a partial run is not a waste estimate',()=>{
  const partial=run('partial',1,3),failed=run('failed',0,2);
  partial.outcome.waste=null;
  failed.outcome.grams=2.7;
  const result=analyze([partial,failed]);
  assert.equal(result.partialGrams.actual,15);
  assert.equal(result.failedGrams.actual,2.7);
  assert.equal(result.waste.actual,2.7);
  assert.equal(result.waste.unknown,1);
  assert.equal(analyze([partial]).waste.actual,null);
  assert.equal(analyze([run('pass',1,0)]).waste.actual,0);
});

test('historical totals retain their currency and exclude missing totals even with a priced estimate',()=>{
  const prices=[['USD',.1],['EUR',2],['USD',.2],['CAD',0],['EUR',null],['JPY',183],['??',3]];
  const rows=prices.map(([currency,total],i)=>{
    const r=run(String(i),1,0,{estimate:{currency:'USD',total:100}});
    r.outcome.cost={currency,total};
    return r;
  });
  assert.deepEqual(local(analyze(rows).costs),{totals:[
    {currency:'CAD',total:0,count:1},{currency:'EUR',total:2,count:1},
    {currency:'JPY',total:183,count:1},{currency:'USD',total:.3,count:2}
  ],unknown:2});
});

test('stable model and printer IDs group renamed records and distinguish identical labels',()=>{
  const a=run('a',1,0),b=run('b',2,1,{finished:base+1}),c=run('c',0,1,{finished:base+2});
  b.plate.title='Wing Mk II';
  b.plate.version=2;
  c.plate.model='c';
  c.plate.title=b.plate.title;
  c.printer.id='other';
  const result=analyze([a,b,c]);
  assert.deepEqual(local(result.runs.map(row=>row.id)),['c','b','a']);
  assert.equal(result.models.length,2);
  assert.equal(result.models[0].name,'Wing Mk II');
  assert.equal(result.models[0].yield,.75);
  assert.equal(result.printers.length,2);
  assert.equal(analyze([a,b,c],{model:'a',printer:'one',from:base,until:base+1}).count,1);
  assert.equal(analyze([a,b,c],{model:'c',printer:'one'}).count,0);
});

test('mount escapes snapshot text, filters safely and only opens the chosen run',()=>{
  const fields=new Map(),handlers=new Map(),opened=[];
  const root={
    querySelector(selector) {
      if (!fields.has(selector)) fields.set(selector,{value:'',focus(){}});
      return fields.get(selector);
    },
    addEventListener(type,fn){handlers.set(type,fn);},
    removeEventListener(type,fn){if (handlers.get(type)===fn) handlers.delete(type);},
    contains(){return true;}
  };
  const field=key=>root.querySelector('[data-pci-'+key+']');
  const click=dataset=>handlers.get('click')({target:{closest:()=>({dataset})}});
  const a=run('full',1,0),b=run('partial',3,1,{finished:base+1});
  a.plate.title='<img src=x onerror=alert(1)>';
  a.printer.name='<script>alert(2)</script>';
  a.plate.model='a" autofocus="';
  a.printer.id='b" autofocus="';
  a.outcome.reason='Private reason';
  const esc=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const view=mount(root,{runs:[a,b],esc,icon:()=>'',open:id=>opened.push(id)});
  assert.doesNotMatch(field('model').innerHTML+field('printer').innerHTML,/autofocus="|<img|<script/);
  const html=()=>field('results').innerHTML;
  assert.doesNotMatch(html(),/<img|<script|Private reason|pci-check/);
  assert.match(html(),/&lt;img/);
  assert.match(html(),/1 run unknown/);
  assert.deepEqual(opened,[]);
  click({pciAction:'open',pciRun:'0'});
  assert.deepEqual(opened,['partial']);
  field('status').value='passed';
  handlers.get('change')();
  assert.match(html(),/pci-check/);
  view.update([b]);
  assert.match(html(),/No matching runs/);
  click({pciAction:'reset'});
  assert.match(html(),/1 partial/);
  view.update([]);
  assert.match(html(),/No confirmed runs yet/);
  assert.equal(field('filters').hidden,true);
  view.destroy();
  assert.equal(handlers.size,0);
});

test('finished pieces use inspected quantities per version and color with failed attempt costs',()=>{
  const roll={material:'PLA',color:'#cabcea'};
  const first=run('a',6,4,{roll});
  const failure=run('b',0,4,{roll,repeatOf:'a'});
  const retry=run('c',4,0,{roll:{...roll,color:'#CABCEA'},repeatOf:'b'});
  const extra=run('d',2,0,{roll:{...roll,color:'#000000'}});
  const second=run('e',3,0,{roll});
  second.plate.version=2;
  const pending=run('f',20,0,{roll,status:'printing'});
  const rows=analyze([first,failure,retry,structuredClone(retry),extra,second,pending]);
  assert.equal(rows.output.length,3);
  const batch=rows.output.find(r=>r.color==='#CABCEA'&&r.version===1);
  assert.deepEqual([batch.good,batch.rejected,batch.count,batch.unit.currency],[10,8,3,'USD']);
  assert(Math.abs(batch.unit.amount-.69)<1e-8);
  assert.equal(rows.output.reduce((total,r)=>total+r.good,0),15);
  assert.equal(analyze([failure]).output[0].unit,null);
  retry.outcome.cost.currency='CAD';
  assert.equal(analyze([first,retry]).output[0].unit,null);
  retry.outcome.cost={currency:'USD',total:null};
  assert.equal(analyze([first,retry]).output[0].unit,null);
});
