import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Use the same fictional room as the dashboard preview, with neither the
// browser's storage nor any live printer information in scope.
const scope={window:{}};
for(const file of ['sample.js','printer-status.js','search.js']){
  runInNewContext(readFileSync(new URL('../public/'+file,import.meta.url),'utf8'),scope);
}
const {matches}=scope.window.CircuitSearch;
const fleet=scope.sampleFleet().devices;
const search=query=>Array.from(fleet.filter(d=>matches(d,query)),d=>d.name);

test('a connected printer without a fresh job is never classified or found as offline or idle',()=>{
  const status=scope.window.CircuitStatus;
  for(const connection of ['live','waiting','stale']){
    const d={name:'North',connection,state:connection==='live'?'unknown':'printing',percent:80};
    assert(status.connected(d));
    assert.equal(status.connection(d),'Connected — Job Unknown');
    assert.equal(status.label(status.key(d)),'Connected — Job Unknown');
    for(const q of ['connected','job unknown','"job unknown"','Connected — Job Unknown','"Connected — Job Unknown"','online','incomplete']){
      assert(matches(d,q),connection+' '+q);
    }
    for(const q of ['offline','disconnected','idle','printing','finished'])assert(!matches(d,q),connection+' '+q);
  }
  for(const state of [null,'not-known','constructor','offline']){
    assert.equal(status.key({connection:'live',state}),'unknown');
  }
});

test('offline, startup, disabled monitoring and a lost dashboard are different states',()=>{
  const status=scope.window.CircuitStatus;
  for(const [connection,label] of Object.entries({disconnected:'Offline',unseen:'Offline',connecting:'Connecting',
    searching:'Searching',saved:'Monitoring off',lost:'Reconnecting'})){
    const d={connection,state:'printing',job:'Old tray',percent:80};
    assert(!status.connected(d));
    assert.equal(status.label(status.key(d)),label);
    assert.equal(matches(d,'offline'),label==='Offline');
    for(const q of ['job unknown','unknown','connected','tray','printing','idle'])assert(!matches(d,q),connection+' '+q);
  }
  for(const state of ['printing','preparing','paused','failed','idle','finished']){
    const d={connection:'live',state};
    assert.equal(status.connection(d),'Connected');
    assert.equal(status.key(d),state);
    assert(matches(d,'connected'));
    assert(!matches(d,'job unknown'));
    assert(!matches(d,'offline'));
  }
});

test('mixed case, punctuation, diacritics, partial names and missing separators',()=>{
  assert.equal(search('   ').length,fleet.length);
  for(const query of ['NoRTh bench','northbench','north - BENCH','bench north']){
    assert.deepEqual(search(query),['Atlas','Orion'],query);
  }
  const d={name:'Café • N°12',location:'Süd-Wand',job:'Brücke_Deckel.3mf',connection:'live'};
  for(const q of ['cafe','sudwand','BRUCKE deck','deckel cafe wand','"Brücke Deckel"']){
    assert(matches(d,q),q);
  }
  assert.deepEqual(search('not present'),[]);
});

test('words may span several fields, while quoted phrases retain order within a single field',()=>{
  assert.deepEqual(search('tray north printing'),['Atlas']);
  assert.deepEqual(search('PANEL orion front'),['Orion']);
  assert.deepEqual(search('"front panel" north'),['Orion']);
  assert.deepEqual(search('"panel front" north'),[]);
  assert.deepEqual(search('front panel south'),[]);
});

test('single slips, including transposed letters, are tolerated without making short codes fuzzy',()=>{
  for(const q of ['altas','atlasx','atls','atlos','modulra benhc','nroth dsek']){
    assert.deepEqual(search(q),['Atlas'],q);
  }
  assert.deepEqual(search('H3D'),[]);
  assert.deepEqual(search('P1S'),[]);
  assert.deepEqual(search('PLB'),[]);
  assert.deepEqual(search('PETX'),[]);
});

test('model numbers, family names and rack positions remain distinct',()=>{
  assert.deepEqual(search('H 3 C'),['Atlas']);
  assert.deepEqual(search('h-2c'),['Orion']);
  assert.deepEqual(search('h2 s'),['Luna']);
  assert.deepEqual(search('x1 carbon'),['Carbon']);
  assert.deepEqual(search('x1carbon'),['Carbon']);
  assert.deepEqual(search('Bambu Lab X1-Carbon'),['Carbon']);
  assert.deepEqual(search('AMS 3H'),['Atlas']);
  assert.deepEqual(search('AMS 3 P'),['Nova']);
  assert.deepEqual(search('A1'),[]);
  assert.deepEqual(search('rack A1'),['Aurora']);
  assert(matches({model:'A1 mini',name:'Printer'},'A-1'));
  assert.deepEqual(search('P1'),['Phoenix','Echo']);
  assert.deepEqual(search('rack 2'),['Comet']);
  assert.deepEqual(search('rack-a-3'),['Vega']);
  assert.deepEqual(search('RackA4'),['Neptune']);
  const d={name:'Robot 12',model:'H2D Pro',location:'Rack B · 21',connection:'live'};
  for(const q of ['Robot 1','rack 2','rack b2','rack a 21','H2C','h 3 d pro']){
    assert(!matches(d,q),q);
  }
  for(const q of ['Robot12','Rack B21','rack 21','H2D','H-2-D Pro','h2dpro'])assert(matches(d,q),q);
});

test('everyday language and real faults distinguish connectivity from the current job',()=>{
  assert.deepEqual(search('done'),['Carbon','Phoenix']);
  assert.deepEqual(search('stuck'),['Luna','Neptune']);
  assert.deepEqual(search('offline'),['Echo']);
  assert.deepEqual(search('attention east'),['Luna']);
  assert.deepEqual(search('nozle blocked'),['Neptune']);
  assert.deepEqual(search('runout'),['Luna']);
  assert.deepEqual(search('out of filament'),['Luna']);
  assert.deepEqual(search('needs attention'),['Luna','Neptune']);
  assert.deepEqual(search('running north'),['Atlas','Orion']);
  assert.deepEqual(search('ready'),['Comet']);
  const down={...fleet[0],connection:'disconnected'};
  assert(matches(down,'offline atlas'));
  for(const q of ['connected','running','tray','PLA','AMS'])assert(!matches(down,q),q);
  assert(!matches({...down,connection:'stale'},'offline'));
});

test('materials and AMS labels are searchable without exposing identifiers or private settings',()=>{
  const d={name:'Bench',model:'A1 mini',connection:'live',state:'idle',serial:'privateserial',
    manual:'privateaddress',code:'privatecode',id:'privateid',original:'privatename',
    units:[{name:'AMS HT',slots:[{material:'PETG-CF',tag:'privatetag'},{material:'PLA',empty:true}]}]};
  for(const q of ['petgcf','PETG CF bench','AMS-HT','A1Mini','a1 mini'])assert(matches(d,q),q);
  for(const q of ['pla','private','privatetag','privatecode','privateaddress','privatename','privateid']){
    assert(!matches(d,q),q);
  }
  assert(!matches({...d,hidden:true},'bench'));
  assert(matches({},''));
  assert(!matches(null,'atlas'));
});
